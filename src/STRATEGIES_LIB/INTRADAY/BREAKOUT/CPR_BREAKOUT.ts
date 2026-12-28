// src/STRATEGIES_LIB/INTRADAY/BREAKOUT/CPR_BREAKOUT.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/CPR_BREAKOUT.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates Central Pivot Range (TC/BC) breakout and breakdown signals
 *   strictly causally up to `ctx.evalIndex`, with optional narrow-CPR
 *   filtering, symmetric LONG/SHORT pivot anchors, and structural R:R gates.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `CprBreakoutConfigPatch`
 *
 * EXPORTS:
 *   - Types: CprBreakoutConfig, CprBreakoutConfigPatch
 *   - Constants: DEFAULT_CPR_BREAKOUT_CONFIG
 *   - Functions: evaluateCprBreakout, createCprBreakoutDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`cprPivots`, `atr`, `sliceFeatureFrame`,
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
  cprPivots,
  hasValidStructuralRR,
  sliceFeatureFrame,
} from "../../CORE";

export interface CprBreakoutConfig {
  readonly requireNarrowCpr: boolean;
  readonly narrowWidthAtrRatio: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface CprBreakoutConfigPatch {
  readonly requireNarrowCpr?: boolean;
  readonly narrowWidthAtrRatio?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_CPR_BREAKOUT_CONFIG: CprBreakoutConfig = Object.freeze({
  requireNarrowCpr: true,
  narrowWidthAtrRatio: 0.65,
  slAtrBuffer: 0.25,
  t1R: 1.5,
  t2R: 2.2,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: CprBreakoutConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateCprBreakout(
  ctx: StrategyContext,
  patch?: CprBreakoutConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "CPR_BREAKOUT";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len === 0) return { kind: "NONE", id, asOfMs: 0, reason: "EMPTY_FRAME" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: CprBreakoutConfig = { ...DEFAULT_CPR_BREAKOUT_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const pivots = cprPivots(sliced);
  const atrVal = atr(sliced, 14)[barIndex];
  const tc = pivots.cprTop[barIndex];
  const bc = pivots.cprBot[barIndex];
  const pivot = pivots.pivot[barIndex];
  if (
    !Number.isFinite(tc) ||
    !Number.isFinite(bc) ||
    !Number.isFinite(pivot) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "CPR_UNAVAILABLE" };
  }

  const topCpr = Math.max(tc, bc);
  const botCpr = Math.min(tc, bc);
  const cprWidth = topCpr - botCpr;
  if (cfg.requireNarrowCpr && cprWidth > atrVal * cfg.narrowWidthAtrRatio) {
    return { kind: "NONE", id, asOfMs, reason: "WIDE_CPR" };
  }

  const close = sliced.close[barIndex];
  const isLong = close > topCpr;
  const isShort = close < botCpr;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_CPR_BREAKOUT" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(pivot, botCpr) - atrVal * cfg.slAtrBuffer
      : Math.max(pivot, topCpr) + atrVal * cfg.slAtrBuffer;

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
    name: "CPR Breakout",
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
    confidence: 0.75,
    reasons: [direction === "LONG" ? "CPR_TC_BREAK" : "CPR_BC_BREAK"],
    metadata: { tc, bc, pivot, cprWidth },
  };
}

export function createCprBreakoutDescriptor(
  patch?: CprBreakoutConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "CPR_BREAKOUT",
    name: "CPR Breakout",
    category: "INTRADAY",
    group: "BREAKOUT",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateCprBreakout(ctx, patch),
  };
}
