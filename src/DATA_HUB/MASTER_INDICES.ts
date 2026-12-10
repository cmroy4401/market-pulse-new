// src/DATA_HUB/MASTER_INDICES.ts
import type { MasterInstrument } from './MARKET_TYPES';

/**
 * 1. CORE F&O TRADABLE INDICES + INDIA VIX (Verified Upstox v3 Keys & Lot Sizes)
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
    name: 'Nifty Bank',
    instrumentKey: 'NSE_INDEX|Nifty Bank',
    isIndex: true,
    lot: 30,
    sectorId: 'index',
    sectorName: 'INDEX',
  },
  {
    symbol: 'FINNIFTY',
    name: 'Nifty Fin Service',
    instrumentKey: 'NSE_INDEX|Nifty Fin Service',
    isIndex: true,
    lot: 60,
    sectorId: 'index',
    sectorName: 'INDEX',
  },
  {
    symbol: 'MIDCPNIFTY',
    name: 'NIFTY MID SELECT',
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
    symbol: 'BANKEX',
    name: 'Bankex',
    instrumentKey: 'BSE_INDEX|BANKEX',
    isIndex: true,
    lot: 30,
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
 * 2. 22 OFFICIAL NSE SECTORAL BENCHMARK INDICES (Spot-Only Tracking)
 */
export const SECTOR_INDICES: readonly MasterInstrument[] = [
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
    symbol: 'NIFTY_COMMODITIES',
    name: 'Nifty Commodities',
    instrumentKey: 'NSE_INDEX|Nifty Commodities',
    isIndex: true,
    lot: 1,
    sectorId: 'commodities',
    sectorName: 'COMMODITIES',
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
    symbol: 'NIFTY_DEFENCE',
    name: 'Nifty India Defence',
    instrumentKey: 'NSE_INDEX|Nifty Ind Defence',
    isIndex: true,
    lot: 1,
    sectorId: 'defence',
    sectorName: 'DEFENCE',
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
    symbol: 'NIFTY_FIN_SERVICE',
    name: 'Nifty Fin Service',
    instrumentKey: 'NSE_INDEX|Nifty Fin Service',
    isIndex: true,
    lot: 1,
    sectorId: 'financial_services',
    sectorName: 'FINANCIAL SERVICES',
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
    symbol: 'NIFTY_FMCG',
    name: 'Nifty FMCG',
    instrumentKey: 'NSE_INDEX|Nifty FMCG',
    isIndex: true,
    lot: 1,
    sectorId: 'fmcg',
    sectorName: 'FMCG',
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
    symbol: 'NIFTY_INDIA_MFG',
    name: 'Nifty India Mfg',
    instrumentKey: 'NSE_INDEX|NIFTY INDIA MFG',
    isIndex: true,
    lot: 1,
    sectorId: 'manufacturing',
    sectorName: 'MANUFACTURING',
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
    symbol: 'NIFTY_MEDIA',
    name: 'Nifty Media',
    instrumentKey: 'NSE_INDEX|Nifty Media',
    isIndex: true,
    lot: 1,
    sectorId: 'media',
    sectorName: 'MEDIA',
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
    symbol: 'NIFTY_OIL_GAS',
    name: 'Nifty Oil & Gas',
    instrumentKey: 'NSE_INDEX|NIFTY OIL AND GAS',
    isIndex: true,
    lot: 1,
    sectorId: 'oil_gas',
    sectorName: 'OIL & GAS',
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
    symbol: 'NIFTY_PSE',
    name: 'Nifty PSE',
    instrumentKey: 'NSE_INDEX|Nifty PSE',
    isIndex: true,
    lot: 1,
    sectorId: 'pse',
    sectorName: 'PSE',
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
    symbol: 'NIFTY_PVT_BANK',
    name: 'Nifty Pvt Bank',
    instrumentKey: 'NSE_INDEX|Nifty Pvt Bank',
    isIndex: true,
    lot: 1,
    sectorId: 'pvt_bank',
    sectorName: 'PRIVATE BANK',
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
    symbol: 'NIFTY_SERVICES',
    name: 'Nifty Services',
    instrumentKey: 'NSE_INDEX|Nifty Serv Sector',
    isIndex: true,
    lot: 1,
    sectorId: 'services',
    sectorName: 'SERVICES',
  },
] as const;

/**
 * 3. ALL MASTER INDICES (COMBINED SINGLE SOURCE OF TRUTH)
 */
export const ALL_MASTER_INDICES: readonly MasterInstrument[] = [
  ...CORE_INDICES,
  ...SECTOR_INDICES,
] as const;

/**
 * 4. FAST O(1) LOOKUP MAPS
 */
export const INDEX_BY_SYMBOL: ReadonlyMap<string, MasterInstrument> = new Map(
  ALL_MASTER_INDICES.map((idx) => [idx.symbol.toUpperCase(), idx])
);

export const INDEX_BY_KEY: ReadonlyMap<string, MasterInstrument> = new Map(
  ALL_MASTER_INDICES.map((idx) => [idx.instrumentKey, idx])
);

/**
 * 5. FUZZY ALIAS NORMALIZATION MAP (Resolves ad-hoc symbols / broker variations)
 */
const ALIAS_TO_SYMBOL_MAP: Readonly<Record<string, string>> = {
  // Nifty 50 variations
  'NIFTY 50': 'NIFTY',
  'NIFTY50': 'NIFTY',
  'NSE:NIFTY50': 'NIFTY',
  'NSE_INDEX|NIFTY 50': 'NIFTY',

  // Bank Nifty variations
  'BANK NIFTY': 'BANKNIFTY',
  'NSE:BANKNIFTY': 'BANKNIFTY',
  'NSE_INDEX|NIFTY BANK': 'BANKNIFTY',

  // FinNifty variations
  'FIN NIFTY': 'FINNIFTY',
  'NIFTY FIN SERVICE': 'FINNIFTY',
  'NSE:FINNIFTY': 'FINNIFTY',
  'NSE_INDEX|NIFTY FIN SERVICE': 'FINNIFTY',

  // Midcap Nifty variations
  'MIDCAP NIFTY': 'MIDCPNIFTY',
  'NIFTY MID SELECT': 'MIDCPNIFTY',
  'MIDCAPNIFTY': 'MIDCPNIFTY',
  'NSE:MIDCPNIFTY': 'MIDCPNIFTY',
  'NSE_INDEX|NIFTY MID SELECT': 'MIDCPNIFTY',

  // Sensex variations
  'BSE:SENSEX': 'SENSEX',
  'BSE_INDEX|SENSEX': 'SENSEX',

  // India VIX variations
  'INDIA VIX': 'INDIAVIX',
  'VIX': 'INDIAVIX',
  'NSE:INDIAVIX': 'INDIAVIX',
  'NSE_INDEX|INDIA VIX': 'INDIAVIX',
};

/**
 * Resolves any alias, raw instrument key, or display string to a Canonical Symbol in O(1).
 */
export function resolveIndexSymbol(query: string): string | null {
  if (!query) return null;
  const clean = query.toUpperCase().trim();
  if (INDEX_BY_SYMBOL.has(clean)) return clean;
  if (ALIAS_TO_SYMBOL_MAP[clean]) return ALIAS_TO_SYMBOL_MAP[clean];

  const byKey = INDEX_BY_KEY.get(query);
  if (byKey) return byKey.symbol;

  return null;
}

/**
 * Returns the MasterInstrument definition by symbol or key.
 */
export function getIndexInstrument(symbolOrKey: string): MasterInstrument | undefined {
  const sym = resolveIndexSymbol(symbolOrKey);
  if (sym) return INDEX_BY_SYMBOL.get(sym);
  return INDEX_BY_KEY.get(symbolOrKey);
}

/**
 * Check whether a symbol is an Index.
 */
export function isIndexSymbol(symbol: string): boolean {
  return resolveIndexSymbol(symbol) !== null;
}

/**
 * Returns default lot size for an index (or 1 for non-F&O).
 */
export function getDefaultIndexLot(symbol: string): number {
  const sym = resolveIndexSymbol(symbol);
  if (!sym) return 1;
  return INDEX_BY_SYMBOL.get(sym)?.lot ?? 1;
}