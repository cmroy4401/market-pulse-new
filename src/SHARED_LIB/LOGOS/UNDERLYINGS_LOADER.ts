// src/SHARED_LIB/LOGOS/UNDERLYINGS_LOADER.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/LOGOS/UNDERLYINGS_LOADER.ts — STEP 02 (FILE 15/37)
 * LIVE UNDERLYINGS FACADE, DYNAMIC BASKETS, TYPO-TOLERANT SEARCH & RECENT STORE
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the self-contained, page-agnostic UI discovery, projection, and
 *   command-palette search layer directly over `src/DATA_HUB/` (`universeStore`)
 *   with zero dependency on legacy `public/underlyings.json`:
 *     - Zero duplicate HTTP/ETag/BroadcastChannel/ISIN logic (100% delegated
 *       to `DATA_HUB/UNIVERSE_STORE.ts` under 1 File = 1 Job).
 *     - Projects the live reactive spot universe (Core 6 + 22 Sectoral +
 *       live 218+ F&O spot equities + 4 Extended indices) through a `WeakMap`
 *       derived cache keyed by `UniverseSnapshot` reference for zero-allocation
 *       O(1) lookups and automatic garbage collection on catalogue rotation.
 *     - Computes dynamic thematic baskets (PSU, Adani, Tata, Bajaj, Defence,
 *       Railways, Green Energy, EMS, Capital Market Plays) strictly
 *       intersected with active F&O stocks so retired symbols never appear.
 *     - Implements a multi-tier command-palette search engine with acronym /
 *       initialism matching, word-boundary scoring, early-exit bounded
 *       Damerau-Levenshtein typo tolerance (handles letter transpositions),
 *       highlight match spans (`MatchSpan[]`), frecency/pinned boosts, and a
 *       bounded 64-entry LRU query cache invalidated on universe mutation.
 *     - Maintains a referentially stable, frecency-weighted recent symbols
 *       store (`ui:underlying:recent`) safe for React 19 `useSyncExternalStore`
 *       with canonical alias normalization, private-mode fallback, cross-tab
 *       `storage` sync, and deterministic `disposeUnderlyingsLoader()` cleanup.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `../../DATA_HUB` barrel (`universeStore` selectors, sync,
 *              symbology, sector slugifiers, option eligibility, abort guards).
 *   - Exports: Types (`UnderlyingKind`, `UnderlyingCategory`, `Underlying`,
 *              `ThemeDirectoryEntry`, `ThemeDirectory`, `UnderlyingMatchTier`,
 *              `MatchSpan`, `UnderlyingSearchOptions`, `UnderlyingSearchHit`,
 *              `RecentSymbolEntry`, `UnderlyingsFacadeSnapshot`), constants
 *              (`PINNED_SYMBOLS`, `OPTION_PINNED_SYMBOLS`,
 *              `HEADER_MARKET_SYMBOLS`, `RECENT_UNDERLYINGS_LIMIT`,
 *              `RECENT_STORAGE_KEY`), sync/store API (`loadUnderlyings`,
 *              `isUnderlyingsSynced`, `getUnderlyingsVersion`,
 *              `getUnderlyingsSnapshot`, `subscribeUnderlyings`,
 *              `disposeUnderlyingsLoader`), lookups (`getThemeDirectory`,
 *              `getUniverse`, `normalizeUnderlyingSymbol`,
 *              `getUnderlyingBySymbol`, `getUnderlyingByQuoteSymbol`,
 *              `getUnderlyingsBySector`, `getUnderlyingsByBasket`,
 *              `getPinnedUnderlyings`, `getUnderlyingsByKind`,
 *              `getSectorIds`, `getBasketIds`, `getSectorLabel`,
 *              `getBasketLabel`, `getUnderlyingPeers`), search
 *              (`searchUnderlyingsDetailed`, `searchUnderlyings`), and recent
 *              store (`getRecent`, `getRecentEntries`, `getRecentVersion`,
 *              `pushRecent`, `removeRecent`, `clearRecent`, `subscribeRecent`).
 *   - State:   `WeakMap` snapshot projection cache, bounded 64-entry query
 *              LRU cache, version-memoized recent snapshots, in-memory recent
 *              fallback + cross-tab storage listener, and subscriber sets.
 *
 * Connected Modules:
 *   - Imports: `../../DATA_HUB` (barrel only — zero deep imports).
 *   - Used by: `LOGOS/index.ts`, `HEADER_SHELL/`, `STOCKS_TAB/`,
 *              `INTRADAY_BOOSTER/`, `CHART_PAGE/`, `AI_AGENTS/`, and
 *              `src/SHARED_LIB/index.ts`.
 * ============================================================================
 */

import {
  getUniversePeers,
  getUniverseSnapshot,
  isAbortError,
  isOptionEligibleIndex,
  isRequestCacheError,
  resolveSectorSlug,
  resolveUniverseQuoteSymbol,
  resolveUniverseSymbol,
  slugifySector,
  subscribeUniverse,
  syncUniverseFromServer,
  type MasterInstrument,
  type UniverseSnapshot,
  type UniverseSource,
  type UniverseSyncStatus,
} from '../../DATA_HUB';

export type UnderlyingKind = 'index' | 'stock';
export type UnderlyingCategory = MasterInstrument['category'];

export interface Underlying {
  readonly symbol: string;
  readonly name: string;
  /** Canonical Upstox spot instrument key (`NSE_EQ|INE...`, `NSE_INDEX|...`, `BSE_INDEX|...`). */
  readonly apiKey: string;
  /** Explicit alias for `apiKey` aligned with `MasterInstrument.instrumentKey`. */
  readonly instrumentKey: string;
  /** Real exchange F&O lot size when synced from server, or `null` when unavailable (never fabricated). */
  readonly lot: number | null;
  readonly expiries?: readonly string[];
  readonly kind: UnderlyingKind;
  readonly category: UnderlyingCategory;
  readonly exch: string;
  readonly sector?: string;
  readonly sectorSlug?: string;
  readonly baskets?: readonly string[];
  readonly aliases?: readonly string[];
  readonly hasOptions: boolean;
}

export interface ThemeDirectoryEntry {
  readonly label: string;
  readonly count: number;
}

export interface ThemeDirectory {
  readonly sectors: Readonly<Record<string, ThemeDirectoryEntry>>;
  readonly baskets: Readonly<Record<string, ThemeDirectoryEntry>>;
}

export type UnderlyingMatchTier =
  | 'exact-symbol'
  | 'resolved-alias'
  | 'symbol-prefix'
  | 'acronym'
  | 'word-prefix'
  | 'symbol-substring'
  | 'name-substring'
  | 'alias-substring'
  | 'compact'
  | 'multi-token'
  | 'theme'
  | 'fuzzy'
  | 'browse';

export interface MatchSpan {
  readonly start: number;
  readonly end: number;
}

export interface UnderlyingSearchOptions {
  readonly limit?: number;
  readonly kind?: UnderlyingKind;
  readonly category?: UnderlyingCategory;
  /** Filter by canonical sector name, slug, or alias. */
  readonly sector?: string;
  /** Filter by thematic basket id (e.g. `'psu'`, `'tata-group'`, `'defence'`). */
  readonly basket?: string;
  /** Filter by exchange (`'NSE'` | `'BSE'`). */
  readonly exchange?: string;
  /** Restrict results strictly to option-eligible indices and active F&O stocks. */
  readonly optionsOnly?: boolean;
  /** Include the 4 extended broad/exchange indices (`NIFTYNXT50`, `NIFTY100`, `NIFTY500`, `BANKEX`). Default: `true`. */
  readonly includeExtended?: boolean;
  /** Apply mild ranking boost for Core 6 pinned benchmarks. Default: `true`. */
  readonly boostPinned?: boolean;
  /** Apply mild frecency boost for recently opened symbols. Default: `true`. */
  readonly boostRecent?: boolean;
}

export interface UnderlyingSearchHit {
  readonly item: Underlying;
  readonly score: number;
  readonly tier: UnderlyingMatchTier;
  readonly symbolSpans: readonly MatchSpan[];
  readonly nameSpans: readonly MatchSpan[];
}

export interface RecentSymbolEntry {
  readonly symbol: string;
  readonly lastUsedAt: number;
  readonly count: number;
}

export interface UnderlyingsFacadeSnapshot {
  readonly version: number;
  readonly revision: number;
  readonly source: UniverseSource;
  readonly syncStatus: UniverseSyncStatus;
  readonly lastSyncedAt: number | null;
  readonly totalCount: number;
  readonly stockCount: number;
  readonly indexCount: number;
  readonly underlyings: readonly Underlying[];
  readonly themeDirectory: ThemeDirectory;
}

/** Exact 6 Core Benchmark Indices mirrored from `DATA_HUB/MASTER_INDICES.ts`. */
export const PINNED_SYMBOLS: readonly string[] = Object.freeze([
  'NIFTY',
  'SENSEX',
  'BANKNIFTY',
  'MIDCPNIFTY',
  'FINNIFTY',
  'INDIAVIX',
]);

/** Option-tradable core benchmark indices (excludes non-derivative `INDIAVIX`). */
export const OPTION_PINNED_SYMBOLS: readonly string[] = Object.freeze([
  'NIFTY',
  'SENSEX',
  'BANKNIFTY',
  'MIDCPNIFTY',
  'FINNIFTY',
]);

/** Compact header benchmark ticker strip symbols. */
export const HEADER_MARKET_SYMBOLS: readonly string[] = Object.freeze([
  'NIFTY',
  'BANKNIFTY',
  'SENSEX',
]);

export const RECENT_STORAGE_KEY = 'ui:underlying:recent';
export const RECENT_UNDERLYINGS_LIMIT = 8;

const PINNED_SET: ReadonlySet<string> = new Set(PINNED_SYMBOLS);
const EMPTY_UNDERLYINGS: readonly Underlying[] = Object.freeze([]);
const EMPTY_SPANS: readonly MatchSpan[] = Object.freeze([]);
const EMPTY_RECENT_STRINGS: readonly string[] = Object.freeze([]);
const EMPTY_RECENT_ENTRIES: readonly RecentSymbolEntry[] = Object.freeze([]);
const MAX_SEARCH_CACHE_ENTRIES = 64;
const MAX_QUERY_LEN = 64;
const MAX_SEARCH_LIMIT = 100;
const DEFAULT_SEARCH_LIMIT = 30;

interface BasketDefinition {
  readonly id: string;
  readonly label: string;
  readonly symbols: readonly string[];
}

/**
 * Curated Indian F&O thematic baskets. Always dynamically intersected with
 * `snapshot.stockSymbolSet` at runtime so delisted/excluded F&O stocks never
 * appear as ghost members.
 */
const BASKET_DEFINITIONS: readonly BasketDefinition[] = Object.freeze([
  Object.freeze({
    id: 'psu',
    label: 'PSU',
    symbols: Object.freeze([
      'BANKBARODA',
      'BANKINDIA',
      'BDL',
      'BEL',
      'BHEL',
      'BPCL',
      'CANBK',
      'COALINDIA',
      'COCHINSHIP',
      'CONCOR',
      'GAIL',
      'HAL',
      'HINDPETRO',
      'HINDZINC',
      'INDIANB',
      'IOC',
      'IRFC',
      'LICI',
      'MAHABANK',
      'MAZDOCK',
      'NATIONALUM',
      'NBCC',
      'NHPC',
      'NMDC',
      'NTPC',
      'OIL',
      'ONGC',
      'PFC',
      'PNB',
      'POWERGRID',
      'RECLTD',
      'RVNL',
      'SAIL',
      'SBIN',
      'UNIONBANK',
    ]),
  }),
  Object.freeze({
    id: 'adani-group',
    label: 'Adani Group',
    symbols: Object.freeze([
      'ADANIENSOL',
      'ADANIENT',
      'ADANIGREEN',
      'ADANIPORTS',
      'ADANIPOWER',
      'AMBUJACEM',
    ]),
  }),
  Object.freeze({
    id: 'tata-group',
    label: 'Tata Group',
    symbols: Object.freeze([
      'INDHOTEL',
      'TATACONSUM',
      'TATAELXSI',
      'TATAPOWER',
      'TATASTEEL',
      'TCS',
      'TITAN',
      'TMPV',
      'TRENT',
      'VOLTAS',
    ]),
  }),
  Object.freeze({
    id: 'bajaj-group',
    label: 'Bajaj Group',
    symbols: Object.freeze(['BAJAJ-AUTO', 'BAJAJFINSV', 'BAJFINANCE']),
  }),
  Object.freeze({
    id: 'defence',
    label: 'Defence',
    symbols: Object.freeze([
      'BDL',
      'BEL',
      'COCHINSHIP',
      'DATAPATTNS',
      'HAL',
      'MAZDOCK',
      'SOLARINDS',
    ]),
  }),
  Object.freeze({
    id: 'railways',
    label: 'Railways',
    symbols: Object.freeze(['CONCOR', 'IRFC', 'RVNL']),
  }),
  Object.freeze({
    id: 'green-energy',
    label: 'Green Energy',
    symbols: Object.freeze([
      'ADANIGREEN',
      'ATHERENERG',
      'INOXWIND',
      'JSWENERGY',
      'NHPC',
      'PREMIERENE',
      'SUZLON',
      'WAAREEENER',
    ]),
  }),
  Object.freeze({
    id: 'ems',
    label: 'EMS',
    symbols: Object.freeze([
      'AMBER',
      'CGPOWER',
      'DIXON',
      'KAYNES',
      'PGEL',
      'SYRMA',
    ]),
  }),
  Object.freeze({
    id: 'capital-market-plays',
    label: 'Capital Market Plays',
    symbols: Object.freeze([
      '360ONE',
      'ANANDRATHI',
      'ANGELONE',
      'BSE',
      'CAMS',
      'CDSL',
      'KFINTECH',
      'MCX',
      'MOTILALOFS',
    ]),
  }),
]);

/**
 * High-signal trader shorthand & colloquials supplementing `DATA_HUB` aliases
 * (strictly UI discovery helpers; canonical symbology remains in `DATA_HUB`).
 */
const UI_SEARCH_SHORTHANDS: Readonly<Record<string, readonly string[]>> =
  Object.freeze({
    NIFTY: Object.freeze(['NF', 'NIFTY 50', 'NIFTY50', 'N50']),
    BANKNIFTY: Object.freeze(['BNF', 'BN', 'BANK NIFTY', 'NIFTY BANK']),
    FINNIFTY: Object.freeze(['FN', 'FIN NIFTY', 'NIFTY FIN SERVICE']),
    MIDCPNIFTY: Object.freeze(['MIDCAP', 'MIDCAP NIFTY', 'MC']),
    SENSEX: Object.freeze(['SX', 'BSE SENSEX', 'SENSEX 30']),
    INDIAVIX: Object.freeze(['VIX', 'INDIA VIX', 'VOLATILITY']),
    BANKEX: Object.freeze(['BX', 'BSE BANKEX']),
    HINDUNILVR: Object.freeze(['HUL', 'HINDUSTAN UNILEVER']),
    RELIANCE: Object.freeze(['RIL', 'RELIANCE INDUSTRIES']),
    SBIN: Object.freeze(['SBI', 'STATE BANK']),
    BANKBARODA: Object.freeze(['BOB', 'BANK OF BARODA']),
    BANKINDIA: Object.freeze(['BOI', 'BANK OF INDIA']),
    MAHABANK: Object.freeze(['BOM', 'BANK OF MAHARASHTRA']),
    HDFCBANK: Object.freeze(['HDFC', 'HDFC BANK']),
    ICICIBANK: Object.freeze(['ICICI', 'ICICI BANK']),
    KOTAKBANK: Object.freeze(['KOTAK', 'KOTAK MAHINDRA']),
    LT: Object.freeze(['L&T', 'LARSEN TOUBRO']),
    LTF: Object.freeze(['L&T FINANCE', 'LTFH']),
    LTM: Object.freeze(['LTIM', 'LTIMINDTREE', 'MINDTREE']),
    'M&M': Object.freeze(['MM', 'MAHINDRA', 'M AND M']),
    'GVT&D': Object.freeze(['GVTD', 'GE VERNOVA', 'GE T&D']),
    TMPV: Object.freeze(['TATAMOTORS', 'TATA MOTORS', 'TML']),
    ETERNAL: Object.freeze(['ZOMATO', 'BLINKIT']),
    INDHOTEL: Object.freeze(['TAJ', 'TAJ HOTELS', 'INDIAN HOTELS']),
    DMART: Object.freeze(['AVENUE SUPERMARTS']),
    NAUKRI: Object.freeze(['INFO EDGE']),
    POLICYBZR: Object.freeze(['PB FINTECH', 'POLICYBAZAAR', 'PB']),
    PAYTM: Object.freeze(['ONE 97', 'ONE97']),
    UNITDSPR: Object.freeze(['MCDOWELL-N', 'DIAGEO', 'UNITED SPIRITS']),
    ICICILIFE: Object.freeze(['ICICIPRULI', 'ICICI PRUDENTIAL', 'IPRU']),
    GMRAIRPORT: Object.freeze(['GMRINFRA', 'GMR']),
    ADANIENSOL: Object.freeze(['ADANITRANS', 'ADANI TRANSMISSION']),
    MOTHERSON: Object.freeze(['MOTHERSUMI', 'SAMVARDHANA']),
    ENRIN: Object.freeze(['SIEMENS ENERGY']),
    ATHERENERG: Object.freeze(['ATHER', 'ATHER ENERGY']),
  });

const BASKETS_BY_SYMBOL: ReadonlyMap<string, readonly string[]> = (() => {
  const grouped = new Map<string, string[]>();
  for (const basket of BASKET_DEFINITIONS) {
    for (const sym of basket.symbols) {
      let list = grouped.get(sym);
      if (!list) {
        list = [];
        grouped.set(sym, list);
      }
      list.push(basket.id);
    }
  }
  const frozen = new Map<string, readonly string[]>();
  for (const [sym, list] of grouped.entries()) {
    frozen.set(sym, Object.freeze(list));
  }
  return frozen;
})();

const BASKET_LABEL_BY_ID: ReadonlyMap<string, string> = new Map(
  BASKET_DEFINITIONS.map((b) => [b.id, b.label])
);
interface IndexedUnderlyingRow {
  readonly item: Underlying;
  readonly symUpper: string;
  readonly symCompact: string;
  readonly nameUpper: string;
  readonly nameWords: readonly string[];
  readonly acronyms: readonly string[];
  readonly aliasList: readonly string[];
  readonly aliasCompactList: readonly string[];
  readonly themeTokensUpper: string;
  readonly haystack: string;
  readonly compactHaystack: string;
  readonly categoryPenalty: number;
}

interface ProjectedCatalogue {
  readonly version: number;
  readonly underlyings: readonly Underlying[];
  readonly indices: readonly Underlying[];
  readonly stocks: readonly Underlying[];
  readonly pinned: readonly Underlying[];
  readonly sectorIds: readonly string[];
  readonly basketIds: readonly string[];
  readonly bySymbol: ReadonlyMap<string, Underlying>;
  readonly bySectorSlug: ReadonlyMap<string, readonly Underlying[]>;
  readonly byBasketId: ReadonlyMap<string, readonly Underlying[]>;
  readonly themeDirectory: ThemeDirectory;
  readonly indexedRows: readonly IndexedUnderlyingRow[];
  readonly facadeSnapshot: UnderlyingsFacadeSnapshot;
}

const snapshotProjectionCache = new WeakMap<
  Readonly<UniverseSnapshot>,
  ProjectedCatalogue
>();
const customListIndexCache = new WeakMap<
  readonly Underlying[],
  readonly IndexedUnderlyingRow[]
>();
const searchResultLru = new Map<string, readonly UnderlyingSearchHit[]>();

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function buildAcronyms(
  nameUpper: string,
  nameWords: readonly string[]
): readonly string[] {
  if (nameWords.length < 2) return Object.freeze([]);
  const stopWords = new Set([
    'OF',
    'AND',
    'THE',
    'IN',
    'LTD',
    'LIMITED',
    'CO',
    'INDIA',
  ]);
  let fullInitials = '';
  let coreInitials = '';

  for (const word of nameWords) {
    const ch = word.charAt(0);
    if (!ch) continue;
    fullInitials += ch;
    if (!stopWords.has(word)) {
      coreInitials += ch;
    }
  }

  const out: string[] = [];
  if (fullInitials.length >= 2) out.push(fullInitials);
  if (coreInitials.length >= 2 && coreInitials !== fullInitials) {
    out.push(coreInitials);
  }
  if (nameUpper.includes('&')) {
    const ampCompact = nameWords.map((w) => w.charAt(0)).join('');
    if (ampCompact.length >= 2 && !out.includes(ampCompact)) {
      out.push(ampCompact);
    }
  }
  return Object.freeze(out);
}

function buildIndexedRow(
  item: Underlying,
  sectorLabelMap?: ReadonlyMap<string, string>
): IndexedUnderlyingRow {
  const symUpper = item.symbol.toUpperCase();
  const symCompact = symUpper.replace(/[^A-Z0-9&]/g, '');
  const nameUpper = (item.name || symUpper).toUpperCase();
  const nameWords = nameUpper.split(/[^A-Z0-9&]+/).filter(Boolean);
  const acronyms = buildAcronyms(nameUpper, nameWords);

  const aliasSet = new Set<string>();
  if (item.aliases) {
    for (const alias of item.aliases) {
      const clean = alias.trim().toUpperCase();
      if (clean && clean !== symUpper) aliasSet.add(clean);
    }
  }
  const uiAliases = UI_SEARCH_SHORTHANDS[symUpper];
  if (uiAliases) {
    for (const alias of uiAliases) {
      if (alias !== symUpper) aliasSet.add(alias);
    }
  }

  const aliasList = Object.freeze([...aliasSet]);
  const aliasCompactList = Object.freeze(
    aliasList.map((a) => a.replace(/[^A-Z0-9&]/g, ''))
  );

  const themeParts: string[] = [];
  if (item.sector) themeParts.push(item.sector.toUpperCase());
  if (item.sectorSlug) {
    const label = sectorLabelMap?.get(item.sectorSlug);
    if (label) themeParts.push(label.toUpperCase());
  }
  if (item.baskets) {
    for (const bId of item.baskets) {
      themeParts.push(bId.toUpperCase());
      const bLabel = BASKET_LABEL_BY_ID.get(bId);
      if (bLabel) themeParts.push(bLabel.toUpperCase());
    }
  }

  const themeTokensUpper = themeParts.join(' ');
  const haystack = [symUpper, nameUpper, aliasList.join(' '), themeTokensUpper]
    .filter(Boolean)
    .join(' ');

  const categoryPenalty =
    item.category === 'core-index'
      ? 0
      : item.category === 'sector-index'
        ? 0.25
        : item.category === 'stock'
          ? 0.5
          : 0.75;

  return Object.freeze({
    item,
    symUpper,
    symCompact,
    nameUpper,
    nameWords: Object.freeze(nameWords),
    acronyms,
    aliasList,
    aliasCompactList,
    themeTokensUpper,
    haystack,
    compactHaystack: haystack.replace(/[^A-Z0-9&]/g, ''),
    categoryPenalty,
  });
}

function projectMasterInstrument(master: Readonly<MasterInstrument>): Underlying {
  const kind: UnderlyingKind = master.isIndex ? 'index' : 'stock';
  const sector =
    typeof master.sector === 'string' && master.sector.trim()
      ? master.sector.trim()
      : undefined;
  const sectorSlug =
    typeof master.sectorSlug === 'string' && master.sectorSlug.trim()
      ? master.sectorSlug.trim().toLowerCase()
      : sector
        ? slugifySector(sector)
        : undefined;
  const baskets =
    kind === 'stock' ? BASKETS_BY_SYMBOL.get(master.symbol) : undefined;
  const hasOptions =
    kind === 'stock' ? true : isOptionEligibleIndex(master.symbol);

  return Object.freeze({
    symbol: master.symbol,
    name: master.name,
    apiKey: master.instrumentKey,
    instrumentKey: master.instrumentKey,
    lot:
      typeof master.lotSize === 'number' &&
      Number.isInteger(master.lotSize) &&
      master.lotSize > 0
        ? master.lotSize
        : null,
    kind,
    category: master.category,
    exch:
      master.exchange ??
      (master.instrumentKey.toUpperCase().startsWith('BSE_') ? 'BSE' : 'NSE'),
    hasOptions,
    ...(sector ? { sector } : {}),
    ...(sectorSlug ? { sectorSlug } : {}),
    ...(baskets && baskets.length > 0 ? { baskets } : {}),
    ...(master.aliases && master.aliases.length > 0
      ? { aliases: master.aliases }
      : {}),
  });
}

function getProjectedCatalogue(
  snapshot: Readonly<UniverseSnapshot> = getUniverseSnapshot()
): ProjectedCatalogue {
  const cached = snapshotProjectionCache.get(snapshot);
  if (cached) return cached;

  const underlyings: Underlying[] = [];
  const indices: Underlying[] = [];
  const stocks: Underlying[] = [];
  const bySymbol = new Map<string, Underlying>();
  const sectorBuckets = new Map<string, Underlying[]>();
  const basketBuckets = new Map<string, Underlying[]>();

  for (const master of snapshot.allInstruments) {
    const projected = projectMasterInstrument(master);
    underlyings.push(projected);
    bySymbol.set(projected.symbol, projected);

    if (projected.kind === 'index') {
      indices.push(projected);
    } else {
      stocks.push(projected);
      if (projected.sectorSlug) {
        let sList = sectorBuckets.get(projected.sectorSlug);
        if (!sList) {
          sList = [];
          sectorBuckets.set(projected.sectorSlug, sList);
        }
        sList.push(projected);
      }
      if (projected.baskets) {
        for (const bId of projected.baskets) {
          let bList = basketBuckets.get(bId);
          if (!bList) {
            bList = [];
            basketBuckets.set(bId, bList);
          }
          bList.push(projected);
        }
      }
    }
  }

  const pinned: Underlying[] = [];
  for (const sym of PINNED_SYMBOLS) {
    const found = bySymbol.get(sym);
    if (found) pinned.push(found);
  }

  const frozenBySector = new Map<string, readonly Underlying[]>();
  for (const [slug, list] of sectorBuckets.entries()) {
    frozenBySector.set(slug, Object.freeze(list));
  }

  const frozenByBasket = new Map<string, readonly Underlying[]>();
  for (const [bId, list] of basketBuckets.entries()) {
    list.sort((a, b) => a.symbol.localeCompare(b.symbol));
    frozenByBasket.set(bId, Object.freeze(list));
  }

  const sectorsDir: Record<string, ThemeDirectoryEntry> = {};
  const sectorLabelMap = new Map<string, string>();
  for (const group of snapshot.sectorGroups) {
    sectorsDir[group.slug] = Object.freeze({
      label: group.sector,
      count: group.count,
    });
    sectorLabelMap.set(group.slug, group.sector);
  }

  const basketsDir: Record<string, ThemeDirectoryEntry> = {};
  for (const def of BASKET_DEFINITIONS) {
    const members = frozenByBasket.get(def.id);
    if (members && members.length > 0) {
      basketsDir[def.id] = Object.freeze({
        label: def.label,
        count: members.length,
      });
    }
  }

  const themeDirectory: ThemeDirectory = Object.freeze({
    sectors: Object.freeze(sectorsDir),
    baskets: Object.freeze(basketsDir),
  });

  const frozenUnderlyings = Object.freeze(underlyings);
  const frozenIndices = Object.freeze(indices);
  const frozenStocks = Object.freeze(stocks);
  const frozenPinned = Object.freeze(pinned);
  const sectorIds = Object.freeze(Object.keys(sectorsDir));
  const basketIds = Object.freeze(Object.keys(basketsDir));

  const indexedRows = Object.freeze(
    frozenUnderlyings.map((item) => buildIndexedRow(item, sectorLabelMap))
  );

  const facadeSnapshot: UnderlyingsFacadeSnapshot = Object.freeze({
    version: snapshot.localVersion,
    revision: snapshot.revision,
    source: snapshot.source,
    syncStatus: snapshot.syncStatus,
    lastSyncedAt: snapshot.lastSyncedAt,
    totalCount: frozenUnderlyings.length,
    stockCount: frozenStocks.length,
    indexCount: frozenIndices.length,
    underlyings: frozenUnderlyings,
    themeDirectory,
  });

  const compiled: ProjectedCatalogue = {
    version: snapshot.localVersion,
    underlyings: frozenUnderlyings,
    indices: frozenIndices,
    stocks: frozenStocks,
    pinned: frozenPinned,
    sectorIds,
    basketIds,
    bySymbol,
    bySectorSlug: frozenBySector,
    byBasketId: frozenByBasket,
    themeDirectory,
    indexedRows,
    facadeSnapshot,
  };

  snapshotProjectionCache.set(snapshot, compiled);
  return compiled;
}

function getIndexForCustomList(
  list: readonly Underlying[]
): readonly IndexedUnderlyingRow[] {
  const cached = customListIndexCache.get(list);
  if (cached) return cached;
  const built = Object.freeze(list.map((item) => buildIndexedRow(item)));
  customListIndexCache.set(list, built);
  return built;
}

/**
 * Early-exit bounded Optimal String Alignment (Damerau-Levenshtein) distance.
 * Treats adjacent character transpositions (e.g. `NFITY` -> `NIFTY`) as cost 1
 * and aborts immediately when the minimum row cost exceeds `maxDist`.
 */
function boundedDamerauDistance(
  source: string,
  target: string,
  maxDist: number
): number {
  const sLen = source.length;
  const tLen = target.length;
  if (Math.abs(sLen - tLen) > maxDist) return -1;
  if (sLen === 0) return tLen <= maxDist ? tLen : -1;
  if (tLen === 0) return sLen <= maxDist ? sLen : -1;

  let prevPrev = new Int32Array(tLen + 1);
  let prev = new Int32Array(tLen + 1);
  let curr = new Int32Array(tLen + 1);

  for (let j = 0; j <= tLen; j += 1) {
    prev[j] = j;
  }

  for (let i = 1; i <= sLen; i += 1) {
    curr[0] = i;
    let rowMin = i;
    const sChar = source.charCodeAt(i - 1);
    const sPrevChar = i > 1 ? source.charCodeAt(i - 2) : -1;

    for (let j = 1; j <= tLen; j += 1) {
      const tChar = target.charCodeAt(j - 1);
      const cost = sChar === tChar ? 0 : 1;

      const del = (prev[j] ?? maxDist + 1) + 1;
      const ins = (curr[j - 1] ?? maxDist + 1) + 1;
      const sub = (prev[j - 1] ?? maxDist + 1) + cost;
      let best = del < ins ? (del < sub ? del : sub) : ins < sub ? ins : sub;

      if (
        i > 1 &&
        j > 1 &&
        sChar === target.charCodeAt(j - 2) &&
        sPrevChar === tChar
      ) {
        const trans = (prevPrev[j - 2] ?? maxDist + 1) + 1;
        if (trans < best) best = trans;
      }

      curr[j] = best;
      if (best < rowMin) rowMin = best;
    }

    if (rowMin > maxDist) return -1;

    const recycled = prevPrev;
    prevPrev = prev;
    prev = curr;
    curr = recycled;
  }

  const finalDist = prev[tLen] ?? maxDist + 1;
  return finalDist <= maxDist ? finalDist : -1;
}

function findSubstringSpans(
  targetUpper: string,
  tokens: readonly string[]
): readonly MatchSpan[] {
  if (!targetUpper || tokens.length === 0) return EMPTY_SPANS;
  const rawSpans: MatchSpan[] = [];

  for (const tok of tokens) {
    if (!tok) continue;
    const idx = targetUpper.indexOf(tok);
    if (idx >= 0) {
      rawSpans.push({ start: idx, end: idx + tok.length });
    }
  }

  if (rawSpans.length === 0) return EMPTY_SPANS;
  rawSpans.sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: MatchSpan[] = [];
  for (const span of rawSpans) {
    const prev = merged[merged.length - 1];
    if (prev && span.start <= prev.end) {
      merged[merged.length - 1] = Object.freeze({
        start: prev.start,
        end: Math.max(prev.end, span.end),
      });
    } else {
      merged.push(Object.freeze(span));
    }
  }
  return Object.freeze(merged);
}

function findAcronymSpans(
  nameUpper: string,
  queryUpper: string
): readonly MatchSpan[] {
  if (!nameUpper || !queryUpper) return EMPTY_SPANS;
  const spans: MatchSpan[] = [];
  let qIdx = 0;

  for (let i = 0; i < nameUpper.length && qIdx < queryUpper.length; i += 1) {
    const isWordStart =
      i === 0 || !/[A-Z0-9&]/.test(nameUpper.charAt(i - 1));
    if (isWordStart && nameUpper.charAt(i) === queryUpper.charAt(qIdx)) {
      spans.push(Object.freeze({ start: i, end: i + 1 }));
      qIdx += 1;
    }
  }

  return qIdx === queryUpper.length ? Object.freeze(spans) : EMPTY_SPANS;
}

function readCachedSearch(key: string): readonly UnderlyingSearchHit[] | null {
  const hit = searchResultLru.get(key);
  if (!hit) return null;
  searchResultLru.delete(key);
  searchResultLru.set(key, hit);
  return hit;
}

function writeCachedSearch(
  key: string,
  value: readonly UnderlyingSearchHit[]
): void {
  if (searchResultLru.has(key)) {
    searchResultLru.delete(key);
  } else if (searchResultLru.size >= MAX_SEARCH_CACHE_ENTRIES) {
    const oldest = searchResultLru.keys().next().value;
    if (oldest !== undefined) {
      searchResultLru.delete(oldest);
    }
  }
  searchResultLru.set(key, value);
}

function invalidateSearchCache(): void {
  searchResultLru.clear();
}
let recentFallbackEntries: readonly RecentSymbolEntry[] | null = null;
let recentVersion = 0;
let cachedRecentUniVersion = -1;
let cachedRecentMutVersion = -1;
let cachedPrunedEntries: readonly RecentSymbolEntry[] = EMPTY_RECENT_ENTRIES;
let cachedPrunedSymbols: readonly string[] = EMPTY_RECENT_STRINGS;

let listenersAttached = false;
let unsubscribeUniverseRef: (() => void) | null = null;
let storageHandlerRef: ((event: StorageEvent) => void) | null = null;

const facadeListeners = new Set<() => void>();
const recentListeners = new Set<() => void>();

function notifyListeners(targets: ReadonlySet<() => void>): void {
  targets.forEach((fn) => {
    try {
      fn();
    } catch {
      // Isolate failing UI subscribers.
    }
  });
}

function invalidateRecentMemo(): void {
  cachedRecentUniVersion = -1;
  cachedRecentMutVersion = -1;
}

function attachFacadeListeners(): void {
  if (listenersAttached) return;
  listenersAttached = true;

  unsubscribeUniverseRef = subscribeUniverse(() => {
    invalidateSearchCache();
    invalidateRecentMemo();
    notifyListeners(facadeListeners);
  });

  if (typeof window !== 'undefined') {
    storageHandlerRef = (event: StorageEvent): void => {
      if (event.key !== RECENT_STORAGE_KEY) return;
      recentFallbackEntries = null;
      recentVersion += 1;
      invalidateSearchCache();
      invalidateRecentMemo();
      notifyListeners(recentListeners);
    };
    window.addEventListener('storage', storageHandlerRef);
  }
}

/**
 * Normalizes any raw symbol, exchange prefix (`NSE:`, `BSE:`, `NSE_EQ|`),
 * suffix (`.NS`, `-EQ`), ISIN, or historical rename (`TATAMOTORS` -> `TMPV`,
 * `ZOMATO` -> `ETERNAL`, `ICICIPRULI` -> `ICICILIFE`) into its canonical symbol.
 */
export function normalizeUnderlyingSymbol(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const resolved = resolveUniverseSymbol(raw);
  if (resolved) return resolved;

  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/^(NSE|BSE):/, '')
    .replace(/^(NSE_EQ|BSE_EQ|NSE_INDEX|BSE_INDEX)[|:]/, '')
    .replace(/\.(NS|BO)$/, '')
    .replace(/-(EQ|BE|BL|SM)$/, '')
    .trim();

  return cleaned || null;
}

function parseStoredRecentEntries(
  raw: string | null
): readonly RecentSymbolEntry[] {
  if (!raw) return EMPTY_RECENT_ENTRIES;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return EMPTY_RECENT_ENTRIES;

    const now = Date.now();
    const seen = new Set<string>();
    const entries: RecentSymbolEntry[] = [];

    for (let i = 0; i < parsed.length; i += 1) {
      const item = parsed[i];
      let rawSymbol = '';
      let lastUsedAt = now - i * 1_000;
      let count = 1;

      if (typeof item === 'string') {
        rawSymbol = item;
      } else if (isPlainRecord(item) && typeof item.symbol === 'string') {
        rawSymbol = item.symbol;
        if (
          typeof item.lastUsedAt === 'number' &&
          Number.isFinite(item.lastUsedAt) &&
          item.lastUsedAt > 0
        ) {
          lastUsedAt = item.lastUsedAt;
        }
        if (
          typeof item.count === 'number' &&
          Number.isFinite(item.count) &&
          item.count >= 1
        ) {
          count = Math.floor(item.count);
        }
      }

      const canonical = normalizeUnderlyingSymbol(rawSymbol);
      if (!canonical || PINNED_SET.has(canonical) || seen.has(canonical)) {
        continue;
      }

      seen.add(canonical);
      entries.push(
        Object.freeze({
          symbol: canonical,
          lastUsedAt,
          count,
        })
      );
      if (entries.length >= RECENT_UNDERLYINGS_LIMIT) break;
    }

    return Object.freeze(entries);
  } catch {
    return EMPTY_RECENT_ENTRIES;
  }
}

function readRecentEntriesInternal(): readonly RecentSymbolEntry[] {
  if (typeof window === 'undefined') {
    return recentFallbackEntries ?? EMPTY_RECENT_ENTRIES;
  }
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    if (raw === null) {
      return recentFallbackEntries ?? EMPTY_RECENT_ENTRIES;
    }
    const parsed = parseStoredRecentEntries(raw);
    recentFallbackEntries = parsed;
    return parsed;
  } catch {
    return recentFallbackEntries ?? EMPTY_RECENT_ENTRIES;
  }
}

function writeRecentEntriesInternal(entries: readonly RecentSymbolEntry[]): void {
  const frozen = Object.freeze(entries.slice(0, RECENT_UNDERLYINGS_LIMIT));
  recentFallbackEntries = frozen;
  recentVersion += 1;
  invalidateSearchCache();
  invalidateRecentMemo();

  if (typeof window !== 'undefined') {
    try {
      if (frozen.length === 0) {
        window.localStorage.removeItem(RECENT_STORAGE_KEY);
      } else {
        window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(frozen));
      }
    } catch {
      // Storage quota or private browsing — in-memory fallback retained.
    }
  }

  notifyListeners(recentListeners);
}

/**
 * Syncs the live spot universe from `/api/instruments` via `DATA_HUB/UNIVERSE_STORE`
 * and returns the projected UI `Underlying[]` list. Preserves `AbortError`
 * cancellation and never falls back to fake or stale static JSON.
 */
export async function loadUnderlyings(
  force = false,
  signal?: AbortSignal
): Promise<readonly Underlying[]> {
  if (signal?.aborted) {
    throw (
      signal.reason ??
      new DOMException('The operation was aborted.', 'AbortError')
    );
  }

  const snap = getUniverseSnapshot();
  if (!force && snap.source === 'live-server' && snap.syncStatus === 'ready') {
    return getProjectedCatalogue(snap).underlyings;
  }

  try {
    const nextSnap = await syncUniverseFromServer({
      forceRefresh: force,
      signal: signal ?? null,
    });
    return getProjectedCatalogue(nextSnap).underlyings;
  } catch (err: unknown) {
    if (
      isAbortError(err) ||
      (isRequestCacheError(err) && err.code === 'ABORTED')
    ) {
      throw err;
    }
    return getProjectedCatalogue().underlyings;
  }
}

/** Returns `true` once `universeStore` has synced live from `/api/instruments`. */
export function isUnderlyingsSynced(): boolean {
  return getUniverseSnapshot().source === 'live-server';
}

/** Monotonic version counter compatible with React 19 `useSyncExternalStore`. */
export function getUnderlyingsVersion(): number {
  return getUniverseSnapshot().localVersion;
}

/** Referentially stable frozen snapshot for React 19 `useSyncExternalStore`. */
export function getUnderlyingsSnapshot(): UnderlyingsFacadeSnapshot {
  return getProjectedCatalogue().facadeSnapshot;
}

/** Subscribes to live universe rotations and sync state changes. */
export function subscribeUnderlyings(listener: () => void): () => void {
  attachFacadeListeners();
  facadeListeners.add(listener);
  return () => {
    facadeListeners.delete(listener);
  };
}

/** Subscribes to recent-symbol changes (local mutations & cross-tab storage sync). */
export function subscribeRecent(listener: () => void): () => void {
  attachFacadeListeners();
  recentListeners.add(listener);
  return () => {
    recentListeners.delete(listener);
  };
}

/** Returns live canonical sectors (20 F&O sectors) and active thematic baskets (9 baskets). */
export function getThemeDirectory(): ThemeDirectory {
  return getProjectedCatalogue().themeDirectory;
}

/** Returns all projected spot underlyings (Core 6 + 22 Sectoral + live 218+ F&O stocks + 4 Extended). */
export function getUniverse(): readonly Underlying[] {
  return getProjectedCatalogue().underlyings;
}

/**
 * O(1) lookup by symbol, alias, historical rename, exchange prefix, Upstox key,
 * or 12-char `INE...` ISIN.
 */
export function getUnderlyingBySymbol(symbol: string): Underlying | undefined {
  if (!symbol) return undefined;
  const canonical = resolveUniverseSymbol(symbol);
  if (!canonical) return undefined;
  return getProjectedCatalogue().bySymbol.get(canonical);
}

/**
 * O(1) lookup resolving shared-key indices directly to their live quote symbol
 * (e.g. `NIFTY_FIN_SERVICE` -> `FINNIFTY`).
 */
export function getUnderlyingByQuoteSymbol(
  symbol: string
): Underlying | undefined {
  if (!symbol) return undefined;
  const quoteSym = resolveUniverseQuoteSymbol(symbol);
  if (!quoteSym) return undefined;
  return getProjectedCatalogue().bySymbol.get(quoteSym);
}

/** O(1) lookup of active F&O stocks in a canonical sector (accepts names, slugs, or aliases). */
export function getUnderlyingsBySector(sectorId: string): readonly Underlying[] {
  if (!sectorId) return EMPTY_UNDERLYINGS;
  const slug = resolveSectorSlug(sectorId) ?? slugifySector(sectorId);
  if (!slug) return EMPTY_UNDERLYINGS;
  return getProjectedCatalogue().bySectorSlug.get(slug) ?? EMPTY_UNDERLYINGS;
}

/** O(1) lookup of active F&O stocks in a thematic basket (e.g. `'psu'`, `'tata-group'`). */
export function getUnderlyingsByBasket(basketId: string): readonly Underlying[] {
  if (!basketId) return EMPTY_UNDERLYINGS;
  return (
    getProjectedCatalogue().byBasketId.get(basketId.trim().toLowerCase()) ??
    EMPTY_UNDERLYINGS
  );
}

/** Returns the exact 6 Core Benchmark Indices in canonical display order. */
export function getPinnedUnderlyings(): readonly Underlying[] {
  return getProjectedCatalogue().pinned;
}

/** O(1) frozen list of all indices or all active F&O stocks (zero `.filter()` allocation). */
export function getUnderlyingsByKind(kind: UnderlyingKind): readonly Underlying[] {
  const projected = getProjectedCatalogue();
  return kind === 'index' ? projected.indices : projected.stocks;
}

/** O(1) frozen list of canonical sector slugs present in the active universe. */
export function getSectorIds(): readonly string[] {
  return getProjectedCatalogue().sectorIds;
}

/** O(1) frozen list of thematic basket ids with at least one active constituent. */
export function getBasketIds(): readonly string[] {
  return getProjectedCatalogue().basketIds;
}

/** Resolves a canonical sector slug or alias to its human-readable label. */
export function getSectorLabel(sectorId: string): string | null {
  const slug = resolveSectorSlug(sectorId) ?? slugifySector(sectorId);
  if (!slug) return null;
  return getThemeDirectory().sectors[slug]?.label ?? null;
}

/** Resolves a thematic basket id to its human-readable label. */
export function getBasketLabel(basketId: string): string | null {
  if (!basketId) return null;
  return BASKET_LABEL_BY_ID.get(basketId.trim().toLowerCase()) ?? null;
}

/** Returns projected same-sector F&O stock peers for a target symbol. */
export function getUnderlyingPeers(
  symbol: string,
  limit = 15
): readonly Underlying[] {
  const peers = getUniversePeers(symbol, limit);
  if (peers.length === 0) return EMPTY_UNDERLYINGS;
  const bySymbol = getProjectedCatalogue().bySymbol;
  const out: Underlying[] = [];
  for (const peer of peers) {
    const projected = bySymbol.get(peer.symbol);
    if (projected) out.push(projected);
  }
  return Object.freeze(out);
}

function normalizeSearchLimit(limit: number | undefined): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) {
    return DEFAULT_SEARCH_LIMIT;
  }
  return Math.max(1, Math.min(MAX_SEARCH_LIMIT, Math.floor(limit)));
}

function buildSearchCacheKey(
  version: number,
  q: string,
  opts: UnderlyingSearchOptions,
  limit: number
): string {
  return [
    version,
    recentVersion,
    q,
    limit,
    opts.kind ?? '',
    opts.category ?? '',
    opts.sector ?? '',
    opts.basket ?? '',
    opts.exchange ?? '',
    opts.optionsOnly ? '1' : '0',
    opts.includeExtended === false ? '0' : '1',
    opts.boostPinned === false ? '0' : '1',
    opts.boostRecent === false ? '0' : '1',
  ].join('|');
}

function matchesFilters(
  item: Underlying,
  opts: UnderlyingSearchOptions,
  resolvedSectorSlug: string | null,
  normalizedBasket: string | null,
  normalizedExch: string | null
): boolean {
  if (opts.includeExtended === false && item.category === 'extended-index') {
    return false;
  }
  if (opts.kind && item.kind !== opts.kind) return false;
  if (opts.category && item.category !== opts.category) return false;
  if (opts.optionsOnly && !item.hasOptions) return false;
  if (normalizedExch && item.exch.toUpperCase() !== normalizedExch) return false;
  if (resolvedSectorSlug && item.sectorSlug !== resolvedSectorSlug) return false;
  if (
    normalizedBasket &&
    (!item.baskets || !item.baskets.includes(normalizedBasket))
  ) {
    return false;
  }
  return true;
}

/**
 * Multi-tier typo-tolerant ranked search returning match tiers and character
 * highlight spans (`symbolSpans`, `nameSpans`) for command palettes and
 * autocomplete lists. Uses a bounded 64-entry LRU cache on the active universe.
 */
export function searchUnderlyingsDetailed(
  query: string,
  options: UnderlyingSearchOptions = {},
  customList?: readonly Underlying[]
): readonly UnderlyingSearchHit[] {
  const projected = getProjectedCatalogue();
  const isDefaultUniverse =
    !customList || customList === projected.underlyings;
  const rows = isDefaultUniverse
    ? projected.indexedRows
    : getIndexForCustomList(customList);

  if (rows.length === 0) return Object.freeze([]);

  const safeLimit = normalizeSearchLimit(options.limit);
  const q =
    typeof query === 'string'
      ? query.trim().slice(0, MAX_QUERY_LEN).toUpperCase()
      : '';

  const cacheKey = isDefaultUniverse
    ? buildSearchCacheKey(projected.version, q, options, safeLimit)
    : null;
  if (cacheKey) {
    const cached = readCachedSearch(cacheKey);
    if (cached) return cached;
  }

  const resolvedSectorSlug = options.sector
    ? (resolveSectorSlug(options.sector) ?? slugifySector(options.sector))
    : null;
  const normalizedBasket = options.basket
    ? options.basket.trim().toLowerCase()
    : null;
  const normalizedExch = options.exchange
    ? options.exchange.trim().toUpperCase()
    : null;

  const boostPinned = options.boostPinned !== false;
  const boostRecent = options.boostRecent !== false;

  const recentBoostMap = new Map<string, number>();
  if (boostRecent) {
    const entries = getRecentEntries();
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      if (!entry) continue;
      // Up to -0.35 tie-break bonus weighted by recency + usage count.
      const recencyWeight = (entries.length - i) / entries.length;
      const freqBonus = Math.min(0.15, (entry.count - 1) * 0.03);
      recentBoostMap.set(entry.symbol, 0.2 * recencyWeight + freqBonus);
    }
  }

  if (!q) {
    const browseHits: UnderlyingSearchHit[] = [];
    for (const row of rows) {
      if (
        !matchesFilters(
          row.item,
          options,
          resolvedSectorSlug,
          normalizedBasket,
          normalizedExch
        )
      ) {
        continue;
      }
      browseHits.push(
        Object.freeze({
          item: row.item,
          score: row.categoryPenalty,
          tier: 'browse' as const,
          symbolSpans: EMPTY_SPANS,
          nameSpans: EMPTY_SPANS,
        })
      );
      if (browseHits.length >= safeLimit) break;
    }
    const frozenBrowse = Object.freeze(browseHits);
    if (cacheKey) writeCachedSearch(cacheKey, frozenBrowse);
    return frozenBrowse;
  }

  const compactQuery = q.replace(/[^A-Z0-9&]/g, '');
  const tokens = q.split(/[^A-Z0-9&]+/).filter(Boolean);
  const multiToken = tokens.length > 1;
  const resolvedSym = resolveUniverseSymbol(q);
  const allowFuzzy = compactQuery.length >= 4;
  const maxFuzzyDist = compactQuery.length >= 7 ? 2 : 1;

  const scored: UnderlyingSearchHit[] = [];

  for (const row of rows) {
    if (
      !matchesFilters(
        row.item,
        options,
        resolvedSectorSlug,
        normalizedBasket,
        normalizedExch
      )
    ) {
      continue;
    }

    let baseScore = -1;
    let tier: UnderlyingMatchTier = 'browse';
    let symbolSpans: readonly MatchSpan[] = EMPTY_SPANS;
    let nameSpans: readonly MatchSpan[] = EMPTY_SPANS;

    if (row.symUpper === q) {
      baseScore = 0;
      tier = 'exact-symbol';
      symbolSpans = Object.freeze([
        Object.freeze({ start: 0, end: row.symUpper.length }),
      ]);
    } else if (resolvedSym !== null && row.symUpper === resolvedSym) {
      baseScore = 0.4;
      tier = 'resolved-alias';
      symbolSpans = Object.freeze([
        Object.freeze({ start: 0, end: row.symUpper.length }),
      ]);
    } else if (
      row.symUpper.startsWith(q) ||
      (compactQuery.length >= 2 && row.symCompact.startsWith(compactQuery))
    ) {
      baseScore = 1;
      tier = 'symbol-prefix';
      symbolSpans = findSubstringSpans(row.symUpper, [q, compactQuery]);
    } else if (
      compactQuery.length >= 2 &&
      row.acronyms.some(
        (acr) => acr === compactQuery || acr.startsWith(compactQuery)
      )
    ) {
      baseScore = 1.35;
      tier = 'acronym';
      nameSpans = findAcronymSpans(row.nameUpper, compactQuery);
    } else if (
      row.nameUpper.startsWith(q) ||
      row.nameWords.some((w) => w.startsWith(q))
    ) {
      baseScore = 1.6;
      tier = 'word-prefix';
      nameSpans = findSubstringSpans(row.nameUpper, [q]);
    } else if (row.symUpper.includes(q)) {
      baseScore = 2.1;
      tier = 'symbol-substring';
      symbolSpans = findSubstringSpans(row.symUpper, [q]);
    } else if (row.nameUpper.includes(q)) {
      baseScore = 2.6;
      tier = 'name-substring';
      nameSpans = findSubstringSpans(row.nameUpper, [q]);
    } else if (row.aliasList.some((a) => a === q || a.includes(q))) {
      baseScore = 2.9;
      tier = 'alias-substring';
    } else if (compactQuery && row.compactHaystack.includes(compactQuery)) {
      baseScore = 3.3;
      tier = 'compact';
    } else if (multiToken && tokens.every((tok) => row.haystack.includes(tok))) {
      baseScore = 3.7;
      tier = 'multi-token';
      symbolSpans = findSubstringSpans(row.symUpper, tokens);
      nameSpans = findSubstringSpans(row.nameUpper, tokens);
    } else if (row.themeTokensUpper && row.themeTokensUpper.includes(q)) {
      baseScore = 4.1;
      tier = 'theme';
    } else if (allowFuzzy) {
      const symDist = boundedDamerauDistance(
        compactQuery,
        row.symCompact,
        maxFuzzyDist
      );
      if (symDist >= 0) {
        baseScore = 4.6 + symDist * 0.4;
        tier = 'fuzzy';
      } else if (row.aliasCompactList.length > 0) {
        for (const aliasCompact of row.aliasCompactList) {
          const aliasDist = boundedDamerauDistance(
            compactQuery,
            aliasCompact,
            maxFuzzyDist
          );
          if (aliasDist >= 0) {
            baseScore = 5.1 + aliasDist * 0.4;
            tier = 'fuzzy';
            break;
          }
        }
      }
    }

    if (baseScore >= 0) {
      const pinBonus = boostPinned && PINNED_SET.has(row.symUpper) ? 0.15 : 0;
      const recBonus = recentBoostMap.get(row.symUpper) ?? 0;
      const finalScore = Math.max(
        0,
        baseScore + row.categoryPenalty - pinBonus - recBonus
      );

      scored.push(
        Object.freeze({
          item: row.item,
          score: finalScore,
          tier,
          symbolSpans,
          nameSpans,
        })
      );
    }
  }

  scored.sort(
    (a, b) =>
      a.score - b.score ||
      a.item.symbol.length - b.item.symbol.length ||
      a.item.symbol.localeCompare(b.item.symbol)
  );

  const sliced = Object.freeze(scored.slice(0, safeLimit));
  if (cacheKey) writeCachedSearch(cacheKey, sliced);
  return sliced;
}

/**
 * Backward-compatible ranked search returning `Underlying[]` directly.
 * Accepts either legacy `(query, list?, limit?)` or `(query, list?, options?)`.
 */
export function searchUnderlyings(
  query: string,
  list?: readonly Underlying[],
  limitOrOptions: number | UnderlyingSearchOptions = DEFAULT_SEARCH_LIMIT
): readonly Underlying[] {
  const options: UnderlyingSearchOptions =
    typeof limitOrOptions === 'number'
      ? { limit: limitOrOptions }
      : limitOrOptions;
  return Object.freeze(
    searchUnderlyingsDetailed(query, options, list).map((hit) => hit.item)
  );
}

/* ── Referentially Stable Frecency Recent Store (React 19 Safe) ───────────── */

/** Monotonic version counter for recent-symbol mutations. */
export function getRecentVersion(): number {
  return recentVersion;
}

/**
 * Returns full recent-symbol entries pruned against the active live universe.
 * Referentially stable across calls until universe or recent state mutates
 * (safe to pass directly to React 19 `useSyncExternalStore`).
 */
export function getRecentEntries(): readonly RecentSymbolEntry[] {
  const projected = getProjectedCatalogue();
  if (
    cachedRecentUniVersion === projected.version &&
    cachedRecentMutVersion === recentVersion
  ) {
    return cachedPrunedEntries;
  }

  const entries = readRecentEntriesInternal();
  const pruned =
    entries.length === 0
      ? EMPTY_RECENT_ENTRIES
      : Object.freeze(entries.filter((e) => projected.bySymbol.has(e.symbol)));

  cachedPrunedEntries = pruned;
  cachedPrunedSymbols =
    pruned.length === 0
      ? EMPTY_RECENT_STRINGS
      : Object.freeze(pruned.map((e) => e.symbol));
  cachedRecentUniVersion = projected.version;
  cachedRecentMutVersion = recentVersion;

  return cachedPrunedEntries;
}

/**
 * Returns recently selected non-pinned symbols in most-recent-first order.
 * Referentially stable for React 19 `useSyncExternalStore`.
 */
export function getRecent(): readonly string[] {
  getRecentEntries();
  return cachedPrunedSymbols;
}

/** Records a symbol selection with canonical rename normalization & frecency bump. */
export function pushRecent(symbol: string): void {
  const canonical = normalizeUnderlyingSymbol(symbol);
  if (!canonical || PINNED_SET.has(canonical)) return;

  const existing = readRecentEntriesInternal();
  const prev = existing.find((e) => e.symbol === canonical);
  const updated: RecentSymbolEntry = Object.freeze({
    symbol: canonical,
    lastUsedAt: Date.now(),
    count: (prev?.count ?? 0) + 1,
  });

  const next = [
    updated,
    ...existing.filter((e) => e.symbol !== canonical),
  ].slice(0, RECENT_UNDERLYINGS_LIMIT);

  writeRecentEntriesInternal(next);
}

/** Removes a single symbol from the recent symbols history. */
export function removeRecent(symbol: string): void {
  const canonical = normalizeUnderlyingSymbol(symbol);
  if (!canonical) return;
  const existing = readRecentEntriesInternal();
  const filtered = existing.filter((e) => e.symbol !== canonical);
  if (filtered.length !== existing.length) {
    writeRecentEntriesInternal(filtered);
  }
}

/** Clears all recent symbol history from storage and in-memory fallback. */
export function clearRecent(): void {
  writeRecentEntriesInternal(EMPTY_RECENT_ENTRIES);
}

/**
 * Deterministically detaches universe & cross-tab storage listeners and clears
 * query caches, memoized snapshots, and subscriber sets.
 */
export function disposeUnderlyingsLoader(): void {
  if (unsubscribeUniverseRef) {
    unsubscribeUniverseRef();
    unsubscribeUniverseRef = null;
  }
  if (typeof window !== 'undefined' && storageHandlerRef) {
    window.removeEventListener('storage', storageHandlerRef);
  }
  storageHandlerRef = null;
  listenersAttached = false;
  facadeListeners.clear();
  recentListeners.clear();
  invalidateSearchCache();
  invalidateRecentMemo();
  cachedPrunedEntries = EMPTY_RECENT_ENTRIES;
  cachedPrunedSymbols = EMPTY_RECENT_STRINGS;
}
