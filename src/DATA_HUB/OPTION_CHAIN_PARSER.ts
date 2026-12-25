// src/DATA_HUB/OPTION_CHAIN_PARSER.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/OPTION_CHAIN_PARSER.ts — STEP 01 (FILE 12/19)
 * PURE SCHEMA-1 & UPSTOX V2 OPTION-CHAIN DECOMPRESSOR, PARITY & SNAPSHOT PARSER
 * ============================================================================
 *
 * Single Responsibility:
 *   Serve as the 100% pure, side-effect-free option-chain parser bridging both
 *   backend wire formats into a single unified `DecodedOptionSeries` domain
 *   model (zero fetch, zero store mutation, zero UI imports):
 *     - Path A: Decompresses 18-column Schema-1 tuples (`r[]` active + `z[]`
 *       idle) emitted by `server/ENGINE/MARKET_FILE.mjs` & `/api/market`.
 *     - Path B: Normalizes raw Upstox v2 option-chain rows (`rows[]`) returned
 *       by `/api/options/chain/:symbol` with full exchange Greeks (`gamma`,
 *       `theta`, `vega`, `delta`, `iv`, `pop`) and per-strike SpotGamma GEX.
 *     - Computes verified option-desk math strictly from real fields:
 *       intrinsic/extrinsic time value, bid-ask spread/mid-price (rejecting
 *       inverted books), ATM/strike straddle %, synthetic forward
 *       (`K + C - P`), put-call parity basis, modal strike step, O(log K) ATM
 *       alignment, volume/OI churn, and unit-safe NSE OI buildup labels.
 *     - Decodes full `/api/market` snapshots fault-tolerantly into O(1) maps
 *       (`seriesBySymbol`, `analyticsBySymbol`, `laddersBySymbol`, validated
 *       `minutes[]`) with factual drop telemetry so one corrupt symbol never
 *       breaks the remaining universe.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./MARKET_TYPES` (`isPlainRecord`),
 *              `./OPTIONS_ATM_API` (`computeDaysToExpiryIst`,
 *              `computeOptionLegMetrics`, `getTodayIstDateKey`,
 *              `isValidExpiryDate`),
 *              `./OPTION_CHAIN_TYPES` (Schema-1 constants, wire & decoded
 *              contracts, and runtime wire guards).
 *   - Exports: `DecodeLegContext`, `DecodeSchema1SeriesOptions`,
 *              `DecodeUpstoxChainInput`, `DecodeMarketSnapshotOptions`,
 *              `DecodedMarketSnapshotResult`, `inferStrikeStep`,
 *              `findNearestStrikeIndex`, `classifyOptionMoneyness`,
 *              `classifyOptionBuildup`, `normalizeIvPercent`,
 *              `decodeSchema1Tuple`, `decodeUpstoxOptionLeg`,
 *              `decodeSchema1Series`, `decodeUpstoxChainRows`,
 *              `decodeMarketSnapshot`.
 *   - State:   Zero mutable module state (100% pure functions; safe in browser
 *              main thread, Web Workers, and Termux/Node tests).
 *
 * Connected Modules:
 *   - Imports: `./MARKET_TYPES`, `./OPTIONS_ATM_API`, `./OPTION_CHAIN_TYPES`
 *   - Used by: `STRIKE_MATRIX_INDEXER.ts`, `OPTION_CHAIN_SERVICE.ts`,
 *              `MARKET_STORE.ts`, `STRATEGIES_LIB/`, `CHART_PAGE/`,
 *              `INTRADAY_BOOSTER/`, and `STEP 10 Market Bridge` via `@/DATA_HUB`.
 * ============================================================================
 */

import { isPlainRecord } from './MARKET_TYPES';
import {
  computeDaysToExpiryIst,
  computeOptionLegMetrics,
  getTodayIstDateKey,
  isValidExpiryDate,
} from './OPTIONS_ATM_API';
import {
  SCHEMA1_TUPLE_FIELDS,
  isMarketMinuteBucket,
  isRawUpstoxOptionChainRow,
  isSchema1Series,
  isSchema1Tuple,
  isSeriesAnalytics,
} from './OPTION_CHAIN_TYPES';
import type {
  DecodedOptionLeg,
  DecodedOptionSeries,
  DecodedSeriesSource,
  DecodedStrikeRow,
  MarketMinuteBucket,
  MarketSnapshotStatus,
  OiBuildupLabel,
  OptionMoneyness,
  OptionSeriesKind,
  OptionSide,
  OptionSideCode,
  RawUpstoxOptionChainRow,
  RawUpstoxOptionLeg,
  Schema1Series,
  Schema1Tuple,
  SeriesAnalytics,
} from './OPTION_CHAIN_TYPES';

export interface DecodeLegContext {
  /** Real underlying spot price (`> 0`). */
  readonly spot: number;
  /** Exchange ATM strike price (`> 0`). */
  readonly atm: number;
  /** Whether the leg belongs to the active (`r`) or idle (`z`) bucket. */
  readonly active?: boolean;
}

export interface DecodeSchema1SeriesOptions {
  /** Include idle `z[]` tuples alongside active `r[]` tuples (default: `true`). */
  readonly includeIdle?: boolean;
  /** Optional server-side `SeriesAnalytics` record to attach. */
  readonly analytics?: SeriesAnalytics | null;
  /** Optional active sorted expiries ladder for this underlying. */
  readonly expiries?: readonly string[];
  /** Reference IST calendar date (`YYYY-MM-DD`) for deterministic DTE math. */
  readonly todayIst?: string;
  /** Override compact flag if known from the outer `/api/market` envelope. */
  readonly compact?: boolean;
}

export interface DecodeUpstoxChainInput {
  readonly symbol: string;
  readonly kind: OptionSeriesKind;
  readonly expiry: string;
  readonly rows: readonly unknown[];
  /** Spot fallback when `underlying_spot_price` is absent on chain rows. */
  readonly spotLtp?: number | null;
  /** Underlying previous close (`null` if unavailable). */
  readonly prevClose?: number | null;
  /** Verified positive integer contract lot size (`null` if unverified). */
  readonly lot?: number | null;
  readonly lotSource?: string | null;
  readonly timestamp?: number;
  readonly analytics?: SeriesAnalytics | null;
  readonly expiries?: readonly string[];
  readonly todayIst?: string;
}

export interface DecodeMarketSnapshotOptions {
  /** Include idle `z[]` tuples inside decoded series (default: `true`). */
  readonly includeIdle?: boolean;
  /** Reference IST calendar date (`YYYY-MM-DD`) for deterministic DTE math. */
  readonly todayIst?: string;
}

export interface DecodedMarketSnapshotResult {
  readonly schema: 1;
  readonly timestamp: number;
  readonly date: string;
  readonly status: MarketSnapshotStatus;
  readonly compact: boolean;
  readonly strikesWindow: number | null;
  readonly missingCount: number;
  readonly series: readonly DecodedOptionSeries[];
  readonly seriesBySymbol: ReadonlyMap<string, DecodedOptionSeries>;
  readonly analyticsBySymbol: ReadonlyMap<string, SeriesAnalytics>;
  readonly laddersBySymbol: ReadonlyMap<string, readonly string[]>;
  readonly minutes: readonly MarketMinuteBucket[];
  readonly droppedSeriesCount: number;
  readonly droppedTupleCount: number;
  readonly droppedAnalyticsCount: number;
  readonly droppedMinutesCount: number;
}

const EMPTY_STRING_ARRAY: readonly string[] = Object.freeze([]);

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toPositive(value: unknown): number | null {
  const n = toFiniteNumber(value);
  return n !== null && n > 0 ? n : null;
}

function toNonNegative(value: unknown): number | null {
  const n = toFiniteNumber(value);
  return n !== null && n >= 0 ? n : null;
}

function toNonNegativeInt(value: unknown): number | null {
  const n = toNonNegative(value);
  return n === null ? null : Math.round(n);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round3(value: number): number {
  return Math.round(value * 1_000) / 1_000;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function roundNullable2(value: number | null): number | null {
  return value === null ? null : round2(value);
}

function sanitizeDelta(value: unknown): number | null {
  const n = toFiniteNumber(value);
  if (n === null || Math.abs(n) > 1.05) {
    return null;
  }
  return round4(n);
}

function sanitizeOptionalGreek(value: unknown, maxAbs: number): number | null {
  const n = toFiniteNumber(value);
  if (n === null || Math.abs(n) > maxAbs) {
    return null;
  }
  return round4(n);
}

/**
 * Harmonizes option implied volatility across percentage (`14.5`) and decimal
 * (`0.145`) exchange representations into bounded percentage points `[0.5, 500]`,
 * returning `null` when missing or non-positive.
 */
export function normalizeIvPercent(rawIv: unknown): number | null {
  const n = toPositive(rawIv);
  if (n === null) {
    return null;
  }
  // Values in (0, 2] with fractional precision represent decimal vol (e.g. 0.145 -> 14.5%).
  // Note: NSE exchange IVs in percent are typically >= 3% (Upstox v2 emits 14.52 or 0.1452).
  const pct = n <= 1.5 ? n * 100 : n;
  if (pct < 0.5 || pct > 500) {
    return null;
  }
  return round2(pct);
}

/**
 * Infers the exchange strike interval (e.g. `50` for NIFTY, `100` for BANKNIFTY)
 * as the modal positive difference between consecutive sorted strikes.
 * Immune to isolated missing middle strikes or deep OTM wide gaps.
 */
export function inferStrikeStep(strikes: readonly number[]): number | null {
  if (strikes.length < 2) {
    return null;
  }

  const freq = new Map<number, number>();
  for (let i = 1; i < strikes.length; i += 1) {
    const prev = strikes[i - 1];
    const curr = strikes[i];
    if (prev === undefined || curr === undefined) {
      continue;
    }
    const diff = round2(curr - prev);
    if (diff > 0) {
      freq.set(diff, (freq.get(diff) ?? 0) + 1);
    }
  }

  if (freq.size === 0) {
    return null;
  }

  let bestStep: number | null = null;
  let bestCount = -1;

  for (const [step, count] of freq.entries()) {
    if (
      count > bestCount ||
      (count === bestCount && bestStep !== null && step < bestStep)
    ) {
      bestCount = count;
      bestStep = step;
    }
  }

  return bestStep;
}

/**
 * O(log K) binary search locating the index of the strike closest to `target`
 * inside a strictly ascending unique strike array (`-1` when empty).
 * On exact midpoint ties, deterministically selects the lower strike (matching
 * `server/ENGINE/MARKET_FILE.mjs` `findNearestStrike()`).
 */
export function findNearestStrikeIndex(
  sortedStrikes: readonly number[],
  target: number
): number {
  const len = sortedStrikes.length;
  if (len === 0 || !Number.isFinite(target)) {
    return -1;
  }

  let lo = 0;
  let hi = len - 1;

  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const midVal = sortedStrikes[mid] ?? 0;
    if (midVal < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  if (lo > 0) {
    const prevVal = sortedStrikes[lo - 1] ?? 0;
    const currVal = sortedStrikes[lo] ?? 0;
    if (Math.abs(prevVal - target) <= Math.abs(currVal - target)) {
      return lo - 1;
    }
  }

  return lo;
}

/**
 * Classifies an option leg's moneyness relative to the exchange ATM strike.
 */
export function classifyOptionMoneyness(
  side: OptionSide,
  strike: number,
  atm: number
): OptionMoneyness {
  if (strike === atm) {
    return 'ATM';
  }
  if (side === 'CE') {
    return strike < atm ? 'ITM' : 'OTM';
  }
  return strike > atm ? 'ITM' : 'OTM';
}

/**
 * Classifies NSE option Open-Interest buildup strictly from verified
 * `changePts` and `oiChange`. Returns `null` when either input is missing.
 */
export function classifyOptionBuildup(
  changePts: number | null,
  oiChange: number | null
): OiBuildupLabel | null {
  if (
    changePts === null ||
    oiChange === null ||
    !Number.isFinite(changePts) ||
    !Number.isFinite(oiChange)
  ) {
    return null;
  }

  if (changePts === 0 || oiChange === 0) {
    return 'neutral';
  }

  if (changePts > 0 && oiChange > 0) {
    return 'long-buildup';
  }
  if (changePts < 0 && oiChange > 0) {
    return 'short-buildup';
  }
  if (changePts > 0 && oiChange < 0) {
    return 'short-covering';
  }
  return 'long-unwinding';
}
interface RawLegBuildInput {
  readonly strike: number;
  readonly side: OptionSide;
  readonly sideCode: OptionSideCode;
  readonly instrumentKey: string | null;
  readonly active: boolean;
  readonly spot: number;
  readonly atm: number;
  readonly ltp: number | null;
  readonly prevClose: number | null;
  readonly oi: number | null;
  readonly prevOi: number | null;
  readonly volume: number | null;
  readonly prevVolume: number | null;
  readonly avgPrice: number | null;
  readonly iv: number | null;
  readonly bid: number | null;
  readonly ask: number | null;
  readonly bidQty: number | null;
  readonly askQty: number | null;
  readonly dayHigh: number | null;
  readonly dayLow: number | null;
  readonly lastTradeAt: number | null;
  readonly delta: number | null;
  readonly gamma: number | null;
  readonly theta: number | null;
  readonly vega: number | null;
  readonly pop: number | null;
}

/**
 * Shared zero-fabrication leg constructor guaranteeing identical derived math
 * across both Schema-1 tuples and raw Upstox v2 option-chain legs.
 */
function buildDecodedOptionLeg(input: RawLegBuildInput): DecodedOptionLeg {
  const bookMetrics = computeOptionLegMetrics(
    input.ltp,
    input.bid,
    input.ask,
    input.oi
  );

  const ltp = bookMetrics.ltp;
  const prevClose = roundNullable2(input.prevClose);
  const oi = bookMetrics.oi;
  const prevOi = input.prevOi;

  const changePts =
    ltp !== null && prevClose !== null && prevClose > 0
      ? round2(ltp - prevClose)
      : null;

  const changePct =
    changePts !== null && prevClose !== null && prevClose > 0
      ? round2((changePts / prevClose) * 100)
      : null;

  const oiChange =
    oi !== null && prevOi !== null ? Math.round(oi - prevOi) : null;

  const oiChangePct =
    oiChange !== null && prevOi !== null && prevOi > 0
      ? round2((oiChange / prevOi) * 100)
      : null;

  const intrinsicValue =
    input.side === 'CE'
      ? round2(Math.max(0, input.spot - input.strike))
      : round2(Math.max(0, input.strike - input.spot));

  const timeValue =
    ltp !== null ? round2(ltp - intrinsicValue) : null;

  const volumeToOi =
    input.volume !== null && oi !== null && oi > 0
      ? round3(input.volume / oi)
      : null;

  const buildup = classifyOptionBuildup(changePts, oiChange);
  const moneyness = classifyOptionMoneyness(
    input.side,
    input.strike,
    input.atm
  );

  return Object.freeze({
    strike: input.strike,
    side: input.side,
    sideCode: input.sideCode,
    instrumentKey: input.instrumentKey,
    active: input.active,
    moneyness,
    ltp,
    prevClose,
    changePts,
    changePct,
    oi,
    prevOi,
    oiChange,
    oiChangePct,
    volume: input.volume,
    prevVolume: input.prevVolume,
    avgPrice: roundNullable2(input.avgPrice),
    iv: input.iv,
    bid: bookMetrics.bid,
    ask: bookMetrics.ask,
    bidQty: input.bidQty,
    askQty: input.askQty,
    midPrice: bookMetrics.midPrice,
    spreadPts: bookMetrics.spreadPts,
    spreadPct: bookMetrics.spreadPct,
    hasLiveBook: bookMetrics.hasLiveBook,
    dayHigh: roundNullable2(input.dayHigh),
    dayLow: roundNullable2(input.dayLow),
    lastTradeAt: input.lastTradeAt,
    delta: input.delta,
    gamma: input.gamma,
    theta: input.theta,
    vega: input.vega,
    pop: input.pop,
    intrinsicValue,
    timeValue,
    volumeToOi,
    buildup,
  });
}

/**
 * Decompresses one 18-column Schema-1 option tuple into a frozen
 * `DecodedOptionLeg` using `SCHEMA1_TUPLE_FIELDS` column-for-column.
 * Returns `null` if the tuple fails structural validation.
 */
export function decodeSchema1Tuple(
  rawTuple: unknown,
  context: DecodeLegContext
): DecodedOptionLeg | null {
  if (
    !isSchema1Tuple(rawTuple) ||
    !Number.isFinite(context.spot) ||
    context.spot <= 0 ||
    !Number.isFinite(context.atm) ||
    context.atm <= 0
  ) {
    return null;
  }

  const tuple: Schema1Tuple = rawTuple;
  const F = SCHEMA1_TUPLE_FIELDS;

  const strike = tuple[F.STRIKE];
  const sideCode: OptionSideCode = tuple[F.SIDE];
  const side: OptionSide = sideCode === 0 ? 'CE' : 'PE';

  const oi = toNonNegativeInt(tuple[F.OI]);
  const volume = toNonNegativeInt(tuple[F.VOLUME]);
  const inferredActive = (oi ?? 0) > 0 || (volume ?? 0) > 0;
  const active =
    context.active !== undefined ? context.active : inferredActive;

  return buildDecodedOptionLeg({
    strike,
    side,
    sideCode,
    instrumentKey: null,
    active,
    spot: context.spot,
    atm: context.atm,
    ltp: toNonNegative(tuple[F.LTP]),
    prevClose: toPositive(tuple[F.PREV_CLOSE]),
    oi,
    prevOi: toNonNegativeInt(tuple[F.PREV_OI]),
    volume,
    prevVolume: toNonNegativeInt(tuple[F.PREV_VOLUME]),
    avgPrice: toPositive(tuple[F.AVG_PRICE]),
    iv: normalizeIvPercent(tuple[F.IV]),
    bid: toNonNegative(tuple[F.BID]),
    ask: toNonNegative(tuple[F.ASK]),
    bidQty: toNonNegativeInt(tuple[F.BID_QTY]),
    askQty: toNonNegativeInt(tuple[F.ASK_QTY]),
    dayHigh: toPositive(tuple[F.DAY_HIGH]),
    dayLow: toPositive(tuple[F.DAY_LOW]),
    lastTradeAt: toPositive(tuple[F.LAST_TRADE_AT]),
    delta: sanitizeDelta(tuple[F.DELTA]),
    gamma: null,
    theta: null,
    vega: null,
    pop: null,
  });
}

/**
 * Decodes one raw Upstox v2 option leg (`call_options` or `put_options` from
 * `/api/options/chain/:symbol`) into the exact same `DecodedOptionLeg` shape,
 * retaining full exchange Greeks (`gamma`, `theta`, `vega`, `pop`) and
 * `instrument_key`.
 */
export function decodeUpstoxOptionLeg(
  strike: number,
  side: OptionSide,
  rawLeg: unknown,
  context: DecodeLegContext
): DecodedOptionLeg | null {
  if (
    !Number.isFinite(strike) ||
    strike <= 0 ||
    !Number.isFinite(context.spot) ||
    context.spot <= 0 ||
    !Number.isFinite(context.atm) ||
    context.atm <= 0 ||
    !isPlainRecord(rawLeg)
  ) {
    return null;
  }

  const leg = rawLeg as RawUpstoxOptionLeg;
  const md = isPlainRecord(leg.market_data) ? leg.market_data : null;
  if (!md) {
    return null;
  }

  const greeks = isPlainRecord(leg.option_greeks) ? leg.option_greeks : null;
  const oi = toNonNegativeInt(md.oi);
  const volume = toNonNegativeInt(md.volume);
  const active =
    context.active !== undefined
      ? context.active
      : (oi ?? 0) > 0 || (volume ?? 0) > 0;

  const instrumentKey =
    typeof leg.instrument_key === 'string' && leg.instrument_key.trim().length > 0
      ? leg.instrument_key.trim()
      : null;

  return buildDecodedOptionLeg({
    strike,
    side,
    sideCode: side === 'CE' ? 0 : 1,
    instrumentKey,
    active,
    spot: context.spot,
    atm: context.atm,
    ltp: toNonNegative(md.ltp),
    prevClose: toPositive(md.close_price),
    oi,
    prevOi: toNonNegativeInt(md.prev_oi),
    volume,
    prevVolume: null,
    avgPrice: toPositive(md.average_price),
    iv: normalizeIvPercent(greeks?.iv),
    bid: toNonNegative(md.bid_price),
    ask: toNonNegative(md.ask_price),
    bidQty: toNonNegativeInt(md.bid_qty),
    askQty: toNonNegativeInt(md.ask_qty),
    dayHigh: null,
    dayLow: null,
    lastTradeAt: null,
    delta: sanitizeDelta(greeks?.delta),
    gamma: sanitizeOptionalGreek(greeks?.gamma, 10),
    theta: sanitizeOptionalGreek(greeks?.theta, 10_000),
    vega: sanitizeOptionalGreek(greeks?.vega, 10_000),
    pop: sanitizeOptionalGreek(greeks?.pop, 100),
  });
}

interface MutableStrikePair {
  call: DecodedOptionLeg | null;
  put: DecodedOptionLeg | null;
}

/**
 * Deterministic collision resolver when duplicate tuples appear for the same
 * `(strike, side)`: prefers active legs, then higher OI, then higher volume.
 */
function pickBetterLeg(
  existing: DecodedOptionLeg | null,
  candidate: DecodedOptionLeg
): DecodedOptionLeg {
  if (!existing) {
    return candidate;
  }
  if (candidate.active && !existing.active) {
    return candidate;
  }
  if (!candidate.active && existing.active) {
    return existing;
  }
  const candOi = candidate.oi ?? -1;
  const existOi = existing.oi ?? -1;
  if (candOi !== existOi) {
    return candOi > existOi ? candidate : existing;
  }
  const candVol = candidate.volume ?? -1;
  const existVol = existing.volume ?? -1;
  return candVol > existVol ? candidate : existing;
}

/**
 * Assembles sorted, frozen `DecodedStrikeRow[]` and series-wide totals from
 * paired CE/PE legs with exact synthetic parity, straddle %, and SpotGamma GEX.
 */
function assembleDecodedSeries(params: {
  readonly symbol: string;
  readonly kind: OptionSeriesKind;
  readonly expiry: string;
  readonly lot: number | null;
  readonly lotSource: string | null;
  readonly timestamp: number;
  readonly prevTimestamp: number | null;
  readonly spot: number;
  readonly prevClose: number | null;
  readonly atmOverride: number | null;
  readonly source: DecodedSeriesSource;
  readonly compact: boolean;
  readonly pairsByStrike: ReadonlyMap<number, MutableStrikePair>;
  readonly analytics: SeriesAnalytics | null;
  readonly expiries: readonly string[];
  readonly todayIst: string;
}): DecodedOptionSeries | null {
  if (params.pairsByStrike.size === 0) {
    return null;
  }

  const strikes = [...params.pairsByStrike.keys()].sort((a, b) => a - b);
  const atmIndex =
    params.atmOverride !== null
      ? findNearestStrikeIndex(strikes, params.atmOverride)
      : findNearestStrikeIndex(strikes, params.spot);

  if (atmIndex < 0) {
    return null;
  }

  const resolvedAtm =
    params.atmOverride !== null && params.pairsByStrike.has(params.atmOverride)
      ? params.atmOverride
      : (strikes[atmIndex] ?? params.spot);

  const strikeStep = inferStrikeStep(strikes);
  const gexScale =
    params.lot !== null && params.lot > 0
      ? params.lot * params.spot * params.spot * 0.01
      : null;

  let activeLegCount = 0;
  let idleLegCount = 0;
  let totalCallOi = 0;
  let totalPutOi = 0;
  let totalCallVolume = 0;
  let totalPutVolume = 0;
  let atmStraddleLtp: number | null = null;
  let atmStraddlePct: number | null = null;

  const rows: DecodedStrikeRow[] = new Array<DecodedStrikeRow>(strikes.length);

  for (let i = 0; i < strikes.length; i += 1) {
    const strike = strikes[i]!;
    const pair = params.pairsByStrike.get(strike);
    const call = pair?.call ?? null;
    const put = pair?.put ?? null;

    if (call) {
      if (call.active) {
        activeLegCount += 1;
      } else {
        idleLegCount += 1;
      }
      totalCallOi += call.oi ?? 0;
      totalCallVolume += call.volume ?? 0;
    }

    if (put) {
      if (put.active) {
        activeLegCount += 1;
      } else {
        idleLegCount += 1;
      }
      totalPutOi += put.oi ?? 0;
      totalPutVolume += put.volume ?? 0;
    }

    const callLtp = call?.ltp ?? null;
    const putLtp = put?.ltp ?? null;
    const bothQuotedPositive =
      callLtp !== null && callLtp > 0 && putLtp !== null && putLtp > 0;

    const straddleLtp = bothQuotedPositive ? round2(callLtp + putLtp) : null;
    const straddlePct =
      straddleLtp !== null ? round2((straddleLtp / params.spot) * 100) : null;

    const syntheticFuture = bothQuotedPositive
      ? round2(strike + callLtp - putLtp)
      : null;
    const putCallParityDiff =
      syntheticFuture !== null ? round2(syntheticFuture - params.spot) : null;

    const ceOi = call?.oi ?? 0;
    const peOi = put?.oi ?? 0;
    const totalOi = ceOi + peOi;
    const totalVolume = (call?.volume ?? 0) + (put?.volume ?? 0);
    const strikePcrOi = ceOi > 0 ? round3(peOi / ceOi) : null;

    // SpotGamma dealer convention matching FLOW_ENGINE.mjs (real gamma + verified lot only).
    let netGex: number | null = null;
    if (gexScale !== null) {
      const ceGamma = call?.gamma !== null && call !== null && call.gamma > 0 ? call.gamma : null;
      const peGamma = put?.gamma !== null && put !== null && put.gamma > 0 ? put.gamma : null;
      if (ceGamma !== null || peGamma !== null) {
        let localGex = 0;
        let hasContrib = false;
        if (ceGamma !== null && ceOi > 0) {
          localGex += ceOi * ceGamma * gexScale;
          hasContrib = true;
        }
        if (peGamma !== null && peOi > 0) {
          localGex -= peOi * peGamma * gexScale;
          hasContrib = true;
        }
        if (hasContrib) {
          netGex = round2(localGex);
        }
      }
    }

    const isAtm = strike === resolvedAtm;
    if (isAtm) {
      atmStraddleLtp = straddleLtp;
      atmStraddlePct = straddlePct;
    }

    rows[i] = Object.freeze({
      strike,
      index: i,
      isAtm,
      offsetFromAtm: round2(strike - resolvedAtm),
      stepIndexFromAtm: i - atmIndex,
      distanceFromSpotPct: round2(((strike - params.spot) / params.spot) * 100),
      call,
      put,
      straddleLtp,
      straddlePct,
      syntheticFuture,
      putCallParityDiff,
      totalOi,
      totalVolume,
      strikePcrOi,
      netGex,
    });
  }

  const spotChangePts =
    params.prevClose !== null && params.prevClose > 0
      ? round2(params.spot - params.prevClose)
      : null;
  const spotChangePct =
    spotChangePts !== null && params.prevClose !== null && params.prevClose > 0
      ? round2((spotChangePts / params.prevClose) * 100)
      : null;

  const pcrOi = totalCallOi > 0 ? round3(totalPutOi / totalCallOi) : null;
  const pcrVolume =
    totalCallVolume > 0 ? round3(totalPutVolume / totalCallVolume) : null;

  const cleanExpiries =
    params.expiries.length > 0
      ? Object.freeze(
          [...new Set(params.expiries.filter(isValidExpiryDate))].sort((a, b) =>
            a.localeCompare(b)
          )
        )
      : EMPTY_STRING_ARRAY;

  return Object.freeze({
    symbol: params.symbol,
    kind: params.kind,
    expiry: params.expiry,
    dte: computeDaysToExpiryIst(params.expiry, params.todayIst),
    lot: params.lot,
    lotSource: params.lotSource,
    timestamp: Math.round(params.timestamp),
    prevTimestamp:
      params.prevTimestamp !== null && Number.isFinite(params.prevTimestamp)
        ? Math.round(params.prevTimestamp)
        : null,
    spot: round2(params.spot),
    prevClose: roundNullable2(params.prevClose),
    spotChangePts,
    spotChangePct,
    atm: resolvedAtm,
    atmIndex,
    strikeStep,
    source: params.source,
    compact: params.compact,
    strikes: Object.freeze(strikes),
    rows: Object.freeze(rows),
    activeLegCount,
    idleLegCount,
    totalCallOi,
    totalPutOi,
    totalCallVolume,
    totalPutVolume,
    pcrOi,
    pcrVolume,
    atmStraddleLtp,
    atmStraddlePct,
    analytics: params.analytics,
    expiries: cleanExpiries,
  });
}
/**
 * Decodes one compressed `Schema1Series` object from `/api/market` or
 * `/api/options/chain/:symbol?schema=1` into an immutable `DecodedOptionSeries`.
 * Returns `{ series, droppedTuples }` or `null` if the series header is invalid.
 */
function decodeSchema1SeriesInternal(
  rawSeries: unknown,
  options?: DecodeSchema1SeriesOptions
): {
  readonly series: DecodedOptionSeries;
  readonly droppedTuples: number;
} | null {
  if (!isSchema1Series(rawSeries)) {
    return null;
  }

  const wire: Schema1Series = rawSeries;
  const includeIdle = options?.includeIdle !== false;
  const todayIst =
    options?.todayIst && isValidExpiryDate(options.todayIst)
      ? options.todayIst
      : getTodayIstDateKey(wire.t);

  const pairsByStrike = new Map<number, MutableStrikePair>();
  let droppedTuples = 0;

  const ingestTuple = (rawTuple: unknown, active: boolean): void => {
    const leg = decodeSchema1Tuple(rawTuple, {
      spot: wire.sp,
      atm: wire.atm,
      active,
    });
    if (!leg) {
      droppedTuples += 1;
      return;
    }

    let pair = pairsByStrike.get(leg.strike);
    if (!pair) {
      pair = { call: null, put: null };
      pairsByStrike.set(leg.strike, pair);
    }

    if (leg.side === 'CE') {
      pair.call = pickBetterLeg(pair.call, leg);
    } else {
      pair.put = pickBetterLeg(pair.put, leg);
    }
  };

  for (const tuple of wire.r) {
    ingestTuple(tuple, true);
  }

  const idleList = Array.isArray(wire.z) ? wire.z : [];
  if (includeIdle && idleList.length > 0) {
    for (const tuple of idleList) {
      ingestTuple(tuple, false);
    }
  }

  const isCompact =
    options?.compact !== undefined ? options.compact : idleList.length === 0;

  const decoded = assembleDecodedSeries({
    symbol: wire.s.trim().toUpperCase(),
    kind: wire.k,
    expiry: wire.e,
    lot: wire.lot,
    lotSource: typeof wire.ls === 'string' && wire.ls.trim() ? wire.ls.trim() : null,
    timestamp: wire.t,
    prevTimestamp: wire.tp ?? null,
    spot: wire.sp,
    prevClose: toPositive(wire.pc),
    atmOverride: wire.atm,
    source: 'schema1',
    compact: isCompact,
    pairsByStrike,
    analytics:
      options?.analytics && isSeriesAnalytics(options.analytics)
        ? options.analytics
        : null,
    expiries: options?.expiries ?? EMPTY_STRING_ARRAY,
    todayIst,
  });

  if (!decoded) {
    return null;
  }

  return {
    series: decoded,
    droppedTuples,
  };
}

/**
 * Pure Schema-1 option-chain series decompressor returning a frozen
 * `DecodedOptionSeries`, or `null` if the wire payload is malformed or empty.
 */
export function decodeSchema1Series(
  rawSeries: unknown,
  options?: DecodeSchema1SeriesOptions
): DecodedOptionSeries | null {
  const result = decodeSchema1SeriesInternal(rawSeries, options);
  return result ? result.series : null;
}

/**
 * Decodes raw Upstox v2 option-chain `rows[]` (from `/api/options/chain/:symbol`)
 * into the exact same immutable `DecodedOptionSeries` model — preserving full
 * exchange Greeks (`gamma`, `theta`, `vega`, `pop`), `instrument_key`, and
 * per-strike SpotGamma dealer `netGex` whenever verified `lot` is provided.
 */
export function decodeUpstoxChainRows(
  input: DecodeUpstoxChainInput
): DecodedOptionSeries | null {
  const symbol =
    typeof input.symbol === 'string' ? input.symbol.trim().toUpperCase() : '';
  if (
    !symbol ||
    !isValidExpiryDate(input.expiry) ||
    !Array.isArray(input.rows) ||
    input.rows.length === 0
  ) {
    return null;
  }

  // Pass 1: Collect valid rows, spot price, and unique strike ladder to lock ATM.
  const validRows: RawUpstoxOptionChainRow[] = [];
  const strikeSet = new Set<number>();
  let chainSpot: number | null = null;

  for (const rawRow of input.rows) {
    if (!isRawUpstoxOptionChainRow(rawRow)) {
      continue;
    }
    validRows.push(rawRow);
    strikeSet.add(rawRow.strike_price);
    if (chainSpot === null) {
      const candidateSpot = toPositive(rawRow.underlying_spot_price);
      if (candidateSpot !== null) {
        chainSpot = candidateSpot;
      }
    }
  }

  const spot = chainSpot ?? toPositive(input.spotLtp);
  if (spot === null || strikeSet.size === 0) {
    return null;
  }

  const sortedStrikes = [...strikeSet].sort((a, b) => a - b);
  const atmIdx = findNearestStrikeIndex(sortedStrikes, spot);
  const atm = atmIdx >= 0 ? (sortedStrikes[atmIdx] ?? spot) : spot;

  // Pass 2: Decode CE & PE legs and pair cleanly per strike.
  const pairsByStrike = new Map<number, MutableStrikePair>();
  for (const row of validRows) {
    const strike = row.strike_price;
    const ceLeg = row.call_options
      ? decodeUpstoxOptionLeg(strike, 'CE', row.call_options, { spot, atm })
      : null;
    const peLeg = row.put_options
      ? decodeUpstoxOptionLeg(strike, 'PE', row.put_options, { spot, atm })
      : null;

    if (!ceLeg && !peLeg) {
      continue;
    }

    let pair = pairsByStrike.get(strike);
    if (!pair) {
      pair = { call: null, put: null };
      pairsByStrike.set(strike, pair);
    }

    if (ceLeg) {
      pair.call = pickBetterLeg(pair.call, ceLeg);
    }
    if (peLeg) {
      pair.put = pickBetterLeg(pair.put, peLeg);
    }
  }

  const verifiedLot =
    typeof input.lot === 'number' &&
    Number.isInteger(input.lot) &&
    input.lot > 0
      ? input.lot
      : null;

  const ts =
    typeof input.timestamp === 'number' &&
    Number.isFinite(input.timestamp) &&
    input.timestamp > 0
      ? input.timestamp
      : Date.now();

  const todayIst =
    input.todayIst && isValidExpiryDate(input.todayIst)
      ? input.todayIst
      : getTodayIstDateKey(ts);

  return assembleDecodedSeries({
    symbol,
    kind: input.kind === 'index' ? 'index' : 'stock',
    expiry: input.expiry,
    lot: verifiedLot,
    lotSource:
      typeof input.lotSource === 'string' && input.lotSource.trim()
        ? input.lotSource.trim()
        : null,
    timestamp: ts,
    prevTimestamp: null,
    spot,
    prevClose: toPositive(input.prevClose),
    atmOverride: atm,
    source: 'upstox-rows',
    compact: false,
    pairsByStrike,
    analytics:
      input.analytics && isSeriesAnalytics(input.analytics)
        ? input.analytics
        : null,
    expiries: input.expiries ?? EMPTY_STRING_ARRAY,
    todayIst,
  });
}

/**
 * Fault-tolerantly decodes a complete `/api/market` Schema-1 snapshot envelope
 * into O(1) lookup maps (`seriesBySymbol`, `analyticsBySymbol`,
 * `laddersBySymbol`) and validated IST `minutes[]` buckets with factual drop
 * counters — one malformed entry never fails the remaining universe.
 */
export function decodeMarketSnapshot(
  rawPayload: unknown,
  options?: DecodeMarketSnapshotOptions
): DecodedMarketSnapshotResult | null {
  if (!isPlainRecord(rawPayload)) {
    return null;
  }

  if (
    rawPayload.schema !== 1 ||
    typeof rawPayload.t !== 'number' ||
    !Number.isFinite(rawPayload.t) ||
    rawPayload.t <= 0 ||
    !isValidExpiryDate(rawPayload.date) ||
    !Array.isArray(rawPayload.series)
  ) {
    return null;
  }

  const timestamp = Math.round(rawPayload.t);
  const date = rawPayload.date;
  const todayIst =
    options?.todayIst && isValidExpiryDate(options.todayIst)
      ? options.todayIst
      : date;

  // 1. Validate & index server-side Flow Engine analytics
  const analyticsBySymbol = new Map<string, SeriesAnalytics>();
  let droppedAnalyticsCount = 0;

  if (isPlainRecord(rawPayload.analytics)) {
    for (const [rawSym, rawAn] of Object.entries(rawPayload.analytics)) {
      if (!isSeriesAnalytics(rawAn)) {
        droppedAnalyticsCount += 1;
        continue;
      }
      const sym = rawAn.symbol.trim().toUpperCase() || rawSym.trim().toUpperCase();
      if (sym) {
        analyticsBySymbol.set(sym, rawAn);
      }
    }
  }

  // 2. Validate & index active expiry ladders
  const laddersBySymbol = new Map<string, readonly string[]>();
  if (isPlainRecord(rawPayload.ladders)) {
    for (const [rawSym, rawExpiries] of Object.entries(rawPayload.ladders)) {
      const sym = rawSym.trim().toUpperCase();
      if (!sym || !Array.isArray(rawExpiries)) {
        continue;
      }
      const clean = [
        ...new Set(rawExpiries.filter((e): e is string => isValidExpiryDate(e))),
      ].sort((a, b) => a.localeCompare(b));
      if (clean.length > 0) {
        laddersBySymbol.set(sym, Object.freeze(clean));
      }
    }
  }

  // 3. Validate IST session minute buckets
  const minutes: MarketMinuteBucket[] = [];
  let droppedMinutesCount = 0;
  if (Array.isArray(rawPayload.minutes)) {
    for (const bucket of rawPayload.minutes) {
      if (isMarketMinuteBucket(bucket)) {
        minutes.push(Object.freeze([bucket[0], Math.round(bucket[1])]));
      } else {
        droppedMinutesCount += 1;
      }
    }
  }

  // 4. Decompress each Schema-1 series and attach its analytics + expiry ladder
  const compactFlag =
    typeof rawPayload.compact === 'boolean' ? rawPayload.compact : undefined;
  const decodedSeriesList: DecodedOptionSeries[] = [];
  const seriesBySymbol = new Map<string, DecodedOptionSeries>();
  let droppedSeriesCount = 0;
  let droppedTupleCount = 0;

  for (const rawEntry of rawPayload.series) {
    const rawSym =
      isPlainRecord(rawEntry) && typeof rawEntry.s === 'string'
        ? rawEntry.s.trim().toUpperCase()
        : '';

    const result = decodeSchema1SeriesInternal(rawEntry, {
      includeIdle: options?.includeIdle,
      analytics: rawSym ? (analyticsBySymbol.get(rawSym) ?? null) : null,
      expiries: rawSym ? (laddersBySymbol.get(rawSym) ?? EMPTY_STRING_ARRAY) : EMPTY_STRING_ARRAY,
      todayIst,
      compact: compactFlag,
    });

    if (!result) {
      droppedSeriesCount += 1;
      continue;
    }

    droppedTupleCount += result.droppedTuples;
    decodedSeriesList.push(result.series);
    seriesBySymbol.set(result.series.symbol, result.series);
  }

  decodedSeriesList.sort((a, b) => a.symbol.localeCompare(b.symbol));

  const status: MarketSnapshotStatus =
    rawPayload.status === 'partial' || droppedSeriesCount > 0
      ? 'partial'
      : 'complete';

  const strikesWindow =
    typeof rawPayload.strikes === 'number' &&
    Number.isInteger(rawPayload.strikes) &&
    rawPayload.strikes > 0
      ? rawPayload.strikes
      : null;

  const missingCount =
    typeof rawPayload.missingCount === 'number' &&
    Number.isFinite(rawPayload.missingCount) &&
    rawPayload.missingCount >= 0
      ? Math.floor(rawPayload.missingCount)
      : 0;

  return Object.freeze({
    schema: 1,
    timestamp,
    date,
    status,
    compact: Boolean(compactFlag),
    strikesWindow,
    missingCount,
    series: Object.freeze(decodedSeriesList),
    seriesBySymbol,
    analyticsBySymbol,
    laddersBySymbol,
    minutes: Object.freeze(minutes),
    droppedSeriesCount,
    droppedTupleCount,
    droppedAnalyticsCount,
    droppedMinutesCount,
  });
}
