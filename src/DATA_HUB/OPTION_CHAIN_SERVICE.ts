// src/DATA_HUB/OPTION_CHAIN_SERVICE.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/OPTION_CHAIN_SERVICE.ts — STEP 01 (FILE 14/19)
 * UNIFIED OPTION CHAIN & FLOW DESK SERVICE, LRU+SWR CACHE & EXECUTION VIEW
 * ============================================================================
 *
 * Single Responsibility:
 *   Serve as the unified, tear-free frontend Option Chain & Flow Desk service
 *   bridging `/api/market*` (Schema-1 snapshots, analytics, ladders, minutes)
 *   and `/api/options/chain/:symbol` (on-demand non-nearest expiries & full
 *   exchange Greeks) behind one cached, zero-fabrication API:
 *     - Bounded O(1) LRU decoded bundle cache (`maxBundles = 80`) paired with
 *       per-`(symbol, expiry, mode)` singleflight promise deduplication and
 *       session-aware SWR background revalidation.
 *     - Monotonic IST `(date, t)` anti-rollback watermark protection, automatic
 *       IST calendar rollover purging, and `UNIVERSE_STORE` rotation pruning.
 *     - Vanilla reactive `subscribe()` + `subscribeSymbol(symbol, listener)`
 *       emitting referentially stable snapshots for React 19 & Zustand stores.
 *     - Automatic institutional execution desk synthesis (`1-ITM` for Indices,
 *       `ATM` for F&O Stocks) with real bid-ask spread & liquidity grading,
 *       plus pre-computed `PinRiskProfile`, `spot +/- 2%` OI cluster, and top-3
 *       OI / OI-change walls on every cached bundle.
 *     - Client-side 30s `?refresh=1` cooldown guard mirroring `ROUTES/MARKET.mjs`
 *       and pre-flight `isOptionEligibleSymbol()` protection against non-F&O
 *       tickers (`INDIAVIX`, non-derivative sectoral indices).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./API_CONFIG`, `./REQUEST_CACHE`, `./MARKET_TYPES`,
 *              `./UNIVERSE_STORE`, `./OPTIONS_ATM_API`, `./OPTION_CHAIN_TYPES`,
 *              `./OPTION_CHAIN_PARSER`, `./STRIKE_MATRIX_INDEXER`.
 *   - Exports: `OPTION_CHAIN_SERVICE_LIMITS`, `OptionChainBundleSource`,
 *              `OptionExecutionLegView`, `OptionExecutionDeskView`,
 *              `OptionChainDeskBundle`, `OptionChainServiceSnapshot`,
 *              `OptionChainServiceOptions`, `MarketSnapshotFetchOptions`,
 *              `SingleMarketFetchOptions`, `MarketSubRouteFetchOptions`,
 *              `SymbolChainQueryOptions`, `NormalizedMarketSnapshot`,
 *              `NormalizedSingleMarketResult`,
 *              `NormalizedMarketAnalyticsResult`,
 *              `NormalizedMarketLaddersResult`,
 *              `NormalizedMarketMinutesResult`, `OptionChainServiceInstance`,
 *              `classifyMarketError`, `buildOptionExecutionDeskView`,
 *              `buildOptionChainDeskBundle`, `fetchMarketSnapshot`,
 *              `fetchSingleMarketSeries`, `fetchMarketAnalytics`,
 *              `fetchSingleMarketAnalytics`, `fetchMarketLadders`,
 *              `fetchSingleMarketLadders`, `fetchMarketMinutes`,
 *              `createOptionChainService`, `optionChainService`,
 *              `loadMarketSnapshot`, `loadSymbolOptionChain`,
 *              `prefetchSymbolOptionChain`, `getCachedOptionChainBundle`,
 *              `getOptionExecutionDeskView`, `getCachedMarketAnalytics`,
 *              `getCachedExpiryLadder`, `getCachedMarketMinutes`,
 *              `getOptionChainServiceSnapshot`, `subscribeOptionChainService`,
 *              `subscribeOptionChainSymbol`, `invalidateOptionChainService`.
 *   - State:   Lazy singleton `optionChainService` holding bounded LRU bundles,
 *              analytics/ladders/minutes caches, singleflight map, monotonic
 *              watermark, cooldown timestamp, and subscriber sets (zero network
 *              activity until an explicit load call).
 *
 * Connected Modules:
 *   - Imports: `./API_CONFIG`, `./REQUEST_CACHE`, `./MARKET_TYPES`,
 *              `./UNIVERSE_STORE`, `./OPTIONS_ATM_API`, `./OPTION_CHAIN_TYPES`,
 *              `./OPTION_CHAIN_PARSER`, `./STRIKE_MATRIX_INDEXER`
 *   - Used by: `MARKET_STORE.ts`, `DATA_HUB_COORDINATOR.ts`,
 *              `STRATEGIES_LIB/`, `INTRADAY_BOOSTER/`, `AI_AGENTS/`,
 *              `CHART_PAGE/`, and `STEP 10 Market Tab Bridge` via `@/DATA_HUB`.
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
  cachedGetJson,
  invalidateCacheTag,
  isRequestCacheError,
  prefetchJson,
  symbolTag,
} from './REQUEST_CACHE';
import type { CacheDataSource, RequestCacheError } from './REQUEST_CACHE';
import { isPlainRecord } from './MARKET_TYPES';
import type { InstrumentCategoryFilter } from './MARKET_TYPES';
import {
  getUniverseInstrument,
  isUniverseIndex,
  resolveUniverseQuoteSymbol,
  subscribeUniverseRotation,
} from './UNIVERSE_STORE';
import {
  assessOptionLegLiquidity,
  computeOptionLegMetrics,
  fetchOptionChainPayload,
  getTodayIstDateKey,
  invalidateOptionChainCache,
  isOptionEligibleSymbol,
  isValidExpiryDate,
} from './OPTIONS_ATM_API';
import type { OptionLegLiquidityAssessment } from './OPTIONS_ATM_API';
import {
  isMarketMinuteBucket,
  isSchema1Series,
  isSeriesAnalytics,
} from './OPTION_CHAIN_TYPES';
import type {
  DecodedOptionLeg,
  DecodedOptionSeries,
  MarketAnalyticsApiResponse,
  MarketAvailabilityInfo,
  MarketLaddersApiResponse,
  MarketMinuteBucket,
  MarketMinutesApiResponse,
  MarketSingleAnalyticsApiResponse,
  MarketSingleLadderApiResponse,
  MarketSingleSymbolApiResponse,
  MarketSnapshotApiResponse,
  MarketSnapshotStatus,
  OptionSeriesKind,
  SeriesAnalytics,
  StrikeMatrixIndex,
} from './OPTION_CHAIN_TYPES';
import {
  decodeMarketSnapshot,
  decodeSchema1Series,
  decodeUpstoxChainRows,
} from './OPTION_CHAIN_PARSER';
import type { DecodedMarketSnapshotResult } from './OPTION_CHAIN_PARSER';
import {
  computeOiClusterNearSpot,
  computePinRiskProfile,
  getOrBuildStrikeMatrix,
  getTopOiChangeWalls,
  getTopOiWalls,
  resolveDefaultExecutionMode,
  selectExecutionLeg,
} from './STRIKE_MATRIX_INDEXER';
import type {
  OiClusterBandSummary,
  PinRiskProfile,
  RankedStrikeWall,
  StrikeExecutionMode,
} from './STRIKE_MATRIX_INDEXER';

/** Limits, TTLs, and cooldown constants synchronized with `server/ROUTES/MARKET.mjs`. */
export const OPTION_CHAIN_SERVICE_LIMITS = Object.freeze({
  MAX_SYMBOLS_PER_REQUEST: 100,
  MAX_STRIKES_WINDOW: 30,
  DEFAULT_MAX_BUNDLES: 80,
  DEFAULT_BUNDLE_TTL_MS: 20_000,
  DEFAULT_BUNDLE_SWR_MS: 60_000,
  SNAPSHOT_TTL_MS: 25_000,
  SNAPSHOT_SWR_MS: 90_000,
  SINGLE_TTL_MS: 20_000,
  SINGLE_SWR_MS: 60_000,
  ANALYTICS_TTL_MS: 20_000,
  ANALYTICS_SWR_MS: 60_000,
  LADDERS_TTL_MS: 60_000,
  LADDERS_SWR_MS: 5 * 60_000,
  MINUTES_TTL_MS: 15_000,
  MINUTES_SWR_MS: 45_000,
  REFRESH_COOLDOWN_MS: 30_000,
  DEFAULT_OI_CLUSTER_BAND_PCT: 2.0,
  DEFAULT_TOP_WALLS_LIMIT: 3,
} as const);

const MARKET_CACHE_TAG = 'market';
const MARKET_ANALYTICS_TAG = 'market-analytics';
const MARKET_LADDERS_TAG = 'market-ladders';
const MARKET_MINUTES_TAG = 'market-minutes';

const EMPTY_STRING_ARRAY: readonly string[] = Object.freeze([]);
const EMPTY_MINUTES: readonly MarketMinuteBucket[] = Object.freeze([]);

export type OptionChainBundleSource =
  | 'market-snapshot'
  | 'market-single'
  | 'upstox-chain';

export interface OptionExecutionLegView {
  readonly mode: StrikeExecutionMode;
  readonly strike: number;
  readonly side: 'CE' | 'PE';
  readonly leg: DecodedOptionLeg;
  readonly liquidity: OptionLegLiquidityAssessment;
}

/**
 * Institutional execution strike summary enforcing the platform convention:
 *   - Indices (`NIFTY`, `BANKNIFTY`, `FINNIFTY`, `MIDCPNIFTY`, `SENSEX`) -> `1-itm`
 *   - F&O Equities -> `atm`
 * Never fabricates missing legs or liquidity grades.
 */
export interface OptionExecutionDeskView {
  readonly symbol: string;
  readonly kind: OptionSeriesKind;
  readonly expiry: string;
  readonly spot: number;
  readonly atm: number;
  readonly mode: StrikeExecutionMode;
  readonly call: OptionExecutionLegView | null;
  readonly put: OptionExecutionLegView | null;
  readonly atmCall: OptionExecutionLegView | null;
  readonly atmPut: OptionExecutionLegView | null;
  readonly bothExecutable: boolean;
}

/**
 * Complete, immutable option-chain desk bundle cached per `(symbol, expiry, mode)`.
 * Combines decoded chain, O(1)/O(log K) columnar matrix, `1-ITM`/`ATM` execution
 * view, ranked OI/buildup walls, local OI cluster, and pin-risk expected range.
 */
export interface OptionChainDeskBundle {
  readonly cacheKey: string;
  readonly symbol: string;
  readonly expiry: string;
  readonly isNearestExpiry: boolean;
  readonly source: OptionChainBundleSource;
  readonly hasFullGreeks: boolean;
  readonly dataTimestamp: number;
  readonly fetchedAt: number;
  readonly isStale: boolean;
  readonly series: DecodedOptionSeries;
  readonly matrix: StrikeMatrixIndex;
  readonly analytics: SeriesAnalytics | null;
  readonly execution: OptionExecutionDeskView;
  readonly topCallWalls: readonly RankedStrikeWall[];
  readonly topPutWalls: readonly RankedStrikeWall[];
  readonly topCallBuildup: readonly RankedStrikeWall[];
  readonly topPutBuildup: readonly RankedStrikeWall[];
  readonly oiCluster: OiClusterBandSummary;
  readonly pinRisk: PinRiskProfile;
}

export interface OptionChainServiceSnapshot {
  readonly version: number;
  readonly sessionDate: string | null;
  readonly lastSnapshotTimestamp: number | null;
  readonly lastSyncedAt: number | null;
  readonly snapshotStatus: MarketSnapshotStatus | null;
  readonly missingCount: number;
  readonly cachedBundleCount: number;
  readonly analyticsCount: number;
  readonly laddersCount: number;
  readonly minutesCount: number;
  readonly inFlightCount: number;
  readonly refreshCooldownUntil: number;
  readonly lastError: MarketAvailabilityInfo | null;
}

export interface OptionChainServiceOptions {
  readonly maxBundles?: number;
  readonly bundleTtlMs?: number;
  readonly bundleSwrMs?: number;
  readonly refreshCooldownMs?: number;
  readonly autoSyncUniverse?: boolean;
  readonly now?: () => number;
}

export interface MarketSnapshotFetchOptions {
  readonly compact?: boolean;
  /** Optional ATM-centered unique-strike window (`1..30` each side). */
  readonly strikes?: number | null;
  readonly includeAnalytics?: boolean;
  readonly includeMinutes?: boolean;
  readonly includeLadders?: boolean;
  readonly symbols?: readonly string[] | null;
  readonly category?: Exclude<InstrumentCategoryFilter, 'all'> | null;
  readonly includeIdle?: boolean;
  /** Requests server `?refresh=1` (subject to 30s server cooldown). */
  readonly forceRefresh?: boolean;
  readonly ttlMs?: number;
  readonly staleWhileRevalidateMs?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal | null;
}

export interface SingleMarketFetchOptions {
  readonly compact?: boolean;
  /** Optional ATM-centered unique-strike window (`1..30` each side). */
  readonly strikes?: number | null;
  /** Backend defaults to `true` on `/api/market/:symbol`; pass `false` for `?analytics=0`. */
  readonly includeAnalytics?: boolean;
  /** Backend defaults to `false` on `/api/market/:symbol`; pass `true` for `?minutes=1`. */
  readonly includeMinutes?: boolean;
  readonly includeIdle?: boolean;
  readonly forceRefresh?: boolean;
  readonly ttlMs?: number;
  readonly staleWhileRevalidateMs?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal | null;
}

export interface MarketSubRouteFetchOptions {
  readonly symbols?: readonly string[] | null;
  readonly category?: Exclude<InstrumentCategoryFilter, 'all'> | null;
  readonly forceRefresh?: boolean;
  readonly ttlMs?: number;
  readonly staleWhileRevalidateMs?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal | null;
}

export interface SymbolChainQueryOptions {
  /** Optional target expiry (`YYYY-MM-DD`); omit for nearest active expiry. */
  readonly expiry?: string | null;
  /** Require full exchange Greeks (`gamma`, `theta`, `vega`, `pop`) via `/api/options/chain/:symbol`. */
  readonly requireFullGreeks?: boolean;
  /** Optional ATM-centered strikes window (`1..30`) when fetching `/api/market/:symbol`. */
  readonly strikes?: number | null;
  readonly compact?: boolean;
  /** Fall back to `/api/options/chain/:symbol` if `/api/market/:symbol` returns 404/503 (default: `true`). */
  readonly fallbackToUpstoxChain?: boolean;
  readonly forceRefresh?: boolean;
  readonly signal?: AbortSignal | null;
  readonly timeoutMs?: number;
}

export interface NormalizedMarketSnapshot extends DecodedMarketSnapshotResult {
  readonly fromCache: boolean;
  readonly stale: boolean;
  readonly notModified: boolean;
  readonly refreshThrottled: boolean;
  readonly source: CacheDataSource;
  readonly statusCode: number;
  readonly fetchedAt: number;
  readonly serverMeta: ServerResponseMeta;
}

export interface NormalizedSingleMarketResult {
  readonly schema: 1;
  readonly timestamp: number;
  readonly date: string;
  readonly symbol: string;
  readonly requestedSymbol: string;
  readonly compact: boolean;
  readonly strikesWindow: number | null;
  readonly series: DecodedOptionSeries;
  readonly analytics: SeriesAnalytics | null;
  readonly expiries: readonly string[];
  readonly minutes: readonly MarketMinuteBucket[];
  readonly fromCache: boolean;
  readonly stale: boolean;
  readonly notModified: boolean;
  readonly refreshThrottled: boolean;
  readonly source: CacheDataSource;
  readonly statusCode: number;
  readonly fetchedAt: number;
  readonly serverMeta: ServerResponseMeta;
}

export interface NormalizedMarketAnalyticsResult {
  readonly schema: 1;
  readonly timestamp: number;
  readonly date: string;
  readonly count: number;
  readonly analytics: Readonly<Record<string, SeriesAnalytics>>;
  readonly missing: readonly string[];
  readonly unknown: readonly string[];
  readonly truncated: boolean;
  readonly droppedInvalid: number;
  readonly fromCache: boolean;
  readonly stale: boolean;
  readonly notModified: boolean;
  readonly source: CacheDataSource;
  readonly statusCode: number;
  readonly fetchedAt: number;
  readonly serverMeta: ServerResponseMeta;
}

export interface NormalizedMarketLaddersResult {
  readonly schema: 1;
  readonly timestamp: number;
  readonly date: string;
  readonly count: number;
  readonly ladders: Readonly<Record<string, readonly string[]>>;
  readonly missing: readonly string[];
  readonly unknown: readonly string[];
  readonly truncated: boolean;
  readonly fromCache: boolean;
  readonly stale: boolean;
  readonly notModified: boolean;
  readonly source: CacheDataSource;
  readonly statusCode: number;
  readonly fetchedAt: number;
  readonly serverMeta: ServerResponseMeta;
}

export interface NormalizedMarketMinutesResult {
  readonly schema: 1;
  readonly timestamp: number;
  readonly date: string;
  readonly count: number;
  readonly minutes: readonly MarketMinuteBucket[];
  readonly droppedInvalid: number;
  readonly fromCache: boolean;
  readonly stale: boolean;
  readonly notModified: boolean;
  readonly source: CacheDataSource;
  readonly statusCode: number;
  readonly fetchedAt: number;
  readonly serverMeta: ServerResponseMeta;
}

export interface OptionChainServiceInstance {
  getSnapshot: () => Readonly<OptionChainServiceSnapshot>;
  subscribe: (listener: () => void) => () => void;
  subscribeSymbol: (symbol: string, listener: () => void) => () => void;
  loadMarketSnapshot: (
    options?: MarketSnapshotFetchOptions
  ) => Promise<NormalizedMarketSnapshot>;
  loadSymbolChain: (
    symbol: string,
    options?: SymbolChainQueryOptions
  ) => Promise<OptionChainDeskBundle>;
  prefetchSymbolChain: (
    symbol: string,
    options?: SymbolChainQueryOptions
  ) => Promise<OptionChainDeskBundle | null>;
  getCachedBundle: (
    symbol: string,
    expiry?: string | null
  ) => OptionChainDeskBundle | null;
  getExecutionDeskView: (
    symbol: string,
    expiry?: string | null,
    overrideMode?: StrikeExecutionMode
  ) => OptionExecutionDeskView | null;
  getAnalytics: (symbol: string) => SeriesAnalytics | null;
  getAllAnalytics: () => Readonly<Record<string, SeriesAnalytics>>;
  getExpiries: (symbol: string) => readonly string[];
  getMinutes: () => readonly MarketMinuteBucket[];
  getRefreshCooldownRemainingMs: () => number;
  invalidateSymbol: (symbol: string) => number;
  invalidateAll: () => void;
  destroy: () => void;
}

/**
 * Classifies `/api/market*` and `/api/options/chain*` HTTP/network errors into
 * a typed `MarketAvailabilityInfo` descriptor covering every backend error code.
 */
export function classifyMarketError(error: unknown): MarketAvailabilityInfo {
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

    if (serverCode === 'UPSTOX_CIRCUIT_OPEN') {
      return {
        state: 'circuit-open',
        retryable: true,
        retryAfterMs: error.retryAfterMs ?? 5_000,
        status: error.status,
        serverCode,
        message: error.message,
      };
    }

    if (serverCode === 'UPSTOX_RATE_LIMITED' || error.status === 429) {
      return {
        state: 'rate-limited',
        retryable: true,
        retryAfterMs: error.retryAfterMs ?? 5_000,
        status: error.status,
        serverCode: serverCode ?? 'UPSTOX_RATE_LIMITED',
        message: error.message,
      };
    }

    if (serverCode === 'SERVER_SHUTTING_DOWN') {
      return {
        state: 'shutting-down',
        retryable: true,
        retryAfterMs: error.retryAfterMs ?? 5_000,
        status: error.status,
        serverCode,
        message: error.message,
      };
    }

    if (
      serverCode === 'SERIES_NOT_FOUND' ||
      serverCode === 'ANALYTICS_NOT_FOUND' ||
      serverCode === 'LADDERS_NOT_FOUND' ||
      serverCode === 'UNKNOWN_SYMBOL' ||
      error.status === 404
    ) {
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
      serverCode === 'INVALID_STRIKES' ||
      serverCode === 'INVALID_CATEGORY' ||
      serverCode === 'NO_VALID_SYMBOLS' ||
      serverCode === 'INVALID_EXPIRY' ||
      serverCode === 'EXPIRED_DATE' ||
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
      serverCode === 'MARKET_UNAVAILABLE' ||
      serverCode === 'MARKET_INVALID_SNAPSHOT' ||
      serverCode === 'OPTION_CHAIN_UNAVAILABLE' ||
      error.status === 503
    ) {
      return {
        state: 'warming',
        retryable: true,
        retryAfterMs: error.retryAfterMs ?? 5_000,
        status: error.status,
        serverCode: serverCode ?? 'MARKET_UNAVAILABLE',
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
        : 'Unknown option-chain service error.',
  };
}

function buildExecutionLegView(
  leg: DecodedOptionLeg | null,
  mode: StrikeExecutionMode
): OptionExecutionLegView | null {
  if (!leg) {
    return null;
  }
  const metrics = computeOptionLegMetrics(leg.ltp, leg.bid, leg.ask, leg.oi);
  const liquidity = assessOptionLegLiquidity(metrics);
  return Object.freeze({
    mode,
    strike: leg.strike,
    side: leg.side,
    leg,
    liquidity,
  });
}

/**
 * Compiles the directional execution strike view (`1-itm` default for Indices,
 * `atm` default for F&O Stocks) alongside real ATM legs and bid-ask liquidity
 * grades without fabricating missing quotes or books.
 */
export function buildOptionExecutionDeskView(
  series: DecodedOptionSeries,
  matrix: StrikeMatrixIndex = getOrBuildStrikeMatrix(series),
  overrideMode?: StrikeExecutionMode
): OptionExecutionDeskView {
  const mode = overrideMode ?? resolveDefaultExecutionMode(series.kind);

  const call = buildExecutionLegView(
    selectExecutionLeg(matrix, 'CE', mode),
    mode
  );
  const put = buildExecutionLegView(
    selectExecutionLeg(matrix, 'PE', mode),
    mode
  );

  const atmCall =
    mode === 'atm'
      ? call
      : buildExecutionLegView(selectExecutionLeg(matrix, 'CE', 'atm'), 'atm');
  const atmPut =
    mode === 'atm'
      ? put
      : buildExecutionLegView(selectExecutionLeg(matrix, 'PE', 'atm'), 'atm');

  const bothExecutable = Boolean(
    call?.liquidity.executable && put?.liquidity.executable
  );

  return Object.freeze({
    symbol: series.symbol,
    kind: series.kind,
    expiry: series.expiry,
    spot: series.spot,
    atm: series.atm,
    mode,
    call,
    put,
    atmCall,
    atmPut,
    bothExecutable,
  });
}

/**
 * Compiles one complete immutable `OptionChainDeskBundle` from any decoded
 * option-chain series (Schema-1 or raw Upstox v2) using WeakMap-cached matrix
 * indexing, OI walls, local spot-band OI cluster, and pin-risk profiling.
 */
export function buildOptionChainDeskBundle(
  series: DecodedOptionSeries,
  meta: {
    readonly cacheKey: string;
    readonly source: OptionChainBundleSource;
    readonly isNearestExpiry: boolean;
    readonly fetchedAt: number;
    readonly isStale?: boolean;
    readonly analytics?: SeriesAnalytics | null;
  }
): OptionChainDeskBundle {
  const matrix = getOrBuildStrikeMatrix(series);
  const analytics = meta.analytics ?? series.analytics ?? null;
  const hasFullGreeks = series.rows.some(
    (row) =>
      (row.call?.gamma !== null && row.call?.gamma !== undefined) ||
      (row.put?.gamma !== null && row.put?.gamma !== undefined)
  );

  const execution = buildOptionExecutionDeskView(series, matrix);
  const topCallWalls = getTopOiWalls(
    matrix,
    'CE',
    OPTION_CHAIN_SERVICE_LIMITS.DEFAULT_TOP_WALLS_LIMIT
  );
  const topPutWalls = getTopOiWalls(
    matrix,
    'PE',
    OPTION_CHAIN_SERVICE_LIMITS.DEFAULT_TOP_WALLS_LIMIT
  );
  const topCallBuildup = getTopOiChangeWalls(matrix, 'CE', {
    direction: 'buildup',
    limit: OPTION_CHAIN_SERVICE_LIMITS.DEFAULT_TOP_WALLS_LIMIT,
  });
  const topPutBuildup = getTopOiChangeWalls(matrix, 'PE', {
    direction: 'buildup',
    limit: OPTION_CHAIN_SERVICE_LIMITS.DEFAULT_TOP_WALLS_LIMIT,
  });
  const oiCluster = computeOiClusterNearSpot(
    matrix,
    OPTION_CHAIN_SERVICE_LIMITS.DEFAULT_OI_CLUSTER_BAND_PCT
  );
  const pinRisk = computePinRiskProfile(matrix, analytics);

  return Object.freeze({
    cacheKey: meta.cacheKey,
    symbol: series.symbol,
    expiry: series.expiry,
    isNearestExpiry: meta.isNearestExpiry,
    source: meta.source,
    hasFullGreeks,
    dataTimestamp: series.timestamp,
    fetchedAt: meta.fetchedAt,
    isStale: Boolean(meta.isStale),
    series,
    matrix,
    analytics,
    execution,
    topCallWalls,
    topPutWalls,
    topCallBuildup,
    topPutBuildup,
    oiCluster,
    pinRisk,
  });
}
function normalizeStrikesParam(strikes: number | null | undefined): number | null {
  if (strikes === null || strikes === undefined) {
    return null;
  }
  if (
    typeof strikes !== 'number' ||
    !Number.isInteger(strikes) ||
    strikes < 1 ||
    strikes > OPTION_CHAIN_SERVICE_LIMITS.MAX_STRIKES_WINDOW
  ) {
    throw new RangeError(
      `Invalid "strikes" window "${String(strikes)}" (expected integer 1..${OPTION_CHAIN_SERVICE_LIMITS.MAX_STRIKES_WINDOW}).`
    );
  }
  return strikes;
}

function normalizeMarketSymbolsQuery(
  rawSymbols: readonly string[] | null | undefined
): string | null {
  if (!rawSymbols || rawSymbols.length === 0) {
    return null;
  }

  const unique = new Set<string>();
  for (const raw of rawSymbols) {
    const token = typeof raw === 'string' ? raw.trim() : '';
    if (!token) {
      continue;
    }
    const resolved =
      resolveUniverseQuoteSymbol(token) ?? token.toUpperCase();
    if (resolved) {
      unique.add(resolved);
    }
  }

  if (unique.size === 0) {
    return null;
  }

  const sorted = [...unique]
    .sort((a, b) => a.localeCompare(b))
    .slice(0, OPTION_CHAIN_SERVICE_LIMITS.MAX_SYMBOLS_PER_REQUEST);

  // Enforce safe URL length proactively to prevent 414 URI_TOO_LONG.
  const kept: string[] = [];
  let charBudget = API_LIMITS.SAFE_BATCH_URL_LENGTH - 96;
  for (const sym of sorted) {
    const cost = encodeURIComponent(sym).length + (kept.length > 0 ? 3 : 0);
    if (kept.length > 0 && cost > charBudget) {
      break;
    }
    kept.push(sym);
    charBudget -= cost;
  }

  return kept.length > 0 ? kept.join(',') : null;
}

function resolveCanonicalMarketSymbol(rawSymbol: string): string {
  const trimmed = typeof rawSymbol === 'string' ? rawSymbol.trim() : '';
  const canonical = resolveUniverseQuoteSymbol(trimmed) ?? trimmed.toUpperCase();
  if (!canonical) {
    throw new TypeError('A non-empty optionable spot symbol is required.');
  }
  return canonical;
}

/**
 * Fetches and decodes a full or filtered Schema-1 snapshot from
 * `GET /api/market` with weak ETag `304`, SWR caching, optional `?compact=1`,
 * `?strikes=1..30`, `?symbols=`, `?category=`, and server cooldown tracking.
 */
export async function fetchMarketSnapshot(
  options?: MarketSnapshotFetchOptions
): Promise<NormalizedMarketSnapshot> {
  const strikes = normalizeStrikesParam(options?.strikes);
  const symbolsParam = normalizeMarketSymbolsQuery(options?.symbols);

  const query: Record<string, string | number | undefined> = {};
  if (options?.compact) {
    query.compact = 1;
  }
  if (strikes !== null) {
    query.strikes = strikes;
  }
  if (options?.includeAnalytics === false) {
    query.analytics = 0;
  }
  if (options?.includeMinutes === false) {
    query.minutes = 0;
  }
  if (options?.includeLadders === false) {
    query.ladders = 0;
  }
  if (symbolsParam) {
    query.symbols = symbolsParam;
  } else if (options?.category) {
    query.category = options.category;
  }
  if (options?.forceRefresh) {
    query.refresh = 1;
  }

  const tags: string[] = [MARKET_CACHE_TAG, CACHE_TAGS.OPTIONS_CHAIN];
  if (options?.includeAnalytics !== false) {
    tags.push(MARKET_ANALYTICS_TAG);
  }
  if (options?.includeLadders !== false) {
    tags.push(MARKET_LADDERS_TAG);
  }
  if (options?.includeMinutes !== false) {
    tags.push(MARKET_MINUTES_TAG);
  }

  const res = await cachedGetJson<MarketSnapshotApiResponse>(
    API_ENDPOINTS.MARKET,
    {
      query: Object.keys(query).length > 0 ? (query as ApiQueryParams) : undefined,
      ttlMs: options?.ttlMs ?? OPTION_CHAIN_SERVICE_LIMITS.SNAPSHOT_TTL_MS,
      staleWhileRevalidateMs:
        options?.staleWhileRevalidateMs ??
        OPTION_CHAIN_SERVICE_LIMITS.SNAPSHOT_SWR_MS,
      timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.OPTIONS_CHAIN,
      forceRefresh: options?.forceRefresh,
      signal: options?.signal,
      tags,
    }
  );

  const decoded = decodeMarketSnapshot(res.data, {
    includeIdle: options?.includeIdle,
  });

  if (!decoded) {
    throw new Error(
      `Invalid Schema-1 market snapshot returned by ${buildApiUrl(API_ENDPOINTS.MARKET)}.`
    );
  }

  return {
    ...decoded,
    fromCache: res.fromCache,
    stale: res.stale,
    notModified: res.notModified,
    refreshThrottled: res.serverMeta.refreshThrottled,
    source: res.source,
    statusCode: res.status,
    fetchedAt: res.fetchedAt,
    serverMeta: res.serverMeta,
  };
}

/**
 * Fetches and decodes one underlying's Schema-1 slice from
 * `GET /api/market/:symbol` (O(1) server lookup; `analytics` defaults to
 * `true`, `minutes` defaults to `false`).
 */
export async function fetchSingleMarketSeries(
  rawSymbol: string,
  options?: SingleMarketFetchOptions
): Promise<NormalizedSingleMarketResult> {
  const canonical = resolveCanonicalMarketSymbol(rawSymbol);
  const strikes = normalizeStrikesParam(options?.strikes);

  const query: Record<string, string | number | undefined> = {};
  if (options?.compact) {
    query.compact = 1;
  }
  if (strikes !== null) {
    query.strikes = strikes;
  }
  if (options?.includeAnalytics === false) {
    query.analytics = 0;
  }
  if (options?.includeMinutes === true) {
    query.minutes = 1;
  }
  if (options?.forceRefresh) {
    query.refresh = 1;
  }

  const endpoint = `${API_ENDPOINTS.MARKET}/${encodeURIComponent(canonical)}`;
  const res = await cachedGetJson<MarketSingleSymbolApiResponse>(endpoint, {
    query: Object.keys(query).length > 0 ? (query as ApiQueryParams) : undefined,
    ttlMs: options?.ttlMs ?? OPTION_CHAIN_SERVICE_LIMITS.SINGLE_TTL_MS,
    staleWhileRevalidateMs:
      options?.staleWhileRevalidateMs ??
      OPTION_CHAIN_SERVICE_LIMITS.SINGLE_SWR_MS,
    timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.OPTIONS_CHAIN,
    forceRefresh: options?.forceRefresh,
    signal: options?.signal,
    tags: [MARKET_CACHE_TAG, CACHE_TAGS.OPTIONS_CHAIN, symbolTag(canonical)],
  });

  const payload = res.data;
  if (!isPlainRecord(payload) || !isSchema1Series(payload.series)) {
    throw new Error(
      `Invalid single-symbol Schema-1 payload returned by ${buildApiUrl(endpoint)}.`
    );
  }

  const analytics =
    isSeriesAnalytics(payload.analytics) ? payload.analytics : null;
  const expiries = Array.isArray(payload.expiries)
    ? [...new Set(payload.expiries.filter(isValidExpiryDate))].sort((a, b) =>
        a.localeCompare(b)
      )
    : [];

  const minutes: MarketMinuteBucket[] = Array.isArray(payload.minutes)
    ? payload.minutes
        .filter(isMarketMinuteBucket)
        .map((m) => Object.freeze([m[0], Math.round(m[1])] as const))
    : [];

  const decodedSeries = decodeSchema1Series(payload.series, {
    includeIdle: options?.includeIdle,
    analytics,
    expiries,
    todayIst: isValidExpiryDate(payload.date) ? payload.date : undefined,
    compact: Boolean(payload.compact),
  });

  if (!decodedSeries) {
    throw new Error(
      `Unable to decode Schema-1 series for ${canonical} from ${buildApiUrl(endpoint)}.`
    );
  }

  return {
    schema: 1,
    timestamp:
      typeof payload.t === 'number' && Number.isFinite(payload.t)
        ? Math.round(payload.t)
        : decodedSeries.timestamp,
    date: isValidExpiryDate(payload.date)
      ? payload.date
      : getTodayIstDateKey(res.fetchedAt),
    symbol: decodedSeries.symbol,
    requestedSymbol: rawSymbol.trim() || canonical,
    compact: Boolean(payload.compact),
    strikesWindow:
      typeof payload.strikes === 'number' && Number.isInteger(payload.strikes)
        ? payload.strikes
        : strikes,
    series: decodedSeries,
    analytics,
    expiries: Object.freeze(expiries),
    minutes: Object.freeze(minutes),
    fromCache: res.fromCache,
    stale: res.stale,
    notModified: res.notModified,
    refreshThrottled: res.serverMeta.refreshThrottled,
    source: res.source,
    statusCode: res.status,
    fetchedAt: res.fetchedAt,
    serverMeta: res.serverMeta,
  };
}

/**
 * Fetches server-side Flow Engine institutional analytics (GEX, Zero-Gamma Flip,
 * OI Walls, Max Pain, PCR, ATM Drift) from `GET /api/market/analytics`.
 */
export async function fetchMarketAnalytics(
  options?: MarketSubRouteFetchOptions
): Promise<NormalizedMarketAnalyticsResult> {
  const symbolsParam = normalizeMarketSymbolsQuery(options?.symbols);
  const query: Record<string, string | number | undefined> = {};
  if (symbolsParam) {
    query.symbols = symbolsParam;
  } else if (options?.category) {
    query.category = options.category;
  }
  if (options?.forceRefresh) {
    query.refresh = 1;
  }

  const endpoint = `${API_ENDPOINTS.MARKET}/analytics`;
  const res = await cachedGetJson<MarketAnalyticsApiResponse>(endpoint, {
    query: Object.keys(query).length > 0 ? (query as ApiQueryParams) : undefined,
    ttlMs: options?.ttlMs ?? OPTION_CHAIN_SERVICE_LIMITS.ANALYTICS_TTL_MS,
    staleWhileRevalidateMs:
      options?.staleWhileRevalidateMs ??
      OPTION_CHAIN_SERVICE_LIMITS.ANALYTICS_SWR_MS,
    timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.OPTIONS_CHAIN,
    forceRefresh: options?.forceRefresh,
    signal: options?.signal,
    tags: [MARKET_CACHE_TAG, MARKET_ANALYTICS_TAG],
  });

  const payload = res.data;
  const cleanMap: Record<string, SeriesAnalytics> = {};
  let droppedInvalid = 0;

  if (isPlainRecord(payload?.analytics)) {
    for (const [rawKey, rawVal] of Object.entries(payload.analytics)) {
      if (!isSeriesAnalytics(rawVal)) {
        droppedInvalid += 1;
        continue;
      }
      const sym = rawVal.symbol.trim().toUpperCase() || rawKey.trim().toUpperCase();
      if (sym) {
        cleanMap[sym] = rawVal;
      }
    }
  }

  return {
    schema: 1,
    timestamp:
      typeof payload?.t === 'number' && Number.isFinite(payload.t)
        ? Math.round(payload.t)
        : res.fetchedAt,
    date: isValidExpiryDate(payload?.date)
      ? payload.date
      : getTodayIstDateKey(res.fetchedAt),
    count: Object.keys(cleanMap).length,
    analytics: Object.freeze(cleanMap),
    missing: Array.isArray(payload?.missing) ? payload.missing : EMPTY_STRING_ARRAY,
    unknown: Array.isArray(payload?.unknown) ? payload.unknown : EMPTY_STRING_ARRAY,
    truncated: Boolean(payload?.truncated),
    droppedInvalid,
    fromCache: res.fromCache,
    stale: res.stale,
    notModified: res.notModified,
    source: res.source,
    statusCode: res.status,
    fetchedAt: res.fetchedAt,
    serverMeta: res.serverMeta,
  };
}

/**
 * Fetches O(1) single-symbol Flow Engine analytics from
 * `GET /api/market/analytics/:symbol`.
 */
export async function fetchSingleMarketAnalytics(
  rawSymbol: string,
  options?: Pick<
    MarketSubRouteFetchOptions,
    'forceRefresh' | 'ttlMs' | 'staleWhileRevalidateMs' | 'timeoutMs' | 'signal'
  >
): Promise<{
  readonly symbol: string;
  readonly date: string;
  readonly timestamp: number;
  readonly analytics: SeriesAnalytics;
  readonly fromCache: boolean;
  readonly fetchedAt: number;
}> {
  const canonical = resolveCanonicalMarketSymbol(rawSymbol);
  const endpoint = `${API_ENDPOINTS.MARKET}/analytics/${encodeURIComponent(canonical)}`;
  const res = await cachedGetJson<MarketSingleAnalyticsApiResponse>(endpoint, {
    query: options?.forceRefresh ? { refresh: 1 } : undefined,
    ttlMs: options?.ttlMs ?? OPTION_CHAIN_SERVICE_LIMITS.ANALYTICS_TTL_MS,
    staleWhileRevalidateMs:
      options?.staleWhileRevalidateMs ??
      OPTION_CHAIN_SERVICE_LIMITS.ANALYTICS_SWR_MS,
    timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.OPTIONS_CHAIN,
    forceRefresh: options?.forceRefresh,
    signal: options?.signal,
    tags: [MARKET_CACHE_TAG, MARKET_ANALYTICS_TAG, symbolTag(canonical)],
  });

  if (!isPlainRecord(res.data) || !isSeriesAnalytics(res.data.analytics)) {
    throw new Error(
      `Invalid single-symbol analytics payload returned by ${buildApiUrl(endpoint)}.`
    );
  }

  return {
    symbol: res.data.analytics.symbol.trim().toUpperCase() || canonical,
    date: isValidExpiryDate(res.data.date)
      ? res.data.date
      : getTodayIstDateKey(res.fetchedAt),
    timestamp:
      typeof res.data.t === 'number' && Number.isFinite(res.data.t)
        ? Math.round(res.data.t)
        : res.fetchedAt,
    analytics: res.data.analytics,
    fromCache: res.fromCache,
    fetchedAt: res.fetchedAt,
  };
}

/**
 * Fetches active expiry ladders across the tracked F&O universe from
 * `GET /api/market/ladders`.
 */
export async function fetchMarketLadders(
  options?: MarketSubRouteFetchOptions
): Promise<NormalizedMarketLaddersResult> {
  const symbolsParam = normalizeMarketSymbolsQuery(options?.symbols);
  const query: Record<string, string | number | undefined> = {};
  if (symbolsParam) {
    query.symbols = symbolsParam;
  } else if (options?.category) {
    query.category = options.category;
  }
  if (options?.forceRefresh) {
    query.refresh = 1;
  }

  const endpoint = `${API_ENDPOINTS.MARKET}/ladders`;
  const res = await cachedGetJson<MarketLaddersApiResponse>(endpoint, {
    query: Object.keys(query).length > 0 ? (query as ApiQueryParams) : undefined,
    ttlMs: options?.ttlMs ?? OPTION_CHAIN_SERVICE_LIMITS.LADDERS_TTL_MS,
    staleWhileRevalidateMs:
      options?.staleWhileRevalidateMs ??
      OPTION_CHAIN_SERVICE_LIMITS.LADDERS_SWR_MS,
    timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.OPTIONS_CHAIN,
    forceRefresh: options?.forceRefresh,
    signal: options?.signal,
    tags: [MARKET_CACHE_TAG, MARKET_LADDERS_TAG, CACHE_TAGS.OPTIONS_EXPIRIES],
  });

  const payload = res.data;
  const cleanLadders: Record<string, readonly string[]> = {};

  if (isPlainRecord(payload?.ladders)) {
    for (const [rawSym, rawList] of Object.entries(payload.ladders)) {
      const sym = rawSym.trim().toUpperCase();
      if (!sym || !Array.isArray(rawList)) {
        continue;
      }
      const expiries = [
        ...new Set(rawList.filter((e): e is string => isValidExpiryDate(e))),
      ].sort((a, b) => a.localeCompare(b));
      if (expiries.length > 0) {
        cleanLadders[sym] = Object.freeze(expiries);
      }
    }
  }

  return {
    schema: 1,
    timestamp:
      typeof payload?.t === 'number' && Number.isFinite(payload.t)
        ? Math.round(payload.t)
        : res.fetchedAt,
    date: isValidExpiryDate(payload?.date)
      ? payload.date
      : getTodayIstDateKey(res.fetchedAt),
    count: Object.keys(cleanLadders).length,
    ladders: Object.freeze(cleanLadders),
    missing: Array.isArray(payload?.missing) ? payload.missing : EMPTY_STRING_ARRAY,
    unknown: Array.isArray(payload?.unknown) ? payload.unknown : EMPTY_STRING_ARRAY,
    truncated: Boolean(payload?.truncated),
    fromCache: res.fromCache,
    stale: res.stale,
    notModified: res.notModified,
    source: res.source,
    statusCode: res.status,
    fetchedAt: res.fetchedAt,
    serverMeta: res.serverMeta,
  };
}

/**
 * Fetches one underlying's active expiry ladder from
 * `GET /api/market/ladders/:symbol`.
 */
export async function fetchSingleMarketLadders(
  rawSymbol: string,
  options?: Pick<
    MarketSubRouteFetchOptions,
    'forceRefresh' | 'ttlMs' | 'staleWhileRevalidateMs' | 'timeoutMs' | 'signal'
  >
): Promise<{
  readonly symbol: string;
  readonly date: string;
  readonly timestamp: number;
  readonly nearest: string | null;
  readonly expiries: readonly string[];
  readonly fromCache: boolean;
  readonly fetchedAt: number;
}> {
  const canonical = resolveCanonicalMarketSymbol(rawSymbol);
  const endpoint = `${API_ENDPOINTS.MARKET}/ladders/${encodeURIComponent(canonical)}`;
  const res = await cachedGetJson<MarketSingleLadderApiResponse>(endpoint, {
    query: options?.forceRefresh ? { refresh: 1 } : undefined,
    ttlMs: options?.ttlMs ?? OPTION_CHAIN_SERVICE_LIMITS.LADDERS_TTL_MS,
    staleWhileRevalidateMs:
      options?.staleWhileRevalidateMs ??
      OPTION_CHAIN_SERVICE_LIMITS.LADDERS_SWR_MS,
    timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.OPTIONS_CHAIN,
    forceRefresh: options?.forceRefresh,
    signal: options?.signal,
    tags: [
      MARKET_CACHE_TAG,
      MARKET_LADDERS_TAG,
      CACHE_TAGS.OPTIONS_EXPIRIES,
      symbolTag(canonical),
    ],
  });

  const expiries = Array.isArray(res.data?.expiries)
    ? [
        ...new Set(
          res.data.expiries.filter((e): e is string => isValidExpiryDate(e))
        ),
      ].sort((a, b) => a.localeCompare(b))
    : [];

  return {
    symbol: canonical,
    date: isValidExpiryDate(res.data?.date)
      ? res.data.date
      : getTodayIstDateKey(res.fetchedAt),
    timestamp:
      typeof res.data?.t === 'number' && Number.isFinite(res.data.t)
        ? Math.round(res.data.t)
        : res.fetchedAt,
    nearest: expiries[0] ?? null,
    expiries: Object.freeze(expiries),
    fromCache: res.fromCache,
    fetchedAt: res.fetchedAt,
  };
}

/**
 * Fetches intraday IST session minute buckets (`[HHMM, epochMs][]`) from
 * `GET /api/market/minutes`.
 */
export async function fetchMarketMinutes(
  options?: Pick<
    MarketSubRouteFetchOptions,
    'forceRefresh' | 'ttlMs' | 'staleWhileRevalidateMs' | 'timeoutMs' | 'signal'
  >
): Promise<NormalizedMarketMinutesResult> {
  const endpoint = `${API_ENDPOINTS.MARKET}/minutes`;
  const res = await cachedGetJson<MarketMinutesApiResponse>(endpoint, {
    query: options?.forceRefresh ? { refresh: 1 } : undefined,
    ttlMs: options?.ttlMs ?? OPTION_CHAIN_SERVICE_LIMITS.MINUTES_TTL_MS,
    staleWhileRevalidateMs:
      options?.staleWhileRevalidateMs ??
      OPTION_CHAIN_SERVICE_LIMITS.MINUTES_SWR_MS,
    timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.OPTIONS_CHAIN,
    forceRefresh: options?.forceRefresh,
    signal: options?.signal,
    tags: [MARKET_CACHE_TAG, MARKET_MINUTES_TAG],
  });

  const rawList = Array.isArray(res.data?.minutes) ? res.data.minutes : [];
  const minutes: MarketMinuteBucket[] = [];
  let droppedInvalid = 0;

  for (const item of rawList) {
    if (isMarketMinuteBucket(item)) {
      minutes.push(Object.freeze([item[0], Math.round(item[1])] as const));
    } else {
      droppedInvalid += 1;
    }
  }

  return {
    schema: 1,
    timestamp:
      typeof res.data?.t === 'number' && Number.isFinite(res.data.t)
        ? Math.round(res.data.t)
        : res.fetchedAt,
    date: isValidExpiryDate(res.data?.date)
      ? res.data.date
      : getTodayIstDateKey(res.fetchedAt),
    count: minutes.length,
    minutes: Object.freeze(minutes),
    droppedInvalid,
    fromCache: res.fromCache,
    stale: res.stale,
    notModified: res.notModified,
    source: res.source,
    statusCode: res.status,
    fetchedAt: res.fetchedAt,
    serverMeta: res.serverMeta,
  };
}
interface CachedBundleEntry {
  readonly bundle: OptionChainDeskBundle;
  readonly symbol: string;
  readonly expiry: string;
  readonly expiresAt: number;
  readonly staleUntil: number;
}

function makeBundleCacheKey(
  symbol: string,
  expiry: string,
  fullGreeks: boolean
): string {
  return `${symbol}::${expiry}::${fullGreeks ? 'full' : 's1'}`;
}

function resolveOptionSeriesKind(symbol: string): OptionSeriesKind {
  const inst = getUniverseInstrument(symbol);
  if (inst) {
    return inst.isIndex ? 'index' : 'stock';
  }
  return isUniverseIndex(symbol) ? 'index' : 'stock';
}

/**
 * Creates an isolated, reactive `OptionChainServiceInstance` combining:
 *   - Bounded O(1) LRU decoded bundle storage (`maxBundles = 80`)
 *   - Per-`(symbol, expiry, mode)` singleflight deduplication & SWR refresh
 *   - Monotonic IST `(date, t)` anti-rollback & midnight day-rollover purge
 *   - Automatic `UNIVERSE_STORE` structural rotation pruning
 *   - Seamless routing between `/api/market/:symbol` (Schema-1) and
 *     `/api/options/chain/:symbol` (non-nearest expiries & full exchange Greeks)
 */
export function createOptionChainService(
  options?: OptionChainServiceOptions
): OptionChainServiceInstance {
  const maxBundles = Math.max(
    10,
    Math.min(
      300,
      Math.floor(
        options?.maxBundles ?? OPTION_CHAIN_SERVICE_LIMITS.DEFAULT_MAX_BUNDLES
      )
    )
  );
  const bundleTtlMs = Math.max(
    2_000,
    Math.floor(
      options?.bundleTtlMs ?? OPTION_CHAIN_SERVICE_LIMITS.DEFAULT_BUNDLE_TTL_MS
    )
  );
  const bundleSwrMs = Math.max(
    0,
    Math.floor(
      options?.bundleSwrMs ?? OPTION_CHAIN_SERVICE_LIMITS.DEFAULT_BUNDLE_SWR_MS
    )
  );
  const refreshCooldownMs = Math.max(
    1_000,
    Math.floor(
      options?.refreshCooldownMs ??
        OPTION_CHAIN_SERVICE_LIMITS.REFRESH_COOLDOWN_MS
    )
  );
  const autoSyncUniverse = options?.autoSyncUniverse !== false;
  const now = options?.now ?? Date.now;

  /** Bounded O(1) LRU Map ordered oldest -> newest. */
  const bundleLru = new Map<string, CachedBundleEntry>();
  /** Fast per-symbol nearest expiry pointer (`symbol -> YYYY-MM-DD`). */
  const nearestExpiryBySymbol = new Map<string, string>();
  const analyticsBySymbol = new Map<string, SeriesAnalytics>();
  const laddersBySymbol = new Map<string, readonly string[]>();
  let cachedMinutes: readonly MarketMinuteBucket[] = EMPTY_MINUTES;

  const inFlightRequests = new Map<string, Promise<OptionChainDeskBundle>>();
  let inFlightSnapshot: Promise<NormalizedMarketSnapshot> | null = null;

  let version = 1;
  let sessionDate: string | null = null;
  let lastSnapshotTimestamp: number | null = null;
  let lastSyncedAt: number | null = null;
  let snapshotStatus: MarketSnapshotStatus | null = null;
  let missingCount = 0;
  let refreshCooldownUntil = 0;
  let lastError: MarketAvailabilityInfo | null = null;
  let destroyed = false;

  const globalListeners = new Set<() => void>();
  const symbolListeners = new Map<string, Set<() => void>>();

  let cachedServiceSnapshot: Readonly<OptionChainServiceSnapshot> =
    buildServiceSnapshot();

  function buildServiceSnapshot(): Readonly<OptionChainServiceSnapshot> {
    return Object.freeze({
      version,
      sessionDate,
      lastSnapshotTimestamp,
      lastSyncedAt,
      snapshotStatus,
      missingCount,
      cachedBundleCount: bundleLru.size,
      analyticsCount: analyticsBySymbol.size,
      laddersCount: laddersBySymbol.size,
      minutesCount: cachedMinutes.length,
      inFlightCount: inFlightRequests.size + (inFlightSnapshot ? 1 : 0),
      refreshCooldownUntil,
      lastError,
    });
  }

  function notifyListeners(touchedSymbols?: Iterable<string>): void {
    version += 1;
    cachedServiceSnapshot = buildServiceSnapshot();

    for (const listener of globalListeners) {
      try {
        listener();
      } catch {
        // Isolate subscriber errors.
      }
    }

    if (touchedSymbols) {
      const notified = new Set<string>();
      for (const sym of touchedSymbols) {
        if (notified.has(sym)) {
          continue;
        }
        notified.add(sym);
        const set = symbolListeners.get(sym);
        if (!set) {
          continue;
        }
        for (const listener of set) {
          try {
            listener();
          } catch {
            // Isolate symbol subscriber errors.
          }
        }
      }
    }
  }

  function purgeAllInternalState(nextSessionDate: string | null): void {
    bundleLru.clear();
    nearestExpiryBySymbol.clear();
    analyticsBySymbol.clear();
    laddersBySymbol.clear();
    cachedMinutes = EMPTY_MINUTES;
    sessionDate = nextSessionDate;
    lastSnapshotTimestamp = null;
    snapshotStatus = null;
    missingCount = 0;
  }

  /**
   * Automatically clears previous IST trading-day chains when calendar date rolls over.
   */
  function ensureSessionDay(incomingDate?: string | null): void {
    const activeDate =
      incomingDate && isValidExpiryDate(incomingDate)
        ? incomingDate
        : getTodayIstDateKey(now());

    if (sessionDate === null) {
      sessionDate = activeDate;
      return;
    }

    if (activeDate > sessionDate) {
      purgeAllInternalState(activeDate);
    }
  }

  function getLruEntry(cacheKey: string): CachedBundleEntry | null {
    const entry = bundleLru.get(cacheKey);
    if (!entry) {
      return null;
    }
    // Promote on read (O(1) Map LRU).
    bundleLru.delete(cacheKey);
    bundleLru.set(cacheKey, entry);
    return entry;
  }

  function putLruBundle(bundle: OptionChainDeskBundle): void {
    const ts = now();
    const entry: CachedBundleEntry = {
      bundle,
      symbol: bundle.symbol,
      expiry: bundle.expiry,
      expiresAt: ts + bundleTtlMs,
      staleUntil: ts + bundleTtlMs + bundleSwrMs,
    };

    if (bundleLru.has(bundle.cacheKey)) {
      bundleLru.delete(bundle.cacheKey);
    } else {
      while (bundleLru.size >= maxBundles) {
        const oldestKey = bundleLru.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        bundleLru.delete(oldestKey);
      }
    }

    bundleLru.set(bundle.cacheKey, entry);

    if (bundle.isNearestExpiry) {
      nearestExpiryBySymbol.set(bundle.symbol, bundle.expiry);
    }
    if (bundle.analytics) {
      analyticsBySymbol.set(bundle.symbol, bundle.analytics);
    }
    if (bundle.series.expiries.length > 0) {
      laddersBySymbol.set(bundle.symbol, bundle.series.expiries);
      const firstExp = bundle.series.expiries[0];
      if (firstExp) {
        nearestExpiryBySymbol.set(bundle.symbol, firstExp);
      }
    }
  }

  function deleteSymbolEntries(canonical: string): number {
    let removed = 0;
    for (const [key, entry] of bundleLru.entries()) {
      if (entry.symbol === canonical) {
        bundleLru.delete(key);
        removed += 1;
      }
    }
    nearestExpiryBySymbol.delete(canonical);
    analyticsBySymbol.delete(canonical);
    laddersBySymbol.delete(canonical);
    return removed;
  }

  const unsubscribeUniverse = autoSyncUniverse
    ? subscribeUniverseRotation((evt) => {
        if (destroyed || !evt.structural) {
          return;
        }
        const touched: string[] = [];
        for (const sym of evt.diff.removed) {
          if (deleteSymbolEntries(sym) > 0) {
            touched.push(sym);
          }
        }
        for (const sym of evt.diff.keyChanged) {
          if (deleteSymbolEntries(sym) > 0) {
            touched.push(sym);
          }
        }
        if (touched.length > 0) {
          notifyListeners(touched);
        }
      })
    : null;

  function recordCooldown(throttledOrForced: boolean): void {
    if (throttledOrForced) {
      refreshCooldownUntil = Math.max(
        refreshCooldownUntil,
        now() + refreshCooldownMs
      );
    }
  }

  function getRefreshCooldownRemainingMs(): number {
    return Math.max(0, refreshCooldownUntil - now());
  }

  /**
   * Loads `/api/market` snapshot, applies monotonic IST `(date, t)` anti-rollback
   * verification, populates analytics/ladders/minutes & decoded LRU bundles in
   * one pass, and notifies subscribed components cleanly.
   */
  async function loadMarketSnapshot(
    fetchOpts?: MarketSnapshotFetchOptions
  ): Promise<NormalizedMarketSnapshot> {
    if (destroyed) {
      throw new Error('OptionChainService has been destroyed.');
    }

    const isDefaultFullLoad =
      !fetchOpts?.symbols &&
      !fetchOpts?.category &&
      !fetchOpts?.forceRefresh &&
      !fetchOpts?.signal;

    if (isDefaultFullLoad && inFlightSnapshot) {
      return inFlightSnapshot;
    }

    const effectiveForce =
      Boolean(fetchOpts?.forceRefresh) && getRefreshCooldownRemainingMs() === 0;

    const run = (async (): Promise<NormalizedMarketSnapshot> => {
      try {
        const result = await fetchMarketSnapshot({
          ...fetchOpts,
          forceRefresh: effectiveForce,
        });

        if (destroyed) {
          return result;
        }

        recordCooldown(effectiveForce || result.refreshThrottled);
        const prevSessionDate = sessionDate;
        ensureSessionDay(result.date);

        // Monotonic anti-rollback guard on full-universe and cross-day snapshots.
        const isStaleDay =
          prevSessionDate !== null && result.date < prevSessionDate;
        const isStaleFull =
          isStaleDay ||
          (!fetchOpts?.symbols &&
            !fetchOpts?.category &&
            sessionDate === result.date &&
            lastSnapshotTimestamp !== null &&
            result.timestamp < lastSnapshotTimestamp);

        if (!isStaleFull) {
          if (!fetchOpts?.symbols && !fetchOpts?.category) {
            lastSnapshotTimestamp = result.timestamp;
            snapshotStatus = result.status;
            missingCount = result.missingCount;
          }

          lastSyncedAt = result.fetchedAt;
          lastError = null;

          const touched = new Set<string>();

          for (const [sym, an] of result.analyticsBySymbol.entries()) {
            analyticsBySymbol.set(sym, an);
            touched.add(sym);
          }

          for (const [sym, ladder] of result.laddersBySymbol.entries()) {
            laddersBySymbol.set(sym, ladder);
            const firstExp = ladder[0];
            if (firstExp) {
              nearestExpiryBySymbol.set(sym, firstExp);
            }
            touched.add(sym);
          }

          if (result.minutes.length > 0) {
            cachedMinutes = result.minutes;
          }

          // Prioritize index chains so LRU eviction always keeps benchmark indices warm.
          const orderedSeries = [...result.series].sort((a, b) => {
            if (a.kind !== b.kind) {
              return a.kind === 'index' ? 1 : -1;
            }
            return a.symbol.localeCompare(b.symbol);
          });

          for (const decoded of orderedSeries) {
            const ladder = laddersBySymbol.get(decoded.symbol);
            const isNearest = !ladder || ladder[0] === decoded.expiry;
            const cacheKey = makeBundleCacheKey(
              decoded.symbol,
              decoded.expiry,
              false
            );
            const bundle = buildOptionChainDeskBundle(decoded, {
              cacheKey,
              source: 'market-snapshot',
              isNearestExpiry: isNearest,
              fetchedAt: result.fetchedAt,
              isStale: result.stale,
              analytics: result.analyticsBySymbol.get(decoded.symbol) ?? null,
            });
            putLruBundle(bundle);
            touched.add(decoded.symbol);
          }

          notifyListeners(touched);
        }

        return result;
      } catch (err) {
        if (!destroyed) {
          const isAbort = isRequestCacheError(err) && err.code === 'ABORTED';
          if (!isAbort) {
            lastError = classifyMarketError(err);
            notifyListeners();
          }
        }
        throw err;
      }
    })();

    if (isDefaultFullLoad) {
      const wrapped = run.finally(() => {
        if (inFlightSnapshot === wrapped) {
          inFlightSnapshot = null;
        }
      });
      inFlightSnapshot = wrapped;
      notifyListeners();
      return wrapped;
    }

    return run;
  }

  function findBestCachedEntry(
    canonical: string,
    requestedExpiry: string | null,
    requireFullGreeks: boolean
  ): CachedBundleEntry | null {
    ensureSessionDay();

    const targetExpiry =
      requestedExpiry ?? nearestExpiryBySymbol.get(canonical) ?? null;

    if (targetExpiry) {
      const fullKey = makeBundleCacheKey(canonical, targetExpiry, true);
      const fullEntry = getLruEntry(fullKey);
      if (requireFullGreeks) {
        return fullEntry;
      }
      const s1Key = makeBundleCacheKey(canonical, targetExpiry, false);
      const s1Entry = getLruEntry(s1Key);
      if (
        fullEntry &&
        (!s1Entry ||
          now() < fullEntry.expiresAt ||
          s1Entry.expiresAt <= fullEntry.expiresAt)
      ) {
        return fullEntry;
      }
      if (s1Entry) {
        return s1Entry;
      }
    }

    // Fallback scan for any nearest entry if expiry pointer wasn't initialized yet.
    if (!requestedExpiry) {
      for (const entry of bundleLru.values()) {
        if (
          entry.symbol === canonical &&
          entry.bundle.isNearestExpiry &&
          (!requireFullGreeks || entry.bundle.hasFullGreeks)
        ) {
          return getLruEntry(entry.bundle.cacheKey);
        }
      }
    }

    return null;
  }

  async function fetchUpstoxChainBundle(
    canonical: string,
    requestedExpiry: string | null,
    queryOpts?: SymbolChainQueryOptions
  ): Promise<OptionChainDeskBundle> {
    const rawChain = await fetchOptionChainPayload(canonical, {
      expiry: requestedExpiry,
      analytics: true,
      includeRows: true,
      forceRefresh: queryOpts?.forceRefresh,
      signal: queryOpts?.signal,
      timeoutMs: queryOpts?.timeoutMs,
    });

    ensureSessionDay(rawChain.date);

    const fallbackAnalytics = analyticsBySymbol.get(canonical) ?? null;
    const isSameExpiryAnalytics =
      fallbackAnalytics !== null && fallbackAnalytics.expiry === rawChain.expiry;
    const seriesAnalytics = isSeriesAnalytics(rawChain.analytics)
      ? rawChain.analytics
      : isSameExpiryAnalytics
        ? fallbackAnalytics
        : null;
    const knownExpiries = laddersBySymbol.get(canonical) ?? EMPTY_STRING_ARRAY;

    let decoded: DecodedOptionSeries | null = null;
    if (Array.isArray(rawChain.rows) && rawChain.rows.length > 0) {
      decoded = decodeUpstoxChainRows({
        symbol: canonical,
        kind: resolveOptionSeriesKind(canonical),
        expiry: rawChain.expiry,
        rows: rawChain.rows,
        spotLtp: rawChain.spotLtp,
        lot: rawChain.lot,
        lotSource: rawChain.lotSource,
        timestamp: rawChain.at,
        analytics: seriesAnalytics,
        expiries: knownExpiries,
        todayIst: rawChain.date,
      });
    } else if (rawChain.series && isSchema1Series(rawChain.series)) {
      decoded = decodeSchema1Series(rawChain.series, {
        analytics: seriesAnalytics,
        expiries: knownExpiries,
        todayIst: rawChain.date,
      });
    }

    if (!decoded) {
      throw new Error(
        `Real option chain rows for ${canonical} (${rawChain.expiry}) could not be decoded.`
      );
    }

    const knownNearest = nearestExpiryBySymbol.get(canonical);
    const isNearest =
      requestedExpiry === null ||
      knownNearest === undefined ||
      knownNearest === decoded.expiry;
    const hasFullGreeks = decoded.source === 'upstox-rows';
    const cacheKey = makeBundleCacheKey(
      canonical,
      decoded.expiry,
      hasFullGreeks
    );

    const bundle = buildOptionChainDeskBundle(decoded, {
      cacheKey,
      source: 'upstox-chain',
      isNearestExpiry: isNearest,
      fetchedAt: rawChain.fetchedAt,
      isStale: rawChain.stale,
      analytics: seriesAnalytics,
    });

    putLruBundle(bundle);
    lastSyncedAt = rawChain.fetchedAt;
    lastError = null;
    notifyListeners([canonical]);
    return bundle;
  }

  async function executeSymbolChainLoad(
    canonical: string,
    requestedExpiry: string | null,
    requireFullGreeks: boolean,
    queryOpts?: SymbolChainQueryOptions
  ): Promise<OptionChainDeskBundle> {
    const knownNearest = nearestExpiryBySymbol.get(canonical) ?? null;
    const needsSpecificNonNearest =
      requestedExpiry !== null &&
      (knownNearest === null || requestedExpiry !== knownNearest);

    const useUpstoxDirectly = requireFullGreeks || needsSpecificNonNearest;

    if (useUpstoxDirectly) {
      return fetchUpstoxChainBundle(canonical, requestedExpiry, queryOpts);
    }

    try {
      const single = await fetchSingleMarketSeries(canonical, {
        compact: queryOpts?.compact,
        strikes: queryOpts?.strikes,
        includeAnalytics: true,
        forceRefresh: queryOpts?.forceRefresh,
        signal: queryOpts?.signal,
        timeoutMs: queryOpts?.timeoutMs,
      });

      recordCooldown(
        Boolean(queryOpts?.forceRefresh) || single.refreshThrottled
      );
      ensureSessionDay(single.date);

      const isNearest =
        single.expiries.length === 0 ||
        single.expiries[0] === single.series.expiry;
      const cacheKey = makeBundleCacheKey(
        single.symbol,
        single.series.expiry,
        false
      );

      const bundle = buildOptionChainDeskBundle(single.series, {
        cacheKey,
        source: 'market-single',
        isNearestExpiry: isNearest,
        fetchedAt: single.fetchedAt,
        isStale: single.stale,
        analytics: single.analytics,
      });

      putLruBundle(bundle);
      lastSyncedAt = single.fetchedAt;
      lastError = null;
      notifyListeners([single.symbol]);
      return bundle;
    } catch (err) {
      const info = classifyMarketError(err);
      const allowFallback = queryOpts?.fallbackToUpstoxChain !== false;
      const canFallback =
        allowFallback &&
        (info.state === 'not-found' || info.state === 'warming') &&
        !(isRequestCacheError(err) && err.code === 'ABORTED');

      if (canFallback) {
        return fetchUpstoxChainBundle(canonical, requestedExpiry, queryOpts);
      }

      if (!destroyed && !(isRequestCacheError(err) && err.code === 'ABORTED')) {
        lastError = info;
        notifyListeners([canonical]);
      }
      throw err;
    }
  }

  /**
   * Loads one symbol's unified `OptionChainDeskBundle` with pre-flight option
   * eligibility guard, bounded LRU + SWR caching, singleflight deduplication,
   * and automatic routing between `/api/market/:symbol` and
   * `/api/options/chain/:symbol`.
   */
  async function loadSymbolChain(
    rawSymbol: string,
    queryOpts?: SymbolChainQueryOptions
  ): Promise<OptionChainDeskBundle> {
    if (destroyed) {
      throw new Error('OptionChainService has been destroyed.');
    }

    const canonical = resolveCanonicalMarketSymbol(rawSymbol);
    if (!isOptionEligibleSymbol(canonical)) {
      throw new RangeError(
        `"${canonical}" does not have listed NSE/BSE option chains.`
      );
    }

    const requestedExpiry =
      typeof queryOpts?.expiry === 'string' && queryOpts.expiry.trim()
        ? queryOpts.expiry.trim()
        : null;

    if (requestedExpiry) {
      if (!isValidExpiryDate(requestedExpiry)) {
        throw new RangeError(
          `Invalid option expiry date "${requestedExpiry}" (expected YYYY-MM-DD).`
        );
      }
      const today = getTodayIstDateKey(now());
      if (requestedExpiry < today) {
        throw new RangeError(
          `Requested expiry ${requestedExpiry} is earlier than today (${today} IST).`
        );
      }
    }

    const requireFullGreeks = Boolean(queryOpts?.requireFullGreeks);
    const forceRefresh = Boolean(queryOpts?.forceRefresh);
    const currentTs = now();

    if (!forceRefresh) {
      const cached = findBestCachedEntry(
        canonical,
        requestedExpiry,
        requireFullGreeks
      );
      if (cached) {
        if (currentTs < cached.expiresAt) {
          return cached.bundle;
        }
        if (currentTs < cached.staleUntil) {
          const flightKey = makeBundleCacheKey(
            canonical,
            requestedExpiry ?? 'nearest',
            requireFullGreeks
          );
          if (!inFlightRequests.has(flightKey)) {
            const bg = executeSymbolChainLoad(
              canonical,
              requestedExpiry,
              requireFullGreeks,
              { ...queryOpts, signal: undefined }
            )
              .catch(() => {
                // Background SWR failure keeps serving valid same-day bundle.
              })
              .finally(() => {
                if (inFlightRequests.get(flightKey) === bg) {
                  inFlightRequests.delete(flightKey);
                  notifyListeners();
                }
              }) as Promise<OptionChainDeskBundle>;
            inFlightRequests.set(flightKey, bg);
          }

          return cached.bundle.isStale
            ? cached.bundle
            : Object.freeze({ ...cached.bundle, isStale: true });
        }
      }
    }

    const flightKey = makeBundleCacheKey(
      canonical,
      requestedExpiry ?? 'nearest',
      requireFullGreeks
    );

    if (!forceRefresh && !queryOpts?.signal) {
      const existingFlight = inFlightRequests.get(flightKey);
      if (existingFlight) {
        return existingFlight;
      }
    }

    const promise = executeSymbolChainLoad(
      canonical,
      requestedExpiry,
      requireFullGreeks,
      queryOpts
    ).finally(() => {
      if (inFlightRequests.get(flightKey) === promise) {
        inFlightRequests.delete(flightKey);
        notifyListeners();
      }
    });

    if (!queryOpts?.signal) {
      inFlightRequests.set(flightKey, promise);
      notifyListeners();
    }

    return promise;
  }

  /**
   * Low-priority background warm-up for a symbol's option chain that never throws.
   */
  async function prefetchSymbolChain(
    rawSymbol: string,
    queryOpts?: SymbolChainQueryOptions
  ): Promise<OptionChainDeskBundle | null> {
    try {
      const canonical = resolveCanonicalMarketSymbol(rawSymbol);
      if (!isOptionEligibleSymbol(canonical)) {
        return null;
      }
      return await loadSymbolChain(canonical, queryOpts);
    } catch {
      return null;
    }
  }

  function getCachedBundle(
    rawSymbol: string,
    expiry?: string | null
  ): OptionChainDeskBundle | null {
    const canonical = resolveUniverseQuoteSymbol(rawSymbol);
    if (!canonical) {
      return null;
    }
    const cleanExpiry =
      typeof expiry === 'string' && expiry.trim() ? expiry.trim() : null;
    const entry = findBestCachedEntry(canonical, cleanExpiry, false);
    if (!entry) {
      return null;
    }
    const staleNow = now() >= entry.expiresAt;
    if (staleNow && !entry.bundle.isStale) {
      return Object.freeze({ ...entry.bundle, isStale: true });
    }
    return entry.bundle;
  }

  function getExecutionDeskView(
    rawSymbol: string,
    expiry?: string | null,
    overrideMode?: StrikeExecutionMode
  ): OptionExecutionDeskView | null {
    const bundle = getCachedBundle(rawSymbol, expiry);
    if (!bundle) {
      return null;
    }
    if (!overrideMode || overrideMode === bundle.execution.mode) {
      return bundle.execution;
    }
    return buildOptionExecutionDeskView(
      bundle.series,
      bundle.matrix,
      overrideMode
    );
  }

  function getAnalytics(rawSymbol: string): SeriesAnalytics | null {
    ensureSessionDay();
    const canonical = resolveUniverseQuoteSymbol(rawSymbol);
    return canonical ? (analyticsBySymbol.get(canonical) ?? null) : null;
  }

  function getAllAnalytics(): Readonly<Record<string, SeriesAnalytics>> {
    ensureSessionDay();
    return Object.freeze(Object.fromEntries(analyticsBySymbol));
  }

  function getExpiries(rawSymbol: string): readonly string[] {
    ensureSessionDay();
    const canonical = resolveUniverseQuoteSymbol(rawSymbol);
    return canonical
      ? (laddersBySymbol.get(canonical) ?? EMPTY_STRING_ARRAY)
      : EMPTY_STRING_ARRAY;
  }

  function getMinutes(): readonly MarketMinuteBucket[] {
    ensureSessionDay();
    return cachedMinutes;
  }

  function invalidateSymbol(rawSymbol: string): number {
    const canonical =
      resolveUniverseQuoteSymbol(rawSymbol) ?? rawSymbol.trim().toUpperCase();
    if (!canonical) {
      return 0;
    }
    const removed = deleteSymbolEntries(canonical);
    invalidateOptionChainCache(canonical);
    invalidateCacheTag(symbolTag(canonical));
    notifyListeners([canonical]);
    return removed;
  }

  function invalidateAll(): void {
    purgeAllInternalState(getTodayIstDateKey(now()));
    lastError = null;
    invalidateCacheTag(MARKET_CACHE_TAG);
    invalidateCacheTag(MARKET_ANALYTICS_TAG);
    invalidateCacheTag(MARKET_LADDERS_TAG);
    invalidateCacheTag(MARKET_MINUTES_TAG);
    invalidateOptionChainCache();
    notifyListeners();
  }

  function subscribe(listener: () => void): () => void {
    globalListeners.add(listener);
    return () => {
      globalListeners.delete(listener);
    };
  }

  function subscribeSymbol(rawSymbol: string, listener: () => void): () => void {
    const canonical =
      resolveUniverseQuoteSymbol(rawSymbol) ?? rawSymbol.trim().toUpperCase();
    if (!canonical) {
      return () => {};
    }
    let set = symbolListeners.get(canonical);
    if (!set) {
      set = new Set();
      symbolListeners.set(canonical, set);
    }
    set.add(listener);
    return () => {
      const curr = symbolListeners.get(canonical);
      if (!curr) {
        return;
      }
      curr.delete(listener);
      if (curr.size === 0) {
        symbolListeners.delete(canonical);
      }
    };
  }

  function destroy(): void {
    destroyed = true;
    unsubscribeUniverse?.();
    bundleLru.clear();
    nearestExpiryBySymbol.clear();
    analyticsBySymbol.clear();
    laddersBySymbol.clear();
    inFlightRequests.clear();
    inFlightSnapshot = null;
    globalListeners.clear();
    symbolListeners.clear();
  }

  return {
    getSnapshot: () => cachedServiceSnapshot,
    subscribe,
    subscribeSymbol,
    loadMarketSnapshot,
    loadSymbolChain,
    prefetchSymbolChain,
    getCachedBundle,
    getExecutionDeskView,
    getAnalytics,
    getAllAnalytics,
    getExpiries,
    getMinutes,
    getRefreshCooldownRemainingMs,
    invalidateSymbol,
    invalidateAll,
    destroy,
  };
}

/** Shared lazy singleton Option Chain & Flow Desk service across `DATA_HUB` & UI. */
export const optionChainService: OptionChainServiceInstance =
  createOptionChainService();

export function loadMarketSnapshot(
  options?: MarketSnapshotFetchOptions
): Promise<NormalizedMarketSnapshot> {
  return optionChainService.loadMarketSnapshot(options);
}

export function loadSymbolOptionChain(
  symbol: string,
  options?: SymbolChainQueryOptions
): Promise<OptionChainDeskBundle> {
  return optionChainService.loadSymbolChain(symbol, options);
}

export function prefetchSymbolOptionChain(
  symbol: string,
  options?: SymbolChainQueryOptions
): Promise<OptionChainDeskBundle | null> {
  return optionChainService.prefetchSymbolChain(symbol, options);
}

export function getCachedOptionChainBundle(
  symbol: string,
  expiry?: string | null
): OptionChainDeskBundle | null {
  return optionChainService.getCachedBundle(symbol, expiry);
}

export function getOptionExecutionDeskView(
  symbol: string,
  expiry?: string | null,
  overrideMode?: StrikeExecutionMode
): OptionExecutionDeskView | null {
  return optionChainService.getExecutionDeskView(symbol, expiry, overrideMode);
}

export function getCachedMarketAnalytics(symbol: string): SeriesAnalytics | null {
  return optionChainService.getAnalytics(symbol);
}

export function getCachedExpiryLadder(symbol: string): readonly string[] {
  return optionChainService.getExpiries(symbol);
}

export function getCachedMarketMinutes(): readonly MarketMinuteBucket[] {
  return optionChainService.getMinutes();
}

export function getOptionChainServiceSnapshot(): Readonly<OptionChainServiceSnapshot> {
  return optionChainService.getSnapshot();
}

export function subscribeOptionChainService(listener: () => void): () => void {
  return optionChainService.subscribe(listener);
}

export function subscribeOptionChainSymbol(
  symbol: string,
  listener: () => void
): () => void {
  return optionChainService.subscribeSymbol(symbol, listener);
}

export function invalidateOptionChainService(symbol?: string): void {
  if (typeof symbol === 'string' && symbol.trim()) {
    optionChainService.invalidateSymbol(symbol);
    return;
  }
  optionChainService.invalidateAll();
}

export type { RequestCacheError };
