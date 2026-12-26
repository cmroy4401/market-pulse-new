// src/SHARED_LIB/ERRORS/index.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/ERRORS/index.ts — STEP 02 (FILE 11/37)
 * ERRORS SUB-BARREL EXPORT (CANONICAL DATA ERRORS + SAFE UI DISPLAY MODELS)
 * ============================================================================
 *
 * Single Responsibility:
 *   Expose the unified, conflict-free public surface of `SHARED_LIB/ERRORS/`
 *   combining `DATA_ERRORS.ts` (`DataErrorCode`, branded `DataError` class,
 *   secret/path redaction, HTTP/Upstox mapping & `normalizeDataError`) and
 *   `ERROR_MESSAGES.ts` (22-code safe user copy, cached-data degraded mode,
 *   ARIA-ready `ErrorDisplayModel` builder, diagnostics report & LRU
 *   fingerprint deduplicator).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./DATA_ERRORS`, `./ERROR_MESSAGES`.
 *   - Exports: All public constants, classes, functions, and TypeScript types
 *              from both error modules with explicit `export type` separation.
 *   - State:   Zero mutable state (pure re-export barrel).
 *
 * Connected Modules:
 *   - Imports: `./DATA_ERRORS`, `./ERROR_MESSAGES`
 *   - Used by: `src/SHARED_LIB/index.ts`, `DATA_HUB/`, `HEADER_SHELL/`,
 *              `PROFILE_PAGE/`, `AI_AGENTS/`, `INTRADAY_BOOSTER/`,
 *              `STOCKS_TAB/`, and `CHART_PAGE/` via `@/SHARED_LIB`.
 * ============================================================================
 */

// 09. Data Errors (Canonical Codes, Secret Redaction, Branded Class & Normalizer)
export {
  DATA_ERROR_BRAND,
  DATA_ERROR_DEFAULTS,
  DataError,
  DataErrorCode,
  buildErrorFingerprint,
  createDataError,
  fromHttpResponse,
  isAbortError,
  isAuthDataError,
  isDataError,
  isRetryableDataError,
  mapHttpStatusToErrorCode,
  normalizeDataError,
  parseRetryAfterMs,
  redactEndpointUrl,
  redactErrorContext,
  redactSensitiveText,
} from './DATA_ERRORS';
export type {
  DataErrorCategory,
  DataErrorContext,
  DataErrorDefaults,
  DataErrorInit,
  DataErrorSeverity,
  HttpResponseLike,
  NormalizeErrorContext,
  SerializedDataError,
} from './DATA_ERRORS';

// 10. Error Messages (Safe User Copy, Display Model Builder & Deduplicator)
export {
  DEFAULT_ERROR_DEDUPE_WINDOW_MS,
  ERROR_COPY_REGISTRY,
  buildErrorDisplayModel,
  coalesceErrorDisplayModels,
  createErrorDeduplicator,
  formatErrorDiagnosticsReport,
  formatRetryAfterHint,
  getErrorCopyTemplate,
  getSafeUserErrorMessage,
  shouldDisplayError,
} from './ERROR_MESSAGES';
export type {
  BuildErrorDisplayOptions,
  CoalesceErrorsOptions,
  CoalescedErrorDisplayModel,
  ErrorAriaProps,
  ErrorCopyTemplate,
  ErrorDeduplicator,
  ErrorDeduplicatorOptions,
  ErrorDiagnosticsSummary,
  ErrorDisplayModel,
  ErrorDisplaySurface,
  ErrorDisplayTone,
  ErrorRecoveryAction,
  ErrorRecoveryActionId,
} from './ERROR_MESSAGES';
