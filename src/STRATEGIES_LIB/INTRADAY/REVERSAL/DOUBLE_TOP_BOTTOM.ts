// src/STRATEGIES_LIB/INTRADAY/REVERSAL/DOUBLE_TOP_BOTTOM.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/REVERSAL/DOUBLE_TOP_BOTTOM.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Double Top (`SHORT`) and Double Bottom (`LONG`)
 *   neckline-break reversals using causally confirmed `swingPoints` (`swh`,
 *   `swl`) with zero lookahead and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `DoubleTopBottomConfigPatch`
 *
 * EXPORTS:
 *   - Types: DoubleTopBottomConfig, DoubleTopBottomConfigPatch
 *   - Constants: DEFAULT_DOUBLE_TOP_BOTTOM_CONFIG
 *   - Functions: evaluateDoubleTopBottom, createDoubleTopBottomDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`swingPoints`, `atr`, `sliceFeatureFrame`,
 *     `toIstMinuteOfDay`, `hasValidStructuralRR`, `IST_SESSION_CONSTANTS`)
 *   - Downstream: `./index.ts`, strategy registry / selector
 * ============================================================================
 */
import type {
  BoxEligibleSignal,
  FeatureFrame,
  SignalStrategyDescriptor,
  StrategyContext,
  StrategyNeutralResult,
  TargetLevel,
} from "../../CORE";
import {
  atr,
  hasValidStructuralRR,
  sliceFeatureFrame,
  swingPoints,
} from "../../CORE";

export interface DoubleTopBottomConfig {
  readonly pivotLeftRight: number;
  readonly toleranceAtr: number;
  readonly minBarsBetween: number;
  readonly maxBarsBetween: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface DoubleTopBottomConfigPatch {
  readonly pivotLeftRight?: number;
  readonly toleranceAtr?: number;
  readonly minBarsBetween?: number;
  readonly maxBarsBetween?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_DOUBLE_TOP_BOTTOM_CONFIG: DoubleTopBottomConfig =
  Object.freeze({
    pivotLeftRight: 3,
    toleranceAtr: 0.45,
    minBarsBetween: 5,
    maxBarsBetween: 45,
    slAtrBuffer: 0.25,
    t1R: 1.5,
    t2R: 2.25,
    t3R: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: DoubleTopBottomConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateDoubleTopBottom(
  ctx: StrategyContext,
  patch?: DoubleTopBottomConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "DOUBLE_TOP_BOTTOM";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  const cfg: DoubleTopBottomConfig = {
    ...DEFAULT_DOUBLE_TOP_BOTTOM_CONFIG,
    ...patch,
  };
  const k = Math.max(1, Math.trunc(cfg.pivotLeftRight));
  if (len < k * 2 + 4) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };
  }

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const atrVal = atr(sliced, 14)[barIndex];
  if (!Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "ATR_UNAVAILABLE" };
  }

  const swings = swingPoints(sliced, k, k);
  const highs: Array<{ idx: number; price: number }> = [];
  const lows: Array<{ idx: number; price: number }> = [];

  for (let i = 2 * k; i <= barIndex; i += 1) {
    const pivotIdx = i - k;
    const sh = swings.swh[i];
    if (Number.isFinite(sh) && sliced.validMask[pivotIdx] === 1 && sliced.high[pivotIdx] === sh) {
      let isStrictHigh = true;
      for (let m = pivotIdx - k; m <= i; m += 1) {
        if (m !== pivotIdx && (sliced.validMask[m] !== 1 || sliced.high[m] >= sh)) {
          isStrictHigh = false;
          break;
        }
      }
      if (isStrictHigh && (highs.length === 0 || highs[highs.length - 1].idx !== pivotIdx)) {
        highs.push({ idx: pivotIdx, price: sh });
      }
    }
    const sl = swings.swl[i];
    if (Number.isFinite(sl) && sliced.validMask[pivotIdx] === 1 && sliced.low[pivotIdx] === sl) {
      let isStrictLow = true;
      for (let m = pivotIdx - k; m <= i; m += 1) {
        if (m !== pivotIdx && (sliced.validMask[m] !== 1 || sliced.low[m] <= sl)) {
          isStrictLow = false;
          break;
        }
      }
      if (isStrictLow && (lows.length === 0 || lows[lows.length - 1].idx !== pivotIdx)) {
        lows.push({ idx: pivotIdx, price: sl });
      }
    }
  }

  const tol = atrVal * cfg.toleranceAtr;
  const close = sliced.close[barIndex];
  const prevClose = barIndex > 0 ? sliced.close[barIndex - 1] : close;

  let isDoubleTop = false;
  let topExtreme = -Infinity;
  if (highs.length >= 2) {
    const h2 = highs[highs.length - 1];
    const h1 = highs[highs.length - 2];
    const dist = h2.idx - h1.idx;
    if (
      dist >= cfg.minBarsBetween &&
      dist <= cfg.maxBarsBetween &&
      Math.abs(h2.price - h1.price) <= tol
    ) {
      let neckline = Infinity;
      for (let i = h1.idx; i <= h2.idx; i += 1) {
        if (sliced.low[i] < neckline) neckline = sliced.low[i];
      }
      if (Number.isFinite(neckline) && prevClose >= neckline && close < neckline) {
        isDoubleTop = true;
        topExtreme = Math.max(h1.price, h2.price);
      }
    }
  }

  let isDoubleBottom = false;
  let botExtreme = Infinity;
  if (lows.length >= 2) {
    const l2 = lows[lows.length - 1];
    const l1 = lows[lows.length - 2];
    const dist = l2.idx - l1.idx;
    if (
      dist >= cfg.minBarsBetween &&
      dist <= cfg.maxBarsBetween &&
      Math.abs(l2.price - l1.price) <= tol
    ) {
      let neckline = -Infinity;
      for (let i = l1.idx; i <= l2.idx; i += 1) {
        if (sliced.high[i] > neckline) neckline = sliced.high[i];
      }
      if (Number.isFinite(neckline) && prevClose <= neckline && close > neckline) {
        isDoubleBottom = true;
        botExtreme = Math.min(l1.price, l2.price);
      }
    }
  }

  if ((!isDoubleTop && !isDoubleBottom) || (isDoubleTop && isDoubleBottom)) {
    return { kind: "NONE", id, asOfMs, reason: "NO_DOUBLE_TOP_BOTTOM" };
  }

  const direction = isDoubleBottom ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? botExtreme - atrVal * cfg.slAtrBuffer
      : topExtreme + atrVal * cfg.slAtrBuffer;

  const minRR = ctx.minStructuralRR ?? frame.config.minStructuralRR;
  const targets = buildTargets(direction, entry, protectedSl, cfg);
  if (
    !hasValidStructuralRR(direction, entry, protectedSl, targets[0].price, minRR)
  ) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_STRUCTURAL_RR" };
  }

  const risk = Math.abs(entry - protectedSl);
  return {
    kind: "SIGNAL",
    id,
    name: "Double Top / Bottom",
    category: "INTRADAY",
    symbol: frame.symbol,
    timeframe: frame.timeframe,
    asOfMs,
    barIndex,
    direction,
    entry,
    protectedSl,
    targets,
    rr: Math.abs(targets[0].price - entry) / risk,
    confidence: 0.77,
    reasons: [direction === "LONG" ? "DOUBLE_BOTTOM_BREAK" : "DOUBLE_TOP_BREAK"],
    metadata: {
      topExtreme: Number.isFinite(topExtreme) ? topExtreme : null,
      botExtreme: Number.isFinite(botExtreme) ? botExtreme : null,
      atr: atrVal,
    },
  };
}

export function createDoubleTopBottomDescriptor(
  patch?: DoubleTopBottomConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "DOUBLE_TOP_BOTTOM",
    name: "Double Top / Bottom",
    category: "INTRADAY",
    group: "REVERSAL",
    timeframes: ["3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateDoubleTopBottom(ctx, patch),
  };
}
