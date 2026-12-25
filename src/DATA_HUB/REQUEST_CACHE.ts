// src/DATA_HUB/REQUEST_CACHE.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/REQUEST_CACHE.ts — STEP 01 (FILE 02/19)
 * GET DEDUPLICATION, BOUNDED O(1) LRU + SWR CACHE, ETAG 304 & GENERATION EPOCH
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the unified HTTP transport and response cache layer for every
 *   `DATA_HUB` fetcher communicating with `server/INDEX.mjs`:
 *     - In-flight GET request deduplication with ref-counted `AbortSignal`
 *       management and pre-aborted caller guard (zero orphan background fetches).
 *     - Bounded O(1) LRU cache with both entry-count and estimated-byte caps.
 *     - Stale-While-Revalidate (SWR) serving with deduplicated background refresh.
 *     - RFC 9110 weak ETag storage, conditional `If-None-Match` headers, and
 *       zero-parse `304 Not Modified` freshness renewal.
 *     - Generation-epoch stale-writeback guard + O(K) reverse tag index:
 *       `invalidateKey`, `invalidateTag`, `invalidatePrefix`, and `clear`
 *       detach active flights immediately and prevent older responses from
 *       writing stale payloads back into the LRU store.
 *     - Smart retry orchestration wired to `apiRetryBudget`, `Retry-After`,
 *       and backend error-code classification (never retries `NO_UPSTOX_TOKEN`
 *       or `TOKEN_EXPIRED` 503s), plus Cloudflare SPA HTML-leak detection.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./API_CONFIG` (URL builders, CORS header guard, timeouts,
 *              retry budget, backoff math, and abort signal helpers).
 *   - Exports: `RequestCacheError`, `isRequestCacheError`, `CACHE_TAGS`,
 *              `symbolTag`, `buildRequestCacheKey`, `createRequestCache`,
 *              `requestCache`, `cachedGetJson`, `fetchJsonNoCache`,
 *              `prefetchJson`, `invalidateCacheKey`, `invalidateCacheTag`,
 *              `invalidateCachePrefix`, `clearRequestCache`,
 *              `getRequestCacheStats`, and all TypeScript interfaces/types.
 *   - State:   Shared singleton `requestCache` holding bounded LRU `Map`,
 *              reverse `tagIndex` `Map<string, Set<string>>`, active `inFlight`
 *              deduplication map, generation epoch counter, and factual stats.
 *
 * Connected Modules:
 *   - Imports: `./API_CONFIG`
 *   - Used by: `UNIVERSE_STORE.ts`, `QUOTES_API.ts`, `OPTIONS_ATM_API.ts`,
 *              `OPTION_CHAIN_SERVICE.ts`, `CANDLES_API.ts`, `DATA_HUB_COORDINATOR.ts`,
 *              and downstream tabs via `@/DATA_HUB` barrel.
 * ============================================================================
 */

import {
  API_RETRY_CONFIG,
  API_TIMEOUTS,
  ApiUrlLengthError,
  apiRetryBudget,
  buildApiUrl,
  buildSafeHeaders,
  computeRetryDelayMs,
  createRequestSignal,
  extractServerResponseMeta,
  isAbortError,
  isIdempotentMethod,
  isRetryableStatus,
  isTimeoutAbortError,
  normalizeEndpointPath,
  serializeQueryParams,
} from './API_CONFIG';
import type {
  ApiQueryParams,
  HttpMethod,
  RetryBudget,
  ServerResponseMeta,
} from './API_CONFIG';

export type RequestCacheErrorCode =
  | 'ABORTED'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'HTTP_ERROR'
  | 'INVALID_JSON_RESPONSE'
  | 'SPA_HTML_FALLBACK'
  | 'URI_TOO_LONG'
  | 'NOT_MODIFIED_WITHOUT_CACHE';

export type CacheDataSource =
  | 'cache-fresh'
  | 'cache-stale'
  | 'network'
  | 'revalidated-304';

export interface CacheEntryMeta {
  readonly key: string;
  readonly url: string;
  readonly fetchedAt: number;
  readonly freshUntil: number;
  readonly staleUntil: number;
  readonly etag: string | null;
  readonly sizeBytes: number;
  readonly tags: readonly string[];
}

export interface CacheFetchResult<T> {
  readonly data: T;
  readonly key: string;
  readonly url: string;
  readonly status: number;
  readonly fromCache: boolean;
  readonly stale: boolean;
  readonly notModified: boolean;
  readonly deduped: boolean;
  readonly source: CacheDataSource;
  readonly fetchedAt: number;
  readonly ageMs: number;
  readonly attempts: number;
  readonly serverMeta: ServerResponseMeta;
}

export interface CacheFetchOptions {
  /** Query parameters serialized deterministically into the URL & cache key. */
  readonly query?: ApiQueryParams;
  /** Optional explicit cache key override (defaults to canonical normalized path+query). */
  readonly cacheKey?: string;
  /** Optional suffix appended to the canonical cache key for isolated views. */
  readonly keySuffix?: string;
  /** Optional base URL override (defaults to `API_BASE_URL`). */
  readonly baseUrl?: string;
  /** Freshness TTL in milliseconds before entry becomes stale (default: 5_000ms). */
  readonly ttlMs?: number;
  /** Additional SWR window in ms after `ttlMs` where stale data is returned immediately. */
  readonly staleWhileRevalidateMs?: number;
  /** Request abort timeout in ms (defaults to `API_TIMEOUTS.DEFAULT`). */
  readonly timeoutMs?: number;
  /** Optional caller `AbortSignal` (ref-counted across deduplicated subscribers). */
  readonly signal?: AbortSignal | null;
  /** CORS-safe headers (filtered via `buildSafeHeaders()`). */
  readonly headers?: Readonly<Record<string, string | null | undefined>>;
  /** Logical tags for O(K) selective invalidation (e.g. `CACHE_TAGS.QUOTES`). */
  readonly tags?: readonly string[];
  /** Bypass fresh/stale cache read and force a live network check. */
  readonly forceRefresh?: boolean;
  /** Maximum attempts including initial request (default: `API_RETRY_CONFIG.MAX_ATTEMPTS`). */
  readonly maxAttempts?: number;
  /** Disable automatic retries for this call even on transient 5xx/network errors. */
  readonly disableRetry?: boolean;
  /** Send stored ETag via `If-None-Match` when revalidating (default: true). */
  readonly useConditionalEtag?: boolean;
  /** Optional callback fired when a background SWR revalidation updates cached data. */
  readonly onRevalidateSuccess?: (result: CacheFetchResult<unknown>) => void;
  /** Optional callback fired if a background SWR revalidation fails. */
  readonly onRevalidateError?: (error: RequestCacheError) => void;
}

export interface UncachedFetchOptions {
  readonly method?: HttpMethod;
  readonly query?: ApiQueryParams;
  readonly baseUrl?: string;
  readonly body?: unknown;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal | null;
  readonly headers?: Readonly<Record<string, string | null | undefined>>;
  readonly maxAttempts?: number;
  readonly disableRetry?: boolean;
}

export interface RequestCacheConfig {
  /** Maximum distinct entries retained in the LRU cache (default: 256). */
  readonly maxEntries?: number;
  /** Maximum approximate memory budget across cached payloads (default: 16 MB). */
  readonly maxBytes?: number;
  /** Default freshness TTL in ms when not specified per request (default: 5_000ms). */
  readonly defaultTtlMs?: number;
  /** Default SWR grace window in ms (default: 20_000ms). */
  readonly defaultSwrMs?: number;
  /** Injectable fetch implementation (defaults to `globalThis.fetch`). */
  readonly fetchImpl?: typeof fetch;
  /** Injectable sliding-window retry budget (defaults to `apiRetryBudget`). */
  readonly retryBudget?: RetryBudget;
  /** Injectable clock for deterministic tests (defaults to `Date.now`). */
  readonly now?: () => number;
}

export interface RequestCacheStats {
  readonly entries: number;
  readonly maxEntries: number;
  readonly totalBytes: number;
  readonly maxBytes: number;
  readonly inFlightCount: number;
  readonly indexedTagCount: number;
  readonly cacheHitsFresh: number;
  readonly cacheHitsStale: number;
  readonly cacheMisses: number;
  readonly dedupedJoins: number;
  readonly networkRequests: number;
  readonly notModified304Count: number;
  readonly retryAttemptsCount: number;
  readonly evictionsCount: number;
  readonly invalidationsCount: number;
  readonly staleWritebacksDropped: number;
  readonly errorsCount: number;
}

export interface RequestCacheInstance {
  getJson: <T>(
    endpointPath: string,
    options?: CacheFetchOptions
  ) => Promise<CacheFetchResult<T>>;
  fetchNoCache: <T>(
    endpointPath: string,
    options?: UncachedFetchOptions
  ) => Promise<CacheFetchResult<T>>;
  prefetch: <T>(
    endpointPath: string,
    options?: CacheFetchOptions
  ) => Promise<CacheFetchResult<T> | null>;
  peek: <T>(key: string) => { data: T; meta: CacheEntryMeta; stale: boolean } | null;
  set: <T>(
    key: string,
    data: T,
    options?: {
      readonly url?: string;
      readonly ttlMs?: number;
      readonly staleWhileRevalidateMs?: number;
      readonly etag?: string | null;
      readonly tags?: readonly string[];
      readonly sizeBytes?: number;
    }
  ) => void;
  invalidateKey: (key: string) => boolean;
  invalidateTag: (tag: string) => number;
  invalidatePrefix: (prefix: string) => number;
  clear: (abortInFlight?: boolean) => void;
  getStats: () => RequestCacheStats;
}

/**
 * Typed error raised by `REQUEST_CACHE.ts` carrying HTTP status, backend
 * machine-readable error `code` (e.g. `NO_UPSTOX_TOKEN`, `TOKEN_EXPIRED`,
 * `QUOTES_WARMING`), `Retry-After` metadata, and retryability flags.
 */
export class RequestCacheError extends Error {
  readonly code: RequestCacheErrorCode;
  readonly status: number | null;
  readonly serverCode: string | null;
  readonly url: string;
  readonly attempts: number;
  readonly retryable: boolean;
  readonly retryAfterMs: number | null;
  readonly causeError: unknown;

  constructor(params: {
    readonly code: RequestCacheErrorCode;
    readonly message: string;
    readonly url: string;
    readonly status?: number | null;
    readonly serverCode?: string | null;
    readonly attempts?: number;
    readonly retryable?: boolean;
    readonly retryAfterMs?: number | null;
    readonly causeError?: unknown;
  }) {
    super(params.message);
    this.name = 'RequestCacheError';
    this.code = params.code;
    this.status = params.status ?? null;
    this.serverCode = params.serverCode ?? null;
    this.url = params.url;
    this.attempts = params.attempts ?? 1;
    this.retryable = params.retryable ?? false;
    this.retryAfterMs = params.retryAfterMs ?? null;
    this.causeError = params.causeError;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Type guard verifying whether an unknown caught value is a `RequestCacheError`.
 */
export function isRequestCacheError(error: unknown): error is RequestCacheError {
  return error instanceof RequestCacheError;
}

/** Canonical invalidation tags shared across all `DATA_HUB` services. */
export const CACHE_TAGS = Object.freeze({
  HEALTH: 'health',
  STATUS: 'status',
  QUOTES: 'quotes',
  INSTRUMENTS: 'instruments',
  OPTIONS_ATM: 'options:atm',
  OPTIONS_EXPIRIES: 'options:expiries',
  OPTIONS_CHAIN: 'options:chain',
  MARKET: 'market',
  CANDLES: 'candles',
  NEWS: 'news',
} as const);

export type CacheTag = (typeof CACHE_TAGS)[keyof typeof CACHE_TAGS];

/**
 * Builds a normalized per-symbol invalidation tag (e.g. `"symbol:NIFTY 50"`).
 */
export function symbolTag(symbol: string): string {
  return `symbol:${symbol.trim().toUpperCase()}`;
}

/**
 * Builds a deterministic canonical cache key from an endpoint path, sorted
 * query map, and optional view suffix so identical logical requests always
 * share a single LRU slot and in-flight promise.
 */
export function buildRequestCacheKey(
  endpointPath: string,
  query?: ApiQueryParams,
  keySuffix?: string
): string {
  const normalizedPath = normalizeEndpointPath(endpointPath);
  let keyQuery: ApiQueryParams | undefined = query;
  if (query && 'refresh' in query) {
    const filtered: Record<string, ApiQueryParams[string]> = {};
    for (const [k, v] of Object.entries(query)) {
      if (k !== 'refresh') {
        filtered[k] = v;
      }
    }
    keyQuery = filtered;
  }
  const queryString = serializeQueryParams(keyQuery);
  const baseKey = queryString ? `${normalizedPath}?${queryString}` : normalizedPath;
  const suffix = typeof keySuffix === 'string' ? keySuffix.trim() : '';
  return suffix ? `${baseKey}::${suffix}` : baseKey;
}

/**
 * Backend machine-readable error codes that represent configuration/auth/input
 * errors and MUST NOT trigger automatic retries even when HTTP status is 503.
 */
const NON_RETRYABLE_SERVER_CODES: ReadonlySet<string> = new Set([
  'NO_UPSTOX_TOKEN',
  'TOKEN_EXPIRED',
  'CORS_FORBIDDEN',
  'UNKNOWN_SYMBOL',
  'INVALID_SYMBOL',
  'INVALID_CATEGORY',
  'NO_VALID_SYMBOLS',
  'BAD_REQUEST',
  'URI_TOO_LONG',
  'METHOD_NOT_ALLOWED',
  'NOT_FOUND',
  'UNAUTHORIZED',
  'FORBIDDEN',
]);

const DEFAULT_MAX_ENTRIES = 256;
const DEFAULT_MAX_BYTES = 16 * 1024 * 1024;
const DEFAULT_TTL_MS = 5_000;
const DEFAULT_SWR_MS = 20_000;
const ENTRY_BASE_OVERHEAD_BYTES = 256;
interface ParsedServerErrorBody {
  readonly serverCode: string | null;
  readonly serverMessage: string | null;
}

interface NetworkFetchOutcome<T> {
  readonly data: T;
  readonly status: number;
  readonly notModified: boolean;
  readonly fetchedAt: number;
  readonly attempts: number;
  readonly sizeBytes: number;
  readonly serverMeta: ServerResponseMeta;
}

interface ConditionalSnapshot<T> {
  readonly data: T;
  readonly etag: string;
  readonly sizeBytes: number;
}

function estimateObjectBytes(value: unknown): number {
  const seen = new WeakSet<object>();
  let budgetNodes = 1_500;
  let bytes = ENTRY_BASE_OVERHEAD_BYTES;

  function walk(node: unknown): void {
    if (budgetNodes <= 0 || node === null || node === undefined) {
      return;
    }
    budgetNodes -= 1;

    const kind = typeof node;
    if (kind === 'string') {
      bytes += (node as string).length * 2 + 16;
      return;
    }
    if (kind === 'number' || kind === 'boolean') {
      bytes += 8;
      return;
    }
    if (kind !== 'object') {
      bytes += 16;
      return;
    }

    const obj = node as object;
    if (seen.has(obj)) {
      return;
    }
    seen.add(obj);

    if (Array.isArray(obj)) {
      bytes += 32;
      for (let i = 0; i < obj.length && budgetNodes > 0; i += 1) {
        walk(obj[i]);
      }
      return;
    }

    bytes += 48;
    const record = obj as Record<string, unknown>;
    for (const [k, v] of Object.entries(record)) {
      if (budgetNodes <= 0) {
        break;
      }
      bytes += k.length * 2 + 16;
      walk(v);
    }
  }

  walk(value);
  return bytes;
}

function parseServerErrorBody(rawText: string): ParsedServerErrorBody {
  const trimmed = rawText.trim();
  if (!trimmed || trimmed[0] !== '{') {
    return { serverCode: null, serverMessage: null };
  }
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const serverCode =
      typeof parsed.code === 'string' && parsed.code.trim().length > 0
        ? parsed.code.trim()
        : null;
    const serverMessage =
      typeof parsed.error === 'string' && parsed.error.trim().length > 0
        ? parsed.error.trim()
        : typeof parsed.message === 'string' && parsed.message.trim().length > 0
          ? parsed.message.trim()
          : null;
    return { serverCode, serverMessage };
  } catch {
    return { serverCode: null, serverMessage: null };
  }
}

function looksLikeHtmlDocument(contentType: string, rawText: string): boolean {
  const ct = contentType.toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml+xml')) {
    return true;
  }
  const head = rawText.slice(0, 128).trimStart().toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html');
}

function sleepWithSignal(delayMs: number, signal?: AbortSignal | null): Promise<void> {
  if (delayMs <= 0) {
    return Promise.resolve();
  }
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason ?? new Error('Request aborted during retry backoff.')
    );
  }

  return new Promise<void>((resolve, reject) => {
    let timerId: ReturnType<typeof globalThis.setTimeout> | null = null;

    const onAbort = (): void => {
      if (timerId !== null) {
        globalThis.clearTimeout(timerId);
        timerId = null;
      }
      reject(signal?.reason ?? new Error('Request aborted during retry backoff.'));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    timerId = globalThis.setTimeout(() => {
      timerId = null;
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      resolve();
    }, delayMs);
  });
}

async function executeHttpJson<T>(params: {
  readonly url: string;
  readonly method: HttpMethod;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal | null;
  readonly headers?: Readonly<Record<string, string | null | undefined>>;
  readonly body?: unknown;
  readonly maxAttempts: number;
  readonly disableRetry: boolean;
  readonly conditionalSnapshot: ConditionalSnapshot<T> | null;
  readonly fetchImpl: typeof fetch;
  readonly retryBudget: RetryBudget;
  readonly now: () => number;
  readonly onNetworkAttempt: () => void;
  readonly onRetryAttempt: () => void;
}): Promise<NetworkFetchOutcome<T>> {
  const {
    url,
    method,
    timeoutMs,
    signal,
    body,
    disableRetry,
    conditionalSnapshot,
    fetchImpl,
    retryBudget,
    now,
    onNetworkAttempt,
    onRetryAttempt,
  } = params;

  const canRetryMethod = !disableRetry && isIdempotentMethod(method);
  const totalAttempts = canRetryMethod
    ? Math.max(1, Math.min(5, Math.floor(params.maxAttempts)))
    : 1;

  const baseHeaders: Record<string, string | null | undefined> = {
    ...(params.headers ?? {}),
  };
  if (
    conditionalSnapshot &&
    method === 'GET' &&
    !baseHeaders['If-None-Match'] &&
    !baseHeaders['if-none-match']
  ) {
    baseHeaders['If-None-Match'] = conditionalSnapshot.etag;
  }

  let serializedBody: string | undefined;
  if (body !== undefined && method !== 'GET' && method !== 'HEAD') {
    if (typeof body === 'string') {
      serializedBody = body;
    } else {
      serializedBody = JSON.stringify(body);
      if (!baseHeaders['Content-Type'] && !baseHeaders['content-type']) {
        baseHeaders['Content-Type'] = 'application/json';
      }
    }
  }

  const safeHeaders = buildSafeHeaders(baseHeaders);
  retryBudget.recordRequest(now());

  let lastError: RequestCacheError | null = null;

  for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
    if (signal?.aborted) {
      throw new RequestCacheError({
        code: 'ABORTED',
        message: 'Request was aborted before dispatch.',
        url,
        attempts: attempt,
        retryable: false,
        causeError: signal.reason,
      });
    }

    onNetworkAttempt();
    const requestSignal = createRequestSignal(timeoutMs, signal);

    try {
      const response = await fetchImpl(url, {
        method,
        headers: safeHeaders,
        body: serializedBody,
        signal: requestSignal.signal,
        cache: 'no-store',
      });

      const responseTime = now();
      const serverMeta = extractServerResponseMeta(response.headers, responseTime);

      if (response.status === 304) {
        if (!conditionalSnapshot) {
          throw new RequestCacheError({
            code: 'NOT_MODIFIED_WITHOUT_CACHE',
            message: `Received 304 Not Modified for "${url}" without a cached snapshot.`,
            url,
            status: 304,
            attempts: attempt,
            retryable: false,
          });
        }

        const effectiveMeta: ServerResponseMeta = {
          ...serverMeta,
          etag: serverMeta.etag ?? conditionalSnapshot.etag,
        };

        return {
          data: conditionalSnapshot.data,
          status: 304,
          notModified: true,
          fetchedAt: responseTime,
          attempts: attempt,
          sizeBytes: conditionalSnapshot.sizeBytes,
          serverMeta: effectiveMeta,
        };
      }

      if (method === 'HEAD' && response.ok) {
        return {
          data: undefined as unknown as T,
          status: response.status,
          notModified: false,
          fetchedAt: responseTime,
          attempts: attempt,
          sizeBytes: ENTRY_BASE_OVERHEAD_BYTES,
          serverMeta,
        };
      }

      const rawText = await response.text();
      const contentType = response.headers.get('content-type') ?? '';

      if (!response.ok) {
        const parsedErr = parseServerErrorBody(rawText);
        const nonRetryableCode =
          parsedErr.serverCode !== null &&
          NON_RETRYABLE_SERVER_CODES.has(parsedErr.serverCode);

        const retryable =
          canRetryMethod &&
          !nonRetryableCode &&
          isRetryableStatus(response.status);

        const errorObj = new RequestCacheError({
          code: 'HTTP_ERROR',
          message:
            parsedErr.serverMessage ??
            `HTTP ${response.status} while requesting ${url}`,
          url,
          status: response.status,
          serverCode: parsedErr.serverCode,
          attempts: attempt,
          retryable,
          retryAfterMs: serverMeta.retryAfterMs,
        });

        if (
          retryable &&
          attempt < totalAttempts &&
          retryBudget.consumeRetry(now())
        ) {
          onRetryAttempt();
          const delayMs = computeRetryDelayMs(attempt, {
            retryAfterMs: serverMeta.retryAfterMs,
          });
          await sleepWithSignal(delayMs, signal);
          continue;
        }

        throw errorObj;
      }

      if (looksLikeHtmlDocument(contentType, rawText)) {
        throw new RequestCacheError({
          code: 'SPA_HTML_FALLBACK',
          message:
            'Received HTML document instead of API JSON (check VITE_API_BASE backend URL configuration).',
          url,
          status: response.status,
          attempts: attempt,
          retryable: false,
        });
      }

      let parsedData: T;
      try {
        parsedData = JSON.parse(rawText) as T;
      } catch (parseErr) {
        throw new RequestCacheError({
          code: 'INVALID_JSON_RESPONSE',
          message: `Malformed JSON payload returned from ${url}.`,
          url,
          status: response.status,
          attempts: attempt,
          retryable: false,
          causeError: parseErr,
        });
      }

      return {
        data: parsedData,
        status: response.status,
        notModified: false,
        fetchedAt: responseTime,
        attempts: attempt,
        sizeBytes: rawText.length * 2 + ENTRY_BASE_OVERHEAD_BYTES,
        serverMeta,
      };
    } catch (caught) {
      if (isRequestCacheError(caught)) {
        throw caught;
      }

      if (signal?.aborted) {
        throw new RequestCacheError({
          code: 'ABORTED',
          message: 'Request aborted by caller.',
          url,
          attempts: attempt,
          retryable: false,
          causeError: caught,
        });
      }

      const timedOut = requestSignal.didTimeout() || isTimeoutAbortError(caught);
      if (isAbortError(caught) && !timedOut) {
        throw new RequestCacheError({
          code: 'ABORTED',
          message: 'Request aborted.',
          url,
          attempts: attempt,
          retryable: false,
          causeError: caught,
        });
      }

      const retryable = canRetryMethod;
      lastError = new RequestCacheError({
        code: timedOut ? 'TIMEOUT' : 'NETWORK_ERROR',
        message: timedOut
          ? `Request timed out after ${timeoutMs}ms (${url}).`
          : caught instanceof Error && caught.message
            ? caught.message
            : `Network failure while requesting ${url}.`,
        url,
        attempts: attempt,
        retryable,
        causeError: caught,
      });

      if (
        retryable &&
        attempt < totalAttempts &&
        retryBudget.consumeRetry(now())
      ) {
        onRetryAttempt();
        const delayMs = computeRetryDelayMs(attempt);
        await sleepWithSignal(delayMs, signal);
        continue;
      }

      throw lastError;
    } finally {
      requestSignal.cleanup();
    }
  }

  throw (
    lastError ??
    new RequestCacheError({
      code: 'NETWORK_ERROR',
      message: `Exhausted retry attempts for ${url}.`,
      url,
      attempts: totalAttempts,
      retryable: false,
    })
  );
}
interface CacheRecord<T> {
  readonly key: string;
  readonly url: string;
  readonly data: T;
  readonly fetchedAt: number;
  readonly freshUntil: number;
  readonly staleUntil: number;
  readonly etag: string | null;
  readonly sizeBytes: number;
  readonly tags: ReadonlySet<string>;
  readonly serverMeta: ServerResponseMeta;
}

interface FlightEpochState {
  readonly startedGlobalGeneration: number;
  invalidated: boolean;
}

interface InFlightRecord<T> {
  readonly key: string;
  readonly url: string;
  readonly controller: AbortController;
  readonly promise: Promise<CacheFetchResult<T>>;
  readonly tags: ReadonlySet<string>;
  readonly epoch: FlightEpochState;
  refCount: number;
  backgroundRetained: boolean;
}

/**
 * Creates an isolated, bounded O(1) LRU + SWR HTTP JSON cache instance with
 * in-flight GET deduplication, pre-aborted caller guard, ref-counted abort,
 * weak ETag `304 Not Modified` revalidation, O(K) tag invalidation, and
 * generation-epoch protection against stale in-flight write-backs.
 */
export function createRequestCache(
  config?: RequestCacheConfig
): RequestCacheInstance {
  const maxEntries = Math.max(
    16,
    Math.floor(config?.maxEntries ?? DEFAULT_MAX_ENTRIES)
  );
  const maxBytes = Math.max(
    256 * 1024,
    Math.floor(config?.maxBytes ?? DEFAULT_MAX_BYTES)
  );
  const defaultTtlMs = Math.max(
    0,
    Math.floor(config?.defaultTtlMs ?? DEFAULT_TTL_MS)
  );
  const defaultSwrMs = Math.max(
    0,
    Math.floor(config?.defaultSwrMs ?? DEFAULT_SWR_MS)
  );
  const retryBudget = config?.retryBudget ?? apiRetryBudget;
  const now = config?.now ?? Date.now;

  const resolveFetch = (): typeof fetch => {
    if (config?.fetchImpl) {
      return config.fetchImpl;
    }
    if (typeof globalThis.fetch !== 'function') {
      throw new Error('Global fetch API is unavailable in this runtime.');
    }
    return globalThis.fetch.bind(globalThis);
  };

  /** Insertion-ordered LRU store (oldest at head, most-recently-used at tail). */
  const entries = new Map<string, CacheRecord<unknown>>();
  /** Reverse index mapping logical tags -> Set of cache keys for O(K) invalidation. */
  const tagIndex = new Map<string, Set<string>>();
  /** Active deduplicated in-flight GET requests keyed by canonical cache key. */
  const inFlight = new Map<string, InFlightRecord<unknown>>();

  let totalBytes = 0;
  let globalGeneration = 0;

  const stats = {
    cacheHitsFresh: 0,
    cacheHitsStale: 0,
    cacheMisses: 0,
    dedupedJoins: 0,
    networkRequests: 0,
    notModified304Count: 0,
    retryAttemptsCount: 0,
    evictionsCount: 0,
    invalidationsCount: 0,
    staleWritebacksDropped: 0,
    errorsCount: 0,
  };

  function normalizeTags(rawTags?: readonly string[]): Set<string> {
    const out = new Set<string>();
    if (!rawTags) {
      return out;
    }
    for (const raw of rawTags) {
      const cleaned = typeof raw === 'string' ? raw.trim() : '';
      if (cleaned) {
        out.add(cleaned);
      }
    }
    return out;
  }

  function unindexRecordTags(record: CacheRecord<unknown>): void {
    for (const tag of record.tags) {
      const bucket = tagIndex.get(tag);
      if (!bucket) {
        continue;
      }
      bucket.delete(record.key);
      if (bucket.size === 0) {
        tagIndex.delete(tag);
      }
    }
  }

  function indexRecordTags(record: CacheRecord<unknown>): void {
    for (const tag of record.tags) {
      let bucket = tagIndex.get(tag);
      if (!bucket) {
        bucket = new Set<string>();
        tagIndex.set(tag, bucket);
      }
      bucket.add(record.key);
    }
  }

  function deleteEntryInternal(key: string): boolean {
    const existing = entries.get(key);
    if (!existing) {
      return false;
    }
    entries.delete(key);
    totalBytes = Math.max(0, totalBytes - existing.sizeBytes);
    unindexRecordTags(existing);
    return true;
  }

  /**
   * Marks an active in-flight GET as invalidated and detaches it from the
   * deduplication table so subsequent callers fetch fresh data immediately,
   * while preventing the superseded response from overwriting the LRU cache.
   */
  function invalidateInFlightKey(key: string): boolean {
    const active = inFlight.get(key);
    if (!active) {
      return false;
    }
    active.epoch.invalidated = true;
    inFlight.delete(key);
    return true;
  }

  function touchEntry(record: CacheRecord<unknown>): void {
    entries.delete(record.key);
    entries.set(record.key, record);
  }

  function evictIfNeeded(protectedKey?: string): void {
    if (entries.size <= maxEntries && totalBytes <= maxBytes) {
      return;
    }
    for (const candidateKey of entries.keys()) {
      if (entries.size <= maxEntries && totalBytes <= maxBytes) {
        break;
      }
      if (candidateKey === protectedKey && entries.size > 1) {
        continue;
      }
      if (deleteEntryInternal(candidateKey)) {
        stats.evictionsCount += 1;
      }
    }
  }

  function storeRecord<T>(record: CacheRecord<T>): void {
    if (record.sizeBytes > maxBytes) {
      deleteEntryInternal(record.key);
      return;
    }

    if (entries.has(record.key)) {
      deleteEntryInternal(record.key);
    }
    entries.set(record.key, record as CacheRecord<unknown>);
    totalBytes += record.sizeBytes;
    indexRecordTags(record as CacheRecord<unknown>);
    evictIfNeeded(record.key);
  }

  function toEntryMeta(record: CacheRecord<unknown>): CacheEntryMeta {
    return {
      key: record.key,
      url: record.url,
      fetchedAt: record.fetchedAt,
      freshUntil: record.freshUntil,
      staleUntil: record.staleUntil,
      etag: record.etag,
      sizeBytes: record.sizeBytes,
      tags: [...record.tags],
    };
  }

  function attachCaller<T>(
    flight: InFlightRecord<T>,
    callerSignal: AbortSignal | null | undefined,
    deduped: boolean
  ): Promise<CacheFetchResult<T>> {
    if (callerSignal?.aborted) {
      return Promise.reject(
        new RequestCacheError({
          code: 'ABORTED',
          message: 'Request aborted by caller.',
          url: flight.url,
          attempts: 0,
          retryable: false,
          causeError: callerSignal.reason,
        })
      );
    }

    flight.refCount += 1;

    return new Promise<CacheFetchResult<T>>((resolve, reject) => {
      let settled = false;

      const releaseRef = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (callerSignal) {
          callerSignal.removeEventListener('abort', onCallerAbort);
        }
        flight.refCount = Math.max(0, flight.refCount - 1);
      };

      const onCallerAbort = (): void => {
        if (settled) {
          return;
        }
        releaseRef();
        if (flight.refCount === 0 && !flight.backgroundRetained) {
          if (inFlight.get(flight.key) === (flight as InFlightRecord<unknown>)) {
            inFlight.delete(flight.key);
          }
          if (!flight.controller.signal.aborted) {
            flight.controller.abort(callerSignal?.reason);
          }
        }
        reject(
          new RequestCacheError({
            code: 'ABORTED',
            message: 'Request aborted by caller.',
            url: flight.url,
            attempts: 0,
            retryable: false,
            causeError: callerSignal?.reason,
          })
        );
      };

      if (callerSignal) {
        callerSignal.addEventListener('abort', onCallerAbort, { once: true });
      }

      flight.promise.then(
        (result) => {
          if (settled) {
            return;
          }
          releaseRef();
          resolve(deduped ? { ...result, deduped: true } : result);
        },
        (err: unknown) => {
          if (settled) {
            return;
          }
          releaseRef();
          reject(err);
        }
      );
    });
  }

  function startInFlightGet<T>(params: {
    readonly key: string;
    readonly url: string;
    readonly ttlMs: number;
    readonly swrMs: number;
    readonly timeoutMs: number;
    readonly headers?: Readonly<Record<string, string | null | undefined>>;
    readonly tags: Set<string>;
    readonly maxAttempts: number;
    readonly disableRetry: boolean;
    readonly conditionalSnapshot: ConditionalSnapshot<T> | null;
    readonly backgroundRetained: boolean;
  }): InFlightRecord<T> {
    const controller = new AbortController();
    const epoch: FlightEpochState = {
      startedGlobalGeneration: globalGeneration,
      invalidated: false,
    };

    const promise = executeHttpJson<T>({
      url: params.url,
      method: 'GET',
      timeoutMs: params.timeoutMs,
      signal: controller.signal,
      headers: params.headers,
      maxAttempts: params.maxAttempts,
      disableRetry: params.disableRetry,
      conditionalSnapshot: params.conditionalSnapshot,
      fetchImpl: resolveFetch(),
      retryBudget,
      now,
      onNetworkAttempt: () => {
        stats.networkRequests += 1;
      },
      onRetryAttempt: () => {
        stats.retryAttemptsCount += 1;
      },
    })
      .then((outcome): CacheFetchResult<T> => {
        if (outcome.notModified) {
          stats.notModified304Count += 1;
        }

        const isStaleWriteback =
          epoch.invalidated || epoch.startedGlobalGeneration !== globalGeneration;

        if (isStaleWriteback) {
          stats.staleWritebacksDropped += 1;
        } else if (
          params.ttlMs > 0 ||
          params.swrMs > 0 ||
          outcome.serverMeta.etag !== null
        ) {
          const freshUntil = outcome.fetchedAt + params.ttlMs;
          const staleUntil = freshUntil + params.swrMs;
          const existing = entries.get(params.key);
          const mergedTags = new Set<string>(params.tags);
          if (existing) {
            for (const t of existing.tags) {
              mergedTags.add(t);
            }
          }

          storeRecord<T>({
            key: params.key,
            url: params.url,
            data: outcome.data,
            fetchedAt: outcome.fetchedAt,
            freshUntil,
            staleUntil,
            etag: outcome.serverMeta.etag,
            sizeBytes: outcome.sizeBytes,
            tags: mergedTags,
            serverMeta: outcome.serverMeta,
          });
        }

        return {
          data: outcome.data,
          key: params.key,
          url: params.url,
          status: outcome.status,
          fromCache: false,
          stale: false,
          notModified: outcome.notModified,
          deduped: false,
          source: outcome.notModified ? 'revalidated-304' : 'network',
          fetchedAt: outcome.fetchedAt,
          ageMs: 0,
          attempts: outcome.attempts,
          serverMeta: outcome.serverMeta,
        };
      })
      .catch((err: unknown) => {
        stats.errorsCount += 1;
        throw err;
      })
      .finally(() => {
        const active = inFlight.get(params.key);
        if (active && active.controller === controller) {
          inFlight.delete(params.key);
        }
      });

    const record: InFlightRecord<T> = {
      key: params.key,
      url: params.url,
      controller,
      promise,
      tags: params.tags,
      epoch,
      refCount: 0,
      backgroundRetained: params.backgroundRetained,
    };

    inFlight.set(params.key, record as InFlightRecord<unknown>);
    return record;
  }

  async function getJson<T>(
    endpointPath: string,
    options?: CacheFetchOptions
  ): Promise<CacheFetchResult<T>> {
    // Pre-aborted caller guard: reject immediately before launching any fetch.
    if (options?.signal?.aborted) {
      throw new RequestCacheError({
        code: 'ABORTED',
        message: 'Request aborted by caller before dispatch.',
        url: endpointPath,
        attempts: 0,
        retryable: false,
        causeError: options.signal.reason,
      });
    }

    const key =
      options?.cacheKey?.trim() ||
      buildRequestCacheKey(endpointPath, options?.query, options?.keySuffix);

    let url: string;
    try {
      url = buildApiUrl(endpointPath, options?.query, {
        baseUrl: options?.baseUrl,
      });
    } catch (err) {
      stats.errorsCount += 1;
      if (err instanceof ApiUrlLengthError) {
        throw new RequestCacheError({
          code: 'URI_TOO_LONG',
          message: err.message,
          url: endpointPath,
          status: 414,
          serverCode: err.code,
          attempts: 0,
          retryable: false,
          causeError: err,
        });
      }
      throw err;
    }

    const ttlMs = Math.max(0, options?.ttlMs ?? defaultTtlMs);
    const swrMs = Math.max(0, options?.staleWhileRevalidateMs ?? defaultSwrMs);
    const timeoutMs = options?.timeoutMs ?? API_TIMEOUTS.DEFAULT;
    const forceRefresh = Boolean(options?.forceRefresh);
    const useConditionalEtag = options?.useConditionalEtag !== false;
    const maxAttempts = options?.maxAttempts ?? API_RETRY_CONFIG.MAX_ATTEMPTS;
    const disableRetry = Boolean(options?.disableRetry);
    const tags = normalizeTags(options?.tags);

    const existing = entries.get(key) as CacheRecord<T> | undefined;
    const currentNow = now();

    // 1. Fresh cache hit -> zero network traffic
    if (!forceRefresh && existing && currentNow < existing.freshUntil) {
      touchEntry(existing as CacheRecord<unknown>);
      stats.cacheHitsFresh += 1;
      return {
        data: existing.data,
        key,
        url: existing.url,
        status: 200,
        fromCache: true,
        stale: false,
        notModified: false,
        deduped: false,
        source: 'cache-fresh',
        fetchedAt: existing.fetchedAt,
        ageMs: Math.max(0, currentNow - existing.fetchedAt),
        attempts: 0,
        serverMeta: existing.serverMeta,
      };
    }

    // 2. Stale-While-Revalidate hit -> instant stale response + single background refresh
    if (!forceRefresh && existing && currentNow < existing.staleUntil) {
      touchEntry(existing as CacheRecord<unknown>);
      stats.cacheHitsStale += 1;

      const existingFlight = inFlight.get(key) as InFlightRecord<T> | undefined;
      if (existingFlight) {
        existingFlight.backgroundRetained = true;
      } else {
        const snapshot: ConditionalSnapshot<T> | null =
          useConditionalEtag && existing.etag
            ? {
                data: existing.data,
                etag: existing.etag,
                sizeBytes: existing.sizeBytes,
              }
            : null;

        const bgFlight = startInFlightGet<T>({
          key,
          url,
          ttlMs,
          swrMs,
          timeoutMs,
          headers: options?.headers,
          tags,
          maxAttempts,
          disableRetry,
          conditionalSnapshot: snapshot,
          backgroundRetained: true,
        });

        bgFlight.promise.then(
          (res) => {
            options?.onRevalidateSuccess?.(res as CacheFetchResult<unknown>);
          },
          (err: unknown) => {
            if (isRequestCacheError(err)) {
              options?.onRevalidateError?.(err);
            }
          }
        );
      }

      return {
        data: existing.data,
        key,
        url: existing.url,
        status: 200,
        fromCache: true,
        stale: true,
        notModified: false,
        deduped: false,
        source: 'cache-stale',
        fetchedAt: existing.fetchedAt,
        ageMs: Math.max(0, currentNow - existing.fetchedAt),
        attempts: 0,
        serverMeta: existing.serverMeta,
      };
    }

    // 3. Cache miss / expired / forceRefresh -> join active in-flight GET if present
    stats.cacheMisses += 1;

    const activeFlight = inFlight.get(key) as InFlightRecord<T> | undefined;
    if (activeFlight) {
      stats.dedupedJoins += 1;
      return attachCaller(activeFlight, options?.signal, true);
    }

    // 4. Launch fresh deduplicated network fetch (with ETag conditional validation if retained)
    const conditionalSnapshot: ConditionalSnapshot<T> | null =
      !forceRefresh && useConditionalEtag && existing?.etag
        ? {
            data: existing.data,
            etag: existing.etag,
            sizeBytes: existing.sizeBytes,
          }
        : null;

    const flight = startInFlightGet<T>({
      key,
      url,
      ttlMs,
      swrMs,
      timeoutMs,
      headers: options?.headers,
      tags,
      maxAttempts,
      disableRetry,
      conditionalSnapshot,
      backgroundRetained: false,
    });

    return attachCaller(flight, options?.signal, false);
  }

  async function fetchNoCache<T>(
    endpointPath: string,
    options?: UncachedFetchOptions
  ): Promise<CacheFetchResult<T>> {
    if (options?.signal?.aborted) {
      throw new RequestCacheError({
        code: 'ABORTED',
        message: 'Request aborted by caller before dispatch.',
        url: endpointPath,
        attempts: 0,
        retryable: false,
        causeError: options.signal.reason,
      });
    }

    const method: HttpMethod = options?.method ?? 'GET';
    const key = buildRequestCacheKey(endpointPath, options?.query);

    let url: string;
    try {
      url = buildApiUrl(endpointPath, options?.query, {
        baseUrl: options?.baseUrl,
      });
    } catch (err) {
      stats.errorsCount += 1;
      if (err instanceof ApiUrlLengthError) {
        throw new RequestCacheError({
          code: 'URI_TOO_LONG',
          message: err.message,
          url: endpointPath,
          status: 414,
          serverCode: err.code,
          attempts: 0,
          retryable: false,
          causeError: err,
        });
      }
      throw err;
    }

    try {
      const outcome = await executeHttpJson<T>({
        url,
        method,
        timeoutMs: options?.timeoutMs ?? API_TIMEOUTS.DEFAULT,
        signal: options?.signal,
        headers: options?.headers,
        body: options?.body,
        maxAttempts: options?.maxAttempts ?? API_RETRY_CONFIG.MAX_ATTEMPTS,
        disableRetry: Boolean(options?.disableRetry),
        conditionalSnapshot: null,
        fetchImpl: resolveFetch(),
        retryBudget,
        now,
        onNetworkAttempt: () => {
          stats.networkRequests += 1;
        },
        onRetryAttempt: () => {
          stats.retryAttemptsCount += 1;
        },
      });

      return {
        data: outcome.data,
        key,
        url,
        status: outcome.status,
        fromCache: false,
        stale: false,
        notModified: false,
        deduped: false,
        source: 'network',
        fetchedAt: outcome.fetchedAt,
        ageMs: 0,
        attempts: outcome.attempts,
        serverMeta: outcome.serverMeta,
      };
    } catch (err) {
      stats.errorsCount += 1;
      throw err;
    }
  }

  async function prefetch<T>(
    endpointPath: string,
    options?: CacheFetchOptions
  ): Promise<CacheFetchResult<T> | null> {
    try {
      return await getJson<T>(endpointPath, options);
    } catch {
      return null;
    }
  }

  function peek<T>(
    key: string
  ): { data: T; meta: CacheEntryMeta; stale: boolean } | null {
    const record = entries.get(key) as CacheRecord<T> | undefined;
    if (!record) {
      return null;
    }
    const currentNow = now();
    if (currentNow >= record.staleUntil) {
      return null;
    }
    return {
      data: record.data,
      meta: toEntryMeta(record as CacheRecord<unknown>),
      stale: currentNow >= record.freshUntil,
    };
  }

  function set<T>(
    key: string,
    data: T,
    options?: {
      readonly url?: string;
      readonly ttlMs?: number;
      readonly staleWhileRevalidateMs?: number;
      readonly etag?: string | null;
      readonly tags?: readonly string[];
      readonly sizeBytes?: number;
    }
  ): void {
    const cleanKey = key.trim();
    if (!cleanKey) {
      return;
    }
    const currentNow = now();
    const ttlMs = Math.max(0, options?.ttlMs ?? defaultTtlMs);
    const swrMs = Math.max(0, options?.staleWhileRevalidateMs ?? defaultSwrMs);
    const sizeBytes =
      typeof options?.sizeBytes === 'number' && options.sizeBytes > 0
        ? Math.floor(options.sizeBytes)
        : estimateObjectBytes(data);

    // Prevent any older in-flight GET for this key from overwriting manual set().
    invalidateInFlightKey(cleanKey);

    storeRecord<T>({
      key: cleanKey,
      url: options?.url ?? cleanKey,
      data,
      fetchedAt: currentNow,
      freshUntil: currentNow + ttlMs,
      staleUntil: currentNow + ttlMs + swrMs,
      etag: options?.etag ?? null,
      sizeBytes,
      tags: normalizeTags(options?.tags),
      serverMeta: {
        etag: options?.etag ?? null,
        retryAfterMs: null,
        refreshThrottled: false,
        contentEncoding: null,
      },
    });
  }

  function invalidateKey(key: string): boolean {
    const removedEntry = deleteEntryInternal(key);
    const detachedFlight = invalidateInFlightKey(key);
    if (removedEntry || detachedFlight) {
      stats.invalidationsCount += 1;
    }
    return removedEntry || detachedFlight;
  }

  function invalidateTag(tag: string): number {
    const cleanTag = tag.trim();
    if (!cleanTag) {
      return 0;
    }

    let count = 0;
    const keys = tagIndex.get(cleanTag);
    if (keys && keys.size > 0) {
      for (const key of [...keys]) {
        const removed = deleteEntryInternal(key);
        const detached = invalidateInFlightKey(key);
        if (removed || detached) {
          count += 1;
        }
      }
    }

    // Also invalidate active cache-miss flights tagged with `cleanTag`.
    for (const [key, flight] of [...inFlight.entries()]) {
      if (flight.tags.has(cleanTag)) {
        invalidateInFlightKey(key);
        count += 1;
      }
    }

    stats.invalidationsCount += count;
    return count;
  }

  function invalidatePrefix(prefix: string): number {
    const cleanPrefix = prefix.trim();
    if (!cleanPrefix) {
      return 0;
    }

    let count = 0;
    for (const key of [...entries.keys()]) {
      if (key.startsWith(cleanPrefix)) {
        const removed = deleteEntryInternal(key);
        const detached = invalidateInFlightKey(key);
        if (removed || detached) {
          count += 1;
        }
      }
    }

    for (const key of [...inFlight.keys()]) {
      if (key.startsWith(cleanPrefix)) {
        invalidateInFlightKey(key);
        count += 1;
      }
    }

    stats.invalidationsCount += count;
    return count;
  }

  function clear(abortInFlight = false): void {
    globalGeneration += 1;
    entries.clear();
    tagIndex.clear();
    totalBytes = 0;

    for (const flight of inFlight.values()) {
      flight.epoch.invalidated = true;
      if (abortInFlight && !flight.controller.signal.aborted) {
        flight.controller.abort(new Error('Request cache cleared.'));
      }
    }
    inFlight.clear();
  }

  function getStats(): RequestCacheStats {
    return {
      entries: entries.size,
      maxEntries,
      totalBytes,
      maxBytes,
      inFlightCount: inFlight.size,
      indexedTagCount: tagIndex.size,
      ...stats,
    };
  }

  return {
    getJson,
    fetchNoCache,
    prefetch,
    peek,
    set,
    invalidateKey,
    invalidateTag,
    invalidatePrefix,
    clear,
    getStats,
  };
}

/** Shared singleton HTTP request deduplication & SWR cache for all `DATA_HUB` modules. */
export const requestCache: RequestCacheInstance = createRequestCache();

/** Executes a cached, deduplicated, ETag/SWR-enabled GET JSON call on `requestCache`. */
export function cachedGetJson<T>(
  endpointPath: string,
  options?: CacheFetchOptions
): Promise<CacheFetchResult<T>> {
  return requestCache.getJson<T>(endpointPath, options);
}

/** Executes a direct uncached JSON request (e.g. `POST /api/instruments/sync`). */
export function fetchJsonNoCache<T>(
  endpointPath: string,
  options?: UncachedFetchOptions
): Promise<CacheFetchResult<T>> {
  return requestCache.fetchNoCache<T>(endpointPath, options);
}

/** Warms a GET endpoint in the shared cache without propagating errors to UI callers. */
export function prefetchJson<T>(
  endpointPath: string,
  options?: CacheFetchOptions
): Promise<CacheFetchResult<T> | null> {
  return requestCache.prefetch<T>(endpointPath, options);
}

/** Evicts a single canonical key from the shared `requestCache`. */
export function invalidateCacheKey(key: string): boolean {
  return requestCache.invalidateKey(key);
}

/** Evicts all cached entries matching a logical tag in O(K) time. */
export function invalidateCacheTag(tag: string): number {
  return requestCache.invalidateTag(tag);
}

/** Evicts all cached entries whose canonical key starts with `prefix`. */
export function invalidateCachePrefix(prefix: string): number {
  return requestCache.invalidatePrefix(prefix);
}

/** Clears all entries in the shared `requestCache` (optionally aborting active flights). */
export function clearRequestCache(abortInFlight = false): void {
  requestCache.clear(abortInFlight);
}

/** Returns factual hit/miss/304/eviction/memory stats for the shared `requestCache`. */
export function getRequestCacheStats(): RequestCacheStats {
  return requestCache.getStats();
}
