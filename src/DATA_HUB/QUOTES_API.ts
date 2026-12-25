// src/DATA_HUB/QUOTES_API.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/QUOTES_API.ts — STEP 01 (FILE 08/19)
 * SPOT QUOTES TRANSPORT, DUAL-LIMIT CHUNKER, MICRO-BATCHER & STATUS BRIDGE
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the typed, zero-fake-data HTTP client layer for `/api/quotes`,
 *   `/api/quotes/:symbol`, `/health`, and `/api/status`:
 *     - Full-universe, `?category=`, `?symbols=`, single-symbol, sector, and
 *       22-board-card quote fetchers wired to weak ETag `304` + SWR caching.
 *     - Automatic dual-limit symbol chunking (`<= 100` symbols/batch AND URL
 *       <= `API_LIMITS.SAFE_BATCH_URL_LENGTH`) with bounded concurrency so
 *       large watchlists never hit `414 URI_TOO_LONG` or silent truncation.
 *     - Micro-batch coalescer (`createQuoteBatchLoader`) collapsing bursty
 *       single-symbol requests inside one frame into a single batched HTTP call.
 *     - Strict runtime payload sanitization (`isServerSpotQuote`,
 *       `isOptionLegSnapshot`) with factual dropped-entry telemetry and zero
 *       fabricated defaults.
 *     - Monotonic IST `(date, revision)` watermark protection against stale
 *       out-of-order network overwrites.
 *     - Structured `503` availability classification (`QUOTES_WARMING`,
 *       `NO_UPSTOX_TOKEN`, `TOKEN_EXPIRED`, `SERVER_SHUTTING_DOWN`) plus
 *       `/health` and `/api/status` (`compact` & `full`/`verify`) wrappers.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./API_CONFIG`, `./REQUEST_CACHE`, `./MARKET_TYPES`,
 *              `./MASTER_SECTORS`, `./UNIVERSE_STORE`.
 *   - Exports: `QUOTES_API_LIMITS`, `QuotesAvailabilityState`,
 *              `QuotesAvailabilityInfo`, `QuotesRevisionWatermark`,
 *              `QuotesFetchOptions`, `SingleQuoteFetchOptions`,
 *              `ChunkedQuotesFetchOptions`, `SectorQuotesFetchOptions`,
 *              `StatusFetchOptions`, `SanitizedQuotesMapResult`,
 *              `SanitizedAtmMapResult`, `NormalizedQuotesResult`,
 *              `NormalizedSingleQuoteResult`, `QuoteBatchItemResult`,
 *              `QuoteBatchLoaderOptions`, `QuoteBatchLoader`,
 *              `classifyQuotesError`, `sanitizeQuotesMap`,
 *              `sanitizeAtmPremiumsMap`, `partitionQuoteSymbolBatches`,
 *              `getQuotesRevisionWatermark`, `resetQuotesRevisionWatermark`,
 *              `fetchAllQuotes`, `fetchQuotesByCategory`,
 *              `fetchQuotesBySymbols`, `fetchSingleQuote`,
 *              `fetchQuotesBySector`, `fetchQuotesByBoardCard`,
 *              `createQuoteBatchLoader`, `prefetchAllQuotes`,
 *              `invalidateQuotesCache`, `fetchHealthProbe`,
 *              `fetchCompactStatus`, `fetchFullStatus`.
 *   - State:   Lightweight monotonic revision watermark (`{ date, revision, at }`)
 *              for full-universe anti-rollback detection.
 *
 * Connected Modules:
 *   - Imports: `./API_CONFIG`, `./REQUEST_CACHE`, `./MARKET_TYPES`,
 *              `./MASTER_SECTORS`, `./UNIVERSE_STORE`
 *   - Used by: `MARKET_STORE.ts`, `DATA_HUB_COORDINATOR.ts`, `HEADER_SHELL/`,
 *              `PROFILE_PAGE/`, `INTRADAY_BOOSTER/`, `STOCKS_TAB/`,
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
  RequestCacheError,
  cachedGetJson,
  fetchJsonNoCache,
  invalidateCacheTag,
  isRequestCacheError,
  prefetchJson,
  symbolTag,
} from './REQUEST_CACHE';
import type { CacheDataSource } from './REQUEST_CACHE';
import type {
  CompactStatusApiResponse,
  FullStatusApiResponse,
  HealthProbeResponse,
  InstrumentCategoryFilter,
  OptionLegSnapshot,
  Quote,
  QuoteInstrumentSummary,
  QuotesApiResponse,
  SingleQuoteApiResponse,
} from './MARKET_TYPES';
import {
  isOptionLegSnapshot,
  isPlainRecord,
  isServerSpotQuote,
} from './MARKET_TYPES';
import { getBenchmarkIndexForSector, getSectorBoardCard } from './MASTER_SECTORS';
import {
  getUniverseStocksByBoardCard,
  getUniverseStocksBySector,
  resolveUniverseQuoteSymbol,
} from './UNIVERSE_STORE';

/** Protocol & batching ceilings matched directly to `server/ROUTES/QUOTES.mjs`. */
export const QUOTES_API_LIMITS = Object.freeze({
  MAX_SYMBOLS_PER_REQUEST: 100,
  SAFE_BATCH_URL_LENGTH: API_LIMITS.SAFE_BATCH_URL_LENGTH,
  DEFAULT_MAX_CONCURRENCY: 3,
  DEFAULT_FULL_TTL_MS: 2_500,
  DEFAULT_FULL_SWR_MS: 10_000,
  DEFAULT_FILTERED_TTL_MS: 2_000,
  DEFAULT_FILTERED_SWR_MS: 8_000,
  DEFAULT_SINGLE_TTL_MS: 1_500,
  DEFAULT_SINGLE_SWR_MS: 6_000,
  DEFAULT_BATCH_WINDOW_MS: 24,
} as const);

export type QuotesAvailabilityState =
  | 'live'
  | 'warming'
  | 'no-token'
  | 'token-expired'
  | 'shutting-down'
  | 'offline'
  | 'error';

export interface QuotesAvailabilityInfo {
  readonly state: QuotesAvailabilityState;
  readonly retryable: boolean;
  readonly retryAfterMs: number | null;
  readonly status: number | null;
  readonly serverCode: string | null;
  readonly message: string;
}

export interface QuotesRevisionWatermark {
  readonly date: string;
  readonly revision: number;
  readonly at: number;
}

export interface QuotesFetchOptions {
  /** Include real ATM + 1-step ITM option premiums (`?includeAtm=1`). */
  readonly includeAtm?: boolean;
  readonly forceRefresh?: boolean;
  readonly ttlMs?: number;
  readonly staleWhileRevalidateMs?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal | null;
}

export interface SingleQuoteFetchOptions {
  /** Backend defaults to `true` on `/api/quotes/:symbol`; pass `false` to send `?includeAtm=0`. */
  readonly includeAtm?: boolean;
  readonly forceRefresh?: boolean;
  readonly ttlMs?: number;
  readonly staleWhileRevalidateMs?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal | null;
}

export interface ChunkedQuotesFetchOptions extends QuotesFetchOptions {
  /** Override max symbols per HTTP chunk (clamped to `[1, 100]`). */
  readonly maxSymbolsPerBatch?: number;
  /** Override max concurrent chunk fetches (clamped to `[1, 6]`). */
  readonly maxConcurrency?: number;
}

export interface SectorQuotesFetchOptions extends ChunkedQuotesFetchOptions {
  /** Also fetch the linked NSE benchmark sector index quote (default: `true`). */
  readonly includeBenchmark?: boolean;
}

export interface StatusFetchOptions {
  readonly forceRefresh?: boolean;
  /** Pass `true` on `fetchFullStatus()` to trigger cooldown-guarded `?verify=1` Upstox probe. */
  readonly verify?: boolean;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal | null;
}

export interface SanitizedQuotesMapResult {
  readonly quotes: Readonly<Record<string, Quote>>;
  readonly count: number;
  readonly droppedInvalid: number;
}

export interface SanitizedAtmMapResult {
  readonly atmPremiums: Readonly<Record<string, OptionLegSnapshot>>;
  readonly count: number;
  readonly droppedInvalid: number;
}

export interface NormalizedQuotesResult {
  readonly schema: 1;
  readonly at: number;
  readonly date: string;
  readonly revision: number;
  readonly count: number;
  readonly trackedCount: number | null;
  readonly requestedCount: number | null;
  readonly category: Exclude<InstrumentCategoryFilter, 'all'> | null;
  readonly quotes: Readonly<Record<string, Quote>>;
  readonly atmPremiums: Readonly<Record<string, OptionLegSnapshot>>;
  readonly atmCount: number;
  readonly missing: readonly string[];
  readonly unknown: readonly string[];
  readonly truncated: boolean;
  readonly batchesUsed: number;
  readonly droppedInvalidQuotes: number;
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

export interface NormalizedSingleQuoteResult {
  readonly schema: 1;
  readonly at: number;
  readonly date: string;
  readonly symbol: string;
  readonly requestedSymbol: string;
  readonly instrument: QuoteInstrumentSummary;
  readonly quote: Quote;
  readonly atmPremium: OptionLegSnapshot | null;
  readonly fromCache: boolean;
  readonly stale: boolean;
  readonly notModified: boolean;
  readonly source: CacheDataSource;
  readonly status: number;
  readonly fetchedAt: number;
  readonly serverMeta: ServerResponseMeta;
}

export interface QuoteBatchItemResult {
  readonly symbol: string;
  readonly requestedSymbol: string;
  readonly quote: Quote | null;
  readonly atmPremium: OptionLegSnapshot | null;
  readonly missing: boolean;
  readonly fetchedAt: number;
  readonly fromCache: boolean;
  readonly notModified: boolean;
  readonly status: number;
}

export interface QuoteBatchLoaderOptions {
  /** Micro-batch coalescing window in ms (default: 24ms). */
  readonly windowMs?: number;
  /** Max unique symbols flushed per batch (clamped to `[1, 100]`). */
  readonly maxBatchSize?: number;
  readonly ttlMs?: number;
  readonly staleWhileRevalidateMs?: number;
  readonly timeoutMs?: number;
}

export interface QuoteBatchLoader {
  load: (
    symbol: string,
    options?: {
      readonly includeAtm?: boolean;
      readonly signal?: AbortSignal | null;
    }
  ) => Promise<QuoteBatchItemResult>;
  flushNow: () => Promise<void>;
  getPendingCount: () => number;
  destroy: () => void;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

let fullQuotesWatermark: QuotesRevisionWatermark | null = null;

/**
 * Returns the latest full-universe `(date, revision, at)` watermark observed
 * by `fetchAllQuotes()`, or `null` before the first full fetch.
 */
export function getQuotesRevisionWatermark(): Readonly<QuotesRevisionWatermark> | null {
  return fullQuotesWatermark;
}

/** Resets the full-universe monotonic revision watermark (e.g. session reset/tests). */
export function resetQuotesRevisionWatermark(): void {
  fullQuotesWatermark = null;
}

/**
 * Evaluates whether an incoming full-universe response is older than the
 * latest observed `(date, revision)` watermark and advances it when newer.
 */
function evaluateFullWatermark(
  date: string,
  revision: number,
  at: number
): boolean {
  if (!ISO_DATE_RE.test(date) || !Number.isFinite(revision) || revision < 0) {
    return false;
  }

  const cleanRev = Math.floor(revision);
  const cleanAt = Number.isFinite(at) && at > 0 ? Math.round(at) : 0;

  if (!fullQuotesWatermark) {
    fullQuotesWatermark = Object.freeze({ date, revision: cleanRev, at: cleanAt });
    return false;
  }

  if (date < fullQuotesWatermark.date) {
    return true;
  }

  if (date === fullQuotesWatermark.date && cleanRev < fullQuotesWatermark.revision) {
    return true;
  }

  if (
    date > fullQuotesWatermark.date ||
    cleanRev > fullQuotesWatermark.revision ||
    cleanAt > fullQuotesWatermark.at
  ) {
    fullQuotesWatermark = Object.freeze({ date, revision: cleanRev, at: cleanAt });
  }

  return false;
}

/**
 * Classifies any caught transport or `503` backend error into a structured
 * `QuotesAvailabilityInfo` descriptor so Header/Banner UI can show exact
 * server state (`QUOTES_WARMING`, `NO_UPSTOX_TOKEN`, `TOKEN_EXPIRED`, etc.).
 */
export function classifyQuotesError(error: unknown): QuotesAvailabilityInfo {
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

    if (serverCode === 'QUOTES_WARMING' || error.status === 503) {
      return {
        state: 'warming',
        retryable: true,
        retryAfterMs: error.retryAfterMs ?? 3_000,
        status: error.status,
        serverCode: serverCode ?? 'QUOTES_WARMING',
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
        : 'Unknown quotes transport error.',
  };
}

/**
 * Runtime-sanitizes a raw quotes map against `isServerSpotQuote()`, mapping
 * canonical symbols via `resolveUniverseQuoteSymbol()` and attaching local
 * `receivedAt` without ever inventing or altering price/OHLC/volume values.
 */
export function sanitizeQuotesMap(
  raw: unknown,
  receivedAt: number = Date.now()
): SanitizedQuotesMapResult {
  if (!isPlainRecord(raw)) {
    return { quotes: Object.freeze({}), count: 0, droppedInvalid: 0 };
  }

  const out: Record<string, Quote> = {};
  let count = 0;
  let droppedInvalid = 0;

  for (const [rawKey, rawVal] of Object.entries(raw)) {
    if (!isServerSpotQuote(rawVal)) {
      droppedInvalid += 1;
      continue;
    }

    const canonical =
      resolveUniverseQuoteSymbol(rawVal.symbol) ??
      resolveUniverseQuoteSymbol(rawKey) ??
      rawVal.symbol.trim().toUpperCase();

    if (!canonical) {
      droppedInvalid += 1;
      continue;
    }

    out[canonical] = {
      ...rawVal,
      symbol: canonical,
      receivedAt,
    };
    count += 1;
  }

  return {
    quotes: out,
    count,
    droppedInvalid,
  };
}

/**
 * Runtime-sanitizes a raw ATM/1-step ITM option premium map against
 * `isOptionLegSnapshot()`, dropping malformed entries without inventing legs.
 */
export function sanitizeAtmPremiumsMap(raw: unknown): SanitizedAtmMapResult {
  if (!isPlainRecord(raw)) {
    return { atmPremiums: Object.freeze({}), count: 0, droppedInvalid: 0 };
  }

  const out: Record<string, OptionLegSnapshot> = {};
  let count = 0;
  let droppedInvalid = 0;

  for (const [rawKey, rawVal] of Object.entries(raw)) {
    if (!isOptionLegSnapshot(rawVal)) {
      droppedInvalid += 1;
      continue;
    }

    const canonical =
      resolveUniverseQuoteSymbol(rawKey) ?? rawKey.trim().toUpperCase();
    if (!canonical) {
      droppedInvalid += 1;
      continue;
    }

    out[canonical] = rawVal;
    count += 1;
  }

  return {
    atmPremiums: out,
    count,
    droppedInvalid,
  };
}

/**
 * Normalizes, deduplicates, sorts deterministically (maximizing cache/ETag
 * hit rates), and splits a symbol list into chunks honoring BOTH:
 *   1. `MAX_SYMBOLS_PER_REQUEST` (`<= 100` symbols per call)
 *   2. `SAFE_BATCH_URL_LENGTH` (`<= 1,850` chars, safely under 2,048 414 cap)
 */
export function partitionQuoteSymbolBatches(
  rawSymbols: readonly string[],
  options?: {
    readonly includeAtm?: boolean;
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
      QUOTES_API_LIMITS.MAX_SYMBOLS_PER_REQUEST,
      typeof options?.maxSymbolsPerBatch === 'number' &&
        Number.isFinite(options.maxSymbolsPerBatch)
        ? Math.floor(options.maxSymbolsPerBatch)
        : QUOTES_API_LIMITS.MAX_SYMBOLS_PER_REQUEST
    )
  );

  const maxUrlLength = Math.max(
    256,
    Math.min(
      API_LIMITS.MAX_URL_LENGTH - 64,
      typeof options?.maxUrlLength === 'number' &&
        Number.isFinite(options.maxUrlLength)
        ? Math.floor(options.maxUrlLength)
        : QUOTES_API_LIMITS.SAFE_BATCH_URL_LENGTH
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

  // Reserve space for `/api/quotes?includeAtm=1&symbols=` prefix.
  const baseOverhead = options?.includeAtm
    ? '/api/quotes?includeAtm=1&symbols='.length
    : '/api/quotes?symbols='.length;

  const batches: string[][] = [];
  let current: string[] = [];
  let currentEncodedLen = baseOverhead;

  for (const sym of resolvedSymbols) {
    // URLSearchParams encodes `,` as `%2C` (3 chars).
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
const EMPTY_SERVER_META: Readonly<ServerResponseMeta> = Object.freeze({
  etag: null,
  retryAfterMs: null,
  refreshThrottled: false,
  contentEncoding: null,
});

function buildQuotesTags(
  includeAtm: boolean,
  symbols?: readonly string[]
): readonly string[] {
  const tags: string[] = [CACHE_TAGS.QUOTES];
  if (includeAtm) {
    tags.push(CACHE_TAGS.OPTIONS_ATM);
  }
  if (symbols && symbols.length > 0 && symbols.length <= 25) {
    for (const sym of symbols) {
      tags.push(symbolTag(sym));
    }
  }
  return tags;
}

function normalizeQuotesEnvelope(params: {
  readonly raw: QuotesApiResponse;
  readonly fetchedAt: number;
  readonly fromCache: boolean;
  readonly stale: boolean;
  readonly notModified: boolean;
  readonly source: CacheDataSource;
  readonly status: number;
  readonly serverMeta: ServerResponseMeta;
  readonly isFullUniverse: boolean;
}): NormalizedQuotesResult {
  const { raw, fetchedAt } = params;
  const sanitizedQuotes = sanitizeQuotesMap(raw?.quotes, fetchedAt);
  const sanitizedAtm = sanitizeAtmPremiumsMap(raw?.atmPremiums);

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
    ? evaluateFullWatermark(date, revision, at)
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
    count: sanitizedQuotes.count,
    trackedCount:
      typeof raw?.trackedCount === 'number' && Number.isFinite(raw.trackedCount)
        ? raw.trackedCount
        : null,
    requestedCount:
      typeof raw?.requestedCount === 'number' && Number.isFinite(raw.requestedCount)
        ? raw.requestedCount
        : null,
    category: raw?.category ?? null,
    quotes: sanitizedQuotes.quotes,
    atmPremiums: sanitizedAtm.atmPremiums,
    atmCount: sanitizedAtm.count,
    missing,
    unknown,
    truncated: Boolean(raw?.truncated),
    batchesUsed: 1,
    droppedInvalidQuotes: sanitizedQuotes.droppedInvalid,
    droppedInvalidAtm: sanitizedAtm.droppedInvalid,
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

/**
 * Bounded concurrency mapper executing async tasks without overwhelming
 * browser HTTP/2 streams or Render workers.
 */
async function runWithConcurrencyLimit<TItem, TOut>(
  items: readonly TItem[],
  maxConcurrency: number,
  signal: AbortSignal | null | undefined,
  worker: (item: TItem, index: number) => Promise<TOut>
): Promise<TOut[]> {
  if (signal?.aborted) {
    throw new RequestCacheError({
      code: 'ABORTED',
      message: 'Quote batch request aborted by caller before dispatch.',
      url: API_ENDPOINTS.QUOTES,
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
          message: 'Quote batch request aborted by caller.',
          url: API_ENDPOINTS.QUOTES,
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
 * Fetches the full tracked spot-quote universe from `GET /api/quotes` with
 * weak ETag `304 Not Modified`, SWR caching, runtime sanitization, and
 * monotonic `(date, revision)` anti-rollback detection.
 */
export async function fetchAllQuotes(
  options?: QuotesFetchOptions
): Promise<NormalizedQuotesResult> {
  const includeAtm = Boolean(options?.includeAtm);
  const query: ApiQueryParams | undefined = includeAtm
    ? { includeAtm: 1 }
    : undefined;

  const res = await cachedGetJson<QuotesApiResponse>(API_ENDPOINTS.QUOTES, {
    query,
    ttlMs: options?.ttlMs ?? QUOTES_API_LIMITS.DEFAULT_FULL_TTL_MS,
    staleWhileRevalidateMs:
      options?.staleWhileRevalidateMs ?? QUOTES_API_LIMITS.DEFAULT_FULL_SWR_MS,
    timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.QUOTES,
    forceRefresh: options?.forceRefresh,
    signal: options?.signal,
    tags: buildQuotesTags(includeAtm),
  });

  return normalizeQuotesEnvelope({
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
 * Fetches a category-sliced snapshot (`core-index`, `sector-index`, `indices`,
 * or `stock`) from `GET /api/quotes?category=...` with ETag `304` + SWR.
 */
export async function fetchQuotesByCategory(
  category: Exclude<InstrumentCategoryFilter, 'all'>,
  options?: QuotesFetchOptions
): Promise<NormalizedQuotesResult> {
  const includeAtm = Boolean(options?.includeAtm);
  const query: ApiQueryParams = includeAtm
    ? { category, includeAtm: 1 }
    : { category };

  const res = await cachedGetJson<QuotesApiResponse>(API_ENDPOINTS.QUOTES, {
    query,
    ttlMs: options?.ttlMs ?? QUOTES_API_LIMITS.DEFAULT_FILTERED_TTL_MS,
    staleWhileRevalidateMs:
      options?.staleWhileRevalidateMs ??
      QUOTES_API_LIMITS.DEFAULT_FILTERED_SWR_MS,
    timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.QUOTES,
    forceRefresh: options?.forceRefresh,
    signal: options?.signal,
    tags: buildQuotesTags(includeAtm),
  });

  return normalizeQuotesEnvelope({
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
 * Fetches quotes for any list of symbols, aliases, ISINs, or spot keys.
 * Automatically resolves canonical quote symbols (including shared-key
 * `NIFTY_FIN_SERVICE` -> `FINNIFTY`), splits into dual-limit chunks
 * (`<= 100` symbols AND URL `<= 1,850` chars), executes with bounded
 * concurrency, and merges `quotes`, `atmPremiums`, `missing[]`, and `unknown[]`.
 */
export async function fetchQuotesBySymbols(
  symbols: readonly string[],
  options?: ChunkedQuotesFetchOptions
): Promise<NormalizedQuotesResult> {
  const includeAtm = Boolean(options?.includeAtm);
  const partitioned = partitionQuoteSymbolBatches(symbols, {
    includeAtm,
    maxSymbolsPerBatch: options?.maxSymbolsPerBatch,
  });

  if (partitioned.batches.length === 0) {
    const now = Date.now();
    return {
      schema: 1,
      at: 0,
      date: '',
      revision: 0,
      count: 0,
      trackedCount: null,
      requestedCount: 0,
      category: null,
      quotes: Object.freeze({}),
      atmPremiums: Object.freeze({}),
      atmCount: 0,
      missing: Object.freeze([]),
      unknown: partitioned.unknownSymbols,
      truncated: false,
      batchesUsed: 0,
      droppedInvalidQuotes: 0,
      droppedInvalidAtm: 0,
      isStaleRevision: false,
      fromCache: false,
      stale: false,
      notModified: false,
      source: 'network',
      status: 200,
      fetchedAt: now,
      serverMeta: EMPTY_SERVER_META,
    };
  }

  const ttlMs = options?.ttlMs ?? QUOTES_API_LIMITS.DEFAULT_FILTERED_TTL_MS;
  const swrMs =
    options?.staleWhileRevalidateMs ?? QUOTES_API_LIMITS.DEFAULT_FILTERED_SWR_MS;
  const timeoutMs = options?.timeoutMs ?? API_TIMEOUTS.QUOTES;
  const maxConcurrency = Math.max(
    1,
    Math.min(
      6,
      options?.maxConcurrency ?? QUOTES_API_LIMITS.DEFAULT_MAX_CONCURRENCY
    )
  );

  const batchResults = await runWithConcurrencyLimit(
    partitioned.batches,
    maxConcurrency,
    options?.signal,
    async (chunk): Promise<NormalizedQuotesResult> => {
      const query: ApiQueryParams = includeAtm
        ? { symbols: chunk.join(','), includeAtm: 1 }
        : { symbols: chunk.join(',') };

      const res = await cachedGetJson<QuotesApiResponse>(API_ENDPOINTS.QUOTES, {
        query,
        ttlMs,
        staleWhileRevalidateMs: swrMs,
        timeoutMs,
        forceRefresh: options?.forceRefresh,
        signal: options?.signal,
        tags: buildQuotesTags(includeAtm, chunk),
      });

      return normalizeQuotesEnvelope({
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
    const mergedUnknown = [
      ...new Set([...single.unknown, ...partitioned.unknownSymbols]),
    ].sort((a, b) => a.localeCompare(b));
    return {
      ...single,
      unknown: mergedUnknown,
    };
  }

  const mergedQuotes: Record<string, Quote> = {};
  const mergedAtm: Record<string, OptionLegSnapshot> = {};
  const missingSet = new Set<string>();
  const unknownSet = new Set<string>(partitioned.unknownSymbols);

  let latestAt = 0;
  let latestDate = '';
  let maxRevision = 0;
  let latestFetchedAt = 0;
  let droppedInvalidQuotes = 0;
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

    Object.assign(mergedQuotes, part.quotes);
    Object.assign(mergedAtm, part.atmPremiums);

    for (const m of part.missing) {
      missingSet.add(m);
    }
    for (const u of part.unknown) {
      unknownSet.add(u);
    }

    droppedInvalidQuotes += part.droppedInvalidQuotes;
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
    count: Object.keys(mergedQuotes).length,
    trackedCount: null,
    requestedCount: partitioned.resolvedSymbols.length,
    category: null,
    quotes: mergedQuotes,
    atmPremiums: mergedAtm,
    atmCount: Object.keys(mergedAtm).length,
    missing: [...missingSet].sort((a, b) => a.localeCompare(b)),
    unknown: [...unknownSet].sort((a, b) => a.localeCompare(b)),
    truncated,
    batchesUsed: batchResults.length,
    droppedInvalidQuotes,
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
 * O(1) single-instrument quote fetcher hitting `GET /api/quotes/:symbol`.
 * Transparently resolves aliases, historical renames, ISINs, and shared-key
 * symbols (`NIFTY_FIN_SERVICE` -> `FINNIFTY`). Backend returns `atmPremium`
 * by default unless `{ includeAtm: false }` is passed (`?includeAtm=0`).
 */
export async function fetchSingleQuote(
  rawSymbol: string,
  options?: SingleQuoteFetchOptions
): Promise<NormalizedSingleQuoteResult> {
  const requestedSymbol =
    typeof rawSymbol === 'string' ? rawSymbol.trim() : '';
  const canonical =
    resolveUniverseQuoteSymbol(requestedSymbol) ??
    requestedSymbol.toUpperCase();

  if (!canonical) {
    throw new TypeError('fetchSingleQuote requires a non-empty symbol.');
  }

  const includeAtm = options?.includeAtm !== false;
  const query: ApiQueryParams | undefined = includeAtm
    ? undefined
    : { includeAtm: 0 };

  const endpoint = API_ENDPOINTS.quoteBySymbol(canonical);
  const res = await cachedGetJson<SingleQuoteApiResponse>(endpoint, {
    query,
    ttlMs: options?.ttlMs ?? QUOTES_API_LIMITS.DEFAULT_SINGLE_TTL_MS,
    staleWhileRevalidateMs:
      options?.staleWhileRevalidateMs ?? QUOTES_API_LIMITS.DEFAULT_SINGLE_SWR_MS,
    timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.QUOTES,
    forceRefresh: options?.forceRefresh,
    signal: options?.signal,
    tags: buildQuotesTags(includeAtm, [canonical]),
  });

  const payload = res.data;
  if (!isPlainRecord(payload) || !isServerSpotQuote(payload.quote)) {
    throw new Error(
      `Invalid spot quote payload returned by ${buildApiUrl(endpoint, query)}.`
    );
  }

  const quote: Quote = {
    ...payload.quote,
    symbol:
      resolveUniverseQuoteSymbol(payload.quote.symbol) ??
      payload.quote.symbol.trim().toUpperCase(),
    receivedAt: res.fetchedAt,
  };

  const atmPremium: OptionLegSnapshot | null =
    includeAtm && isOptionLegSnapshot(payload.atmPremium)
      ? payload.atmPremium
      : null;

  return {
    schema: 1,
    at:
      typeof payload.at === 'number' && Number.isFinite(payload.at)
        ? Math.round(payload.at)
        : quote.updatedAt,
    date: typeof payload.date === 'string' ? payload.date : '',
    symbol: quote.symbol,
    requestedSymbol: requestedSymbol || canonical,
    instrument: payload.instrument,
    quote,
    atmPremium,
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
 * Fetches live spot quotes for all dynamic F&O stocks in a canonical sector
 * (plus its linked NSE sectoral benchmark index when `includeBenchmark !== false`).
 */
export async function fetchQuotesBySector(
  sectorOrSlug: string,
  options?: SectorQuotesFetchOptions
): Promise<NormalizedQuotesResult> {
  const stocks = getUniverseStocksBySector(sectorOrSlug);
  const symbols: string[] = stocks.map((item) => item.symbol);

  if (options?.includeBenchmark !== false) {
    const benchmark = getBenchmarkIndexForSector(sectorOrSlug);
    if (benchmark?.quoteSymbol) {
      symbols.push(benchmark.quoteSymbol);
    }
  }

  return fetchQuotesBySymbols(symbols, options);
}

/**
 * Fetches live spot quotes for all stocks rolled up under one of the 22 NSE
 * sectoral board cards (e.g. `NIFTY_COMMODITIES` -> Cement + Chemicals + index).
 */
export async function fetchQuotesByBoardCard(
  indexOrSlug: string,
  options?: SectorQuotesFetchOptions
): Promise<NormalizedQuotesResult> {
  const stocks = getUniverseStocksByBoardCard(indexOrSlug);
  const symbols: string[] = stocks.map((item) => item.symbol);

  if (options?.includeBenchmark !== false) {
    const card = getSectorBoardCard(indexOrSlug);
    if (card?.quoteSymbol) {
      symbols.push(card.quoteSymbol);
    }
  }

  return fetchQuotesBySymbols(symbols, options);
}
interface PendingBatchWaiter {
  readonly requestedSymbol: string;
  readonly canonicalSymbol: string;
  readonly includeAtm: boolean;
  readonly resolve: (value: QuoteBatchItemResult) => void;
  readonly reject: (reason: unknown) => void;
  readonly detachAbort: () => void;
  settled: boolean;
}

/**
 * Creates a DataLoader-style micro-batch coalescer that groups rapid
 * single-symbol quote calls occurring within `windowMs` (default 24ms) into a
 * single batched `GET /api/quotes?symbols=...` request with per-caller abort
 * isolation and zero fabricated fallback quotes.
 */
export function createQuoteBatchLoader(
  options?: QuoteBatchLoaderOptions
): QuoteBatchLoader {
  const windowMs = Math.max(
    4,
    Math.min(250, Math.floor(options?.windowMs ?? QUOTES_API_LIMITS.DEFAULT_BATCH_WINDOW_MS))
  );
  const maxBatchSize = Math.max(
    1,
    Math.min(
      QUOTES_API_LIMITS.MAX_SYMBOLS_PER_REQUEST,
      Math.floor(options?.maxBatchSize ?? QUOTES_API_LIMITS.MAX_SYMBOLS_PER_REQUEST)
    )
  );

  const queue: PendingBatchWaiter[] = [];
  const queuedSymbols = new Set<string>();
  let flushTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  let destroyed = false;

  function clearScheduledTimer(): void {
    if (flushTimer !== null) {
      globalThis.clearTimeout(flushTimer);
      flushTimer = null;
    }
  }

  function removeWaiterFromQueue(target: PendingBatchWaiter): void {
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
    const includeAtm = activeWaiters.some((w) => w.includeAtm);

    try {
      const result = await fetchQuotesBySymbols(symbolsToFetch, {
        includeAtm,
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

        const quote = result.quotes[waiter.canonicalSymbol] ?? null;
        const atmPremium = waiter.includeAtm
          ? (result.atmPremiums[waiter.canonicalSymbol] ?? null)
          : null;

        waiter.resolve({
          symbol: waiter.canonicalSymbol,
          requestedSymbol: waiter.requestedSymbol,
          quote,
          atmPremium,
          missing: quote === null,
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
      readonly includeAtm?: boolean;
      readonly signal?: AbortSignal | null;
    }
  ): Promise<QuoteBatchItemResult> {
    if (destroyed) {
      return Promise.reject(new Error('QuoteBatchLoader has been destroyed.'));
    }

    if (callOpts?.signal?.aborted) {
      return Promise.reject(
        callOpts.signal.reason ?? new Error('Quote batch load aborted.')
      );
    }

    const requestedSymbol =
      typeof rawSymbol === 'string' ? rawSymbol.trim() : '';
    const canonicalSymbol = resolveUniverseQuoteSymbol(requestedSymbol);

    if (!canonicalSymbol) {
      return Promise.resolve({
        symbol: requestedSymbol.toUpperCase(),
        requestedSymbol,
        quote: null,
        atmPremium: null,
        missing: true,
        fetchedAt: Date.now(),
        fromCache: false,
        notModified: false,
        status: 404,
      });
    }

    return new Promise<QuoteBatchItemResult>((resolve, reject) => {
      const signal = callOpts?.signal;
      let waiterRef: PendingBatchWaiter | null = null;

      const onAbort = (): void => {
        if (!waiterRef || waiterRef.settled) {
          return;
        }
        waiterRef.settled = true;
        waiterRef.detachAbort();
        removeWaiterFromQueue(waiterRef);
        reject(signal?.reason ?? new Error('Quote batch load aborted.'));
      };

      const detachAbort = (): void => {
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
      };

      waiterRef = {
        requestedSymbol,
        canonicalSymbol,
        includeAtm: Boolean(callOpts?.includeAtm),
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
    const destroyErr = new Error('QuoteBatchLoader destroyed before flush.');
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
 * Low-priority background warm-up for `/api/quotes` that never throws to UI.
 */
export async function prefetchAllQuotes(
  options?: QuotesFetchOptions
): Promise<NormalizedQuotesResult | null> {
  const includeAtm = Boolean(options?.includeAtm);
  const res = await prefetchJson<QuotesApiResponse>(API_ENDPOINTS.QUOTES, {
    query: includeAtm ? { includeAtm: 1 } : undefined,
    ttlMs: options?.ttlMs ?? QUOTES_API_LIMITS.DEFAULT_FULL_TTL_MS,
    staleWhileRevalidateMs:
      options?.staleWhileRevalidateMs ?? QUOTES_API_LIMITS.DEFAULT_FULL_SWR_MS,
    timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.QUOTES,
    signal: options?.signal,
    tags: buildQuotesTags(includeAtm),
  });

  if (!res) {
    return null;
  }

  return normalizeQuotesEnvelope({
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
 * Evicts cached quote entries globally (`invalidateQuotesCache()`) or strictly
 * for one resolved symbol (`invalidateQuotesCache('RELIANCE')`) in O(K) time.
 */
export function invalidateQuotesCache(symbol?: string): number {
  if (typeof symbol === 'string' && symbol.trim()) {
    const canonical =
      resolveUniverseQuoteSymbol(symbol) ?? symbol.trim().toUpperCase();
    return invalidateCacheTag(symbolTag(canonical));
  }
  return invalidateCacheTag(CACHE_TAGS.QUOTES);
}

// ============================================================================
// SYSTEM HEALTH (/health) & DIAGNOSTICS (/api/status) TRANSPORT BRIDGE
// ============================================================================

/**
 * Uncached live liveness probe targeting `GET /health` (mirrors Render probe).
 */
export async function fetchHealthProbe(
  signal?: AbortSignal | null
): Promise<{
  readonly data: HealthProbeResponse;
  readonly status: number;
  readonly latencyMs: number;
}> {
  const startedAt = Date.now();
  const res = await fetchJsonNoCache<HealthProbeResponse>(API_ENDPOINTS.HEALTH, {
    method: 'GET',
    timeoutMs: API_TIMEOUTS.HEALTH,
    signal,
    disableRetry: true,
  });

  return {
    data: res.data,
    status: res.status,
    latencyMs: Math.max(0, Date.now() - startedAt),
  };
}

/**
 * Lightweight diagnostics fetcher (`GET /api/status?compact=1`) designed for
 * `HEADER_SHELL` live connection pills, token indicator, and latency badges.
 */
export async function fetchCompactStatus(
  options?: Omit<StatusFetchOptions, 'verify'>
): Promise<{
  readonly data: CompactStatusApiResponse;
  readonly fromCache: boolean;
  readonly fetchedAt: number;
}> {
  const res = await cachedGetJson<CompactStatusApiResponse>(
    API_ENDPOINTS.STATUS,
    {
      query: { compact: 1 },
      ttlMs: 4_000,
      staleWhileRevalidateMs: 8_000,
      timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.STATUS,
      forceRefresh: options?.forceRefresh,
      signal: options?.signal,
      tags: [CACHE_TAGS.STATUS],
    }
  );

  return {
    data: res.data,
    fromCache: res.fromCache,
    fetchedAt: res.fetchedAt,
  };
}

/**
 * Full diagnostics fetcher (`GET /api/status`) for `PROFILE_PAGE` & System
 * Diagnostics Panel. Pass `{ verify: true }` to trigger cooldown-guarded
 * live Upstox `/v2/user/profile` token verification (`?verify=1`).
 */
export async function fetchFullStatus(
  options?: StatusFetchOptions
): Promise<{
  readonly data: FullStatusApiResponse;
  readonly fromCache: boolean;
  readonly fetchedAt: number;
}> {
  const verify = Boolean(options?.verify);

  if (verify) {
    const res = await fetchJsonNoCache<FullStatusApiResponse>(
      API_ENDPOINTS.STATUS,
      {
        method: 'GET',
        query: { verify: 1 },
        timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.STATUS,
        signal: options?.signal,
        disableRetry: true,
      }
    );
    return {
      data: res.data,
      fromCache: false,
      fetchedAt: res.fetchedAt,
    };
  }

  const res = await cachedGetJson<FullStatusApiResponse>(API_ENDPOINTS.STATUS, {
    ttlMs: 5_000,
    staleWhileRevalidateMs: 10_000,
    timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.STATUS,
    forceRefresh: options?.forceRefresh,
    signal: options?.signal,
    tags: [CACHE_TAGS.STATUS],
  });

  return {
    data: res.data,
    fromCache: res.fromCache,
    fetchedAt: res.fetchedAt,
  };
}

export type { RequestCacheError };
