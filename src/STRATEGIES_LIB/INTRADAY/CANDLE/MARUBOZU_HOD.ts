// src/STRATEGIES_LIB/INTRADAY/CANDLE/MARUBOZU_HOD.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/CANDLE/MARUBOZU_HOD.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Marubozu (`marubozuBull` / `marubozuBear` from
 *   `../../CORE`) breakout/breakdown signals through 1-bar shifted
 *   `sessionExtremes` HOD/LOD with ATR gating, IST EOD cutoff, and
 *   structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `MarubozuHodConfigPatch`
 *
 * EXPORTS:
 *   - Types: MarubozuHodConfig, MarubozuHodConfigPatch
 *   - Constants: DEFAULT_MARUBOZU_HOD_CONFIG
 *   - Functions: evaluateMarubozuHod, createMarubozuHodDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`marubozuBull`, `marubozuBear`, `sessionExtremes`,
 *     `shiftArr`, `atr`, `sliceFeatureFrame`, `toIstMinuteOfDay`,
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
  marubozuBear,
  marubozuBull,
  sessionExtremes,
  shiftArr,
  sliceFeatureFrame,
} from "../../CORE";

export interface MarubozuHodConfig {
  readonly minRangeAtr: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface MarubozuHodConfigPatch {
  readonly minRangeAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_MARUBOZU_HOD_CONFIG: MarubozuHodConfig = Object.freeze({
  minRangeAtr: 0.75,
  slAtrBuffer: 0.25,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: MarubozuHodConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateMarubozuHod(
  ctx: StrategyContext,
  patch?: MarubozuHodConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "MARUBOZU_HOD";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len < 15) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: MarubozuHodConfig = { ...DEFAULT_MARUBOZU_HOD_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const extremes = sessionExtremes(sliced);
  const sameDayPrev =
    barIndex > 0 && frame.istDayKeys[barIndex - 1] === frame.istDayKeys[barIndex];
  if (!sameDayPrev) {
    return { kind: "NONE", id, asOfMs, reason: "FIRST_BAR_OF_SESSION" };
  }
  const priorHod = shiftArr(extremes.hod, 1)[barIndex];
  const priorLod = shiftArr(extremes.lod, 1)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  if (
    !Number.isFinite(priorHod) ||
    !Number.isFinite(priorLod) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "EXTREMES_ATR_UNAVAILABLE" };
  }

  const bullFlags = marubozuBull(sliced);
  const bearFlags = marubozuBear(sliced);
  const close = sliced.close[barIndex];
  const low = sliced.low[barIndex];
  const high = sliced.high[barIndex];
  const barRange = high - low;

  if (barRange < atrVal * cfg.minRangeAtr) {
    return { kind: "NONE", id, asOfMs, reason: "MARUBOZU_RANGE_SMALL" };
  }

  const isLong = bullFlags[barIndex] === 1 && close > priorHod;
  const isShort = bearFlags[barIndex] === 1 && close < priorLod;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_MARUBOZU_EXTREME_BREAK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? low - atrVal * cfg.slAtrBuffer
      : high + atrVal * cfg.slAtrBuffer;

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
    name: "Marubozu HOD / LOD Breakout",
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
    confidence: 0.8,
    reasons: [direction === "LONG" ? "BULL_MARUBOZU_HOD" : "BEAR_MARUBOZU_LOD"],
    metadata: { priorHod, priorLod, atr: atrVal },
  };
}

export function createMarubozuHodDescriptor(
  patch?: MarubozuHodConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "MARUBOZU_HOD",
    name: "Marubozu HOD / LOD Breakout",
    category: "INTRADAY",
    group: "CANDLE",
    timeframes: ["3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateMarubozuHod(ctx, patch),
  };
}
