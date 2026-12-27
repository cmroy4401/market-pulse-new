// src/SHARED_LIB/LOGOS/LOGO_MANIFEST.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/LOGOS/LOGO_MANIFEST.ts — STEP 02 (FILE 16/37)
 * ZERO-FETCH LOCAL BRAND LOGO REGISTRY, ASSET STATE CACHE & BOUNDED PRELOADER
 * ============================================================================
 *
 * Single Responsibility:
 *   Serve as the self-contained, synchronous local logo asset registry and
 *   decode/failure state authority for Stock Pulse (`public/brand/underlyings/`):
 *     - Zero runtime HTTP fetch to `manifest.json` (eliminates first-paint
 *       waterfall and Cloudflare-Pages-vs-Render split-origin 404 failures).
 *     - Embeds all 188 verified local image asset filenames (`9` indices +
 *       `179` F&O stocks) with strict OWASP filename validation, Vite
 *       `BASE_URL` subpath awareness, and RFC-3986 `encodeURIComponent()` URL
 *       assembly (keeping `GVT&D.png` and `M&M.svg` 100% URL-safe).
 *     - Delegates canonical symbology to `DATA_HUB` (`resolveUniverseSymbol`
 *       & `resolveUniverseQuoteSymbol`) with bidirectional historical rename
 *       support (`ICICILIFE` <-> `ICICIPRULI.ico`, `ETERNAL` <-> `ZOMATO`,
 *       `TMPV` <-> `TATAMOTORS`, `NIFTY_FIN_SERVICE` -> `FINNIFTY`).
 *     - Separates tearing-free React 19 `useSyncExternalStore` snapshots
 *       (`getLogoManifestSnapshot()` — strictly reactive fields) from
 *       imperative decode telemetry (`getLogoManifestStats()`) to prevent
 *       O(N^2) badge re-render storms and snapshot tearing.
 *     - Implements bounded LRU loaded/failed URL tracking, ref-counted shared
 *       preload abort protection, SVG-aware dimension validation, per-image
 *       preload timeout guards (`<= 4` workers), runtime `registerLogoEntries()`,
 *       and deterministic `disposeLogoManifest()` teardown.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `../../DATA_HUB` barrel (`getUniverseInstrument`,
 *              `resolveUniverseSymbol`, `resolveUniverseQuoteSymbol`,
 *              `isAbortError`) and `import.meta.env.BASE_URL`.
 *   - Exports: Types (`LogoAssetKind`, `LogoAssetFormat`, `LogoAssetStatus`,
 *              `UnderlyingLogoEntry`, `UnderlyingLogo`, `LogoManifestSnapshot`,
 *              `LogoManifestStats`, `PreloadLogosOptions`,
 *              `PreloadLogosResult`, `RegisterLogoInput`), constants
 *              (`LOGO_BASE_PATH`, `LOGO_MANIFEST_PATH`), resolvers
 *              (`resolveLogoBasePath`, `buildLogoAssetUrl`,
 *              `loadUnderlyingLogos`, `getLogoEntry`, `hasLogoEntry`,
 *              `underlyingLogoUrl`, `getAllLogoSymbols`), asset-state cache
 *              (`getLogoAssetStatus`, `isLogoUrlLoaded`, `markLogoUrlLoaded`,
 *              `markLogoUrlFailed`, `isLogoUrlFailed`, `clearFailedLogoUrls`,
 *              `clearLogoAssetCache`), store & telemetry
 *              (`isLogoManifestLoaded`, `getLogoCount`,
 *              `getLogoManifestVersion`, `getLogoManifestSnapshot`,
 *              `getLogoManifestStats`, `subscribeLogoManifest`), preloader &
 *              lifecycle (`preloadUnderlyingLogos`, `registerLogoEntries`,
 *              `disposeLogoManifest`).
 *   - State:   Compiled O(1) entry map, bounded LRU loaded/failed URL sets,
 *              ref-counted in-flight preload map, reactive frozen snapshot
 *              cache, and subscriber set (all reset via `disposeLogoManifest()`).
 *
 * Connected Modules:
 *   - Imports: `../../DATA_HUB` (barrel only — zero deep imports).
 *   - Used by: `STOCK_LOGO_BADGE.tsx`, `LOGOS/index.ts`, `HEADER_SHELL/`,
 *              `INTRADAY_BOOSTER/`, `STOCKS_TAB/`, `CHART_PAGE/`, and
 *              `src/SHARED_LIB/index.ts`.
 * ============================================================================
 */

import {
  getUniverseInstrument,
  isAbortError,
  resolveUniverseQuoteSymbol,
  resolveUniverseSymbol,
} from '../../DATA_HUB';

export type LogoAssetKind = 'index' | 'stock';
export type LogoAssetFormat = 'svg' | 'png' | 'jpg' | 'webp' | 'ico';
export type LogoAssetStatus = 'idle' | 'loading' | 'loaded' | 'failed';

export interface UnderlyingLogoEntry {
  readonly file: string;
  readonly name: string;
  readonly kind?: LogoAssetKind;
  readonly format: LogoAssetFormat;
}

/** Backward-compatible type alias preserved for legacy consumers. */
export type UnderlyingLogo = UnderlyingLogoEntry;

/**
 * Tearing-free reactive snapshot for React 19 `useSyncExternalStore`.
 * Strictly contains fields mutated only on `notifyListeners()` transitions.
 */
export interface LogoManifestSnapshot {
  readonly version: number;
  readonly loaded: true;
  readonly totalEntries: number;
  readonly failedUrlCount: number;
}

/**
 * Imperative non-reactive diagnostics snapshot including live decode & worker
 * counters (call outside `useSyncExternalStore` to avoid O(N^2) re-renders).
 */
export interface LogoManifestStats extends LogoManifestSnapshot {
  readonly loadedUrlCount: number;
  readonly inFlightCount: number;
}

export interface PreloadLogosOptions {
  /** Max concurrent image decode workers (clamped to `1..4`). Default: `4`. */
  readonly concurrency?: number;
  /** Per-image timeout ceiling in ms (clamped to `1_000..30_000`). Default: `10_000`. */
  readonly timeoutMs?: number;
  /** Optional cancellation signal aborting this caller's wait cleanly. */
  readonly signal?: AbortSignal;
}

export interface PreloadLogosResult {
  readonly requested: number;
  readonly loaded: number;
  readonly skipped: number;
  readonly failed: number;
  readonly aborted: boolean;
}

export interface RegisterLogoInput {
  readonly symbol: string;
  readonly file: string;
  readonly name?: string;
  readonly kind?: LogoAssetKind;
}

/** Static public directory hosting verified local logo images. */
export const LOGO_BASE_PATH = '/brand/underlyings';

/** Preserved path constant for diagnostic reference (zero runtime network fetch). */
export const LOGO_MANIFEST_PATH = `${LOGO_BASE_PATH}/manifest.json`;

const SAFE_FILENAME_RE = /^[A-Za-z0-9._&()-]+\.(svg|png|jpe?g|webp|ico)$/i;
const MAX_ASSET_STATE_ENTRIES = 500;
const MAX_PRELOAD_WORKERS = 4;
const DEFAULT_PRELOAD_TIMEOUT_MS = 10_000;
const MIN_PRELOAD_TIMEOUT_MS = 1_000;
const MAX_PRELOAD_TIMEOUT_MS = 30_000;

type EmbeddedLogoTuple = readonly [
  symbol: string,
  file: string,
  name: string,
  kind: LogoAssetKind,
];

/**
 * Verified local logo assets present inside `public/brand/underlyings/` (Part A:
 * 9 indices + A..M stocks). Never includes fabricated or unverified filenames.
 */
const EMBEDDED_LOGO_TUPLES_PART_A: readonly EmbeddedLogoTuple[] = [
  // Verified Index Logos (9)
  ['NIFTY', 'nifty-50-logo.svg', 'Nifty 50', 'index'],
  ['BANKNIFTY', 'nse-indices-logo.png', 'Nifty Bank', 'index'],
  ['FINNIFTY', 'nse-indices-logo.png', 'Nifty Fin Service', 'index'],
  ['MIDCPNIFTY', 'nse-indices-logo.png', 'NIFTY MID SELECT', 'index'],
  ['NIFTYNXT50', 'nse-indices-logo.png', 'Nifty Next 50', 'index'],
  ['SENSEX', 'SENSEX.svg', 'Sensex', 'index'],
  ['BANKEX', 'BANKEX.svg', 'Bankex', 'index'],
  ['FOCIT', 'FOCIT.svg', 'FOCIT', 'index'],
  ['SENSEX50', 'SENSEX50.svg', 'Sensex 50', 'index'],

  // Verified Stock Logos (360ONE .. MUTHOOTFIN)
  ['360ONE', '360ONE.png', '360 One Wealth Asset Mgmt', 'stock'],
  ['ABB', 'ABB.ico', 'ABB India', 'stock'],
  ['ABCAPITAL', 'ABCAPITAL.png', 'Aditya Birla Capital', 'stock'],
  ['ADANIENSOL', 'ADANIENSOL.jpg', 'Adani Energy Solutions', 'stock'],
  ['ADANIENT', 'ADANIENT.svg', 'Adani Enterprises', 'stock'],
  ['ADANIGREEN', 'ADANIGREEN.png', 'Adani Green Energy', 'stock'],
  ['ADANIPORTS', 'ADANIPORTS.svg', 'Adani Ports & SEZ', 'stock'],
  ['ADANIPOWER', 'ADANIPOWER.svg', 'Adani Power', 'stock'],
  ['ALKEM', 'ALKEM.svg', 'Alkem Laboratories', 'stock'],
  ['AMBUJACEM', 'AMBUJACEM.svg', 'Ambuja Cements', 'stock'],
  ['ANGELONE', 'ANGELONE.png', 'Angel One', 'stock'],
  ['APLAPOLLO', 'APLAPOLLO.png', 'APL Apollo Tubes', 'stock'],
  ['ASHOKLEY', 'ASHOKLEY.jpg', 'Ashok Leyland', 'stock'],
  ['ASIANPAINT', 'ASIANPAINT.svg', 'Asian Paints', 'stock'],
  ['AUBANK', 'AUBANK.png', 'AU Small Finance Bank', 'stock'],
  ['AUROPHARMA', 'AUROPHARMA.png', 'Aurobindo Pharma', 'stock'],
  ['AXISBANK', 'AXISBANK.svg', 'Axis Bank', 'stock'],
  ['BAJAJ-AUTO', 'BAJAJ-AUTO.svg', 'Bajaj Auto', 'stock'],
  ['BAJAJFINSV', 'BAJAJFINSV.jpg', 'Bajaj Finserv', 'stock'],
  ['BAJFINANCE', 'BAJFINANCE.svg', 'Bajaj Finance', 'stock'],
  ['BANDHANBNK', 'BANDHANBNK.svg', 'Bandhan Bank', 'stock'],
  ['BANKBARODA', 'BANKBARODA.svg', 'Bank of Baroda', 'stock'],
  ['BANKINDIA', 'BANKINDIA.png', 'Bank of India', 'stock'],
  ['BDL', 'BDL.png', 'Bharat Dynamics', 'stock'],
  ['BEL', 'BEL.jpg', 'Bharat Electronics', 'stock'],
  ['BHARATFORG', 'BHARATFORG.svg', 'Bharat Forge', 'stock'],
  ['BHARTIARTL', 'BHARTIARTL.svg', 'Bharti Airtel', 'stock'],
  ['BHEL', 'BHEL.svg', 'Bharat Heavy Electricals', 'stock'],
  ['BIOCON', 'BIOCON.svg', 'Biocon', 'stock'],
  ['BLUESTARCO', 'BLUESTARCO.ico', 'Blue Star', 'stock'],
  ['BOSCHLTD', 'BOSCHLTD.svg', 'Bosch', 'stock'],
  ['BPCL', 'BPCL.png', 'Bharat Petroleum Corp.', 'stock'],
  ['BRITANNIA', 'BRITANNIA.png', 'Britannia Industries', 'stock'],
  ['BSE', 'BSE.svg', 'BSE', 'stock'],
  ['CAMS', 'CAMS.svg', 'Computer Age Management Services', 'stock'],
  ['CANBK', 'CANBK.png', 'Canara Bank', 'stock'],
  ['CDSL', 'CDSL.svg', 'Central Depository Services', 'stock'],
  ['CHOLAFIN', 'CHOLAFIN.svg', 'Cholamandalam Investment', 'stock'],
  ['CIPLA', 'CIPLA.svg', 'Cipla', 'stock'],
  ['COALINDIA', 'COALINDIA.svg', 'Coal India', 'stock'],
  ['COCHINSHIP', 'COCHINSHIP.png', 'Cochin Shipyard', 'stock'],
  ['COFORGE', 'COFORGE.png', 'Coforge', 'stock'],
  ['CONCOR', 'CONCOR.ico', 'Container Corp. of India', 'stock'],
  ['CROMPTON', 'CROMPTON.svg', 'Crompton Greaves Consumer', 'stock'],
  ['CUMMINSIND', 'CUMMINSIND.png', 'Cummins India', 'stock'],
  ['DABUR', 'DABUR.png', 'Dabur India', 'stock'],
  ['DALBHARAT', 'DALBHARAT.svg', 'Dalmia Bharat', 'stock'],
  ['DELHIVERY', 'DELHIVERY.svg', 'Delhivery', 'stock'],
  ['DIVISLAB', 'DIVISLAB.svg', "Divi's Laboratories", 'stock'],
  ['DIXON', 'DIXON.png', 'Dixon Technologies India', 'stock'],
  ['DLF', 'DLF.png', 'DLF', 'stock'],
  ['DRREDDY', 'DRREDDY.svg', "Dr Reddy's Laboratories", 'stock'],
  ['EICHERMOT', 'EICHERMOT.svg', 'Eicher Motors', 'stock'],
  ['ETERNAL', 'ETERNAL.png', 'Eternal (Zomato)', 'stock'],
  ['FEDERALBNK', 'FEDERALBNK.svg', 'Federal Bank', 'stock'],
  ['FORCEMOT', 'FORCEMOT.svg', 'Force Motors', 'stock'],
  ['FORTIS', 'FORTIS.svg', 'Fortis Healthcare', 'stock'],
  ['GLENMARK', 'GLENMARK.png', 'Glenmark Pharma', 'stock'],
  ['GMRAIRPORT', 'GMRAIRPORT.png', 'GMR Airports Infra', 'stock'],
  ['GODFRYPHLP', 'GODFRYPHLP.png', 'Godfrey Phillips India', 'stock'],
  ['GODREJCP', 'GODREJCP.png', 'Godrej Consumer Products', 'stock'],
  ['GODREJPROP', 'GODREJPROP.svg', 'Godrej Properties', 'stock'],
  ['GRASIM', 'GRASIM.png', 'Grasim Industries', 'stock'],
  ['GVT&D', 'GVT&D.png', 'GE Vernova T&D India', 'stock'],
  ['HAL', 'HAL.png', 'Hindustan Aeronautics', 'stock'],
  ['HAVELLS', 'HAVELLS.png', 'Havells India', 'stock'],
  ['HCLTECH', 'HCLTECH.svg', 'HCL Technologies', 'stock'],
  ['HDFCAMC', 'HDFCAMC.png', 'HDFC Asset Mgmt. Company', 'stock'],
  ['HDFCBANK', 'HDFCBANK.svg', 'HDFC Bank', 'stock'],
  ['HDFCLIFE', 'HDFCLIFE.png', 'HDFC Life Ins. Company', 'stock'],
  ['HEROMOTOCO', 'HEROMOTOCO.svg', 'Hero MotoCorp', 'stock'],
  ['HINDALCO', 'HINDALCO.png', 'Hindalco Industries', 'stock'],
  ['HINDPETRO', 'HINDPETRO.png', 'Hindustan Petroleum Corp', 'stock'],
  ['HINDUNILVR', 'HINDUNILVR.svg', 'Hindustan Unilever', 'stock'],
  ['HINDZINC', 'HINDZINC.png', 'Hindustan Zinc', 'stock'],
  ['HYUNDAI', 'HYUNDAI.svg', 'Hyundai Motor India', 'stock'],
  ['ICICIBANK', 'ICICIBANK.png', 'ICICI Bank', 'stock'],
  ['ICICIGI', 'ICICIGI.svg', 'ICICI Lombard General Ins', 'stock'],
  ['ICICILIFE', 'ICICIPRULI.ico', 'ICICI Prudential Life Ins', 'stock'],
  ['IDEA', 'IDEA.svg', 'Vodafone Idea', 'stock'],
  ['IDFCFIRSTB', 'IDFCFIRSTB.svg', 'IDFC First Bank', 'stock'],
  ['IEX', 'IEX.png', 'Indian Energy Exchange', 'stock'],
  ['INDIANB', 'INDIANB.png', 'Indian Bank', 'stock'],
  ['INDIGO', 'INDIGO.ico', 'InterGlobe Aviation', 'stock'],
  ['INDUSINDBK', 'INDUSINDBK.svg', 'IndusInd Bank', 'stock'],
  ['INDUSTOWER', 'INDUSTOWER.svg', 'Indus Towers', 'stock'],
  ['INFY', 'INFY.svg', 'Infosys', 'stock'],
  ['INOXWIND', 'INOXWIND.ico', 'Inox Wind', 'stock'],
  ['IOC', 'IOC.svg', 'Indian Oil Corp', 'stock'],
  ['IRFC', 'IRFC.png', 'Indian Railway Fin Corp', 'stock'],
  ['ITC', 'ITC.svg', 'ITC', 'stock'],
  ['JINDALSTEL', 'JINDALSTEL.png', 'Jindal Steel & Power', 'stock'],
  ['JSWENERGY', 'JSWENERGY.svg', 'JSW Energy', 'stock'],
  ['JSWSTEEL', 'JSWSTEEL.svg', 'JSW Steel', 'stock'],
  ['JUBLFOOD', 'JUBLFOOD.jpg', 'Jubilant Foodworks', 'stock'],
  ['KEI', 'KEI.png', 'KEI Industries', 'stock'],
  ['KFINTECH', 'KFINTECH.png', 'Kfin Technologies', 'stock'],
  ['KOTAKBANK', 'KOTAKBANK.svg', 'Kotak Mahindra Bank', 'stock'],
  ['KPITTECH', 'KPITTECH.png', 'KPIT Technologies', 'stock'],
  ['LAURUSLABS', 'LAURUSLABS.png', 'Laurus Labs', 'stock'],
  ['LICHSGFIN', 'LICHSGFIN.png', 'LIC Housing Finance', 'stock'],
  ['LICI', 'LICI.png', 'LIC', 'stock'],
  ['LT', 'LT.svg', 'Larsen & Toubro', 'stock'],
  ['LTF', 'LTF.png', 'L&T Finance Holdings', 'stock'],
  ['LUPIN', 'LUPIN.svg', 'Lupin', 'stock'],
  ['M&M', 'M&M.svg', 'Mahindra & Mahindra', 'stock'],
  ['MANAPPURAM', 'MANAPPURAM.ico', 'Manappuram Finance', 'stock'],
  ['MANKIND', 'MANKIND.png', 'Mankind Pharma', 'stock'],
  ['MARICO', 'MARICO.png', 'Marico', 'stock'],
  ['MARUTI', 'MARUTI.svg', 'Maruti Suzuki India', 'stock'],
  ['MAXHEALTH', 'MAXHEALTH.png', 'Max Healthcare Institute', 'stock'],
  ['MAZDOCK', 'MAZDOCK.svg', 'Mazagon Dock Shipbuilders', 'stock'],
  ['MCX', 'MCX.svg', 'Multi Commodity Exchange of India', 'stock'],
  ['MOTHERSON', 'MOTHERSON.svg', 'Samvardhana Motherson Int', 'stock'],
  ['MOTILALOFS', 'MOTILALOFS.png', 'Motilal Oswal Fin', 'stock'],
  ['MPHASIS', 'MPHASIS.svg', 'Mphasis', 'stock'],
  ['MUTHOOTFIN', 'MUTHOOTFIN.png', 'Muthoot Finance', 'stock'],
];
/**
 * Verified local logo assets present inside `public/brand/underlyings/` (Part B:
 * N..Z stocks).
 */
const EMBEDDED_LOGO_TUPLES_PART_B: readonly EmbeddedLogoTuple[] = [
  ['NATIONALUM', 'NATIONALUM.png', 'National Aluminium Co.', 'stock'],
  ['NAUKRI', 'NAUKRI.png', 'Info Edge (India)', 'stock'],
  ['NESTLEIND', 'NESTLEIND.ico', 'Nestle India', 'stock'],
  ['NHPC', 'NHPC.svg', 'NHPC', 'stock'],
  ['NTPC', 'NTPC.svg', 'NTPC', 'stock'],
  ['NYKAA', 'NYKAA.png', 'FSN E-Commerce Ventures', 'stock'],
  ['OBEROIRLTY', 'OBEROIRLTY.png', 'Oberoi Realty', 'stock'],
  ['OFSS', 'OFSS.png', 'Oracle Fin Services', 'stock'],
  ['OIL', 'OIL.png', 'Oil India', 'stock'],
  ['ONGC', 'ONGC.svg', 'Oil & Natural Gas Corp', 'stock'],
  ['PAGEIND', 'PAGEIND.png', 'Page Industries', 'stock'],
  ['PATANJALI', 'PATANJALI.png', 'Patanjali Foods', 'stock'],
  ['PAYTM', 'PAYTM.png', 'One 97 Communications', 'stock'],
  ['PERSISTENT', 'PERSISTENT.svg', 'Persistent Systems', 'stock'],
  ['PETRONET', 'PETRONET.svg', 'Petronet LNG', 'stock'],
  ['PFC', 'PFC.svg', 'Power Finance Corp', 'stock'],
  ['PHOENIXLTD', 'PHOENIXLTD.png', 'Phoenix Mills', 'stock'],
  ['PIDILITIND', 'PIDILITIND.svg', 'Pidilite Industries', 'stock'],
  ['PIIND', 'PIIND.ico', 'PI Industries', 'stock'],
  ['PNB', 'PNB.svg', 'Punjab National Bank', 'stock'],
  ['PNBHOUSING', 'PNBHOUSING.png', 'PNB Housing Finance', 'stock'],
  ['POLICYBZR', 'POLICYBZR.png', 'PB Fintech', 'stock'],
  ['POLYCAB', 'POLYCAB.png', 'Polycab India', 'stock'],
  ['POWERGRID', 'POWERGRID.ico', 'Power Grid Corp. of India', 'stock'],
  ['PREMIERENE', 'PREMIERENE.png', 'Premier Energies', 'stock'],
  ['RBLBANK', 'RBLBANK.png', 'RBL Bank', 'stock'],
  ['RECLTD', 'RECLTD.png', 'REC', 'stock'],
  ['RELIANCE', 'RELIANCE.svg', 'Reliance Industries', 'stock'],
  ['RVNL', 'RVNL.png', 'Rail Vikas Nigam', 'stock'],
  ['SAIL', 'SAIL.svg', 'Steel Authority of India', 'stock'],
  ['SBICARD', 'SBICARD.png', 'SBI Cards & Payment Svcs', 'stock'],
  ['SBIN', 'SBIN.svg', 'State Bank of India', 'stock'],
  ['SHREECEM', 'SHREECEM.svg', 'Shree Cement', 'stock'],
  ['SHRIRAMFIN', 'SHRIRAMFIN.svg', 'Shriram Finance', 'stock'],
  ['SIEMENS', 'SIEMENS.svg', 'Siemens', 'stock'],
  ['SUNPHARMA', 'SUNPHARMA.png', 'Sun Pharma Industries', 'stock'],
  ['SUPREMEIND', 'SUPREMEIND.svg', 'Supreme Industries', 'stock'],
  ['SUZLON', 'SUZLON.svg', 'Suzlon Energy', 'stock'],
  ['SWIGGY', 'SWIGGY.svg', 'Swiggy', 'stock'],
  ['TATACONSUM', 'TATACONSUM.png', 'Tata Consumer Products', 'stock'],
  ['TATAELXSI', 'TATAELXSI.svg', 'Tata Elxsi', 'stock'],
  ['TATAPOWER', 'TATAPOWER.png', 'Tata Power Co.', 'stock'],
  ['TATASTEEL', 'TATASTEEL.svg', 'Tata Steel', 'stock'],
  ['TCS', 'TCS.svg', 'Tata Consultancy Services', 'stock'],
  ['TECHM', 'TECHM.svg', 'Tech Mahindra', 'stock'],
  ['TIINDIA', 'TIINDIA.png', 'Tube Investments of India', 'stock'],
  ['TITAN', 'TITAN.svg', 'Titan Company', 'stock'],
  ['TMPV', 'TMPV.svg', 'Tata Motors', 'stock'],
  ['TORNTPHARM', 'TORNTPHARM.svg', 'Torrent Pharma', 'stock'],
  ['TVSMOTOR', 'TVSMOTOR.svg', 'TVS Motor Company', 'stock'],
  ['ULTRACEMCO', 'ULTRACEMCO.svg', 'UltraTech Cement', 'stock'],
  ['UNIONBANK', 'UNIONBANK.svg', 'Union Bank of India', 'stock'],
  ['UNITDSPR', 'UNITDSPR.png', 'United Spirits', 'stock'],
  ['UPL', 'UPL.png', 'UPL', 'stock'],
  ['VBL', 'VBL.svg', 'Varun Beverages', 'stock'],
  ['VEDL', 'VEDL.png', 'Vedanta', 'stock'],
  ['VMM', 'VMM.png', 'Vishal Mega Mart', 'stock'],
  ['VOLTAS', 'VOLTAS.png', 'Voltas', 'stock'],
  ['WAAREEENER', 'WAAREEENER.png', 'Waaree Energies', 'stock'],
  ['WIPRO', 'WIPRO.svg', 'Wipro', 'stock'],
  ['YESBANK', 'YESBANK.svg', 'Yes Bank', 'stock'],
  ['ZYDUSLIFE', 'ZYDUSLIFE.svg', 'Zydus Lifesciences', 'stock'],
];

/** Local alias overrides supplementing `DATA_HUB` symbology for non-core logos. */
const LOCAL_LOGO_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'NIFTY 50': 'NIFTY',
  NIFTY50: 'NIFTY',
  NIFTY_50: 'NIFTY',
  'BANK NIFTY': 'BANKNIFTY',
  'NIFTY BANK': 'BANKNIFTY',
  BANK_NIFTY: 'BANKNIFTY',
  'FIN NIFTY': 'FINNIFTY',
  'NIFTY FIN SERVICE': 'FINNIFTY',
  NIFTY_FIN_SERVICE: 'FINNIFTY',
  'MIDCAP NIFTY': 'MIDCPNIFTY',
  'NIFTY MID SELECT': 'MIDCPNIFTY',
  'NIFTY NEXT 50': 'NIFTYNXT50',
  'BSE SENSEX': 'SENSEX',
  'SENSEX 50': 'SENSEX50',
  'BSE BANKEX': 'BANKEX',
  'BSE FOCIT': 'FOCIT',
  TATAMOTORS: 'TMPV',
  ZOMATO: 'ETERNAL',
  LTIM: 'LTM',
  'MCDOWELL-N': 'UNITDSPR',
  MOTHERSUMI: 'MOTHERSON',
  ICICIPRULI: 'ICICILIFE',
  GMRINFRA: 'GMRAIRPORT',
  ADANITRANS: 'ADANIENSOL',
});

interface InFlightPreloadEntry {
  readonly promise: Promise<boolean>;
  readonly abortUnderlying: () => void;
  activeCallers: number;
}

function detectLogoFormat(file: string): LogoAssetFormat | null {
  const match = SAFE_FILENAME_RE.exec(file);
  if (!match || !match[1]) return null;
  const ext = match[1].toLowerCase();
  if (ext === 'jpeg' || ext === 'jpg') return 'jpg';
  if (ext === 'svg' || ext === 'png' || ext === 'webp' || ext === 'ico') {
    return ext;
  }
  return null;
}

function isSafeLocalFilename(file: string): boolean {
  if (
    !file ||
    file.includes('..') ||
    file.includes('/') ||
    file.includes('\\')
  ) {
    return false;
  }
  return detectLogoFormat(file) !== null;
}

function isSvgAssetUrl(url: string): boolean {
  return /\.svg$/i.test(url);
}

function readViteBaseUrl(): string {
  const meta = import.meta as ImportMeta & { env?: Record<string, unknown> };
  const raw =
    meta && typeof meta.env === 'object' && meta.env !== null
      ? meta.env.BASE_URL
      : undefined;
  if (typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (!trimmed || trimmed === './' || trimmed === '.') return '/';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

/**
 * Resolves the same-origin static asset base directory honoring Vite `BASE_URL`
 * subpath deployments (never routes static logos to a cross-origin API server).
 */
export function resolveLogoBasePath(): string {
  const base = readViteBaseUrl();
  const cleanLogoPath = LOGO_BASE_PATH.replace(/^\/+/, '');
  return `${base}${cleanLogoPath}`;
}

/**
 * Builds an RFC-3986 safe same-origin URL for a validated local logo filename
 * (`GVT&D.png` -> `/brand/underlyings/GVT%26D.png`). Returns `null` if unsafe.
 */
export function buildLogoAssetUrl(file: string): string | null {
  const trimmed = typeof file === 'string' ? file.trim() : '';
  if (!isSafeLocalFilename(trimmed)) return null;
  return `${resolveLogoBasePath()}/${encodeURIComponent(trimmed)}`;
}

function compileBaseRegistry(): Map<string, UnderlyingLogoEntry> {
  const map = new Map<string, UnderlyingLogoEntry>();
  const allTuples: readonly EmbeddedLogoTuple[] = [
    ...EMBEDDED_LOGO_TUPLES_PART_A,
    ...EMBEDDED_LOGO_TUPLES_PART_B,
  ];

  for (const [rawSym, rawFile, rawName, kind] of allTuples) {
    const sym = rawSym.trim().toUpperCase();
    const file = rawFile.trim();
    const format = detectLogoFormat(file);
    if (!sym || !format || !isSafeLocalFilename(file)) continue;

    map.set(
      sym,
      Object.freeze({
        file,
        name: rawName.trim() || sym,
        kind,
        format,
      })
    );
  }
  return map;
}

let entryMap: Map<string, UnderlyingLogoEntry> = compileBaseRegistry();
let frozenRecordCache: Readonly<Record<string, UnderlyingLogoEntry>> | null =
  null;
let frozenSymbolListCache: readonly string[] | null = null;
let manifestVersion = 1;
let cachedSnapshot: LogoManifestSnapshot | null = null;

const loadedUrls = new Set<string>();
const failedUrls = new Set<string>();
const inFlightPreloads = new Map<string, InFlightPreloadEntry>();
const activePreloadAborters = new Set<() => void>();
const listeners = new Set<() => void>();

function rebuildRecordCache(): Readonly<Record<string, UnderlyingLogoEntry>> {
  if (frozenRecordCache !== null) return frozenRecordCache;
  const obj: Record<string, UnderlyingLogoEntry> = {};
  for (const [sym, entry] of entryMap.entries()) {
    obj[sym] = entry;
  }
  frozenRecordCache = Object.freeze(obj);
  return frozenRecordCache;
}

function invalidateRegistryCaches(): void {
  frozenRecordCache = null;
  frozenSymbolListCache = null;
}

function notifyListeners(): void {
  manifestVersion += 1;
  cachedSnapshot = null;
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // Isolate failing UI subscribers so registry stays healthy.
    }
  });
}

function addBoundedUrl(target: Set<string>, url: string): boolean {
  if (!url) return false;
  if (target.has(url)) {
    target.delete(url);
    target.add(url);
    return false;
  }
  if (target.size >= MAX_ASSET_STATE_ENTRIES) {
    const oldest = target.values().next().value;
    if (oldest !== undefined) {
      target.delete(oldest);
    }
  }
  target.add(url);
  return true;
}

function stripRawSymbolNoise(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/^(NSE|BSE):/, '')
    .replace(/^(NSE_EQ|BSE_EQ|NSE_INDEX|BSE_INDEX)[|:]/, '')
    .replace(/\.(NS|BO)$/, '')
    .replace(/-(EQ|BE|BL|SM)$/, '')
    .trim();
}

function resolveLogoLookupKey(rawSymbol: string): string | null {
  if (typeof rawSymbol !== 'string' || !rawSymbol.trim()) return null;

  const trimmedUpper = rawSymbol.trim().toUpperCase();
  if (entryMap.has(trimmedUpper)) return trimmedUpper;

  const localDirect = LOCAL_LOGO_ALIASES[trimmedUpper];
  if (localDirect && entryMap.has(localDirect)) return localDirect;

  const quoteCanonical = resolveUniverseQuoteSymbol(rawSymbol);
  if (quoteCanonical) {
    if (entryMap.has(quoteCanonical)) return quoteCanonical;
    const mapped = LOCAL_LOGO_ALIASES[quoteCanonical];
    if (mapped && entryMap.has(mapped)) return mapped;
  }

  const universeCanonical = resolveUniverseSymbol(rawSymbol);
  if (universeCanonical) {
    if (entryMap.has(universeCanonical)) return universeCanonical;
    const mapped = LOCAL_LOGO_ALIASES[universeCanonical];
    if (mapped && entryMap.has(mapped)) return mapped;
  }

  const stripped = stripRawSymbolNoise(rawSymbol);
  if (!stripped) return null;
  if (entryMap.has(stripped)) return stripped;

  const strippedAlias = LOCAL_LOGO_ALIASES[stripped];
  if (strippedAlias && entryMap.has(strippedAlias)) return strippedAlias;

  return null;
}

function createAbortError(signal: AbortSignal): unknown {
  return (
    signal.reason ??
    new DOMException('The operation was aborted.', 'AbortError')
  );
}
/**
 * Backward-compatible manifest loader. Because all verified local logo entries
 * are synchronously embedded, resolves immediately with zero network traffic.
 * Passing `force = true` clears previously recorded failed URLs for retry.
 */
export function loadUnderlyingLogos(
  force = false,
  signal?: AbortSignal
): Promise<Readonly<Record<string, UnderlyingLogoEntry>>> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal));
  }
  if (force && failedUrls.size > 0) {
    failedUrls.clear();
    notifyListeners();
  }
  return Promise.resolve(rebuildRecordCache());
}

/**
 * Synchronous O(1) lookup for a symbol's verified local logo entry. Accepts
 * canonical tickers, historical renames (`ICICIPRULI` <-> `ICICILIFE`,
 * `ZOMATO` <-> `ETERNAL`), shared index aliases (`NIFTY_FIN_SERVICE` ->
 * `FINNIFTY`), exchange prefixes, Upstox keys, and ISINs.
 */
export function getLogoEntry(symbol: string): UnderlyingLogoEntry | null {
  const key = resolveLogoLookupKey(symbol);
  if (!key) return null;
  return entryMap.get(key) ?? null;
}

/** Returns `true` when the symbol resolves to a verified local logo entry. */
export function hasLogoEntry(symbol: string): boolean {
  return resolveLogoLookupKey(symbol) !== null;
}

/**
 * Synchronous O(1) lookup for a symbol's RFC-3986 safe same-origin logo URL.
 * Returns `null` if no verified local asset exists or if that URL failed.
 */
export function underlyingLogoUrl(symbol: string): string | null {
  const entry = getLogoEntry(symbol);
  if (!entry) return null;

  const url = buildLogoAssetUrl(entry.file);
  if (!url || failedUrls.has(url)) return null;
  return url;
}

/** Returns a frozen list of all canonical symbols registered in the manifest. */
export function getAllLogoSymbols(): readonly string[] {
  if (frozenSymbolListCache === null) {
    frozenSymbolListCache = Object.freeze([...entryMap.keys()]);
  }
  return frozenSymbolListCache;
}

/** Reports current decode/failure lifecycle state for a local logo URL. */
export function getLogoAssetStatus(url: string): LogoAssetStatus {
  if (!url) return 'idle';
  if (failedUrls.has(url)) return 'failed';
  if (loadedUrls.has(url)) return 'loaded';
  if (inFlightPreloads.has(url)) return 'loading';
  return 'idle';
}

/** Returns `true` when a local logo URL has already been decoded cleanly. */
export function isLogoUrlLoaded(url: string): boolean {
  return Boolean(url && loadedUrls.has(url));
}

/**
 * Records a local logo URL as decoded so subsequent remounts render with zero
 * opacity flash. Notifies subscribers ONLY if a previously failed URL recovers
 * (prevents O(N^2) badge re-render cascades and snapshot tearing).
 */
export function markLogoUrlLoaded(url: string): void {
  if (!url) return;
  const clearedFailure = failedUrls.delete(url);
  addBoundedUrl(loadedUrls, url);
  if (clearedFailure) {
    notifyListeners();
  }
}

/**
 * Marks a local logo URL as failed globally so no other card retries a known
 * missing asset, and notifies React subscribers to switch to monogram fallback.
 */
export function markLogoUrlFailed(url: string): void {
  if (!url) return;
  loadedUrls.delete(url);
  const added = addBoundedUrl(failedUrls, url);
  if (added) {
    notifyListeners();
  }
}

/** Returns `true` when the given local logo URL has previously failed to load. */
export function isLogoUrlFailed(url: string): boolean {
  return Boolean(url && failedUrls.has(url));
}

/** Clears failed URL markers so previously errored assets can be retried. */
export function clearFailedLogoUrls(): void {
  if (failedUrls.size === 0) return;
  failedUrls.clear();
  notifyListeners();
}

/** Clears both loaded and failed URL state caches (useful after asset refresh). */
export function clearLogoAssetCache(): void {
  if (loadedUrls.size === 0 && failedUrls.size === 0) return;
  loadedUrls.clear();
  failedUrls.clear();
  notifyListeners();
}

/** Always `true` — embedded local manifest is synchronously ready at boot. */
export function isLogoManifestLoaded(): boolean {
  return true;
}

/** Returns total count of verified local logo entries currently registered. */
export function getLogoCount(): number {
  return entryMap.size;
}

/** Monotonic version counter compatible with React 19 `useSyncExternalStore`. */
export function getLogoManifestVersion(): number {
  return manifestVersion;
}

/**
 * Referentially stable frozen snapshot for React 19 `useSyncExternalStore`.
 * Guaranteed never to allocate a new reference unless `notifyListeners()` fired.
 */
export function getLogoManifestSnapshot(): LogoManifestSnapshot {
  if (cachedSnapshot !== null) return cachedSnapshot;
  cachedSnapshot = Object.freeze({
    version: manifestVersion,
    loaded: true,
    totalEntries: entryMap.size,
    failedUrlCount: failedUrls.size,
  });
  return cachedSnapshot;
}

/**
 * Imperative non-reactive diagnostics including live decoded & active preload
 * counts (for system doctor / dev tools — do not bind to `useSyncExternalStore`).
 */
export function getLogoManifestStats(): LogoManifestStats {
  const snap = getLogoManifestSnapshot();
  return Object.freeze({
    ...snap,
    loadedUrlCount: loadedUrls.size,
    inFlightCount: inFlightPreloads.size,
  });
}

/** Subscribes to manifest registry mutations and failed-URL state updates. */
export function subscribeLogoManifest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function clampPreloadTimeoutMs(raw: number | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_PRELOAD_TIMEOUT_MS;
  }
  return Math.max(
    MIN_PRELOAD_TIMEOUT_MS,
    Math.min(MAX_PRELOAD_TIMEOUT_MS, Math.round(raw))
  );
}

/**
 * Creates a ref-counted, timeout-guarded `Image` decode task.
 * - Strict `naturalWidth > 0` check runs only on raster images so `viewBox`-only
 *   `.svg` files are never falsely poisoned as failed.
 * - Timeouts cancel the worker cleanly without permanently poisoning `failedUrls`.
 */
function createSharedImagePreload(
  url: string,
  timeoutMs: number
): { readonly entry: InFlightPreloadEntry; readonly start: () => void } {
  const isSvg = isSvgAssetUrl(url);
  let settled = false;
  let timerId: ReturnType<typeof globalThis.setTimeout> | null = null;
  let img: HTMLImageElement | null = null;
  let resolvePromise: ((ok: boolean) => void) | null = null;

  const cleanup = (): void => {
    if (timerId !== null) {
      globalThis.clearTimeout(timerId);
      timerId = null;
    }
    if (img) {
      img.onload = null;
      img.onerror = null;
    }
    activePreloadAborters.delete(abortUnderlying);
  };

  const finish = (ok: boolean, recordFailure: boolean): void => {
    if (settled) return;
    settled = true;
    cleanup();
    inFlightPreloads.delete(url);
    if (ok) {
      markLogoUrlLoaded(url);
    } else if (recordFailure) {
      markLogoUrlFailed(url);
    }
    if (resolvePromise) {
      resolvePromise(ok);
    }
  };

  const abortUnderlying = (): void => {
    if (settled) return;
    if (img) {
      img.src = '';
    }
    finish(false, false);
  };

  const promise = new Promise<boolean>((resolve) => {
    resolvePromise = resolve;
  });

  const entry: InFlightPreloadEntry = {
    promise,
    abortUnderlying,
    activeCallers: 0,
  };

  const start = (): void => {
    if (settled) return;
    img = new Image();
    img.decoding = 'async';

    activePreloadAborters.add(abortUnderlying);
    timerId = globalThis.setTimeout(() => {
      if (img) {
        img.src = '';
      }
      finish(false, false);
    }, timeoutMs);

    img.onload = (): void => {
      if (settled || !img) return;
      if (!isSvg && (img.naturalWidth <= 0 || img.naturalHeight <= 0)) {
        finish(false, true);
        return;
      }
      if (typeof img.decode === 'function') {
        void img.decode().then(
          () => finish(true, false),
          () => finish(true, false)
        );
      } else {
        finish(true, false);
      }
    };

    img.onerror = (): void => {
      finish(false, true);
    };

    img.src = url;
  };

  return { entry, start };
}

function attachPreloadCaller(
  entry: InFlightPreloadEntry,
  signal?: AbortSignal
): Promise<boolean> {
  if (signal?.aborted) {
    return Promise.resolve(false);
  }

  entry.activeCallers += 1;

  if (!signal) {
    return entry.promise.then((ok) => {
      entry.activeCallers = Math.max(0, entry.activeCallers - 1);
      return ok;
    });
  }

  return new Promise<boolean>((resolve) => {
    let callerSettled = false;

    const onAbort = (): void => {
      if (callerSettled) return;
      callerSettled = true;
      signal.removeEventListener('abort', onAbort);
      entry.activeCallers = Math.max(0, entry.activeCallers - 1);
      if (entry.activeCallers === 0) {
        entry.abortUnderlying();
      }
      resolve(false);
    };

    signal.addEventListener('abort', onAbort, { once: true });

    void entry.promise.then((ok) => {
      if (callerSettled) return;
      callerSettled = true;
      signal.removeEventListener('abort', onAbort);
      entry.activeCallers = Math.max(0, entry.activeCallers - 1);
      resolve(ok);
    });
  });
}

function decodeSingleImageUrl(
  url: string,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<boolean> {
  if (loadedUrls.has(url)) return Promise.resolve(true);
  if (failedUrls.has(url)) return Promise.resolve(false);
  if (signal?.aborted) return Promise.resolve(false);
  if (typeof Image === 'undefined') return Promise.resolve(false);

  const existing = inFlightPreloads.get(url);
  if (existing) {
    return attachPreloadCaller(existing, signal);
  }

  const { entry, start } = createSharedImagePreload(url, timeoutMs);
  inFlightPreloads.set(url, entry);
  const callerPromise = attachPreloadCaller(entry, signal);
  start();
  return callerPromise;
}

/**
 * Background image warmer with bounded concurrency (`<= 4` workers), ref-counted
 * `AbortSignal` safety, and per-image timeout protection. Pre-decodes visible
 * index/mover logos so tab switches and dropdowns render with zero flicker.
 */
export async function preloadUnderlyingLogos(
  symbols: readonly string[],
  options: PreloadLogosOptions = {}
): Promise<PreloadLogosResult> {
  const signal = options.signal;
  const requested = symbols.length;

  if (requested === 0 || signal?.aborted) {
    return Object.freeze({
      requested,
      loaded: 0,
      skipped: requested,
      failed: 0,
      aborted: Boolean(signal?.aborted),
    });
  }

  const uniqueUrls: string[] = [];
  const seenUrls = new Set<string>();
  let skipped = 0;

  for (const sym of symbols) {
    const url = underlyingLogoUrl(sym);
    if (!url || loadedUrls.has(url) || seenUrls.has(url)) {
      skipped += 1;
      continue;
    }
    seenUrls.add(url);
    uniqueUrls.push(url);
  }

  if (uniqueUrls.length === 0) {
    return Object.freeze({
      requested,
      loaded: 0,
      skipped,
      failed: 0,
      aborted: false,
    });
  }

  const rawConc = options.concurrency ?? MAX_PRELOAD_WORKERS;
  const workerCount = Math.max(
    1,
    Math.min(
      MAX_PRELOAD_WORKERS,
      Number.isFinite(rawConc) ? Math.floor(rawConc) : MAX_PRELOAD_WORKERS,
      uniqueUrls.length
    )
  );
  const timeoutMs = clampPreloadTimeoutMs(options.timeoutMs);

  let cursor = 0;
  let loaded = 0;
  let failed = 0;

  const runWorker = async (): Promise<void> => {
    while (cursor < uniqueUrls.length) {
      if (signal?.aborted) return;
      const idx = cursor;
      cursor += 1;
      const url = uniqueUrls[idx];
      if (!url) continue;

      try {
        const ok = await decodeSingleImageUrl(url, timeoutMs, signal);
        if (signal?.aborted) return;
        if (ok) {
          loaded += 1;
        } else {
          failed += 1;
        }
      } catch (err: unknown) {
        if (isAbortError(err)) return;
        failed += 1;
      }
    }
  };

  const workers: Promise<void>[] = [];
  for (let w = 0; w < workerCount; w += 1) {
    workers.push(runWorker());
  }
  await Promise.all(workers);

  return Object.freeze({
    requested,
    loaded,
    skipped,
    failed,
    aborted: Boolean(signal?.aborted),
  });
}

/**
 * Registers or overrides verified local logo entries at runtime (useful when
 * adding newly listed F&O stock images or in unit tests). Strictly enforces
 * `SAFE_FILENAME_RE` so unsafe paths or external URLs are rejected.
 */
export function registerLogoEntries(
  entries: readonly RegisterLogoInput[]
): number {
  let addedOrUpdated = 0;

  for (const raw of entries) {
    const rawSym = typeof raw.symbol === 'string' ? raw.symbol.trim() : '';
    const rawFile = typeof raw.file === 'string' ? raw.file.trim() : '';
    if (!rawSym || !isSafeLocalFilename(rawFile)) continue;

    const format = detectLogoFormat(rawFile);
    if (!format) continue;

    const canonical =
      resolveUniverseSymbol(rawSym) ?? stripRawSymbolNoise(rawSym);
    if (!canonical) continue;

    const instrument = getUniverseInstrument(canonical);
    const name =
      typeof raw.name === 'string' && raw.name.trim()
        ? raw.name.trim()
        : (instrument?.name ?? canonical);
    const kind: LogoAssetKind | undefined =
      raw.kind ??
      (instrument ? (instrument.isIndex ? 'index' : 'stock') : undefined);

    const nextEntry: UnderlyingLogoEntry = Object.freeze({
      file: rawFile,
      name,
      ...(kind ? { kind } : {}),
      format,
    });

    const prev = entryMap.get(canonical);
    if (
      !prev ||
      prev.file !== nextEntry.file ||
      prev.name !== nextEntry.name ||
      prev.kind !== nextEntry.kind
    ) {
      entryMap.set(canonical, nextEntry);
      const url = buildLogoAssetUrl(rawFile);
      if (url) failedUrls.delete(url);
      addedOrUpdated += 1;
    }
  }

  if (addedOrUpdated > 0) {
    invalidateRegistryCaches();
    notifyListeners();
  }
  return addedOrUpdated;
}

/**
 * Deterministically aborts active preloads, clears runtime caches/subscribers,
 * and restores the baseline verified embedded registry.
 */
export function disposeLogoManifest(): void {
  const aborters = [...activePreloadAborters];
  for (const abortFn of aborters) {
    try {
      abortFn();
    } catch {
      // Ignore abort errors during teardown.
    }
  }
  activePreloadAborters.clear();
  inFlightPreloads.clear();
  loadedUrls.clear();
  failedUrls.clear();
  listeners.clear();
  entryMap = compileBaseRegistry();
  invalidateRegistryCaches();
  cachedSnapshot = null;
}
