// src/SHARED_LIB/CHROME_UI/ICONS_PROVIDER.tsx

import React, { type ReactNode } from 'react';
import {
  ArrowCounterClockwiseIcon,
  ArrowUpRightIcon,
  CaretDownIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CaretUpIcon,
  ChartBarIcon as PhosphorChartBarIcon,
  CheckIcon,
  CrosshairSimpleIcon,
  EqualsIcon,
  GearSixIcon,
  IconContext,
  InfoIcon as PhosphorInfoIcon,
  MagnifyingGlassIcon,
  MinusCircleIcon,
  MinusIcon,
  PlusCircleIcon,
  WarningIcon,
  WavesIcon as PhosphorWavesIcon,
  XIcon,
  type Icon as PhosphorGlyph,
  type IconProps as PhosphorIconProps,
} from '@phosphor-icons/react';

/**
 * ============================================================================
 * CENTRAL UI ICON PROVIDER & OPTICAL-WEIGHT GLYPH REGISTRY
 * Single Responsibility: App-wide Phosphor IconContext defaults + tree-shaken,
 * memoized, accessible named UI icons with automatic optical bolding (< 16px).
 * Zero `export *` barrel bloat, Zero hardcoded color literals.
 * ============================================================================
 */

export type UiIconProps = Omit<
  PhosphorIconProps,
  'size' | 'color' | 'alt' | 'mirrored'
> & {
  readonly size?: number;
  /** Accessible name when the icon stands alone without adjacent label text. */
  readonly title?: string;
};

/** Below 16px, Phosphor glyphs automatically step to bold cut for crisp legibility. */
const OPTICAL_BOLD_BELOW_PX = 16;
const DEFAULT_ICON_SIZE_PX = 20;

const UI_ICON_DEFAULTS: Readonly<PhosphorIconProps> = Object.freeze({
  color: 'currentColor',
  weight: 'regular',
  'aria-hidden': true,
  focusable: 'false',
});

/**
 * Root-level provider supplying consistent Phosphor defaults without re-creating
 * context object identities across renders.
 */
export const UiIconProvider: React.FC<{ readonly children: ReactNode }> =
  React.memo(function UiIconProvider({ children }) {
    return (
      <IconContext.Provider value={UI_ICON_DEFAULTS}>
        {children}
      </IconContext.Provider>
    );
  });

UiIconProvider.displayName = 'UiIconProvider';

/**
 * Wraps a Phosphor icon glyph with consistent `currentColor`, optical weight
 * stepping (<16px bold), size validation, and accessible ARIA labelling.
 */
export function createUiGlyph(
  Glyph: PhosphorGlyph,
  displayName: string
): React.NamedExoticComponent<UiIconProps> {
  const UiGlyph = React.memo(function UiGlyph({
    size = DEFAULT_ICON_SIZE_PX,
    weight,
    title,
    className,
    ...rest
  }: UiIconProps) {
    const safeSize =
      typeof size === 'number' && Number.isFinite(size) && size > 0
        ? size
        : DEFAULT_ICON_SIZE_PX;

    const ariaLabel = title || rest['aria-label'];
    const labelled = Boolean(
      ariaLabel || rest['aria-labelledby'] || rest['aria-hidden'] === false
    );
    const resolvedWeight =
      weight ?? (safeSize < OPTICAL_BOLD_BELOW_PX ? 'bold' : 'regular');

    return (
      <Glyph
        {...rest}
        className={className ? `ui-icon ${className}` : 'ui-icon'}
        size={safeSize}
        color="currentColor"
        weight={resolvedWeight}
        focusable="false"
        role={labelled ? 'img' : undefined}
        aria-hidden={labelled ? undefined : true}
        aria-label={ariaLabel}
        alt={title}
      />
    );
  });

  UiGlyph.displayName = displayName;
  return UiGlyph;
}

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