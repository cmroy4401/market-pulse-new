// src/DATA_HUB/OPTION_CHAIN_TYPES.ts

/**
 * ============================================================================
 * OPTION CHAIN & SCHEMA-1 CONTRACT TYPE SYSTEM
 * Single Responsibility: Pure TypeScript Type Definitions, Wire Contracts,
 * and Schema-1 Tuple Index Constants.
 * No UI or network fetch; tuple index constants exist at runtime.
 * Raw wire types describe expected values, not runtime validation.
 * ============================================================================
 */

export type ContractSide = 'CE' | 'PE';
export type InstrumentKind = 'index' | 'stock';
export type ExpiryMoneyness = 'all' | 'itm' | 'otm';

export type OptionChainServiceStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'stale'
  | 'error';

/**
 * Canonical Schema-1 Tuple Slot Indices
 * (eliminates magic array indices in parsers).
 */
export const CONTRACT_TUPLE_INDEX = Object.freeze({
  STRIKE: 0,
  SIDE: 1,
  LTP: 2,
  PREV_CLOSE: 3,
  OI: 4,
  PREV_OI: 5,
  VOLUME: 6,
  PREV_VOLUME_LOTS: 7,
  AVG_PRICE: 8,
  IV: 9,
  BID: 10,
  ASK: 11,
  BID_QTY: 12,
  ASK_QTY: 13,
  DAY_HIGH: 14,
  DAY_LOW: 15,
  LAST_TRADE_AT: 16,
  DELTA: 17,
  MIN_LENGTH: 17, // 17 base slots; delta at index 17 is optional.
} as const);

/**
 * Schema-1 Raw Compressed Tuple coming from /api/market:
 * [0] strike, [1] side (0 = CE | 1 = PE), [2] ltp, [3] prevClose,
 * [4] oi, [5] prevOi, [6] volume, [7] prevVolumeLots,
 * [8] avgPrice, [9] iv, [10] bid, [11] ask,
 * [12] bidQty, [13] askQty, [14] dayHigh, [15] dayLow,
 * [16] lastTradeAt, [17] delta (optional)
 */
export type RawContractTuple = [
  number,                    // 0: strike
  0 | 1,                     // 1: side (0 = CE, 1 = PE)
  number | null,             // 2: ltp
  number | null,             // 3: prevClose
  number | null,             // 4: oi
  number | null,             // 5: prevOi
  number | null,             // 6: volume
  number | null,             // 7: prevVolumeLots
  number | null,             // 8: avgPrice
  number | null,             // 9: iv
  number | null,             // 10: bid
  number | null,             // 11: ask
  number | null,             // 12: bidQty
  number | null,             // 13: askQty
  number | null,             // 14: dayHigh
  number | null,             // 15: dayLow
  number | null,             // 16: lastTradeAt
  (number | null)?           // 17: delta (optional)
];

/**
 * Schema-1 Raw JSON Wire Format representation for one underlying expiry.
 */
export interface RawMarketSeriesPayload {
  s: string;                    // canonical symbol
  k: InstrumentKind;            // 'index' | 'stock'
  e: string;                    // expiry (YYYY-MM-DD)
  lot: number;                  // lot size
  ls?: 'catalogue' | 'api';     // lot source
  t: number;                    // timestamp (epoch ms)
  sp: number;                   // spot price
  pc?: number | null;           // previous spot close
  atm?: number | null;          // ATM strike
  tp?: number | null;           // tape time
  ks?: number[];                // full listed exchange strike ladder
  r: RawContractTuple[];        // active traded contract rows
  z?: RawContractTuple[];       // idle zero-volume contract rows
}

export interface RawMarketFilePayload {
  schema: 1;
  t: number;
  date: string;                 // IST session date (YYYY-MM-DD)
  series: RawMarketSeriesPayload[];
  minutes?: Array<[string, number]>;
  ladders?: Record<string, string[]>;

  // Server may report partial data when some chains are unavailable.
  status?: 'partial' | 'complete';
  missingCount?: number;
}

/**
 * Normalized contract quote. Runtime parser determines validity.
 * Consumers must handle missing LTP, OI and volume as null.
 * Other numeric defaults in the parser still require null-handling review.
 */
export interface ParsedContractQuote {
  strike: number;
  side: ContractSide;
  // Null means the exchange did not supply a usable value.
  ltp: number | null;
  prevClose: number | null;
  oi: number | null;
  prevOi: number | null;
  oiChange?: number | null;
  oiChangePct?: number | null;
  volume: number | null;
  prevVolumeLots: number | null;
  avgPrice: number;
  iv: number | null;
  bid: number;
  ask: number;
  bidQty: number;
  askQty: number;
  spreadPct: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  lastTradeAt: number | null;
  delta: number | null;
  gamma?: number | null;
  theta?: number | null;
  vega?: number | null;
  isTradeable: boolean;
}

/**
 * O(1) Matrix Entry pairing Call and Put at the exact same strike price.
 */
export interface StrikeMatrixEntry {
  strike: number;
  ce: ParsedContractQuote | null;
  pe: ParsedContractQuote | null;
}

/**
 * Normalized Series structure for an underlying expiry.
 */
export interface ParsedContractSeries {
  symbol: string;
  kind: InstrumentKind;
  expiry: string;
  lot: number;
  lotSource: 'catalogue' | 'api';
  at: number;
  spot: number;
  spotPrevClose: number | null;
  atm: number | null;
  isLive: boolean;
  quotes: ParsedContractQuote[];
  idleQuotes: ParsedContractQuote[];
  strikeMap: Map<number, StrikeMatrixEntry>;
  strikes: number[];
  listedStrikes?: number[];
  tapeTime: number | null;
}

/**
 * Full Parsed Memory Model for /api/market.
 */
export interface ParsedMarketFile {
  at: number;
  date: string;
  series: ParsedContractSeries[];
  minutes: Array<[string, number]>;
  ladders?: Record<string, string[]>;
}

/**
 * Open Interest Structural Walls & Sentiment Ratios.
 */
export interface OptionChainWalls {
  putWallStrike: number | null;
  callWallStrike: number | null;
  maxPainStrike: number | null;
  pcr: number | null;
}

/**
 * Standard Contract Selection Filter Options.
 */
export interface OptionLegFilterOptions {
  side: ContractSide;
  isIndex: boolean;
  spotLtp: number;
  lockedStrike?: number;
  maxAllowedSpreadPct?: number;
}

/**
 * Canonical Read-Only Option Chain Diagnostics for Alert Bell & System Doctor.
 */
export interface OptionChainDiagnostics {
  readonly isPolling: boolean;
  readonly loaded: boolean;
  readonly status?: OptionChainServiceStatus;
  readonly marketDate: string | null;
  readonly seriesCount: number;
  readonly lastUpdatedAt: number;
  readonly lastFetchedAt?: number;
  readonly lastError: string | null;
}

export type OptionChainDiagnostic = OptionChainDiagnostics;