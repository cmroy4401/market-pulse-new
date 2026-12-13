// src/SHARED_LIB/THEME/USE_THEME.ts

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
} from 'react';
import {
  applyTheme,
  getTheme,
  initTheme,
  readStoredTheme,
  subscribeTheme,
  toggleTheme,
  type ThemeMode,
} from './APPLY_THEME';

export type { ThemeMode };

/**
 * ============================================================================
 * REACTIVE THEME SUBSCRIPTION HOOKS (REACT 19 CONCURRENT-SAFE)
 * Single Responsibility: Subscribe React components to the imperative theme
 * engine with zero context-provider re-render cascades and pre-paint boot
 * hydration.
 * Zero direct DOM manipulation (delegated strictly to APPLY_THEME.ts).
 * ============================================================================
 */

export interface ThemeController {
  readonly theme: ThemeMode;
  readonly isDark: boolean;
  readonly isLight: boolean;
  readonly setTheme: (next: ThemeMode, persist?: boolean) => void;
  readonly toggle: (persist?: boolean) => ThemeMode;
  readonly syncStored: (defaultTheme?: ThemeMode) => ThemeMode;
}

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * Module-level stable server snapshot (prevents per-render closure allocation).
 */
const getServerThemeSnapshot = (): ThemeMode => 'dark';

/**
 * Atomic subscription to the active document theme ('light' | 'dark').
 * Only components that call this hook re-render when the theme changes.
 */
export function useTheme(): ThemeMode {
  return useSyncExternalStore(
    subscribeTheme,
    getTheme,
    getServerThemeSnapshot
  );
}

/**
 * Lightweight boolean selector for canvas renderers and UI badges.
 */
export function useIsDarkTheme(): boolean {
  return useTheme() === 'dark';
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

  const syncStored = useCallback((defaultTheme: ThemeMode = 'dark'): ThemeMode => {
    const stored = readStoredTheme(defaultTheme);
    applyTheme(stored, false);
    return stored;
  }, []);

  return useMemo(
    () => ({
      theme,
      isDark: theme === 'dark',
      isLight: theme === 'light',
      setTheme,
      toggle,
      syncStored,
    }),
    [theme, setTheme, toggle, syncStored]
  );
}

/**
 * Pre-paint declarative initializer for App or route-scoped theme containers.
 * Optionally restores a specified theme mode (e.g. 'dark') upon unmount.
 */
export function useInitTheme(
  defaultTheme: ThemeMode = 'dark',
  restoreOnUnmount?: ThemeMode
): void {
  useIsomorphicLayoutEffect(() => {
    initTheme(defaultTheme);
    return () => {
      if (restoreOnUnmount) {
        applyTheme(restoreOnUnmount, false);
      }
    };
  }, [defaultTheme, restoreOnUnmount]);
}