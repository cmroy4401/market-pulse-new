// src/SHARED_LIB/THEME/index.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/THEME/index.ts — STEP 02 (FILE 14/37)
 * THEME SUB-BARREL EXPORT (SINGLE ENTRY POINT FOR THEME ENGINE & REACT HOOKS)
 * ============================================================================
 *
 * Single Responsibility:
 *   Public tree-shakeable barrel re-exporting all imperative theme engine
 *   utilities, frozen palette fallbacks, TypeScript contracts, and React 19
 *   concurrent-safe hooks from `APPLY_THEME.ts` and `USE_THEME.ts`.
 *   Zero runtime side-effects and zero duplicate symbol collisions.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  Named exports from `./APPLY_THEME` and `./USE_THEME`.
 *   - Exports: 27 imperative theme engine constants/functions, 12 React 19
 *              theme hooks, and 11 strict TypeScript type contracts.
 *   - State:   None (stateless pure ES module barrel).
 *
 * Connected Modules:
 *   - Imports: `./APPLY_THEME`, `./USE_THEME`.
 *   - Used by: `src/SHARED_LIB/index.ts`, `CHROME_UI/THEME_TOGGLE_UI.tsx`,
 *              `HEADER_SHELL/`, `PROFILE_PAGE/`, `AI_AGENTS/WIDGETS/`,
 *              `CHART_PAGE/`, and `src/App.tsx` via `@/SHARED_LIB`.
 * ============================================================================
 */

export {
  DEFAULT_DARK_CANVAS_PALETTE,
  DEFAULT_LIGHT_CANVAS_PALETTE,
  THEME_CHANNEL_NAME,
  THEME_META_COLORS,
  THEME_MODES,
  THEME_PREFERENCES,
  THEME_STORAGE_KEY,
  applyTheme,
  applyThemePreference,
  buildThemeBootScript,
  clearStoredTheme,
  disposeThemeEngine,
  getSystemTheme,
  getTheme,
  getThemePreference,
  getThemeSnapshot,
  initTheme,
  invalidateThemePaletteCache,
  isValidTheme,
  isValidThemePreference,
  readStoredTheme,
  readStoredThemePreference,
  readThemeCanvasPalette,
  readThemeCssVar,
  subscribeTheme,
  subscribeThemePalette,
  toggleTheme,
} from './APPLY_THEME';

export type {
  ApplyThemeOptions,
  ThemeCanvasPalette,
  ThemeMode,
  ThemePreference,
  ThemeSnapshot,
  ThemeSource,
} from './APPLY_THEME';

export {
  useInitTheme,
  useIsDarkTheme,
  useTheme,
  useThemeCanvasPalette,
  useThemeChangeEffect,
  useThemeController,
  useThemeCssVar,
  useThemeHydrated,
  useThemePaletteSelector,
  useThemePreference,
  useThemeSelector,
  useThemeSnapshot,
} from './USE_THEME';

export type {
  ThemeChangeCallback,
  ThemeController,
  ThemeEqualityFn,
  UseInitThemeOptions,
  UseThemeChangeEffectOptions,
} from './USE_THEME';
