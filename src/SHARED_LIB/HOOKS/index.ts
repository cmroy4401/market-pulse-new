// src/SHARED_LIB/HOOKS/index.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/HOOKS/index.ts — STEP 02 (FILE 23/37)
 * SHARED_LIB HOOKS SUB-BARREL (EXPLICIT NAMED & TYPE-ONLY RE-EXPORTS)
 * ============================================================================
 *
 * Single Responsibility:
 *   Single tree-shakeable public entry point for all browser/DOM/React 19
 *   shared hooks inside `src/SHARED_LIB/HOOKS/`:
 *     - `USE_MEDIA_QUERY.ts`  (19/37): CSS Media Queries, breakpoints & HiDPI DPR
 *     - `USE_FIT_HEIGHT.ts`   (20/37): Scroll-container & viewport fit-height
 *     - `USE_DIALOG.ts`       (21/37): Modal LIFO stack, focus trap & scroll lock
 *     - `USE_OUTSIDE_DISMISS.ts` (22/37): Popover/menu outside-dismiss engine
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  Local sibling modules `./USE_MEDIA_QUERY`, `./USE_FIT_HEIGHT`,
 *              `./USE_DIALOG`, and `./USE_OUTSIDE_DISMISS`.
 *   - Exports: Explicit named value and `export type` re-exports for all 4
 *              hook modules (zero wildcard `export *`, zero runtime state).
 *   - State:   None (pure static barrel).
 *
 * Connected Modules:
 *   - Used by: `src/SHARED_LIB/CHROME_UI/`, `src/SHARED_LIB/index.ts`, and all
 *              downstream UI tabs (`HEADER_SHELL/`, `PROFILE_PAGE/`,
 *              `AI_AGENTS/`, `INTRADAY_BOOSTER/`, `STOCKS_TAB/`, `CHART_PAGE/`).
 * ============================================================================
 */

export {
  MEDIA_QUERIES,
  normalizeMediaQuery,
  isValidMediaQuery,
  matchMediaQuery,
  subscribeMediaQuery,
  getDevicePixelRatio,
  subscribeDevicePixelRatio,
  getMediaQueryCacheStats,
  disposeMediaQueryCache,
  useMediaQuery,
  useMediaQueries,
  useViewportTier,
  useBreakpointValue,
  useDevicePixelRatio,
  useIsMobile,
  useIsPhone,
  useIsTabletOrBelow,
  useIsDesktop,
  useIsWideDesktop,
  usePrefersReducedMotion,
  usePrefersDarkScheme,
  usePrefersHighContrast,
  usePrefersForcedColors,
  useIsCoarsePointer,
  useIsFinePointer,
  useIsHoverCapable,
  useHasAnyCoarsePointer,
  useHasAnyHover,
  useIsPortrait,
  useIsLandscape,
  useIsStandalonePwa,
} from './USE_MEDIA_QUERY';

export type {
  MediaQueryKey,
  ViewportTier,
  UseMediaQueryOptions,
  BreakpointValueMap,
  SubscribeMediaQueryOptions,
  MediaQueryCacheStats,
} from './USE_MEDIA_QUERY';

export {
  DEFAULT_FIT_CONTAINER_SELECTOR,
  DEFAULT_FIT_CSS_VAR,
  computeFitHeightPx,
  useFitScrollerHeight,
  useFitHeight,
} from './USE_FIT_HEIGHT';

export type {
  ComputeFitHeightOptions,
  FitHeightOptions,
} from './USE_FIT_HEIGHT';

export {
  isFocusableElement,
  getFocusableItems,
  getActiveDialogDepth,
  isDialogOpen,
  getTopmostDialogElement,
  subscribeDialogStack,
  getDialogStackStats,
  disposeDialogStack,
  useDialogDepth,
  useDialog,
} from './USE_DIALOG';

export type {
  UseDialogOptions,
  DialogStackStats,
} from './USE_DIALOG';

export {
  OUTSIDE_DISMISS_IGNORE_ATTR,
  isInsideDismissBoundary,
  getActiveDismissLayerDepth,
  disposeDismissLayerStack,
  useOutsideDismiss,
} from './USE_OUTSIDE_DISMISS';

export type {
  OutsideDismissReason,
  DismissBoundaryCheckOptions,
  OutsideDismissOptions,
} from './USE_OUTSIDE_DISMISS';
