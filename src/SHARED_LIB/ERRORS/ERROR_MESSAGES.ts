// src/SHARED_LIB/ERRORS/ERROR_MESSAGES.ts

import {
  DATA_ERROR_CODES,
  getDataErrorMeta,
  isAbortDataError,
  isDataError,
  isDataErrorCode,
  normalizeDataError,
  type DataError,
  type DataErrorCategory,
  type DataErrorCode,
  type DataErrorSeverity,
} from './DATA_ERRORS';

/**
 * ============================================================================
 * USER-FACING SAFE ERROR MESSAGES & VIEW-MODEL REGISTRY
 * Single Responsibility: Exhaustive mapping from typed DataErrorCode to calm,
 * safe, actionable user-facing copy and ready-to-render UI display models.
 * Zero UI/JSX, Zero Stack/Secret Leakage, Compile-Time Exhaustive Record.
 * ============================================================================
 */

export interface SafeErrorMessage {
  readonly code: DataErrorCode;
  readonly title: string;
  readonly message: string;
  readonly actionHint: string;
  readonly actionLabel?: string;
}

export interface FormatErrorTextOptions {
  readonly includeHint?: boolean;
  readonly symbol?: string;
}

export interface ErrorDisplayModel {
  readonly code: DataErrorCode;
  readonly title: string;
  readonly message: string;
  readonly actionHint: string;
  readonly actionLabel: string | null;
  readonly formattedText: string;
  readonly severity: DataErrorSeverity;
  readonly category: DataErrorCategory;
  readonly canRetry: boolean;
  readonly retryAfterMs: number | null;
  readonly shouldSurface: boolean;
}

const MAX_SYMBOL_LEN = 28;
const SAFE_SYMBOL_RE = /^[A-Za-z0-9&_.-]+(?: [A-Za-z0-9&_.-]+)*$/;

function defineMessage(
  code: DataErrorCode,
  title: string,
  message: string,
  actionHint: string,
  actionLabel?: string
): SafeErrorMessage {
  return Object.freeze({
    code,
    title,
    message,
    actionHint,
    ...(actionLabel ? { actionLabel } : {}),
  });
}

export const ERROR_MESSAGES: Readonly<Record<DataErrorCode, SafeErrorMessage>> =
  Object.freeze({
    [DATA_ERROR_CODES.NO_TOKEN]: defineMessage(
      DATA_ERROR_CODES.NO_TOKEN,
      'Broker Token Missing',
      'Market data access token is not configured on the server.',
      'Set the active Upstox access token in backend environment settings and reconnect.',
      'Check Token'
    ),
    [DATA_ERROR_CODES.TOKEN_EXPIRED]: defineMessage(
      DATA_ERROR_CODES.TOKEN_EXPIRED,
      'Broker Session Expired',
      'The daily market data session token has expired or been rejected.',
      'Refresh the daily access token on the backend server to resume live feeds.',
      'Refresh Token'
    ),
    [DATA_ERROR_CODES.RATE_LIMIT]: defineMessage(
      DATA_ERROR_CODES.RATE_LIMIT,
      'Rate Limit Cooldown',
      'Upstream market data requests temporarily reached the exchange rate limit.',
      'Wait a few seconds — requests will resume automatically after cooldown.',
      'Retry'
    ),
    [DATA_ERROR_CODES.STALE_FEED]: defineMessage(
      DATA_ERROR_CODES.STALE_FEED,
      'Live Feed Stalled',
      'No live price ticks were received recently during active market hours.',
      'Reconnect the live stream to refresh quotes and avoid acting on stale prices.',
      'Reconnect Feed'
    ),
    [DATA_ERROR_CODES.STREAM_DISCONNECTED]: defineMessage(
      DATA_ERROR_CODES.STREAM_DISCONNECTED,
      'Live Stream Disconnected',
      'The real-time market data stream is currently disconnected.',
      'Automatic reconnection is active, or press Reconnect Feed to retry now.',
      'Reconnect Feed'
    ),
    [DATA_ERROR_CODES.NETWORK_OFFLINE]: defineMessage(
      DATA_ERROR_CODES.NETWORK_OFFLINE,
      'Network Unavailable',
      'Unable to reach the market data server over the current internet connection.',
      'Check your network connection — live data will resume once online.',
      'Retry'
    ),
    [DATA_ERROR_CODES.TIMEOUT]: defineMessage(
      DATA_ERROR_CODES.TIMEOUT,
      'Request Timed Out',
      'The market data server took too long to respond.',
      'Retry shortly or reload the active view.',
      'Retry'
    ),
    [DATA_ERROR_CODES.ABORTED]: defineMessage(
      DATA_ERROR_CODES.ABORTED,
      'Request Cancelled',
      'The pending data request was cancelled because the view or symbol changed.',
      'No action required.'
    ),
    [DATA_ERROR_CODES.BACKEND_WARMING_UP]: defineMessage(
      DATA_ERROR_CODES.BACKEND_WARMING_UP,
      'Market Feed Warming Up',
      'The server is initializing instrument maps and live option chains.',
      'Live snapshots will populate automatically within a few seconds.',
      'Refresh'
    ),
    [DATA_ERROR_CODES.UPSTREAM_ERROR]: defineMessage(
      DATA_ERROR_CODES.UPSTREAM_ERROR,
      'Market Server Error',
      'The upstream market data provider returned a temporary server error.',
      'Data will refresh automatically on the next cycle.',
      'Retry'
    ),
    [DATA_ERROR_CODES.SCHEMA_INVALID]: defineMessage(
      DATA_ERROR_CODES.SCHEMA_INVALID,
      'Invalid Data Payload',
      'Received an unexpected or malformed market data payload from the server.',
      'Unverified data was discarded safely. Retry or reload the view.',
      'Reload'
    ),
    [DATA_ERROR_CODES.INSTRUMENT_NOT_FOUND]: defineMessage(
      DATA_ERROR_CODES.INSTRUMENT_NOT_FOUND,
      'Instrument Unavailable',
      'The requested symbol or contract key was not found in the active universe.',
      'Verify the symbol name or wait for the daily F&O universe sync.'
    ),
    [DATA_ERROR_CODES.OPTION_CHAIN_UNAVAILABLE]: defineMessage(
      DATA_ERROR_CODES.OPTION_CHAIN_UNAVAILABLE,
      'Option Chain Unavailable',
      'Real option chain premiums or liquidity quotes are not available for this contract yet.',
      'No estimated values are shown — wait for live option quotes to arrive.',
      'Refresh Chain'
    ),
    [DATA_ERROR_CODES.INSUFFICIENT_CANDLES]: defineMessage(
      DATA_ERROR_CODES.INSUFFICIENT_CANDLES,
      'Insufficient Candle History',
      'Not enough historical candles are loaded yet to evaluate indicators or strategies.',
      'Wait for historical candles to finish loading or switch timeframe.',
      'Reload Chart'
    ),
    [DATA_ERROR_CODES.STORAGE_ERROR]: defineMessage(
      DATA_ERROR_CODES.STORAGE_ERROR,
      'Browser Storage Unavailable',
      'Local browser storage is full, corrupted, or restricted in private browsing mode.',
      'Preferences will stay active for this session without saving to disk.'
    ),
    [DATA_ERROR_CODES.UNKNOWN]: defineMessage(
      DATA_ERROR_CODES.UNKNOWN,
      'Unexpected Data Error',
      'An unexpected error occurred while loading market data.',
      'Retry the action or reload the page if the issue persists.',
      'Retry'
    ),
  });

function sanitizeSymbolPrefix(rawSym?: string): string {
  if (!rawSym) return '';
  const collapsed = rawSym.trim().replace(/\s+/g, ' ');
  if (
    collapsed.length === 0 ||
    collapsed.length > MAX_SYMBOL_LEN ||
    !SAFE_SYMBOL_RE.test(collapsed)
  ) {
    return '';
  }
  return `${collapsed.toUpperCase()}: `;
}

function resolveCodeAndError(errOrCode: unknown): {
  readonly code: DataErrorCode;
  readonly error: DataError | null;
} {
  if (isDataErrorCode(errOrCode)) {
    return { code: errOrCode, error: null };
  }
  const normalized = isDataError(errOrCode)
    ? errOrCode
    : normalizeDataError(errOrCode);
  return { code: normalized.code, error: normalized };
}

function buildFormattedLine(
  entry: SafeErrorMessage,
  symbol: string | undefined,
  retryAfterMs: number | undefined,
  includeHint: boolean
): string {
  const prefix = sanitizeSymbolPrefix(symbol);
  const retrySuffix =
    retryAfterMs !== undefined &&
    Number.isFinite(retryAfterMs) &&
    retryAfterMs >= 1_000
      ? ` (retry in ${Math.ceil(retryAfterMs / 1_000)}s)`
      : '';

  if (includeHint) {
    return `${prefix}${entry.message}${retrySuffix} ${entry.actionHint}`;
  }
  return `${prefix}${entry.message}${retrySuffix}`;
}

/**
 * O(1) lookup for the safe user-facing message of a canonical DataErrorCode.
 */
export function getSafeErrorMessage(code: DataErrorCode): SafeErrorMessage {
  return ERROR_MESSAGES[code] ?? ERROR_MESSAGES.UNKNOWN;
}

/**
 * Converts any DataErrorCode, DataError, or unknown thrown exception into a
 * guaranteed safe user-facing message object (never leaks raw stacks/tokens).
 */
export function toSafeErrorMessage(errOrCode: unknown): SafeErrorMessage {
  const { code } = resolveCodeAndError(errOrCode);
  return getSafeErrorMessage(code);
}

/**
 * Zero-allocation check returning false for benign AbortError / ABORTED cancellations
 * so UI banners and toasts never flash false errors on tab or symbol switches.
 */
export function shouldSurfaceError(errOrCode: unknown): boolean {
  if (isDataErrorCode(errOrCode)) {
    return errOrCode !== DATA_ERROR_CODES.ABORTED;
  }
  return !isAbortDataError(errOrCode);
}

/**
 * Single-pass safe formatter producing a concise single-line message string
 * with validated symbol prefix and optional retry cooldown countdown.
 */
export function formatSafeErrorText(
  errOrCode: unknown,
  options: FormatErrorTextOptions = {}
): string {
  const { code, error } = resolveCodeAndError(errOrCode);
  const entry = getSafeErrorMessage(code);
  const symbol = options.symbol ?? error?.symbol;
  const retryAfterMs = error?.retryAfterMs;

  return buildFormattedLine(
    entry,
    symbol,
    retryAfterMs,
    Boolean(options.includeHint)
  );
}

/**
 * Pure UI View-Model builder combining safe copy, severity/category metadata,
 * retryability, contextual CTA label, and pre-formatted text in one pass.
 */
export function toErrorDisplayModel(
  errOrCode: unknown,
  options: FormatErrorTextOptions = {}
): ErrorDisplayModel {
  const { code, error } = resolveCodeAndError(errOrCode);
  const entry = getSafeErrorMessage(code);
  const meta = getDataErrorMeta(code);
  const retryAfterMs = error?.retryAfterMs ?? null;
  const symbol = options.symbol ?? error?.symbol;

  return Object.freeze({
    code,
    title: entry.title,
    message: entry.message,
    actionHint: entry.actionHint,
    actionLabel: entry.actionLabel ?? null,
    formattedText: buildFormattedLine(
      entry,
      symbol,
      retryAfterMs ?? undefined,
      Boolean(options.includeHint)
    ),
    severity: meta.severity,
    category: meta.category,
    canRetry: meta.retryable,
    retryAfterMs,
    shouldSurface: code !== DATA_ERROR_CODES.ABORTED,
  });
}