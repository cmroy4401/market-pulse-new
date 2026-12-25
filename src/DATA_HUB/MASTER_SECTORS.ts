// src/DATA_HUB/MASTER_SECTORS.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/MASTER_SECTORS.ts — STEP 01 (FILE 05/19)
 * 22 NSE SECTORAL BOARD, 20 F&O STOCK SECTORS, ROLLUP MAPS & BREADTH SELECTORS
 * ============================================================================
 *
 * Single Responsibility:
 *   Serve as the canonical sector taxonomy, benchmark linkage, and live
 *   breadth analytics module for all `DATA_HUB` and UI consumers:
 *     - Defines the complete 22-card NSE Sectoral & Thematic Board
 *       (`MASTER_SECTOR_BOARD`) with stable display order, dark-theme accents,
 *       compact labels, shared-key quote routing (`NIFTY_FIN_SERVICE` ->
 *       `FINNIFTY`), and many-to-one stock-sector rollups (`Cement &
 *       Construction` + `Chemicals` -> `NIFTY_COMMODITIES`; `Services &
 *       Logistics` + `Telecom` -> `NIFTY_SERVICES`).
 *     - Mirrors the exact 20 verified F&O stock sectors (`STOCK_SECTOR_SPECS`
 *       & `SECTOR_INDEX_BY_SECTOR`) and honest `"Unclassified"` bucket from
 *       `server/INSTRUMENTS_DATA.mjs` and `server/ROUTES/INSTRUMENTS.mjs`.
 *     - Pre-compiles immutable O(1) lookup registries (`SECTOR_BOARD_BY_SLUG`,
 *       `SECTOR_BOARD_BY_INDEX`, `STOCK_SECTOR_BY_SLUG`, `SECTOR_ALIAS_TO_SLUG`).
 *     - Provides pure, zero-fake-data selectors for dynamic stock grouping,
 *       strictly stock-only peer discovery, and live advance/decline + equal-
 *       weight breadth calculation.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./MARKET_TYPES` (`MasterInstrument`, `MasterSector`, `Quote`,
 *              `ServerSpotQuote`), `./MASTER_INDICES` (`SECTOR_INDICES`,
 *              `INDEX_META_BY_SYMBOL`, `resolveIndexSymbol`,
 *              `resolveIndexQuoteSymbol`, `slugifyIndexSector`).
 *   - Exports: `SectorBoardCard`, `StockSectorSpec`, `BenchmarkLink`,
 *              `SectorBreadthLeader`, `SectorBreadthSnapshot`,
 *              `UNCLASSIFIED_SECTOR`, `UNCLASSIFIED_SECTOR_SLUG`,
 *              `SECTOR_INDEX_BY_SECTOR`, `MASTER_SECTOR_BOARD`,
 *              `STOCK_SECTOR_SPECS`, `SECTOR_BOARD_BY_SLUG`,
 *              `SECTOR_BOARD_BY_INDEX`, `STOCK_SECTOR_BY_SLUG`,
 *              `SECTOR_ALIAS_TO_SLUG`, `slugifySector`, `resolveSectorSlug`,
 *              `getSectorBoardCard`, `getSectorBoardCardByIndex`,
 *              `getStockSectorSpec`, `getBenchmarkIndexForSector`,
 *              `getStockSectorSlugsForBoardCard`, `buildMasterSectorGroups`,
 *              `getSectorPeers`, `computeSectorBreadth`.
 *   - State:   Immutable frozen arrays and O(1) Maps built once at module
 *              evaluation (zero runtime mutation).
 *
 * Connected Modules:
 *   - Imports: `./MARKET_TYPES`, `./MASTER_INDICES`
 *   - Used by: `MASTER_STOCKS.ts`, `UNIVERSE_STORE.ts`, `MARKET_STORE.ts`,
 *              `STOCKS_TAB/`, `INTRADAY_BOOSTER/`, `AI_AGENTS/`, and
 *              `STEP 10 Market Tab Bridge` via `@/DATA_HUB`.
 * ============================================================================
 */

import type {
  MasterInstrument,
  MasterSector,
  Quote,
  ServerSpotQuote,
} from './MARKET_TYPES';
import {
  INDEX_META_BY_SYMBOL,
  SECTOR_INDICES,
  resolveIndexQuoteSymbol,
  resolveIndexSymbol,
  slugifyIndexSector,
} from './MASTER_INDICES';

export interface SectorBoardCard {
  /** Canonical NSE sectoral index symbol (e.g. `"NIFTY_IT"`, `"NIFTY_FIN_SERVICE"`). */
  readonly indexSymbol: string;
  /** Canonical quote key in `MARKET_STORE` (`"FINNIFTY"` for `NIFTY_FIN_SERVICE`). */
  readonly quoteSymbol: string;
  /** Official Upstox spot instrument key (`NSE_INDEX|...`). */
  readonly instrumentKey: string;
  /** Official NSE index display title (e.g. `"NSE Oil & Gas"`). */
  readonly displayName: string;
  /** Canonical sector label shown on dashboard cards. */
  readonly sector: string;
  /** Unique URL-safe board card slug (distinct across all 22 cards). */
  readonly slug: string;
  /** Compact chip label for dense mobile grids & sparkline strips. */
  readonly shortLabel: string;
  /** High-contrast dark-theme hex accent token for charts & heatmaps. */
  readonly accentHex: string;
  /** Linked canonical stock-sector slugs rolled up into this benchmark card. */
  readonly stockSectorSlugs: readonly string[];
  /** True for primary sector benchmarks; false for secondary sub-variants (`NIFTY_FINSRV_25_50`). */
  readonly isPrimaryBenchmark: boolean;
  /** Deterministic 0..21 board display order. */
  readonly displayOrder: number;
}

export interface StockSectorSpec {
  /** Exact canonical stock sector string matching `server/INSTRUMENTS_DATA.mjs`. */
  readonly sector: string;
  /** Exact URL-safe slug matching `server/ROUTES/INSTRUMENTS.mjs` (`slugifySector`). */
  readonly slug: string;
  /** Compact mobile badge label. */
  readonly shortLabel: string;
  /** Exact primary benchmark index symbol returned by server `SECTOR_INDEX_BY_SECTOR`. */
  readonly benchmarkIndexSymbol: string;
  /** Canonical live quote symbol for the linked benchmark index. */
  readonly benchmarkQuoteSymbol: string;
  /** Matching card slug inside `MASTER_SECTOR_BOARD`. */
  readonly boardCardSlug: string;
  /** Dark-theme hex accent aligned with its benchmark card. */
  readonly accentHex: string;
}

export interface BenchmarkLink {
  readonly sector: string;
  readonly slug: string;
  readonly indexSymbol: string;
  readonly quoteSymbol: string;
  readonly boardCardSlug: string;
}

export interface SectorBreadthLeader {
  readonly symbol: string;
  readonly ltp: number;
  readonly changePct: number;
}

export interface SectorBreadthSnapshot {
  readonly totalCount: number;
  readonly quotedCount: number;
  readonly unquotedCount: number;
  readonly advances: number;
  readonly declines: number;
  readonly unchanged: number;
  /** Fraction of advancing stocks among quoted stocks in `[0, 1]`, or `null` when none quoted. */
  readonly breadthRatio: number | null;
  /** Equal-weight mean `changePct` across quoted stocks (`null` when `quotedCount === 0`). */
  readonly equalWeightAvgPct: number | null;
  /** Linked sectoral benchmark index `changePct` when supplied and finite, else `null`. */
  readonly benchmarkChangePct: number | null;
  /** `equalWeightAvgPct - benchmarkChangePct` (positive = broad participation outperforming index). */
  readonly divergencePct: number | null;
  readonly leader: SectorBreadthLeader | null;
  readonly laggard: SectorBreadthLeader | null;
}

/** Honest fallback bucket for future untagged F&O additions (matches server). */
export const UNCLASSIFIED_SECTOR = 'Unclassified' as const;
export const UNCLASSIFIED_SECTOR_SLUG = 'unclassified' as const;

/**
 * Canonical URL-safe sector slugifier matching `server/ROUTES/INSTRUMENTS.mjs`
 * character-for-character (`"Oil & Gas"` -> `"oil-and-gas"`).
 */
export function slugifySector(raw: unknown): string {
  return slugifyIndexSector(raw);
}

/**
 * Exact 20-sector benchmark mapping mirrored from `server/INSTRUMENTS_DATA.mjs`.
 */
export const SECTOR_INDEX_BY_SECTOR: Readonly<Record<string, string>> = Object.freeze({
  Auto: 'NIFTY_AUTO',
  'Cement & Construction': 'NIFTY_COMMODITIES',
  Chemicals: 'NIFTY_COMMODITIES',
  'Consumer Durables': 'NIFTY_CONSR_DURBL',
  'Consumer Tech & Retail': 'NIFTY_CONSUMPTION',
  Defence: 'NIFTY_DEFENCE',
  'Energy & Power': 'NIFTY_ENERGY',
  'Financial Services': 'FINNIFTY',
  FMCG: 'NIFTY_FMCG',
  Healthcare: 'NIFTY_HEALTHCARE',
  'Infra & Capital Goods': 'NIFTY_INFRA',
  IT: 'NIFTY_IT',
  'Metals & Mining': 'NIFTY_METAL',
  'Oil & Gas': 'NIFTY_OIL_GAS',
  Pharma: 'NIFTY_PHARMA',
  'Private Bank': 'NIFTY_PVT_BANK',
  'PSU Bank': 'NIFTY_PSU_BANK',
  Realty: 'NIFTY_REALTY',
  'Services & Logistics': 'NIFTY_SERVICES',
  Telecom: 'NIFTY_SERVICES',
});

interface BoardPresentationConfig {
  readonly slug: string;
  readonly shortLabel: string;
  readonly accentHex: string;
  readonly stockSectorSlugs: readonly string[];
  readonly isPrimaryBenchmark: boolean;
}

/** Presentation & rollup metadata for all 22 official NSE sectoral indices. */
const BOARD_CONFIG_BY_INDEX: Readonly<Record<string, BoardPresentationConfig>> = Object.freeze({
  NIFTY_IT: {
    slug: 'it',
    shortLabel: 'IT',
    accentHex: '#38BDF8',
    stockSectorSlugs: Object.freeze(['it']),
    isPrimaryBenchmark: true,
  },
  NIFTY_AUTO: {
    slug: 'auto',
    shortLabel: 'Auto',
    accentHex: '#F97316',
    stockSectorSlugs: Object.freeze(['auto']),
    isPrimaryBenchmark: true,
  },
  NIFTY_PHARMA: {
    slug: 'pharma',
    shortLabel: 'Pharma',
    accentHex: '#A78BFA',
    stockSectorSlugs: Object.freeze(['pharma']),
    isPrimaryBenchmark: true,
  },
  NIFTY_PVT_BANK: {
    slug: 'private-bank',
    shortLabel: 'Pvt Bank',
    accentHex: '#22C55E',
    stockSectorSlugs: Object.freeze(['private-bank']),
    isPrimaryBenchmark: true,
  },
  NIFTY_PSU_BANK: {
    slug: 'psu-bank',
    shortLabel: 'PSU Bank',
    accentHex: '#10B981',
    stockSectorSlugs: Object.freeze(['psu-bank']),
    isPrimaryBenchmark: true,
  },
  NIFTY_FIN_SERVICE: {
    slug: 'financial-services',
    shortLabel: 'Fin Srv',
    accentHex: '#34D399',
    stockSectorSlugs: Object.freeze(['financial-services']),
    isPrimaryBenchmark: true,
  },
  NIFTY_FINSRV_25_50: {
    slug: 'finsrv-25-50',
    shortLabel: 'Fin 25/50',
    accentHex: '#2DD4BF',
    stockSectorSlugs: Object.freeze(['financial-services']),
    isPrimaryBenchmark: false,
  },
  NIFTY_FMCG: {
    slug: 'fmcg',
    shortLabel: 'FMCG',
    accentHex: '#FACC15',
    stockSectorSlugs: Object.freeze(['fmcg']),
    isPrimaryBenchmark: true,
  },
  NIFTY_METAL: {
    slug: 'metals-and-mining',
    shortLabel: 'Metal',
    accentHex: '#94A3B8',
    stockSectorSlugs: Object.freeze(['metals-and-mining']),
    isPrimaryBenchmark: true,
  },
  NIFTY_ENERGY: {
    slug: 'energy-and-power',
    shortLabel: 'Energy',
    accentHex: '#F59E0B',
    stockSectorSlugs: Object.freeze(['energy-and-power']),
    isPrimaryBenchmark: true,
  },
  NIFTY_OIL_GAS: {
    slug: 'oil-and-gas',
    shortLabel: 'Oil & Gas',
    accentHex: '#FB923C',
    stockSectorSlugs: Object.freeze(['oil-and-gas']),
    isPrimaryBenchmark: true,
  },
  NIFTY_REALTY: {
    slug: 'realty',
    shortLabel: 'Realty',
    accentHex: '#EC4899',
    stockSectorSlugs: Object.freeze(['realty']),
    isPrimaryBenchmark: true,
  },
  NIFTY_MEDIA: {
    slug: 'media',
    shortLabel: 'Media',
    accentHex: '#E879F9',
    stockSectorSlugs: Object.freeze(['media']),
    isPrimaryBenchmark: true,
  },
  NIFTY_HEALTHCARE: {
    slug: 'healthcare',
    shortLabel: 'Health',
    accentHex: '#C084FC',
    stockSectorSlugs: Object.freeze(['healthcare']),
    isPrimaryBenchmark: true,
  },
  NIFTY_CONSR_DURBL: {
    slug: 'consumer-durables',
    shortLabel: 'Durables',
    accentHex: '#60A5FA',
    stockSectorSlugs: Object.freeze(['consumer-durables']),
    isPrimaryBenchmark: true,
  },
  NIFTY_CONSUMPTION: {
    slug: 'consumer-tech-and-retail',
    shortLabel: 'Consumpt',
    accentHex: '#818CF8',
    stockSectorSlugs: Object.freeze(['consumer-tech-and-retail']),
    isPrimaryBenchmark: true,
  },
  NIFTY_INFRA: {
    slug: 'infra-and-capital-goods',
    shortLabel: 'Infra',
    accentHex: '#FBBF24',
    stockSectorSlugs: Object.freeze(['infra-and-capital-goods']),
    isPrimaryBenchmark: true,
  },
  NIFTY_PSE: {
    slug: 'pse',
    shortLabel: 'PSE',
    accentHex: '#14B8A6',
    stockSectorSlugs: Object.freeze(['pse']),
    isPrimaryBenchmark: true,
  },
  NIFTY_DEFENCE: {
    slug: 'defence',
    shortLabel: 'Defence',
    accentHex: '#F43F5E',
    stockSectorSlugs: Object.freeze(['defence']),
    isPrimaryBenchmark: true,
  },
  NIFTY_SERVICES: {
    slug: 'services-and-logistics',
    shortLabel: 'Services',
    accentHex: '#06B6D4',
    stockSectorSlugs: Object.freeze(['services-and-logistics', 'telecom']),
    isPrimaryBenchmark: true,
  },
  NIFTY_INDIA_MFG: {
    slug: 'manufacturing',
    shortLabel: 'India Mfg',
    accentHex: '#6366F1',
    stockSectorSlugs: Object.freeze(['manufacturing']),
    isPrimaryBenchmark: true,
  },
  NIFTY_COMMODITIES: {
    slug: 'commodities',
    shortLabel: 'Commod',
    accentHex: '#D97706',
    stockSectorSlugs: Object.freeze([
      'commodities',
      'cement-and-construction',
      'chemicals',
    ]),
    isPrimaryBenchmark: true,
  },
});

/**
 * Exact 22-card NSE sectoral board compiled directly from `SECTOR_INDICES` so
 * dashboard heatmaps, sector strips, and symbol links stay 100% synchronized.
 */
export const MASTER_SECTOR_BOARD: readonly Readonly<SectorBoardCard>[] = Object.freeze(
  SECTOR_INDICES.map((indexItem, displayOrder): Readonly<SectorBoardCard> => {
    const cfg = BOARD_CONFIG_BY_INDEX[indexItem.symbol];
    const meta = INDEX_META_BY_SYMBOL.get(indexItem.symbol);
    const sector = indexItem.sector ?? indexItem.name;
    const slug = cfg?.slug ?? slugifySector(sector);
    const quoteSymbol = meta?.quoteSymbol ?? indexItem.symbol;

    return Object.freeze({
      indexSymbol: indexItem.symbol,
      quoteSymbol,
      instrumentKey: indexItem.instrumentKey,
      displayName: indexItem.name,
      sector,
      slug,
      shortLabel: cfg?.shortLabel ?? meta?.shortLabel ?? sector,
      accentHex: cfg?.accentHex ?? '#38BDF8',
      stockSectorSlugs: cfg?.stockSectorSlugs ?? Object.freeze([slug]),
      isPrimaryBenchmark: cfg?.isPrimaryBenchmark ?? true,
      displayOrder,
    });
  })
);
const STOCK_SECTOR_SHORT_LABELS: Readonly<Record<string, string>> = Object.freeze({
  Auto: 'Auto',
  'Cement & Construction': 'Cement',
  Chemicals: 'Chemicals',
  'Consumer Durables': 'Durables',
  'Consumer Tech & Retail': 'Retail/Tech',
  Defence: 'Defence',
  'Energy & Power': 'Energy',
  'Financial Services': 'Fin Srv',
  FMCG: 'FMCG',
  Healthcare: 'Health',
  'Infra & Capital Goods': 'Infra',
  IT: 'IT',
  'Metals & Mining': 'Metals',
  'Oil & Gas': 'Oil & Gas',
  Pharma: 'Pharma',
  'Private Bank': 'Pvt Bank',
  'PSU Bank': 'PSU Bank',
  Realty: 'Realty',
  'Services & Logistics': 'Services',
  Telecom: 'Telecom',
});

/** O(1) lookup of all 22 sectoral board cards by unique board card slug. */
export const SECTOR_BOARD_BY_SLUG: ReadonlyMap<string, Readonly<SectorBoardCard>> = (() => {
  const map = new Map<string, Readonly<SectorBoardCard>>();
  for (const card of MASTER_SECTOR_BOARD) {
    map.set(card.slug, card);
  }
  return map;
})();

/**
 * O(1) lookup of all 22 sectoral board cards by index symbol.
 * Also maps `"FINNIFTY"` -> `NIFTY_FIN_SERVICE` card for seamless benchmark lookup.
 */
export const SECTOR_BOARD_BY_INDEX: ReadonlyMap<string, Readonly<SectorBoardCard>> = (() => {
  const map = new Map<string, Readonly<SectorBoardCard>>();
  for (const card of MASTER_SECTOR_BOARD) {
    map.set(card.indexSymbol, card);
  }
  const finCard = map.get('NIFTY_FIN_SERVICE');
  if (finCard) {
    map.set('FINNIFTY', finCard);
  }
  return map;
})();

/**
 * Exact 20 canonical F&O stock sector definitions matching `server/INSTRUMENTS_DATA.mjs`,
 * each linked to both its server benchmark index and its 22-sector board card.
 */
export const STOCK_SECTOR_SPECS: readonly Readonly<StockSectorSpec>[] = Object.freeze(
  Object.entries(SECTOR_INDEX_BY_SECTOR)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([sector, benchmarkIndexSymbol]): Readonly<StockSectorSpec> => {
      const slug = slugifySector(sector);
      const boardCard = SECTOR_BOARD_BY_INDEX.get(benchmarkIndexSymbol);
      const benchmarkQuoteSymbol =
        resolveIndexQuoteSymbol(benchmarkIndexSymbol) ?? benchmarkIndexSymbol;

      return Object.freeze({
        sector,
        slug,
        shortLabel: STOCK_SECTOR_SHORT_LABELS[sector] ?? sector,
        benchmarkIndexSymbol,
        benchmarkQuoteSymbol,
        boardCardSlug: boardCard?.slug ?? slug,
        accentHex: boardCard?.accentHex ?? '#38BDF8',
      });
    })
);

/** O(1) lookup of all 20 canonical stock sector specs by URL-safe slug. */
export const STOCK_SECTOR_BY_SLUG: ReadonlyMap<string, Readonly<StockSectorSpec>> = (() => {
  const map = new Map<string, Readonly<StockSectorSpec>>();
  for (const spec of STOCK_SECTOR_SPECS) {
    map.set(spec.slug, spec);
  }
  return map;
})();

/** Reverse rollup map: stock sector slug -> primary 22-sector board card. */
const BOARD_CARD_BY_STOCK_SLUG: ReadonlyMap<string, Readonly<SectorBoardCard>> = (() => {
  const map = new Map<string, Readonly<SectorBoardCard>>();
  for (const card of MASTER_SECTOR_BOARD) {
    if (!card.isPrimaryBenchmark) {
      continue;
    }
    for (const stockSlug of card.stockSectorSlugs) {
      if (!map.has(stockSlug)) {
        map.set(stockSlug, card);
      }
    }
  }
  return map;
})();

/**
 * Pre-compiled alias-to-slug dictionary handling common shorthand queries,
 * NSE index display names, and legacy UI sector filters in O(1).
 */
export const SECTOR_ALIAS_TO_SLUG: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();

  for (const card of MASTER_SECTOR_BOARD) {
    map.set(card.slug, card.slug);
    map.set(slugifySector(card.displayName), card.slug);
    map.set(slugifySector(card.shortLabel), card.slug);
    map.set(slugifySector(card.indexSymbol), card.slug);
  }

  for (const spec of STOCK_SECTOR_SPECS) {
    map.set(spec.slug, spec.slug);
    map.set(slugifySector(spec.sector), spec.slug);
    map.set(slugifySector(spec.shortLabel), spec.slug);
  }

  const extraAliases: Readonly<Record<string, string>> = {
    tech: 'it',
    technology: 'it',
    software: 'it',
    automobiles: 'auto',
    automobile: 'auto',
    pharmaceuticals: 'pharma',
    'pvt-bank': 'private-bank',
    'private-banks': 'private-bank',
    'psu-banks': 'psu-bank',
    'public-bank': 'psu-bank',
    finance: 'financial-services',
    financials: 'financial-services',
    nbfc: 'financial-services',
    finnifty: 'financial-services',
    'fin-25-50': 'finsrv-25-50',
    'finsrv-25-50': 'finsrv-25-50',
    metals: 'metals-and-mining',
    metal: 'metals-and-mining',
    mining: 'metals-and-mining',
    energy: 'energy-and-power',
    power: 'energy-and-power',
    oil: 'oil-and-gas',
    gas: 'oil-and-gas',
    'real-estate': 'realty',
    durables: 'consumer-durables',
    consumption: 'consumer-tech-and-retail',
    retail: 'consumer-tech-and-retail',
    'consumer-tech': 'consumer-tech-and-retail',
    infra: 'infra-and-capital-goods',
    infrastructure: 'infra-and-capital-goods',
    'capital-goods': 'infra-and-capital-goods',
    defense: 'defence',
    services: 'services-and-logistics',
    logistics: 'services-and-logistics',
    cement: 'cement-and-construction',
    construction: 'cement-and-construction',
    chemical: 'chemicals',
    mfg: 'manufacturing',
    'india-mfg': 'manufacturing',
    commodity: 'commodities',
    telecommunications: 'telecom',
    unclassified: UNCLASSIFIED_SECTOR_SLUG,
  };

  for (const [alias, target] of Object.entries(extraAliases)) {
    map.set(slugifySector(alias), target);
  }

  return map;
})();

const EMPTY_STRING_LIST: readonly string[] = Object.freeze([]);
/**
 * Resolves any sector label, shorthand alias, slug, or NSE sectoral index
 * symbol into its canonical URL-safe sector slug, or `null` if unrecognized.
 */
export function resolveSectorSlug(query: unknown): string | null {
  if (typeof query !== 'string' || !query.trim()) {
    return null;
  }

  const slug = slugifySector(query);
  if (!slug) {
    return null;
  }

  const direct = SECTOR_ALIAS_TO_SLUG.get(slug);
  if (direct) {
    return direct;
  }

  const resolvedIdx = resolveIndexSymbol(query);
  if (resolvedIdx) {
    const card = SECTOR_BOARD_BY_INDEX.get(resolvedIdx);
    if (card) {
      return card.slug;
    }
  }

  return null;
}

/**
 * Resolves any sector label, slug, stock sector, or sectoral index symbol to
 * its linked 22-sector board card (supports rollups like `"Chemicals"` ->
 * `NIFTY_COMMODITIES` and `"Telecom"` -> `NIFTY_SERVICES`).
 */
export function getSectorBoardCard(
  query: unknown
): Readonly<SectorBoardCard> | undefined {
  if (typeof query !== 'string' || !query.trim()) {
    return undefined;
  }

  const directIdx = SECTOR_BOARD_BY_INDEX.get(query.trim().toUpperCase());
  if (directIdx) {
    return directIdx;
  }

  const resolvedIdx = resolveIndexSymbol(query);
  if (resolvedIdx) {
    const byIdx = SECTOR_BOARD_BY_INDEX.get(resolvedIdx);
    if (byIdx) {
      return byIdx;
    }
  }

  const slug = resolveSectorSlug(query);
  if (!slug) {
    return undefined;
  }

  return SECTOR_BOARD_BY_SLUG.get(slug) ?? BOARD_CARD_BY_STOCK_SLUG.get(slug);
}

/**
 * O(1) lookup of a 22-sector board card strictly by index symbol or alias.
 */
export function getSectorBoardCardByIndex(
  indexSymbol: unknown
): Readonly<SectorBoardCard> | undefined {
  if (typeof indexSymbol !== 'string' || !indexSymbol.trim()) {
    return undefined;
  }
  const upper = indexSymbol.trim().toUpperCase();
  const direct = SECTOR_BOARD_BY_INDEX.get(upper);
  if (direct) {
    return direct;
  }
  const resolved = resolveIndexSymbol(upper);
  return resolved ? SECTOR_BOARD_BY_INDEX.get(resolved) : undefined;
}

/**
 * Resolves a stock sector name, slug, or alias to its canonical 20-sector spec.
 */
export function getStockSectorSpec(
  query: unknown
): Readonly<StockSectorSpec> | undefined {
  const slug = resolveSectorSlug(query);
  return slug ? STOCK_SECTOR_BY_SLUG.get(slug) : undefined;
}

/**
 * Resolves any stock sector or board sector to its linked NSE benchmark index
 * symbol, live quote symbol (`FINNIFTY` for Financial Services), and card slug.
 */
export function getBenchmarkIndexForSector(
  sectorOrSlug: unknown
): Readonly<BenchmarkLink> | null {
  const spec = getStockSectorSpec(sectorOrSlug);
  if (spec) {
    return Object.freeze({
      sector: spec.sector,
      slug: spec.slug,
      indexSymbol: spec.benchmarkIndexSymbol,
      quoteSymbol: spec.benchmarkQuoteSymbol,
      boardCardSlug: spec.boardCardSlug,
    });
  }

  const card = getSectorBoardCard(sectorOrSlug);
  if (!card) {
    return null;
  }

  return Object.freeze({
    sector: card.sector,
    slug: card.slug,
    indexSymbol: card.indexSymbol,
    quoteSymbol: card.quoteSymbol,
    boardCardSlug: card.slug,
  });
}

/**
 * Returns all canonical stock-sector slugs rolled up under a 22-sector board
 * card (e.g. `NIFTY_COMMODITIES` -> `['commodities', 'cement-and-construction',
 * 'chemicals']`; `NIFTY_SERVICES` -> `['services-and-logistics', 'telecom']`).
 */
export function getStockSectorSlugsForBoardCard(
  indexOrSlug: unknown
): readonly string[] {
  const card = getSectorBoardCard(indexOrSlug);
  return card ? card.stockSectorSlugs : EMPTY_STRING_LIST;
}

/**
 * Pure client-side mirror of `server/ROUTES/INSTRUMENTS.mjs` `buildSectorGroups()`:
 *   - Groups strictly `category === 'stock'` instruments by canonical sector.
 *   - Retains untagged stocks honestly under `"Unclassified"` (placed last).
 *   - Links each sector's verified benchmark `indexSymbol`.
 *   - Sorts groups and member symbols deterministically.
 */
export function buildMasterSectorGroups(
  instruments: readonly MasterInstrument[]
): readonly Readonly<MasterSector>[] {
  interface MutableGroup {
    sector: string;
    slug: string;
    indexSymbol: string | null;
    symbols: string[];
    items: MasterInstrument[];
  }

  const bySlug = new Map<string, MutableGroup>();

  for (const item of instruments) {
    if (!item || item.category !== 'stock') {
      continue;
    }

    const rawSector = typeof item.sector === 'string' ? item.sector.trim() : '';
    const slug =
      (typeof item.sectorSlug === 'string' && item.sectorSlug.trim()) ||
      (rawSector ? slugifySector(rawSector) : UNCLASSIFIED_SECTOR_SLUG);
    const isUnclassified = !rawSector || slug === UNCLASSIFIED_SECTOR_SLUG;
    const spec = isUnclassified ? undefined : STOCK_SECTOR_BY_SLUG.get(slug);

    const sectorLabel = isUnclassified
      ? UNCLASSIFIED_SECTOR
      : (spec?.sector ?? rawSector);
    const canonicalSlug = isUnclassified ? UNCLASSIFIED_SECTOR_SLUG : slug;

    let group = bySlug.get(canonicalSlug);
    if (!group) {
      const benchmark = isUnclassified
        ? null
        : (spec?.benchmarkIndexSymbol ??
          SECTOR_BOARD_BY_SLUG.get(canonicalSlug)?.indexSymbol ??
          null);

      group = {
        sector: sectorLabel,
        slug: canonicalSlug,
        indexSymbol: benchmark,
        symbols: [],
        items: [],
      };
      bySlug.set(canonicalSlug, group);
    }

    group.symbols.push(item.symbol);
    group.items.push(item);
  }

  const groups = [...bySlug.values()].sort((a, b) => {
    if (a.slug === UNCLASSIFIED_SECTOR_SLUG && b.slug !== UNCLASSIFIED_SECTOR_SLUG) {
      return 1;
    }
    if (b.slug === UNCLASSIFIED_SECTOR_SLUG && a.slug !== UNCLASSIFIED_SECTOR_SLUG) {
      return -1;
    }
    return a.sector.localeCompare(b.sector);
  });

  return Object.freeze(
    groups.map((g): Readonly<MasterSector> => {
      g.symbols.sort((a, b) => a.localeCompare(b));
      g.items.sort((a, b) => a.symbol.localeCompare(b.symbol));
      return Object.freeze({
        sector: g.sector,
        slug: g.slug,
        indexSymbol: g.indexSymbol,
        count: g.symbols.length,
        symbols: Object.freeze(g.symbols),
        items: Object.freeze(g.items),
      });
    })
  );
}

/**
 * Returns strictly same-sector stock peers for a target equity symbol (never
 * mixes index entries or unclassified stocks into peer lists).
 */
export function getSectorPeers(
  symbol: string,
  instruments: readonly MasterInstrument[],
  limit = 15
): readonly MasterInstrument[] {
  const targetSym = typeof symbol === 'string' ? symbol.trim().toUpperCase() : '';
  if (!targetSym || instruments.length === 0) {
    return Object.freeze([]);
  }

  const safeLimit =
    Number.isInteger(limit) && limit > 0 ? Math.min(50, limit) : 15;

  let targetSlug: string | null = null;
  for (const item of instruments) {
    if (item.category === 'stock' && item.symbol.toUpperCase() === targetSym) {
      const slug =
        (typeof item.sectorSlug === 'string' && item.sectorSlug.trim()) ||
        (typeof item.sector === 'string' && item.sector.trim()
          ? slugifySector(item.sector)
          : '');
      if (slug && slug !== UNCLASSIFIED_SECTOR_SLUG) {
        targetSlug = slug;
      }
      break;
    }
  }

  if (!targetSlug) {
    return Object.freeze([]);
  }

  const peers: MasterInstrument[] = [];
  for (const item of instruments) {
    if (item.category !== 'stock' || item.symbol.toUpperCase() === targetSym) {
      continue;
    }
    const itemSlug =
      (typeof item.sectorSlug === 'string' && item.sectorSlug.trim()) ||
      (typeof item.sector === 'string' && item.sector.trim()
        ? slugifySector(item.sector)
        : '');
    if (itemSlug === targetSlug) {
      peers.push(item);
    }
  }

  peers.sort((a, b) => a.symbol.localeCompare(b.symbol));
  return Object.freeze(peers.slice(0, safeLimit));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function readQuote(
  quotesBySymbol:
    | Readonly<Record<string, ServerSpotQuote | Quote | undefined>>
    | ReadonlyMap<string, ServerSpotQuote | Quote>,
  symbol: string
): ServerSpotQuote | Quote | undefined {
  if (quotesBySymbol instanceof Map) {
    return quotesBySymbol.get(symbol);
  }
  return (quotesBySymbol as Readonly<Record<string, ServerSpotQuote | Quote | undefined>>)[
    symbol
  ];
}

/**
 * Pure zero-fake-data sector breadth calculator.
 * Counts only stocks with a real finite `changePct` (never coerces missing
 * `prevClose` or unquoted tickers to `0%`) and optionally measures breadth
 * divergence against the linked NSE sectoral benchmark index.
 */
export function computeSectorBreadth(
  symbols: readonly string[],
  quotesBySymbol:
    | Readonly<Record<string, ServerSpotQuote | Quote | undefined>>
    | ReadonlyMap<string, ServerSpotQuote | Quote>,
  benchmarkQuote?: ServerSpotQuote | Quote | null
): Readonly<SectorBreadthSnapshot> {
  const uniqueSymbols = new Set<string>();
  for (const raw of symbols) {
    const clean = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
    if (clean) {
      uniqueSymbols.add(clean);
    }
  }

  let quotedCount = 0;
  let advances = 0;
  let declines = 0;
  let unchanged = 0;
  let sumChangePct = 0;

  let leader: SectorBreadthLeader | null = null;
  let laggard: SectorBreadthLeader | null = null;

  for (const sym of uniqueSymbols) {
    const quote = readQuote(quotesBySymbol, sym);
    if (
      !quote ||
      typeof quote.changePct !== 'number' ||
      !Number.isFinite(quote.changePct) ||
      !Number.isFinite(quote.ltp) ||
      quote.ltp <= 0
    ) {
      continue;
    }

    quotedCount += 1;
    const pct = quote.changePct;
    sumChangePct += pct;

    if (pct > 0) {
      advances += 1;
    } else if (pct < 0) {
      declines += 1;
    } else {
      unchanged += 1;
    }

    if (
      !leader ||
      pct > leader.changePct ||
      (pct === leader.changePct && sym.localeCompare(leader.symbol) < 0)
    ) {
      leader = Object.freeze({ symbol: sym, ltp: quote.ltp, changePct: pct });
    }

    if (
      !laggard ||
      pct < laggard.changePct ||
      (pct === laggard.changePct && sym.localeCompare(laggard.symbol) < 0)
    ) {
      laggard = Object.freeze({ symbol: sym, ltp: quote.ltp, changePct: pct });
    }
  }

  const totalCount = uniqueSymbols.size;
  const unquotedCount = Math.max(0, totalCount - quotedCount);
  const equalWeightAvgPct =
    quotedCount > 0 ? round2(sumChangePct / quotedCount) : null;
  const breadthRatio =
    quotedCount > 0 ? Math.round((advances / quotedCount) * 10_000) / 10_000 : null;

  const benchmarkChangePct =
    benchmarkQuote &&
    typeof benchmarkQuote.changePct === 'number' &&
    Number.isFinite(benchmarkQuote.changePct)
      ? round2(benchmarkQuote.changePct)
      : null;

  const divergencePct =
    equalWeightAvgPct !== null && benchmarkChangePct !== null
      ? round2(equalWeightAvgPct - benchmarkChangePct)
      : null;

  return Object.freeze({
    totalCount,
    quotedCount,
    unquotedCount,
    advances,
    declines,
    unchanged,
    breadthRatio,
    equalWeightAvgPct,
    benchmarkChangePct,
    divergencePct,
    leader,
    laggard,
  });
}
