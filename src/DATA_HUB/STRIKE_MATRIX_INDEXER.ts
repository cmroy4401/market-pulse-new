// src/DATA_HUB/STRIKE_MATRIX_INDEXER.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/STRIKE_MATRIX_INDEXER.ts — STEP 01 (FILE 13/19)
 * O(1)/O(log K) STRIKE MATRIX, TYPEDARRAY COLUMNS, O(K) MAX PAIN & SKEW ENGINE
 * ============================================================================
 *
 * Single Responsibility:
 *   Compile an immutable, WeakMap-memoized `StrikeMatrixIndex` from any
 *   `DecodedOptionSeries` for sub-millisecond strike lookups, 60fps canvas
 *   rendering, and institutional options-desk analytics:
 *     - O(1) Maps (`rowByStrike`, `indexByStrike`, `legByInstrumentKey`) plus
 *       O(log K) lower-bound, upper-bound, nearest-strike, and range bisectors.
 *     - 15 contiguous `Float64Array` columnar buffers (`strikes`, `callLtp`,
 *       `putLtp`, `callOi`, `putOi`, `callOiChange`, `putOiChange`,
 *       `callVolume`, `putVolume`, `callIv`, `putIv`, `callDelta`, `putDelta`,
 *       `straddleLtp`, `netGex`) using strict `NaN` sentinels for missing
 *       values (zero fabricated zeros).
 *     - Exact O(K) prefix-sum Expiry Max Pain algorithm matching backend
 *       `FLOW_ENGINE.mjs` tie-breaking parity without O(K^2) CPU overhead.
 *     - Real 25-Delta IV Skew (`riskReversal25Delta`, `butterfly25Delta`),
 *       delta-targeted strike selection, Index 1-ITM / Stock ATM execution-leg
 *       routing, ranked OI / OI-change walls, spot-band OI clustering, and
 *       expected-move / pin-risk profiling.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./OPTION_CHAIN_TYPES` (decoded series, matrix & analytics
 *              contracts), `./OPTION_CHAIN_PARSER` (`findNearestStrikeIndex`,
 *              `inferStrikeStep`).
 *   - Exports: `StrikeExecutionMode`, `DeltaStrikeQueryOptions`,
 *              `OiChangeDirection`, `RankedStrikeWall`, `OiClusterBandSummary`,
 *              `PinRiskProfile`, `bisectStrikeLeft`, `bisectStrikeRight`,
 *              `computeMaxPainStrikeLinear`, `findStrikeByDeltaInRows`,
 *              `computeIvSkewSnapshot`, `buildStrikeMatrixIndex`,
 *              `getOrBuildStrikeMatrix`, `resolveDefaultExecutionMode`,
 *              `getStrikeRow`, `getStrikeIndex`, `getOptionLeg`,
 *              `getLegByInstrumentKey`, `getAtmRow`, `getStepRow`,
 *              `findNearestRow`, `selectExecutionLeg`, `sliceStrikesAround`,
 *              `sliceStrikesAroundAtm`, `sliceStrikesInRange`,
 *              `findStrikeByDelta`, `getTopOiWalls`, `getTopOiChangeWalls`,
 *              `computeOiClusterNearSpot`, `computePinRiskProfile`.
 *   - State:   Module-scoped `WeakMap<DecodedOptionSeries, StrikeMatrixIndex>`
 *              for zero-leak referential memoization (automatically GC'd when
 *              the underlying immutable series snapshot is replaced).
 *
 * Connected Modules:
 *   - Imports: `./OPTION_CHAIN_TYPES`, `./OPTION_CHAIN_PARSER`
 *   - Used by: `OPTION_CHAIN_SERVICE.ts`, `MARKET_STORE.ts`,
 *              `STRATEGIES_LIB/`, `INTRADAY_BOOSTER/`, `AI_AGENTS/`,
 *              `CHART_PAGE/`, and `STEP 10 Market Bridge` via `@/DATA_HUB`.
 * ============================================================================
 */

import type {
  DecodedOptionLeg,
  DecodedOptionSeries,
  DecodedStrikeRow,
  DeltaStrikeMatch,
  IvSkewSnapshot,
  OptionSeriesKind,
  OptionSide,
  SeriesAnalytics,
  StrikeMatrixColumnarArrays,
  StrikeMatrixIndex,
  StrikeMatrixSummary,
  StrikeWindowSlice,
} from './OPTION_CHAIN_TYPES';
import {
  findNearestStrikeIndex,
  inferStrikeStep,
} from './OPTION_CHAIN_PARSER';

export type StrikeExecutionMode =
  | 'atm'
  | '1-itm'
  | '2-itm'
  | '1-otm'
  | '2-otm';

export type OiChangeDirection = 'buildup' | 'unwinding' | 'abs';

export interface DeltaStrikeQueryOptions {
  /** Maximum acceptable `|actualAbsDelta - targetAbsDelta|` (default: `0.15`). */
  readonly maxDeltaError?: number;
  /** Restrict search strictly to active legs (`oi > 0 || volume > 0`; default: `false`). */
  readonly activeOnly?: boolean;
  /** Restrict search strictly to OTM strikes (`CE > atm`, `PE < atm`; default: `false`). */
  readonly otmOnly?: boolean;
  /** Require a real positive IV on the matched leg (default: `false`). */
  readonly requireIv?: boolean;
}

export interface RankedStrikeWall {
  readonly side: OptionSide;
  readonly strike: number;
  readonly rowIndex: number;
  readonly oi: number;
  readonly oiChange: number | null;
  /** Share of total side OI in `[0, 100]` (`null` when total side OI is `0`). */
  readonly oiSharePct: number | null;
  readonly distanceFromSpotPts: number;
  readonly distanceFromSpotPct: number;
  readonly leg: DecodedOptionLeg;
}

export interface OiClusterBandSummary {
  readonly spot: number;
  readonly bandPct: number;
  readonly minStrike: number;
  readonly maxStrike: number;
  readonly strikeCount: number;
  readonly callOi: number;
  readonly putOi: number;
  readonly callOiChange: number | null;
  readonly putOiChange: number | null;
  readonly bandPcrOi: number | null;
  readonly callOiShareOfChainPct: number | null;
  readonly putOiShareOfChainPct: number | null;
  readonly dominantCallWall: number | null;
  readonly dominantPutWall: number | null;
}

export interface PinRiskProfile {
  readonly spot: number;
  readonly atm: number;
  readonly maxPainStrike: number | null;
  readonly distanceToMaxPainPts: number | null;
  readonly distanceToMaxPainPct: number | null;
  readonly callWallStrike: number | null;
  readonly putWallStrike: number | null;
  readonly zeroGammaFlip: number | null;
  /** Real ATM straddle premium (`CE + PE`), or `null` when either leg is unquoted. */
  readonly expectedMovePts: number | null;
  /** Real ATM straddle expressed as `%` of spot, or `null`. */
  readonly expectedMovePct: number | null;
  /** Empirical intraday straddle range (`0.85 * atmStraddle`), or `null`. */
  readonly expectedMoveIntradayPts: number | null;
  readonly expectedRangeLow: number | null;
  readonly expectedRangeHigh: number | null;
  /** True when spot sits within `0.35%` of exact Max Pain. */
  readonly nearMaxPainPin: boolean;
  /** True when spot sits inside `[putWall, callWall]` containment corridor. */
  readonly insideWallCorridor: boolean | null;
}

const PIN_PROXIMITY_PCT = 0.35;
const INTRADAY_STRADDLE_FACTOR = 0.85;
const DEFAULT_MAX_DELTA_ERROR = 0.15;

const EMPTY_ROWS: readonly DecodedStrikeRow[] = Object.freeze([]);
const EMPTY_WALLS: readonly RankedStrikeWall[] = Object.freeze([]);

/** WeakMap referential cache: zero GC leaks and instant O(1) repeated matrix access. */
const MATRIX_CACHE = new WeakMap<DecodedOptionSeries, StrikeMatrixIndex>();

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round3(value: number): number {
  return Math.round(value * 1_000) / 1_000;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function toColumnFloat(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : Number.NaN;
}

/**
 * O(log K) lower-bound binary search returning the smallest index `i` in
 * `[0, strikes.length]` such that `strikes[i] >= target`.
 */
export function bisectStrikeLeft(
  strikes: readonly number[],
  target: number
): number {
  let lo = 0;
  let hi = strikes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((strikes[mid] ?? 0) < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * O(log K) upper-bound binary search returning the smallest index `i` in
 * `[0, strikes.length]` such that `strikes[i] > target`.
 */
export function bisectStrikeRight(
  strikes: readonly number[],
  target: number
): number {
  let lo = 0;
  let hi = strikes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((strikes[mid] ?? 0) <= target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Computes exact Expiry Max Pain in O(K) linear time using prefix/suffix OI
 * sums:
 *   payout(K_i) = (K_i * sum_{j<i} ceOi_j - sum_{j<i} K_j*ceOi_j)
 *               + (sum_{j>i} K_j*peOi_j - K_i * sum_{j>i} peOi_j)
 * Evaluates strictly active OI strike vertices with lower-strike tie-breaking,
 * matching `server/ENGINE/FLOW_ENGINE.mjs` mathematically.
 */
export function computeMaxPainStrikeLinear(
  rows: readonly DecodedStrikeRow[]
): number | null {
  const active: Array<{
    readonly strike: number;
    readonly ceOi: number;
    readonly peOi: number;
  }> = [];

  let totalPutOi = 0;
  let totalPutStrikeOi = 0;
  let totalCallOi = 0;

  for (const row of rows) {
    const ceOi = row.call?.oi ?? 0;
    const peOi = row.put?.oi ?? 0;
    if (ceOi > 0 || peOi > 0) {
      active.push({ strike: row.strike, ceOi, peOi });
      totalCallOi += ceOi;
      totalPutOi += peOi;
      totalPutStrikeOi += row.strike * peOi;
    }
  }

  if (active.length === 0 || totalCallOi + totalPutOi <= 0) {
    return null;
  }

  let prefixCallOi = 0;
  let prefixCallStrikeOi = 0;
  let suffixPutOi = totalPutOi;
  let suffixPutStrikeOi = totalPutStrikeOi;

  let bestStrike: number | null = null;
  let minPayout = Number.POSITIVE_INFINITY;

  for (const leg of active) {
    const k = leg.strike;

    // Exclude current strike from suffix put sums (j > i).
    suffixPutOi -= leg.peOi;
    suffixPutStrikeOi -= k * leg.peOi;

    const callPayout = k * prefixCallOi - prefixCallStrikeOi;
    const putPayout = suffixPutStrikeOi - k * suffixPutOi;
    const totalPayout = callPayout + putPayout;

    if (totalPayout < minPayout) {
      minPayout = totalPayout;
      bestStrike = k;
    }

    // Include current strike in prefix call sums for subsequent strikes.
    prefixCallOi += leg.ceOi;
    prefixCallStrikeOi += k * leg.ceOi;
  }

  return bestStrike;
}

/**
 * Locates the option leg whose real exchange `|delta|` is closest to
 * `targetAbsDelta` (e.g. `0.25` for OTM wings, `0.50` for ATM, `0.65` for ITM).
 * Returns `null` when real exchange deltas are unavailable or exceed
 * `maxDeltaError` (zero synthetic Black-Scholes delta fabrication).
 */
export function findStrikeByDeltaInRows(
  rows: readonly DecodedStrikeRow[],
  atm: number,
  side: OptionSide,
  targetAbsDelta: number,
  options?: DeltaStrikeQueryOptions
): DeltaStrikeMatch | null {
  if (
    rows.length === 0 ||
    !Number.isFinite(targetAbsDelta) ||
    targetAbsDelta <= 0 ||
    targetAbsDelta >= 1
  ) {
    return null;
  }

  const maxDeltaError =
    typeof options?.maxDeltaError === 'number' &&
    Number.isFinite(options.maxDeltaError) &&
    options.maxDeltaError > 0
      ? options.maxDeltaError
      : DEFAULT_MAX_DELTA_ERROR;

  const activeOnly = Boolean(options?.activeOnly);
  const otmOnly = Boolean(options?.otmOnly);
  const requireIv = Boolean(options?.requireIv);

  let bestMatch: DeltaStrikeMatch | null = null;

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row) {
      continue;
    }

    if (otmOnly) {
      if (side === 'CE' && row.strike <= atm) {
        continue;
      }
      if (side === 'PE' && row.strike >= atm) {
        continue;
      }
    }

    const leg = side === 'CE' ? row.call : row.put;
    if (!leg || leg.delta === null || !Number.isFinite(leg.delta)) {
      continue;
    }
    if (activeOnly && !leg.active) {
      continue;
    }
    if (requireIv && (leg.iv === null || leg.iv <= 0)) {
      continue;
    }

    const absDelta = Math.abs(leg.delta);
    const error = Math.abs(absDelta - targetAbsDelta);
    if (error > maxDeltaError) {
      continue;
    }

    if (
      !bestMatch ||
      error < bestMatch.deltaError ||
      (error === bestMatch.deltaError &&
        (leg.oi ?? -1) > (bestMatch.leg.oi ?? -1))
    ) {
      bestMatch = Object.freeze({
        side,
        targetAbsDelta,
        actualDelta: leg.delta,
        deltaError: round4(error),
        strike: row.strike,
        rowIndex: i,
        leg,
      });
    }
  }

  return bestMatch;
}

/**
 * Computes institutional 25-Delta IV Skew (`riskReversal25Delta` &
 * `butterfly25Delta`) strictly from real exchange IV and real exchange delta.
 * Preserves `null` whenever real deltas or IVs are missing.
 */
export function computeIvSkewSnapshot(
  rows: readonly DecodedStrikeRow[],
  atmIndex: number
): IvSkewSnapshot {
  const atmRow = atmIndex >= 0 ? rows[atmIndex] : undefined;
  const atm = atmRow?.strike ?? 0;

  const atmCallIv =
    atmRow?.call?.iv !== null && atmRow?.call?.iv !== undefined && atmRow.call.iv > 0
      ? atmRow.call.iv
      : null;
  const atmPutIv =
    atmRow?.put?.iv !== null && atmRow?.put?.iv !== undefined && atmRow.put.iv > 0
      ? atmRow.put.iv
      : null;

  let atmMeanIv: number | null = null;
  if (atmCallIv !== null && atmPutIv !== null) {
    atmMeanIv = round2((atmCallIv + atmPutIv) / 2);
  } else if (atmCallIv !== null) {
    atmMeanIv = atmCallIv;
  } else if (atmPutIv !== null) {
    atmMeanIv = atmPutIv;
  }

  const call25 =
    atm > 0
      ? findStrikeByDeltaInRows(rows, atm, 'CE', 0.25, {
          otmOnly: true,
          requireIv: true,
          maxDeltaError: 0.15,
        })
      : null;

  const put25 =
    atm > 0
      ? findStrikeByDeltaInRows(rows, atm, 'PE', 0.25, {
          otmOnly: true,
          requireIv: true,
          maxDeltaError: 0.15,
        })
      : null;

  const otm25DeltaCallIv = call25?.leg.iv ?? null;
  const otm25DeltaPutIv = put25?.leg.iv ?? null;

  const riskReversal25Delta =
    otm25DeltaPutIv !== null && otm25DeltaCallIv !== null
      ? round2(otm25DeltaPutIv - otm25DeltaCallIv)
      : null;

  const butterfly25Delta =
    otm25DeltaPutIv !== null &&
    otm25DeltaCallIv !== null &&
    atmMeanIv !== null
      ? round2((otm25DeltaCallIv + otm25DeltaPutIv) / 2 - atmMeanIv)
      : null;

  return Object.freeze({
    atmCallIv,
    atmPutIv,
    atmMeanIv,
    otm25DeltaCallStrike: call25?.strike ?? null,
    otm25DeltaCallIv,
    otm25DeltaPutStrike: put25?.strike ?? null,
    otm25DeltaPutIv,
    riskReversal25Delta,
    butterfly25Delta,
  });
}
/**
 * Compiles one complete immutable `StrikeMatrixIndex` in a single O(K) pass
 * over `DecodedOptionSeries.rows`, allocating 15 aligned `Float64Array`
 * columns (using `NaN` for missing values), O(1) strike & instrument-key maps,
 * linear O(K) Max Pain, and 25-Delta IV Skew summary.
 */
export function buildStrikeMatrixIndex(
  series: DecodedOptionSeries
): StrikeMatrixIndex {
  const rows = series.rows;
  const len = rows.length;

  const strikesCol = new Float64Array(len);
  const callLtpCol = new Float64Array(len);
  const putLtpCol = new Float64Array(len);
  const callOiCol = new Float64Array(len);
  const putOiCol = new Float64Array(len);
  const callOiChangeCol = new Float64Array(len);
  const putOiChangeCol = new Float64Array(len);
  const callVolumeCol = new Float64Array(len);
  const putVolumeCol = new Float64Array(len);
  const callIvCol = new Float64Array(len);
  const putIvCol = new Float64Array(len);
  const callDeltaCol = new Float64Array(len);
  const putDeltaCol = new Float64Array(len);
  const straddleLtpCol = new Float64Array(len);
  const netGexCol = new Float64Array(len);

  const rowByStrike = new Map<number, DecodedStrikeRow>();
  const indexByStrike = new Map<number, number>();
  const legByInstrumentKey = new Map<string, DecodedOptionLeg>();

  let maxCallOi = 0;
  let maxPutOi = 0;
  let maxCallOiStrike: number | null = null;
  let maxPutOiStrike: number | null = null;
  let maxCallVolume = 0;
  let maxPutVolume = 0;

  for (let i = 0; i < len; i += 1) {
    const row = rows[i]!;
    const strike = row.strike;
    const call = row.call;
    const put = row.put;

    rowByStrike.set(strike, row);
    indexByStrike.set(strike, i);

    if (call?.instrumentKey) {
      legByInstrumentKey.set(call.instrumentKey, call);
    }
    if (put?.instrumentKey) {
      legByInstrumentKey.set(put.instrumentKey, put);
    }

    strikesCol[i] = strike;
    callLtpCol[i] = toColumnFloat(call?.ltp);
    putLtpCol[i] = toColumnFloat(put?.ltp);
    callOiCol[i] = toColumnFloat(call?.oi);
    putOiCol[i] = toColumnFloat(put?.oi);
    callOiChangeCol[i] = toColumnFloat(call?.oiChange);
    putOiChangeCol[i] = toColumnFloat(put?.oiChange);
    callVolumeCol[i] = toColumnFloat(call?.volume);
    putVolumeCol[i] = toColumnFloat(put?.volume);
    callIvCol[i] = toColumnFloat(call?.iv);
    putIvCol[i] = toColumnFloat(put?.iv);
    callDeltaCol[i] = toColumnFloat(call?.delta);
    putDeltaCol[i] = toColumnFloat(put?.delta);
    straddleLtpCol[i] = toColumnFloat(row.straddleLtp);
    netGexCol[i] = toColumnFloat(row.netGex);

    const ceOi = call?.oi ?? 0;
    const peOi = put?.oi ?? 0;
    const ceVol = call?.volume ?? 0;
    const peVol = put?.volume ?? 0;

    if (ceOi > maxCallOi) {
      maxCallOi = ceOi;
      maxCallOiStrike = strike;
    }
    if (peOi > maxPutOi || (peOi === maxPutOi && peOi > 0 && maxPutOiStrike !== null && strike > maxPutOiStrike)) {
      maxPutOi = peOi;
      maxPutOiStrike = strike;
    }
    if (ceVol > maxCallVolume) {
      maxCallVolume = ceVol;
    }
    if (peVol > maxPutVolume) {
      maxPutVolume = peVol;
    }
  }

  const columns: StrikeMatrixColumnarArrays = Object.freeze({
    length: len,
    strikes: strikesCol,
    callLtp: callLtpCol,
    putLtp: putLtpCol,
    callOi: callOiCol,
    putOi: putOiCol,
    callOiChange: callOiChangeCol,
    putOiChange: putOiChangeCol,
    callVolume: callVolumeCol,
    putVolume: putVolumeCol,
    callIv: callIvCol,
    putIv: putIvCol,
    callDelta: callDeltaCol,
    putDelta: putDeltaCol,
    straddleLtp: straddleLtpCol,
    netGex: netGexCol,
  });

  const maxPainStrike =
    series.analytics?.oiWalls.maxPain ?? computeMaxPainStrikeLinear(rows);
  const ivSkew = computeIvSkewSnapshot(rows, series.atmIndex);

  const summary: StrikeMatrixSummary = Object.freeze({
    strikeCount: len,
    strikeStep: series.strikeStep ?? inferStrikeStep(series.strikes),
    maxCallOi,
    maxPutOi,
    maxCallOiStrike,
    maxPutOiStrike,
    maxCallVolume,
    maxPutVolume,
    maxPainStrike,
    ivSkew,
  });

  return Object.freeze({
    symbol: series.symbol,
    expiry: series.expiry,
    spot: series.spot,
    atm: series.atm,
    atmIndex: series.atmIndex,
    strikes: series.strikes,
    rows,
    rowByStrike,
    indexByStrike,
    legByInstrumentKey,
    columns,
    summary,
  });
}

/**
 * WeakMap-memoized matrix getter: returns the pre-compiled `StrikeMatrixIndex`
 * in O(1) on repeat reads across charts, strategies, and widgets without
 * retaining memory once `series` is garbage collected.
 */
export function getOrBuildStrikeMatrix(
  series: DecodedOptionSeries
): StrikeMatrixIndex {
  const existing = MATRIX_CACHE.get(series);
  if (existing) {
    return existing;
  }
  const built = buildStrikeMatrixIndex(series);
  MATRIX_CACHE.set(series, built);
  return built;
}

/**
 * Returns the institutional default strike execution convention:
 *   - Indices (`NIFTY`, `BANKNIFTY`, `FINNIFTY`, `MIDCPNIFTY`, `SENSEX`) -> `'1-itm'`
 *   - F&O Equities (`RELIANCE`, `TCS`, etc.) -> `'atm'`
 */
export function resolveDefaultExecutionMode(
  kind: OptionSeriesKind
): StrikeExecutionMode {
  return kind === 'index' ? '1-itm' : 'atm';
}

/** O(1) exact strike row lookup (`undefined` when strike is not in chain). */
export function getStrikeRow(
  matrix: StrikeMatrixIndex,
  strike: number
): DecodedStrikeRow | undefined {
  return matrix.rowByStrike.get(strike);
}

/** O(1) strike index lookup (`-1` when strike is not in chain). */
export function getStrikeIndex(
  matrix: StrikeMatrixIndex,
  strike: number
): number {
  return matrix.indexByStrike.get(strike) ?? -1;
}

/** O(1) single-side option leg lookup (`CE` or `PE`) for an exact strike. */
export function getOptionLeg(
  matrix: StrikeMatrixIndex,
  strike: number,
  side: OptionSide
): DecodedOptionLeg | null {
  const row = matrix.rowByStrike.get(strike);
  if (!row) {
    return null;
  }
  return side === 'CE' ? row.call : row.put;
}

/** O(1) option leg lookup by exact exchange `instrumentKey` (`NSE_FO|...`). */
export function getLegByInstrumentKey(
  matrix: StrikeMatrixIndex,
  instrumentKey: string
): DecodedOptionLeg | undefined {
  if (!instrumentKey) {
    return undefined;
  }
  return matrix.legByInstrumentKey.get(instrumentKey);
}

/** O(1) lookup for the exchange ATM strike row. */
export function getAtmRow(
  matrix: StrikeMatrixIndex
): DecodedStrikeRow | undefined {
  return matrix.atmIndex >= 0 ? matrix.rows[matrix.atmIndex] : undefined;
}

/**
 * O(1) lookup for a row offset by `stepOffset` strike steps relative to ATM
 * (`0` = ATM, `-1` = one strike below ATM, `+1` = one strike above ATM).
 */
export function getStepRow(
  matrix: StrikeMatrixIndex,
  stepOffset: number
): DecodedStrikeRow | undefined {
  if (matrix.atmIndex < 0 || !Number.isInteger(stepOffset)) {
    return undefined;
  }
  const idx = matrix.atmIndex + stepOffset;
  if (idx < 0 || idx >= matrix.rows.length) {
    return undefined;
  }
  return matrix.rows[idx];
}

/** O(log K) lookup returning the strike row closest to any target price. */
export function findNearestRow(
  matrix: StrikeMatrixIndex,
  targetPrice: number
): DecodedStrikeRow | undefined {
  const idx = findNearestStrikeIndex(matrix.strikes, targetPrice);
  return idx >= 0 ? matrix.rows[idx] : undefined;
}

/**
 * O(1) directional execution strike leg selector handling Call/Put ITM vs OTM
 * sign symmetry cleanly:
 *   - `CE`: `1-itm` = `atmIndex - 1`, `1-otm` = `atmIndex + 1`
 *   - `PE`: `1-itm` = `atmIndex + 1`, `1-otm` = `atmIndex - 1`
 * Returns `null` if the target strike or leg does not exist (never fabricates).
 */
export function selectExecutionLeg(
  matrix: StrikeMatrixIndex,
  side: OptionSide,
  mode: StrikeExecutionMode
): DecodedOptionLeg | null {
  let stepOffset = 0;

  if (mode === '1-itm') {
    stepOffset = side === 'CE' ? -1 : 1;
  } else if (mode === '2-itm') {
    stepOffset = side === 'CE' ? -2 : 2;
  } else if (mode === '1-otm') {
    stepOffset = side === 'CE' ? 1 : -1;
  } else if (mode === '2-otm') {
    stepOffset = side === 'CE' ? 2 : -2;
  }

  const row = getStepRow(matrix, stepOffset);
  if (!row) {
    return null;
  }
  return side === 'CE' ? row.call : row.put;
}
/**
 * O(log K) symmetric window slice returning `+/- wings` unique strike rows
 * centered on the strike nearest to `centerPrice`.
 */
export function sliceStrikesAround(
  matrix: StrikeMatrixIndex,
  centerPrice: number,
  wings: number
): StrikeWindowSlice {
  const len = matrix.rows.length;
  if (len === 0) {
    return Object.freeze({
      centerStrike: 0,
      centerIndex: -1,
      startIndex: 0,
      endIndex: 0,
      rows: EMPTY_ROWS,
    });
  }

  const safeWings = Math.max(0, Math.floor(Number.isFinite(wings) ? wings : 0));
  const centerIndex = findNearestStrikeIndex(matrix.strikes, centerPrice);
  const clampedCenter = centerIndex >= 0 ? centerIndex : 0;
  const startIndex = Math.max(0, clampedCenter - safeWings);
  const endIndex = Math.min(len, clampedCenter + safeWings + 1);

  return Object.freeze({
    centerStrike: matrix.strikes[clampedCenter] ?? 0,
    centerIndex: clampedCenter,
    startIndex,
    endIndex,
    rows: Object.freeze(matrix.rows.slice(startIndex, endIndex)),
  });
}

/**
 * O(1) ATM-centered window slice returning `+/- wings` unique strike rows
 * around `matrix.atmIndex` (used by option-chain grids and GEX charts).
 */
export function sliceStrikesAroundAtm(
  matrix: StrikeMatrixIndex,
  wings: number
): StrikeWindowSlice {
  const len = matrix.rows.length;
  if (len === 0 || matrix.atmIndex < 0) {
    return Object.freeze({
      centerStrike: 0,
      centerIndex: -1,
      startIndex: 0,
      endIndex: 0,
      rows: EMPTY_ROWS,
    });
  }

  const safeWings = Math.max(0, Math.floor(Number.isFinite(wings) ? wings : 0));
  const startIndex = Math.max(0, matrix.atmIndex - safeWings);
  const endIndex = Math.min(len, matrix.atmIndex + safeWings + 1);

  return Object.freeze({
    centerStrike: matrix.atm,
    centerIndex: matrix.atmIndex,
    startIndex,
    endIndex,
    rows: Object.freeze(matrix.rows.slice(startIndex, endIndex)),
  });
}

/**
 * O(log K) inclusive strike range slice returning all rows with
 * `minStrike <= row.strike <= maxStrike`.
 */
export function sliceStrikesInRange(
  matrix: StrikeMatrixIndex,
  minStrike: number,
  maxStrike: number
): readonly DecodedStrikeRow[] {
  if (
    matrix.rows.length === 0 ||
    !Number.isFinite(minStrike) ||
    !Number.isFinite(maxStrike)
  ) {
    return EMPTY_ROWS;
  }

  const loPrice = Math.min(minStrike, maxStrike);
  const hiPrice = Math.max(minStrike, maxStrike);

  const start = bisectStrikeLeft(matrix.strikes, loPrice);
  const end = bisectStrikeRight(matrix.strikes, hiPrice);
  if (start >= end) {
    return EMPTY_ROWS;
  }

  return Object.freeze(matrix.rows.slice(start, end));
}

/**
 * Locates the best strike leg matching `targetAbsDelta` (e.g. `0.25`, `0.50`,
 * `0.65`) directly on a compiled `StrikeMatrixIndex`.
 */
export function findStrikeByDelta(
  matrix: StrikeMatrixIndex,
  side: OptionSide,
  targetAbsDelta: number,
  options?: DeltaStrikeQueryOptions
): DeltaStrikeMatch | null {
  return findStrikeByDeltaInRows(
    matrix.rows,
    matrix.atm,
    side,
    targetAbsDelta,
    options
  );
}

/**
 * Extracts the top `limit` Open Interest walls for `CE` (resistance) or `PE`
 * (support) with exact share-of-chain `%` and distance from spot.
 */
export function getTopOiWalls(
  matrix: StrikeMatrixIndex,
  side: OptionSide,
  limit = 3
): readonly RankedStrikeWall[] {
  const safeLimit = Math.max(1, Math.min(20, Math.floor(limit)));
  if (matrix.rows.length === 0) {
    return EMPTY_WALLS;
  }

  let totalSideOi = 0;
  const candidates: Array<{
    readonly row: DecodedStrikeRow;
    readonly leg: DecodedOptionLeg;
    readonly oi: number;
  }> = [];

  for (const row of matrix.rows) {
    const leg = side === 'CE' ? row.call : row.put;
    const oi = leg?.oi ?? 0;
    if (leg && oi > 0) {
      totalSideOi += oi;
      candidates.push({ row, leg, oi });
    }
  }

  if (candidates.length === 0) {
    return EMPTY_WALLS;
  }

  candidates.sort((a, b) => {
    if (b.oi !== a.oi) {
      return b.oi - a.oi;
    }
    return side === 'CE'
      ? a.row.strike - b.row.strike
      : b.row.strike - a.row.strike;
  });

  return Object.freeze(
    candidates.slice(0, safeLimit).map(({ row, leg, oi }) =>
      Object.freeze({
        side,
        strike: row.strike,
        rowIndex: row.index,
        oi,
        oiChange: leg.oiChange,
        oiSharePct: totalSideOi > 0 ? round2((oi / totalSideOi) * 100) : null,
        distanceFromSpotPts: round2(row.strike - matrix.spot),
        distanceFromSpotPct: row.distanceFromSpotPct,
        leg,
      })
    )
  );
}

/**
 * Extracts the top `limit` intraday OI-Change strikes (`buildup`: `oiChange > 0`,
 * `unwinding`: `oiChange < 0`, or `abs`: largest absolute OI shift).
 */
export function getTopOiChangeWalls(
  matrix: StrikeMatrixIndex,
  side: OptionSide,
  options?: {
    readonly direction?: OiChangeDirection;
    readonly limit?: number;
  }
): readonly RankedStrikeWall[] {
  const direction: OiChangeDirection = options?.direction ?? 'buildup';
  const safeLimit = Math.max(1, Math.min(20, Math.floor(options?.limit ?? 3)));
  if (matrix.rows.length === 0) {
    return EMPTY_WALLS;
  }

  let totalSideOi = 0;
  const candidates: Array<{
    readonly row: DecodedStrikeRow;
    readonly leg: DecodedOptionLeg;
    readonly oi: number;
    readonly oiChange: number;
  }> = [];

  for (const row of matrix.rows) {
    const leg = side === 'CE' ? row.call : row.put;
    if (!leg) {
      continue;
    }
    const oi = leg.oi ?? 0;
    totalSideOi += oi;
    const chg = leg.oiChange;
    if (chg === null || !Number.isFinite(chg) || chg === 0) {
      continue;
    }
    if (direction === 'buildup' && chg <= 0) {
      continue;
    }
    if (direction === 'unwinding' && chg >= 0) {
      continue;
    }
    candidates.push({ row, leg, oi, oiChange: chg });
  }

  if (candidates.length === 0) {
    return EMPTY_WALLS;
  }

  candidates.sort((a, b) => {
    if (direction === 'buildup') {
      return b.oiChange - a.oiChange || b.oi - a.oi;
    }
    if (direction === 'unwinding') {
      return a.oiChange - b.oiChange || b.oi - a.oi;
    }
    return Math.abs(b.oiChange) - Math.abs(a.oiChange) || b.oi - a.oi;
  });

  return Object.freeze(
    candidates.slice(0, safeLimit).map(({ row, leg, oi, oiChange }) =>
      Object.freeze({
        side,
        strike: row.strike,
        rowIndex: row.index,
        oi,
        oiChange,
        oiSharePct: totalSideOi > 0 ? round2((oi / totalSideOi) * 100) : null,
        distanceFromSpotPts: round2(row.strike - matrix.spot),
        distanceFromSpotPct: row.distanceFromSpotPct,
        leg,
      })
    )
  );
}

/**
 * Computes concentrated Open Interest clustering inside `spot +/- bandPct%`
 * via O(log K) range slicing — surfaces nearby dealer/writer battlegrounds
 * without scanning deep far-OTM lottery strikes.
 */
export function computeOiClusterNearSpot(
  matrix: StrikeMatrixIndex,
  bandPct = 2.0
): OiClusterBandSummary {
  const safeBandPct = Math.max(
    0.25,
    Math.min(25, Number.isFinite(bandPct) ? bandPct : 2.0)
  );
  const minStrike = round2(matrix.spot * (1 - safeBandPct / 100));
  const maxStrike = round2(matrix.spot * (1 + safeBandPct / 100));
  const bandRows = sliceStrikesInRange(matrix, minStrike, maxStrike);

  let chainCallOi = 0;
  let chainPutOi = 0;
  for (const row of matrix.rows) {
    chainCallOi += row.call?.oi ?? 0;
    chainPutOi += row.put?.oi ?? 0;
  }

  let callOi = 0;
  let putOi = 0;
  let callOiChgSum = 0;
  let callOiChgCount = 0;
  let putOiChgSum = 0;
  let putOiChgCount = 0;
  let domCallOi = 0;
  let domCallWall: number | null = null;
  let domPutOi = 0;
  let domPutWall: number | null = null;

  for (const row of bandRows) {
    const ceOi = row.call?.oi ?? 0;
    const peOi = row.put?.oi ?? 0;
    callOi += ceOi;
    putOi += peOi;

    if (row.call?.oiChange !== null && row.call?.oiChange !== undefined) {
      callOiChgSum += row.call.oiChange;
      callOiChgCount += 1;
    }
    if (row.put?.oiChange !== null && row.put?.oiChange !== undefined) {
      putOiChgSum += row.put.oiChange;
      putOiChgCount += 1;
    }

    if (ceOi > domCallOi) {
      domCallOi = ceOi;
      domCallWall = row.strike;
    }
    if (peOi > domPutOi) {
      domPutOi = peOi;
      domPutWall = row.strike;
    }
  }

  return Object.freeze({
    spot: matrix.spot,
    bandPct: safeBandPct,
    minStrike,
    maxStrike,
    strikeCount: bandRows.length,
    callOi,
    putOi,
    callOiChange: callOiChgCount > 0 ? callOiChgSum : null,
    putOiChange: putOiChgCount > 0 ? putOiChgSum : null,
    bandPcrOi: callOi > 0 ? round3(putOi / callOi) : null,
    callOiShareOfChainPct:
      chainCallOi > 0 ? round2((callOi / chainCallOi) * 100) : null,
    putOiShareOfChainPct:
      chainPutOi > 0 ? round2((putOi / chainPutOi) * 100) : null,
    dominantCallWall: domCallWall,
    dominantPutWall: domPutWall,
  });
}

/**
 * Compiles an institutional expiry pin-risk and real straddle expected-move
 * profile from the indexed matrix and optional server `SeriesAnalytics`.
 * Never fabricates expected ranges when ATM CE/PE legs are unquoted.
 */
export function computePinRiskProfile(
  matrix: StrikeMatrixIndex,
  analytics?: SeriesAnalytics | null
): PinRiskProfile {
  const spot = matrix.spot;
  const atmRow = getAtmRow(matrix);

  const maxPainStrike =
    analytics?.oiWalls.maxPain ?? matrix.summary.maxPainStrike;
  const callWallStrike =
    analytics?.oiWalls.callWall ?? matrix.summary.maxCallOiStrike;
  const putWallStrike =
    analytics?.oiWalls.putWall ?? matrix.summary.maxPutOiStrike;
  const zeroGammaFlip = analytics?.gex.flipStrike ?? null;

  const distanceToMaxPainPts =
    maxPainStrike !== null ? round2(spot - maxPainStrike) : null;
  const distanceToMaxPainPct =
    distanceToMaxPainPts !== null && spot > 0
      ? round2((distanceToMaxPainPts / spot) * 100)
      : null;

  const expectedMovePts =
    analytics?.atmDrift.straddlePremium ?? atmRow?.straddleLtp ?? null;
  const expectedMovePct =
    expectedMovePts !== null && spot > 0
      ? round2((expectedMovePts / spot) * 100)
      : null;
  const expectedMoveIntradayPts =
    expectedMovePts !== null
      ? round2(expectedMovePts * INTRADAY_STRADDLE_FACTOR)
      : null;

  const expectedRangeLow =
    expectedMovePts !== null ? round2(spot - expectedMovePts) : null;
  const expectedRangeHigh =
    expectedMovePts !== null ? round2(spot + expectedMovePts) : null;

  const nearMaxPainPin =
    distanceToMaxPainPct !== null &&
    Math.abs(distanceToMaxPainPct) <= PIN_PROXIMITY_PCT;

  const insideWallCorridor =
    callWallStrike !== null && putWallStrike !== null
      ? spot >= putWallStrike && spot <= callWallStrike
      : null;

  return Object.freeze({
    spot,
    atm: matrix.atm,
    maxPainStrike,
    distanceToMaxPainPts,
    distanceToMaxPainPct,
    callWallStrike,
    putWallStrike,
    zeroGammaFlip,
    expectedMovePts,
    expectedMovePct,
    expectedMoveIntradayPts,
    expectedRangeLow,
    expectedRangeHigh,
    nearMaxPainPin,
    insideWallCorridor,
  });
}
