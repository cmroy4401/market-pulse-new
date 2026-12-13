// src/SHARED_LIB/THEME/APPLY_THEME.ts

/**
 * ============================================================================
 * ZERO-JANK DOCUMENT THEME ENGINE
 * Single Responsibility: Imperative DOM theme application, hidden-tab-safe
 * transition-freeze reflow, resilient storage persistence (with in-memory
 * fallback), boot initialization, and cross-tab sync subscriptions.
 * Zero React coupling (React 19 hooks live in USE_THEME.ts).
 * ============================================================================
 */

export type ThemeMode = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'preferredTheme';

const META_COLOR_LIGHT = '#FFFFFF';
const META_COLOR_DARK = '#0F0F0F';
const FREEZE_SAFETY_TIMEOUT_MS = 120;

let outerFrameId = 0;
let innerFrameId = 0;
let safetyTimerId: ReturnType<typeof globalThis.setTimeout> | null = null;
let crossTabSyncAttached = false;
let memoryThemeFallback: ThemeMode | null = null;

const listeners = new Set<() => void>();

export function isValidTheme(value: unknown): value is ThemeMode {
  return value === 'light' || value === 'dark';
}

function notifyListeners(): void {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Isolate failing UI subscriber so theme engine stays resilient
    }
  });
}

function writeStoredTheme(theme: ThemeMode): void {
  memoryThemeFallback = theme;
  if (typeof window === 'undefined') return;
  try {
    if (localStorage.getItem(THEME_STORAGE_KEY) !== theme) {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    }
  } catch {
    // Storage blocked or private browsing mode — in-memory fallback retained
  }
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

function attachCrossTabSync(): void {
  if (crossTabSyncAttached || typeof window === 'undefined') return;
  crossTabSyncAttached = true;

  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key !== THEME_STORAGE_KEY) return;
    if (isValidTheme(event.newValue)) {
      applyTheme(event.newValue, false);
    }
  });
}

/**
 * Reads the currently applied document theme (DOM attribute is single source of truth).
 */
export function getTheme(): ThemeMode {
  if (typeof document === 'undefined') {
    return memoryThemeFallback ?? 'dark';
  }
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

/**
 * Reads the user's persisted theme preference (boot default: 'dark').
 * Falls back cleanly to in-memory preference if localStorage is blocked.
 */
export function readStoredTheme(defaultTheme: ThemeMode = 'dark'): ThemeMode {
  if (typeof window === 'undefined') {
    return memoryThemeFallback ?? defaultTheme;
  }
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidTheme(raw)) {
      memoryThemeFallback = raw;
      return raw;
    }
  } catch {
    // Storage restricted — use in-memory fallback
  }
  return memoryThemeFallback ?? defaultTheme;
}

/**
 * External-store compatible subscription for React hooks (`useSyncExternalStore`).
 */
export function subscribeTheme(listener: () => void): () => void {
  attachCrossTabSync();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Applies the theme straight to the document root without waiting for a React render cycle.
 * Uses a double-rAF + 120ms safety timer transition-freeze ONLY when the tab is visible so
 * background cross-tab updates never leave `data-theme-switching` stuck on <html>.
 */
export function applyTheme(theme: ThemeMode, persist = true): void {
  if (!isValidTheme(theme)) return;

  if (persist) {
    writeStoredTheme(theme);
  }

  if (typeof document === 'undefined') return;
  attachCrossTabSync();

  const root = document.documentElement;
  const alreadyApplied =
    root.dataset.theme === theme && root.style.colorScheme === theme;
  if (alreadyApplied) return;

  cancelPendingRelease();

  const isVisible =
    typeof document.visibilityState !== 'string' ||
    document.visibilityState === 'visible';
  const canUseRaf = isVisible && typeof requestAnimationFrame === 'function';

  if (canUseRaf) {
    root.dataset.themeSwitching = '';
  } else {
    delete root.dataset.themeSwitching;
  }

  root.dataset.theme = theme;
  root.style.colorScheme = theme;

  const metaColor = theme === 'light' ? META_COLOR_LIGHT : META_COLOR_DARK;
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
    meta.setAttribute('content', metaColor);
  });

  notifyListeners();

  if (!canUseRaf) return;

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

/**
 * Boot-time theme initializer: applies stored preference once and attaches
 * cross-tab sync without writing redundant storage entries.
 */
export function initTheme(defaultTheme: ThemeMode = 'dark'): ThemeMode {
  const initial = readStoredTheme(defaultTheme);
  applyTheme(initial, false);
  return initial;
}

/**
 * Convenience helper to flip between light and dark themes.
 */
export function toggleTheme(persist = true): ThemeMode {
  const next: ThemeMode = getTheme() === 'dark' ? 'light' : 'dark';
  applyTheme(next, persist);
  return next;
}