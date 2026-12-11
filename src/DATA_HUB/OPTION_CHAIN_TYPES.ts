// src/DATA_HUB/OPTION_CHAIN_TYPES.ts

/**
 * ============================================================================
 * OPTION CHAIN & SCHEMA-1 CONTRACT TYPE SYSTEM
 * Single Responsibility: Pure TypeScript Type Definitions & Data Contracts only.
 * Zero UI, Zero Runtime Logic, Zero Network Fetch.
 * ============================================================================
 */

export type ContractSide = 'CE' | 'PE';
export type InstrumentKind = 'index' | 'stock';
export type ExpiryMoneyness = 'all' | 'itm' | 'otm';

/**
 * Schema-1 Raw Compressed Tuple coming from /api/market
 * Upstox/Backend sends compact arrays to eliminate JSON key overhead:
 * [0] strike: number
 * [1] side: 0 (CE) | 1 (PE)
 * [2] ltp: number
 * [3] prevClose: number | null
 * [4] oi: number
 * [5] prevOi: number | null
 * [6] volume: number
 * [7] prevVolumeLots: number | null
 * [8] avgPrice: number
 * [9] iv: number | null
 * [10] bid: number
 * [11] ask: number
 * [12] bidQty: number
 * [13] askQty: number
 * [14] dayHigh: number | null
 * [15] dayLow: number | null
 * [16] lastTradeAt: number | null
 * [17] delta?: number | null (18th element introduced in v2/v3 feeds)
 */
export type RawContractTuple = [
  number,               // 0: strike
  0 | 1,                // 1: side (0 = CE, 1 = PE)
  number,               // 2: ltp
  number | null,        // 3: prevClose
  number,               // 4: oi
  number | null,        // 5: prevOi
  number,               // 6: volume
  number | null,        // 7: prevVolumeLots
  number,               // 8: avgPrice
  number | null,        // 9: iv
  number,               // 10: bid
  number,               // 11: ask
  number,               // 12: bidQty
  number,               // 13: askQty
  number | null,        // 14: dayHigh
  number | null,        // 15: dayLow
  number | null,        // 16: lastTradeAt
  number | null | undefined // 17: delta (optional)
];

/**
 * Schema-1 Raw JSON Wire Format representation.
 */
export interface RawMarketSeriesPayload {
  s: string;             // symbol
  k: InstrumentKind;     // kind ('index' | 'stock')
  e: string;             // expiry (YYYY-MM-DD)
  lot: number;           // lot size
  ls?: 'catalogue' | 'api'; // lot source
  t: number;             // timestamp (epoch ms)
  sp: number;            // spot price
  pc?: number | null;    // previous close
  atm?: number | null;   // atm strike
  tp?: number | null;    // tape time
  ks?: number[];         // full listed strike ladder
  r: RawContractTuple[]; // active traded contract rows
  z?: RawContractTuple[]; // idle zero-volume contract rows
}

export interface RawMarketFilePayload {
  schema: 1;
  t: number;
  date: string;          // IST session date (YYYY-MM-DD)
  series: RawMarketSeriesPayload[];
  minutes?: Array<[string, number]>;
  ladders?: Record<string, string[]>;
}

/**
 * Sanitized & Strongly-Typed Contract Quote.
 * Every downstream service (Booster, AI Agents, Chart) receives this clean model.
 */
export interface ParsedContractQuote {
  strike: number;
  side: ContractSide;
  ltp: number;
  prevClose: number | null;
  oi: number;
  prevOi: number | null;
  volume: number;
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