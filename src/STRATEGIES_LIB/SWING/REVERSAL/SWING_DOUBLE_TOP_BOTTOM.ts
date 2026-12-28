// src/STRATEGIES_LIB/SWING/REVERSAL/SWING_DOUBLE_TOP_BOTTOM.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/REVERSAL/SWING_DOUBLE_TOP_BOTTOM.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Double Top (SHORT) and Double Bottom (LONG) swing
 *   reversal breakouts using causally confirmed `swingPoints(sliced, k, k)`
 *   (`swh`, `swl`) with deduplicated pivots, neckline confirmation, zero
 *   lookahead, and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingDoubleTopBottomConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingDoubleTopBottomConfig, SwingDoubleTopBottomConfigPatch
 *   - Constants: DEFAULT_SWING_DOUBLE_TOP_BOTTOM_CONFIG
 *   - Functions: evaluateSwingDoubleTopBottom, createSwingDoubleTopBottomDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`swingPoints`, `atr`, `sliceFeatureFrame`,
 *     `hasValidStructuralRR`)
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

export interface SwingDoubleTopBottomConfig {
  readonly pivotK: number;
  readonly toleranceAtr: number;
  readonly minBarsBetween: number;
  readonly maxBarsBetween: number;
  readonly slAtrBuffer: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingDoubleTopBottomConfigPatch {
  readonly pivotK?: number;
  readonly toleranceAtr?: number;
  readonly minBarsBetween?: number;
  readonly maxBarsBetween?: number;
  readonly slAtrBuffer?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_DOUBLE_TOP_BOTTOM_CONFIG: SwingDoubleTopBottomConfig =
  Object.freeze({
    pivotK: 3,
    toleranceAtr: 0.5,
    minBarsBetween: 5,
    maxBarsBetween: 60,
    slAtrBuffer: 0.25,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingDoubleTopBottomConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingDoubleTopBottom(
  ctx: StrategyContext,
  patch?: SwingDoubleTopBottomConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_DOUBLE_TOP_BOTTOM";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const cfg: SwingDoubleTopBottomConfig = {
    ...DEFAULT_SWING_DOUBLE_TOP_BOTTOM_CONFIG,
    ...patch,
  };
  const k = Math.max(1, Math.trunc(cfg.pivotK));
  const len = frame.length;
  if (len < k * 2 + 5) {
    return {
      kind: "NONE",
      id,
      asOfMs: len > 0 ? frame.timestampsMs[len - 1] : 0,
      reason: "INSUFFICIENT_BARS",
    };
  }

  const barIndex = Math.trunc(ctx.evalIndex);
  if (barIndex < 0 || barIndex >= len) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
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
    const h = swings.swh[i];
    if (Number.isFinite(h) && sliced.validMask[pivotIdx] === 1 && sliced.high[pivotIdx] === h) {
      let isStrictHigh = true;
      for (let m = pivotIdx - k; m <= i; m += 1) {
        if (m !== pivotIdx && (sliced.validMask[m] !== 1 || sliced.high[m] >= h)) {
          isStrictHigh = false;
          break;
        }
      }
      if (isStrictHigh && (highs.length === 0 || highs[highs.length - 1].idx !== pivotIdx)) {
        highs.push({ idx: pivotIdx, price: h });
      }
    }
    const l = swings.swl[i];
    if (Number.isFinite(l) && sliced.validMask[pivotIdx] === 1 && sliced.low[pivotIdx] === l) {
      let isStrictLow = true;
      for (let m = pivotIdx - k; m <= i; m += 1) {
        if (m !== pivotIdx && (sliced.validMask[m] !== 1 || sliced.low[m] <= l)) {
          isStrictLow = false;
          break;
        }
      }
      if (isStrictLow && (lows.length === 0 || lows[lows.length - 1].idx !== pivotIdx)) {
        lows.push({ idx: pivotIdx, price: l });
      }
    }
  }

  const tol = atrVal * cfg.toleranceAtr;
  const close = sliced.close[barIndex];
  const prevClose = barIndex > 0 ? sliced.close[barIndex - 1] : close;

  let isDoubleTop = false;
  let topExtreme = NaN;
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
      if (Number.isFinite(neckline) && close < neckline && prevClose >= neckline) {
        isDoubleTop = true;
        topExtreme = Math.max(h1.price, h2.price);
      }
    }
  }

  let isDoubleBottom = false;
  let botExtreme = NaN;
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
      if (Number.isFinite(neckline) && close > neckline && prevClose <= neckline) {
        isDoubleBottom = true;
        botExtreme = Math.min(l1.price, l2.price);
      }
    }
  }

  if (isDoubleTop && isDoubleBottom) {
    return { kind: "NONE", id, asOfMs, reason: "AMBIGUOUS_DUAL_PATTERN" };
  }
  if (!isDoubleTop && !isDoubleBottom) {
    return { kind: "NONE", id, asOfMs, reason: "NO_SWING_DOUBLE_TOP_BOTTOM" };
  }

  const direction = isDoubleBottom ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? botExtreme - atrVal * cfg.slAtrBuffer
      : topExtreme + atrVal * cfg.slAtrBuffer;

  const risk = Math.abs(entry - protectedSl);
  if (risk <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_RISK" };
  }

  const minRR = Math.max(1.5, ctx.minStructuralRR ?? frame.config.minStructuralRR);
  const targets = buildTargets(direction, entry, protectedSl, cfg);
  if (!hasValidStructuralRR(direction, entry, protectedSl, targets[0].price, minRR)) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_STRUCTURAL_RR" };
  }

  return {
    kind: "SIGNAL",
    id,
    name: "Swing Double Top / Bottom",
    category: "SWING",
    symbol: frame.symbol,
    timeframe: frame.timeframe,
    asOfMs,
    barIndex,
    direction,
    entry,
    protectedSl,
    targets,
    rr: targets[0].rr,
    confidence: 0.77,
    reasons: [isDoubleBottom ? "SWING_DOUBLE_BOTTOM" : "SWING_DOUBLE_TOP"],
    metadata: {
      topExtreme: Number.isFinite(topExtreme) ? topExtreme : null,
      botExtreme: Number.isFinite(botExtreme) ? botExtreme : null,
      atr: atrVal,
    },
  };
}

export function createSwingDoubleTopBottomDescriptor(
  patch?: SwingDoubleTopBottomConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_DOUBLE_TOP_BOTTOM",
    name: "Swing Double Top / Bottom",
    category: "SWING",
    group: "REVERSAL",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingDoubleTopBottom(ctx, patch),
  };
}
