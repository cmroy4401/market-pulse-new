// src/DATA_HUB/CANDLE_CACHE.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/CANDLE_CACHE.ts — STEP 01 (FILE 16/19)
 * SHARED RING BUFFERS, LIVE TICK-TO-BAR ENGINE, 4-WORKER QUEUE & IST ORB LOCK
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the single shared, bounded-memory OHLCV candle cache for all
 *   charts, scanners, and strategies across the application:
 *     - Fixed-capacity O(1) circular ring buffers (`createCandleRingBuffer`)
 *       with dirty-cached immutable `SpotCandleTuple[]`, `SpotCandle[]`, and
 *       60fps `Float64Array` `CandleColumnarArrays` views.
 *     - Real-time spot tick-to-candle fusion (`ingestSpotTick`,
 *       `ingestSpotQuotes`) updating active forming intraday bars aligned to
 *       the NSE/BSE `09:15 IST` session anchor with monotonic cumulative-to-bar
 *       volume delta tracking (zero fabricated volumes on indices).
 *     - IST session-locked ORB engine (`computeIstOrbLocks`) for `5m`, `15m`,
 *       `30m`, and `60m` windows plus `computeSessionAnchors()` (Session
 *       Open/High/Low, real volume-weighted Intraday VWAP, and PDH/PDL/PDC).
 *     - Zero-network derived timeframe synthesis (`getDerivedCandles`) via
 *       `resampleSpotCandles()` whenever a finer warm buffer exists.
 *     - Bounded O(1) LRU eviction (`maxSeriesEntries = 300`, benchmark indices
 *       prioritized), singleflight + SWR hydration, 3-tier priority 4-worker
 *       background warmup queue (`critical | high | normal`), tear-free
 *       global/per-series subscriptions, IST midnight rollover reset, and
 *       `UNIVERSE_STORE` structural rotation pruning.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./MARKET_TYPES`, `./UNIVERSE_STORE`, `./OPTIONS_ATM_API`,
 *              `./CANDLES_API`.
 *   - Exports: `CANDLE_CACHE_LIMITS`, `ORB_WINDOWS_MINUTES`,
 *              `CandleCacheInterval`, `CandleWarmupPriority`,
 *              `OrbWindowMinutes`, `OrbWindowLock`, `IntradaySessionAnchors`,
 *              `CandleRingBuffer`, `CandleSeriesEntry`, `CandleLoadOptions`,
 *              `SpotTickIngestInput`, `CandleWarmupJobResult`,
 *              `CandleWarmupOptions`, `CandleCacheStats`,
 *              `CandleCacheSnapshot`, `CandleCacheOptions`,
 *              `CandleCacheInstance`, `createCandleRingBuffer`,
 *              `computeIstOrbLocks`, `computeSessionAnchors`,
 *              `createCandleCache`, `candleCache`, `loadCachedCandles`,
 *              `getCachedCandles`, `getCachedCandleColumns`,
 *              `getDerivedCachedCandles`, `getIntradayOrbLocks`,
 *              `getCachedSessionAnchors`, `ingestSpotTickIntoCandleCache`,
 *              `ingestSpotQuotesIntoCandleCache`, `enqueueCandleWarmup`,
 *              `subscribeCandleCache`, `subscribeCandleSeries`,
 *              `getCandleCacheSnapshot`, `invalidateCandleCache`.
 *   - State:   Lazy singleton `candleCache` holding bounded LRU ring buffers,
 *              per-symbol cumulative day-volume baselines, singleflight map,
 *              3-tier priority warmup queue, and subscriber registries (zero
 *              network traffic until an explicit load or warmup call).
 *
 * Connected Modules:
 *   - Imports: `./MARKET_TYPES`, `./UNIVERSE_STORE`, `./OPTIONS_ATM_API`,
 *              `./CANDLES_API`
 *   - Used by: `MARKET_STORE.ts`, `DATA_HUB_COORDINATOR.ts`,
 *              `STRATEGIES_LIB/`, `INTRADAY_BOOSTER/`, `AI_AGENTS/`,
 *              `CHART_PAGE/`, and `STEP 10 Market Tab Bridge` (`spotCandles.ts`).
 * ============================================================================
 */

import type { Quote } from './MARKET_TYPES';
import {
  isUniverseIndex,
  resolveUniverseQuoteSymbol,
  subscribeUniverseRotation,
} from './UNIVERSE_STORE';
import { getTodayIstDateKey, isValidExpiryDate } from './OPTIONS_ATM_API';
import {
  CANDLES_API_LIMITS,
  CANDLE_INTERVAL_SPECS,
  buildCandleColumnarArrays,
  classifyCandlesError,
  fetchHistoricalCandles,
  fetchIntradayCandles,
  fetchStitchedIntradaySeries,
  invalidateCandlesCache,
  isIntradayInterval,
  mergeSpotCandleSeries,
  normalizeCandleInterval,
  resampleSpotCandles,
  tuplesToSpotCandles,
} from './CANDLES_API';
import type {
  CandleColumnarArrays,
  CandlesAvailabilityInfo,
  CanonicalCandleInterval,
  IntradayCandleInterval,
  SpotCandle,
  SpotCandleTuple,
} from './CANDLES_API';

export type CandleCacheInterval = CanonicalCandleInterval;
export type CandleWarmupPriority = 'critical' | 'high' | 'normal';
export type OrbWindowMinutes = 5 | 15 | 30 | 60;

/** Canonical NSE/BSE Opening Range Breakout windows anchored at `09:15 IST`. */
export const ORB_WINDOWS_MINUTES: readonly OrbWindowMinutes[] = Object.freeze([
  5, 15, 30, 60,
]);

/** Ring-buffer capacities, LRU ceilings, TTLs, and worker limits. */
export const CANDLE_CACHE_LIMITS = Object.freeze({
  MAX_SERIES_ENTRIES: 300,
  DEFAULT_WARMUP_WORKERS: 4,
  MAX_WARMUP_WORKERS: 6,
  CAPACITY_BY_INTERVAL: Object.freeze({
    '1m': 1_500,
    '3m': 1_200,
    '5m': 1_200,
    '15m': 600,
    '30m': 500,
    '1h': 500,
    '1d': 400,
    '1w': 300,
    '1M': 180,
  } as Readonly<Record<CanonicalCandleInterval, number>>),
  INTRADAY_TTL_MS: CANDLES_API_LIMITS.INTRADAY_TTL_MS,
  INTRADAY_SWR_MS: CANDLES_API_LIMITS.INTRADAY_SWR_MS,
  DAILY_TTL_MS: CANDLES_API_LIMITS.TODAY_HISTORY_TTL_MS,
  DAILY_SWR_MS: CANDLES_API_LIMITS.TODAY_HISTORY_SWR_MS,
} as const);

export interface OrbWindowLock {
  readonly windowMinutes: OrbWindowMinutes;
  readonly dateIst: string;
  readonly startMs: number;
  readonly endMs: number;
  /** `true` strictly once the exact closing minute has elapsed with >= 1 real bar. */
  readonly locked: boolean;
  readonly barCount: number;
  readonly open: number | null;
  readonly high: number | null;
  readonly low: number | null;
  readonly close: number | null;
  readonly mid: number | null;
  readonly rangePts: number | null;
  readonly rangePct: number | null;
  readonly volume: number | null;
}

export interface IntradaySessionAnchors {
  readonly dateIst: string;
  readonly sessionOpenMs: number;
  readonly sessionCloseMs: number;
  readonly barCount: number;
  readonly sessionOpen: number | null;
  readonly sessionHigh: number | null;
  readonly sessionLow: number | null;
  readonly sessionClose: number | null;
  readonly sessionVolume: number | null;
  /** Real volume-weighted intraday VWAP (`null` when volume is absent/zero). */
  readonly intradayVwap: number | null;
  readonly prevDayDate: string | null;
  readonly pdh: number | null;
  readonly pdl: number | null;
  readonly pdc: number | null;
  readonly orb: Readonly<Record<OrbWindowMinutes, OrbWindowLock>>;
}

export interface CandleRingBuffer {
  readonly capacity: number;
  size: () => number;
  version: () => number;
  getFirst: () => SpotCandleTuple | null;
  getLast: () => SpotCandleTuple | null;
  getAt: (index: number) => SpotCandleTuple | null;
  replaceAll: (tuples: readonly SpotCandleTuple[]) => number;
  upsertBar: (
    bar: SpotCandleTuple
  ) => 'appended' | 'updated' | 'merged' | 'ignored';
  toTuples: () => readonly SpotCandleTuple[];
  toCandles: () => readonly SpotCandle[];
  toColumns: () => CandleColumnarArrays;
  sliceLast: (count: number) => readonly SpotCandleTuple[];
  clear: () => void;
}

export interface CandleSeriesEntry {
  readonly key: string;
  readonly symbol: string;
  readonly interval: CanonicalCandleInterval;
  readonly dateIst: string;
  readonly stitched: boolean;
  readonly fetchedAt: number;
  readonly updatedAt: number;
  readonly version: number;
  readonly count: number;
  readonly tuples: readonly SpotCandleTuple[];
  readonly candles: readonly SpotCandle[];
  readonly columns: CandleColumnarArrays;
  readonly stale: boolean;
}

export interface CandleLoadOptions {
  /** Candle interval (`1m`, `3m`, `5m`, `15m`, `30m`, `1h`, `1d`, `1w`, `1M`). */
  readonly interval?: string;
  /** Stitch multi-day historical bars + today's live intraday bars (default: `false`). */
  readonly stitched?: boolean;
  /** Historical lookback days when `stitched: true` or non-intraday interval. */
  readonly lookbackDays?: number | null;
  readonly from?: string | null;
  readonly to?: string | null;
  readonly limit?: number | null;
  readonly forceRefresh?: boolean;
  readonly signal?: AbortSignal | null;
  readonly timeoutMs?: number;
}

export interface SpotTickIngestInput {
  readonly symbol: string;
  readonly ltp: number;
  readonly volume?: number | null;
  readonly updatedAt?: number;
  /** If `true`, seeds a forming `1m`/`5m` buffer even before HTTP hydration (default: `false`). */
  readonly createIfMissing?: boolean;
}

export interface CandleWarmupJobResult {
  readonly symbol: string;
  readonly interval: CanonicalCandleInterval;
  readonly ok: boolean;
  readonly count: number;
  readonly error: CandlesAvailabilityInfo | null;
}

export interface CandleWarmupOptions {
  readonly interval?: string;
  readonly stitched?: boolean;
  readonly lookbackDays?: number | null;
  readonly priority?: CandleWarmupPriority;
  readonly signal?: AbortSignal | null;
}

export interface CandleCacheStats {
  readonly cachedSeriesCount: number;
  readonly totalBarsStored: number;
  readonly inFlightLoads: number;
  readonly queuedWarmups: number;
  readonly activeWarmupWorkers: number;
  readonly ticksFusedCount: number;
  readonly cacheHits: number;
  readonly cacheMisses: number;
  readonly evictionsCount: number;
}

export interface CandleCacheSnapshot {
  readonly version: number;
  readonly sessionDate: string;
  readonly stats: CandleCacheStats;
  readonly lastError: CandlesAvailabilityInfo | null;
}

export interface CandleCacheOptions {
  readonly maxSeriesEntries?: number;
  readonly warmupWorkers?: number;
  readonly intradayTtlMs?: number;
  readonly intradaySwrMs?: number;
  readonly dailyTtlMs?: number;
  readonly dailySwrMs?: number;
  readonly autoSyncUniverse?: boolean;
  readonly now?: () => number;
}

export interface CandleCacheInstance {
  getSnapshot: () => Readonly<CandleCacheSnapshot>;
  subscribe: (listener: () => void) => () => void;
  subscribeSeries: (
    symbol: string,
    interval: string,
    listener: () => void
  ) => () => void;
  loadCandles: (
    symbol: string,
    options?: CandleLoadOptions
  ) => Promise<CandleSeriesEntry>;
  getSeries: (
    symbol: string,
    interval?: string
  ) => CandleSeriesEntry | null;
  getTuples: (
    symbol: string,
    interval?: string
  ) => readonly SpotCandleTuple[];
  getColumns: (
    symbol: string,
    interval?: string
  ) => CandleColumnarArrays | null;
  getDerivedCandles: (
    symbol: string,
    targetInterval: IntradayCandleInterval | '1d'
  ) => readonly SpotCandleTuple[] | null;
  getOrbLocks: (
    symbol: string,
    preferredInterval?: IntradayCandleInterval
  ) => Readonly<Record<OrbWindowMinutes, OrbWindowLock>> | null;
  getSessionAnchors: (
    symbol: string,
    preferredInterval?: IntradayCandleInterval
  ) => IntradaySessionAnchors | null;
  ingestSpotTick: (tick: SpotTickIngestInput) => number;
  ingestSpotQuotes: (quotes: Readonly<Record<string, Quote>>) => number;
  enqueueWarmup: (
    symbols: readonly string[],
    options?: CandleWarmupOptions
  ) => Promise<readonly CandleWarmupJobResult[]>;
  invalidateSymbol: (symbol: string) => number;
  invalidateAll: () => void;
  destroy: () => void;
}

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1_000;
const NSE_OPEN_OFFSET_MS = (9 * 60 + 15) * 60_000;
const NSE_CLOSE_OFFSET_MS = (15 * 60 + 30) * 60_000;

const EMPTY_TUPLES: readonly SpotCandleTuple[] = Object.freeze([]);
const EMPTY_CANDLES: readonly SpotCandle[] = Object.freeze([]);

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function getIstSessionBoundsMs(dateIst: string): {
  readonly istDayStartUtcMs: number;
  readonly sessionOpenMs: number;
  readonly sessionCloseMs: number;
} {
  const utcMidnightMs = Date.parse(`${dateIst}T00:00:00Z`);
  const istDayStartUtcMs = utcMidnightMs - IST_OFFSET_MS;
  return {
    istDayStartUtcMs,
    sessionOpenMs: istDayStartUtcMs + NSE_OPEN_OFFSET_MS,
    sessionCloseMs: istDayStartUtcMs + NSE_CLOSE_OFFSET_MS,
  };
}

function alignTimestampToIstBar(
  tsMs: number,
  interval: IntradayCandleInterval
): number {
  const istMs = tsMs + IST_OFFSET_MS;
  const istDayStartUtcMs = Math.floor(istMs / DAY_MS) * DAY_MS - IST_OFFSET_MS;
  const stepMs = CANDLE_INTERVAL_SPECS[interval].stepMs;
  const sessionAnchorMs = istDayStartUtcMs + NSE_OPEN_OFFSET_MS;

  if (tsMs >= sessionAnchorMs) {
    return (
      sessionAnchorMs + Math.floor((tsMs - sessionAnchorMs) / stepMs) * stepMs
    );
  }
  const preOpen = Math.max(0, tsMs - istDayStartUtcMs);
  return istDayStartUtcMs + Math.floor(preOpen / stepMs) * stepMs;
}

/**
 * Creates a fixed-capacity O(1) circular OHLCV ring buffer with dirty-cached
 * immutable `SpotCandleTuple[]`, `SpotCandle[]`, and `Float64Array` columnar
 * projections so 60fps Canvas & strategy scans allocate zero transient arrays.
 */
export function createCandleRingBuffer(capacity: number): CandleRingBuffer {
  const cap = Math.max(16, Math.min(5_000, Math.floor(capacity)));
  const ring = new Array<SpotCandleTuple | undefined>(cap);

  let head = 0;
  let length = 0;
  let versionNum = 0;

  let tuplesDirty = true;
  let candlesDirty = true;
  let columnsDirty = true;

  let cachedTuples: readonly SpotCandleTuple[] = EMPTY_TUPLES;
  let cachedCandles: readonly SpotCandle[] = EMPTY_CANDLES;
  let cachedColumns: CandleColumnarArrays = buildCandleColumnarArrays(EMPTY_TUPLES);

  function markMutated(): void {
    versionNum += 1;
    tuplesDirty = true;
    candlesDirty = true;
    columnsDirty = true;
  }

  function physicalIndex(logicalIdx: number): number {
    return (head + logicalIdx) % cap;
  }

  function getFirst(): SpotCandleTuple | null {
    if (length === 0) {
      return null;
    }
    return ring[head] ?? null;
  }

  function getLast(): SpotCandleTuple | null {
    if (length === 0) {
      return null;
    }
    return ring[physicalIndex(length - 1)] ?? null;
  }

  function getAt(index: number): SpotCandleTuple | null {
    if (!Number.isInteger(index) || index < 0 || index >= length) {
      return null;
    }
    return ring[physicalIndex(index)] ?? null;
  }

  function toTuples(): readonly SpotCandleTuple[] {
    if (!tuplesDirty) {
      return cachedTuples;
    }
    if (length === 0) {
      cachedTuples = EMPTY_TUPLES;
      tuplesDirty = false;
      return cachedTuples;
    }
    const out = new Array<SpotCandleTuple>(length);
    for (let i = 0; i < length; i += 1) {
      out[i] = ring[physicalIndex(i)]!;
    }
    cachedTuples = Object.freeze(out);
    tuplesDirty = false;
    return cachedTuples;
  }

  function toCandles(): readonly SpotCandle[] {
    if (!candlesDirty) {
      return cachedCandles;
    }
    cachedCandles = tuplesToSpotCandles(toTuples());
    candlesDirty = false;
    return cachedCandles;
  }

  function toColumns(): CandleColumnarArrays {
    if (!columnsDirty) {
      return cachedColumns;
    }
    cachedColumns = buildCandleColumnarArrays(toTuples());
    columnsDirty = false;
    return cachedColumns;
  }

  function replaceAll(tuples: readonly SpotCandleTuple[]): number {
    ring.fill(undefined);
    head = 0;

    if (tuples.length === 0) {
      length = 0;
      markMutated();
      return 0;
    }

    const start = tuples.length > cap ? tuples.length - cap : 0;
    const count = tuples.length - start;
    for (let i = 0; i < count; i += 1) {
      ring[i] = tuples[start + i];
    }
    length = count;
    markMutated();
    return length;
  }

  function upsertBar(
    bar: SpotCandleTuple
  ): 'appended' | 'updated' | 'merged' | 'ignored' {
    if (length === 0) {
      head = 0;
      ring[0] = bar;
      length = 1;
      markMutated();
      return 'appended';
    }

    const lastIdx = physicalIndex(length - 1);
    const last = ring[lastIdx]!;

    if (bar[0] === last[0]) {
      ring[lastIdx] = bar;
      markMutated();
      return 'updated';
    }

    if (bar[0] > last[0]) {
      if (length < cap) {
        ring[physicalIndex(length)] = bar;
        length += 1;
      } else {
        ring[head] = bar;
        head = (head + 1) % cap;
      }
      markMutated();
      return 'appended';
    }

    // Out-of-order historical bar: drop if older than full ring tail.
    const first = ring[head]!;
    if (length === cap && bar[0] < first[0]) {
      return 'ignored';
    }

    const merged = mergeSpotCandleSeries(toTuples(), [bar], cap);
    replaceAll(merged.tuples);
    return 'merged';
  }

  function sliceLast(count: number): readonly SpotCandleTuple[] {
    const safeCount = Math.max(0, Math.floor(count));
    if (safeCount === 0 || length === 0) {
      return EMPTY_TUPLES;
    }
    if (safeCount >= length) {
      return toTuples();
    }
    const start = length - safeCount;
    const out = new Array<SpotCandleTuple>(safeCount);
    for (let i = 0; i < safeCount; i += 1) {
      out[i] = ring[physicalIndex(start + i)]!;
    }
    return Object.freeze(out);
  }

  function clear(): void {
    if (length === 0) {
      return;
    }
    ring.fill(undefined);
    head = 0;
    length = 0;
    markMutated();
  }

  return {
    capacity: cap,
    size: () => length,
    version: () => versionNum,
    getFirst,
    getLast,
    getAt,
    replaceAll,
    upsertBar,
    toTuples,
    toCandles,
    toColumns,
    sliceLast,
    clear,
  };
}

/**
 * Computes exact IST `09:15`-anchored Opening Range Breakout locks (`5m`,
 * `15m`, `30m`, `60m`) from intraday spot bars. A window is marked `locked: true`
 * strictly after its closing boundary elapses (or a later bar arrives) with at
 * least one real bar inside the window.
 */
export function computeIstOrbLocks(
  intradayTuples: readonly SpotCandleTuple[],
  dateIst: string = getTodayIstDateKey(),
  nowMs: number = Date.now()
): Readonly<Record<OrbWindowMinutes, OrbWindowLock>> {
  const safeDate = isValidExpiryDate(dateIst)
    ? dateIst
    : getTodayIstDateKey(nowMs);
  const { sessionOpenMs, sessionCloseMs } = getIstSessionBoundsMs(safeDate);
  const todayKey = getTodayIstDateKey(nowMs);

  let latestSessionBarMs = -1;
  for (const bar of intradayTuples) {
    if (bar[0] >= sessionOpenMs && bar[0] <= sessionCloseMs && bar[0] > latestSessionBarMs) {
      latestSessionBarMs = bar[0];
    }
  }

  const out = {} as Record<OrbWindowMinutes, OrbWindowLock>;

  for (const win of ORB_WINDOWS_MINUTES) {
    const startMs = sessionOpenMs;
    const endMs = sessionOpenMs + win * 60_000;

    let barCount = 0;
    let open: number | null = null;
    let high = Number.NEGATIVE_INFINITY;
    let low = Number.POSITIVE_INFINITY;
    let close: number | null = null;
    let volSum = 0;
    let hasVol = false;

    for (const bar of intradayTuples) {
      const ts = bar[0];
      if (ts < startMs || ts >= endMs) {
        continue;
      }
      if (barCount === 0) {
        open = bar[1];
      }
      if (bar[2] > high) {
        high = bar[2];
      }
      if (bar[3] < low) {
        low = bar[3];
      }
      close = bar[4];
      if (bar[5] !== null) {
        volSum += bar[5];
        hasVol = true;
      }
      barCount += 1;
    }

    const hasBars = barCount > 0 && open !== null && Number.isFinite(high) && Number.isFinite(low);
    const roundedHigh = hasBars ? round2(high) : null;
    const roundedLow = hasBars ? round2(low) : null;
    const mid =
      roundedHigh !== null && roundedLow !== null
        ? round2((roundedHigh + roundedLow) / 2)
        : null;
    const rangePts =
      roundedHigh !== null && roundedLow !== null
        ? round2(roundedHigh - roundedLow)
        : null;
    const rangePct =
      rangePts !== null && open !== null && open > 0
        ? round2((rangePts / open) * 100)
        : null;

    const locked =
      hasBars &&
      (nowMs >= endMs || latestSessionBarMs >= endMs || todayKey > safeDate);

    out[win] = Object.freeze({
      windowMinutes: win,
      dateIst: safeDate,
      startMs,
      endMs,
      locked,
      barCount,
      open,
      high: roundedHigh,
      low: roundedLow,
      close,
      mid,
      rangePts,
      rangePct,
      volume: hasBars && hasVol ? Math.round(volSum) : null,
    });
  }

  return Object.freeze(out);
}

/**
 * Computes institutional intraday session anchors (`sessionOpen/High/Low/Close`,
 * real volume-weighted `intradayVwap`, `PDH`/`PDL`/`PDC`, and all 4 IST ORB
 * locks) without fabricating volume or prior-day levels when absent.
 */
export function computeSessionAnchors(
  intradayTuples: readonly SpotCandleTuple[],
  dailyTuples?: readonly SpotCandleTuple[] | null,
  dateIst: string = getTodayIstDateKey(),
  nowMs: number = Date.now()
): IntradaySessionAnchors {
  const safeDate = isValidExpiryDate(dateIst)
    ? dateIst
    : getTodayIstDateKey(nowMs);
  const { sessionOpenMs, sessionCloseMs } = getIstSessionBoundsMs(safeDate);

  let barCount = 0;
  let sessionOpen: number | null = null;
  let sessionHigh = Number.NEGATIVE_INFINITY;
  let sessionLow = Number.POSITIVE_INFINITY;
  let sessionClose: number | null = null;
  let sessionVolSum = 0;
  let hasSessionVol = false;
  let vwapNum = 0;
  let vwapDen = 0;

  for (const bar of intradayTuples) {
    if (bar[0] < sessionOpenMs || bar[0] > sessionCloseMs) {
      continue;
    }
    if (barCount === 0) {
      sessionOpen = bar[1];
    }
    if (bar[2] > sessionHigh) {
      sessionHigh = bar[2];
    }
    if (bar[3] < sessionLow) {
      sessionLow = bar[3];
    }
    sessionClose = bar[4];

    const vol = bar[5];
    if (vol !== null) {
      sessionVolSum += vol;
      hasSessionVol = true;
      if (vol > 0) {
        const typicalPrice = (bar[2] + bar[3] + bar[4]) / 3;
        vwapNum += typicalPrice * vol;
        vwapDen += vol;
      }
    }
    barCount += 1;
  }

  // Resolve PDH / PDL / PDC from daily bars first, falling back to latest prior session in stitched intraday bars.
  let prevDayDate: string | null = null;
  let pdh: number | null = null;
  let pdl: number | null = null;
  let pdc: number | null = null;

  if (dailyTuples && dailyTuples.length > 0) {
    for (let i = dailyTuples.length - 1; i >= 0; i -= 1) {
      const dBar = dailyTuples[i];
      if (!dBar) {
        continue;
      }
      const barDate = getTodayIstDateKey(dBar[0]);
      if (barDate < safeDate) {
        prevDayDate = barDate;
        pdh = dBar[2];
        pdl = dBar[3];
        pdc = dBar[4];
        break;
      }
    }
  }

  if (prevDayDate === null && intradayTuples.length > 0) {
    let targetPrevDate: string | null = null;
    for (let i = intradayTuples.length - 1; i >= 0; i -= 1) {
      const bar = intradayTuples[i];
      if (!bar) {
        continue;
      }
      const barDate = getTodayIstDateKey(bar[0]);
      if (barDate < safeDate) {
        targetPrevDate = barDate;
        break;
      }
    }

    if (targetPrevDate !== null) {
      let hi = Number.NEGATIVE_INFINITY;
      let lo = Number.POSITIVE_INFINITY;
      let cl: number | null = null;
      for (const bar of intradayTuples) {
        if (getTodayIstDateKey(bar[0]) !== targetPrevDate) {
          continue;
        }
        if (bar[2] > hi) {
          hi = bar[2];
        }
        if (bar[3] < lo) {
          lo = bar[3];
        }
        cl = bar[4];
      }
      if (Number.isFinite(hi) && Number.isFinite(lo) && cl !== null) {
        prevDayDate = targetPrevDate;
        pdh = round2(hi);
        pdl = round2(lo);
        pdc = cl;
      }
    }
  }

  const orb = computeIstOrbLocks(intradayTuples, safeDate, nowMs);

  return Object.freeze({
    dateIst: safeDate,
    sessionOpenMs,
    sessionCloseMs,
    barCount,
    sessionOpen,
    sessionHigh: barCount > 0 && Number.isFinite(sessionHigh) ? round2(sessionHigh) : null,
    sessionLow: barCount > 0 && Number.isFinite(sessionLow) ? round2(sessionLow) : null,
    sessionClose,
    sessionVolume: barCount > 0 && hasSessionVol ? Math.round(sessionVolSum) : null,
    intradayVwap: vwapDen > 0 ? round2(vwapNum / vwapDen) : null,
    prevDayDate,
    pdh,
    pdl,
    pdc,
    orb,
  });
}
interface InternalSeriesSlot {
  readonly key: string;
  readonly symbol: string;
  readonly interval: CanonicalCandleInterval;
  readonly buffer: CandleRingBuffer;
  dateIst: string;
  stitched: boolean;
  fetchedAt: number;
  updatedAt: number;
  expiresAt: number;
  staleUntil: number;
  cachedEntryVersion: number;
  cachedEntryStale: boolean;
  cachedEntry: CandleSeriesEntry | null;
}

interface PendingWarmupJob {
  readonly key: string;
  readonly symbol: string;
  readonly interval: CanonicalCandleInterval;
  readonly stitched: boolean;
  readonly lookbackDays: number | null;
  priorityRank: number;
  readonly waiters: Array<{
    readonly resolve: (result: CandleWarmupJobResult) => void;
    readonly signal?: AbortSignal | null;
    readonly detachAbort: () => void;
    settled: boolean;
  }>;
}

const PRIORITY_RANK: Readonly<Record<CandleWarmupPriority, number>> =
  Object.freeze({
    critical: 0,
    high: 1,
    normal: 2,
  });

const FINER_SOURCE_ORDER: Readonly<
  Record<IntradayCandleInterval | '1d', readonly IntradayCandleInterval[]>
> = Object.freeze({
  '1m': Object.freeze([] as readonly IntradayCandleInterval[]),
  '3m': Object.freeze(['1m'] as const),
  '5m': Object.freeze(['1m'] as const),
  '15m': Object.freeze(['5m', '3m', '1m'] as const),
  '30m': Object.freeze(['15m', '5m', '3m', '1m'] as const),
  '1h': Object.freeze(['30m', '15m', '5m', '3m', '1m'] as const),
  '1d': Object.freeze(['1h', '30m', '15m', '5m', '1m'] as const),
});

const INTRADAY_INTERVAL_LIST: readonly IntradayCandleInterval[] = Object.freeze([
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
]);

function makeSeriesKey(
  symbol: string,
  interval: CanonicalCandleInterval
): string {
  return `${symbol}::${interval}`;
}

function resolveCanonicalSymbolOrThrow(rawSymbol: string): string {
  const trimmed = typeof rawSymbol === 'string' ? rawSymbol.trim() : '';
  const canonical = resolveUniverseQuoteSymbol(trimmed) ?? trimmed.toUpperCase();
  if (!canonical) {
    throw new TypeError('CandleCache requires a non-empty tracked spot symbol.');
  }
  return canonical;
}

/**
 * Creates an isolated `CandleCacheInstance` backed by O(1) circular ring
 * buffers, bounded LRU eviction, live spot tick-to-bar aggregation, 4-worker
 * priority warmup scheduling, and IST `09:15` ORB / VWAP anchors.
 */
export function createCandleCache(
  options?: CandleCacheOptions
): CandleCacheInstance {
  const maxSeriesEntries = Math.max(
    24,
    Math.min(
      1_000,
      Math.floor(
        options?.maxSeriesEntries ?? CANDLE_CACHE_LIMITS.MAX_SERIES_ENTRIES
      )
    )
  );
  const maxWarmupWorkers = Math.max(
    1,
    Math.min(
      CANDLE_CACHE_LIMITS.MAX_WARMUP_WORKERS,
      Math.floor(
        options?.warmupWorkers ?? CANDLE_CACHE_LIMITS.DEFAULT_WARMUP_WORKERS
      )
    )
  );
  const intradayTtlMs = Math.max(
    3_000,
    Math.floor(options?.intradayTtlMs ?? CANDLE_CACHE_LIMITS.INTRADAY_TTL_MS)
  );
  const intradaySwrMs = Math.max(
    0,
    Math.floor(options?.intradaySwrMs ?? CANDLE_CACHE_LIMITS.INTRADAY_SWR_MS)
  );
  const dailyTtlMs = Math.max(
    5_000,
    Math.floor(options?.dailyTtlMs ?? CANDLE_CACHE_LIMITS.DAILY_TTL_MS)
  );
  const dailySwrMs = Math.max(
    0,
    Math.floor(options?.dailySwrMs ?? CANDLE_CACHE_LIMITS.DAILY_SWR_MS)
  );
  const autoSyncUniverse = options?.autoSyncUniverse !== false;
  const now = options?.now ?? Date.now;

  /** Bounded O(1) LRU Map ordered oldest -> newest. */
  const slots = new Map<string, InternalSeriesSlot>();
  /** Per-symbol cumulative day-volume watermark for accurate incremental bar volume. */
  const lastDayVolumeBySymbol = new Map<string, number>();
  /** Singleflight map deduplicating concurrent network hydrations per series key. */
  const inFlightLoads = new Map<string, Promise<CandleSeriesEntry>>();

  /** Priority warmup queue state (bounded 4-worker concurrency). */
  const warmupQueue: PendingWarmupJob[] = [];
  const warmupByKey = new Map<string, PendingWarmupJob>();
  let activeWarmupWorkers = 0;

  let version = 1;
  let sessionDate = getTodayIstDateKey(now());
  let ticksFusedCount = 0;
  let cacheHits = 0;
  let cacheMisses = 0;
  let evictionsCount = 0;
  let lastError: CandlesAvailabilityInfo | null = null;
  let destroyed = false;

  const globalListeners = new Set<() => void>();
  const seriesListeners = new Map<string, Set<() => void>>();

  let cachedSnapshot: Readonly<CandleCacheSnapshot> = buildSnapshot();

  function computeTotalBarsStored(): number {
    let total = 0;
    for (const slot of slots.values()) {
      total += slot.buffer.size();
    }
    return total;
  }

  function buildSnapshot(): Readonly<CandleCacheSnapshot> {
    return Object.freeze({
      version,
      sessionDate,
      stats: Object.freeze({
        cachedSeriesCount: slots.size,
        totalBarsStored: computeTotalBarsStored(),
        inFlightLoads: inFlightLoads.size,
        queuedWarmups: warmupQueue.length,
        activeWarmupWorkers,
        ticksFusedCount,
        cacheHits,
        cacheMisses,
        evictionsCount,
      }),
      lastError,
    });
  }

  function notify(touchedKeys?: Iterable<string>): void {
    version += 1;
    cachedSnapshot = buildSnapshot();

    for (const listener of globalListeners) {
      try {
        listener();
      } catch {
        // Isolate subscriber errors.
      }
    }

    if (touchedKeys) {
      const notified = new Set<string>();
      for (const key of touchedKeys) {
        if (notified.has(key)) {
          continue;
        }
        notified.add(key);
        const set = seriesListeners.get(key);
        if (!set) {
          continue;
        }
        for (const listener of set) {
          try {
            listener();
          } catch {
            // Isolate per-series subscriber errors.
          }
        }
      }
    }
  }

  function rollSessionIfNeeded(referenceMs: number = now()): void {
    const today = getTodayIstDateKey(referenceMs);
    if (today <= sessionDate) {
      return;
    }

    sessionDate = today;
    lastDayVolumeBySymbol.clear();

    const touched: string[] = [];
    for (const [key, slot] of slots.entries()) {
      if (isIntradayInterval(slot.interval)) {
        slot.expiresAt = 0;
        slot.staleUntil = 0;
        slot.cachedEntry = null;
        if (!slot.stitched) {
          slot.buffer.clear();
          slots.delete(key);
        }
        touched.push(key);
      } else {
        slot.expiresAt = 0;
        slot.staleUntil = 0;
        slot.cachedEntry = null;
        touched.push(key);
      }
    }

    if (touched.length > 0) {
      notify(touched);
    }
  }

  function promoteSlot(slot: InternalSeriesSlot): InternalSeriesSlot {
    slots.delete(slot.key);
    slots.set(slot.key, slot);
    return slot;
  }

  function evictIfNeeded(): void {
    while (slots.size >= maxSeriesEntries) {
      // Prefer evicting the oldest non-index stock slot before touching core indices.
      let victimKey: string | undefined;
      for (const [k, s] of slots.entries()) {
        if (!isUniverseIndex(s.symbol)) {
          victimKey = k;
          break;
        }
      }
      if (victimKey === undefined) {
        victimKey = slots.keys().next().value;
      }
      if (victimKey === undefined) {
        break;
      }
      slots.delete(victimKey);
      evictionsCount += 1;
    }
  }

  function getOrCreateSlot(
    symbol: string,
    interval: CanonicalCandleInterval
  ): InternalSeriesSlot {
    const key = makeSeriesKey(symbol, interval);
    const existing = slots.get(key);
    if (existing) {
      return promoteSlot(existing);
    }

    evictIfNeeded();
    const capacity = CANDLE_CACHE_LIMITS.CAPACITY_BY_INTERVAL[interval];
    const slot: InternalSeriesSlot = {
      key,
      symbol,
      interval,
      buffer: createCandleRingBuffer(capacity),
      dateIst: sessionDate,
      stitched: false,
      fetchedAt: 0,
      updatedAt: 0,
      expiresAt: 0,
      staleUntil: 0,
      cachedEntryVersion: -1,
      cachedEntryStale: false,
      cachedEntry: null,
    };
    slots.set(key, slot);
    return slot;
  }

  function buildSlotEntry(
    slot: InternalSeriesSlot,
    referenceMs: number = now()
  ): CandleSeriesEntry {
    const stale =
      slot.expiresAt > 0
        ? referenceMs >= slot.expiresAt
        : slot.buffer.size() > 0 &&
          (slot.fetchedAt > 0 || slot.dateIst !== sessionDate);
    const bufVersion = slot.buffer.version();

    if (
      slot.cachedEntry &&
      slot.cachedEntryVersion === bufVersion &&
      slot.cachedEntryStale === stale
    ) {
      return slot.cachedEntry;
    }

    const tuples = slot.buffer.toTuples();
    const entry: CandleSeriesEntry = Object.freeze({
      key: slot.key,
      symbol: slot.symbol,
      interval: slot.interval,
      dateIst: slot.dateIst,
      stitched: slot.stitched,
      fetchedAt: slot.fetchedAt,
      updatedAt: slot.updatedAt,
      version: bufVersion,
      count: tuples.length,
      tuples,
      candles: slot.buffer.toCandles(),
      columns: slot.buffer.toColumns(),
      stale,
    });

    slot.cachedEntry = entry;
    slot.cachedEntryVersion = bufVersion;
    slot.cachedEntryStale = stale;
    return entry;
  }

  function deleteSymbolSlots(canonical: string): number {
    let removed = 0;
    const touched: string[] = [];
    for (const [key, slot] of slots.entries()) {
      if (slot.symbol === canonical) {
        slot.buffer.clear();
        slots.delete(key);
        touched.push(key);
        removed += 1;
      }
    }
    lastDayVolumeBySymbol.delete(canonical);
    if (touched.length > 0) {
      notify(touched);
    }
    return removed;
  }

  const unsubscribeUniverse = autoSyncUniverse
    ? subscribeUniverseRotation((evt) => {
        if (destroyed || !evt.structural) {
          return;
        }
        for (const sym of evt.diff.removed) {
          deleteSymbolSlots(sym);
        }
        for (const sym of evt.diff.keyChanged) {
          deleteSymbolSlots(sym);
        }
      })
    : null;

  async function executeNetworkLoad(
    symbol: string,
    interval: CanonicalCandleInterval,
    loadOpts?: CandleLoadOptions
  ): Promise<CandleSeriesEntry> {
    const isIntraday = isIntradayInterval(interval);
    const wantsStitched = isIntraday && Boolean(loadOpts?.stitched);
    const hasExplicitRange = Boolean(loadOpts?.from || loadOpts?.to);

    let tuples: readonly SpotCandleTuple[];
    let fetchedAt: number;
    let dateIst: string;
    let stitched = false;

    if (wantsStitched) {
      const stitchedRes = await fetchStitchedIntradaySeries(symbol, {
        interval,
        lookbackDays: loadOpts?.lookbackDays,
        from: loadOpts?.from,
        limit: loadOpts?.limit,
        forceRefresh: loadOpts?.forceRefresh,
        signal: loadOpts?.signal,
        timeoutMs: loadOpts?.timeoutMs,
      });
      tuples = stitchedRes.tuples;
      fetchedAt = stitchedRes.fetchedAt;
      dateIst = stitchedRes.date;
      stitched = true;
    } else if (isIntraday && !hasExplicitRange) {
      const intradayRes = await fetchIntradayCandles(symbol, {
        interval,
        limit: loadOpts?.limit,
        forceRefresh: loadOpts?.forceRefresh,
        signal: loadOpts?.signal,
        timeoutMs: loadOpts?.timeoutMs,
      });
      tuples = intradayRes.tuples;
      fetchedAt = intradayRes.fetchedAt;
      dateIst = intradayRes.date;
    } else {
      const histRes = await fetchHistoricalCandles(symbol, {
        interval,
        from: loadOpts?.from,
        to: loadOpts?.to,
        limit: loadOpts?.limit,
        forceRefresh: loadOpts?.forceRefresh,
        signal: loadOpts?.signal,
        timeoutMs: loadOpts?.timeoutMs,
      });
      tuples = histRes.tuples;
      fetchedAt = histRes.fetchedAt;
      dateIst = histRes.date;
    }

    if (destroyed || hasExplicitRange) {
      const tempBuf = createCandleRingBuffer(
        Math.max(CANDLE_CACHE_LIMITS.CAPACITY_BY_INTERVAL[interval], tuples.length)
      );
      tempBuf.replaceAll(tuples);
      return Object.freeze({
        key: makeSeriesKey(symbol, interval),
        symbol,
        interval,
        dateIst,
        stitched,
        fetchedAt,
        updatedAt: fetchedAt,
        version: tempBuf.version(),
        count: tempBuf.size(),
        tuples: tempBuf.toTuples(),
        candles: tempBuf.toCandles(),
        columns: tempBuf.toColumns(),
        stale: false,
      });
    }

    rollSessionIfNeeded(fetchedAt);

    const slot = getOrCreateSlot(symbol, interval);
    const existingTuples = slot.buffer.toTuples();

    // Preserve prior stitched multi-day history when refreshing today's intraday slice.
    if (
      isIntraday &&
      !stitched &&
      slot.stitched &&
      existingTuples.length > 0 &&
      tuples.length > 0
    ) {
      const merged = mergeSpotCandleSeries(
        existingTuples,
        tuples,
        slot.buffer.capacity
      );
      slot.buffer.replaceAll(merged.tuples);
    } else if (tuples.length > 0 || existingTuples.length === 0) {
      slot.buffer.replaceAll(tuples);
      slot.stitched = stitched || (slot.stitched && isIntraday);
    }

    const ttlMs = isIntraday ? intradayTtlMs : dailyTtlMs;
    const swrMs = isIntraday ? intradaySwrMs : dailySwrMs;

    slot.dateIst = dateIst;
    slot.fetchedAt = fetchedAt;
    slot.updatedAt = fetchedAt;
    slot.expiresAt = fetchedAt + ttlMs;
    slot.staleUntil = fetchedAt + ttlMs + swrMs;
    slot.cachedEntry = null;
    lastError = null;

    const entry = buildSlotEntry(slot, fetchedAt);
    notify([slot.key]);
    return entry;
  }

  /**
   * Hydrates or returns a cached OHLCV ring-buffer entry for `(symbol, interval)`
   * with singleflight deduplication and session-aware SWR revalidation.
   */
  async function loadCandles(
    rawSymbol: string,
    loadOpts?: CandleLoadOptions
  ): Promise<CandleSeriesEntry> {
    if (destroyed) {
      throw new Error('CandleCache has been destroyed.');
    }

    const symbol = resolveCanonicalSymbolOrThrow(rawSymbol);
    const interval = normalizeCandleInterval(loadOpts?.interval ?? '5m', false);
    if (!interval) {
      throw new RangeError(
        `Unsupported candle interval "${String(loadOpts?.interval ?? '').slice(0, 24)}".`
      );
    }

    rollSessionIfNeeded();

    const key = makeSeriesKey(symbol, interval);
    const currentTs = now();
    const forceRefresh = Boolean(loadOpts?.forceRefresh);
    const wantsStitched =
      isIntradayInterval(interval) && Boolean(loadOpts?.stitched);

    if (!forceRefresh && !loadOpts?.from && !loadOpts?.to) {
      const existing = slots.get(key);
      if (existing && existing.buffer.size() > 0) {
        const stitchedSatisfied = !wantsStitched || existing.stitched;
        if (stitchedSatisfied && currentTs < existing.expiresAt) {
          cacheHits += 1;
          promoteSlot(existing);
          return buildSlotEntry(existing, currentTs);
        }

        if (stitchedSatisfied && currentTs < existing.staleUntil) {
          cacheHits += 1;
          promoteSlot(existing);

          if (!inFlightLoads.has(key)) {
            const bg = executeNetworkLoad(symbol, interval, {
              ...loadOpts,
              signal: undefined,
            })
              .catch((err) => {
                if (!destroyed) {
                  lastError = classifyCandlesError(err);
                  notify();
                }
              })
              .finally(() => {
                if (inFlightLoads.get(key) === bg) {
                  inFlightLoads.delete(key);
                  notify();
                }
              }) as Promise<CandleSeriesEntry>;
            inFlightLoads.set(key, bg);
          }

          return buildSlotEntry(existing, currentTs);
        }
      }
    }

    cacheMisses += 1;

    if (!forceRefresh && !loadOpts?.signal && !loadOpts?.from && !loadOpts?.to) {
      const existingFlight = inFlightLoads.get(key);
      if (existingFlight) {
        return existingFlight;
      }
    }

    const promise = executeNetworkLoad(symbol, interval, loadOpts)
      .catch((err) => {
        if (!destroyed && !loadOpts?.signal?.aborted) {
          lastError = classifyCandlesError(err);
          notify();
        }
        throw err;
      })
      .finally(() => {
        if (inFlightLoads.get(key) === promise) {
          inFlightLoads.delete(key);
          notify();
        }
      });

    if (!loadOpts?.signal && !loadOpts?.from && !loadOpts?.to) {
      inFlightLoads.set(key, promise);
      notify();
    }

    return promise;
  }

  function getSeries(
    rawSymbol: string,
    rawInterval = '5m'
  ): CandleSeriesEntry | null {
    rollSessionIfNeeded();
    const symbol = resolveUniverseQuoteSymbol(rawSymbol);
    const interval = normalizeCandleInterval(rawInterval, false);
    if (!symbol || !interval) {
      return null;
    }

    const slot = slots.get(makeSeriesKey(symbol, interval));
    if (!slot || slot.buffer.size() === 0) {
      return null;
    }

    promoteSlot(slot);
    return buildSlotEntry(slot);
  }

  function getTuples(
    rawSymbol: string,
    rawInterval = '5m'
  ): readonly SpotCandleTuple[] {
    return getSeries(rawSymbol, rawInterval)?.tuples ?? EMPTY_TUPLES;
  }

  function getColumns(
    rawSymbol: string,
    rawInterval = '5m'
  ): CandleColumnarArrays | null {
    return getSeries(rawSymbol, rawInterval)?.columns ?? null;
  }

  /**
   * Returns exact cached tuples for `targetInterval` if warm, or synthesizes
   * them in-memory at 0ms network cost from a finer warm intraday ring buffer
   * via IST `09:15`-anchored `resampleSpotCandles()`.
   */
  function getDerivedCandles(
    rawSymbol: string,
    targetInterval: IntradayCandleInterval | '1d'
  ): readonly SpotCandleTuple[] | null {
    const direct = getSeries(rawSymbol, targetInterval);
    if (direct && direct.count > 0) {
      return direct.tuples;
    }

    const symbol = resolveUniverseQuoteSymbol(rawSymbol);
    if (!symbol) {
      return null;
    }

    const candidateSources = FINER_SOURCE_ORDER[targetInterval];
    for (const srcInterval of candidateSources) {
      const src = getSeries(symbol, srcInterval);
      if (src && src.count > 0) {
        return resampleSpotCandles(src.tuples, targetInterval);
      }
    }

    return null;
  }

  function getOrbLocks(
    rawSymbol: string,
    preferredInterval: IntradayCandleInterval = '5m'
  ): Readonly<Record<OrbWindowMinutes, OrbWindowLock>> | null {
    const symbol = resolveUniverseQuoteSymbol(rawSymbol);
    if (!symbol) {
      return null;
    }
    const tuples =
      getSeries(symbol, preferredInterval)?.tuples ??
      getSeries(symbol, '1m')?.tuples ??
      getSeries(symbol, '5m')?.tuples ??
      null;
    if (!tuples || tuples.length === 0) {
      return null;
    }
    const ts = now();
    return computeIstOrbLocks(tuples, getTodayIstDateKey(ts), ts);
  }

  function getSessionAnchors(
    rawSymbol: string,
    preferredInterval: IntradayCandleInterval = '5m'
  ): IntradaySessionAnchors | null {
    const symbol = resolveUniverseQuoteSymbol(rawSymbol);
    if (!symbol) {
      return null;
    }
    const intraday =
      getSeries(symbol, preferredInterval)?.tuples ??
      getSeries(symbol, '1m')?.tuples ??
      getSeries(symbol, '5m')?.tuples ??
      null;
    if (!intraday || intraday.length === 0) {
      return null;
    }
    const daily = getSeries(symbol, '1d')?.tuples ?? null;
    const ts = now();
    return computeSessionAnchors(intraday, daily, getTodayIstDateKey(ts), ts);
  }

  /**
   * Fuses one real-time spot tick into all warm intraday ring buffers for that
   * symbol (aligned to NSE `09:15 IST`), computing monotonic incremental bar
   * volume from Upstox cumulative day volume without fabricating volumes.
   */
  function ingestSpotTickInternal(
    tick: SpotTickIngestInput,
    batchTouchedSet?: Set<string>
  ): number {
    if (destroyed || !tick || !Number.isFinite(tick.ltp) || tick.ltp <= 0) {
      return 0;
    }

    const symbol = resolveUniverseQuoteSymbol(tick.symbol);
    if (!symbol) {
      return 0;
    }

    const tsMs =
      typeof tick.updatedAt === 'number' &&
      Number.isFinite(tick.updatedAt) &&
      tick.updatedAt > 0
        ? Math.round(tick.updatedAt)
        : now();

    const tickDate = getTodayIstDateKey(tsMs);
    if (tickDate < sessionDate) {
      return 0;
    }
    rollSessionIfNeeded(tsMs);

    // Compute exact incremental bar volume from cumulative day volume.
    let volDelta: number | null = null;
    if (
      typeof tick.volume === 'number' &&
      Number.isFinite(tick.volume) &&
      tick.volume >= 0
    ) {
      const cleanDayVol = Math.round(tick.volume);
      const prevDayVol = lastDayVolumeBySymbol.get(symbol);
      if (prevDayVol === undefined) {
        // First observation today: record baseline without dumping prior session volume into one bar.
        lastDayVolumeBySymbol.set(symbol, cleanDayVol);
      } else if (cleanDayVol >= prevDayVol) {
        volDelta = cleanDayVol - prevDayVol;
        lastDayVolumeBySymbol.set(symbol, cleanDayVol);
      } else {
        // Feed counter reset: re-anchor baseline cleanly.
        lastDayVolumeBySymbol.set(symbol, cleanDayVol);
      }
    }

    const price = round2(tick.ltp);
    const touchedKeys: string[] = [];

    for (const interval of INTRADAY_INTERVAL_LIST) {
      const key = makeSeriesKey(symbol, interval);
      let slot = slots.get(key);

      if (!slot) {
        if (tick.createIfMissing && (interval === '1m' || interval === '5m')) {
          slot = getOrCreateSlot(symbol, interval);
        } else {
          continue;
        }
      }

      if (slot.buffer.size() === 0 && !tick.createIfMissing) {
        continue;
      }

      const bucketTs = alignTimestampToIstBar(tsMs, interval);
      const last = slot.buffer.getLast();

      if (last && bucketTs < last[0]) {
        continue;
      }

      if (last && bucketTs === last[0]) {
        const nextHigh = price > last[2] ? price : last[2];
        const nextLow = price < last[3] ? price : last[3];
        const nextVol =
          volDelta !== null
            ? (last[5] ?? 0) + volDelta
            : last[5];

        if (
          nextHigh === last[2] &&
          nextLow === last[3] &&
          price === last[4] &&
          nextVol === last[5]
        ) {
          continue;
        }

        slot.buffer.upsertBar(
          Object.freeze([bucketTs, last[1], nextHigh, nextLow, price, nextVol])
        );
      } else {
        slot.buffer.upsertBar(
          Object.freeze([bucketTs, price, price, price, price, volDelta])
        );
      }

      slot.dateIst = tickDate;
      slot.updatedAt = tsMs;
      slot.cachedEntry = null;
      touchedKeys.push(key);
      if (batchTouchedSet) {
        batchTouchedSet.add(key);
      }
    }

    if (!batchTouchedSet && touchedKeys.length > 0) {
      ticksFusedCount += 1;
      notify(touchedKeys);
    }

    return touchedKeys.length;
  }

  function ingestSpotTick(tick: SpotTickIngestInput): number {
    return ingestSpotTickInternal(tick);
  }

  /**
   * Batch-ingests a spot quote map (from `SSE_STREAM` `ticks` / `snapshot` or
   * `MARKET_STORE`) into warm intraday buffers with one coalesced notification.
   */
  function ingestSpotQuotes(quotes: Readonly<Record<string, Quote>>): number {
    if (destroyed) {
      return 0;
    }
    const batchTouched = new Set<string>();
    let updatedSeriesTotal = 0;
    for (const quote of Object.values(quotes)) {
      if (!quote || !Number.isFinite(quote.ltp) || quote.ltp <= 0) {
        continue;
      }
      updatedSeriesTotal += ingestSpotTickInternal(
        {
          symbol: quote.symbol,
          ltp: quote.ltp,
          volume: quote.volume,
          updatedAt: quote.updatedAt,
        },
        batchTouched
      );
    }
    if (batchTouched.size > 0) {
      ticksFusedCount += 1;
      notify([...batchTouched]);
    }
    return updatedSeriesTotal;
  }
  function insertSortedWarmupJob(job: PendingWarmupJob): void {
    let idx = warmupQueue.length;
    while (idx > 0 && (warmupQueue[idx - 1]?.priorityRank ?? 99) > job.priorityRank) {
      idx -= 1;
    }
    warmupQueue.splice(idx, 0, job);
  }

  function promoteWarmupJob(job: PendingWarmupJob, nextRank: number): void {
    if (nextRank >= job.priorityRank) {
      return;
    }
    job.priorityRank = nextRank;
    const idx = warmupQueue.indexOf(job);
    if (idx !== -1) {
      warmupQueue.splice(idx, 1);
      insertSortedWarmupJob(job);
    }
  }

  function pumpWarmupQueue(): void {
    if (destroyed) {
      return;
    }

    while (activeWarmupWorkers < maxWarmupWorkers && warmupQueue.length > 0) {
      const job = warmupQueue.shift();
      if (!job) {
        break;
      }
      warmupByKey.delete(job.key);

      const activeWaiters = job.waiters.filter((w) => !w.settled);
      if (activeWaiters.length === 0) {
        continue;
      }

      activeWarmupWorkers += 1;
      notify();

      void (async () => {
        let outcome: CandleWarmupJobResult;
        try {
          const entry = await loadCandles(job.symbol, {
            interval: job.interval,
            stitched: job.stitched,
            lookbackDays: job.lookbackDays,
          });
          outcome = Object.freeze({
            symbol: job.symbol,
            interval: job.interval,
            ok: true,
            count: entry.count,
            error: null,
          });
        } catch (err) {
          outcome = Object.freeze({
            symbol: job.symbol,
            interval: job.interval,
            ok: false,
            count: 0,
            error: classifyCandlesError(err),
          });
        }

        for (const waiter of activeWaiters) {
          if (waiter.settled) {
            continue;
          }
          waiter.settled = true;
          waiter.detachAbort();
          waiter.resolve(outcome);
        }

        activeWarmupWorkers = Math.max(0, activeWarmupWorkers - 1);
        notify();
        pumpWarmupQueue();
      })();
    }
  }

  /**
   * Enqueues one or more symbols into the bounded 4-worker priority warmup
   * queue (`critical` > `high` > `normal`), coalescing duplicate jobs and
   * automatically promoting already-queued symbols when requested at higher
   * priority (e.g. user opens a stock in `CHART_PAGE`).
   */
  function enqueueWarmup(
    rawSymbols: readonly string[],
    warmupOpts?: CandleWarmupOptions
  ): Promise<readonly CandleWarmupJobResult[]> {
    if (destroyed || rawSymbols.length === 0) {
      return Promise.resolve(Object.freeze([]));
    }

    const interval = normalizeCandleInterval(
      warmupOpts?.interval ?? '5m',
      false
    );
    if (!interval) {
      return Promise.reject(
        new RangeError(
          `Unsupported warmup interval "${String(warmupOpts?.interval ?? '').slice(0, 24)}".`
        )
      );
    }

    const stitched =
      isIntradayInterval(interval) && Boolean(warmupOpts?.stitched);
    const lookbackDays = warmupOpts?.lookbackDays ?? null;
    const priorityRank = PRIORITY_RANK[warmupOpts?.priority ?? 'normal'];
    const signal = warmupOpts?.signal ?? null;

    const uniqueSymbols = [
      ...new Set(
        rawSymbols
          .map((s) => resolveUniverseQuoteSymbol(s))
          .filter((s): s is string => s !== null)
      ),
    ];

    if (uniqueSymbols.length === 0) {
      return Promise.resolve(Object.freeze([]));
    }

    const promises = uniqueSymbols.map(
      (symbol) =>
        new Promise<CandleWarmupJobResult>((resolve) => {
          if (signal?.aborted) {
            resolve(
              Object.freeze({
                symbol,
                interval,
                ok: false,
                count: 0,
                error: {
                  state: 'error' as const,
                  retryable: false,
                  retryAfterMs: null,
                  status: null,
                  serverCode: 'ABORTED',
                  message: 'Candle warmup job aborted.',
                },
              })
            );
            return;
          }

          const jobKey = `${symbol}::${interval}::${stitched ? 'st' : 'raw'}`;
          let job = warmupByKey.get(jobKey);

          const waiter = {
            resolve,
            signal,
            detachAbort: () => {},
            settled: false,
          };

          if (signal) {
            const onAbort = (): void => {
              if (waiter.settled) {
                return;
              }
              waiter.settled = true;
              waiter.detachAbort();
              resolve(
                Object.freeze({
                  symbol,
                  interval,
                  ok: false,
                  count: 0,
                  error: {
                    state: 'error' as const,
                    retryable: false,
                    retryAfterMs: null,
                    status: null,
                    serverCode: 'ABORTED',
                    message: 'Candle warmup job aborted.',
                  },
                })
              );
            };
            waiter.detachAbort = () => {
              signal.removeEventListener('abort', onAbort);
            };
            signal.addEventListener('abort', onAbort, { once: true });
          }

          if (job) {
            job.waiters.push(waiter);
            promoteWarmupJob(job, priorityRank);
          } else {
            job = {
              key: jobKey,
              symbol,
              interval,
              stitched,
              lookbackDays,
              priorityRank,
              waiters: [waiter],
            };
            warmupByKey.set(jobKey, job);
            insertSortedWarmupJob(job);
          }
        })
    );

    notify();
    pumpWarmupQueue();

    return Promise.all(promises).then((results) => Object.freeze(results));
  }

  function invalidateSymbol(rawSymbol: string): number {
    const canonical =
      resolveUniverseQuoteSymbol(rawSymbol) ?? rawSymbol.trim().toUpperCase();
    if (!canonical) {
      return 0;
    }
    const removed = deleteSymbolSlots(canonical);
    invalidateCandlesCache(canonical);
    return removed;
  }

  function invalidateAll(): void {
    const touched = [...slots.keys()];
    for (const slot of slots.values()) {
      slot.buffer.clear();
    }
    slots.clear();
    lastDayVolumeBySymbol.clear();
    lastError = null;
    invalidateCandlesCache();
    notify(touched);
  }

  function subscribe(listener: () => void): () => void {
    globalListeners.add(listener);
    return () => {
      globalListeners.delete(listener);
    };
  }

  function subscribeSeries(
    rawSymbol: string,
    rawInterval: string,
    listener: () => void
  ): () => void {
    const symbol =
      resolveUniverseQuoteSymbol(rawSymbol) ?? rawSymbol.trim().toUpperCase();
    const interval = normalizeCandleInterval(rawInterval, false);
    if (!symbol || !interval) {
      return () => {};
    }
    const key = makeSeriesKey(symbol, interval);
    let set = seriesListeners.get(key);
    if (!set) {
      set = new Set();
      seriesListeners.set(key, set);
    }
    set.add(listener);
    return () => {
      const curr = seriesListeners.get(key);
      if (!curr) {
        return;
      }
      curr.delete(listener);
      if (curr.size === 0) {
        seriesListeners.delete(key);
      }
    };
  }

  function destroy(): void {
    destroyed = true;
    unsubscribeUniverse?.();

    const pendingJobs = warmupQueue.splice(0, warmupQueue.length);
    warmupByKey.clear();
    for (const job of pendingJobs) {
      for (const waiter of job.waiters) {
        if (waiter.settled) {
          continue;
        }
        waiter.settled = true;
        waiter.detachAbort();
        waiter.resolve(
          Object.freeze({
            symbol: job.symbol,
            interval: job.interval,
            ok: false,
            count: 0,
            error: {
              state: 'error' as const,
              retryable: false,
              retryAfterMs: null,
              status: null,
              serverCode: 'DESTROYED',
              message: 'CandleCache destroyed before warmup execution.',
            },
          })
        );
      }
    }

    for (const slot of slots.values()) {
      slot.buffer.clear();
    }
    slots.clear();
    lastDayVolumeBySymbol.clear();
    inFlightLoads.clear();
    globalListeners.clear();
    seriesListeners.clear();
  }

  return {
    getSnapshot: () => cachedSnapshot,
    subscribe,
    subscribeSeries,
    loadCandles,
    getSeries,
    getTuples,
    getColumns,
    getDerivedCandles,
    getOrbLocks,
    getSessionAnchors,
    ingestSpotTick,
    ingestSpotQuotes,
    enqueueWarmup,
    invalidateSymbol,
    invalidateAll,
    destroy,
  };
}

/** Shared lazy singleton OHLCV ring-buffer cache across `DATA_HUB` & UI. */
export const candleCache: CandleCacheInstance = createCandleCache();

export function loadCachedCandles(
  symbol: string,
  options?: CandleLoadOptions
): Promise<CandleSeriesEntry> {
  return candleCache.loadCandles(symbol, options);
}

export function getCachedCandles(
  symbol: string,
  interval?: string
): CandleSeriesEntry | null {
  return candleCache.getSeries(symbol, interval);
}

export function getCachedCandleColumns(
  symbol: string,
  interval?: string
): CandleColumnarArrays | null {
  return candleCache.getColumns(symbol, interval);
}

export function getDerivedCachedCandles(
  symbol: string,
  targetInterval: IntradayCandleInterval | '1d'
): readonly SpotCandleTuple[] | null {
  return candleCache.getDerivedCandles(symbol, targetInterval);
}

export function getIntradayOrbLocks(
  symbol: string,
  preferredInterval?: IntradayCandleInterval
): Readonly<Record<OrbWindowMinutes, OrbWindowLock>> | null {
  return candleCache.getOrbLocks(symbol, preferredInterval);
}

export function getCachedSessionAnchors(
  symbol: string,
  preferredInterval?: IntradayCandleInterval
): IntradaySessionAnchors | null {
  return candleCache.getSessionAnchors(symbol, preferredInterval);
}

export function ingestSpotTickIntoCandleCache(
  tick: SpotTickIngestInput
): number {
  return candleCache.ingestSpotTick(tick);
}

export function ingestSpotQuotesIntoCandleCache(
  quotes: Readonly<Record<string, Quote>>
): number {
  return candleCache.ingestSpotQuotes(quotes);
}

export function enqueueCandleWarmup(
  symbols: readonly string[],
  options?: CandleWarmupOptions
): Promise<readonly CandleWarmupJobResult[]> {
  return candleCache.enqueueWarmup(symbols, options);
}

export function subscribeCandleCache(listener: () => void): () => void {
  return candleCache.subscribe(listener);
}

export function subscribeCandleSeries(
  symbol: string,
  interval: string,
  listener: () => void
): () => void {
  return candleCache.subscribeSeries(symbol, interval, listener);
}

export function getCandleCacheSnapshot(): Readonly<CandleCacheSnapshot> {
  return candleCache.getSnapshot();
}

export function invalidateCandleCache(symbol?: string): void {
  if (typeof symbol === 'string' && symbol.trim()) {
    candleCache.invalidateSymbol(symbol);
    return;
  }
  candleCache.invalidateAll();
}
