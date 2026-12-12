// src/DATA_HUB/API_CONFIG.ts

/**
 * ============================================================================
 * CENTRAL BACKEND API CONFIGURATION, ENDPOINT REGISTRY & TIMEOUT CONTROLLER
 * Single Responsibility: Base URL resolution, deterministic URL building,
 * typed endpoint/timeout registries, retryability predicates, token-bucket
 * retry budget, and leak-free AbortSignal composition.
 * Benchmarked Repos:
 *   1. CCXT (ccxt/ccxt): Deterministic URL query parameter & array serialization.
 *   2. AWS SDK for JS v3 (aws/aws-sdk-js-v3): Full Jitter Backoff & Token-Bucket Retry Budget.
 * Zero state side-effects, zero UI, zero network execution.
 * ============================================================================
 */

const LOCAL_DEV_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const DEFAULT_LOCAL_BACKEND = 'http://localhost:8787';
const MIN_TIMEOUT_MS = 100;

const RETRYABLE_HTTP_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504]);

function resolveInitialBaseUrl(): string {
  const envBase =
    (import.meta.env.VITE_API_BASE as string | undefined) ||
    (import.meta.env.VITE_BACKEND_URL as string | undefined) ||
    '';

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
 * STATUS uses 25,000ms to safely absorb cloud backend cold-start wakeups.
 */
export const API_TIMEOUTS = Object.freeze({
  DEFAULT: 20_000,
  STATUS: 25_000,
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
 * Benchmarked with CCXT URL serialization:
 * - Handles fully-qualified URLs (http/https) without double prepending.
 * - Safely serializes array parameters (e.g. symbols: ['NIFTY', 'BANKNIFTY'] -> symbols=NIFTY,BANKNIFTY).
 * - Normalizes existing query strings in path and merges parameters deterministically.
 */
export function buildApiUrl(path: string, params?: ApiQueryParams): string {
  const trimmedPath = path.trim();
  const qIndex = trimmedPath.indexOf('?');
  const rawPathOnly = qIndex >= 0 ? trimmedPath.slice(0, qIndex) : trimmedPath;
  const existingQuery = qIndex >= 0 ? trimmedPath.slice(qIndex + 1) : '';

  let base: string;
  if (/^https?:\/\//i.test(rawPathOnly)) {
    base = rawPathOnly;
  } else {
    const cleanPath = rawPathOnly.startsWith('/') ? rawPathOnly : `/${rawPathOnly}`;
    const isSameOriginStatic = cleanPath.endsWith('.json') && !cleanPath.startsWith('/api/');
    base = isSameOriginStatic ? cleanPath : `${API_BASE_URL}${cleanPath}`;
  }

  if (!params && !existingQuery) {
    return base;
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
    return base;
  }

  const sortedKeys = Array.from(merged.keys()).sort((a, b) =>
    a.localeCompare(b)
  );
  const search = new URLSearchParams();
  for (let i = 0; i < sortedKeys.length; i++) {
    const k = sortedKeys[i];
    search.set(k, merged.get(k)!);
  }

  return `${base}?${search.toString()}`;
}

export interface TimeoutSignalHandle {
  readonly signal: AbortSignal;
  readonly cleanup: () => void;
}

/**
 * Creates a leak-free composite AbortSignal combining an internal timeout
 * (reason = TimeoutError) and an optional external caller AbortSignal.
 * - Pre-aborted fast path: allocates zero timers if externalSignal is already aborted.
 * - Automatically clears internal timer the instant externalSignal aborts.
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

  const safeTimeout = Math.max(
    MIN_TIMEOUT_MS,
    Number.isFinite(timeoutMs) ? Math.floor(timeoutMs) : API_TIMEOUTS.DEFAULT
  );

  let timer: ReturnType<typeof globalThis.setTimeout> | null =
    globalThis.setTimeout(() => {
      timer = null;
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

  return { signal: controller.signal, cleanup };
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
 * Returns true for transient transport/timeout glitches (never retries AbortError).
 */
export function isTransientError(err: unknown): boolean {
  if (isAbortError(err)) return false;
  if (isTimeoutError(err)) return true;

  if (err instanceof TypeError) {
    return true;
  }

  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes('network') ||
      msg.includes('failed to fetch') ||
      msg.includes('load failed') ||
      msg.includes('timeout') ||
      msg.includes('econnreset') ||
      msg.includes('etimedout')
    );
  }

  return false;
}

export function isTabVisible(): boolean {
  return (
    typeof document === 'undefined' || document.visibilityState === 'visible'
  );
}

export function isBrowserOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/**
 * Full Jitter Exponential Backoff Calculation (AWS SDK v3 / CCXT Pattern)
 * Spreads concurrent retry waves to avoid thundering-herd spikes on the server.
 */
export function calculateBackoffWithJitter(
  attempt: number,
  baseMs = 350,
  maxMs = 4000
): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt)));
  return Math.floor(Math.random() * exp);
}

/**
 * Client-Side Token-Bucket Retry Budget (AWS SDK v3 Architecture Pattern)
 * Prevents client-side retry storms when the upstream backend is degraded.
 * Each retry costs 10 tokens; successful responses restore tokens up to capacity (100).
 */
class ClientRetryBudget {
  private tokens = 100;
  private readonly maxTokens = 100;
  private readonly retryCost = 10;
  private readonly successReward = 1;

  public canRetry(): boolean {
    return this.tokens >= this.retryCost;
  }

  public recordRetryAttempt(): boolean {
    if (this.tokens >= this.retryCost) {
      this.tokens -= this.retryCost;
      return true;
    }
    return false;
  }

  public recordSuccess(): void {
    if (this.tokens < this.maxTokens) {
      this.tokens = Math.min(this.maxTokens, this.tokens + this.successReward);
    }
  }

  public getAvailableTokens(): number {
    return this.tokens;
  }

  public reset(): void {
    this.tokens = this.maxTokens;
  }
}

export const retryBudget = new ClientRetryBudget();