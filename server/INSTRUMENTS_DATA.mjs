// server/INSTRUMENTS_DATA.mjs
/**
 * ============================================================================
 * FILE: server/INSTRUMENTS_DATA.mjs — STEP 00 (FILE 02/18)
 * MASTER SPOT CATALOGUE, O(1) SYMBOLOGY ENGINE & DAILY 06:00/08:00 IST F&O SYNC
 * ============================================================================
 *
 * Single Responsibility:
 *   Maintain the canonical spot-only instrument registry (6 Core Benchmark
 *   Indices, 22 NSE Sectoral Indices, and active NSE F&O equity underlyings),
 *   map verified primary sectors and reverse-indexed search aliases, expose
 *   O(1) symbol/key/ISIN resolvers, persist validated snapshots to disk, and
 *   auto-sync daily F&O additions/exclusions + live exchange lot sizes from
 *   official Upstox master archives at 06:00 AM IST (primary) and 08:00 AM
 *   IST (re-scan) + boot catch-up using non-blocking async gzip decompression.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (INSTRUMENTS_URLS, CACHE_DIR, IST helpers)
 *              Official Upstox NSE.json.gz instrument master (public, no token needed)
 *   - Exports: TRACKED_INDICES, TRACKED_SECTOR_INDICES, TRACKED_STOCKS,
 *              ALL_INSTRUMENTS, FNO_SYNC_SCHEDULE, STOCK_SECTOR_MAP,
 *              SECTOR_INDEX_BY_SECTOR, resolveStockSector,
 *              getInstrumentAliases, isSpotInstrumentKey, extractIsin,
 *              resolveInstrumentSymbol, getInstrument, hasInstrument,
 *              resolveInstrumentKey, isIndexSymbol, isCoreIndexSymbol,
 *              isSectorIndexSymbol, isStockSymbol, getTrackedSpotKeys,
 *              getCatalogueSnapshot, searchInstruments,
 *              getInstrumentCatalogueStatus, subscribeCatalogue,
 *              replaceStockUniverse, loadUniverseSnapshotFromDisk,
 *              saveUniverseSnapshotToDisk, syncFnoUniverseFromUpstox,
 *              startDailyFnoUniverseScheduler
 *   - State:   Atomic swapped O(1) Maps (BY_SYMBOL, BY_KEY, BY_ISIN), category
 *              Sets, catalogue revision metadata, subscriber Set, and in-flight
 *              sync deduplication promise.
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs
 *   - Used by: server/ENGINE/MARKET_FILE.mjs, server/ENGINE/FLOW_ENGINE.mjs,
 *              server/PROVIDERS/UPSTOX.mjs, server/ROUTES/QUOTES.mjs,
 *              server/ROUTES/INSTRUMENTS.mjs, server/ROUTES/CANDLES.mjs,
 *              server/INDEX.mjs
 * ============================================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { CONFIG, getIstDateKey, getIstMinutesOfDay } from './CONFIG.mjs';
import { fetchBoundedBuffer } from './UTILS/HTTP_CLIENT.mjs';

const gunzipAsync = promisify(gunzip);
const MASTER_MAX_GZIP_BYTES = 24 * 1024 * 1024;

const SPOT_KEY_RE = /^(NSE_EQ|BSE_EQ|NSE_INDEX|BSE_INDEX)\|[^|/]+$/i;
const NSE_EQUITY_KEY_RE = /^NSE_EQ\|([A-Z0-9]+)$/;
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9&._-]*$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UNIVERSE_SNAPSHOT_FILENAME = 'fno_universe.json';

/**
 * Daily automated F&O universe refresh schedule (IST) and sanity guardrails.
 */
export const FNO_SYNC_SCHEDULE = Object.freeze({
  PRIMARY_HOUR_IST: 6,
  PRIMARY_MINUTE_IST: 0,
  PRIMARY_MINUTES_OF_DAY: 360,
  RESCAN_HOUR_IST: 8,
  RESCAN_MINUTE_IST: 0,
  RESCAN_MINUTES_OF_DAY: 480,
  POLL_INTERVAL_MS: 60_000,
  MIN_VALID_STOCKS: 150,
  MAX_VALID_STOCKS: 500,
});

/**
 * @typedef {Object} InstrumentRecord
 * @property {string} symbol
 * @property {string} name
 * @property {string} instrumentKey
 * @property {boolean} isIndex
 * @property {'core-index' | 'sector-index' | 'stock'} category
 * @property {string} [sector]
 * @property {number} [lotSize]
 * @property {readonly string[]} [aliases]
 */

/**
 * @typedef {Object} CatalogueMeta
 * @property {string} source
 * @property {string} sourceDate
 * @property {number | null} updatedAt
 * @property {number | null} lastVerifiedAt
 * @property {string | null} lastVerifiedDate
 * @property {string | null} lastSyncPass
 * @property {string | null} lastSyncError
 * @property {number} revision
 */

/**
 * Primary NSE benchmark sector index linked to each canonical stock sector.
 *
 * @type {Readonly<Record<string, string>>}
 */
export const SECTOR_INDEX_BY_SECTOR = Object.freeze({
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

/**
 * Canonical verified primary sector registry for tracked NSE F&O stocks.
 * Used for bootstrap tagging and automatic backfill across disk restores &
 * daily Upstox master syncs. Unknown future additions stay untagged rather
 * than guessed.
 *
 * @type {Readonly<Record<string, string>>}
 */
export const STOCK_SECTOR_MAP = Object.freeze({
  '360ONE': 'Financial Services',
  ABB: 'Infra & Capital Goods',
  ABCAPITAL: 'Financial Services',
  ACUTAAS: 'Chemicals',
  ADANIENSOL: 'Energy & Power',
  ADANIENT: 'Metals & Mining',
  ADANIGREEN: 'Energy & Power',
  ADANIPORTS: 'Infra & Capital Goods',
  ADANIPOWER: 'Energy & Power',
  ALKEM: 'Pharma',
  AMBER: 'Consumer Durables',
  AMBUJACEM: 'Cement & Construction',
  ANANDRATHI: 'Financial Services',
  ANGELONE: 'Financial Services',
  APARINDS: 'Infra & Capital Goods',
  APLAPOLLO: 'Metals & Mining',
  APOLLOHOSP: 'Healthcare',
  ASHOKLEY: 'Auto',
  ASIANPAINT: 'Consumer Durables',
  ASTRAL: 'Infra & Capital Goods',
  ATHERENERG: 'Auto',
  AUBANK: 'Private Bank',
  AUROPHARMA: 'Pharma',
  AXISBANK: 'Private Bank',
  'BAJAJ-AUTO': 'Auto',
  BAJAJFINSV: 'Financial Services',
  BAJFINANCE: 'Financial Services',
  BANDHANBNK: 'Private Bank',
  BANKBARODA: 'PSU Bank',
  BANKINDIA: 'PSU Bank',
  BDL: 'Defence',
  BEL: 'Defence',
  BHARATFORG: 'Auto',
  BHARTIARTL: 'Telecom',
  BHEL: 'Infra & Capital Goods',
  BIOCON: 'Pharma',
  BLUESTARCO: 'Consumer Durables',
  BOSCHLTD: 'Auto',
  BPCL: 'Oil & Gas',
  BRITANNIA: 'FMCG',
  BSE: 'Financial Services',
  CAMS: 'Financial Services',
  CANBK: 'PSU Bank',
  CDSL: 'Financial Services',
  CGPOWER: 'Infra & Capital Goods',
  CHOLAFIN: 'Financial Services',
  CIPLA: 'Pharma',
  COALINDIA: 'Metals & Mining',
  COCHINSHIP: 'Defence',
  COFORGE: 'IT',
  COLPAL: 'FMCG',
  CONCOR: 'Services & Logistics',
  COROMANDEL: 'Chemicals',
  CROMPTON: 'Consumer Durables',
  CUB: 'Private Bank',
  CUMMINSIND: 'Infra & Capital Goods',
  DABUR: 'FMCG',
  DATAPATTNS: 'Defence',
  DELHIVERY: 'Services & Logistics',
  DIVISLAB: 'Pharma',
  DIXON: 'Consumer Durables',
  DLF: 'Realty',
  DMART: 'Consumer Tech & Retail',
  DRREDDY: 'Pharma',
  EICHERMOT: 'Auto',
  ENRIN: 'Infra & Capital Goods',
  ETERNAL: 'Consumer Tech & Retail',
  FEDERALBNK: 'Private Bank',
  FORCEMOT: 'Auto',
  FORTIS: 'Healthcare',
  GAIL: 'Oil & Gas',
  GLENMARK: 'Pharma',
  GMRAIRPORT: 'Infra & Capital Goods',
  GODFRYPHLP: 'FMCG',
  GODREJCP: 'FMCG',
  GODREJPROP: 'Realty',
  GRASIM: 'Cement & Construction',
  'GVT&D': 'Infra & Capital Goods',
  HAL: 'Defence',
  HAVELLS: 'Consumer Durables',
  HCLTECH: 'IT',
  HDFCAMC: 'Financial Services',
  HDFCBANK: 'Private Bank',
  HDFCLIFE: 'Financial Services',
  HEROMOTOCO: 'Auto',
  HINDALCO: 'Metals & Mining',
  HINDPETRO: 'Oil & Gas',
  HINDUNILVR: 'FMCG',
  HINDZINC: 'Metals & Mining',
  HYUNDAI: 'Auto',
  ICICIBANK: 'Private Bank',
  ICICIGI: 'Financial Services',
  ICICILIFE: 'Financial Services',
  IDEA: 'Telecom',
  IDFCFIRSTB: 'Private Bank',
  INDHOTEL: 'Services & Logistics',
  INDIANB: 'PSU Bank',
  INDIGO: 'Services & Logistics',
  INDUSINDBK: 'Private Bank',
  INDUSTOWER: 'Telecom',
  INFY: 'IT',
  INOXWIND: 'Energy & Power',
  IOC: 'Oil & Gas',
  IRFC: 'Financial Services',
  ITC: 'FMCG',
  JINDALSTEL: 'Metals & Mining',
  JIOFIN: 'Financial Services',
  JSWENERGY: 'Energy & Power',
  JSWSTEEL: 'Metals & Mining',
  JUBLFOOD: 'Consumer Tech & Retail',
  KALYANKJIL: 'Consumer Durables',
  KARURVYSYA: 'Private Bank',
  KAYNES: 'Infra & Capital Goods',
  KEI: 'Infra & Capital Goods',
  KFINTECH: 'Financial Services',
  KOTAKBANK: 'Private Bank',
  KPITTECH: 'IT',
  LAURUSLABS: 'Pharma',
  LICHSGFIN: 'Financial Services',
  LICI: 'Financial Services',
  LODHA: 'Realty',
  LT: 'Infra & Capital Goods',
  LTF: 'Financial Services',
  LTM: 'IT',
  LUPIN: 'Pharma',
  'M&M': 'Auto',
  MAHABANK: 'PSU Bank',
  MANAPPURAM: 'Financial Services',
  MANKIND: 'Pharma',
  MARICO: 'FMCG',
  MARUTI: 'Auto',
  MAXHEALTH: 'Healthcare',
  MAZDOCK: 'Defence',
  MCX: 'Financial Services',
  MFSL: 'Financial Services',
  MOTHERSON: 'Auto',
  MOTILALOFS: 'Financial Services',
  MPHASIS: 'IT',
  MUTHOOTFIN: 'Financial Services',
  'NAM-INDIA': 'Financial Services',
  NATIONALUM: 'Metals & Mining',
  NAUKRI: 'Consumer Tech & Retail',
  NAVINFLUOR: 'Chemicals',
  NBCC: 'Infra & Capital Goods',
  NESTLEIND: 'FMCG',
  NHPC: 'Energy & Power',
  NMDC: 'Metals & Mining',
  NTPC: 'Energy & Power',
  NYKAA: 'Consumer Tech & Retail',
  OBEROIRLTY: 'Realty',
  OFSS: 'IT',
  OIL: 'Oil & Gas',
  ONGC: 'Oil & Gas',
  PAGEIND: 'Consumer Tech & Retail',
  PATANJALI: 'FMCG',
  PAYTM: 'Financial Services',
  PERSISTENT: 'IT',
  PETRONET: 'Oil & Gas',
  PFC: 'Financial Services',
  PGEL: 'Consumer Durables',
  PHOENIXLTD: 'Realty',
  PIDILITIND: 'Chemicals',
  PIIND: 'Chemicals',
  PNB: 'PSU Bank',
  PNBHOUSING: 'Financial Services',
  POLICYBZR: 'Financial Services',
  POLYCAB: 'Infra & Capital Goods',
  POWERGRID: 'Energy & Power',
  POWERINDIA: 'Infra & Capital Goods',
  PREMIERENE: 'Energy & Power',
  PRESTIGE: 'Realty',
  RADICO: 'FMCG',
  RBLBANK: 'Private Bank',
  RECLTD: 'Financial Services',
  RELIANCE: 'Oil & Gas',
  RVNL: 'Infra & Capital Goods',
  SAGILITY: 'IT',
  SAIL: 'Metals & Mining',
  SBICARD: 'Financial Services',
  SBILIFE: 'Financial Services',
  SBIN: 'PSU Bank',
  SHREECEM: 'Cement & Construction',
  SHRIRAMFIN: 'Financial Services',
  SIEMENS: 'Infra & Capital Goods',
  SOLARINDS: 'Defence',
  SONACOMS: 'Auto',
  SRF: 'Chemicals',
  SUNPHARMA: 'Pharma',
  SUPREMEIND: 'Infra & Capital Goods',
  SUZLON: 'Energy & Power',
  SWIGGY: 'Consumer Tech & Retail',
  SYRMA: 'Infra & Capital Goods',
  TATACONSUM: 'FMCG',
  TATAELXSI: 'IT',
  TATAPOWER: 'Energy & Power',
  TATASTEEL: 'Metals & Mining',
  TCS: 'IT',
  TECHM: 'IT',
  TIINDIA: 'Auto',
  TITAN: 'Consumer Durables',
  TMPV: 'Auto',
  TORNTPHARM: 'Pharma',
  TRENT: 'Consumer Tech & Retail',
  TVSMOTOR: 'Auto',
  UJJIVANSFB: 'Private Bank',
  ULTRACEMCO: 'Cement & Construction',
  UNIONBANK: 'PSU Bank',
  UNITDSPR: 'FMCG',
  UNOMINDA: 'Auto',
  UPL: 'Chemicals',
  VBL: 'FMCG',
  VEDL: 'Metals & Mining',
  VMM: 'Consumer Tech & Retail',
  VOLTAS: 'Consumer Durables',
  WAAREEENER: 'Energy & Power',
  WIPRO: 'IT',
  YESBANK: 'Private Bank',
  ZYDUSLIFE: 'Pharma',
});

/** @type {Readonly<Record<string, string>>} */
const ALIAS_MAP = Object.freeze({
  // Core 6 Benchmark Aliases
  'NIFTY 50': 'NIFTY',
  NIFTY50: 'NIFTY',
  NIFTY_50: 'NIFTY',
  'BANK NIFTY': 'BANKNIFTY',
  'NIFTY BANK': 'BANKNIFTY',
  BANK_NIFTY: 'BANKNIFTY',
  'NSE BANK': 'BANKNIFTY',
  'FIN NIFTY': 'FINNIFTY',
  FIN_NIFTY: 'FINNIFTY',
  'NIFTY FIN SERVICE': 'FINNIFTY',
  'NIFTY FINANCIAL SERVICES': 'FINNIFTY',
  'NSE FINANCIAL SERVICES': 'FINNIFTY',
  NIFTY_FIN_SERVICE: 'FINNIFTY',
  NSE_FIN_SERVICE: 'FINNIFTY',
  'MIDCAP NIFTY': 'MIDCPNIFTY',
  MIDCAP_NIFTY: 'MIDCPNIFTY',
  'NIFTY MID SELECT': 'MIDCPNIFTY',
  'BSE SENSEX': 'SENSEX',
  'INDIA VIX': 'INDIAVIX',
  INDIA_VIX: 'INDIAVIX',

  // NSE Sector Display & Underscore Aliases
  'NSE IT': 'NIFTY_IT',
  NSE_IT: 'NIFTY_IT',
  'NSE AUTO': 'NIFTY_AUTO',
  NSE_AUTO: 'NIFTY_AUTO',
  'NSE PHARMA': 'NIFTY_PHARMA',
  NSE_PHARMA: 'NIFTY_PHARMA',
  'NSE PVT BANK': 'NIFTY_PVT_BANK',
  NSE_PVT_BANK: 'NIFTY_PVT_BANK',
  'NSE PSU BANK': 'NIFTY_PSU_BANK',
  NSE_PSU_BANK: 'NIFTY_PSU_BANK',
  'NSE FINSRV 25/50': 'NIFTY_FINSRV_25_50',
  NSE_FINSRV_25_50: 'NIFTY_FINSRV_25_50',
  'NSE FMCG': 'NIFTY_FMCG',
  NSE_FMCG: 'NIFTY_FMCG',
  'NSE METAL': 'NIFTY_METAL',
  NSE_METAL: 'NIFTY_METAL',
  'NSE ENERGY': 'NIFTY_ENERGY',
  NSE_ENERGY: 'NIFTY_ENERGY',
  'NSE OIL & GAS': 'NIFTY_OIL_GAS',
  NSE_OIL_GAS: 'NIFTY_OIL_GAS',
  'NSE REALTY': 'NIFTY_REALTY',
  NSE_REALTY: 'NIFTY_REALTY',
  'NSE MEDIA': 'NIFTY_MEDIA',
  NSE_MEDIA: 'NIFTY_MEDIA',
  'NSE HEALTHCARE': 'NIFTY_HEALTHCARE',
  NSE_HEALTHCARE: 'NIFTY_HEALTHCARE',
  'NSE CONSUMER DURABLES': 'NIFTY_CONSR_DURBL',
  NSE_CONSR_DURBL: 'NIFTY_CONSR_DURBL',
  'NSE CONSUMPTION': 'NIFTY_CONSUMPTION',
  NSE_CONSUMPTION: 'NIFTY_CONSUMPTION',
  'NSE INFRA': 'NIFTY_INFRA',
  NSE_INFRA: 'NIFTY_INFRA',
  'NSE PSE': 'NIFTY_PSE',
  NSE_PSE: 'NIFTY_PSE',
  'NSE INDIA DEFENCE': 'NIFTY_DEFENCE',
  NSE_DEFENCE: 'NIFTY_DEFENCE',
  'NSE SERVICES': 'NIFTY_SERVICES',
  NSE_SERVICES: 'NIFTY_SERVICES',
  'NSE INDIA MFG': 'NIFTY_INDIA_MFG',
  NSE_INDIA_MFG: 'NIFTY_INDIA_MFG',
  'NSE COMMODITIES': 'NIFTY_COMMODITIES',
  NSE_COMMODITIES: 'NIFTY_COMMODITIES',

  // Historical Equity Ticker Renames
  TATAMOTORS: 'TMPV',
  ZOMATO: 'ETERNAL',
  LTIM: 'LTM',
  'MCDOWELL-N': 'UNITDSPR',
  MOTHERSUMI: 'MOTHERSON',
  ICICIPRULI: 'ICICILIFE',
  GMRINFRA: 'GMRAIRPORT',
  ADANITRANS: 'ADANIENSOL',
});

/** @type {ReadonlyMap<string, readonly string[]>} */
const ALIASES_BY_SYMBOL = (() => {
  /** @type {Map<string, string[]>} */
  const grouped = new Map();
  for (const [alias, target] of Object.entries(ALIAS_MAP)) {
    let list = grouped.get(target);
    if (!list) {
      list = [];
      grouped.set(target, list);
    }
    list.push(alias);
  }
  /** @type {Map<string, readonly string[]>} */
  const frozen = new Map();
  for (const [sym, list] of grouped.entries()) {
    list.sort((a, b) => a.localeCompare(b));
    frozen.set(sym, Object.freeze(list));
  }
  return frozen;
})();

const EMPTY_ALIASES = Object.freeze([]);

/**
 * Returns the canonical verified sector for a stock symbol, or null if unknown.
 *
 * @param {unknown} symbol
 * @returns {string | null}
 */
export function resolveStockSector(symbol) {
  if (typeof symbol !== 'string' || !symbol.trim()) {
    return null;
  }
  const upper = symbol.trim().toUpperCase();
  return Object.hasOwn(STOCK_SECTOR_MAP, upper) ? STOCK_SECTOR_MAP[upper] : null;
}

/**
 * Returns the frozen list of search/ticker aliases for a canonical symbol.
 *
 * @param {unknown} symbol
 * @returns {readonly string[]}
 */
export function getInstrumentAliases(symbol) {
  if (typeof symbol !== 'string' || !symbol.trim()) {
    return EMPTY_ALIASES;
  }
  return ALIASES_BY_SYMBOL.get(symbol.trim().toUpperCase()) || EMPTY_ALIASES;
}

/**
 * Creates a frozen, strictly shaped spot instrument descriptor with automatic
 * sector backfill (for stocks) and reverse-indexed search aliases.
 *
 * @param {string} symbol
 * @param {string} name
 * @param {string} instrumentKey
 * @param {boolean} isIndex
 * @param {'core-index' | 'sector-index' | 'stock'} category
 * @param {string} [sector]
 * @param {number} [lotSize]
 * @returns {Readonly<InstrumentRecord>}
 */
function defineInstrument(symbol, name, instrumentKey, isIndex, category, sector, lotSize) {
  /** @type {InstrumentRecord} */
  const item = { symbol, name, instrumentKey, isIndex, category };

  const resolvedSector =
    typeof sector === 'string' && sector.trim()
      ? sector.trim()
      : category === 'stock'
        ? resolveStockSector(symbol)
        : null;
  if (resolvedSector) {
    item.sector = resolvedSector;
  }

  if (typeof lotSize === 'number' && Number.isInteger(lotSize) && lotSize > 0) {
    item.lotSize = lotSize;
  }

  const aliases = ALIASES_BY_SYMBOL.get(symbol);
  if (aliases && aliases.length > 0) {
    item.aliases = aliases;
  }

  return Object.freeze(item);
}

// ============================================================================
// 1. CORE BENCHMARK INDICES (EXACT 6)
// ============================================================================

export const TRACKED_INDICES = Object.freeze([
  defineInstrument('NIFTY', 'Nifty 50', 'NSE_INDEX|Nifty 50', true, 'core-index'),
  defineInstrument('SENSEX', 'Sensex', 'BSE_INDEX|SENSEX', true, 'core-index'),
  defineInstrument('BANKNIFTY', 'Bank Nifty', 'NSE_INDEX|Nifty Bank', true, 'core-index'),
  defineInstrument('MIDCPNIFTY', 'Midcap Nifty', 'NSE_INDEX|NIFTY MID SELECT', true, 'core-index'),
  defineInstrument('FINNIFTY', 'FinNifty', 'NSE_INDEX|Nifty Fin Service', true, 'core-index'),
  defineInstrument('INDIAVIX', 'India VIX', 'NSE_INDEX|India VIX', true, 'core-index'),
]);

// ============================================================================
// 2. OFFICIAL NSE SECTORAL & THEMATIC INDICES (22 — NSE DISPLAY NAMES)
// ============================================================================

export const TRACKED_SECTOR_INDICES = Object.freeze([
  defineInstrument('NIFTY_IT', 'NSE IT', 'NSE_INDEX|Nifty IT', true, 'sector-index', 'IT'),
  defineInstrument('NIFTY_AUTO', 'NSE Auto', 'NSE_INDEX|Nifty Auto', true, 'sector-index', 'Auto'),
  defineInstrument('NIFTY_PHARMA', 'NSE Pharma', 'NSE_INDEX|Nifty Pharma', true, 'sector-index', 'Pharma'),
  defineInstrument('NIFTY_PVT_BANK', 'NSE Pvt Bank', 'NSE_INDEX|Nifty Pvt Bank', true, 'sector-index', 'Private Bank'),
  defineInstrument('NIFTY_PSU_BANK', 'NSE PSU Bank', 'NSE_INDEX|Nifty PSU Bank', true, 'sector-index', 'PSU Bank'),
  defineInstrument('NIFTY_FIN_SERVICE', 'NSE Financial Services', 'NSE_INDEX|Nifty Fin Service', true, 'sector-index', 'Financial Services'),
  defineInstrument('NIFTY_FINSRV_25_50', 'NSE FinSrv 25/50', 'NSE_INDEX|Nifty FinSrv25 50', true, 'sector-index', 'Financial Services'),
  defineInstrument('NIFTY_FMCG', 'NSE FMCG', 'NSE_INDEX|Nifty FMCG', true, 'sector-index', 'FMCG'),
  defineInstrument('NIFTY_METAL', 'NSE Metal', 'NSE_INDEX|Nifty Metal', true, 'sector-index', 'Metals & Mining'),
  defineInstrument('NIFTY_ENERGY', 'NSE Energy', 'NSE_INDEX|Nifty Energy', true, 'sector-index', 'Energy & Power'),
  defineInstrument('NIFTY_OIL_GAS', 'NSE Oil & Gas', 'NSE_INDEX|NIFTY OIL AND GAS', true, 'sector-index', 'Oil & Gas'),
  defineInstrument('NIFTY_REALTY', 'NSE Realty', 'NSE_INDEX|Nifty Realty', true, 'sector-index', 'Realty'),
  defineInstrument('NIFTY_MEDIA', 'NSE Media', 'NSE_INDEX|Nifty Media', true, 'sector-index', 'Media'),
  defineInstrument('NIFTY_HEALTHCARE', 'NSE Healthcare', 'NSE_INDEX|NIFTY HEALTHCARE', true, 'sector-index', 'Healthcare'),
  defineInstrument('NIFTY_CONSR_DURBL', 'NSE Consumer Durables', 'NSE_INDEX|NIFTY CONSR DURBL', true, 'sector-index', 'Consumer Durables'),
  defineInstrument('NIFTY_CONSUMPTION', 'NSE Consumption', 'NSE_INDEX|Nifty Consumption', true, 'sector-index', 'Consumer Tech & Retail'),
  defineInstrument('NIFTY_INFRA', 'NSE Infra', 'NSE_INDEX|Nifty Infra', true, 'sector-index', 'Infra & Capital Goods'),
  defineInstrument('NIFTY_PSE', 'NSE PSE', 'NSE_INDEX|Nifty PSE', true, 'sector-index', 'PSE'),
  defineInstrument('NIFTY_DEFENCE', 'NSE India Defence', 'NSE_INDEX|Nifty Ind Defence', true, 'sector-index', 'Defence'),
  defineInstrument('NIFTY_SERVICES', 'NSE Services', 'NSE_INDEX|Nifty Serv Sector', true, 'sector-index', 'Services & Logistics'),
  defineInstrument('NIFTY_INDIA_MFG', 'NSE India Mfg', 'NSE_INDEX|NIFTY INDIA MFG', true, 'sector-index', 'Manufacturing'),
  defineInstrument('NIFTY_COMMODITIES', 'NSE Commodities', 'NSE_INDEX|Nifty Commodities', true, 'sector-index', 'Commodities'),
]);

// ============================================================================
// 3. VERIFIED F&O BOOTSTRAP SNAPSHOT (218 STOCKS — AUTO-SYNCED DAILY 06:00/08:00 IST)
// ============================================================================

/** @type {readonly Readonly<InstrumentRecord>[]} */
export let TRACKED_STOCKS = Object.freeze([
  defineInstrument('360ONE', '360 ONE WAM LIMITED', 'NSE_EQ|INE466L01038', false, 'stock'),
  defineInstrument('ABB', 'ABB INDIA LIMITED', 'NSE_EQ|INE117A01022', false, 'stock'),
  defineInstrument('ABCAPITAL', 'ADITYA BIRLA CAPITAL LTD.', 'NSE_EQ|INE674K01013', false, 'stock'),
  defineInstrument('ACUTAAS', 'ACUTAAS CHEMICALS LIMITED', 'NSE_EQ|INE00FF01025', false, 'stock'),
  defineInstrument('ADANIENSOL', 'ADANI ENERGY SOLUTION LTD', 'NSE_EQ|INE931S01010', false, 'stock'),
  defineInstrument('ADANIENT', 'ADANI ENTERPRISES LIMITED', 'NSE_EQ|INE423A01024', false, 'stock'),
  defineInstrument('ADANIGREEN', 'ADANI GREEN ENERGY LTD', 'NSE_EQ|INE364U01010', false, 'stock'),
  defineInstrument('ADANIPORTS', 'ADANI PORT & SEZ LTD', 'NSE_EQ|INE742F01042', false, 'stock'),
  defineInstrument('ADANIPOWER', 'ADANI POWER LTD', 'NSE_EQ|INE814H01029', false, 'stock'),
  defineInstrument('ALKEM', 'ALKEM LABORATORIES LTD.', 'NSE_EQ|INE540L01014', false, 'stock'),
  defineInstrument('AMBER', 'AMBER ENTERPRISES (I) LTD', 'NSE_EQ|INE371P01015', false, 'stock'),
  defineInstrument('AMBUJACEM', 'AMBUJA CEMENTS LTD', 'NSE_EQ|INE079A01024', false, 'stock'),
  defineInstrument('ANANDRATHI', 'ANAND RATHI WEALTH LTD', 'NSE_EQ|INE463V01026', false, 'stock'),
  defineInstrument('ANGELONE', 'ANGEL ONE LIMITED', 'NSE_EQ|INE732I01021', false, 'stock'),
  defineInstrument('APARINDS', 'APAR INDUSTRIES LTD.', 'NSE_EQ|INE372A01015', false, 'stock'),
  defineInstrument('APLAPOLLO', 'APL APOLLO TUBES LTD', 'NSE_EQ|INE702C01027', false, 'stock'),
  defineInstrument('APOLLOHOSP', 'APOLLO HOSPITALS ENTER. L', 'NSE_EQ|INE437A01024', false, 'stock'),
  defineInstrument('ASHOKLEY', 'ASHOK LEYLAND LTD', 'NSE_EQ|INE208A01029', false, 'stock'),
  defineInstrument('ASIANPAINT', 'ASIAN PAINTS LIMITED', 'NSE_EQ|INE021A01026', false, 'stock'),
  defineInstrument('ASTRAL', 'ASTRAL LIMITED', 'NSE_EQ|INE006I01046', false, 'stock'),
  defineInstrument('ATHERENERG', 'ATHER ENERGY LIMITED', 'NSE_EQ|INE0LEZ01016', false, 'stock'),
  defineInstrument('AUBANK', 'AU SMALL FINANCE BANK LTD', 'NSE_EQ|INE949L01017', false, 'stock'),
  defineInstrument('AUROPHARMA', 'AUROBINDO PHARMA LTD', 'NSE_EQ|INE406A01037', false, 'stock'),
  defineInstrument('AXISBANK', 'AXIS BANK LIMITED', 'NSE_EQ|INE238A01034', false, 'stock'),
  defineInstrument('BAJAJ-AUTO', 'BAJAJ AUTO LIMITED', 'NSE_EQ|INE917I01010', false, 'stock'),
  defineInstrument('BAJAJFINSV', 'BAJAJ FINSERV LTD.', 'NSE_EQ|INE918I01026', false, 'stock'),
  defineInstrument('BAJFINANCE', 'BAJAJ FINANCE LIMITED', 'NSE_EQ|INE296A01032', false, 'stock'),
  defineInstrument('BANDHANBNK', 'BANDHAN BANK LIMITED', 'NSE_EQ|INE545U01014', false, 'stock'),
  defineInstrument('BANKBARODA', 'BANK OF BARODA', 'NSE_EQ|INE028A01039', false, 'stock'),
  defineInstrument('BANKINDIA', 'BANK OF INDIA', 'NSE_EQ|INE084A01016', false, 'stock'),
  defineInstrument('BDL', 'BHARAT DYNAMICS LIMITED', 'NSE_EQ|INE171Z01026', false, 'stock'),
  defineInstrument('BEL', 'BHARAT ELECTRONICS LTD', 'NSE_EQ|INE263A01024', false, 'stock'),
  defineInstrument('BHARATFORG', 'BHARAT FORGE LTD', 'NSE_EQ|INE465A01025', false, 'stock'),
  defineInstrument('BHARTIARTL', 'BHARTI AIRTEL LIMITED', 'NSE_EQ|INE397D01024', false, 'stock'),
  defineInstrument('BHEL', 'BHEL', 'NSE_EQ|INE257A01026', false, 'stock'),
  defineInstrument('BIOCON', 'BIOCON LIMITED.', 'NSE_EQ|INE376G01013', false, 'stock'),
  defineInstrument('BLUESTARCO', 'BLUE STAR LIMITED', 'NSE_EQ|INE472A01039', false, 'stock'),
  defineInstrument('BOSCHLTD', 'BOSCH LIMITED', 'NSE_EQ|INE323A01026', false, 'stock'),
  defineInstrument('BPCL', 'BHARAT PETROLEUM CORP LT', 'NSE_EQ|INE029A01011', false, 'stock'),
  defineInstrument('BRITANNIA', 'BRITANNIA INDUSTRIES LTD', 'NSE_EQ|INE216A01030', false, 'stock'),
  defineInstrument('BSE', 'BSE LIMITED', 'NSE_EQ|INE118H01025', false, 'stock'),
  defineInstrument('CAMS', 'COMPUTER AGE MNGT SER LTD', 'NSE_EQ|INE596I01020', false, 'stock'),
  defineInstrument('CANBK', 'CANARA BANK', 'NSE_EQ|INE476A01022', false, 'stock'),
  defineInstrument('CDSL', 'CENTRAL DEPO SER (I) LTD', 'NSE_EQ|INE736A01011', false, 'stock'),
  defineInstrument('CGPOWER', 'CG POWER AND IND SOL LTD', 'NSE_EQ|INE067A01029', false, 'stock'),
  defineInstrument('CHOLAFIN', 'CHOLAMANDALAM IN & FIN CO', 'NSE_EQ|INE121A01024', false, 'stock'),
  defineInstrument('CIPLA', 'CIPLA LTD', 'NSE_EQ|INE059A01026', false, 'stock'),
  defineInstrument('COALINDIA', 'COAL INDIA LTD', 'NSE_EQ|INE522F01014', false, 'stock'),
  defineInstrument('COCHINSHIP', 'COCHIN SHIPYARD LIMITED', 'NSE_EQ|INE704P01025', false, 'stock'),
  defineInstrument('COFORGE', 'COFORGE LIMITED', 'NSE_EQ|INE591G01025', false, 'stock'),
  defineInstrument('COLPAL', 'COLGATE PALMOLIVE LTD.', 'NSE_EQ|INE259A01022', false, 'stock'),
  defineInstrument('CONCOR', 'CONTAINER CORP OF IND LTD', 'NSE_EQ|INE111A01025', false, 'stock'),
  defineInstrument('COROMANDEL', 'COROMANDEL INTERNTL. LTD', 'NSE_EQ|INE169A01031', false, 'stock'),
  defineInstrument('CROMPTON', 'CROMPT GREA CON ELEC LTD', 'NSE_EQ|INE299U01018', false, 'stock'),
  defineInstrument('CUB', 'CITY UNION BANK LTD', 'NSE_EQ|INE491A01021', false, 'stock'),
  defineInstrument('CUMMINSIND', 'CUMMINS INDIA LTD', 'NSE_EQ|INE298A01020', false, 'stock'),
  defineInstrument('DABUR', 'DABUR INDIA LTD', 'NSE_EQ|INE016A01026', false, 'stock'),
  defineInstrument('DATAPATTNS', 'DATA PATTERNS INDIA LTD', 'NSE_EQ|INE0IX101010', false, 'stock'),
  defineInstrument('DELHIVERY', 'DELHIVERY LIMITED', 'NSE_EQ|INE148O01028', false, 'stock'),
  defineInstrument('DIVISLAB', 'DIVI S LABORATORIES LTD', 'NSE_EQ|INE361B01024', false, 'stock'),
  defineInstrument('DIXON', 'DIXON TECHNO (INDIA) LTD', 'NSE_EQ|INE935N01020', false, 'stock'),
  defineInstrument('DLF', 'DLF LIMITED', 'NSE_EQ|INE271C01023', false, 'stock'),
  defineInstrument('DMART', 'AVENUE SUPERMARTS LIMITED', 'NSE_EQ|INE192R01011', false, 'stock'),
  defineInstrument('DRREDDY', 'DR. REDDY S LABORATORIES', 'NSE_EQ|INE089A01031', false, 'stock'),
  defineInstrument('EICHERMOT', 'EICHER MOTORS LTD', 'NSE_EQ|INE066A01021', false, 'stock'),
  defineInstrument('ENRIN', 'SIEMENS ENERGY INDIA LTD', 'NSE_EQ|INE1NPP01017', false, 'stock'),
  defineInstrument('ETERNAL', 'ETERNAL LIMITED', 'NSE_EQ|INE758T01015', false, 'stock'),
  defineInstrument('FEDERALBNK', 'FEDERAL BANK LTD', 'NSE_EQ|INE171A01029', false, 'stock'),
  defineInstrument('FORCEMOT', 'FORCE MOTORS LIMITED', 'NSE_EQ|INE451A01017', false, 'stock'),
  defineInstrument('FORTIS', 'FORTIS HEALTHCARE LTD', 'NSE_EQ|INE061F01013', false, 'stock'),
  defineInstrument('GAIL', 'GAIL (INDIA) LTD', 'NSE_EQ|INE129A01019', false, 'stock'),
  defineInstrument('GLENMARK', 'GLENMARK PHARMACEUTICALS', 'NSE_EQ|INE935A01035', false, 'stock'),
  defineInstrument('GMRAIRPORT', 'GMR AIRPORTS LIMITED', 'NSE_EQ|INE776C01039', false, 'stock'),
  defineInstrument('GODFRYPHLP', 'GODFREY PHILLIPS INDIA LT', 'NSE_EQ|INE260B01028', false, 'stock'),
  defineInstrument('GODREJCP', 'GODREJ CONSUMER PRODUCTS', 'NSE_EQ|INE102D01028', false, 'stock'),
  defineInstrument('GODREJPROP', 'GODREJ PROPERTIES LTD', 'NSE_EQ|INE484J01027', false, 'stock'),
  defineInstrument('GRASIM', 'GRASIM INDUSTRIES LTD', 'NSE_EQ|INE047A01021', false, 'stock'),
  defineInstrument('GVT&D', 'GE VERNOVA T&D INDIA LTD', 'NSE_EQ|INE200A01026', false, 'stock'),
  defineInstrument('HAL', 'HINDUSTAN AERONAUTICS LTD', 'NSE_EQ|INE066F01020', false, 'stock'),
  defineInstrument('HAVELLS', 'HAVELLS INDIA LIMITED', 'NSE_EQ|INE176B01034', false, 'stock'),
  defineInstrument('HCLTECH', 'HCL TECHNOLOGIES LTD', 'NSE_EQ|INE860A01027', false, 'stock'),
  defineInstrument('HDFCAMC', 'HDFC AMC LIMITED', 'NSE_EQ|INE127D01025', false, 'stock'),
  defineInstrument('HDFCBANK', 'HDFC BANK LTD', 'NSE_EQ|INE040A01034', false, 'stock'),
  defineInstrument('HDFCLIFE', 'HDFC LIFE INS CO LTD', 'NSE_EQ|INE795G01014', false, 'stock'),
  defineInstrument('HEROMOTOCO', 'HERO MOTOCORP LIMITED', 'NSE_EQ|INE158A01026', false, 'stock'),
  defineInstrument('HINDALCO', 'HINDALCO INDUSTRIES LTD', 'NSE_EQ|INE038A01020', false, 'stock'),
  defineInstrument('HINDPETRO', 'HINDUSTAN PETROLEUM CORP', 'NSE_EQ|INE094A01015', false, 'stock'),
  defineInstrument('HINDUNILVR', 'HINDUSTAN UNILEVER LTD.', 'NSE_EQ|INE030A01027', false, 'stock'),
  defineInstrument('HINDZINC', 'HINDUSTAN ZINC LIMITED', 'NSE_EQ|INE267A01025', false, 'stock'),
  defineInstrument('HYUNDAI', 'HYUNDAI MOTOR INDIA LTD', 'NSE_EQ|INE0V6F01027', false, 'stock'),
  defineInstrument('ICICIBANK', 'ICICI BANK LTD.', 'NSE_EQ|INE090A01021', false, 'stock'),
  defineInstrument('ICICIGI', 'ICICI LOMBARD GIC LIMITED', 'NSE_EQ|INE765G01017', false, 'stock'),
  defineInstrument('ICICILIFE', 'ICICI LIFE INSURANCE LTD', 'NSE_EQ|INE726G01019', false, 'stock'),
  defineInstrument('IDEA', 'VODAFONE IDEA LIMITED', 'NSE_EQ|INE669E01016', false, 'stock'),
  defineInstrument('IDFCFIRSTB', 'IDFC FIRST BANK LIMITED', 'NSE_EQ|INE092T01019', false, 'stock'),
  defineInstrument('INDHOTEL', 'THE INDIAN HOTELS CO. LTD', 'NSE_EQ|INE053A01029', false, 'stock'),
  defineInstrument('INDIANB', 'INDIAN BANK', 'NSE_EQ|INE562A01011', false, 'stock'),
  defineInstrument('INDIGO', 'INTERGLOBE AVIATION LTD', 'NSE_EQ|INE646L01027', false, 'stock'),
  defineInstrument('INDUSINDBK', 'INDUSIND BANK LIMITED', 'NSE_EQ|INE095A01012', false, 'stock'),
  defineInstrument('INDUSTOWER', 'INDUS TOWERS LIMITED', 'NSE_EQ|INE121J01017', false, 'stock'),
  defineInstrument('INFY', 'INFOSYS LIMITED', 'NSE_EQ|INE009A01021', false, 'stock'),
  defineInstrument('INOXWIND', 'INOX WIND LIMITED', 'NSE_EQ|INE066P01011', false, 'stock'),
  defineInstrument('IOC', 'INDIAN OIL CORP LTD', 'NSE_EQ|INE242A01010', false, 'stock'),
  defineInstrument('IRFC', 'INDIAN RAILWAY FIN CORP L', 'NSE_EQ|INE053F01010', false, 'stock'),
  defineInstrument('ITC', 'ITC LTD', 'NSE_EQ|INE154A01025', false, 'stock'),
  defineInstrument('JINDALSTEL', 'JINDAL STEEL LIMITED', 'NSE_EQ|INE749A01030', false, 'stock'),
  defineInstrument('JIOFIN', 'JIO FIN SERVICES LTD', 'NSE_EQ|INE758E01017', false, 'stock'),
  defineInstrument('JSWENERGY', 'JSW ENERGY LIMITED', 'NSE_EQ|INE121E01018', false, 'stock'),
  defineInstrument('JSWSTEEL', 'JSW STEEL LIMITED', 'NSE_EQ|INE019A01038', false, 'stock'),
  defineInstrument('JUBLFOOD', 'JUBILANT FOODWORKS LTD', 'NSE_EQ|INE797F01020', false, 'stock'),
  defineInstrument('KALYANKJIL', 'KALYAN JEWELLERS IND LTD', 'NSE_EQ|INE303R01014', false, 'stock'),
  defineInstrument('KARURVYSYA', 'KARUR VYSYA BANK LTD', 'NSE_EQ|INE036D01028', false, 'stock'),
  defineInstrument('KAYNES', 'KAYNES TECHNOLOGY IND LTD', 'NSE_EQ|INE918Z01012', false, 'stock'),
  defineInstrument('KEI', 'KEI INDUSTRIES LTD.', 'NSE_EQ|INE878B01027', false, 'stock'),
  defineInstrument('KFINTECH', 'KFIN TECHNOLOGIES LIMITED', 'NSE_EQ|INE138Y01010', false, 'stock'),
  defineInstrument('KOTAKBANK', 'KOTAK MAHINDRA BANK LTD', 'NSE_EQ|INE237A01036', false, 'stock'),
  defineInstrument('KPITTECH', 'KPIT TECHNOLOGIES LIMITED', 'NSE_EQ|INE04I401011', false, 'stock'),
  defineInstrument('LAURUSLABS', 'LAURUS LABS LIMITED', 'NSE_EQ|INE947Q01028', false, 'stock'),
  defineInstrument('LICHSGFIN', 'LIC HOUSING FINANCE LTD', 'NSE_EQ|INE115A01026', false, 'stock'),
  defineInstrument('LICI', 'LIFE INSURA CORP OF INDIA', 'NSE_EQ|INE0J1Y01017', false, 'stock'),
  defineInstrument('LODHA', 'LODHA DEVELOPERS LIMITED', 'NSE_EQ|INE670K01029', false, 'stock'),
  defineInstrument('LT', 'LARSEN & TOUBRO LTD.', 'NSE_EQ|INE018A01030', false, 'stock'),
  defineInstrument('LTF', 'L&T FINANCE LIMITED', 'NSE_EQ|INE498L01015', false, 'stock'),
  defineInstrument('LTM', 'LTM LIMITED', 'NSE_EQ|INE214T01019', false, 'stock'),
  defineInstrument('LUPIN', 'LUPIN LIMITED', 'NSE_EQ|INE326A01037', false, 'stock'),
  defineInstrument('M&M', 'MAHINDRA & MAHINDRA LTD', 'NSE_EQ|INE101A01026', false, 'stock'),
  defineInstrument('MAHABANK', 'BANK OF MAHARASHTRA', 'NSE_EQ|INE457A01014', false, 'stock'),
  defineInstrument('MANAPPURAM', 'MANAPPURAM FINANCE LTD', 'NSE_EQ|INE522D01027', false, 'stock'),
  defineInstrument('MANKIND', 'MANKIND PHARMA LIMITED', 'NSE_EQ|INE634S01028', false, 'stock'),
  defineInstrument('MARICO', 'MARICO LIMITED', 'NSE_EQ|INE196A01026', false, 'stock'),
  defineInstrument('MARUTI', 'MARUTI SUZUKI INDIA LTD.', 'NSE_EQ|INE585B01010', false, 'stock'),
  defineInstrument('MAXHEALTH', 'MAX HEALTHCARE INS LTD', 'NSE_EQ|INE027H01010', false, 'stock'),
  defineInstrument('MAZDOCK', 'MAZAGON DOCK SHIPBUIL LTD', 'NSE_EQ|INE249Z01020', false, 'stock'),
  defineInstrument('MCX', 'MULTI COMMODITY EXCHANGE', 'NSE_EQ|INE745G01043', false, 'stock'),
  defineInstrument('MFSL', 'MAX FINANCIAL SERV LTD', 'NSE_EQ|INE180A01020', false, 'stock'),
  defineInstrument('MOTHERSON', 'SAMVRDHNA MTHRSN INTL LTD', 'NSE_EQ|INE775A01035', false, 'stock'),
  defineInstrument('MOTILALOFS', 'MOTILAL OSWAL FIN LTD', 'NSE_EQ|INE338I01027', false, 'stock'),
  defineInstrument('MPHASIS', 'MPHASIS LIMITED', 'NSE_EQ|INE356A01018', false, 'stock'),
  defineInstrument('MUTHOOTFIN', 'MUTHOOT FINANCE LIMITED', 'NSE_EQ|INE414G01012', false, 'stock'),
  defineInstrument('NAM-INDIA', 'NIPPON L I A M LTD', 'NSE_EQ|INE298J01013', false, 'stock'),
  defineInstrument('NATIONALUM', 'NATIONAL ALUMINIUM CO LTD', 'NSE_EQ|INE139A01034', false, 'stock'),
  defineInstrument('NAUKRI', 'INFO EDGE (I) LTD', 'NSE_EQ|INE663F01032', false, 'stock'),
  defineInstrument('NAVINFLUOR', 'NAVIN FLUORINE INT. LTD', 'NSE_EQ|INE048G01026', false, 'stock'),
  defineInstrument('NBCC', 'NBCC (INDIA) LIMITED', 'NSE_EQ|INE095N01031', false, 'stock'),
  defineInstrument('NESTLEIND', 'NESTLE INDIA LIMITED', 'NSE_EQ|INE239A01024', false, 'stock'),
  defineInstrument('NHPC', 'NHPC LTD', 'NSE_EQ|INE848E01016', false, 'stock'),
  defineInstrument('NMDC', 'NMDC LTD.', 'NSE_EQ|INE584A01023', false, 'stock'),
  defineInstrument('NTPC', 'NTPC LTD', 'NSE_EQ|INE733E01010', false, 'stock'),
  defineInstrument('NYKAA', 'FSN E COMMERCE VENTURES', 'NSE_EQ|INE388Y01029', false, 'stock'),
  defineInstrument('OBEROIRLTY', 'OBEROI REALTY LIMITED', 'NSE_EQ|INE093I01010', false, 'stock'),
  defineInstrument('OFSS', 'ORACLE FIN SERV SOFT LTD.', 'NSE_EQ|INE881D01027', false, 'stock'),
  defineInstrument('OIL', 'OIL INDIA LTD', 'NSE_EQ|INE274J01014', false, 'stock'),
  defineInstrument('ONGC', 'OIL AND NATURAL GAS CORP.', 'NSE_EQ|INE213A01029', false, 'stock'),
  defineInstrument('PAGEIND', 'PAGE INDUSTRIES LTD', 'NSE_EQ|INE761H01022', false, 'stock'),
  defineInstrument('PATANJALI', 'PATANJALI FOODS LIMITED', 'NSE_EQ|INE619A01035', false, 'stock'),
  defineInstrument('PAYTM', 'ONE 97 COMMUNICATIONS LTD', 'NSE_EQ|INE982J01020', false, 'stock'),
  defineInstrument('PERSISTENT', 'PERSISTENT SYSTEMS LTD', 'NSE_EQ|INE262H01021', false, 'stock'),
  defineInstrument('PETRONET', 'PETRONET LNG LIMITED', 'NSE_EQ|INE347G01014', false, 'stock'),
  defineInstrument('PFC', 'POWER FIN CORP LTD.', 'NSE_EQ|INE134E01011', false, 'stock'),
  defineInstrument('PGEL', 'PG ELECTROPLAST LTD', 'NSE_EQ|INE457L01029', false, 'stock'),
  defineInstrument('PHOENIXLTD', 'THE PHOENIX MILLS LTD', 'NSE_EQ|INE211B01039', false, 'stock'),
  defineInstrument('PIDILITIND', 'PIDILITE INDUSTRIES LTD', 'NSE_EQ|INE318A01026', false, 'stock'),
  defineInstrument('PIIND', 'PI INDUSTRIES LTD', 'NSE_EQ|INE603J01030', false, 'stock'),
  defineInstrument('PNB', 'PUNJAB NATIONAL BANK', 'NSE_EQ|INE160A01022', false, 'stock'),
  defineInstrument('PNBHOUSING', 'PNB HOUSING FIN LTD.', 'NSE_EQ|INE572E01012', false, 'stock'),
  defineInstrument('POLICYBZR', 'PB FINTECH LIMITED', 'NSE_EQ|INE417T01026', false, 'stock'),
  defineInstrument('POLYCAB', 'POLYCAB INDIA LIMITED', 'NSE_EQ|INE455K01017', false, 'stock'),
  defineInstrument('POWERGRID', 'POWER GRID CORP. LTD.', 'NSE_EQ|INE752E01010', false, 'stock'),
  defineInstrument('POWERINDIA', 'HITACHI ENERGY INDIA LTD', 'NSE_EQ|INE07Y701011', false, 'stock'),
  defineInstrument('PREMIERENE', 'PREMIER ENERGIES LIMITED', 'NSE_EQ|INE0BS701011', false, 'stock'),
  defineInstrument('PRESTIGE', 'PRESTIGE ESTATE LTD', 'NSE_EQ|INE811K01011', false, 'stock'),
  defineInstrument('RADICO', 'RADICO KHAITAN LTD', 'NSE_EQ|INE944F01028', false, 'stock'),
  defineInstrument('RBLBANK', 'RBL BANK LIMITED', 'NSE_EQ|INE976G01028', false, 'stock'),
  defineInstrument('RECLTD', 'REC LIMITED', 'NSE_EQ|INE020B01018', false, 'stock'),
  defineInstrument('RELIANCE', 'RELIANCE INDUSTRIES LTD', 'NSE_EQ|INE002A01018', false, 'stock'),
  defineInstrument('RVNL', 'RAIL VIKAS NIGAM LIMITED', 'NSE_EQ|INE415G01027', false, 'stock'),
  defineInstrument('SAGILITY', 'SAGILITY LIMITED', 'NSE_EQ|INE0W2G01015', false, 'stock'),
  defineInstrument('SAIL', 'STEEL AUTHORITY OF INDIA', 'NSE_EQ|INE114A01011', false, 'stock'),
  defineInstrument('SBICARD', 'SBI CARDS & PAY SER LTD', 'NSE_EQ|INE018E01016', false, 'stock'),
  defineInstrument('SBILIFE', 'SBI LIFE INSURANCE CO LTD', 'NSE_EQ|INE123W01016', false, 'stock'),
  defineInstrument('SBIN', 'STATE BANK OF INDIA', 'NSE_EQ|INE062A01020', false, 'stock'),
  defineInstrument('SHREECEM', 'SHREE CEMENT LIMITED', 'NSE_EQ|INE070A01015', false, 'stock'),
  defineInstrument('SHRIRAMFIN', 'SHRIRAM FINANCE LIMITED', 'NSE_EQ|INE721A01047', false, 'stock'),
  defineInstrument('SIEMENS', 'SIEMENS LTD', 'NSE_EQ|INE003A01024', false, 'stock'),
  defineInstrument('SOLARINDS', 'SOLAR INDUSTRIES (I) LTD', 'NSE_EQ|INE343H01029', false, 'stock'),
  defineInstrument('SONACOMS', 'SONA BLW PRECISION FRGS L', 'NSE_EQ|INE073K01018', false, 'stock'),
  defineInstrument('SRF', 'SRF LTD', 'NSE_EQ|INE647A01010', false, 'stock'),
  defineInstrument('SUNPHARMA', 'SUN PHARMACEUTICAL IND L', 'NSE_EQ|INE044A01036', false, 'stock'),
  defineInstrument('SUPREMEIND', 'SUPREME INDUSTRIES LTD', 'NSE_EQ|INE195A01028', false, 'stock'),
  defineInstrument('SUZLON', 'SUZLON ENERGY LIMITED', 'NSE_EQ|INE040H01021', false, 'stock'),
  defineInstrument('SWIGGY', 'SWIGGY LIMITED', 'NSE_EQ|INE00H001014', false, 'stock'),
  defineInstrument('SYRMA', 'SYRMA SGS TECHNOLOGY LTD', 'NSE_EQ|INE0DYJ01015', false, 'stock'),
  defineInstrument('TATACONSUM', 'TATA CONSUMER PRODUCT LTD', 'NSE_EQ|INE192A01025', false, 'stock'),
  defineInstrument('TATAELXSI', 'TATA ELXSI LIMITED', 'NSE_EQ|INE670A01012', false, 'stock'),
  defineInstrument('TATAPOWER', 'TATA POWER CO LTD', 'NSE_EQ|INE245A01021', false, 'stock'),
  defineInstrument('TATASTEEL', 'TATA STEEL LIMITED', 'NSE_EQ|INE081A01020', false, 'stock'),
  defineInstrument('TCS', 'TATA CONSULTANCY SERV LT', 'NSE_EQ|INE467B01029', false, 'stock'),
  defineInstrument('TECHM', 'TECH MAHINDRA LIMITED', 'NSE_EQ|INE669C01036', false, 'stock'),
  defineInstrument('TIINDIA', 'TUBE INVEST OF INDIA LTD', 'NSE_EQ|INE974X01010', false, 'stock'),
  defineInstrument('TITAN', 'TITAN COMPANY LIMITED', 'NSE_EQ|INE280A01028', false, 'stock'),
  defineInstrument('TMPV', 'TATA MOTORS PASS VEH LTD', 'NSE_EQ|INE155A01022', false, 'stock'),
  defineInstrument('TORNTPHARM', 'TORRENT PHARMACEUTICALS L', 'NSE_EQ|INE685A01028', false, 'stock'),
  defineInstrument('TRENT', 'TRENT LTD', 'NSE_EQ|INE849A01020', false, 'stock'),
  defineInstrument('TVSMOTOR', 'TVS MOTOR COMPANY LTD', 'NSE_EQ|INE494B01023', false, 'stock'),
  defineInstrument('UJJIVANSFB', 'UJJIVAN SMALL FINANC BANK', 'NSE_EQ|INE551W01018', false, 'stock'),
  defineInstrument('ULTRACEMCO', 'ULTRATECH CEMENT LIMITED', 'NSE_EQ|INE481G01011', false, 'stock'),
  defineInstrument('UNIONBANK', 'UNION BANK OF INDIA', 'NSE_EQ|INE692A01016', false, 'stock'),
  defineInstrument('UNITDSPR', 'UNITED SPIRITS LIMITED', 'NSE_EQ|INE854D01024', false, 'stock'),
  defineInstrument('UNOMINDA', 'UNO MINDA LIMITED', 'NSE_EQ|INE405E01023', false, 'stock'),
  defineInstrument('UPL', 'UPL LIMITED', 'NSE_EQ|INE628A01036', false, 'stock'),
  defineInstrument('VBL', 'VARUN BEVERAGES LIMITED', 'NSE_EQ|INE200M01039', false, 'stock'),
  defineInstrument('VEDL', 'VEDANTA LIMITED', 'NSE_EQ|INE205A01025', false, 'stock'),
  defineInstrument('VMM', 'VISHAL MEGA MART LIMITED', 'NSE_EQ|INE01EA01019', false, 'stock'),
  defineInstrument('VOLTAS', 'VOLTAS LTD', 'NSE_EQ|INE226A01021', false, 'stock'),
  defineInstrument('WAAREEENER', 'WAAREE ENERGIES LIMITED', 'NSE_EQ|INE377N01017', false, 'stock'),
  defineInstrument('WIPRO', 'WIPRO LTD', 'NSE_EQ|INE075A01022', false, 'stock'),
  defineInstrument('YESBANK', 'YES BANK LIMITED', 'NSE_EQ|INE528G01035', false, 'stock'),
  defineInstrument('ZYDUSLIFE', 'ZYDUS LIFESCIENCES LTD', 'NSE_EQ|INE010B01027', false, 'stock'),
]);
// ============================================================================
// 4. ATOMIC MULTI-INDEX REGISTRY & PUB/SUB STATE
// ============================================================================

const CORE_INDEX_SET = new Set(TRACKED_INDICES.map((item) => item.symbol));
const SECTOR_INDEX_SET = new Set(TRACKED_SECTOR_INDICES.map((item) => item.symbol));

/** @type {Map<string, Readonly<InstrumentRecord>>} */
let BY_SYMBOL_MAP = new Map();
/** @type {Map<string, Readonly<InstrumentRecord>>} */
let BY_KEY_MAP = new Map();
/** @type {Map<string, Readonly<InstrumentRecord>>} */
let BY_ISIN_MAP = new Map();
/** @type {Set<string>} */
let STOCK_SYMBOL_SET = new Set();
/** @type {readonly string[]} */
let TRACKED_SPOT_KEYS = Object.freeze([]);

/** @type {Set<(event: { meta: Readonly<CatalogueMeta>, diff: { added: readonly string[], removed: readonly string[], keyChanged: readonly string[], metaChanged: readonly string[] } }) => void>} */
const catalogueListeners = new Set();

/** @type {Readonly<CatalogueMeta>} */
let catalogueMeta = Object.freeze({
  source: 'bundled-snapshot',
  sourceDate: '2026-12-19',
  updatedAt: null,
  lastVerifiedAt: null,
  lastVerifiedDate: null,
  lastSyncPass: null,
  lastSyncError: null,
  revision: 0,
});

/** @type {readonly Readonly<InstrumentRecord>[]} */
export let ALL_INSTRUMENTS = Object.freeze([]);

/**
 * Checks whether an instrument key belongs strictly to an allowed spot segment
 * (cash equity or spot index — never NSE_FO / BSE_FO derivatives).
 *
 * @param {unknown} key
 * @returns {boolean}
 */
export function isSpotInstrumentKey(key) {
  return typeof key === 'string' && SPOT_KEY_RE.test(key.trim());
}

/**
 * Extracts the uppercase ISIN code from an NSE_EQ|INE... spot instrument key.
 *
 * @param {unknown} instrumentKey
 * @returns {string | null}
 */
export function extractIsin(instrumentKey) {
  if (typeof instrumentKey !== 'string') {
    return null;
  }
  const match = NSE_EQUITY_KEY_RE.exec(instrumentKey.trim().toUpperCase());
  return match ? match[1] : null;
}

/**
 * Validates and builds all O(1) lookup tables before atomic swap.
 * Throws before mutating published state if any duplicate symbol or key exists.
 *
 * @param {readonly Readonly<InstrumentRecord>[]} stocks
 */
function buildCatalogue(stocks) {
  /** @type {Readonly<InstrumentRecord>[]} */
  const records = [];
  /** @type {Map<string, Readonly<InstrumentRecord>>} */
  const bySymbol = new Map();
  /** @type {Map<string, Readonly<InstrumentRecord>>} */
  const byKey = new Map();
  /** @type {Map<string, Readonly<InstrumentRecord>>} */
  const byIsin = new Map();
  /** @type {Set<string>} */
  const stockSymbols = new Set();
  /** @type {string[]} */
  const spotKeys = [];

  for (const item of [...TRACKED_INDICES, ...TRACKED_SECTOR_INDICES, ...stocks]) {
    const symbol = item.symbol.toUpperCase().trim();
    const key = item.instrumentKey.toUpperCase();
    const existing = byKey.get(key);

    // FINNIFTY and NIFTY_FIN_SERVICE share one official spot index key; subscribe once.
    if (existing && existing.symbol === 'FINNIFTY' && symbol === 'NIFTY_FIN_SERVICE') {
      continue;
    }

    if (bySymbol.has(symbol) || existing) {
      throw new Error(`[Instruments] Duplicate symbol or instrumentKey: ${symbol} (${item.instrumentKey})`);
    }

    records.push(item);
    bySymbol.set(symbol, item);
    byKey.set(key, item);
    byKey.set(key.replace('|', ':'), item);
    spotKeys.push(item.instrumentKey);

    if (!item.isIndex) {
      stockSymbols.add(symbol);
      const isin = extractIsin(item.instrumentKey);
      if (isin) {
        byIsin.set(isin, item);
      }
    }
  }

  return {
    records: Object.freeze(records),
    bySymbol,
    byKey,
    byIsin,
    stockSymbols,
    spotKeys: Object.freeze(spotKeys),
  };
}

/**
 * Computes added, removed, key-changed, and metadata-changed (sector/lotSize)
 * symbols between two stock snapshots.
 *
 * @param {readonly Readonly<InstrumentRecord>[]} prevStocks
 * @param {readonly Readonly<InstrumentRecord>[]} nextStocks
 * @returns {{
 *   readonly changed: boolean,
 *   readonly added: readonly string[],
 *   readonly removed: readonly string[],
 *   readonly keyChanged: readonly string[],
 *   readonly metaChanged: readonly string[]
 * }}
 */
function computeStockDiff(prevStocks, nextStocks) {
  const prevMap = new Map(prevStocks.map((s) => [s.symbol, s]));
  const nextMap = new Map(nextStocks.map((s) => [s.symbol, s]));

  /** @type {string[]} */
  const added = [];
  /** @type {string[]} */
  const removed = [];
  /** @type {string[]} */
  const keyChanged = [];
  /** @type {string[]} */
  const metaChanged = [];

  for (const [sym, nextRec] of nextMap.entries()) {
    const prevRec = prevMap.get(sym);
    if (!prevRec) {
      added.push(sym);
    } else if (prevRec.instrumentKey.toUpperCase() !== nextRec.instrumentKey.toUpperCase()) {
      keyChanged.push(sym);
    } else if (
      (prevRec.sector || null) !== (nextRec.sector || null) ||
      (prevRec.lotSize || null) !== (nextRec.lotSize || null)
    ) {
      metaChanged.push(sym);
    }
  }

  for (const sym of prevMap.keys()) {
    if (!nextMap.has(sym)) {
      removed.push(sym);
    }
  }

  added.sort();
  removed.sort();
  keyChanged.sort();
  metaChanged.sort();

  return Object.freeze({
    changed:
      added.length > 0 ||
      removed.length > 0 ||
      keyChanged.length > 0 ||
      metaChanged.length > 0,
    added: Object.freeze(added),
    removed: Object.freeze(removed),
    keyChanged: Object.freeze(keyChanged),
    metaChanged: Object.freeze(metaChanged),
  });
}

/**
 * Atomically publishes validated indices and notifies subscribers without throwing.
 *
 * @param {readonly Readonly<InstrumentRecord>[]} stocks
 * @param {CatalogueMeta} meta
 * @param {{ readonly added: readonly string[], readonly removed: readonly string[], readonly keyChanged: readonly string[], readonly metaChanged: readonly string[] }} [diff]
 */
function publishCatalogue(stocks, meta, diff) {
  const next = buildCatalogue(stocks);
  TRACKED_STOCKS = stocks;
  ALL_INSTRUMENTS = next.records;
  BY_SYMBOL_MAP = next.bySymbol;
  BY_KEY_MAP = next.byKey;
  BY_ISIN_MAP = next.byIsin;
  STOCK_SYMBOL_SET = next.stockSymbols;
  TRACKED_SPOT_KEYS = next.spotKeys;
  catalogueMeta = Object.freeze(meta);

  if (diff && catalogueListeners.size > 0) {
    const event = Object.freeze({ meta: catalogueMeta, diff });
    for (const listener of catalogueListeners) {
      try {
        listener(event);
      } catch (err) {
        console.warn('[Instruments] Catalogue listener error:', err instanceof Error ? err.message : String(err));
      }
    }
  }
}

publishCatalogue(TRACKED_STOCKS, catalogueMeta);

/**
 * Subscribes to atomic F&O catalogue updates (called when stocks, keys,
 * sectors, or exchange lot sizes rotate).
 *
 * @param {(event: { meta: Readonly<CatalogueMeta>, diff: { added: readonly string[], removed: readonly string[], keyChanged: readonly string[], metaChanged: readonly string[] } }) => void} listener
 * @returns {() => void}
 */
export function subscribeCatalogue(listener) {
  if (typeof listener !== 'function') {
    throw new Error('[Instruments] Catalogue subscriber must be a function.');
  }
  catalogueListeners.add(listener);
  return () => {
    catalogueListeners.delete(listener);
  };
}

/**
 * Validates calendar date formatting (YYYY-MM-DD).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
function isValidDateString(value) {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Validates and normalizes an incoming stock array into frozen InstrumentRecords,
 * automatically backfilling verified sectors from STOCK_SECTOR_MAP when omitted.
 *
 * @param {unknown} rows
 * @returns {readonly Readonly<InstrumentRecord>[]}
 */
function normalizeStockRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('[Instruments] A non-empty stock snapshot is required.');
  }

  /** @type {Readonly<InstrumentRecord>[]} */
  const normalized = [];

  for (const row of rows) {
    if (!row || typeof row !== 'object') {
      throw new Error('[Instruments] Invalid stock record.');
    }

    /** @type {Record<string, unknown>} */
    const rec = row;
    if (
      typeof rec.symbol !== 'string' ||
      typeof rec.name !== 'string' ||
      typeof rec.instrumentKey !== 'string'
    ) {
      throw new Error('[Instruments] Stock record requires symbol, name, and instrumentKey strings.');
    }

    const symbol = rec.symbol.trim().toUpperCase();
    const name = rec.name.trim();
    const key = rec.instrumentKey.trim().toUpperCase();

    if (!SYMBOL_RE.test(symbol) || !name || !NSE_EQUITY_KEY_RE.test(key)) {
      throw new Error(`[Instruments] Invalid NSE equity spot record: ${symbol}`);
    }

    /** @type {string | undefined} */
    let sector;
    if (rec.sector !== undefined && rec.sector !== null) {
      if (typeof rec.sector !== 'string' || !rec.sector.trim() || rec.sector.length > 100) {
        throw new Error(`[Instruments] Invalid sector value for ${symbol}`);
      }
      sector = rec.sector.trim();
    } else {
      const canonicalSector = resolveStockSector(symbol);
      if (canonicalSector) {
        sector = canonicalSector;
      }
    }

    /** @type {number | undefined} */
    let lotSize;
    if (rec.lotSize !== undefined && rec.lotSize !== null) {
      const parsedLot = Number(rec.lotSize);
      if (Number.isInteger(parsedLot) && parsedLot > 0 && parsedLot <= 1_000_000) {
        lotSize = parsedLot;
      }
    }

    normalized.push(defineInstrument(symbol, name, key, false, 'stock', sector, lotSize));
  }

  normalized.sort((a, b) => a.symbol.localeCompare(b.symbol));
  return Object.freeze(normalized);
}

/**
 * Atomically publishes a validated F&O equity snapshot and returns updated metadata.
 * Rejects older source dates or older same-date timestamps to prevent stale rollbacks.
 *
 * @param {Array<{ symbol: string, name: string, instrumentKey: string, sector?: string, lotSize?: number }>} rows
 * @param {{ sourceDate: string, updatedAt: number, source?: string, pass?: string | null }} meta
 * @returns {Readonly<CatalogueMeta>}
 */
export function replaceStockUniverse(rows, meta) {
  if (
    !meta ||
    !isValidDateString(meta.sourceDate) ||
    !Number.isFinite(meta.updatedAt) ||
    meta.updatedAt <= 0
  ) {
    throw new Error('[Instruments] Valid sourceDate (YYYY-MM-DD) and positive updatedAt are required.');
  }

  if (meta.sourceDate < catalogueMeta.sourceDate) {
    throw new Error('[Instruments] Older snapshot date rejected.');
  }

  if (
    meta.sourceDate === catalogueMeta.sourceDate &&
    catalogueMeta.updatedAt !== null &&
    meta.updatedAt < catalogueMeta.updatedAt
  ) {
    throw new Error('[Instruments] Older update timestamp rejected.');
  }

  const nextStocks = normalizeStockRows(rows);
  const diff = computeStockDiff(TRACKED_STOCKS, nextStocks);

  if (!diff.changed) {
    catalogueMeta = Object.freeze({
      ...catalogueMeta,
      lastVerifiedAt: meta.updatedAt,
      lastVerifiedDate: meta.sourceDate,
      lastSyncPass: meta.pass ?? catalogueMeta.lastSyncPass,
      lastSyncError: null,
    });
    return catalogueMeta;
  }

  publishCatalogue(
    nextStocks,
    {
      source: typeof meta.source === 'string' && meta.source.trim() ? meta.source.trim() : 'validated-refresh',
      sourceDate: meta.sourceDate,
      updatedAt: meta.updatedAt,
      lastVerifiedAt: meta.updatedAt,
      lastVerifiedDate: meta.sourceDate,
      lastSyncPass: meta.pass ?? catalogueMeta.lastSyncPass,
      lastSyncError: null,
      revision: catalogueMeta.revision + 1,
    },
    diff
  );

  return catalogueMeta;
}

/**
 * Returns immutable catalogue metadata (revision, sourceDate, last sync pass/error).
 *
 * @returns {Readonly<CatalogueMeta>}
 */
export function getInstrumentCatalogueStatus() {
  return catalogueMeta;
}

/**
 * Resolves a known alias only if its target exists in the active catalogue.
 *
 * @param {string} value
 * @returns {string | null}
 */
function resolveActiveAlias(value) {
  if (!Object.hasOwn(ALIAS_MAP, value)) {
    return null;
  }
  const target = ALIAS_MAP[value];
  return BY_SYMBOL_MAP.has(target) ? target : null;
}

/**
 * Resolves a canonical symbol from symbol, alias, Upstox key (| or :), or ISIN.
 *
 * @param {unknown} query
 * @returns {string | null}
 */
export function resolveInstrumentSymbol(query) {
  if (typeof query !== 'string' || !query.trim()) {
    return null;
  }

  const upper = query.trim().toUpperCase();
  if (BY_SYMBOL_MAP.has(upper)) {
    return upper;
  }

  const directAlias = resolveActiveAlias(upper);
  if (directAlias) {
    return directAlias;
  }

  const byKey = BY_KEY_MAP.get(upper);
  if (byKey) {
    return byKey.symbol;
  }

  const byIsin = BY_ISIN_MAP.get(upper);
  if (byIsin) {
    return byIsin.symbol;
  }

  const cleaned = upper
    .replace(/^(NSE|BSE):/, '')
    .replace(/^(NSE_EQ|BSE_EQ|NSE_INDEX|BSE_INDEX)[|:]/, '')
    .replace(/\.(NS|BO)$/, '')
    .replace(/-(EQ|BE|BL|SM)$/, '')
    .trim();

  if (BY_SYMBOL_MAP.has(cleaned)) {
    return cleaned;
  }

  const cleanedIsin = BY_ISIN_MAP.get(cleaned);
  if (cleanedIsin) {
    return cleanedIsin.symbol;
  }

  return resolveActiveAlias(cleaned);
}

/**
 * Returns the frozen InstrumentRecord for any symbol, alias, key, or ISIN.
 *
 * @param {unknown} symbolOrKey
 * @returns {Readonly<InstrumentRecord> | undefined}
 */
export function getInstrument(symbolOrKey) {
  const symbol = resolveInstrumentSymbol(symbolOrKey);
  return symbol ? BY_SYMBOL_MAP.get(symbol) : undefined;
}

/**
 * Returns true if the input resolves to an instrument in the current catalogue.
 *
 * @param {unknown} symbolOrKey
 * @returns {boolean}
 */
export function hasInstrument(symbolOrKey) {
  return getInstrument(symbolOrKey) !== undefined;
}

/**
 * Resolves the canonical Upstox spot instrumentKey for a symbol or alias.
 *
 * @param {unknown} symbolOrKey
 * @returns {string | null}
 */
export function resolveInstrumentKey(symbolOrKey) {
  return getInstrument(symbolOrKey)?.instrumentKey || null;
}

/**
 * Returns true if the resolved instrument is any index (core or sector).
 *
 * @param {unknown} symbol
 * @returns {boolean}
 */
export function isIndexSymbol(symbol) {
  return Boolean(getInstrument(symbol)?.isIndex);
}

/**
 * Returns true if the symbol is one of the 6 core benchmark indices.
 *
 * @param {unknown} symbol
 * @returns {boolean}
 */
export function isCoreIndexSymbol(symbol) {
  const resolved = resolveInstrumentSymbol(symbol);
  return resolved !== null && CORE_INDEX_SET.has(resolved);
}

/**
 * Returns true if the symbol is one of the 22 NSE sectoral indices.
 *
 * @param {unknown} symbol
 * @returns {boolean}
 */
export function isSectorIndexSymbol(symbol) {
  const rawUpper = typeof symbol === 'string' ? symbol.trim().toUpperCase() : '';
  if (rawUpper && SECTOR_INDEX_SET.has(rawUpper)) {
    return true;
  }
  const resolved = resolveInstrumentSymbol(symbol);
  return resolved !== null && SECTOR_INDEX_SET.has(resolved);
}

/**
 * Returns true if the symbol is an active NSE F&O equity stock.
 *
 * @param {unknown} symbol
 * @returns {boolean}
 */
export function isStockSymbol(symbol) {
  const resolved = resolveInstrumentSymbol(symbol);
  return resolved !== null && STOCK_SYMBOL_SET.has(resolved);
}

/**
 * Returns the deduplicated list of all tracked spot Upstox instrument keys.
 *
 * @returns {readonly string[]}
 */
export function getTrackedSpotKeys() {
  return TRACKED_SPOT_KEYS;
}

/**
 * Returns an atomic snapshot of all active lists and metadata for API routes.
 */
export function getCatalogueSnapshot() {
  return Object.freeze({
    all: ALL_INSTRUMENTS,
    indices: TRACKED_INDICES,
    sectorIndices: TRACKED_SECTOR_INDICES,
    stocks: TRACKED_STOCKS,
    spotKeys: TRACKED_SPOT_KEYS,
    meta: catalogueMeta,
  });
}

/**
 * Ranks instruments matching a symbol, alias, sector, or company-name query.
 *
 * @param {string} query
 * @param {number} [limit]
 * @returns {readonly Readonly<InstrumentRecord>[]}
 */
export function searchInstruments(query, limit = 20) {
  const clean = typeof query === 'string' ? query.trim().toUpperCase() : '';
  const max = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 20;
  if (!clean) {
    return ALL_INSTRUMENTS.slice(0, max);
  }

  /** @type {Array<{ score: number, item: Readonly<InstrumentRecord> }>} */
  const scored = [];
  for (const item of ALL_INSTRUMENTS) {
    const sym = item.symbol.toUpperCase();
    const name = item.name.toUpperCase();
    const sector = item.sector ? item.sector.toUpperCase() : '';
    const aliases = item.aliases || EMPTY_ALIASES;
    let score = 0;
    if (sym === clean) {
      score = 100;
    } else if (sym.startsWith(clean)) {
      score = 80;
    } else if (aliases.some((a) => a === clean || a.startsWith(clean))) {
      score = 70;
    } else if (name.startsWith(clean)) {
      score = 60;
    } else if (sym.includes(clean)) {
      score = 40;
    } else if (name.includes(clean) || (sector && sector.includes(clean))) {
      score = 20;
    }
    if (score > 0) {
      scored.push({ score, item });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.symbol.localeCompare(b.item.symbol));
  return scored.slice(0, max).map((entry) => entry.item);
}

/**
 * Atomically saves the active F&O stock universe (with verified sectors and
 * live exchange lot sizes) to disk for fast Render restarts.
 *
 * @param {string} [cacheDir]
 * @returns {boolean}
 */
export function saveUniverseSnapshotToDisk(cacheDir = CONFIG.PATHS.CACHE_DIR) {
  if (!cacheDir) {
    return false;
  }

  const targetPath = path.join(cacheDir, UNIVERSE_SNAPSHOT_FILENAME);
  let tmpPath = '';

  try {
    fs.mkdirSync(cacheDir, { recursive: true });
    tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;

    const payload = {
      schema: 1,
      source: catalogueMeta.source,
      sourceDate: catalogueMeta.sourceDate,
      updatedAt: catalogueMeta.updatedAt || Date.now(),
      stocks: TRACKED_STOCKS.map((item) => {
        /** @type {{ symbol: string, name: string, instrumentKey: string, sector?: string, lotSize?: number }} */
        const row = {
          symbol: item.symbol,
          name: item.name,
          instrumentKey: item.instrumentKey,
        };
        if (item.sector) {
          row.sector = item.sector;
        }
        if (typeof item.lotSize === 'number' && item.lotSize > 0) {
          row.lotSize = item.lotSize;
        }
        return row;
      }),
    };

    fs.writeFileSync(tmpPath, JSON.stringify(payload), { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(tmpPath, targetPath);
    return true;
  } catch (err) {
    if (tmpPath) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure.
      }
    }
    console.warn('[Instruments] Disk snapshot save failed:', err instanceof Error ? err.message : String(err));
    return false;
  }
}

/**
 * Restores a newer validated F&O stock snapshot from disk if present.
 * Never rolls back to a snapshot older than the bundled baseline, and
 * automatically backfills sectors via normalizeStockRows().
 *
 * @param {string} [cacheDir]
 * @returns {boolean}
 */
export function loadUniverseSnapshotFromDisk(cacheDir = CONFIG.PATHS.CACHE_DIR) {
  if (!cacheDir) {
    return false;
  }

  const targetPath = path.join(cacheDir, UNIVERSE_SNAPSHOT_FILENAME);
  try {
    const raw = fs.readFileSync(targetPath, 'utf8');
    const parsed = JSON.parse(raw);

    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.schema !== 1 ||
      !Array.isArray(parsed.stocks) ||
      parsed.stocks.length < FNO_SYNC_SCHEDULE.MIN_VALID_STOCKS ||
      !isValidDateString(parsed.sourceDate) ||
      !Number.isFinite(parsed.updatedAt) ||
      parsed.updatedAt <= 0
    ) {
      return false;
    }

    if (parsed.sourceDate < catalogueMeta.sourceDate) {
      return false;
    }

    replaceStockUniverse(parsed.stocks, {
      sourceDate: parsed.sourceDate,
      updatedAt: parsed.updatedAt,
      source: 'disk-snapshot',
      pass: 'disk-restore',
    });

    return true;
  } catch (err) {
    /** @type {{ code?: string }} */
    const fsErr = err && typeof err === 'object' ? err : {};
    if (fsErr.code !== 'ENOENT') {
      console.warn('[Instruments] Disk snapshot restore skipped:', err instanceof Error ? err.message : String(err));
    }
    return false;
  }
}
/**
 * Selects the official NSE gzipped instrument master URL from CONFIG.
 *
 * @returns {string}
 */
function resolveNseMasterUrl() {
  const urls = CONFIG.UPSTOX.INSTRUMENTS_URLS;
  const nseUrl = urls.find((url) => /\/NSE\.json\.gz$/i.test(url));
  if (!nseUrl) {
    throw new Error('[Instruments] NSE instrument master URL is not configured.');
  }
  return nseUrl;
}

/**
 * Parses official Upstox NSE.json.gz rows to extract all currently active
 * NSE_FO equity option underlyings (100% spot NSE_EQ|ISIN keys; zero futures),
 * preserving verified primary sectors and capturing real exchange lot sizes.
 *
 * @param {unknown} rows
 * @param {string} todayIst
 * @returns {Array<{ symbol: string, name: string, instrumentKey: string, sector?: string, lotSize?: number }>}
 */
function extractActiveFnoEquities(rows, todayIst) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('[Instruments] Downloaded NSE master archive is empty.');
  }

  // Pass A: Build cash-equity metadata lookup (ISIN key -> official trading symbol & company name).
  /** @type {Map<string, { symbol: string, name: string }>} */
  const cashEquityByKey = new Map();

  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') {
      continue;
    }
    /** @type {Record<string, unknown>} */
    const row = raw;
    if (row.segment !== 'NSE_EQ') {
      continue;
    }

    const eqKey = typeof row.instrument_key === 'string' ? row.instrument_key.trim().toUpperCase() : '';
    if (!NSE_EQUITY_KEY_RE.test(eqKey)) {
      continue;
    }

    const sym = typeof row.trading_symbol === 'string' ? row.trading_symbol.trim().toUpperCase() : '';
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    if (sym && SYMBOL_RE.test(sym) && !cashEquityByKey.has(eqKey)) {
      cashEquityByKey.set(eqKey, { symbol: sym, name: name || sym });
    }
  }

  // Pass B: Identify every NSE_EQ spot underlying with active CE/PE option contracts (expiry >= todayIst).
  /** @type {Map<string, { symbol: string, name: string, instrumentKey: string, sector?: string, lotSize?: number }>} */
  const activeByKey = new Map();

  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') {
      continue;
    }
    /** @type {Record<string, unknown>} */
    const row = raw;
    if (row.segment !== 'NSE_FO') {
      continue;
    }

    const instrumentType = typeof row.instrument_type === 'string'
      ? row.instrument_type.trim().toUpperCase()
      : '';
    if (instrumentType !== 'CE' && instrumentType !== 'PE') {
      continue;
    }

    const expiryMs = Number(row.expiry);
    if (!Number.isFinite(expiryMs) || expiryMs <= 0) {
      continue;
    }
    if (getIstDateKey(expiryMs) < todayIst) {
      continue;
    }

    const underlyingKey = typeof row.underlying_key === 'string'
      ? row.underlying_key.trim().toUpperCase()
      : '';
    if (!NSE_EQUITY_KEY_RE.test(underlyingKey)) {
      continue;
    }

    const parsedLot = Number(row.lot_size);
    const validLot =
      Number.isInteger(parsedLot) && parsedLot > 0 && parsedLot <= 1_000_000
        ? parsedLot
        : undefined;

    const already = activeByKey.get(underlyingKey);
    if (already) {
      if (already.lotSize === undefined && validLot !== undefined) {
        already.lotSize = validLot;
      }
      continue;
    }

    const cashMeta = cashEquityByKey.get(underlyingKey);
    const fallbackSym = typeof row.underlying_symbol === 'string'
      ? row.underlying_symbol.trim().toUpperCase()
      : '';
    const symbol = cashMeta?.symbol || fallbackSym;
    if (!symbol || !SYMBOL_RE.test(symbol)) {
      continue;
    }

    // Preserve verified sector from active record or canonical STOCK_SECTOR_MAP; never guess unknown tickers.
    const existing = BY_KEY_MAP.get(underlyingKey) || BY_SYMBOL_MAP.get(symbol);
    const name = cashMeta?.name || existing?.name || symbol;
    const verifiedSector = existing?.sector || resolveStockSector(symbol) || undefined;

    /** @type {{ symbol: string, name: string, instrumentKey: string, sector?: string, lotSize?: number }} */
    const entry = { symbol, name, instrumentKey: underlyingKey };
    if (verifiedSector) {
      entry.sector = verifiedSector;
    }
    if (validLot !== undefined) {
      entry.lotSize = validLot;
    }

    activeByKey.set(underlyingKey, entry);
  }

  const extracted = [...activeByKey.values()].sort((a, b) => a.symbol.localeCompare(b.symbol));

  if (
    extracted.length < FNO_SYNC_SCHEDULE.MIN_VALID_STOCKS ||
    extracted.length > FNO_SYNC_SCHEDULE.MAX_VALID_STOCKS
  ) {
    throw new Error(
      `[Instruments] F&O universe sanity check failed: extracted ${extracted.length} stocks ` +
      `(expected ${FNO_SYNC_SCHEDULE.MIN_VALID_STOCKS}..${FNO_SYNC_SCHEDULE.MAX_VALID_STOCKS}).`
    );
  }

  return extracted;
}

/** @type {Promise<{ synced: boolean, changed: boolean, count: number, revision: number, pass: string, added: readonly string[], removed: readonly string[] }> | null} */
let syncInFlight = null;

/**
 * Downloads the official public Upstox NSE instrument master (no OAuth token required),
 * decompresses asynchronously off the main thread, validates active NSE F&O equity
 * underlyings + exchange lot sizes, diffs against the current catalogue, publishes
 * atomically on real changes, and persists to disk.
 *
 * @param {{ pass?: string, persistToDisk?: boolean }} [options]
 * @returns {Promise<{
 *   synced: boolean,
 *   changed: boolean,
 *   count: number,
 *   revision: number,
 *   pass: string,
 *   added: readonly string[],
 *   removed: readonly string[]
 * }>}
 */
export async function syncFnoUniverseFromUpstox({
  pass = 'manual',
  persistToDisk = true,
} = {}) {
  if (syncInFlight) {
    return syncInFlight;
  }

  syncInFlight = (async () => {
    const todayIst = getIstDateKey();
    const url = resolveNseMasterUrl();

    try {
      const { buffer: compressed } = await fetchBoundedBuffer(url, {
        headers: {
          Accept: 'application/gzip, application/octet-stream, */*',
        },
        timeoutMs: CONFIG.UPSTOX.INSTRUMENTS_DOWNLOAD_TIMEOUT_MS,
        maxBytes: MASTER_MAX_GZIP_BYTES,
      });

      const decompressed = await gunzipAsync(compressed);
      const rows = JSON.parse(decompressed.toString('utf8'));
      const activeEquities = extractActiveFnoEquities(rows, todayIst);

      const prevRevision = catalogueMeta.revision;
      const normalizedEquities = normalizeStockRows(activeEquities);
      const diff = computeStockDiff(TRACKED_STOCKS, normalizedEquities);
      const updatedMeta = replaceStockUniverse(activeEquities, {
        sourceDate: todayIst,
        updatedAt: Date.now(),
        source: 'upstox-master-sync',
        pass,
      });

      const changed = updatedMeta.revision !== prevRevision;
      if (persistToDisk) {
        saveUniverseSnapshotToDisk();
      }

      console.log(
        `[Instruments] F&O sync (${pass}) OK: ${TRACKED_STOCKS.length} stocks | ` +
        `changed=${changed} (+${diff.added.length}/-${diff.removed.length}/~${diff.metaChanged.length}) | rev=${updatedMeta.revision}.`
      );

      return {
        synced: true,
        changed,
        count: TRACKED_STOCKS.length,
        revision: updatedMeta.revision,
        pass,
        added: diff.added,
        removed: diff.removed,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      catalogueMeta = Object.freeze({
        ...catalogueMeta,
        lastSyncPass: pass,
        lastSyncError: message,
      });
      console.warn(`[Instruments] F&O sync (${pass}) failed (keeping ${TRACKED_STOCKS.length} stocks): ${message}`);
      throw err;
    }
  })().finally(() => {
    syncInFlight = null;
  });

  return syncInFlight;
}

/**
 * Starts the daily IST automated F&O universe refresh scheduler:
 *   - Restores any newer saved disk snapshot on boot.
 *   - Pass 1: 06:00 AM IST primary scan (public archive — works before daily token login).
 *   - Pass 2: 08:00 AM IST safety re-scan (catches delayed exchange master updates).
 *   - Render Cold-Start Catch-Up: runs once on boot if today's IST date is not yet verified.
 *
 * @param {{ runBootCatchUp?: boolean, persistToDisk?: boolean }} [options]
 * @returns {{
 *   stop: () => void,
 *   triggerNow: (pass?: string) => Promise<void>,
 *   getSyncState: () => {
 *     dateKey: string,
 *     primaryDone: boolean,
 *     rescanDone: boolean,
 *     bootCatchUpDone: boolean,
 *     meta: Readonly<CatalogueMeta>
 *   }
 * }}
 */
export function startDailyFnoUniverseScheduler({
  runBootCatchUp = true,
  persistToDisk = true,
} = {}) {
  loadUniverseSnapshotFromDisk();

  let activeDate = getIstDateKey();
  let primaryDone = false;
  let rescanDone = false;
  let bootCatchUpDone = false;
  let stopped = false;

  /**
   * Resets per-day pass flags whenever the IST calendar date rolls over.
   *
   * @param {string} today
   */
  function ensureDayState(today) {
    if (today !== activeDate) {
      activeDate = today;
      primaryDone = false;
      rescanDone = false;
      bootCatchUpDone = false;
    }
  }

  /**
   * Executes one scheduled pass without crashing the server loop.
   *
   * @param {'06:00-primary' | '08:00-rescan' | 'boot-catchup' | string} pass
   */
  async function executePass(pass) {
    if (stopped) {
      return;
    }
    try {
      await syncFnoUniverseFromUpstox({ pass, persistToDisk });
      if (pass === '06:00-primary') {
        primaryDone = true;
      } else if (pass === '08:00-rescan') {
        rescanDone = true;
      } else if (pass === 'boot-catchup') {
        bootCatchUpDone = true;
      }
    } catch {
      // Failure is logged and recorded in catalogueMeta; next tick or pass retries safely.
    }
  }

  function evaluateSchedule() {
    if (stopped) {
      return;
    }

    const today = getIstDateKey();
    const minutes = getIstMinutesOfDay();
    ensureDayState(today);

    // Pass 1: 06:00 AM IST – 07:59 AM IST
    if (
      !primaryDone &&
      minutes >= FNO_SYNC_SCHEDULE.PRIMARY_MINUTES_OF_DAY &&
      minutes < FNO_SYNC_SCHEDULE.RESCAN_MINUTES_OF_DAY
    ) {
      void executePass('06:00-primary');
      return;
    }

    // Pass 2: 08:00 AM IST onwards (re-scan to catch late Upstox master publishes)
    if (!rescanDone && minutes >= FNO_SYNC_SCHEDULE.RESCAN_MINUTES_OF_DAY) {
      void executePass('08:00-rescan');
    }
  }

  // Render Cold-Start Catch-Up: verify today's universe immediately if not yet synced today.
  if (runBootCatchUp && catalogueMeta.lastVerifiedDate !== activeDate) {
    const minutes = getIstMinutesOfDay();
    if (minutes >= FNO_SYNC_SCHEDULE.RESCAN_MINUTES_OF_DAY) {
      primaryDone = true;
      void executePass('08:00-rescan');
    } else if (minutes >= FNO_SYNC_SCHEDULE.PRIMARY_MINUTES_OF_DAY) {
      void executePass('06:00-primary');
    } else {
      void executePass('boot-catchup');
    }
  }

  const timer = setInterval(evaluateSchedule, FNO_SYNC_SCHEDULE.POLL_INTERVAL_MS);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
    async triggerNow(pass = 'manual') {
      await executePass(pass);
    },
    getSyncState() {
      ensureDayState(getIstDateKey());
      return {
        dateKey: activeDate,
        primaryDone,
        rescanDone,
        bootCatchUpDone,
        meta: catalogueMeta,
      };
    },
  };
}
