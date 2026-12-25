// src/DATA_HUB/MASTER_STOCKS.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/MASTER_STOCKS.ts — STEP 01 (FILE 06/19)
 * VERIFIED 218 NSE F&O SPOT EQUITIES, O(1) SYMBOLOGY & 7-TIER RANKED SEARCH
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the immutable, 100% spot-only bundled NSE F&O equity baseline
 *   synchronized with `server/INSTRUMENTS_DATA.mjs` for instant cold-boot
 *   rendering, offline fallback, sector backfill, and sub-millisecond search:
 *     - Exact 218 active NSE F&O cash-equity underlyings (`360ONE`..`ZYDUSLIFE`)
 *       stored as compact tuples `[symbol, name, isin, sector]` and hydrated
 *       once at boot into frozen `MasterInstrument` records (`NSE_EQ|INE...`).
 *     - Zero futures keys and zero fabricated `lotSize` values (`lotSize: null`
 *       until real exchange lot sizes hydrate via `/api/instruments` or
 *       `/api/market`).
 *     - Complete multi-notation O(1) symbology resolution covering canonical
 *       tickers, 8 historical NSE renames (`TATAMOTORS` -> `TMPV`, `ZOMATO` ->
 *       `ETERNAL`, etc.), exchange prefixes (`NSE:`, `NSE_EQ|`, `NSE_EQ:`),
 *       broker/Yahoo suffixes (`.NS`, `-EQ`), and raw 12-char `INE...` ISINs.
 *     - Pre-normalized 7-tier ranked search mirroring `ROUTES/INSTRUMENTS.mjs`
 *       plus board-card rollup selectors wired to `MASTER_SECTORS.ts`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./MARKET_TYPES` (`MasterInstrument`, `extractIsinFromKey`),
 *              `./MASTER_SECTORS` (`getStockSectorSlugsForBoardCard`,
 *              `resolveSectorSlug`, `slugifySector`).
 *   - Exports: `MasterStocksBaselineMeta`, `MasterStockSearchOptions`,
 *              `MasterStockSearchHit`, `MASTER_STOCKS_BASELINE_META`,
 *              `STOCK_RENAME_ALIAS_MAP`, `STOCK_SECTOR_MAP`, `MASTER_STOCKS`,
 *              `MASTER_STOCK_SPOT_KEYS`, `STOCK_BY_SYMBOL`, `STOCK_BY_KEY`,
 *              `STOCK_BY_ISIN`, `STOCK_SYMBOL_SET`, `STOCKS_BY_SECTOR_SLUG`,
 *              `resolveStockSector`, `getStockAliases`, `resolveStockSymbol`,
 *              `getMasterStock`, `hasMasterStock`, `resolveStockKey`,
 *              `resolveStockIsin`, `isMasterStockSymbol`,
 *              `getMasterStocksBySector`, `getMasterStocksByBoardCard`,
 *              `searchMasterStocksRanked`, `searchMasterStocks`.
 *   - State:   Immutable frozen arrays, Maps, Sets, and pre-lowercased search
 *              entries compiled once at module evaluation (zero mutation).
 *
 * Connected Modules:
 *   - Imports: `./MARKET_TYPES`, `./MASTER_SECTORS`
 *   - Used by: `UNIVERSE_STORE.ts`, `QUOTES_API.ts`, `MARKET_STORE.ts`,
 *              `HEADER_SHELL/`, `INTRADAY_BOOSTER/`, `STOCKS_TAB/`, and
 *              `CHART_PAGE/` via `@/DATA_HUB`.
 * ============================================================================
 */

import type { MasterInstrument } from './MARKET_TYPES';
import { extractIsinFromKey } from './MARKET_TYPES';
import {
  getStockSectorSlugsForBoardCard,
  getStockSectorSpec,
  resolveSectorSlug,
  slugifySector,
} from './MASTER_SECTORS';

export interface MasterStocksBaselineMeta {
  readonly source: 'bundled-snapshot';
  readonly sourceDate: string;
  readonly count: number;
  readonly spotOnly: true;
}

export interface MasterStockSearchOptions {
  /** Optional sector name, slug, alias, or sectoral index symbol filter. */
  readonly sector?: string | null;
  /** Maximum results to return (default: 20, capped at 50 to match server). */
  readonly limit?: number;
}

export interface MasterStockSearchHit {
  readonly item: Readonly<MasterInstrument>;
  readonly score: number;
}

/**
 * Exact 8 historical NSE F&O equity ticker renames mirrored from
 * `server/INSTRUMENTS_DATA.mjs` (`ALIAS_MAP`).
 */
export const STOCK_RENAME_ALIAS_MAP: Readonly<Record<string, string>> = Object.freeze({
  TATAMOTORS: 'TMPV',
  ZOMATO: 'ETERNAL',
  LTIM: 'LTM',
  'MCDOWELL-N': 'UNITDSPR',
  MOTHERSUMI: 'MOTHERSON',
  ICICIPRULI: 'ICICILIFE',
  GMRINFRA: 'GMRAIRPORT',
  ADANITRANS: 'ADANIENSOL',
});

type CompactStockTuple = readonly [
  symbol: string,
  name: string,
  isin: string,
  sector: string,
];

/**
 * Compact verified 218 NSE F&O spot equity baseline (`sourceDate: 2026-12-19`).
 * Hydrated once into frozen `MasterInstrument` records with `NSE_EQ|<ISIN>` keys.
 */
const MASTER_STOCK_TUPLES_PART_A: readonly CompactStockTuple[] = [
  ['360ONE', '360 ONE WAM LIMITED', 'INE466L01038', 'Financial Services'],
  ['ABB', 'ABB INDIA LIMITED', 'INE117A01022', 'Infra & Capital Goods'],
  ['ABCAPITAL', 'ADITYA BIRLA CAPITAL LTD.', 'INE674K01013', 'Financial Services'],
  ['ACUTAAS', 'ACUTAAS CHEMICALS LIMITED', 'INE00FF01025', 'Chemicals'],
  ['ADANIENSOL', 'ADANI ENERGY SOLUTION LTD', 'INE931S01010', 'Energy & Power'],
  ['ADANIENT', 'ADANI ENTERPRISES LIMITED', 'INE423A01024', 'Metals & Mining'],
  ['ADANIGREEN', 'ADANI GREEN ENERGY LTD', 'INE364U01010', 'Energy & Power'],
  ['ADANIPORTS', 'ADANI PORT & SEZ LTD', 'INE742F01042', 'Infra & Capital Goods'],
  ['ADANIPOWER', 'ADANI POWER LTD', 'INE814H01029', 'Energy & Power'],
  ['ALKEM', 'ALKEM LABORATORIES LTD.', 'INE540L01014', 'Pharma'],
  ['AMBER', 'AMBER ENTERPRISES (I) LTD', 'INE371P01015', 'Consumer Durables'],
  ['AMBUJACEM', 'AMBUJA CEMENTS LTD', 'INE079A01024', 'Cement & Construction'],
  ['ANANDRATHI', 'ANAND RATHI WEALTH LTD', 'INE463V01026', 'Financial Services'],
  ['ANGELONE', 'ANGEL ONE LIMITED', 'INE732I01021', 'Financial Services'],
  ['APARINDS', 'APAR INDUSTRIES LTD.', 'INE372A01015', 'Infra & Capital Goods'],
  ['APLAPOLLO', 'APL APOLLO TUBES LTD', 'INE702C01027', 'Metals & Mining'],
  ['APOLLOHOSP', 'APOLLO HOSPITALS ENTER. L', 'INE437A01024', 'Healthcare'],
  ['ASHOKLEY', 'ASHOK LEYLAND LTD', 'INE208A01029', 'Auto'],
  ['ASIANPAINT', 'ASIAN PAINTS LIMITED', 'INE021A01026', 'Consumer Durables'],
  ['ASTRAL', 'ASTRAL LIMITED', 'INE006I01046', 'Infra & Capital Goods'],
  ['ATHERENERG', 'ATHER ENERGY LIMITED', 'INE0LEZ01016', 'Auto'],
  ['AUBANK', 'AU SMALL FINANCE BANK LTD', 'INE949L01017', 'Private Bank'],
  ['AUROPHARMA', 'AUROBINDO PHARMA LTD', 'INE406A01037', 'Pharma'],
  ['AXISBANK', 'AXIS BANK LIMITED', 'INE238A01034', 'Private Bank'],
  ['BAJAJ-AUTO', 'BAJAJ AUTO LIMITED', 'INE917I01010', 'Auto'],
  ['BAJAJFINSV', 'BAJAJ FINSERV LTD.', 'INE918I01026', 'Financial Services'],
  ['BAJFINANCE', 'BAJAJ FINANCE LIMITED', 'INE296A01032', 'Financial Services'],
  ['BANDHANBNK', 'BANDHAN BANK LIMITED', 'INE545U01014', 'Private Bank'],
  ['BANKBARODA', 'BANK OF BARODA', 'INE028A01039', 'PSU Bank'],
  ['BANKINDIA', 'BANK OF INDIA', 'INE084A01016', 'PSU Bank'],
  ['BDL', 'BHARAT DYNAMICS LIMITED', 'INE171Z01026', 'Defence'],
  ['BEL', 'BHARAT ELECTRONICS LTD', 'INE263A01024', 'Defence'],
  ['BHARATFORG', 'BHARAT FORGE LTD', 'INE465A01025', 'Auto'],
  ['BHARTIARTL', 'BHARTI AIRTEL LIMITED', 'INE397D01024', 'Telecom'],
  ['BHEL', 'BHEL', 'INE257A01026', 'Infra & Capital Goods'],
  ['BIOCON', 'BIOCON LIMITED.', 'INE376G01013', 'Pharma'],
  ['BLUESTARCO', 'BLUE STAR LIMITED', 'INE472A01039', 'Consumer Durables'],
  ['BOSCHLTD', 'BOSCH LIMITED', 'INE323A01026', 'Auto'],
  ['BPCL', 'BHARAT PETROLEUM CORP LT', 'INE029A01011', 'Oil & Gas'],
  ['BRITANNIA', 'BRITANNIA INDUSTRIES LTD', 'INE216A01030', 'FMCG'],
  ['BSE', 'BSE LIMITED', 'INE118H01025', 'Financial Services'],
  ['CAMS', 'COMPUTER AGE MNGT SER LTD', 'INE596I01020', 'Financial Services'],
  ['CANBK', 'CANARA BANK', 'INE476A01022', 'PSU Bank'],
  ['CDSL', 'CENTRAL DEPO SER (I) LTD', 'INE736A01011', 'Financial Services'],
  ['CGPOWER', 'CG POWER AND IND SOL LTD', 'INE067A01029', 'Infra & Capital Goods'],
  ['CHOLAFIN', 'CHOLAMANDALAM IN & FIN CO', 'INE121A01024', 'Financial Services'],
  ['CIPLA', 'CIPLA LTD', 'INE059A01026', 'Pharma'],
  ['COALINDIA', 'COAL INDIA LTD', 'INE522F01014', 'Metals & Mining'],
  ['COCHINSHIP', 'COCHIN SHIPYARD LIMITED', 'INE704P01025', 'Defence'],
  ['COFORGE', 'COFORGE LIMITED', 'INE591G01025', 'IT'],
  ['COLPAL', 'COLGATE PALMOLIVE LTD.', 'INE259A01022', 'FMCG'],
  ['CONCOR', 'CONTAINER CORP OF IND LTD', 'INE111A01025', 'Services & Logistics'],
  ['COROMANDEL', 'COROMANDEL INTERNTL. LTD', 'INE169A01031', 'Chemicals'],
  ['CROMPTON', 'CROMPT GREA CON ELEC LTD', 'INE299U01018', 'Consumer Durables'],
  ['CUB', 'CITY UNION BANK LTD', 'INE491A01021', 'Private Bank'],
  ['CUMMINSIND', 'CUMMINS INDIA LTD', 'INE298A01020', 'Infra & Capital Goods'],
  ['DABUR', 'DABUR INDIA LTD', 'INE016A01026', 'FMCG'],
  ['DATAPATTNS', 'DATA PATTERNS INDIA LTD', 'INE0IX101010', 'Defence'],
  ['DELHIVERY', 'DELHIVERY LIMITED', 'INE148O01028', 'Services & Logistics'],
  ['DIVISLAB', 'DIVI S LABORATORIES LTD', 'INE361B01024', 'Pharma'],
  ['DIXON', 'DIXON TECHNO (INDIA) LTD', 'INE935N01020', 'Consumer Durables'],
  ['DLF', 'DLF LIMITED', 'INE271C01023', 'Realty'],
  ['DMART', 'AVENUE SUPERMARTS LIMITED', 'INE192R01011', 'Consumer Tech & Retail'],
  ['DRREDDY', 'DR. REDDY S LABORATORIES', 'INE089A01031', 'Pharma'],
  ['EICHERMOT', 'EICHER MOTORS LTD', 'INE066A01021', 'Auto'],
  ['ENRIN', 'SIEMENS ENERGY INDIA LTD', 'INE1NPP01017', 'Infra & Capital Goods'],
  ['ETERNAL', 'ETERNAL LIMITED', 'INE758T01015', 'Consumer Tech & Retail'],
  ['FEDERALBNK', 'FEDERAL BANK LTD', 'INE171A01029', 'Private Bank'],
  ['FORCEMOT', 'FORCE MOTORS LIMITED', 'INE451A01017', 'Auto'],
  ['FORTIS', 'FORTIS HEALTHCARE LTD', 'INE061F01013', 'Healthcare'],
  ['GAIL', 'GAIL (INDIA) LTD', 'INE129A01019', 'Oil & Gas'],
  ['GLENMARK', 'GLENMARK PHARMACEUTICALS', 'INE935A01035', 'Pharma'],
  ['GMRAIRPORT', 'GMR AIRPORTS LIMITED', 'INE776C01039', 'Infra & Capital Goods'],
  ['GODFRYPHLP', 'GODFREY PHILLIPS INDIA LT', 'INE260B01028', 'FMCG'],
  ['GODREJCP', 'GODREJ CONSUMER PRODUCTS', 'INE102D01028', 'FMCG'],
  ['GODREJPROP', 'GODREJ PROPERTIES LTD', 'INE484J01027', 'Realty'],
  ['GRASIM', 'GRASIM INDUSTRIES LTD', 'INE047A01021', 'Cement & Construction'],
  ['GVT&D', 'GE VERNOVA T&D INDIA LTD', 'INE200A01026', 'Infra & Capital Goods'],
  ['HAL', 'HINDUSTAN AERONAUTICS LTD', 'INE066F01020', 'Defence'],
  ['HAVELLS', 'HAVELLS INDIA LIMITED', 'INE176B01034', 'Consumer Durables'],
  ['HCLTECH', 'HCL TECHNOLOGIES LTD', 'INE860A01027', 'IT'],
  ['HDFCAMC', 'HDFC AMC LIMITED', 'INE127D01025', 'Financial Services'],
  ['HDFCBANK', 'HDFC BANK LTD', 'INE040A01034', 'Private Bank'],
  ['HDFCLIFE', 'HDFC LIFE INS CO LTD', 'INE795G01014', 'Financial Services'],
  ['HEROMOTOCO', 'HERO MOTOCORP LIMITED', 'INE158A01026', 'Auto'],
  ['HINDALCO', 'HINDALCO INDUSTRIES LTD', 'INE038A01020', 'Metals & Mining'],
  ['HINDPETRO', 'HINDUSTAN PETROLEUM CORP', 'INE094A01015', 'Oil & Gas'],
  ['HINDUNILVR', 'HINDUSTAN UNILEVER LTD.', 'INE030A01027', 'FMCG'],
  ['HINDZINC', 'HINDUSTAN ZINC LIMITED', 'INE267A01025', 'Metals & Mining'],
  ['HYUNDAI', 'HYUNDAI MOTOR INDIA LTD', 'INE0V6F01027', 'Auto'],
  ['ICICIBANK', 'ICICI BANK LTD.', 'INE090A01021', 'Private Bank'],
  ['ICICIGI', 'ICICI LOMBARD GIC LIMITED', 'INE765G01017', 'Financial Services'],
  ['ICICILIFE', 'ICICI LIFE INSURANCE LTD', 'INE726G01019', 'Financial Services'],
  ['IDEA', 'VODAFONE IDEA LIMITED', 'INE669E01016', 'Telecom'],
  ['IDFCFIRSTB', 'IDFC FIRST BANK LIMITED', 'INE092T01019', 'Private Bank'],
  ['INDHOTEL', 'THE INDIAN HOTELS CO. LTD', 'INE053A01029', 'Services & Logistics'],
  ['INDIANB', 'INDIAN BANK', 'INE562A01011', 'PSU Bank'],
  ['INDIGO', 'INTERGLOBE AVIATION LTD', 'INE646L01027', 'Services & Logistics'],
  ['INDUSINDBK', 'INDUSIND BANK LIMITED', 'INE095A01012', 'Private Bank'],
  ['INDUSTOWER', 'INDUS TOWERS LIMITED', 'INE121J01017', 'Telecom'],
  ['INFY', 'INFOSYS LIMITED', 'INE009A01021', 'IT'],
  ['INOXWIND', 'INOX WIND LIMITED', 'INE066P01011', 'Energy & Power'],
  ['IOC', 'INDIAN OIL CORP LTD', 'INE242A01010', 'Oil & Gas'],
  ['IRFC', 'INDIAN RAILWAY FIN CORP L', 'INE053F01010', 'Financial Services'],
  ['ITC', 'ITC LTD', 'INE154A01025', 'FMCG'],
  ['JINDALSTEL', 'JINDAL STEEL LIMITED', 'INE749A01030', 'Metals & Mining'],
  ['JIOFIN', 'JIO FIN SERVICES LTD', 'INE758E01017', 'Financial Services'],
  ['JSWENERGY', 'JSW ENERGY LIMITED', 'INE121E01018', 'Energy & Power'],
  ['JSWSTEEL', 'JSW STEEL LIMITED', 'INE019A01038', 'Metals & Mining'],
  ['JUBLFOOD', 'JUBILANT FOODWORKS LTD', 'INE797F01020', 'Consumer Tech & Retail'],
];
const MASTER_STOCK_TUPLES_PART_B: readonly CompactStockTuple[] = [
  ['KALYANKJIL', 'KALYAN JEWELLERS IND LTD', 'INE303R01014', 'Consumer Durables'],
  ['KARURVYSYA', 'KARUR VYSYA BANK LTD', 'INE036D01028', 'Private Bank'],
  ['KAYNES', 'KAYNES TECHNOLOGY IND LTD', 'INE918Z01012', 'Infra & Capital Goods'],
  ['KEI', 'KEI INDUSTRIES LTD.', 'INE878B01027', 'Infra & Capital Goods'],
  ['KFINTECH', 'KFIN TECHNOLOGIES LIMITED', 'INE138Y01010', 'Financial Services'],
  ['KOTAKBANK', 'KOTAK MAHINDRA BANK LTD', 'INE237A01036', 'Private Bank'],
  ['KPITTECH', 'KPIT TECHNOLOGIES LIMITED', 'INE04I401011', 'IT'],
  ['LAURUSLABS', 'LAURUS LABS LIMITED', 'INE947Q01028', 'Pharma'],
  ['LICHSGFIN', 'LIC HOUSING FINANCE LTD', 'INE115A01026', 'Financial Services'],
  ['LICI', 'LIFE INSURA CORP OF INDIA', 'INE0J1Y01017', 'Financial Services'],
  ['LODHA', 'LODHA DEVELOPERS LIMITED', 'INE670K01029', 'Realty'],
  ['LT', 'LARSEN & TOUBRO LTD.', 'INE018A01030', 'Infra & Capital Goods'],
  ['LTF', 'L&T FINANCE LIMITED', 'INE498L01015', 'Financial Services'],
  ['LTM', 'LTM LIMITED', 'INE214T01019', 'IT'],
  ['LUPIN', 'LUPIN LIMITED', 'INE326A01037', 'Pharma'],
  ['M&M', 'MAHINDRA & MAHINDRA LTD', 'INE101A01026', 'Auto'],
  ['MAHABANK', 'BANK OF MAHARASHTRA', 'INE457A01014', 'PSU Bank'],
  ['MANAPPURAM', 'MANAPPURAM FINANCE LTD', 'INE522D01027', 'Financial Services'],
  ['MANKIND', 'MANKIND PHARMA LIMITED', 'INE634S01028', 'Pharma'],
  ['MARICO', 'MARICO LIMITED', 'INE196A01026', 'FMCG'],
  ['MARUTI', 'MARUTI SUZUKI INDIA LTD.', 'INE585B01010', 'Auto'],
  ['MAXHEALTH', 'MAX HEALTHCARE INS LTD', 'INE027H01010', 'Healthcare'],
  ['MAZDOCK', 'MAZAGON DOCK SHIPBUIL LTD', 'INE249Z01020', 'Defence'],
  ['MCX', 'MULTI COMMODITY EXCHANGE', 'INE745G01043', 'Financial Services'],
  ['MFSL', 'MAX FINANCIAL SERV LTD', 'INE180A01020', 'Financial Services'],
  ['MOTHERSON', 'SAMVRDHNA MTHRSN INTL LTD', 'INE775A01035', 'Auto'],
  ['MOTILALOFS', 'MOTILAL OSWAL FIN LTD', 'INE338I01027', 'Financial Services'],
  ['MPHASIS', 'MPHASIS LIMITED', 'INE356A01018', 'IT'],
  ['MUTHOOTFIN', 'MUTHOOT FINANCE LIMITED', 'INE414G01012', 'Financial Services'],
  ['NAM-INDIA', 'NIPPON L I A M LTD', 'INE298J01013', 'Financial Services'],
  ['NATIONALUM', 'NATIONAL ALUMINIUM CO LTD', 'INE139A01034', 'Metals & Mining'],
  ['NAUKRI', 'INFO EDGE (I) LTD', 'INE663F01032', 'Consumer Tech & Retail'],
  ['NAVINFLUOR', 'NAVIN FLUORINE INT. LTD', 'INE048G01026', 'Chemicals'],
  ['NBCC', 'NBCC (INDIA) LIMITED', 'INE095N01031', 'Infra & Capital Goods'],
  ['NESTLEIND', 'NESTLE INDIA LIMITED', 'INE239A01024', 'FMCG'],
  ['NHPC', 'NHPC LTD', 'INE848E01016', 'Energy & Power'],
  ['NMDC', 'NMDC LTD.', 'INE584A01023', 'Metals & Mining'],
  ['NTPC', 'NTPC LTD', 'INE733E01010', 'Energy & Power'],
  ['NYKAA', 'FSN E COMMERCE VENTURES', 'INE388Y01029', 'Consumer Tech & Retail'],
  ['OBEROIRLTY', 'OBEROI REALTY LIMITED', 'INE093I01010', 'Realty'],
  ['OFSS', 'ORACLE FIN SERV SOFT LTD.', 'INE881D01027', 'IT'],
  ['OIL', 'OIL INDIA LTD', 'INE274J01014', 'Oil & Gas'],
  ['ONGC', 'OIL AND NATURAL GAS CORP.', 'INE213A01029', 'Oil & Gas'],
  ['PAGEIND', 'PAGE INDUSTRIES LTD', 'INE761H01022', 'Consumer Tech & Retail'],
  ['PATANJALI', 'PATANJALI FOODS LIMITED', 'INE619A01035', 'FMCG'],
  ['PAYTM', 'ONE 97 COMMUNICATIONS LTD', 'INE982J01020', 'Financial Services'],
  ['PERSISTENT', 'PERSISTENT SYSTEMS LTD', 'INE262H01021', 'IT'],
  ['PETRONET', 'PETRONET LNG LIMITED', 'INE347G01014', 'Oil & Gas'],
  ['PFC', 'POWER FIN CORP LTD.', 'INE134E01011', 'Financial Services'],
  ['PGEL', 'PG ELECTROPLAST LTD', 'INE457L01029', 'Consumer Durables'],
  ['PHOENIXLTD', 'THE PHOENIX MILLS LTD', 'INE211B01039', 'Realty'],
  ['PIDILITIND', 'PIDILITE INDUSTRIES LTD', 'INE318A01026', 'Chemicals'],
  ['PIIND', 'PI INDUSTRIES LTD', 'INE603J01030', 'Chemicals'],
  ['PNB', 'PUNJAB NATIONAL BANK', 'INE160A01022', 'PSU Bank'],
  ['PNBHOUSING', 'PNB HOUSING FIN LTD.', 'INE572E01012', 'Financial Services'],
  ['POLICYBZR', 'PB FINTECH LIMITED', 'INE417T01026', 'Financial Services'],
  ['POLYCAB', 'POLYCAB INDIA LIMITED', 'INE455K01017', 'Infra & Capital Goods'],
  ['POWERGRID', 'POWER GRID CORP. LTD.', 'INE752E01010', 'Energy & Power'],
  ['POWERINDIA', 'HITACHI ENERGY INDIA LTD', 'INE07Y701011', 'Infra & Capital Goods'],
  ['PREMIERENE', 'PREMIER ENERGIES LIMITED', 'INE0BS701011', 'Energy & Power'],
  ['PRESTIGE', 'PRESTIGE ESTATE LTD', 'INE811K01011', 'Realty'],
  ['RADICO', 'RADICO KHAITAN LTD', 'INE944F01028', 'FMCG'],
  ['RBLBANK', 'RBL BANK LIMITED', 'INE976G01028', 'Private Bank'],
  ['RECLTD', 'REC LIMITED', 'INE020B01018', 'Financial Services'],
  ['RELIANCE', 'RELIANCE INDUSTRIES LTD', 'INE002A01018', 'Oil & Gas'],
  ['RVNL', 'RAIL VIKAS NIGAM LIMITED', 'INE415G01027', 'Infra & Capital Goods'],
  ['SAGILITY', 'SAGILITY LIMITED', 'INE0W2G01015', 'IT'],
  ['SAIL', 'STEEL AUTHORITY OF INDIA', 'INE114A01011', 'Metals & Mining'],
  ['SBICARD', 'SBI CARDS & PAY SER LTD', 'INE018E01016', 'Financial Services'],
  ['SBILIFE', 'SBI LIFE INSURANCE CO LTD', 'INE123W01016', 'Financial Services'],
  ['SBIN', 'STATE BANK OF INDIA', 'INE062A01020', 'PSU Bank'],
  ['SHREECEM', 'SHREE CEMENT LIMITED', 'INE070A01015', 'Cement & Construction'],
  ['SHRIRAMFIN', 'SHRIRAM FINANCE LIMITED', 'INE721A01047', 'Financial Services'],
  ['SIEMENS', 'SIEMENS LTD', 'INE003A01024', 'Infra & Capital Goods'],
  ['SOLARINDS', 'SOLAR INDUSTRIES (I) LTD', 'INE343H01029', 'Defence'],
  ['SONACOMS', 'SONA BLW PRECISION FRGS L', 'INE073K01018', 'Auto'],
  ['SRF', 'SRF LTD', 'INE647A01010', 'Chemicals'],
  ['SUNPHARMA', 'SUN PHARMACEUTICAL IND L', 'INE044A01036', 'Pharma'],
  ['SUPREMEIND', 'SUPREME INDUSTRIES LTD', 'INE195A01028', 'Infra & Capital Goods'],
  ['SUZLON', 'SUZLON ENERGY LIMITED', 'INE040H01021', 'Energy & Power'],
  ['SWIGGY', 'SWIGGY LIMITED', 'INE00H001014', 'Consumer Tech & Retail'],
  ['SYRMA', 'SYRMA SGS TECHNOLOGY LTD', 'INE0DYJ01015', 'Infra & Capital Goods'],
  ['TATACONSUM', 'TATA CONSUMER PRODUCT LTD', 'INE192A01025', 'FMCG'],
  ['TATAELXSI', 'TATA ELXSI LIMITED', 'INE670A01012', 'IT'],
  ['TATAPOWER', 'TATA POWER CO LTD', 'INE245A01021', 'Energy & Power'],
  ['TATASTEEL', 'TATA STEEL LIMITED', 'INE081A01020', 'Metals & Mining'],
  ['TCS', 'TATA CONSULTANCY SERV LT', 'INE467B01029', 'IT'],
  ['TECHM', 'TECH MAHINDRA LIMITED', 'INE669C01036', 'IT'],
  ['TIINDIA', 'TUBE INVEST OF INDIA LTD', 'INE974X01010', 'Auto'],
  ['TITAN', 'TITAN COMPANY LIMITED', 'INE280A01028', 'Consumer Durables'],
  ['TMPV', 'TATA MOTORS PASS VEH LTD', 'INE155A01022', 'Auto'],
  ['TORNTPHARM', 'TORRENT PHARMACEUTICALS L', 'INE685A01028', 'Pharma'],
  ['TRENT', 'TRENT LTD', 'INE849A01020', 'Consumer Tech & Retail'],
  ['TVSMOTOR', 'TVS MOTOR COMPANY LTD', 'INE494B01023', 'Auto'],
  ['UJJIVANSFB', 'UJJIVAN SMALL FINANC BANK', 'INE551W01018', 'Private Bank'],
  ['ULTRACEMCO', 'ULTRATECH CEMENT LIMITED', 'INE481G01011', 'Cement & Construction'],
  ['UNIONBANK', 'UNION BANK OF INDIA', 'INE692A01016', 'PSU Bank'],
  ['UNITDSPR', 'UNITED SPIRITS LIMITED', 'INE854D01024', 'FMCG'],
  ['UNOMINDA', 'UNO MINDA LIMITED', 'INE405E01023', 'Auto'],
  ['UPL', 'UPL LIMITED', 'INE628A01036', 'Chemicals'],
  ['VBL', 'VARUN BEVERAGES LIMITED', 'INE200M01039', 'FMCG'],
  ['VEDL', 'VEDANTA LIMITED', 'INE205A01025', 'Metals & Mining'],
  ['VMM', 'VISHAL MEGA MART LIMITED', 'INE01EA01019', 'Consumer Tech & Retail'],
  ['VOLTAS', 'VOLTAS LTD', 'INE226A01021', 'Consumer Durables'],
  ['WAAREEENER', 'WAAREE ENERGIES LIMITED', 'INE377N01017', 'Energy & Power'],
  ['WIPRO', 'WIPRO LTD', 'INE075A01022', 'IT'],
  ['YESBANK', 'YES BANK LIMITED', 'INE528G01035', 'Private Bank'],
  ['ZYDUSLIFE', 'ZYDUS LIFESCIENCES LTD', 'INE010B01027', 'Pharma'],
];

const EMPTY_ALIASES: readonly string[] = Object.freeze([]);
const EMPTY_STOCKS: readonly Readonly<MasterInstrument>[] = Object.freeze([]);

/** Reverse-grouped historical rename aliases per canonical stock symbol. */
const ALIASES_BY_STOCK_SYMBOL: ReadonlyMap<string, readonly string[]> = (() => {
  const grouped = new Map<string, string[]>();
  for (const [alias, target] of Object.entries(STOCK_RENAME_ALIAS_MAP)) {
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

interface StockSearchEntry {
  readonly item: Readonly<MasterInstrument>;
  readonly symbolLower: string;
  readonly symbolCompact: string;
  readonly nameLower: string;
  readonly sectorLower: string;
  readonly aliasesLower: readonly string[];
  readonly nameWords: readonly string[];
  readonly haystack: string;
}

/** Single-pass boot hydration compiling all O(1) maps, sector buckets & search entries. */
const HYDRATED = (() => {
  const records: Readonly<MasterInstrument>[] = [];
  const sectorRecord: Record<string, string> = {};
  const bySymbol = new Map<string, Readonly<MasterInstrument>>();
  const byKey = new Map<string, Readonly<MasterInstrument>>();
  const byIsin = new Map<string, Readonly<MasterInstrument>>();
  const symbolSet = new Set<string>();
  const sectorBuckets = new Map<string, Readonly<MasterInstrument>[]>();
  const spotKeys: string[] = [];
  const searchEntries: StockSearchEntry[] = [];

  const allTuples: readonly CompactStockTuple[] = [
    ...MASTER_STOCK_TUPLES_PART_A,
    ...MASTER_STOCK_TUPLES_PART_B,
  ];

  for (const [rawSym, rawName, rawIsin, rawSector] of allTuples) {
    const symbol = rawSym.trim().toUpperCase();
    const name = rawName.trim();
    const isin = rawIsin.trim().toUpperCase();
    const sector = rawSector.trim();
    const sectorSlug = slugifySector(sector);
    const instrumentKey = `NSE_EQ|${isin}`;
    const aliases = ALIASES_BY_STOCK_SYMBOL.get(symbol) ?? EMPTY_ALIASES;

    const item: Readonly<MasterInstrument> = Object.freeze({
      symbol,
      name,
      instrumentKey,
      isIndex: false,
      category: 'stock' as const,
      sector,
      sectorSlug,
      lotSize: null,
      exchange: 'NSE',
      aliases,
    });

    records.push(item);
    sectorRecord[symbol] = sector;
    bySymbol.set(symbol, item);
    byKey.set(instrumentKey, item);
    byKey.set(`NSE_EQ:${isin}`, item);
    byIsin.set(isin, item);
    symbolSet.add(symbol);
    spotKeys.push(instrumentKey);

    let bucket = sectorBuckets.get(sectorSlug);
    if (!bucket) {
      bucket = [];
      sectorBuckets.set(sectorSlug, bucket);
    }
    bucket.push(item);

    const symbolLower = symbol.toLowerCase();
    const symbolCompact = symbolLower.replace(/[^a-z0-9&]+/g, '');
    const nameLower = name.toLowerCase();
    const sectorLower = sector.toLowerCase();
    const aliasesLower = aliases.map((a) => a.toLowerCase());
    const nameWords = nameLower.split(/[^a-z0-9&]+/).filter(Boolean);
    const haystack = [symbolLower, nameLower, sectorLower, ...aliasesLower]
      .filter(Boolean)
      .join(' ');

    searchEntries.push({
      item,
      symbolLower,
      symbolCompact,
      nameLower,
      sectorLower,
      aliasesLower,
      nameWords,
      haystack,
    });
  }

  const frozenBySector = new Map<string, readonly Readonly<MasterInstrument>[]>();
  for (const [slug, list] of sectorBuckets.entries()) {
    list.sort((a, b) => a.symbol.localeCompare(b.symbol));
    frozenBySector.set(slug, Object.freeze(list));
  }

  return {
    records: Object.freeze(records),
    sectorMap: Object.freeze(sectorRecord) as Readonly<Record<string, string>>,
    bySymbol: bySymbol as ReadonlyMap<string, Readonly<MasterInstrument>>,
    byKey: byKey as ReadonlyMap<string, Readonly<MasterInstrument>>,
    byIsin: byIsin as ReadonlyMap<string, Readonly<MasterInstrument>>,
    symbolSet: symbolSet as ReadonlySet<string>,
    bySectorSlug: frozenBySector as ReadonlyMap<
      string,
      readonly Readonly<MasterInstrument>[]
    >,
    spotKeys: Object.freeze(spotKeys),
    searchEntries: Object.freeze(searchEntries),
  };
})();

/** Provenance metadata for the bundled 218-stock baseline snapshot. */
export const MASTER_STOCKS_BASELINE_META: Readonly<MasterStocksBaselineMeta> =
  Object.freeze({
    source: 'bundled-snapshot',
    sourceDate: '2026-12-19',
    count: HYDRATED.records.length,
    spotOnly: true,
  });

/** Exact 218 frozen spot-equity `MasterInstrument` records sorted alphabetically. */
export const MASTER_STOCKS: readonly Readonly<MasterInstrument>[] = HYDRATED.records;

/** Canonical verified stock -> primary sector dictionary matching backend `STOCK_SECTOR_MAP`. */
export const STOCK_SECTOR_MAP: Readonly<Record<string, string>> = HYDRATED.sectorMap;

/** Deduplicated list of all 218 `NSE_EQ|INE...` spot keys in the baseline. */
export const MASTER_STOCK_SPOT_KEYS: readonly string[] = HYDRATED.spotKeys;

/** O(1) lookup by uppercase canonical NSE symbol. */
export const STOCK_BY_SYMBOL: ReadonlyMap<string, Readonly<MasterInstrument>> =
  HYDRATED.bySymbol;

/** O(1) lookup by uppercase Upstox key (`NSE_EQ|INE...` and `NSE_EQ:INE...`). */
export const STOCK_BY_KEY: ReadonlyMap<string, Readonly<MasterInstrument>> =
  HYDRATED.byKey;

/** O(1) lookup by uppercase 12-char ISIN (`INE...`). */
export const STOCK_BY_ISIN: ReadonlyMap<string, Readonly<MasterInstrument>> =
  HYDRATED.byIsin;

/** O(1) membership set of all 218 bundled stock symbols. */
export const STOCK_SYMBOL_SET: ReadonlySet<string> = HYDRATED.symbolSet;

/** O(1) lookup of sorted baseline stocks grouped by canonical `sectorSlug`. */
export const STOCKS_BY_SECTOR_SLUG: ReadonlyMap<
  string,
  readonly Readonly<MasterInstrument>[]
> = HYDRATED.bySectorSlug;
const MAX_SEARCH_LIMIT = 50;
const DEFAULT_SEARCH_LIMIT = 20;
const MAX_QUERY_LENGTH = 64;

/**
 * Returns the verified canonical primary sector for a stock symbol (including
 * historical rename aliases), or `null` if unknown.
 */
export function resolveStockSector(symbol: unknown): string | null {
  if (typeof symbol !== 'string' || !symbol.trim()) {
    return null;
  }
  const upper = symbol.trim().toUpperCase();
  if (Object.hasOwn(STOCK_SECTOR_MAP, upper)) {
    return STOCK_SECTOR_MAP[upper] ?? null;
  }
  if (Object.hasOwn(STOCK_RENAME_ALIAS_MAP, upper)) {
    const target = STOCK_RENAME_ALIAS_MAP[upper];
    if (target && Object.hasOwn(STOCK_SECTOR_MAP, target)) {
      return STOCK_SECTOR_MAP[target] ?? null;
    }
  }
  return null;
}

/**
 * Returns the frozen list of historical rename aliases for a canonical stock symbol.
 */
export function getStockAliases(symbol: unknown): readonly string[] {
  if (typeof symbol !== 'string' || !symbol.trim()) {
    return EMPTY_ALIASES;
  }
  return ALIASES_BY_STOCK_SYMBOL.get(symbol.trim().toUpperCase()) ?? EMPTY_ALIASES;
}

/**
 * Resolves a stock input across canonical symbols, 8 historical NSE renames,
 * Upstox spot keys (`NSE_EQ|INE...` / `NSE_EQ:INE...`), raw `INE...` ISINs,
 * and broker/Yahoo notations (`NSE:RELIANCE`, `RELIANCE.NS`, `RELIANCE-EQ`).
 */
export function resolveStockSymbol(query: unknown): string | null {
  if (typeof query !== 'string' || !query.trim()) {
    return null;
  }

  const upper = query.trim().toUpperCase();

  if (STOCK_BY_SYMBOL.has(upper)) {
    return upper;
  }

  if (Object.hasOwn(STOCK_RENAME_ALIAS_MAP, upper)) {
    const target = STOCK_RENAME_ALIAS_MAP[upper];
    if (target && STOCK_BY_SYMBOL.has(target)) {
      return target;
    }
  }

  const byKey = STOCK_BY_KEY.get(upper);
  if (byKey) {
    return byKey.symbol;
  }

  const byIsin = STOCK_BY_ISIN.get(upper);
  if (byIsin) {
    return byIsin.symbol;
  }

  const cleaned = upper
    .replace(/^(NSE|BSE):/, '')
    .replace(/^(NSE_EQ|BSE_EQ)[|:]/, '')
    .replace(/\.(NS|BO)$/, '')
    .replace(/-(EQ|BE|BL|SM)$/, '')
    .trim();

  if (STOCK_BY_SYMBOL.has(cleaned)) {
    return cleaned;
  }

  const cleanedIsin = STOCK_BY_ISIN.get(cleaned);
  if (cleanedIsin) {
    return cleanedIsin.symbol;
  }

  if (Object.hasOwn(STOCK_RENAME_ALIAS_MAP, cleaned)) {
    const target = STOCK_RENAME_ALIAS_MAP[cleaned];
    if (target && STOCK_BY_SYMBOL.has(target)) {
      return target;
    }
  }

  return null;
}

/**
 * Returns the frozen `MasterInstrument` record for any stock symbol, alias,
 * Upstox spot key, or ISIN, or `undefined` if not in the bundled baseline.
 */
export function getMasterStock(
  symbolOrKey: unknown
): Readonly<MasterInstrument> | undefined {
  const sym = resolveStockSymbol(symbolOrKey);
  return sym ? STOCK_BY_SYMBOL.get(sym) : undefined;
}

/** Returns true if the input resolves to a stock in the bundled baseline. */
export function hasMasterStock(symbolOrKey: unknown): boolean {
  return getMasterStock(symbolOrKey) !== undefined;
}

/** Resolves the canonical `NSE_EQ|INE...` Upstox spot key for a stock query. */
export function resolveStockKey(symbolOrKey: unknown): string | null {
  return getMasterStock(symbolOrKey)?.instrumentKey ?? null;
}

/** Resolves the canonical 12-char `INE...` ISIN for a stock query. */
export function resolveStockIsin(symbolOrKey: unknown): string | null {
  const key = resolveStockKey(symbolOrKey);
  return key ? extractIsinFromKey(key) : null;
}

/** Returns true if the input resolves to a bundled NSE F&O stock symbol. */
export function isMasterStockSymbol(symbol: unknown): boolean {
  const resolved = resolveStockSymbol(symbol);
  return resolved !== null && STOCK_SYMBOL_SET.has(resolved);
}

/**
 * Returns all baseline stocks belonging to a canonical stock sector (accepts
 * sector names, slugs, or aliases like `"Oil & Gas"`, `"oil-and-gas"`, `"nbfc"`).
 */
export function getMasterStocksBySector(
  sectorOrSlug: unknown
): readonly Readonly<MasterInstrument>[] {
  const resolvedSlug =
    resolveSectorSlug(sectorOrSlug) ?? slugifySector(sectorOrSlug);
  if (!resolvedSlug) {
    return EMPTY_STOCKS;
  }
  return STOCKS_BY_SECTOR_SLUG.get(resolvedSlug) ?? EMPTY_STOCKS;
}

/**
 * Returns all baseline stocks rolled up under a 22-sector board card (e.g.
 * `NIFTY_COMMODITIES` returns both `Cement & Construction` and `Chemicals`;
 * `NIFTY_SERVICES` returns both `Services & Logistics` and `Telecom`).
 */
export function getMasterStocksByBoardCard(
  indexOrSlug: unknown
): readonly Readonly<MasterInstrument>[] {
  const slugs = getStockSectorSlugsForBoardCard(indexOrSlug);
  if (slugs.length === 0) {
    return EMPTY_STOCKS;
  }

  if (slugs.length === 1) {
    const singleSlug = slugs[0];
    return singleSlug ? (STOCKS_BY_SECTOR_SLUG.get(singleSlug) ?? EMPTY_STOCKS) : EMPTY_STOCKS;
  }

  const seen = new Set<string>();
  const combined: Readonly<MasterInstrument>[] = [];
  for (const slug of slugs) {
    const bucket = STOCKS_BY_SECTOR_SLUG.get(slug);
    if (!bucket) {
      continue;
    }
    for (const item of bucket) {
      if (!seen.has(item.symbol)) {
        seen.add(item.symbol);
        combined.push(item);
      }
    }
  }

  combined.sort((a, b) => a.symbol.localeCompare(b.symbol));
  return Object.freeze(combined);
}

/**
 * Pure 7-tier ranked search across the pre-normalized 218-stock index,
 * mirroring `server/ROUTES/INSTRUMENTS.mjs` `rankInstrumentSearch()`:
 *   1000 exact symbol -> 900 resolved rename/ISIN/key -> 750 symbol prefix ->
 *   600 alias prefix -> 400 name word start -> 200 substring -> 180 multi-token.
 */
export function searchMasterStocksRanked(
  rawQuery: string,
  options?: MasterStockSearchOptions
): readonly MasterStockSearchHit[] {
  const q =
    typeof rawQuery === 'string'
      ? rawQuery.trim().slice(0, MAX_QUERY_LENGTH)
      : '';
  const limit = Math.max(
    1,
    Math.min(
      MAX_SEARCH_LIMIT,
      typeof options?.limit === 'number' && Number.isFinite(options.limit)
        ? Math.floor(options.limit)
        : DEFAULT_SEARCH_LIMIT
    )
  );

  // Optional sector or board-card filter (exact child sector stays exact; board cards roll up)
  let allowedSectorSlugs: ReadonlySet<string> | null = null;
  if (typeof options?.sector === 'string' && options.sector.trim()) {
    const exactStockSector = getStockSectorSpec(options.sector);
    const set = new Set<string>();
    if (exactStockSector) {
      set.add(exactStockSector.slug);
    } else {
      const rolledSlugs = getStockSectorSlugsForBoardCard(options.sector);
      const directSlug =
        resolveSectorSlug(options.sector) ?? slugifySector(options.sector);
      for (const s of rolledSlugs) {
        set.add(s);
      }
      if (directSlug) {
        set.add(directSlug);
      }
    }
    if (set.size > 0) {
      allowedSectorSlugs = set;
    }
  }

  if (!q) {
    const baseline = allowedSectorSlugs
      ? MASTER_STOCKS.filter(
          (item) =>
            item.sectorSlug !== null &&
            item.sectorSlug !== undefined &&
            allowedSectorSlugs!.has(item.sectorSlug)
        )
      : MASTER_STOCKS;
    return baseline.slice(0, limit).map((item) => ({ item, score: 100 }));
  }

  const qLower = q.toLowerCase();
  const qCompact = qLower.replace(/[^a-z0-9&]+/g, '');
  const qTokens = qLower.split(/\s+/).filter((t) => t.length >= 2);
  const resolvedSym = resolveStockSymbol(q);

  const matches: MasterStockSearchHit[] = [];

  for (const entry of HYDRATED.searchEntries) {
    const item = entry.item;
    if (
      allowedSectorSlugs &&
      (!item.sectorSlug || !allowedSectorSlugs.has(item.sectorSlug))
    ) {
      continue;
    }

    let score = 0;

    if (entry.symbolLower === qLower) {
      score = 1_000;
    } else if (resolvedSym !== null && item.symbol === resolvedSym) {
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
    } else if (
      entry.nameLower.startsWith(qLower) ||
      entry.nameWords.some((w) => w.startsWith(qLower))
    ) {
      score = 400;
    } else if (
      entry.symbolLower.includes(qLower) ||
      entry.nameLower.includes(qLower) ||
      (entry.sectorLower && entry.sectorLower.includes(qLower)) ||
      entry.aliasesLower.some((a) => a.includes(qLower))
    ) {
      score = 200;
    } else if (
      qTokens.length >= 2 &&
      qTokens.every((tok) => entry.haystack.includes(tok))
    ) {
      score = 180;
    }

    if (score > 0) {
      matches.push({ item, score });
    }
  }

  matches.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    if (a.item.symbol.length !== b.item.symbol.length) {
      return a.item.symbol.length - b.item.symbol.length;
    }
    return a.item.symbol.localeCompare(b.item.symbol);
  });

  return matches.slice(0, limit);
}

/**
 * Convenience wrapper returning ranked `MasterInstrument` records directly for
 * UI dropdowns and quick-pick search bars.
 */
export function searchMasterStocks(
  rawQuery: string,
  options?: MasterStockSearchOptions
): readonly Readonly<MasterInstrument>[] {
  return searchMasterStocksRanked(rawQuery, options).map((hit) => hit.item);
}
