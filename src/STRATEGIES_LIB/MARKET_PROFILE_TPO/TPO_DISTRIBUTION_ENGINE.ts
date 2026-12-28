// src/STRATEGIES_LIB/MARKET_PROFILE_TPO/TPO_DISTRIBUTION_ENGINE.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/MARKET_PROFILE_TPO/TPO_DISTRIBUTION_ENGINE.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Builds the session TPO period matrix and typed-array bucket counts
 *   (`Float64Array` / `Uint16Array`) anchored to `09:15 IST` (`555` min) in
 *   30-minute letters (`A`, `B`, `C`, ...), computes TPO `poc`, `tpoVah`,
 *   `tpoVal` (70% Value Area), `singlePrints`, `poorHigh`, `poorLow`, and
 *   selector-aligned `balance`. Zero trade boxes, zero UI, zero fake prints.
 *
 * INPUTS:
 *   - `FeatureFrame`, `IST_SESSION_CONSTANTS`, `toIstDayKey`,
 *     `StructuralOverlayPayload`, `OverlayDataRecord` (from `../CORE`)
 *   - `TpoDistributionConfigPatch` (`rowCount`, `periodMinutes`, `valueAreaPct`)
 *
 * EXPORTS:
 *   - Types: TpoBalanceState, TpoPeriodSlice, TpoPriceRow,
 *     TpoDistributionConfig, TpoDistributionConfigPatch,
 *     TpoDistributionResult
 *   - Constants: DEFAULT_TPO_DISTRIBUTION_CONFIG
 *   - Functions: istMinuteOfDayFromMs, tpoPeriodLetter,
 *     computeTpoDistribution, toTpoDistributionOverlayPayload
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../CORE` (`FeatureFrame`, `IST_SESSION_CONSTANTS`,
 *     `toIstDayKey`, `StructuralOverlayPayload`, `OverlayDataRecord`)
 *   - Downstream: `INITIAL_BALANCE_EXT.ts` (#22), `P_SHAPE_BULLISH.ts` (#23),
 *     `B_SHAPE_BEARISH.ts` (#24), `D_SHAPE_BALANCE.ts` (#25),
 *     `THIN_PROFILE_TREND.ts` (#26), `index.ts` (#27)
 * ============================================================================
 */

import type {
  FeatureFrame,
  OverlayDataRecord,
  StructuralOverlayPayload,
} from "../CORE";
import {
  IST_SESSION_CONSTANTS,
  toIstDayKey,
  toIstMinuteOfDay,
} from "../CORE";

/** Selector-aligned TPO balance state (`data["balance"]`). */
export type TpoBalanceState =
  | "ABOVE_VALUE"
  | "BELOW_VALUE"
  | "INSIDE_VALUE"
  | "UNAVAILABLE";

/** Summary of a single 30-minute IST TPO period inside the session. */
export interface TpoPeriodSlice {
  readonly periodIndex: number;
  readonly letter: string;
  readonly startMinuteIst: number;
  readonly endMinuteIst: number;
  readonly barCount: number;
  readonly high: number;
  readonly low: number;
}

/** Per-price-row TPO distribution metrics. */
export interface TpoPriceRow {
  readonly rowIndex: number;
  readonly lowPrice: number;
  readonly highPrice: number;
  readonly midPrice: number;
  readonly tpoCount: number;
  readonly periodMask: number;
  readonly isSinglePrint: boolean;
}

/** Configuration for TPO ladder quantization and Value Area calculation. */
export interface TpoDistributionConfig {
  readonly rowCount: number;
  readonly minRowCount: number;
  readonly maxRowCount: number;
  readonly periodMinutes: number;
  readonly valueAreaPct: number;
  readonly sessionOpenMinuteIst: number;
  readonly sessionCloseMinuteIst: number;
}

/** Optional partial overrides for `TpoDistributionConfig`. */
export interface TpoDistributionConfigPatch {
  readonly rowCount?: number;
  readonly periodMinutes?: number;
  readonly valueAreaPct?: number;
}

/** Full TPO distribution output (no entry/SL/target/RR fields). */
export interface TpoDistributionResult {
  readonly available: boolean;
  readonly dayKey: number;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly validBarCount: number;
  readonly periodCount: number;
  readonly rowCount: number;
  readonly tickSize: number;
  readonly minPrice: number;
  readonly maxPrice: number;
  readonly lastValidClose: number;
  readonly totalTpos: number;
  readonly pocIndex: number;
  readonly pocPrice: number;
  readonly tpoVahIndex: number;
  readonly tpoValIndex: number;
  readonly tpoVah: number;
  readonly tpoVal: number;
  readonly balance: TpoBalanceState;
  readonly singlePrintCount: number;
  readonly singlePrintRows: readonly number[];
  readonly poorHigh: boolean;
  readonly poorLow: boolean;
  readonly bucketCounts: Uint16Array;
  readonly bucketWeights: Float64Array;
  readonly periods: readonly TpoPeriodSlice[];
  readonly rows: readonly TpoPriceRow[];
}

const TPO_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** Default IST TPO configuration anchored to `09:15 IST` (`555` min). */
export const DEFAULT_TPO_DISTRIBUTION_CONFIG: TpoDistributionConfig =
  Object.freeze({
    rowCount: 64,
    minRowCount: 8,
    maxRowCount: 256,
    periodMinutes: 30,
    valueAreaPct: 0.7,
    sessionOpenMinuteIst: IST_SESSION_CONSTANTS.MARKET_OPEN_MIN,
    sessionCloseMinuteIst: IST_SESSION_CONSTANTS.MARKET_CLOSE_MIN,
  });

function isPosFinite(v: number): boolean {
  return Number.isFinite(v) && v > 0;
}

/** Computes minutes since midnight in IST (`0..1439`) from epoch ms. */
export function istMinuteOfDayFromMs(timestampMs: number): number {
  return toIstMinuteOfDay(timestampMs, IST_SESSION_CONSTANTS.OFFSET_MS);
}

/** Maps a zero-based TPO period index to a deterministic period letter. */
export function tpoPeriodLetter(periodIndex: number): string {
  if (!Number.isFinite(periodIndex) || periodIndex < 0) return "?";
  const idx = Math.trunc(periodIndex);
  if (idx < TPO_LETTERS.length) return TPO_LETTERS[idx];
  return `P${idx + 1}`;
}

function clampRowCount(
  raw: number | undefined,
  cfg: TpoDistributionConfig
): number {
  if (raw === undefined || !Number.isFinite(raw)) return cfg.rowCount;
  const n = Math.trunc(raw);
  if (n < cfg.minRowCount) return cfg.minRowCount;
  if (n > cfg.maxRowCount) return cfg.maxRowCount;
  return n;
}

function createEmptyTpoResult(
  dayKey: number,
  startIndex: number,
  endIndex: number,
  rowCount: number
): TpoDistributionResult {
  return {
    available: false,
    dayKey,
    startIndex,
    endIndex,
    validBarCount: 0,
    periodCount: 0,
    rowCount,
    tickSize: 0,
    minPrice: 0,
    maxPrice: 0,
    lastValidClose: 0,
    totalTpos: 0,
    pocIndex: -1,
    pocPrice: 0,
    tpoVahIndex: -1,
    tpoValIndex: -1,
    tpoVah: 0,
    tpoVal: 0,
    balance: "UNAVAILABLE",
    singlePrintCount: 0,
    singlePrintRows: [],
    poorHigh: false,
    poorLow: false,
    bucketCounts: new Uint16Array(0),
    bucketWeights: new Float64Array(0),
    periods: [],
    rows: [],
  };
}
function classifyTpoBalance(
  close: number,
  vah: number,
  val: number
): TpoBalanceState {
  if (!Number.isFinite(close) || close <= 0) return "UNAVAILABLE";
  if (close > vah) return "ABOVE_VALUE";
  if (close < val) return "BELOW_VALUE";
  return "INSIDE_VALUE";
}

function resolveLastFiniteTimestampMs(
  frame: FeatureFrame,
  endIndex?: number
): number {
  const n = frame.length;
  const upper =
    endIndex !== undefined && Number.isFinite(endIndex)
      ? Math.max(0, Math.min(n, Math.trunc(endIndex)))
      : n;
  for (let i = upper - 1; i >= 0; i -= 1) {
    const ts = frame.timestampsMs[i];
    if (Number.isFinite(ts) && ts > 0) return ts;
  }
  return 0;
}

/**
 * Builds the TPO distribution for the latest (or specified) valid IST session
 * (`dayKey > 0`). Returns `available: false` on partial/empty sessions.
 */
export function computeTpoDistribution(
  frame: FeatureFrame,
  configPatch?: TpoDistributionConfigPatch,
  targetDayKey?: number
): TpoDistributionResult {
  const cfg = DEFAULT_TPO_DISTRIBUTION_CONFIG;
  const rowsCount = clampRowCount(configPatch?.rowCount, cfg);
  const periodMin =
    configPatch?.periodMinutes !== undefined &&
    Number.isFinite(configPatch.periodMinutes) &&
    configPatch.periodMinutes >= 1
      ? Math.trunc(configPatch.periodMinutes)
      : cfg.periodMinutes;
  const vaPct =
    configPatch?.valueAreaPct !== undefined &&
    Number.isFinite(configPatch.valueAreaPct) &&
    configPatch.valueAreaPct > 0 &&
    configPatch.valueAreaPct <= 1
      ? configPatch.valueAreaPct
      : cfg.valueAreaPct;

  const n = frame.length;
  if (n === 0) {
    return createEmptyTpoResult(0, 0, 0, rowsCount);
  }

  let resolvedDayKey = 0;
  if (targetDayKey !== undefined) {
    if (!Number.isFinite(targetDayKey) || targetDayKey <= 0) {
      return createEmptyTpoResult(
        Number.isFinite(targetDayKey) ? Math.trunc(targetDayKey) : 0,
        0,
        0,
        rowsCount
      );
    }
    resolvedDayKey = Math.trunc(targetDayKey);
  } else {
    for (let i = n - 1; i >= 0; i -= 1) {
      const dk =
        frame.istDayKeys && frame.istDayKeys.length === n && frame.istDayKeys[i] > 0
          ? frame.istDayKeys[i]
          : toIstDayKey(frame.timestampsMs[i]);
      if (dk > 0) {
        resolvedDayKey = dk;
        break;
      }
    }
  }

  if (resolvedDayKey <= 0) {
    return createEmptyTpoResult(0, 0, n, rowsCount);
  }

  let startIdx = -1;
  let endIdx = -1;
  let minPrice = Infinity;
  let maxPrice = -Infinity;
  let lastClose = NaN;
  let validBars = 0;

  for (let i = 0; i < n; i += 1) {
    const dk =
      frame.istDayKeys && frame.istDayKeys.length === n && frame.istDayKeys[i] > 0
        ? frame.istDayKeys[i]
        : toIstDayKey(frame.timestampsMs[i]);
    if (dk !== resolvedDayKey) continue;
    if (frame.validMask[i] !== 1) continue;

    const minIst = istMinuteOfDayFromMs(frame.timestampsMs[i]);
    if (minIst < cfg.sessionOpenMinuteIst || minIst > cfg.sessionCloseMinuteIst) {
      continue;
    }

    const hi = frame.high[i];
    const lo = frame.low[i];
    const cl = frame.close[i];
    if (!isPosFinite(hi) || !isPosFinite(lo) || !isPosFinite(cl) || hi < lo) {
      continue;
    }

    if (startIdx === -1) startIdx = i;
    endIdx = i + 1;
    validBars += 1;
    if (lo < minPrice) minPrice = lo;
    if (hi > maxPrice) maxPrice = hi;
    lastClose = cl;
  }

  if (
    validBars < 2 ||
    startIdx === -1 ||
    !Number.isFinite(minPrice) ||
    !Number.isFinite(maxPrice) ||
    maxPrice <= minPrice
  ) {
    return createEmptyTpoResult(resolvedDayKey, Math.max(0, startIdx), Math.max(0, endIdx), rowsCount);
  }

  const span = maxPrice - minPrice;
  const tickSize = span / rowsCount;
  const bucketCounts = new Uint16Array(rowsCount);
  const bucketWeights = new Float64Array(rowsCount);
  const periodMasks = new Int32Array(rowsCount);
  // Lazy overflow sets for periodIdx >= 30 (e.g. periodMinutes < 15).
  let overflowPeriodSets: Map<number, Set<number>> | null = null;

  const periodHighs = new Map<number, number>();
  const periodLows = new Map<number, number>();
  const periodCounts = new Map<number, number>();

  for (let i = startIdx; i < endIdx; i += 1) {
    const dk =
      frame.istDayKeys && frame.istDayKeys.length === n && frame.istDayKeys[i] > 0
        ? frame.istDayKeys[i]
        : toIstDayKey(frame.timestampsMs[i]);
    if (dk !== resolvedDayKey || frame.validMask[i] !== 1) continue;

    const hi = frame.high[i];
    const lo = frame.low[i];
    if (!isPosFinite(hi) || !isPosFinite(lo) || hi < lo) continue;

    const minIst = istMinuteOfDayFromMs(frame.timestampsMs[i]);
    if (minIst < cfg.sessionOpenMinuteIst || minIst > cfg.sessionCloseMinuteIst) {
      continue;
    }

    const periodIdx = Math.max(
      0,
      Math.floor((minIst - cfg.sessionOpenMinuteIst) / periodMin)
    );
    const bit = periodIdx < 30 ? 1 << periodIdx : 0;

    periodHighs.set(periodIdx, Math.max(periodHighs.get(periodIdx) ?? -Infinity, hi));
    periodLows.set(periodIdx, Math.min(periodLows.get(periodIdx) ?? Infinity, lo));
    periodCounts.set(periodIdx, (periodCounts.get(periodIdx) ?? 0) + 1);

    const bStart = Math.max(0, Math.min(rowsCount - 1, Math.floor((lo - minPrice) / tickSize)));
    const bEnd = Math.max(bStart, Math.min(rowsCount - 1, Math.floor((hi - minPrice) / tickSize)));

    for (let b = bStart; b <= bEnd; b += 1) {
      if (bit !== 0) {
        if ((periodMasks[b] & bit) === 0) {
          periodMasks[b] |= bit;
          bucketCounts[b] += 1;
        }
      } else {
        if (!overflowPeriodSets) {
          overflowPeriodSets = new Map<number, Set<number>>();
        }
        let seen = overflowPeriodSets.get(b);
        if (!seen) {
          seen = new Set<number>();
          overflowPeriodSets.set(b, seen);
        }
        if (!seen.has(periodIdx)) {
          seen.add(periodIdx);
          bucketCounts[b] += 1;
        }
      }
      bucketWeights[b] += 1;
    }
  }

  let totalTpos = 0;
  let pocIndex = 0;
  let pocCount = bucketCounts[0];
  for (let b = 0; b < rowsCount; b += 1) {
    totalTpos += bucketCounts[b];
    if (bucketCounts[b] > pocCount) {
      pocCount = bucketCounts[b];
      pocIndex = b;
    }
  }

  if (totalTpos === 0) {
    return createEmptyTpoResult(resolvedDayKey, startIdx, endIdx, rowsCount);
  }

  const targetTpos = totalTpos * vaPct;
  let lowIdx = pocIndex;
  let highIdx = pocIndex;
  let acc = bucketCounts[pocIndex];

  while (acc < targetTpos && (lowIdx > 0 || highIdx < rowsCount - 1)) {
    const canLow = lowIdx > 0;
    const canHigh = highIdx < rowsCount - 1;
    if (canLow && canHigh) {
      const cLow = bucketCounts[lowIdx - 1];
      const cHigh = bucketCounts[highIdx + 1];
      if (cHigh >= cLow) {
        highIdx += 1;
        acc += bucketCounts[highIdx];
        if (acc < targetTpos && lowIdx > 0) {
          lowIdx -= 1;
          acc += bucketCounts[lowIdx];
        }
      } else {
        lowIdx -= 1;
        acc += bucketCounts[lowIdx];
        if (acc < targetTpos && highIdx < rowsCount - 1) {
          highIdx += 1;
          acc += bucketCounts[highIdx];
        }
      }
    } else if (canHigh) {
      highIdx += 1;
      acc += bucketCounts[highIdx];
    } else {
      lowIdx -= 1;
      acc += bucketCounts[lowIdx];
    }
  }

  const rows: TpoPriceRow[] = [];
  const singlePrintRows: number[] = [];
  for (let b = 0; b < rowsCount; b += 1) {
    const lowPrice = minPrice + b * tickSize;
    const highPrice = b === rowsCount - 1 ? maxPrice : lowPrice + tickSize;
    const midPrice = 0.5 * (lowPrice + highPrice);
    const cnt = bucketCounts[b];
    const isSingle = cnt === 1 && b > 0 && b < rowsCount - 1;
    if (isSingle) singlePrintRows.push(b);
    rows.push({
      rowIndex: b,
      lowPrice,
      highPrice,
      midPrice,
      tpoCount: cnt,
      periodMask: periodMasks[b],
      isSinglePrint: isSingle,
    });
  }

  const periods: TpoPeriodSlice[] = Array.from(periodCounts.keys())
    .sort((a, b) => a - b)
    .map((pIdx) => ({
      periodIndex: pIdx,
      letter: tpoPeriodLetter(pIdx),
      startMinuteIst: cfg.sessionOpenMinuteIst + pIdx * periodMin,
      endMinuteIst: cfg.sessionOpenMinuteIst + (pIdx + 1) * periodMin,
      barCount: periodCounts.get(pIdx) ?? 0,
      high: periodHighs.get(pIdx) ?? maxPrice,
      low: periodLows.get(pIdx) ?? minPrice,
    }));

  const topCount = bucketCounts[rowsCount - 1];
  const botCount = bucketCounts[0];
  const poorHigh = topCount >= 2 && topCount >= pocCount * 0.6;
  const poorLow = botCount >= 2 && botCount >= pocCount * 0.6;

  const tpoVah = rows[highIdx].highPrice;
  const tpoVal = rows[lowIdx].lowPrice;
  const pocPrice = rows[pocIndex].midPrice;
  const balance = classifyTpoBalance(lastClose, tpoVah, tpoVal);

  return {
    available: true,
    dayKey: resolvedDayKey,
    startIndex: startIdx,
    endIndex: endIdx,
    validBarCount: validBars,
    periodCount: periods.length,
    rowCount: rowsCount,
    tickSize,
    minPrice,
    maxPrice,
    lastValidClose: lastClose,
    totalTpos,
    pocIndex,
    pocPrice,
    tpoVahIndex: highIdx,
    tpoValIndex: lowIdx,
    tpoVah,
    tpoVal,
    balance,
    singlePrintCount: singlePrintRows.length,
    singlePrintRows,
    poorHigh,
    poorLow,
    bucketCounts,
    bucketWeights,
    periods,
    rows,
  };
}

/** Converts `TpoDistributionResult` into a flat `StructuralOverlayPayload`. */
export function toTpoDistributionOverlayPayload(
  frame: FeatureFrame,
  result: TpoDistributionResult,
  id: string = "TPO_DISTRIBUTION_ENGINE",
  name: string = "TPO Distribution Engine"
): StructuralOverlayPayload {
  const data: OverlayDataRecord = {
    balance: result.balance,
    available: result.available,
    dayKey: result.dayKey,
    poc: result.available ? result.pocPrice : null,
    vah: result.available ? result.tpoVah : null,
    val: result.available ? result.tpoVal : null,
    periodCount: result.periodCount,
    totalTpos: result.totalTpos,
    singlePrintCount: result.singlePrintCount,
    poorHigh: result.poorHigh,
    poorLow: result.poorLow,
  };

  return {
    kind: "OVERLAY",
    id,
    name,
    overlayType: "MARKET_PROFILE_TPO",
    symbol: frame.symbol,
    timeframe: frame.timeframe,
    asOfMs: resolveLastFiniteTimestampMs(
      frame,
      result.available ? result.endIndex : undefined
    ),
    data,
  };
}
