// src/STRATEGIES_LIB/SWING/REVERSAL/SWING_DIVERGENCE_RSI.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/REVERSAL/SWING_DIVERGENCE_RSI.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric causal price vs `rsi(sliced.close, 14)` swing
 *   divergences using deduplicated `swingPoints(sliced, k, k)` pivots with
 *   zero lookahead and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingDivergenceRsiConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingDivergenceRsiConfig, SwingDivergenceRsiConfigPatch
 *   - Constants: DEFAULT_SWING_DIVERGENCE_RSI_CONFIG
 *   - Functions: evaluateSwingDivergenceRsi, createSwingDivergenceRsiDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`rsi`, `swingPoints`, `atr`, `sliceFeatureFrame`,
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
  rsi,
  sliceFeatureFrame,
  swingPoints,
} from "../../CORE";

export interface SwingDivergenceRsiConfig {
  readonly rsiPeriod: number;
  readonly pivotK: number;
  readonly minRsiDiff: number;
  readonly priceToleranceAtr: number;
  readonly slAtrBuffer: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingDivergenceRsiConfigPatch {
  readonly rsiPeriod?: number;
  readonly pivotK?: number;
  readonly minRsiDiff?: number;
  readonly priceToleranceAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_DIVERGENCE_RSI_CONFIG: SwingDivergenceRsiConfig =
  Object.freeze({
    rsiPeriod: 14,
    pivotK: 3,
    minRsiDiff: 3.5,
    priceToleranceAtr: 0.3,
    slAtrBuffer: 0.25,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingDivergenceRsiConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingDivergenceRsi(
  ctx: StrategyContext,
  patch?: SwingDivergenceRsiConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_DIVERGENCE_RSI";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const cfg: SwingDivergenceRsiConfig = {
    ...DEFAULT_SWING_DIVERGENCE_RSI_CONFIG,
    ...patch,
  };
  const k = Math.max(1, Math.trunc(cfg.pivotK));
  const len = frame.length;
  if (len < k * 2 + 16) {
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
  const rsiSeries = rsi(sliced.close, cfg.rsiPeriod);
  const atrVal = atr(sliced, 14)[barIndex];
  if (!Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "ATR_UNAVAILABLE" };
  }

  const swings = swingPoints(sliced, k, k);
  const lowPivots: Array<{ idx: number; price: number; rsiVal: number }> = [];
  const highPivots: Array<{ idx: number; price: number; rsiVal: number }> = [];
  let prevH = NaN;
  let prevL = NaN;

  for (let i = 2 * k; i <= barIndex; i += 1) {
    const pivotIdx = i - k;
    const rv = rsiSeries[pivotIdx];
    if (!Number.isFinite(rv)) continue;
    const h = swings.swh[i];
    if (Number.isFinite(h) && h !== prevH) {
      highPivots.push({ idx: pivotIdx, price: h, rsiVal: rv });
      prevH = h;
    }
    const l = swings.swl[i];
    if (Number.isFinite(l) && l !== prevL) {
      lowPivots.push({ idx: pivotIdx, price: l, rsiVal: rv });
      prevL = l;
    }
  }

  const close = sliced.close[barIndex];
  const open = sliced.open[barIndex];
  const low = sliced.low[barIndex];
  const high = sliced.high[barIndex];
  const tol = atrVal * cfg.priceToleranceAtr;

  let isBullDiv = false;
  let bullSwingLow = NaN;
  if (lowPivots.length >= 2) {
    const l2 = lowPivots[lowPivots.length - 1];
    const l1 = lowPivots[lowPivots.length - 2];
    if (
      l2.price <= l1.price + tol &&
      l2.rsiVal - l1.rsiVal >= cfg.minRsiDiff &&
      close > open
    ) {
      isBullDiv = true;
      bullSwingLow = Math.min(l1.price, l2.price);
    }
  }

  let isBearDiv = false;
  let bearSwingHigh = NaN;
  if (highPivots.length >= 2) {
    const h2 = highPivots[highPivots.length - 1];
    const h1 = highPivots[highPivots.length - 2];
    if (
      h2.price >= h1.price - tol &&
      h1.rsiVal - h2.rsiVal >= cfg.minRsiDiff &&
      close < open
    ) {
      isBearDiv = true;
      bearSwingHigh = Math.max(h1.price, h2.price);
    }
  }

  if (isBullDiv && isBearDiv) {
    return { kind: "NONE", id, asOfMs, reason: "AMBIGUOUS_DUAL_DIVERGENCE" };
  }
  if (!isBullDiv && !isBearDiv) {
    return { kind: "NONE", id, asOfMs, reason: "NO_SWING_RSI_DIVERGENCE" };
  }

  const direction = isBullDiv ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(bullSwingLow, low) - atrVal * cfg.slAtrBuffer
      : Math.max(bearSwingHigh, high) + atrVal * cfg.slAtrBuffer;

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
    name: "Swing RSI Divergence",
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
    confidence: 0.76,
    reasons: [isBullDiv ? "SWING_BULL_RSI_DIV" : "SWING_BEAR_RSI_DIV"],
    metadata: {
      bullSwingLow: Number.isFinite(bullSwingLow) ? bullSwingLow : null,
      bearSwingHigh: Number.isFinite(bearSwingHigh) ? bearSwingHigh : null,
      atr: atrVal,
    },
  };
}

export function createSwingDivergenceRsiDescriptor(
  patch?: SwingDivergenceRsiConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_DIVERGENCE_RSI",
    name: "Swing RSI Divergence",
    category: "SWING",
    group: "REVERSAL",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingDivergenceRsi(ctx, patch),
  };
}
