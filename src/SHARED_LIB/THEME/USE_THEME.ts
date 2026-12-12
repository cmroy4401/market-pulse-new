// src/SHARED_LIB/THEME/USE_THEME.ts

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import {
  applyTheme,
  getTheme,
  subscribeTheme,
  toggleTheme,
  type ThemeMode,
} from './APPLY_THEME';

export type { ThemeMode };

/**
 * ============================================================================
 * REACTIVE THEME SUBSCRIPTION HOOKS (REACT 19 CONCURRENT-SAFE)
 * Single Responsibility: Subscribe React components to the imperative theme
 * engine with zero context-provider re-render cascades.
 * Zero direct DOM manipulation (delegated strictly to APPLY_THEME.ts).
 * ============================================================================
 */

export interface ThemeController {
  readonly theme: ThemeMode;
  readonly isDark: boolean;
  readonly isLight: boolean;
  readonly setTheme: (next: ThemeMode, persist?: boolean) => void;
  readonly toggle: (persist?: boolean) => ThemeMode;
}

/**
 * Module-level stable server snapshot (prevents per-render closure allocation).
 */
const getServerThemeSnapshot = (): ThemeMode => 'dark';

/**
 * Atomic subscription to the active document theme ('light' | 'dark').
 * Only components that call this hook re-render on theme change.
 */
export function useTheme(): ThemeMode {
  return useSyncExternalStore(
    subscribeTheme,
    getTheme,
    getServerThemeSnapshot
  );
}

/**
 * Full theme controller hook returning memoized state flags and stable actions.
 */
export function useThemeController(): ThemeController {
  const theme = useTheme();

  const setTheme = useCallback((next: ThemeMode, persist = true): void => {
    applyTheme(next, persist);
  }, []);

  const toggle = useCallback((persist = true): ThemeMode => {
    return toggleTheme(persist);
  }, []);

  return useMemo(
    () => ({
      theme,
      isDark: theme === 'dark',
      isLight: theme === 'light',
      setTheme,
      toggle,
    }),
    [theme, setTheme, toggle]
  );
}