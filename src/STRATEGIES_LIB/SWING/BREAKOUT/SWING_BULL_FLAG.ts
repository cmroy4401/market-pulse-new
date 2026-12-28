// src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_BULL_FLAG.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_BULL_FLAG.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Bull Flag (LONG) and Bear Flag (SHORT) swing
 *   continuation breakouts: ATR-scaled impulse leg, tight orderly flag
 *   consolidation (`flagRange <= maxFlagRatio * impulseRange`), and causal
 *   breakout close with structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingBullFlagConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingBullFlagConfig, SwingBullFlagConfigPatch
 *   - Constants: DEFAULT_SWING_BULL_FLAG_CONFIG
 *   - Functions: evaluateSwingBullFlag, createSwingBullFlagDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`atr`, `sliceFeatureFrame`, `hasValidStructuralRR`)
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
import { atr, hasValidStructuralRR, sliceFeatureFrame } from "../../CORE";

export interface SwingBullFlagConfig {
  readonly impulseBars: number;
  readonly flagBars: number;
  readonly minImpulseAtr: number;
  readonly maxFlagRatio: number;
  readonly slAtrBuffer: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingBullFlagConfigPatch {
  readonly impulseBars?: number;
  readonly flagBars?: number;
  readonly minImpulseAtr?: number;
  readonly maxFlagRatio?: number;
  readonly slAtrBuffer?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_BULL_FLAG_CONFIG: SwingBullFlagConfig =
  Object.freeze({
    impulseBars: 6,
    flagBars: 5,
    minImpulseAtr: 2.0,
    maxFlagRatio: 0.65,
    slAtrBuffer: 0.25,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingBullFlagConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingBullFlag(
  ctx: StrategyContext,
  patch?: SwingBullFlagConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_BULL_FLAG";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const cfg: SwingBullFlagConfig = {
    ...DEFAULT_SWING_BULL_FLAG_CONFIG,
    ...patch,
  };
  const needed = cfg.impulseBars + cfg.flagBars + 2;
  const len = frame.length;
  if (len < needed) {
    return { kind: "NONE", id, asOfMs: len > 0 ? frame.timestampsMs[len - 1] : 0, reason: "INSUFFICIENT_BARS" };
  }

  const barIndex = Math.trunc(ctx.evalIndex);
  if (barIndex < needed - 1 || barIndex >= len) {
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

  const flagStart = barIndex - cfg.flagBars;
  const impStart = flagStart - cfg.impulseBars;

  let impHigh = -Infinity;
  let impLow = Infinity;
  for (let i = impStart; i < flagStart; i += 1) {
    if (sliced.validMask[i] !== 1) {
      return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
    }
    if (sliced.high[i] > impHigh) impHigh = sliced.high[i];
    if (sliced.low[i] < impLow) impLow = sliced.low[i];
  }
  const impulseRange = impHigh - impLow;
  if (!Number.isFinite(impulseRange) || impulseRange < atrVal * cfg.minImpulseAtr) {
    return { kind: "NONE", id, asOfMs, reason: "WEAK_IMPULSE_LEG" };
  }

  let flagHigh = -Infinity;
  let flagLow = Infinity;
  for (let i = flagStart; i < barIndex; i += 1) {
    if (sliced.validMask[i] !== 1) {
      return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
    }
    if (sliced.high[i] > flagHigh) flagHigh = sliced.high[i];
    if (sliced.low[i] < flagLow) flagLow = sliced.low[i];
  }
  const flagRange = flagHigh - flagLow;
  if (!Number.isFinite(flagRange) || flagRange <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_FLAG_RANGE" };
  }
  if (flagRange > impulseRange * cfg.maxFlagRatio) {
    return { kind: "NONE", id, asOfMs, reason: "FLAG_TOO_WIDE" };
  }

  const impDelta = sliced.close[flagStart - 1] - sliced.open[impStart];
  const close = sliced.close[barIndex];
  const isBull = impDelta > 0 && close > flagHigh;
  const isBear = impDelta < 0 && close < flagLow;
  if (!isBull && !isBear) {
    return { kind: "NONE", id, asOfMs, reason: "NO_FLAG_BREAKOUT" };
  }

  const direction = isBull ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? flagLow - atrVal * cfg.slAtrBuffer
      : flagHigh + atrVal * cfg.slAtrBuffer;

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
    name: "Swing Flag Breakout",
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
    reasons: [isBull ? "SWING_BULL_FLAG" : "SWING_BEAR_FLAG"],
    metadata: { impulseRange, flagRange, flagHigh, flagLow },
  };
}

export function createSwingBullFlagDescriptor(
  patch?: SwingBullFlagConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_BULL_FLAG",
    name: "Swing Flag Breakout",
    category: "SWING",
    group: "BREAKOUT",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingBullFlag(ctx, patch),
  };
}
