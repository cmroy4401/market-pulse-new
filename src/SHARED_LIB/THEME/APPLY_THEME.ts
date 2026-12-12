// src/SHARED_LIB/THEME/APPLY_THEME.ts

/**
 * ============================================================================
 * ZERO-JANK DOCUMENT THEME ENGINE
 * Single Responsibility: Imperative DOM theme application, transition-freeze
 * reflow, safe localStorage persistence, and cross-tab sync subscriptions.
 * Zero React coupling (React hook lives in USE_THEME.ts).
 * ============================================================================
 */

export type ThemeMode = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'preferredTheme';

const META_COLOR_LIGHT = '#FFFFFF';
const META_COLOR_DARK = '#0F0F0F';

let outerFrameId = 0;
let innerFrameId = 0;
let crossTabSyncAttached = false;

const listeners = new Set<() => void>();

function isValidTheme(value: unknown): value is ThemeMode {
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
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Storage blocked or private browsing mode
  }
}

function cancelPendingRelease(): void {
  if (typeof cancelAnimationFrame !== 'function') return;
  if (outerFrameId) {
    cancelAnimationFrame(outerFrameId);
    outerFrameId = 0;
  }
  if (innerFrameId) {
    cancelAnimationFrame(innerFrameId);
    innerFrameId = 0;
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
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

/**
 * Reads the user's persisted theme preference (boot default: dark).
 */
export function readStoredTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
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
 * Freezes CSS transitions across two animation frames with a forced style flush to prevent
 * staggered cell animations on dense trading boards.
 */
export function applyTheme(theme: ThemeMode, persist = true): void {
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

  root.dataset.themeSwitching = '';
  root.dataset.theme = theme;
  root.style.colorScheme = theme;

  const metaColor = theme === 'light' ? META_COLOR_LIGHT : META_COLOR_DARK;
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
    meta.setAttribute('content', metaColor);
  });

  notifyListeners();

  if (typeof requestAnimationFrame !== 'function') {
    delete root.dataset.themeSwitching;
    return;
  }

  outerFrameId = requestAnimationFrame(() => {
    outerFrameId = 0;
    innerFrameId = requestAnimationFrame(() => {
      innerFrameId = 0;
      // Flush computed styles while transition freeze is still active
      void getComputedStyle(root).color;
      delete root.dataset.themeSwitching;
    });
  });
}

/**
 * Convenience helper to flip between light and dark themes.
 */
export function toggleTheme(persist = true): ThemeMode {
  const next: ThemeMode = getTheme() === 'dark' ? 'light' : 'dark';
  applyTheme(next, persist);
  return next;
}