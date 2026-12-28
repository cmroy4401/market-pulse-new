// src/HEADER_SHELL/index.ts
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/index.ts — STEP 04 (FILE 20/20)
 * MAIN BARREL EXPORT FOR STOCK PULSE HEADER_SHELL MODULE
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the single explicit named export barrel for `src/HEADER_SHELL/`
 *   without `export *` collisions, `verbatimModuleSyntax` issues, or extra
 *   runtime side effects beyond importing `./HEADER_SHELL.css`:
 *     - Re-exports navigation routes, banner state helpers, index config &
 *       view models, alert rules & Zustand store, and all UI components.
 *     - Re-exports all TypeScript prop/state interfaces via `export type`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  Files #2 through #19 inside `src/HEADER_SHELL/`.
 *   - Exports: Explicit named values & `export type` contracts for the 20-file
 *              `HEADER_SHELL` module.
 *   - State:   Zero runtime state (imports `./HEADER_SHELL.css` once).
 *
 * Connected Modules:
 *   - Consumed by: Root `src/App.tsx`, `PROFILE_PAGE/`, `AI_AGENTS/`,
 *                  `INTRADAY_BOOSTER/`, and `STOCKS_TAB/`.
 * ============================================================================
 */

import "./HEADER_SHELL.css";

export {
  DEFAULT_ROUTE,
  isRouteActive,
  NAV_ROUTE_MAP,
  NAV_ROUTES,
  normalizePathname,
  resolveNavRoute,
} from "./NAV_ROUTES";
export type {
  NavRouteIconName,
  NavRouteItem,
  NavRouteKey,
} from "./NAV_ROUTES";

export { resolveShellBannerState } from "./BANNER_STATE";
export type {
  ShellBannerInput,
  ShellBannerKind,
  ShellBannerState,
  ShellBannerTone,
} from "./BANNER_STATE";

export { OFFLINE_BANNER } from "./OFFLINE_BANNER";
export type { OfflineBannerProps } from "./OFFLINE_BANNER";

export { MOBILE_DATETIME_BAR } from "./MOBILE_DATETIME_BAR";
export type { MobileDateTimeBarProps } from "./MOBILE_DATETIME_BAR";

export { APP_HEADER } from "./APP_HEADER";
export type { AppHeaderProps } from "./APP_HEADER";

export { DESKTOP_NAV } from "./DESKTOP_NAV";
export type { DesktopNavProps } from "./DESKTOP_NAV";

export { MOBILE_NAV } from "./MOBILE_NAV";
export type { MobileNavProps } from "./MOBILE_NAV";

export {
  findIndexConfig,
  GRID_INDICES,
  resolveIndexLookupKeys,
  SHELL_INDICES_CONFIG,
  TICKER_INDICES,
} from "./INDICES_CONFIG";
export type {
  IndexGroupKey,
  IndexSlotKind,
  ShellIndexConfigItem,
} from "./INDICES_CONFIG";

export { INDEX_CARD } from "./INDEX_CARD";
export type { IndexCardProps, IndexCardVariant } from "./INDEX_CARD";

export { INDICES_GRID } from "./INDICES_GRID";
export type { IndicesGridProps } from "./INDICES_GRID";

export { INDICES_TICKER } from "./INDICES_TICKER";
export type { IndicesTickerProps } from "./INDICES_TICKER";

export { buildIndicesViewSections } from "./INDICES_VIEW_MODEL";
export type {
  IndicesDirectoryRow,
  IndicesDirectorySection,
  IndicesSectionKey,
} from "./INDICES_VIEW_MODEL";

export { INDICES_VIEW } from "./INDICES_VIEW";
export type { IndicesViewProps } from "./INDICES_VIEW";

export { DEFAULT_MOVE_THRESHOLD_PCT, deriveShellAlerts } from "./ALERT_RULES";
export type {
  DeriveShellAlertsInput,
  ShellAlert,
  ShellAlertCategory,
  ShellAlertSeverity,
} from "./ALERT_RULES";

export {
  selectIsAlertDismissed,
  selectIsAlertRead,
  useAlertStore,
} from "./ALERT_STORE";
export type { AlertIdTimestampMap, AlertStoreState } from "./ALERT_STORE";

export { ALERT_NOTIFICATION_CENTER } from "./ALERT_NOTIFICATION_CENTER";
export type { AlertNotificationCenterProps } from "./ALERT_NOTIFICATION_CENTER";

export { SHELL_ERROR_BOUNDARY } from "./SHELL_ERROR_BOUNDARY";
export type { ShellErrorBoundaryProps } from "./SHELL_ERROR_BOUNDARY";

export { APP_SHELL } from "./APP_SHELL";
export type { AppShellProps } from "./APP_SHELL";
