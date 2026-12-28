// src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_INSIDE_DAY.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_INSIDE_DAY.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Inside-Day breakout and breakdown swing signals using
 *   `insideBar(sliced, { respectSessionBreaks: false })` on `barIndex - 1`,
 *   triggering on a fresh close outside the mother bar with ATR-buffered SL.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingInsideDayConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingInsideDayConfig, SwingInsideDayConfigPatch
 *   - Constants: DEFAULT_SWING_INSIDE_DAY_CONFIG
 *   - Functions: evaluateSwingInsideDay, createSwingInsideDayDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`insideBar`, `atr`, `sliceFeatureFrame`,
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
  insideBar,
  sliceFeatureFrame,
} from "../../CORE";

export interface SwingInsideDayConfig {
  readonly slAtrBuffer: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingInsideDayConfigPatch {
  readonly slAtrBuffer?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_INSIDE_DAY_CONFIG: SwingInsideDayConfig =
  Object.freeze({
    slAtrBuffer: 0.2,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingInsideDayConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingInsideDay(
  ctx: StrategyContext,
  patch?: SwingInsideDayConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_INSIDE_DAY";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const len = frame.length;
  if (len < 4) {
    return { kind: "NONE", id, asOfMs: len > 0 ? frame.timestampsMs[len - 1] : 0, reason: "INSUFFICIENT_BARS" };
  }

  const barIndex = Math.trunc(ctx.evalIndex);
  if (barIndex < 2 || barIndex >= len) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const cfg: SwingInsideDayConfig = {
    ...DEFAULT_SWING_INSIDE_DAY_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const ibFlags = insideBar(sliced, { respectSessionBreaks: false });
  if (ibFlags[barIndex - 1] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "NO_PRIOR_INSIDE_DAY" };
  }

  const motherHigh = sliced.high[barIndex - 2];
  const motherLow = sliced.low[barIndex - 2];
  const atrVal = atr(sliced, 14)[barIndex];
  if (!Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "ATR_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const prevClose = sliced.close[barIndex - 1];
  const isLong = close > motherHigh && prevClose <= motherHigh;
  const isShort = close < motherLow && prevClose >= motherLow;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_INSIDE_DAY_BREAK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? motherLow - atrVal * cfg.slAtrBuffer
      : motherHigh + atrVal * cfg.slAtrBuffer;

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
    name: "Inside Day Breakout",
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
    confidence: 0.75,
    reasons: [isLong ? "INSIDE_DAY_BREAK_LONG" : "INSIDE_DAY_BREAK_SHORT"],
    metadata: { motherHigh, motherLow },
  };
}

export function createSwingInsideDayDescriptor(
  patch?: SwingInsideDayConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_INSIDE_DAY",
    name: "Inside Day Breakout",
    category: "SWING",
    group: "BREAKOUT",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingInsideDay(ctx, patch),
  };
}
