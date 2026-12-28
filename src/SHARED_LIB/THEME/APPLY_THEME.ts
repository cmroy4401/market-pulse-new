// src/SHARED_LIB/THEME/APPLY_THEME.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/THEME/APPLY_THEME.ts — STEP 02 (FILE 12/37)
 * ZERO-JANK DOCUMENT THEME ENGINE, CROSS-TAB SYNC & 60FPS CANVAS PALETTE BRIDGE
 * ============================================================================
 *
 * Single Responsibility:
 *   Imperative, React-free theme authority for Stock Pulse:
 *     - Synchronizes `document.documentElement.dataset.theme` (`'dark'|'light'`),
 *       `.dark` class, `style.colorScheme`, and `meta[name="theme-color"]`
 *       (`#000000` dark / `#FFFFFF` light) atomically before paint.
 *     - Prevents theme-switch visual flicker via double-rAF + 120ms safety
 *       timeout `data-theme-switching` transition freeze with instant
 *       `visibilitychange` cleanup so background tabs never stick frozen.
 *     - Supports explicit `'light' | 'dark'` modes plus live `'system'` OS
 *       tracking (`matchMedia`), resilient `localStorage` persistence with
 *       separate runtime vs persisted in-memory fallbacks (Node/Termux safe),
 *       and dual cross-tab sync (`BroadcastChannel` + `storage` events).
 *     - Provides a theme-cached, zero-thrash `ThemeCanvasPalette` bridge
 *       reading `src/STYLES_LIB/COLOUR_SYSTEM.css` tokens in a single
 *       `getComputedStyle` pass for 60fps HTML5 Canvas charts.
 *     - Exposes `buildThemeBootScript()` for zero-FOUC `<head>` hydration and
 *       deterministic `disposeThemeEngine()` listener teardown.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  Browser DOM (`document`, `window`, `localStorage`, `matchMedia`,
 *              `BroadcastChannel`) with full SSR/Node fallback safety.
 *   - Exports: `THEME_STORAGE_KEY`, `THEME_CHANNEL_NAME`, `THEME_MODES`,
 *              `THEME_PREFERENCES`, `THEME_META_COLORS`,
 *              `DEFAULT_DARK_CANVAS_PALETTE`, `DEFAULT_LIGHT_CANVAS_PALETTE`,
 *              `ThemeMode`, `ThemePreference`, `ThemeSource`, `ThemeSnapshot`,
 *              `ThemeCanvasPalette`, `ApplyThemeOptions`, `isValidTheme`,
 *              `isValidThemePreference`, `getSystemTheme`, `getTheme`,
 *              `getThemePreference`, `getThemeSnapshot`, `readStoredTheme`,
 *              `readStoredThemePreference`, `clearStoredTheme`,
 *              `subscribeTheme`, `subscribeThemePalette`, `applyTheme`,
 *              `applyThemePreference`, `initTheme`, `toggleTheme`,
 *              `readThemeCssVar`, `readThemeCanvasPalette`,
 *              `invalidateThemePaletteCache`, `buildThemeBootScript`,
 *              `disposeThemeEngine`.
 *   - State:   Module-scoped runtime/persisted theme refs, frozen snapshot &
 *              canvas palette caches, bounded listener sets, pending rAF/timer
 *              handles, and attached browser sync listeners (all cleared via
 *              `disposeThemeEngine()`).
 *
 * Connected Modules:
 *   - Imports: None (zero React / zero external dependencies).
 *   - Used by: `USE_THEME.ts`, `THEME/index.ts`, `CHROME_UI/THEME_TOGGLE_UI.tsx`,
 *              `HEADER_SHELL/`, `PROFILE_PAGE/`, `CHART_PAGE/` canvas layers,
 *              and `src/main.tsx` via `@/SHARED_LIB`.
 * ============================================================================
 */

export type ThemeMode = 'light' | 'dark';
export type ThemePreference = ThemeMode | 'system';
export type ThemeSource =
  | 'init'
  | 'user'
  | 'storage'
  | 'broadcast'
  | 'system'
  | 'reset';

export interface ThemeSnapshot {
  readonly theme: ThemeMode;
  readonly preference: ThemePreference;
  readonly systemTheme: ThemeMode;
  readonly isDark: boolean;
  readonly isLight: boolean;
  readonly source: ThemeSource;
}

export interface ApplyThemeOptions {
  /** Persist preference to `localStorage` (default: `true`). */
  readonly persist?: boolean;
  /** Broadcast update to sibling browser tabs (default: matches `persist`). */
  readonly broadcast?: boolean;
  /** Temporarily freeze CSS transitions during mode swap (default: `true`). */
  readonly freezeTransitions?: boolean;
  /** Telemetry/diagnostic origin of this theme mutation (default: `'user'`). */
  readonly source?: ThemeSource;
}

export interface ThemeCanvasPalette {
  readonly mode: ThemeMode;
  readonly bg: string;
  readonly bgSubtle: string;
  readonly surface: string;
  readonly surfaceRaised: string;
  readonly surfaceHigh: string;
  readonly text: string;
  readonly textMuted: string;
  readonly textSubtle: string;
  readonly line: string;
  readonly lineStrong: string;
  readonly chartBg: string;
  readonly chartPanel: string;
  readonly chartGrid: string;
  readonly chartAxis: string;
  readonly chartTooltipBg: string;
  readonly chartTooltipBorder: string;
  readonly candleUp: string;
  readonly candleDown: string;
  readonly volUp: string;
  readonly volDown: string;
  readonly up: string;
  readonly down: string;
  readonly upInk: string;
  readonly downInk: string;
  readonly accent: string;
  readonly accentText: string;
  readonly attentive: string;
}

/** Canonical `localStorage` key preserved for backward compatibility. */
export const THEME_STORAGE_KEY = 'preferredTheme';

/** BroadcastChannel name for instant cross-tab theme synchronization. */
export const THEME_CHANNEL_NAME = 'stock-pulse:theme-sync:v1';

/** Valid resolved document themes. */
export const THEME_MODES: readonly ThemeMode[] = Object.freeze([
  'dark',
  'light',
]);

/** Valid persisted user theme preferences (including OS-linked `'system'`). */
export const THEME_PREFERENCES: readonly ThemePreference[] = Object.freeze([
  'dark',
  'light',
  'system',
]);

/** Browser chrome / Android status-bar colors aligned with `COLOUR_SYSTEM.css`. */
export const THEME_META_COLORS: Readonly<Record<ThemeMode, string>> =
  Object.freeze({
    dark: '#000000',
    light: '#FFFFFF',
  });

/**
 * Exact fallback dark canvas palette matching `src/STYLES_LIB/COLOUR_SYSTEM.css`
 * (`:root[data-theme="dark"]`) for SSR, tests, or pre-stylesheet hydration.
 */
export const DEFAULT_DARK_CANVAS_PALETTE: Readonly<ThemeCanvasPalette> =
  Object.freeze({
    mode: 'dark',
    bg: '#000000',
    bgSubtle: '#1a1a1a',
    surface: '#171717',
    surfaceRaised: '#242424',
    surfaceHigh: '#272727',
    text: '#fafafa',
    textMuted: '#a3a3a3',
    textSubtle: '#8c8c8c',
    line: '#333333',
    lineStrong: '#535353',
    chartBg: '#171717',
    chartPanel: '#242424',
    chartGrid: 'rgba(250, 250, 250, 0.1)',
    chartAxis: '#a3a3a3',
    chartTooltipBg: '#272727',
    chartTooltipBorder: '#535353',
    candleUp: '#1fbf74',
    candleDown: '#e35650',
    volUp: '#0d5634',
    volDown: '#902824',
    up: '#40e897',
    down: '#ee807b',
    upInk: '#40e897',
    downInk: '#ee807b',
    accent: '#c80e7d',
    accentText: '#fea3e5',
    attentive: '#c5aa84',
  });

/**
 * Exact fallback light canvas palette matching `src/STYLES_LIB/COLOUR_SYSTEM.css`
 * (`:root[data-theme="light"]`) for SSR, tests, or pre-stylesheet hydration.
 */
export const DEFAULT_LIGHT_CANVAS_PALETTE: Readonly<ThemeCanvasPalette> =
  Object.freeze({
    mode: 'light',
    bg: '#ffffff',
    bgSubtle: '#f5f5f5',
    surface: '#ffffff',
    surfaceRaised: '#ffffff',
    surfaceHigh: '#ffffff',
    text: '#0f0f0f',
    textMuted: '#535353',
    textSubtle: '#6e6e6e',
    line: '#e2e2e2',
    lineStrong: '#d3d3d3',
    chartBg: '#ffffff',
    chartPanel: '#ffffff',
    chartGrid: 'rgba(15, 15, 15, 0.1)',
    chartAxis: '#535353',
    chartTooltipBg: '#ffffff',
    chartTooltipBorder: '#d3d3d3',
    candleUp: '#1fbf74',
    candleDown: '#c4342e',
    volUp: '#b5f5d6',
    volDown: '#fad0ce',
    up: '#08955a',
    down: '#c4342e',
    upInk: '#116a40',
    downInk: '#ae2c27',
    accent: '#66033c',
    accentText: '#66033c',
    attentive: '#976448',
  });

const FREEZE_SAFETY_TIMEOUT_MS = 120;
const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';
const INSTANCE_ID = `sp-theme-${Date.now().toString(36)}-${Math.random()
  .toString(36)
  .slice(2, 8)}`;

interface LegacyMediaQueryList {
  addListener(callback: (event: MediaQueryListEvent) => void): void;
  removeListener(callback: (event: MediaQueryListEvent) => void): void;
}

interface ThemeBroadcastPayload {
  readonly instanceId: string;
  readonly preference: ThemePreference;
  readonly theme: ThemeMode;
}

let activeTheme: ThemeMode = 'dark';
let activePreference: ThemePreference = 'dark';
let activeSource: ThemeSource = 'init';
let persistedPreferenceFallback: ThemePreference | null = null;

let outerFrameId = 0;
let innerFrameId = 0;
let safetyTimerId: ReturnType<typeof globalThis.setTimeout> | null = null;

let listenersAttached = false;
let broadcastChannel: BroadcastChannel | null = null;
let systemMediaQuery: MediaQueryList | null = null;

let storageHandlerRef: ((event: StorageEvent) => void) | null = null;
let visibilityHandlerRef: (() => void) | null = null;
let mediaChangeHandlerRef: ((event: MediaQueryListEvent) => void) | null = null;
let broadcastMessageHandlerRef:
  | ((event: MessageEvent<unknown>) => void)
  | null = null;

let cachedSnapshot: ThemeSnapshot | null = null;
let cachedPalette: Readonly<ThemeCanvasPalette> | null = null;
let cachedPaletteTheme: ThemeMode | null = null;

const themeListeners = new Set<() => void>();
const paletteListeners = new Set<() => void>();

/** Runtime guard validating `'light' | 'dark'`. */
export function isValidTheme(value: unknown): value is ThemeMode {
  return value === 'light' || value === 'dark';
}

/** Runtime guard validating `'light' | 'dark' | 'system'`. */
export function isValidThemePreference(
  value: unknown
): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasLegacyMediaListeners(
  mql: MediaQueryList
): mql is MediaQueryList & LegacyMediaQueryList {
  return (
    'addListener' in mql &&
    typeof mql.addListener === 'function' &&
    'removeListener' in mql &&
    typeof mql.removeListener === 'function'
  );
}
/**
 * Detects the operating system's current preferred color scheme safely.
 * Defaults to `'dark'` in non-browser or unsupported WebView environments.
 */
export function getSystemTheme(defaultTheme: ThemeMode = 'dark'): ThemeMode {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return defaultTheme;
  }
  try {
    return window.matchMedia(DARK_MEDIA_QUERY).matches ? 'dark' : 'light';
  } catch {
    return defaultTheme;
  }
}

function resolvePreferenceToMode(
  preference: ThemePreference,
  defaultTheme: ThemeMode = 'dark'
): ThemeMode {
  if (preference === 'system') {
    return getSystemTheme(defaultTheme);
  }
  return preference;
}

function writeStoredPreference(preference: ThemePreference): void {
  persistedPreferenceFallback = preference;
  if (typeof window === 'undefined') return;
  try {
    if (window.localStorage.getItem(THEME_STORAGE_KEY) !== preference) {
      window.localStorage.setItem(THEME_STORAGE_KEY, preference);
    }
  } catch {
    // Storage restricted (private mode / quota) — in-memory fallback retained.
  }
}

function notifySet(targets: ReadonlySet<() => void>): void {
  targets.forEach((listener) => {
    try {
      listener();
    } catch {
      // Isolate failing UI/canvas subscriber so engine remains healthy.
    }
  });
}

function cancelPendingRelease(): void {
  if (safetyTimerId !== null) {
    globalThis.clearTimeout(safetyTimerId);
    safetyTimerId = null;
  }
  if (typeof cancelAnimationFrame !== 'function') return;
  if (outerFrameId !== 0) {
    cancelAnimationFrame(outerFrameId);
    outerFrameId = 0;
  }
  if (innerFrameId !== 0) {
    cancelAnimationFrame(innerFrameId);
    innerFrameId = 0;
  }
}

function releaseTransitionFreeze(): void {
  cancelPendingRelease();
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (root.dataset.themeSwitching !== undefined) {
    void getComputedStyle(root).color;
    delete root.dataset.themeSwitching;
  }
}

function syncMetaThemeColor(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const metaColor = THEME_META_COLORS[theme];
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
    if (meta.getAttribute('content') !== metaColor) {
      meta.setAttribute('content', metaColor);
    }
  });
}

function syncRootDomAttributes(
  theme: ThemeMode,
  freezeTransitions: boolean
): boolean {
  if (typeof document === 'undefined') return false;

  const root = document.documentElement;
  const isDark = theme === 'dark';
  const alreadySynced =
    root.dataset.theme === theme &&
    root.style.colorScheme === theme &&
    root.classList.contains('dark') === isDark;

  if (alreadySynced) {
    syncMetaThemeColor(theme);
    return false;
  }

  cancelPendingRelease();

  const isVisible =
    typeof document.visibilityState !== 'string' ||
    document.visibilityState === 'visible';
  const shouldFreeze =
    freezeTransitions &&
    isVisible &&
    typeof requestAnimationFrame === 'function';

  if (shouldFreeze) {
    root.dataset.themeSwitching = '';
  } else {
    delete root.dataset.themeSwitching;
  }

  root.dataset.theme = theme;
  root.classList.toggle('dark', isDark);
  root.style.colorScheme = theme;
  syncMetaThemeColor(theme);

  if (shouldFreeze) {
    safetyTimerId = globalThis.setTimeout(
      releaseTransitionFreeze,
      FREEZE_SAFETY_TIMEOUT_MS
    );
    outerFrameId = requestAnimationFrame(() => {
      outerFrameId = 0;
      innerFrameId = requestAnimationFrame(() => {
        innerFrameId = 0;
        releaseTransitionFreeze();
      });
    });
  }

  return true;
}

function postCrossTabUpdate(preference: ThemePreference, theme: ThemeMode): void {
  if (!broadcastChannel) return;
  const payload: ThemeBroadcastPayload = {
    instanceId: INSTANCE_ID,
    preference,
    theme,
  };
  try {
    broadcastChannel.postMessage(payload);
  } catch {
    // Ignore closed/unsupported channel errors.
  }
}

function refreshSnapshotCache(
  theme: ThemeMode,
  preference: ThemePreference,
  source: ThemeSource
): ThemeSnapshot {
  const systemTheme = getSystemTheme();
  if (
    cachedSnapshot &&
    cachedSnapshot.theme === theme &&
    cachedSnapshot.preference === preference &&
    cachedSnapshot.systemTheme === systemTheme &&
    cachedSnapshot.source === source
  ) {
    return cachedSnapshot;
  }
  cachedSnapshot = Object.freeze({
    theme,
    preference,
    systemTheme,
    isDark: theme === 'dark',
    isLight: theme === 'light',
    source,
  });
  return cachedSnapshot;
}

function commitThemeState(
  nextPreference: ThemePreference,
  resolvedTheme: ThemeMode,
  options: {
    readonly persist: boolean;
    readonly broadcast: boolean;
    readonly freezeTransitions: boolean;
    readonly source: ThemeSource;
  }
): void {
  const prevTheme = activeTheme;
  const prevPreference = activePreference;

  if (options.persist) {
    writeStoredPreference(nextPreference);
  }

  activePreference = nextPreference;
  activeTheme = resolvedTheme;
  activeSource = options.source;

  const domMutated = syncRootDomAttributes(
    resolvedTheme,
    options.freezeTransitions
  );

  const themeChanged = prevTheme !== resolvedTheme || domMutated;
  const stateChanged = themeChanged || prevPreference !== nextPreference;

  if (themeChanged) {
    invalidateThemePaletteCache();
  }

  refreshSnapshotCache(activeTheme, activePreference, activeSource);

  if (options.broadcast && stateChanged) {
    postCrossTabUpdate(activePreference, activeTheme);
  }

  if (stateChanged) {
    notifySet(themeListeners);
  }
  if (themeChanged) {
    notifySet(paletteListeners);
  }
}

function attachEngineListeners(): void {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;

  storageHandlerRef = (event: StorageEvent): void => {
    if (event.key !== THEME_STORAGE_KEY) return;
    if (event.newValue === null) {
      persistedPreferenceFallback = null;
      return;
    }
    if (isValidThemePreference(event.newValue)) {
      persistedPreferenceFallback = event.newValue;
      const nextTheme = resolvePreferenceToMode(event.newValue);
      commitThemeState(event.newValue, nextTheme, {
        persist: false,
        broadcast: false,
        freezeTransitions: true,
        source: 'storage',
      });
    }
  };
  window.addEventListener('storage', storageHandlerRef);

  if (typeof document !== 'undefined') {
    visibilityHandlerRef = (): void => {
      if (document.visibilityState === 'hidden') {
        releaseTransitionFreeze();
      }
    };
    document.addEventListener('visibilitychange', visibilityHandlerRef);
  }

  if (typeof window.matchMedia === 'function') {
    try {
      systemMediaQuery = window.matchMedia(DARK_MEDIA_QUERY);
      mediaChangeHandlerRef = (event: MediaQueryListEvent): void => {
        if (activePreference !== 'system') {
          refreshSnapshotCache(activeTheme, activePreference, activeSource);
          return;
        }
        const nextTheme: ThemeMode = event.matches ? 'dark' : 'light';
        commitThemeState('system', nextTheme, {
          persist: false,
          broadcast: false,
          freezeTransitions: true,
          source: 'system',
        });
      };

      if (typeof systemMediaQuery.addEventListener === 'function') {
        systemMediaQuery.addEventListener('change', mediaChangeHandlerRef);
      } else if (hasLegacyMediaListeners(systemMediaQuery)) {
        systemMediaQuery.addListener(mediaChangeHandlerRef);
      }
    } catch {
      systemMediaQuery = null;
      mediaChangeHandlerRef = null;
    }
  }

  if (typeof BroadcastChannel === 'function') {
    try {
      broadcastChannel = new BroadcastChannel(THEME_CHANNEL_NAME);
      broadcastMessageHandlerRef = (event: MessageEvent<unknown>): void => {
        const data = event.data;
        if (!isPlainRecord(data)) return;
        if (data.instanceId === INSTANCE_ID) return;
        if (!isValidThemePreference(data.preference)) return;

        const nextTheme = isValidTheme(data.theme)
          ? data.theme
          : resolvePreferenceToMode(data.preference);

        persistedPreferenceFallback = data.preference;
        commitThemeState(data.preference, nextTheme, {
          persist: false,
          broadcast: false,
          freezeTransitions: true,
          source: 'broadcast',
        });
      };
      broadcastChannel.addEventListener('message', broadcastMessageHandlerRef);
    } catch {
      broadcastChannel = null;
      broadcastMessageHandlerRef = null;
    }
  }
}
/**
 * Reads the currently applied resolved document theme (`'dark' | 'light'`).
 * In browser environments `document.documentElement.dataset.theme` stays the
 * single source of truth; in SSR/Node tests the active runtime mode is returned.
 */
export function getTheme(): ThemeMode {
  if (typeof document === 'undefined') {
    return activeTheme;
  }
  const attr = document.documentElement.dataset.theme;
  if (attr === 'light' || attr === 'dark') {
    activeTheme = attr;
    return attr;
  }
  return activeTheme;
}

/** Returns the active user theme preference (`'dark' | 'light' | 'system'`). */
export function getThemePreference(): ThemePreference {
  return activePreference;
}

/**
 * Referentially stable immutable snapshot compatible with React 19
 * `useSyncExternalStore` (never allocates a new object unless state changed).
 */
export function getThemeSnapshot(): ThemeSnapshot {
  const currentTheme = getTheme();
  return refreshSnapshotCache(currentTheme, activePreference, activeSource);
}

/**
 * Reads the persisted theme preference (`'dark' | 'light' | 'system'`).
 * Falls back cleanly to in-memory storage when `localStorage` is restricted.
 */
export function readStoredThemePreference(
  defaultPreference: ThemePreference = 'dark'
): ThemePreference {
  if (typeof window === 'undefined') {
    return persistedPreferenceFallback ?? defaultPreference;
  }
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidThemePreference(raw)) {
      persistedPreferenceFallback = raw;
      return raw;
    }
  } catch {
    // Storage restricted — retain in-memory fallback.
  }
  return persistedPreferenceFallback ?? defaultPreference;
}

/**
 * Reads the persisted preference resolved to a concrete `ThemeMode`
 * (`'dark' | 'light'`), preserving 100% compatibility with existing callers.
 */
export function readStoredTheme(defaultTheme: ThemeMode = 'dark'): ThemeMode {
  const stored = readStoredThemePreference(defaultTheme);
  return resolvePreferenceToMode(stored, defaultTheme);
}

/**
 * Clears any persisted theme preference and resets the document to
 * `fallbackPreference` (default: `'dark'`).
 */
export function clearStoredTheme(
  fallbackPreference: ThemePreference = 'dark'
): ThemeMode {
  persistedPreferenceFallback = null;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(THEME_STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
  }
  attachEngineListeners();
  const nextTheme = resolvePreferenceToMode(fallbackPreference);
  commitThemeState(fallbackPreference, nextTheme, {
    persist: false,
    broadcast: true,
    freezeTransitions: true,
    source: 'reset',
  });
  return nextTheme;
}

/**
 * External-store compatible subscription for React hooks (`useSyncExternalStore`)
 * and imperative listeners reacting to theme or preference changes.
 */
export function subscribeTheme(listener: () => void): () => void {
  attachEngineListeners();
  themeListeners.add(listener);
  return () => {
    themeListeners.delete(listener);
  };
}

/**
 * Dedicated subscription fired only when the resolved `ThemeMode` (`dark`|`light`)
 * changes — ideal for 60fps HTML5 Canvas renderers repainting on mode swap.
 */
export function subscribeThemePalette(listener: () => void): () => void {
  attachEngineListeners();
  paletteListeners.add(listener);
  return () => {
    paletteListeners.delete(listener);
  };
}

function normalizeApplyOptions(
  persistOrOptions: boolean | ApplyThemeOptions
): {
  readonly persist: boolean;
  readonly broadcast: boolean;
  readonly freezeTransitions: boolean;
  readonly source: ThemeSource;
} {
  if (typeof persistOrOptions === 'boolean') {
    return {
      persist: persistOrOptions,
      broadcast: persistOrOptions,
      freezeTransitions: true,
      source: persistOrOptions ? 'user' : 'init',
    };
  }
  const persist = persistOrOptions.persist ?? true;
  return {
    persist,
    broadcast: persistOrOptions.broadcast ?? persist,
    freezeTransitions: persistOrOptions.freezeTransitions ?? true,
    source: persistOrOptions.source ?? 'user',
  };
}

/**
 * Applies a concrete `'light' | 'dark'` theme immediately to the document root
 * without waiting for a React render pass. Accepts either legacy boolean
 * `persist` or a full `ApplyThemeOptions` object.
 */
export function applyTheme(
  theme: ThemeMode,
  persistOrOptions: boolean | ApplyThemeOptions = true
): void {
  if (!isValidTheme(theme)) return;
  attachEngineListeners();
  const opts = normalizeApplyOptions(persistOrOptions);
  commitThemeState(theme, theme, opts);
}

/**
 * Applies a user preference (`'dark' | 'light' | 'system'`), resolving `'system'`
 * against `prefers-color-scheme` and keeping OS sync active.
 */
export function applyThemePreference(
  preference: ThemePreference,
  persistOrOptions: boolean | ApplyThemeOptions = true
): ThemeMode {
  if (!isValidThemePreference(preference)) {
    return getTheme();
  }
  attachEngineListeners();
  const opts = normalizeApplyOptions(persistOrOptions);
  const resolved = resolvePreferenceToMode(preference);
  commitThemeState(preference, resolved, opts);
  return resolved;
}

/**
 * Boot-time theme initializer: hydrates stored preference once, repairs any
 * missing root attributes (`.dark`, `color-scheme`, `meta[name="theme-color"]`),
 * and attaches cross-tab + OS listeners without redundant storage writes.
 */
export function initTheme(defaultTheme: ThemeMode = 'dark'): ThemeMode {
  attachEngineListeners();
  const storedPreference = readStoredThemePreference(defaultTheme);
  const initialMode = resolvePreferenceToMode(storedPreference, defaultTheme);
  commitThemeState(storedPreference, initialMode, {
    persist: false,
    broadcast: false,
    freezeTransitions: false,
    source: 'init',
  });
  return initialMode;
}

/**
 * Flips between `'dark'` and `'light'` modes and returns the new active theme.
 */
export function toggleTheme(persist = true): ThemeMode {
  const next: ThemeMode = getTheme() === 'dark' ? 'light' : 'dark';
  applyTheme(next, persist);
  return next;
}

/**
 * Safely reads a single CSS custom property from `:root` (e.g. `'--chart-bg'`),
 * returning `fallback` in SSR/Node environments or when unset.
 */
export function readThemeCssVar(varName: string, fallback = ''): string {
  if (
    typeof document === 'undefined' ||
    typeof getComputedStyle !== 'function'
  ) {
    return fallback;
  }
  const normalizedName = varName.startsWith('--') ? varName : `--${varName}`;
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(normalizedName)
    .trim();
  return value.length > 0 ? value : fallback;
}

/** Clears the cached canvas palette (invoked automatically on theme swaps). */
export function invalidateThemePaletteCache(): void {
  cachedPalette = null;
  cachedPaletteTheme = null;
}

/**
 * Reads all chart & semantic color tokens from `src/STYLES_LIB/COLOUR_SYSTEM.css`
 * in one batched `getComputedStyle` call and returns a frozen, theme-cached
 * `ThemeCanvasPalette` for zero-thrash 60fps HTML5 Canvas rendering.
 */
export function readThemeCanvasPalette(
  forceRefresh = false
): Readonly<ThemeCanvasPalette> {
  const mode = getTheme();
  if (!forceRefresh && cachedPalette !== null && cachedPaletteTheme === mode) {
    return cachedPalette;
  }

  const fallback =
    mode === 'light'
      ? DEFAULT_LIGHT_CANVAS_PALETTE
      : DEFAULT_DARK_CANVAS_PALETTE;

  if (
    typeof document === 'undefined' ||
    typeof getComputedStyle !== 'function'
  ) {
    cachedPalette = fallback;
    cachedPaletteTheme = mode;
    return fallback;
  }

  const styles = getComputedStyle(document.documentElement);
  const pick = (cssVar: string, fb: string): string => {
    const raw = styles.getPropertyValue(cssVar).trim();
    return raw.length > 0 ? raw : fb;
  };

  const resolved: Readonly<ThemeCanvasPalette> = Object.freeze({
    mode,
    bg: pick('--bg', fallback.bg),
    bgSubtle: pick('--bg-subtle', fallback.bgSubtle),
    surface: pick('--surface', fallback.surface),
    surfaceRaised: pick('--surface-raised', fallback.surfaceRaised),
    surfaceHigh: pick('--surface-high', fallback.surfaceHigh),
    text: pick('--text', fallback.text),
    textMuted: pick('--text-muted', fallback.textMuted),
    textSubtle: pick('--text-subtle', fallback.textSubtle),
    line: pick('--line', fallback.line),
    lineStrong: pick('--line-strong', fallback.lineStrong),
    chartBg: pick('--chart-bg', fallback.chartBg),
    chartPanel: pick('--chart-panel', fallback.chartPanel),
    chartGrid: pick('--chart-grid', fallback.chartGrid),
    chartAxis: pick('--chart-axis', fallback.chartAxis),
    chartTooltipBg: pick('--chart-tooltip-bg', fallback.chartTooltipBg),
    chartTooltipBorder: pick(
      '--chart-tooltip-border',
      fallback.chartTooltipBorder
    ),
    candleUp: pick('--candle-up', fallback.candleUp),
    candleDown: pick('--candle-down', fallback.candleDown),
    volUp: pick('--vol-up', fallback.volUp),
    volDown: pick('--vol-down', fallback.volDown),
    up: pick('--up', fallback.up),
    down: pick('--down', fallback.down),
    upInk: pick('--up-ink', fallback.upInk),
    downInk: pick('--down-ink', fallback.downInk),
    accent: pick('--accent', fallback.accent),
    accentText: pick('--accent-text', fallback.accentText),
    attentive: pick('--attentive', fallback.attentive),
  });

  cachedPalette = resolved;
  cachedPaletteTheme = mode;
  return resolved;
}

/**
 * Generates a compact, zero-FOUC inline `<head>` hydration snippet for
 * `index.html` using the exact `THEME_STORAGE_KEY` and meta theme colors.
 */
export function buildThemeBootScript(defaultTheme: ThemeMode = 'dark'): string {
  const safeDefault: ThemeMode = isValidTheme(defaultTheme)
    ? defaultTheme
    : 'dark';
  return (
    `(function(){try{` +
    `var k=${JSON.stringify(THEME_STORAGE_KEY)};` +
    `var s=localStorage.getItem(k);` +
    `var m=(s==='light'||s==='dark')?s:(s==='system'&&window.matchMedia?` +
    `(window.matchMedia(${JSON.stringify(DARK_MEDIA_QUERY)}).matches?'dark':'light'):${JSON.stringify(safeDefault)});` +
    `var r=document.documentElement;` +
    `r.dataset.theme=m;r.classList.toggle('dark',m==='dark');r.style.colorScheme=m;` +
    `var c=m==='light'?${JSON.stringify(THEME_META_COLORS.light)}:${JSON.stringify(THEME_META_COLORS.dark)};` +
    `var ms=document.querySelectorAll('meta[name="theme-color"]');` +
    `for(var i=0;i<ms.length;i++){ms[i].setAttribute('content',c);}` +
    `}catch(e){}})();`
  );
}

/**
 * Deterministically detaches all window/document/media/BroadcastChannel
 * listeners, cancels pending rAF/timers, and clears subscribers/caches.
 */
export function disposeThemeEngine(): void {
  releaseTransitionFreeze();

  if (typeof window !== 'undefined' && storageHandlerRef) {
    window.removeEventListener('storage', storageHandlerRef);
  }
  storageHandlerRef = null;

  if (typeof document !== 'undefined' && visibilityHandlerRef) {
    document.removeEventListener('visibilitychange', visibilityHandlerRef);
  }
  visibilityHandlerRef = null;

  if (systemMediaQuery && mediaChangeHandlerRef) {
    if (typeof systemMediaQuery.removeEventListener === 'function') {
      systemMediaQuery.removeEventListener('change', mediaChangeHandlerRef);
    } else if (hasLegacyMediaListeners(systemMediaQuery)) {
      systemMediaQuery.removeListener(mediaChangeHandlerRef);
    }
  }
  systemMediaQuery = null;
  mediaChangeHandlerRef = null;

  if (broadcastChannel) {
    if (broadcastMessageHandlerRef) {
      broadcastChannel.removeEventListener(
        'message',
        broadcastMessageHandlerRef
      );
    }
    try {
      broadcastChannel.close();
    } catch {
      // Ignore already-closed channel errors.
    }
  }
  broadcastChannel = null;
  broadcastMessageHandlerRef = null;

  listenersAttached = false;
  themeListeners.clear();
  paletteListeners.clear();
  cachedSnapshot = null;
  invalidateThemePaletteCache();
}
