// src/DATA_HUB/MASTER_SECTORS.ts

import type { MasterSector } from './MARKET_TYPES';

/**
 * ============================================================================
 * OFFICIAL MASTER SECTORS REGISTRY (SINGLE SOURCE OF TRUTH)
 * Single Responsibility: Canonical Sector Definitions synced 1:1 with all 220
 * F&O stocks in MASTER_STOCKS.ts and sectoral benchmark indices in MASTER_INDICES.ts.
 * Zero UI, zero network fetch, zero guessed fallback classification.
 * ============================================================================
 */

function defineSector(sector: {
  readonly id: string;
  readonly name: string;
  readonly fullName: string;
  readonly indexSymbol?: string;
  readonly secondaryIndexSymbols?: readonly string[];
  readonly stockSymbols: readonly string[];
}): MasterSector {
  return Object.freeze({
    id: sector.id,
    name: sector.name,
    fullName: sector.fullName,
    ...(sector.indexSymbol ? { indexSymbol: sector.indexSymbol } : {}),
    ...(sector.secondaryIndexSymbols
      ? {
          secondaryIndexSymbols: Object.freeze([
            ...sector.secondaryIndexSymbols,
          ]),
        }
      : {}),
    stockSymbols: Object.freeze([...sector.stockSymbols]),
  });
}

export const MASTER_SECTORS: readonly MasterSector[] = Object.freeze([
  defineSector({
    id: 'pvt_bank',
    name: 'PRIVATE BANK',
    fullName: 'Private Sector Banks',
    indexSymbol: 'NIFTY_PVT_BANK',
    stockSymbols: [
      'HDFCBANK',
      'ICICIBANK',
      'KOTAKBANK',
      'AXISBANK',
      'INDUSINDBK',
      'IDFCFIRSTB',
      'FEDERALBNK',
      'AUBANK',
      'BANDHANBNK',
      'RBLBANK',
      'YESBANK',
      'UJJIVANSFB',
      'CUB',
      'KARURVYSYA',
    ],
  }),
  defineSector({
    id: 'psu_bank',
    name: 'PSU BANK',
    fullName: 'Public Sector Banks',
    indexSymbol: 'NIFTY_PSU_BANK',
    stockSymbols: [
      'SBIN',
      'PNB',
      'BANKBARODA',
      'CANBK',
      'UNIONBANK',
      'INDIANB',
      'BANKINDIA',
      'MAHABANK',
    ],
  }),
  defineSector({
    id: 'auto',
    name: 'AUTO',
    fullName: 'Automobiles & Ancillaries',
    indexSymbol: 'NIFTY_AUTO',
    stockSymbols: [
      'MARUTI',
      'TMPV',
      'M&M',
      'BAJAJ-AUTO',
      'HEROMOTOCO',
      'EICHERMOT',
      'TVSMOTOR',
      'ASHOKLEY',
      'HYUNDAI',
      'FORCEMOT',
      'ATHERENERG',
      'MOTHERSON',
      'BOSCHLTD',
      'BHARATFORG',
      'TIINDIA',
      'UNOMINDA',
      'SONACOMS',
    ],
  }),
  defineSector({
    id: 'it',
    name: 'IT',
    fullName: 'Information Technology & Software Services',
    indexSymbol: 'NIFTY_IT',
    stockSymbols: [
      'TCS',
      'INFY',
      'HCLTECH',
      'WIPRO',
      'TECHM',
      'LTM',
      'PERSISTENT',
      'COFORGE',
      'MPHASIS',
      'TATAELXSI',
      'KPITTECH',
      'OFSS',
      'SAGILITY',
    ],
  }),
  defineSector({
    id: 'pharma',
    name: 'PHARMA',
    fullName: 'Pharmaceuticals & Formulations',
    indexSymbol: 'NIFTY_PHARMA',
    stockSymbols: [
      'SUNPHARMA',
      'DRREDDY',
      'CIPLA',
      'DIVISLAB',
      'LUPIN',
      'TORNTPHARM',
      'MANKIND',
      'ZYDUSLIFE',
      'AUROPHARMA',
      'ALKEM',
      'GLENMARK',
      'LAURUSLABS',
    ],
  }),
  defineSector({
    id: 'healthcare',
    name: 'HEALTHCARE',
    fullName: 'Healthcare Services & Hospitals',
    indexSymbol: 'NIFTY_HEALTHCARE',
    stockSymbols: ['BIOCON', 'APOLLOHOSP', 'MAXHEALTH', 'FORTIS'],
  }),
  defineSector({
    id: 'metal',
    name: 'METAL',
    fullName: 'Metals, Mining & Steel',
    indexSymbol: 'NIFTY_METAL',
    stockSymbols: [
      'TATASTEEL',
      'JSWSTEEL',
      'HINDALCO',
      'JINDALSTEL',
      'VEDL',
      'NMDC',
      'COALINDIA',
      'SAIL',
      'NATIONALUM',
      'HINDZINC',
    ],
  }),
  defineSector({
    id: 'fmcg',
    name: 'FMCG',
    fullName: 'Fast Moving Consumer Goods & Beverages',
    indexSymbol: 'NIFTY_FMCG',
    stockSymbols: [
      'ITC',
      'HINDUNILVR',
      'NESTLEIND',
      'BRITANNIA',
      'TATACONSUM',
      'DABUR',
      'MARICO',
      'GODREJCP',
      'COLPAL',
      'UNITDSPR',
      'VBL',
      'RADICO',
      'PATANJALI',
      'GODFRYPHLP',
    ],
  }),
  defineSector({
    id: 'oil_gas',
    name: 'OIL & GAS',
    fullName: 'Oil, Gas & Petroleum Products',
    indexSymbol: 'NIFTY_OIL_GAS',
    stockSymbols: [
      'RELIANCE',
      'ONGC',
      'IOC',
      'BPCL',
      'HINDPETRO',
      'GAIL',
      'OIL',
      'PETRONET',
    ],
  }),
  defineSector({
    id: 'energy',
    name: 'ENERGY',
    fullName: 'Power Generation, Transmission & Renewables',
    indexSymbol: 'NIFTY_ENERGY',
    stockSymbols: [
      'NTPC',
      'POWERGRID',
      'TATAPOWER',
      'ADANIPOWER',
      'ADANIENSOL',
      'ADANIGREEN',
      'JSWENERGY',
      'NHPC',
      'SUZLON',
      'INOXWIND',
      'PREMIERENE',
      'WAAREEENER',
    ],
  }),
  defineSector({
    id: 'financial_services',
    name: 'FINANCIAL SERVICES',
    fullName: 'Financial Services, NBFCs & Capital Markets',
    indexSymbol: 'NIFTY_FIN_SERVICE',
    stockSymbols: [
      'BAJFINANCE',
      'BAJAJFINSV',
      'BAJAJHLDNG',
      'CHOLAFIN',
      'SHRIRAMFIN',
      'MUTHOOTFIN',
      'MANAPPURAM',
      'LTF',
      'ABCAPITAL',
      'PNBHOUSING',
      'LICHSGFIN',
      'PFC',
      'RECLTD',
      'IREDA',
      'IRFC',
      'JIOFIN',
      'LICI',
      'HDFCLIFE',
      'SBILIFE',
      'ICICIPRULI',
      'ICICIGI',
      'SBICARD',
      'MFSL',
      'HDFCAMC',
      'NAM-INDIA',
      '360ONE',
      'ANANDRATHI',
      'ANGELONE',
      'MOTILALOFS',
      'BSE',
      'MCX',
      'CAMS',
      'CDSL',
      'KFINTECH',
      'IEX',
    ],
  }),
  defineSector({
    id: 'realty',
    name: 'REALTY',
    fullName: 'Real Estate Developers',
    indexSymbol: 'NIFTY_REALTY',
    stockSymbols: [
      'DLF',
      'GODREJPROP',
      'OBEROIRLTY',
      'LODHA',
      'PRESTIGE',
      'PHOENIXLTD',
    ],
  }),
  defineSector({
    id: 'consumer_durables',
    name: 'CONSUMER DURABLES',
    fullName: 'Consumer Durables & Retail',
    indexSymbol: 'NIFTY_CONSR_DURBL',
    stockSymbols: [
      'TITAN',
      'TRENT',
      'DMART',
      'PAGEIND',
      'KALYANKJIL',
      'VMM',
      'VOLTAS',
      'BLUESTARCO',
      'DIXON',
      'AMBER',
      'CROMPTON',
      'PGEL',
      'JUBLFOOD',
      'ASIANPAINT',
    ],
  }),
  defineSector({
    id: 'consumption',
    name: 'CONSUMPTION',
    fullName: 'Consumer Staples & Hospitality',
    indexSymbol: 'NIFTY_CONSUMPTION',
    stockSymbols: ['INDHOTEL'],
  }),
  defineSector({
    id: 'defence',
    name: 'DEFENCE',
    fullName: 'Defence Equipment & Shipbuilders',
    indexSymbol: 'NIFTY_DEFENCE',
    stockSymbols: ['BDL', 'COCHINSHIP', 'MAZDOCK', 'DATAPATTNS'],
  }),
  defineSector({
    id: 'new_age_internet',
    name: 'NEW-AGE INTERNET',
    fullName: 'New-Age Internet, Consumer Tech & Fintech',
    stockSymbols: [
      'ETERNAL',
      'SWIGGY',
      'NAUKRI',
      'PAYTM',
      'POLICYBZR',
      'NYKAA',
    ],
  }),
  defineSector({
    id: 'transport_logistics',
    name: 'TRANSPORT & LOGISTICS',
    fullName: 'Ports, Airports, Aviation & Logistics',
    stockSymbols: ['ADANIPORTS', 'GMRAIRPORT', 'DELHIVERY', 'INDIGO'],
  }),
  defineSector({
    id: 'pse',
    name: 'PSE',
    fullName: 'Public Sector Enterprises & Railways',
    indexSymbol: 'NIFTY_PSE',
    stockSymbols: ['CONCOR', 'RVNL', 'NBCC'],
  }),
  defineSector({
    id: 'manufacturing',
    name: 'MANUFACTURING',
    fullName: 'Industrial Manufacturing & Capital Goods',
    indexSymbol: 'NIFTY_INDIA_MFG',
    stockSymbols: [
      'LT',
      'SIEMENS',
      'ABB',
      'BHEL',
      'HAL',
      'BEL',
      'CUMMINSIND',
      'CGPOWER',
      'KAYNES',
      'KEI',
      'POLYCAB',
      'HAVELLS',
      'POWERINDIA',
      'GVT&D',
      'ENRIN',
      'SYRMA',
    ],
  }),
  defineSector({
    id: 'commodities',
    name: 'COMMODITIES',
    fullName: 'Chemicals & Commodities',
    indexSymbol: 'NIFTY_COMMODITIES',
    stockSymbols: [
      'PIDILITIND',
      'SRF',
      'PIIND',
      'UPL',
      'SOLARINDS',
      'COROMANDEL',
      'NAVINFLUOR',
    ],
  }),
  defineSector({
    id: 'infra',
    name: 'INFRASTRUCTURE',
    fullName: 'Infrastructure, Cement & Construction',
    indexSymbol: 'NIFTY_INFRA',
    stockSymbols: [
      'ULTRACEMCO',
      'AMBUJACEM',
      'SHREECEM',
      'DALBHARAT',
      'ASTRAL',
      'SUPREMEIND',
      'APLAPOLLO',
    ],
  }),
  defineSector({
    id: 'services',
    name: 'SERVICES',
    fullName: 'Telecommunication, Media & Platform Services',
    indexSymbol: 'NIFTY_SERVICES',
    secondaryIndexSymbols: ['NIFTY_MEDIA'],
    stockSymbols: ['BHARTIARTL', 'IDEA', 'INDUSTOWER'],
  }),
  defineSector({
    id: 'finsrv_25_50',
    name: 'FIN SRV 25/50',
    fullName: 'Diversified Financial Services 25/50',
    indexSymbol: 'NIFTY_FINSRV_25_50',
    stockSymbols: ['ADANIENT', 'GRASIM'],
  }),
]);

export const STOCK_SECTOR_ALIASES: Readonly<Record<string, string>> =
  Object.freeze({
    TATAMOTORS: 'TMPV',
    ZOMATO: 'ETERNAL',
    LTIM: 'LTM',
    'MCDOWELL-N': 'UNITDSPR',
    MOTHERSUMI: 'MOTHERSON',
  });

function normalizeStockKey(symbol: string): string {
  const clean = (symbol || '')
    .trim()
    .toUpperCase()
    .replace(/^(NSE|BSE):/, '')
    .replace(/^NSE_EQ[|:]/, '')
    .replace(/\.(NS|BO)$/, '')
    .replace(/-(EQ|BE|BL|SM)$/, '')
    .trim();
  return STOCK_SECTOR_ALIASES[clean] ?? clean;
}

/**
 * 2. O(1) PRECOMPUTED LOOKUP INDEXES
 */
export const SECTOR_BY_ID: ReadonlyMap<string, MasterSector> = new Map(
  MASTER_SECTORS.map((s) => [s.id, s])
);

export const SECTOR_BY_NAME: ReadonlyMap<string, MasterSector> = new Map(
  MASTER_SECTORS.map((s) => [s.name.toUpperCase(), s])
);

export const SECTOR_BY_INDEX_SYMBOL: ReadonlyMap<string, MasterSector> = (() => {
  const map = new Map<string, MasterSector>();
  for (let i = 0; i < MASTER_SECTORS.length; i++) {
    const sector = MASTER_SECTORS[i];
    if (sector.indexSymbol) {
      map.set(sector.indexSymbol.toUpperCase(), sector);
    }
    if (sector.secondaryIndexSymbols) {
      for (let j = 0; j < sector.secondaryIndexSymbols.length; j++) {
        const secIdx = sector.secondaryIndexSymbols[j].toUpperCase();
        if (!map.has(secIdx)) {
          map.set(secIdx, sector);
        }
      }
    }
  }
  return map;
})();

const STOCK_TO_SECTOR_MAP: ReadonlyMap<string, MasterSector> = (() => {
  const map = new Map<string, MasterSector>();
  for (let i = 0; i < MASTER_SECTORS.length; i++) {
    const sector = MASTER_SECTORS[i];
    for (let j = 0; j < sector.stockSymbols.length; j++) {
      const sym = sector.stockSymbols[j].toUpperCase();
      if (!map.has(sym)) {
        map.set(sym, sector);
      }
    }
  }
  return map;
})();

const EMPTY_PEERS: readonly string[] = Object.freeze([]);

const PEER_SYMBOLS_BY_STOCK: ReadonlyMap<string, readonly string[]> = (() => {
  const map = new Map<string, readonly string[]>();
  for (let i = 0; i < MASTER_SECTORS.length; i++) {
    const sector = MASTER_SECTORS[i];
    const allSyms = sector.stockSymbols;
    for (let j = 0; j < allSyms.length; j++) {
      const target = allSyms[j].toUpperCase();
      if (!map.has(target)) {
        const peers = Object.freeze(
          allSyms.filter((s) => s.toUpperCase() !== target)
        );
        map.set(target, peers);
      }
    }
  }
  return map;
})();

/**
 * 3. CATALOGUE THEME ALIAS MAP (Hyphenated theme keys -> Canonical Sector ID)
 */
export const CATALOGUE_THEME_TO_SECTOR_ID: Readonly<Record<string, string>> =
  Object.freeze({
    'banks-private': 'pvt_bank',
    'banks-psu': 'psu_bank',
    'nbfc-lending': 'financial_services',
    insurance: 'financial_services',
    'capital-markets': 'financial_services',
    'it-services': 'it',
    'auto-oem': 'auto',
    'auto-ancillary': 'auto',
    'pharma-healthcare': 'pharma',
    'metals-mining': 'metal',
    'oil-gas': 'oil_gas',
    'power-utilities': 'energy',
    'fmcg-consumer': 'fmcg',
    'cement-building': 'infra',
    'capital-goods-infra': 'manufacturing',
    'defence-railways': 'defence',
    realty: 'realty',
    'new-age-internet': 'new_age_internet',
    'telecom-media': 'services',
    media: 'services',
    'chemicals-agri': 'commodities',
    'retail-consumer-durables': 'consumer_durables',
    'transport-logistics': 'transport_logistics',
    diversified: 'finsrv_25_50',
  });

/**
 * 4. O(1) SECTOR & PEER HELPERS
 */
export function resolveCanonicalSectorId(
  sectorOrThemeId: string
): string | undefined {
  if (!sectorOrThemeId) return undefined;
  const trimmed = sectorOrThemeId.trim().toLowerCase();
  if (SECTOR_BY_ID.has(trimmed)) return trimmed;
  const mapped = CATALOGUE_THEME_TO_SECTOR_ID[trimmed];
  if (mapped && SECTOR_BY_ID.has(mapped)) return mapped;
  return undefined;
}

export function getSectorById(sectorId: string): MasterSector | undefined {
  const canonical = resolveCanonicalSectorId(sectorId);
  return canonical ? SECTOR_BY_ID.get(canonical) : undefined;
}

export function getSectorByName(name: string): MasterSector | undefined {
  if (!name) return undefined;
  return SECTOR_BY_NAME.get(name.trim().toUpperCase());
}

export function getSectorByIndexSymbol(
  indexSymbol: string
): MasterSector | undefined {
  if (!indexSymbol) return undefined;
  return SECTOR_BY_INDEX_SYMBOL.get(indexSymbol.trim().toUpperCase());
}

export function getSectorForStock(symbol: string): MasterSector | undefined {
  if (!symbol) return undefined;
  return STOCK_TO_SECTOR_MAP.get(normalizeStockKey(symbol));
}

export function getSectorNameForStock(symbol: string): string | undefined {
  return getSectorForStock(symbol)?.name;
}

export function getSectorIdForStock(symbol: string): string | undefined {
  return getSectorForStock(symbol)?.id;
}

export function getSectorIndexSymbol(sectorId: string): string | undefined {
  return getSectorById(sectorId)?.indexSymbol;
}

export function getSectorStockSymbols(sectorId: string): readonly string[] {
  return getSectorById(sectorId)?.stockSymbols ?? EMPTY_PEERS;
}

/**
 * O(1) zero-allocation peer lookup: returns peer stock symbols in the same
 * canonical sector (excluding the target symbol).
 */
export function getPeerSymbols(symbol: string): readonly string[] {
  if (!symbol) return EMPTY_PEERS;
  return PEER_SYMBOLS_BY_STOCK.get(normalizeStockKey(symbol)) ?? EMPTY_PEERS;
}