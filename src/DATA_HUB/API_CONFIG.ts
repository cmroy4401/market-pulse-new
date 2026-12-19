// src/DATA_HUB/API_CONFIG.ts

/**
 * ============================================================================
 * CENTRAL BACKEND API CONFIGURATION, ENDPOINT REGISTRY & TIMEOUT CONTROLLER
 * ============================================================================
 * Backend connection utilities. No UI or network execution.
 *
 * Single Responsibility: Base URL resolution, deterministic URL building,
 * typed endpoint/timeout registries, retryability predicates, self-healing
 * time-replenished token-bucket retry budget, and leak-free AbortSignal
 * composition.
 *
 * The retry budget has in-memory state; this module performs no network requests.
 * ============================================================================
 */

const LOCAL_DEV_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
]);

const DEFAULT_LOCAL_BACKEND = 'http://localhost:8787';
const MIN_TIMEOUT_MS = 100;
const MAX_TIMEOUT_MS = 2_147_483_647;

const RETRYABLE_HTTP_STATUS_CODES = new Set([
  408,
  429,
  500,
  502,
  503,
  504,
]);

function resolveInitialBaseUrl(): string {
  // VITE_API_BASE is the only frontend backend configuration variable.
  const envBase =
    (import.meta.env.VITE_API_BASE as string | undefined) || '';

  const trimmedEnv = envBase.trim();

  if (trimmedEnv.length > 0) {
    return trimmedEnv.replace(/\/+$/, '');
  }

  if (
    typeof window !== 'undefined' &&
    LOCAL_DEV_HOSTS.has(window.location.hostname)
  ) {
    return DEFAULT_LOCAL_BACKEND;
  }

  return '';
}

export const API_BASE_URL: string = resolveInitialBaseUrl();

export function getApiBaseUrl(): string {
  return API_BASE_URL;
}

/**
 * Single immutable registry for every backend API route used across the platform.
 */
export const API_ENDPOINTS = Object.freeze({
  STATUS: '/api/status',
  QUOTES: '/api/quotes',
  STREAM: '/api/stream',
  OPTIONS_ATM: '/api/options/atm',
  MARKET: '/api/market',
  INSTRUMENTS: '/api/instruments',
  NEWS: '/api/news',
  CANDLES_HISTORY: '/api/candles/history',
  CANDLES_INTRADAY: '/api/candles/intraday',
  UNDERLYINGS_CATALOGUE: '/underlyings.json',
} as const);

/**
 * Centralized timeout presets (milliseconds) tuned per endpoint payload class.
 * STATUS uses 30,000ms to safely absorb cloud backend cold-start wakeups.
 */
export const API_TIMEOUTS = Object.freeze({
  DEFAULT: 20_000,
  STATUS: 30_000,
  QUOTES: 8_000,
  OPTIONS_ATM: 6_000,
  MARKET: 20_000,
  INSTRUMENTS: 10_000,
  NEWS: 8_000,
  CANDLES: 25_000,
  CATALOGUE: 8_000,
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
 * - Handles fully-qualified URLs (http/https) without double prepending.
 * - Safely serializes array parameters.
 * - Normalizes existing query strings and merges parameters deterministically.
 */
export function buildApiUrl(
  path: string,
  params?: ApiQueryParams
): string {
  const trimmedPath = path.trim();

  // A fragment is not part of a query; preserve it after serializing params.
  const hashIndex = trimmedPath.indexOf('#');

  const fragment =
    hashIndex >= 0 ? trimmedPath.slice(hashIndex) : '';

  const pathAndQuery =
    hashIndex >= 0 ? trimmedPath.slice(0, hashIndex) : trimmedPath;

  const qIndex = pathAndQuery.indexOf('?');

  const rawPathOnly =
    qIndex >= 0 ? pathAndQuery.slice(0, qIndex) : pathAndQuery;

  const existingQuery =
    qIndex >= 0 ? pathAndQuery.slice(qIndex + 1) : '';

  let base: string;

  if (/^https?:\/\//i.test(rawPathOnly)) {
    base = rawPathOnly;
  } else {
    const cleanPath = rawPathOnly.startsWith('/')
      ? rawPathOnly
      : `/${rawPathOnly}`;

    const isSameOriginStatic =
      cleanPath.endsWith('.json') &&
      !cleanPath.startsWith('/api/');

    base = isSameOriginStatic
      ? cleanPath
      : `${API_BASE_URL}${cleanPath}`;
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

    for (let i = 0; i < entries.length; i++) {
      const [key, value] = entries[i];

      if (
        value === undefined ||
        value === null ||
        value === ''
      ) {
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

  for (let i = 0; i < sortedKeys.length; i++) {
    const k = sortedKeys[i];
    search.set(k, merged.get(k)!);
  }

  return `${base}?${search.toString()}${fragment}`;
}

export interface TimeoutSignalHandle {
  readonly signal: AbortSignal;
  readonly cleanup: () => void;
}

/**
 * Creates a composite AbortSignal combining an internal timeout
 * (reason = TimeoutError) and an optional external caller AbortSignal.
 * - Pre-aborted fast path allocates no timer.
 * - External abort clears the internal timer.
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
      Number.isFinite(timeoutMs)
        ? Math.floor(timeoutMs)
        : API_TIMEOUTS.DEFAULT
    )
  );

  let timer: ReturnType<typeof globalThis.setTimeout> | null =
    globalThis.setTimeout(() => {
      timer = null;

      externalSignal?.removeEventListener(
        'abort',
        onExternalAbort
      );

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
    externalSignal.addEventListener(
      'abort',
      onExternalAbort,
      { once: true }
    );
  }

  const cleanup = (): void => {
    if (timer !== null) {
      globalThis.clearTimeout(timer);
      timer = null;
    }

    if (externalSignal) {
      externalSignal.removeEventListener(
        'abort',
        onExternalAbort
      );
    }
  };

  return {
    signal: controller.signal,
    cleanup,
  };
}

export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException || err instanceof Error) &&
    err.name === 'AbortError'
  );
}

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
 * AbortError and recognizable local programming TypeErrors are not retried.
 * Classification is heuristic.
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

export function isTabVisible(): boolean {
  return (
    typeof document === 'undefined' ||
    document.visibilityState === 'visible'
  );
}

export function isBrowserOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/**
 * Full Jitter Exponential Backoff Calculation.
 * Spreads concurrent retry waves to avoid thundering-herd spikes on the server.
 */
export function calculateBackoffWithJitter(
  attempt: number,
  baseMs = 350,
  maxMs = 4000
): number {
  const safeAttempt = Number.isFinite(attempt)
    ? Math.max(0, Math.floor(attempt))
    : 0;

  const safeBase = Number.isFinite(baseMs)
    ? Math.max(0, baseMs)
    : 350;

  const safeMax = Number.isFinite(maxMs)
    ? Math.max(0, maxMs)
    : 4000;

  if (safeBase === 0 || safeMax === 0) {
    return 0;
  }

  const exp = Math.min(
    safeMax,
    safeBase * Math.pow(2, safeAttempt)
  );

  return Math.floor(Math.random() * exp);
}

/**
 * Self-Healing Time-Replenished Token-Bucket Retry Budget.
 * - Prevents client-side retry storms during degraded backend periods.
 * - Lazily refills one token every 2,000ms without a background timer.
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

    const gained = Math.floor(
      elapsed / this.refillIntervalMs
    );

    if (gained > 0) {
      this.tokens = Math.min(
        this.maxTokens,
        this.tokens + gained
      );

      this.lastRefillAt += gained * this.refillIntervalMs;
    }
  }

  public canRetry(): boolean {
    this.refill();
    return this.tokens >= this.retryCost;
  }

  public recordRetryAttempt(): boolean {
    this.refill();

    if (this.tokens >= this.retryCost) {
      this.tokens -= this.retryCost;
      return true;
    }

    return false;
  }

  public recordSuccess(): void {
    const now = Date.now();

    this.refill(now);

    if (this.tokens < this.maxTokens) {
      this.tokens = Math.min(
        this.maxTokens,
        this.tokens + this.successReward
      );
    }

    if (this.tokens >= this.maxTokens) {
      this.lastRefillAt = now;
    }
  }

  public getAvailableTokens(): number {
    this.refill();
    return this.tokens;
  }

  public reset(): void {
    this.tokens = this.maxTokens;
    this.lastRefillAt = Date.now();
  }
}

export const retryBudget = new ClientRetryBudget();