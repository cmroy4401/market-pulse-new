// src/DATA_HUB/CANDLE_CACHE.ts

import { isAbortError, isBrowserOnline } from './API_CONFIG';
import {
  fetchHistoryCandles,
  fetchIntradayCandles,
  type RawCandleTuple,
} from './CANDLES_API';
import {
  CORE_EXPRESS_INDEX_SYMBOLS,
  resolveIndexSymbol,
} from './MASTER_INDICES';
import { resolveStockSymbol } from './MASTER_STOCKS';
import type { Quote, SessionActivePredicate } from './MARKET_TYPES';

/**
 * ============================================================================
 * CENTRAL SHARED CANDLE CACHE & DUAL-LANE SEED ENGINE
 * Single Responsibility: 1m/5m Shared Candle Buffers (O(1) Ring Buffers),
 * O(1) Direct Forming Bar Accessor, O(1) Memoized IST Session-Anchored
 * Multi-Timeframe Resampler (1m/3m/5m/15m/30m/60m/1440m Daily), Real-Time Tick
 * Aggregator (with Muhurat session support & stale-trade guard), Abortable
 * Dual-Lane Priority Seed Queue, and Completeness-Verified ORB Range Lock.
 *
 * Benchmarked Patterns:
 *   1. LMAX Disruptor: O(1) Circular Ring Buffer avoiding GC pauses.
 *   2. CCXT Pro: Identity-safe async seed workers & timestamp-guarded live merge.
 *   3. TradingView Pine: Session-anchored multi-timeframe bar consolidation (09:15 IST).
 *   4. QuantConnect Lean: Dual-lane priority queue + completeness-verified ORB lock.
 *
 * 100% Spot Candles Only. Zero UI, Zero Fake Candles, Zero Double-Counted Volume.
 * ============================================================================
 */

export type ResampleTimeframeMin = 1 | 3 | 5 | 15 | 30 | 60 | 1440;

export interface CachedCandle {
  time: number; // Unix timestamp in seconds (bucket start)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface OrbRange {
  readonly high: number;
  readonly low: number;
  readonly locked: boolean;
  readonly dateKey: string;
}

export interface CandleCacheStats {
  readonly symbols1m: number;
  readonly symbols5m: number;
  readonly queuedExpress: number;
  readonly queuedNormal: number;
  readonly activeWorkers: number;
  readonly orbLockedCount: number;
}

type CandleUpdateListener = (symbol: string) => void;

const IST_OFFSET_SEC = 330 * 60;
const IST_OFFSET_MS = IST_OFFSET_SEC * 1_000;
const DAY_MS = 86_400_000;
const MARKET_OPEN_MIN = 9 * 60 + 15; // 09:15 IST (555)
const ORB_LOCK_MIN = 9 * 60 + 30; // 09:30 IST (570)
const MARKET_CLOSE_MIN = 15 * 60 + 40; // 15:40 IST (CAS derivatives close)
const STALE_TRADE_WINDOW_MS = 300_000; // 5 minutes
const FUTURE_CLOCK_SKEW_MS = 30_000;

const MAX_1M_BARS = 2250;
const MAX_5M_BARS = 450;

const MAX_WORKERS = 4;
const WORKER_SPACING_MS = 120;
const RATE_LIMIT_PAUSE_MS = 4_000;
const SEED_FRESH_MS = 15 * 60_000;
const SEED_COOLDOWN_MS = 60_000;

const ORB_STORAGE_PREFIX = 'sp_orb_range_v2_';

const EXPRESS_INDICES_SET = new Set<string>(CORE_EXPRESS_INDEX_SYMBOLS);

const NSE_HOLIDAY_INTS = new Set<number>([
  20250226, 20250314, 20250331, 20250410, 20250414, 20250418, 20250501,
  20250815, 20250827, 20251002, 20251021, 20251022, 20251105, 20251225,
  20260115, 20260126, 20260303, 20260326, 20260331, 20260403, 20260414,
  20260501, 20260528, 20260626, 20260914, 20261002, 20261020, 20261110,
  20261124, 20261225, 20270126, 20270308, 20270322, 20270414, 20270416,
  20270420, 20270815, 20270905, 20271002, 20271018, 20271029, 20271225,
]);

/**
 * High-Performance O(1) Circular Ring Buffer (LMAX Disruptor Pattern)
 */
class CandleRingBuffer {
  private buffer: CachedCandle[];
  private head = 0;
  private tail = 0;
  private isFull = false;

  constructor(private capacity: number) {
    this.buffer = new Array<CachedCandle>(capacity);
  }

  public push(item: CachedCandle): void {
    this.buffer[this.head] = item;
    this.head = (this.head + 1) % this.capacity;
    if (this.isFull) {
      this.tail = this.head;
    } else if (this.head === 0) {
      this.isFull = true;
    }
  }

  public updateLast(item: CachedCandle): void {
    if (this.length() === 0) {
      this.push(item);
      return;
    }
    const lastIdx = this.head === 0 ? this.capacity - 1 : this.head - 1;
    this.buffer[lastIdx] = item;
  }

  public getLast(): CachedCandle | undefined {
    if (this.length() === 0) return undefined;
    const lastIdx = this.head === 0 ? this.capacity - 1 : this.head - 1;
    return this.buffer[lastIdx];
  }

  public length(): number {
    return this.isFull ? this.capacity : this.head;
  }

  public toArray(): CachedCandle[] {
    const len = this.length();
    const out = new Array<CachedCandle>(len);
    if (!this.isFull) {
      for (let i = 0; i < this.head; i++) {
        out[i] = { ...this.buffer[i] };
      }
      return out;
    }
    let idx = 0;
    for (let i = this.tail; i < this.capacity; i++) {
      out[idx++] = { ...this.buffer[i] };
    }
    for (let i = 0; i < this.tail; i++) {
      out[idx++] = { ...this.buffer[i] };
    }
    return out;
  }
}

function canonicalizeSymbol(symbol: string): string {
  const clean = (symbol || '').trim();
  if (!clean) return '';
  return (
    resolveIndexSymbol(clean) ??
    resolveStockSymbol(clean) ??
    clean.toUpperCase()
  );
}

function getIstParts(epochMs: number): {
  dateKey: string;
  dateInt: number;
  weekday: number;
  minuteOfDay: number;
} {
  const ist = new Date(epochMs + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = ist.getUTCMonth() + 1;
  const d = ist.getUTCDate();
  return {
    dateKey: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
    dateInt: y * 10000 + m * 100 + d,
    weekday: ist.getUTCDay(),
    minuteOfDay: ist.getUTCHours() * 60 + ist.getUTCMinutes(),
  };
}

function defaultIsSessionActiveIst(epochMs = Date.now()): boolean {
  const parts = getIstParts(epochMs);
  if (parts.weekday === 0 || parts.weekday === 6) return false;
  if (NSE_HOLIDAY_INTS.has(parts.dateInt)) return false;
  return (
    parts.minuteOfDay >= MARKET_OPEN_MIN &&
    parts.minuteOfDay <= MARKET_CLOSE_MIN
  );
}

function normalizeTimestampMs(rawTs: string | number): number {
  if (typeof rawTs === 'number') {
    return rawTs > 1e12 ? rawTs : rawTs * 1000;
  }
  const parsed = Date.parse(String(rawTs));
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

/**
 * Anchors intraday candle buckets strictly to NSE's 09:15 IST market open
 * and handles Daily 1440m session day-start buckets.
 */
function sessionBucketStartSec(
  timeSec: number,
  tfMinutes: ResampleTimeframeMin
): number {
  if (tfMinutes === 1) return Math.floor(timeSec / 60) * 60;
  const istSec = timeSec + IST_OFFSET_SEC;
  const istDayStart = Math.floor(istSec / 86_400) * 86_400;

  if (tfMinutes === 1440) {
    return istDayStart - IST_OFFSET_SEC;
  }

  const stepSec = tfMinutes * 60;
  const sessionOpenIst = istDayStart + MARKET_OPEN_MIN * 60;
  const offset = istSec - sessionOpenIst;
  if (offset <= 0) return sessionOpenIst - IST_OFFSET_SEC;
  return (
    sessionOpenIst + Math.floor(offset / stepSec) * stepSec - IST_OFFSET_SEC
  );
}

const sleep = (ms: number): Promise<void> =>
  new Promise<void>((resolve) => globalThis.setTimeout(resolve, ms));

class SharedCandleCacheEngine {
  private buffers1m = new Map<string, CandleRingBuffer>();
  private buffers5m = new Map<string, CandleRingBuffer>();
  private bufferVersionBySymbol = new Map<string, number>();
  private resampledMemo = new Map<
    string,
    { version: number; candles: CachedCandle[] }
  >();

  private orbRanges = new Map<string, OrbRange>();
  private instrumentKeyMap = new Map<string, string>();

  private seededAt = new Map<string, number>();
  private cumVolumeBySymbol = new Map<
    string,
    { dateKey: string; vol: number }
  >();
  private retried429 = new Set<string>();

  private expressQueue: string[] = [];
  private normalQueue: string[] = [];
  private inFlightSeeds = new Map<
    string,
    { promise: Promise<void>; resolve: () => void }
  >();
  private activeWorkers = 0;
  private rateLimitUntilMs = 0;
  private seedAbortController = new AbortController();

  private sessionPredicate: SessionActivePredicate = defaultIsSessionActiveIst;
  private listeners = new Set<CandleUpdateListener>();
  private orbPersistTimer: ReturnType<typeof globalThis.setTimeout> | null =
    null;
  private todayDateKey = getIstParts(Date.now()).dateKey;

  constructor() {
    this.cleanupOldOrbStorage();
    this.loadPersistedOrbs();
  }

  public setSessionActivePredicate(predicate: SessionActivePredicate): void {
    this.sessionPredicate = predicate;
  }

  private bumpBufferVersion(symbol: string): number {
    const next = (this.bufferVersionBySymbol.get(symbol) ?? 0) + 1;
    this.bufferVersionBySymbol.set(symbol, next);
    return next;
  }

  public registerInstrumentKeys(
    entries: ReadonlyArray<{ symbol: string; instrumentKey: string }>
  ): void {
    for (let i = 0; i < entries.length; i++) {
      const sym = canonicalizeSymbol(entries[i].symbol);
      const key = (entries[i].instrumentKey || '').trim();
      if (sym && key) {
        this.instrumentKeyMap.set(sym, key);
      }
    }
  }

  public getInstrumentKey(symbol: string): string | null {
    return this.instrumentKeyMap.get(canonicalizeSymbol(symbol)) ?? null;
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
        // Isolate subscriber errors
      }
    });
  }

  private checkDayRollover(): void {
    const currentKey = getIstParts(Date.now()).dateKey;
    if (currentKey !== this.todayDateKey) {
      this.todayDateKey = currentKey;
      this.orbRanges.clear();
      this.cumVolumeBySymbol.clear();
      this.seededAt.clear();
      this.retried429.clear();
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
      // Ignore storage restrictions
    }
  }

  private loadPersistedOrbs(): void {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(
        `${ORB_STORAGE_PREFIX}${this.todayDateKey}`
      );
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
          this.orbRanges.set(canonicalizeSymbol(sym), r);
        }
      }
    } catch {
      // Ignore corrupt cache
    }
  }

  private scheduleOrbPersist(): void {
    if (typeof window === 'undefined' || this.orbPersistTimer !== null) return;
    this.orbPersistTimer = globalThis.setTimeout(() => {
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
        // Ignore quota errors
      }
    }, 800);
  }

  public seedSymbol(
    symbol: string,
    explicitKey?: string,
    priority = false
  ): Promise<void> {
    if (!isBrowserOnline()) return Promise.resolve();

    const clean = canonicalizeSymbol(symbol);
    if (!clean) return Promise.resolve();
    if (explicitKey && explicitKey.trim()) {
      this.instrumentKeyMap.set(clean, explicitKey.trim());
    }
    if (!this.instrumentKeyMap.has(clean)) {
      return Promise.resolve();
    }

    const now = Date.now();
    const existing5m = this.buffers5m.get(clean);
    const existingCount = existing5m ? existing5m.length() : 0;
    const lastSeed = this.seededAt.get(clean) ?? 0;

    if (existingCount >= 60 && now - lastSeed < SEED_FRESH_MS) {
      return Promise.resolve();
    }
    if (
      lastSeed > 0 &&
      now - lastSeed < SEED_COOLDOWN_MS &&
      existingCount >= 15
    ) {
      return Promise.resolve();
    }

    if (this.seedAbortController.signal.aborted) {
      this.seedAbortController = new AbortController();
    }

    const isExpress = priority || EXPRESS_INDICES_SET.has(clean);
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
    symbols: readonly string[],
    priority = false
  ): Promise<void> {
    const unique = Array.from(
      new Set(symbols.map((s) => canonicalizeSymbol(s)).filter(Boolean))
    );
    await Promise.all(unique.map((s) => this.seedSymbol(s, undefined, priority)));
  }

  public abortPendingSeeds(): void {
    this.expressQueue = [];
    this.normalQueue = [];
    if (!this.seedAbortController.signal.aborted) {
      this.seedAbortController.abort(
        new DOMException('Candle seed queue aborted.', 'AbortError')
      );
    }
    this.seedAbortController = new AbortController();
    this.inFlightSeeds.forEach((entry) => entry.resolve());
    this.inFlightSeeds.clear();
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
    const currentSignal = this.seedAbortController.signal;
    try {
      while (
        !currentSignal.aborted &&
        isBrowserOnline() &&
        (this.expressQueue.length > 0 || this.normalQueue.length > 0)
      ) {
        const now = Date.now();
        if (this.rateLimitUntilMs > now) {
          await sleep(this.rateLimitUntilMs - now);
          if (currentSignal.aborted || !isBrowserOnline()) break;
        }

        const sym = this.expressQueue.shift() ?? this.normalQueue.shift();
        if (!sym) break;

        // Capture exact pending flight reference before await so an old aborted
        // worker never resolves/deletes a newer seedSymbol() flight for `sym`.
        const myPending = this.inFlightSeeds.get(sym);
        let requeuedForRetry = false;

        try {
          const outcome = await this.fetchAndPopulateDualBuffers(
            sym,
            currentSignal
          );
          if (outcome === 'retry-429' && !currentSignal.aborted) {
            requeuedForRetry = true;
            if (EXPRESS_INDICES_SET.has(sym)) {
              this.expressQueue.push(sym);
            } else {
              this.normalQueue.push(sym);
            }
          }
        } finally {
          if (
            !requeuedForRetry &&
            myPending &&
            this.inFlightSeeds.get(sym) === myPending
          ) {
            this.inFlightSeeds.delete(sym);
            myPending.resolve();
          }
        }

        if (
          !currentSignal.aborted &&
          isBrowserOnline() &&
          (this.expressQueue.length > 0 || this.normalQueue.length > 0)
        ) {
          await sleep(WORKER_SPACING_MS);
        }
      }
    } finally {
      this.activeWorkers = Math.max(0, this.activeWorkers - 1);
      if (
        !currentSignal.aborted &&
        isBrowserOnline() &&
        (this.expressQueue.length > 0 || this.normalQueue.length > 0)
      ) {
        this.pumpWorkers();
      }
    }
  }

  private async fetchAndPopulateDualBuffers(
    symbol: string,
    signal: AbortSignal
  ): Promise<'ok' | 'retry-429'> {
    if (signal.aborted || !isBrowserOnline()) return 'ok';
    const key = this.instrumentKeyMap.get(symbol);
    if (!key) return 'ok';

    this.checkDayRollover();
    const now = Date.now();
    this.seededAt.set(symbol, now);

    const toDate = getIstParts(now).dateKey;
    const fromDate = getIstParts(now - 14 * DAY_MS).dateKey;

    const [histRes, intraRes] = await Promise.all([
      fetchHistoryCandles(key, '1minute', toDate, fromDate, signal).catch(
        (err) => {
          if (isAbortError(err)) {
            return {
              ok: false,
              status: 0,
              candles: [] as RawCandleTuple[],
            };
          }
          return { ok: false, status: 0, candles: [] as RawCandleTuple[] };
        }
      ),
      fetchIntradayCandles(key, '1minute', signal).catch((err) => {
        if (isAbortError(err)) {
          return {
            ok: false,
            status: 0,
            candles: [] as RawCandleTuple[],
          };
        }
        return { ok: false, status: 0, candles: [] as RawCandleTuple[] };
      }),
    ]);

    if (signal.aborted) {
      this.seededAt.delete(symbol);
      return 'ok';
    }

    if (histRes.status === 429 || intraRes.status === 429) {
      this.rateLimitUntilMs = Date.now() + RATE_LIMIT_PAUSE_MS;
      this.seededAt.delete(symbol);
      if (!this.retried429.has(symbol)) {
        this.retried429.add(symbol);
        return 'retry-429';
      }
      return 'ok';
    }

    if (!histRes.ok && !intraRes.ok) {
      this.seededAt.delete(symbol);
      return 'ok';
    }

    this.retried429.delete(symbol);

    const combined: RawCandleTuple[] = [];
    if (histRes.ok && histRes.candles.length > 0) {
      for (let i = 0; i < histRes.candles.length; i++) {
        combined.push(histRes.candles[i]);
      }
    }
    if (intraRes.ok && intraRes.candles.length > 0) {
      for (let i = 0; i < intraRes.candles.length; i++) {
        combined.push(intraRes.candles[i]);
      }
    }

    if (combined.length === 0) return 'ok';

    const map1m = new Map<number, CachedCandle>();
    let orbHigh = -Infinity;
    let orbLow = Infinity;
    let hasOrbData = false;
    let maxOrbMinute = -1;
    let maxRestTime = 0;

    for (let i = 0; i < combined.length; i++) {
      const row = combined[i];
      if (!Array.isArray(row) || row.length < 5) continue;

      const ms = normalizeTimestampMs(row[0]);
      const open = Number(row[1]);
      const high = Number(row[2]);
      const low = Number(row[3]);
      const close = Number(row[4]);
      const volume = Number(row[5] ?? 0);

      if (
        !Number.isFinite(ms) ||
        !(open > 0) ||
        !(close > 0) ||
        !(high >= low)
      ) {
        continue;
      }

      const parts = getIstParts(ms);
      const inRegularHours =
        parts.minuteOfDay >= MARKET_OPEN_MIN &&
        parts.minuteOfDay <= MARKET_CLOSE_MIN;
      if (!inRegularHours && !this.sessionPredicate(ms)) {
        continue;
      }

      if (
        parts.dateKey === this.todayDateKey &&
        parts.minuteOfDay >= MARKET_OPEN_MIN &&
        parts.minuteOfDay < ORB_LOCK_MIN
      ) {
        if (high > orbHigh) orbHigh = high;
        if (low < orbLow) orbLow = low;
        if (parts.minuteOfDay > maxOrbMinute) maxOrbMinute = parts.minuteOfDay;
        hasOrbData = true;
      }

      const safeVol = Number.isFinite(volume) && volume > 0 ? volume : 0;
      const bucket1m = Math.floor(Math.floor(ms / 1000) / 60) * 60;
      if (bucket1m > maxRestTime) maxRestTime = bucket1m;

      const prev1m = map1m.get(bucket1m);
      if (prev1m) {
        prev1m.high = Math.max(prev1m.high, high);
        prev1m.low = Math.min(prev1m.low, low);
        prev1m.close = close;
        prev1m.volume = Math.max(prev1m.volume, safeVol);
      } else {
        map1m.set(bucket1m, {
          time: bucket1m,
          open,
          high,
          low,
          close,
          volume: safeVol,
        });
      }
    }

    const liveRing1m = this.buffers1m.get(symbol);
    if (liveRing1m && liveRing1m.length() > 0) {
      const liveExisting1m = liveRing1m.toArray();
      for (let i = 0; i < liveExisting1m.length; i++) {
        const live = liveExisting1m[i];
        const seeded = map1m.get(live.time);
        if (seeded) {
          seeded.high = Math.max(seeded.high, live.high);
          seeded.low = Math.min(seeded.low, live.low);
          seeded.volume = Math.max(seeded.volume, live.volume);
          // Timestamp-guarded close merge: only live developing bar overrides REST close
          if (live.time >= maxRestTime) {
            seeded.close = live.close;
          }
        } else {
          map1m.set(live.time, { ...live });
        }
      }
    }

    const sorted1m = Array.from(map1m.values())
      .sort((a, b) => a.time - b.time)
      .slice(-MAX_1M_BARS);

    if (sorted1m.length > 0) {
      const ring1m = new CandleRingBuffer(MAX_1M_BARS);
      for (let i = 0; i < sorted1m.length; i++) {
        ring1m.push(sorted1m[i]);
      }
      this.buffers1m.set(symbol, ring1m);

      const map5m = new Map<number, CachedCandle>();
      for (let i = 0; i < sorted1m.length; i++) {
        const b1 = sorted1m[i];
        const bucket5m = Math.floor(b1.time / 300) * 300;
        const prev5m = map5m.get(bucket5m);
        if (prev5m) {
          prev5m.high = Math.max(prev5m.high, b1.high);
          prev5m.low = Math.min(prev5m.low, b1.low);
          prev5m.close = b1.close;
          prev5m.volume += b1.volume;
        } else {
          map5m.set(bucket5m, {
            time: bucket5m,
            open: b1.open,
            high: b1.high,
            low: b1.low,
            close: b1.close,
            volume: b1.volume,
          });
        }
      }

      const sorted5m = Array.from(map5m.values())
        .sort((a, b) => a.time - b.time)
        .slice(-MAX_5M_BARS);

      const ring5m = new CandleRingBuffer(MAX_5M_BARS);
      for (let i = 0; i < sorted5m.length; i++) {
        ring5m.push(sorted5m[i]);
      }
      this.buffers5m.set(symbol, ring5m);
      this.bumpBufferVersion(symbol);
    }

    if (hasOrbData && orbHigh > 0 && orbLow < Infinity) {
      const existingOrb = this.orbRanges.get(symbol);
      if (!existingOrb?.locked) {
        const nowMin = getIstParts(Date.now()).minuteOfDay;
        const locked =
          nowMin >= ORB_LOCK_MIN &&
          (maxOrbMinute >= ORB_LOCK_MIN - 1 || nowMin >= ORB_LOCK_MIN + 2);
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
    return 'ok';
  }

  public ingestQuote(quote: Quote): void {
    if (!quote || !Number.isFinite(quote.ltp) || !(quote.ltp > 0)) return;
    this.checkDayRollover();

    const sym = canonicalizeSymbol(quote.symbol);
    if (!sym) return;

    const nowMs = Date.now();
    let tickMs = nowMs;

    // Stale Yesterday / Delayed Quote Guard:
    // If upstream supplies `lastTradeAt`, verify it belongs to today and is fresh (< 5 min).
    // Never overwrite stale prior-day trade timestamps with `nowMs`.
    if (
      typeof quote.lastTradeAt === 'number' &&
      Number.isFinite(quote.lastTradeAt) &&
      quote.lastTradeAt > 0
    ) {
      if (quote.lastTradeAt > nowMs + FUTURE_CLOCK_SKEW_MS) {
        return;
      }
      if (quote.lastTradeAt < nowMs - STALE_TRADE_WINDOW_MS) {
        return;
      }
      const tradeParts = getIstParts(quote.lastTradeAt);
      if (tradeParts.dateKey !== this.todayDateKey) {
        return;
      }
      tickMs = quote.lastTradeAt;
    }

    // Rely strictly on the configured session predicate (supports regular + Muhurat sessions)
    if (!this.sessionPredicate(tickMs)) {
      return;
    }

    const parts = getIstParts(tickMs);

    let volDelta = 0;
    const cumVol = quote.volume || 0;
    if (cumVol > 0) {
      const prevRec = this.cumVolumeBySymbol.get(sym);
      if (
        prevRec &&
        prevRec.dateKey === parts.dateKey &&
        cumVol >= prevRec.vol
      ) {
        volDelta = cumVol - prevRec.vol;
      }
      this.cumVolumeBySymbol.set(sym, { dateKey: parts.dateKey, vol: cumVol });
    }

    const tickSec = Math.floor(tickMs / 1000);

    const updateBucket = (
      store: Map<string, CandleRingBuffer>,
      bucketSec: number,
      maxBars: number
    ): void => {
      const bTime = Math.floor(tickSec / bucketSec) * bucketSec;
      let ring = store.get(sym);
      if (!ring) {
        ring = new CandleRingBuffer(maxBars);
        store.set(sym, ring);
      }

      const last = ring.getLast();
      if (last && last.time === bTime) {
        ring.updateLast({
          time: bTime,
          open: last.open,
          high: Math.max(last.high, quote.ltp),
          low: Math.min(last.low, quote.ltp),
          close: quote.ltp,
          volume: last.volume + volDelta,
        });
      } else if (!last || bTime > last.time) {
        ring.push({
          time: bTime,
          open: quote.ltp,
          high: quote.ltp,
          low: quote.ltp,
          close: quote.ltp,
          volume: volDelta,
        });
      }
    };

    updateBucket(this.buffers1m, 60, MAX_1M_BARS);
    updateBucket(this.buffers5m, 300, MAX_5M_BARS);
    this.bumpBufferVersion(sym);

    const existingOrb = this.orbRanges.get(sym);
    if (
      parts.minuteOfDay >= MARKET_OPEN_MIN &&
      parts.minuteOfDay < ORB_LOCK_MIN
    ) {
      if (!existingOrb?.locked) {
        const hi = Math.max(
          existingOrb?.high ?? -Infinity,
          quote.high || quote.ltp,
          quote.ltp
        );
        const lo = Math.min(
          existingOrb?.low ?? Infinity,
          quote.low || quote.ltp,
          quote.ltp
        );
        this.orbRanges.set(sym, {
          high: hi,
          low: lo,
          locked: false,
          dateKey: parts.dateKey,
        });
      }
    } else if (
      parts.minuteOfDay >= ORB_LOCK_MIN &&
      existingOrb &&
      !existingOrb.locked
    ) {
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
    const ring = this.buffers1m.get(canonicalizeSymbol(symbol));
    return ring ? ring.toArray() : [];
  }

  public getCandles5m(symbol: string): CachedCandle[] {
    const ring = this.buffers5m.get(canonicalizeSymbol(symbol));
    return ring ? ring.toArray() : [];
  }

  /**
   * CCXT Pro / TradingView Pattern:
   * High-Performance O(1) Direct Accessor for the active forming bar with volume integrity checks.
   */
  public getLatestBar(
    symbol: string,
    tfMinutes: ResampleTimeframeMin = 5
  ): CachedCandle | null {
    const clean = canonicalizeSymbol(symbol);
    if (!clean) return null;

    let bar: CachedCandle | undefined;
    if (tfMinutes === 1) {
      bar = this.buffers1m.get(clean)?.getLast();
    } else if (tfMinutes === 5) {
      bar = this.buffers5m.get(clean)?.getLast();
    } else {
      const resampled = this.getResampledCandles(clean, tfMinutes);
      bar = resampled.length > 0 ? resampled[resampled.length - 1] : undefined;
    }

    if (!bar) return null;

    return {
      ...bar,
      volume: Number.isFinite(bar.volume) && bar.volume >= 0 ? bar.volume : 0,
    };
  }

  /**
   * O(1) Memoized IST 09:15 session-anchored resampler from the shared 1m buffer.
   * Returns an isolated copy so caller mutations cannot corrupt the internal cache.
   */
  public getResampledCandles(
    symbol: string,
    tfMinutes: ResampleTimeframeMin
  ): CachedCandle[] {
    if (tfMinutes === 1) return this.getCandles1m(symbol);
    if (tfMinutes === 5) return this.getCandles5m(symbol);

    const clean = canonicalizeSymbol(symbol);
    if (!clean) return [];

    const version = this.bufferVersionBySymbol.get(clean) ?? 0;
    const memoKey = `${clean}|${tfMinutes}`;
    const cached = this.resampledMemo.get(memoKey);
    if (cached && cached.version === version) {
      return cached.candles.map((b) => ({ ...b }));
    }

    const base1m = this.getCandles1m(clean);
    if (base1m.length === 0) return [];

    const out: CachedCandle[] = [];
    for (let i = 0; i < base1m.length; i++) {
      const bar = base1m[i];
      const bucketTime = sessionBucketStartSec(bar.time, tfMinutes);
      const last = out[out.length - 1];

      const safeVol =
        Number.isFinite(bar.volume) && bar.volume > 0 ? bar.volume : 0;

      if (last && last.time === bucketTime) {
        last.high = Math.max(last.high, bar.high);
        last.low = Math.min(last.low, bar.low);
        last.close = bar.close;
        last.volume += safeVol;
      } else {
        out.push({
          time: bucketTime,
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close,
          volume: safeVol,
        });
      }
    }

    if (this.resampledMemo.size > 400) {
      const oldestKey = this.resampledMemo.keys().next().value;
      if (oldestKey) this.resampledMemo.delete(oldestKey);
    }
    this.resampledMemo.set(memoKey, { version, candles: out });

    return out.map((b) => ({ ...b }));
  }

  public getOrbRange(symbol: string): OrbRange | null {
    return this.orbRanges.get(canonicalizeSymbol(symbol)) ?? null;
  }

  public hasReadyCandles(symbol: string, minBars5m = 15): boolean {
    const ring = this.buffers5m.get(canonicalizeSymbol(symbol));
    return (ring?.length() ?? 0) >= minBars5m;
  }

  public getStats(): CandleCacheStats {
    let orbLockedCount = 0;
    this.orbRanges.forEach((v) => {
      if (v.locked) orbLockedCount += 1;
    });

    return {
      symbols1m: this.buffers1m.size,
      symbols5m: this.buffers5m.size,
      queuedExpress: this.expressQueue.length,
      queuedNormal: this.normalQueue.length,
      activeWorkers: this.activeWorkers,
      orbLockedCount,
    };
  }

  public clear(): void {
    if (this.orbPersistTimer !== null) {
      clearTimeout(this.orbPersistTimer);
      this.orbPersistTimer = null;
    }
    this.abortPendingSeeds();

    this.buffers1m.clear();
    this.buffers5m.clear();
    this.bufferVersionBySymbol.clear();
    this.resampledMemo.clear();
    this.orbRanges.clear();
    this.seededAt.clear();
    this.cumVolumeBySymbol.clear();
    this.retried429.clear();
  }
}

export const candleCache = new SharedCandleCacheEngine();