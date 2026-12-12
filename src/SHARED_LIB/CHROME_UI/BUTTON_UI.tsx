// src/SHARED_LIB/CHROME_UI/BUTTON_UI.tsx

import React, { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import './Button.css';

/**
 * ============================================================================
 * SHARED DESIGN-SYSTEM BUTTON COMPONENT
 * Single Responsibility: Accessible, ref-forwarding, memoized button primitive
 * supporting M/S scale, semantic intents, icons, active state, and loading guard.
 * ============================================================================
 */

export type ButtonSize = 'M' | 'S';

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
  readonly fullWidth?: boolean;
}

export const Button = React.memo(
  forwardRef<HTMLButtonElement, ButtonProps>(function Button(
    {
      size = 'M',
      intent = 'primary',
      leadingIcon,
      trailingIcon,
      active = false,
      loading = false,
      fullWidth = false,
      type = 'button',
      disabled = false,
      className = '',
      children,
      ...rest
    },
    ref
  ) {
    const isDisabled = disabled || loading;

    const classes = [
      'ui-btn',
      size === 'M' ? 'ui-btn-m' : 'ui-btn-s',
      `ui-btn-intent-${intent}`,
      active ? 'is-active' : '',
      loading ? 'is-loading' : '',
      fullWidth ? 'is-full' : '',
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
        {children && <span className="ui-btn-label">{children}</span>}
        {trailingIcon && (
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