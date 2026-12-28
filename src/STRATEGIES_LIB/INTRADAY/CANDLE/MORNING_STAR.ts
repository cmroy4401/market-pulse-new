// src/STRATEGIES_LIB/INTRADAY/CANDLE/MORNING_STAR.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/CANDLE/MORNING_STAR.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric 3-bar Morning Star (`LONG`) and Evening Star (`SHORT`)
 *   reversal signals (`morningStar` / `eveningStar` from `../../CORE`) at
 *   intraday structural support/resistance (`prevDayLevels` / `bollingerBands`
 *   outer bands + `rsi` context) with structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `MorningStarConfigPatch`
 *
 * EXPORTS:
 *   - Types: MorningStarConfig, MorningStarConfigPatch
 *   - Constants: DEFAULT_MORNING_STAR_CONFIG
 *   - Functions: evaluateMorningStar, createMorningStarDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`morningStar`, `eveningStar`, `prevDayLevels`,
 *     `bollingerBands`, `rsi`, `atr`, `sliceFeatureFrame`, `toIstMinuteOfDay`,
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
  bollingerBands,
  eveningStar,
  hasValidStructuralRR,
  morningStar,
  prevDayLevels,
  rsi,
  sliceFeatureFrame,
} from "../../CORE";

export interface MorningStarConfig {
  readonly bandAtrTolerance: number;
  readonly maxLongRsi: number;
  readonly minShortRsi: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface MorningStarConfigPatch {
  readonly bandAtrTolerance?: number;
  readonly maxLongRsi?: number;
  readonly minShortRsi?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_MORNING_STAR_CONFIG: MorningStarConfig = Object.freeze({
  bandAtrTolerance: 0.5,
  maxLongRsi: 45,
  minShortRsi: 55,
  slAtrBuffer: 0.25,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: MorningStarConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateMorningStar(
  ctx: StrategyContext,
  patch?: MorningStarConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "MORNING_STAR";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len < 21) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: MorningStarConfig = { ...DEFAULT_MORNING_STAR_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const atrVal = atr(sliced, 14)[barIndex];
  const rsiVal = rsi(sliced.close, 14)[barIndex];
  const bb = bollingerBands(sliced.close, 20, 2);
  const prev = prevDayLevels(sliced);

  if (!Number.isFinite(atrVal) || atrVal <= 0 || !Number.isFinite(rsiVal)) {
    return { kind: "NONE", id, asOfMs, reason: "STAR_INDICATORS_UNAVAILABLE" };
  }

  const tol = atrVal * cfg.bandAtrTolerance;
  const low = sliced.low[barIndex];
  const high = sliced.high[barIndex];
  const nearSupport =
    (Number.isFinite(prev.pdl[barIndex]) && Math.abs(low - prev.pdl[barIndex]) <= tol) ||
    (Number.isFinite(bb.lower[barIndex]) && low <= bb.lower[barIndex] + tol);
  const nearResistance =
    (Number.isFinite(prev.pdh[barIndex]) && Math.abs(high - prev.pdh[barIndex]) <= tol) ||
    (Number.isFinite(bb.upper[barIndex]) && high >= bb.upper[barIndex] - tol);

  const morningFlags = morningStar(sliced);
  const eveningFlags = eveningStar(sliced);

  const isLong =
    morningFlags[barIndex] === 1 && nearSupport && rsiVal <= cfg.maxLongRsi;
  const isShort =
    eveningFlags[barIndex] === 1 && nearResistance && rsiVal >= cfg.minShortRsi;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_STAR_REVERSAL" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = sliced.close[barIndex];
  const windowLow = Math.min(
    low,
    barIndex > 0 ? sliced.low[barIndex - 1] : low,
    barIndex > 1 ? sliced.low[barIndex - 2] : low
  );
  const windowHigh = Math.max(
    high,
    barIndex > 0 ? sliced.high[barIndex - 1] : high,
    barIndex > 1 ? sliced.high[barIndex - 2] : high
  );
  const protectedSl =
    direction === "LONG"
      ? windowLow - atrVal * cfg.slAtrBuffer
      : windowHigh + atrVal * cfg.slAtrBuffer;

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
    name: "Morning / Evening Star",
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
    reasons: [direction === "LONG" ? "MORNING_STAR_SUPPORT" : "EVENING_STAR_RESISTANCE"],
    metadata: { rsi: rsiVal, atr: atrVal },
  };
}

export function createMorningStarDescriptor(
  patch?: MorningStarConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "MORNING_STAR",
    name: "Morning / Evening Star",
    category: "INTRADAY",
    group: "CANDLE",
    timeframes: ["3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateMorningStar(ctx, patch),
  };
}
