// src/SHARED_LIB/CHROME_UI/index.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/CHROME_UI/index.ts — STEP 02 (FILE 36/37)
 * CHROME_UI SUB-BARREL PUBLIC FACADE (EXPLICIT TREE-SHAKEABLE EXPORTS)
 * ============================================================================
 *
 * Single Responsibility:
 *   Expose the complete, collision-free public API of `src/SHARED_LIB/CHROME_UI/`
 *   using explicit named value and `export type` re-exports in strict bottom-up
 *   dependency order:
 *     - Zero `export *` wildcards (prevents silent symbol leaks and TS2308
 *       collisions across sibling modules).
 *     - Strict value vs. `export type` separation for `isolatedModules` and
 *       `verbatimModuleSyntax` compatibility under TypeScript 5.8.
 *     - Zero runtime statements, zero CSS side-effect imports (each `.tsx`
 *       module owns its stylesheet), and zero `default` re-exports so Vite 8
 *       prunes unused modules cleanly with `"sideEffects": ["*.css"]`.
 *     - Single-source type ownership: `PageAction`, `PageExplanation`, and
 *       `PageTerm` are exported solely from `./PAGE_INFO_CONTENT`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  7 code modules under `src/SHARED_LIB/CHROME_UI/` (Files 24, 26,
 *              28, 30, 32, 34, 35). Stylesheets (Files 25, 27, 29, 31, 33)
 *              are imported inside their respective `.tsx` modules.
 *   - Exports: 97 runtime exports (constants, helpers, providers, icons, and
 *              UI primitives) and 65 TypeScript type exports.
 *   - State:   Stateless pure re-export facade (zero module-level state).
 *
 * Connected Modules:
 *   - Imports (re-exports): `./ICONS_PROVIDER`, `./BUTTON_UI`,
 *              `./CAPSULE_SEGMENTED`, `./THEME_TOGGLE_UI`, `./PAGE_BAR`,
 *              `./PAGE_INFO_CONTENT`, `./PAGE_INFO_DIALOG`.
 *   - Used by: `src/SHARED_LIB/index.ts` (File 37/37) and downstream UI tabs
 *              (`HEADER_SHELL/`, `PROFILE_PAGE/`, `AI_AGENTS/`,
 *              `INTRADAY_BOOSTER/`, `STOCKS_TAB/`, `CHART_PAGE/`).
 * ============================================================================
 */

/* ── 1. Icon Provider, Registry & 30 Tree-Shaken Glyphs (File 24/37) ─────── */

export {
  OPTICAL_BOLD_BELOW_PX,
  DEFAULT_ICON_SIZE_PX,
  UI_ICON_SIZES,
  UI_ICON_REGISTRY,
  resolveIconSize,
  resolveOpticalWeight,
  UiIconProvider,
  createUiGlyph,
  UiIcon,
  GammaIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  SearchIcon,
  DragHandleIcon,
  AddCircleIcon,
  RemoveCircleIcon,
  ResetIcon,
  CloseIcon,
  GearIcon,
  AlertTriangleIcon,
  WavesIcon,
  ChartBarIcon,
  InfoCircleIcon,
  ExternalLinkIcon,
  CheckMarkIcon,
  MinusMarkIcon,
  SunIcon,
  MoonIcon,
  RefreshIcon,
  FilterIcon,
  SlidersIcon,
  TrendUpIcon,
  TrendDownIcon,
  EyeIcon,
  EyeOffIcon,
  CopyIcon,
  MenuIcon,
} from './ICONS_PROVIDER';

export type {
  UiIconSizeToken,
  UiIconSize,
  UiIconProps,
  UiIconProviderProps,
  UiIconName,
  UiIconComponentProps,
} from './ICONS_PROVIDER';

/* ── 2. Shared Design-System Button & Group Context (File 26/37) ─────────── */

export {
  BUTTON_SIZE_CLASS_MAP,
  BUTTON_INTENTS,
  resolveButtonState,
  buildButtonClassName,
  composeButtonRefs,
  composeEventHandlers,
  useButtonGroupDefaults,
  ButtonGroupProvider,
  Button,
} from './BUTTON_UI';

export type {
  ButtonSize,
  ButtonIntent,
  ButtonVisualState,
  ButtonSpinnerPlacement,
  ButtonGroupDefaults,
  ButtonGroupProviderProps,
  ButtonProps,
  ButtonStateInput,
  ButtonClassNameInput,
} from './BUTTON_UI';

/* ── 3. Capsule Segmented Control (File 28/37) ───────────────────────────── */

export {
  CAPSULE_SEGMENTED_SIZE_CLASS_MAP,
  CAPSULE_SEGMENTED_INTENTS,
  extractOptionLabelText,
  resolveNextOptionIndex,
  computeThumbMetrics,
  computeOverflowEdges,
  buildSegmentedClassName,
  resolveOptionRoleProps,
  CapsuleSegmented,
} from './CAPSULE_SEGMENTED';

export type {
  CapsuleSegmentedSize,
  CapsuleSegmentedIntent,
  CapsuleSegmentedOrientation,
  CapsuleSegmentedRole,
  CapsuleSegmentedActivationMode,
  CapsuleSegmentedOption,
  CapsuleSegmentedProps,
  CapsuleThumbMetrics,
  CapsuleOverflowEdges,
  CapsuleOptionRoleProps,
  CapsuleSegmentedClassNameInput,
  ThumbMeasurementInput,
  OverflowEdgesInput,
  NextOptionDirectionOptions,
} from './CAPSULE_SEGMENTED';
/* ── 4. Theme Toggle Switch & Compact Icon Variant (File 30/37) ──────────── */

export {
  THEME_TOGGLE_SIZES,
  THEME_TOGGLE_VARIANTS,
  THEME_TOGGLE_KNOB_ICON_PX,
  THEME_TOGGLE_SLOT_ICON_PX,
  resolveNextTheme,
  buildThemeToggleClassName,
  buildThemeToggleAriaLabel,
  buildThemeToggleTitle,
  canUseViewTransition,
  ThemeToggle,
} from './THEME_TOGGLE_UI';

export type {
  ThemeToggleSize,
  ThemeToggleVariant,
  ThemeToggleSource,
  ThemeToggleLabelPosition,
  ThemeToggleSizeMap,
  ThemeToggleProps,
  ThemeToggleClassNameInput,
} from './THEME_TOGGLE_UI';

/* ── 5. Sticky Workspace Page Bar & Breadcrumbs (File 32/37) ─────────────── */

export {
  PAGE_BAR_SURFACES,
  PAGE_BAR_DENSITIES,
  normalizeRoutePath,
  isSameRoutePath,
  sanitizeSafeHref,
  buildBreadcrumbTrail,
  resolveMobileBackTarget,
  buildPageBarClassName,
  PageBar,
} from './PAGE_BAR';

export type {
  PageBarSurface,
  PageBarDensity,
  PageBarElement,
  PageBarCrumb,
  ResolvedPageBarCrumb,
  PageBarBackTarget,
  PageBarClassNameInput,
  PageBarProps,
  BreadcrumbTrailInput,
  MobileBackTargetInput,
} from './PAGE_BAR';

/* ── 6. Help Glossary Registry & Search Helpers (File 34/37) ─────────────── */

export {
  GLOSSARY_TERMS,
  PAGE_EXPLANATIONS,
  normalizeLookupKey,
  pageTerm,
  searchGlossaryTerms,
  tokenizeHighlightSpans,
  mergePageTerms,
  resolveExplanationMeta,
  getPageExplanation,
  listPageExplanationKeys,
  getAllGlossaryTerms,
} from './PAGE_INFO_CONTENT';

export type {
  PageTone,
  GlossaryCategory,
  GlossaryRecord,
  GlossaryTermId,
  PageTerm,
  PageTermOptions,
  PageLegendChip,
  PageAction,
  PageExplanation,
  PageExplanationKey,
  HighlightSpan,
  PageExplanationMeta,
} from './PAGE_INFO_CONTENT';

/* ── 7. Portalled Page Info Dialog & Trigger (File 35/37) ────────────────── */

export {
  PAGE_INFO_SECTIONS,
  PHONE_VISIBLE_TERMS,
  SHEET_DISMISS_DISTANCE_PX,
  SHEET_DISMISS_VELOCITY_PX_MS,
  buildDialogSections,
  computeBodyScrollEdges,
  computeSheetSwipeOutcome,
  formatSearchResultSummary,
  PageInfoDialog,
  PageInfo,
} from './PAGE_INFO_DIALOG';

export type {
  PageInfoSection,
  BodyScrollEdges,
  BodyScrollInput,
  SheetSwipeInput,
  SheetSwipeOutcome,
  PageInfoDialogProps,
  PageInfoProps,
} from './PAGE_INFO_DIALOG';
