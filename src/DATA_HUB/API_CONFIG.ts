// src/DATA_HUB/API_CONFIG.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/API_CONFIG.ts — STEP 01 (FILE 01/19)
 * CENTRAL BACKEND API CONFIGURATION, ROUTE REGISTRY & TRANSPORT CONTROLS
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide a single immutable transport contract for all Stock Pulse frontend
 *   backend communication:
 *     - Validated base URL resolution (VITE_API_BASE / VITE_BACKEND_URL with
 *       local dev fallback and protocol guard).
 *     - Complete frozen registry of all 23 live backend routes matching
 *       server/INDEX.mjs manifest parity.
 *     - CORS/caching/SSE header constants aligned with server/INDEX.mjs.
 *     - Per-endpoint timeout and client cooldown presets.
 *     - Deterministic buildApiUrl() and ticker-safe buildSymbolApiUrl()
 *       (safely encodes M&M, GVT&D, BAJAJ-AUTO).
 *     - Leak-free composite AbortSignal (timeout + external caller signal).
 *     - Retryability classifiers, full-jitter exponential backoff, and a
 *       self-healing token-bucket retry budget.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  import.meta.env (VITE_API_BASE, VITE_BACKEND_URL),
 *              window.location, document.visibilityState, navigator.onLine
 *   - Exports: API_BASE_URL, getApiBaseUrl, API_ENDPOINTS, API_TIMEOUTS,
 *              SERVER_HEADERS, COOLDOWN_DEFAULTS, buildApiUrl,
 *              buildSymbolApiUrl, createTimeoutSignal, isAbortError,
 *              isTimeoutError, isRetryableHttpStatus, isTransientError,
 *              isRetryableFailure, isTabVisible, isBrowserOnline,
 *              calculateBackoffWithJitter, retryBudget
 *   - State:   In-memory ClientRetryBudget token bucket (no background timers,
 *              no network requests performed by this module).
 *
 * Connected Modules:
 *   - Imports: None (pure foundation module, zero circular dependencies)
 *   - Used by: REQUEST_CACHE.ts, QUOTES_API.ts, SSE_STREAM.ts,
 *              OPTIONS_ATM_API.ts, OPTION_CHAIN_SERVICE.ts, CANDLES_API.ts,
 *              CANDLE_CACHE.ts, UNIVERSE_STORE.ts, DATA_HUB_COORDINATOR.ts
 * ============================================================================
 */

const LOCAL_DEV_HOSTS = new Set<string>([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
]);

const DEFAULT_LOCAL_BACKEND = 'http://localhost:8787';
const MIN_TIMEOUT_MS = 100;
const MAX_TIMEOUT_MS = 2_147_483_647;

const RETRYABLE_HTTP_STATUS_CODES = new Set<number>([
  408,
  429,
  500,
  502,
  503,
  504,
]);

/**
 * Validates that an env-supplied base URL uses http: or https: and contains
 * no embedded credentials or malformed syntax.
 */
function isValidHttpBaseUrl(candidate: string): boolean {
  try {
    const parsed = new URL(candidate);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

/**
 * Resolves the backend origin from Vite environment variables, falling back to
 * localhost:8787 only on local development hosts and same-origin ('') in prod.
 */
function resolveInitialBaseUrl(): string {
  const rawPrimary =
    (import.meta.env.VITE_API_BASE as string | undefined) || '';
  const rawFallback =
    (import.meta.env.VITE_BACKEND_URL as string | undefined) || '';
  const trimmedEnv = (rawPrimary.trim() || rawFallback.trim()).replace(
    /\/+$/,
    ''
  );

  if (trimmedEnv.length > 0 && isValidHttpBaseUrl(trimmedEnv)) {
    return trimmedEnv;
  }

  if (
    typeof window !== 'undefined' &&
    LOCAL_DEV_HOSTS.has(window.location.hostname)
  ) {
    return DEFAULT_LOCAL_BACKEND;
  }

  return '';
}

/**
 * Resolved immutable backend base URL (empty string means same-origin proxy).
 */
export const API_BASE_URL: string = resolveInitialBaseUrl();

/**
 * Returns the resolved backend base URL.
 */
export function getApiBaseUrl(): string {
  return API_BASE_URL;
}

/**
 * Single immutable registry covering all 23 live routes in server/INDEX.mjs
 * plus the static same-origin underlyings catalogue.
 */
export const API_ENDPOINTS = Object.freeze({
  HEALTH: '/health',
  HEALTH_API: '/api/health',
  STATUS: '/api/status',
  QUOTES: '/api/quotes',
  STREAM: '/api/stream',
  OPTIONS_ATM: '/api/options/atm',
  OPTIONS_EXPIRIES: '/api/options/expiries',
  OPTIONS_CHAIN: '/api/options/chain',
  MARKET: '/api/market',
  MARKET_ANALYTICS: '/api/market/analytics',
  MARKET_LADDERS: '/api/market/ladders',
  MARKET_MINUTES: '/api/market/minutes',
  CANDLES_HISTORY: '/api/candles/history',
  CANDLES_INTRADAY: '/api/candles/intraday',
  INSTRUMENTS: '/api/instruments',
  INSTRUMENTS_SEARCH: '/api/instruments/search',
  INSTRUMENTS_SECTORS: '/api/instruments/sectors',
  INSTRUMENTS_STATUS: '/api/instruments/status',
  INSTRUMENTS_SYNC: '/api/instruments/sync',
  NEWS: '/api/news',
  NEWS_SOURCES: '/api/news/sources',
  UNDERLYINGS_CATALOGUE: '/underlyings.json',
} as const);

/**
 * Header names allowed/exposed by server/INDEX.mjs CORS configuration.
 */
export const SERVER_HEADERS = Object.freeze({
  IF_NONE_MATCH: 'If-None-Match',
  ETAG: 'ETag',
  LAST_EVENT_ID: 'Last-Event-ID',
  RETRY_AFTER: 'Retry-After',
  X_REFRESH_THROTTLED: 'X-Refresh-Throttled',
  X_SYNC_KEY: 'X-Sync-Key',
  CONTENT_ENCODING: 'Content-Encoding',
} as const);

/**
 * Per-endpoint request timeout presets (milliseconds).
 * STATUS uses 30,000ms to safely absorb Render cold-start wakeups.
 */
export const API_TIMEOUTS = Object.freeze({
  DEFAULT: 20_000,
  HEALTH: 5_000,
  STATUS: 30_000,
  QUOTES: 8_000,
  OPTIONS_ATM: 6_000,
  OPTIONS_CHAIN: 15_000,
  MARKET: 20_000,
  INSTRUMENTS: 10_000,
  NEWS: 8_000,
  CANDLES: 25_000,
  CATALOGUE: 8_000,
} as const);

/**
 * Client-side refresh cooldown constants aligned with backend route guards.
 */
export const COOLDOWN_DEFAULTS = Object.freeze({
  CANDLES_REFRESH_MS: 10_000,
  MARKET_REFRESH_MS: 30_000,
  NEWS_REFRESH_MS: 30_000,
  INSTRUMENTS_SYNC_MS: 60_000,
} as const);

export type ApiQueryParamValue =
  | string
  | number
  | boolean
  | readonly (string | number)[]
  | undefined
  | null;

export type ApiQueryParams = Record<string, ApiQueryParamValue>;

/**
 * Builds a canonical backend URL with deterministically sorted query parameters.
 * - Handles fully-qualified http/https URLs without double prepending.
 * - Preserves URL fragments and merges existing query parameters.
 * - Drops null, undefined, and empty-string query values.
 */
export function buildApiUrl(path: string, params?: ApiQueryParams): string {
  const trimmedPath = path.trim();
  const hashIndex = trimmedPath.indexOf('#');
  const fragment = hashIndex >= 0 ? trimmedPath.slice(hashIndex) : '';
  const pathAndQuery =
    hashIndex >= 0 ? trimmedPath.slice(0, hashIndex) : trimmedPath;

  const qIndex = pathAndQuery.indexOf('?');
  const rawPathOnly =
    qIndex >= 0 ? pathAndQuery.slice(0, qIndex) : pathAndQuery;
  const existingQuery = qIndex >= 0 ? pathAndQuery.slice(qIndex + 1) : '';

  let base: string;
  if (/^https?:\/\//i.test(rawPathOnly)) {
    base = rawPathOnly;
  } else {
    const cleanPath = rawPathOnly.startsWith('/')
      ? rawPathOnly
      : `/${rawPathOnly}`;
    const isSameOriginStatic =
      cleanPath.endsWith('.json') && !cleanPath.startsWith('/api/');
    base = isSameOriginStatic ? cleanPath : `${API_BASE_URL}${cleanPath}`;
  }

  if (!params && !existingQuery) {
    return `${base}${fragment}`;
  }

  const merged = new Map<string, string>();
  if (existingQuery) {
    const initialSearch = new URLSearchParams(existingQuery);
    initialSearch.forEach((val, key) => {
      if (val !== '') {
        merged.set(key, val);
      }
    });
  }

  if (params) {
    const entries = Object.entries(params);
    for (let i = 0; i < entries.length; i += 1) {
      const [key, value] = entries[i];
      if (value === undefined || value === null || value === '') {
        merged.delete(key);
      } else if (Array.isArray(value)) {
        const filtered = value
          .filter((v) => v !== undefined && v !== null && v !== '')
          .map(String);
        if (filtered.length > 0) {
          merged.set(key, filtered.join(','));
        } else {
          merged.delete(key);
        }
      } else {
        merged.set(key, String(value));
      }
    }
  }

  if (merged.size === 0) {
    return `${base}${fragment}`;
  }

  const sortedKeys = Array.from(merged.keys()).sort((a, b) =>
    a.localeCompare(b)
  );
  const search = new URLSearchParams();
  for (let i = 0; i < sortedKeys.length; i += 1) {
    const k = sortedKeys[i];
    const v = merged.get(k);
    if (v !== undefined) {
      search.set(k, v);
    }
  }

  return `${base}?${search.toString()}${fragment}`;
}

/**
 * Safely appends an encoded dynamic symbol segment (handles tickers containing
 * '&' or '-' such as M&M, GVT&D, BAJAJ-AUTO) onto a base endpoint path.
 */
export function buildSymbolApiUrl(
  basePath: string,
  symbol: string,
  params?: ApiQueryParams
): string {
  const cleanBase = basePath.trim().replace(/\/+$/, '');
  const cleanSymbol = symbol.trim().toUpperCase();
  if (!cleanSymbol) {
    return buildApiUrl(cleanBase, params);
  }
  return buildApiUrl(`${cleanBase}/${encodeURIComponent(cleanSymbol)}`, params);
}
export interface TimeoutSignalHandle {
  readonly signal: AbortSignal;
  readonly cleanup: () => void;
}

/**
 * Creates a composite AbortSignal combining an internal timeout
 * (reason = TimeoutError) and an optional external caller AbortSignal.
 * - Pre-aborted fast path allocates no timer.
 * - External abort clears the internal timer to prevent leaks.
 */
export function createTimeoutSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal | null
): TimeoutSignalHandle {
  const controller = new AbortController();

  if (externalSignal?.aborted) {
    controller.abort(
      externalSignal.reason ??
        new DOMException('The operation was aborted.', 'AbortError')
    );
    return {
      signal: controller.signal,
      cleanup: () => {},
    };
  }

  const safeTimeout = Math.min(
    MAX_TIMEOUT_MS,
    Math.max(
      MIN_TIMEOUT_MS,
      Number.isFinite(timeoutMs) ? Math.floor(timeoutMs) : API_TIMEOUTS.DEFAULT
    )
  );

  let timer: ReturnType<typeof globalThis.setTimeout> | null =
    globalThis.setTimeout(() => {
      timer = null;
      externalSignal?.removeEventListener('abort', onExternalAbort);
      if (!controller.signal.aborted) {
        controller.abort(
          new DOMException(
            `Request timed out after ${safeTimeout}ms`,
            'TimeoutError'
          )
        );
      }
    }, safeTimeout);

  const onExternalAbort = (): void => {
    if (timer !== null) {
      globalThis.clearTimeout(timer);
      timer = null;
    }
    if (!controller.signal.aborted) {
      controller.abort(
        externalSignal?.reason ??
          new DOMException('The operation was aborted.', 'AbortError')
      );
    }
  };

  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const cleanup = (): void => {
    if (timer !== null) {
      globalThis.clearTimeout(timer);
      timer = null;
    }
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  };

  return {
    signal: controller.signal,
    cleanup,
  };
}

/**
 * Returns true when the error represents an explicit caller abort.
 */
export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException || err instanceof Error) &&
    err.name === 'AbortError'
  );
}

/**
 * Returns true when the error represents a request timeout.
 */
export function isTimeoutError(err: unknown): boolean {
  return (
    (err instanceof DOMException || err instanceof Error) &&
    err.name === 'TimeoutError'
  );
}

/**
 * Returns true for transient HTTP status codes safe for automatic GET retry.
 */
export function isRetryableHttpStatus(status: number): boolean {
  return RETRYABLE_HTTP_STATUS_CODES.has(status);
}

/**
 * Returns true for transient transport/timeout glitches.
 * Explicit aborts and local programming TypeErrors are never retried.
 */
export function isTransientError(err: unknown): boolean {
  if (isAbortError(err)) {
    return false;
  }
  if (isTimeoutError(err)) {
    return true;
  }
  if (err instanceof TypeError) {
    const msg = err.message.toLowerCase();
    if (
      msg.includes('is not a function') ||
      msg.includes('cannot read propert') ||
      msg.includes('cannot set propert') ||
      msg.includes('undefined is not') ||
      msg.includes('null is not')
    ) {
      return false;
    }
    return true;
  }
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes('network') ||
      msg.includes('failed to fetch') ||
      msg.includes('load failed') ||
      msg.includes('fetch failed') ||
      msg.includes('timeout') ||
      msg.includes('econnreset') ||
      msg.includes('etimedout')
    );
  }
  return false;
}

/**
 * Unified retry predicate checking optional HTTP status first, then error kind.
 */
export function isRetryableFailure(
  status?: number | null,
  err?: unknown
): boolean {
  if (typeof status === 'number' && status > 0) {
    return isRetryableHttpStatus(status);
  }
  return err !== undefined && isTransientError(err);
}

/**
 * Returns true when the browser tab is visible (or in non-DOM environments).
 */
export function isTabVisible(): boolean {
  return (
    typeof document === 'undefined' || document.visibilityState === 'visible'
  );
}

/**
 * Returns true when the browser reports network connectivity.
 */
export function isBrowserOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/**
 * Full-jitter exponential backoff calculator to spread concurrent retry waves
 * and prevent thundering-herd spikes on the backend.
 */
export function calculateBackoffWithJitter(
  attempt: number,
  baseMs = 350,
  maxMs = 4_000
): number {
  const safeAttempt = Number.isFinite(attempt)
    ? Math.max(0, Math.floor(attempt))
    : 0;
  const safeBase = Number.isFinite(baseMs) ? Math.max(0, baseMs) : 350;
  const safeMax = Number.isFinite(maxMs) ? Math.max(0, maxMs) : 4_000;

  if (safeBase === 0 || safeMax === 0) {
    return 0;
  }

  const exp = Math.min(safeMax, safeBase * Math.pow(2, safeAttempt));
  return Math.floor(Math.random() * exp);
}

/**
 * Self-healing time-replenished token-bucket retry budget.
 * Lazily refills 1 token every 2,000ms without allocating background timers.
 */
class ClientRetryBudget {
  private tokens = 100;
  private lastRefillAt = Date.now();

  private readonly maxTokens = 100;
  private readonly retryCost = 10;
  private readonly successReward = 1;
  private readonly refillIntervalMs = 2_000;

  private refill(now = Date.now()): void {
    if (this.tokens >= this.maxTokens) {
      this.lastRefillAt = now;
      return;
    }

    const elapsed = now - this.lastRefillAt;
    if (elapsed < 0) {
      this.lastRefillAt = now;
      return;
    }
    if (elapsed < this.refillIntervalMs) {
      return;
    }

    const gained = Math.floor(elapsed / this.refillIntervalMs);
    if (gained > 0) {
      this.tokens = Math.min(this.maxTokens, this.tokens + gained);
      this.lastRefillAt += gained * this.refillIntervalMs;
    }
  }

  /** Checks whether enough tokens remain to execute another retry attempt. */
  public canRetry(): boolean {
    this.refill();
    return this.tokens >= this.retryCost;
  }

  /** Consumes retry tokens; returns false when the retry budget is exhausted. */
  public recordRetryAttempt(): boolean {
    this.refill();
    if (this.tokens >= this.retryCost) {
      this.tokens -= this.retryCost;
      return true;
    }
    return false;
  }

  /** Credits a small reward after a successful HTTP response. */
  public recordSuccess(): void {
    const now = Date.now();
    this.refill(now);
    if (this.tokens < this.maxTokens) {
      this.tokens = Math.min(this.maxTokens, this.tokens + this.successReward);
    }
    if (this.tokens >= this.maxTokens) {
      this.lastRefillAt = now;
    }
  }

  /** Returns the current available retry tokens after lazy refill. */
  public getAvailableTokens(): number {
    this.refill();
    return this.tokens;
  }

  /** Resets the retry budget back to full capacity. */
  public reset(): void {
    this.tokens = this.maxTokens;
    this.lastRefillAt = Date.now();
  }
}

/**
 * Shared singleton retry budget protecting backend routes from retry storms.
 */
export const retryBudget = new ClientRetryBudget();
