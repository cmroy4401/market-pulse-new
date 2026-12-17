// src/SHARED_LIB/ERRORS/DATA_ERRORS.ts

/**
 * ============================================================================
 * CENTRAL TYPED DATA ERROR TAXONOMY & CLASSIFIER
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Canonical DataErrorCode constants, DataError class,
 * retryability/severity metadata, automatic HTTP status & context extraction,
 * auth/rate-limit classifiers, error fingerprinting, credential redaction, and
 * unknown-error normalization.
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

export interface NormalizeDataErrorContext {
  readonly source?: string;
  readonly symbol?: string;
  readonly httpStatus?: number;
  readonly retryAfterMs?: number;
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
const MAX_DETAIL_LENGTH = 320;

const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const SECRET_PAIR_RE =
  /\b(access_token|refresh_token|api_key|apikey|authorization|secret|token)\s*([:=])\s*[^\s&;,"']+/gi;

/**
 * Scrubs accidental Bearer tokens or secret query/header pairs from upstream
 * error details so sensitive values never enter logs or telemetry.
 */
function redactSensitiveDetail(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  const scrubbed = trimmed
    .replace(BEARER_RE, 'Bearer [REDACTED]')
    .replace(SECRET_PAIR_RE, '$1$2[REDACTED]');

  return scrubbed.length > MAX_DETAIL_LENGTH
    ? `${scrubbed.slice(0, MAX_DETAIL_LENGTH)}…`
    : scrubbed;
}

function readObjectProp(obj: unknown, key: string): unknown {
  if (obj !== null && typeof obj === 'object' && key in obj) {
    return (obj as Record<string, unknown>)[key];
  }
  return undefined;
}

function extractHttpStatus(err: unknown): number | undefined {
  const raw =
    readObjectProp(err, 'httpStatus') ??
    readObjectProp(err, 'status') ??
    readObjectProp(err, 'statusCode');
  if (
    typeof raw === 'number' &&
    Number.isInteger(raw) &&
    raw >= 100 &&
    raw <= 599
  ) {
    return raw;
  }
  return undefined;
}

function extractRetryAfterMs(err: unknown): number | undefined {
  const raw = readObjectProp(err, 'retryAfterMs');
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.round(raw);
  }
  return undefined;
}

function extractErrorMessage(err: unknown): string | undefined {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err.trim()) return err;
  const msg = readObjectProp(err, 'error') ?? readObjectProp(err, 'message');
  return typeof msg === 'string' && msg.trim() ? msg : undefined;
}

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
    const safeDetail = redactSensitiveDetail(options.detail);
    const message = safeDetail ? `[${code}] ${safeDetail}` : `[${code}]`;

    super(
      message,
      options.cause !== undefined ? { cause: options.cause } : undefined
    );
    Object.setPrototypeOf(this, new.target.prototype);

    this.name = 'DataError';
    this.code = code;
    this.severity = meta.severity;
    this.category = meta.category;
    this.retryable = meta.retryable;
    this.httpStatus = options.httpStatus;
    this.source = options.source;
    this.symbol = options.symbol;
    this.detail = safeDetail;
    this.retryAfterMs = options.retryAfterMs;
    this.timestamp = Date.now();
  }

  /**
   * Safe diagnostic payload (omits raw stacks and sensitive auth details).
   */
  public toJSON(): SerializedDataError {
    return {
      name: 'DataError',
      code: this.code,
      severity: this.severity,
      category: this.category,
      retryable: this.retryable,
      ...(this.httpStatus !== undefined
        ? { httpStatus: this.httpStatus }
        : {}),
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
 * Ergonomic 1-liner check for retry loops (accepts DataError, Error, or unknown).
 */
export function isRetryableError(err: unknown): boolean {
  if (isDataError(err)) return err.retryable;
  return normalizeDataError(err).retryable;
}

/**
 * Returns true if the error represents a benign AbortError / ABORTED cancellation.
 */
export function isAbortDataError(err: unknown): boolean {
  if (isDataError(err)) return err.code === DATA_ERROR_CODES.ABORTED;
  if (isDataErrorCode(err)) return err === DATA_ERROR_CODES.ABORTED;
  if (err instanceof DOMException || err instanceof Error) {
    return err.name === 'AbortError';
  }
  return false;
}

/**
 * Returns true for broker authentication/token failures (NO_TOKEN or TOKEN_EXPIRED).
 */
export function isAuthDataError(err: unknown): boolean {
  const code = isDataErrorCode(err)
    ? err
    : isDataError(err)
      ? err.code
      : normalizeDataError(err).code;
  return (
    code === DATA_ERROR_CODES.NO_TOKEN ||
    code === DATA_ERROR_CODES.TOKEN_EXPIRED
  );
}

/**
 * Returns true for upstream HTTP 429 rate-limit responses.
 */
export function isRateLimitDataError(err: unknown): boolean {
  const code = isDataErrorCode(err)
    ? err
    : isDataError(err)
      ? err.code
      : normalizeDataError(err).code;
  return code === DATA_ERROR_CODES.RATE_LIMIT;
}

/**
 * Generates a deterministic deduplication key ("CODE:SOURCE:SYMBOL") for
 * Alert Bell and System Doctor cooldown throttling.
 */
export function getErrorFingerprint(
  err: unknown,
  context?: NormalizeDataErrorContext
): string {
  const normalized = isDataErrorCode(err)
    ? new DataError(err, context)
    : normalizeDataError(err, context);

  const src = (normalized.source ?? 'app').trim().toLowerCase();
  const sym = (normalized.symbol ?? '*').trim().toUpperCase();
  return `${normalized.code}:${src}:${sym}`;
}

/**
 * Maps HTTP status codes (and optional backend hints) to canonical DataErrorCode.
 */
export function classifyHttpStatus(
  status: number,
  hint?: string
): DataErrorCode {
  const lower = (hint ?? '').toLowerCase();

  if (
    lower.includes('no-token') ||
    lower.includes('token is not set') ||
    lower.includes('token missing')
  ) {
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
      if (status === 400 || status === 422) {
        return DATA_ERROR_CODES.SCHEMA_INVALID;
      }
      return DATA_ERROR_CODES.UNKNOWN;
  }
}

/**
 * Normalizes any thrown error (AbortError, TimeoutError, SyntaxError,
 * TypeError network failure, QuotaExceededError, response-like `{ status }`,
 * or existing DataError) into a clean typed DataError instance with context.
 */
export function normalizeDataError(
  err: unknown,
  context: NormalizeDataErrorContext = {}
): DataError {
  if (isDataError(err)) {
    const needsEnrich =
      (!err.source && Boolean(context.source)) ||
      (!err.symbol && Boolean(context.symbol)) ||
      (err.httpStatus === undefined && context.httpStatus !== undefined) ||
      (err.retryAfterMs === undefined && context.retryAfterMs !== undefined);

    if (!needsEnrich) return err;

    return new DataError(err.code, {
      httpStatus: err.httpStatus ?? context.httpStatus,
      source: err.source ?? context.source,
      symbol: err.symbol ?? context.symbol,
      detail: err.detail,
      retryAfterMs: err.retryAfterMs ?? context.retryAfterMs,
      cause: err.cause ?? err,
    });
  }

  const rawMsg = extractErrorMessage(err);
  const lowerMsg = (rawMsg ?? '').toLowerCase();
  const resolvedStatus = context.httpStatus ?? extractHttpStatus(err);
  const resolvedRetryAfter = context.retryAfterMs ?? extractRetryAfterMs(err);

  // 1. Inspect DOMException / Error subclasses first for exact classification
  if (err instanceof DOMException || err instanceof Error) {
    const name = err.name;

    if (name === 'AbortError') {
      return new DataError(DATA_ERROR_CODES.ABORTED, {
        source: context.source,
        symbol: context.symbol,
        cause: err,
      });
    }

    if (
      name === 'TimeoutError' ||
      lowerMsg.includes('timed out') ||
      lowerMsg.includes('timeout')
    ) {
      return new DataError(DATA_ERROR_CODES.TIMEOUT, {
        httpStatus: resolvedStatus,
        source: context.source,
        symbol: context.symbol,
        detail: rawMsg,
        retryAfterMs: resolvedRetryAfter,
        cause: err,
      });
    }

    // Classify JSON / payload SyntaxError before network-offline check
    if (name === 'SyntaxError') {
      return new DataError(DATA_ERROR_CODES.SCHEMA_INVALID, {
        httpStatus: resolvedStatus,
        source: context.source,
        symbol: context.symbol,
        detail: rawMsg,
        cause: err,
      });
    }

    if (name === 'QuotaExceededError' || lowerMsg.includes('localstorage')) {
      return new DataError(DATA_ERROR_CODES.STORAGE_ERROR, {
        source: context.source,
        symbol: context.symbol,
        detail: rawMsg,
        cause: err,
      });
    }
  }

  // 2. Explicit or extracted HTTP status >= 400
  if (resolvedStatus !== undefined && resolvedStatus >= 400) {
    const code = classifyHttpStatus(resolvedStatus, rawMsg);
    return new DataError(code, {
      httpStatus: resolvedStatus,
      source: context.source,
      symbol: context.symbol,
      detail: rawMsg,
      retryAfterMs: resolvedRetryAfter,
      cause: err,
    });
  }

  // 3. Explicit missing broker token hints
  if (
    lowerMsg.includes('no-token') ||
    lowerMsg.includes('access token missing') ||
    lowerMsg.includes('token is not set')
  ) {
    return new DataError(DATA_ERROR_CODES.NO_TOKEN, {
      source: context.source,
      symbol: context.symbol,
      detail: rawMsg,
      cause: err,
    });
  }

  // 4. Network offline or fetch transport TypeError
  const browserOffline =
    typeof navigator !== 'undefined' && navigator.onLine === false;
  const isFetchTypeError =
    err instanceof TypeError &&
    (lowerMsg.includes('failed to fetch') ||
      lowerMsg.includes('network') ||
      lowerMsg.includes('load failed'));

  if (browserOffline || isFetchTypeError) {
    return new DataError(DATA_ERROR_CODES.NETWORK_OFFLINE, {
      source: context.source,
      symbol: context.symbol,
      detail: rawMsg,
      cause: err,
    });
  }

  return new DataError(DATA_ERROR_CODES.UNKNOWN, {
    httpStatus: resolvedStatus,
    source: context.source,
    symbol: context.symbol,
    detail: rawMsg,
    retryAfterMs: resolvedRetryAfter,
    cause: err,
  });
}

export function createDataError(
  code: DataErrorCode,
  options?: DataErrorOptions
): DataError {
  return new DataError(code, options);
}