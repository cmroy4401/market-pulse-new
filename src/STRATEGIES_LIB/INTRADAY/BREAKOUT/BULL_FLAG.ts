// src/STRATEGIES_LIB/INTRADAY/BREAKOUT/BULL_FLAG.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/BULL_FLAG.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Bull Flag (LONG) and Bear Flag (SHORT) continuation
 *   breakout signals combining an ATR-scaled impulse leg, tight counter-trend
 *   consolidation range, causal breakout close, and structural R:R gates.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `BullFlagConfigPatch`
 *
 * EXPORTS:
 *   - Types: BullFlagConfig, BullFlagConfigPatch
 *   - Constants: DEFAULT_BULL_FLAG_CONFIG
 *   - Functions: evaluateBullFlag, createBullFlagDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`atr`, `sliceFeatureFrame`, `toIstMinuteOfDay`,
 *     `hasValidStructuralRR`, `IST_SESSION_CONSTANTS`)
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
} from "../../CORE";

export interface BullFlagConfig {
  readonly impulseBars: number;
  readonly flagBars: number;
  readonly minImpulseAtr: number;
  readonly maxFlagRangeAtr: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface BullFlagConfigPatch {
  readonly impulseBars?: number;
  readonly flagBars?: number;
  readonly minImpulseAtr?: number;
  readonly maxFlagRangeAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_BULL_FLAG_CONFIG: BullFlagConfig = Object.freeze({
  impulseBars: 5,
  flagBars: 4,
  minImpulseAtr: 1.8,
  maxFlagRangeAtr: 1.4,
  slAtrBuffer: 0.25,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: BullFlagConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateBullFlag(
  ctx: StrategyContext,
  patch?: BullFlagConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "BULL_FLAG";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  const cfg: BullFlagConfig = { ...DEFAULT_BULL_FLAG_CONFIG, ...patch };
  const needed = cfg.impulseBars + cfg.flagBars + 1;
  if (len < needed) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  if (barIndex < needed - 1) return { kind: "NONE", id, asOfMs: frame.timestampsMs[barIndex] ?? 0, reason: "INSUFFICIENT_BARS" };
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

  const flagStart = barIndex - cfg.flagBars;
  const impStart = flagStart - cfg.impulseBars;
  const sessionKey = sliced.istDayKeys[barIndex];
  if (sessionKey <= 0 || flagStart <= impStart) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_SESSION_OR_WINDOW" };
  }

  for (let i = impStart; i <= barIndex; i += 1) {
    if (sliced.validMask[i] !== 1 || sliced.istDayKeys[i] !== sessionKey) {
      return { kind: "NONE", id, asOfMs, reason: "CROSS_SESSION_OR_INVALID_BAR" };
    }
  }

  let flagHigh = -Infinity;
  let flagLow = Infinity;
  for (let i = flagStart; i < barIndex; i += 1) {
    if (sliced.high[i] > flagHigh) flagHigh = sliced.high[i];
    if (sliced.low[i] < flagLow) flagLow = sliced.low[i];
  }

  const flagRange = flagHigh - flagLow;
  if (
    !Number.isFinite(flagRange) ||
    flagRange <= 0 ||
    flagRange > atrVal * cfg.maxFlagRangeAtr
  ) {
    return { kind: "NONE", id, asOfMs, reason: "FLAG_RANGE_TOO_WIDE" };
  }

  const impDelta = sliced.close[flagStart - 1] - sliced.open[impStart];
  const close = sliced.close[barIndex];

  const isBullFlag = impDelta >= atrVal * cfg.minImpulseAtr && close > flagHigh;
  const isBearFlag = impDelta <= -atrVal * cfg.minImpulseAtr && close < flagLow;
  if (!isBullFlag && !isBearFlag) {
    return { kind: "NONE", id, asOfMs, reason: "NO_FLAG_BREAKOUT" };
  }

  const direction = isBullFlag ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? flagLow - atrVal * cfg.slAtrBuffer
      : flagHigh + atrVal * cfg.slAtrBuffer;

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
    name: "Flag Breakout",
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
    reasons: [direction === "LONG" ? "BULL_FLAG_BREAK" : "BEAR_FLAG_BREAK"],
    metadata: { flagHigh, flagLow, impDelta },
  };
}

export function createBullFlagDescriptor(
  patch?: BullFlagConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "BULL_FLAG",
    name: "Flag Breakout",
    category: "INTRADAY",
    group: "BREAKOUT",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateBullFlag(ctx, patch),
  };
}
