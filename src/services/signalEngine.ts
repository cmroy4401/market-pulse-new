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
import { fetchIntradayCandles } from './candleApi';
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

// Backwards-compatible re-exports taaki baaki sab files bina error ke chalti rahein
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
const SEED_INDEX_SYMBOLS = ['NIFTY', 'BANKNIFTY', 'SENSEX'] as const;

const INSTRUMENT_KEY_BY_SYMBOL = new Map<string, string>();
for (const item of [...TRACKED_INDICES, ...TRACKED_STOCKS]) {
  INSTRUMENT_KEY_BY_SYMBOL.set(item.symbol.toUpperCase(), item.instrumentKey);
}

const getTodayDateStr = () => marketParts(Date.now()).dateKey;
const getTodayKey = () => `${STORAGE_KEY_PREFIX}${getTodayDateStr()}`;
const getTodayOrbKey = () => `${ORB_STORAGE_KEY_PREFIX}${getTodayDateStr()}`;

class SignalEngineService {
  private confirmedTimestamps: Map<string, string> = new Map();
  private baselineOi: Map<string, number> = new Map();
  private candleBuffers: Map<string, SignalCandle[]> = new Map();
  private orbRanges: Map<string, OrbRange> = new Map();
  private liveQuotesCache: Record<string, Quote> = {};
  private seededAt: Map<string, number> = new Map();
  private seedInFlight: Set<string> = new Set();
  private seedQueueRunning = false;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private cumVolume: Map<string, number> = new Map();
  private journalSyncTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    cleanupOldDailyKeys(getTodayDateStr());
    this.loadPersistedData();

    // Background mein SSE ticks aate hi signal engine khud process karega (UI render ke andar nahi)
    upstoxFeed.onQuotes((batch) => {
      for (const [sym, q] of Object.entries(batch)) {
        if (q && q.ltp > 0) {
          this.liveQuotesCache[sym] = q;
          this.processQuote(q);
        }
      }
      this.scheduleJournalSync();
      void this.runBackgroundSeed();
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
      // ignore
    }
  }

  private scheduleJournalSync() {
    if (typeof window === 'undefined' || this.journalSyncTimer) return;
    this.journalSyncTimer = setTimeout(() => {
      this.journalSyncTimer = null;
      if (Object.keys(this.liveQuotesCache).length === 0) return;
      computeActionableSetups(this.liveQuotesCache, TRACKED_STOCKS, true);
      computeIndexOptionSetups(this.liveQuotesCache, true);
    }, 3000);
  }

  public async seedSymbol(symbol: string): Promise<void> {
    const clean = symbol.toUpperCase().trim();
    const key = INSTRUMENT_KEY_BY_SYMBOL.get(clean);
    if (!key) return;

    const now = Date.now();
    const lastSeed = this.seededAt.get(clean) || 0;
    const existing = this.candleBuffers.get(clean) || [];
    if (this.seedInFlight.has(clean)) return;
    if (existing.length >= 15 && now - lastSeed < 10 * 60_000) return;
    if (lastSeed > 0 && now - lastSeed < 60_000) return;

    this.seedInFlight.add(clean);
    this.seededAt.set(clean, now);

    try {
      const res = await fetchIntradayCandles(key, '1minute');
      if (!res.ok || !Array.isArray(res.candles) || res.candles.length === 0) return;

      const todayKey = getTodayDateStr();
      const buckets = new Map<number, SignalCandle>();
      let orbHigh = -Infinity;
      let orbLow = Infinity;
      let hasOrbCandles = false;

      for (const row of res.candles) {
        if (!Array.isArray(row) || row.length < 5) continue;
        const rawTs = typeof row[0] === 'number' ? row[0] : Date.parse(String(row[0]));
        const ms = rawTs > 1e12 ? rawTs : rawTs * 1000;
        const o = Number(row[1]);
        const h = Number(row[2]);
        const l = Number(row[3]);
        const c = Number(row[4]);
        const v = Number(row[5] ?? 0);
        if (!Number.isFinite(ms) || !(o > 0) || !(c > 0)) continue;

        const parts = marketParts(ms);
        if (parts.dateKey !== todayKey) continue;
        if (parts.minuteOfDay < MARKET_OPEN_MINUTE || parts.minuteOfDay > marketCloseMinuteFor(ms)) continue;

        if (parts.minuteOfDay >= 555 && parts.minuteOfDay < 570) {
          orbHigh = Math.max(orbHigh, h);
          orbLow = Math.min(orbLow, l);
          hasOrbCandles = true;
        }

        const sec = Math.floor(ms / 1000);
        const bucketTime = Math.floor(sec / 300) * 300;
        const prev = buckets.get(bucketTime);
        if (prev) {
          prev.high = Math.max(prev.high, h);
          prev.low = Math.min(prev.low, l);
          prev.close = c;
          prev.volume += Number.isFinite(v) && v > 0 ? v : 0;
        } else {
          buckets.set(bucketTime, {
            time: bucketTime,
            open: o,
            high: h,
            low: l,
            close: c,
            volume: Number.isFinite(v) && v > 0 ? v : 0,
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
          } else {
            buckets.set(live.time, live);
          }
        }
        const merged = Array.from(buckets.values())
          .sort((a, b) => a.time - b.time)
          .slice(-100);
        this.candleBuffers.set(clean, merged);
      }
    } catch {
      // ignore seed fetch failure
    } finally {
      this.seedInFlight.delete(clean);
    }
  }

  private async runBackgroundSeed() {
    if (this.seedQueueRunning) return;
    this.seedQueueRunning = true;
    try {
      const topMovers = Object.values(this.liveQuotesCache)
        .filter((q) => q && q.ltp > 0 && INSTRUMENT_KEY_BY_SYMBOL.has(q.symbol.toUpperCase()))
        .sort((a, b) => Math.abs(b.changePct ?? 0) - Math.abs(a.changePct ?? 0))
        .slice(0, 30)
        .map((q) => q.symbol.toUpperCase());

      const targets = Array.from(new Set([...SEED_INDEX_SYMBOLS, ...topMovers]));
      for (const sym of targets) {
        const existing = this.candleBuffers.get(sym) || [];
        const lastSeed = this.seededAt.get(sym) || 0;
        if (existing.length >= 15 && Date.now() - lastSeed < 10 * 60_000) continue;
        if (lastSeed > 0 && Date.now() - lastSeed < 60_000) continue;
        await this.seedSymbol(sym);
        await new Promise((r) => setTimeout(r, 220));
      }
    } finally {
      this.seedQueueRunning = false;
    }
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
    // Weekend, NSE holiday aur CAS close (15:40) sab marketSession handle karta hai
    return isMarketSessionTime(Date.now());
  }

  private getIstMinutes(): number {
    return marketParts(Date.now()).minuteOfDay;
  }

  public updateCandleBuffer(symbol: string, quote: Quote, externalCandles?: SignalCandle[]) {
    if (externalCandles && externalCandles.length > 0) {
      this.candleBuffers.set(symbol, [...externalCandles]);
      return;
    }

    if (!quote || quote.ltp <= 0) return;

    const buffer = this.candleBuffers.get(symbol) || [];
    const nowSec = Math.floor(Date.now() / 1000);
    const candleTime = Math.floor(nowSec / 300) * 300; // 5-min bucket

    // quote.volume poore din ka cumulative volume hota hai -> candle volume = tick-to-tick difference
    const cum = quote.volume || 0;
    const prevCum = this.cumVolume.get(symbol);
    const volDelta = prevCum !== undefined && cum >= prevCum ? cum - prevCum : 0;
    if (cum > 0) this.cumVolume.set(symbol, cum);

    // NOTE: quote.high / quote.low DAY ka high/low hai, candle ka nahi -> candle sirf LTP se banao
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
      if (buffer.length > 100) buffer.shift();
    }
    this.candleBuffers.set(symbol, buffer);
  }

  public getCandles(symbol: string): SignalCandle[] {
    return this.candleBuffers.get(symbol) || [];
  }

  private updateFormingOrb(symbol: string, quote: Quote, istMinutes: number) {
    if (istMinutes < 555 || istMinutes >= 570) return;
    const existing = this.orbRanges.get(symbol);
    if (existing?.locked) return;
    const curHigh = existing
      ? Math.max(existing.high, quote.high || quote.ltp)
      : quote.high || quote.ltp;
    const curLow = existing
      ? Math.min(existing.low, quote.low || quote.ltp)
      : quote.low || quote.ltp;
    this.orbRanges.set(symbol, { high: curHigh, low: curLow, locked: false });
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
    const mins = this.getIstMinutes();
    if ((quote.oi ?? 0) > 0 && !this.baselineOi.has(quote.symbol)) {
      this.baselineOi.set(quote.symbol, quote.oi!);
    }
    this.updateCandleBuffer(quote.symbol, quote);
    this.updateFormingOrb(quote.symbol, quote, mins);
    // 09:30 ke baad kabhi bhi lock (pehle sirf 09:30-09:35 window tha)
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

    const istMins = this.getIstMinutes();
    const candles = this.getCandles(quote.symbol);
    if (updateBaseline && (quote.oi ?? 0) > 0 && !this.baselineOi.has(quote.symbol)) {
      this.baselineOi.set(quote.symbol, quote.oi!);
    }
    const baseOi = this.baselineOi.get(quote.symbol) ?? 0;

    const smc = evaluateSMC(quote, candles);
    const ict = evaluateICT(quote, candles);
    const vol = evaluateVolume(quote.symbol, quote, istMins);
    const smartMoney = evaluateSmartMoney(quote, vol.ratio, baseOi);
    const ema = evaluateEMA(quote, candles);
    const vwap = evaluateVWAP(quote, candles);
    const orb = evaluateORB(quote, istMins, this.orbRanges.get(quote.symbol));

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

    if (overall !== 'WAIT' && !this.getConfirmedTime(quote.symbol)) {
      const parts = marketParts(Date.now());
      const ampm = parts.hour >= 12 ? 'PM' : 'AM';
      const h12 = parts.hour % 12 || 12;
      const timeLabel = `@ ${String(h12).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')} ${ampm}`;
      this.setConfirmedTime(quote.symbol, timeLabel);
    }

    return {
      symbol: quote.symbol,
      ltp: quote.ltp,
      confirmedAt: this.getConfirmedTime(quote.symbol),
      overallStatus: overall,
      buildup: smartMoney.buildup,
      volumeSurgeRatio: vol.ratio,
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

// -------------------------------------------------------------------------
// THROTTLED ACTIONABLE SETUPS COMPUTATION (max 1 compute / 1500ms per pool)
// -------------------------------------------------------------------------
const setupCache = new Map<
  string,
  { at: number; liveCount: number; result: { inflow: ActionableTradeSetup[]; outflow: ActionableTradeSetup[] } }
>();

export function computeActionableSetups(
  quotes: Record<string, Quote>,
  trackedStocks: Array<{ symbol: string; name: string }>,
  persist = false
): { inflow: ActionableTradeSetup[]; outflow: ActionableTradeSetup[] } {
  const cacheKey = `${trackedStocks.length}:${trackedStocks[0]?.symbol || ''}`;
  const now = Date.now();
  const liveCount = trackedStocks.reduce((acc, s) => acc + (quotes[s.symbol]?.ltp > 0 ? 1 : 0), 0);
  const cached = setupCache.get(cacheKey);
  if (!persist && cached && now - cached.at < 1500 && cached.liveCount === liveCount && liveCount > 0) {
    return cached.result;
  }

  const isMarketHours = signalEngine.isWithinMarketHours();
  const todayStr = getTodayDateStr();

  const candidates: Array<{
    stock: { symbol: string; name: string };
    quote: Quote;
    analysis: StockDetailedAnalysis;
    score: number;
    ceCount: number;
    peCount: number;
  }> = [];

  trackedStocks.forEach((stock) => {
    const q = quotes[stock.symbol];
    if (q && q.ltp > 0) {
      const analysis = signalEngine.analyzeStock(q);
      const ceCount = analysis.rules.filter((r) => r.status === 'BUY CE').length;
      const peCount = analysis.rules.filter((r) => r.status === 'BUY PE').length;
      const isBullish = (q.changePct ?? 0) >= 0;

      const isFullConfirm =
        Boolean(analysis.confirmedAt) ||
        analysis.overallStatus === 'BUY CE' ||
        analysis.overallStatus === 'BUY PE';

      const score =
        (isFullConfirm ? 100 : 0) +
        (analysis.confirmedAt ? 50 : 0) +
        (isBullish ? ceCount * 15 : peCount * 15) +
        (analysis.volumeSurgeRatio >= 1.5 ? 25 : 0) +
        Math.min(25, Math.abs(q.changePct ?? 0) * 4);

      candidates.push({ stock, quote: q, analysis, score, ceCount, peCount });
    }
  });

  const journal = getStoredJournal();
  const completedIds = new Set(
    journal
      .filter((j) => j.stage === 'TARGET_HIT' || j.stage === 'SL_HIT')
      .map((j) => `${j.symbol}-${todayStr}-${j.type}`)
  );

  const INDEX_OPTS = new Set(['NIFTY', 'BANKNIFTY', 'SENSEX']);
  const LOT: Record<string, number> = { NIFTY: 65, BANKNIFTY: 30, SENSEX: 20 };

  const buildSetups = (list: typeof candidates, type: 'CE' | 'PE'): ActionableTradeSetup[] => {
    const available = list.filter((c) => !completedIds.has(`${c.stock.symbol}-${todayStr}-${type}`));

    const matchesSide = (c: (typeof candidates)[0]) =>
      type === 'CE'
        ? c.analysis.overallStatus === 'BUY CE' || Boolean(c.analysis.confirmedAt && (c.quote.changePct ?? 0) >= 0) || c.ceCount >= 3
        : c.analysis.overallStatus === 'BUY PE' || Boolean(c.analysis.confirmedAt && (c.quote.changePct ?? 0) < 0) || c.peCount >= 3;

    const isConfirmed = (c: (typeof candidates)[0]) =>
      type === 'CE'
        ? c.analysis.overallStatus === 'BUY CE' || (Boolean(c.analysis.confirmedAt) && (c.quote.changePct ?? 0) >= 0)
        : c.analysis.overallStatus === 'BUY PE' || (Boolean(c.analysis.confirmedAt) && (c.quote.changePct ?? 0) < 0);

    const isRetestWatch = (c: (typeof candidates)[0]) => {
      if (isConfirmed(c)) return false;
      return type === 'CE'
        ? c.ceCount >= 1 || c.analysis.volumeSurgeRatio >= 1.3 || (c.quote.changePct ?? 0) >= 0.25
        : c.peCount >= 1 || c.analysis.volumeSurgeRatio >= 1.3 || (c.quote.changePct ?? 0) <= -0.2;
    };

    const sortFn = (a: (typeof candidates)[0], b: (typeof candidates)[0]) =>
      b.score - a.score || Math.abs(b.quote.changePct ?? 0) - Math.abs(a.quote.changePct ?? 0);

    const confirmed = available.filter((c) => isConfirmed(c) && matchesSide(c)).sort(sortFn);
    const confirmedSyms = new Set(confirmed.map((c) => c.stock.symbol));
    const retestPool = available.filter((c) => isRetestWatch(c) && !confirmedSyms.has(c.stock.symbol)).sort(sortFn);
    const usedSyms = new Set<string>(confirmedSyms);
    const fillerPool = available.filter((c) => matchesSide(c) && !usedSyms.has(c.stock.symbol)).sort(sortFn);

    const ordered: Array<{ item: (typeof candidates)[0]; rank: number; stage: SetupStage }> = [];

    confirmed.slice(0, 2).forEach((item, i) => {
      ordered.push({ item, rank: i + 1, stage: 'TRIGGERED' });
      usedSyms.add(item.stock.symbol);
    });

    const need = 3 - ordered.length;
    const watchSources = [
      ...retestPool.filter((c) => !usedSyms.has(c.stock.symbol)),
      ...fillerPool.filter((c) => !usedSyms.has(c.stock.symbol)),
    ];

    for (let i = 0; i < need && i < watchSources.length; i++) {
      const item = watchSources[i];
      usedSyms.add(item.stock.symbol);
      ordered.push({ item, rank: ordered.length + 1, stage: isConfirmed(item) ? 'TRIGGERED' : 'WAITING_RETEST' });
    }

    if (ordered.length < 3 && confirmed.length > ordered.length) {
      for (const item of confirmed) {
        if (ordered.length >= 3) break;
        if (usedSyms.has(item.stock.symbol)) continue;
        usedSyms.add(item.stock.symbol);
        ordered.push({ item, rank: ordered.length + 1, stage: 'TRIGGERED' });
      }
    }

    const setups: ActionableTradeSetup[] = [];

    ordered.forEach(({ item, rank, stage: initialStage }) => {
      const ltp = item.quote.ltp;
      const id = `${item.stock.symbol}-${todayStr}-${type}`;
      const existing = journal.find((j) => j.id === id);

      let stage: SetupStage = initialStage;
      if (existing?.stage === 'WAITING_RETEST' && isConfirmed(item) && rank <= 2) stage = 'TRIGGERED';
      if (existing?.stage === 'TRIGGERED' || existing?.stage === 'TARGET_HIT' || existing?.stage === 'SL_HIT') {
        stage = existing.stage;
      }

      const symUpper = String(item.stock.symbol || '').toUpperCase();
      const isIndexOpt = INDEX_OPTS.has(symUpper);
      const atm = upstoxFeed.getAtmPremium(item.stock.symbol);
      const livePremium = type === 'CE' ? atm?.ceLtp || 0 : atm?.peLtp || 0;
      const strikeLabel = atm?.strike ? ` ATM ${atm.strike}` : '';

      const existingLooksLikeSpot =
        existing?.entryPrice != null &&
        (livePremium > 0.5 ? existing.entryPrice > livePremium * 2.5 : isIndexOpt && existing.entryPrice > 500);

      const premiumEntry =
        existing?.entryPrice && existing.entryPrice > 0.5 && !existingLooksLikeSpot && !(isIndexOpt && existing.entryPrice > 500)
          ? existing.entryPrice
          : livePremium > 0.5
          ? livePremium
          : 0;

      const usingPremium = premiumEntry > 0.5;
      if (isIndexOpt && !usingPremium) stage = 'WAITING_RETEST';

      const journalOk = existing && !existingLooksLikeSpot && !(isIndexOpt && (existing.entryPrice || 0) > 500) ? existing : undefined;
      const PREMIUM_SL_PCT = isIndexOpt ? 0.17 : 0.28;

      const entryPrice = usingPremium ? Number(premiumEntry.toFixed(2)) : isIndexOpt ? 0 : journalOk?.entryPrice ?? ltp;
      const riskUnit = usingPremium
        ? journalOk
          ? Math.max(Math.abs(journalOk.entryPrice - journalOk.stopLoss), 0.05)
          : Math.max(entryPrice * PREMIUM_SL_PCT, 0.05)
        : isIndexOpt
        ? 0
        : journalOk
        ? Math.max(Math.abs(journalOk.entryPrice - journalOk.stopLoss), 0.4)
        : Math.max(entryPrice * 0.006, 0.4);

      let sl = 0, t1 = 0, t2 = 0, t3 = 0;

      if (usingPremium) {
        sl = journalOk?.stopLoss ?? Number(Math.max(0.05, entryPrice - riskUnit).toFixed(2));
        if (isIndexOpt) {
          t1 = journalOk?.target1 ?? Number((entryPrice + riskUnit * 1.25).toFixed(2));
          t2 = journalOk?.target2 ?? Number((entryPrice + riskUnit * 2.0).toFixed(2));
          t3 = journalOk?.target3 ?? Number((entryPrice + riskUnit * 3.0).toFixed(2));
        } else {
          t1 = journalOk?.target1 ?? Number((entryPrice + entryPrice * 0.25).toFixed(2));
          t2 = journalOk?.target2 ?? Number((entryPrice + entryPrice * 0.4).toFixed(2));
          t3 = journalOk?.target3 ?? Number((entryPrice + entryPrice * 0.6).toFixed(2));
        }
      } else if (!isIndexOpt) {
        sl = journalOk?.stopLoss ?? Number((type === 'CE' ? entryPrice - riskUnit : entryPrice + riskUnit).toFixed(2));
        t1 = journalOk?.target1 ?? Number((type === 'CE' ? entryPrice + riskUnit : entryPrice - riskUnit).toFixed(2));
        t2 = journalOk?.target2 ?? Number((type === 'CE' ? entryPrice + riskUnit * 2 : entryPrice - riskUnit * 2).toFixed(2));
        t3 = journalOk?.target3 ?? Number((type === 'CE' ? entryPrice + riskUnit * 3 : entryPrice - riskUnit * 3).toFixed(2));
      }

      const markPrice = usingPremium && livePremium > 0 ? livePremium : ltp;
      const timeTag =
        existing?.timestamp ||
        item.analysis.confirmedAt ||
        (stage === 'WAITING_RETEST' ? '@ Watching' : isMarketHours ? '@ Live' : '@ Closed');

      let currentRR = 0;
      let pnlPct = 0;
      if (riskUnit > 0 && entryPrice > 0) {
        const diff = usingPremium || type === 'CE' ? markPrice - entryPrice : entryPrice - markPrice;
        currentRR = Number((diff / riskUnit).toFixed(1));
        pnlPct = Number(((diff / entryPrice) * 100).toFixed(2));
      }

      let exitReason = existing?.exitReason;
      let completedAt = existing?.completedAt;
      const nowTime = () =>
        new Date().toLocaleTimeString('en-US', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        });

      if (stage === 'TRIGGERED') {
        if (usingPremium) {
          if (markPrice <= sl) { stage = 'SL_HIT'; exitReason = 'Premium SL Hit'; completedAt = nowTime(); }
          else if (markPrice >= t3) { stage = 'TARGET_HIT'; exitReason = 'Premium T3 Hit'; completedAt = nowTime(); }
        } else if (type === 'CE') {
          if (markPrice <= sl) { stage = 'SL_HIT'; exitReason = 'Stop Loss Hit'; completedAt = nowTime(); }
          else if (markPrice >= t3) { stage = 'TARGET_HIT'; exitReason = 'Target 3 Achieved'; completedAt = nowTime(); }
        } else {
          if (markPrice >= sl) { stage = 'SL_HIT'; exitReason = 'Stop Loss Hit'; completedAt = nowTime(); }
          else if (markPrice <= t3) { stage = 'TARGET_HIT'; exitReason = 'Target 3 Achieved'; completedAt = nowTime(); }
        }
      }

      const isLiveTrade = stage === 'TRIGGERED' || stage === 'TARGET_HIT' || stage === 'SL_HIT';
      const highestRR = Math.max(existing?.highestRR ?? (isLiveTrade ? currentRR : 0), isLiveTrade ? currentRR : 0);

      const lot = LOT[symUpper] || 0;
      const lotHint = isIndexOpt && lot > 0 && usingPremium
        ? ` · Lot ${lot} · ≈₹${Math.round(entryPrice * lot)}`
        : isIndexOpt && lot > 0 ? ` · Lot ${lot}` : '';

      const setupTag =
        isIndexOpt && !usingPremium
          ? `Awaiting ATM option premium${lotHint}`
          : stage === 'WAITING_RETEST'
          ? `Retest watch${strikeLabel}${lotHint}`
          : usingPremium
          ? `${isIndexOpt ? 'Index ' : ''}Premium ${type}${strikeLabel}${lotHint}`
          : rank === 1 ? 'Institutional confirm #1' : rank === 2 ? 'Institutional confirm #2' : 'Institutional confirm';

      const trade: ActionableTradeSetup = {
        id,
        symbol: item.stock.symbol,
        name: item.stock.name,
        type,
        stage,
        rank,
        timestamp: timeTag,
        entryPrice,
        stopLoss: sl,
        target1: t1,
        target2: t2,
        target3: t3,
        currentLtp: usingPremium ? markPrice : ltp,
        currentRR: isLiveTrade ? currentRR : 0,
        highestRR: isLiveTrade ? highestRR : 0,
        pnlPct: isLiveTrade ? pnlPct : 0,
        setupTag,
        buildup: item.analysis.buildup,
        volumeSurgeRatio: item.analysis.volumeSurgeRatio,
        exitReason,
        completedAt,
      };

      if (persist) saveJournalRecord(trade);
      setups.push(trade);
    });

    return setups;
  };

  const inflowCandidates = [...candidates]
    .filter((x) => (x.quote.changePct ?? 0) >= 0 || x.ceCount >= 2 || x.analysis.overallStatus === 'BUY CE')
    .sort((a, b) => b.score - a.score || (b.quote.changePct ?? 0) - (a.quote.changePct ?? 0));

  const outflowCandidates = [...candidates]
    .filter((x) => (x.quote.changePct ?? 0) < 0 || x.peCount >= 1 || x.analysis.overallStatus === 'BUY PE')
    .sort((a, b) => b.score - a.score || (a.quote.changePct ?? 0) - (b.quote.changePct ?? 0));

  const result = {
    inflow: buildSetups(inflowCandidates, 'CE'),
    outflow: buildSetups(outflowCandidates, 'PE'),
  };

  setupCache.set(cacheKey, { at: now, liveCount, result });
  return result;
}

export function computeIndexOptionSetups(
  quotes: Record<string, Quote>,
  persist = false
): { inflow: ActionableTradeSetup[]; outflow: ActionableTradeSetup[] } {
  return computeActionableSetups(
    quotes,
    [
      { symbol: 'NIFTY', name: 'Nifty 50' },
      { symbol: 'BANKNIFTY', name: 'Bank Nifty' },
      { symbol: 'SENSEX', name: 'Sensex' },
    ],
    persist
  );
}