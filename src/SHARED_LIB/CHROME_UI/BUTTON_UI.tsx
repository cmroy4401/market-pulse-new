// src/SHARED_LIB/CHROME_UI/BUTTON_UI.tsx

import React, { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import './Button.css';

/**
 * ============================================================================
 * SHARED DESIGN-SYSTEM BUTTON COMPONENT
 * Single Responsibility: Accessible, ref-forwarding, memoized button primitive
 * supporting M/S/SM/XS scale, semantic intents, icon-only square parity,
 * active state, and double-submit-safe loading guard.
 * Benchmarked: Vercel Geist / Radix UI Button Primitive
 * ============================================================================
 */

export type ButtonSize = 'M' | 'S' | 'SM' | 'XS';

export type ButtonIntent =
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'critical'
  | 'positive'
  | 'underline';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly size?: ButtonSize;
  readonly intent?: ButtonIntent;
  readonly leadingIcon?: ReactNode;
  readonly trailingIcon?: ReactNode;
  readonly active?: boolean;
  readonly loading?: boolean;
  readonly loadingText?: string;
  readonly fullWidth?: boolean;
  readonly iconOnly?: boolean;
}

const SIZE_CLASS_MAP: Readonly<Record<ButtonSize, string>> = Object.freeze({
  M: 'ui-btn-m',
  S: 'ui-btn-s',
  SM: 'ui-btn-sm',
  XS: 'ui-btn-xs',
});

export const Button = React.memo(
  forwardRef<HTMLButtonElement, ButtonProps>(function Button(
    {
      size = 'M',
      intent = 'primary',
      leadingIcon,
      trailingIcon,
      active = false,
      loading = false,
      loadingText,
      fullWidth = false,
      iconOnly,
      type = 'button',
      disabled = false,
      className = '',
      children,
      ...rest
    },
    ref
  ) {
    const isDisabled = disabled || loading;
    const labelContent = loading && loadingText ? loadingText : children;
    const hasLabel =
      labelContent !== undefined &&
      labelContent !== null &&
      typeof labelContent !== 'boolean' &&
      labelContent !== '';

    const isIconOnly =
      iconOnly ?? (!hasLabel && Boolean(leadingIcon || trailingIcon || loading));

    const classes = [
      'ui-btn',
      SIZE_CLASS_MAP[size] ?? 'ui-btn-m',
      `ui-btn-intent-${intent}`,
      active ? 'is-active' : '',
      loading ? 'is-loading' : '',
      fullWidth ? 'is-full' : '',
      isIconOnly ? 'is-icon-only' : '',
      className,
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <button
        ref={ref}
        type={type}
        disabled={isDisabled}
        aria-busy={loading || undefined}
        className={classes}
        {...rest}
      >
        {loading ? (
          <span className="ui-btn-spinner" aria-hidden="true" />
        ) : (
          leadingIcon && (
            <span className="ui-btn-icon-leading" aria-hidden="true">
              {leadingIcon}
            </span>
          )
        )}
        {hasLabel && <span className="ui-btn-label">{labelContent}</span>}
        {!loading && trailingIcon && (
          <span className="ui-btn-icon-trailing" aria-hidden="true">
            {trailingIcon}
          </span>
        )}
      </button>
    );
  })
);

Button.displayName = 'Button';

export default Button;