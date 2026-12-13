// src/SHARED_LIB/LOGOS/LOGO_MANIFEST.ts

import {
  API_TIMEOUTS,
  buildApiUrl,
  isAbortError,
  sharedFetchJson,
} from '../../DATA_HUB';

/**
 * ============================================================================
 * LOCAL BRAND LOGO MANIFEST ENGINE
 * Single Responsibility: Load and validate /brand/underlyings/manifest.json
 * via the central DATA_HUB barrel cache, resolve safe local asset URLs with
 * canonical symbol aliases, track globally failed URLs, and notify React 19
 * `useSyncExternalStore` subscribers.
 * Zero React/DOM UI, Zero Deep Imports, Zero External URLs, Zero Fake Paths.
 * ============================================================================
 */

export interface UnderlyingLogoEntry {
  readonly file: string;
  readonly name: string;
  readonly kind?: 'index' | 'stock';
}

export type UnderlyingLogo = UnderlyingLogoEntry;

export const LOGO_BASE_PATH = '/brand/underlyings';
export const LOGO_MANIFEST_PATH = `${LOGO_BASE_PATH}/manifest.json`;

const SAFE_FILENAME_RE = /^[A-Za-z0-9._&()-]+\.(?:svg|png|jpe?g|webp|ico)$/i;
const MAX_FAILED_CACHE = 500;
const MANIFEST_CACHE_TTL_MS = 300_000;

const SYMBOL_LOGO_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'NIFTY 50': 'NIFTY',
  NIFTY50: 'NIFTY',
  NIFTY_50: 'NIFTY',
  'BANK NIFTY': 'BANKNIFTY',
  'NIFTY BANK': 'BANKNIFTY',
  BANK_NIFTY: 'BANKNIFTY',
  'FIN NIFTY': 'FINNIFTY',
  'NIFTY FIN SERVICE': 'FINNIFTY',
  'MIDCAP NIFTY': 'MIDCPNIFTY',
  'NIFTY MID SELECT': 'MIDCPNIFTY',
  'NIFTY NEXT 50': 'NIFTYNXT50',
  'BSE SENSEX': 'SENSEX',
  'SENSEX 50': 'SENSEX50',
  'INDIA VIX': 'INDIAVIX',
  TATAMOTORS: 'TMPV',
  ZOMATO: 'ETERNAL',
  LTIM: 'LTM',
  'MCDOWELL-N': 'UNITDSPR',
  MOTHERSUMI: 'MOTHERSON',
});

let loadedManifest: Readonly<Record<string, UnderlyingLogoEntry>> | null = null;
let loadedCount = 0;
let inFlightLoad: Promise<Readonly<Record<string, UnderlyingLogoEntry>>> | null =
  null;
let manifestVersion = 0;

const failedUrls = new Set<string>();
const listeners = new Set<() => void>();

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function normalizeSymbol(raw: string): string {
  const clean = (raw || '').trim().toUpperCase();
  if (!clean) return '';
  return SYMBOL_LOGO_ALIASES[clean] ?? clean;
}

function isSafeLocalFilename(file: string): boolean {
  if (!file || file.includes('..') || file.includes('/') || file.includes('\\')) {
    return false;
  }
  return SAFE_FILENAME_RE.test(file);
}

function notifyListeners(): void {
  manifestVersion += 1;
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // Isolate failing UI subscriber
    }
  });
}

function createAbortError(signal: AbortSignal): unknown {
  return (
    signal.reason ??
    new DOMException('The operation was aborted.', 'AbortError')
  );
}

function raceWithSignal<T>(
  promise: Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError(signal));

  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(createAbortError(signal));
    };
    signal.addEventListener('abort', onAbort, { once: true });

    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

/**
 * Loads and validates the same-origin logo manifest once via DATA_HUB shared cache.
 * Never caches empty/failed responses so transient warm-up failures cleanly recover.
 */
export function loadUnderlyingLogos(
  force = false,
  signal?: AbortSignal
): Promise<Readonly<Record<string, UnderlyingLogoEntry>>> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal));
  }
  if (!force && loadedManifest !== null) {
    return Promise.resolve(loadedManifest);
  }
  if (!force && inFlightLoad) {
    return raceWithSignal(inFlightLoad, signal);
  }

  const url = buildApiUrl(LOGO_MANIFEST_PATH);

  const task = (async (): Promise<Readonly<Record<string, UnderlyingLogoEntry>>> => {
    try {
      const res = await sharedFetchJson<Record<string, unknown>>(
        url,
        { cache: 'no-cache' },
        {
          ttlMs: force ? 0 : MANIFEST_CACHE_TTL_MS,
          timeoutMs: API_TIMEOUTS.CATALOGUE,
          bypassCache: force,
          retries: 1,
          tags: ['logos', 'manifest'],
        }
      );

      if (!res.ok || !isPlainRecord(res.data)) {
        return loadedManifest ?? {};
      }

      const validated: Record<string, UnderlyingLogoEntry> = {};
      let validCount = 0;

      for (const [rawKey, rawVal] of Object.entries(res.data)) {
        if (!isPlainRecord(rawVal)) continue;

        const sym = rawKey.trim().toUpperCase();
        const file = typeof rawVal.file === 'string' ? rawVal.file.trim() : '';
        const name = typeof rawVal.name === 'string' ? rawVal.name.trim() : sym;
        const kind =
          rawVal.kind === 'index' || rawVal.kind === 'stock'
            ? rawVal.kind
            : undefined;

        if (!sym || !isSafeLocalFilename(file)) continue;

        validated[sym] = Object.freeze({
          file,
          name: name || sym,
          ...(kind ? { kind } : {}),
        });
        validCount += 1;
      }

      // Guard against negative-cache lock on empty or malformed payloads
      if (validCount === 0) {
        return loadedManifest ?? {};
      }

      loadedManifest = Object.freeze(validated);
      loadedCount = validCount;
      notifyListeners();
      return loadedManifest;
    } catch (err: unknown) {
      if (isAbortError(err)) throw err;
      return loadedManifest ?? {};
    } finally {
      if (inFlightLoad === task) {
        inFlightLoad = null;
      }
    }
  })();

  inFlightLoad = task;
  return raceWithSignal(task, signal);
}

/**
 * Synchronous O(1) lookup for a symbol's validated manifest entry.
 */
export function getLogoEntry(symbol: string): UnderlyingLogoEntry | null {
  if (!loadedManifest || !symbol) return null;
  const canonical = normalizeSymbol(symbol);
  if (!canonical) return null;
  return loadedManifest[canonical] ?? null;
}

/**
 * Synchronous O(1) lookup for a symbol's safe local logo URL.
 * Returns null if not present in manifest or if that URL previously failed to load.
 */
export function underlyingLogoUrl(symbol: string): string | null {
  const entry = getLogoEntry(symbol);
  if (!entry) return null;

  const url = `${LOGO_BASE_PATH}/${entry.file}`;
  if (failedUrls.has(url)) return null;
  return url;
}

/**
 * Marks a local logo URL as failed globally so no other card retries a known 404.
 */
export function markLogoUrlFailed(url: string): void {
  if (!url || failedUrls.has(url)) return;
  if (failedUrls.size >= MAX_FAILED_CACHE) {
    const oldest = failedUrls.values().next().value;
    if (oldest) failedUrls.delete(oldest);
  }
  failedUrls.add(url);
  notifyListeners();
}

export function isLogoUrlFailed(url: string): boolean {
  return Boolean(url && failedUrls.has(url));
}

export function clearFailedLogoUrls(): void {
  if (failedUrls.size === 0) return;
  failedUrls.clear();
  notifyListeners();
}

export function isLogoManifestLoaded(): boolean {
  return loadedManifest !== null;
}

export function getLogoCount(): number {
  return loadedCount;
}

/**
 * Monotonic version counter for React 19 `useSyncExternalStore` snapshots.
 */
export function getLogoManifestVersion(): number {
  return manifestVersion;
}

export function subscribeLogoManifest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}