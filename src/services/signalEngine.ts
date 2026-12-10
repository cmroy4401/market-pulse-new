// src/services/signalEngine.ts
import type { Quote } from '../types/market.types';
import type {
  SignalAction,
  RuleCardState,
  StockDetailedAnalysis,
  SetupStage,
  ActionableTradeSetup,
} from '../types/signal.types';
import { TRACKED_INDICES, TRACKED_STOCKS } from '../data/instruments';
import {
  marketParts,
  isMarketSessionTime,
  marketCloseMinuteFor,
  MARKET_OPEN_MINUTE,
} from '../lib/marketSession';
import { fetchHistoryCandles, fetchIntradayCandles } from './candleApi';
import { upstoxFeed } from './upstoxFeed';
import {
  getStoredJournal,
  saveJournalRecord,
  clearStoredJournal,
  cleanupOldDailyKeys,
} from './journalDb';
import {
  SignalCandle,
  OrbRange,
  evaluateSMC,
  evaluateICT,
  evaluateVolume,
  evaluateSmartMoney,
  evaluateEMA,
  evaluateVWAP,
  evaluateORB,
} from '../strategies/ruleEvaluators';
import {
  detectLatestCandlePattern,
  type CandlePatternHit,
} from '../strategies/candlePatterns';

export type {
  SignalAction,
  RuleCardState,
  StockDetailedAnalysis,
  SetupStage,
  ActionableTradeSetup,
  SignalCandle as Candle,
};
export { getStoredJournal, saveJournalRecord, clearStoredJournal };

const STORAGE_KEY_PREFIX = 'intraday_signal_time_';
const ORB_STORAGE_KEY_PREFIX = 'intraday_orb_range_';
const SEED_INDEX_SYMBOLS = [
  'NIFTY',
  'BANKNIFTY',
  'SENSEX',
  'FINNIFTY',
  'MIDCPNIFTY',
] as const;
const INDEX_EXPRESS_SET = new Set<string>(SEED_INDEX_SYMBOLS);

const MAX_SEED_WORKERS = 5;
const WORKER_SPACING_MS = 100;
const SEED_FRESH_MS = 15 * 60_000;
const SEED_COOLDOWN_MS = 60_000;

const INSTRUMENT_KEY_BY_SYMBOL = new Map<string, string>();
for (const item of [...TRACKED_INDICES, ...TRACKED_STOCKS]) {
  INSTRUMENT_KEY_BY_SYMBOL.set(item.symbol.toUpperCase(), item.instrumentKey);
}

const getTodayDateStr = () => marketParts(Date.now()).dateKey;
const getTodayKey = () => `${STORAGE_KEY_PREFIX}${getTodayDateStr()}`;
const getTodayOrbKey = () => `${ORB_STORAGE_KEY_PREFIX}${getTodayDateStr()}`;
const istYmd = (ms: number) => marketParts(ms).dateKey;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

class SignalEngineService {
  private confirmedTimestamps: Map<string, string> = new Map();
  private baselineOi: Map<string, number> = new Map();
  private candleBuffers: Map<string, SignalCandle[]> = new Map();
  private orbRanges: Map<string, OrbRange> = new Map();
  private liveQuotesCache: Record<string, Quote> = {};
  private seededAt: Map<string, number> = new Map();
  private cumVolume: Map<string, number> = new Map();
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  // Dual-lane 5-worker seed queue: Express Lane (Indices + user focus) & Normal Lane (F&O movers)
  private priorityQueue: string[] = [];
  private normalQueue: string[] = [];
  private seedPending: Map<
    string,
    { promise: Promise<void>; resolve: () => void }
  > = new Map();
  private activeWorkers = 0;
  private lastBgEnqueueAt = 0;

  constructor() {
    cleanupOldDailyKeys(getTodayDateStr());
    this.loadPersistedData();

    upstoxFeed.onQuotes((batch) => {
      for (const [sym, q] of Object.entries(batch)) {
        if (q && q.ltp > 0) {
          this.liveQuotesCache[sym.toUpperCase()] = q;
          this.processQuote(q);
        }
      }
      this.enqueueBackgroundSeeds();
    });
  }

  private loadPersistedData() {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(getTodayKey());
      if (raw) {
        const parsed = JSON.parse(raw);
        Object.entries(parsed).forEach(([k, v]) => {
          const timeStr = String(v);
          const match = timeStr.match(/@?\s*(\d{1,2}):(\d{2})\s*(AM|PM)/i);
          if (match) {
            let h = parseInt(match[1], 10);
            const m = parseInt(match[2], 10);
            const ampm = match[3].toUpperCase();
            if (ampm === 'PM' && h < 12) h += 12;
            if (ampm === 'AM' && h === 12) h = 0;
            const mins = h * 60 + m;
            if (mins >= MARKET_OPEN_MINUTE && mins <= marketCloseMinuteFor(Date.now())) {
              this.confirmedTimestamps.set(k, timeStr);
            }
          }
        });
      }

      const rawOrb = localStorage.getItem(getTodayOrbKey());
      if (rawOrb) {
        const parsedOrb = JSON.parse(rawOrb);
        Object.entries(parsedOrb).forEach(([sym, r]: [string, any]) => {
          if (r && typeof r.high === 'number' && typeof r.low === 'number' && r.locked) {
            this.orbRanges.set(sym, { high: r.high, low: r.low, locked: true });
          }
        });
      }
    } catch {
      // ignore storage errors
    }
  }

  /**
   * Enqueues a symbol into the dual-lane 5-worker seed queue.
   * Indices & priority=true symbols enter the Express Lane (< 1s load).
   */
  public seedSymbol(symbol: string, priority = false): Promise<void> {
    const clean = symbol.toUpperCase().trim();
    if (!INSTRUMENT_KEY_BY_SYMBOL.has(clean)) return Promise.resolve();

    const now = Date.now();
    const existing = this.candleBuffers.get(clean) || [];
    const lastSeed = this.seededAt.get(clean) || 0;

    if (existing.length >= 60 && now - lastSeed < SEED_FRESH_MS) {
      return Promise.resolve();
    }
    if (lastSeed > 0 && now - lastSeed < SEED_COOLDOWN_MS && existing.length >= 15) {
      return Promise.resolve();
    }

    const isExpress = priority || INDEX_EXPRESS_SET.has(clean);

    const inflight = this.seedPending.get(clean);
    if (inflight) {
      if (isExpress) {
        const nIdx = this.normalQueue.indexOf(clean);
        if (nIdx >= 0) {
          this.normalQueue.splice(nIdx, 1);
          this.priorityQueue.push(clean);
        } else if (priority) {
          const pIdx = this.priorityQueue.indexOf(clean);
          if (pIdx > 0) {
            this.priorityQueue.splice(pIdx, 1);
            this.priorityQueue.unshift(clean);
          }
        }
      }
      return inflight.promise;
    }

    let resolveFn!: () => void;
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve;
    });
    this.seedPending.set(clean, { promise, resolve: resolveFn });

    if (priority) {
      this.priorityQueue.unshift(clean);
    } else if (isExpress) {
      this.priorityQueue.push(clean);
    } else {
      this.normalQueue.push(clean);
    }

    this.pumpSeedWorkers();
    return promise;
  }

  public async seedBatch(symbols: string[], priority = false): Promise<void> {
    const unique = Array.from(
      new Set(symbols.map((s) => s.toUpperCase().trim()).filter(Boolean))
    );
    await Promise.all(unique.map((s) => this.seedSymbol(s, priority)));
  }

  private pumpSeedWorkers() {
    while (
      this.activeWorkers < MAX_SEED_WORKERS &&
      (this.priorityQueue.length > 0 || this.normalQueue.length > 0)
    ) {
      this.activeWorkers += 1;
      void this.runSeedWorker();
    }
  }

  private async runSeedWorker() {
    try {
      while (this.priorityQueue.length > 0 || this.normalQueue.length > 0) {
        const sym = this.priorityQueue.shift() ?? this.normalQueue.shift();
        if (!sym) break;
        try {
          await this.executeSeedFetch(sym);
        } finally {
          const entry = this.seedPending.get(sym);
          if (entry) {
            this.seedPending.delete(sym);
            entry.resolve();
          }
        }
        if (this.priorityQueue.length > 0 || this.normalQueue.length > 0) {
          await sleep(WORKER_SPACING_MS);
        }
      }
    } finally {
      this.activeWorkers = Math.max(0, this.activeWorkers - 1);
      if (this.priorityQueue.length > 0 || this.normalQueue.length > 0) {
        this.pumpSeedWorkers();
      }
    }
  }

  private async executeSeedFetch(clean: string): Promise<void> {
    const key = INSTRUMENT_KEY_BY_SYMBOL.get(clean);
    if (!key) return;

    const now = Date.now();
    this.seededAt.set(clean, now);

    try {
      const toDate = istYmd(now);
      const fromDate = istYmd(now - 15 * 86_400_000);

      const [histRes, intraRes] = await Promise.all([
        fetchHistoryCandles(key, '1minute', toDate, fromDate).catch(() => ({
          ok: false,
          candles: [] as any[],
        })),
        fetchIntradayCandles(key, '1minute').catch(() => ({
          ok: false,
          candles: [] as any[],
        })),
      ]);

      const combinedRaw = [
        ...(histRes.ok && Array.isArray(histRes.candles) ? histRes.candles : []),
        ...(intraRes.ok && Array.isArray(intraRes.candles) ? intraRes.candles : []),
      ];

      if (combinedRaw.length === 0) return;

      const todayKey = getTodayDateStr();
      const buckets = new Map<number, SignalCandle>();
      let orbHigh = -Infinity;
      let orbLow = Infinity;
      let hasOrbCandles = false;

      const parsedRows: Array<{ ms: number; o: number; h: number; l: number; c: number; v: number }> = [];
      for (const row of combinedRaw) {
        if (!Array.isArray(row) || row.length < 5) continue;
        const rawTs = typeof row[0] === 'number' ? row[0] : Date.parse(String(row[0]));
        const ms = rawTs > 1e12 ? rawTs : rawTs * 1000;
        const o = Number(row[1]);
        const h = Number(row[2]);
        const l = Number(row[3]);
        const c = Number(row[4]);
        const v = Number(row[5] ?? 0);
        if (!Number.isFinite(ms) || !(o > 0) || !(c > 0)) continue;
        parsedRows.push({ ms, o, h, l, c, v: Number.isFinite(v) && v > 0 ? v : 0 });
      }

      parsedRows.sort((a, b) => a.ms - b.ms);

      for (const r of parsedRows) {
        const parts = marketParts(r.ms);
        if (parts.minuteOfDay < MARKET_OPEN_MINUTE || parts.minuteOfDay > marketCloseMinuteFor(r.ms)) {
          continue;
        }

        if (parts.dateKey === todayKey && parts.minuteOfDay >= 555 && parts.minuteOfDay < 570) {
          orbHigh = Math.max(orbHigh, r.h);
          orbLow = Math.min(orbLow, r.l);
          hasOrbCandles = true;
        }

        const sec = Math.floor(r.ms / 1000);
        const bucketTime = Math.floor(sec / 300) * 300;
        const prev = buckets.get(bucketTime);
        if (prev) {
          prev.high = Math.max(prev.high, r.h);
          prev.low = Math.min(prev.low, r.l);
          prev.close = r.c;
          prev.volume += r.v;
        } else {
          buckets.set(bucketTime, {
            time: bucketTime,
            open: r.o,
            high: r.h,
            low: r.l,
            close: r.c,
            volume: r.v,
          });
        }
      }

      if (hasOrbCandles && orbHigh > 0 && orbLow < Infinity) {
        const currentOrb = this.orbRanges.get(clean);
        if (!currentOrb?.locked) {
          const locked = this.getIstMinutes() >= 570;
          this.orbRanges.set(clean, { high: orbHigh, low: orbLow, locked });
          if (locked) this.persistOrbRanges();
        }
      }

      if (buckets.size > 0) {
        const liveBuf = this.candleBuffers.get(clean) || [];
        for (const live of liveBuf) {
          const seeded = buckets.get(live.time);
          if (seeded) {
            seeded.high = Math.max(seeded.high, live.high);
            seeded.low = Math.min(seeded.low, live.low);
            seeded.close = live.close;
            seeded.volume = Math.max(seeded.volume, live.volume);
          } else {
            buckets.set(live.time, live);
          }
        }
        const merged = Array.from(buckets.values())
          .sort((a, b) => a.time - b.time)
          .slice(-320);
        this.candleBuffers.set(clean, merged);
      }
    } catch {
      // keep existing buffer intact on transient error
    }
  }

  private enqueueBackgroundSeeds() {
    const now = Date.now();
    if (now - this.lastBgEnqueueAt < 20_000) return;
    this.lastBgEnqueueAt = now;

    const allLive = Object.values(this.liveQuotesCache).filter(
      (q) => q && q.ltp > 0 && INSTRUMENT_KEY_BY_SYMBOL.has(q.symbol.toUpperCase())
    );
    const topGainers = [...allLive]
      .filter((q) => (q.changePct ?? 0) >= 0)
      .sort((a, b) => (b.changePct ?? 0) - (a.changePct ?? 0))
      .slice(0, 12)
      .map((q) => q.symbol.toUpperCase());
    const topLosers = [...allLive]
      .filter((q) => (q.changePct ?? 0) < 0)
      .sort((a, b) => (a.changePct ?? 0) - (b.changePct ?? 0))
      .slice(0, 12)
      .map((q) => q.symbol.toUpperCase());

    const targets = Array.from(new Set([...SEED_INDEX_SYMBOLS, ...topGainers, ...topLosers]));
    for (const sym of targets) {
      void this.seedSymbol(sym, false);
    }
  }

  public hasReadyCandles(symbol: string, minBars = 15): boolean {
    return this.getCandles(symbol).length >= minBars;
  }

  public getLatestPattern(symbol: string): CandlePatternHit | null {
    const candles = this.getCandles(symbol);
    if (candles.length < 3) return null;
    return detectLatestCandlePattern(candles);
  }

  public getConfirmedTime(symbol: string): string | undefined {
    return this.confirmedTimestamps.get(symbol);
  }

  public getSignal(symbol: string): { confirmedAt?: string } | undefined {
    const time = this.confirmedTimestamps.get(symbol);
    return time ? { confirmedAt: time } : undefined;
  }

  public setConfirmedTime(symbol: string, timeStr: string) {
    if (this.confirmedTimestamps.has(symbol)) return;
    this.confirmedTimestamps.set(symbol, timeStr);
    if (typeof window !== 'undefined' && !this.persistTimer) {
      this.persistTimer = setTimeout(() => {
        this.persistTimer = null;
        try {
          const obj: Record<string, string> = {};
          this.confirmedTimestamps.forEach((v, k) => (obj[k] = v));
          localStorage.setItem(getTodayKey(), JSON.stringify(obj));
        } catch {
          // ignore
        }
      }, 600);
    }
  }

  public isWithinMarketHours(): boolean {
    return isMarketSessionTime(Date.now());
  }

  private getIstMinutes(): number {
    return marketParts(Date.now()).minuteOfDay;
  }

  public updateCandleBuffer(symbol: string, quote: Quote, externalCandles?: SignalCandle[]) {
    const clean = symbol.toUpperCase().trim();
    if (externalCandles && externalCandles.length > 0) {
      this.candleBuffers.set(clean, [...externalCandles]);
      return;
    }

    if (!quote || quote.ltp <= 0) return;

    const buffer = this.candleBuffers.get(clean) || [];
    const nowSec = Math.floor(Date.now() / 1000);
    const candleTime = Math.floor(nowSec / 300) * 300; // 5-min bucket

    const cum = quote.volume || 0;
    const prevCum = this.cumVolume.get(clean);
    const volDelta = prevCum !== undefined && cum >= prevCum ? cum - prevCum : 0;
    if (cum > 0) this.cumVolume.set(clean, cum);

    const lastCandle = buffer[buffer.length - 1];
    if (lastCandle && lastCandle.time === candleTime) {
      lastCandle.high = Math.max(lastCandle.high, quote.ltp);
      lastCandle.low = Math.min(lastCandle.low, quote.ltp);
      lastCandle.close = quote.ltp;
      lastCandle.volume += volDelta;
    } else {
      buffer.push({
        time: candleTime,
        open: quote.ltp,
        high: quote.ltp,
        low: quote.ltp,
        close: quote.ltp,
        volume: volDelta,
      });
      if (buffer.length > 320) buffer.shift();
    }
    this.candleBuffers.set(clean, buffer);
  }

  public getCandles(symbol: string): SignalCandle[] {
    return this.candleBuffers.get(symbol.toUpperCase().trim()) || [];
  }

  private updateFormingOrb(symbol: string, quote: Quote, istMinutes: number) {
    if (istMinutes < 555 || istMinutes >= 570) return;
    const clean = symbol.toUpperCase().trim();
    const existing = this.orbRanges.get(clean);
    if (existing?.locked) return;
    const curHigh = existing
      ? Math.max(existing.high, quote.high || quote.ltp)
      : quote.high || quote.ltp;
    const curLow = existing
      ? Math.min(existing.low, quote.low || quote.ltp)
      : quote.low || quote.ltp;
    this.orbRanges.set(clean, { high: curHigh, low: curLow, locked: false });
  }

  private persistOrbRanges() {
    if (typeof window === 'undefined') return;
    try {
      const obj: Record<string, OrbRange> = {};
      this.orbRanges.forEach((v, k) => {
        if (v.locked) obj[k] = v;
      });
      localStorage.setItem(getTodayOrbKey(), JSON.stringify(obj));
    } catch {
      // ignore
    }
  }

  public lockOpenOrbsIfNeeded() {
    const mins = this.getIstMinutes();
    if (mins < 570) return;
    let changed = false;
    this.orbRanges.forEach((r, sym) => {
      if (!r.locked) {
        this.orbRanges.set(sym, { ...r, locked: true });
        changed = true;
      }
    });
    if (changed) this.persistOrbRanges();
  }

  public processQuote(quote: Quote) {
    if (!quote || quote.ltp <= 0) return;
    const clean = quote.symbol.toUpperCase().trim();
    const mins = this.getIstMinutes();
    if ((quote.oi ?? 0) > 0 && !this.baselineOi.has(clean)) {
      this.baselineOi.set(clean, quote.oi!);
    }
    this.updateCandleBuffer(clean, quote);
    this.updateFormingOrb(clean, quote, mins);
    if (mins >= 570) {
      this.lockOpenOrbsIfNeeded();
    }
    this.analyzeStock(quote, true);
  }

  public analyzeStock(quote?: Quote, updateBaseline = false): StockDetailedAnalysis {
    if (!quote || !quote.ltp || quote.ltp <= 0) {
      return {
        symbol: quote?.symbol || '--',
        ltp: 0,
        overallStatus: 'WAIT',
        buildup: 'Neutral',
        volumeSurgeRatio: 1.0,
        candlePattern: null,
        rules: [
          { id: 'SMC', title: 'SMC', subtitle: 'Smart Money Concepts', status: 'WAIT', description: 'Awaiting quote feed' },
          { id: 'ICT', title: 'ICT', subtitle: 'Liquidity Sweep + FVG', status: 'WAIT', description: 'Awaiting quote feed' },
          { id: 'VOLUME', title: 'VOLUME SURGE & VELOCITY', subtitle: '1.5x - 2.0x Baseline Expansion', status: 'WAIT', description: 'Awaiting quote feed' },
          { id: 'SMART_MONEY', title: 'SMART MONEY FLOW', subtitle: 'Price + OI Confluence', status: 'WAIT', description: 'Awaiting quote feed' },
          { id: 'EMA', title: 'EMA', subtitle: 'Moving Averages', status: 'WAIT', description: 'Awaiting quote feed' },
          { id: 'VWAP', title: 'VWAP', subtitle: 'VWAP Reclaim', status: 'WAIT', description: 'Awaiting quote feed' },
          { id: 'ORB', title: 'ORB', subtitle: '15-min Opening Range', status: 'WAIT', description: 'Awaiting quote feed' },
        ],
      };
    }

    const clean = quote.symbol.toUpperCase().trim();
    const istMins = this.getIstMinutes();
    const candles = this.getCandles(clean);
    if (updateBaseline && (quote.oi ?? 0) > 0 && !this.baselineOi.has(clean)) {
      this.baselineOi.set(clean, quote.oi!);
    }
    const baseOi = this.baselineOi.get(clean) ?? 0;

    const smc = evaluateSMC(quote, candles);
    const ict = evaluateICT(quote, candles);
    const vol = evaluateVolume(clean, quote, istMins);
    const smartMoney = evaluateSmartMoney(quote, vol.ratio, baseOi);
    const ema = evaluateEMA(quote, candles);
    const vwap = evaluateVWAP(quote, candles);
    const orb = evaluateORB(quote, istMins, this.orbRanges.get(clean));
    const latestPat = detectLatestCandlePattern(candles);

    const nearestStrike = Math.round(quote.ltp);
    const strikeStr = `Strike ~${nearestStrike} · Spot ${quote.ltp.toFixed(1)}`;

    const hasStructureCE =
      smc.status === 'BUY CE' || ict.status === 'BUY CE' || orb.status === 'BUY CE' || vwap.status === 'BUY CE';
    const hasStructurePE =
      smc.status === 'BUY PE' || ict.status === 'BUY PE' || orb.status === 'BUY PE' || vwap.status === 'BUY PE';

    const hasVolumeSurge = vol.ratio >= 1.5;
    const isBullishOi =
      smartMoney.buildup === 'Long Buildup' ||
      (smartMoney.buildup === 'Short Covering' && quote.ltp >= quote.open);
    const isBearishOi =
      smartMoney.buildup === 'Short Buildup' ||
      (smartMoney.buildup === 'Long Unwinding' && quote.ltp < quote.open);

    let overall: SignalAction = 'WAIT';
    if (this.isWithinMarketHours()) {
      if (hasStructureCE && hasVolumeSurge && isBullishOi) overall = 'BUY CE';
      else if (hasStructurePE && hasVolumeSurge && isBearishOi) overall = 'BUY PE';
    }

    if (overall !== 'WAIT' && !this.getConfirmedTime(clean)) {
      const parts = marketParts(Date.now());
      const ampm = parts.hour >= 12 ? 'PM' : 'AM';
      const h12 = parts.hour % 12 || 12;
      const timeLabel = `@ ${String(h12).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')} ${ampm}`;
      this.setConfirmedTime(clean, timeLabel);
    }

    return {
      symbol: clean,
      ltp: quote.ltp,
      confirmedAt: this.getConfirmedTime(clean),
      overallStatus: overall,
      buildup: smartMoney.buildup,
      volumeSurgeRatio: vol.ratio,
      candlePattern: latestPat ? latestPat.label : null,
      rules: [
        { id: 'SMC', title: 'SMC', subtitle: 'Smart Money Concepts', status: smc.status, description: smc.description },
        { id: 'ICT', title: 'ICT', subtitle: 'Liquidity Sweep + FVG', status: ict.status, description: ict.description },
        { id: 'VOLUME', title: 'VOLUME SURGE & VELOCITY', subtitle: '1.5x - 2.0x Baseline Expansion', status: vol.status, description: vol.description },
        { id: 'SMART_MONEY', title: 'SMART MONEY FLOW', subtitle: 'Price + OI Confluence', status: smartMoney.status, description: smartMoney.description },
        { id: 'EMA', title: 'EMA', subtitle: 'Moving Averages', status: ema.status, description: ema.description, strikeInfo: strikeStr },
        { id: 'VWAP', title: 'VWAP', subtitle: 'VWAP Reclaim', status: vwap.status, description: vwap.description },
        { id: 'ORB', title: 'ORB', subtitle: '15-min Opening Range', status: orb.status, description: orb.description },
      ],
    };
  }
}

export const signalEngine = new SignalEngineService();

export function computeActionableSetups(
  _quotes: Record<string, Quote>,
  _trackedStocks: Array<{ symbol: string; name: string }>,
  _persist = false
): { inflow: ActionableTradeSetup[]; outflow: ActionableTradeSetup[] } {
  return { inflow: [], outflow: [] };
}

export function computeIndexOptionSetups(
  _quotes: Record<string, Quote>,
  _persist = false
): { inflow: ActionableTradeSetup[]; outflow: ActionableTradeSetup[] } {
  return { inflow: [], outflow: [] };
}