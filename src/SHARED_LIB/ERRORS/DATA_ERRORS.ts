// src/SHARED_LIB/ERRORS/DATA_ERRORS.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/ERRORS/DATA_ERRORS.ts — STEP 02 (FILE 09/37)
 * CANONICAL DATA ERROR CODES, SECRET REDACTION & UNIVERSAL ERROR NORMALIZER
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the zero-dependency, security-hardened error model and universal
 *   normalization pipeline for all Stock Pulse transport, SSE stream, Upstox
 *   provider, and Schema-1 payload failures:
 *     - Runtime-safe `DataErrorCode` enum (`as const` + union type) covering
 *       network, timeout, intentional abort, SSE stream, HTTP/auth, rate-limit,
 *       provider, market-status, and schema/JSON errors.
 *     - Deterministic `DATA_ERROR_DEFAULTS` registry assigning category,
 *       severity (`silent` for intentional `ABORTED`), and retryability.
 *     - Multi-pass secret, Bearer/JWT token, credential-URL, query-parameter,
 *       and server filesystem-path redaction (`redactSensitiveText`,
 *       `redactEndpointUrl`, `redactErrorContext`) with circular-ref guards.
 *     - Cross-realm branded `DataError` class with stable deduplication
 *       fingerprints (`buildErrorFingerprint`), `withContext()`, and `toJSON()`.
 *     - Universal `normalizeDataError()` and `fromHttpResponse()` parsers
 *       handling Fetch `AbortError`/`TimeoutError`, offline states, HTTP
 *       `Retry-After` headers (seconds & HTTP-date), Upstox `UDAPI*` codes,
 *       and malformed JSON/payload exceptions.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  None (100% pure leaf module; safe in browser, Web Workers, and
 *              Termux/Node tests).
 *   - Exports: `DATA_ERROR_BRAND`, `DataErrorCode`, `DATA_ERROR_DEFAULTS`,
 *              `DataErrorCategory`, `DataErrorSeverity`, `DataErrorDefaults`,
 *              `DataErrorContext`, `DataErrorInit`, `SerializedDataError`,
 *              `NormalizeErrorContext`, `HttpResponseLike`, `DataError`,
 *              `redactSensitiveText`, `redactEndpointUrl`,
 *              `redactErrorContext`, `parseRetryAfterMs`,
 *              `mapHttpStatusToErrorCode`, `buildErrorFingerprint`,
 *              `createDataError`, `fromHttpResponse`, `normalizeDataError`,
 *              `isDataError`, `isAbortError`, `isRetryableDataError`,
 *              `isAuthDataError`.
 *   - State:   Zero mutable module state (frozen lookup tables & pure helpers).
 *
 * Connected Modules:
 *   - Imports: None (leaf foundation).
 *   - Used by: `ERRORS/ERROR_MESSAGES.ts`, `ERRORS/index.ts`, `DATA_HUB/`,
 *              `HEADER_SHELL/`, `PROFILE_PAGE/`, `AI_AGENTS/`,
 *              `INTRADAY_BOOSTER/`, `STOCKS_TAB/`, and `CHART_PAGE/` via
 *              `@/SHARED_LIB`.
 * ============================================================================
 */

/** Cross-realm brand symbol ensuring `isDataError()` works across workers/bundles. */
export const DATA_ERROR_BRAND = Symbol.for('stock_pulse.data_error');

/** Canonical error codes for transport, SSE, auth, provider, market & schema errors. */
export const DataErrorCode = Object.freeze({
  NETWORK_OFFLINE: 'NETWORK_OFFLINE',
  NETWORK_ERROR: 'NETWORK_ERROR',
  TIMEOUT: 'TIMEOUT',
  ABORTED: 'ABORTED',
  STREAM_DISCONNECTED: 'STREAM_DISCONNECTED',
  STREAM_STALE: 'STREAM_STALE',
  AUTH_REQUIRED: 'AUTH_REQUIRED',
  AUTH_EXPIRED: 'AUTH_EXPIRED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  RATE_LIMITED: 'RATE_LIMITED',
  UPSTREAM_UNAVAILABLE: 'UPSTREAM_UNAVAILABLE',
  SERVER_ERROR: 'SERVER_ERROR',
  BAD_REQUEST: 'BAD_REQUEST',
  PROVIDER_UNAVAILABLE: 'PROVIDER_UNAVAILABLE',
  MARKET_CLOSED: 'MARKET_CLOSED',
  SYMBOL_NOT_FOUND: 'SYMBOL_NOT_FOUND',
  NO_DATA_AVAILABLE: 'NO_DATA_AVAILABLE',
  INVALID_JSON: 'INVALID_JSON',
  SCHEMA_MISMATCH: 'SCHEMA_MISMATCH',
  INVALID_PAYLOAD: 'INVALID_PAYLOAD',
  UNKNOWN: 'UNKNOWN',
} as const);

export type DataErrorCode = (typeof DataErrorCode)[keyof typeof DataErrorCode];

export type DataErrorCategory =
  | 'network'
  | 'stream'
  | 'auth'
  | 'rate-limit'
  | 'upstream'
  | 'market'
  | 'schema'
  | 'client'
  | 'cancelled'
  | 'unknown';

export type DataErrorSeverity =
  | 'silent'
  | 'info'
  | 'warning'
  | 'error'
  | 'critical';

export interface DataErrorDefaults {
  readonly category: DataErrorCategory;
  readonly severity: DataErrorSeverity;
  readonly retryable: boolean;
  readonly defaultMessage: string;
}

export type DataErrorContext = Readonly<Record<string, unknown>>;

export interface DataErrorInit {
  readonly message?: string;
  readonly severity?: DataErrorSeverity;
  readonly retryable?: boolean;
  readonly httpStatus?: number | null;
  readonly retryAfterMs?: number | null;
  readonly endpoint?: string | null;
  readonly symbol?: string | null;
  readonly source?: string | null;
  readonly providerCode?: string | null;
  readonly timestamp?: number;
  readonly context?: Record<string, unknown> | null;
  readonly cause?: unknown;
}

export interface NormalizeErrorContext {
  readonly endpoint?: string | null;
  readonly symbol?: string | null;
  readonly source?: string | null;
  readonly httpStatus?: number | null;
  readonly retryAfterMs?: number | null;
  readonly providerCode?: string | null;
  readonly fallbackCode?: DataErrorCode;
  readonly context?: Record<string, unknown> | null;
}

export interface SerializedDataError {
  readonly name: 'DataError';
  readonly code: DataErrorCode;
  readonly category: DataErrorCategory;
  readonly severity: DataErrorSeverity;
  readonly message: string;
  readonly retryable: boolean;
  readonly httpStatus: number | null;
  readonly retryAfterMs: number | null;
  readonly endpoint: string | null;
  readonly symbol: string | null;
  readonly source: string | null;
  readonly providerCode: string | null;
  readonly timestamp: number;
  readonly fingerprint: string;
  readonly context: DataErrorContext;
}

/** Structural Fetch `Response` contract safe across browser, Worker, and Node runtimes. */
export interface HttpResponseLike {
  readonly status: number;
  readonly ok?: boolean;
  readonly statusText?: string;
  readonly url?: string;
  readonly headers?: {
    get(name: string): string | null;
  } | null;
}

/** Default classification metadata for every canonical `DataErrorCode`. */
export const DATA_ERROR_DEFAULTS: Readonly<
  Record<DataErrorCode, DataErrorDefaults>
> = Object.freeze({
  [DataErrorCode.NETWORK_OFFLINE]: Object.freeze({
    category: 'network',
    severity: 'error',
    retryable: true,
    defaultMessage: 'Device appears offline — unable to reach market data server.',
  }),
  [DataErrorCode.NETWORK_ERROR]: Object.freeze({
    category: 'network',
    severity: 'error',
    retryable: true,
    defaultMessage: 'Network request failed before receiving a server response.',
  }),
  [DataErrorCode.TIMEOUT]: Object.freeze({
    category: 'network',
    severity: 'warning',
    retryable: true,
    defaultMessage: 'Market data request timed out before completion.',
  }),
  [DataErrorCode.ABORTED]: Object.freeze({
    category: 'cancelled',
    severity: 'silent',
    retryable: false,
    defaultMessage: 'Request was cancelled.',
  }),
  [DataErrorCode.STREAM_DISCONNECTED]: Object.freeze({
    category: 'stream',
    severity: 'error',
    retryable: true,
    defaultMessage: 'Live market stream disconnected.',
  }),
  [DataErrorCode.STREAM_STALE]: Object.freeze({
    category: 'stream',
    severity: 'warning',
    retryable: true,
    defaultMessage: 'Live market feed has not emitted fresh ticks recently.',
  }),
  [DataErrorCode.AUTH_REQUIRED]: Object.freeze({
    category: 'auth',
    severity: 'critical',
    retryable: false,
    defaultMessage: 'Market feed authentication token is missing on the server.',
  }),
  [DataErrorCode.AUTH_EXPIRED]: Object.freeze({
    category: 'auth',
    severity: 'critical',
    retryable: false,
    defaultMessage: 'Upstream market feed token has expired and needs refresh.',
  }),
  [DataErrorCode.FORBIDDEN]: Object.freeze({
    category: 'auth',
    severity: 'error',
    retryable: false,
    defaultMessage: 'Access to the requested market endpoint was denied.',
  }),
  [DataErrorCode.NOT_FOUND]: Object.freeze({
    category: 'client',
    severity: 'error',
    retryable: false,
    defaultMessage: 'Requested market resource or endpoint was not found.',
  }),
  [DataErrorCode.RATE_LIMITED]: Object.freeze({
    category: 'rate-limit',
    severity: 'warning',
    retryable: true,
    defaultMessage: 'Request rate limit reached; cooling down before retry.',
  }),
  [DataErrorCode.UPSTREAM_UNAVAILABLE]: Object.freeze({
    category: 'upstream',
    severity: 'error',
    retryable: true,
    defaultMessage: 'Upstream market data provider or backend is temporarily unavailable.',
  }),
  [DataErrorCode.SERVER_ERROR]: Object.freeze({
    category: 'upstream',
    severity: 'error',
    retryable: true,
    defaultMessage: 'Backend market server encountered an unexpected error.',
  }),
  [DataErrorCode.BAD_REQUEST]: Object.freeze({
    category: 'client',
    severity: 'error',
    retryable: false,
    defaultMessage: 'Market request parameters were rejected as invalid.',
  }),
  [DataErrorCode.PROVIDER_UNAVAILABLE]: Object.freeze({
    category: 'upstream',
    severity: 'error',
    retryable: true,
    defaultMessage: 'Broker market data provider is not connected.',
  }),
  [DataErrorCode.MARKET_CLOSED]: Object.freeze({
    category: 'market',
    severity: 'info',
    retryable: false,
    defaultMessage: 'Exchange session is currently closed.',
  }),
  [DataErrorCode.SYMBOL_NOT_FOUND]: Object.freeze({
    category: 'market',
    severity: 'warning',
    retryable: false,
    defaultMessage: 'Requested NSE/BSE symbol is not in the tracked universe.',
  }),
  [DataErrorCode.NO_DATA_AVAILABLE]: Object.freeze({
    category: 'market',
    severity: 'info',
    retryable: false,
    defaultMessage: 'No verified spot or option-chain data is available for this request.',
  }),
  [DataErrorCode.INVALID_JSON]: Object.freeze({
    category: 'schema',
    severity: 'error',
    retryable: true,
    defaultMessage: 'Server response could not be parsed as valid JSON.',
  }),
  [DataErrorCode.SCHEMA_MISMATCH]: Object.freeze({
    category: 'schema',
    severity: 'error',
    retryable: false,
    defaultMessage: 'Market payload did not match the expected data schema.',
  }),
  [DataErrorCode.INVALID_PAYLOAD]: Object.freeze({
    category: 'schema',
    severity: 'error',
    retryable: false,
    defaultMessage: 'Received an empty or malformed market data payload.',
  }),
  [DataErrorCode.UNKNOWN]: Object.freeze({
    category: 'unknown',
    severity: 'error',
    retryable: false,
    defaultMessage: 'An unexpected market data error occurred.',
  }),
});

const REDACTED = '[REDACTED]';
const REDACTED_PATH = '[REDACTED_PATH]';
const MAX_RETRY_AFTER_MS = 300_000;
const DEFAULT_MAX_TEXT_LEN = 400;
const MAX_CONTEXT_DEPTH = 4;
const MAX_CONTEXT_KEYS = 30;
const MAX_CONTEXT_ARRAY = 20;

const SENSITIVE_KEY_RE =
  /(?:^|[_-])(?:access[_-]?token|refresh[_-]?token|id[_-]?token|auth[_-]?token|bearer[_-]?token|token|api[_-]?key|apikey|secret|client[_-]?secret|password|passwd|pwd|auth|authorization|cookie|set[_-]?cookie|bearer|credential|private[_-]?key|session[_-]?id|x[_-]?api[_-]?key)(?:$|[_-])|(?:accessToken|refreshToken|idToken|authToken|bearerToken|apiKey|clientSecret|privateKey|sessionId|userPassword|mySecret|secretKey)$/i;

const SENSITIVE_QUERY_KEYS = new Set([
  'access_token',
  'refresh_token',
  'id_token',
  'token',
  'api_key',
  'apikey',
  'key',
  'secret',
  'client_secret',
  'password',
  'passwd',
  'auth',
  'authorization',
  'code',
  'cookie',
  'session_id',
]);

const BEARER_RE = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\b/g;
const URL_CREDS_RE = /(https?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi;
const QUERY_SECRET_RE =
  /([?&](?:access[_-]?token|refresh[_-]?token|id[_-]?token|token|api[_-]?key|apikey|secret|password|passwd|auth|authorization|session[_-]?id|cookie|x[_-]?api[_-]?key)=)([^&#\s]+)/gi;
const KV_SECRET_RE =
  /((?:"|')?(?:access[_-]?token|refresh[_-]?token|id[_-]?token|auth[_-]?token|api[_-]?key|apikey|authorization|client[_-]?secret|secret|password|passwd|cookie|set[_-]?cookie|upstox[_-]?access[_-]?token)(?:"|')?\s*[:=]\s*(?:"|')?)([^"'\s,;}\]]+)/gi;
const UNIX_SERVER_PATH_RE =
  /(?:\/(?:opt|home|Users|var|srv|etc|root|data\/data)\/[^\s"'<>|]+)/g;
const WIN_SERVER_PATH_RE = /(?:[A-Za-z]:\\(?:Users|Windows|Program Files|inetpub)\\[^\s"'<>|]+)/gi;
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Scrubs Bearer/JWT tokens, API keys, passwords, credential URLs, and server
 * filesystem paths from arbitrary error strings and caps output length.
 */
export function redactSensitiveText(
  text: unknown,
  maxLength: number = DEFAULT_MAX_TEXT_LEN
): string {
  if (typeof text !== 'string') {
    return '';
  }

  let cleaned = text
    .replace(CONTROL_CHARS_RE, ' ')
    .replace(URL_CREDS_RE, `$1${REDACTED}@`)
    .replace(BEARER_RE, `$1 ${REDACTED}`)
    .replace(JWT_RE, REDACTED)
    .replace(QUERY_SECRET_RE, `$1${REDACTED}`)
    .replace(KV_SECRET_RE, `$1${REDACTED}`)
    .replace(UNIX_SERVER_PATH_RE, REDACTED_PATH)
    .replace(WIN_SERVER_PATH_RE, REDACTED_PATH)
    .replace(/\s+/g, ' ')
    .trim();

  const limit = Math.max(32, Math.floor(maxLength));
  if (cleaned.length > limit) {
    cleaned = `${cleaned.slice(0, limit - 1).trimEnd()}…`;
  }
  return cleaned;
}

/**
 * Normalizes and redacts an API endpoint URL while preserving safe route paths
 * and non-sensitive query parameters (such as `symbol`, `interval`, `expiry`).
 */
export function redactEndpointUrl(url: unknown): string | null {
  if (typeof url !== 'string') {
    return null;
  }
  const trimmed = url.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const isAbsolute = /^https?:\/\//i.test(trimmed);
    const parsed = new URL(trimmed, 'https://local.stockpulse');
    const safeParams = new URLSearchParams();

    parsed.searchParams.forEach((value, key) => {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase()) || SENSITIVE_KEY_RE.test(key)) {
        safeParams.append(key, REDACTED);
      } else {
        safeParams.append(key, redactSensitiveText(value, 80));
      }
    });

    const safePathname = redactSensitiveText(parsed.pathname, 240);
    const queryStr = safeParams.toString();
    const pathAndQuery = queryStr ? `${safePathname}?${queryStr}` : safePathname;

    if (!isAbsolute) {
      return pathAndQuery;
    }
    return `${parsed.protocol}//${parsed.host}${pathAndQuery}`;
  } catch {
    return redactSensitiveText(trimmed, 180) || null;
  }
}

function sanitizeContextValue(
  value: unknown,
  depth: number,
  seen: WeakSet<object>
): unknown {
  if (
    value === null ||
    value === undefined ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : String(value);
  }
  if (typeof value === 'string') {
    return redactSensitiveText(value, 200);
  }
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : 'Invalid Date';
  }
  if (value instanceof Error) {
    return Object.freeze({
      name: redactSensitiveText(value.name, 60),
      message: redactSensitiveText(value.message, 200),
    });
  }
  if (typeof value !== 'object') {
    return String(value);
  }

  if (seen.has(value)) {
    return '[Circular]';
  }
  if (depth >= MAX_CONTEXT_DEPTH) {
    return Array.isArray(value) ? `[Array(${value.length})]` : '[Object]';
  }

  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const out: unknown[] = [];
      const limit = Math.min(value.length, MAX_CONTEXT_ARRAY);
      for (let i = 0; i < limit; i += 1) {
        out.push(sanitizeContextValue(value[i], depth + 1, seen));
      }
      if (value.length > limit) {
        out.push(`…+${value.length - limit} more`);
      }
      return Object.freeze(out);
    }

    const out: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>);
    const limit = Math.min(entries.length, MAX_CONTEXT_KEYS);
    for (let i = 0; i < limit; i += 1) {
      const pair = entries[i];
      if (!pair) {
        continue;
      }
      const [key, val] = pair;
      if (SENSITIVE_KEY_RE.test(key)) {
        out[key] = REDACTED;
      } else {
        out[key] = sanitizeContextValue(val, depth + 1, seen);
      }
    }
    return Object.freeze(out);
  } finally {
    seen.delete(value);
  }
}

/**
 * Recursively scrubs sensitive keys/values from structured diagnostic context
 * with cycle detection (`WeakSet`) and depth/cardinality bounds.
 */
export function redactErrorContext(
  context: Record<string, unknown> | null | undefined
): DataErrorContext {
  if (!context || typeof context !== 'object' || Array.isArray(context)) {
    return Object.freeze({});
  }
  const seen = new WeakSet<object>();
  const cleaned = sanitizeContextValue(context, 0, seen);
  return (
    cleaned && typeof cleaned === 'object' && !Array.isArray(cleaned)
      ? cleaned
      : Object.freeze({})
  ) as DataErrorContext;
}
const VALID_CODES = new Set<string>(Object.values(DataErrorCode));

const UPSTOX_CODE_MAP: Readonly<Record<string, DataErrorCode>> = Object.freeze({
  UDAPI100050: DataErrorCode.AUTH_EXPIRED, // Invalid/expired access token
  UDAPI100051: DataErrorCode.AUTH_EXPIRED,
  UDAPI100052: DataErrorCode.AUTH_REQUIRED,
  UDAPI100005: DataErrorCode.RATE_LIMITED, // Rate limit exceeded
  UDAPI100038: DataErrorCode.RATE_LIMITED,
  UDAPI100011: DataErrorCode.SYMBOL_NOT_FOUND, // Invalid instrument key
  UDAPI100012: DataErrorCode.SYMBOL_NOT_FOUND,
  UDAPI100016: DataErrorCode.BAD_REQUEST,
  UDAPI100500: DataErrorCode.UPSTREAM_UNAVAILABLE,
  UDAPI100503: DataErrorCode.UPSTREAM_UNAVAILABLE,
});

const SERVER_AND_HUB_CODE_MAP: Readonly<Record<string, DataErrorCode>> = Object.freeze({
  // Server auth / provider / status codes
  NO_UPSTOX_TOKEN: DataErrorCode.AUTH_REQUIRED,
  TOKEN_EXPIRED: DataErrorCode.AUTH_EXPIRED,
  QUOTES_WARMING: DataErrorCode.NO_DATA_AVAILABLE,
  UNKNOWN_SYMBOL: DataErrorCode.SYMBOL_NOT_FOUND,
  NO_VALID_SYMBOLS: DataErrorCode.BAD_REQUEST,
  NON_SPOT_INSTRUMENT: DataErrorCode.BAD_REQUEST,
  URI_TOO_LONG: DataErrorCode.BAD_REQUEST,
  CORS_FORBIDDEN: DataErrorCode.FORBIDDEN,
  METHOD_NOT_ALLOWED: DataErrorCode.BAD_REQUEST,
  SERVER_SHUTTING_DOWN: DataErrorCode.UPSTREAM_UNAVAILABLE,
  STREAM_CAPACITY_REACHED: DataErrorCode.RATE_LIMITED,
  TOO_MANY_STREAMS: DataErrorCode.RATE_LIMITED,
  CANDLES_UNAVAILABLE: DataErrorCode.UPSTREAM_UNAVAILABLE,
  EXPIRIES_UNAVAILABLE: DataErrorCode.UPSTREAM_UNAVAILABLE,
  OPTION_CHAIN_UNAVAILABLE: DataErrorCode.UPSTREAM_UNAVAILABLE,
  NEWS_UNAVAILABLE: DataErrorCode.UPSTREAM_UNAVAILABLE,
  SERIES_NOT_FOUND: DataErrorCode.SYMBOL_NOT_FOUND,
  ANALYTICS_NOT_FOUND: DataErrorCode.NO_DATA_AVAILABLE,
  LADDERS_NOT_FOUND: DataErrorCode.NO_DATA_AVAILABLE,
  MARKET_INVALID_SNAPSHOT: DataErrorCode.SCHEMA_MISMATCH,
  SYNC_COOLDOWN: DataErrorCode.RATE_LIMITED,
  SYNC_IN_PROGRESS: DataErrorCode.RATE_LIMITED,
  SYNC_FAILED: DataErrorCode.UPSTREAM_UNAVAILABLE,
  SYNC_NOT_CONFIGURED: DataErrorCode.PROVIDER_UNAVAILABLE,
  INVALID_EXPIRY: DataErrorCode.BAD_REQUEST,
  EXPIRED_DATE: DataErrorCode.BAD_REQUEST,
  INVALID_INTERVAL: DataErrorCode.BAD_REQUEST,
  INVALID_CATEGORY: DataErrorCode.BAD_REQUEST,
  INVALID_SYMBOL: DataErrorCode.BAD_REQUEST,
  INVALID_YEAR: DataErrorCode.BAD_REQUEST,
  INVALID_DATE_RANGE: DataErrorCode.BAD_REQUEST,
  INVALID_FROM_DATE: DataErrorCode.BAD_REQUEST,
  INVALID_TO_DATE: DataErrorCode.BAD_REQUEST,
  INVALID_FORMAT: DataErrorCode.BAD_REQUEST,
  INVALID_LIMIT: DataErrorCode.BAD_REQUEST,
  INVALID_SINCE_HOURS: DataErrorCode.BAD_REQUEST,
  INVALID_STRIKES: DataErrorCode.BAD_REQUEST,
  SYMBOL_REQUIRED: DataErrorCode.BAD_REQUEST,
  QUERY_REQUIRED: DataErrorCode.BAD_REQUEST,
  SECTOR_NOT_FOUND: DataErrorCode.NOT_FOUND,
  QUOTES_INTERNAL_ERROR: DataErrorCode.SERVER_ERROR,
  OPTIONS_INTERNAL_ERROR: DataErrorCode.SERVER_ERROR,
  INSTRUMENTS_INTERNAL_ERROR: DataErrorCode.SERVER_ERROR,
  NEWS_INTERNAL_ERROR: DataErrorCode.SERVER_ERROR,
  STATUS_INTERNAL_ERROR: DataErrorCode.SERVER_ERROR,
  INTERNAL_SERVER_ERROR: DataErrorCode.SERVER_ERROR,
  // DATA_HUB client error codes
  BROWSER_OFFLINE: DataErrorCode.NETWORK_OFFLINE,
  DATA_HUB_ERROR: DataErrorCode.SERVER_ERROR,
  HTTP_ERROR: DataErrorCode.SERVER_ERROR,
  INVALID_JSON_RESPONSE: DataErrorCode.INVALID_JSON,
  SPA_HTML_FALLBACK: DataErrorCode.SCHEMA_MISMATCH,
  NOT_MODIFIED_WITHOUT_CACHE: DataErrorCode.NO_DATA_AVAILABLE,
  STALE_TIMEOUT: DataErrorCode.STREAM_STALE,
  CONNECT_TIMEOUT: DataErrorCode.TIMEOUT,
  STREAM_URL_ERROR: DataErrorCode.BAD_REQUEST,
  UNSUPPORTED_RUNTIME: DataErrorCode.UNKNOWN,
  EVENTSOURCE_ERROR: DataErrorCode.STREAM_DISCONNECTED,
});

/**
 * Parses an HTTP `Retry-After` header (delta seconds or HTTP-date) into
 * clamped milliseconds (`0..300_000`), or `null` when absent/unparseable.
 */
export function parseRetryAfterMs(
  headerValue: string | number | null | undefined,
  nowMs: number = Date.now()
): number | null {
  if (typeof headerValue === 'number') {
    if (!Number.isFinite(headerValue) || headerValue < 0) {
      return null;
    }
    // Treat small numbers <= 600 as seconds, larger values as milliseconds.
    const ms = headerValue <= 600 ? headerValue * 1_000 : headerValue;
    return Math.min(MAX_RETRY_AFTER_MS, Math.round(ms));
  }

  if (typeof headerValue !== 'string') {
    return null;
  }
  const trimmed = headerValue.trim();
  if (!trimmed) {
    return null;
  }

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const secs = Number(trimmed);
    if (!Number.isFinite(secs) || secs < 0) {
      return null;
    }
    return Math.min(MAX_RETRY_AFTER_MS, Math.round(secs * 1_000));
  }

  const parsedDateMs = Date.parse(trimmed);
  if (Number.isFinite(parsedDateMs)) {
    const diff = parsedDateMs - nowMs;
    return Math.max(0, Math.min(MAX_RETRY_AFTER_MS, Math.round(diff)));
  }

  return null;
}

/**
 * Maps an HTTP status code and optional broker/Upstox `providerCode` to the
 * canonical `DataErrorCode`.
 */
export function mapHttpStatusToErrorCode(
  status: number | null | undefined,
  providerCode?: string | null
): DataErrorCode {
  if (typeof providerCode === 'string' && providerCode.trim()) {
    const upper = providerCode.trim().toUpperCase();
    if (VALID_CODES.has(upper)) {
      return upper as DataErrorCode;
    }
    const mapped = UPSTOX_CODE_MAP[upper] ?? SERVER_AND_HUB_CODE_MAP[upper];
    if (mapped) {
      return mapped;
    }
  }

  if (typeof status !== 'number' || !Number.isFinite(status)) {
    return DataErrorCode.UNKNOWN;
  }

  const code = Math.trunc(status);
  if (code === 400 || code === 405 || code === 414 || code === 422) {
    return DataErrorCode.BAD_REQUEST;
  }
  if (code === 401) {
    return DataErrorCode.AUTH_EXPIRED;
  }
  if (code === 403) {
    return DataErrorCode.FORBIDDEN;
  }
  if (code === 404) {
    return DataErrorCode.NOT_FOUND;
  }
  if (code === 408 || code === 504) {
    return DataErrorCode.TIMEOUT;
  }
  if (code === 409 || code === 429) {
    return DataErrorCode.RATE_LIMITED;
  }
  if (code === 502 || code === 503) {
    return DataErrorCode.UPSTREAM_UNAVAILABLE;
  }
  if (code >= 500 && code <= 599) {
    return DataErrorCode.SERVER_ERROR;
  }
  return DataErrorCode.UNKNOWN;
}

/**
 * Builds a deterministic deduplication fingerprint (`code|endpoint|status|symbol`)
 * so live pollers and UI banners can coalesce repeated identical failures.
 */
export function buildErrorFingerprint(parts: {
  readonly code: DataErrorCode;
  readonly endpoint?: string | null;
  readonly httpStatus?: number | null;
  readonly symbol?: string | null;
  readonly providerCode?: string | null;
}): string {
  const tokens: string[] = [parts.code];

  if (parts.endpoint) {
    const cleanPath = parts.endpoint.split('?')[0]?.trim().toLowerCase();
    if (cleanPath) {
      tokens.push(cleanPath);
    }
  }
  if (typeof parts.httpStatus === 'number' && Number.isFinite(parts.httpStatus)) {
    tokens.push(`http:${Math.trunc(parts.httpStatus)}`);
  }
  if (parts.symbol && parts.symbol.trim()) {
    tokens.push(`sym:${parts.symbol.trim().toUpperCase()}`);
  }
  if (parts.providerCode && parts.providerCode.trim()) {
    tokens.push(`prv:${parts.providerCode.trim().toUpperCase()}`);
  }

  return tokens.join('|');
}

function normalizeOptionalLabel(value: unknown, maxLen = 64): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const clean = redactSensitiveText(value, maxLen);
  return clean.length > 0 ? clean : null;
}

/**
 * Canonical, cross-realm branded error class for all Stock Pulse data, stream,
 * HTTP, and schema failures. All diagnostic strings and context maps are
 * automatically scrubbed of tokens, secrets, and server paths on construction.
 */
export class DataError extends Error {
  readonly [DATA_ERROR_BRAND] = true as const;
  readonly code: DataErrorCode;
  readonly category: DataErrorCategory;
  readonly severity: DataErrorSeverity;
  readonly retryable: boolean;
  readonly httpStatus: number | null;
  readonly retryAfterMs: number | null;
  readonly endpoint: string | null;
  readonly symbol: string | null;
  readonly source: string | null;
  readonly providerCode: string | null;
  readonly timestamp: number;
  readonly fingerprint: string;
  readonly context: DataErrorContext;

  constructor(code: DataErrorCode, init?: DataErrorInit) {
    const safeCode: DataErrorCode = VALID_CODES.has(code)
      ? code
      : DataErrorCode.UNKNOWN;
    const defaults = DATA_ERROR_DEFAULTS[safeCode];

    const redactedMsg = init?.message
      ? redactSensitiveText(init.message)
      : '';
    const finalMessage = redactedMsg || defaults.defaultMessage;

    super(
      finalMessage,
      init?.cause !== undefined ? { cause: init.cause } : undefined
    );

    Object.setPrototypeOf(this, new.target.prototype);
    this.name = 'DataError';
    this.code = safeCode;
    this.category = defaults.category;
    this.severity = init?.severity ?? defaults.severity;
    this.retryable =
      typeof init?.retryable === 'boolean'
        ? init.retryable
        : defaults.retryable;
    this.httpStatus =
      typeof init?.httpStatus === 'number' && Number.isFinite(init.httpStatus)
        ? Math.trunc(init.httpStatus)
        : null;
    this.retryAfterMs =
      typeof init?.retryAfterMs === 'number' &&
      Number.isFinite(init.retryAfterMs) &&
      init.retryAfterMs >= 0
        ? Math.min(MAX_RETRY_AFTER_MS, Math.round(init.retryAfterMs))
        : null;
    this.endpoint = redactEndpointUrl(init?.endpoint ?? null);
    this.symbol = normalizeOptionalLabel(init?.symbol ?? null, 48);
    this.source = normalizeOptionalLabel(init?.source ?? null, 64);
    this.providerCode = normalizeOptionalLabel(init?.providerCode ?? null, 48);
    this.timestamp =
      typeof init?.timestamp === 'number' && Number.isFinite(init.timestamp)
        ? Math.round(init.timestamp)
        : Date.now();
    this.context = redactErrorContext(init?.context ?? null);
    this.fingerprint = buildErrorFingerprint({
      code: this.code,
      endpoint: this.endpoint,
      httpStatus: this.httpStatus,
      symbol: this.symbol,
      providerCode: this.providerCode,
    });
  }

  /**
   * Returns a new `DataError` enriched with additional redacted metadata
   * (endpoint, symbol, source, context) without mutating the original instance.
   */
  withContext(extra: NormalizeErrorContext): DataError {
    const mergedContext: Record<string, unknown> = {
      ...this.context,
      ...(extra.context ?? {}),
    };

    return new DataError(this.code, {
      message: this.message,
      severity: this.severity,
      retryable: this.retryable,
      httpStatus: this.httpStatus ?? extra.httpStatus ?? null,
      retryAfterMs: this.retryAfterMs ?? extra.retryAfterMs ?? null,
      endpoint: this.endpoint ?? extra.endpoint ?? null,
      symbol: this.symbol ?? extra.symbol ?? null,
      source: this.source ?? extra.source ?? null,
      providerCode: this.providerCode ?? extra.providerCode ?? null,
      timestamp: this.timestamp,
      context: mergedContext,
      cause: this,
    });
  }

  /** Returns a JSON-safe, secret-redacted diagnostic representation. */
  toJSON(): SerializedDataError {
    return Object.freeze({
      name: 'DataError',
      code: this.code,
      category: this.category,
      severity: this.severity,
      message: this.message,
      retryable: this.retryable,
      httpStatus: this.httpStatus,
      retryAfterMs: this.retryAfterMs,
      endpoint: this.endpoint,
      symbol: this.symbol,
      source: this.source,
      providerCode: this.providerCode,
      timestamp: this.timestamp,
      fingerprint: this.fingerprint,
      context: this.context,
    });
  }
}

/** Convenience factory creating a typed, redacted `DataError`. */
export function createDataError(
  code: DataErrorCode,
  init?: DataErrorInit
): DataError {
  return new DataError(code, init);
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBrowserOffline(): boolean {
  try {
    return (
      typeof globalThis.navigator !== 'undefined' &&
      typeof globalThis.navigator.onLine === 'boolean' &&
      globalThis.navigator.onLine === false
    );
  } catch {
    return false;
  }
}

/** Cross-realm type guard checking whether `value` is a `DataError`. */
export function isDataError(value: unknown): value is DataError {
  if (value instanceof DataError) {
    return true;
  }
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<PropertyKey, unknown>)[DATA_ERROR_BRAND] === true
  );
}

/**
 * Detects intentional request cancellations (`AbortError` / `DataErrorCode.ABORTED`)
 * across DOMException, Fetch AbortController, and Node runtimes.
 */
export function isAbortError(value: unknown): boolean {
  if (isDataError(value)) {
    return value.code === DataErrorCode.ABORTED;
  }
  if (!value || typeof value !== 'object') {
    return false;
  }
  const rec = value as Record<string, unknown>;
  const name = typeof rec.name === 'string' ? rec.name : '';
  const code = typeof rec.code === 'string' ? rec.code : '';
  if (name === 'AbortError' || code === 'ABORT_ERR') {
    const msg = typeof rec.message === 'string' ? rec.message.toLowerCase() : '';
    if (msg.includes('timed out') || msg.includes('timeout')) {
      return false;
    }
    return true;
  }
  return false;
}

/** Returns `true` if the error (or normalized input) is eligible for automatic retry. */
export function isRetryableDataError(value: unknown): boolean {
  if (isDataError(value)) {
    return value.retryable;
  }
  if (isAbortError(value)) {
    return false;
  }
  return normalizeDataError(value).retryable;
}

/** Returns `true` for authentication / token expiry errors (`AUTH_REQUIRED` / `AUTH_EXPIRED` / `FORBIDDEN`). */
export function isAuthDataError(value: unknown): boolean {
  if (!isDataError(value)) {
    return false;
  }
  return (
    value.code === DataErrorCode.AUTH_REQUIRED ||
    value.code === DataErrorCode.AUTH_EXPIRED ||
    value.code === DataErrorCode.FORBIDDEN
  );
}

function extractBodyErrorHints(body: unknown): {
  readonly message: string | null;
  readonly providerCode: string | null;
  readonly retryAfterMs: number | null;
} {
  if (typeof body === 'string') {
    const clean = redactSensitiveText(body, 220);
    return { message: clean || null, providerCode: null, retryAfterMs: null };
  }

  if (!isRecord(body)) {
    return { message: null, providerCode: null, retryAfterMs: null };
  }

  // Upstox v2/v3 error envelope: `{ status: 'error', errors: [{ errorCode, message }] }`
  let providerCode: string | null = null;
  let message: string | null = null;

  if (Array.isArray(body.errors) && body.errors.length > 0) {
    const first = body.errors[0];
    if (isRecord(first)) {
      if (typeof first.errorCode === 'string' && first.errorCode.trim()) {
        providerCode = first.errorCode.trim();
      } else if (typeof first.code === 'string' && first.code.trim()) {
        providerCode = first.code.trim();
      }
      if (typeof first.message === 'string' && first.message.trim()) {
        message = first.message.trim();
      }
    }
  }

  if (!providerCode) {
    const rawCode = body.providerCode ?? body.errorCode ?? body.code;
    if (typeof rawCode === 'string' && rawCode.trim()) {
      providerCode = rawCode.trim();
    }
  }

  if (!message) {
    const rawMsg =
      typeof body.message === 'string'
        ? body.message
        : typeof body.error === 'string'
          ? body.error
          : isRecord(body.error) && typeof body.error.message === 'string'
            ? body.error.message
            : null;
    if (rawMsg && rawMsg.trim()) {
      message = rawMsg.trim();
    }
  }

  let retryAfterMs: number | null = null;
  if (typeof body.retryAfterMs === 'number' && Number.isFinite(body.retryAfterMs) && body.retryAfterMs >= 0) {
    retryAfterMs = Math.min(MAX_RETRY_AFTER_MS, Math.round(body.retryAfterMs));
  } else {
    retryAfterMs = parseRetryAfterMs(
      (body.retryAfterMs ?? body.retryAfter ?? body.retry_after) as
        | string
        | number
        | null
        | undefined
    );
  }

  return { message, providerCode, retryAfterMs };
}

function isHttpResponseLike(value: unknown): value is HttpResponseLike {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.status === 'number' &&
    Number.isFinite(value.status) &&
    value.status >= 100 &&
    value.status <= 599 &&
    typeof value.ok === 'boolean'
  );
}

/**
 * Builds a canonical `DataError` from a non-OK Fetch/HTTP response and optional
 * parsed response body (backend JSON or Upstox error envelope).
 */
export function fromHttpResponse(
  response: HttpResponseLike,
  body?: unknown,
  context?: NormalizeErrorContext
): DataError {
  const hints = extractBodyErrorHints(body);
  const headerRetry = response.headers?.get('retry-after') ?? null;
  const retryAfterMs =
    context?.retryAfterMs ??
    parseRetryAfterMs(headerRetry) ??
    hints.retryAfterMs;
  const providerCode = context?.providerCode ?? hints.providerCode;
  const code = mapHttpStatusToErrorCode(response.status, providerCode);

  const fallbackStatusMsg = response.statusText
    ? `HTTP ${response.status} ${response.statusText}`
    : `HTTP ${response.status}`;

  return new DataError(code, {
    message: hints.message || fallbackStatusMsg,
    httpStatus: response.status,
    retryAfterMs,
    endpoint: context?.endpoint ?? response.url ?? null,
    symbol: context?.symbol ?? null,
    source: context?.source ?? null,
    providerCode,
    context: context?.context ?? null,
  });
}

function inferCodeFromMessage(
  lowerMessage: string,
  fallbackCode: DataErrorCode
): DataErrorCode {
  if (
    lowerMessage.includes('timed out') ||
    lowerMessage.includes('timeout') ||
    lowerMessage.includes('etimedout')
  ) {
    return DataErrorCode.TIMEOUT;
  }
  if (lowerMessage.includes('aborted') || lowerMessage.includes('cancelled')) {
    return DataErrorCode.ABORTED;
  }
  if (
    lowerMessage.includes('offline') ||
    lowerMessage.includes('internet disconnected')
  ) {
    return DataErrorCode.NETWORK_OFFLINE;
  }
  if (
    lowerMessage.includes('failed to fetch') ||
    lowerMessage.includes('networkerror') ||
    lowerMessage.includes('load failed') ||
    lowerMessage.includes('fetch failed') ||
    lowerMessage.includes('econnrefused') ||
    lowerMessage.includes('enotfound') ||
    lowerMessage.includes('err_network')
  ) {
    return isBrowserOffline()
      ? DataErrorCode.NETWORK_OFFLINE
      : DataErrorCode.NETWORK_ERROR;
  }
  if (
    lowerMessage.includes('rate limit') ||
    lowerMessage.includes('too many requests')
  ) {
    return DataErrorCode.RATE_LIMITED;
  }
  if (
    lowerMessage.includes('token expired') ||
    lowerMessage.includes('unauthorized') ||
    lowerMessage.includes('invalid token')
  ) {
    return DataErrorCode.AUTH_EXPIRED;
  }
  if (lowerMessage.includes('market closed')) {
    return DataErrorCode.MARKET_CLOSED;
  }
  if (lowerMessage.includes('schema') || lowerMessage.includes('tuple')) {
    return DataErrorCode.SCHEMA_MISMATCH;
  }
  if (lowerMessage.includes('unexpected token') || lowerMessage.includes('json')) {
    return DataErrorCode.INVALID_JSON;
  }
  return fallbackCode;
}

/**
 * Universally normalizes any thrown value (`DataError`, `AbortError`,
 * `TimeoutError`, Fetch `TypeError`, `Response`, `SyntaxError`, backend JSON
 * envelope, or plain string) into a canonical, secret-redacted `DataError`.
 */
export function normalizeDataError(
  input: unknown,
  context?: NormalizeErrorContext
): DataError {
  if (isDataError(input)) {
    const needsEnrich = Boolean(
      context &&
        ((context.endpoint && !input.endpoint) ||
          (context.symbol && !input.symbol) ||
          (context.source && !input.source) ||
          (context.httpStatus !== undefined &&
            context.httpStatus !== null &&
            input.httpStatus === null) ||
          (context.retryAfterMs !== undefined &&
            context.retryAfterMs !== null &&
            input.retryAfterMs === null) ||
          (context.providerCode && !input.providerCode) ||
          (context.context && Object.keys(context.context).length > 0))
    );
    return needsEnrich && context ? input.withContext(context) : input;
  }

  if (isAbortError(input)) {
    return new DataError(DataErrorCode.ABORTED, {
      message:
        input instanceof Error && input.message ? input.message : undefined,
      endpoint: context?.endpoint ?? null,
      symbol: context?.symbol ?? null,
      source: context?.source ?? null,
      context: context?.context ?? null,
      cause: input,
    });
  }

  if (isHttpResponseLike(input)) {
    return fromHttpResponse(input, undefined, context);
  }

  const fallbackCode = context?.fallbackCode ?? DataErrorCode.UNKNOWN;

  // Handle plain error-like objects (e.g. `{ status, code, message, errors }`)
  if (isRecord(input) && !(input instanceof Error)) {
    const rawStatus =
      typeof input.httpStatus === 'number'
        ? input.httpStatus
        : typeof input.status === 'number'
          ? input.status
          : typeof input.statusCode === 'number'
            ? input.statusCode
            : context?.httpStatus ?? null;

    const hints = extractBodyErrorHints(input);
    const providerCode = context?.providerCode ?? hints.providerCode;
    const rawMsg = hints.message ?? '';

    let resolvedCode: DataErrorCode;
    if (
      typeof input.code === 'string' &&
      VALID_CODES.has(input.code.toUpperCase())
    ) {
      resolvedCode = input.code.toUpperCase() as DataErrorCode;
    } else if (rawStatus !== null || providerCode) {
      resolvedCode = mapHttpStatusToErrorCode(rawStatus, providerCode);
    } else if (rawMsg) {
      resolvedCode = inferCodeFromMessage(rawMsg.toLowerCase(), fallbackCode);
    } else {
      resolvedCode = fallbackCode;
    }

    return new DataError(resolvedCode, {
      message: rawMsg || undefined,
      httpStatus: rawStatus,
      retryAfterMs: context?.retryAfterMs ?? hints.retryAfterMs,
      endpoint: context?.endpoint ?? null,
      symbol: context?.symbol ?? null,
      source: context?.source ?? null,
      providerCode,
      context: context?.context ?? null,
      cause: input,
    });
  }

  if (input instanceof SyntaxError) {
    return new DataError(DataErrorCode.INVALID_JSON, {
      message: input.message,
      httpStatus: context?.httpStatus ?? null,
      endpoint: context?.endpoint ?? null,
      symbol: context?.symbol ?? null,
      source: context?.source ?? null,
      context: context?.context ?? null,
      cause: input,
    });
  }

  if (input instanceof Error) {
    const nameLower = (input.name || '').toLowerCase();
    const msgLower = (input.message || '').toLowerCase();

    let resolvedCode: DataErrorCode;
    if (nameLower === 'timeouterror') {
      resolvedCode = DataErrorCode.TIMEOUT;
    } else if (
      context?.httpStatus !== undefined &&
      context.httpStatus !== null
    ) {
      resolvedCode = mapHttpStatusToErrorCode(
        context.httpStatus,
        context.providerCode
      );
    } else {
      resolvedCode = inferCodeFromMessage(msgLower, fallbackCode);
      if (
        resolvedCode === fallbackCode &&
        input instanceof TypeError &&
        isBrowserOffline()
      ) {
        resolvedCode = DataErrorCode.NETWORK_OFFLINE;
      }
    }

    return new DataError(resolvedCode, {
      message: input.message,
      httpStatus: context?.httpStatus ?? null,
      retryAfterMs: context?.retryAfterMs ?? null,
      endpoint: context?.endpoint ?? null,
      symbol: context?.symbol ?? null,
      source: context?.source ?? null,
      providerCode: context?.providerCode ?? null,
      context: context?.context ?? null,
      cause: input,
    });
  }

  if (typeof input === 'string') {
    const resolvedCode = inferCodeFromMessage(input.toLowerCase(), fallbackCode);
    return new DataError(resolvedCode, {
      message: input,
      httpStatus: context?.httpStatus ?? null,
      retryAfterMs: context?.retryAfterMs ?? null,
      endpoint: context?.endpoint ?? null,
      symbol: context?.symbol ?? null,
      source: context?.source ?? null,
      providerCode: context?.providerCode ?? null,
      context: context?.context ?? null,
    });
  }

  return new DataError(fallbackCode, {
    httpStatus: context?.httpStatus ?? null,
    retryAfterMs: context?.retryAfterMs ?? null,
    endpoint: context?.endpoint ?? null,
    symbol: context?.symbol ?? null,
    source: context?.source ?? null,
    providerCode: context?.providerCode ?? null,
    context: context?.context ?? null,
    cause: input,
  });
}
