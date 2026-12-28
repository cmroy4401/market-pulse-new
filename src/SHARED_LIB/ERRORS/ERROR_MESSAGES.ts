// src/SHARED_LIB/ERRORS/ERROR_MESSAGES.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/ERRORS/ERROR_MESSAGES.ts — STEP 02 (FILE 10/37)
 * SAFE USER-FACING ERROR COPY, DISPLAY MODEL BUILDER & TOAST DEDUPLICATOR
 * ============================================================================
 *
 * Single Responsibility:
 *   Convert canonical `DataError` instances (or raw unknown errors) into
 *   safe, actionable, accessible UI presentation models without ever exposing
 *   raw stack traces, bearer tokens, internal file paths, or jargon:
 *     - Exhaustive 22-code Indian-market-aware copy registry
 *       (`ERROR_COPY_REGISTRY`) aligned 1:1 with `DataErrorCode`.
 *     - Cached-data degraded-mode handling (`hasCachedData: true`) that
 *       softens background refresh failures into non-blocking banner notices
 *       preserving the last synced spot/option-chain snapshot.
 *     - Context-aware symbol interpolation and `Retry-After` countdown hints
 *       (powered by `FORMAT/formatDurationMs`) plus typed recovery CTA actions
 *       with cooldown timestamps (`disabledUntilMs`).
 *     - WCAG ARIA live-region semantics (`role="alert"|"status"|"none"`,
 *       `aria-live="assertive"|"polite"|"off"`) and silent suppression of
 *       intentional `ABORTED` cancellations.
 *     - Copyable secret-redacted diagnostics snippet
 *       (`formatErrorDiagnosticsReport`) for `PROFILE_PAGE` / technical drawers.
 *     - Bounded LRU fingerprint deduplicator (`createErrorDeduplicator`) and
 *       multi-error severity coalescer (`coalesceErrorDisplayModels`) to
 *       eliminate polling/SSE notification storms.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./DATA_ERRORS`, `../FORMAT`.
 *   - Exports: `DEFAULT_ERROR_DEDUPE_WINDOW_MS`, `ERROR_COPY_REGISTRY`,
 *              `ErrorDisplayTone`, `ErrorDisplaySurface`,
 *              `ErrorRecoveryActionId`, `ErrorRecoveryAction`,
 *              `ErrorAriaProps`, `ErrorCopyTemplate`,
 *              `ErrorDiagnosticsSummary`, `ErrorDisplayModel`,
 *              `BuildErrorDisplayOptions`, `CoalescedErrorDisplayModel`,
 *              `CoalesceErrorsOptions`, `ErrorDeduplicatorOptions`,
 *              `ErrorDeduplicator`, `getErrorCopyTemplate`,
 *              `shouldDisplayError`, `formatRetryAfterHint`,
 *              `buildErrorDisplayModel`, `getSafeUserErrorMessage`,
 *              `formatErrorDiagnosticsReport`, `createErrorDeduplicator`,
 *              `coalesceErrorDisplayModels`.
 *   - State:   Zero mutable module state (frozen registries & pure builders;
 *              deduplicator state is instance-scoped via factory).
 *
 * Connected Modules:
 *   - Imports: `./DATA_ERRORS`, `../FORMAT`
 *   - Used by: `ERRORS/index.ts`, `HEADER_SHELL/`, `PROFILE_PAGE/`,
 *              `AI_AGENTS/`, `INTRADAY_BOOSTER/`, `STOCKS_TAB/`, and
 *              `CHART_PAGE/` via `@/SHARED_LIB`.
 * ============================================================================
 */

import { formatDurationMs, getISTDateTime } from '../FORMAT';
import {
  DataError,
  DataErrorCode,
  isAbortError,
  isDataError,
  normalizeDataError,
  redactSensitiveText,
} from './DATA_ERRORS';
import type {
  DataErrorCategory,
  DataErrorSeverity,
  NormalizeErrorContext,
} from './DATA_ERRORS';

/** Default toast/banner deduplication cooldown window (15 seconds). */
export const DEFAULT_ERROR_DEDUPE_WINDOW_MS = 15_000;

export type ErrorDisplayTone =
  | 'critical'
  | 'danger'
  | 'warning'
  | 'info'
  | 'neutral';

export type ErrorDisplaySurface = 'none' | 'toast' | 'banner' | 'inline' | 'panel';

export type ErrorRecoveryActionId =
  | 'retry'
  | 'reconnect-stream'
  | 'refresh-token'
  | 'open-status'
  | 'check-connection'
  | 'reload-page'
  | 'dismiss';

export interface ErrorRecoveryAction {
  readonly id: ErrorRecoveryActionId;
  readonly label: string;
  readonly primary: boolean;
  /** Epoch ms until which retry/action button should stay disabled (`null` if immediately actionable). */
  readonly disabledUntilMs: number | null;
}

export interface ErrorAriaProps {
  readonly role: 'alert' | 'status' | 'none';
  readonly ariaLive: 'assertive' | 'polite' | 'off';
  readonly ariaAtomic: boolean;
}

export interface ErrorCopyTemplate {
  readonly code: DataErrorCode;
  readonly title: string;
  readonly message: string;
  readonly hint: string;
  readonly primaryAction: ErrorRecoveryActionId | null;
  readonly secondaryAction: ErrorRecoveryActionId | null;
}

export interface ErrorDiagnosticsSummary {
  readonly code: DataErrorCode;
  readonly category: DataErrorCategory;
  readonly httpStatus: number | null;
  readonly providerCode: string | null;
  readonly endpoint: string | null;
  readonly symbol: string | null;
  readonly source: string | null;
  readonly timestampIst: string;
  readonly fingerprint: string;
  readonly summaryLine: string;
}

export interface ErrorDisplayModel {
  /** `false` for intentional cancellations (`ABORTED`) or `silent` severity. */
  readonly visible: boolean;
  readonly code: DataErrorCode;
  readonly category: DataErrorCategory;
  readonly severity: DataErrorSeverity;
  readonly tone: ErrorDisplayTone;
  readonly surface: ErrorDisplaySurface;
  readonly title: string;
  readonly message: string;
  readonly hint: string | null;
  /** Non-null when `hasCachedData: true` softens a refresh failure into a degraded-snapshot notice. */
  readonly staleNotice: string | null;
  readonly retryable: boolean;
  readonly retryAfterMs: number | null;
  readonly retryAfterLabel: string | null;
  readonly dismissible: boolean;
  readonly primaryAction: ErrorRecoveryAction | null;
  readonly secondaryAction: ErrorRecoveryAction | null;
  readonly aria: ErrorAriaProps;
  readonly fingerprint: string;
  readonly timestamp: number;
  readonly diagnostics: ErrorDiagnosticsSummary;
}

export interface BuildErrorDisplayOptions {
  /** Set `true` when valid cached quotes/chain/candles are already visible on screen. */
  readonly hasCachedData?: boolean;
  /** Preferred UI surface override (respects `none` when error is silent/aborted). */
  readonly preferredSurface?: Exclude<ErrorDisplaySurface, 'none'>;
  /** Optional normalization metadata merged if `input` is not yet a `DataError`. */
  readonly context?: NormalizeErrorContext;
  /** Custom reference clock for computing `disabledUntilMs` (default: `Date.now()`). */
  readonly nowMs?: number;
}

export interface CoalescedErrorDisplayModel extends ErrorDisplayModel {
  /** Number of identical-fingerprint errors collapsed into this entry. */
  readonly occurrenceCount: number;
}

export interface CoalesceErrorsOptions extends BuildErrorDisplayOptions {
  /** Include silent/aborted entries in output (default: `false`). */
  readonly includeSilent?: boolean;
  /** Maximum distinct error models returned after severity sorting (default: `5`). */
  readonly maxItems?: number;
}

export interface ErrorDeduplicatorOptions {
  /** Cooldown window in ms before the same fingerprint can notify again (default: `15_000`). */
  readonly windowMs?: number;
  /** Bounded LRU key capacity preventing unbounded memory growth (default: `100`). */
  readonly maxEntries?: number;
}

export interface ErrorDeduplicator {
  /**
   * Checks whether `input` should trigger a fresh UI notification. When it
   * returns `true`, the fingerprint timestamp is recorded immediately; when
   * suppressed, its `suppressedCount` is incremented.
   */
  shouldNotify(input: unknown, nowMs?: number): boolean;
  /** Manually records `input` as shown at `nowMs`. */
  markShown(input: unknown, nowMs?: number): void;
  /** Returns how many repeated occurrences were suppressed since the last notification. */
  getSuppressedCount(fingerprint: string): number;
  /** Clears either a single fingerprint or the entire deduplication table. */
  clear(fingerprint?: string): void;
  /** Current number of tracked fingerprints in the bounded LRU table. */
  size(): number;
}

/**
 * Exhaustive 22-code safe copy registry aligned 1:1 with `DataErrorCode`.
 * Never interpolates untrusted raw exception strings or backend internals.
 */
export const ERROR_COPY_REGISTRY: Readonly<
  Record<DataErrorCode, ErrorCopyTemplate>
> = Object.freeze({
  [DataErrorCode.NETWORK_OFFLINE]: Object.freeze({
    code: DataErrorCode.NETWORK_OFFLINE,
    title: 'You Are Offline',
    message: 'No active internet connection was detected to reach Stock Pulse.',
    hint: 'Reconnect to Wi-Fi or mobile data and retry to resume live NSE/BSE updates.',
    primaryAction: 'retry',
    secondaryAction: 'check-connection',
  }),
  [DataErrorCode.NETWORK_ERROR]: Object.freeze({
    code: DataErrorCode.NETWORK_ERROR,
    title: 'Connection Interrupted',
    message: 'Could not reach the market data server before the request completed.',
    hint: 'Check your network stability or wait a moment while the backend wakes up.',
    primaryAction: 'retry',
    secondaryAction: 'open-status',
  }),
  [DataErrorCode.TIMEOUT]: Object.freeze({
    code: DataErrorCode.TIMEOUT,
    title: 'Request Timed Out',
    message: 'The market data server took too long to respond.',
    hint: 'This can happen during peak NSE open volatility or a backend cold start. Retry now.',
    primaryAction: 'retry',
    secondaryAction: 'open-status',
  }),
  [DataErrorCode.ABORTED]: Object.freeze({
    code: DataErrorCode.ABORTED,
    title: 'Request Cancelled',
    message: 'The in-flight market data request was cancelled.',
    hint: '',
    primaryAction: null,
    secondaryAction: null,
  }),
  [DataErrorCode.STREAM_DISCONNECTED]: Object.freeze({
    code: DataErrorCode.STREAM_DISCONNECTED,
    title: 'Live Stream Disconnected',
    message: 'Real-time spot and option-chain tick streaming was interrupted.',
    hint: 'Reconnect the live stream to resume tick-by-tick updates.',
    primaryAction: 'reconnect-stream',
    secondaryAction: 'open-status',
  }),
  [DataErrorCode.STREAM_STALE]: Object.freeze({
    code: DataErrorCode.STREAM_STALE,
    title: 'Live Feed Delayed',
    message: 'No fresh ticks have arrived from the live stream recently.',
    hint: 'Reconnect the stream or verify exchange session status.',
    primaryAction: 'reconnect-stream',
    secondaryAction: 'dismiss',
  }),
  [DataErrorCode.AUTH_REQUIRED]: Object.freeze({
    code: DataErrorCode.AUTH_REQUIRED,
    title: 'Broker Feed Token Missing',
    message: 'The backend server is missing a valid Upstox market feed token.',
    hint: 'Update the server access token in your deployment settings to restore live quotes.',
    primaryAction: 'refresh-token',
    secondaryAction: 'open-status',
  }),
  [DataErrorCode.AUTH_EXPIRED]: Object.freeze({
    code: DataErrorCode.AUTH_EXPIRED,
    title: 'Daily Feed Token Expired',
    message: 'The Upstox market access token has expired and requires a fresh login.',
    hint: 'Broker tokens reset daily before market open. Refresh the token on the server to resume live data.',
    primaryAction: 'refresh-token',
    secondaryAction: 'open-status',
  }),
  [DataErrorCode.FORBIDDEN]: Object.freeze({
    code: DataErrorCode.FORBIDDEN,
    title: 'Endpoint Access Denied',
    message: 'The server refused access to this market data endpoint.',
    hint: 'Check CORS origin or broker API permissions on the backend status page.',
    primaryAction: 'open-status',
    secondaryAction: 'dismiss',
  }),
  [DataErrorCode.NOT_FOUND]: Object.freeze({
    code: DataErrorCode.NOT_FOUND,
    title: 'Endpoint Not Found',
    message: 'The requested market data route is not available on the active server.',
    hint: 'Verify the backend deployment version and API base URL.',
    primaryAction: 'open-status',
    secondaryAction: 'dismiss',
  }),
  [DataErrorCode.RATE_LIMITED]: Object.freeze({
    code: DataErrorCode.RATE_LIMITED,
    title: 'Rate Limit Active',
    message: 'Too many market data requests were sent in a short burst.',
    hint: 'Automatic cooldown is active; retry once the cooldown clears.',
    primaryAction: 'retry',
    secondaryAction: 'dismiss',
  }),
  [DataErrorCode.UPSTREAM_UNAVAILABLE]: Object.freeze({
    code: DataErrorCode.UPSTREAM_UNAVAILABLE,
    title: 'Market Server Temporarily Unavailable',
    message: 'The backend or upstream broker feed is currently unreachable.',
    hint: 'If hosted on Render, the server may be restarting — retry in a few seconds.',
    primaryAction: 'retry',
    secondaryAction: 'open-status',
  }),
  [DataErrorCode.SERVER_ERROR]: Object.freeze({
    code: DataErrorCode.SERVER_ERROR,
    title: 'Market Server Error',
    message: 'The backend encountered an unexpected error while preparing market data.',
    hint: 'Retry the request or inspect server health diagnostics.',
    primaryAction: 'retry',
    secondaryAction: 'open-status',
  }),
  [DataErrorCode.BAD_REQUEST]: Object.freeze({
    code: DataErrorCode.BAD_REQUEST,
    title: 'Invalid Request Parameters',
    message: 'One or more query parameters (symbol, timeframe, or expiry) were rejected.',
    hint: 'Switch back to a supported NSE/BSE symbol or standard chart timeframe.',
    primaryAction: 'dismiss',
    secondaryAction: null,
  }),
  [DataErrorCode.PROVIDER_UNAVAILABLE]: Object.freeze({
    code: DataErrorCode.PROVIDER_UNAVAILABLE,
    title: 'Broker Feed Disconnected',
    message: 'The upstream Upstox data feed is currently not connected on the server.',
    hint: 'Check provider connection status or reconnect once upstream recovers.',
    primaryAction: 'retry',
    secondaryAction: 'open-status',
  }),
  [DataErrorCode.MARKET_CLOSED]: Object.freeze({
    code: DataErrorCode.MARKET_CLOSED,
    title: 'Exchange Session Closed',
    message: 'NSE/BSE live trading is currently closed.',
    hint: 'Displaying the latest verified session snapshot until the next market open.',
    primaryAction: 'dismiss',
    secondaryAction: null,
  }),
  [DataErrorCode.SYMBOL_NOT_FOUND]: Object.freeze({
    code: DataErrorCode.SYMBOL_NOT_FOUND,
    title: 'Instrument Not Tracked',
    message: 'This symbol is not part of the active NSE/BSE tracked F&O and index universe.',
    hint: 'Select a supported index or F&O stock from the symbol selector.',
    primaryAction: 'dismiss',
    secondaryAction: null,
  }),
  [DataErrorCode.NO_DATA_AVAILABLE]: Object.freeze({
    code: DataErrorCode.NO_DATA_AVAILABLE,
    title: 'No Verified Data Yet',
    message: 'No live spot candles or option-chain rows are available for this selection yet.',
    hint: 'Stock Pulse never shows synthetic fallback values. Retry once exchange ticks arrive.',
    primaryAction: 'retry',
    secondaryAction: 'dismiss',
  }),
  [DataErrorCode.INVALID_JSON]: Object.freeze({
    code: DataErrorCode.INVALID_JSON,
    title: 'Malformed Server Response',
    message: 'The market server returned an incomplete or unreadable response.',
    hint: 'Retry the request; if this persists, inspect backend deployment logs.',
    primaryAction: 'retry',
    secondaryAction: 'open-status',
  }),
  [DataErrorCode.SCHEMA_MISMATCH]: Object.freeze({
    code: DataErrorCode.SCHEMA_MISMATCH,
    title: 'Data Format Out of Sync',
    message: 'The live market payload did not match the expected frontend schema.',
    hint: 'Reload the app to sync with the latest frontend/backend release.',
    primaryAction: 'reload-page',
    secondaryAction: 'open-status',
  }),
  [DataErrorCode.INVALID_PAYLOAD]: Object.freeze({
    code: DataErrorCode.INVALID_PAYLOAD,
    title: 'Incomplete Market Payload',
    message: 'Received an empty or structurally invalid market data packet.',
    hint: 'Retry to request a clean snapshot from the server.',
    primaryAction: 'retry',
    secondaryAction: 'dismiss',
  }),
  [DataErrorCode.UNKNOWN]: Object.freeze({
    code: DataErrorCode.UNKNOWN,
    title: 'Unexpected Market Data Issue',
    message: 'Something unexpected interrupted this market data update.',
    hint: 'Try again or reload the workspace if the issue continues.',
    primaryAction: 'retry',
    secondaryAction: 'reload-page',
  }),
});
const ACTION_LABELS: Readonly<Record<ErrorRecoveryActionId, string>> =
  Object.freeze({
    retry: 'Retry',
    'reconnect-stream': 'Reconnect Feed',
    'refresh-token': 'Check Token Status',
    'open-status': 'System Status',
    'check-connection': 'Check Connection',
    'reload-page': 'Reload App',
    dismiss: 'Dismiss',
  });

const SEVERITY_RANK: Readonly<Record<DataErrorSeverity, number>> = Object.freeze({
  critical: 4,
  error: 3,
  warning: 2,
  info: 1,
  silent: 0,
});

/** Returns the frozen safe copy template for any canonical `DataErrorCode`. */
export function getErrorCopyTemplate(code: DataErrorCode): ErrorCopyTemplate {
  return ERROR_COPY_REGISTRY[code] ?? ERROR_COPY_REGISTRY[DataErrorCode.UNKNOWN];
}

/**
 * Returns `false` for intentional request cancellations (`ABORTED`) or
 * `severity === 'silent'` errors so callers never flash spurious UI alerts.
 */
export function shouldDisplayError(input: unknown): boolean {
  if (input === null || input === undefined || isAbortError(input)) {
    return false;
  }
  if (isDataError(input)) {
    return input.severity !== 'silent' && input.code !== DataErrorCode.ABORTED;
  }
  const normalized = normalizeDataError(input);
  return (
    normalized.severity !== 'silent' && normalized.code !== DataErrorCode.ABORTED
  );
}

/**
 * Formats an HTTP/provider `retryAfterMs` cooldown into concise user-friendly
 * text (`'Retry available in 30s'`, `'Retry available in 2m 00s'`).
 */
export function formatRetryAfterHint(
  retryAfterMs: number | null | undefined
): string | null {
  if (
    typeof retryAfterMs !== 'number' ||
    !Number.isFinite(retryAfterMs) ||
    retryAfterMs <= 0
  ) {
    return null;
  }
  const duration = formatDurationMs(Math.max(1_000, Math.ceil(retryAfterMs / 1_000) * 1_000), {
    style: 'labeled',
    includeSeconds: true,
  });
  return `Retry available in ${duration}`;
}

function resolveTone(
  severity: DataErrorSeverity,
  hasCachedData: boolean,
  category: DataErrorCategory
): ErrorDisplayTone {
  if (severity === 'critical') {
    return 'critical';
  }
  if (severity === 'error') {
    return hasCachedData && category !== 'auth' ? 'warning' : 'danger';
  }
  if (severity === 'warning') {
    return 'warning';
  }
  if (severity === 'info') {
    return 'info';
  }
  return 'neutral';
}

function resolveSurface(
  severity: DataErrorSeverity,
  hasCachedData: boolean,
  category: DataErrorCategory,
  preferred?: Exclude<ErrorDisplaySurface, 'none'>
): ErrorDisplaySurface {
  if (severity === 'silent') {
    return 'none';
  }
  if (preferred) {
    return preferred;
  }
  if (severity === 'critical' || category === 'auth') {
    return 'banner';
  }
  if (hasCachedData) {
    return severity === 'info' ? 'toast' : 'banner';
  }
  if (severity === 'error') {
    return 'panel';
  }
  if (severity === 'warning') {
    return 'banner';
  }
  return 'inline';
}

function resolveAria(
  visible: boolean,
  severity: DataErrorSeverity,
  hasCachedData: boolean
): ErrorAriaProps {
  if (!visible || severity === 'silent') {
    return Object.freeze({
      role: 'none',
      ariaLive: 'off',
      ariaAtomic: false,
    });
  }
  if (severity === 'critical' || (severity === 'error' && !hasCachedData)) {
    return Object.freeze({
      role: 'alert',
      ariaLive: 'assertive',
      ariaAtomic: true,
    });
  }
  return Object.freeze({
    role: 'status',
    ariaLive: 'polite',
    ariaAtomic: true,
  });
}

function buildAction(
  id: ErrorRecoveryActionId | null,
  primary: boolean,
  disabledUntilMs: number | null
): ErrorRecoveryAction | null {
  if (!id) {
    return null;
  }
  const appliesCooldown = id === 'retry' || id === 'reconnect-stream';
  return Object.freeze({
    id,
    label: ACTION_LABELS[id],
    primary,
    disabledUntilMs: appliesCooldown ? disabledUntilMs : null,
  });
}

function interpolateContextMessage(
  error: DataError,
  template: ErrorCopyTemplate
): string {
  const safeSymbol = error.symbol
    ? redactSensitiveText(error.symbol, 32).toUpperCase()
    : null;

  if (safeSymbol && error.code === DataErrorCode.SYMBOL_NOT_FOUND) {
    return `${safeSymbol} is not in the active NSE/BSE tracked F&O and index universe.`;
  }
  if (safeSymbol && error.code === DataErrorCode.NO_DATA_AVAILABLE) {
    return `No verified spot or option-chain data is available for ${safeSymbol} yet.`;
  }
  return template.message;
}

function buildDiagnosticsSummary(error: DataError): ErrorDiagnosticsSummary {
  const timestampIst = getISTDateTime(error.timestamp, {
    includeSeconds: true,
    includeYear: true,
    includeTz: true,
  });

  const parts: string[] = [`Code: ${error.code}`];
  if (error.httpStatus !== null) {
    parts.push(`HTTP ${error.httpStatus}`);
  }
  if (error.providerCode) {
    parts.push(`Provider: ${error.providerCode}`);
  }
  if (error.symbol) {
    parts.push(`Symbol: ${error.symbol}`);
  }
  if (error.endpoint) {
    parts.push(`Endpoint: ${error.endpoint}`);
  }
  parts.push(`Time: ${timestampIst}`);

  return Object.freeze({
    code: error.code,
    category: error.category,
    httpStatus: error.httpStatus,
    providerCode: error.providerCode,
    endpoint: error.endpoint,
    symbol: error.symbol,
    source: error.source,
    timestampIst,
    fingerprint: error.fingerprint,
    summaryLine: parts.join(' | '),
  });
}

/**
 * Builds a complete, safe, accessible `ErrorDisplayModel` from any `DataError`
 * or unknown error. Never leaks raw stack traces, tokens, or internal paths
 * into user-facing copy.
 */
export function buildErrorDisplayModel(
  input: unknown,
  options?: BuildErrorDisplayOptions
): ErrorDisplayModel {
  const error = normalizeDataError(input, options?.context);
  const template = getErrorCopyTemplate(error.code);
  const visible =
    error.severity !== 'silent' && error.code !== DataErrorCode.ABORTED;
  const hasCachedData = Boolean(options?.hasCachedData);
  const nowMs =
    typeof options?.nowMs === 'number' && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();

  const effectiveSeverity: DataErrorSeverity =
    hasCachedData && error.severity === 'error' && error.category !== 'auth'
      ? 'warning'
      : error.severity;

  const tone = resolveTone(effectiveSeverity, hasCachedData, error.category);
  const surface = visible
    ? resolveSurface(
        effectiveSeverity,
        hasCachedData,
        error.category,
        options?.preferredSurface
      )
    : 'none';
  const aria = resolveAria(visible, effectiveSeverity, hasCachedData);

  const retryAfterLabel = formatRetryAfterHint(error.retryAfterMs);
  const disabledUntilMs =
    error.retryAfterMs !== null && error.retryAfterMs > 0
      ? Math.round(nowMs + error.retryAfterMs)
      : null;

  const message = interpolateContextMessage(error, template);
  const hint = retryAfterLabel
    ? `${retryAfterLabel}. ${template.hint}`.trim()
    : template.hint || null;

  const staleNotice =
    visible && hasCachedData && error.code !== DataErrorCode.MARKET_CLOSED
      ? error.retryable
        ? 'Showing last synced market snapshot while waiting to reconnect.'
        : 'Showing last synced market snapshot.'
      : null;

  const primaryAction = visible
    ? buildAction(template.primaryAction, true, disabledUntilMs)
    : null;
  const secondaryAction = visible
    ? buildAction(template.secondaryAction, false, null)
    : null;

  const dismissible =
    visible &&
    (effectiveSeverity !== 'critical' || hasCachedData);

  return Object.freeze({
    visible,
    code: error.code,
    category: error.category,
    severity: effectiveSeverity,
    tone,
    surface,
    title: template.title,
    message,
    hint,
    staleNotice,
    retryable: error.retryable,
    retryAfterMs: error.retryAfterMs,
    retryAfterLabel,
    dismissible,
    primaryAction,
    secondaryAction,
    aria,
    fingerprint: error.fingerprint,
    timestamp: error.timestamp,
    diagnostics: buildDiagnosticsSummary(error),
  });
}

/**
 * Convenience helper returning a concise, safe, single-line user-facing error
 * string (`'Title: Message'`) or `''` for silent/cancelled errors.
 */
export function getSafeUserErrorMessage(
  input: unknown,
  options?: BuildErrorDisplayOptions
): string {
  const model = buildErrorDisplayModel(input, options);
  if (!model.visible) {
    return '';
  }
  return model.retryAfterLabel
    ? `${model.title}: ${model.message} (${model.retryAfterLabel})`
    : `${model.title}: ${model.message}`;
}

/**
 * Formats a secret-redacted multi-line diagnostic snippet suitable for
 * copy-to-clipboard buttons inside `PROFILE_PAGE` or expandable error drawers.
 */
export function formatErrorDiagnosticsReport(
  input: unknown,
  context?: NormalizeErrorContext
): string {
  const error = normalizeDataError(input, context);
  const diag = buildDiagnosticsSummary(error);

  const lines: string[] = [
    `Stock Pulse Diagnostics`,
    `Code: ${diag.code} (${diag.category})`,
    `Time (IST): ${diag.timestampIst}`,
    `Fingerprint: ${diag.fingerprint}`,
  ];

  if (diag.httpStatus !== null) {
    lines.push(`HTTP Status: ${diag.httpStatus}`);
  }
  if (diag.providerCode) {
    lines.push(`Provider Code: ${diag.providerCode}`);
  }
  if (diag.symbol) {
    lines.push(`Symbol: ${diag.symbol}`);
  }
  if (diag.endpoint) {
    lines.push(`Endpoint: ${diag.endpoint}`);
  }
  if (diag.source) {
    lines.push(`Source: ${diag.source}`);
  }
  if (error.retryAfterMs !== null) {
    lines.push(
      `Retry Cooldown: ${formatDurationMs(error.retryAfterMs, { style: 'labeled' })}`
    );
  }
  lines.push(`Detail: ${redactSensitiveText(error.message, 220)}`);

  return lines.join('\n');
}
interface DedupeRecord {
  lastShownAt: number;
  suppressedCount: number;
}

function resolveErrorFingerprint(input: unknown): string | null {
  if (typeof input === 'string' && input.trim()) {
    return input.trim();
  }
  if (isAbortError(input)) {
    return null;
  }
  const normalized = normalizeDataError(input);
  if (
    normalized.severity === 'silent' ||
    normalized.code === DataErrorCode.ABORTED
  ) {
    return null;
  }
  return normalized.fingerprint;
}

/**
 * Creates a bounded LRU fingerprint deduplicator preventing repeating SSE/poll
 * errors from spamming toasts or diagnostic banners during transient outages.
 */
export function createErrorDeduplicator(
  options?: ErrorDeduplicatorOptions
): ErrorDeduplicator {
  const rawWindowMs = options?.windowMs;
  const windowMs =
    typeof rawWindowMs === 'number' && Number.isFinite(rawWindowMs)
      ? Math.max(1_000, Math.floor(rawWindowMs))
      : DEFAULT_ERROR_DEDUPE_WINDOW_MS;
  const rawMaxEntries = options?.maxEntries;
  const maxEntries =
    typeof rawMaxEntries === 'number' && Number.isFinite(rawMaxEntries)
      ? Math.max(10, Math.floor(rawMaxEntries))
      : 100;
  const records = new Map<string, DedupeRecord>();

  function touch(fingerprint: string, record: DedupeRecord): void {
    records.delete(fingerprint);
    records.set(fingerprint, record);
    if (records.size > maxEntries) {
      const oldestKey = records.keys().next().value;
      if (oldestKey !== undefined) {
        records.delete(oldestKey);
      }
    }
  }

  return Object.freeze({
    shouldNotify(input: unknown, nowMs: number = Date.now()): boolean {
      const fp = resolveErrorFingerprint(input);
      if (!fp) {
        return false;
      }

      const existing = records.get(fp);
      if (existing && nowMs - existing.lastShownAt < windowMs) {
        existing.suppressedCount += 1;
        touch(fp, existing);
        return false;
      }

      touch(fp, { lastShownAt: nowMs, suppressedCount: 0 });
      return true;
    },

    markShown(input: unknown, nowMs: number = Date.now()): void {
      const fp = resolveErrorFingerprint(input);
      if (!fp) {
        return;
      }
      touch(fp, { lastShownAt: nowMs, suppressedCount: 0 });
    },

    getSuppressedCount(fingerprint: string): number {
      return records.get(fingerprint)?.suppressedCount ?? 0;
    },

    clear(fingerprint?: string): void {
      if (typeof fingerprint === 'string') {
        records.delete(fingerprint);
      } else {
        records.clear();
      }
    },

    size(): number {
      return records.size;
    },
  });
}

/**
 * Normalizes a batch of concurrent endpoint/store errors into deduplicated
 * `CoalescedErrorDisplayModel` items sorted by highest severity first, then
 * most recent timestamp — ideal for header alert strips & status panels.
 */
export function coalesceErrorDisplayModels(
  inputs: readonly unknown[],
  options?: CoalesceErrorsOptions
): readonly CoalescedErrorDisplayModel[] {
  const includeSilent = Boolean(options?.includeSilent);
  const maxItems = Math.max(1, Math.min(25, Math.floor(options?.maxItems ?? 5)));

  const grouped = new Map<
    string,
    { model: ErrorDisplayModel; count: number }
  >();

  for (const raw of inputs) {
    if (raw === null || raw === undefined) {
      continue;
    }
    const model = buildErrorDisplayModel(raw, options);
    if (!includeSilent && !model.visible) {
      continue;
    }

    const existing = grouped.get(model.fingerprint);
    if (!existing) {
      grouped.set(model.fingerprint, { model, count: 1 });
    } else {
      existing.count += 1;
      // Keep the newer or higher-severity instance for the collapsed fingerprint.
      const incomingRank = SEVERITY_RANK[model.severity];
      const existingRank = SEVERITY_RANK[existing.model.severity];
      if (
        incomingRank > existingRank ||
        (incomingRank === existingRank &&
          model.timestamp > existing.model.timestamp)
      ) {
        existing.model = model;
      }
    }
  }

  const list: CoalescedErrorDisplayModel[] = [];
  for (const entry of grouped.values()) {
    list.push(
      Object.freeze({
        ...entry.model,
        occurrenceCount: entry.count,
      })
    );
  }

  list.sort(
    (a, b) =>
      SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
      b.timestamp - a.timestamp
  );

  return Object.freeze(list.slice(0, maxItems));
}
