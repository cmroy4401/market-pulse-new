// src/STRATEGIES_LIB/INTRADAY/BREAKOUT/INSIDE_BAR_BREAK.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/INSIDE_BAR_BREAK.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates Mother/Inside Bar compression breakout and breakdown signals
 *   strictly causally up to `ctx.evalIndex`, anchoring stops beyond the
 *   mother bar range with ATR buffering and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `InsideBarBreakConfigPatch`
 *
 * EXPORTS:
 *   - Types: InsideBarBreakConfig, InsideBarBreakConfigPatch
 *   - Constants: DEFAULT_INSIDE_BAR_BREAK_CONFIG
 *   - Functions: evaluateInsideBarBreak, createInsideBarBreakDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`insideBar`, `atr`, `sliceFeatureFrame`,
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
  insideBar,
  sliceFeatureFrame,
} from "../../CORE";

export interface InsideBarBreakConfig {
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface InsideBarBreakConfigPatch {
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_INSIDE_BAR_BREAK_CONFIG: InsideBarBreakConfig = Object.freeze({
  slAtrBuffer: 0.2,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: InsideBarBreakConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateInsideBarBreak(
  ctx: StrategyContext,
  patch?: InsideBarBreakConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "INSIDE_BAR_BREAK";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len < 3) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  if (barIndex < 2) return { kind: "NONE", id, asOfMs: frame.timestampsMs[barIndex] ?? 0, reason: "INSUFFICIENT_BARS" };
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: InsideBarBreakConfig = { ...DEFAULT_INSIDE_BAR_BREAK_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const ibFlags = insideBar(sliced);
  if (ibFlags[barIndex - 1] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "NO_PRIOR_INSIDE_BAR" };
  }
  if (sliced.sessionBreakMask[barIndex] === 1) {
    return { kind: "NONE", id, asOfMs, reason: "CROSS_SESSION_BAR" };
  }

  const motherHigh = sliced.high[barIndex - 2];
  const motherLow = sliced.low[barIndex - 2];
  const atrVal = atr(sliced, 14)[barIndex];
  if (!Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "ATR_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const isLong = close > motherHigh;
  const isShort = close < motherLow;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_MOTHER_BREAK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? motherLow - atrVal * cfg.slAtrBuffer
      : motherHigh + atrVal * cfg.slAtrBuffer;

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
    name: "Inside Bar Breakout",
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
    reasons: [direction === "LONG" ? "MOTHER_HIGH_BREAK" : "MOTHER_LOW_BREAK"],
    metadata: { motherHigh, motherLow },
  };
}

export function createInsideBarBreakDescriptor(
  patch?: InsideBarBreakConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "INSIDE_BAR_BREAK",
    name: "Inside Bar Breakout",
    category: "INTRADAY",
    group: "BREAKOUT",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateInsideBarBreak(ctx, patch),
  };
}
