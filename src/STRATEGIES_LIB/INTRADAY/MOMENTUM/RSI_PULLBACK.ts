// src/STRATEGIES_LIB/INTRADAY/MOMENTUM/RSI_PULLBACK.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/RSI_PULLBACK.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric RSI(14) pullback-and-reclaim continuation signals
 *   inside established `ema(20)`/`ema(50)` trends strictly causally up to
 *   `ctx.evalIndex`, with ATR structural stops and R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `RsiPullbackConfigPatch`
 *
 * EXPORTS:
 *   - Types: RsiPullbackConfig, RsiPullbackConfigPatch
 *   - Constants: DEFAULT_RSI_PULLBACK_CONFIG
 *   - Functions: evaluateRsiPullback, createRsiPullbackDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`rsi`, `ema`, `atr`, `sliceFeatureFrame`,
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
  rsi,
  sliceFeatureFrame,
} from "../../CORE";

export interface RsiPullbackConfig {
  readonly rsiPeriod: number;
  readonly fastEmaPeriod: number;
  readonly slowEmaPeriod: number;
  readonly longDipMax: number;
  readonly shortPopMin: number;
  readonly slAtrMult: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface RsiPullbackConfigPatch {
  readonly rsiPeriod?: number;
  readonly fastEmaPeriod?: number;
  readonly slowEmaPeriod?: number;
  readonly longDipMax?: number;
  readonly shortPopMin?: number;
  readonly slAtrMult?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_RSI_PULLBACK_CONFIG: RsiPullbackConfig = Object.freeze({
  rsiPeriod: 14,
  fastEmaPeriod: 20,
  slowEmaPeriod: 50,
  longDipMax: 45,
  shortPopMin: 55,
  slAtrMult: 1.0,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: RsiPullbackConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateRsiPullback(
  ctx: StrategyContext,
  patch?: RsiPullbackConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "RSI_PULLBACK";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len < 51) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: RsiPullbackConfig = { ...DEFAULT_RSI_PULLBACK_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const rsiSeries = rsi(sliced.close, cfg.rsiPeriod);
  const ema20 = ema(sliced.close, cfg.fastEmaPeriod)[barIndex];
  const ema50 = ema(sliced.close, cfg.slowEmaPeriod)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  const rsiCurr = rsiSeries[barIndex];
  const rsiPrev = barIndex > 0 ? rsiSeries[barIndex - 1] : rsiCurr;
  if (
    !Number.isFinite(rsiCurr) ||
    !Number.isFinite(rsiPrev) ||
    !Number.isFinite(ema20) ||
    !Number.isFinite(ema50) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "RSI_EMA_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const isLong =
    ema20 > ema50 &&
    close > ema20 &&
    rsiPrev <= cfg.longDipMax &&
    rsiCurr > rsiPrev;
  const isShort =
    ema20 < ema50 &&
    close < ema20 &&
    rsiPrev >= cfg.shortPopMin &&
    rsiCurr < rsiPrev;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_RSI_PULLBACK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(sliced.low[barIndex], entry - atrVal * cfg.slAtrMult)
      : Math.max(sliced.high[barIndex], entry + atrVal * cfg.slAtrMult);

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
    name: "RSI Pullback Reclaim",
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
    reasons: [direction === "LONG" ? "RSI_LONG_CURL" : "RSI_SHORT_CURL"],
    metadata: { rsi: rsiCurr, rsiPrev, ema20, ema50 },
  };
}

export function createRsiPullbackDescriptor(
  patch?: RsiPullbackConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "RSI_PULLBACK",
    name: "RSI Pullback Reclaim",
    category: "INTRADAY",
    group: "MOMENTUM",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateRsiPullback(ctx, patch),
  };
}
