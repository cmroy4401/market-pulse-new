// src/DATA_HUB/CANDLES_API.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/CANDLES_API.ts — STEP 01 (FILE 15/19)
 * SPOT-ONLY V3 CANDLES TRANSPORT, IST 09:15 RESAMPLER, STITCHER & BATCHER
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the typed, zero-fake-data HTTP client and pure OHLCV processing
 *   layer synchronized with `server/ROUTES/CANDLES.mjs`:
 *     - Spot-only `GET /api/candles/history/:symbol` and
 *       `GET /api/candles/intraday/:symbol` fetchers requesting compact
 *       6-column wire tuples (`[tsMs, open, high, low, close, volume]`) with
 *       weak ETag `304`, SWR caching, and 3-tier session-aware client TTLs
 *       (active intraday, today's history, and immutable past windows).
 *     - Exact client-side mirror of server interval normalization and IST
 *       lookback clamping (`planHistoryDateRange`) preventing malformed dates,
 *       inverted ranges, or unsupported intraday intervals before network I/O.
 *     - Strict spot-only boundary sanitizer (`sanitizeSpotCandles`) stripping
 *       derivatives OI, enforcing `low <= open,close <= high`, deduplicating
 *       timestamps, preserving explicit `0` or `null` volumes, and zero-cost
 *       adapters (`tuplesToSpotCandles`, `tuplesToChartBars`, and 60fps
 *       `Float64Array` `buildCandleColumnarArrays`).
 *     - Concurrent history + live intraday stitching (`fetchStitchedIntradaySeries`)
 *       with overlap preference for fresher intraday bars and graceful holiday
 *       tolerance, plus an NSE/BSE IST `09:15`-anchored OHLCV resampler
 *       (`resampleSpotCandles`).
 *     - Bounded-concurrency multi-symbol batch scanner (`fetchCandlesBatch`),
 *       per-key `10s` `?refresh=1` cooldown guard, and structured availability
 *       classification (`classifyCandlesError`).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./API_CONFIG`, `./REQUEST_CACHE`, `./MARKET_TYPES`,
 *              `./UNIVERSE_STORE`, `./OPTIONS_ATM_API`.
 *   - Exports: `CANDLES_API_LIMITS`, `CANDLE_INTERVAL_SPECS`,
 *              `CandleRouteKind`, `CandleWireFormat`,
 *              `CanonicalCandleInterval`, `IntradayCandleInterval`,
 *              `SpotCandleTuple`, `SpotCandle`, `ChartBar`,
 *              `CandleColumnarArrays`, `CandleIntervalSpec`,
 *              `CandleHistoryRangePlan`, `CandlesAvailabilityState`,
 *              `CandlesAvailabilityInfo`, `CandlesFetchBaseOptions`,
 *              `HistoryCandlesFetchOptions`, `IntradayCandlesFetchOptions`,
 *              `StitchedCandlesFetchOptions`, `BatchCandlesFetchOptions`,
 *              `SanitizedCandlesResult`, `NormalizedCandlesResult`,
 *              `StitchedCandlesResult`, `BatchCandlesResult`,
 *              `normalizeCandleInterval`, `isIntradayInterval`,
 *              `getIntervalStepMs`, `planHistoryDateRange`,
 *              `classifyCandlesError`, `sanitizeSpotCandles`,
 *              `tuplesToSpotCandles`, `tuplesToChartBars`,
 *              `buildCandleColumnarArrays`, `mergeSpotCandleSeries`,
 *              `resampleSpotCandles`, `fetchHistoricalCandles`,
 *              `fetchIntradayCandles`, `fetchStitchedIntradaySeries`,
 *              `fetchCandlesBatch`, `prefetchCandles`,
 *              `invalidateCandlesCache`, `getCandleRefreshCooldownRemainingMs`,
 *              `resetCandleRefreshCooldowns`.
 *   - State:   Bounded per-key refresh cooldown Map (max 256 keys) mirroring
 *              server `10s` per-key `?refresh=1` throttle.
 *
 * Connected Modules:
 *   - Imports: `./API_CONFIG`, `./REQUEST_CACHE`, `./MARKET_TYPES`,
 *              `./UNIVERSE_STORE`, `./OPTIONS_ATM_API`
 *   - Used by: `CANDLE_CACHE.ts`, `MARKET_STORE.ts`, `DATA_HUB_COORDINATOR.ts`,
 *              `STRATEGIES_LIB/`, `INTRADAY_BOOSTER/`, `AI_AGENTS/`,
 *              `CHART_PAGE/`, and `STEP 10 Market Tab Bridge` (`spotCandles.ts`).
 * ============================================================================
 */

import {
  API_ENDPOINTS,
  API_TIMEOUTS,
  buildApiUrl,
} from './API_CONFIG';
import type { ApiQueryParams, ServerResponseMeta } from './API_CONFIG';
import {
  cachedGetJson,
  invalidateCacheTag,
  isRequestCacheError,
  prefetchJson,
  symbolTag,
} from './REQUEST_CACHE';
import type { CacheDataSource, RequestCacheError } from './REQUEST_CACHE';
import { isPlainRecord, isSpotInstrumentKey } from './MARKET_TYPES';
import {
  getUniverseInstrument,
  resolveUniverseQuoteSymbol,
} from './UNIVERSE_STORE';
import { getTodayIstDateKey, isValidExpiryDate } from './OPTIONS_ATM_API';

export type CandleRouteKind = 'history' | 'intraday';
export type CandleWireFormat = 'tuple' | 'object';

export type IntradayCandleInterval = '1m' | '3m' | '5m' | '15m' | '30m' | '1h';
export type CanonicalCandleInterval =
  | IntradayCandleInterval
  | '1d'
  | '1w'
  | '1M';

/** Canonical 6-column spot-only candle tuple: `[tsMs, open, high, low, close, volume]`. */
export type SpotCandleTuple = readonly [
  timeMs: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number | null,
];

/** Keyed spot-only OHLCV candle object (millisecond timestamp). */
export interface SpotCandle {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number | null;
}

/** Lightweight Charts / Canvas bar shape (Unix seconds `time` + ms `timeMs`). */
export interface ChartBar {
  /** Unix epoch seconds (`Math.floor(timeMs / 1000)`). */
  readonly time: number;
  readonly timeMs: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number | null;
}

/**
 * Contiguous TypedArray OHLCV columns (`NaN` marks `null` volume; zero
 * fabricated zeros) for 60fps HTML5 Canvas and `STRATEGIES_LIB` indicators.
 */
export interface CandleColumnarArrays {
  readonly length: number;
  readonly timestamps: Float64Array;
  readonly open: Float64Array;
  readonly high: Float64Array;
  readonly low: Float64Array;
  readonly close: Float64Array;
  readonly volume: Float64Array;
}

export interface CandleIntervalSpec {
  readonly canonical: CanonicalCandleInterval;
  /** Server query token compatible with Upstox v3 mapping (`5minute`, `day`, etc.). */
  readonly serverInterval: string;
  readonly v3Unit: 'minutes' | 'hours' | 'days' | 'weeks' | 'months';
  readonly v3Interval: string;
  readonly stepMs: number;
  readonly intradaySupported: boolean;
  readonly defaultLookbackDays: number;
  readonly maxLookbackDays: number;
}

export interface CandleHistoryRangePlan {
  readonly interval: CanonicalCandleInterval;
  readonly spec: CandleIntervalSpec;
  readonly fromDate: string;
  readonly toDate: string;
  readonly todayIst: string;
  readonly clamped: boolean;
  readonly isPastImmutable: boolean;
}

export type CandlesAvailabilityState =
  | 'live'
  | 'unavailable'
  | 'rate-limited'
  | 'no-token'
  | 'token-expired'
  | 'shutting-down'
  | 'not-found'
  | 'invalid-request'
  | 'offline'
  | 'error';

export interface CandlesAvailabilityInfo {
  readonly state: CandlesAvailabilityState;
  readonly retryable: boolean;
  readonly retryAfterMs: number | null;
  readonly status: number | null;
  readonly serverCode: string | null;
  readonly message: string;
}

export interface CandlesFetchBaseOptions {
  /** Maximum trailing bars returned (`1..5000`). */
  readonly limit?: number | null;
  /** Request server `?refresh=1` (subject to 10s per-key cooldown). */
  readonly forceRefresh?: boolean;
  readonly ttlMs?: number;
  readonly staleWhileRevalidateMs?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal | null;
}

export interface HistoryCandlesFetchOptions extends CandlesFetchBaseOptions {
  /** Candle interval (default: `'1d'`). Accepts `'1m'`, `'5minute'`, `'day'`, etc. */
  readonly interval?: string;
  /** Start date in `YYYY-MM-DD` (IST calendar); omitted uses interval default lookback. */
  readonly from?: string | null;
  /** End date in `YYYY-MM-DD` (IST calendar); omitted defaults to today IST. */
  readonly to?: string | null;
}

export interface IntradayCandlesFetchOptions extends CandlesFetchBaseOptions {
  /** Intraday interval (`1m`, `3m`, `5m`, `15m`, `30m`, `1h`; default: `'5m'`). */
  readonly interval?: string;
}

export interface StitchedCandlesFetchOptions extends CandlesFetchBaseOptions {
  /** Intraday interval (`1m`, `3m`, `5m`, `15m`, `30m`, `1h`; default: `'5m'`). */
  readonly interval?: string;
  /** Optional historical lookback days (clamped to interval cap). */
  readonly lookbackDays?: number | null;
  readonly from?: string | null;
  /** Succeed with available leg if either history or intraday is empty/unavailable (default: `true`). */
  readonly allowPartial?: boolean;
}

export interface BatchCandlesFetchOptions {
  readonly kind: CandleRouteKind;
  readonly interval?: string;
  readonly from?: string | null;
  readonly to?: string | null;
  readonly limit?: number | null;
  readonly forceRefresh?: boolean;
  /** Bounded worker concurrency (clamped to `[1, 6]`; default `4`). */
  readonly maxConcurrency?: number;
  readonly ttlMs?: number;
  readonly staleWhileRevalidateMs?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal | null;
}

export interface SanitizedCandlesResult {
  readonly tuples: readonly SpotCandleTuple[];
  readonly count: number;
  readonly droppedInvalid: number;
}

export interface NormalizedCandlesResult {
  readonly schema: 1;
  readonly kind: CandleRouteKind;
  readonly spotOnly: true;
  readonly symbol: string;
  readonly requestedSymbol: string;
  readonly instrumentKey: string;
  readonly interval: CanonicalCandleInterval;
  readonly v3Unit: string;
  readonly v3Interval: string;
  readonly date: string;
  readonly at: number;
  readonly marketOpen: boolean | null;
  readonly from: string | null;
  readonly to: string | null;
  readonly clamped: boolean;
  readonly maxLookbackDays: number | null;
  readonly isPastImmutable: boolean;
  readonly count: number;
  readonly totalAvailable: number;
  readonly droppedInvalid: number;
  readonly tuples: readonly SpotCandleTuple[];
  readonly candles: readonly SpotCandle[];
  readonly fromCache: boolean;
  readonly stale: boolean;
  readonly notModified: boolean;
  readonly refreshThrottled: boolean;
  readonly source: CacheDataSource;
  readonly statusCode: number;
  readonly fetchedAt: number;
  readonly serverMeta: ServerResponseMeta;
}

export interface StitchedCandlesResult {
  readonly symbol: string;
  readonly interval: IntradayCandleInterval;
  readonly date: string;
  readonly from: string | null;
  readonly to: string | null;
  readonly historyCount: number;
  readonly intradayCount: number;
  readonly overlapReplacedCount: number;
  readonly count: number;
  readonly marketOpen: boolean | null;
  readonly partial: boolean;
  readonly tuples: readonly SpotCandleTuple[];
  readonly candles: readonly SpotCandle[];
  readonly fetchedAt: number;
}

export interface BatchCandlesResult {
  readonly kind: CandleRouteKind;
  readonly interval: CanonicalCandleInterval;
  readonly requestedCount: number;
  readonly succeeded: readonly string[];
  readonly failed: readonly string[];
  readonly resultsBySymbol: ReadonlyMap<string, NormalizedCandlesResult>;
  readonly errorsBySymbol: ReadonlyMap<string, CandlesAvailabilityInfo>;
  readonly durationMs: number;
}

/** Limits and 3-tier TTL budgets aligned with `server/ROUTES/CANDLES.mjs`. */
export const CANDLES_API_LIMITS = Object.freeze({
  MAX_CANDLE_LIMIT: 5_000,
  REFRESH_COOLDOWN_MS: 10_000,
  MAX_COOLDOWN_KEYS: 256,
  DEFAULT_MAX_CONCURRENCY: 4,
  INTRADAY_TTL_MS: 15_000,
  INTRADAY_SWR_MS: 45_000,
  TODAY_HISTORY_TTL_MS: 45_000,
  TODAY_HISTORY_SWR_MS: 120_000,
  IMMUTABLE_HISTORY_TTL_MS: 15 * 60_000,
  IMMUTABLE_HISTORY_SWR_MS: 30 * 60_000,
} as const);

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1_000;
const NSE_OPEN_OFFSET_FROM_IST_MIDNIGHT_MS = 9 * 60 * 60 * 1_000 + 15 * 60 * 1_000;

/** Canonical Upstox v3 interval specifications mirrored from `CANDLES.mjs`. */
export const CANDLE_INTERVAL_SPECS: Readonly<
  Record<CanonicalCandleInterval, Readonly<CandleIntervalSpec>>
> = Object.freeze({
  '1m': Object.freeze({
    canonical: '1m',
    serverInterval: '1minute',
    v3Unit: 'minutes',
    v3Interval: '1',
    stepMs: 60_000,
    intradaySupported: true,
    defaultLookbackDays: 7,
    maxLookbackDays: 30,
  }),
  '3m': Object.freeze({
    canonical: '3m',
    serverInterval: '3minute',
    v3Unit: 'minutes',
    v3Interval: '3',
    stepMs: 3 * 60_000,
    intradaySupported: true,
    defaultLookbackDays: 7,
    maxLookbackDays: 30,
  }),
  '5m': Object.freeze({
    canonical: '5m',
    serverInterval: '5minute',
    v3Unit: 'minutes',
    v3Interval: '5',
    stepMs: 5 * 60_000,
    intradaySupported: true,
    defaultLookbackDays: 14,
    maxLookbackDays: 30,
  }),
  '15m': Object.freeze({
    canonical: '15m',
    serverInterval: '15minute',
    v3Unit: 'minutes',
    v3Interval: '15',
    stepMs: 15 * 60_000,
    intradaySupported: true,
    defaultLookbackDays: 14,
    maxLookbackDays: 30,
  }),
  '30m': Object.freeze({
    canonical: '30m',
    serverInterval: '30minute',
    v3Unit: 'minutes',
    v3Interval: '30',
    stepMs: 30 * 60_000,
    intradaySupported: true,
    defaultLookbackDays: 30,
    maxLookbackDays: 90,
  }),
  '1h': Object.freeze({
    canonical: '1h',
    serverInterval: '60minute',
    v3Unit: 'hours',
    v3Interval: '1',
    stepMs: 60 * 60_000,
    intradaySupported: true,
    defaultLookbackDays: 30,
    maxLookbackDays: 90,
  }),
  '1d': Object.freeze({
    canonical: '1d',
    serverInterval: 'day',
    v3Unit: 'days',
    v3Interval: '1',
    stepMs: DAY_MS,
    intradaySupported: false,
    defaultLookbackDays: 365,
    maxLookbackDays: 1_095,
  }),
  '1w': Object.freeze({
    canonical: '1w',
    serverInterval: 'week',
    v3Unit: 'weeks',
    v3Interval: '1',
    stepMs: 7 * DAY_MS,
    intradaySupported: false,
    defaultLookbackDays: 1_825,
    maxLookbackDays: 3_650,
  }),
  '1M': Object.freeze({
    canonical: '1M',
    serverInterval: 'month',
    v3Unit: 'months',
    v3Interval: '1',
    stepMs: 30 * DAY_MS,
    intradaySupported: false,
    defaultLookbackDays: 1_825,
    maxLookbackDays: 3_650,
  }),
});

const INTERVAL_ALIAS_MAP: Readonly<Record<string, CanonicalCandleInterval>> =
  Object.freeze({
    '1': '1m',
    '1m': '1m',
    '1min': '1m',
    '1minute': '1m',
    minute: '1m',
    '3': '3m',
    '3m': '3m',
    '3min': '3m',
    '3minute': '3m',
    '5': '5m',
    '5m': '5m',
    '5min': '5m',
    '5minute': '5m',
    '15': '15m',
    '15m': '15m',
    '15min': '15m',
    '15minute': '15m',
    '30': '30m',
    '30m': '30m',
    '30min': '30m',
    '30minute': '30m',
    '60': '1h',
    '60m': '1h',
    '60min': '1h',
    '60minute': '1h',
    '1h': '1h',
    '1hr': '1h',
    '1hour': '1h',
    hour: '1h',
    d: '1d',
    '1d': '1d',
    day: '1d',
    '1day': '1d',
    daily: '1d',
    w: '1w',
    '1w': '1w',
    week: '1w',
    '1week': '1w',
    weekly: '1w',
    mo: '1M',
    '1mo': '1M',
    month: '1M',
    '1month': '1M',
    monthly: '1M',
  });

/**
 * Normalizes any user/UI/Upstox candle interval alias (`'5minute'`, `'5m'`,
 * `'day'`, `'1M'`, `'1h'`) into its canonical `CanonicalCandleInterval`, or
 * returns `null` if unsupported (or disallowed when `intradayOnly` is `true`).
 */
export function normalizeCandleInterval(
  raw: unknown,
  intradayOnly = false
): CanonicalCandleInterval | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  // Distinguish case-sensitive monthly `'1M'` from 1-minute `'1m'`.
  let canonical: CanonicalCandleInterval | null = null;
  if (trimmed === '1M' || trimmed === 'M') {
    canonical = '1M';
  } else {
    const key = trimmed.toLowerCase().replace(/[\s_-]+/g, '');
    canonical = Object.hasOwn(INTERVAL_ALIAS_MAP, key)
      ? (INTERVAL_ALIAS_MAP[key] ?? null)
      : null;
  }

  if (!canonical) {
    return null;
  }

  if (intradayOnly && !CANDLE_INTERVAL_SPECS[canonical].intradaySupported) {
    return null;
  }

  return canonical;
}

/** Type guard checking whether a canonical interval is intraday (`1m`..`1h`). */
export function isIntradayInterval(
  interval: CanonicalCandleInterval
): interval is IntradayCandleInterval {
  return CANDLE_INTERVAL_SPECS[interval].intradaySupported;
}

/** Returns nominal candle bar duration in milliseconds for any canonical interval. */
export function getIntervalStepMs(interval: CanonicalCandleInterval): number {
  return CANDLE_INTERVAL_SPECS[interval].stepMs;
}

function shiftCalendarDate(dateStr: string, deltaDays: number): string {
  const parts = dateStr.split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

function diffCalendarDays(fromDate: string, toDate: string): number {
  const a = Date.parse(`${fromDate}T00:00:00Z`);
  const b = Date.parse(`${toDate}T00:00:00Z`);
  return Math.round((b - a) / DAY_MS);
}

/**
 * Exact client-side mirror of `server/ROUTES/CANDLES.mjs`
 * `resolveHistoryDateRange()`: validates calendar dates, clamps `to` to IST
 * today, enforces interval-specific Upstox v3 lookback caps, and flags
 * immutable past windows (`toDate < todayIst`) for aggressive caching.
 */
export function planHistoryDateRange(
  rawInterval: string = '1d',
  rawFrom?: string | null,
  rawTo?: string | null,
  nowMs: number = Date.now()
): CandleHistoryRangePlan {
  const canonical = normalizeCandleInterval(rawInterval, false);
  if (!canonical) {
    throw new RangeError(
      `Unsupported historical candle interval "${String(rawInterval).slice(0, 24)}".`
    );
  }

  const spec = CANDLE_INTERVAL_SPECS[canonical];
  const todayIst = getTodayIstDateKey(nowMs);
  const fromInput = typeof rawFrom === 'string' ? rawFrom.trim() : '';
  const toInput = typeof rawTo === 'string' ? rawTo.trim() : '';

  if (toInput && !isValidExpiryDate(toInput)) {
    throw new RangeError(
      `Invalid "to" date "${toInput}" (expected YYYY-MM-DD).`
    );
  }
  if (fromInput && !isValidExpiryDate(fromInput)) {
    throw new RangeError(
      `Invalid "from" date "${fromInput}" (expected YYYY-MM-DD).`
    );
  }

  let clamped = false;
  let toDate = toInput || todayIst;
  if (toDate > todayIst) {
    toDate = todayIst;
    clamped = true;
  }

  let fromDate =
    fromInput || shiftCalendarDate(toDate, -spec.defaultLookbackDays);
  if (fromDate > toDate) {
    throw new RangeError(
      `Start date (${fromDate}) must not be later than end date (${toDate}).`
    );
  }

  const spanDays = diffCalendarDays(fromDate, toDate);
  if (spanDays > spec.maxLookbackDays) {
    fromDate = shiftCalendarDate(toDate, -spec.maxLookbackDays);
    clamped = true;
  }

  return Object.freeze({
    interval: canonical,
    spec,
    fromDate,
    toDate,
    todayIst,
    clamped,
    isPastImmutable: toDate < todayIst,
  });
}

/**
 * Classifies `/api/candles/*` HTTP and network errors into a structured
 * `CandlesAvailabilityInfo` covering every `server/ROUTES/CANDLES.mjs` code.
 */
export function classifyCandlesError(error: unknown): CandlesAvailabilityInfo {
  if (isRequestCacheError(error)) {
    const serverCode = error.serverCode?.toUpperCase() ?? null;

    if (serverCode === 'NO_UPSTOX_TOKEN') {
      return {
        state: 'no-token',
        retryable: false,
        retryAfterMs: null,
        status: error.status,
        serverCode,
        message: error.message,
      };
    }

    if (serverCode === 'TOKEN_EXPIRED') {
      return {
        state: 'token-expired',
        retryable: false,
        retryAfterMs: null,
        status: error.status,
        serverCode,
        message: error.message,
      };
    }

    if (serverCode === 'SERVER_SHUTTING_DOWN') {
      return {
        state: 'shutting-down',
        retryable: true,
        retryAfterMs: error.retryAfterMs ?? 3_000,
        status: error.status,
        serverCode,
        message: error.message,
      };
    }

    if (serverCode === 'UPSTOX_RATE_LIMITED' || error.status === 429) {
      return {
        state: 'rate-limited',
        retryable: true,
        retryAfterMs: error.retryAfterMs ?? 3_000,
        status: error.status,
        serverCode: serverCode ?? 'UPSTOX_RATE_LIMITED',
        message: error.message,
      };
    }

    if (serverCode === 'UNKNOWN_SYMBOL' || error.status === 404) {
      return {
        state: 'not-found',
        retryable: false,
        retryAfterMs: null,
        status: error.status,
        serverCode,
        message: error.message,
      };
    }

    if (
      serverCode === 'INVALID_INTERVAL' ||
      serverCode === 'INVALID_FROM_DATE' ||
      serverCode === 'INVALID_TO_DATE' ||
      serverCode === 'INVALID_DATE_RANGE' ||
      serverCode === 'INVALID_LIMIT' ||
      serverCode === 'INVALID_FORMAT' ||
      serverCode === 'NON_SPOT_INSTRUMENT' ||
      serverCode === 'SYMBOL_REQUIRED' ||
      error.status === 400
    ) {
      return {
        state: 'invalid-request',
        retryable: false,
        retryAfterMs: null,
        status: error.status,
        serverCode,
        message: error.message,
      };
    }

    if (
      serverCode === 'CANDLES_UNAVAILABLE' ||
      serverCode === 'PROVIDER_UNAVAILABLE' ||
      error.status === 503
    ) {
      return {
        state: 'unavailable',
        retryable: true,
        retryAfterMs: error.retryAfterMs ?? 3_000,
        status: error.status,
        serverCode: serverCode ?? 'CANDLES_UNAVAILABLE',
        message: error.message,
      };
    }

    if (error.code === 'NETWORK_ERROR' || error.code === 'TIMEOUT') {
      return {
        state: 'offline',
        retryable: true,
        retryAfterMs: error.retryAfterMs,
        status: error.status,
        serverCode,
        message: error.message,
      };
    }

    return {
      state: 'error',
      retryable: error.retryable,
      retryAfterMs: error.retryAfterMs,
      status: error.status,
      serverCode,
      message: error.message,
    };
  }

  return {
    state: 'error',
    retryable: false,
    retryAfterMs: null,
    status: null,
    serverCode: null,
    message:
      error instanceof Error && error.message
        ? error.message
        : 'Unknown candles transport error.',
  };
}
function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toPositive(value: unknown): number | null {
  const n = toFiniteNumber(value);
  return n !== null && n > 0 ? n : null;
}

function toNonNegativeInt(value: unknown): number | null {
  const n = toFiniteNumber(value);
  if (n === null || n < 0) {
    return null;
  }
  return Math.round(n);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function parseTimestampMs(rawTs: unknown): number | null {
  if (typeof rawTs === 'string') {
    const trimmed = rawTs.trim();
    if (!trimmed) {
      return null;
    }
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isFinite(n) && n > 0) {
        return Math.round(n < 1e12 ? n * 1_000 : n);
      }
      return null;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null;
  }

  if (typeof rawTs === 'number' && Number.isFinite(rawTs) && rawTs > 0) {
    return Math.round(rawTs < 1e12 ? rawTs * 1_000 : rawTs);
  }

  return null;
}

/**
 * Runtime-sanitizes incoming spot candles (either compact 6-column tuples or
 * keyed `{ time, open, high, low, close, volume }` objects) into strictly
 * ascending, deduplicated 6-column spot-only tuples `[tsMs, o, h, l, c, vol]`:
 *   - Strips trailing derivatives OI fields (index 6+).
 *   - Drops non-positive / NaN OHLC rows with factual `droppedInvalid` count.
 *   - Enforces `low <= open,close <= high` invariant.
 *   - Preserves explicit `0` (index bars) and `null` (missing volume).
 */
export function sanitizeSpotCandles(
  rawCandles: unknown,
  limit?: number | null
): SanitizedCandlesResult {
  if (!Array.isArray(rawCandles) || rawCandles.length === 0) {
    return {
      tuples: Object.freeze([]),
      count: 0,
      droppedInvalid: 0,
    };
  }

  const byTimestamp = new Map<number, SpotCandleTuple>();
  let droppedInvalid = 0;

  for (const entry of rawCandles) {
    let rawTs: unknown;
    let rawOpen: unknown;
    let rawHigh: unknown;
    let rawLow: unknown;
    let rawClose: unknown;
    let rawVolume: unknown;

    if (Array.isArray(entry) && entry.length >= 5) {
      rawTs = entry[0];
      rawOpen = entry[1];
      rawHigh = entry[2];
      rawLow = entry[3];
      rawClose = entry[4];
      rawVolume = entry.length >= 6 ? entry[5] : null;
    } else if (isPlainRecord(entry)) {
      rawTs = entry.time ?? entry.ts ?? entry.timestamp;
      rawOpen = entry.open ?? entry.o;
      rawHigh = entry.high ?? entry.h;
      rawLow = entry.low ?? entry.l;
      rawClose = entry.close ?? entry.c;
      rawVolume = entry.volume ?? entry.v ?? null;
    } else {
      droppedInvalid += 1;
      continue;
    }

    const tsMs = parseTimestampMs(rawTs);
    const open = toPositive(rawOpen);
    const highVal = toPositive(rawHigh);
    const lowVal = toPositive(rawLow);
    const close = toPositive(rawClose);

    if (
      tsMs === null ||
      open === null ||
      highVal === null ||
      lowVal === null ||
      close === null
    ) {
      droppedInvalid += 1;
      continue;
    }

    const high = Math.max(open, highVal, lowVal, close);
    const low = Math.min(open, highVal, lowVal, close);
    const volume = toNonNegativeInt(rawVolume);

    const tuple: SpotCandleTuple = Object.freeze([
      tsMs,
      round2(open),
      round2(high),
      round2(low),
      round2(close),
      volume,
    ]);

    const existing = byTimestamp.get(tsMs);
    if (!existing) {
      byTimestamp.set(tsMs, tuple);
    } else if (
      volume !== null &&
      (existing[5] === null || volume >= existing[5])
    ) {
      byTimestamp.set(tsMs, tuple);
    }
  }

  if (byTimestamp.size === 0) {
    return {
      tuples: Object.freeze([]),
      count: 0,
      droppedInvalid,
    };
  }

  const sorted = [...byTimestamp.values()].sort((a, b) => a[0] - b[0]);
  const safeLimit =
    typeof limit === 'number' && Number.isInteger(limit) && limit > 0
      ? Math.min(CANDLES_API_LIMITS.MAX_CANDLE_LIMIT, limit)
      : null;

  const finalTuples =
    safeLimit !== null && sorted.length > safeLimit
      ? sorted.slice(-safeLimit)
      : sorted;

  return {
    tuples: Object.freeze(finalTuples),
    count: finalTuples.length,
    droppedInvalid,
  };
}

/** Converts canonical 6-column spot tuples into keyed `SpotCandle` objects. */
export function tuplesToSpotCandles(
  tuples: readonly SpotCandleTuple[]
): readonly SpotCandle[] {
  if (tuples.length === 0) {
    return Object.freeze([]);
  }
  return Object.freeze(
    tuples.map((bar) =>
      Object.freeze({
        time: bar[0],
        open: bar[1],
        high: bar[2],
        low: bar[3],
        close: bar[4],
        volume: bar[5],
      })
    )
  );
}

/**
 * Converts canonical 6-column spot tuples into Lightweight Charts / Canvas
 * bars with Unix-second `time` and millisecond `timeMs`.
 */
export function tuplesToChartBars(
  tuples: readonly SpotCandleTuple[]
): readonly ChartBar[] {
  if (tuples.length === 0) {
    return Object.freeze([]);
  }
  return Object.freeze(
    tuples.map((bar) =>
      Object.freeze({
        time: Math.floor(bar[0] / 1_000),
        timeMs: bar[0],
        open: bar[1],
        high: bar[2],
        low: bar[3],
        close: bar[4],
        volume: bar[5],
      })
    )
  );
}

/**
 * Compiles contiguous `Float64Array` OHLCV columns (`NaN` for `null` volume)
 * for zero-allocation indicator calculations and 60fps Canvas rendering.
 */
export function buildCandleColumnarArrays(
  tuples: readonly SpotCandleTuple[]
): CandleColumnarArrays {
  const len = tuples.length;
  const timestamps = new Float64Array(len);
  const open = new Float64Array(len);
  const high = new Float64Array(len);
  const low = new Float64Array(len);
  const close = new Float64Array(len);
  const volume = new Float64Array(len);

  for (let i = 0; i < len; i += 1) {
    const bar = tuples[i]!;
    timestamps[i] = bar[0];
    open[i] = bar[1];
    high[i] = bar[2];
    low[i] = bar[3];
    close[i] = bar[4];
    volume[i] = bar[5] !== null ? bar[5] : Number.NaN;
  }

  return Object.freeze({
    length: len,
    timestamps,
    open,
    high,
    low,
    close,
    volume,
  });
}

/**
 * Seamlessly stitches historical and live intraday spot candles into one
 * ascending deduplicated series. On timestamp overlap, the fresher intraday
 * bar wins (retaining historical volume only if intraday volume is `null`).
 */
export function mergeSpotCandleSeries(
  historyTuples: readonly SpotCandleTuple[],
  intradayTuples: readonly SpotCandleTuple[],
  limit?: number | null
): {
  readonly tuples: readonly SpotCandleTuple[];
  readonly overlapReplacedCount: number;
} {
  if (historyTuples.length === 0 && intradayTuples.length === 0) {
    return { tuples: Object.freeze([]), overlapReplacedCount: 0 };
  }

  const merged = new Map<number, SpotCandleTuple>();
  for (const bar of historyTuples) {
    merged.set(bar[0], bar);
  }

  let overlapReplacedCount = 0;
  for (const liveBar of intradayTuples) {
    const prev = merged.get(liveBar[0]);
    if (prev) {
      overlapReplacedCount += 1;
      const effectiveVol = liveBar[5] !== null ? liveBar[5] : prev[5];
      merged.set(
        liveBar[0],
        effectiveVol === liveBar[5]
          ? liveBar
          : Object.freeze([
              liveBar[0],
              liveBar[1],
              liveBar[2],
              liveBar[3],
              liveBar[4],
              effectiveVol,
            ])
      );
    } else {
      merged.set(liveBar[0], liveBar);
    }
  }

  const sorted = [...merged.values()].sort((a, b) => a[0] - b[0]);
  const safeLimit =
    typeof limit === 'number' && Number.isInteger(limit) && limit > 0
      ? Math.min(CANDLES_API_LIMITS.MAX_CANDLE_LIMIT, limit)
      : null;

  const finalTuples =
    safeLimit !== null && sorted.length > safeLimit
      ? sorted.slice(-safeLimit)
      : sorted;

  return {
    tuples: Object.freeze(finalTuples),
    overlapReplacedCount,
  };
}

function alignTimestampToIstSessionBucket(
  tsMs: number,
  targetInterval: IntradayCandleInterval | '1d'
): number {
  const istMs = tsMs + IST_OFFSET_MS;
  const istDayStartUtcMs = Math.floor(istMs / DAY_MS) * DAY_MS - IST_OFFSET_MS;

  if (targetInterval === '1d') {
    return istDayStartUtcMs;
  }

  const stepMs = CANDLE_INTERVAL_SPECS[targetInterval].stepMs;
  const sessionAnchorMs =
    istDayStartUtcMs + NSE_OPEN_OFFSET_FROM_IST_MIDNIGHT_MS;

  if (tsMs >= sessionAnchorMs) {
    const offset = tsMs - sessionAnchorMs;
    return sessionAnchorMs + Math.floor(offset / stepMs) * stepMs;
  }

  const preOpenOffset = Math.max(0, tsMs - istDayStartUtcMs);
  return istDayStartUtcMs + Math.floor(preOpenOffset / stepMs) * stepMs;
}

/**
 * Pure OHLCV resampler aggregating finer spot candles (e.g. `1m` -> `3m`, `5m`,
 * `15m`, `30m`, `1h`, or `1d`) aligned strictly to the NSE/BSE `09:15 IST`
 * trading-session anchor (never drifts on UTC midnight). Preserves `null`
 * volume when all constituent bars lack volume.
 */
export function resampleSpotCandles(
  tuples: readonly SpotCandleTuple[],
  targetInterval: IntradayCandleInterval | '1d'
): readonly SpotCandleTuple[] {
  if (tuples.length === 0) {
    return Object.freeze([]);
  }

  // Ensure chronological order before OHLC open/close aggregation.
  let isSorted = true;
  for (let i = 1; i < tuples.length; i += 1) {
    if ((tuples[i]?.[0] ?? 0) < (tuples[i - 1]?.[0] ?? 0)) {
      isSorted = false;
      break;
    }
  }
  const ordered = isSorted
    ? tuples
    : [...tuples].sort((a, b) => a[0] - b[0]);

  const out: SpotCandleTuple[] = [];
  let bucketTs = -1;
  let open = 0;
  let high = 0;
  let low = 0;
  let close = 0;
  let volSum = 0;
  let hasVolume = false;

  const flushBucket = (): void => {
    if (bucketTs < 0) {
      return;
    }
    out.push(
      Object.freeze([
        bucketTs,
        round2(open),
        round2(high),
        round2(low),
        round2(close),
        hasVolume ? Math.round(volSum) : null,
      ])
    );
  };

  for (const bar of ordered) {
    const nextBucket = alignTimestampToIstSessionBucket(bar[0], targetInterval);
    if (nextBucket !== bucketTs) {
      flushBucket();
      bucketTs = nextBucket;
      open = bar[1];
      high = bar[2];
      low = bar[3];
      close = bar[4];
      if (bar[5] !== null) {
        volSum = bar[5];
        hasVolume = true;
      } else {
        volSum = 0;
        hasVolume = false;
      }
    } else {
      if (bar[2] > high) {
        high = bar[2];
      }
      if (bar[3] < low) {
        low = bar[3];
      }
      close = bar[4];
      if (bar[5] !== null) {
        volSum += bar[5];
        hasVolume = true;
      }
    }
  }

  flushBucket();
  return Object.freeze(out);
}
interface RawCandlesEnvelope {
  readonly schema: 1;
  readonly kind: CandleRouteKind;
  readonly spotOnly?: boolean;
  readonly symbol: string;
  readonly instrumentKey?: string;
  readonly interval: string;
  readonly v3Unit?: string;
  readonly v3Interval?: string;
  readonly date: string;
  readonly at: number;
  readonly marketOpen?: boolean;
  readonly format?: CandleWireFormat;
  readonly count?: number;
  readonly totalAvailable?: number;
  readonly from?: string;
  readonly to?: string;
  readonly clamped?: boolean;
  readonly maxLookbackDays?: number;
  readonly candles: readonly unknown[];
}

const CANDLES_CACHE_TAG = 'candles';
const CANDLES_HISTORY_TAG = 'candles:history';
const CANDLES_INTRADAY_TAG = 'candles:intraday';

/** Bounded per-key client mirror of server 10s `?refresh=1` cooldown. */
const refreshCooldownMap = new Map<string, number>();

function resolveEndpointPath(kind: CandleRouteKind): string {
  const targetKey =
    kind === 'history' ? 'CANDLES_HISTORY' : 'CANDLES_INTRADAY';
  for (const [k, v] of Object.entries(API_ENDPOINTS)) {
    if (k === targetKey && typeof v === 'string' && v.trim().length > 0) {
      return v.trim();
    }
  }
  return kind === 'history' ? '/api/candles/history' : '/api/candles/intraday';
}

function resolveCandlesTimeoutMs(kind: CandleRouteKind): number {
  const preferredKeys =
    kind === 'history'
      ? ['CANDLES_HISTORY', 'CANDLES', 'DEFAULT']
      : ['CANDLES_INTRADAY', 'CANDLES', 'DEFAULT'];

  const entries = Object.entries(API_TIMEOUTS);
  for (const wanted of preferredKeys) {
    for (const [k, v] of entries) {
      if (k === wanted && typeof v === 'number' && Number.isFinite(v) && v > 0) {
        return v;
      }
    }
  }
  return kind === 'history' ? 15_000 : 12_000;
}

function resolveCanonicalSpotSymbol(rawSymbol: string): string {
  const trimmed = typeof rawSymbol === 'string' ? rawSymbol.trim() : '';
  const canonical = resolveUniverseQuoteSymbol(trimmed) ?? trimmed.toUpperCase();
  if (!canonical) {
    throw new TypeError('A non-empty tracked spot symbol is required.');
  }
  const inst = getUniverseInstrument(canonical);
  if (inst && !isSpotInstrumentKey(inst.instrumentKey)) {
    throw new RangeError(
      `"${canonical}" is not a spot index or equity instrument.`
    );
  }
  return canonical;
}

function normalizeLimitOption(limit: number | null | undefined): number | null {
  if (limit === null || limit === undefined) {
    return null;
  }
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError(
      `Invalid candle limit "${String(limit)}" (expected integer 1..${CANDLES_API_LIMITS.MAX_CANDLE_LIMIT}).`
    );
  }
  return Math.min(CANDLES_API_LIMITS.MAX_CANDLE_LIMIT, limit);
}

function makeRefreshCooldownKey(
  kind: CandleRouteKind,
  symbol: string,
  interval: CanonicalCandleInterval,
  rangeTag: string
): string {
  return `${kind}:${symbol}:${interval}:${rangeTag}`;
}

/**
 * Returns remaining milliseconds on the client-side `10s` per-key `?refresh=1`
 * cooldown (`0` when refresh is allowed immediately).
 */
export function getCandleRefreshCooldownRemainingMs(
  kind: CandleRouteKind,
  rawSymbol: string,
  rawInterval: string = kind === 'history' ? '1d' : '5m',
  rangeTag = ''
): number {
  const canonical =
    resolveUniverseQuoteSymbol(rawSymbol) ?? rawSymbol.trim().toUpperCase();
  const interval =
    normalizeCandleInterval(rawInterval, kind === 'intraday') ??
    (kind === 'history' ? '1d' : '5m');
  const key = makeRefreshCooldownKey(
    kind,
    canonical,
    interval,
    rangeTag || getTodayIstDateKey()
  );
  const until = refreshCooldownMap.get(key) ?? 0;
  return Math.max(0, until - Date.now());
}

/** Clears the local per-key `?refresh=1` cooldown map (e.g. session reset/tests). */
export function resetCandleRefreshCooldowns(): void {
  refreshCooldownMap.clear();
}

function consumeRefreshCooldown(
  key: string,
  wantsForce: boolean
): { readonly shouldForce: boolean; readonly locallyThrottled: boolean } {
  if (!wantsForce) {
    return { shouldForce: false, locallyThrottled: false };
  }

  const now = Date.now();
  const until = refreshCooldownMap.get(key) ?? 0;
  if (now < until) {
    return { shouldForce: false, locallyThrottled: true };
  }

  if (refreshCooldownMap.has(key)) {
    refreshCooldownMap.delete(key);
  } else if (refreshCooldownMap.size >= CANDLES_API_LIMITS.MAX_COOLDOWN_KEYS) {
    const oldestKey = refreshCooldownMap.keys().next().value;
    if (oldestKey !== undefined) {
      refreshCooldownMap.delete(oldestKey);
    }
  }

  refreshCooldownMap.set(key, now + CANDLES_API_LIMITS.REFRESH_COOLDOWN_MS);
  return { shouldForce: true, locallyThrottled: false };
}

function recordServerThrottle(key: string, throttled: boolean): void {
  if (!throttled) {
    return;
  }
  refreshCooldownMap.set(
    key,
    Math.max(
      refreshCooldownMap.get(key) ?? 0,
      Date.now() + CANDLES_API_LIMITS.REFRESH_COOLDOWN_MS
    )
  );
}

/**
 * Fetches spot-only historical OHLCV candles from
 * `GET /api/candles/history/:symbol` using compact 6-column wire tuples,
 * pre-flight IST lookback validation, weak ETag `304`, and 3-tier TTLs.
 */
export async function fetchHistoricalCandles(
  rawSymbol: string,
  options?: HistoryCandlesFetchOptions
): Promise<NormalizedCandlesResult> {
  const canonical = resolveCanonicalSpotSymbol(rawSymbol);
  const limit = normalizeLimitOption(options?.limit);
  const plan = planHistoryDateRange(
    options?.interval ?? '1d',
    options?.from,
    options?.to
  );

  const rangeTag = `${plan.fromDate}_${plan.toDate}`;
  const cooldownKey = makeRefreshCooldownKey(
    'history',
    canonical,
    plan.interval,
    rangeTag
  );
  const refreshState = consumeRefreshCooldown(
    cooldownKey,
    Boolean(options?.forceRefresh)
  );

  const query: Record<string, string | number | undefined> = {
    interval: plan.spec.serverInterval,
    from: plan.fromDate,
    to: plan.toDate,
    format: 'tuple',
  };
  if (limit !== null) {
    query.limit = limit;
  }
  if (refreshState.shouldForce) {
    query.refresh = 1;
  }

  const endpoint = `${resolveEndpointPath('history')}/${encodeURIComponent(canonical)}`;
  const ttlMs =
    options?.ttlMs ??
    (plan.isPastImmutable
      ? CANDLES_API_LIMITS.IMMUTABLE_HISTORY_TTL_MS
      : CANDLES_API_LIMITS.TODAY_HISTORY_TTL_MS);
  const swrMs =
    options?.staleWhileRevalidateMs ??
    (plan.isPastImmutable
      ? CANDLES_API_LIMITS.IMMUTABLE_HISTORY_SWR_MS
      : CANDLES_API_LIMITS.TODAY_HISTORY_SWR_MS);

  const res = await cachedGetJson<RawCandlesEnvelope>(endpoint, {
    query: query as ApiQueryParams,
    ttlMs,
    staleWhileRevalidateMs: swrMs,
    timeoutMs: options?.timeoutMs ?? resolveCandlesTimeoutMs('history'),
    forceRefresh: refreshState.shouldForce,
    signal: options?.signal,
    tags: [CANDLES_CACHE_TAG, CANDLES_HISTORY_TAG, symbolTag(canonical)],
  });

  recordServerThrottle(cooldownKey, res.serverMeta.refreshThrottled);

  const payload = res.data;
  if (!isPlainRecord(payload) || !Array.isArray(payload.candles)) {
    throw new Error(
      `Invalid historical candles payload returned by ${buildApiUrl(endpoint)}.`
    );
  }

  const sanitized = sanitizeSpotCandles(payload.candles, limit);
  const candles = tuplesToSpotCandles(sanitized.tuples);

  return {
    schema: 1,
    kind: 'history',
    spotOnly: true,
    symbol:
      (typeof payload.symbol === 'string' &&
        resolveUniverseQuoteSymbol(payload.symbol)) ||
      canonical,
    requestedSymbol: rawSymbol.trim() || canonical,
    instrumentKey:
      typeof payload.instrumentKey === 'string' ? payload.instrumentKey : '',
    interval: plan.interval,
    v3Unit:
      typeof payload.v3Unit === 'string' ? payload.v3Unit : plan.spec.v3Unit,
    v3Interval:
      typeof payload.v3Interval === 'string'
        ? payload.v3Interval
        : plan.spec.v3Interval,
    date:
      typeof payload.date === 'string' && isValidExpiryDate(payload.date)
        ? payload.date
        : plan.todayIst,
    at:
      typeof payload.at === 'number' && Number.isFinite(payload.at)
        ? Math.round(payload.at)
        : res.fetchedAt,
    marketOpen:
      typeof payload.marketOpen === 'boolean' ? payload.marketOpen : null,
    from:
      typeof payload.from === 'string' && isValidExpiryDate(payload.from)
        ? payload.from
        : plan.fromDate,
    to:
      typeof payload.to === 'string' && isValidExpiryDate(payload.to)
        ? payload.to
        : plan.toDate,
    clamped: Boolean(payload.clamped) || plan.clamped,
    maxLookbackDays:
      typeof payload.maxLookbackDays === 'number' &&
      Number.isFinite(payload.maxLookbackDays)
        ? payload.maxLookbackDays
        : plan.spec.maxLookbackDays,
    isPastImmutable: plan.isPastImmutable,
    count: sanitized.count,
    totalAvailable:
      typeof payload.totalAvailable === 'number' &&
      Number.isFinite(payload.totalAvailable)
        ? Math.max(sanitized.count, Math.floor(payload.totalAvailable))
        : sanitized.count,
    droppedInvalid: sanitized.droppedInvalid,
    tuples: sanitized.tuples,
    candles,
    fromCache: res.fromCache,
    stale: res.stale,
    notModified: res.notModified,
    refreshThrottled:
      refreshState.locallyThrottled || res.serverMeta.refreshThrottled,
    source: res.source,
    statusCode: res.status,
    fetchedAt: res.fetchedAt,
    serverMeta: res.serverMeta,
  };
}

/**
 * Fetches same-day live spot intraday OHLCV candles from
 * `GET /api/candles/intraday/:symbol` (`1m`, `3m`, `5m`, `15m`, `30m`, `1h`)
 * with compact tuple transport, live-bar ETag `304`, and SWR caching.
 */
export async function fetchIntradayCandles(
  rawSymbol: string,
  options?: IntradayCandlesFetchOptions
): Promise<NormalizedCandlesResult> {
  const canonical = resolveCanonicalSpotSymbol(rawSymbol);
  const limit = normalizeLimitOption(options?.limit);
  const interval = normalizeCandleInterval(options?.interval ?? '5m', true);

  if (!interval || !isIntradayInterval(interval)) {
    throw new RangeError(
      `Unsupported intraday candle interval "${String(options?.interval ?? '').slice(0, 24)}". Allowed: 1m, 3m, 5m, 15m, 30m, 1h.`
    );
  }

  const spec = CANDLE_INTERVAL_SPECS[interval];
  const todayIst = getTodayIstDateKey();
  const cooldownKey = makeRefreshCooldownKey(
    'intraday',
    canonical,
    interval,
    todayIst
  );
  const refreshState = consumeRefreshCooldown(
    cooldownKey,
    Boolean(options?.forceRefresh)
  );

  const query: Record<string, string | number | undefined> = {
    interval: spec.serverInterval,
    format: 'tuple',
  };
  if (limit !== null) {
    query.limit = limit;
  }
  if (refreshState.shouldForce) {
    query.refresh = 1;
  }

  const endpoint = `${resolveEndpointPath('intraday')}/${encodeURIComponent(canonical)}`;
  const res = await cachedGetJson<RawCandlesEnvelope>(endpoint, {
    query: query as ApiQueryParams,
    ttlMs: options?.ttlMs ?? CANDLES_API_LIMITS.INTRADAY_TTL_MS,
    staleWhileRevalidateMs:
      options?.staleWhileRevalidateMs ?? CANDLES_API_LIMITS.INTRADAY_SWR_MS,
    timeoutMs: options?.timeoutMs ?? resolveCandlesTimeoutMs('intraday'),
    forceRefresh: refreshState.shouldForce,
    signal: options?.signal,
    tags: [CANDLES_CACHE_TAG, CANDLES_INTRADAY_TAG, symbolTag(canonical)],
  });

  recordServerThrottle(cooldownKey, res.serverMeta.refreshThrottled);

  const payload = res.data;
  if (!isPlainRecord(payload) || !Array.isArray(payload.candles)) {
    throw new Error(
      `Invalid intraday candles payload returned by ${buildApiUrl(endpoint)}.`
    );
  }

  const sanitized = sanitizeSpotCandles(payload.candles, limit);
  const candles = tuplesToSpotCandles(sanitized.tuples);

  return {
    schema: 1,
    kind: 'intraday',
    spotOnly: true,
    symbol:
      (typeof payload.symbol === 'string' &&
        resolveUniverseQuoteSymbol(payload.symbol)) ||
      canonical,
    requestedSymbol: rawSymbol.trim() || canonical,
    instrumentKey:
      typeof payload.instrumentKey === 'string' ? payload.instrumentKey : '',
    interval,
    v3Unit:
      typeof payload.v3Unit === 'string' ? payload.v3Unit : spec.v3Unit,
    v3Interval:
      typeof payload.v3Interval === 'string'
        ? payload.v3Interval
        : spec.v3Interval,
    date:
      typeof payload.date === 'string' && isValidExpiryDate(payload.date)
        ? payload.date
        : todayIst,
    at:
      typeof payload.at === 'number' && Number.isFinite(payload.at)
        ? Math.round(payload.at)
        : res.fetchedAt,
    marketOpen:
      typeof payload.marketOpen === 'boolean' ? payload.marketOpen : null,
    from: null,
    to: null,
    clamped: false,
    maxLookbackDays: null,
    isPastImmutable: false,
    count: sanitized.count,
    totalAvailable:
      typeof payload.totalAvailable === 'number' &&
      Number.isFinite(payload.totalAvailable)
        ? Math.max(sanitized.count, Math.floor(payload.totalAvailable))
        : sanitized.count,
    droppedInvalid: sanitized.droppedInvalid,
    tuples: sanitized.tuples,
    candles,
    fromCache: res.fromCache,
    stale: res.stale,
    notModified: res.notModified,
    refreshThrottled:
      refreshState.locallyThrottled || res.serverMeta.refreshThrottled,
    source: res.source,
    statusCode: res.status,
    fetchedAt: res.fetchedAt,
    serverMeta: res.serverMeta,
  };
}

/**
 * Concurrently fetches multi-day historical intraday bars + today's live
 * intraday bars and stitches them seamlessly into one ascending series.
 * Tolerates pre-market/holiday empty intraday when `allowPartial !== false`.
 */
export async function fetchStitchedIntradaySeries(
  rawSymbol: string,
  options?: StitchedCandlesFetchOptions
): Promise<StitchedCandlesResult> {
  const canonical = resolveCanonicalSpotSymbol(rawSymbol);
  const interval = normalizeCandleInterval(options?.interval ?? '5m', true);
  if (!interval || !isIntradayInterval(interval)) {
    throw new RangeError(
      `Unsupported intraday stitch interval "${String(options?.interval ?? '').slice(0, 24)}".`
    );
  }

  const limit = normalizeLimitOption(options?.limit);
  const spec = CANDLE_INTERVAL_SPECS[interval];
  const todayIst = getTodayIstDateKey();

  let fromDate =
    typeof options?.from === 'string' && options.from.trim()
      ? options.from.trim()
      : null;

  if (!fromDate && typeof options?.lookbackDays === 'number' && options.lookbackDays > 0) {
    const safeDays = Math.min(
      spec.maxLookbackDays,
      Math.max(1, Math.floor(options.lookbackDays))
    );
    fromDate = shiftCalendarDate(todayIst, -safeDays);
  }

  const allowPartial = options?.allowPartial !== false;

  const [historyOutcome, intradayOutcome] = await Promise.allSettled([
    fetchHistoricalCandles(canonical, {
      interval,
      from: fromDate,
      to: todayIst,
      forceRefresh: options?.forceRefresh,
      ttlMs: options?.ttlMs,
      staleWhileRevalidateMs: options?.staleWhileRevalidateMs,
      timeoutMs: options?.timeoutMs,
      signal: options?.signal,
    }),
    fetchIntradayCandles(canonical, {
      interval,
      forceRefresh: options?.forceRefresh,
      ttlMs: options?.ttlMs,
      staleWhileRevalidateMs: options?.staleWhileRevalidateMs,
      timeoutMs: options?.timeoutMs,
      signal: options?.signal,
    }),
  ]);

  if (options?.signal?.aborted) {
    throw options.signal.reason ?? new Error('Stitched candles fetch aborted.');
  }

  const historyOk = historyOutcome.status === 'fulfilled' ? historyOutcome.value : null;
  const intradayOk = intradayOutcome.status === 'fulfilled' ? intradayOutcome.value : null;

  if (!historyOk && !intradayOk) {
    throw historyOutcome.status === 'rejected'
      ? historyOutcome.reason
      : intradayOutcome.status === 'rejected'
        ? intradayOutcome.reason
        : new Error(`Failed to load stitched ${interval} candles for ${canonical}.`);
  }

  if (!allowPartial && (!historyOk || !intradayOk)) {
    throw !historyOk && historyOutcome.status === 'rejected'
      ? historyOutcome.reason
      : intradayOutcome.status === 'rejected'
        ? intradayOutcome.reason
        : new Error(`Partial stitched candles load rejected for ${canonical}.`);
  }

  const merged = mergeSpotCandleSeries(
    historyOk?.tuples ?? [],
    intradayOk?.tuples ?? [],
    limit
  );

  return {
    symbol: canonical,
    interval,
    date: intradayOk?.date ?? historyOk?.date ?? todayIst,
    from: historyOk?.from ?? fromDate,
    to: historyOk?.to ?? todayIst,
    historyCount: historyOk?.count ?? 0,
    intradayCount: intradayOk?.count ?? 0,
    overlapReplacedCount: merged.overlapReplacedCount,
    count: merged.tuples.length,
    marketOpen: intradayOk?.marketOpen ?? historyOk?.marketOpen ?? null,
    partial: !historyOk || !intradayOk,
    tuples: merged.tuples,
    candles: tuplesToSpotCandles(merged.tuples),
    fetchedAt: Math.max(historyOk?.fetchedAt ?? 0, intradayOk?.fetchedAt ?? 0) || Date.now(),
  };
}

/**
 * Bounded-concurrency multi-symbol spot candle scanner (`default 4` workers,
 * clamped `[1, 6]`) with per-symbol fault isolation for `INTRADAY_BOOSTER`,
 * `CANDLE_CACHE`, and `AI_AGENTS`.
 */
export async function fetchCandlesBatch(
  rawSymbols: readonly string[],
  options: BatchCandlesFetchOptions
): Promise<BatchCandlesResult> {
  const startedAt = Date.now();
  const kind = options.kind;
  const interval =
    normalizeCandleInterval(
      options.interval ?? (kind === 'history' ? '1d' : '5m'),
      kind === 'intraday'
    );

  if (!interval) {
    throw new RangeError(
      `Unsupported ${kind} batch candle interval "${String(options.interval ?? '').slice(0, 24)}".`
    );
  }
  const resolvedInterval: CanonicalCandleInterval = interval;

  const uniqueSymbols = [
    ...new Set(
      rawSymbols
        .map((s) =>
          typeof s === 'string' && s.trim()
            ? (resolveUniverseQuoteSymbol(s) ?? s.trim().toUpperCase())
            : ''
        )
        .filter(Boolean)
    ),
  ];

  const resultsBySymbol = new Map<string, NormalizedCandlesResult>();
  const errorsBySymbol = new Map<string, CandlesAvailabilityInfo>();
  const succeeded: string[] = [];
  const failed: string[] = [];

  if (uniqueSymbols.length === 0) {
    return {
      kind,
      interval,
      requestedCount: 0,
      succeeded: Object.freeze([]),
      failed: Object.freeze([]),
      resultsBySymbol,
      errorsBySymbol,
      durationMs: 0,
    };
  }

  const concurrency = Math.max(
    1,
    Math.min(
      6,
      Math.floor(
        options.maxConcurrency ?? CANDLES_API_LIMITS.DEFAULT_MAX_CONCURRENCY
      )
    )
  );

  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < uniqueSymbols.length) {
      if (options.signal?.aborted) {
        return;
      }
      const idx = cursor;
      cursor += 1;
      const sym = uniqueSymbols[idx];
      if (!sym) {
        continue;
      }

      try {
        const res =
          kind === 'history'
            ? await fetchHistoricalCandles(sym, {
                interval: resolvedInterval,
                from: options.from,
                to: options.to,
                limit: options.limit,
                forceRefresh: options.forceRefresh,
                ttlMs: options.ttlMs,
                staleWhileRevalidateMs: options.staleWhileRevalidateMs,
                timeoutMs: options.timeoutMs,
                signal: options.signal,
              })
            : await fetchIntradayCandles(sym, {
                interval: resolvedInterval,
                limit: options.limit,
                forceRefresh: options.forceRefresh,
                ttlMs: options.ttlMs,
                staleWhileRevalidateMs: options.staleWhileRevalidateMs,
                timeoutMs: options.timeoutMs,
                signal: options.signal,
              });

        resultsBySymbol.set(sym, res);
        succeeded.push(sym);
      } catch (err) {
        if (options.signal?.aborted) {
          return;
        }
        errorsBySymbol.set(sym, classifyCandlesError(err));
        failed.push(sym);
      }
    }
  }

  const lanes: Promise<void>[] = [];
  const laneCount = Math.min(concurrency, uniqueSymbols.length);
  for (let i = 0; i < laneCount; i += 1) {
    lanes.push(worker());
  }
  await Promise.all(lanes);

  return {
    kind,
    interval,
    requestedCount: uniqueSymbols.length,
    succeeded: Object.freeze(succeeded),
    failed: Object.freeze(failed),
    resultsBySymbol,
    errorsBySymbol,
    durationMs: Math.max(0, Date.now() - startedAt),
  };
}

/**
 * Low-priority background candle warm-up that never throws to callers.
 */
export async function prefetchCandles(
  rawSymbol: string,
  options?: {
    readonly kind?: CandleRouteKind;
    readonly interval?: string;
    readonly from?: string | null;
    readonly to?: string | null;
    readonly limit?: number | null;
    readonly signal?: AbortSignal | null;
  }
): Promise<boolean> {
  try {
    const kind: CandleRouteKind = options?.kind ?? 'intraday';
    const canonical = resolveCanonicalSpotSymbol(rawSymbol);
    const interval = normalizeCandleInterval(
      options?.interval ?? (kind === 'history' ? '1d' : '5m'),
      kind === 'intraday'
    );
    if (!interval) {
      return false;
    }

    const spec = CANDLE_INTERVAL_SPECS[interval];
    const endpoint = `${resolveEndpointPath(kind)}/${encodeURIComponent(canonical)}`;
    const query: Record<string, string | number | undefined> = {
      interval: spec.serverInterval,
      format: 'tuple',
    };

    let ttlMs: number = CANDLES_API_LIMITS.INTRADAY_TTL_MS;
    let swrMs: number = CANDLES_API_LIMITS.INTRADAY_SWR_MS;

    if (kind === 'history') {
      const plan = planHistoryDateRange(interval, options?.from, options?.to);
      query.from = plan.fromDate;
      query.to = plan.toDate;
      ttlMs = plan.isPastImmutable
        ? CANDLES_API_LIMITS.IMMUTABLE_HISTORY_TTL_MS
        : CANDLES_API_LIMITS.TODAY_HISTORY_TTL_MS;
      swrMs = plan.isPastImmutable
        ? CANDLES_API_LIMITS.IMMUTABLE_HISTORY_SWR_MS
        : CANDLES_API_LIMITS.TODAY_HISTORY_SWR_MS;
    }

    if (typeof options?.limit === 'number' && Number.isInteger(options.limit) && options.limit > 0) {
      query.limit = Math.min(CANDLES_API_LIMITS.MAX_CANDLE_LIMIT, options.limit);
    }

    const res = await prefetchJson<RawCandlesEnvelope>(endpoint, {
      query: query as ApiQueryParams,
      ttlMs,
      staleWhileRevalidateMs: swrMs,
      timeoutMs: resolveCandlesTimeoutMs(kind),
      signal: options?.signal,
      tags: [
        CANDLES_CACHE_TAG,
        kind === 'history' ? CANDLES_HISTORY_TAG : CANDLES_INTRADAY_TAG,
        symbolTag(canonical),
      ],
    });
    return res !== null;
  } catch {
    return false;
  }
}

/**
 * Evicts cached candle entries globally (`invalidateCandlesCache()`) or
 * strictly for one resolved spot symbol (`invalidateCandlesCache('NIFTY')`).
 */
export function invalidateCandlesCache(symbol?: string): number {
  if (typeof symbol === 'string' && symbol.trim()) {
    const canonical =
      resolveUniverseQuoteSymbol(symbol) ?? symbol.trim().toUpperCase();
    return invalidateCacheTag(symbolTag(canonical));
  }
  return invalidateCacheTag(CANDLES_CACHE_TAG);
}

export type { RequestCacheError };
