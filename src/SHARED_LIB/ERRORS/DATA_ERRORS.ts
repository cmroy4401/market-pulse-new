// src/SHARED_LIB/ERRORS/DATA_ERRORS.ts

/**
 * ============================================================================
 * CENTRAL TYPED DATA ERROR TAXONOMY & CLASSIFIER
 * Single Responsibility: Canonical DataErrorCode constants, DataError class,
 * retryability/severity metadata, HTTP status mapping, and unknown-error
 * normalization.
 * Zero UI, Zero User-Facing Copy (lives in ERROR_MESSAGES.ts), Zero Secrets.
 * ============================================================================
 */

export const DATA_ERROR_CODES = Object.freeze({
  NO_TOKEN: 'NO_TOKEN',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  RATE_LIMIT: 'RATE_LIMIT',
  STALE_FEED: 'STALE_FEED',
  STREAM_DISCONNECTED: 'STREAM_DISCONNECTED',
  NETWORK_OFFLINE: 'NETWORK_OFFLINE',
  TIMEOUT: 'TIMEOUT',
  ABORTED: 'ABORTED',
  BACKEND_WARMING_UP: 'BACKEND_WARMING_UP',
  UPSTREAM_ERROR: 'UPSTREAM_ERROR',
  SCHEMA_INVALID: 'SCHEMA_INVALID',
  INSTRUMENT_NOT_FOUND: 'INSTRUMENT_NOT_FOUND',
  OPTION_CHAIN_UNAVAILABLE: 'OPTION_CHAIN_UNAVAILABLE',
  INSUFFICIENT_CANDLES: 'INSUFFICIENT_CANDLES',
  STORAGE_ERROR: 'STORAGE_ERROR',
  UNKNOWN: 'UNKNOWN',
} as const);

export type DataErrorCode =
  (typeof DATA_ERROR_CODES)[keyof typeof DATA_ERROR_CODES];

export type DataErrorSeverity = 'info' | 'warning' | 'error' | 'critical';

export type DataErrorCategory =
  | 'AUTH'
  | 'FEED'
  | 'NETWORK'
  | 'DATA'
  | 'STORAGE';

export interface DataErrorMeta {
  readonly retryable: boolean;
  readonly severity: DataErrorSeverity;
  readonly category: DataErrorCategory;
}

export interface DataErrorOptions {
  readonly httpStatus?: number;
  readonly source?: string;
  readonly symbol?: string;
  readonly detail?: string;
  readonly retryAfterMs?: number;
  readonly cause?: unknown;
}

export interface SerializedDataError {
  readonly name: 'DataError';
  readonly code: DataErrorCode;
  readonly severity: DataErrorSeverity;
  readonly category: DataErrorCategory;
  readonly retryable: boolean;
  readonly httpStatus?: number;
  readonly source?: string;
  readonly symbol?: string;
  readonly retryAfterMs?: number;
  readonly timestamp: number;
}

export const DATA_ERROR_META: Readonly<Record<DataErrorCode, DataErrorMeta>> =
  Object.freeze({
    NO_TOKEN: Object.freeze({
      retryable: false,
      severity: 'critical',
      category: 'AUTH',
    }),
    TOKEN_EXPIRED: Object.freeze({
      retryable: false,
      severity: 'critical',
      category: 'AUTH',
    }),
    RATE_LIMIT: Object.freeze({
      retryable: true,
      severity: 'warning',
      category: 'NETWORK',
    }),
    STALE_FEED: Object.freeze({
      retryable: true,
      severity: 'warning',
      category: 'FEED',
    }),
    STREAM_DISCONNECTED: Object.freeze({
      retryable: true,
      severity: 'error',
      category: 'FEED',
    }),
    NETWORK_OFFLINE: Object.freeze({
      retryable: true,
      severity: 'error',
      category: 'NETWORK',
    }),
    TIMEOUT: Object.freeze({
      retryable: true,
      severity: 'warning',
      category: 'NETWORK',
    }),
    ABORTED: Object.freeze({
      retryable: false,
      severity: 'info',
      category: 'NETWORK',
    }),
    BACKEND_WARMING_UP: Object.freeze({
      retryable: true,
      severity: 'warning',
      category: 'FEED',
    }),
    UPSTREAM_ERROR: Object.freeze({
      retryable: true,
      severity: 'error',
      category: 'NETWORK',
    }),
    SCHEMA_INVALID: Object.freeze({
      retryable: false,
      severity: 'error',
      category: 'DATA',
    }),
    INSTRUMENT_NOT_FOUND: Object.freeze({
      retryable: false,
      severity: 'warning',
      category: 'DATA',
    }),
    OPTION_CHAIN_UNAVAILABLE: Object.freeze({
      retryable: true,
      severity: 'warning',
      category: 'DATA',
    }),
    INSUFFICIENT_CANDLES: Object.freeze({
      retryable: false,
      severity: 'info',
      category: 'DATA',
    }),
    STORAGE_ERROR: Object.freeze({
      retryable: false,
      severity: 'warning',
      category: 'STORAGE',
    }),
    UNKNOWN: Object.freeze({
      retryable: false,
      severity: 'error',
      category: 'DATA',
    }),
  });

const VALID_CODE_SET = new Set<string>(Object.values(DATA_ERROR_CODES));

/**
 * Strongly-typed institutional error class for all DATA_HUB, feed, and parsing boundaries.
 */
export class DataError extends Error {
  public readonly code: DataErrorCode;
  public readonly severity: DataErrorSeverity;
  public readonly category: DataErrorCategory;
  public readonly retryable: boolean;
  public readonly httpStatus?: number;
  public readonly source?: string;
  public readonly symbol?: string;
  public readonly detail?: string;
  public readonly retryAfterMs?: number;
  public readonly timestamp: number;

  constructor(code: DataErrorCode, options: DataErrorOptions = {}) {
    const meta = DATA_ERROR_META[code];
    const message = options.detail
      ? `[${code}] ${options.detail}`
      : `[${code}]`;

    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    Object.setPrototypeOf(this, new.target.prototype);

    this.name = 'DataError';
    this.code = code;
    this.severity = meta.severity;
    this.category = meta.category;
    this.retryable = meta.retryable;
    this.httpStatus = options.httpStatus;
    this.source = options.source;
    this.symbol = options.symbol;
    this.detail = options.detail;
    this.retryAfterMs = options.retryAfterMs;
    this.timestamp = Date.now();
  }

  /**
   * Safe diagnostic payload (omits raw stacks and potential auth details).
   */
  public toJSON(): SerializedDataError {
    return {
      name: 'DataError',
      code: this.code,
      severity: this.severity,
      category: this.category,
      retryable: this.retryable,
      ...(this.httpStatus !== undefined ? { httpStatus: this.httpStatus } : {}),
      ...(this.source ? { source: this.source } : {}),
      ...(this.symbol ? { symbol: this.symbol } : {}),
      ...(this.retryAfterMs !== undefined
        ? { retryAfterMs: this.retryAfterMs }
        : {}),
      timestamp: this.timestamp,
    };
  }
}

export function isDataErrorCode(value: unknown): value is DataErrorCode {
  return typeof value === 'string' && VALID_CODE_SET.has(value);
}

export function isDataError(err: unknown): err is DataError {
  return err instanceof DataError;
}

export function getDataErrorMeta(code: DataErrorCode): DataErrorMeta {
  return DATA_ERROR_META[code];
}

export function isRetryableErrorCode(code: DataErrorCode): boolean {
  return DATA_ERROR_META[code].retryable;
}

/**
 * Maps HTTP status codes (and optional backend hints) to canonical DataErrorCode.
 */
export function classifyHttpStatus(
  status: number,
  hint?: string
): DataErrorCode {
  const lower = (hint ?? '').toLowerCase();

  if (lower.includes('no-token') || lower.includes('token is not set')) {
    return DATA_ERROR_CODES.NO_TOKEN;
  }

  switch (status) {
    case 401:
    case 403:
      return DATA_ERROR_CODES.TOKEN_EXPIRED;
    case 404:
      return DATA_ERROR_CODES.INSTRUMENT_NOT_FOUND;
    case 408:
    case 504:
      return DATA_ERROR_CODES.TIMEOUT;
    case 429:
      return DATA_ERROR_CODES.RATE_LIMIT;
    case 503:
      return DATA_ERROR_CODES.BACKEND_WARMING_UP;
    default:
      if (status >= 500) return DATA_ERROR_CODES.UPSTREAM_ERROR;
      if (status === 400 || status === 422) return DATA_ERROR_CODES.SCHEMA_INVALID;
      return DATA_ERROR_CODES.UNKNOWN;
  }
}

/**
 * Normalizes any thrown error (AbortError, TimeoutError, TypeError network failure,
 * QuotaExceededError, or existing DataError) into a clean typed DataError instance.
 */
export function normalizeDataError(
  err: unknown,
  context: {
    readonly source?: string;
    readonly symbol?: string;
    readonly httpStatus?: number;
  } = {}
): DataError {
  if (isDataError(err)) {
    return err;
  }

  if (context.httpStatus !== undefined && context.httpStatus >= 400) {
    const rawMsg = err instanceof Error ? err.message : undefined;
    const code = classifyHttpStatus(context.httpStatus, rawMsg);
    return new DataError(code, {
      httpStatus: context.httpStatus,
      source: context.source,
      symbol: context.symbol,
      detail: rawMsg,
      cause: err,
    });
  }

  if (err instanceof DOMException || err instanceof Error) {
    const name = err.name;
    const msg = err.message || '';
    const lower = msg.toLowerCase();

    if (name === 'AbortError') {
      return new DataError(DATA_ERROR_CODES.ABORTED, {
        source: context.source,
        symbol: context.symbol,
        cause: err,
      });
    }

    if (name === 'TimeoutError' || lower.includes('timed out') || lower.includes('timeout')) {
      return new DataError(DATA_ERROR_CODES.TIMEOUT, {
        source: context.source,
        symbol: context.symbol,
        detail: msg,
        cause: err,
      });
    }

    if (name === 'QuotaExceededError' || lower.includes('localstorage')) {
      return new DataError(DATA_ERROR_CODES.STORAGE_ERROR, {
        source: context.source,
        symbol: context.symbol,
        detail: msg,
        cause: err,
      });
    }

    const browserOffline =
      typeof navigator !== 'undefined' && navigator.onLine === false;

    if (
      browserOffline ||
      name === 'TypeError' &&
        (lower.includes('failed to fetch') ||
          lower.includes('network') ||
          lower.includes('load failed'))
    ) {
      return new DataError(DATA_ERROR_CODES.NETWORK_OFFLINE, {
        source: context.source,
        symbol: context.symbol,
        detail: msg,
        cause: err,
      });
    }

    if (lower.includes('no-token') || lower.includes('access token missing')) {
      return new DataError(DATA_ERROR_CODES.NO_TOKEN, {
        source: context.source,
        symbol: context.symbol,
        detail: msg,
        cause: err,
      });
    }

    return new DataError(DATA_ERROR_CODES.UNKNOWN, {
      source: context.source,
      symbol: context.symbol,
      detail: msg,
      cause: err,
    });
  }

  return new DataError(DATA_ERROR_CODES.UNKNOWN, {
    source: context.source,
    symbol: context.symbol,
    detail: typeof err === 'string' ? err : undefined,
    cause: err,
  });
}

export function createDataError(
  code: DataErrorCode,
  options?: DataErrorOptions
): DataError {
  return new DataError(code, options);
}