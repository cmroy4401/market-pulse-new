// src/DATA_HUB/MASTER_INDICES.ts

import type { MasterInstrument } from './MARKET_TYPES';

/**
 * ============================================================================
 * CANONICAL MASTER INDICES REGISTRY (SINGLE SOURCE OF TRUTH)
 * Single Responsibility: Verified Upstox v2/v3 Index Keys, Lot Sizes,
 * Core vs Sectoral vs Extended classification, and O(1) Symbol/Key Resolution.
 * Zero UI, zero network fetch, zero guessed fallback keys.
 * ============================================================================
 */

/**
 * 1. CORE BACKEND-TRACKED INDICES (6 — synced 1:1 with backend subscription list)
 */
export const CORE_INDICES: readonly MasterInstrument[] = [
  {
    symbol: 'NIFTY',
    name: 'Nifty 50',
    instrumentKey: 'NSE_INDEX|Nifty 50',
    isIndex: true,
    lot: 65,
    sectorId: 'index',
    sectorName: 'INDEX',
  },
  {
    symbol: 'BANKNIFTY',
    name: 'Bank Nifty',
    instrumentKey: 'NSE_INDEX|Nifty Bank',
    isIndex: true,
    lot: 30,
    sectorId: 'index',
    sectorName: 'INDEX',
  },
  {
    symbol: 'FINNIFTY',
    name: 'FinNifty',
    instrumentKey: 'NSE_INDEX|Nifty Fin Service',
    isIndex: true,
    lot: 60,
    sectorId: 'index',
    sectorName: 'INDEX',
  },
  {
    symbol: 'MIDCPNIFTY',
    name: 'Nifty Midcap Select',
    instrumentKey: 'NSE_INDEX|NIFTY MID SELECT',
    isIndex: true,
    lot: 120,
    sectorId: 'index',
    sectorName: 'INDEX',
  },
  {
    symbol: 'SENSEX',
    name: 'Sensex',
    instrumentKey: 'BSE_INDEX|SENSEX',
    isIndex: true,
    lot: 20,
    sectorId: 'index',
    sectorName: 'INDEX',
  },
  {
    symbol: 'INDIAVIX',
    name: 'India VIX',
    instrumentKey: 'NSE_INDEX|India VIX',
    isIndex: true,
    lot: 1,
    sectorId: 'index',
    sectorName: 'INDEX',
  },
] as const;

/**
 * 2. OFFICIAL 22 NSE SECTORAL BENCHMARK INDICES (synced 1:1 with backend)
 */
export const SECTOR_INDICES: readonly MasterInstrument[] = [
  {
    symbol: 'NIFTY_MEDIA',
    name: 'Nifty Media',
    instrumentKey: 'NSE_INDEX|Nifty Media',
    isIndex: true,
    lot: 1,
    sectorId: 'media',
    sectorName: 'MEDIA',
  },
  {
    symbol: 'NIFTY_REALTY',
    name: 'Nifty Realty',
    instrumentKey: 'NSE_INDEX|Nifty Realty',
    isIndex: true,
    lot: 1,
    sectorId: 'realty',
    sectorName: 'REALTY',
  },
  {
    symbol: 'NIFTY_DEFENCE',
    name: 'Nifty India Defence',
    instrumentKey: 'NSE_INDEX|Nifty Ind Defence',
    isIndex: true,
    lot: 1,
    sectorId: 'defence',
    sectorName: 'DEFENCE',
  },
  {
    symbol: 'NIFTY_PVT_BANK',
    name: 'Nifty Pvt Bank',
    instrumentKey: 'NSE_INDEX|Nifty Pvt Bank',
    isIndex: true,
    lot: 1,
    sectorId: 'pvt_bank',
    sectorName: 'PRIVATE BANK',
  },
  {
    symbol: 'NIFTY_PSU_BANK',
    name: 'Nifty PSU Bank',
    instrumentKey: 'NSE_INDEX|Nifty PSU Bank',
    isIndex: true,
    lot: 1,
    sectorId: 'psu_bank',
    sectorName: 'PSU BANK',
  },
  {
    symbol: 'NIFTY_AUTO',
    name: 'Nifty Auto',
    instrumentKey: 'NSE_INDEX|Nifty Auto',
    isIndex: true,
    lot: 1,
    sectorId: 'auto',
    sectorName: 'AUTO',
  },
  {
    symbol: 'NIFTY_OIL_GAS',
    name: 'Nifty Oil & Gas',
    instrumentKey: 'NSE_INDEX|NIFTY OIL AND GAS',
    isIndex: true,
    lot: 1,
    sectorId: 'oil_gas',
    sectorName: 'OIL & GAS',
  },
  {
    symbol: 'NIFTY_ENERGY',
    name: 'Nifty Energy',
    instrumentKey: 'NSE_INDEX|Nifty Energy',
    isIndex: true,
    lot: 1,
    sectorId: 'energy',
    sectorName: 'ENERGY',
  },
  {
    symbol: 'NIFTY_PSE',
    name: 'Nifty PSE',
    instrumentKey: 'NSE_INDEX|Nifty PSE',
    isIndex: true,
    lot: 1,
    sectorId: 'pse',
    sectorName: 'PSE',
  },
  {
    symbol: 'NIFTY_IT',
    name: 'Nifty IT',
    instrumentKey: 'NSE_INDEX|Nifty IT',
    isIndex: true,
    lot: 1,
    sectorId: 'it',
    sectorName: 'IT',
  },
  {
    symbol: 'NIFTY_FIN_SERVICE',
    name: 'Nifty Fin Service',
    instrumentKey: 'NSE_INDEX|Nifty Fin Service',
    isIndex: true,
    lot: 1,
    sectorId: 'financial_services',
    sectorName: 'FINANCIAL SERVICES',
  },
  {
    symbol: 'NIFTY_HEALTHCARE',
    name: 'Nifty Healthcare',
    instrumentKey: 'NSE_INDEX|NIFTY HEALTHCARE',
    isIndex: true,
    lot: 1,
    sectorId: 'healthcare',
    sectorName: 'HEALTHCARE',
  },
  {
    symbol: 'NIFTY_PHARMA',
    name: 'Nifty Pharma',
    instrumentKey: 'NSE_INDEX|Nifty Pharma',
    isIndex: true,
    lot: 1,
    sectorId: 'pharma',
    sectorName: 'PHARMA',
  },
  {
    symbol: 'NIFTY_METAL',
    name: 'Nifty Metal',
    instrumentKey: 'NSE_INDEX|Nifty Metal',
    isIndex: true,
    lot: 1,
    sectorId: 'metal',
    sectorName: 'METAL',
  },
  {
    symbol: 'NIFTY_CONSR_DURBL',
    name: 'Nifty Cons Durbl',
    instrumentKey: 'NSE_INDEX|NIFTY CONSR DURBL',
    isIndex: true,
    lot: 1,
    sectorId: 'consumer_durables',
    sectorName: 'CONSUMER DURABLES',
  },
  {
    symbol: 'NIFTY_CONSUMPTION',
    name: 'Nifty Consumption',
    instrumentKey: 'NSE_INDEX|Nifty Consumption',
    isIndex: true,
    lot: 1,
    sectorId: 'consumption',
    sectorName: 'CONSUMPTION',
  },
  {
    symbol: 'NIFTY_FMCG',
    name: 'Nifty FMCG',
    instrumentKey: 'NSE_INDEX|Nifty FMCG',
    isIndex: true,
    lot: 1,
    sectorId: 'fmcg',
    sectorName: 'FMCG',
  },
  {
    symbol: 'NIFTY_SERVICES',
    name: 'Nifty Services',
    instrumentKey: 'NSE_INDEX|Nifty Serv Sector',
    isIndex: true,
    lot: 1,
    sectorId: 'services',
    sectorName: 'SERVICES',
  },
  {
    symbol: 'NIFTY_INDIA_MFG',
    name: 'Nifty India Mfg',
    instrumentKey: 'NSE_INDEX|NIFTY INDIA MFG',
    isIndex: true,
    lot: 1,
    sectorId: 'manufacturing',
    sectorName: 'MANUFACTURING',
  },
  {
    symbol: 'NIFTY_COMMODITIES',
    name: 'Nifty Commodities',
    instrumentKey: 'NSE_INDEX|Nifty Commodities',
    isIndex: true,
    lot: 1,
    sectorId: 'commodities',
    sectorName: 'COMMODITIES',
  },
  {
    symbol: 'NIFTY_FINSRV_25_50',
    name: 'Nifty FinSrv25/50',
    instrumentKey: 'NSE_INDEX|Nifty FinSrv25 50',
    isIndex: true,
    lot: 1,
    sectorId: 'finsrv_25_50',
    sectorName: 'FIN SRV 25/50',
  },
  {
    symbol: 'NIFTY_INFRA',
    name: 'Nifty Infra',
    instrumentKey: 'NSE_INDEX|Nifty Infra',
    isIndex: true,
    lot: 1,
    sectorId: 'infra',
    sectorName: 'INFRASTRUCTURE',
  },
] as const;

/**
 * 3. EXTENDED CATALOGUE-ONLY F&O INDICES (lot sizes & Option Chain lookups; not SSE-subscribed)
 */
export const EXTENDED_INDICES: readonly MasterInstrument[] = [
  {
    symbol: 'BANKEX',
    name: 'Bankex',
    instrumentKey: 'BSE_INDEX|BANKEX',
    isIndex: true,
    lot: 30,
    sectorId: 'index',
    sectorName: 'INDEX',
  },
  {
    symbol: 'FOCIT',
    name: 'FOCIT',
    instrumentKey: 'BSE_INDEX|FOCIT',
    isIndex: true,
    lot: 45,
    sectorId: 'index',
    sectorName: 'INDEX',
  },
  {
    symbol: 'NIFTYNXT50',
    name: 'Nifty Next 50',
    instrumentKey: 'NSE_INDEX|Nifty Next 50',
    isIndex: true,
    lot: 25,
    sectorId: 'index',
    sectorName: 'INDEX',
  },
  {
    symbol: 'SENSEX50',
    name: 'Sensex 50',
    instrumentKey: 'BSE_INDEX|SENSEX50',
    isIndex: true,
    lot: 75,
    sectorId: 'index',
    sectorName: 'INDEX',
  },
] as const;

/**
 * All 28 backend-subscribed indices (6 Core + 22 Sectoral).
 */
export const ALL_MASTER_INDICES: readonly MasterInstrument[] = [
  ...CORE_INDICES,
  ...SECTOR_INDICES,
] as const;

/**
 * Canonical alias exported for UNIVERSE_STORE & downstream tabs.
 */
export const MASTER_INDICES = ALL_MASTER_INDICES;

const ALL_KNOWN_INDICES: readonly MasterInstrument[] = [
  ...CORE_INDICES,
  ...SECTOR_INDICES,
  ...EXTENDED_INDICES,
];

const CORE_INDEX_SYMBOL_SET = new Set(
  CORE_INDICES.map((idx) => idx.symbol.toUpperCase())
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

/**
 * 5. ALIAS NORMALIZATION MAP (Broker / Feed / Display variations -> Canonical Symbol)
 */
const ALIAS_TO_SYMBOL_MAP: Readonly<Record<string, string>> = {
  'NIFTY 50': 'NIFTY',
  NIFTY50: 'NIFTY',
  'NSE:NIFTY50': 'NIFTY',
  'NSE_INDEX|NIFTY 50': 'NIFTY',
  'NSE_INDEX:NIFTY 50': 'NIFTY',

  'BANK NIFTY': 'BANKNIFTY',
  'NIFTY BANK': 'BANKNIFTY',
  'NSE:BANKNIFTY': 'BANKNIFTY',
  'NSE_INDEX|NIFTY BANK': 'BANKNIFTY',
  'NSE_INDEX:NIFTY BANK': 'BANKNIFTY',

  'FIN NIFTY': 'FINNIFTY',
  'NIFTY FIN SERVICE': 'FINNIFTY',
  'NSE:FINNIFTY': 'FINNIFTY',
  'NSE_INDEX|NIFTY FIN SERVICE': 'FINNIFTY',
  'NSE_INDEX:NIFTY FIN SERVICE': 'FINNIFTY',

  'MIDCAP NIFTY': 'MIDCPNIFTY',
  'NIFTY MID SELECT': 'MIDCPNIFTY',
  'NIFTY MIDCAP SELECT': 'MIDCPNIFTY',
  MIDCAPNIFTY: 'MIDCPNIFTY',
  'NSE:MIDCPNIFTY': 'MIDCPNIFTY',
  'NSE_INDEX|NIFTY MID SELECT': 'MIDCPNIFTY',
  'NSE_INDEX:NIFTY MID SELECT': 'MIDCPNIFTY',

  'BSE:SENSEX': 'SENSEX',
  'BSE_INDEX|SENSEX': 'SENSEX',
  'BSE_INDEX:SENSEX': 'SENSEX',

  'INDIA VIX': 'INDIAVIX',
  VIX: 'INDIAVIX',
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
};

/**
 * Resolves any symbol, alias, or Upstox instrumentKey to its Canonical Symbol in O(1).
 */
export function resolveIndexSymbol(query: string): string | null {
  if (!query) return null;
  const trimmed = query.trim();
  const upper = trimmed.toUpperCase();

  if (INDEX_BY_SYMBOL.has(upper)) return upper;
  if (ALIAS_TO_SYMBOL_MAP[upper]) return ALIAS_TO_SYMBOL_MAP[upper];

  const byKey = INDEX_BY_KEY.get(trimmed) ?? INDEX_BY_KEY.get(upper);
  if (byKey) return byKey.symbol;

  return null;
}

export function getIndexInstrument(symbolOrKey: string): MasterInstrument | undefined {
  const sym = resolveIndexSymbol(symbolOrKey);
  if (sym) return INDEX_BY_SYMBOL.get(sym);
  const trimmed = symbolOrKey.trim();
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