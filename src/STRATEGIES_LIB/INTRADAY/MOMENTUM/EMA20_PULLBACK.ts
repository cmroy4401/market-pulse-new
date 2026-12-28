// src/STRATEGIES_LIB/INTRADAY/MOMENTUM/EMA20_PULLBACK.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/EMA20_PULLBACK.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric trend-continuation pullbacks into `ema(20)` aligned
 *   with `ema(50)` trend bias and rejection closes, anchoring stops to
 *   `swingPoints` / ATR strictly causally up to `ctx.evalIndex`.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `Ema20PullbackConfigPatch`
 *
 * EXPORTS:
 *   - Types: Ema20PullbackConfig, Ema20PullbackConfigPatch
 *   - Constants: DEFAULT_EMA20_PULLBACK_CONFIG
 *   - Functions: evaluateEma20Pullback, createEma20PullbackDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`ema`, `atr`, `swingPoints`, `sliceFeatureFrame`,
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
  IST_SESSION_CONSTANTS,
  sliceFeatureFrame,
  swingPoints,
  toIstMinuteOfDay,
} from "../../CORE";

export interface Ema20PullbackConfig {
  readonly fastEmaPeriod: number;
  readonly trendEmaPeriod: number;
  readonly zoneAtrBand: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface Ema20PullbackConfigPatch {
  readonly fastEmaPeriod?: number;
  readonly trendEmaPeriod?: number;
  readonly zoneAtrBand?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_EMA20_PULLBACK_CONFIG: Ema20PullbackConfig = Object.freeze({
  fastEmaPeriod: 20,
  trendEmaPeriod: 50,
  zoneAtrBand: 0.45,
  slAtrBuffer: 0.25,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: Ema20PullbackConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rMultiple: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rMultiple: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rMultiple: cfg.t3R },
  ];
}

export function evaluateEma20Pullback(
  ctx: StrategyContext,
  patch?: Ema20PullbackConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "EMA20_PULLBACK";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len < 51) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (toIstMinuteOfDay(asOfMs) > IST_SESSION_CONSTANTS.EOD_SQUARE_OFF_MIN) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: Ema20PullbackConfig = { ...DEFAULT_EMA20_PULLBACK_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const ema20 = ema(sliced.close, cfg.fastEmaPeriod)[barIndex];
  const ema50 = ema(sliced.close, cfg.trendEmaPeriod)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];
  const swings = swingPoints(sliced, 3, 3);

  if (
    !Number.isFinite(ema20) ||
    !Number.isFinite(ema50) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "EMA_ATR_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const open = sliced.open[barIndex];
  const low = sliced.low[barIndex];
  const high = sliced.high[barIndex];
  const band = atrVal * cfg.zoneAtrBand;

  const isLong =
    ema20 > ema50 && close > ema20 && close > open && low <= ema20 + band;
  const isShort =
    ema20 < ema50 && close < ema20 && close < open && high >= ema20 - band;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_EMA20_PULLBACK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const swingLow = Number.isFinite(swings.swingLow[barIndex])
    ? swings.swingLow[barIndex]
    : low;
  const swingHigh = Number.isFinite(swings.swingHigh[barIndex])
    ? swings.swingHigh[barIndex]
    : high;
  const protectedSl =
    direction === "LONG"
      ? Math.min(low, swingLow) - atrVal * cfg.slAtrBuffer
      : Math.max(high, swingHigh) + atrVal * cfg.slAtrBuffer;

  const minRR = ctx.minStructuralRR ?? 1.5;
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
    name: "EMA20 Trend Pullback",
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
    reasons: [direction === "LONG" ? "EMA20_LONG_PULLBACK" : "EMA20_SHORT_PULLBACK"],
    metadata: { ema20, ema50, atr: atrVal },
  };
}

export function createEma20PullbackDescriptor(
  patch?: Ema20PullbackConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "EMA20_PULLBACK",
    name: "EMA20 Trend Pullback",
    category: "INTRADAY",
    group: "MOMENTUM",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateEma20Pullback(ctx, patch),
  };
}
