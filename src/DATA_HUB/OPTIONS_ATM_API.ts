// src/DATA_HUB/OPTIONS_ATM_API.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/OPTIONS_ATM_API.ts — STEP 01 (FILE 10/19)
 * REAL ATM/1-STEP ITM PREMIUMS, SPREAD/LIQUIDITY MATH, EXPIRIES & CHAIN BRIDGE
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the typed, zero-fake-data option-desk transport and pure analytics
 *   layer synchronized with `server/ROUTES/OPTIONS_ATM.mjs`:
 *     - Full-universe, `?category=`, dual-limit chunked `?symbols=`, and O(1)
 *       single-symbol `/api/options/atm` fetchers with weak ETag `304` + SWR
 *       and monotonic `(date, revision)` anti-rollback watermark protection.
 *     - DataLoader-style `createAtmBatchLoader()` micro-batch coalescer
 *       collapsing bursty single-symbol ATM calls inside one frame.
 *     - Exact client-side pure enricher mirroring `computeLegMetrics()` and
 *       `enrichAtmPremium()` (real mid-price, bid-ask spread, straddle %,
 *       spot-to-ATM drift, inverted-book rejection) plus deterministic
 *       execution liquidity grading (`tight | moderate | wide | illiquid | no-book`).
 *     - IST expiry calendar validation (`YYYY-MM-DD`, DTE, 0DTE detection),
 *       pre-flight option-eligibility guard (`INDIAVIX` / sectoral index
 *       skip), `/api/options/expiries/:symbol`, and `/api/options/chain/:symbol`
 *       transport with pre-flight past-date protection.
 *     - Structured availability classifier for `ATM_WARMING`, `EXPIRIES_UNAVAILABLE`,
 *       `OPTION_CHAIN_UNAVAILABLE`, `NO_UPSTOX_TOKEN`, `TOKEN_EXPIRED`, and
 *       `INVALID_EXPIRY` / `EXPIRED_DATE` responses.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./API_CONFIG`, `./REQUEST_CACHE`, `./MARKET_TYPES`,
 *              `./MASTER_INDICES`, `./UNIVERSE_STORE`, `./QUOTES_API`.
 *   - Exports: `OPTIONS_ATM_LIMITS`, `OptionsAvailabilityState`,
 *              `OptionsAvailabilityInfo`, `AtmRevisionWatermark`,
 *              `OptionLegLiquidityGrade`, `OptionLegMetrics`,
 *              `OptionLegLiquidityAssessment`, `AtmPremiumMetrics`,
 *              `EnrichedOptionLegSnapshot`, `AtmFetchOptions`,
 *              `SingleAtmFetchOptions`, `ChunkedAtmFetchOptions`,
 *              `NormalizedAtmResult`, `NormalizedSingleAtmResult`,
 *              `OptionExpiryEntry`, `NormalizedExpiriesResult`,
 *              `OptionChainLotSource`, `OptionChainFetchOptions`,
 *              `OptionChainRawResponse`, `NormalizedOptionChainResult`,
 *              `AtmBatchItemResult`, `AtmBatchLoaderOptions`,
 *              `AtmBatchLoader`, `isValidExpiryDate`, `getTodayIstDateKey`,
 *              `computeDaysToExpiryIst`, `isOptionEligibleSymbol`,
 *              `computeOptionLegMetrics`, `enrichAtmOptionPremium`,
 *              `assessOptionLegLiquidity`, `classifyOptionsError`,
 *              `sanitizeEnrichedAtmMap`, `partitionAtmSymbolBatches`,
 *              `getAtmRevisionWatermark`, `resetAtmRevisionWatermark`,
 *              `fetchAllAtmPremiums`, `fetchAtmPremiumsByCategory`,
 *              `fetchAtmPremiumsBySymbols`, `fetchSingleAtmPremium`,
 *              `createAtmBatchLoader`, `prefetchAllAtmPremiums`,
 *              `fetchOptionExpiries`, `fetchOptionChainPayload`,
 *              `invalidateOptionsAtmCache`, `invalidateOptionExpiriesCache`,
 *              `invalidateOptionChainCache`.
 *   - State:   Lightweight monotonic full-universe ATM `(date, revision, at)`
 *              watermark for out-of-order anti-rollback detection.
 *
 * Connected Modules:
 *   - Imports: `./API_CONFIG`, `./REQUEST_CACHE`, `./MARKET_TYPES`,
 *              `./MASTER_INDICES`, `./UNIVERSE_STORE`, `./QUOTES_API`
 *   - Used by: `OPTION_CHAIN_SERVICE.ts`, `MARKET_STORE.ts`,
 *              `DATA_HUB_COORDINATOR.ts`, `INTRADAY_BOOSTER/`, `AI_AGENTS/`,
 *              `STOCKS_TAB/`, `CHART_PAGE/`, and `STEP 10 Market Bridge`.
 * ============================================================================
 */

import {
  API_ENDPOINTS,
  API_LIMITS,
  API_TIMEOUTS,
  buildApiUrl,
} from './API_CONFIG';
import type { ApiQueryParams, ServerResponseMeta } from './API_CONFIG';
import {
  CACHE_TAGS,
  RequestCacheError,
  cachedGetJson,
  invalidateCacheTag,
  isRequestCacheError,
  prefetchJson,
  symbolTag,
} from './REQUEST_CACHE';
import type { CacheDataSource } from './REQUEST_CACHE';
import type {
  InstrumentCategoryFilter,
  OptionLegSnapshot,
  QuoteInstrumentSummary,
} from './MARKET_TYPES';
import { isOptionLegSnapshot, isPlainRecord } from './MARKET_TYPES';
import { isOptionEligibleIndex } from './MASTER_INDICES';
import {
  isUniverseStock,
  resolveUniverseQuoteSymbol,
} from './UNIVERSE_STORE';
import { QUOTES_API_LIMITS } from './QUOTES_API';

/** Protocol, TTL, and batching limits synchronized with `server/ROUTES/OPTIONS_ATM.mjs`. */
export const OPTIONS_ATM_LIMITS = Object.freeze({
  MAX_SYMBOLS_PER_REQUEST: QUOTES_API_LIMITS.MAX_SYMBOLS_PER_REQUEST,
  SAFE_BATCH_URL_LENGTH: API_LIMITS.SAFE_BATCH_URL_LENGTH,
  DEFAULT_MAX_CONCURRENCY: QUOTES_API_LIMITS.DEFAULT_MAX_CONCURRENCY,
  DEFAULT_BATCH_WINDOW_MS: QUOTES_API_LIMITS.DEFAULT_BATCH_WINDOW_MS,
  ATM_FULL_TTL_MS: 6_000,
  ATM_FULL_SWR_MS: 20_000,
  ATM_FILTERED_TTL_MS: 5_000,
  ATM_FILTERED_SWR_MS: 15_000,
  ATM_SINGLE_TTL_MS: 4_000,
  ATM_SINGLE_SWR_MS: 12_000,
  EXPIRIES_TTL_MS: 60_000,
  EXPIRIES_SWR_MS: 10 * 60_000,
  CHAIN_TTL_MS: 20_000,
  CHAIN_SWR_MS: 60_000,
} as const);

export type OptionsAvailabilityState =
  | 'live'
  | 'warming'
  | 'expiries-unavailable'
  | 'chain-unavailable'
  | 'no-token'
  | 'token-expired'
  | 'shutting-down'
  | 'invalid-request'
  | 'offline'
  | 'error';

export interface OptionsAvailabilityInfo {
  readonly state: OptionsAvailabilityState;
  readonly retryable: boolean;
  readonly retryAfterMs: number | null;
  readonly status: number | null;
  readonly serverCode: string | null;
  readonly message: string;
}

export interface AtmRevisionWatermark {
  readonly date: string;
  readonly revision: number;
  readonly at: number;
}

export type OptionLegLiquidityGrade =
  | 'tight'
  | 'moderate'
  | 'wide'
  | 'illiquid'
  | 'no-book';

export interface OptionLegMetrics {
  readonly ltp: number | null;
  readonly bid: number | null;
  readonly ask: number | null;
  readonly oi: number | null;
  readonly midPrice: number | null;
  readonly spreadPts: number | null;
  readonly spreadPct: number | null;
  readonly hasLiveBook: boolean;
}

export interface OptionLegLiquidityAssessment {
  readonly grade: OptionLegLiquidityGrade;
  readonly spreadPct: number | null;
  readonly spreadPts: number | null;
  readonly oi: number | null;
  readonly executable: boolean;
}

export interface AtmPremiumMetrics {
  readonly spotLtp: number | null;
  readonly spotToAtmPts: number | null;
  readonly spotToAtmPct: number | null;
  readonly straddlePremium: number | null;
  readonly straddlePct: number | null;
  readonly atmCe: OptionLegMetrics;
  readonly atmPe: OptionLegMetrics;
  readonly itmCe: OptionLegMetrics;
  readonly itmPe: OptionLegMetrics;
}

/** Real ATM + 1-step ITM option snapshot optionally enriched with verified leg/straddle metrics. */
export interface EnrichedOptionLegSnapshot extends OptionLegSnapshot {
  readonly metrics?: AtmPremiumMetrics;
}

export interface AtmFetchOptions {
  /** Request server-enriched spread/straddle metrics (`?enrich=1`; default `false` on bulk). */
  readonly enrich?: boolean;
  readonly forceRefresh?: boolean;
  readonly ttlMs?: number;
  readonly staleWhileRevalidateMs?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal | null;
}

export interface SingleAtmFetchOptions {
  /** Backend defaults to `true` on `/api/options/atm/:symbol`; pass `false` to send `?enrich=0`. */
  readonly enrich?: boolean;
  readonly forceRefresh?: boolean;
  readonly ttlMs?: number;
  readonly staleWhileRevalidateMs?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal | null;
}

export interface ChunkedAtmFetchOptions extends AtmFetchOptions {
  /** Override max symbols per HTTP chunk (clamped to `[1, 100]`). */
  readonly maxSymbolsPerBatch?: number;
  /** Override max concurrent chunk fetches (clamped to `[1, 6]`). */
  readonly maxConcurrency?: number;
}

export interface NormalizedAtmResult {
  readonly schema: 1;
  readonly at: number;
  readonly date: string;
  readonly revision: number;
  readonly count: number;
  readonly trackedCount: number | null;
  readonly requestedCount: number | null;
  readonly category: Exclude<InstrumentCategoryFilter, 'all'> | null;
  readonly enriched: boolean;
  readonly atmPremiums: Readonly<Record<string, EnrichedOptionLegSnapshot>>;
  readonly missing: readonly string[];
  readonly unknown: readonly string[];
  readonly truncated: boolean;
  readonly batchesUsed: number;
  readonly droppedInvalidAtm: number;
  readonly isStaleRevision: boolean;
  readonly fromCache: boolean;
  readonly stale: boolean;
  readonly notModified: boolean;
  readonly source: CacheDataSource;
  readonly status: number;
  readonly fetchedAt: number;
  readonly serverMeta: ServerResponseMeta;
}

export interface NormalizedSingleAtmResult {
  readonly schema: 1;
  readonly at: number;
  readonly date: string;
  readonly symbol: string;
  readonly requestedSymbol: string;
  readonly enriched: boolean;
  readonly spotLtp: number | null;
  readonly instrument: QuoteInstrumentSummary;
  readonly atmPremium: EnrichedOptionLegSnapshot;
  readonly fromCache: boolean;
  readonly stale: boolean;
  readonly notModified: boolean;
  readonly source: CacheDataSource;
  readonly status: number;
  readonly fetchedAt: number;
  readonly serverMeta: ServerResponseMeta;
}

export interface OptionExpiryEntry {
  /** Real exchange expiry date in `YYYY-MM-DD` (IST calendar). */
  readonly date: string;
  /** Calendar days remaining until expiry (`0` = 0DTE expiry day). */
  readonly dte: number;
  readonly isExpiryToday: boolean;
  readonly isNearest: boolean;
}

export interface NormalizedExpiriesResult {
  readonly schema: 1;
  readonly date: string;
  readonly symbol: string;
  readonly requestedSymbol: string;
  readonly nearest: string | null;
  readonly count: number;
  readonly expiries: readonly string[];
  readonly entries: readonly OptionExpiryEntry[];
  readonly fromCache: boolean;
  readonly stale: boolean;
  readonly notModified: boolean;
  readonly source: CacheDataSource;
  readonly status: number;
  readonly fetchedAt: number;
  readonly serverMeta: ServerResponseMeta;
}

export type OptionChainLotSource = 'flow-engine' | 'catalogue' | 'chain-row';

export interface OptionChainFetchOptions {
  /** Target expiry in `YYYY-MM-DD`; omit for nearest active expiry. */
  readonly expiry?: string | null;
  /** Request compact Schema-1 encoded series (`?schema=1`). */
  readonly schema?: boolean;
  /** Request backend Flow Engine analytics (`?analytics=1`). */
  readonly analytics?: boolean;
  /** Explicitly force raw Upstox chain rows inclusion (`?includeRows=1` or `0`). */
  readonly includeRows?: boolean;
  /** Bypass both client cache and backend option-chain cache (`?refresh=1`). */
  readonly forceRefresh?: boolean;
  readonly ttlMs?: number;
  readonly staleWhileRevalidateMs?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal | null;
}

/** Raw wire envelope returned by `GET /api/options/chain/:symbol`. */
export interface OptionChainRawResponse {
  readonly schema: 1;
  readonly date: string;
  readonly at: number;
  readonly symbol: string;
  readonly instrumentKey: string;
  readonly expiry: string;
  readonly spotLtp: number | null;
  readonly rowCount: number;
  readonly lot?: number;
  readonly lotSource?: OptionChainLotSource;
  readonly lotSizeUnavailable?: boolean;
  readonly series?: Readonly<Record<string, unknown>> | null;
  readonly analytics?: Readonly<Record<string, unknown>> | null;
  readonly rows?: readonly Readonly<Record<string, unknown>>[];
}

export interface NormalizedOptionChainResult {
  readonly schema: 1;
  readonly date: string;
  readonly at: number;
  readonly symbol: string;
  readonly requestedSymbol: string;
  readonly instrumentKey: string;
  readonly expiry: string;
  readonly dte: number | null;
  readonly spotLtp: number | null;
  readonly rowCount: number;
  readonly lot: number | null;
  readonly lotSource: OptionChainLotSource | null;
  readonly lotSizeUnavailable: boolean;
  readonly series: Readonly<Record<string, unknown>> | null;
  readonly analytics: Readonly<Record<string, unknown>> | null;
  readonly rows: readonly Readonly<Record<string, unknown>>[] | null;
  readonly fromCache: boolean;
  readonly stale: boolean;
  readonly notModified: boolean;
  readonly source: CacheDataSource;
  readonly status: number;
  readonly fetchedAt: number;
  readonly serverMeta: ServerResponseMeta;
}

export interface AtmBatchItemResult {
  readonly symbol: string;
  readonly requestedSymbol: string;
  readonly atmPremium: EnrichedOptionLegSnapshot | null;
  readonly missing: boolean;
  readonly enriched: boolean;
  readonly fetchedAt: number;
  readonly fromCache: boolean;
  readonly notModified: boolean;
  readonly status: number;
}

export interface AtmBatchLoaderOptions {
  readonly windowMs?: number;
  readonly maxBatchSize?: number;
  readonly ttlMs?: number;
  readonly staleWhileRevalidateMs?: number;
  readonly timeoutMs?: number;
}

export interface AtmBatchLoader {
  load: (
    symbol: string,
    options?: {
      readonly enrich?: boolean;
      readonly signal?: AbortSignal | null;
    }
  ) => Promise<AtmBatchItemResult>;
  flushNow: () => Promise<void>;
  getPendingCount: () => number;
  destroy: () => void;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1_000;
const DAY_MS = 86_400_000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

let fullAtmWatermark: AtmRevisionWatermark | null = null;

/** Returns the latest observed full-universe ATM `(date, revision, at)` watermark. */
export function getAtmRevisionWatermark(): Readonly<AtmRevisionWatermark> | null {
  return fullAtmWatermark;
}

/** Resets the full-universe ATM revision watermark. */
export function resetAtmRevisionWatermark(): void {
  fullAtmWatermark = null;
}

function evaluateFullAtmWatermark(
  date: string,
  revision: number,
  at: number
): boolean {
  if (!ISO_DATE_RE.test(date) || !Number.isFinite(revision) || revision < 0) {
    return false;
  }

  const cleanRev = Math.floor(revision);
  const cleanAt = Number.isFinite(at) && at > 0 ? Math.round(at) : 0;

  if (!fullAtmWatermark) {
    fullAtmWatermark = Object.freeze({ date, revision: cleanRev, at: cleanAt });
    return false;
  }

  if (date < fullAtmWatermark.date) {
    return true;
  }
  if (date === fullAtmWatermark.date && cleanRev < fullAtmWatermark.revision) {
    return true;
  }

  if (
    date > fullAtmWatermark.date ||
    cleanRev > fullAtmWatermark.revision ||
    cleanAt > fullAtmWatermark.at
  ) {
    fullAtmWatermark = Object.freeze({ date, revision: cleanRev, at: cleanAt });
  }

  return false;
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

function toNonNegative(value: unknown): number | null {
  const n = toFiniteNumber(value);
  return n !== null && n >= 0 ? n : null;
}

function toNonNegativeInt(value: unknown): number | null {
  const n = toNonNegative(value);
  return n === null ? null : Math.round(n);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundNullable(value: number | null): number | null {
  return value === null ? null : round2(value);
}

/**
 * Validates a real calendar date string in `YYYY-MM-DD` format (rejects
 * synthetic calendar rollovers like `2026-02-31`).
 */
export function isValidExpiryDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/**
 * Returns the active IST calendar date key (`YYYY-MM-DD`) cleanly across all
 * browsers and Termux/Node runtimes without relying on ICU timezone tables.
 */
export function getTodayIstDateKey(nowMs: number = Date.now()): string {
  return new Date(nowMs + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Computes calendar days remaining until an expiry date relative to IST today
 * (`0` = 0DTE expiry day, `< 0` = expired, `null` = invalid date).
 */
export function computeDaysToExpiryIst(
  expiryDate: string,
  todayIst: string = getTodayIstDateKey()
): number | null {
  if (!isValidExpiryDate(expiryDate) || !isValidExpiryDate(todayIst)) {
    return null;
  }
  const expMs = Date.parse(`${expiryDate}T00:00:00Z`);
  const todayMs = Date.parse(`${todayIst}T00:00:00Z`);
  if (!Number.isFinite(expMs) || !Number.isFinite(todayMs)) {
    return null;
  }
  return Math.round((expMs - todayMs) / DAY_MS);
}

/**
 * O(1) pre-flight option eligibility check returning `true` strictly for
 * live NSE F&O stocks and option-listed benchmark indices (`NIFTY`,
 * `BANKNIFTY`, `FINNIFTY`, `MIDCPNIFTY`, `SENSEX`, `BANKEX`, `NIFTYNXT50`).
 * Returns `false` for `INDIAVIX` and non-derivative sectoral indices.
 */
export function isOptionEligibleSymbol(symbol: unknown): boolean {
  const canonical = resolveUniverseQuoteSymbol(symbol);
  if (!canonical) {
    return false;
  }
  return isUniverseStock(canonical) || isOptionEligibleIndex(canonical);
}

/**
 * Computes real bid-ask spread and mid-price metrics for one option leg,
 * mirroring `server/ROUTES/OPTIONS_ATM.mjs` `computeLegMetrics()`.
 * Rejects inverted books (`bid > ask`) and preserves `null` on missing quotes.
 */
export function computeOptionLegMetrics(
  rawLtp: unknown,
  rawBid: unknown,
  rawAsk: unknown,
  rawOi: unknown
): OptionLegMetrics {
  const ltp = toNonNegative(rawLtp);
  const rawBidVal = toNonNegative(rawBid);
  const rawAskVal = toNonNegative(rawAsk);
  const oi = toNonNegativeInt(rawOi);

  const inverted =
    rawBidVal !== null &&
    rawAskVal !== null &&
    rawBidVal > 0 &&
    rawAskVal > 0 &&
    rawBidVal > rawAskVal;

  const bid = inverted ? null : rawBidVal;
  const ask = inverted ? null : rawAskVal;
  const hasLiveBook =
    bid !== null && ask !== null && bid > 0 && ask > 0 && ask >= bid;

  let midPrice: number | null = null;
  let spreadPts: number | null = null;
  let spreadPct: number | null = null;

  if (hasLiveBook) {
    const mid = (bid + ask) / 2;
    const spread = ask - bid;
    midPrice = round2(mid);
    spreadPts = round2(spread);
    spreadPct = mid > 0 ? round2((spread / mid) * 100) : null;
  }

  return Object.freeze({
    ltp: roundNullable(ltp),
    bid: roundNullable(bid),
    ask: roundNullable(ask),
    oi,
    midPrice,
    spreadPts,
    spreadPct,
    hasLiveBook,
  });
}

/**
 * Pure client-side mirror of `server/ROUTES/OPTIONS_ATM.mjs` `enrichAtmPremium()`.
 * Enriches any real `OptionLegSnapshot` (e.g. arriving via live SSE `atm`
 * events) with verified spread, mid-price, ATM straddle %, and spot-to-ATM
 * drift without ever inventing missing prices or legs.
 */
export function enrichAtmOptionPremium(
  premium: OptionLegSnapshot,
  rawSpotLtp?: number | null
): EnrichedOptionLegSnapshot {
  const spotLtp = toPositive(rawSpotLtp);
  const atmCe = computeOptionLegMetrics(
    premium.ceLtp,
    premium.ceBid,
    premium.ceAsk,
    premium.ceOi
  );
  const atmPe = computeOptionLegMetrics(
    premium.peLtp,
    premium.peBid,
    premium.peAsk,
    premium.peOi
  );
  const itmCe = computeOptionLegMetrics(
    premium.itmCeLtp,
    premium.itmCeBid,
    premium.itmCeAsk,
    premium.itmCeOi
  );
  const itmPe = computeOptionLegMetrics(
    premium.itmPeLtp,
    premium.itmPeBid,
    premium.itmPeAsk,
    premium.itmPeOi
  );

  const straddlePremium =
    atmCe.ltp !== null && atmCe.ltp > 0 && atmPe.ltp !== null && atmPe.ltp > 0
      ? round2(atmCe.ltp + atmPe.ltp)
      : null;

  const straddlePct =
    straddlePremium !== null && spotLtp !== null
      ? round2((straddlePremium / spotLtp) * 100)
      : null;

  const spotToAtmPts = spotLtp !== null ? round2(spotLtp - premium.strike) : null;
  const spotToAtmPct =
    spotLtp !== null ? round2(((spotLtp - premium.strike) / spotLtp) * 100) : null;

  const metrics: AtmPremiumMetrics = Object.freeze({
    spotLtp: roundNullable(spotLtp),
    spotToAtmPts,
    spotToAtmPct,
    straddlePremium,
    straddlePct,
    atmCe,
    atmPe,
    itmCe,
    itmPe,
  });

  return {
    ...premium,
    metrics,
  };
}

/**
 * Grades real execution liquidity & slippage quality for a single option leg
 * strictly from live bid-ask spread and Open Interest (never assumes liquidity
 * when the book is absent).
 */
export function assessOptionLegLiquidity(
  metrics: OptionLegMetrics
): OptionLegLiquidityAssessment {
  if (!metrics.hasLiveBook || metrics.spreadPct === null) {
    return Object.freeze({
      grade: 'no-book',
      spreadPct: null,
      spreadPts: null,
      oi: metrics.oi,
      executable: false,
    });
  }

  const sp = metrics.spreadPct;
  const oi = metrics.oi;

  let grade: OptionLegLiquidityGrade;
  if (sp <= 0.6 && (oi === null || oi >= 500)) {
    grade = 'tight';
  } else if (sp <= 1.8 && (oi === null || oi >= 100)) {
    grade = 'moderate';
  } else if (sp <= 4.0) {
    grade = 'wide';
  } else {
    grade = 'illiquid';
  }

  return Object.freeze({
    grade,
    spreadPct: sp,
    spreadPts: metrics.spreadPts,
    oi,
    executable: grade === 'tight' || grade === 'moderate',
  });
}

/**
 * Classifies option-desk HTTP/network errors into typed `OptionsAvailabilityInfo`
 * matching every `server/ROUTES/OPTIONS_ATM.mjs` machine-readable code.
 */
export function classifyOptionsError(error: unknown): OptionsAvailabilityInfo {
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

    if (serverCode === 'EXPIRIES_UNAVAILABLE') {
      return {
        state: 'expiries-unavailable',
        retryable: true,
        retryAfterMs: error.retryAfterMs ?? 3_000,
        status: error.status,
        serverCode,
        message: error.message,
      };
    }

    if (
      serverCode === 'OPTION_CHAIN_UNAVAILABLE' ||
      serverCode === 'PROVIDER_UNAVAILABLE'
    ) {
      return {
        state: 'chain-unavailable',
        retryable: true,
        retryAfterMs: error.retryAfterMs ?? 3_000,
        status: error.status,
        serverCode,
        message: error.message,
      };
    }

    if (
      serverCode === 'INVALID_EXPIRY' ||
      serverCode === 'EXPIRED_DATE' ||
      serverCode === 'UNKNOWN_SYMBOL' ||
      serverCode === 'INVALID_CATEGORY' ||
      serverCode === 'NO_VALID_SYMBOLS' ||
      serverCode === 'SYMBOL_REQUIRED' ||
      error.status === 400 ||
      error.status === 404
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

    if (serverCode === 'ATM_WARMING' || error.status === 503) {
      return {
        state: 'warming',
        retryable: true,
        retryAfterMs: error.retryAfterMs ?? 3_000,
        status: error.status,
        serverCode: serverCode ?? 'ATM_WARMING',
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
        : 'Unknown options transport error.',
  };
}

function sanitizeLegMetrics(raw: unknown): OptionLegMetrics | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  return computeOptionLegMetrics(raw.ltp, raw.bid, raw.ask, raw.oi);
}

function sanitizeEnrichedRecord(rawVal: unknown): EnrichedOptionLegSnapshot | null {
  if (!isOptionLegSnapshot(rawVal)) {
    return null;
  }

  const record = rawVal as OptionLegSnapshot & { readonly metrics?: unknown };
  if (!isPlainRecord(record.metrics)) {
    return rawVal;
  }

  const m = record.metrics;
  const atmCe = sanitizeLegMetrics(m.atmCe);
  const atmPe = sanitizeLegMetrics(m.atmPe);
  const itmCe = sanitizeLegMetrics(m.itmCe);
  const itmPe = sanitizeLegMetrics(m.itmPe);

  if (!atmCe || !atmPe || !itmCe || !itmPe) {
    return enrichAtmOptionPremium(rawVal, toPositive(m.spotLtp));
  }

  const metrics: AtmPremiumMetrics = Object.freeze({
    spotLtp: roundNullable(toPositive(m.spotLtp)),
    spotToAtmPts: roundNullable(toFiniteNumber(m.spotToAtmPts)),
    spotToAtmPct: roundNullable(toFiniteNumber(m.spotToAtmPct)),
    straddlePremium: roundNullable(toPositive(m.straddlePremium)),
    straddlePct: roundNullable(toPositive(m.straddlePct)),
    atmCe,
    atmPe,
    itmCe,
    itmPe,
  });

  return {
    ...rawVal,
    metrics,
  };
}

/**
 * Runtime-sanitizes an ATM/ITM option premiums map (raw or server-enriched),
 * resolving canonical symbols and dropping invalid records without fabricating
 * missing legs or spreads.
 */
export function sanitizeEnrichedAtmMap(raw: unknown): {
  readonly atmPremiums: Readonly<Record<string, EnrichedOptionLegSnapshot>>;
  readonly count: number;
  readonly droppedInvalid: number;
} {
  if (!isPlainRecord(raw)) {
    return { atmPremiums: Object.freeze({}), count: 0, droppedInvalid: 0 };
  }

  const out: Record<string, EnrichedOptionLegSnapshot> = {};
  let count = 0;
  let droppedInvalid = 0;

  for (const [rawKey, rawVal] of Object.entries(raw)) {
    const clean = sanitizeEnrichedRecord(rawVal);
    if (!clean) {
      droppedInvalid += 1;
      continue;
    }

    const canonical =
      resolveUniverseQuoteSymbol(rawKey) ?? rawKey.trim().toUpperCase();
    if (!canonical) {
      droppedInvalid += 1;
      continue;
    }

    out[canonical] = clean;
    count += 1;
  }

  return {
    atmPremiums: out,
    count,
    droppedInvalid,
  };
}

/**
 * Deduplicates, deterministically sorts, and splits a symbol list for
 * `/api/options/atm?symbols=...` honoring BOTH `<= 100` symbols per request
 * and `<= SAFE_BATCH_URL_LENGTH` (`1,850` chars).
 */
export function partitionAtmSymbolBatches(
  rawSymbols: readonly string[],
  options?: {
    readonly enrich?: boolean;
    readonly maxSymbolsPerBatch?: number;
    readonly maxUrlLength?: number;
  }
): {
  readonly batches: readonly (readonly string[])[];
  readonly resolvedSymbols: readonly string[];
  readonly unknownSymbols: readonly string[];
} {
  const maxPerBatch = Math.max(
    1,
    Math.min(
      OPTIONS_ATM_LIMITS.MAX_SYMBOLS_PER_REQUEST,
      typeof options?.maxSymbolsPerBatch === 'number' &&
        Number.isFinite(options.maxSymbolsPerBatch)
        ? Math.floor(options.maxSymbolsPerBatch)
        : OPTIONS_ATM_LIMITS.MAX_SYMBOLS_PER_REQUEST
    )
  );

  const maxUrlLength = Math.max(
    256,
    Math.min(
      API_LIMITS.MAX_URL_LENGTH - 64,
      typeof options?.maxUrlLength === 'number' &&
        Number.isFinite(options.maxUrlLength)
        ? Math.floor(options.maxUrlLength)
        : OPTIONS_ATM_LIMITS.SAFE_BATCH_URL_LENGTH
    )
  );

  const resolvedSet = new Set<string>();
  const unknownSet = new Set<string>();

  for (const raw of rawSymbols) {
    const token = typeof raw === 'string' ? raw.trim() : '';
    if (!token) {
      continue;
    }
    const resolved = resolveUniverseQuoteSymbol(token);
    if (resolved) {
      resolvedSet.add(resolved);
    } else {
      unknownSet.add(token.toUpperCase().slice(0, 48));
    }
  }

  const resolvedSymbols = [...resolvedSet].sort((a, b) => a.localeCompare(b));
  const unknownSymbols = [...unknownSet].sort((a, b) => a.localeCompare(b));

  if (resolvedSymbols.length === 0) {
    return {
      batches: Object.freeze([]),
      resolvedSymbols: Object.freeze([]),
      unknownSymbols: Object.freeze(unknownSymbols),
    };
  }

  const baseOverhead = options?.enrich
    ? '/api/options/atm?enrich=1&symbols='.length
    : '/api/options/atm?symbols='.length;

  const batches: string[][] = [];
  let current: string[] = [];
  let currentEncodedLen = baseOverhead;

  for (const sym of resolvedSymbols) {
    const symEncodedLen = encodeURIComponent(sym).length;
    const addedLen = current.length === 0 ? symEncodedLen : 3 + symEncodedLen;

    if (
      current.length > 0 &&
      (current.length >= maxPerBatch ||
        currentEncodedLen + addedLen > maxUrlLength)
    ) {
      batches.push(current);
      current = [sym];
      currentEncodedLen = baseOverhead + symEncodedLen;
    } else {
      current.push(sym);
      currentEncodedLen += addedLen;
    }
  }

  if (current.length > 0) {
    batches.push(current);
  }

  return {
    batches: Object.freeze(batches.map((b) => Object.freeze(b))),
    resolvedSymbols: Object.freeze(resolvedSymbols),
    unknownSymbols: Object.freeze(unknownSymbols),
  };
}
interface RawAtmEnvelope {
  readonly schema: 1;
  readonly at: number;
  readonly date: string;
  readonly revision: number;
  readonly count: number;
  readonly trackedCount?: number;
  readonly requestedCount?: number;
  readonly category?: Exclude<InstrumentCategoryFilter, 'all'>;
  readonly enriched?: boolean;
  readonly atmPremiums: Readonly<Record<string, unknown>>;
  readonly missing?: readonly string[];
  readonly unknown?: readonly string[];
  readonly truncated?: boolean;
}

interface RawSingleAtmEnvelope {
  readonly schema: 1;
  readonly at: number;
  readonly date: string;
  readonly symbol: string;
  readonly enriched?: boolean;
  readonly spotLtp?: number | null;
  readonly instrument: QuoteInstrumentSummary;
  readonly atmPremium: unknown;
}

interface RawExpiriesEnvelope {
  readonly schema: 1;
  readonly date: string;
  readonly symbol: string;
  readonly nearest: string;
  readonly count: number;
  readonly expiries: readonly string[];
}

const EMPTY_SERVER_META: Readonly<ServerResponseMeta> = Object.freeze({
  etag: null,
  retryAfterMs: null,
  refreshThrottled: false,
  contentEncoding: null,
});

function buildAtmTags(symbols?: readonly string[]): readonly string[] {
  const tags: string[] = [CACHE_TAGS.OPTIONS_ATM];
  if (symbols && symbols.length > 0 && symbols.length <= 25) {
    for (const sym of symbols) {
      tags.push(symbolTag(sym));
    }
  }
  return tags;
}

function normalizeAtmEnvelope(params: {
  readonly raw: RawAtmEnvelope;
  readonly fetchedAt: number;
  readonly fromCache: boolean;
  readonly stale: boolean;
  readonly notModified: boolean;
  readonly source: CacheDataSource;
  readonly status: number;
  readonly serverMeta: ServerResponseMeta;
  readonly isFullUniverse: boolean;
}): NormalizedAtmResult {
  const { raw, fetchedAt } = params;
  const sanitized = sanitizeEnrichedAtmMap(raw?.atmPremiums);

  const date = typeof raw?.date === 'string' ? raw.date : '';
  const revision =
    typeof raw?.revision === 'number' && Number.isFinite(raw.revision)
      ? Math.floor(raw.revision)
      : 0;
  const at =
    typeof raw?.at === 'number' && Number.isFinite(raw.at)
      ? Math.round(raw.at)
      : 0;

  const isStaleRevision = params.isFullUniverse
    ? evaluateFullAtmWatermark(date, revision, at)
    : false;

  const missing = Array.isArray(raw?.missing)
    ? raw.missing.filter((s): s is string => typeof s === 'string' && s.length > 0)
    : [];
  const unknown = Array.isArray(raw?.unknown)
    ? raw.unknown.filter((s): s is string => typeof s === 'string' && s.length > 0)
    : [];

  return {
    schema: 1,
    at,
    date,
    revision,
    count: sanitized.count,
    trackedCount:
      typeof raw?.trackedCount === 'number' && Number.isFinite(raw.trackedCount)
        ? raw.trackedCount
        : null,
    requestedCount:
      typeof raw?.requestedCount === 'number' && Number.isFinite(raw.requestedCount)
        ? raw.requestedCount
        : null,
    category: raw?.category ?? null,
    enriched: Boolean(raw?.enriched),
    atmPremiums: sanitized.atmPremiums,
    missing,
    unknown,
    truncated: Boolean(raw?.truncated),
    batchesUsed: 1,
    droppedInvalidAtm: sanitized.droppedInvalid,
    isStaleRevision,
    fromCache: params.fromCache,
    stale: params.stale,
    notModified: params.notModified,
    source: params.source,
    status: params.status,
    fetchedAt,
    serverMeta: params.serverMeta,
  };
}

async function runWithConcurrencyLimit<TItem, TOut>(
  items: readonly TItem[],
  maxConcurrency: number,
  signal: AbortSignal | null | undefined,
  worker: (item: TItem, index: number) => Promise<TOut>
): Promise<TOut[]> {
  if (signal?.aborted) {
    throw new RequestCacheError({
      code: 'ABORTED',
      message: 'Option ATM batch request aborted by caller before dispatch.',
      url: API_ENDPOINTS.OPTIONS_ATM,
      attempts: 0,
      retryable: false,
      causeError: signal.reason,
    });
  }
  if (items.length === 0) {
    return [];
  }

  const limit = Math.max(1, Math.min(items.length, Math.floor(maxConcurrency)));
  const results = new Array<TOut>(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      if (signal?.aborted) {
        throw new RequestCacheError({
          code: 'ABORTED',
          message: 'Option ATM batch request aborted by caller.',
          url: API_ENDPOINTS.OPTIONS_ATM,
          attempts: 0,
          retryable: false,
          causeError: signal.reason,
        });
      }
      const idx = cursor;
      cursor += 1;
      const item = items[idx];
      if (item === undefined) {
        continue;
      }
      results[idx] = await worker(item, idx);
    }
  }

  const lanes: Promise<void>[] = [];
  for (let i = 0; i < limit; i += 1) {
    lanes.push(next());
  }
  await Promise.all(lanes);
  return results;
}

/**
 * Fetches the full-universe real ATM + 1-step ITM option premium map from
 * `GET /api/options/atm` (supports `?enrich=1`, weak ETag `304`, SWR, and
 * monotonic `(date, revision)` watermark detection).
 */
export async function fetchAllAtmPremiums(
  options?: AtmFetchOptions
): Promise<NormalizedAtmResult> {
  const enrich = Boolean(options?.enrich);
  const query: ApiQueryParams | undefined = enrich ? { enrich: 1 } : undefined;

  const res = await cachedGetJson<RawAtmEnvelope>(API_ENDPOINTS.OPTIONS_ATM, {
    query,
    ttlMs: options?.ttlMs ?? OPTIONS_ATM_LIMITS.ATM_FULL_TTL_MS,
    staleWhileRevalidateMs:
      options?.staleWhileRevalidateMs ?? OPTIONS_ATM_LIMITS.ATM_FULL_SWR_MS,
    timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.OPTIONS_ATM,
    forceRefresh: options?.forceRefresh,
    signal: options?.signal,
    tags: buildAtmTags(),
  });

  return normalizeAtmEnvelope({
    raw: res.data,
    fetchedAt: res.fetchedAt,
    fromCache: res.fromCache,
    stale: res.stale,
    notModified: res.notModified,
    source: res.source,
    status: res.status,
    serverMeta: res.serverMeta,
    isFullUniverse: true,
  });
}

/**
 * Fetches category-sliced ATM/ITM option premiums from
 * `GET /api/options/atm?category=...` (`core-index`, `sector-index`,
 * `indices`, or `stock`).
 */
export async function fetchAtmPremiumsByCategory(
  category: Exclude<InstrumentCategoryFilter, 'all'>,
  options?: AtmFetchOptions
): Promise<NormalizedAtmResult> {
  const enrich = Boolean(options?.enrich);
  const query: ApiQueryParams = enrich ? { category, enrich: 1 } : { category };

  const res = await cachedGetJson<RawAtmEnvelope>(API_ENDPOINTS.OPTIONS_ATM, {
    query,
    ttlMs: options?.ttlMs ?? OPTIONS_ATM_LIMITS.ATM_FILTERED_TTL_MS,
    staleWhileRevalidateMs:
      options?.staleWhileRevalidateMs ?? OPTIONS_ATM_LIMITS.ATM_FILTERED_SWR_MS,
    timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.OPTIONS_ATM,
    forceRefresh: options?.forceRefresh,
    signal: options?.signal,
    tags: buildAtmTags(),
  });

  return normalizeAtmEnvelope({
    raw: res.data,
    fetchedAt: res.fetchedAt,
    fromCache: res.fromCache,
    stale: res.stale,
    notModified: res.notModified,
    source: res.source,
    status: res.status,
    serverMeta: res.serverMeta,
    isFullUniverse: false,
  });
}

/**
 * Fetches ATM/ITM option premiums for any symbol list, automatically
 * resolving aliases/shared keys, splitting into dual-limit chunks
 * (`<= 100` symbols AND URL `<= 1,850` chars), and merging cleanly.
 */
export async function fetchAtmPremiumsBySymbols(
  symbols: readonly string[],
  options?: ChunkedAtmFetchOptions
): Promise<NormalizedAtmResult> {
  const enrich = Boolean(options?.enrich);
  const partitioned = partitionAtmSymbolBatches(symbols, {
    enrich,
    maxSymbolsPerBatch: options?.maxSymbolsPerBatch,
  });

  if (partitioned.batches.length === 0) {
    return {
      schema: 1,
      at: 0,
      date: '',
      revision: 0,
      count: 0,
      trackedCount: null,
      requestedCount: 0,
      category: null,
      enriched: enrich,
      atmPremiums: Object.freeze({}),
      missing: Object.freeze([]),
      unknown: partitioned.unknownSymbols,
      truncated: false,
      batchesUsed: 0,
      droppedInvalidAtm: 0,
      isStaleRevision: false,
      fromCache: false,
      stale: false,
      notModified: false,
      source: 'network',
      status: 200,
      fetchedAt: Date.now(),
      serverMeta: EMPTY_SERVER_META,
    };
  }

  const ttlMs = options?.ttlMs ?? OPTIONS_ATM_LIMITS.ATM_FILTERED_TTL_MS;
  const swrMs =
    options?.staleWhileRevalidateMs ?? OPTIONS_ATM_LIMITS.ATM_FILTERED_SWR_MS;
  const timeoutMs = options?.timeoutMs ?? API_TIMEOUTS.OPTIONS_ATM;
  const maxConcurrency = Math.max(
    1,
    Math.min(
      6,
      options?.maxConcurrency ?? OPTIONS_ATM_LIMITS.DEFAULT_MAX_CONCURRENCY
    )
  );

  const batchResults = await runWithConcurrencyLimit(
    partitioned.batches,
    maxConcurrency,
    options?.signal,
    async (chunk): Promise<NormalizedAtmResult> => {
      const query: ApiQueryParams = enrich
        ? { symbols: chunk.join(','), enrich: 1 }
        : { symbols: chunk.join(',') };

      const res = await cachedGetJson<RawAtmEnvelope>(API_ENDPOINTS.OPTIONS_ATM, {
        query,
        ttlMs,
        staleWhileRevalidateMs: swrMs,
        timeoutMs,
        forceRefresh: options?.forceRefresh,
        signal: options?.signal,
        tags: buildAtmTags(chunk),
      });

      return normalizeAtmEnvelope({
        raw: res.data,
        fetchedAt: res.fetchedAt,
        fromCache: res.fromCache,
        stale: res.stale,
        notModified: res.notModified,
        source: res.source,
        status: res.status,
        serverMeta: res.serverMeta,
        isFullUniverse: false,
      });
    }
  );

  if (batchResults.length === 1 && batchResults[0]) {
    const single = batchResults[0];
    if (partitioned.unknownSymbols.length === 0) {
      return single;
    }
    return {
      ...single,
      unknown: [
        ...new Set([...single.unknown, ...partitioned.unknownSymbols]),
      ].sort((a, b) => a.localeCompare(b)),
    };
  }

  const mergedAtm: Record<string, EnrichedOptionLegSnapshot> = {};
  const missingSet = new Set<string>();
  const unknownSet = new Set<string>(partitioned.unknownSymbols);

  let latestAt = 0;
  let latestDate = '';
  let maxRevision = 0;
  let latestFetchedAt = 0;
  let droppedInvalidAtm = 0;
  let allFromCache = true;
  let anyStale = false;
  let allNotModified = true;
  let truncated = false;
  let finalStatus = 200;
  let lastMeta: ServerResponseMeta = EMPTY_SERVER_META;

  for (const part of batchResults) {
    if (!part) {
      continue;
    }
    if (part.at > latestAt) {
      latestAt = part.at;
    }
    if (part.date > latestDate) {
      latestDate = part.date;
    }
    if (part.revision > maxRevision) {
      maxRevision = part.revision;
    }
    if (part.fetchedAt > latestFetchedAt) {
      latestFetchedAt = part.fetchedAt;
    }

    Object.assign(mergedAtm, part.atmPremiums);
    for (const m of part.missing) {
      missingSet.add(m);
    }
    for (const u of part.unknown) {
      unknownSet.add(u);
    }

    droppedInvalidAtm += part.droppedInvalidAtm;
    allFromCache = allFromCache && part.fromCache;
    anyStale = anyStale || part.stale;
    allNotModified = allNotModified && part.notModified;
    truncated = truncated || part.truncated;
    finalStatus = part.status;
    lastMeta = part.serverMeta;
  }

  return {
    schema: 1,
    at: latestAt,
    date: latestDate,
    revision: maxRevision,
    count: Object.keys(mergedAtm).length,
    trackedCount: null,
    requestedCount: partitioned.resolvedSymbols.length,
    category: null,
    enriched: enrich,
    atmPremiums: mergedAtm,
    missing: [...missingSet].sort((a, b) => a.localeCompare(b)),
    unknown: [...unknownSet].sort((a, b) => a.localeCompare(b)),
    truncated,
    batchesUsed: batchResults.length,
    droppedInvalidAtm,
    isStaleRevision: false,
    fromCache: allFromCache,
    stale: anyStale,
    notModified: allNotModified,
    source: allFromCache
      ? anyStale
        ? 'cache-stale'
        : 'cache-fresh'
      : allNotModified
        ? 'revalidated-304'
        : 'network',
    status: finalStatus,
    fetchedAt: latestFetchedAt || Date.now(),
    serverMeta: lastMeta,
  };
}

/**
 * O(1) single-instrument ATM + 1-step ITM fetcher hitting
 * `GET /api/options/atm/:symbol`. Backend enriches with spread/mid/straddle
 * metrics by default unless `{ enrich: false }` (`?enrich=0`) is passed.
 */
export async function fetchSingleAtmPremium(
  rawSymbol: string,
  options?: SingleAtmFetchOptions
): Promise<NormalizedSingleAtmResult> {
  const requestedSymbol =
    typeof rawSymbol === 'string' ? rawSymbol.trim() : '';
  const canonical =
    resolveUniverseQuoteSymbol(requestedSymbol) ??
    requestedSymbol.toUpperCase();

  if (!canonical) {
    throw new TypeError('fetchSingleAtmPremium requires a non-empty symbol.');
  }

  const enrich = options?.enrich !== false;
  const query: ApiQueryParams | undefined = enrich ? undefined : { enrich: 0 };
  const endpoint = API_ENDPOINTS.optionsAtmBySymbol(canonical);

  const res = await cachedGetJson<RawSingleAtmEnvelope>(endpoint, {
    query,
    ttlMs: options?.ttlMs ?? OPTIONS_ATM_LIMITS.ATM_SINGLE_TTL_MS,
    staleWhileRevalidateMs:
      options?.staleWhileRevalidateMs ?? OPTIONS_ATM_LIMITS.ATM_SINGLE_SWR_MS,
    timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.OPTIONS_ATM,
    forceRefresh: options?.forceRefresh,
    signal: options?.signal,
    tags: buildAtmTags([canonical]),
  });

  const payload = res.data;
  const cleanAtm = isPlainRecord(payload)
    ? sanitizeEnrichedRecord(payload.atmPremium)
    : null;

  if (!isPlainRecord(payload) || !cleanAtm) {
    throw new Error(
      `Invalid ATM option premium payload returned by ${buildApiUrl(endpoint, query)}.`
    );
  }

  const spotLtp = toPositive(payload.spotLtp);
  const finalAtm =
    enrich && !cleanAtm.metrics
      ? enrichAtmOptionPremium(cleanAtm, spotLtp)
      : cleanAtm;

  return {
    schema: 1,
    at:
      typeof payload.at === 'number' && Number.isFinite(payload.at)
        ? Math.round(payload.at)
        : cleanAtm.updatedAt ?? res.fetchedAt,
    date: typeof payload.date === 'string' ? payload.date : '',
    symbol:
      resolveUniverseQuoteSymbol(payload.symbol) ?? canonical,
    requestedSymbol: requestedSymbol || canonical,
    enriched: enrich,
    spotLtp,
    instrument: payload.instrument,
    atmPremium: finalAtm,
    fromCache: res.fromCache,
    stale: res.stale,
    notModified: res.notModified,
    source: res.source,
    status: res.status,
    fetchedAt: res.fetchedAt,
    serverMeta: res.serverMeta,
  };
}
interface PendingAtmWaiter {
  readonly requestedSymbol: string;
  readonly canonicalSymbol: string;
  readonly enrich: boolean;
  readonly resolve: (value: AtmBatchItemResult) => void;
  readonly reject: (reason: unknown) => void;
  readonly detachAbort: () => void;
  settled: boolean;
}

/**
 * DataLoader-style micro-batch coalescer collapsing rapid single-symbol ATM
 * calls inside `windowMs` (default 24ms) into a single batched
 * `GET /api/options/atm?symbols=...` request with per-caller abort isolation.
 */
export function createAtmBatchLoader(
  options?: AtmBatchLoaderOptions
): AtmBatchLoader {
  const windowMs = Math.max(
    4,
    Math.min(
      250,
      Math.floor(options?.windowMs ?? OPTIONS_ATM_LIMITS.DEFAULT_BATCH_WINDOW_MS)
    )
  );
  const maxBatchSize = Math.max(
    1,
    Math.min(
      OPTIONS_ATM_LIMITS.MAX_SYMBOLS_PER_REQUEST,
      Math.floor(
        options?.maxBatchSize ?? OPTIONS_ATM_LIMITS.MAX_SYMBOLS_PER_REQUEST
      )
    )
  );

  const queue: PendingAtmWaiter[] = [];
  const queuedSymbols = new Set<string>();
  let flushTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  let destroyed = false;

  function clearScheduledTimer(): void {
    if (flushTimer !== null) {
      globalThis.clearTimeout(flushTimer);
      flushTimer = null;
    }
  }

  function removeWaiterFromQueue(target: PendingAtmWaiter): void {
    const idx = queue.indexOf(target);
    if (idx !== -1) {
      queue.splice(idx, 1);
    }
    if (!queue.some((w) => w.canonicalSymbol === target.canonicalSymbol)) {
      queuedSymbols.delete(target.canonicalSymbol);
    }
    if (queue.length === 0) {
      clearScheduledTimer();
    }
  }

  async function flushNow(): Promise<void> {
    clearScheduledTimer();
    if (queue.length === 0) {
      return;
    }

    const batchWaiters = queue.splice(0, queue.length);
    queuedSymbols.clear();

    const activeWaiters = batchWaiters.filter((w) => !w.settled);
    if (activeWaiters.length === 0) {
      return;
    }

    const symbolsToFetch = [
      ...new Set(activeWaiters.map((w) => w.canonicalSymbol)),
    ];
    const enrich = activeWaiters.some((w) => w.enrich);

    try {
      const result = await fetchAtmPremiumsBySymbols(symbolsToFetch, {
        enrich,
        ttlMs: options?.ttlMs,
        staleWhileRevalidateMs: options?.staleWhileRevalidateMs,
        timeoutMs: options?.timeoutMs,
      });

      for (const waiter of activeWaiters) {
        if (waiter.settled) {
          continue;
        }
        waiter.settled = true;
        waiter.detachAbort();

        const atm = result.atmPremiums[waiter.canonicalSymbol] ?? null;
        waiter.resolve({
          symbol: waiter.canonicalSymbol,
          requestedSymbol: waiter.requestedSymbol,
          atmPremium: atm,
          missing: atm === null,
          enriched: result.enriched,
          fetchedAt: result.fetchedAt,
          fromCache: result.fromCache,
          notModified: result.notModified,
          status: result.status,
        });
      }
    } catch (err) {
      for (const waiter of activeWaiters) {
        if (waiter.settled) {
          continue;
        }
        waiter.settled = true;
        waiter.detachAbort();
        waiter.reject(err);
      }
    }
  }

  function scheduleFlush(): void {
    if (queuedSymbols.size >= maxBatchSize) {
      void flushNow();
      return;
    }
    if (flushTimer === null) {
      flushTimer = globalThis.setTimeout(() => {
        flushTimer = null;
        void flushNow();
      }, windowMs);
    }
  }

  function load(
    rawSymbol: string,
    callOpts?: {
      readonly enrich?: boolean;
      readonly signal?: AbortSignal | null;
    }
  ): Promise<AtmBatchItemResult> {
    if (destroyed) {
      return Promise.reject(new Error('AtmBatchLoader has been destroyed.'));
    }

    if (callOpts?.signal?.aborted) {
      return Promise.reject(
        callOpts.signal.reason ?? new Error('ATM batch load aborted.')
      );
    }

    const requestedSymbol =
      typeof rawSymbol === 'string' ? rawSymbol.trim() : '';
    const canonicalSymbol = resolveUniverseQuoteSymbol(requestedSymbol);

    if (!canonicalSymbol || !isOptionEligibleSymbol(canonicalSymbol)) {
      return Promise.resolve({
        symbol: canonicalSymbol ?? requestedSymbol.toUpperCase(),
        requestedSymbol,
        atmPremium: null,
        missing: true,
        enriched: Boolean(callOpts?.enrich),
        fetchedAt: Date.now(),
        fromCache: false,
        notModified: false,
        status: 404,
      });
    }

    return new Promise<AtmBatchItemResult>((resolve, reject) => {
      const signal = callOpts?.signal;
      let waiterRef: PendingAtmWaiter | null = null;

      const onAbort = (): void => {
        if (!waiterRef || waiterRef.settled) {
          return;
        }
        waiterRef.settled = true;
        waiterRef.detachAbort();
        removeWaiterFromQueue(waiterRef);
        reject(signal?.reason ?? new Error('ATM batch load aborted.'));
      };

      const detachAbort = (): void => {
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
      };

      waiterRef = {
        requestedSymbol,
        canonicalSymbol,
        enrich: Boolean(callOpts?.enrich),
        resolve,
        reject,
        detachAbort,
        settled: false,
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      queue.push(waiterRef);
      queuedSymbols.add(canonicalSymbol);
      scheduleFlush();
    });
  }

  function destroy(): void {
    destroyed = true;
    clearScheduledTimer();
    const pending = queue.splice(0, queue.length);
    queuedSymbols.clear();
    const destroyErr = new Error('AtmBatchLoader destroyed before flush.');
    for (const waiter of pending) {
      if (waiter.settled) {
        continue;
      }
      waiter.settled = true;
      waiter.detachAbort();
      waiter.reject(destroyErr);
    }
  }

  return {
    load,
    flushNow,
    getPendingCount: () => queue.length,
    destroy,
  };
}

/**
 * Low-priority background warm-up for `/api/options/atm` that never throws.
 */
export async function prefetchAllAtmPremiums(
  options?: AtmFetchOptions
): Promise<NormalizedAtmResult | null> {
  const enrich = Boolean(options?.enrich);
  const res = await prefetchJson<RawAtmEnvelope>(API_ENDPOINTS.OPTIONS_ATM, {
    query: enrich ? { enrich: 1 } : undefined,
    ttlMs: options?.ttlMs ?? OPTIONS_ATM_LIMITS.ATM_FULL_TTL_MS,
    staleWhileRevalidateMs:
      options?.staleWhileRevalidateMs ?? OPTIONS_ATM_LIMITS.ATM_FULL_SWR_MS,
    timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.OPTIONS_ATM,
    signal: options?.signal,
    tags: buildAtmTags(),
  });

  if (!res) {
    return null;
  }

  return normalizeAtmEnvelope({
    raw: res.data,
    fetchedAt: res.fetchedAt,
    fromCache: res.fromCache,
    stale: res.stale,
    notModified: res.notModified,
    source: res.source,
    status: res.status,
    serverMeta: res.serverMeta,
    isFullUniverse: true,
  });
}

// ============================================================================
// OPTION EXPIRIES (/api/options/expiries/:symbol) & CHAIN TRANSPORT
// ============================================================================

/**
 * Fetches sorted active option expiries (`>= today IST`) for an option-eligible
 * symbol from `GET /api/options/expiries/:symbol` with DTE / 0DTE metadata.
 */
export async function fetchOptionExpiries(
  rawSymbol: string,
  options?: {
    readonly forceRefresh?: boolean;
    readonly ttlMs?: number;
    readonly staleWhileRevalidateMs?: number;
    readonly timeoutMs?: number;
    readonly signal?: AbortSignal | null;
  }
): Promise<NormalizedExpiriesResult> {
  const requestedSymbol =
    typeof rawSymbol === 'string' ? rawSymbol.trim() : '';
  const canonical =
    resolveUniverseQuoteSymbol(requestedSymbol) ??
    requestedSymbol.toUpperCase();

  if (!canonical) {
    throw new TypeError('fetchOptionExpiries requires a non-empty symbol.');
  }

  const endpoint = API_ENDPOINTS.optionsExpiries(canonical);
  const res = await cachedGetJson<RawExpiriesEnvelope>(endpoint, {
    ttlMs: options?.ttlMs ?? OPTIONS_ATM_LIMITS.EXPIRIES_TTL_MS,
    staleWhileRevalidateMs:
      options?.staleWhileRevalidateMs ?? OPTIONS_ATM_LIMITS.EXPIRIES_SWR_MS,
    timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.OPTIONS_EXPIRIES,
    forceRefresh: options?.forceRefresh,
    signal: options?.signal,
    tags: [CACHE_TAGS.OPTIONS_EXPIRIES, symbolTag(canonical)],
  });

  const payload = res.data;
  const today =
    typeof payload?.date === 'string' && isValidExpiryDate(payload.date)
      ? payload.date
      : getTodayIstDateKey(res.fetchedAt);

  const expiries = Array.isArray(payload?.expiries)
    ? [
        ...new Set(
          payload.expiries.filter(
            (exp): exp is string => isValidExpiryDate(exp) && exp >= today
          )
        ),
      ].sort((a, b) => a.localeCompare(b))
    : [];

  const nearest = expiries[0] ?? null;
  const entries: OptionExpiryEntry[] = expiries.map((date, idx) => {
    const dte = computeDaysToExpiryIst(date, today) ?? 0;
    return Object.freeze({
      date,
      dte,
      isExpiryToday: dte === 0,
      isNearest: idx === 0,
    });
  });

  return {
    schema: 1,
    date: today,
    symbol:
      (typeof payload?.symbol === 'string' &&
        resolveUniverseQuoteSymbol(payload.symbol)) ||
      canonical,
    requestedSymbol: requestedSymbol || canonical,
    nearest,
    count: expiries.length,
    expiries: Object.freeze(expiries),
    entries: Object.freeze(entries),
    fromCache: res.fromCache,
    stale: res.stale,
    notModified: res.notModified,
    source: res.source,
    status: res.status,
    fetchedAt: res.fetchedAt,
    serverMeta: res.serverMeta,
  };
}

/**
 * Fetches an on-demand real option chain payload from
 * `GET /api/options/chain/:symbol` with pre-flight `YYYY-MM-DD` & past-date
 * validation, weak ETag `304`, SWR caching, and optional `?schema=1`,
 * `?analytics=1`, `?includeRows=`, and `?refresh=1` flags.
 */
export async function fetchOptionChainPayload(
  rawSymbol: string,
  options?: OptionChainFetchOptions
): Promise<NormalizedOptionChainResult> {
  const requestedSymbol =
    typeof rawSymbol === 'string' ? rawSymbol.trim() : '';
  const canonical =
    resolveUniverseQuoteSymbol(requestedSymbol) ??
    requestedSymbol.toUpperCase();

  if (!canonical) {
    throw new TypeError('fetchOptionChainPayload requires a non-empty symbol.');
  }

  const rawExpiry =
    typeof options?.expiry === 'string' ? options.expiry.trim() : '';
  const todayIst = getTodayIstDateKey();

  if (rawExpiry) {
    if (!isValidExpiryDate(rawExpiry)) {
      throw new RangeError(
        `Invalid option expiry date "${rawExpiry}" (expected YYYY-MM-DD).`
      );
    }
    if (rawExpiry < todayIst) {
      throw new RangeError(
        `Requested option expiry ${rawExpiry} is earlier than today (${todayIst} IST).`
      );
    }
  }

  const query: Record<string, string | number | undefined> = {};
  if (rawExpiry) {
    query.expiry = rawExpiry;
  }
  if (options?.schema) {
    query.schema = 1;
  }
  if (options?.analytics) {
    query.analytics = 1;
  }
  if (options?.includeRows === true) {
    query.includeRows = 1;
  } else if (options?.includeRows === false) {
    query.includeRows = 0;
  }
  if (options?.forceRefresh) {
    query.refresh = 1;
  }

  const endpoint = API_ENDPOINTS.optionsChain(canonical);
  const res = await cachedGetJson<OptionChainRawResponse>(endpoint, {
    query: Object.keys(query).length > 0 ? (query as ApiQueryParams) : undefined,
    ttlMs: options?.ttlMs ?? OPTIONS_ATM_LIMITS.CHAIN_TTL_MS,
    staleWhileRevalidateMs:
      options?.staleWhileRevalidateMs ?? OPTIONS_ATM_LIMITS.CHAIN_SWR_MS,
    timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.OPTIONS_CHAIN,
    forceRefresh: options?.forceRefresh,
    signal: options?.signal,
    tags: [CACHE_TAGS.OPTIONS_CHAIN, symbolTag(canonical)],
  });

  const payload = res.data;
  if (!isPlainRecord(payload) || typeof payload.expiry !== 'string') {
    throw new Error(
      `Invalid option chain payload returned by ${buildApiUrl(endpoint)}.`
    );
  }

  const responseDate = isValidExpiryDate(payload.date)
    ? payload.date
    : todayIst;
  const lot =
    typeof payload.lot === 'number' &&
    Number.isInteger(payload.lot) &&
    payload.lot > 0
      ? payload.lot
      : null;

  const lotSource: OptionChainLotSource | null =
    payload.lotSource === 'flow-engine' ||
    payload.lotSource === 'catalogue' ||
    payload.lotSource === 'chain-row'
      ? payload.lotSource
      : null;

  return {
    schema: 1,
    date: responseDate,
    at:
      typeof payload.at === 'number' && Number.isFinite(payload.at)
        ? Math.round(payload.at)
        : res.fetchedAt,
    symbol:
      (typeof payload.symbol === 'string' &&
        resolveUniverseQuoteSymbol(payload.symbol)) ||
      canonical,
    requestedSymbol: requestedSymbol || canonical,
    instrumentKey:
      typeof payload.instrumentKey === 'string' ? payload.instrumentKey : '',
    expiry: payload.expiry,
    dte: computeDaysToExpiryIst(payload.expiry, responseDate),
    spotLtp: toPositive(payload.spotLtp),
    rowCount:
      typeof payload.rowCount === 'number' && Number.isFinite(payload.rowCount)
        ? Math.max(0, Math.floor(payload.rowCount))
        : Array.isArray(payload.rows)
          ? payload.rows.length
          : 0,
    lot,
    lotSource,
    lotSizeUnavailable: Boolean(payload.lotSizeUnavailable),
    series: isPlainRecord(payload.series) ? payload.series : null,
    analytics: isPlainRecord(payload.analytics) ? payload.analytics : null,
    rows: Array.isArray(payload.rows) ? payload.rows : null,
    fromCache: res.fromCache,
    stale: res.stale,
    notModified: res.notModified,
    source: res.source,
    status: res.status,
    fetchedAt: res.fetchedAt,
    serverMeta: res.serverMeta,
  };
}

// ============================================================================
// O(K) CACHE INVALIDATION HELPERS
// ============================================================================

/** Evicts cached ATM/ITM premiums globally or strictly for one resolved symbol. */
export function invalidateOptionsAtmCache(symbol?: string): number {
  if (typeof symbol === 'string' && symbol.trim()) {
    const canonical =
      resolveUniverseQuoteSymbol(symbol) ?? symbol.trim().toUpperCase();
    return invalidateCacheTag(symbolTag(canonical));
  }
  return invalidateCacheTag(CACHE_TAGS.OPTIONS_ATM);
}

/** Evicts cached expiry lists globally or strictly for one resolved symbol. */
export function invalidateOptionExpiriesCache(symbol?: string): number {
  if (typeof symbol === 'string' && symbol.trim()) {
    const canonical =
      resolveUniverseQuoteSymbol(symbol) ?? symbol.trim().toUpperCase();
    return invalidateCacheTag(symbolTag(canonical));
  }
  return invalidateCacheTag(CACHE_TAGS.OPTIONS_EXPIRIES);
}

/** Evicts cached option-chain payloads globally or strictly for one resolved symbol. */
export function invalidateOptionChainCache(symbol?: string): number {
  if (typeof symbol === 'string' && symbol.trim()) {
    const canonical =
      resolveUniverseQuoteSymbol(symbol) ?? symbol.trim().toUpperCase();
    return invalidateCacheTag(symbolTag(canonical));
  }
  return invalidateCacheTag(CACHE_TAGS.OPTIONS_CHAIN);
}

export type { RequestCacheError };
