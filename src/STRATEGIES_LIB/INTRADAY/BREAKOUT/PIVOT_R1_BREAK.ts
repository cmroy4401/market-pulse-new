// src/STRATEGIES_LIB/INTRADAY/BREAKOUT/PIVOT_R1_BREAK.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/PIVOT_R1_BREAK.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates Classic Pivot R1 / S1 breakout and breakdown signals strictly
 *   causally up to `ctx.evalIndex`, anchoring structural stops relative to
 *   the central pivot and ATR buffer with R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `PivotR1BreakConfigPatch`
 *
 * EXPORTS:
 *   - Types: PivotR1BreakConfig, PivotR1BreakConfigPatch
 *   - Constants: DEFAULT_PIVOT_R1_BREAK_CONFIG
 *   - Functions: evaluatePivotR1Break, createPivotR1BreakDescriptor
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

export interface PivotR1BreakConfig {
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface PivotR1BreakConfigPatch {
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_PIVOT_R1_BREAK_CONFIG: PivotR1BreakConfig = Object.freeze({
  slAtrBuffer: 0.3,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: PivotR1BreakConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluatePivotR1Break(
  ctx: StrategyContext,
  patch?: PivotR1BreakConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "PIVOT_R1_BREAK";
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

  const cfg: PivotR1BreakConfig = { ...DEFAULT_PIVOT_R1_BREAK_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const pivots = cprPivots(sliced);
  const atrVal = atr(sliced, 14)[barIndex];
  const r1 = pivots.r1[barIndex];
  const s1 = pivots.s1[barIndex];
  const pivot = pivots.pivot[barIndex];
  if (
    !Number.isFinite(r1) ||
    !Number.isFinite(s1) ||
    !Number.isFinite(pivot) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "PIVOT_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const isLong = close > r1;
  const isShort = close < s1;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_R1_S1_BREAK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.max(pivot, r1 - atrVal * cfg.slAtrBuffer)
      : Math.min(pivot, s1 + atrVal * cfg.slAtrBuffer);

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
    name: "Pivot R1 / S1 Breakout",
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
    confidence: 0.74,
    reasons: [direction === "LONG" ? "PIVOT_R1_BREAK" : "PIVOT_S1_BREAK"],
    metadata: { r1, s1, pivot },
  };
}

export function createPivotR1BreakDescriptor(
  patch?: PivotR1BreakConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "PIVOT_R1_BREAK",
    name: "Pivot R1 / S1 Breakout",
    category: "INTRADAY",
    group: "BREAKOUT",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluatePivotR1Break(ctx, patch),
  };
}
