// src/SHARED_LIB/LOGOS/UNDERLYINGS_LOADER.ts

import {
  API_ENDPOINTS,
  API_TIMEOUTS,
  buildApiUrl,
  isAbortError,
  sharedFetchJson,
} from '../../DATA_HUB';

/**
 * ============================================================================
 * UNDERLYINGS CATALOGUE LOADER & PRE-INDEXED SYMBOL SEARCH ENGINE
 * Single Responsibility: Load/validate /underlyings.json through the central
 * DATA_HUB deduplication cache (sharing ['catalogue', 'universe'] tags),
 * provide frozen O(1) symbol lookups, WeakMap pre-indexed ranked search, and
 * recent symbol history.
 * Zero UI, Zero Deep Imports, Zero Fake Fallback Entries.
 * ============================================================================
 */

export interface Underlying {
  readonly symbol: string;
  readonly name: string;
  readonly apiKey: string;
  readonly lot: number;
  readonly expiries?: readonly string[];
  readonly kind: 'index' | 'stock';
  readonly exch: string;
  readonly sector?: string;
  readonly baskets?: readonly string[];
}

export interface ThemeDirectoryEntry {
  readonly label: string;
  readonly count: number;
}

export interface ThemeDirectory {
  readonly sectors: Readonly<Record<string, ThemeDirectoryEntry>>;
  readonly baskets: Readonly<Record<string, ThemeDirectoryEntry>>;
}

interface RawUnderlyingsPayload {
  underlyings?: unknown;
  themes?: unknown;
}

interface IndexedUnderlying {
  readonly item: Underlying;
  readonly symUpper: string;
  readonly nameUpper: string;
  readonly aliasUpper: string;
  readonly haystack: string;
  readonly compactHaystack: string;
  readonly kindPenalty: number;
}

export const PINNED_SYMBOLS: readonly string[] = Object.freeze([
  'NIFTY',
  'BANKNIFTY',
  'FINNIFTY',
  'MIDCPNIFTY',
  'SENSEX',
  'BANKEX',
]);

export const HEADER_MARKET_SYMBOLS: readonly string[] = Object.freeze([
  'NIFTY',
  'BANKNIFTY',
  'SENSEX',
]);

const PINNED_SET = new Set<string>(PINNED_SYMBOLS);

const UNDERLYING_SEARCH_ALIASES: Readonly<Record<string, readonly string[]>> =
  Object.freeze({
    NIFTY: ['NIFTY 50', 'NIFTY50', 'NIFTY_50'],
    BANKNIFTY: ['BANK NIFTY', 'NIFTY BANK', 'BANK_NIFTY'],
    FINNIFTY: ['FIN NIFTY', 'NIFTY FIN SERVICE', 'NIFTY FINANCIAL SERVICES'],
    MIDCPNIFTY: ['MIDCAP NIFTY', 'NIFTY MID SELECT', 'MIDCAP'],
    SENSEX: ['BSE SENSEX', 'SENSEX 30'],
    BANKEX: ['BSE BANKEX'],
    INDHOTEL: ['INDIAN HOTELS CO', 'INDIAN HOTELS COMPANY', 'TAJ HOTELS'],
    POLYCAB: ['POLYCAB INDIA'],
    TMPV: ['TATAMOTORS', 'TATA MOTORS'],
    ETERNAL: ['ZOMATO', 'BLINKIT'],
    LTM: ['LTIM', 'LTIMINDTREE', 'MINDTREE'],
    UNITDSPR: ['MCDOWELL-N', 'UNITED SPIRITS', 'DIAGEO'],
    MOTHERSON: ['MOTHERSUMI', 'SAMVARDHANA MOTHERSON'],
    DMART: ['AVENUE SUPERMARTS'],
    NAUKRI: ['INFO EDGE'],
    POLICYBZR: ['PB FINTECH', 'POLICYBAZAAR'],
    PAYTM: ['ONE 97 COMMUNICATIONS'],
  });

const RECENT_STORAGE_KEY = 'ui:underlying:recent';
const RECENT_LIMIT = 8;
const EMPTY_FROZEN_LIST: Underlying[] = Object.freeze([]) as unknown as Underlying[];

let loadedUniverse: Underlying[] | null = null;
let loadedThemeDirectory: ThemeDirectory | null = null;
let bySymbolMap = new Map<string, Underlying>();
let inFlightLoad: Promise<Underlying[]> | null = null;

/**
 * WeakMap cache storing pre-normalized search corpus per list reference.
 * Prevents repeated regex and uppercase allocations on every keystroke.
 */
const searchIndexCache = new WeakMap<
  readonly Underlying[],
  readonly IndexedUnderlying[]
>();

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function normalizeUnderlyingRow(raw: unknown): Underlying | null {
  if (!isPlainRecord(raw)) return null;

  const symbol =
    typeof raw.symbol === 'string' ? raw.symbol.trim().toUpperCase() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';
  const lot = typeof raw.lot === 'number' ? raw.lot : Number.NaN;
  const kind =
    raw.kind === 'index' || raw.kind === 'stock' ? raw.kind : null;
  const exch =
    typeof raw.exch === 'string' && raw.exch.trim()
      ? raw.exch.trim().toUpperCase()
      : '';

  if (
    !symbol ||
    !apiKey.includes(':') ||
    !Number.isFinite(lot) ||
    lot <= 0 ||
    !kind ||
    !exch
  ) {
    return null;
  }

  const sector =
    typeof raw.sector === 'string' && raw.sector.trim()
      ? raw.sector.trim()
      : undefined;

  const baskets = Array.isArray(raw.baskets)
    ? raw.baskets.filter(
        (b): b is string => typeof b === 'string' && b.trim().length > 0
      )
    : undefined;

  const expiries = Array.isArray(raw.expiries)
    ? raw.expiries.filter(
        (e): e is string => typeof e === 'string' && e.trim().length > 0
      )
    : undefined;

  return Object.freeze({
    symbol,
    name: name || symbol,
    apiKey,
    lot: Math.round(lot),
    kind,
    exch,
    ...(sector ? { sector } : {}),
    ...(baskets && baskets.length > 0
      ? { baskets: Object.freeze(baskets) }
      : {}),
    ...(expiries && expiries.length > 0
      ? { expiries: Object.freeze(expiries) }
      : {}),
  });
}

function normalizeThemeGroup(
  rawGroup: unknown
): Readonly<Record<string, ThemeDirectoryEntry>> {
  const out: Record<string, ThemeDirectoryEntry> = {};
  if (!isPlainRecord(rawGroup)) return Object.freeze(out);

  for (const [id, entry] of Object.entries(rawGroup)) {
    if (!isPlainRecord(entry)) continue;
    const label = typeof entry.label === 'string' ? entry.label.trim() : '';
    const count =
      typeof entry.count === 'number' && Number.isFinite(entry.count)
        ? Math.max(0, Math.round(entry.count))
        : 0;
    if (label) {
      out[id] = Object.freeze({ label, count });
    }
  }
  return Object.freeze(out);
}

function parseThemeDirectory(raw: unknown): ThemeDirectory | null {
  if (!isPlainRecord(raw)) return null;
  return Object.freeze({
    sectors: normalizeThemeGroup(raw.sectors),
    baskets: normalizeThemeGroup(raw.baskets),
  });
}

function getSearchIndex(
  list: readonly Underlying[]
): readonly IndexedUnderlying[] {
  const cached = searchIndexCache.get(list);
  if (cached) return cached;

  const indexed: IndexedUnderlying[] = new Array(list.length);
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    const symUpper = item.symbol.toUpperCase();
    const nameUpper = (item.name || '').toUpperCase();
    const aliases = UNDERLYING_SEARCH_ALIASES[symUpper];
    const aliasUpper = aliases ? aliases.join(' ').toUpperCase() : '';
    const haystack = aliasUpper
      ? `${symUpper} ${nameUpper} ${aliasUpper}`
      : `${symUpper} ${nameUpper}`;

    indexed[i] = {
      item,
      symUpper,
      nameUpper,
      aliasUpper,
      haystack,
      compactHaystack: haystack.replace(/[^A-Z0-9]/g, ''),
      kindPenalty: item.kind === 'index' ? 0 : 0.5,
    };
  }

  searchIndexCache.set(list, indexed);
  return indexed;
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
 * Loads and validates /underlyings.json via the central DATA_HUB deduplication cache.
 * Shares ['catalogue', 'universe'] tags with DATA_HUB/UNIVERSE_STORE.
 * Never caches failed network attempts so subsequent calls cleanly recover.
 */
export function loadUnderlyings(
  force = false,
  signal?: AbortSignal
): Promise<Underlying[]> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal));
  }
  if (!force && loadedUniverse && loadedUniverse.length > 0) {
    return Promise.resolve(loadedUniverse);
  }
  if (!force && inFlightLoad) {
    return raceWithSignal(inFlightLoad, signal);
  }

  const url = buildApiUrl(API_ENDPOINTS.UNDERLYINGS_CATALOGUE);

  const task = (async (): Promise<Underlying[]> => {
    try {
      const res = await sharedFetchJson<RawUnderlyingsPayload>(
        url,
        { cache: 'no-cache' },
        {
          ttlMs: force ? 0 : 60_000,
          timeoutMs: API_TIMEOUTS.CATALOGUE,
          bypassCache: force,
          retries: 2,
          tags: ['catalogue', 'universe'],
        }
      );

      if (!res.ok || !res.data) {
        return loadedUniverse ?? EMPTY_FROZEN_LIST;
      }

      const rawList = Array.isArray(res.data.underlyings)
        ? res.data.underlyings
        : [];
      const valid: Underlying[] = [];
      const nextMap = new Map<string, Underlying>();

      for (let i = 0; i < rawList.length; i += 1) {
        const parsed = normalizeUnderlyingRow(rawList[i]);
        if (parsed && !nextMap.has(parsed.symbol)) {
          valid.push(parsed);
          nextMap.set(parsed.symbol, parsed);
        }
      }

      if (valid.length === 0) {
        if (import.meta.env.DEV) {
          console.warn(
            '[UNDERLYINGS_LOADER] Catalogue returned zero valid entries.'
          );
        }
        return loadedUniverse ?? EMPTY_FROZEN_LIST;
      }

      const frozenList = Object.freeze(valid) as unknown as Underlying[];
      loadedThemeDirectory = parseThemeDirectory(res.data.themes);
      loadedUniverse = frozenList;
      bySymbolMap = nextMap;

      if (import.meta.env.DEV && valid.length < rawList.length) {
        console.warn(
          `[UNDERLYINGS_LOADER] Skipped ${rawList.length - valid.length} invalid catalogue entries.`
        );
      }

      return frozenList;
    } catch (err: unknown) {
      if (isAbortError(err)) throw err;
      return loadedUniverse ?? EMPTY_FROZEN_LIST;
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
 * Synchronous access to loaded sector & basket labels (null until loaded).
 */
export function getThemeDirectory(): ThemeDirectory | null {
  return loadedThemeDirectory;
}

/**
 * Synchronous referentially-stable access to the frozen loaded underlyings list.
 */
export function getUniverse(): Underlying[] {
  return loadedUniverse ?? EMPTY_FROZEN_LIST;
}

/**
 * O(1) lookup for a single underlying by canonical symbol.
 */
export function getUnderlyingBySymbol(symbol: string): Underlying | undefined {
  if (!symbol) return undefined;
  return bySymbolMap.get(symbol.trim().toUpperCase());
}

/**
 * Returns pinned flagship indices present in the loaded catalogue in PINNED_SYMBOLS order.
 */
export function getPinnedUnderlyings(): Underlying[] {
  const out: Underlying[] = [];
  for (let i = 0; i < PINNED_SYMBOLS.length; i += 1) {
    const item = bySymbolMap.get(PINNED_SYMBOLS[i]);
    if (item) out.push(item);
  }
  return out;
}

/**
 * Filters the loaded catalogue by instrument kind ('index' | 'stock').
 */
export function getUnderlyingsByKind(kind: 'index' | 'stock'): Underlying[] {
  return getUniverse().filter((item) => item.kind === kind);
}

/**
 * Pre-indexed weighted symbol search.
 * Ranking: Exact symbol > Symbol prefix > Name prefix > Symbol substring >
 * Name substring > Alias match > Compact match > Multi-token match.
 * Indices rank ahead of stocks at equal match tiers.
 */
export function searchUnderlyings(
  query: string,
  list: readonly Underlying[] = getUniverse(),
  limit = 30
): Underlying[] {
  if (!list || list.length === 0) return [];
  const safeLimit = Math.max(1, Math.floor(limit));
  const q = query.trim().toUpperCase();
  if (!q) return list.slice(0, safeLimit);

  const indexed = getSearchIndex(list);
  const compactQuery = q.replace(/[^A-Z0-9]/g, '');
  const tokens = q.split(/[^A-Z0-9]+/).filter(Boolean);
  const multiToken = tokens.length > 1;

  const scored: Array<{ item: Underlying; score: number }> = [];

  for (let i = 0; i < indexed.length; i += 1) {
    const row = indexed[i];
    let score = -1;

    if (row.symUpper === q) score = 0;
    else if (row.symUpper.startsWith(q)) score = 1;
    else if (row.nameUpper.startsWith(q)) score = 1.5;
    else if (row.symUpper.includes(q)) score = 2;
    else if (row.nameUpper.includes(q)) score = 3;
    else if (row.aliasUpper && row.aliasUpper.includes(q)) score = 3.25;
    else if (compactQuery && row.compactHaystack.includes(compactQuery)) {
      score = 3.5;
    } else if (multiToken && tokens.every((tok) => row.haystack.includes(tok))) {
      score = 4;
    }

    if (score >= 0) {
      scored.push({ item: row.item, score: score + row.kindPenalty });
    }
  }

  scored.sort(
    (a, b) => a.score - b.score || a.item.symbol.localeCompare(b.item.symbol)
  );

  const outLen = Math.min(scored.length, safeLimit);
  const result: Underlying[] = new Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    result[i] = scored[i].item;
  }
  return result;
}

/* ── Recent Symbols Persistence (localStorage) ────────────────────────────── */

export function getRecent(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .slice(0, RECENT_LIMIT);
  } catch {
    return [];
  }
}

export function pushRecent(symbol: string): void {
  if (typeof window === 'undefined') return;
  const clean = symbol.trim().toUpperCase();
  if (!clean || PINNED_SET.has(clean)) return;

  const next = [clean, ...getRecent().filter((s) => s !== clean)].slice(
    0,
    RECENT_LIMIT
  );
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage quota or private mode
  }
}

export function clearRecent(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(RECENT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}