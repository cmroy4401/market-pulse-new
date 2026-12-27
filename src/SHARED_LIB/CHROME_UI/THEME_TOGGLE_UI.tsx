// src/SHARED_LIB/CHROME_UI/THEME_TOGGLE_UI.tsx
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/CHROME_UI/THEME_TOGGLE_UI.tsx — STEP 02 (FILE 30/37)
 * INSTITUTIONAL THEME TOGGLE SWITCH & COMPACT ICON COMPONENT
 * ============================================================================
 *
 * Single Responsibility:
 *   Provides the shared accessible React 19 `ThemeToggle` switch and compact
 *   icon button backed by `SHARED_LIB/THEME`:
 *     - Native React 19 `ref?: Ref<HTMLButtonElement>` prop forwarding inside
 *       `React.memo` (zero legacy `forwardRef` wrapper) reusing
 *       `composeButtonRefs` and `composeEventHandlers` from `BUTTON_UI.tsx`.
 *     - Controlled (`value` + `onChange`) and store-subscribed (`useTheme` +
 *       `applyTheme`) parity with optional OS `source="system"` indicator dot.
 *     - Tree-shaken Phosphor `SunIcon` / `MoonIcon` glyphs from
 *       `ICONS_PROVIDER.tsx` for both knob and recessed track slots (zero
 *       duplicated inline `<svg>` paths).
 *     - Focus-preserving `disabledFocusable` (`aria-disabled="true"`) and
 *       `readOnly` (`aria-readonly="true"`) guards blocking click and
 *       `Enter`/`Space` activations without dropping keyboard focus.
 *     - Progressive `document.startViewTransition` support (gated behind
 *       feature detection and `prefers-reduced-motion: reduce`), monotonic
 *       rapid-tap `cooldownMs` guard, optional polite `aria-live="polite"`
 *       change announcements, hidden form `<input name={name}>`, and opt-in
 *       keyboard chord `hotkey` listener (ignoring editable inputs).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `react`, `applyTheme` from `../THEME/APPLY_THEME`,
 *              `useTheme` & `ThemeMode` from `../THEME/USE_THEME`,
 *              `SunIcon` & `MoonIcon` from `./ICONS_PROVIDER` (File 24/37),
 *              `composeButtonRefs` & `composeEventHandlers` from
 *              `./BUTTON_UI` (File 26/37), and `./THEME_TOGGLE.css` (File 29/37).
 *   - Exports: Constants (`THEME_TOGGLE_SIZES`, `THEME_TOGGLE_VARIANTS`,
 *              `THEME_TOGGLE_KNOB_ICON_PX`, `THEME_TOGGLE_SLOT_ICON_PX`),
 *              types (`ThemeToggleSize`, `ThemeToggleVariant`,
 *              `ThemeToggleSource`, `ThemeToggleLabelPosition`,
 *              `ThemeToggleSizeMap`, `ThemeToggleClassNameInput`,
 *              `ThemeToggleProps`), pure helpers (`resolveNextTheme`,
 *              `buildThemeToggleClassName`, `buildThemeToggleAriaLabel`,
 *              `buildThemeToggleTitle`, `canUseViewTransition`), and
 *              `ThemeToggle` (named + default export).
 *   - State:   Zero module-level mutable state; per-instance hotkey listener
 *              and monotonic cooldown ref are cleaned up cleanly on unmount.
 *
 * Connected Modules:
 *   - Imports: `react`, `../THEME/APPLY_THEME`, `../THEME/USE_THEME`,
 *              `./ICONS_PROVIDER`, `./BUTTON_UI`, `./THEME_TOGGLE.css`.
 *   - Used by: `CHROME_UI/PAGE_BAR.tsx`, `CHROME_UI/index.ts`,
 *              `SHARED_LIB/index.ts`, `HEADER_SHELL/`, and `PROFILE_PAGE/`.
 * ============================================================================
 */

import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type NamedExoticComponent,
  type Ref,
} from 'react';
import { applyTheme } from '../THEME/APPLY_THEME';
import { useTheme, type ThemeMode } from '../THEME/USE_THEME';
import { MoonIcon, SunIcon } from './ICONS_PROVIDER';
import { composeButtonRefs, composeEventHandlers } from './BUTTON_UI';
import './THEME_TOGGLE.css';

export type ThemeToggleSize = 'sm' | 'md' | 'lg';
export type ThemeToggleVariant = 'switch' | 'icon';
export type ThemeToggleSource = 'manual' | 'system';
export type ThemeToggleLabelPosition = 'start' | 'end';

export interface ThemeToggleSizeMap {
  readonly sm: number;
  readonly md: number;
  readonly lg: number;
}

/** Frozen tuple of supported theme toggle size steps. */
export const THEME_TOGGLE_SIZES: readonly ThemeToggleSize[] = Object.freeze([
  'sm',
  'md',
  'lg',
] as const);

/** Frozen tuple of supported visual toggle variants. */
export const THEME_TOGGLE_VARIANTS: readonly ThemeToggleVariant[] =
  Object.freeze(['switch', 'icon'] as const);

/** Exact knob glyph pixel dimensions aligned 1:1 with `THEME_TOGGLE.css`. */
export const THEME_TOGGLE_KNOB_ICON_PX: ThemeToggleSizeMap = Object.freeze({
  sm: 11,
  md: 14,
  lg: 16,
});

/** Exact recessed track-slot glyph dimensions aligned 1:1 with `THEME_TOGGLE.css`. */
export const THEME_TOGGLE_SLOT_ICON_PX: ThemeToggleSizeMap = Object.freeze({
  sm: 10,
  md: 12,
  lg: 14,
});

type NativeButtonAttrs = ButtonHTMLAttributes<HTMLButtonElement>;
type NullableButtonElement = HTMLButtonElement | null;

export interface ThemeToggleProps
  extends Omit<NativeButtonAttrs, 'value' | 'onChange' | 'disabled'> {
  /** Controlled theme value; omit to follow the shared document theme store. */
  readonly value?: ThemeMode;
  /** Optional custom handler; defaults to applying theme via `APPLY_THEME.ts`. */
  readonly onChange?: (theme: ThemeMode) => void;
  /** Track height step: `sm` (24px), `md` (30px), `lg` (36px). Default: `'md'`. */
  readonly size?: ThemeToggleSize;
  /** Visual layout: capsule `'switch'` or compact circular `'icon'`. Default: `'switch'`. */
  readonly variant?: ThemeToggleVariant;
  /** Displays the subtle OS auto-follow indicator dot when set to `'system'`. */
  readonly source?: ThemeToggleSource;
  /** Accessible name stem — active mode (`dark` / `light`) is appended. Default: `'Theme'`. */
  readonly label?: string;
  /** Renders recessed opposite-wall sun/moon icons inside the switch track. Default: `true`. */
  readonly showTrackIcons?: boolean;
  /** Displays a visible text label beside the toggle. Default: `false`. */
  readonly showLabel?: boolean;
  /** Placement of the visible text label when `showLabel` is enabled. Default: `'end'`. */
  readonly labelPosition?: ThemeToggleLabelPosition;
  /** Visible text when dark mode is active. Default: `'Dark'`. */
  readonly darkLabel?: string;
  /** Visible text when light mode is active. Default: `'Light'`. */
  readonly lightLabel?: string;
  /** Disables user activation. */
  readonly disabled?: boolean;
  /** Keeps a disabled toggle keyboard-focusable (`aria-disabled="true"`) for tooltips. */
  readonly disabledFocusable?: boolean;
  /** Blocks toggling without applying disabled opacity dimming. */
  readonly readOnly?: boolean;
  /** Progressively wraps theme flip in `document.startViewTransition` when motion is allowed. */
  readonly animateViewTransition?: boolean;
  /** Renders a polite visually-hidden live region announcing user theme flips. */
  readonly announceChange?: boolean;
  /** Optional monotonic cooldown window in ms to prevent rapid-tap transition thrash. */
  readonly cooldownMs?: number;
  /** Optional opt-in keyboard chord (e.g. `'Alt+Shift+T'` or `'Mod+Shift+L'`). */
  readonly hotkey?: string;
  /** Optional form field name; renders a synchronized hidden `<input>` sibling. */
  readonly name?: string;
  /** React 19 native ref forwarded directly to the underlying `<button>` element. */
  readonly ref?: Ref<HTMLButtonElement>;
}

export interface ThemeToggleClassNameInput {
  readonly size: ThemeToggleSize;
  readonly theme: ThemeMode;
  readonly className?: string;
}

const SR_ONLY_STYLE: Readonly<CSSProperties> = Object.freeze({
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  border: 0,
});

function getMonotonicNow(): number {
  if (
    typeof performance !== 'undefined' &&
    typeof performance.now === 'function'
  ) {
    return performance.now();
  }
  return Date.now();
}

function sanitizePositiveMs(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value;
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

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined') return false;
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  return target.isContentEditable;
}

interface ParsedHotkey {
  readonly key: string;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly meta: boolean;
  readonly mod: boolean;
}

function parseHotkeyChord(raw: string): ParsedHotkey | null {
  const parts = raw
    .split('+')
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);
  if (parts.length === 0) return null;

  let ctrl = false;
  let alt = false;
  let shift = false;
  let meta = false;
  let mod = false;
  let key = '';

  for (const token of parts) {
    if (token === 'ctrl' || token === 'control') ctrl = true;
    else if (token === 'alt' || token === 'option') alt = true;
    else if (token === 'shift') shift = true;
    else if (token === 'meta' || token === 'cmd' || token === 'command') meta = true;
    else if (token === 'mod') mod = true;
    else key = token;
  }

  if (!key) return null;
  return { key, ctrl, alt, shift, meta, mod };
}

function matchesHotkeyEvent(
  event: globalThis.KeyboardEvent,
  chord: ParsedHotkey
): boolean {
  if (event.repeat) return false;
  const pressedKey = event.key.toLowerCase();
  if (pressedKey !== chord.key) return false;

  if (chord.mod) {
    if (!(event.metaKey || event.ctrlKey)) return false;
  } else {
    if (event.ctrlKey !== chord.ctrl) return false;
    if (event.metaKey !== chord.meta) return false;
  }

  return event.altKey === chord.alt && event.shiftKey === chord.shift;
}

/**
 * Pure theme transition resolver returning the opposite `ThemeMode`.
 */
export function resolveNextTheme(current: ThemeMode): ThemeMode {
  return current === 'dark' ? 'light' : 'dark';
}

/**
 * Pure class-name builder aligned 1:1 with `THEME_TOGGLE.css` (File 29/37).
 */
export function buildThemeToggleClassName({
  size,
  theme,
  className,
}: ThemeToggleClassNameInput): string {
  const classes: string[] = [
    'ui-theme',
    `is-${size}`,
    theme === 'dark' ? 'is-dark' : 'is-light',
  ];

  const trimmed = typeof className === 'string' ? className.trim() : '';
  if (trimmed.length > 0) {
    classes.push(trimmed);
  }

  return classes.join(' ');
}

/**
 * Builds a concise screen-reader accessible label reflecting active mode and source.
 */
export function buildThemeToggleAriaLabel(
  label: string,
  theme: ThemeMode,
  source: ThemeToggleSource = 'manual'
): string {
  const stem = label.trim() || 'Theme';
  return source === 'system'
    ? `${stem}: ${theme} (system)`
    : `${stem}: ${theme}`;
}

/**
 * Builds the actionable hover tooltip indicating the target theme on click.
 */
export function buildThemeToggleTitle(
  theme: ThemeMode,
  customTitle?: string
): string {
  if (typeof customTitle === 'string' && customTitle.trim().length > 0) {
    return customTitle;
  }
  return theme === 'dark' ? 'Switch to light' : 'Switch to dark';
}

/**
 * Feature-detects progressive View Transitions API support while respecting
 * `prefers-reduced-motion: reduce`.
 */
export function canUseViewTransition(): boolean {
  if (typeof document === 'undefined' || prefersReducedMotion()) {
    return false;
  }
  const startFn: unknown = Reflect.get(document, 'startViewTransition');
  return typeof startFn === 'function';
}

function runWithOptionalViewTransition(
  enabled: boolean,
  updateCallback: () => void
): void {
  if (!enabled || !canUseViewTransition()) {
    updateCallback();
    return;
  }

  const startFn: unknown = Reflect.get(document, 'startViewTransition');
  if (typeof startFn !== 'function') {
    updateCallback();
    return;
  }

  try {
    Reflect.apply(startFn, document, [updateCallback]);
  } catch {
    updateCallback();
  }
}
/**
 * Institutional dark/light theme toggle switch and compact circular icon
 * button wired to `SHARED_LIB/THEME`, Phosphor icons, and `THEME_TOGGLE.css`.
 */
export const ThemeToggle: NamedExoticComponent<ThemeToggleProps> = memo(
  function ThemeToggle({
    value: valueProp,
    onChange,
    size = 'md',
    variant = 'switch',
    source = 'manual',
    label = 'Theme',
    showTrackIcons = true,
    showLabel = false,
    labelPosition = 'end',
    darkLabel = 'Dark',
    lightLabel = 'Light',
    disabled = false,
    disabledFocusable = false,
    readOnly = false,
    animateViewTransition = false,
    announceChange = false,
    cooldownMs = 0,
    hotkey,
    name,
    className,
    title: titleProp,
    type = 'button',
    onClick,
    onKeyDown,
    ref,
    'aria-label': ariaLabelProp,
    'aria-disabled': ariaDisabledProp,
    'aria-readonly': ariaReadOnlyProp,
    ...rest
  }: ThemeToggleProps) {
    const storedTheme = useTheme();
    const resolvedTheme: ThemeMode = valueProp ?? storedTheme;
    const isDark = resolvedTheme === 'dark';

    const internalButtonRef = useRef<NullableButtonElement>(null);
    const lastToggledAtRef = useRef<number>(Number.NEGATIVE_INFINITY);
    const [announcement, setAnnouncement] = useState<string>('');

    const isDisabled = Boolean(disabled);
    const isReadOnly = Boolean(readOnly);
    const isBlocked =
      isDisabled ||
      isReadOnly ||
      ariaDisabledProp === true ||
      ariaDisabledProp === 'true' ||
      ariaReadOnlyProp === true ||
      ariaReadOnlyProp === 'true';

    const nativeDisabled = isDisabled && !disabledFocusable;
    const resolvedAriaDisabled: boolean | 'true' | 'false' | undefined =
      ariaDisabledProp !== undefined
        ? ariaDisabledProp
        : !nativeDisabled && isDisabled
          ? true
          : undefined;
    const resolvedAriaReadOnly: boolean | 'true' | 'false' | undefined =
      ariaReadOnlyProp !== undefined
        ? ariaReadOnlyProp
        : isReadOnly
          ? true
          : undefined;

    const safeCooldownMs = sanitizePositiveMs(cooldownMs);

    const commitThemeFlip = useCallback(() => {
      if (isBlocked) return;

      if (safeCooldownMs > 0) {
        const now = getMonotonicNow();
        if (now - lastToggledAtRef.current < safeCooldownMs) {
          return;
        }
        lastToggledAtRef.current = now;
      }

      const nextTheme = resolveNextTheme(resolvedTheme);
      const executeUpdate = () => {
        if (onChange) {
          onChange(nextTheme);
        } else {
          applyTheme(nextTheme);
        }
      };

      runWithOptionalViewTransition(animateViewTransition, executeUpdate);

      if (announceChange) {
        const stem = label.trim() || 'Theme';
        setAnnouncement(`${stem} switched to ${nextTheme}`);
      }
    }, [
      isBlocked,
      safeCooldownMs,
      resolvedTheme,
      onChange,
      animateViewTransition,
      announceChange,
      label,
    ]);

    const handleInteractiveClick = useMemo(
      () =>
        composeEventHandlers<MouseEvent<HTMLButtonElement>>(
          onClick,
          commitThemeFlip
        ),
      [onClick, commitThemeFlip]
    );

    const handleClick = useCallback(
      (event: MouseEvent<HTMLButtonElement>) => {
        if (isBlocked) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        handleInteractiveClick(event);
      },
      [isBlocked, handleInteractiveClick]
    );

    const handleKeyDown = useCallback(
      (event: KeyboardEvent<HTMLButtonElement>) => {
        if (
          isBlocked &&
          (event.key === 'Enter' ||
            event.key === ' ' ||
            event.key === 'Spacebar')
        ) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        onKeyDown?.(event);
      },
      [isBlocked, onKeyDown]
    );

    const parsedHotkey = useMemo(
      () =>
        typeof hotkey === 'string' && hotkey.trim().length > 0
          ? parseHotkeyChord(hotkey)
          : null,
      [hotkey]
    );

    useEffect(() => {
      if (!parsedHotkey || isBlocked || typeof window === 'undefined') {
        return undefined;
      }

      const onGlobalKeyDown = (event: globalThis.KeyboardEvent) => {
        if (isEditableEventTarget(event.target)) return;
        if (!matchesHotkeyEvent(event, parsedHotkey)) return;
        event.preventDefault();
        commitThemeFlip();
      };

      window.addEventListener('keydown', onGlobalKeyDown);
      return () => {
        window.removeEventListener('keydown', onGlobalKeyDown);
      };
    }, [parsedHotkey, isBlocked, commitThemeFlip]);

    const mergedRef = useMemo(
      () => composeButtonRefs<HTMLButtonElement>(internalButtonRef, ref),
      [ref]
    );

    const resolvedClassName = useMemo(
      () =>
        buildThemeToggleClassName({
          size,
          theme: resolvedTheme,
          className,
        }),
      [size, resolvedTheme, className]
    );

    const resolvedAriaLabel =
      ariaLabelProp ?? buildThemeToggleAriaLabel(label, resolvedTheme, source);
    const resolvedTitle = buildThemeToggleTitle(resolvedTheme, titleProp);

    const knobIconPx = THEME_TOGGLE_KNOB_ICON_PX[size] ?? THEME_TOGGLE_KNOB_ICON_PX.md;
    const slotIconPx = THEME_TOGGLE_SLOT_ICON_PX[size] ?? THEME_TOGGLE_SLOT_ICON_PX.md;

    const visibleLabelNode = showLabel ? (
      <span className="ui-theme__label">
        {isDark ? darkLabel : lightLabel}
      </span>
    ) : null;

    const buttonElement = (
      <button
        {...rest}
        ref={mergedRef}
        type={type}
        role="switch"
        aria-checked={isDark}
        aria-label={resolvedAriaLabel}
        aria-disabled={resolvedAriaDisabled}
        aria-readonly={resolvedAriaReadOnly}
        title={resolvedTitle}
        disabled={nativeDisabled}
        className={resolvedClassName}
        data-state={resolvedTheme}
        data-variant={variant}
        data-source={source}
        data-disabled={isDisabled ? '' : undefined}
        data-readonly={isReadOnly ? '' : undefined}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
      >
        {labelPosition === 'start' ? visibleLabelNode : null}
        <span className="ui-theme__track">
          {variant === 'switch' && showTrackIcons ? (
            <>
              <span
                className="ui-theme__slot ui-theme__slot-sun"
                aria-hidden="true"
              >
                <SunIcon size={slotIconPx} aria-hidden="true" />
              </span>
              <span
                className="ui-theme__slot ui-theme__slot-moon"
                aria-hidden="true"
              >
                <MoonIcon size={slotIconPx} aria-hidden="true" />
              </span>
            </>
          ) : null}
          <span className="ui-theme__knob" aria-hidden="true">
            <span className="ui-theme__knob-mark">
              {isDark ? (
                <MoonIcon size={knobIconPx} aria-hidden="true" />
              ) : (
                <SunIcon size={knobIconPx} aria-hidden="true" />
              )}
            </span>
          </span>
        </span>
        {source === 'system' ? (
          <span className="ui-theme__auto-dot" aria-hidden="true" />
        ) : null}
        {labelPosition === 'end' ? visibleLabelNode : null}
      </button>
    );

    if (!name && !announceChange) {
      return buttonElement;
    }

    return (
      <>
        {buttonElement}
        {name ? (
          <input type="hidden" name={name} value={resolvedTheme} />
        ) : null}
        {announceChange ? (
          <span
            role="status"
            aria-live="polite"
            aria-atomic="true"
            style={SR_ONLY_STYLE}
          >
            {announcement}
          </span>
        ) : null}
      </>
    );
  }
);

ThemeToggle.displayName = 'ThemeToggle';

export default ThemeToggle;
