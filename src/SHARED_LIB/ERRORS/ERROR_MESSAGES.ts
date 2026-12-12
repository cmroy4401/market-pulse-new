// src/SHARED_LIB/ERRORS/ERROR_MESSAGES.ts

import {
  DATA_ERROR_CODES,
  isDataError,
  isDataErrorCode,
  normalizeDataError,
  type DataErrorCode,
} from './DATA_ERRORS';

/**
 * ============================================================================
 * USER-FACING SAFE ERROR MESSAGES REGISTRY
 * Single Responsibility: Exhaustive mapping from typed DataErrorCode to safe,
 * calm, actionable user-facing copy.
 * Zero UI/JSX, Zero Stack/Secret Leakage, Compile-Time Exhaustive Record.
 * ============================================================================
 */

export interface SafeErrorMessage {
  readonly code: DataErrorCode;
  readonly title: string;
  readonly message: string;
  readonly actionHint: string;
}

export interface FormatErrorTextOptions {
  readonly includeHint?: boolean;
  readonly symbol?: string;
}

const SAFE_SYMBOL_RE = /^[A-Za-z0-9&_.-]{1,24}$/;

function defineMessage(
  code: DataErrorCode,
  title: string,
  message: string,
  actionHint: string
): SafeErrorMessage {
  return Object.freeze({ code, title, message, actionHint });
}

export const ERROR_MESSAGES: Readonly<Record<DataErrorCode, SafeErrorMessage>> =
  Object.freeze({
    [DATA_ERROR_CODES.NO_TOKEN]: defineMessage(
      DATA_ERROR_CODES.NO_TOKEN,
      'Broker Token Missing',
      'Market data access token is not configured on the server.',
      'Set the active Upstox access token in backend environment settings and reconnect.'
    ),
    [DATA_ERROR_CODES.TOKEN_EXPIRED]: defineMessage(
      DATA_ERROR_CODES.TOKEN_EXPIRED,
      'Broker Session Expired',
      'The daily market data session token has expired or been rejected.',
      'Refresh the daily access token on the backend server to resume live feeds.'
    ),
    [DATA_ERROR_CODES.RATE_LIMIT]: defineMessage(
      DATA_ERROR_CODES.RATE_LIMIT,
      'Rate Limit Cooldown',
      'Upstream market data requests temporarily reached the exchange rate limit.',
      'Wait a few seconds — requests will resume automatically after cooldown.'
    ),
    [DATA_ERROR_CODES.STALE_FEED]: defineMessage(
      DATA_ERROR_CODES.STALE_FEED,
      'Live Feed Stalled',
      'No live price ticks were received recently during active market hours.',
      'Reconnect the live stream to refresh quotes and avoid acting on stale prices.'
    ),
    [DATA_ERROR_CODES.STREAM_DISCONNECTED]: defineMessage(
      DATA_ERROR_CODES.STREAM_DISCONNECTED,
      'Live Stream Disconnected',
      'The real-time market data stream is currently disconnected.',
      'Automatic reconnection is active, or press Reconnect Feed to retry now.'
    ),
    [DATA_ERROR_CODES.NETWORK_OFFLINE]: defineMessage(
      DATA_ERROR_CODES.NETWORK_OFFLINE,
      'Network Unavailable',
      'Unable to reach the market data server over the current internet connection.',
      'Check your network connection — live data will resume once online.'
    ),
    [DATA_ERROR_CODES.TIMEOUT]: defineMessage(
      DATA_ERROR_CODES.TIMEOUT,
      'Request Timed Out',
      'The market data server took too long to respond.',
      'Retry shortly or reload the active view.'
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
      'Live snapshots will populate automatically within a few seconds.'
    ),
    [DATA_ERROR_CODES.UPSTREAM_ERROR]: defineMessage(
      DATA_ERROR_CODES.UPSTREAM_ERROR,
      'Market Server Error',
      'The upstream market data provider returned a temporary server error.',
      'Data will refresh automatically on the next cycle.'
    ),
    [DATA_ERROR_CODES.SCHEMA_INVALID]: defineMessage(
      DATA_ERROR_CODES.SCHEMA_INVALID,
      'Invalid Data Payload',
      'Received an unexpected or malformed market data payload from the server.',
      'Unverified data was discarded safely. Retry or reload the view.'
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
      'No estimated values are shown — wait for live option quotes to arrive.'
    ),
    [DATA_ERROR_CODES.INSUFFICIENT_CANDLES]: defineMessage(
      DATA_ERROR_CODES.INSUFFICIENT_CANDLES,
      'Insufficient Candle History',
      'Not enough historical candles are loaded yet to evaluate indicators or strategies.',
      'Wait for historical candles to finish loading or switch timeframe.'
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
      'Retry the action or reload the page if the issue persists.'
    ),
  });

/**
 * O(1) lookup for the safe user-facing message of a canonical DataErrorCode.
 */
export function getSafeErrorMessage(code: DataErrorCode): SafeErrorMessage {
  return ERROR_MESSAGES[code] ?? ERROR_MESSAGES.UNKNOWN;
}

/**
 * Converts any DataErrorCode, DataError, or unknown thrown exception into a
 * guaranteed safe user-facing message object (never leaks raw stack/tokens).
 */
export function toSafeErrorMessage(errOrCode: unknown): SafeErrorMessage {
  if (isDataErrorCode(errOrCode)) {
    return getSafeErrorMessage(errOrCode);
  }
  if (isDataError(errOrCode)) {
    return getSafeErrorMessage(errOrCode.code);
  }
  const normalized = normalizeDataError(errOrCode);
  return getSafeErrorMessage(normalized.code);
}

/**
 * Returns false for benign cancellations (e.g. ABORTED on tab switch/unmount)
 * so UI banners and toasts never flash false errors.
 */
export function shouldSurfaceError(errOrCode: unknown): boolean {
  if (isDataErrorCode(errOrCode)) {
    return errOrCode !== DATA_ERROR_CODES.ABORTED;
  }
  if (isDataError(errOrCode)) {
    return errOrCode.code !== DATA_ERROR_CODES.ABORTED;
  }
  const normalized = normalizeDataError(errOrCode);
  return normalized.code !== DATA_ERROR_CODES.ABORTED;
}

/**
 * Formats a concise, single-line safe message string for badges, banners, or logs.
 */
export function formatSafeErrorText(
  errOrCode: unknown,
  options: FormatErrorTextOptions = {}
): string {
  const entry = toSafeErrorMessage(errOrCode);
  const rawSym =
    options.symbol ?? (isDataError(errOrCode) ? errOrCode.symbol : undefined);
  const cleanSym =
    rawSym && SAFE_SYMBOL_RE.test(rawSym.trim())
      ? rawSym.trim().toUpperCase()
      : null;

  const prefix = cleanSym ? `${cleanSym}: ` : '';

  const retryAfterMs = isDataError(errOrCode)
    ? errOrCode.retryAfterMs
    : undefined;
  const retrySuffix =
    retryAfterMs !== undefined && retryAfterMs >= 1_000
      ? ` (retry in ${Math.ceil(retryAfterMs / 1_000)}s)`
      : '';

  if (options.includeHint) {
    return `${prefix}${entry.message}${retrySuffix} ${entry.actionHint}`;
  }

  return `${prefix}${entry.message}${retrySuffix}`;
}