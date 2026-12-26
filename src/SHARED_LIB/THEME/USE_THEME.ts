// src/SHARED_LIB/THEME/USE_THEME.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/THEME/USE_THEME.ts — STEP 02 (FILE 13/37)
 * REACT 19 CONCURRENT-SAFE THEME HOOKS, SLICE SELECTORS & CANVAS BRIDGE
 * ============================================================================
 *
 * Single Responsibility:
 *   Pure React 19 subscription and lifecycle bindings over `APPLY_THEME.ts`:
 *     - Zero direct DOM, storage, matchMedia, or BroadcastChannel manipulation
 *       (100% delegated to `APPLY_THEME.ts` under 1 File = 1 Job).
 *     - Tearing-free `useSyncExternalStore` hooks with module-level frozen
 *       server snapshots (`useTheme`, `useIsDarkTheme`, `useThemePreference`,
 *       `useThemeSnapshot`, `useThemeCanvasPalette`, `useThemeCssVar`).
 *     - Equality-guarded slice selectors (`useThemeSelector`,
 *       `useThemePaletteSelector`) preventing unnecessary component re-renders.
 *     - Zero-re-render latest-ref imperative listener (`useThemeChangeEffect`)
 *       for 60fps HTML5 Canvas and WebGL chart layers.
 *     - Zero-effect hydration guard (`useThemeHydrated`), full memoized
 *       controller (`useThemeController`), and StrictMode-safe pre-paint
 *       initializer (`useInitTheme`).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  External theme store APIs from `./APPLY_THEME`.
 *   - Exports: Re-exported types (`ThemeMode`, `ThemePreference`,
 *              `ThemeSource`, `ThemeSnapshot`, `ThemeCanvasPalette`,
 *              `ApplyThemeOptions`), local types (`ThemeEqualityFn`,
 *              `ThemeChangeCallback`, `UseThemeChangeEffectOptions`,
 *              `UseInitThemeOptions`, `ThemeController`), and hooks
 *              (`useTheme`, `useIsDarkTheme`, `useThemePreference`,
 *              `useThemeSnapshot`, `useThemeSelector`,
 *              `useThemeCanvasPalette`, `useThemePaletteSelector`,
 *              `useThemeCssVar`, `useThemeChangeEffect`, `useThemeHydrated`,
 *              `useThemeController`, `useInitTheme`).
 *   - State:   Zero module-level mutable state; only frozen SSR snapshot
 *              constants and hook-local memoization refs.
 *
 * Connected Modules:
 *   - Imports: `react`, `./APPLY_THEME`.
 *   - Used by: `THEME/index.ts`, `CHROME_UI/THEME_TOGGLE_UI.tsx`,
 *              `HEADER_SHELL/`, `PROFILE_PAGE/`, `AI_AGENTS/WIDGETS/`,
 *              `CHART_PAGE/`, and `src/App.tsx` via `@/SHARED_LIB`.
 * ============================================================================
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';
import {
  DEFAULT_DARK_CANVAS_PALETTE,
  THEME_PREFERENCES,
  applyTheme,
  applyThemePreference,
  clearStoredTheme,
  getTheme,
  getThemePreference,
  getThemeSnapshot,
  initTheme,
  readStoredThemePreference,
  readThemeCanvasPalette,
  readThemeCssVar,
  subscribeTheme,
  subscribeThemePalette,
  toggleTheme,
  type ApplyThemeOptions,
  type ThemeCanvasPalette,
  type ThemeMode,
  type ThemePreference,
  type ThemeSnapshot,
  type ThemeSource,
} from './APPLY_THEME';

export type {
  ApplyThemeOptions,
  ThemeCanvasPalette,
  ThemeMode,
  ThemePreference,
  ThemeSnapshot,
  ThemeSource,
};

/** Custom comparator used by slice selector hooks (default: `Object.is`). */
export type ThemeEqualityFn<T> = (prev: T, next: T) => boolean;

/** Imperative callback invoked on theme/palette swaps without React re-renders. */
export type ThemeChangeCallback = (
  palette: Readonly<ThemeCanvasPalette>,
  snapshot: ThemeSnapshot
) => void;

export interface UseThemeChangeEffectOptions {
  /** Fire once on mount with current palette & snapshot (default: `false`). */
  readonly fireImmediately?: boolean;
  /** Also fire on preference changes when resolved mode stays unchanged (default: `false`). */
  readonly includePreferenceChanges?: boolean;
  /** Enable or pause subscription dynamically without unmounting (default: `true`). */
  readonly enabled?: boolean;
}

export interface UseInitThemeOptions {
  /** Temporarily enforce a specific mode without persisting to storage. */
  readonly overrideMode?: ThemeMode;
  /** Explicit mode restored cleanly when this scope unmounts. */
  readonly restoreOnUnmount?: ThemeMode;
  /** Restore whatever user preference was active prior to mount on unmount. */
  readonly restorePreviousOnUnmount?: boolean;
}

export interface ThemeController {
  readonly theme: ThemeMode;
  readonly preference: ThemePreference;
  readonly systemTheme: ThemeMode;
  readonly source: ThemeSource;
  readonly isDark: boolean;
  readonly isLight: boolean;
  readonly isSystem: boolean;
  readonly setTheme: (
    next: ThemeMode,
    persistOrOptions?: boolean | ApplyThemeOptions
  ) => void;
  readonly setPreference: (
    next: ThemePreference,
    persistOrOptions?: boolean | ApplyThemeOptions
  ) => ThemeMode;
  readonly toggle: (persist?: boolean) => ThemeMode;
  readonly cyclePreference: (persist?: boolean) => ThemeMode;
  readonly syncStored: (defaultTheme?: ThemeMode) => ThemeMode;
  readonly clearTheme: (fallbackPreference?: ThemePreference) => ThemeMode;
}

type SliceCache<TSource, TSelected> =
  | { readonly initialized: false }
  | {
      readonly initialized: true;
      readonly source: TSource;
      readonly selector: (source: TSource) => TSelected;
      readonly equalityFn: ThemeEqualityFn<TSelected>;
      readonly selection: TSelected;
    };

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const EMPTY_INIT_OPTIONS: Readonly<UseInitThemeOptions> = Object.freeze({});

const SERVER_THEME_SNAPSHOT: Readonly<ThemeSnapshot> = Object.freeze({
  theme: 'dark',
  preference: 'dark',
  systemTheme: 'dark',
  isDark: true,
  isLight: false,
  source: 'init',
});

const getServerThemeSnapshot = (): ThemeMode => 'dark';
const getServerPreferenceSnapshot = (): ThemePreference => 'dark';
const getServerFullSnapshot = (): ThemeSnapshot => SERVER_THEME_SNAPSHOT;
const getClientPaletteSnapshot = (): Readonly<ThemeCanvasPalette> =>
  readThemeCanvasPalette(false);
const getServerPaletteSnapshot = (): Readonly<ThemeCanvasPalette> =>
  DEFAULT_DARK_CANVAS_PALETTE;

const subscribeHydrationNoop = (): (() => void) => () => {};
const getClientHydratedSnapshot = (): boolean => true;
const getServerHydratedSnapshot = (): boolean => false;

function defaultEqualityFn<T>(prev: T, next: T): boolean {
  return Object.is(prev, next);
}

/**
 * Internal cached slice helper matching `useSyncExternalStore` referential
 * stability guarantees without requiring external selector packages.
 */
function useExternalStoreSlice<TSource, TSelected>(
  subscribe: (listener: () => void) => () => void,
  getSource: () => TSource,
  getServerSource: () => TSource,
  selector: (source: TSource) => TSelected,
  equalityFn: ThemeEqualityFn<TSelected>
): TSelected {
  const clientCacheRef = useRef<SliceCache<TSource, TSelected>>({
    initialized: false,
  });
  const serverCacheRef = useRef<SliceCache<TSource, TSelected>>({
    initialized: false,
  });

  const getSelectedClient = useCallback((): TSelected => {
    const nextSource = getSource();
    const cache = clientCacheRef.current;

    if (
      cache.initialized &&
      Object.is(cache.source, nextSource) &&
      cache.selector === selector &&
      cache.equalityFn === equalityFn
    ) {
      return cache.selection;
    }

    const nextSelection = selector(nextSource);

    if (cache.initialized && equalityFn(cache.selection, nextSelection)) {
      clientCacheRef.current = {
        initialized: true,
        source: nextSource,
        selector,
        equalityFn,
        selection: cache.selection,
      };
      return cache.selection;
    }

    clientCacheRef.current = {
      initialized: true,
      source: nextSource,
      selector,
      equalityFn,
      selection: nextSelection,
    };
    return nextSelection;
  }, [getSource, selector, equalityFn]);

  const getSelectedServer = useCallback((): TSelected => {
    const serverSource = getServerSource();
    const cache = serverCacheRef.current;

    if (
      cache.initialized &&
      Object.is(cache.source, serverSource) &&
      cache.selector === selector &&
      cache.equalityFn === equalityFn
    ) {
      return cache.selection;
    }

    const nextSelection = selector(serverSource);
    serverCacheRef.current = {
      initialized: true,
      source: serverSource,
      selector,
      equalityFn,
      selection: nextSelection,
    };
    return nextSelection;
  }, [getServerSource, selector, equalityFn]);

  return useSyncExternalStore(subscribe, getSelectedClient, getSelectedServer);
}
/**
 * Atomic subscription to the active resolved document theme (`'light' | 'dark'`).
 * Only components calling this hook re-render when the active theme flips.
 */
export function useTheme(): ThemeMode {
  return useSyncExternalStore(
    subscribeTheme,
    getTheme,
    getServerThemeSnapshot
  );
}

/**
 * Lightweight boolean selector for canvas renderers, icons, and UI badges.
 */
export function useIsDarkTheme(): boolean {
  return useTheme() === 'dark';
}

/**
 * Atomic subscription to the user's stored preference (`'dark' | 'light' | 'system'`).
 */
export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(
    subscribeTheme,
    getThemePreference,
    getServerPreferenceSnapshot
  );
}

/**
 * Atomic subscription to the full frozen `ThemeSnapshot` (`theme`, `preference`,
 * `systemTheme`, `isDark`, `isLight`, `source`).
 */
export function useThemeSnapshot(): ThemeSnapshot {
  return useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getServerFullSnapshot
  );
}

/**
 * Equality-guarded selector over `ThemeSnapshot`. Re-renders the caller only
 * when the selected slice changes according to `equalityFn` (default `Object.is`).
 */
export function useThemeSelector<TSelected>(
  selector: (snapshot: ThemeSnapshot) => TSelected,
  equalityFn: ThemeEqualityFn<TSelected> = defaultEqualityFn
): TSelected {
  return useExternalStoreSlice(
    subscribeTheme,
    getThemeSnapshot,
    getServerFullSnapshot,
    selector,
    equalityFn
  );
}

/**
 * Zero-thrash subscription to the frozen 60fps `ThemeCanvasPalette` bound
 * strictly to resolved mode changes (`subscribeThemePalette`).
 */
export function useThemeCanvasPalette(): Readonly<ThemeCanvasPalette> {
  return useSyncExternalStore(
    subscribeThemePalette,
    getClientPaletteSnapshot,
    getServerPaletteSnapshot
  );
}

/**
 * Equality-guarded selector over `ThemeCanvasPalette` so individual widgets or
 * chart indicators only re-render when their specific color token changes.
 */
export function useThemePaletteSelector<TSelected>(
  selector: (palette: Readonly<ThemeCanvasPalette>) => TSelected,
  equalityFn: ThemeEqualityFn<TSelected> = defaultEqualityFn
): TSelected {
  return useExternalStoreSlice(
    subscribeThemePalette,
    getClientPaletteSnapshot,
    getServerPaletteSnapshot,
    selector,
    equalityFn
  );
}

/**
 * Reactive reader for any `:root` CSS custom property (e.g. `'--accent'`,
 * `'--chart-grid'`), ideal for SVG gauges, radars, and custom overlays.
 */
export function useThemeCssVar(varName: string, fallback = ''): string {
  const getClientValue = useCallback(
    (): string => readThemeCssVar(varName, fallback),
    [varName, fallback]
  );
  const getServerValue = useCallback((): string => fallback, [fallback]);

  return useSyncExternalStore(
    subscribeThemePalette,
    getClientValue,
    getServerValue
  );
}

/**
 * Zero-re-render imperative subscription for HTML5 Canvas / WebGL render loops.
 * Keeps the latest callback in a ref so inline arrow functions never trigger
 * unsubscribe/resubscribe churn.
 */
export function useThemeChangeEffect(
  callback: ThemeChangeCallback,
  fireImmediatelyOrOptions: boolean | UseThemeChangeEffectOptions = false
): void {
  const callbackRef = useRef<ThemeChangeCallback>(callback);
  const options =
    typeof fireImmediatelyOrOptions === 'boolean'
      ? { fireImmediately: fireImmediatelyOrOptions }
      : fireImmediatelyOrOptions;

  const fireImmediately = options.fireImmediately ?? false;
  const includePreferenceChanges = options.includePreferenceChanges ?? false;
  const enabled = options.enabled ?? true;

  useIsomorphicLayoutEffect(() => {
    callbackRef.current = callback;
  }, [callback]);

  useEffect(() => {
    if (!enabled) return;

    const invoke = (): void => {
      callbackRef.current(readThemeCanvasPalette(false), getThemeSnapshot());
    };

    if (fireImmediately) {
      invoke();
    }

    const subscribe = includePreferenceChanges
      ? subscribeTheme
      : subscribeThemePalette;

    return subscribe(invoke);
  }, [enabled, fireImmediately, includePreferenceChanges]);
}

/**
 * Zero-effect React 19 hydration guard: returns `false` during SSR/pre-hydration
 * and `true` on the client without triggering a secondary `useEffect` cascade.
 */
export function useThemeHydrated(): boolean {
  return useSyncExternalStore(
    subscribeHydrationNoop,
    getClientHydratedSnapshot,
    getServerHydratedSnapshot
  );
}

/**
 * Full memoized theme controller exposing reactive flags and referentially
 * stable actions for `HEADER_SHELL`, `CHROME_UI/THEME_TOGGLE_UI`, and
 * `PROFILE_PAGE` (100% backward compatible with legacy callers).
 */
export function useThemeController(): ThemeController {
  const snapshot = useThemeSnapshot();

  const setTheme = useCallback(
    (next: ThemeMode, persistOrOptions: boolean | ApplyThemeOptions = true): void => {
      applyTheme(next, persistOrOptions);
    },
    []
  );

  const setPreference = useCallback(
    (
      next: ThemePreference,
      persistOrOptions: boolean | ApplyThemeOptions = true
    ): ThemeMode => {
      return applyThemePreference(next, persistOrOptions);
    },
    []
  );

  const toggle = useCallback((persist = true): ThemeMode => {
    return toggleTheme(persist);
  }, []);

  const cyclePreference = useCallback((persist = true): ThemeMode => {
    const current = getThemePreference();
    const currentIndex = THEME_PREFERENCES.indexOf(current);
    const nextPreference =
      THEME_PREFERENCES[(currentIndex + 1) % THEME_PREFERENCES.length] ?? 'dark';
    return applyThemePreference(nextPreference, persist);
  }, []);

  const syncStored = useCallback((defaultTheme: ThemeMode = 'dark'): ThemeMode => {
    const storedPreference = readStoredThemePreference(defaultTheme);
    return applyThemePreference(storedPreference, {
      persist: false,
      broadcast: false,
      freezeTransitions: false,
      source: 'init',
    });
  }, []);

  const clearTheme = useCallback(
    (fallbackPreference: ThemePreference = 'dark'): ThemeMode => {
      return clearStoredTheme(fallbackPreference);
    },
    []
  );

  return useMemo(
    () => ({
      theme: snapshot.theme,
      preference: snapshot.preference,
      systemTheme: snapshot.systemTheme,
      source: snapshot.source,
      isDark: snapshot.isDark,
      isLight: snapshot.isLight,
      isSystem: snapshot.preference === 'system',
      setTheme,
      setPreference,
      toggle,
      cyclePreference,
      syncStored,
      clearTheme,
    }),
    [
      snapshot,
      setTheme,
      setPreference,
      toggle,
      cyclePreference,
      syncStored,
      clearTheme,
    ]
  );
}

function normalizeInitOptions(
  restoreOnUnmountOrOptions?: ThemeMode | UseInitThemeOptions
): UseInitThemeOptions {
  if (typeof restoreOnUnmountOrOptions === 'string') {
    return { restoreOnUnmount: restoreOnUnmountOrOptions };
  }
  return restoreOnUnmountOrOptions ?? EMPTY_INIT_OPTIONS;
}

/**
 * Pre-paint declarative initializer for `App` or route-scoped theme containers.
 * Safe under React 19 StrictMode: restoration runs synchronously before paint
 * without mutating persisted storage or broadcasting cross-tab churn.
 */
export function useInitTheme(
  defaultTheme: ThemeMode = 'dark',
  restoreOnUnmountOrOptions?: ThemeMode | UseInitThemeOptions
): void {
  const options = normalizeInitOptions(restoreOnUnmountOrOptions);
  const overrideMode = options.overrideMode;
  const restoreOnUnmount = options.restoreOnUnmount;
  const restorePreviousOnUnmount = options.restorePreviousOnUnmount ?? false;

  useIsomorphicLayoutEffect(() => {
    const previousPreference = getThemePreference();

    if (overrideMode !== undefined) {
      applyTheme(overrideMode, {
        persist: false,
        broadcast: false,
        freezeTransitions: false,
        source: 'init',
      });
    } else {
      initTheme(defaultTheme);
    }

    return () => {
      if (restoreOnUnmount !== undefined) {
        applyTheme(restoreOnUnmount, {
          persist: false,
          broadcast: false,
          freezeTransitions: false,
          source: 'init',
        });
      } else if (restorePreviousOnUnmount) {
        applyThemePreference(previousPreference, {
          persist: false,
          broadcast: false,
          freezeTransitions: false,
          source: 'init',
        });
      }
    };
  }, [defaultTheme, overrideMode, restoreOnUnmount, restorePreviousOnUnmount]);
}
