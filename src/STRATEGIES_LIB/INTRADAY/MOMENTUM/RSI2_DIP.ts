// src/STRATEGIES_LIB/INTRADAY/MOMENTUM/RSI2_DIP.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/RSI2_DIP.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Connors-style RSI(2) extreme dip/pop mean-reversion
 *   signals inside an `ema` trend filter strictly causally up to `ctx.evalIndex`,
 *   with ATR structural stops and R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `Rsi2DipConfigPatch`
 *
 * EXPORTS:
 *   - Types: Rsi2DipConfig, Rsi2DipConfigPatch
 *   - Constants: DEFAULT_RSI2_DIP_CONFIG
 *   - Functions: evaluateRsi2Dip, createRsi2DipDescriptor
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

export interface Rsi2DipConfig {
  readonly rsiPeriod: number;
  readonly trendEmaPeriod: number;
  readonly oversoldThreshold: number;
  readonly overboughtThreshold: number;
  readonly slAtrMult: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface Rsi2DipConfigPatch {
  readonly rsiPeriod?: number;
  readonly trendEmaPeriod?: number;
  readonly oversoldThreshold?: number;
  readonly overboughtThreshold?: number;
  readonly slAtrMult?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_RSI2_DIP_CONFIG: Rsi2DipConfig = Object.freeze({
  rsiPeriod: 2,
  trendEmaPeriod: 20,
  oversoldThreshold: 12,
  overboughtThreshold: 88,
  slAtrMult: 0.9,
  t1R: 1.5,
  t2R: 2.0,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: Rsi2DipConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateRsi2Dip(
  ctx: StrategyContext,
  patch?: Rsi2DipConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "RSI2_DIP";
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

  const cfg: Rsi2DipConfig = { ...DEFAULT_RSI2_DIP_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const rsiSeries = rsi(sliced.close, cfg.rsiPeriod);
  const emaVal = ema(sliced.close, cfg.trendEmaPeriod)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  const rsiCurr = rsiSeries[barIndex];
  const rsiPrev = barIndex > 0 ? rsiSeries[barIndex - 1] : rsiCurr;
  if (
    !Number.isFinite(rsiCurr) ||
    !Number.isFinite(rsiPrev) ||
    !Number.isFinite(emaVal) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "RSI2_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const isLong =
    close > emaVal &&
    rsiPrev <= cfg.oversoldThreshold &&
    rsiCurr > rsiPrev;
  const isShort =
    close < emaVal &&
    rsiPrev >= cfg.overboughtThreshold &&
    rsiCurr < rsiPrev;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_RSI2_EXTREME" };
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
    name: "RSI(2) Dip / Pop",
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
    confidence: 0.72,
    reasons: [direction === "LONG" ? "RSI2_OVERSOLD_RECLAIM" : "RSI2_OVERBOUGHT_REJECT"],
    metadata: { rsi2: rsiCurr, ema: emaVal },
  };
}

export function createRsi2DipDescriptor(
  patch?: Rsi2DipConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "RSI2_DIP",
    name: "RSI(2) Dip / Pop",
    category: "INTRADAY",
    group: "MOMENTUM",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateRsi2Dip(ctx, patch),
  };
}
