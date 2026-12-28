// src/STRATEGIES_LIB/SWING/REVERSAL/SWING_EXHAUSTION_EXT.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/REVERSAL/SWING_EXHAUSTION_EXT.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric ATR overextension exhaustion reversals relative to
 *   `ema(sliced.close, 20)` paired with rejection wicks and opposite-side
 *   closes strictly causally up to `ctx.evalIndex`, with structural R:R.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingExhaustionExtConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingExhaustionExtConfig, SwingExhaustionExtConfigPatch
 *   - Constants: DEFAULT_SWING_EXHAUSTION_EXT_CONFIG
 *   - Functions: evaluateSwingExhaustionExt, createSwingExhaustionExtDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`ema`, `atr`, `sliceFeatureFrame`,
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
import { atr, ema, hasValidStructuralRR, sliceFeatureFrame } from "../../CORE";

export interface SwingExhaustionExtConfig {
  readonly emaPeriod: number;
  readonly minAtrExtension: number;
  readonly minWickRatio: number;
  readonly slAtrBuffer: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingExhaustionExtConfigPatch {
  readonly emaPeriod?: number;
  readonly minAtrExtension?: number;
  readonly minWickRatio?: number;
  readonly slAtrBuffer?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_EXHAUSTION_EXT_CONFIG: SwingExhaustionExtConfig =
  Object.freeze({
    emaPeriod: 20,
    minAtrExtension: 2.3,
    minWickRatio: 0.45,
    slAtrBuffer: 0.25,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  emaMean: number,
  cfg: SwingExhaustionExtConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  const meanDist = Math.abs(emaMean - entry);
  const t1Dist = Math.max(risk * cfg.t1Rr, meanDist);
  const t2Dist = Math.max(risk * cfg.t2Rr, t1Dist + 0.5 * risk);
  const t3Dist = Math.max(risk * cfg.t3Rr, t2Dist + 0.5 * risk);
  return [
    { label: "T1", price: entry + sign * t1Dist, rr: t1Dist / risk, allocationPct: 45 },
    { label: "T2", price: entry + sign * t2Dist, rr: t2Dist / risk, allocationPct: 35 },
    { label: "T3", price: entry + sign * t3Dist, rr: t3Dist / risk, allocationPct: 20 },
  ];
}

export function evaluateSwingExhaustionExt(
  ctx: StrategyContext,
  patch?: SwingExhaustionExtConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_EXHAUSTION_EXT";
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

  const cfg: SwingExhaustionExtConfig = {
    ...DEFAULT_SWING_EXHAUSTION_EXT_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const emaVal = ema(sliced.close, cfg.emaPeriod)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];
  if (!Number.isFinite(emaVal) || !Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "EMA_ATR_UNAVAILABLE" };
  }

  const open = sliced.open[barIndex];
  const high = sliced.high[barIndex];
  const low = sliced.low[barIndex];
  const close = sliced.close[barIndex];
  const range = high - low;
  if (range <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "ZERO_RANGE" };
  }

  const upperWickRatio = (high - Math.max(open, close)) / range;
  const lowerWickRatio = (Math.min(open, close) - low) / range;
  const extUnits = (close - emaVal) / atrVal;

  const isShort =
    extUnits >= cfg.minAtrExtension &&
    upperWickRatio >= cfg.minWickRatio &&
    close < open;
  const isLong =
    extUnits <= -cfg.minAtrExtension &&
    lowerWickRatio >= cfg.minWickRatio &&
    close > open;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_SWING_EXHAUSTION" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? low - atrVal * cfg.slAtrBuffer
      : high + atrVal * cfg.slAtrBuffer;

  const risk = Math.abs(entry - protectedSl);
  if (risk <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_RISK" };
  }

  const minRR = Math.max(1.5, ctx.minStructuralRR ?? frame.config.minStructuralRR);
  const targets = buildTargets(direction, entry, protectedSl, emaVal, cfg);
  if (!hasValidStructuralRR(direction, entry, protectedSl, targets[0].price, minRR)) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_STRUCTURAL_RR" };
  }

  return {
    kind: "SIGNAL",
    id,
    name: "Swing ATR Exhaustion",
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
    reasons: [isLong ? "SWING_LOWER_EXHAUSTION" : "SWING_UPPER_EXHAUSTION"],
    metadata: { ema: emaVal, extUnits, atr: atrVal },
  };
}

export function createSwingExhaustionExtDescriptor(
  patch?: SwingExhaustionExtConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_EXHAUSTION_EXT",
    name: "Swing ATR Exhaustion",
    category: "SWING",
    group: "REVERSAL",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingExhaustionExt(ctx, patch),
  };
}
