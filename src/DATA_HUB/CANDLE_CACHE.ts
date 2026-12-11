// src/DATA_HUB/CANDLE_CACHE.ts

import {
  fetchHistoryCandles,
  fetchIntradayCandles,
  type RawCandleTuple,
} from './CANDLES_API';
import type { Quote } from './MARKET_TYPES';

/**
 * ============================================================================
 * CENTRAL SHARED CANDLE CACHE & DUAL-LANE SEED ENGINE
 * Single Responsibility: 1m/5m Shared Candle Buffers, Real-Time Tick Resampler,
 * Dual-Lane Priority Seed Queue, and 09:15–09:30 IST ORB Range Lock.
 * 100% Spot Candles Only. Zero UI, Zero Fake Candles.
 * ============================================================================
 */

export interface CachedCandle {
  time: number; // Unix timestamp in seconds (bucket start)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface OrbRange {
  high: number;
  low: number;
  locked: boolean;
  dateKey: string;
}

type CandleUpdateListener = (symbol: string) => void;

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const MARKET_OPEN_MIN = 9 * 60 + 15;       // 09:15 IST (555)
const ORB_LOCK_MIN = 9 * 60 + 30;          // 09:30 IST (570)
const MARKET_CLOSE_MIN = 15 * 60 + 40;     // 15:40 IST (CAS close)

const MAX_1M_BARS = 1_500; // ~4 trading days of 1m bars
const MAX_5M_BARS = 400;   // ~5+ trading days of 5m bars

const MAX_WORKERS = 4;
const WORKER_SPACING_MS = 120;
const RATE_LIMIT_PAUSE_MS = 4_000;
const SEED_FRESH_MS = 15 * 60_000;
const SEED_COOLDOWN_MS = 60_000;

const ORB_STORAGE_PREFIX = 'sp_orb_range_v2_';

const EXPRESS_INDICES = new Set([
  'NIFTY',
  'BANKNIFTY',
  'SENSEX',
  'FINNIFTY',
  'MIDCPNIFTY',
]);

function getIstParts(epochMs: number): { dateKey: string; minuteOfDay: number } {
  const ist = new Date(epochMs + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ist.getUTCDate()).padStart(2, '0');
  return {
    dateKey: `${y}-${m}-${d}`,
    minuteOfDay: ist.getUTCHours() * 60 + ist.getUTCMinutes(),
  };
}

function normalizeTimestampMs(rawTs: string | number): number {
  if (typeof rawTs === 'number') {
    return rawTs > 1e12 ? rawTs : rawTs * 1000;
  }
  const parsed = Date.parse(String(rawTs));
  return Number.isFinite(parsed) ? parsed : NaN;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

class SharedCandleCacheEngine {
  private buffers1m = new Map<string, CachedCandle[]>();
  private buffers5m = new Map<string, CachedCandle[]>();
  private orbRanges = new Map<string, OrbRange>();
  private instrumentKeyMap = new Map<string, string>();

  private seededAt = new Map<string, number>();
  private cumVolumeBySymbol = new Map<string, { dateKey: string; vol: number }>();

  // Dual-Lane Worker Queue (Express Lane for Indices + Focus, Normal Lane for Movers)
  private expressQueue: string[] = [];
  private normalQueue: string[] = [];
  private inFlightSeeds = new Map<string, { promise: Promise<void>; resolve: () => void }>();
  private activeWorkers = 0;
  private rateLimitUntilMs = 0;

  private listeners = new Set<CandleUpdateListener>();
  private orbPersistTimer: ReturnType<typeof setTimeout> | null = null;
  private todayDateKey = getIstParts(Date.now()).dateKey;

  constructor() {
    this.cleanupOldOrbStorage();
    this.loadPersistedOrbs();
  }

  /**
   * Registers symbol -> Upstox instrumentKey mapping (called once from MASTER_INDICES & MASTER_STOCKS).
   */
  public registerInstrumentKeys(entries: ReadonlyArray<{ symbol: string; instrumentKey: string }>): void {
    for (let i = 0; i < entries.length; i++) {
      const sym = entries[i].symbol.toUpperCase().trim();
      const key = entries[i].instrumentKey.trim();
      if (sym && key) {
        this.instrumentKeyMap.set(sym, key);
      }
    }
  }

  public getInstrumentKey(symbol: string): string | null {
    return this.instrumentKeyMap.get(symbol.toUpperCase().trim()) ?? null;
  }

  public subscribe(listener: CandleUpdateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(symbol: string): void {
    this.listeners.forEach((fn) => {
      try {
        fn(symbol);
      } catch {
        // isolate subscriber errors
      }
    });
  }

  private checkDayRollover(): void {
    const currentKey = getIstParts(Date.now()).dateKey;
    if (currentKey !== this.todayDateKey) {
      this.todayDateKey = currentKey;
      this.orbRanges.clear();
      this.cumVolumeBySymbol.clear();
      this.cleanupOldOrbStorage();
    }
  }

  private cleanupOldOrbStorage(): void {
    if (typeof window === 'undefined') return;
    try {
      const keepKey = `${ORB_STORAGE_PREFIX}${this.todayDateKey}`;
      const stale: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(ORB_STORAGE_PREFIX) && k !== keepKey) {
          stale.push(k);
        }
      }
      for (let i = 0; i < stale.length; i++) {
        localStorage.removeItem(stale[i]);
      }
    } catch {
      // ignore storage restrictions
    }
  }

  private loadPersistedOrbs(): void {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(`${ORB_STORAGE_PREFIX}${this.todayDateKey}`);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, OrbRange>;
      if (!parsed || typeof parsed !== 'object') return;
      for (const [sym, r] of Object.entries(parsed)) {
        if (
          r &&
          r.locked &&
          r.dateKey === this.todayDateKey &&
          typeof r.high === 'number' &&
          typeof r.low === 'number' &&
          r.high > 0 &&
          r.low > 0
        ) {
          this.orbRanges.set(sym.toUpperCase(), r);
        }
      }
    } catch {
      // ignore corrupt cache
    }
  }

  private scheduleOrbPersist(): void {
    if (typeof window === 'undefined' || this.orbPersistTimer !== null) return;
    this.orbPersistTimer = setTimeout(() => {
      this.orbPersistTimer = null;
      try {
        const payload: Record<string, OrbRange> = {};
        this.orbRanges.forEach((val, key) => {
          if (val.locked && val.dateKey === this.todayDateKey) {
            payload[key] = val;
          }
        });
        localStorage.setItem(
          `${ORB_STORAGE_PREFIX}${this.todayDateKey}`,
          JSON.stringify(payload)
        );
      } catch {
        // ignore quota errors
      }
    }, 800);
  }

  /**
   * Enqueues a symbol for 1m + 5m dual-resolution seeding via the Dual-Lane Worker Pool.
   */
  public seedSymbol(
    symbol: string,
    explicitKey?: string,
    priority = false
  ): Promise<void> {
    const clean = symbol.toUpperCase().trim();
    if (explicitKey) {
      this.instrumentKeyMap.set(clean, explicitKey.trim());
    }
    if (!this.instrumentKeyMap.has(clean)) {
      return Promise.resolve();
    }

    const now = Date.now();
    const existing5m = this.buffers5m.get(clean) ?? [];
    const lastSeed = this.seededAt.get(clean) ?? 0;

    if (existing5m.length >= 60 && now - lastSeed < SEED_FRESH_MS) {
      return Promise.resolve();
    }
    if (lastSeed > 0 && now - lastSeed < SEED_COOLDOWN_MS && existing5m.length >= 15) {
      return Promise.resolve();
    }

    const isExpress = priority || EXPRESS_INDICES.has(clean);
    const existingPending = this.inFlightSeeds.get(clean);

    if (existingPending) {
      if (isExpress) {
        const normIdx = this.normalQueue.indexOf(clean);
        if (normIdx >= 0) {
          this.normalQueue.splice(normIdx, 1);
          this.expressQueue.push(clean);
        } else if (priority) {
          const expIdx = this.expressQueue.indexOf(clean);
          if (expIdx > 0) {
            this.expressQueue.splice(expIdx, 1);
            this.expressQueue.unshift(clean);
          }
        }
      }
      return existingPending.promise;
    }

    let resolveFn!: () => void;
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve;
    });
    this.inFlightSeeds.set(clean, { promise, resolve: resolveFn });

    if (priority) {
      this.expressQueue.unshift(clean);
    } else if (isExpress) {
      this.expressQueue.push(clean);
    } else {
      this.normalQueue.push(clean);
    }

    this.pumpWorkers();
    return promise;
  }

  public async seedBatch(
    symbols: string[],
    priority = false
  ): Promise<void> {
    const unique = Array.from(
      new Set(symbols.map((s) => s.toUpperCase().trim()).filter(Boolean))
    );
    await Promise.all(unique.map((s) => this.seedSymbol(s, undefined, priority)));
  }

  private pumpWorkers(): void {
    while (
      this.activeWorkers < MAX_WORKERS &&
      (this.expressQueue.length > 0 || this.normalQueue.length > 0)
    ) {
      this.activeWorkers += 1;
      void this.runWorkerLoop();
    }
  }

  private async runWorkerLoop(): Promise<void> {
    try {
      while (this.expressQueue.length > 0 || this.normalQueue.length > 0) {
        const now = Date.now();
        if (this.rateLimitUntilMs > now) {
          await sleep(this.rateLimitUntilMs - now);
        }

        const sym = this.expressQueue.shift() ?? this.normalQueue.shift();
        if (!sym) break;

        try {
          await this.fetchAndPopulateDualBuffers(sym);
        } finally {
          const pending = this.inFlightSeeds.get(sym);
          if (pending) {
            this.inFlightSeeds.delete(sym);
            pending.resolve();
          }
        }

        if (this.expressQueue.length > 0 || this.normalQueue.length > 0) {
          await sleep(WORKER_SPACING_MS);
        }
      }
    } finally {
      this.activeWorkers = Math.max(0, this.activeWorkers - 1);
      if (this.expressQueue.length > 0 || this.normalQueue.length > 0) {
        this.pumpWorkers();
      }
    }
  }

  private async fetchAndPopulateDualBuffers(symbol: string): Promise<void> {
    const key = this.instrumentKeyMap.get(symbol);
    if (!key) return;

    this.checkDayRollover();
    const now = Date.now();
    this.seededAt.set(symbol, now);

    const toDate = getIstParts(now).dateKey;
    const fromDate = getIstParts(now - 10 * DAY_MS).dateKey;

    const [histRes, intraRes] = await Promise.all([
      fetchHistoryCandles(key, '1minute', toDate, fromDate).catch(() => ({
        ok: false,
        status: 0,
        candles: [] as RawCandleTuple[],
      })),
      fetchIntradayCandles(key, '1minute').catch(() => ({
        ok: false,
        status: 0,
        candles: [] as RawCandleTuple[],
      })),
    ]);

    // Adaptive 429 rate-limit backoff across all workers
    if (histRes.status === 429 || intraRes.status === 429) {
      this.rateLimitUntilMs = Date.now() + RATE_LIMIT_PAUSE_MS;
      this.seededAt.delete(symbol);
      return;
    }

    const combined: RawCandleTuple[] = [];
    if (histRes.ok && histRes.candles.length > 0) {
      for (let i = 0; i < histRes.candles.length; i++) combined.push(histRes.candles[i]);
    }
    if (intraRes.ok && intraRes.candles.length > 0) {
      for (let i = 0; i < intraRes.candles.length; i++) combined.push(intraRes.candles[i]);
    }

    if (combined.length === 0) return;

    const map1m = new Map<number, CachedCandle>();
    const map5m = new Map<number, CachedCandle>();

    let orbHigh = -Infinity;
    let orbLow = Infinity;
    let hasOrbData = false;

    // Parse and sort raw 1m rows chronologically
    const cleanRows: Array<{
      sec: number;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
      dateKey: string;
      minuteOfDay: number;
    }> = [];

    for (let i = 0; i < combined.length; i++) {
      const row = combined[i];
      if (!Array.isArray(row) || row.length < 5) continue;

      const ms = normalizeTimestampMs(row[0]);
      const open = Number(row[1]);
      const high = Number(row[2]);
      const low = Number(row[3]);
      const close = Number(row[4]);
      const volume = Number(row[5] ?? 0);

      if (!Number.isFinite(ms) || !(open > 0) || !(close > 0) || !(high >= low)) continue;

      const parts = getIstParts(ms);
      if (parts.minuteOfDay < MARKET_OPEN_MIN || parts.minuteOfDay > MARKET_CLOSE_MIN) {
        continue;
      }

      cleanRows.push({
        sec: Math.floor(ms / 1000),
        open,
        high,
        low,
        close,
        volume: Number.isFinite(volume) && volume > 0 ? volume : 0,
        dateKey: parts.dateKey,
        minuteOfDay: parts.minuteOfDay,
      });
    }

    cleanRows.sort((a, b) => a.sec - b.sec);

    for (let i = 0; i < cleanRows.length; i++) {
      const r = cleanRows[i];

      // Capture Today's 09:15–09:30 IST Opening Range (ORB)
      if (
        r.dateKey === this.todayDateKey &&
        r.minuteOfDay >= MARKET_OPEN_MIN &&
        r.minuteOfDay < ORB_LOCK_MIN
      ) {
        if (r.high > orbHigh) orbHigh = r.high;
        if (r.low < orbLow) orbLow = r.low;
        hasOrbData = true;
      }

      // 1-minute bucket
      const bucket1m = Math.floor(r.sec / 60) * 60;
      const prev1m = map1m.get(bucket1m);
      if (prev1m) {
        prev1m.high = Math.max(prev1m.high, r.high);
        prev1m.low = Math.min(prev1m.low, r.low);
        prev1m.close = r.close;
        prev1m.volume = Math.max(prev1m.volume, r.volume);
      } else {
        map1m.set(bucket1m, {
          time: bucket1m,
          open: r.open,
          high: r.high,
          low: r.low,
          close: r.close,
          volume: r.volume,
        });
      }

      // 5-minute aggregated bucket
      const bucket5m = Math.floor(r.sec / 300) * 300;
      const prev5m = map5m.get(bucket5m);
      if (prev5m) {
        prev5m.high = Math.max(prev5m.high, r.high);
        prev5m.low = Math.min(prev5m.low, r.low);
        prev5m.close = r.close;
        prev5m.volume += r.volume;
      } else {
        map5m.set(bucket5m, {
          time: bucket5m,
          open: r.open,
          high: r.high,
          low: r.low,
          close: r.close,
          volume: r.volume,
        });
      }
    }

    // Merge any newer live tick bars already in memory so live ticks are never overwritten
    const mergeLiveTail = (
      map: Map<number, CachedCandle>,
      liveExisting: CachedCandle[] | undefined,
      maxBars: number
    ): CachedCandle[] => {
      if (liveExisting && liveExisting.length > 0) {
        for (let i = 0; i < liveExisting.length; i++) {
          const live = liveExisting[i];
          const seeded = map.get(live.time);
          if (seeded) {
            seeded.high = Math.max(seeded.high, live.high);
            seeded.low = Math.min(seeded.low, live.low);
            seeded.close = live.close;
            seeded.volume = Math.max(seeded.volume, live.volume);
          } else {
            map.set(live.time, live);
          }
        }
      }
      return Array.from(map.values())
        .sort((a, b) => a.time - b.time)
        .slice(-maxBars);
    };

    if (map1m.size > 0) {
      this.buffers1m.set(
        symbol,
        mergeLiveTail(map1m, this.buffers1m.get(symbol), MAX_1M_BARS)
      );
    }
    if (map5m.size > 0) {
      this.buffers5m.set(
        symbol,
        mergeLiveTail(map5m, this.buffers5m.get(symbol), MAX_5M_BARS)
      );
    }

    // Lock ORB if 09:30 IST has passed
    if (hasOrbData && orbHigh > 0 && orbLow < Infinity) {
      const existingOrb = this.orbRanges.get(symbol);
      if (!existingOrb?.locked) {
        const nowMin = getIstParts(Date.now()).minuteOfDay;
        const locked = nowMin >= ORB_LOCK_MIN;
        this.orbRanges.set(symbol, {
          high: orbHigh,
          low: orbLow,
          locked,
          dateKey: this.todayDateKey,
        });
        if (locked) this.scheduleOrbPersist();
      }
    }

    this.notify(symbol);
  }

  /**
   * Real-time O(1) Tick-to-Candle Aggregator for both 1m and 5m forming bars + live ORB update.
   */
  public ingestQuote(quote: Quote): void {
    if (!quote || !(quote.ltp > 0)) return;
    this.checkDayRollover();

    const sym = quote.symbol.toUpperCase().trim();
    const nowMs = Date.now();
    const parts = getIstParts(nowMs);

    // Ignore ticks outside trading session window for candle formation
    if (parts.minuteOfDay < MARKET_OPEN_MIN || parts.minuteOfDay > MARKET_CLOSE_MIN) {
      return;
    }

    // Compute accurate per-tick volume delta from cumulative day volume
    let volDelta = 0;
    const cumVol = quote.volume || 0;
    if (cumVol > 0) {
      const prevRec = this.cumVolumeBySymbol.get(sym);
      if (prevRec && prevRec.dateKey === parts.dateKey && cumVol >= prevRec.vol) {
        volDelta = cumVol - prevRec.vol;
      }
      this.cumVolumeBySymbol.set(sym, { dateKey: parts.dateKey, vol: cumVol });
    }

    const nowSec = Math.floor(nowMs / 1000);
    const updateBucket = (
      store: Map<string, CachedCandle[]>,
      bucketSec: number,
      maxBars: number
    ) => {
      const bTime = Math.floor(nowSec / bucketSec) * bucketSec;
      let arr = store.get(sym);
      if (!arr) {
        arr = [];
        store.set(sym, arr);
      }

      const last = arr[arr.length - 1];
      if (last && last.time === bTime) {
        last.high = Math.max(last.high, quote.ltp);
        last.low = Math.min(last.low, quote.ltp);
        last.close = quote.ltp;
        last.volume += volDelta;
      } else if (!last || bTime > last.time) {
        arr.push({
          time: bTime,
          open: quote.ltp,
          high: quote.ltp,
          low: quote.ltp,
          close: quote.ltp,
          volume: volDelta,
        });
        if (arr.length > maxBars) arr.shift();
      }
    };

    updateBucket(this.buffers1m, 60, MAX_1M_BARS);
    updateBucket(this.buffers5m, 300, MAX_5M_BARS);

    // Live ORB tracking during 09:15–09:30 IST
    const existingOrb = this.orbRanges.get(sym);
    if (parts.minuteOfDay >= MARKET_OPEN_MIN && parts.minuteOfDay < ORB_LOCK_MIN) {
      if (!existingOrb?.locked) {
        const hi = Math.max(existingOrb?.high ?? -Infinity, quote.high || quote.ltp, quote.ltp);
        const lo = Math.min(existingOrb?.low ?? Infinity, quote.low || quote.ltp, quote.ltp);
        this.orbRanges.set(sym, {
          high: hi,
          low: lo,
          locked: false,
          dateKey: parts.dateKey,
        });
      }
    } else if (parts.minuteOfDay >= ORB_LOCK_MIN && existingOrb && !existingOrb.locked) {
      this.orbRanges.set(sym, { ...existingOrb, locked: true });
      this.scheduleOrbPersist();
    }
  }

  public ingestQuoteBatch(batch: Record<string, Quote>): void {
    const values = Object.values(batch);
    for (let i = 0; i < values.length; i++) {
      this.ingestQuote(values[i]);
    }
  }

  public getCandles1m(symbol: string): CachedCandle[] {
    return this.buffers1m.get(symbol.toUpperCase().trim()) ?? [];
  }

  public getCandles5m(symbol: string): CachedCandle[] {
    return this.buffers5m.get(symbol.toUpperCase().trim()) ?? [];
  }

  public getOrbRange(symbol: string): OrbRange | null {
    return this.orbRanges.get(symbol.toUpperCase().trim()) ?? null;
  }

  public hasReadyCandles(symbol: string, minBars5m = 15): boolean {
    return this.getCandles5m(symbol).length >= minBars5m;
  }

  public clear(): void {
    this.buffers1m.clear();
    this.buffers5m.clear();
    this.orbRanges.clear();
    this.seededAt.clear();
    this.cumVolumeBySymbol.clear();
    this.expressQueue = [];
    this.normalQueue = [];
  }
}

export const candleCache = new SharedCandleCacheEngine();