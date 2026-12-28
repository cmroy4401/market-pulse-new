// src/STRATEGIES_LIB/INTRADAY/REVERSAL/EXHAUSTION_EXT.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/REVERSAL/EXHAUSTION_EXT.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric overextension exhaustion reversals relative to
 *   `ema(close, 20)` measured in ATR units combined with rejection wicks
 *   and opposite-direction reclaim closes strictly causally up to `ctx.evalIndex`.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `ExhaustionExtConfigPatch`
 *
 * EXPORTS:
 *   - Types: ExhaustionExtConfig, ExhaustionExtConfigPatch
 *   - Constants: DEFAULT_EXHAUSTION_EXT_CONFIG
 *   - Functions: evaluateExhaustionExt, createExhaustionExtDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`ema`, `atr`, `sliceFeatureFrame`,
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
  ema,
  hasValidStructuralRR,
  sliceFeatureFrame,
} from "../../CORE";

export interface ExhaustionExtConfig {
  readonly emaPeriod: number;
  readonly minAtrExtension: number;
  readonly minWickRatio: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface ExhaustionExtConfigPatch {
  readonly emaPeriod?: number;
  readonly minAtrExtension?: number;
  readonly minWickRatio?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_EXHAUSTION_EXT_CONFIG: ExhaustionExtConfig =
  Object.freeze({
    emaPeriod: 20,
    minAtrExtension: 2.2,
    minWickRatio: 0.45,
    slAtrBuffer: 0.25,
    t1R: 1.5,
    t2R: 2.25,
    t3R: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  emaMean: number,
  cfg: ExhaustionExtConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  const meanDist = Math.abs(emaMean - entry);
  const t1Dist = Math.max(risk * cfg.t1R, meanDist);
  const t2Dist = Math.max(risk * cfg.t2R, t1Dist + 0.5 * risk);
  const t3Dist = Math.max(risk * cfg.t3R, t2Dist + 0.5 * risk);
  return [
    { label: "T1", price: entry + sign * t1Dist, rr: t1Dist / risk },
    { label: "T2", price: entry + sign * t2Dist, rr: t2Dist / risk },
    { label: "T3", price: entry + sign * t3Dist, rr: t3Dist / risk },
  ];
}

export function evaluateExhaustionExt(
  ctx: StrategyContext,
  patch?: ExhaustionExtConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "EXHAUSTION_EXT";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  const cfg: ExhaustionExtConfig = {
    ...DEFAULT_EXHAUSTION_EXT_CONFIG,
    ...patch,
  };
  if (len < Math.max(cfg.emaPeriod, 14) + 1) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };
  }

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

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
  if (range <= 0) return { kind: "NONE", id, asOfMs, reason: "ZERO_RANGE" };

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
    return { kind: "NONE", id, asOfMs, reason: "NO_EXHAUSTION_REVERSAL" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? low - atrVal * cfg.slAtrBuffer
      : high + atrVal * cfg.slAtrBuffer;

  const minRR = ctx.minStructuralRR ?? frame.config.minStructuralRR;
  const targets = buildTargets(direction, entry, protectedSl, emaVal, cfg);
  if (
    !hasValidStructuralRR(direction, entry, protectedSl, targets[0].price, minRR)
  ) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_STRUCTURAL_RR" };
  }

  const risk = Math.abs(entry - protectedSl);
  return {
    kind: "SIGNAL",
    id,
    name: "ATR Exhaustion Reversal",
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
    reasons: [direction === "LONG" ? "LOWER_EXHAUSTION_LONG" : "UPPER_EXHAUSTION_SHORT"],
    metadata: { ema: emaVal, extUnits, atr: atrVal },
  };
}

export function createExhaustionExtDescriptor(
  patch?: ExhaustionExtConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "EXHAUSTION_EXT",
    name: "ATR Exhaustion Reversal",
    category: "INTRADAY",
    group: "REVERSAL",
    timeframes: ["3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateExhaustionExt(ctx, patch),
  };
}
