// src/STRATEGIES_LIB/SWING/REVERSAL/SWING_FAILED_BREAKOUT.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/REVERSAL/SWING_FAILED_BREAKOUT.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric failed-breakout / sweep-and-reclaim swing reversals
 *   against causally shifted 20-bar Donchian extremes (`dch`/`dcl`) and
 *   `prevDayLevels` (`pdh`/`pdl`) with ATR-buffered stops and R:R gates.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingFailedBreakoutConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingFailedBreakoutConfig, SwingFailedBreakoutConfigPatch
 *   - Constants: DEFAULT_SWING_FAILED_BREAKOUT_CONFIG
 *   - Functions: evaluateSwingFailedBreakout, createSwingFailedBreakoutDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`donchianChannels`, `prevDayLevels`, `shiftArr`,
 *     `atr`, `sliceFeatureFrame`, `hasValidStructuralRR`)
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
  donchianChannels,
  hasValidStructuralRR,
  prevDayLevels,
  shiftArr,
  sliceFeatureFrame,
} from "../../CORE";

export interface SwingFailedBreakoutConfig {
  readonly lookbackBars: number;
  readonly minBodyToRange: number;
  readonly slAtrBuffer: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingFailedBreakoutConfigPatch {
  readonly lookbackBars?: number;
  readonly minBodyToRange?: number;
  readonly slAtrBuffer?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_FAILED_BREAKOUT_CONFIG: SwingFailedBreakoutConfig =
  Object.freeze({
    lookbackBars: 4,
    minBodyToRange: 0.45,
    slAtrBuffer: 0.25,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingFailedBreakoutConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingFailedBreakout(
  ctx: StrategyContext,
  patch?: SwingFailedBreakoutConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_FAILED_BREAKOUT";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const len = frame.length;
  if (len < 22) {
    return {
      kind: "NONE",
      id,
      asOfMs: len > 0 ? frame.timestampsMs[len - 1] : 0,
      reason: "INSUFFICIENT_BARS",
    };
  }

  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const cfg: SwingFailedBreakoutConfig = {
    ...DEFAULT_SWING_FAILED_BREAKOUT_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const dc = donchianChannels(sliced, 20);
  const priorDch = shiftArr(dc.dch, 1)[barIndex];
  const priorDcl = shiftArr(dc.dcl, 1)[barIndex];
  const prev = prevDayLevels(sliced);
  const atrVal = atr(sliced, 14)[barIndex];
  if (!Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "ATR_UNAVAILABLE" };
  }

  const open = sliced.open[barIndex];
  const high = sliced.high[barIndex];
  const low = sliced.low[barIndex];
  const close = sliced.close[barIndex];
  const range = high - low;
  if (range <= 0 || Math.abs(close - open) / range < cfg.minBodyToRange) {
    return { kind: "NONE", id, asOfMs, reason: "WEAK_REJECTION_BODY" };
  }

  const upperRefs = [priorDch, prev.pdh[barIndex]].filter((v) => Number.isFinite(v));
  const lowerRefs = [priorDcl, prev.pdl[barIndex]].filter((v) => Number.isFinite(v));
  if (upperRefs.length === 0 || lowerRefs.length === 0) {
    return { kind: "NONE", id, asOfMs, reason: "LEVELS_UNAVAILABLE" };
  }

  const upperRef = Math.min(...upperRefs);
  const lowerRef = Math.max(...lowerRefs);

  const lookStart = Math.max(0, barIndex - Math.max(1, cfg.lookbackBars));
  let sweepHigh = high;
  let sweepLow = low;
  let sweptUpper = false;
  let sweptLower = false;
  for (let i = lookStart; i <= barIndex; i += 1) {
    if (sliced.high[i] > sweepHigh) sweepHigh = sliced.high[i];
    if (sliced.low[i] < sweepLow) sweepLow = sliced.low[i];
    if (sliced.high[i] > upperRef) sweptUpper = true;
    if (sliced.low[i] < lowerRef) sweptLower = true;
  }

  const isShort = sweptUpper && close < upperRef && close < open;
  const isLong = sweptLower && close > lowerRef && close > open;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_SWING_FAILED_BREAKOUT" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? sweepLow - atrVal * cfg.slAtrBuffer
      : sweepHigh + atrVal * cfg.slAtrBuffer;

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
    name: "Swing Failed Breakout",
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
    confidence: 0.78,
    reasons: [isLong ? "SWING_FAILED_BREAKDOWN" : "SWING_FAILED_BREAKOUT"],
    metadata: { upperRef, lowerRef, sweepHigh, sweepLow },
  };
}

export function createSwingFailedBreakoutDescriptor(
  patch?: SwingFailedBreakoutConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_FAILED_BREAKOUT",
    name: "Swing Failed Breakout",
    category: "SWING",
    group: "REVERSAL",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingFailedBreakout(ctx, patch),
  };
}
