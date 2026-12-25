// src/DATA_HUB/MASTER_INDICES.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/MASTER_INDICES.ts — STEP 01 (FILE 04/19)
 * CORE 6 + 22 SECTORAL + 4 EXTENDED INDICES, ALIASES & O(1) LOOKUP ENGINE
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the immutable, 100% spot-only Indian market index registry and
 *   O(1) symbology resolvers for all `DATA_HUB` and UI consumers:
 *     - Exact 6 Core Benchmark Indices (`NIFTY`, `SENSEX`, `BANKNIFTY`,
 *       `MIDCPNIFTY`, `FINNIFTY`, `INDIAVIX`) aligned with `INSTRUMENTS_DATA.mjs`.
 *     - Exact 22 NSE Sectoral & Thematic Indices with canonical sector labels,
 *       URL-safe `sectorSlug` parity with `ROUTES/INSTRUMENTS.mjs`, and zero
 *       missing cards on sector heatmaps.
 *     - 4 Extended Broad/Exchange Indices (`NIFTYNXT50`, `NIFTY100`,
 *       `NIFTY500`, `BANKEX`) cleanly isolated under `'extended-index'` so
 *       server-tracked vs extended subscriptions never mix.
 *     - Transparent shared-key handling for `FINNIFTY` <-> `NIFTY_FIN_SERVICE`
 *       (`NSE_INDEX|Nifty Fin Service`) via `resolveIndexQuoteSymbol()`.
 *     - Zero fabricated lot sizes (real lot sizes arrive via `/api/market` and
 *       `/api/instruments`; only verified exchange strike steps & option
 *       eligibility metadata are stored statically).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./MARKET_TYPES` (`MasterInstrument`, `InstrumentCategory`).
 *   - Exports: `MasterIndexMeta`, `IndexResolveOptions`, `CORE_INDICES`,
 *              `SECTOR_INDICES`, `EXTENDED_INDICES`, `SERVER_TRACKED_INDICES`,
 *              `ALL_MASTER_INDICES`, `INDEX_ALIAS_MAP`, `INDEX_BY_SYMBOL`,
 *              `INDEX_BY_KEY`, `SECTOR_INDEX_BY_SYMBOL`,
 *              `SECTOR_INDEX_BY_SECTOR_SLUG`, `INDEX_META_BY_SYMBOL`,
 *              `CORE_INDEX_SET`, `SECTOR_INDEX_SET`, `EXTENDED_INDEX_SET`,
 *              `OPTION_ELIGIBLE_INDEX_SET`, `slugifyIndexSector`,
 *              `getIndexAliases`, `resolveIndexSymbol`,
 *              `resolveIndexQuoteSymbol`, `getMasterIndex`, `getIndexMeta`,
 *              `resolveIndexKey`, `getSectorIndexBySector`, `isCoreIndex`,
 *              `isSectorIndex`, `isExtendedIndex`, `isAnyMasterIndex`,
 *              `isOptionEligibleIndex`, `getIndexStrikeStep`,
 *              `getServerTrackedIndexSpotKeys`, `getAllIndexSpotKeys`,
 *              `searchMasterIndices`.
 *   - State:   Immutable frozen arrays, Maps, and Sets compiled once at module
 *              evaluation (zero runtime mutation, O(1) lookups).
 *
 * Connected Modules:
 *   - Imports: `./MARKET_TYPES`
 *   - Used by: `MASTER_SECTORS.ts`, `UNIVERSE_STORE.ts`, `QUOTES_API.ts`,
 *              `OPTIONS_ATM_API.ts`, `OPTION_CHAIN_SERVICE.ts`,
 *              `MARKET_STORE.ts`, `HEADER_SHELL/`, `INTRADAY_BOOSTER/`,
 *              `CHART_PAGE/`, and `STEP 10 Market Tab Bridge` via `@/DATA_HUB`.
 * ============================================================================
 */

import type { InstrumentCategory, MasterInstrument } from './MARKET_TYPES';

/**
 * Static structural metadata for an index (never stores fabricated live lot
 * sizes or prices; live lot sizes come strictly from Upstox/backend sync).
 */
export interface MasterIndexMeta {
  readonly symbol: string;
  /** Canonical symbol under which live quotes are stored in `MARKET_STORE`. */
  readonly quoteSymbol: string;
  /** Compact UI ticker label for header strips and mobile chips. */
  readonly shortLabel: string;
  readonly exchange: 'NSE' | 'BSE';
  readonly category: Exclude<InstrumentCategory, 'stock'>;
  /** Stable display order within its group (Core -> Sector -> Extended). */
  readonly displayOrder: number;
  /** True strictly for indices with active exchange-listed CE/PE option chains. */
  readonly hasOptions: boolean;
  /** Standard exchange option strike interval when `hasOptions === true`, else `null`. */
  readonly strikeStep: number | null;
  /** True when the backend `server/INSTRUMENTS_DATA.mjs` actively streams this index. */
  readonly serverTracked: boolean;
}

export interface IndexResolveOptions {
  /**
   * When `true`, maps shared-key sector aliases such as `NIFTY_FIN_SERVICE`
   * directly to the live server quote key (`FINNIFTY`). Defaults to `false`.
   */
  readonly canonicalForQuote?: boolean;
}

/**
 * Converts a sector name into the exact canonical URL-safe slug produced by
 * `server/ROUTES/INSTRUMENTS.mjs` (`"Oil & Gas"` -> `"oil-and-gas"`).
 */
export function slugifyIndexSector(raw: unknown): string {
  if (typeof raw !== 'string') {
    return '';
  }
  return raw
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Canonical alias-to-symbol map mirroring `server/INSTRUMENTS_DATA.mjs` plus
 * extended broad-market index aliases.
 */
export const INDEX_ALIAS_MAP: Readonly<Record<string, string>> = Object.freeze({
  // Core 6 Benchmark Aliases
  'NIFTY 50': 'NIFTY',
  NIFTY50: 'NIFTY',
  NIFTY_50: 'NIFTY',
  'CNX NIFTY': 'NIFTY',
  'BANK NIFTY': 'BANKNIFTY',
  'NIFTY BANK': 'BANKNIFTY',
  BANK_NIFTY: 'BANKNIFTY',
  'NSE BANK': 'BANKNIFTY',
  'FIN NIFTY': 'FINNIFTY',
  FIN_NIFTY: 'FINNIFTY',
  'NIFTY FIN SERVICE': 'FINNIFTY',
  'NIFTY FINANCIAL SERVICES': 'FINNIFTY',
  'NSE FINANCIAL SERVICES': 'FINNIFTY',
  NSE_FIN_SERVICE: 'FINNIFTY',
  'MIDCAP NIFTY': 'MIDCPNIFTY',
  MIDCAP_NIFTY: 'MIDCPNIFTY',
  'NIFTY MID SELECT': 'MIDCPNIFTY',
  'NIFTY MIDCAP SELECT': 'MIDCPNIFTY',
  'BSE SENSEX': 'SENSEX',
  'S&P BSE SENSEX': 'SENSEX',
  'INDIA VIX': 'INDIAVIX',
  INDIA_VIX: 'INDIAVIX',

  // 22 NSE Sectoral Display & Underscore Aliases
  'NSE IT': 'NIFTY_IT',
  'NIFTY IT': 'NIFTY_IT',
  NSE_IT: 'NIFTY_IT',
  'NSE AUTO': 'NIFTY_AUTO',
  'NIFTY AUTO': 'NIFTY_AUTO',
  NSE_AUTO: 'NIFTY_AUTO',
  'NSE PHARMA': 'NIFTY_PHARMA',
  'NIFTY PHARMA': 'NIFTY_PHARMA',
  NSE_PHARMA: 'NIFTY_PHARMA',
  'NSE PVT BANK': 'NIFTY_PVT_BANK',
  'NIFTY PVT BANK': 'NIFTY_PVT_BANK',
  NSE_PVT_BANK: 'NIFTY_PVT_BANK',
  'NSE PSU BANK': 'NIFTY_PSU_BANK',
  'NIFTY PSU BANK': 'NIFTY_PSU_BANK',
  NSE_PSU_BANK: 'NIFTY_PSU_BANK',
  'NSE FINSRV 25/50': 'NIFTY_FINSRV_25_50',
  'NIFTY FINSRV25 50': 'NIFTY_FINSRV_25_50',
  NSE_FINSRV_25_50: 'NIFTY_FINSRV_25_50',
  'NSE FMCG': 'NIFTY_FMCG',
  'NIFTY FMCG': 'NIFTY_FMCG',
  NSE_FMCG: 'NIFTY_FMCG',
  'NSE METAL': 'NIFTY_METAL',
  'NIFTY METAL': 'NIFTY_METAL',
  NSE_METAL: 'NIFTY_METAL',
  'NSE ENERGY': 'NIFTY_ENERGY',
  'NIFTY ENERGY': 'NIFTY_ENERGY',
  NSE_ENERGY: 'NIFTY_ENERGY',
  'NSE OIL & GAS': 'NIFTY_OIL_GAS',
  'NIFTY OIL AND GAS': 'NIFTY_OIL_GAS',
  NSE_OIL_GAS: 'NIFTY_OIL_GAS',
  'NSE REALTY': 'NIFTY_REALTY',
  'NIFTY REALTY': 'NIFTY_REALTY',
  NSE_REALTY: 'NIFTY_REALTY',
  'NSE MEDIA': 'NIFTY_MEDIA',
  'NIFTY MEDIA': 'NIFTY_MEDIA',
  NSE_MEDIA: 'NIFTY_MEDIA',
  'NSE HEALTHCARE': 'NIFTY_HEALTHCARE',
  'NIFTY HEALTHCARE': 'NIFTY_HEALTHCARE',
  NSE_HEALTHCARE: 'NIFTY_HEALTHCARE',
  'NSE CONSUMER DURABLES': 'NIFTY_CONSR_DURBL',
  'NIFTY CONSR DURBL': 'NIFTY_CONSR_DURBL',
  NSE_CONSR_DURBL: 'NIFTY_CONSR_DURBL',
  'NSE CONSUMPTION': 'NIFTY_CONSUMPTION',
  'NIFTY CONSUMPTION': 'NIFTY_CONSUMPTION',
  NSE_CONSUMPTION: 'NIFTY_CONSUMPTION',
  'NSE INFRA': 'NIFTY_INFRA',
  'NIFTY INFRA': 'NIFTY_INFRA',
  NSE_INFRA: 'NIFTY_INFRA',
  'NSE PSE': 'NIFTY_PSE',
  'NIFTY PSE': 'NIFTY_PSE',
  NSE_PSE: 'NIFTY_PSE',
  'NSE INDIA DEFENCE': 'NIFTY_DEFENCE',
  'NIFTY IND DEFENCE': 'NIFTY_DEFENCE',
  NSE_DEFENCE: 'NIFTY_DEFENCE',
  'NSE SERVICES': 'NIFTY_SERVICES',
  'NIFTY SERV SECTOR': 'NIFTY_SERVICES',
  NSE_SERVICES: 'NIFTY_SERVICES',
  'NSE INDIA MFG': 'NIFTY_INDIA_MFG',
  'NIFTY INDIA MFG': 'NIFTY_INDIA_MFG',
  NSE_INDIA_MFG: 'NIFTY_INDIA_MFG',
  'NSE COMMODITIES': 'NIFTY_COMMODITIES',
  'NIFTY COMMODITIES': 'NIFTY_COMMODITIES',
  NSE_COMMODITIES: 'NIFTY_COMMODITIES',

  // 4 Extended Benchmark Index Aliases
  'NIFTY NEXT 50': 'NIFTYNXT50',
  NIFTY_NEXT_50: 'NIFTYNXT50',
  NIFTYJR: 'NIFTYNXT50',
  'NIFTY JUNIOR': 'NIFTYNXT50',
  'NIFTY 100': 'NIFTY100',
  NIFTY_100: 'NIFTY100',
  'NIFTY 500': 'NIFTY500',
  NIFTY_500: 'NIFTY500',
  'BSE BANKEX': 'BANKEX',
  BSE_BANKEX: 'BANKEX',
  'S&P BSE BANKEX': 'BANKEX',
});

const EMPTY_ALIASES: readonly string[] = Object.freeze([]);

/** Reverse-grouped aliases per canonical index symbol for search & UI badges. */
const ALIASES_BY_INDEX_SYMBOL: ReadonlyMap<string, readonly string[]> = (() => {
  const grouped = new Map<string, string[]>();
  for (const [alias, target] of Object.entries(INDEX_ALIAS_MAP)) {
    let list = grouped.get(target);
    if (!list) {
      list = [];
      grouped.set(target, list);
    }
    list.push(alias);
  }
  const frozen = new Map<string, readonly string[]>();
  for (const [sym, list] of grouped.entries()) {
    list.sort((a, b) => a.localeCompare(b));
    frozen.set(sym, Object.freeze(list));
  }
  return frozen;
})();

function deriveExchange(instrumentKey: string): 'NSE' | 'BSE' {
  return instrumentKey.toUpperCase().startsWith('BSE_') ? 'BSE' : 'NSE';
}

function defineIndex(
  symbol: string,
  name: string,
  instrumentKey: string,
  category: Exclude<InstrumentCategory, 'stock'>,
  sector?: string
): Readonly<MasterInstrument> {
  const cleanSector = typeof sector === 'string' && sector.trim() ? sector.trim() : null;
  const aliases = ALIASES_BY_INDEX_SYMBOL.get(symbol) ?? EMPTY_ALIASES;

  return Object.freeze({
    symbol,
    name,
    instrumentKey,
    isIndex: true,
    category,
    sector: cleanSector,
    sectorSlug: cleanSector ? slugifyIndexSector(cleanSector) : null,
    lotSize: null,
    exchange: deriveExchange(instrumentKey),
    aliases,
  });
}

// ============================================================================
// 1. CORE BENCHMARK INDICES (EXACT 6 — LIVE SERVER TRACKED)
// ============================================================================

export const CORE_INDICES: readonly Readonly<MasterInstrument>[] = Object.freeze([
  defineIndex('NIFTY', 'Nifty 50', 'NSE_INDEX|Nifty 50', 'core-index'),
  defineIndex('SENSEX', 'Sensex', 'BSE_INDEX|SENSEX', 'core-index'),
  defineIndex('BANKNIFTY', 'Bank Nifty', 'NSE_INDEX|Nifty Bank', 'core-index'),
  defineIndex('MIDCPNIFTY', 'Midcap Nifty', 'NSE_INDEX|NIFTY MID SELECT', 'core-index'),
  defineIndex('FINNIFTY', 'FinNifty', 'NSE_INDEX|Nifty Fin Service', 'core-index'),
  defineIndex('INDIAVIX', 'India VIX', 'NSE_INDEX|India VIX', 'core-index'),
]);

// ============================================================================
// 2. OFFICIAL NSE SECTORAL & THEMATIC INDICES (EXACT 22 — LIVE SERVER TRACKED)
// ============================================================================

export const SECTOR_INDICES: readonly Readonly<MasterInstrument>[] = Object.freeze([
  defineIndex('NIFTY_IT', 'NSE IT', 'NSE_INDEX|Nifty IT', 'sector-index', 'IT'),
  defineIndex('NIFTY_AUTO', 'NSE Auto', 'NSE_INDEX|Nifty Auto', 'sector-index', 'Auto'),
  defineIndex('NIFTY_PHARMA', 'NSE Pharma', 'NSE_INDEX|Nifty Pharma', 'sector-index', 'Pharma'),
  defineIndex('NIFTY_PVT_BANK', 'NSE Pvt Bank', 'NSE_INDEX|Nifty Pvt Bank', 'sector-index', 'Private Bank'),
  defineIndex('NIFTY_PSU_BANK', 'NSE PSU Bank', 'NSE_INDEX|Nifty PSU Bank', 'sector-index', 'PSU Bank'),
  defineIndex('NIFTY_FIN_SERVICE', 'NSE Financial Services', 'NSE_INDEX|Nifty Fin Service', 'sector-index', 'Financial Services'),
  defineIndex('NIFTY_FINSRV_25_50', 'NSE FinSrv 25/50', 'NSE_INDEX|Nifty FinSrv25 50', 'sector-index', 'Financial Services'),
  defineIndex('NIFTY_FMCG', 'NSE FMCG', 'NSE_INDEX|Nifty FMCG', 'sector-index', 'FMCG'),
  defineIndex('NIFTY_METAL', 'NSE Metal', 'NSE_INDEX|Nifty Metal', 'sector-index', 'Metals & Mining'),
  defineIndex('NIFTY_ENERGY', 'NSE Energy', 'NSE_INDEX|Nifty Energy', 'sector-index', 'Energy & Power'),
  defineIndex('NIFTY_OIL_GAS', 'NSE Oil & Gas', 'NSE_INDEX|NIFTY OIL AND GAS', 'sector-index', 'Oil & Gas'),
  defineIndex('NIFTY_REALTY', 'NSE Realty', 'NSE_INDEX|Nifty Realty', 'sector-index', 'Realty'),
  defineIndex('NIFTY_MEDIA', 'NSE Media', 'NSE_INDEX|Nifty Media', 'sector-index', 'Media'),
  defineIndex('NIFTY_HEALTHCARE', 'NSE Healthcare', 'NSE_INDEX|NIFTY HEALTHCARE', 'sector-index', 'Healthcare'),
  defineIndex('NIFTY_CONSR_DURBL', 'NSE Consumer Durables', 'NSE_INDEX|NIFTY CONSR DURBL', 'sector-index', 'Consumer Durables'),
  defineIndex('NIFTY_CONSUMPTION', 'NSE Consumption', 'NSE_INDEX|Nifty Consumption', 'sector-index', 'Consumer Tech & Retail'),
  defineIndex('NIFTY_INFRA', 'NSE Infra', 'NSE_INDEX|Nifty Infra', 'sector-index', 'Infra & Capital Goods'),
  defineIndex('NIFTY_PSE', 'NSE PSE', 'NSE_INDEX|Nifty PSE', 'sector-index', 'PSE'),
  defineIndex('NIFTY_DEFENCE', 'NSE India Defence', 'NSE_INDEX|Nifty Ind Defence', 'sector-index', 'Defence'),
  defineIndex('NIFTY_SERVICES', 'NSE Services', 'NSE_INDEX|Nifty Serv Sector', 'sector-index', 'Services & Logistics'),
  defineIndex('NIFTY_INDIA_MFG', 'NSE India Mfg', 'NSE_INDEX|NIFTY INDIA MFG', 'sector-index', 'Manufacturing'),
  defineIndex('NIFTY_COMMODITIES', 'NSE Commodities', 'NSE_INDEX|Nifty Commodities', 'sector-index', 'Commodities'),
]);

// ============================================================================
// 3. EXTENDED BROAD-MARKET & EXCHANGE INDICES (EXACT 4 — SPOT REFERENCE)
// ============================================================================

export const EXTENDED_INDICES: readonly Readonly<MasterInstrument>[] = Object.freeze([
  defineIndex('NIFTYNXT50', 'Nifty Next 50', 'NSE_INDEX|Nifty Next 50', 'extended-index'),
  defineIndex('NIFTY100', 'Nifty 100', 'NSE_INDEX|Nifty 100', 'extended-index'),
  defineIndex('NIFTY500', 'Nifty 500', 'NSE_INDEX|Nifty 500', 'extended-index'),
  defineIndex('BANKEX', 'BSE Bankex', 'BSE_INDEX|BANKEX', 'extended-index'),
]);
/**
 * Complete 32-index master catalogue (6 Core + 22 Sectoral + 4 Extended).
 * Keeps all 22 sectoral cards intact (including `NIFTY_FIN_SERVICE`).
 */
export const ALL_MASTER_INDICES: readonly Readonly<MasterInstrument>[] = Object.freeze([
  ...CORE_INDICES,
  ...SECTOR_INDICES,
  ...EXTENDED_INDICES,
]);

/**
 * Deduplicated 27-index spot list actively streamed by `server/INSTRUMENTS_DATA.mjs`
 * (`NIFTY_FIN_SERVICE` shares `NSE_INDEX|Nifty Fin Service` with `FINNIFTY` so
 * Upstox subscribes to the spot feed exactly once).
 */
export const SERVER_TRACKED_INDICES: readonly Readonly<MasterInstrument>[] = Object.freeze(
  [...CORE_INDICES, ...SECTOR_INDICES].filter(
    (item) => item.symbol !== 'NIFTY_FIN_SERVICE'
  )
);

/**
 * Static index metadata overrides for strike intervals, option eligibility,
 * compact display labels, and shared-key quote routing.
 */
const INDEX_OPTION_SPECS: Readonly<
  Record<string, { readonly shortLabel: string; readonly hasOptions: boolean; readonly strikeStep: number | null }>
> = Object.freeze({
  NIFTY: { shortLabel: 'NIFTY', hasOptions: true, strikeStep: 50 },
  SENSEX: { shortLabel: 'SENSEX', hasOptions: true, strikeStep: 100 },
  BANKNIFTY: { shortLabel: 'BANKNIFTY', hasOptions: true, strikeStep: 100 },
  MIDCPNIFTY: { shortLabel: 'MIDCAP', hasOptions: true, strikeStep: 25 },
  FINNIFTY: { shortLabel: 'FINNIFTY', hasOptions: true, strikeStep: 50 },
  INDIAVIX: { shortLabel: 'VIX', hasOptions: false, strikeStep: null },
  NIFTYNXT50: { shortLabel: 'NEXT 50', hasOptions: true, strikeStep: 100 },
  NIFTY100: { shortLabel: 'NIFTY 100', hasOptions: false, strikeStep: null },
  NIFTY500: { shortLabel: 'NIFTY 500', hasOptions: false, strikeStep: null },
  BANKEX: { shortLabel: 'BANKEX', hasOptions: true, strikeStep: 100 },
});

/** Shared-key alias mapping: sector symbol -> canonical live server quote symbol. */
const SHARED_QUOTE_SYMBOL_MAP: Readonly<Record<string, string>> = Object.freeze({
  NIFTY_FIN_SERVICE: 'FINNIFTY',
});

/** O(1) category membership sets. */
export const CORE_INDEX_SET: ReadonlySet<string> = new Set(
  CORE_INDICES.map((item) => item.symbol)
);

export const SECTOR_INDEX_SET: ReadonlySet<string> = new Set(
  SECTOR_INDICES.map((item) => item.symbol)
);

export const EXTENDED_INDEX_SET: ReadonlySet<string> = new Set(
  EXTENDED_INDICES.map((item) => item.symbol)
);

export const OPTION_ELIGIBLE_INDEX_SET: ReadonlySet<string> = new Set(
  Object.entries(INDEX_OPTION_SPECS)
    .filter(([, spec]) => spec.hasOptions)
    .map(([sym]) => sym)
);

/** O(1) lookup of all 32 master indices by exact uppercase symbol. */
export const INDEX_BY_SYMBOL: ReadonlyMap<string, Readonly<MasterInstrument>> = (() => {
  const map = new Map<string, Readonly<MasterInstrument>>();
  for (const item of ALL_MASTER_INDICES) {
    map.set(item.symbol, item);
  }
  return map;
})();

/** O(1) lookup of the 22 sectoral indices by exact uppercase symbol. */
export const SECTOR_INDEX_BY_SYMBOL: ReadonlyMap<string, Readonly<MasterInstrument>> = (() => {
  const map = new Map<string, Readonly<MasterInstrument>>();
  for (const item of SECTOR_INDICES) {
    map.set(item.symbol, item);
  }
  return map;
})();

/**
 * O(1) lookup by uppercase Upstox spot key (`NSE_INDEX|...` and `NSE_INDEX:...`).
 * Core benchmarks take precedence on shared keys (`FINNIFTY` owns `Nifty Fin Service`).
 */
export const INDEX_BY_KEY: ReadonlyMap<string, Readonly<MasterInstrument>> = (() => {
  const map = new Map<string, Readonly<MasterInstrument>>();
  for (const item of ALL_MASTER_INDICES) {
    const upperPipe = item.instrumentKey.toUpperCase();
    const upperColon = upperPipe.replace('|', ':');
    if (!map.has(upperPipe)) {
      map.set(upperPipe, item);
    }
    if (!map.has(upperColon)) {
      map.set(upperColon, item);
    }
  }
  return map;
})();

/**
 * O(1) lookup from canonical sector slug (`"oil-and-gas"`, `"it"`, etc.) to
 * its primary benchmark sector index. `NIFTY_FIN_SERVICE` is primary for
 * `"financial-services"` while `NIFTY_FINSRV_25_50` remains directly addressable.
 */
export const SECTOR_INDEX_BY_SECTOR_SLUG: ReadonlyMap<string, Readonly<MasterInstrument>> = (() => {
  const map = new Map<string, Readonly<MasterInstrument>>();
  for (const item of SECTOR_INDICES) {
    if (item.sectorSlug && !map.has(item.sectorSlug)) {
      map.set(item.sectorSlug, item);
    }
  }
  return map;
})();

/** Pre-computed structural metadata map for all 32 indices. */
export const INDEX_META_BY_SYMBOL: ReadonlyMap<string, Readonly<MasterIndexMeta>> = (() => {
  const map = new Map<string, Readonly<MasterIndexMeta>>();
  ALL_MASTER_INDICES.forEach((item, idx) => {
    const spec = INDEX_OPTION_SPECS[item.symbol];
    const quoteSymbol = SHARED_QUOTE_SYMBOL_MAP[item.symbol] ?? item.symbol;
    const category = item.category as Exclude<InstrumentCategory, 'stock'>;
    const shortLabel =
      spec?.shortLabel ?? item.name.replace(/^NSE\s+/i, '').trim();

    map.set(
      item.symbol,
      Object.freeze({
        symbol: item.symbol,
        quoteSymbol,
        shortLabel,
        exchange: item.exchange === 'BSE' ? 'BSE' : 'NSE',
        category,
        displayOrder: idx,
        hasOptions: Boolean(spec?.hasOptions),
        strikeStep: spec?.strikeStep ?? null,
        serverTracked: category !== 'extended-index',
      })
    );
  });
  return map;
})();

const SERVER_TRACKED_INDEX_SPOT_KEYS: readonly string[] = Object.freeze(
  SERVER_TRACKED_INDICES.map((item) => item.instrumentKey)
);

const ALL_UNIQUE_INDEX_SPOT_KEYS: readonly string[] = Object.freeze(
  [...new Set(ALL_MASTER_INDICES.map((item) => item.instrumentKey))]
);

interface IndexSearchEntry {
  readonly item: Readonly<MasterInstrument>;
  readonly symbolLower: string;
  readonly symbolCompact: string;
  readonly nameLower: string;
  readonly sectorLower: string;
  readonly aliasesLower: readonly string[];
  readonly order: number;
}

/** Pre-normalized search entries avoiding repeated lowercasing on keystroke. */
const INDEX_SEARCH_ENTRIES: readonly IndexSearchEntry[] = Object.freeze(
  ALL_MASTER_INDICES.map((item, order) => ({
    item,
    symbolLower: item.symbol.toLowerCase(),
    symbolCompact: item.symbol.toLowerCase().replace(/[^a-z0-9]+/g, ''),
    nameLower: item.name.toLowerCase(),
    sectorLower: item.sector ? item.sector.toLowerCase() : '',
    aliasesLower: (item.aliases ?? EMPTY_ALIASES).map((a) => a.toLowerCase()),
    order,
  }))
);
/**
 * Returns the frozen search/ticker aliases for a canonical index symbol.
 */
export function getIndexAliases(symbol: unknown): readonly string[] {
  if (typeof symbol !== 'string' || !symbol.trim()) {
    return EMPTY_ALIASES;
  }
  const upper = symbol.trim().toUpperCase();
  return ALIASES_BY_INDEX_SYMBOL.get(upper) ?? EMPTY_ALIASES;
}

/**
 * Resolves any symbol, display name, alias, or Upstox spot key (`|` or `:`)
 * to its canonical master index symbol, or `null` if not an index.
 *
 * By default preserves `NIFTY_FIN_SERVICE` when explicitly passed so 22-sector
 * UI cards retain distinct identity. Pass `{ canonicalForQuote: true }` (or
 * call `resolveIndexQuoteSymbol`) to map shared keys to the live quote symbol.
 */
export function resolveIndexSymbol(
  query: unknown,
  options?: IndexResolveOptions
): string | null {
  if (typeof query !== 'string' || !query.trim()) {
    return null;
  }

  const canonicalForQuote = Boolean(options?.canonicalForQuote);
  const finalize = (sym: string): string =>
    canonicalForQuote ? (SHARED_QUOTE_SYMBOL_MAP[sym] ?? sym) : sym;

  const upper = query.trim().toUpperCase();

  if (INDEX_BY_SYMBOL.has(upper)) {
    return finalize(upper);
  }

  if (Object.hasOwn(INDEX_ALIAS_MAP, upper)) {
    const aliasTarget = INDEX_ALIAS_MAP[upper];
    if (aliasTarget && INDEX_BY_SYMBOL.has(aliasTarget)) {
      return finalize(aliasTarget);
    }
  }

  const byKey = INDEX_BY_KEY.get(upper);
  if (byKey) {
    return finalize(byKey.symbol);
  }

  const cleaned = upper
    .replace(/^(NSE|BSE):/, '')
    .replace(/^(NSE_INDEX|BSE_INDEX)[|:]/, '')
    .replace(/\.(NS|BO)$/, '')
    .trim();

  if (INDEX_BY_SYMBOL.has(cleaned)) {
    return finalize(cleaned);
  }

  if (Object.hasOwn(INDEX_ALIAS_MAP, cleaned)) {
    const cleanedAlias = INDEX_ALIAS_MAP[cleaned];
    if (cleanedAlias && INDEX_BY_SYMBOL.has(cleanedAlias)) {
      return finalize(cleanedAlias);
    }
  }

  // Fallback check against space-normalized underscore tokens (e.g. "NIFTY AUTO")
  const underscored = cleaned.replace(/\s+/g, '_');
  if (INDEX_BY_SYMBOL.has(underscored)) {
    return finalize(underscored);
  }

  if (Object.hasOwn(INDEX_ALIAS_MAP, underscored)) {
    const underAlias = INDEX_ALIAS_MAP[underscored];
    if (underAlias && INDEX_BY_SYMBOL.has(underAlias)) {
      return finalize(underAlias);
    }
  }

  return null;
}

/**
 * Resolves an index input directly to the canonical quote symbol stored by
 * `server/ENGINE/MARKET_FILE.mjs` and `MARKET_STORE.ts` (maps shared-key
 * `NIFTY_FIN_SERVICE` -> `FINNIFTY` so live quotes never appear missing).
 */
export function resolveIndexQuoteSymbol(query: unknown): string | null {
  return resolveIndexSymbol(query, { canonicalForQuote: true });
}

/**
 * Returns the frozen `MasterInstrument` descriptor for any index symbol,
 * alias, display name, or spot key, or `undefined` if not found.
 */
export function getMasterIndex(query: unknown): Readonly<MasterInstrument> | undefined {
  const sym = resolveIndexSymbol(query);
  return sym ? INDEX_BY_SYMBOL.get(sym) : undefined;
}

/**
 * Returns static structural metadata (`shortLabel`, `quoteSymbol`, `hasOptions`,
 * `strikeStep`, `serverTracked`) for any index input.
 */
export function getIndexMeta(query: unknown): Readonly<MasterIndexMeta> | undefined {
  const sym = resolveIndexSymbol(query);
  return sym ? INDEX_META_BY_SYMBOL.get(sym) : undefined;
}

/**
 * Resolves the official Upstox spot instrument key (`NSE_INDEX|...` or
 * `BSE_INDEX|...`) for any index symbol or alias.
 */
export function resolveIndexKey(query: unknown): string | null {
  return getMasterIndex(query)?.instrumentKey ?? null;
}

/**
 * Resolves a sector name or slug (e.g. `"Oil & Gas"` or `"oil-and-gas"`) to
 * its linked NSE sectoral index descriptor.
 */
export function getSectorIndexBySector(
  sectorOrSlug: unknown
): Readonly<MasterInstrument> | undefined {
  const slug = slugifyIndexSector(sectorOrSlug);
  return slug ? SECTOR_INDEX_BY_SECTOR_SLUG.get(slug) : undefined;
}

/** Returns true if the input resolves to one of the 6 core benchmark indices. */
export function isCoreIndex(symbol: unknown): boolean {
  const resolved = resolveIndexSymbol(symbol);
  return resolved !== null && CORE_INDEX_SET.has(resolved);
}

/** Returns true if the input resolves to one of the 22 NSE sectoral indices. */
export function isSectorIndex(symbol: unknown): boolean {
  const rawUpper = typeof symbol === 'string' ? symbol.trim().toUpperCase() : '';
  if (rawUpper && SECTOR_INDEX_SET.has(rawUpper)) {
    return true;
  }
  const resolved = resolveIndexSymbol(symbol);
  return resolved !== null && SECTOR_INDEX_SET.has(resolved);
}

/** Returns true if the input resolves to one of the 4 extended indices. */
export function isExtendedIndex(symbol: unknown): boolean {
  const resolved = resolveIndexSymbol(symbol);
  return resolved !== null && EXTENDED_INDEX_SET.has(resolved);
}

/** Returns true if the input resolves to any of the 32 master indices. */
export function isAnyMasterIndex(symbol: unknown): boolean {
  return resolveIndexSymbol(symbol) !== null;
}

/**
 * Returns true strictly for indices with live exchange-listed CE/PE options
 * (`NIFTY`, `BANKNIFTY`, `FINNIFTY`, `MIDCPNIFTY`, `SENSEX`, `BANKEX`, `NIFTYNXT50`).
 * Explicitly returns `false` for `INDIAVIX` and non-derivative sectoral indices.
 */
export function isOptionEligibleIndex(symbol: unknown): boolean {
  const quoteSym = resolveIndexQuoteSymbol(symbol);
  return quoteSym !== null && OPTION_ELIGIBLE_INDEX_SET.has(quoteSym);
}

/**
 * Returns the standard option strike step interval for an option-eligible index,
 * or `null` for non-option indices (such as `INDIAVIX` or sectoral indices).
 */
export function getIndexStrikeStep(symbol: unknown): number | null {
  const quoteSym = resolveIndexQuoteSymbol(symbol);
  if (!quoteSym) {
    return null;
  }
  return INDEX_META_BY_SYMBOL.get(quoteSym)?.strikeStep ?? null;
}

/**
 * Returns the deduplicated 27 spot Upstox keys actively streamed by the backend
 * (Core 6 + 21 unique-key Sectoral indices).
 */
export function getServerTrackedIndexSpotKeys(): readonly string[] {
  return SERVER_TRACKED_INDEX_SPOT_KEYS;
}

/**
 * Returns all deduplicated spot Upstox keys across Core, Sectoral & Extended indices.
 */
export function getAllIndexSpotKeys(): readonly string[] {
  return ALL_UNIQUE_INDEX_SPOT_KEYS;
}

/**
 * Fast ranked search across all 32 master indices (exact -> alias -> prefix ->
 * name/sector substring) preserving Core -> Sectoral -> Extended tie-breaking.
 */
export function searchMasterIndices(
  query: string,
  limit = 16
): readonly Readonly<MasterInstrument>[] {
  const clean = typeof query === 'string' ? query.trim() : '';
  const safeLimit =
    Number.isInteger(limit) && limit > 0 ? Math.min(limit, ALL_MASTER_INDICES.length) : 16;

  if (!clean) {
    return ALL_MASTER_INDICES.slice(0, safeLimit);
  }

  const qLower = clean.toLowerCase();
  const qCompact = qLower.replace(/[^a-z0-9]+/g, '');
  const resolved = resolveIndexSymbol(clean);

  const scored: Array<{ score: number; order: number; item: Readonly<MasterInstrument> }> = [];

  for (const entry of INDEX_SEARCH_ENTRIES) {
    let score = 0;
    if (entry.symbolLower === qLower) {
      score = 1_000;
    } else if (resolved !== null && entry.item.symbol === resolved) {
      score = 900;
    } else if (
      entry.symbolLower.startsWith(qLower) ||
      (qCompact.length >= 2 && entry.symbolCompact.startsWith(qCompact))
    ) {
      score = 750;
    } else if (
      entry.aliasesLower.some((a) => a === qLower || a.startsWith(qLower))
    ) {
      score = 600;
    } else if (entry.nameLower.startsWith(qLower)) {
      score = 450;
    } else if (
      entry.symbolLower.includes(qLower) ||
      entry.nameLower.includes(qLower) ||
      (entry.sectorLower && entry.sectorLower.includes(qLower)) ||
      entry.aliasesLower.some((a) => a.includes(qLower))
    ) {
      score = 250;
    }

    if (score > 0) {
      scored.push({ score, order: entry.order, item: entry.item });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.slice(0, safeLimit).map((s) => s.item);
}
