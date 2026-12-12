// src/DATA_HUB/API_CONFIG.ts

/**
 * ============================================================================
 * CENTRAL BACKEND API CONFIGURATION, ENDPOINT REGISTRY & TIMEOUT CONTROLLER
 * Single Responsibility: Base URL resolution, deterministic URL building,
 * typed endpoint/timeout registries, retryability predicates, and leak-free
 * AbortSignal composition.
 * Zero state, zero UI, zero network execution.
 * ============================================================================
 */

const LOCAL_DEV_HOSTS = new Set(['localhost', '127.0.0.1']);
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
export const API_ENDPOINTS = {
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
} as const;

/**
 * Centralized timeout presets (milliseconds) tuned per endpoint payload class.
 */
export const API_TIMEOUTS = {
  DEFAULT: 20_000,
  STATUS: 10_000,
  QUOTES: 8_000,
  OPTIONS_ATM: 6_000,
  MARKET: 20_000,
  INSTRUMENTS: 10_000,
  NEWS: 8_000,
  CANDLES: 25_000,
  CATALOGUE: 8_000,
} as const;

export type ApiQueryParams = Record<string, string | number | boolean | undefined | null>;

/**
 * Builds a canonical backend URL with deterministically sorted query parameters
 * so request deduplication cache keys stay stable regardless of caller key order.
 */
export function buildApiUrl(path: string, params?: ApiQueryParams): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const isSameOriginStatic = cleanPath.endsWith('.json') && !cleanPath.startsWith('/api/');
  const base = isSameOriginStatic ? cleanPath : `${API_BASE_URL}${cleanPath}`;

  if (!params) return base;

  const entries = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .sort(([a], [b]) => a.localeCompare(b));

  if (entries.length === 0) return base;

  const search = new URLSearchParams();
  for (let i = 0; i < entries.length; i++) {
    search.set(entries[i][0], String(entries[i][1]));
  }
  return `${base}?${search.toString()}`;
}

export interface TimeoutSignalHandle {
  signal: AbortSignal;
  cleanup: () => void;
}

/**
 * Creates a leak-free composite AbortSignal combining an internal timeout
 * (reason = TimeoutError) and an optional external caller AbortSignal.
 */
export function createTimeoutSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal | null
): TimeoutSignalHandle {
  const safeTimeout = Math.max(
    MIN_TIMEOUT_MS,
    Number.isFinite(timeoutMs) ? Math.floor(timeoutMs) : API_TIMEOUTS.DEFAULT
  );

  const controller = new AbortController();

  const timer = globalThis.setTimeout(() => {
    if (!controller.signal.aborted) {
      controller.abort(new DOMException(`Request timed out after ${safeTimeout}ms`, 'TimeoutError'));
    }
  }, safeTimeout);

  const onExternalAbort = () => {
    if (!controller.signal.aborted) {
      controller.abort(
        externalSignal?.reason ?? new DOMException('The operation was aborted.', 'AbortError')
      );
    }
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const cleanup = (): void => {
    globalThis.clearTimeout(timer);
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
  return typeof document === 'undefined' || document.visibilityState === 'visible';
}