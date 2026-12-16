// src/SHARED_LIB/HOOKS/USE_MEDIA_QUERY.ts

import { useCallback, useSyncExternalStore } from 'react';

/**
 * ============================================================================
 * SHARED ZERO-REFLOW MEDIA QUERY HOOK (REACT 19 CONCURRENT-SAFE)
 * Single Responsibility: Subscribes React components to CSS media queries via
 * a single cached MediaQueryList + single native listener per normalized query.
 * Strictly read-only `getSnapshot` (zero render-phase Map mutations) and
 * render-to-commit missed-event sync inside `subscribe`.
 * Benchmarked: React 19 `useSyncExternalStore` + Mantine / Chakra Breakpoints.
 * ============================================================================
 */

export const MEDIA_QUERIES = Object.freeze({
  MOBILE: '(max-width: 768px)',
  PHONE: '(max-width: 767px)',
  TABLET_OR_BELOW: '(max-width: 1279px)',
  DESKTOP: '(min-width: 769px)',
  REDUCED_MOTION: '(prefers-reduced-motion: reduce)',
  COARSE_POINTER: '(pointer: coarse)',
  HOVER_CAPABLE: '(hover: hover)',
  DARK_SCHEME: '(prefers-color-scheme: dark)',
} as const);

interface CachedMediaEntry {
  readonly source: typeof window.matchMedia;
  readonly list: MediaQueryList;
  matches: boolean;
  readonly listeners: Set<() => void>;
  readonly onNativeChange: (event: MediaQueryListEvent) => void;
}

const MAX_CACHED_QUERIES = 64;
const mediaCache = new Map<string, CachedMediaEntry>();

const getServerFalse = (): boolean => false;
const getServerTrue = (): boolean => true;

function detachEntry(key: string, entry: CachedMediaEntry): void {
  try {
    if (typeof entry.list.removeEventListener === 'function') {
      entry.list.removeEventListener('change', entry.onNativeChange);
    } else if (typeof entry.list.removeListener === 'function') {
      entry.list.removeListener(entry.onNativeChange);
    }
  } catch {
    // Ignore browser cleanup quirks
  }
  mediaCache.delete(key);
}

function evictIdleEntriesIfNeeded(): void {
  if (mediaCache.size < MAX_CACHED_QUERIES) return;
  for (const [key, entry] of mediaCache.entries()) {
    if (entry.listeners.size === 0) {
      detachEntry(key, entry);
      if (mediaCache.size < MAX_CACHED_QUERIES) break;
    }
  }
}

function getExistingEntry(query: string): CachedMediaEntry | null {
  if (
    !query ||
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return null;
  }
  const existing = mediaCache.get(query);
  if (!existing || existing.source !== window.matchMedia) {
    return null;
  }
  return existing;
}

function ensureEntry(rawQuery: string, touchLru = false): CachedMediaEntry | null {
  const query = rawQuery ? rawQuery.trim() : '';
  if (
    !query ||
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return null;
  }

  const existing = mediaCache.get(query);
  if (existing) {
    if (existing.source === window.matchMedia) {
      if (touchLru) {
        mediaCache.delete(query);
        mediaCache.set(query, existing);
      }
      return existing;
    }
    detachEntry(query, existing);
  }

  evictIdleEntriesIfNeeded();

  const list = window.matchMedia(query);
  const listeners = new Set<() => void>();

  const entry: CachedMediaEntry = {
    source: window.matchMedia,
    list,
    matches: list.matches,
    listeners,
    onNativeChange: (event: MediaQueryListEvent) => {
      entry.matches = event.matches;
      entry.listeners.forEach((listener) => {
        try {
          listener();
        } catch {
          // Isolate failing component listener
        }
      });
    },
  };

  if (typeof list.addEventListener === 'function') {
    list.addEventListener('change', entry.onNativeChange);
  } else if (typeof list.addListener === 'function') {
    list.addListener(entry.onNativeChange);
  }

  mediaCache.set(query, entry);
  return entry;
}

/**
 * Returns whether the given CSS media query currently matches.
 * Zero layout thrashing & React 19 concurrent-safe: `getSnapshot` reads
 * cached state without mutating Map order during render.
 */
export function useMediaQuery(query: string, serverFallback = false): boolean {
  const normalizedQuery = query ? query.trim() : '';

  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) => {
      const entry = ensureEntry(normalizedQuery, true);
      if (!entry) return () => {};

      // Guard against media changes occurring between initial render and commit
      if (entry.matches !== entry.list.matches) {
        entry.matches = entry.list.matches;
        onStoreChange();
      }

      entry.listeners.add(onStoreChange);
      return () => {
        entry.listeners.delete(onStoreChange);
      };
    },
    [normalizedQuery]
  );

  const getSnapshot = useCallback((): boolean => {
    const existing = getExistingEntry(normalizedQuery);
    if (existing) return existing.matches;

    const created = ensureEntry(normalizedQuery, false);
    return created ? created.matches : serverFallback;
  }, [normalizedQuery, serverFallback]);

  return useSyncExternalStore(
    subscribe,
    getSnapshot,
    serverFallback ? getServerTrue : getServerFalse
  );
}

/** Semantic helper matching mobile breakpoint (<= 768px). */
export function useIsMobile(): boolean {
  return useMediaQuery(MEDIA_QUERIES.MOBILE);
}

/** Semantic helper matching tablet and below breakpoint (<= 1279px). */
export function useIsTabletOrBelow(): boolean {
  return useMediaQuery(MEDIA_QUERIES.TABLET_OR_BELOW);
}

/** Semantic helper for OS reduced-motion accessibility preference. */
export function usePrefersReducedMotion(): boolean {
  return useMediaQuery(MEDIA_QUERIES.REDUCED_MOTION);
}

/** Semantic helper for coarse touch pointers. */
export function useIsCoarsePointer(): boolean {
  return useMediaQuery(MEDIA_QUERIES.COARSE_POINTER);
}

/** Semantic helper for hover-capable pointers. */
export function useIsHoverCapable(): boolean {
  return useMediaQuery(MEDIA_QUERIES.HOVER_CAPABLE);
}