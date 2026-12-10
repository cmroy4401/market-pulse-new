// src/DATA_HUB/MASTER_SECTORS.ts
import type { MasterSector } from './MARKET_TYPES';

/**
 * 1. OFFICIAL MASTER SECTORS DEFINITION (Single Source of Truth)
 * Exact 22 NSE Sector Classifications linking official Sectoral Indices to F&O Stocks.
 */
export const MASTER_SECTORS: readonly MasterSector[] = [
  {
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
    ],
  },
  {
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
  },
  {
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
  },
  {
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
  },
  {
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
  },
  {
    id: 'healthcare',
    name: 'HEALTHCARE',
    fullName: 'Healthcare Services & Hospitals',
    indexSymbol: 'NIFTY_HEALTHCARE',
    stockSymbols: [
      'BIOCON',
      'APOLLOHOSP',
      'MAXHEALTH',
      'FORTIS',
    ],
  },
  {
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
  },
  {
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
  },
  {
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
  },
  {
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
  },
  {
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
  },
  {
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
  },
  {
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
  },
  {
    id: 'consumption',
    name: 'CONSUMPTION',
    fullName: 'Consumer Staples & Hospitality',
    indexSymbol: 'NIFTY_CONSUMPTION',
    stockSymbols: [
      'INDHOTEL',
    ],
  },
  {
    id: 'defence',
    name: 'DEFENCE',
    fullName: 'Defence Equipment & Shipbuilders',
    indexSymbol: 'NIFTY_DEFENCE',
    stockSymbols: [
      'BDL',
      'COCHINSHIP',
      'MAZDOCK',
    ],
  },
  {
    id: 'new_age_internet',
    name: 'NEW-AGE INTERNET',
    fullName: 'New-Age Internet, Consumer Tech & Fintech',
    indexSymbol: undefined,
    stockSymbols: [
      'ETERNAL',
      'SWIGGY',
      'NAUKRI',
      'PAYTM',
      'POLICYBZR',
      'NYKAA',
    ],
  },
  {
    id: 'transport_logistics',
    name: 'TRANSPORT & LOGISTICS',
    fullName: 'Ports, Airports, Aviation & Logistics',
    indexSymbol: undefined,
    stockSymbols: [
      'ADANIPORTS',
      'GMRAIRPORT',
      'DELHIVERY',
      'INDIGO',
    ],
  },
  {
    id: 'pse',
    name: 'PSE',
    fullName: 'Public Sector Enterprises & Railways',
    indexSymbol: 'NIFTY_PSE',
    stockSymbols: [
      'CONCOR',
      'RVNL',
      'NBCC',
    ],
  },
  {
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
    ],
  },
  {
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
    ],
  },
  {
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
  },
  {
    id: 'services',
    name: 'SERVICES',
    fullName: 'Telecommunication & Platform Services',
    indexSymbol: 'NIFTY_SERVICES',
    stockSymbols: [
      'BHARTIARTL',
      'IDEA',
      'INDUSTOWER',
    ],
  },
  {
    id: 'finsrv_25_50',
    name: 'FIN SRV 25/50',
    fullName: 'Diversified Financial Services 25/50',
    indexSymbol: 'NIFTY_FINSRV_25_50',
    stockSymbols: [
      'ADANIENT',
      'GRASIM',
    ],
  },
] as const;

/**
 * 2. O(1) FAST LOOKUP MAPS
 */
export const SECTOR_BY_ID: ReadonlyMap<string, MasterSector> = new Map(
  MASTER_SECTORS.map((s) => [s.id, s])
);

export const SECTOR_BY_INDEX_SYMBOL: ReadonlyMap<string, MasterSector> = new Map(
  MASTER_SECTORS.filter((s) => Boolean(s.indexSymbol)).map((s) => [s.indexSymbol!, s])
);

/**
 * Reverse mapping: Stock Symbol -> Sector (Computed once at startup in O(N))
 */
const STOCK_TO_SECTOR_MAP: ReadonlyMap<string, MasterSector> = (() => {
  const map = new Map<string, MasterSector>();
  for (const sector of MASTER_SECTORS) {
    for (const sym of sector.stockSymbols) {
      map.set(sym.toUpperCase(), sector);
    }
  }
  return map;
})();

/**
 * 3. PUBLIC/UNDERLYINGS.JSON CATALOGUE COMPATIBILITY MAP
 * Maps older hyphenated theme tags to our standard canonical sector IDs.
 */
export const CATALOGUE_THEME_TO_SECTOR_ID: Readonly<Record<string, string>> = {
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
  'chemicals-agri': 'commodities',
  'retail-consumer-durables': 'consumer_durables',
  'transport-logistics': 'transport_logistics',
  diversified: 'finsrv_25_50',
};

/**
 * 4. HELPER FUNCTIONS
 */
export function getSectorById(sectorId: string): MasterSector | undefined {
  if (!sectorId) return undefined;
  const canonical = CATALOGUE_THEME_TO_SECTOR_ID[sectorId] || sectorId;
  return SECTOR_BY_ID.get(canonical);
}

export function getSectorForStock(symbol: string): MasterSector | undefined {
  if (!symbol) return undefined;
  return STOCK_TO_SECTOR_MAP.get(symbol.toUpperCase().trim());
}

export function getSectorNameForStock(symbol: string): string {
  const sec = getSectorForStock(symbol);
  return sec ? sec.name : 'F&O STOCK';
}

export function getSectorIdForStock(symbol: string): string {
  const sec = getSectorForStock(symbol);
  return sec ? sec.id : 'manufacturing';
}

export function getSectorIndexSymbol(sectorId: string): string | undefined {
  return getSectorById(sectorId)?.indexSymbol;
}