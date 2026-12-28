// src/STRATEGIES_LIB/INTRADAY/MOMENTUM/MACD_CROSS.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/MACD_CROSS.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric MACD signal-line crossovers (`crossUp`/`crossDown`)
 *   with histogram momentum expansion and `ema(50)` / `sessionVwap` trend
 *   alignment strictly causally up to `ctx.evalIndex`.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `MacdCrossConfigPatch`
 *
 * EXPORTS:
 *   - Types: MacdCrossConfig, MacdCrossConfigPatch
 *   - Constants: DEFAULT_MACD_CROSS_CONFIG
 *   - Functions: evaluateMacdCross, createMacdCrossDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`macd`, `crossUp`, `crossDown`, `ema`,
 *     `sessionVwap`, `atr`, `sliceFeatureFrame`, `toIstMinuteOfDay`,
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
  crossDown,
  crossUp,
  ema,
  hasValidStructuralRR,
  macd,
  sessionVwap,
  sliceFeatureFrame,
} from "../../CORE";

export interface MacdCrossConfig {
  readonly fastPeriod: number;
  readonly slowPeriod: number;
  readonly signalPeriod: number;
  readonly trendEmaPeriod: number;
  readonly slAtrMult: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface MacdCrossConfigPatch {
  readonly fastPeriod?: number;
  readonly slowPeriod?: number;
  readonly signalPeriod?: number;
  readonly trendEmaPeriod?: number;
  readonly slAtrMult?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_MACD_CROSS_CONFIG: MacdCrossConfig = Object.freeze({
  fastPeriod: 12,
  slowPeriod: 26,
  signalPeriod: 9,
  trendEmaPeriod: 50,
  slAtrMult: 1.1,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: MacdCrossConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateMacdCross(
  ctx: StrategyContext,
  patch?: MacdCrossConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "MACD_CROSS";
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

  const cfg: MacdCrossConfig = { ...DEFAULT_MACD_CROSS_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const m = macd(sliced.close, cfg.fastPeriod, cfg.slowPeriod, cfg.signalPeriod);
  const ema50 = ema(sliced.close, cfg.trendEmaPeriod)[barIndex];
  const vwapVal = sessionVwap(sliced)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  const histCurr = m.histogram[barIndex];
  const histPrev = barIndex > 0 ? m.histogram[barIndex - 1] : histCurr;
  if (
    !Number.isFinite(histCurr) ||
    !Number.isFinite(ema50) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "MACD_UNAVAILABLE" };
  }

  const upCross = crossUp(m.macdLine, m.signalLine)[barIndex] === 1;
  const dnCross = crossDown(m.macdLine, m.signalLine)[barIndex] === 1;
  const close = sliced.close[barIndex];
  const vwapOkLong = !Number.isFinite(vwapVal) || close >= vwapVal;
  const vwapOkShort = !Number.isFinite(vwapVal) || close <= vwapVal;

  const isLong = upCross && histCurr > histPrev && close > ema50 && vwapOkLong;
  const isShort = dnCross && histCurr < histPrev && close < ema50 && vwapOkShort;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_MACD_CROSS" };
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
    name: "MACD Signal Cross",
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
    reasons: [direction === "LONG" ? "MACD_BULL_CROSS" : "MACD_BEAR_CROSS"],
    metadata: { macd: m.macdLine[barIndex], signal: m.signalLine[barIndex], hist: histCurr },
  };
}

export function createMacdCrossDescriptor(
  patch?: MacdCrossConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "MACD_CROSS",
    name: "MACD Signal Cross",
    category: "INTRADAY",
    group: "MOMENTUM",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateMacdCross(ctx, patch),
  };
}
