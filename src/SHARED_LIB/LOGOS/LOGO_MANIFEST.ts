// src/SHARED_LIB/LOGOS/LOGO_MANIFEST.ts

import { API_TIMEOUTS, buildApiUrl } from '../../DATA_HUB/API_CONFIG';
import { sharedFetchJson } from '../../DATA_HUB/REQUEST_CACHE';

/**
 * ============================================================================
 * LOCAL BRAND LOGO MANIFEST ENGINE
 * Single Responsibility: Load/validate /brand/underlyings/manifest.json via
 * central DATA_HUB cache, resolve safe local asset URLs with symbol alias
 * mapping, track failed image URLs globally, and notify UI subscribers.
 * Zero React/DOM UI, Zero External URLs, Zero Fabricated Paths.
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

const SYMBOL_LOGO_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'NIFTY 50': 'NIFTY',
  NIFTY50: 'NIFTY',
  'BANK NIFTY': 'BANKNIFTY',
  'NIFTY BANK': 'BANKNIFTY',
  'FIN NIFTY': 'FINNIFTY',
  'NIFTY FIN SERVICE': 'FINNIFTY',
  'MIDCAP NIFTY': 'MIDCPNIFTY',
  'NIFTY MID SELECT': 'MIDCPNIFTY',
  TATAMOTORS: 'TMPV',
  ZOMATO: 'ETERNAL',
  LTIM: 'LTM',
  'MCDOWELL-N': 'UNITDSPR',
  MOTHERSUMI: 'MOTHERSON',
});

let loadedManifest: Readonly<Record<string, UnderlyingLogoEntry>> | null = null;
let inFlightLoad: Promise<Readonly<Record<string, UnderlyingLogoEntry>>> | null = null;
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
      // Isolate subscriber errors
    }
  });
}

/**
 * Loads and validates the same-origin logo manifest once via DATA_HUB shared cache.
 * Never locks an empty object on transient network failures so recovery succeeds automatically.
 */
export function loadUnderlyingLogos(
  force = false
): Promise<Readonly<Record<string, UnderlyingLogoEntry>>> {
  if (!force && loadedManifest !== null) {
    return Promise.resolve(loadedManifest);
  }
  if (!force && inFlightLoad) {
    return inFlightLoad;
  }

  const url = buildApiUrl(LOGO_MANIFEST_PATH);

  const task = (async (): Promise<Readonly<Record<string, UnderlyingLogoEntry>>> => {
    try {
      const res = await sharedFetchJson<Record<string, unknown>>(
        url,
        { cache: 'no-cache' },
        {
          ttlMs: force ? 0 : 300_000,
          timeoutMs: API_TIMEOUTS.CATALOGUE,
          bypassCache: force,
          retries: 1,
        }
      );

      if (!res.ok || !isPlainRecord(res.data)) {
        return loadedManifest ?? {};
      }

      const validated: Record<string, UnderlyingLogoEntry> = {};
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
      }

      loadedManifest = Object.freeze(validated);
      notifyListeners();
      return loadedManifest;
    } catch {
      return loadedManifest ?? {};
    } finally {
      if (inFlightLoad === task) {
        inFlightLoad = null;
      }
    }
  })();

  inFlightLoad = task;
  return task;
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
 * Marks a local logo URL as failed globally so no other component retries a known 404.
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

export function isLogoManifestLoaded(): boolean {
  return loadedManifest !== null;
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