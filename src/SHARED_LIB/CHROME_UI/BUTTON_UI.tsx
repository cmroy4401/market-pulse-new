// src/SHARED_LIB/CHROME_UI/BUTTON_UI.tsx
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/CHROME_UI/BUTTON_UI.tsx — STEP 02 (FILE 26/37)
 * INSTITUTIONAL SHARED BUTTON PRIMITIVE & TOOLBAR DEFAULTS CONTEXT
 * ============================================================================
 *
 * Single Responsibility:
 *   Provides the shared design-system `Button` React 19 primitive, pure
 *   variant/state resolvers, ref & event handler composers, and a memoized
 *   `ButtonGroupProvider` context for dense toolbar default cascading:
 *     - Native React 19 `ref?: Ref<HTMLButtonElement>` prop forwarding with
 *       React 19 ref-cleanup-safe `composeButtonRefs()` inside `React.memo`.
 *     - Focus-preserving `loading` and `disabledFocusable` guards using
 *       `aria-disabled="true"` + `aria-busy="true"` while intercepting click
 *       and `Enter`/`Space` activations without dropping keyboard focus.
 *     - Unmount-safe async Promise lock (`lockWhilePending`), anti-flicker
 *       minimum loading floor (`minLoadingMs`), and monotonic timestamp
 *       burst protection (`cooldownMs`).
 *     - Deterministic `data-state` (`'idle' | 'active' | 'loading' | 'disabled'`),
 *       `data-intent`, `data-size`, `data-loading`, and `data-disabled`
 *       attributes for tooltip/popover anchors and styling hooks.
 *     - W3C APG toggle semantics (`aria-pressed` sync when `active` is
 *       boolean without conflicting with `aria-current` / `aria-selected`),
 *       safe default `type="button"`, optional `aria-live="polite"` loading
 *       announcements, and a deduplicated dev-mode WCAG check for `iconOnly`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `react` hooks/types and `./BUTTON.css` (File 25/37).
 *   - Exports: Constants (`BUTTON_SIZE_CLASS_MAP`, `BUTTON_INTENTS`), types
 *              (`ButtonSize`, `ButtonIntent`, `ButtonVisualState`,
 *              `ButtonSpinnerPlacement`, `ButtonGroupDefaults`,
 *              `ButtonGroupProviderProps`, `ButtonProps`), pure helpers
 *              (`resolveButtonState`, `buildButtonClassName`,
 *              `composeButtonRefs`, `composeEventHandlers`), context & hook
 *              (`ButtonGroupProvider`, `useButtonGroupDefaults`), and
 *              `Button` (named + default export).
 *   - State:   Bounded dev-only warning deduplication `Set` (max 50 entries);
 *              zero production module-level mutable state.
 *
 * Connected Modules:
 *   - Imports: `react`, `./BUTTON.css`.
 *   - Used by: `CHROME_UI/` (`PAGE_BAR`, `PAGE_INFO_DIALOG`, `THEME_TOGGLE_UI`,
 *              `CHROME_UI/index.ts`), `SHARED_LIB/index.ts`, and all downstream
 *              tabs (`HEADER_SHELL/`, `PROFILE_PAGE/`, `AI_AGENTS/`,
 *              `INTRADAY_BOOSTER/`, `STOCKS_TAB/`, `CHART_PAGE/`).
 * ============================================================================
 */

import React, {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type NamedExoticComponent,
  type ReactNode,
  type Ref,
  type RefCallback,
} from 'react';
import './BUTTON.css';

export type ButtonSize = 'M' | 'S' | 'SM' | 'XS';

export type ButtonIntent =
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'critical'
  | 'positive'
  | 'underline';

export type ButtonVisualState = 'idle' | 'active' | 'loading' | 'disabled';

export type ButtonSpinnerPlacement = 'start' | 'end';

/** Frozen mapping from semantic size token to `BUTTON.css` height-ladder class. */
export const BUTTON_SIZE_CLASS_MAP: Readonly<Record<ButtonSize, string>> =
  Object.freeze({
    M: 'ui-btn-m',
    S: 'ui-btn-s',
    SM: 'ui-btn-sm',
    XS: 'ui-btn-xs',
  });

/** Frozen tuple of supported semantic button intents. */
export const BUTTON_INTENTS: readonly ButtonIntent[] = Object.freeze([
  'primary',
  'secondary',
  'tertiary',
  'critical',
  'positive',
  'underline',
] as const);

export interface ButtonGroupDefaults {
  readonly size?: ButtonSize;
  readonly intent?: ButtonIntent;
  readonly disabled?: boolean;
  readonly disabledFocusable?: boolean;
}

export interface ButtonGroupProviderProps {
  readonly children: ReactNode;
  /** Default props cascaded to nested `Button` instances unless overridden. */
  readonly defaults: Readonly<ButtonGroupDefaults>;
}

export interface ButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'disabled'> {
  /** Height-ladder step (`M` 48px, `S` 40px, `SM` 34px, `XS` 28px). Default: `'S'`. */
  readonly size?: ButtonSize;
  /** Semantic surface/ink intent. Default: `'secondary'`. */
  readonly intent?: ButtonIntent;
  /** Sticky selected/toggled state; syncs `aria-pressed` unless overridden. */
  readonly active?: boolean;
  /** Controlled loading state; preserves focus via `aria-disabled` + `aria-busy`. */
  readonly loading?: boolean;
  /** Optional replacement text while loading (e.g. `'Syncing...'`). */
  readonly loadingText?: string;
  /** Stretches button to `width: 100%`. */
  readonly fullWidth?: boolean;
  /** Enforces square icon-only geometry; requires an accessible name. */
  readonly iconOnly?: boolean;
  /** Decorative leading icon slot (marked `aria-hidden="true"`). */
  readonly leadingIcon?: ReactNode;
  /** Decorative trailing icon slot (marked `aria-hidden="true"`). */
  readonly trailingIcon?: ReactNode;
  /** Disables user activation. */
  readonly disabled?: boolean;
  /** Keeps a disabled button keyboard-focusable (`aria-disabled="true"`) for tooltips. */
  readonly disabledFocusable?: boolean;
  /** Automatically locks and shows spinner while an async `onClick` Promise is pending. */
  readonly lockWhilePending?: boolean;
  /** Minimum spinner visibility floor in ms to prevent sub-50ms flash on async clicks. */
  readonly minLoadingMs?: number;
  /** Optional monotonic cooldown window in ms to block accidental rapid double-taps. */
  readonly cooldownMs?: number;
  /** Spinner slot position while loading. Default: `'start'`. */
  readonly spinnerPlacement?: ButtonSpinnerPlacement;
  /** Renders a polite visually-hidden live region announcing loading transitions. */
  readonly announceLoading?: boolean;
  /** Click handler supporting both synchronous actions and Promise-returning async flows. */
  readonly onClick?: (
    event: MouseEvent<HTMLButtonElement>
  ) => void | Promise<unknown>;
  /** React 19 native ref forwarded directly to the underlying `<button>` element. */
  readonly ref?: Ref<HTMLButtonElement>;
}

export interface ButtonStateInput {
  readonly disabled: boolean;
  readonly loading: boolean;
  readonly active: boolean;
}

export interface ButtonClassNameInput {
  readonly size: ButtonSize;
  readonly intent: ButtonIntent;
  readonly active?: boolean;
  readonly loading?: boolean;
  readonly fullWidth?: boolean;
  readonly iconOnly?: boolean;
  readonly className?: string;
}

const EMPTY_GROUP_DEFAULTS: Readonly<ButtonGroupDefaults> = Object.freeze({});

const ButtonGroupContext =
  createContext<Readonly<ButtonGroupDefaults>>(EMPTY_GROUP_DEFAULTS);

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

const MAX_DEV_WARN_KEYS = 50;
const warnedIconOnlyKeys = new Set<string>();

function isDevEnvironment(): boolean {
  if (typeof import.meta === 'undefined') return false;
  const meta = import.meta as { readonly env?: { readonly DEV?: boolean } };
  return meta.env?.DEV === true;
}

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

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { readonly then?: unknown }).then === 'function'
  );
}

/**
 * Pure deterministic state resolver mapping button flags onto a single
 * `data-state` token (`'loading' > 'disabled' > 'active' > 'idle'`).
 */
export function resolveButtonState({
  disabled,
  loading,
  active,
}: ButtonStateInput): ButtonVisualState {
  if (loading) return 'loading';
  if (disabled) return 'disabled';
  if (active) return 'active';
  return 'idle';
}

/**
 * Pure class-name builder aligned 1:1 with `BUTTON.css` (File 25/37).
 */
export function buildButtonClassName({
  size,
  intent,
  active = false,
  loading = false,
  fullWidth = false,
  iconOnly = false,
  className,
}: ButtonClassNameInput): string {
  const classes: string[] = [
    'ui-btn',
    BUTTON_SIZE_CLASS_MAP[size] ?? BUTTON_SIZE_CLASS_MAP.S,
    `ui-btn-intent-${intent}`,
  ];

  if (active) classes.push('is-active');
  if (loading) classes.push('is-loading');
  if (fullWidth) classes.push('is-full');
  if (iconOnly) classes.push('is-icon-only');

  const trimmed = typeof className === 'string' ? className.trim() : '';
  if (trimmed.length > 0) {
    classes.push(trimmed);
  }

  return classes.join(' ');
}

/**
 * Composes multiple React refs (object refs and callback refs, including
 * React 19 ref cleanup functions) into a single stable ref callback.
 */
export function composeButtonRefs<T>(
  ...refs: readonly (Ref<T> | undefined)[]
): RefCallback<T> {
  return (node: T | null) => {
    const cleanups: (() => void)[] = [];

    for (const ref of refs) {
      if (!ref) continue;
      if (typeof ref === 'function') {
        const cleanup = ref(node);
        if (typeof cleanup === 'function') {
          cleanups.push(cleanup);
        }
      } else if ('current' in ref) {
        (ref as { current: T | null }).current = node;
      }
    }

    if (cleanups.length > 0) {
      return () => {
        for (const cleanup of cleanups) {
          cleanup();
        }
      };
    }

    return;
  };
}

/**
 * Non-destructively chains a caller event handler with an internal handler,
 * respecting `event.defaultPrevented` by default for popover/tooltip triggers.
 */
export function composeEventHandlers<E extends { readonly defaultPrevented: boolean }>(
  originalHandler?: (event: E) => void,
  ourHandler?: (event: E) => void,
  options?: { readonly checkForDefaultPrevented?: boolean }
): (event: E) => void {
  const checkDefaultPrevented = options?.checkForDefaultPrevented ?? true;

  return (event: E) => {
    originalHandler?.(event);
    if (!checkDefaultPrevented || !event.defaultPrevented) {
      ourHandler?.(event);
    }
  };
}

/**
 * Reads inherited toolbar button defaults from the nearest `ButtonGroupProvider`.
 */
export function useButtonGroupDefaults(): Readonly<ButtonGroupDefaults> {
  return useContext(ButtonGroupContext);
}

/**
 * Cascades shared `size`, `intent`, `disabled`, and `disabledFocusable`
 * defaults to nested buttons with memoized context identity.
 */
export const ButtonGroupProvider: NamedExoticComponent<ButtonGroupProviderProps> =
  memo(function ButtonGroupProvider({
    children,
    defaults,
  }: ButtonGroupProviderProps) {
    const parentDefaults = useContext(ButtonGroupContext);

    const size = defaults.size ?? parentDefaults.size;
    const intent = defaults.intent ?? parentDefaults.intent;
    const disabled = defaults.disabled ?? parentDefaults.disabled;
    const disabledFocusable =
      defaults.disabledFocusable ?? parentDefaults.disabledFocusable;

    const contextValue = useMemo<Readonly<ButtonGroupDefaults>>(() => {
      if (
        size === undefined &&
        intent === undefined &&
        disabled === undefined &&
        disabledFocusable === undefined
      ) {
        return EMPTY_GROUP_DEFAULTS;
      }
      return Object.freeze({
        ...(size !== undefined ? { size } : {}),
        ...(intent !== undefined ? { intent } : {}),
        ...(disabled !== undefined ? { disabled } : {}),
        ...(disabledFocusable !== undefined ? { disabledFocusable } : {}),
      });
    }, [size, intent, disabled, disabledFocusable]);

    return (
      <ButtonGroupContext.Provider value={contextValue}>
        {children}
      </ButtonGroupContext.Provider>
    );
  });

ButtonGroupProvider.displayName = 'ButtonGroupProvider';
/**
 * Institutional design-system button primitive with React 19 ref forwarding,
 * focus-preserving loading/disabled guards, optional Promise auto-locking,
 * monotonic burst cooldown, and W3C APG accessibility contracts.
 */
export const Button: NamedExoticComponent<ButtonProps> = memo(function Button({
  size: sizeProp,
  intent: intentProp,
  active,
  loading = false,
  loadingText,
  fullWidth = false,
  iconOnly = false,
  leadingIcon,
  trailingIcon,
  disabled: disabledProp,
  disabledFocusable: disabledFocusableProp,
  lockWhilePending = false,
  minLoadingMs = 0,
  cooldownMs = 0,
  spinnerPlacement = 'start',
  announceLoading = false,
  className,
  type = 'button',
  title,
  onClick,
  onKeyDown,
  ref,
  children,
  'aria-label': ariaLabelProp,
  'aria-labelledby': ariaLabelledByProp,
  'aria-pressed': ariaPressedProp,
  'aria-current': ariaCurrentProp,
  'aria-selected': ariaSelectedProp,
  'aria-disabled': ariaDisabledProp,
  'aria-busy': ariaBusyProp,
  ...rest
}: ButtonProps) {
  const groupDefaults = useButtonGroupDefaults();

  const size: ButtonSize = sizeProp ?? groupDefaults.size ?? 'S';
  const intent: ButtonIntent = intentProp ?? groupDefaults.intent ?? 'secondary';
  const isDisabled = Boolean(disabledProp ?? groupDefaults.disabled ?? false);
  const isDisabledFocusable = Boolean(
    disabledFocusableProp ?? groupDefaults.disabledFocusable ?? false
  );

  const [internalLoading, setInternalLoading] = useState(false);

  const internalButtonRef = useRef<HTMLButtonElement | null>(null);
  const isMountedRef = useRef(true);
  const pendingRef = useRef(false);
  const minLoadingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTriggeredAtRef = useRef<number>(Number.NEGATIVE_INFINITY);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (minLoadingTimerRef.current !== null) {
        clearTimeout(minLoadingTimerRef.current);
        minLoadingTimerRef.current = null;
      }
    };
  }, []);

  const isLoading = Boolean(loading || internalLoading);
  const isActive = Boolean(active);
  const isBlocked =
    isDisabled ||
    isLoading ||
    ariaDisabledProp === true ||
    ariaDisabledProp === 'true';

  // Preserve keyboard focus during loading or when disabledFocusable is active.
  const nativeDisabled = isDisabled && !isDisabledFocusable && !isLoading;

  const resolvedAriaDisabled: boolean | 'true' | 'false' | undefined =
    ariaDisabledProp !== undefined
      ? ariaDisabledProp
      : !nativeDisabled && (isDisabled || isLoading)
        ? true
        : undefined;

  const resolvedAriaBusy: boolean | 'true' | 'false' | undefined =
    ariaBusyProp !== undefined ? ariaBusyProp : isLoading ? true : undefined;

  const resolvedAriaPressed =
    ariaPressedProp !== undefined
      ? ariaPressedProp
      : typeof active === 'boolean' &&
          ariaCurrentProp === undefined &&
          ariaSelectedProp === undefined
        ? active
        : undefined;

  const visualState = resolveButtonState({
    disabled: isDisabled,
    loading: isLoading,
    active: isActive,
  });

  const safeMinLoadingMs = sanitizePositiveMs(minLoadingMs);
  const safeCooldownMs = sanitizePositiveMs(cooldownMs);

  const hasAccessibleName = Boolean(
    (typeof ariaLabelProp === 'string' && ariaLabelProp.trim().length > 0) ||
      (typeof ariaLabelledByProp === 'string' &&
        ariaLabelledByProp.trim().length > 0) ||
      (typeof title === 'string' && title.trim().length > 0)
  );

  useEffect(() => {
    if (!iconOnly || hasAccessibleName || !isDevEnvironment()) return;
    const warnKey = `${intent}:${size}:${className ?? ''}`;
    if (warnedIconOnlyKeys.has(warnKey)) return;
    if (warnedIconOnlyKeys.size < MAX_DEV_WARN_KEYS) {
      warnedIconOnlyKeys.add(warnKey);
    }
    console.warn(
      '[Button] iconOnly buttons must provide an accessible name via aria-label, aria-labelledby, or title.'
    );
  }, [iconOnly, hasAccessibleName, intent, size, className]);

  const handleClick = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      if (isBlocked || pendingRef.current) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      if (safeCooldownMs > 0) {
        const now = getMonotonicNow();
        if (now - lastTriggeredAtRef.current < safeCooldownMs) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        lastTriggeredAtRef.current = now;
      }

      if (!onClick) return;

      const result = onClick(event);
      if (!lockWhilePending || !isPromiseLike(result)) return;

      pendingRef.current = true;
      setInternalLoading(true);
      const startedAt = getMonotonicNow();

      const releaseLock = () => {
        const finalize = () => {
          pendingRef.current = false;
          minLoadingTimerRef.current = null;
          if (isMountedRef.current) {
            setInternalLoading(false);
          }
        };

        const elapsed = getMonotonicNow() - startedAt;
        const remaining = Math.max(0, safeMinLoadingMs - elapsed);

        if (minLoadingTimerRef.current !== null) {
          clearTimeout(minLoadingTimerRef.current);
          minLoadingTimerRef.current = null;
        }

        if (remaining > 0 && isMountedRef.current) {
          minLoadingTimerRef.current = setTimeout(finalize, remaining);
        } else {
          finalize();
        }
      };

      result.then(releaseLock, releaseLock);
    },
    [isBlocked, safeCooldownMs, onClick, lockWhilePending, safeMinLoadingMs]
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

  const mergedRef = useMemo(
    () => composeButtonRefs<HTMLButtonElement>(internalButtonRef, ref),
    [ref]
  );

  const resolvedClassName = useMemo(
    () =>
      buildButtonClassName({
        size,
        intent,
        active: isActive,
        loading: isLoading,
        fullWidth,
        iconOnly,
        className,
      }),
    [size, intent, isActive, isLoading, fullWidth, iconOnly, className]
  );

  const resolvedLabel: ReactNode =
    isLoading && loadingText !== undefined ? loadingText : children;

  const showLabel =
    !iconOnly &&
    resolvedLabel !== null &&
    resolvedLabel !== undefined &&
    resolvedLabel !== false;

  const spinnerElement = (
    <span className="ui-btn-spinner" aria-hidden="true" />
  );

  const resolvedIconOnlyContent =
    leadingIcon !== undefined && leadingIcon !== null
      ? leadingIcon
      : iconOnly
        ? children
        : null;

  const leadingSlot = isLoading
    ? iconOnly || spinnerPlacement === 'start'
      ? spinnerElement
      : resolvedIconOnlyContent !== null && resolvedIconOnlyContent !== undefined
        ? (
          <span className="ui-btn-icon-leading" aria-hidden="true">
            {resolvedIconOnlyContent}
          </span>
        )
        : null
    : resolvedIconOnlyContent !== null && resolvedIconOnlyContent !== undefined && resolvedIconOnlyContent !== false
      ? (
        <span className="ui-btn-icon-leading" aria-hidden="true">
          {resolvedIconOnlyContent}
        </span>
      )
      : null;

  const trailingSlot = iconOnly
    ? null
    : isLoading && spinnerPlacement === 'end'
      ? spinnerElement
      : trailingIcon !== undefined && trailingIcon !== null
        ? (
          <span className="ui-btn-icon-trailing" aria-hidden="true">
            {trailingIcon}
          </span>
        )
        : null;

  return (
    <button
      {...rest}
      ref={mergedRef}
      type={type}
      title={title}
      disabled={nativeDisabled}
      className={resolvedClassName}
      aria-label={ariaLabelProp}
      aria-labelledby={ariaLabelledByProp}
      aria-pressed={resolvedAriaPressed}
      aria-current={ariaCurrentProp}
      aria-selected={ariaSelectedProp}
      aria-disabled={resolvedAriaDisabled}
      aria-busy={resolvedAriaBusy}
      data-state={visualState}
      data-intent={intent}
      data-size={size}
      data-loading={isLoading ? '' : undefined}
      data-disabled={isDisabled ? '' : undefined}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
    >
      {leadingSlot}
      {showLabel ? <span className="ui-btn-label">{resolvedLabel}</span> : null}
      {trailingSlot}
      {announceLoading ? (
        <span
          role="status"
          aria-live="polite"
          aria-atomic="true"
          style={SR_ONLY_STYLE}
        >
          {isLoading ? (loadingText ?? 'Loading') : ''}
        </span>
      ) : null}
    </button>
  );
});

Button.displayName = 'Button';

export default Button;
