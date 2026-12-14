// src/SHARED_LIB/index.ts

/**
 * ============================================================================
 * CENTRAL SHARED LIBRARY MAIN BARREL EXPORT
 * Single Responsibility: Conflict-free single entry point re-exporting all 7
 * SHARED_LIB sub-barrels (SESSION, FORMAT, ERRORS, THEME, LOGOS, HOOKS,
 * CHROME_UI).
 * Rule: Outer modules MUST import shared utilities/UI via `@/SHARED_LIB` or
 * `../SHARED_LIB` (never deep-import internal sub-files).
 * ============================================================================
 */

// 01. NSE Market Calendar & Intraday Session Engine (CAS 15:40, Muhurat, Holidays)
export * from './SESSION';

// 02. Number Formatters, IST Time Formatters, Build-Up Classifier & Market Vocabulary
export * from './FORMAT';

// 03. Typed Data Error Taxonomy & User-Facing Safe Error Display Models
export * from './ERRORS';

// 04. Zero-Jank Document Theme Engine & React 19 Theme Subscription Hooks
export * from './THEME';

// 05. Underlyings Catalogue Loader, Brand Logo Manifest & StockLogoBadge UI
export * from './LOGOS';

// 06. Shared React Hooks (MediaQuery, FitScrollerHeight, Modal Dialog, OutsideDismiss)
export * from './HOOKS';

// 07. Shared Design-System Chrome UI (IconsProvider, Button, CapsuleSegmented, ThemeToggle, PageBar, PageInfo)
export * from './CHROME_UI';