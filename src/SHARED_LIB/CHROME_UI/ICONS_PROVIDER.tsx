// src/SHARED_LIB/CHROME_UI/ICONS_PROVIDER.tsx
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/CHROME_UI/ICONS_PROVIDER.tsx — STEP 02 (FILE 24/37)
 * CENTRAL UI ICON PROVIDER & OPTICAL-WEIGHT GLYPH REGISTRY
 * ============================================================================
 *
 * Single Responsibility:
 *   Provides app-wide Phosphor `IconContext` defaults, pure optical size and
 *   weight resolvers, an accessible React 19 ref-forwarding glyph factory
 *   (`createUiGlyph`), 30 tree-shaken named UI icons, and a frozen typed
 *   dynamic registry (`UI_ICON_REGISTRY` + `<UiIcon />`):
 *     - Named-only `@phosphor-icons/react` imports (zero `export *` bloat).
 *     - React 19 native `ref?: Ref<SVGSVGElement>` prop forwarding with
 *       `React.memo` (zero legacy `forwardRef` wrapper overhead).
 *     - W3C SVG-AAM strict accessibility: decorative icons emit
 *       `aria-hidden="true"` + `focusable="false"`; informative icons emit
 *       `role="img"` + `aria-label` only (never duplicating `<title>` via
 *       `alt`, and honoring explicit `aria-hidden={true}`).
 *     - Tokenized optical size ladder (`xs: 12`, `sm: 14`, `md: 16`,
 *       `lg: 20`, `xl: 24`) with automatic optical `'bold'` stepping below
 *       `16px` for crisp 1080p/HiDPI legibility.
 *     - Non-destructive `flexShrink: 0` style merge to prevent flex-header
 *       SVG distortion, and strict `color="currentColor"` token inheritance.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `react` (`memo`, `useMemo`, `type CSSProperties`,
 *              `type NamedExoticComponent`, `type ReactNode`, `type Ref`) and
 *              named glyphs from `@phosphor-icons/react`.
 *   - Exports: Constants (`UI_ICON_SIZES`, `OPTICAL_BOLD_BELOW_PX`,
 *              `DEFAULT_ICON_SIZE_PX`, `UI_ICON_REGISTRY`), types
 *              (`UiIconSizeToken`, `UiIconSize`, `UiIconProps`,
 *              `UiIconProviderProps`, `UiIconName`, `UiIconComponentProps`),
 *              pure helpers (`resolveIconSize`, `resolveOpticalWeight`),
 *              factory (`createUiGlyph`), provider (`UiIconProvider`),
 *              dynamic renderer (`UiIcon`), and 30 named tree-shaken icons.
 *   - State:   Zero module-level mutable state; strictly frozen registries
 *              and memoized context values.
 *
 * Connected Modules:
 *   - Imports: `react`, `@phosphor-icons/react`.
 *   - Used by: `CHROME_UI/` (`BUTTON_UI`, `THEME_TOGGLE_UI`, `PAGE_BAR`,
 *              `PAGE_INFO_DIALOG`, `CHROME_UI/index.ts`), `SHARED_LIB/index.ts`,
 *              and all downstream UI tabs (`HEADER_SHELL/`, `PROFILE_PAGE/`,
 *              `AI_AGENTS/`, `INTRADAY_BOOSTER/`, `STOCKS_TAB/`, `CHART_PAGE/`).
 * ============================================================================
 */

import React, {
  memo,
  useMemo,
  type CSSProperties,
  type NamedExoticComponent,
  type ReactNode,
  type Ref,
} from 'react';
import {
  ArrowCounterClockwiseIcon,
  ArrowsClockwiseIcon,
  ArrowUpRightIcon,
  CaretDownIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CaretUpIcon,
  ChartBarIcon as PhosphorChartBarIcon,
  CheckIcon,
  CopyIcon as PhosphorCopyIcon,
  CrosshairSimpleIcon,
  EqualsIcon,
  EyeIcon as PhosphorEyeIcon,
  EyeSlashIcon,
  FunnelIcon,
  GearSixIcon,
  IconContext,
  InfoIcon as PhosphorInfoIcon,
  ListIcon,
  MagnifyingGlassIcon,
  MinusCircleIcon,
  MinusIcon,
  MoonIcon as PhosphorMoonIcon,
  PlusCircleIcon,
  SlidersHorizontalIcon,
  SunIcon as PhosphorSunIcon,
  TrendDownIcon as PhosphorTrendDownIcon,
  TrendUpIcon as PhosphorTrendUpIcon,
  WarningIcon,
  WavesIcon as PhosphorWavesIcon,
  XIcon,
  type Icon as PhosphorGlyph,
  type IconProps as PhosphorIconProps,
  type IconWeight,
} from '@phosphor-icons/react';

/** Below 16px, Phosphor glyphs automatically step to bold cut for crisp legibility. */
export const OPTICAL_BOLD_BELOW_PX = 16;

/** Default icon size in pixels when `size` is omitted or invalid. */
export const DEFAULT_ICON_SIZE_PX = 20;

/** Canonical optical size ladder aligned with Stock Pulse typography & button scale. */
export const UI_ICON_SIZES = Object.freeze({
  xs: 12,
  sm: 14,
  md: 16,
  lg: 20,
  xl: 24,
} as const);

export type UiIconSizeToken = keyof typeof UI_ICON_SIZES;
export type UiIconSize = UiIconSizeToken | number;

export type UiIconProps = Omit<
  PhosphorIconProps,
  'size' | 'color' | 'alt' | 'ref'
> & {
  /** Pixel number or optical size token (`'xs' | 'sm' | 'md' | 'lg' | 'xl'`). Default: `20`. */
  readonly size?: UiIconSize;
  /** Accessible name when the icon stands alone without adjacent label text. */
  readonly title?: string;
  /** React 19 native SVG ref forwarded directly to the underlying `<svg>`. */
  readonly ref?: Ref<SVGSVGElement>;
};

export interface UiIconProviderProps {
  readonly children: ReactNode;
  /** Optional context-level overrides for nested dense toolbars. */
  readonly defaults?: Readonly<
    Partial<Pick<PhosphorIconProps, 'weight' | 'size' | 'mirrored'>>
  >;
}

const BASE_ICON_CONTEXT: Readonly<PhosphorIconProps> = Object.freeze({
  color: 'currentColor',
  weight: 'regular',
  'aria-hidden': true,
  focusable: 'false',
});

const FLEX_SHRINK_GUARD_STYLE: Readonly<CSSProperties> = Object.freeze({
  flexShrink: 0,
});

/**
 * Pure resolver converting a tokenized or numeric size into a validated
 * positive finite pixel value.
 */
export function resolveIconSize(size?: UiIconSize): number {
  if (typeof size === 'string') {
    const tokenPx = UI_ICON_SIZES[size];
    return tokenPx ?? DEFAULT_ICON_SIZE_PX;
  }
  if (typeof size === 'number' && Number.isFinite(size) && size > 0) {
    return size;
  }
  return DEFAULT_ICON_SIZE_PX;
}

/**
 * Pure optical weight resolver: respects an explicit `weight` prop, otherwise
 * steps to `'bold'` below `16px` and `'regular'` at `16px` and above.
 */
export function resolveOpticalWeight(
  sizePx: number,
  explicitWeight?: IconWeight
): IconWeight {
  if (explicitWeight) return explicitWeight;
  return sizePx < OPTICAL_BOLD_BELOW_PX ? 'bold' : 'regular';
}

/**
 * Root-level (or nested toolbar) provider supplying consistent Phosphor
 * defaults with stable memoized context identity across live-tick renders.
 */
export const UiIconProvider: NamedExoticComponent<UiIconProviderProps> = memo(
  function UiIconProvider({ children, defaults }: UiIconProviderProps) {
    const weight = defaults?.weight;
    const size = defaults?.size;
    const mirrored = defaults?.mirrored;

    const contextValue = useMemo<PhosphorIconProps>(() => {
      if (weight === undefined && size === undefined && mirrored === undefined) {
        return BASE_ICON_CONTEXT;
      }
      return Object.freeze({
        ...BASE_ICON_CONTEXT,
        ...(weight !== undefined ? { weight } : {}),
        ...(size !== undefined ? { size } : {}),
        ...(mirrored !== undefined ? { mirrored } : {}),
      });
    }, [weight, size, mirrored]);

    return (
      <IconContext.Provider value={contextValue}>
        {children}
      </IconContext.Provider>
    );
  }
);

UiIconProvider.displayName = 'UiIconProvider';
/**
 * Wraps a Phosphor icon glyph with:
 * - React 19 native `ref` forwarding & `React.memo`
 * - Optical weight stepping (`< 16px` -> `'bold'`) & size token resolution
 * - W3C SVG-AAM strict ARIA (decorative vs. informative, zero double-read)
 * - Non-destructive `flexShrink: 0` & `color="currentColor"` enforcement
 */
export function createUiGlyph(
  Glyph: PhosphorGlyph,
  displayName: string
): NamedExoticComponent<UiIconProps> {
  const UiGlyph = memo(function UiGlyph({
    size = DEFAULT_ICON_SIZE_PX,
    weight,
    title,
    className,
    style,
    ref,
    'aria-hidden': ariaHiddenProp,
    'aria-label': ariaLabelProp,
    'aria-labelledby': ariaLabelledByProp,
    role: roleProp,
    ...rest
  }: UiIconProps) {
    const safeSize = resolveIconSize(size);
    const resolvedWeight = resolveOpticalWeight(safeSize, weight);

    const explicitlyHidden =
      ariaHiddenProp === true || ariaHiddenProp === 'true';
    const trimmedTitle =
      typeof title === 'string' ? title.trim() : '';
    const trimmedAriaLabel =
      typeof ariaLabelProp === 'string' ? ariaLabelProp.trim() : '';

    const resolvedAriaLabel = explicitlyHidden
      ? undefined
      : trimmedAriaLabel || trimmedTitle || undefined;

    const isInformative =
      !explicitlyHidden &&
      Boolean(
        resolvedAriaLabel ||
          ariaLabelledByProp ||
          ariaHiddenProp === false ||
          ariaHiddenProp === 'false'
      );

    const mergedStyle: CSSProperties = style
      ? style.flexShrink !== undefined
        ? style
        : { ...FLEX_SHRINK_GUARD_STYLE, ...style }
      : FLEX_SHRINK_GUARD_STYLE;

    return (
      <Glyph
        {...rest}
        ref={ref}
        className={className ? `ui-icon ${className}` : 'ui-icon'}
        style={mergedStyle}
        size={safeSize}
        color="currentColor"
        weight={resolvedWeight}
        focusable="false"
        role={isInformative ? (roleProp ?? 'img') : undefined}
        aria-hidden={isInformative ? undefined : true}
        aria-label={resolvedAriaLabel}
        aria-labelledby={isInformative ? ariaLabelledByProp : undefined}
      />
    );
  });

  UiGlyph.displayName = displayName;
  return UiGlyph;
}

/* ── 19 Preserved Legacy Chrome & Analytical Glyphs ───────────────────────── */
export const GammaIcon = createUiGlyph(CrosshairSimpleIcon, 'GammaIcon');
export const ChevronDownIcon = createUiGlyph(CaretDownIcon, 'ChevronDownIcon');
export const ChevronUpIcon = createUiGlyph(CaretUpIcon, 'ChevronUpIcon');
export const ChevronLeftIcon = createUiGlyph(CaretLeftIcon, 'ChevronLeftIcon');
export const ChevronRightIcon = createUiGlyph(CaretRightIcon, 'ChevronRightIcon');
export const SearchIcon = createUiGlyph(MagnifyingGlassIcon, 'SearchIcon');
export const DragHandleIcon = createUiGlyph(EqualsIcon, 'DragHandleIcon');
export const AddCircleIcon = createUiGlyph(PlusCircleIcon, 'AddCircleIcon');
export const RemoveCircleIcon = createUiGlyph(MinusCircleIcon, 'RemoveCircleIcon');
export const ResetIcon = createUiGlyph(ArrowCounterClockwiseIcon, 'ResetIcon');
export const CloseIcon = createUiGlyph(XIcon, 'CloseIcon');
export const GearIcon = createUiGlyph(GearSixIcon, 'GearIcon');
export const AlertTriangleIcon = createUiGlyph(WarningIcon, 'AlertTriangleIcon');
export const WavesIcon = createUiGlyph(PhosphorWavesIcon, 'WavesIcon');
export const ChartBarIcon = createUiGlyph(PhosphorChartBarIcon, 'ChartBarIcon');
export const InfoCircleIcon = createUiGlyph(PhosphorInfoIcon, 'InfoCircleIcon');
export const ExternalLinkIcon = createUiGlyph(ArrowUpRightIcon, 'ExternalLinkIcon');
export const CheckMarkIcon = createUiGlyph(CheckIcon, 'CheckMarkIcon');
export const MinusMarkIcon = createUiGlyph(MinusIcon, 'MinusMarkIcon');

/* ── 11 Core Chrome, Theme & Terminal Glyphs ──────────────────────────────── */
export const SunIcon = createUiGlyph(PhosphorSunIcon, 'SunIcon');
export const MoonIcon = createUiGlyph(PhosphorMoonIcon, 'MoonIcon');
export const RefreshIcon = createUiGlyph(ArrowsClockwiseIcon, 'RefreshIcon');
export const FilterIcon = createUiGlyph(FunnelIcon, 'FilterIcon');
export const SlidersIcon = createUiGlyph(SlidersHorizontalIcon, 'SlidersIcon');
export const TrendUpIcon = createUiGlyph(PhosphorTrendUpIcon, 'TrendUpIcon');
export const TrendDownIcon = createUiGlyph(PhosphorTrendDownIcon, 'TrendDownIcon');
export const EyeIcon = createUiGlyph(PhosphorEyeIcon, 'EyeIcon');
export const EyeOffIcon = createUiGlyph(EyeSlashIcon, 'EyeOffIcon');
export const CopyIcon = createUiGlyph(PhosphorCopyIcon, 'CopyIcon');
export const MenuIcon = createUiGlyph(ListIcon, 'MenuIcon');

/** Frozen typed registry for config-driven toolbars, menus, and help dialogs. */
export const UI_ICON_REGISTRY = Object.freeze({
  gamma: GammaIcon,
  chevronDown: ChevronDownIcon,
  chevronUp: ChevronUpIcon,
  chevronLeft: ChevronLeftIcon,
  chevronRight: ChevronRightIcon,
  search: SearchIcon,
  dragHandle: DragHandleIcon,
  addCircle: AddCircleIcon,
  removeCircle: RemoveCircleIcon,
  reset: ResetIcon,
  close: CloseIcon,
  gear: GearIcon,
  alertTriangle: AlertTriangleIcon,
  waves: WavesIcon,
  chartBar: ChartBarIcon,
  infoCircle: InfoCircleIcon,
  externalLink: ExternalLinkIcon,
  checkMark: CheckMarkIcon,
  minusMark: MinusMarkIcon,
  sun: SunIcon,
  moon: MoonIcon,
  refresh: RefreshIcon,
  filter: FilterIcon,
  sliders: SlidersIcon,
  trendUp: TrendUpIcon,
  trendDown: TrendDownIcon,
  eye: EyeIcon,
  eyeOff: EyeOffIcon,
  copy: CopyIcon,
  menu: MenuIcon,
} as const);

export type UiIconName = keyof typeof UI_ICON_REGISTRY;

export interface UiIconComponentProps extends UiIconProps {
  /** Typed registry key from `UI_ICON_REGISTRY`. */
  readonly name: UiIconName;
}

/**
 * Config-driven dynamic icon renderer backed by `UI_ICON_REGISTRY`.
 */
export const UiIcon: NamedExoticComponent<UiIconComponentProps> = memo(
  function UiIcon({ name, ...props }: UiIconComponentProps) {
    const GlyphComponent = UI_ICON_REGISTRY[name];
    return <GlyphComponent {...props} />;
  }
);

UiIcon.displayName = 'UiIcon';
