// src/SHARED_LIB/CHROME_UI/CAPSULE_SEGMENTED.tsx
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/CHROME_UI/CAPSULE_SEGMENTED.tsx — STEP 02 (FILE 28/37)
 * INSTITUTIONAL CAPSULE SEGMENTED CONTROL (RADIO / TABLIST / TOGGLE RAIL)
 * ============================================================================
 *
 * Single Responsibility:
 *   Provides a generic, accessible React 19 `CapsuleSegmented` control with:
 *     - Controlled (`value`) and uncontrolled (`defaultValue`) state parity,
 *       plus `readOnly`, `disabled`, `disabledFocusable`, and native HTML form
 *       participation via hidden `<input name={name}>`.
 *     - Synchronous isomorphic layout measurement + dual-target `ResizeObserver`
 *       (track + active segment) + `document.fonts.ready` re-sync writing
 *       `--seg-thumb-x/y/w/h` directly via rAF-coalesced DOM updates (zero
 *       React re-renders on resize) and first-paint anti-flash `data-ready`
 *       gating.
 *     - Multi-role W3C ARIA mapping (`radiogroup` / `tablist` / `group`) with
 *       composite roving `tabIndex`, orientation- and RTL-aware arrow keys,
 *       `Home`/`End`, automatic focus recovery, `automatic`/`manual` activation
 *       modes, and 500ms buffered keyboard type-ahead.
 *     - Pointer-drag scrubbing gesture (`pointerdown`/`pointermove`/`pointerup`)
 *       with a 4px dead-zone threshold and live hit-testing across options.
 *     - rAF-throttled scrollable overflow edge detection (`data-overflow-start`
 *       / `data-overflow-end`) and reduced-motion-safe active item auto-scroll.
 *     - Zero-jitter bold ghost text wiring (`data-label`) and per-option
 *       dynamic semantic intent overrides (`neutral` / `accent` / `positive` /
 *       `critical`).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `react`, `composeButtonRefs` from `./BUTTON_UI` (File 26/37),
 *              and `./CAPSULE_SEGMENTED.css` (File 27/37).
 *   - Exports: Constants (`CAPSULE_SEGMENTED_SIZE_CLASS_MAP`,
 *              `CAPSULE_SEGMENTED_INTENTS`), types (`CapsuleSegmentedSize`,
 *              `CapsuleSegmentedIntent`, `CapsuleSegmentedOrientation`,
 *              `CapsuleSegmentedRole`, `CapsuleSegmentedActivationMode`,
 *              `CapsuleThumbMetrics`, `CapsuleOverflowEdges`,
 *              `CapsuleOptionRoleProps`, `CapsuleSegmentedClassNameInput`,
 *              `CapsuleSegmentedOption`, `CapsuleSegmentedProps`), pure
 *              helpers (`extractOptionLabelText`, `resolveNextOptionIndex`,
 *              `computeThumbMetrics`, `computeOverflowEdges`,
 *              `buildSegmentedClassName`, `resolveOptionRoleProps`), and
 *              `CapsuleSegmented` (named + default export).
 *   - State:   Zero module-level mutable state; per-instance DOM refs,
 *              rAF handles, and type-ahead timers are fully cleaned up on
 *              unmount.
 *
 * Connected Modules:
 *   - Imports: `react`, `./BUTTON_UI`, `./CAPSULE_SEGMENTED.css`.
 *   - Used by: `CHROME_UI/` (`PAGE_BAR`, `PAGE_INFO_DIALOG`, `CHROME_UI/index.ts`),
 *              `SHARED_LIB/index.ts`, and all downstream tabs (`HEADER_SHELL/`,
 *              `PROFILE_PAGE/`, `AI_AGENTS/`, `INTRADAY_BOOSTER/`,
 *              `STOCKS_TAB/`, `CHART_PAGE/`).
 * ============================================================================
 */

import React, {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { composeButtonRefs } from './BUTTON_UI';
import './CAPSULE_SEGMENTED.css';

export type CapsuleSegmentedSize = 'L' | 'M' | 'S' | 'XS';

export type CapsuleSegmentedIntent =
  | 'neutral'
  | 'accent'
  | 'positive'
  | 'critical';

export type CapsuleSegmentedOrientation = 'horizontal' | 'vertical';

export type CapsuleSegmentedRole = 'radiogroup' | 'tablist' | 'group';

export type CapsuleSegmentedActivationMode = 'automatic' | 'manual';

/** Frozen mapping from density step to `CAPSULE_SEGMENTED.css` class. */
export const CAPSULE_SEGMENTED_SIZE_CLASS_MAP: Readonly<
  Record<CapsuleSegmentedSize, string>
> = Object.freeze({
  L: 'ui-seg-l',
  M: 'ui-seg-m',
  S: 'ui-seg-s',
  XS: 'ui-seg-xs',
});

/** Frozen tuple of supported semantic thumb intents. */
export const CAPSULE_SEGMENTED_INTENTS: readonly CapsuleSegmentedIntent[] =
  Object.freeze(['neutral', 'accent', 'positive', 'critical'] as const);

export interface CapsuleSegmentedOption<T extends string = string> {
  /** Unique string value for this segment option. */
  readonly value: T;
  /** Visible option label (text or rich ReactNode). */
  readonly label: ReactNode;
  /** Explicit plain text for zero-jitter bold width reservation & type-ahead. */
  readonly labelText?: string;
  /** Optional decorative leading icon slot. */
  readonly icon?: ReactNode;
  /** Optional compact counter/tag badge rendered after the label. */
  readonly badge?: ReactNode;
  /** Disables selection for this option. */
  readonly disabled?: boolean;
  /** Native tooltip title text. */
  readonly title?: string;
  /** Explicit accessible name override for screen readers. */
  readonly ariaLabel?: string;
  /** Associated tabpanel DOM id when `role="tablist"`. */
  readonly controlsId?: string;
  /** Optional dynamic thumb intent override when this option is active. */
  readonly intent?: CapsuleSegmentedIntent;
}

export interface CapsuleSegmentedProps<T extends string = string> {
  /** Ordered list of selectable segment options. */
  readonly options: readonly CapsuleSegmentedOption<T>[];
  /** Controlled active option value. */
  readonly value?: T;
  /** Initial active option value for uncontrolled usage. */
  readonly defaultValue?: T;
  /** Fired whenever a new enabled option is committed. */
  readonly onChange?: (value: T) => void;
  /** Density ladder step (`L` 44px, `M` 36px, `S` 30px, `XS` 26px). Default: `'M'`. */
  readonly size?: CapsuleSegmentedSize;
  /** Default semantic thumb intent. Default: `'neutral'`. */
  readonly intent?: CapsuleSegmentedIntent;
  /** Layout axis (`'horizontal'` or `'vertical'`). Default: `'horizontal'`. */
  readonly orientation?: CapsuleSegmentedOrientation;
  /** Composite W3C ARIA role pattern. Default: `'radiogroup'`. */
  readonly role?: CapsuleSegmentedRole;
  /** Whether arrow keys commit immediately (`'automatic'`) or require Enter/Space (`'manual'`). */
  readonly activationMode?: CapsuleSegmentedActivationMode;
  /** Stretches the track to 100% of its parent width. */
  readonly fullWidth?: boolean;
  /** Enforces equal CSS Grid column/row sizing across all segments. */
  readonly equalWidth?: boolean;
  /** Enables scrollbar-free horizontal overflow rail with dynamic edge-fade masks. */
  readonly scrollable?: boolean;
  /** Renders fading inter-segment hairline dividers. */
  readonly dividers?: boolean;
  /** Wraps the track in a `@container` query host (`.ui-seg-wrap`) for narrow sidebars. */
  readonly containerQuery?: boolean;
  /** Disables the entire segmented control. */
  readonly disabled?: boolean;
  /** Keeps disabled options keyboard-focusable (`aria-disabled="true"`) for tooltips. */
  readonly disabledFocusable?: boolean;
  /** Blocks selection changes without applying disabled dimming. */
  readonly readOnly?: boolean;
  /** Enables pointer/touch scrubbing across segments. Defaults to true on non-scrollable horizontal rails. */
  readonly draggable?: boolean;
  /** Wraps arrow navigation from last option back to first and vice versa. Default: `true`. */
  readonly loop?: boolean;
  /** Enables 500ms buffered keyboard type-ahead search. Default: `true`. */
  readonly typeAhead?: boolean;
  /** Optional form field name; renders a hidden `<input>` synchronized with the active value. */
  readonly name?: string;
  /** Optional root DOM id prefix for deterministic option IDs. */
  readonly id?: string;
  /** Accessible label alias for the segmented control container. */
  readonly ariaLabel?: string;
  /** Accessible labelledby alias for the segmented control container. */
  readonly ariaLabelledBy?: string;
  readonly 'aria-label'?: string;
  readonly 'aria-labelledby'?: string;
  readonly 'aria-describedby'?: string;
  readonly className?: string;
  readonly style?: CSSProperties;
  /** React 19 native ref forwarded directly to the track `<div>` element. */
  readonly ref?: Ref<HTMLDivElement>;
}

export interface CapsuleThumbMetrics {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CapsuleOverflowEdges {
  readonly hasStart: boolean;
  readonly hasEnd: boolean;
}

export interface CapsuleOptionRoleProps {
  readonly role?: 'radio' | 'tab';
  readonly 'aria-checked'?: boolean;
  readonly 'aria-selected'?: boolean;
  readonly 'aria-pressed'?: boolean;
  readonly 'aria-controls'?: string;
  readonly 'aria-disabled'?: true;
}

export interface CapsuleSegmentedClassNameInput {
  readonly size: CapsuleSegmentedSize;
  readonly intent: CapsuleSegmentedIntent;
  readonly orientation: CapsuleSegmentedOrientation;
  readonly fullWidth?: boolean;
  readonly equalWidth?: boolean;
  readonly scrollable?: boolean;
  readonly dividers?: boolean;
  readonly disabled?: boolean;
  readonly className?: string;
}

export interface ThumbMeasurementInput {
  readonly trackRect: Readonly<{
    left: number;
    right: number;
    top: number;
  }>;
  readonly itemRect: Readonly<{
    left: number;
    right: number;
    top: number;
    width: number;
    height: number;
  }>;
  readonly clientLeft: number;
  readonly clientTop: number;
  readonly borderRight: number;
  readonly scrollLeft: number;
  readonly scrollTop: number;
  readonly isRtl: boolean;
}

export interface OverflowEdgesInput {
  readonly scrollLeft: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly isRtl: boolean;
  readonly epsilon?: number;
}

export interface NextOptionDirectionOptions {
  readonly loop?: boolean;
  readonly disabledFocusable?: boolean;
}

const DRAG_DEADZONE_PX = 4;
const TYPEAHEAD_RESET_MS = 500;
const OVERFLOW_EPSILON_PX = 1;

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function roundSubpixel(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function prefersReducedMotion(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function readIsRtl(element: HTMLElement | null): boolean {
  if (!element || typeof window === 'undefined') return false;
  return window.getComputedStyle(element).direction === 'rtl';
}

/**
 * Extracts a deterministic plain-text label for zero-jitter bold width
 * reservation (`data-label`) and keyboard type-ahead matching.
 */
export function extractOptionLabelText<T extends string>(
  option: CapsuleSegmentedOption<T>
): string {
  if (typeof option.labelText === 'string' && option.labelText.trim().length > 0) {
    return option.labelText.trim();
  }
  if (typeof option.label === 'string') {
    return option.label.trim();
  }
  if (typeof option.label === 'number' && Number.isFinite(option.label)) {
    return String(option.label);
  }
  if (typeof option.ariaLabel === 'string' && option.ariaLabel.trim().length > 0) {
    return option.ariaLabel.trim();
  }
  return option.value;
}

/**
 * Pure roving-focus index resolver supporting forward/backward stepping,
 * Home/End jumps, loop wrapping, and disabled-item skipping.
 */
export function resolveNextOptionIndex<T extends string>(
  options: readonly CapsuleSegmentedOption<T>[],
  currentIndex: number,
  direction: 1 | -1 | 'first' | 'last',
  opts?: NextOptionDirectionOptions
): number {
  const len = options.length;
  if (len === 0) return -1;

  const loop = opts?.loop ?? true;
  const disabledFocusable = opts?.disabledFocusable ?? false;
  const isFocusable = (idx: number): boolean =>
    idx >= 0 &&
    idx < len &&
    (disabledFocusable || !options[idx]?.disabled);

  if (direction === 'first') {
    for (let i = 0; i < len; i += 1) {
      if (isFocusable(i)) return i;
    }
    return -1;
  }

  if (direction === 'last') {
    for (let i = len - 1; i >= 0; i -= 1) {
      if (isFocusable(i)) return i;
    }
    return -1;
  }

  const start = currentIndex >= 0 && currentIndex < len ? currentIndex : 0;

  for (let offset = 1; offset <= len; offset += 1) {
    const raw = start + direction * offset;
    if (!loop && (raw < 0 || raw >= len)) {
      return isFocusable(start) ? start : -1;
    }
    const candidate = ((raw % len) + len) % len;
    if (isFocusable(candidate)) return candidate;
  }

  return isFocusable(start) ? start : -1;
}

/**
 * Pure geometry calculator producing exact padding-box-relative thumb
 * coordinates (`x`, `y`, `width`, `height`) for both LTR and RTL tracks.
 */
export function computeThumbMetrics({
  trackRect,
  itemRect,
  clientLeft,
  clientTop,
  borderRight,
  scrollLeft,
  scrollTop,
  isRtl,
}: ThumbMeasurementInput): CapsuleThumbMetrics {
  const rawX = isRtl
    ? itemRect.right - (trackRect.right - borderRight) + scrollLeft
    : itemRect.left - (trackRect.left + clientLeft) + scrollLeft;
  const rawY = itemRect.top - (trackRect.top + clientTop) + scrollTop;

  return {
    x: roundSubpixel(rawX),
    y: roundSubpixel(rawY),
    width: Math.max(0, roundSubpixel(itemRect.width)),
    height: Math.max(0, roundSubpixel(itemRect.height)),
  };
}

/**
 * Pure overflow detector determining whether start/end gradient fade masks
 * should be visible on a horizontally scrollable segment rail.
 */
export function computeOverflowEdges({
  scrollLeft,
  scrollWidth,
  clientWidth,
  isRtl,
  epsilon = OVERFLOW_EPSILON_PX,
}: OverflowEdgesInput): CapsuleOverflowEdges {
  const maxScroll = scrollWidth - clientWidth;
  if (!Number.isFinite(maxScroll) || maxScroll <= epsilon) {
    return { hasStart: false, hasEnd: false };
  }

  const offset = isRtl ? Math.abs(scrollLeft) : scrollLeft;
  return {
    hasStart: offset > epsilon,
    hasEnd: offset < maxScroll - epsilon,
  };
}

/**
 * Pure class-name builder aligned 1:1 with `CAPSULE_SEGMENTED.css` (File 27/37).
 */
export function buildSegmentedClassName({
  size,
  intent,
  orientation,
  fullWidth = false,
  equalWidth = false,
  scrollable = false,
  dividers = false,
  disabled = false,
  className,
}: CapsuleSegmentedClassNameInput): string {
  const classes: string[] = [
    'ui-seg',
    CAPSULE_SEGMENTED_SIZE_CLASS_MAP[size] ?? CAPSULE_SEGMENTED_SIZE_CLASS_MAP.M,
    `ui-seg-intent-${intent}`,
  ];

  if (orientation === 'vertical') classes.push('is-vertical');
  if (fullWidth) classes.push('is-full');
  if (equalWidth) classes.push('is-equal');
  if (scrollable) classes.push('is-scrollable');
  if (dividers) classes.push('is-dividers');
  if (disabled) classes.push('is-disabled');

  const trimmed = typeof className === 'string' ? className.trim() : '';
  if (trimmed.length > 0) {
    classes.push(trimmed);
  }

  return classes.join(' ');
}

/**
 * Pure W3C ARIA attribute mapper unifying `radiogroup`, `tablist`, and `group`
 * roles onto each segment option button.
 */
export function resolveOptionRoleProps(
  groupRole: CapsuleSegmentedRole,
  isActive: boolean,
  isAriaDisabled: boolean,
  controlsId?: string
): CapsuleOptionRoleProps {
  if (groupRole === 'tablist') {
    return {
      role: 'tab',
      'aria-selected': isActive,
      ...(controlsId ? { 'aria-controls': controlsId } : {}),
      ...(isAriaDisabled ? { 'aria-disabled': true } : {}),
    };
  }

  if (groupRole === 'group') {
    return {
      'aria-pressed': isActive,
      ...(isAriaDisabled ? { 'aria-disabled': true } : {}),
    };
  }

  return {
    role: 'radio',
    'aria-checked': isActive,
    ...(isAriaDisabled ? { 'aria-disabled': true } : {}),
  };
}
interface SegmentButtonProps {
  readonly index: number;
  readonly optionId: string;
  readonly label: ReactNode;
  readonly plainLabel: string;
  readonly icon?: ReactNode;
  readonly badge?: ReactNode;
  readonly title?: string;
  readonly ariaLabel?: string;
  readonly controlsId?: string;
  readonly groupRole: CapsuleSegmentedRole;
  readonly isActive: boolean;
  readonly isDisabled: boolean;
  readonly disabledFocusable: boolean;
  readonly tabIndex: 0 | -1;
  readonly registerNode: (index: number, node: HTMLButtonElement | null) => void;
  readonly onSelectIndex: (index: number) => void;
  readonly onFocusIndex: (index: number) => void;
}

const SegmentButton = memo(function SegmentButton({
  index,
  optionId,
  label,
  plainLabel,
  icon,
  badge,
  title,
  ariaLabel,
  controlsId,
  groupRole,
  isActive,
  isDisabled,
  disabledFocusable,
  tabIndex,
  registerNode,
  onSelectIndex,
  onFocusIndex,
}: SegmentButtonProps) {
  const nativeDisabled = isDisabled && !disabledFocusable;
  const ariaDisabled = isDisabled && disabledFocusable;

  const roleProps = resolveOptionRoleProps(
    groupRole,
    isActive,
    ariaDisabled,
    controlsId
  );

  const handleRef = useCallback(
    (node: HTMLButtonElement | null) => {
      registerNode(index, node);
    },
    [index, registerNode]
  );

  const handleClick = useCallback(() => {
    onSelectIndex(index);
  }, [index, onSelectIndex]);

  const handleFocus = useCallback(() => {
    onFocusIndex(index);
  }, [index, onFocusIndex]);

  return (
    <button
      ref={handleRef}
      id={optionId}
      type="button"
      className={isActive ? 'ui-seg-item is-active' : 'ui-seg-item'}
      tabIndex={tabIndex}
      disabled={nativeDisabled}
      title={title}
      aria-label={ariaLabel}
      data-state={isActive ? 'active' : 'inactive'}
      data-disabled={isDisabled ? '' : undefined}
      onClick={handleClick}
      onFocus={handleFocus}
      {...roleProps}
    >
      {icon !== undefined && icon !== null ? (
        <span className="ui-seg-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span className="ui-seg-label" data-label={plainLabel}>
        {label}
      </span>
      {badge !== undefined && badge !== null ? (
        <span className="ui-seg-badge">{badge}</span>
      ) : null}
    </button>
  );
});

SegmentButton.displayName = 'SegmentButton';

interface DragSession {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  didDrag: boolean;
  candidateIndex: number;
}

/**
 * Generic institutional capsule segmented control with GPU sliding thumb,
 * roving focus, RTL keyboard & type-ahead navigation, pointer scrubbing,
 * dynamic scroll-edge fade masks, and per-option semantic intents.
 */
export function CapsuleSegmented<T extends string = string>({
  options,
  value,
  defaultValue,
  onChange,
  size = 'M',
  intent = 'neutral',
  orientation = 'horizontal',
  role = 'radiogroup',
  activationMode = 'automatic',
  fullWidth = false,
  equalWidth = false,
  scrollable = false,
  dividers = false,
  containerQuery = false,
  disabled = false,
  disabledFocusable = false,
  readOnly = false,
  draggable,
  loop = true,
  typeAhead = true,
  name,
  id: idProp,
  ariaLabel,
  ariaLabelledBy,
  'aria-label': ariaLabelAttr,
  'aria-labelledby': ariaLabelledByAttr,
  'aria-describedby': ariaDescribedByAttr,
  className,
  style,
  ref,
}: CapsuleSegmentedProps<T>): ReactElement {
  const generatedId = useId();
  const baseId = idProp ?? generatedId;

  const isControlled = value !== undefined;

  const [internalValue, setInternalValue] = useState<T | undefined>(() => {
    if (defaultValue !== undefined) return defaultValue;
    const firstEnabled = options.find((opt) => !opt.disabled);
    return firstEnabled?.value ?? options[0]?.value;
  });

  const activeValue: T | undefined = isControlled ? value : internalValue;

  const activeIndex = useMemo(() => {
    if (activeValue === undefined) return -1;
    return options.findIndex((opt) => opt.value === activeValue);
  }, [options, activeValue]);

  const firstFocusableIndex = useMemo(
    () =>
      resolveNextOptionIndex(options, -1, 'first', {
        loop,
        disabledFocusable,
      }),
    [options, loop, disabledFocusable]
  );

  const [focusedIndex, setFocusedIndex] = useState<number>(() =>
    activeIndex >= 0 ? activeIndex : firstFocusableIndex
  );

  // Recover roving focus cleanly if options mutate or the focused item becomes unavailable.
  const effectiveFocusedIndex = useMemo(() => {
    const focusedOption = options[focusedIndex];
    if (
      focusedOption &&
      !disabled &&
      (disabledFocusable || !focusedOption.disabled)
    ) {
      return focusedIndex;
    }
    const activeOption = options[activeIndex];
    if (
      activeOption &&
      !disabled &&
      (disabledFocusable || !activeOption.disabled)
    ) {
      return activeIndex;
    }
    return firstFocusableIndex;
  }, [
    options,
    focusedIndex,
    activeIndex,
    disabled,
    disabledFocusable,
    firstFocusableIndex,
  ]);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const itemNodesRef = useRef<Map<number, HTMLButtonElement>>(new Map());
  const measureRafRef = useRef<number | null>(null);
  const readyRafRef = useRef<number | null>(null);
  const overflowRafRef = useRef<number | null>(null);
  const clickSuppressRafRef = useRef<number | null>(null);
  const typeAheadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typeAheadBufferRef = useRef<string>('');
  const dragSessionRef = useRef<DragSession | null>(null);
  const suppressNextClickRef = useRef<boolean>(false);
  const hasMountedScrollRef = useRef<boolean>(false);
  const isThumbReadyRef = useRef<boolean>(false);

  const mergedTrackRef = useMemo(
    () => composeButtonRefs<HTMLDivElement>(trackRef, ref),
    [ref]
  );

  const registerItemNode = useCallback(
    (index: number, node: HTMLButtonElement | null) => {
      const map = itemNodesRef.current;
      if (node) {
        map.set(index, node);
      } else {
        map.delete(index);
      }
    },
    []
  );

  // Prune stale index entries whenever option list shrinks.
  useEffect(() => {
    const map = itemNodesRef.current;
    for (const key of map.keys()) {
      if (key >= options.length) {
        map.delete(key);
      }
    }
  }, [options.length]);

  // Cancel any pending rAFs or timers on unmount.
  useEffect(() => {
    return () => {
      if (measureRafRef.current !== null) {
        cancelAnimationFrame(measureRafRef.current);
      }
      if (readyRafRef.current !== null) {
        cancelAnimationFrame(readyRafRef.current);
      }
      if (overflowRafRef.current !== null) {
        cancelAnimationFrame(overflowRafRef.current);
      }
      if (clickSuppressRafRef.current !== null) {
        cancelAnimationFrame(clickSuppressRafRef.current);
      }
      if (typeAheadTimerRef.current !== null) {
        clearTimeout(typeAheadTimerRef.current);
      }
    };
  }, []);

  const plainLabels = useMemo(
    () => options.map((opt) => extractOptionLabelText(opt)),
    [options]
  );

  const applyThumbForIndex = useCallback((targetIndex: number): boolean => {
    const trackEl = trackRef.current;
    if (!trackEl) return false;

    const itemEl =
      targetIndex >= 0 ? itemNodesRef.current.get(targetIndex) : undefined;

    if (!itemEl) {
      trackEl.removeAttribute('data-ready');
      isThumbReadyRef.current = false;
      return false;
    }

    const trackRect = trackEl.getBoundingClientRect();
    const itemRect = itemEl.getBoundingClientRect();
    if (itemRect.width <= 0 || itemRect.height <= 0) {
      return false;
    }

    const isRtl = readIsRtl(trackEl);
    const computed = window.getComputedStyle(trackEl);
    const borderRight = Number.parseFloat(computed.borderRightWidth) || 0;

    const metrics = computeThumbMetrics({
      trackRect,
      itemRect,
      clientLeft: trackEl.clientLeft,
      clientTop: trackEl.clientTop,
      borderRight,
      scrollLeft: trackEl.scrollLeft,
      scrollTop: trackEl.scrollTop,
      isRtl,
    });

    trackEl.style.setProperty('--seg-thumb-x', `${metrics.x}px`);
    trackEl.style.setProperty('--seg-thumb-y', `${metrics.y}px`);
    trackEl.style.setProperty('--seg-thumb-w', `${metrics.width}px`);
    trackEl.style.setProperty('--seg-thumb-h', `${metrics.height}px`);
    return true;
  }, []);

  const scheduleThumbSync = useCallback(
    (targetIndex: number) => {
      if (measureRafRef.current !== null) {
        cancelAnimationFrame(measureRafRef.current);
      }
      measureRafRef.current = requestAnimationFrame(() => {
        measureRafRef.current = null;
        applyThumbForIndex(targetIndex);
      });
    },
    [applyThumbForIndex]
  );

  // Synchronous pre-paint thumb measurement + ResizeObserver + document.fonts.ready.
  useIsomorphicLayoutEffect(() => {
    const measured = applyThumbForIndex(activeIndex);
    const trackEl = trackRef.current;

    if (measured && trackEl && !isThumbReadyRef.current) {
      if (readyRafRef.current !== null) {
        cancelAnimationFrame(readyRafRef.current);
      }
      readyRafRef.current = requestAnimationFrame(() => {
        readyRafRef.current = null;
        if (trackRef.current && activeIndex >= 0) {
          trackRef.current.setAttribute('data-ready', 'true');
          isThumbReadyRef.current = true;
        }
      });
    }

    if (!trackEl) return;

    const activeItemEl =
      activeIndex >= 0 ? itemNodesRef.current.get(activeIndex) : undefined;

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        if (dragSessionRef.current?.didDrag) return;
        scheduleThumbSync(activeIndex);
      });
      observer.observe(trackEl);
      if (activeItemEl) {
        observer.observe(activeItemEl);
      }
    }

    let fontCancelled = false;
    const fontSet =
      typeof document !== 'undefined' ? document.fonts : undefined;
    if (fontSet && typeof fontSet.ready?.then === 'function') {
      fontSet.ready.then(() => {
        if (!fontCancelled && !dragSessionRef.current?.didDrag) {
          scheduleThumbSync(activeIndex);
        }
      });
    }

    return () => {
      fontCancelled = true;
      observer?.disconnect();
    };
  }, [
    activeIndex,
    options,
    size,
    orientation,
    fullWidth,
    equalWidth,
    scrollable,
    applyThumbForIndex,
    scheduleThumbSync,
  ]);

  // Scrollable overflow edge detector (updates data-overflow-start/end with zero React re-renders).
  useEffect(() => {
    const trackEl = trackRef.current;
    if (!trackEl) return;

    if (!scrollable) {
      trackEl.removeAttribute('data-overflow-start');
      trackEl.removeAttribute('data-overflow-end');
      return;
    }

    const syncOverflow = () => {
      const el = trackRef.current;
      if (!el) return;
      const { hasStart, hasEnd } = computeOverflowEdges({
        scrollLeft: el.scrollLeft,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        isRtl: readIsRtl(el),
      });

      if (hasStart) {
        el.setAttribute('data-overflow-start', 'true');
      } else {
        el.removeAttribute('data-overflow-start');
      }

      if (hasEnd) {
        el.setAttribute('data-overflow-end', 'true');
      } else {
        el.removeAttribute('data-overflow-end');
      }
    };

    const scheduleOverflow = () => {
      if (overflowRafRef.current !== null) return;
      overflowRafRef.current = requestAnimationFrame(() => {
        overflowRafRef.current = null;
        syncOverflow();
      });
    };

    syncOverflow();
    trackEl.addEventListener('scroll', scheduleOverflow, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(scheduleOverflow);
      observer.observe(trackEl);
    }

    return () => {
      trackEl.removeEventListener('scroll', scheduleOverflow);
      observer?.disconnect();
    };
  }, [scrollable, options, size]);

  // Smoothly scroll newly activated options into view inside scrollable rails (skip initial mount).
  useEffect(() => {
    if (!scrollable) {
      hasMountedScrollRef.current = true;
      return;
    }
    if (!hasMountedScrollRef.current) {
      hasMountedScrollRef.current = true;
      return;
    }
    if (activeIndex < 0) return;

    const activeItemEl = itemNodesRef.current.get(activeIndex);
    if (!activeItemEl || typeof activeItemEl.scrollIntoView !== 'function') {
      return;
    }

    activeItemEl.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      inline: 'nearest',
      block: 'nearest',
    });
  }, [scrollable, activeIndex]);
  const commitIndex = useCallback(
    (index: number) => {
      if (disabled || readOnly) return;
      const option = options[index];
      if (!option || option.disabled) return;

      setFocusedIndex(index);
      if (option.value === activeValue) return;

      if (!isControlled) {
        setInternalValue(option.value);
      }
      onChange?.(option.value);
    },
    [disabled, readOnly, options, activeValue, isControlled, onChange]
  );

  const handleSelectIndex = useCallback(
    (index: number) => {
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false;
        return;
      }
      commitIndex(index);
    },
    [commitIndex]
  );

  const handleFocusIndex = useCallback((index: number) => {
    setFocusedIndex(index);
  }, []);

  const focusOptionAt = useCallback((index: number) => {
    if (index < 0) return;
    setFocusedIndex(index);
    const node = itemNodesRef.current.get(index);
    node?.focus();
  }, []);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (disabled || options.length === 0) return;

      const isRtl = readIsRtl(trackRef.current);
      let direction: 1 | -1 | 'first' | 'last' | null = null;

      if (orientation === 'horizontal') {
        if (event.key === 'ArrowRight') direction = isRtl ? -1 : 1;
        else if (event.key === 'ArrowLeft') direction = isRtl ? 1 : -1;
      } else {
        if (event.key === 'ArrowDown') direction = 1;
        else if (event.key === 'ArrowUp') direction = -1;
      }

      if (event.key === 'Home') direction = 'first';
      else if (event.key === 'End') direction = 'last';

      if (direction !== null) {
        event.preventDefault();
        const nextIndex = resolveNextOptionIndex(
          options,
          effectiveFocusedIndex,
          direction,
          { loop, disabledFocusable }
        );
        if (nextIndex < 0) return;
        focusOptionAt(nextIndex);
        if (activationMode === 'automatic') {
          commitIndex(nextIndex);
        }
        return;
      }

      if (
        activationMode === 'manual' &&
        (event.key === 'Enter' ||
          event.key === ' ' ||
          event.key === 'Spacebar')
      ) {
        event.preventDefault();
        commitIndex(effectiveFocusedIndex);
        return;
      }

      if (
        typeAhead &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.key.length === 1 &&
        event.key.trim().length > 0
      ) {
        const char = event.key.toLowerCase();
        const nextBuffer = `${typeAheadBufferRef.current}${char}`;
        typeAheadBufferRef.current = nextBuffer;

        if (typeAheadTimerRef.current !== null) {
          clearTimeout(typeAheadTimerRef.current);
        }
        typeAheadTimerRef.current = setTimeout(() => {
          typeAheadBufferRef.current = '';
          typeAheadTimerRef.current = null;
        }, TYPEAHEAD_RESET_MS);

        const findMatch = (query: string): number => {
          const len = options.length;
          const start = effectiveFocusedIndex >= 0 ? effectiveFocusedIndex : -1;
          for (let offset = 1; offset <= len; offset += 1) {
            const idx = (start + offset) % len;
            const opt = options[idx];
            if (!opt || (!disabledFocusable && opt.disabled)) continue;
            const labelLower = (plainLabels[idx] ?? '').toLowerCase();
            if (labelLower.startsWith(query)) return idx;
          }
          return -1;
        };

        let matchedIndex = findMatch(nextBuffer);
        if (matchedIndex < 0 && nextBuffer.length > 1) {
          typeAheadBufferRef.current = char;
          matchedIndex = findMatch(char);
        }

        if (matchedIndex >= 0) {
          event.preventDefault();
          focusOptionAt(matchedIndex);
          if (activationMode === 'automatic') {
            commitIndex(matchedIndex);
          }
        }
      }
    },
    [
      disabled,
      options,
      orientation,
      effectiveFocusedIndex,
      loop,
      disabledFocusable,
      focusOptionAt,
      activationMode,
      commitIndex,
      typeAhead,
      plainLabels,
    ]
  );

  // Pointer-drag scrubbing gesture (defaults to enabled on non-scrollable horizontal rails).
  const isDraggable =
    (draggable ?? (orientation === 'horizontal' && !scrollable)) &&
    !disabled &&
    !readOnly;

  const hitTestOptionIndex = useCallback(
    (clientX: number, clientY: number): number => {
      const map = itemNodesRef.current;
      let firstEnabled = -1;
      let bestIndex = -1;

      for (let i = 0; i < options.length; i += 1) {
        const opt = options[i];
        if (!opt || opt.disabled) continue;
        const node = map.get(i);
        if (!node) continue;
        const rect = node.getBoundingClientRect();

        if (firstEnabled === -1) {
          firstEnabled = i;
          if (orientation === 'horizontal' ? clientX < rect.left : clientY < rect.top) {
            return i;
          }
        }

        if (orientation === 'horizontal') {
          if (clientX >= rect.left && clientX <= rect.right) {
            return i;
          }
        } else if (clientY >= rect.top && clientY <= rect.bottom) {
          return i;
        }
        bestIndex = i;
      }

      return bestIndex !== -1 ? bestIndex : firstEnabled;
    },
    [options, orientation]
  );

  const handlePointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (!isDraggable) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;

      dragSessionRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        didDrag: false,
        candidateIndex: activeIndex,
      };
    },
    [isDraggable, activeIndex]
  );

  const handlePointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;

      const deltaPrimary =
        orientation === 'horizontal'
          ? Math.abs(event.clientX - session.startX)
          : Math.abs(event.clientY - session.startY);

      if (!session.didDrag) {
        if (deltaPrimary < DRAG_DEADZONE_PX) return;
        session.didDrag = true;
        const trackEl = trackRef.current;
        if (trackEl) {
          trackEl.setAttribute('data-dragging', 'true');
          try {
            trackEl.setPointerCapture(event.pointerId);
          } catch {
            // Pointer capture may fail for synthetic events; continue gracefully.
          }
        }
      }

      const candidate = hitTestOptionIndex(event.clientX, event.clientY);
      if (candidate >= 0 && candidate !== session.candidateIndex) {
        session.candidateIndex = candidate;
        applyThumbForIndex(candidate);
      }
    },
    [orientation, hitTestOptionIndex, applyThumbForIndex]
  );

  const finishDragSession = useCallback(
    (event: PointerEvent<HTMLDivElement>, shouldCommit: boolean) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      dragSessionRef.current = null;

      const trackEl = trackRef.current;
      if (trackEl) {
        trackEl.removeAttribute('data-dragging');
        if (
          typeof trackEl.hasPointerCapture === 'function' &&
          trackEl.hasPointerCapture(event.pointerId)
        ) {
          try {
            trackEl.releasePointerCapture(event.pointerId);
          } catch {
            // Ignore already-released pointer capture.
          }
        }
      }

      if (!session.didDrag) return;

      suppressNextClickRef.current = true;
      if (clickSuppressRafRef.current !== null) {
        cancelAnimationFrame(clickSuppressRafRef.current);
      }
      clickSuppressRafRef.current = requestAnimationFrame(() => {
        suppressNextClickRef.current = false;
        clickSuppressRafRef.current = null;
      });

      if (shouldCommit && session.candidateIndex >= 0) {
        commitIndex(session.candidateIndex);
        applyThumbForIndex(session.candidateIndex);
      } else {
        applyThumbForIndex(activeIndex);
      }
    },
    [commitIndex, applyThumbForIndex, activeIndex]
  );

  const handlePointerUp = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      finishDragSession(event, true);
    },
    [finishDragSession]
  );

  const handlePointerCancel = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      finishDragSession(event, false);
    },
    [finishDragSession]
  );

  const activeOption = activeIndex >= 0 ? options[activeIndex] : undefined;
  const resolvedIntent: CapsuleSegmentedIntent = activeOption?.intent ?? intent;

  const resolvedClassName = useMemo(
    () =>
      buildSegmentedClassName({
        size,
        intent: resolvedIntent,
        orientation,
        fullWidth,
        equalWidth,
        scrollable,
        dividers,
        disabled,
        className,
      }),
    [
      size,
      resolvedIntent,
      orientation,
      fullWidth,
      equalWidth,
      scrollable,
      dividers,
      disabled,
      className,
    ]
  );

  const resolvedAriaLabel = ariaLabelAttr ?? ariaLabel;
  const resolvedAriaLabelledBy = ariaLabelledByAttr ?? ariaLabelledBy;

  const trackElement = (
    <div
      ref={mergedTrackRef}
      id={idProp}
      role={role}
      className={resolvedClassName}
      style={style}
      aria-label={resolvedAriaLabel}
      aria-labelledby={resolvedAriaLabelledBy}
      aria-describedby={ariaDescribedByAttr}
      aria-orientation={role === 'group' ? undefined : orientation}
      aria-disabled={disabled ? true : undefined}
      aria-readonly={
        readOnly && role === 'radiogroup' ? true : undefined
      }
      data-orientation={orientation}
      data-disabled={disabled ? '' : undefined}
      onKeyDown={handleKeyDown}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
    >
      <span className="ui-seg-thumb" aria-hidden="true" />
      {options.map((option, index) => {
        const isActive = index === activeIndex;
        const isItemDisabled = Boolean(disabled || option.disabled);
        const tabIndex: 0 | -1 =
          !disabled && index === effectiveFocusedIndex ? 0 : -1;

        return (
          <SegmentButton
            key={option.value}
            index={index}
            optionId={`${baseId}-opt-${index}`}
            label={option.label}
            plainLabel={plainLabels[index] ?? option.value}
            icon={option.icon}
            badge={option.badge}
            title={option.title}
            ariaLabel={option.ariaLabel}
            controlsId={option.controlsId}
            groupRole={role}
            isActive={isActive}
            isDisabled={isItemDisabled}
            disabledFocusable={disabledFocusable}
            tabIndex={tabIndex}
            registerNode={registerItemNode}
            onSelectIndex={handleSelectIndex}
            onFocusIndex={handleFocusIndex}
          />
        );
      })}
      {name ? (
        <input type="hidden" name={name} value={activeValue ?? ''} />
      ) : null}
    </div>
  );

  if (containerQuery) {
    return (
      <div className={fullWidth ? 'ui-seg-wrap is-full' : 'ui-seg-wrap'}>
        {trackElement}
      </div>
    );
  }

  return trackElement;
}

CapsuleSegmented.displayName = 'CapsuleSegmented';

export default CapsuleSegmented;
