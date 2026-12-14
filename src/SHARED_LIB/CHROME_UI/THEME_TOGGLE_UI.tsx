// src/SHARED_LIB/CHROME_UI/THEME_TOGGLE_UI.tsx

import React, {
  forwardRef,
  type ButtonHTMLAttributes,
  type MouseEvent,
} from 'react';
import { applyTheme } from '../THEME/APPLY_THEME';
import { useTheme, type ThemeMode } from '../THEME/USE_THEME';
import './THEME_TOGGLE.css';

/**
 * ============================================================================
 * SHARED THEME TOGGLE SWITCH COMPONENT
 * Single Responsibility: Accessible dark/light switch subscribed directly to
 * SHARED_LIB/THEME with safe event composition and ref forwarding.
 * ============================================================================
 */

export type ThemeToggleSize = 'sm' | 'md' | 'lg';

export interface ThemeToggleProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'value' | 'onChange'> {
  /** Omit to follow the shared document theme store automatically. */
  readonly value?: ThemeMode;
  /** Optional custom handler; defaults to applying the theme via APPLY_THEME.ts. */
  readonly onChange?: (theme: ThemeMode) => void;
  /** sm (24px), md (30px), lg (36px). Default: 'md'. */
  readonly size?: ThemeToggleSize;
  /** Accessible name stem — active state ('dark' | 'light') is appended. */
  readonly label?: string;
}

export const ThemeToggle = React.memo(
  forwardRef<HTMLButtonElement, ThemeToggleProps>(function ThemeToggle(
    {
      value: valueProp,
      onChange,
      size = 'md',
      label = 'Theme',
      className = '',
      disabled = false,
      onClick,
      ...rest
    },
    ref
  ) {
    const storedTheme = useTheme();
    const isDark = (valueProp ?? storedTheme) === 'dark';

    const handleClick = (event: MouseEvent<HTMLButtonElement>): void => {
      onClick?.(event);
      if (event.defaultPrevented || disabled) return;

      const next: ThemeMode = isDark ? 'light' : 'dark';
      if (onChange) {
        onChange(next);
      } else {
        applyTheme(next);
      }
    };

    const classes = [
      'ui-theme',
      `is-${size}`,
      isDark ? 'is-dark' : 'is-light',
      className,
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <button
        ref={ref}
        type="button"
        role="switch"
        aria-checked={isDark}
        aria-label={`${label}: ${isDark ? 'dark' : 'light'}`}
        title={isDark ? 'Switch to light' : 'Switch to dark'}
        disabled={disabled}
        className={classes}
        onClick={handleClick}
        {...rest}
      >
        <span className="ui-theme__track">
          <i className="ui-theme__knob" aria-hidden="true">
            <svg
              className="ui-theme__knob-mark"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              focusable="false"
            >
              {isDark ? (
                <path d="M20.4 14.2A8.5 8.5 0 0 1 9.8 3.6a8.5 8.5 0 1 0 10.6 10.6Z" />
              ) : (
                <>
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
                </>
              )}
            </svg>
          </i>
        </span>
      </button>
    );
  })
);

ThemeToggle.displayName = 'ThemeToggle';

export default ThemeToggle;