// src/DATA_HUB/API_CONFIG.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/API_CONFIG.ts — STEP 01 (FILE 01/19)
 * CENTRAL API BASE URL, COMPLETE ROUTE REGISTRY, CORS GUARD, RETRY BUDGET & ABORT
 * ============================================================================
 *
 * Single Responsibility:
 *   Serve as the single source of truth for all frontend-to-backend HTTP/SSE
 *   configuration targeting `server/INDEX.mjs`:
 *     - Resolves and normalizes `API_BASE_URL` from Vite client env (`VITE_*`),
 *       stripping trailing slashes and trailing `/api` to prevent `/api/api/*`.
 *     - Declares all live static & dynamic backend endpoints (including
 *       `/api/options/atm/:symbol`, `/api/instruments/:symbol`, and
 *       `/api/instruments/sectors/:sector`).
 *     - Enforces backend hard limits (`MAX_URL_LENGTH = 2,048`, timeouts < 30s)
 *       and CORS-approved request/response headers.
 *     - Provides deterministic sorted query serialization, `Retry-After`
 *       parsing, full-jitter exponential backoff, a sliding-window retry
 *       budget, and zero-leak `AbortSignal` composition with timeout tracking.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `import.meta.env` (`VITE_API_BASE`, `VITE_API_BASE_URL`,
 *              `VITE_BACKEND_URL`), browser `window.location` (if present).
 *   - Exports: `API_ENV_KEYS`, `API_LIMITS`, `SERVER_CADENCES`, `API_HEADERS`,
 *              `API_TIMEOUTS`, `API_RETRY_CONFIG`, `API_ENDPOINTS`,
 *              `API_BASE_URL`, `ApiUrlLengthError`, `resolveApiBaseUrl`,
 *              `isCrossOriginApi`, `normalizeEndpointPath`,
 *              `encodePathSegment`, `serializeQueryParams`, `buildApiUrl`,
 *              `isAllowedRequestHeader`, `buildSafeHeaders`,
 *              `extractServerResponseMeta`, `isIdempotentMethod`,
 *              `isRetryableStatus`, `parseRetryAfterMs`,
 *              `computeRetryDelayMs`, `createRetryBudget`, `apiRetryBudget`,
 *              `composeAbortSignals`, `createRequestSignal`, `isAbortError`,
 *              `isTimeoutAbortError`, and all supporting TypeScript types.
 *   - State:   Single bounded O(1) fixed-bucket sliding-window retry budget
 *              (`apiRetryBudget`) with no timers or unbounded arrays.
 *
 * Connected Modules:
 *   - Imports: None (leaf foundation module — zero circular dependencies).
 *   - Used by: `REQUEST_CACHE.ts`, `QUOTES_API.ts`, `SSE_STREAM.ts`,
 *              `OPTIONS_ATM_API.ts`, `OPTION_CHAIN_SERVICE.ts`,
 *              `CANDLES_API.ts`, `UNIVERSE_STORE.ts`, `DATA_HUB_COORDINATOR.ts`,
 *              and downstream tabs via `@/DATA_HUB` barrel.
 * ============================================================================
 */

export type ApiQueryPrimitive = string | number | boolean;

export type ApiQueryValue =
  | ApiQueryPrimitive
  | readonly ApiQueryPrimitive[]
  | null
  | undefined;

export type ApiQueryParams = Readonly<Record<string, ApiQueryValue>>;

export type HttpMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS';

export interface UrlBuildOptions {
  /** Optional explicit origin override (defaults to resolved `API_BASE_URL`). */
  readonly baseUrl?: string;
  /** Override maximum URL character length guard (defaults to `API_LIMITS.MAX_URL_LENGTH`). */
  readonly maxLength?: number;
  /** Skip length guard only for diagnostic logging (never recommended for live fetches). */
  readonly allowOversized?: boolean;
}

export interface ServerResponseMeta {
  /** Weak or strong ETag exposed by backend for conditional `If-None-Match` requests. */
  readonly etag: string | null;
  /** Parsed server backoff instruction from `Retry-After` header in milliseconds. */
  readonly retryAfterMs: number | null;
  /** True when backend signaled `X-Refresh-Throttled` on a forced refresh request. */
  readonly refreshThrottled: boolean;
  /** Raw `Content-Encoding` header if exposed by the server. */
  readonly contentEncoding: string | null;
}

export interface RetryDelayOptions {
  /** Base delay in ms before exponential scaling (default: `API_RETRY_CONFIG.BASE_DELAY_MS`). */
  readonly baseDelayMs?: number;
  /** Hard ceiling in ms (default: `API_RETRY_CONFIG.MAX_DELAY_MS`). */
  readonly maxDelayMs?: number;
  /** Exponential multiplier per attempt (default: `API_RETRY_CONFIG.BACKOFF_FACTOR`). */
  readonly factor?: number;
  /** Fraction of computed delay subject to random jitter in [0, 1] (default: `0.5`). */
  readonly jitterRatio?: number;
  /** Optional server-provided `Retry-After` delay in ms (takes precedence when higher). */
  readonly retryAfterMs?: number | null;
  /** Optional deterministic RNG in [0, 1) for unit tests. */
  readonly random?: () => number;
}

export interface RetryBudgetOptions {
  /** Rolling observation window in ms (default: 60_000ms). */
  readonly windowMs?: number;
  /** Number of ring buckets subdividing `windowMs` (default: 12 => 5s buckets). */
  readonly bucketCount?: number;
  /** Maximum retries as a fraction of total requests in window (default: 0.25 = 25%). */
  readonly maxRetryRatio?: number;
  /** Minimum retries always permitted inside a window before ratio cap engages. */
  readonly minRetriesPerWindow?: number;
  /** Optional clock provider for deterministic tests. */
  readonly now?: () => number;
}

export interface RetryBudgetSnapshot {
  readonly requestsInWindow: number;
  readonly retriesInWindow: number;
  readonly allowedRetries: number;
  readonly remainingRetries: number;
  readonly retryRatio: number;
  readonly exhausted: boolean;
}

export interface RetryBudget {
  /** Record a fresh top-level (non-retry) outbound HTTP request. */
  recordRequest: (nowMs?: number) => void;
  /** Check whether a retry is permitted under current budget without consuming it. */
  canRetry: (nowMs?: number) => boolean;
  /** Atomically verify and consume one retry token; returns true if granted. */
  consumeRetry: (nowMs?: number) => boolean;
  /** Inspect current sliding-window budget counters. */
  getSnapshot: (nowMs?: number) => RetryBudgetSnapshot;
  /** Clear all rolling counters (e.g. on manual reconnect/reset). */
  reset: () => void;
}

export interface ComposedSignalHandle {
  /** Combined AbortSignal that aborts when any source signal aborts. */
  readonly signal: AbortSignal;
  /** Detach internal listeners to guarantee zero memory leaks. */
  readonly cleanup: () => void;
}

export interface RequestSignalHandle {
  /** Combined timeout + caller AbortSignal to pass directly into `fetch()`. */
  readonly signal: AbortSignal;
  /** Returns true if the request aborted specifically because the local timeout fired. */
  readonly didTimeout: () => boolean;
  /** Milliseconds elapsed since signal creation. */
  readonly getElapsedMs: () => number;
  /** Clears timer and detaches external signal listener; always call in `finally`. */
  readonly cleanup: () => void;
}

/**
 * Thrown when a serialized API URL exceeds the backend `MAX_URL_LENGTH` limit
 * (`2,048` chars in `server/INDEX.mjs`), preventing avoidable `414 URI_TOO_LONG`
 * round-trips.
 */
export class ApiUrlLengthError extends Error {
  readonly code = 'URI_TOO_LONG' as const;
  readonly urlLength: number;
  readonly maxLength: number;
  readonly endpointPath: string;

  constructor(endpointPath: string, urlLength: number, maxLength: number) {
    super(
      `API URL for "${endpointPath}" is ${urlLength} chars, exceeding backend limit of ${maxLength} chars.`
    );
    this.name = 'ApiUrlLengthError';
    this.endpointPath = endpointPath;
    this.urlLength = urlLength;
    this.maxLength = maxLength;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Client-exposed Vite environment variable keys checked in priority order. */
export const API_ENV_KEYS = Object.freeze([
  'VITE_API_BASE',
  'VITE_API_BASE_URL',
  'VITE_BACKEND_URL',
] as const);

/** Hard protocol limits synchronized with `server/INDEX.mjs`. */
export const API_LIMITS = Object.freeze({
  /** Exact `MAX_URL_LENGTH` enforced by `server/INDEX.mjs` (414 above this). */
  MAX_URL_LENGTH: 2_048,
  /** Safe target ceiling when batching symbol query lists before splitting chunks. */
  SAFE_BATCH_URL_LENGTH: 1_850,
  /** Maximum accepted encoded path segment length for a trading symbol or sector slug. */
  MAX_SYMBOL_LENGTH: 64,
  /** Backend HTTP `server.requestTimeout` ceiling (non-SSE routes). */
  SERVER_REQUEST_TIMEOUT_MS: 30_000,
  /** Backend HTTP `server.keepAliveTimeout` for reference. */
  SERVER_KEEP_ALIVE_MS: 65_000,
} as const);

/** Background refresh cadences mirrored from `server/INDEX.mjs` to avoid over-polling. */
export const SERVER_CADENCES = Object.freeze({
  ATM_SWEEP_OPEN_MS: 12_000,
  ATM_SWEEP_CLOSED_MS: 5 * 60_000,
  FLOW_REFRESH_OPEN_MS: 60_000,
  FLOW_REFRESH_CLOSED_MS: 10 * 60_000,
  SSE_WATCHDOG_OPEN_MS: 25_000,
  SSE_WATCHDOG_CLOSED_MS: 60_000,
} as const);

/**
 * CORS header contract strictly matched to `server/INDEX.mjs`:
 * sending unlisted custom headers triggers Cloudflare -> Render preflight failure.
 */
export const API_HEADERS = Object.freeze({
  ALLOWED_REQUEST: Object.freeze([
    'content-type',
    'accept',
    'authorization',
    'if-none-match',
    'last-event-id',
    'x-sync-key',
  ] as const),
  EXPOSED_RESPONSE: Object.freeze({
    ETAG: 'etag',
    RETRY_AFTER: 'retry-after',
    REFRESH_THROTTLED: 'x-refresh-throttled',
    CONTENT_ENCODING: 'content-encoding',
  } as const),
  ACCEPT_JSON: 'application/json',
  ACCEPT_SSE: 'text/event-stream',
} as const);

const ALLOWED_REQUEST_HEADER_SET: ReadonlySet<string> = new Set(
  API_HEADERS.ALLOWED_REQUEST
);

/**
 * Per-endpoint client abort timeouts in milliseconds.
 * Every non-SSE timeout stays strictly below Render/Node `REQUEST_TIMEOUT_MS` (30s)
 * so the frontend cancels cleanly before proxy/server socket drop.
 */
export const API_TIMEOUTS = Object.freeze({
  HEALTH: 6_000,
  STATUS: 8_000,
  QUOTES: 10_000,
  INSTRUMENTS: 12_000,
  INSTRUMENTS_SYNC: 26_000,
  OPTIONS_ATM: 12_000,
  OPTIONS_EXPIRIES: 12_000,
  OPTIONS_CHAIN: 18_000,
  MARKET_SNAPSHOT: 18_000,
  CANDLES_INTRADAY: 14_000,
  CANDLES_HISTORY: 20_000,
  NEWS: 14_000,
  DEFAULT: 12_000,
  /** Initial EventSource connection liveness budget (long-lived stream has no fetch timeout). */
  SSE_CONNECT: 15_000,
} as const);

export type ApiTimeoutKey = keyof typeof API_TIMEOUTS;

/** Global retry defaults tuned for Render cold starts & 503 graceful drains. */
export const API_RETRY_CONFIG = Object.freeze({
  MAX_ATTEMPTS: 3,
  BASE_DELAY_MS: 450,
  MAX_DELAY_MS: 8_000,
  BACKOFF_FACTOR: 2,
  JITTER_RATIO: 0.5,
  MAX_RETRY_AFTER_MS: 30_000,
  RETRYABLE_STATUS_CODES: Object.freeze([408, 425, 429, 502, 503, 504] as const),
  IDEMPOTENT_METHODS: Object.freeze(['GET', 'HEAD', 'OPTIONS'] as const),
  BUDGET_WINDOW_MS: 60_000,
  BUDGET_BUCKET_COUNT: 12,
  BUDGET_MAX_RATIO: 0.25,
  BUDGET_MIN_RETRIES: 6,
} as const);

const RETRYABLE_STATUS_SET: ReadonlySet<number> = new Set(
  API_RETRY_CONFIG.RETRYABLE_STATUS_CODES
);

const IDEMPOTENT_METHOD_SET: ReadonlySet<string> = new Set(
  API_RETRY_CONFIG.IDEMPOTENT_METHODS
);

/**
 * Encodes a single dynamic URL path segment (e.g. NSE symbol or sector slug)
 * safely while rejecting blank strings, path traversal tokens, and oversized payloads.
 */
export function encodePathSegment(segment: string, label = 'symbol'): string {
  const trimmed = typeof segment === 'string' ? segment.trim() : '';
  if (!trimmed) {
    throw new TypeError(`API path ${label} must be a non-empty string.`);
  }
  if (trimmed.length > API_LIMITS.MAX_SYMBOL_LENGTH) {
    throw new RangeError(
      `API path ${label} exceeds max length (${API_LIMITS.MAX_SYMBOL_LENGTH}).`
    );
  }
  if (trimmed === '.' || trimmed === '..' || trimmed.includes('/') || trimmed.includes('\\')) {
    throw new TypeError(`API path ${label} contains illegal path characters.`);
  }
  return encodeURIComponent(trimmed);
}

/**
 * Complete registry of all live backend endpoints exposed by `server/INDEX.mjs`
 * and modular route handlers, plus typed dynamic builders for parameterized routes.
 */
export const API_ENDPOINTS = Object.freeze({
  ROOT: '/',
  HEALTH: '/health',
  HEALTHZ: '/healthz',
  API_HEALTH: '/api/health',
  STATUS: '/api/status',
  CALENDAR_HOLIDAYS: '/api/calendar/holidays',

  QUOTES: '/api/quotes',
  quoteBySymbol: (symbol: string): string =>
    `/api/quotes/${encodePathSegment(symbol, 'symbol')}`,

  STREAM: '/api/stream',

  OPTIONS_ATM: '/api/options/atm',
  optionsAtmBySymbol: (symbol: string): string =>
    `/api/options/atm/${encodePathSegment(symbol, 'symbol')}`,
  OPTIONS_EXPIRIES_BASE: '/api/options/expiries',
  optionsExpiries: (symbol: string): string =>
    `/api/options/expiries/${encodePathSegment(symbol, 'symbol')}`,
  OPTIONS_CHAIN_BASE: '/api/options/chain',
  optionsChain: (symbol: string): string =>
    `/api/options/chain/${encodePathSegment(symbol, 'symbol')}`,

  MARKET: '/api/market',
  MARKET_ANALYTICS: '/api/market/analytics',
  marketAnalyticsBySymbol: (symbol: string): string =>
    `/api/market/analytics/${encodePathSegment(symbol, 'symbol')}`,
  MARKET_LADDERS: '/api/market/ladders',
  marketLaddersBySymbol: (symbol: string): string =>
    `/api/market/ladders/${encodePathSegment(symbol, 'symbol')}`,
  MARKET_MINUTES: '/api/market/minutes',
  marketBySymbol: (symbol: string): string =>
    `/api/market/${encodePathSegment(symbol, 'symbol')}`,

  CANDLES_HISTORY: '/api/candles/history',
  candlesHistoryBySymbol: (symbol: string): string =>
    `/api/candles/history/${encodePathSegment(symbol, 'symbol')}`,
  CANDLES_INTRADAY: '/api/candles/intraday',
  candlesIntradayBySymbol: (symbol: string): string =>
    `/api/candles/intraday/${encodePathSegment(symbol, 'symbol')}`,

  INSTRUMENTS: '/api/instruments',
  INSTRUMENTS_SEARCH: '/api/instruments/search',
  INSTRUMENTS_SECTORS: '/api/instruments/sectors',
  instrumentsBySector: (sectorOrSlug: string): string =>
    `/api/instruments/sectors/${encodePathSegment(sectorOrSlug, 'sector')}`,
  INSTRUMENTS_STATUS: '/api/instruments/status',
  INSTRUMENTS_SYNC: '/api/instruments/sync',
  instrumentBySymbol: (symbol: string): string =>
    `/api/instruments/${encodePathSegment(symbol, 'symbol')}`,

  NEWS: '/api/news',
  NEWS_SOURCES: '/api/news/sources',
  newsBySymbol: (symbol: string): string =>
    `/api/news/${encodePathSegment(symbol, 'symbol')}`,
} as const);

export type ApiEndpointKey = keyof typeof API_ENDPOINTS;

/**
 * Safely reads Vite client environment variables using **static literal**
 * property accesses (`import.meta.env.VITE_*`) so Vite/Rolldown replaces them
 * at production build time instead of dropping them via dynamic `env[key]`.
 */
function readViteClientEnv(): Readonly<Record<string, unknown>> {
  try {
    return {
      VITE_API_BASE: import.meta.env?.VITE_API_BASE,
      VITE_API_BASE_URL: import.meta.env?.VITE_API_BASE_URL,
      VITE_BACKEND_URL: import.meta.env?.VITE_BACKEND_URL,
    };
  } catch {
    return {};
  }
}

/**
 * Normalizes a candidate HTTP(S) base URL: trims whitespace, validates protocol,
 * strips trailing slashes, and strips any trailing `/api` segment so endpoint
 * paths starting with `/api/...` never double-prefix to `/api/api/...`.
 */
function sanitizeBaseOrigin(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const cleanPath = parsed.pathname
      .replace(/\/+$/, '')
      .replace(/\/api$/i, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return null;
  }
}

/**
 * Resolves the active backend base URL (`""` for same-origin Vite dev proxy,
 * or normalized `https://...` origin for Cloudflare production builds).
 */
export function resolveApiBaseUrl(override?: string): string {
  if (typeof override === 'string') {
    const cleanOverride = sanitizeBaseOrigin(override);
    return cleanOverride ?? '';
  }

  const env = readViteClientEnv();
  for (const key of API_ENV_KEYS) {
    const resolved = sanitizeBaseOrigin(env[key]);
    if (resolved !== null) {
      return resolved;
    }
  }

  return '';
}

/** Resolved immutable backend origin used across all `DATA_HUB` modules. */
export const API_BASE_URL: string = resolveApiBaseUrl();

/**
 * Returns true when API calls target a different origin than the active browser
 * document (used to determine CORS credential/header behavior).
 */
export function isCrossOriginApi(baseUrl: string = API_BASE_URL): boolean {
  if (!baseUrl) {
    return false;
  }
  if (typeof window === 'undefined' || !window.location?.origin) {
    return true;
  }
  try {
    return new URL(baseUrl).origin !== window.location.origin;
  } catch {
    return false;
  }
}
/**
 * Normalizes an API endpoint path by ensuring a leading `/`, collapsing
 * repeated slashes, and removing trailing slashes (except root `/`).
 */
export function normalizeEndpointPath(endpointPath: string): string {
  const trimmed = typeof endpointPath === 'string' ? endpointPath.trim() : '';
  if (!trimmed) {
    return '/';
  }
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const collapsed = withLeading.replace(/\/{2,}/g, '/');
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, '') : collapsed;
}

/**
 * Serializes query parameters deterministically with lexicographically sorted
 * keys so `REQUEST_CACHE.ts` generates identical cache keys regardless of
 * object property insertion order. Skips `null`, `undefined`, and empty strings.
 */
export function serializeQueryParams(query?: ApiQueryParams): string {
  if (!query) {
    return '';
  }

  const keys = Object.keys(query).sort();
  if (keys.length === 0) {
    return '';
  }

  const params = new URLSearchParams();
  for (const key of keys) {
    const value = query[key];
    if (value === null || value === undefined) {
      continue;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        if (item === null || item === undefined) {
          continue;
        }
        const str = String(item).trim();
        if (str.length > 0) {
          params.append(key, str);
        }
      }
      continue;
    }

    const str = String(value).trim();
    if (str.length > 0) {
      params.append(key, str);
    }
  }

  return params.toString();
}

/**
 * Builds a canonical backend API URL from an endpoint path and optional query
 * map, enforcing the server `MAX_URL_LENGTH` (2,048 chars) before network send.
 *
 * Throws `ApiUrlLengthError` if the resulting request path+query exceeds limit.
 */
export function buildApiUrl(
  endpointPath: string,
  query?: ApiQueryParams,
  options?: UrlBuildOptions
): string {
  const normalizedPath = normalizeEndpointPath(endpointPath);
  const queryString = serializeQueryParams(query);
  const relativeTarget = queryString
    ? `${normalizedPath}?${queryString}`
    : normalizedPath;

  const maxLength =
    options?.maxLength !== undefined && options.maxLength > 0
      ? options.maxLength
      : API_LIMITS.MAX_URL_LENGTH;

  if (!options?.allowOversized && relativeTarget.length > maxLength) {
    throw new ApiUrlLengthError(normalizedPath, relativeTarget.length, maxLength);
  }

  const base =
    options?.baseUrl !== undefined
      ? resolveApiBaseUrl(options.baseUrl)
      : API_BASE_URL;

  return base ? `${base}${relativeTarget}` : relativeTarget;
}

/**
 * Checks whether a header name is on the backend `CORS_ALLOW_HEADERS` list
 * (`Content-Type`, `Accept`, `Authorization`, `If-None-Match`, `Last-Event-ID`,
 * `X-Sync-Key`).
 */
export function isAllowedRequestHeader(headerName: string): boolean {
  return ALLOWED_REQUEST_HEADER_SET.has(headerName.trim().toLowerCase());
}

/**
 * Filters and normalizes outbound request headers to only CORS-approved names,
 * preventing silent preflight rejections between Cloudflare Pages and Render.
 */
export function buildSafeHeaders(
  init?: Readonly<Record<string, string | null | undefined>> | Headers
): Record<string, string> {
  const safe: Record<string, string> = {
    Accept: API_HEADERS.ACCEPT_JSON,
  };

  if (!init) {
    return safe;
  }

  const applyEntry = (rawKey: string, rawVal: string | null | undefined): void => {
    if (rawVal === null || rawVal === undefined) {
      return;
    }
    const trimmedVal = rawVal.trim();
    if (!trimmedVal) {
      return;
    }
    const lower = rawKey.trim().toLowerCase();
    if (!ALLOWED_REQUEST_HEADER_SET.has(lower)) {
      return;
    }
    if (lower === 'accept') {
      safe.Accept = trimmedVal;
    } else if (lower === 'content-type') {
      safe['Content-Type'] = trimmedVal;
    } else if (lower === 'authorization') {
      safe.Authorization = trimmedVal;
    } else if (lower === 'if-none-match') {
      safe['If-None-Match'] = trimmedVal;
    } else if (lower === 'last-event-id') {
      safe['Last-Event-ID'] = trimmedVal;
    } else if (lower === 'x-sync-key') {
      safe['X-Sync-Key'] = trimmedVal;
    }
  };

  if (typeof Headers !== 'undefined' && init instanceof Headers) {
    init.forEach((value, key) => applyEntry(key, value));
    return safe;
  }

  for (const [key, value] of Object.entries(init)) {
    applyEntry(key, value);
  }

  return safe;
}

/**
 * Parses an HTTP `Retry-After` header value (either non-negative integer
 * seconds or an RFC 9110 HTTP-date string) into a clamped millisecond delay.
 * Returns `null` if absent or malformed.
 */
export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  nowMs: number = Date.now()
): number | null {
  if (typeof headerValue !== 'string') {
    return null;
  }
  const trimmed = headerValue.trim();
  if (!trimmed) {
    return null;
  }

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds)) {
      return null;
    }
    return Math.min(
      API_RETRY_CONFIG.MAX_RETRY_AFTER_MS,
      Math.max(0, Math.round(seconds * 1_000))
    );
  }

  const parsedDateMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedDateMs)) {
    return null;
  }

  const deltaMs = parsedDateMs - nowMs;
  if (deltaMs <= 0) {
    return 0;
  }

  return Math.min(API_RETRY_CONFIG.MAX_RETRY_AFTER_MS, Math.round(deltaMs));
}

/**
 * Extracts all backend-exposed response metadata headers (`ETag`, `Retry-After`,
 * `X-Refresh-Throttled`, `Content-Encoding`) from a Fetch `Headers` or plain map.
 */
export function extractServerResponseMeta(
  headers: Headers | Readonly<Record<string, string | undefined>> | null | undefined,
  nowMs: number = Date.now()
): ServerResponseMeta {
  if (!headers) {
    return {
      etag: null,
      retryAfterMs: null,
      refreshThrottled: false,
      contentEncoding: null,
    };
  }

  const readHeader = (name: string): string | null => {
    if (typeof Headers !== 'undefined' && headers instanceof Headers) {
      return headers.get(name);
    }
    const map = headers as Readonly<Record<string, string | undefined>>;
    const direct = map[name];
    if (typeof direct === 'string') {
      return direct;
    }
    const target = name.toLowerCase();
    for (const [k, v] of Object.entries(map)) {
      if (k.toLowerCase() === target && typeof v === 'string') {
        return v;
      }
    }
    return null;
  };

  const etagRaw = readHeader(API_HEADERS.EXPOSED_RESPONSE.ETAG);
  const retryAfterRaw = readHeader(API_HEADERS.EXPOSED_RESPONSE.RETRY_AFTER);
  const throttledRaw = readHeader(API_HEADERS.EXPOSED_RESPONSE.REFRESH_THROTTLED);
  const encodingRaw = readHeader(API_HEADERS.EXPOSED_RESPONSE.CONTENT_ENCODING);

  const normalizedThrottled = throttledRaw?.trim().toLowerCase() ?? '';
  const refreshThrottled =
    normalizedThrottled === '1' ||
    normalizedThrottled === 'true' ||
    normalizedThrottled === 'yes';

  return {
    etag: etagRaw && etagRaw.trim().length > 0 ? etagRaw.trim() : null,
    retryAfterMs: parseRetryAfterMs(retryAfterRaw, nowMs),
    refreshThrottled,
    contentEncoding:
      encodingRaw && encodingRaw.trim().length > 0 ? encodingRaw.trim() : null,
  };
}

/**
 * Returns true when an HTTP method is safe/idempotent for automatic retry.
 */
export function isIdempotentMethod(method: string | undefined): boolean {
  if (!method) {
    return true;
  }
  return IDEMPOTENT_METHOD_SET.has(method.trim().toUpperCase());
}

/**
 * Returns true when an HTTP status code represents a transient failure eligible
 * for backoff retry (`408`, `425`, `429`, `502`, `503`, `504`).
 */
export function isRetryableStatus(status: number): boolean {
  return Number.isInteger(status) && RETRYABLE_STATUS_SET.has(status);
}

/**
 * Computes capped exponential backoff with configurable jitter:
 *   raw = min(maxDelayMs, baseDelayMs * factor^(attempt - 1))
 *   jittered = raw * (1 - jitterRatio) + random() * raw * jitterRatio
 *
 * When a server `retryAfterMs` hint is provided, the larger of `retryAfterMs`
 * and a small spread jitter is returned (capped by `MAX_RETRY_AFTER_MS`).
 */
export function computeRetryDelayMs(
  attempt: number,
  options?: RetryDelayOptions
): number {
  const safeAttempt = Math.max(1, Math.floor(Number.isFinite(attempt) ? attempt : 1));
  const baseDelayMs = Math.max(
    50,
    options?.baseDelayMs ?? API_RETRY_CONFIG.BASE_DELAY_MS
  );
  const maxDelayMs = Math.max(
    baseDelayMs,
    options?.maxDelayMs ?? API_RETRY_CONFIG.MAX_DELAY_MS
  );
  const factor = Math.max(
    1,
    options?.factor ?? API_RETRY_CONFIG.BACKOFF_FACTOR
  );
  const jitterRatio = Math.min(
    1,
    Math.max(0, options?.jitterRatio ?? API_RETRY_CONFIG.JITTER_RATIO)
  );
  const rand = options?.random ?? Math.random;
  const clampedRand = Math.min(0.999_999, Math.max(0, rand()));

  const exponential = Math.min(
    maxDelayMs,
    baseDelayMs * Math.pow(factor, safeAttempt - 1)
  );
  const floorPart = exponential * (1 - jitterRatio);
  const jitterPart = exponential * jitterRatio * clampedRand;
  const computed = Math.round(floorPart + jitterPart);

  if (
    typeof options?.retryAfterMs === 'number' &&
    Number.isFinite(options.retryAfterMs) &&
    options.retryAfterMs >= 0
  ) {
    const spread = Math.round(clampedRand * 250);
    return Math.min(
      API_RETRY_CONFIG.MAX_RETRY_AFTER_MS,
      Math.max(computed, Math.round(options.retryAfterMs) + spread)
    );
  }

  return computed;
}

/**
 * Creates a bounded O(1) fixed-bucket sliding-window retry budget.
 * Prevents browser-to-Render retry storms during backend restarts or outages
 * by capping total retries at `max(minRetriesPerWindow, requests * maxRetryRatio)`.
 */
export function createRetryBudget(options?: RetryBudgetOptions): RetryBudget {
  const windowMs = Math.max(
    5_000,
    Math.floor(options?.windowMs ?? API_RETRY_CONFIG.BUDGET_WINDOW_MS)
  );
  const bucketCount = Math.max(
    4,
    Math.min(60, Math.floor(options?.bucketCount ?? API_RETRY_CONFIG.BUDGET_BUCKET_COUNT))
  );
  const bucketDurationMs = Math.max(1_000, Math.floor(windowMs / bucketCount));
  const maxRetryRatio = Math.min(
    1,
    Math.max(0.05, options?.maxRetryRatio ?? API_RETRY_CONFIG.BUDGET_MAX_RATIO)
  );
  const minRetriesPerWindow = Math.max(
    1,
    Math.floor(options?.minRetriesPerWindow ?? API_RETRY_CONFIG.BUDGET_MIN_RETRIES)
  );
  const clock = options?.now ?? Date.now;

  const requestBuckets = new Uint32Array(bucketCount);
  const retryBuckets = new Uint32Array(bucketCount);
  let lastBucketId = Math.floor(clock() / bucketDurationMs);

  function advanceWindow(nowMs: number): number {
    const currentBucketId = Math.floor(nowMs / bucketDurationMs);
    if (currentBucketId <= lastBucketId) {
      return ((lastBucketId % bucketCount) + bucketCount) % bucketCount;
    }

    const delta = currentBucketId - lastBucketId;
    if (delta >= bucketCount) {
      requestBuckets.fill(0);
      retryBuckets.fill(0);
    } else {
      for (let step = 1; step <= delta; step += 1) {
        const idx = (((lastBucketId + step) % bucketCount) + bucketCount) % bucketCount;
        requestBuckets[idx] = 0;
        retryBuckets[idx] = 0;
      }
    }

    lastBucketId = currentBucketId;
    return ((currentBucketId % bucketCount) + bucketCount) % bucketCount;
  }

  function sumWindow(nowMs: number): { requests: number; retries: number } {
    advanceWindow(nowMs);
    let requests = 0;
    let retries = 0;
    for (let i = 0; i < bucketCount; i += 1) {
      requests += requestBuckets[i] ?? 0;
      retries += retryBuckets[i] ?? 0;
    }
    return { requests, retries };
  }

  function getSnapshot(nowMs: number = clock()): RetryBudgetSnapshot {
    const { requests, retries } = sumWindow(nowMs);
    const allowedRetries = Math.max(
      minRetriesPerWindow,
      Math.floor(requests * maxRetryRatio)
    );
    const remainingRetries = Math.max(0, allowedRetries - retries);
    const retryRatio = requests > 0 ? retries / requests : retries > 0 ? 1 : 0;

    return {
      requestsInWindow: requests,
      retriesInWindow: retries,
      allowedRetries,
      remainingRetries,
      retryRatio,
      exhausted: remainingRetries <= 0,
    };
  }

  return {
    recordRequest(nowMs: number = clock()): void {
      const idx = advanceWindow(nowMs);
      requestBuckets[idx] = (requestBuckets[idx] ?? 0) + 1;
    },

    canRetry(nowMs: number = clock()): boolean {
      return !getSnapshot(nowMs).exhausted;
    },

    consumeRetry(nowMs: number = clock()): boolean {
      const snap = getSnapshot(nowMs);
      if (snap.exhausted) {
        return false;
      }
      const idx = advanceWindow(nowMs);
      retryBuckets[idx] = (retryBuckets[idx] ?? 0) + 1;
      return true;
    },

    getSnapshot,

    reset(): void {
      requestBuckets.fill(0);
      retryBuckets.fill(0);
      lastBucketId = Math.floor(clock() / bucketDurationMs);
    },
  };
}

/** Shared singleton retry budget protecting all `DATA_HUB` HTTP fetchers. */
export const apiRetryBudget: RetryBudget = createRetryBudget();

const TIMEOUT_ABORT_NAME = 'TimeoutError';

function createTimeoutAbortReason(timeoutMs: number, message?: string): Error {
  const err = new Error(message ?? `Request timed out after ${timeoutMs}ms.`);
  err.name = TIMEOUT_ABORT_NAME;
  return err;
}

/**
 * Safely composes multiple optional `AbortSignal` instances into a single
 * combined signal with deterministic listener teardown. Uses native
 * `AbortSignal.any()` when available, falling back cleanly on older runtimes.
 */
export function composeAbortSignals(
  signals: readonly (AbortSignal | null | undefined)[]
): ComposedSignalHandle {
  const active: AbortSignal[] = [];
  for (const sig of signals) {
    if (sig) {
      active.push(sig);
    }
  }

  if (active.length === 0) {
    const controller = new AbortController();
    return {
      signal: controller.signal,
      cleanup: () => {},
    };
  }

  if (active.length === 1) {
    return {
      signal: active[0]!,
      cleanup: () => {},
    };
  }

  const alreadyAborted = active.find((sig) => sig.aborted);
  if (alreadyAborted) {
    const controller = new AbortController();
    controller.abort(alreadyAborted.reason);
    return {
      signal: controller.signal,
      cleanup: () => {},
    };
  }

  const signalCtor = AbortSignal as typeof AbortSignal & {
    any?: (items: readonly AbortSignal[]) => AbortSignal;
  };

  if (typeof signalCtor.any === 'function') {
    return {
      signal: signalCtor.any(active),
      cleanup: () => {},
    };
  }

  const controller = new AbortController();
  const detachHandlers: Array<() => void> = [];
  let cleaned = false;

  const cleanup = (): void => {
    if (cleaned) {
      return;
    }
    cleaned = true;
    for (const detach of detachHandlers) {
      detach();
    }
    detachHandlers.length = 0;
  };

  for (const sig of active) {
    const onAbort = (): void => {
      cleanup();
      if (!controller.signal.aborted) {
        controller.abort(sig.reason);
      }
    };
    sig.addEventListener('abort', onAbort, { once: true });
    detachHandlers.push(() => sig.removeEventListener('abort', onAbort));
  }

  return {
    signal: controller.signal,
    cleanup,
  };
}

/**
 * Creates a request-scoped `AbortSignal` combining a strict local timeout with
 * an optional external caller signal. Uses `globalThis.setTimeout` typing so
 * browser and Node TypeScript definitions never clash.
 *
 * Always invoke `handle.cleanup()` inside a `finally` block.
 */
export function createRequestSignal(
  timeoutMs: number = API_TIMEOUTS.DEFAULT,
  externalSignal?: AbortSignal | null,
  timeoutMessage?: string
): RequestSignalHandle {
  const startedAt = Date.now();
  const safeTimeoutMs =
    Number.isFinite(timeoutMs) && timeoutMs > 0
      ? Math.min(timeoutMs, API_LIMITS.SERVER_REQUEST_TIMEOUT_MS - 500)
      : 0;

  const controller = new AbortController();
  let timedOut = false;
  let timerId: ReturnType<typeof globalThis.setTimeout> | null = null;
  let cleaned = false;

  const onExternalAbort = (): void => {
    cleanup();
    if (!controller.signal.aborted) {
      controller.abort(externalSignal?.reason);
    }
  };

  const cleanup = (): void => {
    if (cleaned) {
      return;
    }
    cleaned = true;
    if (timerId !== null) {
      globalThis.clearTimeout(timerId);
      timerId = null;
    }
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  };

  if (externalSignal?.aborted) {
    controller.abort(externalSignal.reason);
  } else {
    if (externalSignal) {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
    if (safeTimeoutMs > 0) {
      timerId = globalThis.setTimeout(() => {
        timedOut = true;
        cleanup();
        if (!controller.signal.aborted) {
          controller.abort(createTimeoutAbortReason(safeTimeoutMs, timeoutMessage));
        }
      }, safeTimeoutMs);
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    getElapsedMs: () => Math.max(0, Date.now() - startedAt),
    cleanup,
  };
}

/**
 * Returns true when an error was triggered specifically by a local timeout
 * signal (`TimeoutError`).
 */
export function isTimeoutAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const name = (error as { name?: unknown }).name;
  return name === TIMEOUT_ABORT_NAME;
}

/**
 * Returns true when an error represents any aborted request (caller cancel or
 * local timeout), across DOMException and standard Error shapes.
 */
export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const err = error as { name?: unknown; code?: unknown };
  return (
    err.name === 'AbortError' ||
    err.name === TIMEOUT_ABORT_NAME ||
    err.code === 'ABORT_ERR' ||
    err.code === 20
  );
}
