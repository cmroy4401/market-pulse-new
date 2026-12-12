// src/DATA_HUB/MASTER_INDICES.ts

import type { MasterInstrument } from './MARKET_TYPES';

/**
 * ============================================================================
 * CANONICAL MASTER INDICES REGISTRY (SINGLE SOURCE OF TRUTH)
 * Single Responsibility: Verified Upstox v2/v3 Index Keys, Lot Sizes,
 * Strike Steps, Core vs Sectoral vs Extended classification, O(1)
 * Symbol/Key/Sector Resolution, and Canonical Express Index Symbols list.
 * Zero UI, zero network fetch, zero guessed fallback keys.
 * ============================================================================
 */

function defineIndex(item: MasterInstrument): MasterInstrument {
  return Object.freeze(item);
}

/**
 * 1. CORE BACKEND-TRACKED INDICES (6 — synced 1:1 with backend subscription list)
 */
export const CORE_INDICES: readonly MasterInstrument[] = Object.freeze([
  defineIndex({
    symbol: 'NIFTY',
    name: 'Nifty 50',
    instrumentKey: 'NSE_INDEX|Nifty 50',
    isIndex: true,
    lot: 65,
    strikeStep: 50,
    sectorId: 'index',
    sectorName: 'INDEX',
  }),
  defineIndex({
    symbol: 'BANKNIFTY',
    name: 'Bank Nifty',
    instrumentKey: 'NSE_INDEX|Nifty Bank',
    isIndex: true,
    lot: 30,
    strikeStep: 100,
    sectorId: 'index',
    sectorName: 'INDEX',
  }),
  defineIndex({
    symbol: 'FINNIFTY',
    name: 'FinNifty',
    instrumentKey: 'NSE_INDEX|Nifty Fin Service',
    isIndex: true,
    lot: 60,
    strikeStep: 50,
    sectorId: 'index',
    sectorName: 'INDEX',
  }),
  defineIndex({
    symbol: 'MIDCPNIFTY',
    name: 'Nifty Midcap Select',
    instrumentKey: 'NSE_INDEX|NIFTY MID SELECT',
    isIndex: true,
    lot: 120,
    strikeStep: 25,
    sectorId: 'index',
    sectorName: 'INDEX',
  }),
  defineIndex({
    symbol: 'SENSEX',
    name: 'Sensex',
    instrumentKey: 'BSE_INDEX|SENSEX',
    isIndex: true,
    lot: 20,
    strikeStep: 100,
    sectorId: 'index',
    sectorName: 'INDEX',
  }),
  defineIndex({
    symbol: 'INDIAVIX',
    name: 'India VIX',
    instrumentKey: 'NSE_INDEX|India VIX',
    isIndex: true,
    lot: 1,
    sectorId: 'index',
    sectorName: 'INDEX',
  }),
]);

/**
 * Priority-ranked Core tradable indices used for express-lane candle seeding & telemetry.
 * Single source of truth exported for CANDLE_CACHE and DATA_HUB_COORDINATOR.
 */
export const CORE_EXPRESS_INDEX_SYMBOLS: readonly string[] = Object.freeze([
  'NIFTY',
  'BANKNIFTY',
  'SENSEX',
  'FINNIFTY',
  'MIDCPNIFTY',
]);

/**
 * 2. OFFICIAL 22 NSE SECTORAL BENCHMARK INDICES (synced 1:1 with backend & MASTER_SECTORS)
 */
export const SECTOR_INDICES: readonly MasterInstrument[] = Object.freeze([
  defineIndex({
    symbol: 'NIFTY_MEDIA',
    name: 'Nifty Media',
    instrumentKey: 'NSE_INDEX|Nifty Media',
    isIndex: true,
    lot: 1,
    sectorId: 'services',
    sectorName: 'SERVICES',
  }),
  defineIndex({
    symbol: 'NIFTY_REALTY',
    name: 'Nifty Realty',
    instrumentKey: 'NSE_INDEX|Nifty Realty',
    isIndex: true,
    lot: 1,
    sectorId: 'realty',
    sectorName: 'REALTY',
  }),
  defineIndex({
    symbol: 'NIFTY_DEFENCE',
    name: 'Nifty India Defence',
    instrumentKey: 'NSE_INDEX|Nifty Ind Defence',
    isIndex: true,
    lot: 1,
    sectorId: 'defence',
    sectorName: 'DEFENCE',
  }),
  defineIndex({
    symbol: 'NIFTY_PVT_BANK',
    name: 'Nifty Pvt Bank',
    instrumentKey: 'NSE_INDEX|Nifty Pvt Bank',
    isIndex: true,
    lot: 1,
    sectorId: 'pvt_bank',
    sectorName: 'PRIVATE BANK',
  }),
  defineIndex({
    symbol: 'NIFTY_PSU_BANK',
    name: 'Nifty PSU Bank',
    instrumentKey: 'NSE_INDEX|Nifty PSU Bank',
    isIndex: true,
    lot: 1,
    sectorId: 'psu_bank',
    sectorName: 'PSU BANK',
  }),
  defineIndex({
    symbol: 'NIFTY_AUTO',
    name: 'Nifty Auto',
    instrumentKey: 'NSE_INDEX|Nifty Auto',
    isIndex: true,
    lot: 1,
    sectorId: 'auto',
    sectorName: 'AUTO',
  }),
  defineIndex({
    symbol: 'NIFTY_OIL_GAS',
    name: 'Nifty Oil & Gas',
    instrumentKey: 'NSE_INDEX|NIFTY OIL AND GAS',
    isIndex: true,
    lot: 1,
    sectorId: 'oil_gas',
    sectorName: 'OIL & GAS',
  }),
  defineIndex({
    symbol: 'NIFTY_ENERGY',
    name: 'Nifty Energy',
    instrumentKey: 'NSE_INDEX|Nifty Energy',
    isIndex: true,
    lot: 1,
    sectorId: 'energy',
    sectorName: 'ENERGY',
  }),
  defineIndex({
    symbol: 'NIFTY_PSE',
    name: 'Nifty PSE',
    instrumentKey: 'NSE_INDEX|Nifty PSE',
    isIndex: true,
    lot: 1,
    sectorId: 'pse',
    sectorName: 'PSE',
  }),
  defineIndex({
    symbol: 'NIFTY_IT',
    name: 'Nifty IT',
    instrumentKey: 'NSE_INDEX|Nifty IT',
    isIndex: true,
    lot: 1,
    sectorId: 'it',
    sectorName: 'IT',
  }),
  defineIndex({
    symbol: 'NIFTY_FIN_SERVICE',
    name: 'Nifty Fin Service',
    instrumentKey: 'NSE_INDEX|Nifty Fin Service',
    isIndex: true,
    lot: 1,
    sectorId: 'financial_services',
    sectorName: 'FINANCIAL SERVICES',
  }),
  defineIndex({
    symbol: 'NIFTY_HEALTHCARE',
    name: 'Nifty Healthcare',
    instrumentKey: 'NSE_INDEX|NIFTY HEALTHCARE',
    isIndex: true,
    lot: 1,
    sectorId: 'healthcare',
    sectorName: 'HEALTHCARE',
  }),
  defineIndex({
    symbol: 'NIFTY_PHARMA',
    name: 'Nifty Pharma',
    instrumentKey: 'NSE_INDEX|Nifty Pharma',
    isIndex: true,
    lot: 1,
    sectorId: 'pharma',
    sectorName: 'PHARMA',
  }),
  defineIndex({
    symbol: 'NIFTY_METAL',
    name: 'Nifty Metal',
    instrumentKey: 'NSE_INDEX|Nifty Metal',
    isIndex: true,
    lot: 1,
    sectorId: 'metal',
    sectorName: 'METAL',
  }),
  defineIndex({
    symbol: 'NIFTY_CONSR_DURBL',
    name: 'Nifty Cons Durbl',
    instrumentKey: 'NSE_INDEX|NIFTY CONSR DURBL',
    isIndex: true,
    lot: 1,
    sectorId: 'consumer_durables',
    sectorName: 'CONSUMER DURABLES',
  }),
  defineIndex({
    symbol: 'NIFTY_CONSUMPTION',
    name: 'Nifty Consumption',
    instrumentKey: 'NSE_INDEX|Nifty Consumption',
    isIndex: true,
    lot: 1,
    sectorId: 'consumption',
    sectorName: 'CONSUMPTION',
  }),
  defineIndex({
    symbol: 'NIFTY_FMCG',
    name: 'Nifty FMCG',
    instrumentKey: 'NSE_INDEX|Nifty FMCG',
    isIndex: true,
    lot: 1,
    sectorId: 'fmcg',
    sectorName: 'FMCG',
  }),
  defineIndex({
    symbol: 'NIFTY_SERVICES',
    name: 'Nifty Services',
    instrumentKey: 'NSE_INDEX|Nifty Serv Sector',
    isIndex: true,
    lot: 1,
    sectorId: 'services',
    sectorName: 'SERVICES',
  }),
  defineIndex({
    symbol: 'NIFTY_INDIA_MFG',
    name: 'Nifty India Mfg',
    instrumentKey: 'NSE_INDEX|NIFTY INDIA MFG',
    isIndex: true,
    lot: 1,
    sectorId: 'manufacturing',
    sectorName: 'MANUFACTURING',
  }),
  defineIndex({
    symbol: 'NIFTY_COMMODITIES',
    name: 'Nifty Commodities',
    instrumentKey: 'NSE_INDEX|Nifty Commodities',
    isIndex: true,
    lot: 1,
    sectorId: 'commodities',
    sectorName: 'COMMODITIES',
  }),
  defineIndex({
    symbol: 'NIFTY_FINSRV_25_50',
    name: 'Nifty FinSrv25/50',
    instrumentKey: 'NSE_INDEX|Nifty FinSrv25 50',
    isIndex: true,
    lot: 1,
    sectorId: 'finsrv_25_50',
    sectorName: 'FIN SRV 25/50',
  }),
  defineIndex({
    symbol: 'NIFTY_INFRA',
    name: 'Nifty Infra',
    instrumentKey: 'NSE_INDEX|Nifty Infra',
    isIndex: true,
    lot: 1,
    sectorId: 'infra',
    sectorName: 'INFRASTRUCTURE',
  }),
]);

/**
 * 3. EXTENDED CATALOGUE-ONLY F&O INDICES (lot sizes, strike steps & Option Chain lookups)
 */
export const EXTENDED_INDICES: readonly MasterInstrument[] = Object.freeze([
  defineIndex({
    symbol: 'BANKEX',
    name: 'Bankex',
    instrumentKey: 'BSE_INDEX|BANKEX',
    isIndex: true,
    lot: 30,
    strikeStep: 100,
    sectorId: 'index',
    sectorName: 'INDEX',
  }),
  defineIndex({
    symbol: 'FOCIT',
    name: 'FOCIT',
    instrumentKey: 'BSE_INDEX|FOCIT',
    isIndex: true,
    lot: 45,
    strikeStep: 50,
    sectorId: 'index',
    sectorName: 'INDEX',
  }),
  defineIndex({
    symbol: 'NIFTYNXT50',
    name: 'Nifty Next 50',
    instrumentKey: 'NSE_INDEX|Nifty Next 50',
    isIndex: true,
    lot: 25,
    strikeStep: 100,
    sectorId: 'index',
    sectorName: 'INDEX',
  }),
  defineIndex({
    symbol: 'SENSEX50',
    name: 'Sensex 50',
    instrumentKey: 'BSE_INDEX|SENSEX50',
    isIndex: true,
    lot: 75,
    strikeStep: 100,
    sectorId: 'index',
    sectorName: 'INDEX',
  }),
]);

/**
 * All 28 backend-subscribed indices (6 Core + 22 Sectoral).
 */
export const ALL_MASTER_INDICES: readonly MasterInstrument[] = Object.freeze([
  ...CORE_INDICES,
  ...SECTOR_INDICES,
]);

/**
 * Canonical alias exported for UNIVERSE_STORE & downstream tabs.
 */
export const MASTER_INDICES = ALL_MASTER_INDICES;

const ALL_KNOWN_INDICES: readonly MasterInstrument[] = Object.freeze([
  ...CORE_INDICES,
  ...SECTOR_INDICES,
  ...EXTENDED_INDICES,
]);

const CORE_INDEX_SYMBOL_SET = new Set<string>(
  CORE_INDICES.map((idx) => idx.symbol.toUpperCase())
);

const SECTOR_INDEX_SYMBOL_SET = new Set<string>(
  SECTOR_INDICES.map((idx) => idx.symbol.toUpperCase())
);

/**
 * 4. O(1) LOOKUP MAPS (Priority-First: CORE_INDICES always win over sectoral aliases)
 */
export const INDEX_BY_SYMBOL: ReadonlyMap<string, MasterInstrument> = (() => {
  const map = new Map<string, MasterInstrument>();
  for (let i = 0; i < ALL_KNOWN_INDICES.length; i++) {
    const item = ALL_KNOWN_INDICES[i];
    const key = item.symbol.toUpperCase();
    if (!map.has(key)) map.set(key, item);
  }
  return map;
})();

export const INDEX_BY_KEY: ReadonlyMap<string, MasterInstrument> = (() => {
  const map = new Map<string, MasterInstrument>();
  for (let i = 0; i < ALL_KNOWN_INDICES.length; i++) {
    const item = ALL_KNOWN_INDICES[i];
    const pipeKey = item.instrumentKey;
    const upperPipeKey = pipeKey.toUpperCase();
    const colonKey = pipeKey.replace('|', ':');
    const upperColonKey = colonKey.toUpperCase();

    // First-write-wins protects core F&O indices (e.g. FINNIFTY lot 60)
    // from being overwritten by sectoral aliases sharing the same key.
    if (!map.has(pipeKey)) map.set(pipeKey, item);
    if (!map.has(upperPipeKey)) map.set(upperPipeKey, item);
    if (!map.has(colonKey)) map.set(colonKey, item);
    if (!map.has(upperColonKey)) map.set(upperColonKey, item);
  }
  return map;
})();

export const INDEX_BY_SECTOR_ID: ReadonlyMap<string, MasterInstrument> = (() => {
  const map = new Map<string, MasterInstrument>();
  for (let i = 0; i < SECTOR_INDICES.length; i++) {
    const item = SECTOR_INDICES[i];
    if (item.sectorId && item.symbol !== 'NIFTY_MEDIA' && !map.has(item.sectorId)) {
      map.set(item.sectorId, item);
    }
  }
  return map;
})();

/**
 * 5. ALIAS NORMALIZATION MAP (Broker / Feed / Display variations -> Canonical Symbol)
 */
const ALIAS_TO_SYMBOL_MAP: Readonly<Record<string, string>> = Object.freeze({
  'NIFTY 50': 'NIFTY',
  NIFTY50: 'NIFTY',
  'NIFTY_50': 'NIFTY',
  '^NSEI': 'NIFTY',
  'NSE:NIFTY50': 'NIFTY',
  'NSE:NIFTY': 'NIFTY',
  'NSE_INDEX|NIFTY 50': 'NIFTY',
  'NSE_INDEX:NIFTY 50': 'NIFTY',

  'BANK NIFTY': 'BANKNIFTY',
  'NIFTY BANK': 'BANKNIFTY',
  'BANK_NIFTY': 'BANKNIFTY',
  '^NSEBANK': 'BANKNIFTY',
  'NSE:BANKNIFTY': 'BANKNIFTY',
  'NSE_INDEX|NIFTY BANK': 'BANKNIFTY',
  'NSE_INDEX:NIFTY BANK': 'BANKNIFTY',

  'FIN NIFTY': 'FINNIFTY',
  'NIFTY FIN SERVICE': 'FINNIFTY',
  'NIFTY FINANCIAL SERVICES': 'FINNIFTY',
  'NSE:FINNIFTY': 'FINNIFTY',
  'NSE_INDEX|NIFTY FIN SERVICE': 'FINNIFTY',
  'NSE_INDEX:NIFTY FIN SERVICE': 'FINNIFTY',

  'MIDCAP NIFTY': 'MIDCPNIFTY',
  'NIFTY MID SELECT': 'MIDCPNIFTY',
  'NIFTY MIDCAP SELECT': 'MIDCPNIFTY',
  MIDCAPNIFTY: 'MIDCPNIFTY',
  'MIDCAP_NIFTY': 'MIDCPNIFTY',
  'NSE:MIDCPNIFTY': 'MIDCPNIFTY',
  'NSE_INDEX|NIFTY MID SELECT': 'MIDCPNIFTY',
  'NSE_INDEX:NIFTY MID SELECT': 'MIDCPNIFTY',

  'BSE SENSEX': 'SENSEX',
  '^BSESN': 'SENSEX',
  'BSE:SENSEX': 'SENSEX',
  'BSE_INDEX|SENSEX': 'SENSEX',
  'BSE_INDEX:SENSEX': 'SENSEX',

  'INDIA VIX': 'INDIAVIX',
  'INDIA_VIX': 'INDIAVIX',
  VIX: 'INDIAVIX',
  '^INDIAVIX': 'INDIAVIX',
  'NSE:INDIAVIX': 'INDIAVIX',
  'NSE_INDEX|INDIA VIX': 'INDIAVIX',
  'NSE_INDEX:INDIA VIX': 'INDIAVIX',

  'BSE:BANKEX': 'BANKEX',
  'BSE_INDEX|BANKEX': 'BANKEX',
  'BSE_INDEX:BANKEX': 'BANKEX',
  'BSE:FOCIT': 'FOCIT',
  'BSE_INDEX|FOCIT': 'FOCIT',
  'BSE_INDEX:FOCIT': 'FOCIT',
  'NSE:NIFTYNXT50': 'NIFTYNXT50',
  'NIFTY NEXT 50': 'NIFTYNXT50',
  'NSE_INDEX|NIFTY NEXT 50': 'NIFTYNXT50',
  'NSE_INDEX:NIFTY NEXT 50': 'NIFTYNXT50',
  'BSE:SENSEX50': 'SENSEX50',
  'SENSEX 50': 'SENSEX50',
  'BSE_INDEX|SENSEX50': 'SENSEX50',
  'BSE_INDEX:SENSEX50': 'SENSEX50',
});

/**
 * Resolves any symbol, alias, or Upstox instrumentKey to its Canonical Symbol in O(1).
 */
export function resolveIndexSymbol(query: string): string | null {
  if (!query) return null;
  const trimmed = query.trim();
  if (!trimmed) return null;

  const upper = trimmed.toUpperCase();
  if (INDEX_BY_SYMBOL.has(upper)) return upper;
  if (ALIAS_TO_SYMBOL_MAP[upper]) return ALIAS_TO_SYMBOL_MAP[upper];

  const byKey = INDEX_BY_KEY.get(trimmed) ?? INDEX_BY_KEY.get(upper);
  if (byKey) return byKey.symbol;

  return null;
}

export function getIndexInstrument(
  symbolOrKey: string
): MasterInstrument | undefined {
  const sym = resolveIndexSymbol(symbolOrKey);
  if (sym) return INDEX_BY_SYMBOL.get(sym);
  const trimmed = (symbolOrKey || '').trim();
  if (!trimmed) return undefined;
  return INDEX_BY_KEY.get(trimmed) ?? INDEX_BY_KEY.get(trimmed.toUpperCase());
}

export function getIndexInstrumentKey(symbolOrKey: string): string | null {
  return getIndexInstrument(symbolOrKey)?.instrumentKey ?? null;
}

export function isIndexSymbol(symbol: string): boolean {
  return resolveIndexSymbol(symbol) !== null;
}

export function isCoreTradableIndex(symbol: string): boolean {
  const sym = resolveIndexSymbol(symbol);
  return sym !== null && CORE_INDEX_SYMBOL_SET.has(sym);
}

export function isSectorIndexSymbol(symbol: string): boolean {
  const sym = resolveIndexSymbol(symbol);
  return sym !== null && SECTOR_INDEX_SYMBOL_SET.has(sym);
}

export function getDefaultIndexLot(symbol: string): number {
  const sym = resolveIndexSymbol(symbol);
  if (!sym) return 1;
  return INDEX_BY_SYMBOL.get(sym)?.lot ?? 1;
}

/**
 * Canonical lot-size getter exported for UNIVERSE_STORE & Option engines.
 */
export function getIndexLotSize(symbol: string): number {
  return getDefaultIndexLot(symbol);
}

/**
 * Returns the exchange option strike step (e.g. NIFTY -> 50, BANKNIFTY -> 100, MIDCPNIFTY -> 25)
 * from the single Master Indices registry.
 */
export function getIndexStrikeStep(symbol: string): number | undefined {
  const sym = resolveIndexSymbol(symbol);
  if (!sym) return undefined;
  return INDEX_BY_SYMBOL.get(sym)?.strikeStep;
}

export function getIndexBySectorId(
  sectorId: string
): MasterInstrument | undefined {
  if (!sectorId) return undefined;
  return INDEX_BY_SECTOR_ID.get(sectorId.trim().toLowerCase());
}