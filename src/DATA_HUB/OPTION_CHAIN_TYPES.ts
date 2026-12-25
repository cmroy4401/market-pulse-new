// src/DATA_HUB/OPTION_CHAIN_TYPES.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/OPTION_CHAIN_TYPES.ts — STEP 01 (FILE 11/19)
 * SCHEMA-1 18-COL WIRE CONTRACTS, FLOW ANALYTICS, DECODED & MATRIX TYPES
 * ============================================================================
 *
 * Single Responsibility:
 *   Serve as the single strict TypeScript contract and runtime-validation
 *   module for all option-chain, Flow Engine analytics, `/api/market*`, and
 *   columnar strike-matrix data across `DATA_HUB`, `STRATEGIES_LIB`, and UI:
 *     - Exact 18-column `SCHEMA1_TUPLE_FIELDS` & `Schema1Tuple` matching
 *       `server/ENGINE/MARKET_FILE.mjs` column-for-column (`0..17`).
 *     - Exact `SeriesAnalytics` (`pcr`, `oiWalls`, `gex`, `atmDrift`),
 *       `MarketMinuteBucket`, and `Schema1MarketSnapshot` contracts matching
 *       `server/ENGINE/FLOW_ENGINE.mjs` and `server/ROUTES/MARKET.mjs`.
 *     - Exact raw Upstox v2 option-chain row contracts (`RawUpstoxOptionChainRow`)
 *       matching `server/ROUTES/OPTIONS_ATM.mjs` `/api/options/chain/:symbol`.
 *     - Unified decoded domain models (`DecodedOptionLeg`, `DecodedStrikeRow`,
 *       `DecodedOptionSeries`) and 60fps columnar matrix contracts
 *       (`StrikeMatrixIndex`, `StrikeMatrixColumnarArrays`, `IvSkewSnapshot`,
 *       `DeltaStrikeMatch`) shared with `OPTION_CHAIN_DECODER.ts`,
 *       `OPTION_CHAIN_SERVICE.ts`, and `STRIKE_MATRIX_INDEXER.ts`.
 *     - Zero-dependency runtime wire validators (`isSchema1Tuple`,
 *       `isSchema1Series`, `isSeriesAnalytics`, `isMarketMinuteBucket`,
 *       `isSchema1MarketSnapshot`, `isRawUpstoxOptionChainRow`).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./MARKET_TYPES` (`InstrumentCategoryFilter`, `isPlainRecord`).
 *   - Exports: `SCHEMA1_TUPLE_FIELDS`, `SCHEMA1_TUPLE_LENGTH`, `OptionSide`,
 *              `OptionSideCode`, `OptionSeriesKind`, `Schema1Tuple`,
 *              `Schema1Series`, `MarketMinuteBucket`, `MarketSnapshotStatus`,
 *              `GexRegime`, `OiWallLevel`, `SeriesPcrAnalytics`,
 *              `SeriesOiWallsAnalytics`, `SeriesGexAnalytics`,
 *              `SeriesAtmDriftAnalytics`, `SeriesAnalytics`,
 *              `Schema1MarketSnapshot`, `MarketSnapshotApiResponse`,
 *              `MarketSingleSymbolApiResponse`, `MarketAnalyticsApiResponse`,
 *              `MarketSingleAnalyticsApiResponse`, `MarketLaddersApiResponse`,
 *              `MarketSingleLadderApiResponse`, `MarketMinutesApiResponse`,
 *              `MarketAvailabilityState`, `MarketAvailabilityInfo`,
 *              `RawUpstoxOptionMarketData`, `RawUpstoxOptionGreeks`,
 *              `RawUpstoxOptionLeg`, `RawUpstoxOptionChainRow`,
 *              `OptionMoneyness`, `OiBuildupLabel`, `DecodedSeriesSource`,
 *              `DecodedOptionLeg`, `DecodedStrikeRow`, `DecodedOptionSeries`,
 *              `StrikeMatrixColumnarArrays`, `StrikeMatrixSummary`,
 *              `StrikeMatrixIndex`, `StrikeWindowSlice`, `DeltaStrikeMatch`,
 *              `IvSkewSnapshot`, `isSchema1Tuple`, `isSchema1Series`,
 *              `isSeriesAnalytics`, `isMarketMinuteBucket`,
 *              `isSchema1MarketSnapshot`, `isRawUpstoxOptionChainRow`.
 *   - State:   Pure types, frozen column-index constants, and stateless
 *              runtime guards (zero mutable state).
 *
 * Connected Modules:
 *   - Imports: `./MARKET_TYPES`
 *   - Used by: `OPTION_CHAIN_DECODER.ts`, `OPTION_CHAIN_SERVICE.ts`,
 *              `STRIKE_MATRIX_INDEXER.ts`, `MARKET_STORE.ts`,
 *              `DATA_HUB_COORDINATOR.ts`, `STRATEGIES_LIB/`, `CHART_PAGE/`,
 *              `INTRADAY_BOOSTER/`, `AI_AGENTS/`, and `STEP 10 Market Bridge`.
 * ============================================================================
 */

import { isPlainRecord } from './MARKET_TYPES';
import type { InstrumentCategoryFilter } from './MARKET_TYPES';

// ============================================================================
// 1. SCHEMA-1 18-COLUMN WIRE CONTRACTS (`server/ENGINE/MARKET_FILE.mjs`)
// ============================================================================

/** Exact 18-column index map matching `server/ENGINE/MARKET_FILE.mjs` verbatim. */
export const SCHEMA1_TUPLE_FIELDS = Object.freeze({
  STRIKE: 0,
  SIDE: 1, // 0 = CE, 1 = PE
  LTP: 2,
  PREV_CLOSE: 3,
  OI: 4,
  PREV_OI: 5,
  VOLUME: 6,
  PREV_VOLUME: 7,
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
} as const);

/** Exact column count for compressed Schema-1 option tuples. */
export const SCHEMA1_TUPLE_LENGTH = 18 as const;

export type OptionSide = 'CE' | 'PE';
export type OptionSideCode = 0 | 1;
export type OptionSeriesKind = 'index' | 'stock';

/**
 * Exact 18-column compressed Schema-1 option leg tuple emitted by
 * `server/ENGINE/MARKET_FILE.mjs` `encodeOptionTuple()`.
 */
export type Schema1Tuple = readonly [
  strike: number,
  side: OptionSideCode,
  ltp: number | null,
  prevClose: number | null,
  oi: number | null,
  prevOi: number | null,
  volume: number | null,
  prevVolume: number | null,
  avgPrice: number | null,
  iv: number | null,
  bid: number | null,
  ask: number | null,
  bidQty: number | null,
  askQty: number | null,
  dayHigh: number | null,
  dayLow: number | null,
  lastTradeAt: number | null,
  delta: number | null,
];

/**
 * Compact Schema-1 option-chain series object emitted by `encodeOptionSeries()`.
 * - `r`: active strikes (`oi > 0 || volume > 0`) sorted by `(strike asc, CE -> PE)`
 * - `z`: idle strikes (`oi === 0 && volume === 0`; empty when `?compact=1`)
 * - `ks`: full sorted unique strike ladder
 */
export interface Schema1Series {
  /** Canonical uppercase underlying symbol (e.g. `"NIFTY"`, `"RELIANCE"`). */
  readonly s: string;
  /** Instrument class (`"index"` | `"stock"`). */
  readonly k: OptionSeriesKind;
  /** Active option expiry date in `YYYY-MM-DD` (IST calendar). */
  readonly e: string;
  /** Verified positive integer exchange contract lot size. */
  readonly lot: number;
  /** Lot-size provenance marker (e.g. `"api"`). */
  readonly ls: string;
  /** Server encoding epoch timestamp in milliseconds. */
  readonly t: number;
  /** Previous snapshot timestamp when tracked, else `null`. */
  readonly tp: number | null;
  /** Real underlying spot price (`> 0`). */
  readonly sp: number;
  /** Underlying previous session close (`null` when unavailable). */
  readonly pc: number | null;
  /** Nearest exchange ATM strike located via O(log K) binary search. */
  readonly atm: number;
  /** Active option leg tuples sorted by strike ascending, CE (0) then PE (1). */
  readonly r: readonly Schema1Tuple[];
  /** Sorted unique strike ladder across the full option chain. */
  readonly ks: readonly number[];
  /** Idle option leg tuples (`[]` when served with `?compact=1`). */
  readonly z: readonly Schema1Tuple[];
}

/** Intraday IST session minute bucket `[HHMM, epochMs]` (max 390 slots/day). */
export type MarketMinuteBucket = readonly [hhmm: string, epochMs: number];

export type MarketSnapshotStatus = 'complete' | 'partial';

// ============================================================================
// 2. SERVER-SIDE FLOW ENGINE ANALYTICS (`server/ENGINE/FLOW_ENGINE.mjs`)
// ============================================================================

export type GexRegime = 'positive-gamma' | 'negative-gamma' | 'neutral';

export interface OiWallLevel {
  readonly strike: number;
  readonly oi: number;
  readonly oiChange: number | null;
}

export interface SeriesPcrAnalytics {
  /** Put/Call Open Interest ratio (`null` when `totalCallOi === 0`). */
  readonly oi: number | null;
  /** Put/Call traded volume ratio (`null` when `totalCallVolume === 0`). */
  readonly volume: number | null;
  /** Put/Call OI-Change ratio (`null` when call OI change <= 0 or missing). */
  readonly oiChange: number | null;
  readonly totalCallOi: number;
  readonly totalPutOi: number;
  readonly totalCallVolume: number;
  readonly totalPutVolume: number;
  readonly callOiChange: number | null;
  readonly putOiChange: number | null;
}

export interface SeriesOiWallsAnalytics {
  readonly callWall: number | null;
  readonly callWallOi: number | null;
  readonly putWall: number | null;
  readonly putWallOi: number | null;
  /** Exact expiry Max Pain strike across active OI strikes (`null` if zero OI). */
  readonly maxPain: number | null;
  /** Top 3 Call OI resistance walls sorted by OI desc, strike asc. */
  readonly topCallStrikes: readonly OiWallLevel[];
  /** Top 3 Put OI support walls sorted by OI desc, strike desc. */
  readonly topPutStrikes: readonly OiWallLevel[];
}

export interface SeriesGexAnalytics {
  /** Total dealer Net GEX (`callGex + putGex`; SpotGamma sign convention). */
  readonly netGex: number | null;
  /** Dealer Call Gamma Exposure (`>= 0` when real gamma legs exist). */
  readonly callGex: number | null;
  /** Dealer Put Gamma Exposure (`<= 0` when real gamma legs exist). */
  readonly putGex: number | null;
  /** Spot-Shift Black-Scholes Zero-Gamma Flip strike (`null` if no crossing). */
  readonly flipStrike: number | null;
  readonly regime: GexRegime | null;
}

export interface SeriesAtmDriftAnalytics {
  /** Session-locked opening ATM strike (provisional before 09:15 IST open). */
  readonly openAtm: number;
  readonly currentAtm: number;
  /** `currentAtm - openAtm` in index/equity points. */
  readonly driftPts: number;
  /** Real ATM CE LTP + ATM PE LTP (`null` when either leg is unquoted). */
  readonly straddlePremium: number | null;
  /** `(straddlePremium / spot) * 100` (`null` when straddle unavailable). */
  readonly straddlePct: number | null;
}

export interface SeriesAnalytics {
  readonly symbol: string;
  readonly expiry: string;
  readonly spot: number;
  readonly pcr: SeriesPcrAnalytics;
  readonly oiWalls: SeriesOiWallsAnalytics;
  readonly gex: SeriesGexAnalytics;
  readonly atmDrift: SeriesAtmDriftAnalytics;
}
// ============================================================================
// 3. /api/market* WIRE ENVELOPES (`server/ROUTES/MARKET.mjs`)
// ============================================================================

export interface Schema1MarketSnapshot {
  readonly schema: 1;
  readonly t: number;
  readonly date: string;
  readonly series: readonly Schema1Series[];
  readonly analytics?: Readonly<Record<string, SeriesAnalytics>>;
  readonly minutes?: readonly MarketMinuteBucket[];
  readonly ladders?: Readonly<Record<string, readonly string[]>>;
  readonly status?: MarketSnapshotStatus;
  readonly missingCount?: number;
}

export interface MarketSnapshotApiResponse extends Schema1MarketSnapshot {
  readonly compact?: boolean;
  readonly strikes?: number;
  readonly requestedCount?: number;
  readonly category?: Exclude<InstrumentCategoryFilter, 'all'>;
  readonly missing?: readonly string[];
  readonly unknown?: readonly string[];
  readonly truncated?: boolean;
  readonly maxSymbols?: number;
}

export interface MarketSingleSymbolApiResponse {
  readonly schema: 1;
  readonly t: number;
  readonly date: string;
  readonly symbol: string;
  readonly compact: boolean;
  readonly series: Schema1Series;
  readonly expiries: readonly string[];
  readonly strikes?: number;
  readonly analytics?: SeriesAnalytics | null;
  readonly minutes?: readonly MarketMinuteBucket[];
}

export interface MarketAnalyticsApiResponse {
  readonly schema: 1;
  readonly t: number;
  readonly date: string;
  readonly status?: MarketSnapshotStatus;
  readonly count: number;
  readonly requestedCount?: number;
  readonly category?: Exclude<InstrumentCategoryFilter, 'all'>;
  readonly analytics: Readonly<Record<string, SeriesAnalytics>>;
  readonly missing?: readonly string[];
  readonly unknown?: readonly string[];
  readonly truncated?: boolean;
  readonly maxSymbols?: number;
}

export interface MarketSingleAnalyticsApiResponse {
  readonly schema: 1;
  readonly t: number;
  readonly date: string;
  readonly symbol: string;
  readonly analytics: SeriesAnalytics;
}

export interface MarketLaddersApiResponse {
  readonly schema: 1;
  readonly t: number;
  readonly date: string;
  readonly count: number;
  readonly requestedCount?: number;
  readonly category?: Exclude<InstrumentCategoryFilter, 'all'>;
  readonly ladders: Readonly<Record<string, readonly string[]>>;
  readonly missing?: readonly string[];
  readonly unknown?: readonly string[];
  readonly truncated?: boolean;
  readonly maxSymbols?: number;
}

export interface MarketSingleLadderApiResponse {
  readonly schema: 1;
  readonly t: number;
  readonly date: string;
  readonly symbol: string;
  readonly nearest: string;
  readonly count: number;
  readonly expiries: readonly string[];
}

export interface MarketMinutesApiResponse {
  readonly schema: 1;
  readonly t: number;
  readonly date: string;
  readonly count: number;
  readonly minutes: readonly MarketMinuteBucket[];
}

export type MarketAvailabilityState =
  | 'live'
  | 'warming'
  | 'circuit-open'
  | 'rate-limited'
  | 'no-token'
  | 'token-expired'
  | 'shutting-down'
  | 'not-found'
  | 'invalid-request'
  | 'offline'
  | 'error';

export interface MarketAvailabilityInfo {
  readonly state: MarketAvailabilityState;
  readonly retryable: boolean;
  readonly retryAfterMs: number | null;
  readonly status: number | null;
  readonly serverCode: string | null;
  readonly message: string;
}

// ============================================================================
// 4. RAW UPSTOX V2 OPTION CHAIN ROW CONTRACTS (`/api/options/chain/:symbol`)
// ============================================================================

export interface RawUpstoxOptionMarketData {
  readonly ltp?: number | null;
  readonly volume?: number | null;
  readonly oi?: number | null;
  readonly close_price?: number | null;
  readonly bid_price?: number | null;
  readonly bid_qty?: number | null;
  readonly ask_price?: number | null;
  readonly ask_qty?: number | null;
  readonly prev_oi?: number | null;
  readonly average_price?: number | null;
}

export interface RawUpstoxOptionGreeks {
  readonly vega?: number | null;
  readonly theta?: number | null;
  readonly gamma?: number | null;
  readonly delta?: number | null;
  readonly iv?: number | null;
  readonly pop?: number | null;
}

export interface RawUpstoxOptionLeg {
  readonly instrument_key?: string;
  readonly market_data?: RawUpstoxOptionMarketData | null;
  readonly option_greeks?: RawUpstoxOptionGreeks | null;
}

export interface RawUpstoxOptionChainRow {
  readonly expiry?: string;
  readonly pcr?: number | null;
  readonly strike_price: number;
  readonly underlying_key?: string;
  readonly underlying_spot_price?: number | null;
  readonly lot_size?: number | null;
  readonly call_options?: RawUpstoxOptionLeg | null;
  readonly put_options?: RawUpstoxOptionLeg | null;
}

// ============================================================================
// 5. UNIFIED DECODED DOMAIN & 60FPS COLUMNAR STRIKE MATRIX CONTRACTS
// ============================================================================

export type OptionMoneyness = 'ITM' | 'ATM' | 'OTM';

export type OiBuildupLabel =
  | 'long-buildup'
  | 'short-buildup'
  | 'short-covering'
  | 'long-unwinding'
  | 'neutral';

export type DecodedSeriesSource = 'schema1' | 'upstox-rows';

/**
 * Normalized single option leg decoded identically from either Schema-1
 * 18-column tuples or raw Upstox v2 option-chain rows (zero fabricated values).
 */
export interface DecodedOptionLeg {
  readonly strike: number;
  readonly side: OptionSide;
  readonly sideCode: OptionSideCode;
  readonly instrumentKey: string | null;
  readonly active: boolean;
  readonly moneyness: OptionMoneyness;
  readonly ltp: number | null;
  readonly prevClose: number | null;
  readonly changePts: number | null;
  readonly changePct: number | null;
  readonly oi: number | null;
  readonly prevOi: number | null;
  readonly oiChange: number | null;
  readonly oiChangePct: number | null;
  readonly volume: number | null;
  readonly prevVolume: number | null;
  readonly avgPrice: number | null;
  /** Implied volatility in percentage points (e.g. `14.52`), or `null`. */
  readonly iv: number | null;
  readonly bid: number | null;
  readonly ask: number | null;
  readonly bidQty: number | null;
  readonly askQty: number | null;
  readonly midPrice: number | null;
  readonly spreadPts: number | null;
  readonly spreadPct: number | null;
  readonly hasLiveBook: boolean;
  readonly dayHigh: number | null;
  readonly dayLow: number | null;
  readonly lastTradeAt: number | null;
  readonly delta: number | null;
  /** Real exchange Greeks available on raw Upstox v2 chains (`null` on Schema-1). */
  readonly gamma: number | null;
  readonly theta: number | null;
  readonly vega: number | null;
  readonly pop: number | null;
  /** Real intrinsic value `max(0, S - K)` (CE) or `max(0, K - S)` (PE). */
  readonly intrinsicValue: number;
  /** Real extrinsic / time value `ltp - intrinsicValue` (`null` when unquoted). */
  readonly timeValue: number | null;
  /** Volume / OI intraday churn ratio (`null` when OI <= 0 or missing). */
  readonly volumeToOi: number | null;
  readonly buildup: OiBuildupLabel | null;
}

/**
 * Paired CE + PE strike row centered on one exchange strike price with
 * verified straddle, synthetic future, and put-call parity diagnostics.
 */
export interface DecodedStrikeRow {
  readonly strike: number;
  readonly index: number;
  readonly isAtm: boolean;
  /** `strike - atm` in points. */
  readonly offsetFromAtm: number;
  /** Signed step distance from ATM index (`0` = ATM, `-1` = 1 strike below). */
  readonly stepIndexFromAtm: number;
  /** `((strike - spot) / spot) * 100`. */
  readonly distanceFromSpotPct: number;
  readonly call: DecodedOptionLeg | null;
  readonly put: DecodedOptionLeg | null;
  /** `call.ltp + put.ltp` when both legs are quoted and positive, else `null`. */
  readonly straddleLtp: number | null;
  /** `(straddleLtp / spot) * 100` when `straddleLtp` exists, else `null`. */
  readonly straddlePct: number | null;
  /** Synthetic forward `strike + call.ltp - put.ltp` when both legs quoted. */
  readonly syntheticFuture: number | null;
  /** `syntheticFuture - spot` basis/parity spread in points. */
  readonly putCallParityDiff: number | null;
  readonly totalOi: number;
  readonly totalVolume: number;
  readonly strikePcrOi: number | null;
  /** Local dealer Net GEX when real `gamma` & `lot` are present, else `null`. */
  readonly netGex: number | null;
}

/**
 * Complete decoded, immutable option-chain series shared across all downstream
 * tabs, Canvas charts, and institutional quant strategies.
 */
export interface DecodedOptionSeries {
  readonly symbol: string;
  readonly kind: OptionSeriesKind;
  readonly expiry: string;
  readonly dte: number | null;
  readonly lot: number | null;
  readonly lotSource: string | null;
  readonly timestamp: number;
  readonly prevTimestamp: number | null;
  readonly spot: number;
  readonly prevClose: number | null;
  readonly spotChangePts: number | null;
  readonly spotChangePct: number | null;
  readonly atm: number;
  readonly atmIndex: number;
  readonly strikeStep: number | null;
  readonly source: DecodedSeriesSource;
  readonly compact: boolean;
  /** Sorted unique strike prices (`strikes[i] === rows[i].strike`). */
  readonly strikes: readonly number[];
  /** Paired CE/PE strike rows aligned 1:1 with `strikes`. */
  readonly rows: readonly DecodedStrikeRow[];
  readonly activeLegCount: number;
  readonly idleLegCount: number;
  readonly totalCallOi: number;
  readonly totalPutOi: number;
  readonly totalCallVolume: number;
  readonly totalPutVolume: number;
  readonly pcrOi: number | null;
  readonly pcrVolume: number | null;
  readonly atmStraddleLtp: number | null;
  readonly atmStraddlePct: number | null;
  /** Server-side Flow Engine analytics attached when available. */
  readonly analytics: SeriesAnalytics | null;
  /** Active sorted expiries ladder when available. */
  readonly expiries: readonly string[];
}

/**
 * Contiguous TypedArray columns aligned 1:1 with `DecodedOptionSeries.strikes`
 * (`NaN` marks genuinely missing/unquoted metrics — zero fabricated zeros) for
 * 60fps HTML5 Canvas / GEX / IV-Skew / OI-Profile rendering.
 */
export interface StrikeMatrixColumnarArrays {
  readonly length: number;
  readonly strikes: Float64Array;
  readonly callLtp: Float64Array;
  readonly putLtp: Float64Array;
  readonly callOi: Float64Array;
  readonly putOi: Float64Array;
  readonly callOiChange: Float64Array;
  readonly putOiChange: Float64Array;
  readonly callVolume: Float64Array;
  readonly putVolume: Float64Array;
  readonly callIv: Float64Array;
  readonly putIv: Float64Array;
  readonly callDelta: Float64Array;
  readonly putDelta: Float64Array;
  readonly straddleLtp: Float64Array;
  readonly netGex: Float64Array;
}

export interface IvSkewSnapshot {
  readonly atmCallIv: number | null;
  readonly atmPutIv: number | null;
  readonly atmMeanIv: number | null;
  readonly otm25DeltaCallStrike: number | null;
  readonly otm25DeltaCallIv: number | null;
  readonly otm25DeltaPutStrike: number | null;
  readonly otm25DeltaPutIv: number | null;
  /** 25-Delta Risk Reversal (`put25Iv - call25Iv`; positive = downside put skew). */
  readonly riskReversal25Delta: number | null;
  /** 25-Delta Butterfly (`((call25Iv + put25Iv) / 2) - atmMeanIv`; smile curvature). */
  readonly butterfly25Delta: number | null;
}

export interface StrikeMatrixSummary {
  readonly strikeCount: number;
  readonly strikeStep: number | null;
  readonly maxCallOi: number;
  readonly maxPutOi: number;
  readonly maxCallOiStrike: number | null;
  readonly maxPutOiStrike: number | null;
  readonly maxCallVolume: number;
  readonly maxPutVolume: number;
  readonly maxPainStrike: number | null;
  readonly ivSkew: IvSkewSnapshot;
}

export interface StrikeWindowSlice {
  readonly centerStrike: number;
  readonly centerIndex: number;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly rows: readonly DecodedStrikeRow[];
}

export interface DeltaStrikeMatch {
  readonly side: OptionSide;
  readonly targetAbsDelta: number;
  readonly actualDelta: number;
  readonly deltaError: number;
  readonly strike: number;
  readonly rowIndex: number;
  readonly leg: DecodedOptionLeg;
}

/** O(1) + O(log K) pre-compiled strike lookup & columnar index (built by File 14). */
export interface StrikeMatrixIndex {
  readonly symbol: string;
  readonly expiry: string;
  readonly spot: number;
  readonly atm: number;
  readonly atmIndex: number;
  readonly strikes: readonly number[];
  readonly rows: readonly DecodedStrikeRow[];
  readonly rowByStrike: ReadonlyMap<number, DecodedStrikeRow>;
  readonly indexByStrike: ReadonlyMap<number, number>;
  readonly legByInstrumentKey: ReadonlyMap<string, DecodedOptionLeg>;
  readonly columns: StrikeMatrixColumnarArrays;
  readonly summary: StrikeMatrixSummary;
}
// ============================================================================
// 6. RUNTIME WIRE VALIDATORS (ZERO FAKE DEFAULTS)
// ============================================================================

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM_RE = /^(?:[01]\d|2[0-3])[0-5]\d$/;

function isValidIsoCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function isNullableFiniteNumber(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * Validates one 18-column compressed Schema-1 option tuple (`strike > 0`,
 * `side` in `{0, 1}`, and all remaining 16 numeric slots strictly `number | null`).
 */
export function isSchema1Tuple(value: unknown): value is Schema1Tuple {
  if (!Array.isArray(value) || value.length !== SCHEMA1_TUPLE_LENGTH) {
    return false;
  }

  if (!isPositiveFiniteNumber(value[SCHEMA1_TUPLE_FIELDS.STRIKE])) {
    return false;
  }

  const side = value[SCHEMA1_TUPLE_FIELDS.SIDE];
  if (side !== 0 && side !== 1) {
    return false;
  }

  for (let i = 2; i < SCHEMA1_TUPLE_LENGTH; i += 1) {
    if (!isNullableFiniteNumber(value[i])) {
      return false;
    }
  }

  return true;
}

/**
 * Validates one Schema-1 encoded option-chain series object emitted by
 * `server/ENGINE/MARKET_FILE.mjs` `encodeOptionSeries()`.
 */
export function isSchema1Series(value: unknown): value is Schema1Series {
  if (!isPlainRecord(value)) {
    return false;
  }

  if (
    typeof value.s !== 'string' ||
    !value.s.trim() ||
    (value.k !== 'index' && value.k !== 'stock') ||
    !isValidIsoCalendarDate(value.e) ||
    typeof value.lot !== 'number' ||
    !Number.isInteger(value.lot) ||
    value.lot <= 0 ||
    typeof value.t !== 'number' ||
    !Number.isFinite(value.t) ||
    value.t <= 0 ||
    !isPositiveFiniteNumber(value.sp) ||
    !isPositiveFiniteNumber(value.atm) ||
    !Array.isArray(value.r) ||
    !Array.isArray(value.ks)
  ) {
    return false;
  }

  if (value.pc !== null && value.pc !== undefined && !isPositiveFiniteNumber(value.pc)) {
    return false;
  }

  if (value.z !== undefined && !Array.isArray(value.z)) {
    return false;
  }

  return true;
}

function isOiWallLevel(value: unknown): value is OiWallLevel {
  return (
    isPlainRecord(value) &&
    isPositiveFiniteNumber(value.strike) &&
    isNonNegativeFiniteNumber(value.oi) &&
    isNullableFiniteNumber(value.oiChange)
  );
}

/**
 * Validates one server-side `SeriesAnalytics` payload computed by
 * `server/ENGINE/FLOW_ENGINE.mjs` `computeSeriesAnalytics()`.
 */
export function isSeriesAnalytics(value: unknown): value is SeriesAnalytics {
  if (!isPlainRecord(value)) {
    return false;
  }

  if (
    typeof value.symbol !== 'string' ||
    !value.symbol.trim() ||
    !isValidIsoCalendarDate(value.expiry) ||
    !isPositiveFiniteNumber(value.spot) ||
    !isPlainRecord(value.pcr) ||
    !isPlainRecord(value.oiWalls) ||
    !isPlainRecord(value.gex) ||
    !isPlainRecord(value.atmDrift)
  ) {
    return false;
  }

  const pcr = value.pcr;
  if (
    !isNullableFiniteNumber(pcr.oi) ||
    !isNullableFiniteNumber(pcr.volume) ||
    !isNullableFiniteNumber(pcr.oiChange) ||
    !isNonNegativeFiniteNumber(pcr.totalCallOi) ||
    !isNonNegativeFiniteNumber(pcr.totalPutOi) ||
    !isNonNegativeFiniteNumber(pcr.totalCallVolume) ||
    !isNonNegativeFiniteNumber(pcr.totalPutVolume) ||
    !isNullableFiniteNumber(pcr.callOiChange) ||
    !isNullableFiniteNumber(pcr.putOiChange)
  ) {
    return false;
  }

  const walls = value.oiWalls;
  if (
    !isNullableFiniteNumber(walls.callWall) ||
    !isNullableFiniteNumber(walls.callWallOi) ||
    !isNullableFiniteNumber(walls.putWall) ||
    !isNullableFiniteNumber(walls.putWallOi) ||
    !isNullableFiniteNumber(walls.maxPain) ||
    !Array.isArray(walls.topCallStrikes) ||
    !Array.isArray(walls.topPutStrikes) ||
    !walls.topCallStrikes.every(isOiWallLevel) ||
    !walls.topPutStrikes.every(isOiWallLevel)
  ) {
    return false;
  }

  const gex = value.gex;
  const validRegime =
    gex.regime === null ||
    gex.regime === 'positive-gamma' ||
    gex.regime === 'negative-gamma' ||
    gex.regime === 'neutral';
  if (
    !validRegime ||
    !isNullableFiniteNumber(gex.netGex) ||
    !isNullableFiniteNumber(gex.callGex) ||
    !isNullableFiniteNumber(gex.putGex) ||
    !isNullableFiniteNumber(gex.flipStrike)
  ) {
    return false;
  }

  const drift = value.atmDrift;
  if (
    !isPositiveFiniteNumber(drift.openAtm) ||
    !isPositiveFiniteNumber(drift.currentAtm) ||
    typeof drift.driftPts !== 'number' ||
    !Number.isFinite(drift.driftPts) ||
    !isNullableFiniteNumber(drift.straddlePremium) ||
    !isNullableFiniteNumber(drift.straddlePct)
  ) {
    return false;
  }

  return true;
}

/**
 * Validates one intraday IST session minute bucket `[HHMM, epochMs]`.
 */
export function isMarketMinuteBucket(value: unknown): value is MarketMinuteBucket {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'string' &&
    HHMM_RE.test(value[0]) &&
    isPositiveFiniteNumber(value[1])
  );
}

/**
 * Client-side structural mirror of `server/ENGINE/MARKET_FILE.mjs`
 * `validateSchema1Snapshot()` verifying the envelope and leading series items.
 */
export function isSchema1MarketSnapshot(
  value: unknown
): value is Schema1MarketSnapshot {
  if (!isPlainRecord(value)) {
    return false;
  }

  if (
    value.schema !== 1 ||
    !isPositiveFiniteNumber(value.t) ||
    !isValidIsoCalendarDate(value.date) ||
    !Array.isArray(value.series) ||
    value.series.length === 0
  ) {
    return false;
  }

  const sampleCount = Math.min(value.series.length, 5);
  for (let i = 0; i < sampleCount; i += 1) {
    if (!isSchema1Series(value.series[i])) {
      return false;
    }
  }

  return true;
}

/**
 * Validates one raw Upstox v2 option-chain strike row returned by
 * `GET /api/options/chain/:symbol`.
 */
export function isRawUpstoxOptionChainRow(
  value: unknown
): value is RawUpstoxOptionChainRow {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (!isPositiveFiniteNumber(value.strike_price)) {
    return false;
  }
  const hasCall = value.call_options !== undefined && value.call_options !== null;
  const hasPut = value.put_options !== undefined && value.put_options !== null;
  if (hasCall && !isPlainRecord(value.call_options)) {
    return false;
  }
  if (hasPut && !isPlainRecord(value.put_options)) {
    return false;
  }
  return hasCall || hasPut;
}
