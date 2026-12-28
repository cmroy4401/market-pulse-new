// src/SHARED_LIB/HOOKS/USE_MEDIA_QUERY.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/HOOKS/USE_MEDIA_QUERY.ts — STEP 02 (FILE 19/37)
 * REACT 19 CONCURRENT-SAFE MEDIA QUERY, BREAKPOINT & HIDPI DPR ENGINE
 * ============================================================================
 *
 * Single Responsibility:
 *   Provides a zero-reflow, React 19 concurrent-safe reactive engine over CSS
 *   Media Queries Level 4/5 and display `devicePixelRatio` changes:
 *     - Strictly pure, side-effect-free `getSnapshot()` (zero render-phase Map
 *       mutations or listener leaks under Concurrent Mode / StrictMode) paired
 *       with commit-phase render-to-commit drift reconciliation in `subscribe`.
 *     - Deferred ref-counted `MediaQueryList` listener pool (1 native listener
 *       per canonical query app-wide, 1,500ms idle grace window before detach,
 *       bounded idle-only LRU eviction, and typed legacy Safari fallback).
 *     - Canonical `@media` prefix stripping, whitespace normalization, and
 *       CSSOM `'not all'` invalid-query guard so malformed queries never
 *       poison the shared cache or crash restricted WebViews.
 *     - Referentially stable atomic multi-query hook (`useMediaQueries`),
 *       mobile-first cascading `useBreakpointValue`, viewport tier classifier
 *       (`useViewportTier`), two-pass hydration support, and self-rearming
 *       HiDPI/zoom `useDevicePixelRatio` for 60fps HTML5 Canvas rendering.
 *     - Non-React imperative bridge (`matchMediaQuery`, `subscribeMediaQuery`,
 *       `subscribeDevicePixelRatio`) plus deterministic cache telemetry and
 *       teardown (`getMediaQueryCacheStats`, `disposeMediaQueryCache`).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `react` (`useCallback`, `useEffect`, `useMemo`, `useRef`,
 *              `useState`, `useSyncExternalStore`) and browser `window.matchMedia`.
 *   - Exports: `MEDIA_QUERIES`, types (`MediaQueryKey`, `ViewportTier`,
 *              `UseMediaQueryOptions`, `BreakpointValueMap`,
 *              `SubscribeMediaQueryOptions`, `MediaQueryCacheStats`), pure &
 *              imperative helpers (`normalizeMediaQuery`, `isValidMediaQuery`,
 *              `matchMediaQuery`, `subscribeMediaQuery`, `getDevicePixelRatio`,
 *              `subscribeDevicePixelRatio`), React hooks (`useMediaQuery`,
 *              `useMediaQueries`, `useBreakpointValue`, `useViewportTier`,
 *              `useDevicePixelRatio`, and 14 semantic hooks), and lifecycle
 *              utilities (`getMediaQueryCacheStats`, `disposeMediaQueryCache`).
 *   - State:   Module-scoped bounded `mediaCache` (max 64 entries) + shared
 *              self-rearming DPR watcher; 100% cleared by `disposeMediaQueryCache`.
 *
 * Connected Modules:
 *   - Imports: `react` only (zero internal dependencies).
 *   - Used by: `HOOKS/index.ts`, `CHROME_UI/`, `HEADER_SHELL/`, `PROFILE_PAGE/`,
 *              `AI_AGENTS/`, `INTRADAY_BOOSTER/`, `STOCKS_TAB/`, `CHART_PAGE/`,
 *              and `src/SHARED_LIB/index.ts`.
 * ============================================================================
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

/**
 * Canonical W3C Media Queries Level 4/5 breakpoint and capability tokens
 * tailored for desktop, tablet, mobile, hybrid-touch, and PWA trading layouts.
 */
export const MEDIA_QUERIES = Object.freeze({
  MOBILE: '(max-width: 768px)',
  PHONE: '(max-width: 767px)',
  TABLET_OR_BELOW: '(max-width: 1279px)',
  DESKTOP: '(min-width: 769px)',
  WIDE_DESKTOP: '(min-width: 1536px)',
  REDUCED_MOTION: '(prefers-reduced-motion: reduce)',
  DARK_SCHEME: '(prefers-color-scheme: dark)',
  HIGH_CONTRAST: '(prefers-contrast: more)',
  FORCED_COLORS: '(forced-colors: active)',
  COARSE_POINTER: '(pointer: coarse)',
  FINE_POINTER: '(pointer: fine)',
  HOVER_CAPABLE: '(hover: hover)',
  ANY_COARSE: '(any-pointer: coarse)',
  ANY_HOVER: '(any-hover: hover)',
  PORTRAIT: '(orientation: portrait)',
  LANDSCAPE: '(orientation: landscape)',
  STANDALONE_PWA: '(display-mode: standalone)',
} as const);

export type MediaQueryKey = keyof typeof MEDIA_QUERIES;

export type ViewportTier = 'phone' | 'tablet' | 'desktop' | 'wide';

export interface UseMediaQueryOptions {
  /** Fallback returned during SSR or when `window.matchMedia` is unavailable. Default: `false`. */
  readonly serverFallback?: boolean;
  /**
   * When `false`, returns `serverFallback` on the initial client render and
   * commits the live browser match after hydration to prevent SSR mismatch.
   * Default: `true`.
   */
  readonly initializeWithValue?: boolean;
}

export interface BreakpointValueMap<T> {
  readonly base: T;
  readonly phone?: T;
  readonly tablet?: T;
  readonly desktop?: T;
  readonly wide?: T;
}

export interface SubscribeMediaQueryOptions {
  /** Immediately invoke the callback with the current match value on subscribe. Default: `false`. */
  readonly fireImmediately?: boolean;
  /** Fallback passed to `fireImmediately` if `window.matchMedia` is unavailable. Default: `false`. */
  readonly fallback?: boolean;
}

export interface MediaQueryCacheStats {
  readonly cachedQueries: number;
  readonly activeQueries: number;
  readonly idleQueries: number;
  readonly totalSubscribers: number;
  readonly pendingIdleCleanups: number;
  readonly dprSubscribers: number;
  readonly maxCachedQueries: number;
}

interface LegacyMediaQueryList
  extends Omit<MediaQueryList, 'addListener' | 'removeListener'> {
  addListener?: (listener: (event: MediaQueryListEvent) => void) => void;
  removeListener?: (listener: (event: MediaQueryListEvent) => void) => void;
}

interface CachedMediaEntry {
  readonly query: string;
  readonly source: typeof window.matchMedia;
  readonly list: MediaQueryList;
  matches: boolean;
  readonly listeners: Set<() => void>;
  readonly onNativeChange: (event: MediaQueryListEvent) => void;
  idleTimer: ReturnType<typeof globalThis.setTimeout> | null;
}

const MAX_CACHED_QUERIES = 64;
const IDLE_CLEANUP_DELAY_MS = 1_500;
const NOT_ALL_MEDIA = 'not all';

const getServerFalse = (): boolean => false;
const getServerTrue = (): boolean => true;

/**
 * Strips optional `@media` prefixes and collapses redundant whitespace so
 * semantically identical queries share a single cached `MediaQueryList`.
 */
export function normalizeMediaQuery(rawQuery: string): string {
  if (typeof rawQuery !== 'string') return '';
  return rawQuery
    .trim()
    .replace(/^@media\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function safeMatchMedia(query: string): MediaQueryList | null {
  if (
    !query ||
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return null;
  }
  try {
    return window.matchMedia(query);
  } catch {
    return null;
  }
}

function isCoercedInvalidMedia(query: string, list: MediaQueryList): boolean {
  const evaluated = (list.media || '').trim().toLowerCase();
  if (evaluated !== NOT_ALL_MEDIA) return false;
  return query.toLowerCase() !== NOT_ALL_MEDIA;
}

/**
 * Verifies whether a CSS media query string is syntactically valid in the
 * current browser (detecting CSSOM `'not all'` coercion without mutating cache).
 */
export function isValidMediaQuery(rawQuery: string): boolean {
  const normalized = normalizeMediaQuery(rawQuery);
  if (!normalized) return false;

  const list = safeMatchMedia(normalized);
  if (!list) return false;

  return !isCoercedInvalidMedia(normalized, list);
}
const mediaCache = new Map<string, CachedMediaEntry>();

function attachNativeListener(
  list: MediaQueryList,
  handler: (event: MediaQueryListEvent) => void
): void {
  try {
    if (typeof list.addEventListener === 'function') {
      list.addEventListener('change', handler);
      return;
    }
    const legacy = list as LegacyMediaQueryList;
    if (typeof legacy.addListener === 'function') {
      legacy.addListener(handler);
    }
  } catch {
    // Ignore restricted WebView listener quirks
  }
}

function detachNativeListener(
  list: MediaQueryList,
  handler: (event: MediaQueryListEvent) => void
): void {
  try {
    if (typeof list.removeEventListener === 'function') {
      list.removeEventListener('change', handler);
      return;
    }
    const legacy = list as LegacyMediaQueryList;
    if (typeof legacy.removeListener === 'function') {
      legacy.removeListener(handler);
    }
  } catch {
    // Ignore browser cleanup quirks
  }
}

function cancelIdleTimer(entry: CachedMediaEntry): void {
  if (entry.idleTimer !== null) {
    globalThis.clearTimeout(entry.idleTimer);
    entry.idleTimer = null;
  }
}

function detachEntry(key: string, entry: CachedMediaEntry): void {
  cancelIdleTimer(entry);
  detachNativeListener(entry.list, entry.onNativeChange);
  entry.listeners.clear();
  if (mediaCache.get(key) === entry) {
    mediaCache.delete(key);
  }
}

function scheduleIdleDetach(key: string, entry: CachedMediaEntry): void {
  if (entry.listeners.size > 0 || entry.idleTimer !== null) return;
  entry.idleTimer = globalThis.setTimeout(() => {
    entry.idleTimer = null;
    if (entry.listeners.size === 0 && mediaCache.get(key) === entry) {
      detachEntry(key, entry);
    }
  }, IDLE_CLEANUP_DELAY_MS);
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

function getExistingEntry(normalizedQuery: string): CachedMediaEntry | null {
  if (
    !normalizedQuery ||
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return null;
  }
  const existing = mediaCache.get(normalizedQuery);
  if (!existing || existing.source !== window.matchMedia) {
    return null;
  }
  return existing;
}

/**
 * Strictly read-only evaluation used by React `getSnapshot()` and imperative
 * `matchMediaQuery()`. Never mutates `mediaCache` or attaches native listeners.
 */
function readMatchPure(normalizedQuery: string, fallback: boolean): boolean {
  if (!normalizedQuery) return fallback;

  const existing = getExistingEntry(normalizedQuery);
  if (existing) return existing.matches;

  const list = safeMatchMedia(normalizedQuery);
  if (!list || isCoercedInvalidMedia(normalizedQuery, list)) {
    return fallback;
  }
  return list.matches;
}

/**
 * Commit-phase pool acquisition used exclusively inside `subscribe` callbacks.
 */
function acquireEntry(normalizedQuery: string): CachedMediaEntry | null {
  if (
    !normalizedQuery ||
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return null;
  }

  const existing = mediaCache.get(normalizedQuery);
  if (existing) {
    if (existing.source === window.matchMedia) {
      cancelIdleTimer(existing);
      mediaCache.delete(normalizedQuery);
      mediaCache.set(normalizedQuery, existing);
      return existing;
    }
    detachEntry(normalizedQuery, existing);
  }

  const list = safeMatchMedia(normalizedQuery);
  if (!list || isCoercedInvalidMedia(normalizedQuery, list)) {
    return null;
  }

  evictIdleEntriesIfNeeded();

  const listeners = new Set<() => void>();
  const entry: CachedMediaEntry = {
    query: normalizedQuery,
    source: window.matchMedia,
    list,
    matches: list.matches,
    listeners,
    idleTimer: null,
    onNativeChange: (event: MediaQueryListEvent) => {
      entry.matches = event.matches;
      entry.listeners.forEach((listener) => {
        try {
          listener();
        } catch {
          // Isolate failing subscriber without breaking sibling listeners
        }
      });
    },
  };

  attachNativeListener(list, entry.onNativeChange);
  mediaCache.set(normalizedQuery, entry);
  return entry;
}

function subscribeNormalizedQuery(
  normalizedQuery: string,
  onStoreChange: () => void
): () => void {
  const entry = acquireEntry(normalizedQuery);
  if (!entry) return () => {};

  // Reconcile any media change occurring between initial render and commit
  if (entry.matches !== entry.list.matches) {
    entry.matches = entry.list.matches;
    onStoreChange();
  }

  entry.listeners.add(onStoreChange);

  return () => {
    entry.listeners.delete(onStoreChange);
    if (entry.listeners.size === 0) {
      scheduleIdleDetach(normalizedQuery, entry);
    }
  };
}

/**
 * Synchronous, side-effect-free media query evaluation for non-React modules
 * (e.g. HTML5 Canvas layout engines or utility guards).
 */
export function matchMediaQuery(rawQuery: string, fallback = false): boolean {
  return readMatchPure(normalizeMediaQuery(rawQuery), fallback);
}

/**
 * Imperative non-React subscription backed by the shared `MediaQueryList` pool.
 * Returns an idempotent unsubscribe function.
 */
export function subscribeMediaQuery(
  rawQuery: string,
  onChange: (matches: boolean) => void,
  options?: SubscribeMediaQueryOptions
): () => void {
  const normalized = normalizeMediaQuery(rawQuery);
  const fallback = options?.fallback ?? false;

  if (options?.fireImmediately) {
    try {
      onChange(readMatchPure(normalized, fallback));
    } catch {
      // Isolate immediate callback error
    }
  }

  if (!normalized) return () => {};

  let lastDelivered = readMatchPure(normalized, fallback);
  return subscribeNormalizedQuery(normalized, () => {
    const next = readMatchPure(normalized, fallback);
    if (next !== lastDelivered) {
      lastDelivered = next;
      onChange(next);
    }
  });
}

// ----------------------------------------------------------------------------
// Self-Rearming HiDPI / Browser-Zoom `devicePixelRatio` Watcher
// ----------------------------------------------------------------------------

const dprListeners = new Set<() => void>();
let dprActiveList: MediaQueryList | null = null;
let dprActiveHandler: ((event: MediaQueryListEvent) => void) | null = null;
let dprCachedValue = 1;

/**
 * Returns the current sanitized display `devicePixelRatio` (minimum `1`).
 */
export function getDevicePixelRatio(fallback = 1): number {
  const safeFallback =
    Number.isFinite(fallback) && fallback > 0 ? fallback : 1;
  if (typeof window === 'undefined') return safeFallback;
  const raw = window.devicePixelRatio;
  return Number.isFinite(raw) && raw > 0 ? raw : safeFallback;
}

function detachDprWatcher(): void {
  if (dprActiveList && dprActiveHandler) {
    detachNativeListener(dprActiveList, dprActiveHandler);
  }
  dprActiveList = null;
  dprActiveHandler = null;
}

function armDprWatcher(): void {
  detachDprWatcher();
  if (dprListeners.size === 0) return;

  const dpr = getDevicePixelRatio(1);
  dprCachedValue = dpr;

  const list = safeMatchMedia(`(resolution: ${dpr}dppx)`);
  if (!list) return;

  const onDprChange = (): void => {
    const nextDpr = getDevicePixelRatio(1);
    const changed = nextDpr !== dprCachedValue;
    dprCachedValue = nextDpr;

    // Re-arm for the new resolution immediately before notifying subscribers
    armDprWatcher();

    if (changed) {
      dprListeners.forEach((listener) => {
        try {
          listener();
        } catch {
          // Isolate failing DPR subscriber
        }
      });
    }
  };

  dprActiveList = list;
  dprActiveHandler = onDprChange;
  attachNativeListener(list, onDprChange);
}

function subscribeDprInternal(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const wasEmpty = dprListeners.size === 0;
  dprListeners.add(onStoreChange);

  if (wasEmpty) {
    armDprWatcher();
  } else {
    const live = getDevicePixelRatio(1);
    if (live !== dprCachedValue) {
      dprCachedValue = live;
      armDprWatcher();
      onStoreChange();
    }
  }

  return () => {
    dprListeners.delete(onStoreChange);
    if (dprListeners.size === 0) {
      detachDprWatcher();
    }
  };
}

/**
 * Imperative non-React subscription for HiDPI monitor switches and browser zoom
 * changes (pre-wired for `STEP 09 CHART_PAGE` 60fps HTML5 Canvas scaling).
 */
export function subscribeDevicePixelRatio(
  onChange: (dpr: number) => void,
  fireImmediately = false
): () => void {
  let lastDpr = getDevicePixelRatio(1);
  if (fireImmediately) {
    try {
      onChange(lastDpr);
    } catch {
      // Isolate immediate callback error
    }
  }

  return subscribeDprInternal(() => {
    const next = getDevicePixelRatio(1);
    if (next !== lastDpr) {
      lastDpr = next;
      onChange(next);
    }
  });
}

/**
 * Returns live diagnostic metrics for the shared media query & DPR pool.
 */
export function getMediaQueryCacheStats(): MediaQueryCacheStats {
  let activeQueries = 0;
  let idleQueries = 0;
  let totalSubscribers = 0;
  let pendingIdleCleanups = 0;

  for (const entry of mediaCache.values()) {
    if (entry.listeners.size > 0) {
      activeQueries += 1;
      totalSubscribers += entry.listeners.size;
    } else {
      idleQueries += 1;
    }
    if (entry.idleTimer !== null) {
      pendingIdleCleanups += 1;
    }
  }

  return Object.freeze({
    cachedQueries: mediaCache.size,
    activeQueries,
    idleQueries,
    totalSubscribers,
    pendingIdleCleanups,
    dprSubscribers: dprListeners.size,
    maxCachedQueries: MAX_CACHED_QUERIES,
  });
}

/**
 * Deterministically detaches all native `MediaQueryList` listeners, cancels all
 * pending idle cleanup timers, and tears down the shared DPR watcher (HMR/tests).
 */
export function disposeMediaQueryCache(): void {
  for (const [key, entry] of Array.from(mediaCache.entries())) {
    detachEntry(key, entry);
  }
  mediaCache.clear();
  detachDprWatcher();
  dprListeners.clear();
}
function parseOptions(
  optionsOrFallback?: boolean | UseMediaQueryOptions
): { readonly serverFallback: boolean; readonly initializeWithValue: boolean } {
  if (typeof optionsOrFallback === 'boolean') {
    return { serverFallback: optionsOrFallback, initializeWithValue: true };
  }
  return {
    serverFallback: optionsOrFallback?.serverFallback ?? false,
    initializeWithValue: optionsOrFallback?.initializeWithValue ?? true,
  };
}

/**
 * Subscribes a React component to a CSS media query via a single shared native
 * listener per canonical query. Strictly React 19 concurrent-safe (pure
 * `getSnapshot`, zero render-phase mutations, optional two-pass hydration).
 */
export function useMediaQuery(
  query: string,
  optionsOrFallback?: boolean | UseMediaQueryOptions
): boolean {
  const { serverFallback, initializeWithValue } =
    parseOptions(optionsOrFallback);
  const normalizedQuery = normalizeMediaQuery(query);

  const [isHydrated, setIsHydrated] = useState<boolean>(initializeWithValue);

  useEffect(() => {
    if (!initializeWithValue) {
      setIsHydrated(true);
    }
  }, [initializeWithValue]);

  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) =>
      subscribeNormalizedQuery(normalizedQuery, onStoreChange),
    [normalizedQuery]
  );

  const getSnapshot = useCallback(
    (): boolean => readMatchPure(normalizedQuery, serverFallback),
    [normalizedQuery, serverFallback]
  );

  const liveMatch = useSyncExternalStore(
    subscribe,
    getSnapshot,
    serverFallback ? getServerTrue : getServerFalse
  );

  return isHydrated ? liveMatch : serverFallback;
}

/**
 * Atomically subscribes to a record of CSS media queries under a single
 * `useSyncExternalStore` cycle with a referentially stable frozen snapshot
 * (only allocates a new object when at least one boolean value actually flips).
 */
export function useMediaQueries<T extends Record<string, string>>(
  queries: T,
  serverFallback = false
): Readonly<Record<keyof T, boolean>> {
  const serializedSignature = useMemo(() => {
    const keys = Object.keys(queries);
    let sig = '';
    for (const key of keys) {
      const raw = queries[key];
      sig += `${key}\u0001${normalizeMediaQuery(raw ?? '')}\u0000`;
    }
    return sig;
  }, [queries]);

  const normalizedEntries = useMemo<
    readonly (readonly [keyof T, string])[]
  >(() => {
    const result: Array<readonly [keyof T, string]> = [];
    for (const key of Object.keys(queries) as Array<keyof T>) {
      const raw = queries[key];
      result.push([key, normalizeMediaQuery(raw ?? '')]);
    }
    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serializedSignature]);

  const snapshotRef = useRef<Readonly<Record<keyof T, boolean>> | null>(null);
  const serverSnapshotRef = useRef<Readonly<Record<keyof T, boolean>> | null>(
    null
  );
  const lastSignatureRef = useRef<string>('');
  const lastFallbackRef = useRef<boolean>(serverFallback);

  if (
    lastSignatureRef.current !== serializedSignature ||
    lastFallbackRef.current !== serverFallback
  ) {
    lastSignatureRef.current = serializedSignature;
    lastFallbackRef.current = serverFallback;
    snapshotRef.current = null;
    serverSnapshotRef.current = null;
  }

  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) => {
      const unsubscribers: Array<() => void> = [];
      for (const [, normalizedQuery] of normalizedEntries) {
        if (normalizedQuery) {
          unsubscribers.push(
            subscribeNormalizedQuery(normalizedQuery, onStoreChange)
          );
        }
      }
      return () => {
        for (const unsub of unsubscribers) {
          unsub();
        }
      };
    },
    [normalizedEntries]
  );

  const getSnapshot = useCallback((): Readonly<Record<keyof T, boolean>> => {
    const prev = snapshotRef.current;
    let changed = prev === null;
    const next = {} as Record<keyof T, boolean>;

    for (const [key, normalizedQuery] of normalizedEntries) {
      const value = readMatchPure(normalizedQuery, serverFallback);
      next[key] = value;
      if (prev && prev[key] !== value) {
        changed = true;
      }
    }

    if (!changed && prev) {
      return prev;
    }

    const frozen = Object.freeze(next);
    snapshotRef.current = frozen;
    return frozen;
  }, [normalizedEntries, serverFallback]);

  const getServerSnapshot = useCallback((): Readonly<
    Record<keyof T, boolean>
  > => {
    if (serverSnapshotRef.current) return serverSnapshotRef.current;
    const next = {} as Record<keyof T, boolean>;
    for (const [key] of normalizedEntries) {
      next[key] = serverFallback;
    }
    const frozen = Object.freeze(next);
    serverSnapshotRef.current = frozen;
    return frozen;
  }, [normalizedEntries, serverFallback]);

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/**
 * Classifies the active viewport into a single semantic tier
 * (`'phone' | 'tablet' | 'desktop' | 'wide'`) backed by the shared pool.
 */
export function useViewportTier(): ViewportTier {
  const isPhone = useMediaQuery(MEDIA_QUERIES.PHONE);
  const isTabletOrBelow = useMediaQuery(MEDIA_QUERIES.TABLET_OR_BELOW);
  const isWide = useMediaQuery(MEDIA_QUERIES.WIDE_DESKTOP);

  if (isPhone) return 'phone';
  if (isTabletOrBelow) return 'tablet';
  if (isWide) return 'wide';
  return 'desktop';
}

/**
 * Mobile-first cascading responsive value resolver (`base -> phone -> tablet ->
 * desktop -> wide`) with strict generic type inference.
 */
export function useBreakpointValue<T>(values: BreakpointValueMap<T>): T {
  const tier = useViewportTier();

  if (tier === 'wide') {
    return (
      values.wide ??
      values.desktop ??
      values.tablet ??
      values.phone ??
      values.base
    );
  }
  if (tier === 'desktop') {
    return values.desktop ?? values.tablet ?? values.phone ?? values.base;
  }
  if (tier === 'tablet') {
    return values.tablet ?? values.phone ?? values.base;
  }
  return values.phone ?? values.base;
}

/**
 * Reactively tracks display `devicePixelRatio` across monitor drags and browser
 * zoom changes with zero polling (pre-wired for 60fps HTML5 Canvas scaling).
 */
export function useDevicePixelRatio(serverFallback = 1): number {
  const safeFallback =
    Number.isFinite(serverFallback) && serverFallback > 0 ? serverFallback : 1;

  const getSnapshot = useCallback(
    (): number => getDevicePixelRatio(safeFallback),
    [safeFallback]
  );

  const getServerSnapshot = useCallback((): number => safeFallback, [safeFallback]);

  return useSyncExternalStore(
    subscribeDprInternal,
    getSnapshot,
    getServerSnapshot
  );
}

// ----------------------------------------------------------------------------
// Semantic Terminal Breakpoint & Device Capability Hooks
// ----------------------------------------------------------------------------

/** Semantic helper matching mobile breakpoint (`<= 768px`). */
export function useIsMobile(): boolean {
  return useMediaQuery(MEDIA_QUERIES.MOBILE);
}

/** Semantic helper matching phone-only breakpoint (`<= 767px`). */
export function useIsPhone(): boolean {
  return useMediaQuery(MEDIA_QUERIES.PHONE);
}

/** Semantic helper matching tablet and below breakpoint (`<= 1279px`). */
export function useIsTabletOrBelow(): boolean {
  return useMediaQuery(MEDIA_QUERIES.TABLET_OR_BELOW);
}

/** Semantic helper matching desktop breakpoint (`>= 769px`). */
export function useIsDesktop(): boolean {
  return useMediaQuery(MEDIA_QUERIES.DESKTOP);
}

/** Semantic helper matching wide desktop monitor breakpoint (`>= 1536px`). */
export function useIsWideDesktop(): boolean {
  return useMediaQuery(MEDIA_QUERIES.WIDE_DESKTOP);
}

/** Semantic helper for OS reduced-motion accessibility preference. */
export function usePrefersReducedMotion(): boolean {
  return useMediaQuery(MEDIA_QUERIES.REDUCED_MOTION);
}

/** Semantic helper for OS dark color-scheme preference. */
export function usePrefersDarkScheme(): boolean {
  return useMediaQuery(MEDIA_QUERIES.DARK_SCHEME);
}

/** Semantic helper for OS high-contrast accessibility preference. */
export function usePrefersHighContrast(): boolean {
  return useMediaQuery(MEDIA_QUERIES.HIGH_CONTRAST);
}

/** Semantic helper for Windows High Contrast / forced-colors mode. */
export function usePrefersForcedColors(): boolean {
  return useMediaQuery(MEDIA_QUERIES.FORCED_COLORS);
}

/** Semantic helper for coarse touch primary pointers. */
export function useIsCoarsePointer(): boolean {
  return useMediaQuery(MEDIA_QUERIES.COARSE_POINTER);
}

/** Semantic helper for fine mouse/trackpad primary pointers. */
export function useIsFinePointer(): boolean {
  return useMediaQuery(MEDIA_QUERIES.FINE_POINTER);
}

/** Semantic helper for hover-capable primary pointers. */
export function useIsHoverCapable(): boolean {
  return useMediaQuery(MEDIA_QUERIES.HOVER_CAPABLE);
}

/** Semantic helper detecting any coarse input (hybrid touch laptops). */
export function useHasAnyCoarsePointer(): boolean {
  return useMediaQuery(MEDIA_QUERIES.ANY_COARSE);
}

/** Semantic helper detecting any hover-capable input (hybrid devices). */
export function useHasAnyHover(): boolean {
  return useMediaQuery(MEDIA_QUERIES.ANY_HOVER);
}

/** Semantic helper matching portrait viewport orientation. */
export function useIsPortrait(): boolean {
  return useMediaQuery(MEDIA_QUERIES.PORTRAIT);
}

/** Semantic helper matching landscape viewport orientation. */
export function useIsLandscape(): boolean {
  return useMediaQuery(MEDIA_QUERIES.LANDSCAPE);
}

/** Semantic helper detecting installed standalone PWA execution. */
export function useIsStandalonePwa(): boolean {
  return useMediaQuery(MEDIA_QUERIES.STANDALONE_PWA);
}
