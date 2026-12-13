// src/SHARED_LIB/HOOKS/USE_MEDIA_QUERY.ts

import { useCallback, useSyncExternalStore } from 'react';

/**
 * ============================================================================
 * SHARED ZERO-REFLOW MEDIA QUERY HOOK
 * Single Responsibility: Subscribes React components to CSS media queries via
 * a single LRU-cached MediaQueryList + single native listener per normalized
 * query, reading cached boolean state so render never triggers forced style
 * recalculations.
 * Benchmarked: React 19 `useSyncExternalStore` + Mantine / Chakra UI Breakpoints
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

function getOrCreateEntry(rawQuery: string): CachedMediaEntry | null {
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
      // True LRU promotion on hit
      mediaCache.delete(query);
      mediaCache.set(query, existing);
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
 * Zero layout thrashing: reads cached boolean state updated asynchronously by
 * native `change` events instead of evaluating `.matches` inside render.
 */
export function useMediaQuery(query: string, serverFallback = false): boolean {
  const normalizedQuery = query ? query.trim() : '';

  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) => {
      const entry = getOrCreateEntry(normalizedQuery);
      if (!entry) return () => {};

      entry.listeners.add(onStoreChange);
      return () => {
        entry.listeners.delete(onStoreChange);
      };
    },
    [normalizedQuery]
  );

  const getSnapshot = useCallback((): boolean => {
    const entry = getOrCreateEntry(normalizedQuery);
    return entry ? entry.matches : serverFallback;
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