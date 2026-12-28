// src/STRATEGIES_LIB/INTRADAY/MOMENTUM/EMA_CROSS_9_21.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/EMA_CROSS_9_21.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric fast/slow EMA crossover (`ema(9)` vs `ema(21)` via
 *   `crossUp`/`crossDown`) filtered by `adx` and `sessionVwap` alignment to
 *   reject choppy whipsaws strictly causally up to `ctx.evalIndex`.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `EmaCross921ConfigPatch`
 *
 * EXPORTS:
 *   - Types: EmaCross921Config, EmaCross921ConfigPatch
 *   - Constants: DEFAULT_EMA_CROSS_9_21_CONFIG
 *   - Functions: evaluateEmaCross921, createEmaCross921Descriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`ema`, `crossUp`, `crossDown`, `adx`,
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
  adx,
  atr,
  crossDown,
  crossUp,
  ema,
  hasValidStructuralRR,
  sessionVwap,
  sliceFeatureFrame,
} from "../../CORE";

export interface EmaCross921Config {
  readonly fastPeriod: number;
  readonly slowPeriod: number;
  readonly minAdx: number;
  readonly slAtrMult: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface EmaCross921ConfigPatch {
  readonly fastPeriod?: number;
  readonly slowPeriod?: number;
  readonly minAdx?: number;
  readonly slAtrMult?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_EMA_CROSS_9_21_CONFIG: EmaCross921Config = Object.freeze({
  fastPeriod: 9,
  slowPeriod: 21,
  minAdx: 18,
  slAtrMult: 1.0,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: EmaCross921Config
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateEmaCross921(
  ctx: StrategyContext,
  patch?: EmaCross921ConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "EMA_CROSS_9_21";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len < 22) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: EmaCross921Config = { ...DEFAULT_EMA_CROSS_9_21_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const fastSeries = ema(sliced.close, cfg.fastPeriod);
  const slowSeries = ema(sliced.close, cfg.slowPeriod);
  const adxVal = adx(sliced, 14).adx[barIndex];
  const vwapVal = sessionVwap(sliced)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  if (
    !Number.isFinite(fastSeries[barIndex]) ||
    !Number.isFinite(slowSeries[barIndex]) ||
    !Number.isFinite(adxVal) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "EMA_CROSS_UNAVAILABLE" };
  }
  if (adxVal < cfg.minAdx) {
    return { kind: "NONE", id, asOfMs, reason: "CHOPPY_ADX_FILTER" };
  }

  const isUp = crossUp(fastSeries, slowSeries)[barIndex] === 1;
  const isDn = crossDown(fastSeries, slowSeries)[barIndex] === 1;
  const close = sliced.close[barIndex];
  const vwapOkLong = !Number.isFinite(vwapVal) || close >= vwapVal;
  const vwapOkShort = !Number.isFinite(vwapVal) || close <= vwapVal;

  const isLong = isUp && vwapOkLong;
  const isShort = isDn && vwapOkShort;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_EMA_CROSS" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(slowSeries[barIndex], entry - atrVal * cfg.slAtrMult)
      : Math.max(slowSeries[barIndex], entry + atrVal * cfg.slAtrMult);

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
    name: "EMA 9/21 Crossover",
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
    confidence: 0.76,
    reasons: [direction === "LONG" ? "EMA_9_21_BULL_CROSS" : "EMA_9_21_BEAR_CROSS"],
    metadata: { fastEma: fastSeries[barIndex], slowEma: slowSeries[barIndex], adx: adxVal },
  };
}

export function createEmaCross921Descriptor(
  patch?: EmaCross921ConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "EMA_CROSS_9_21",
    name: "EMA 9/21 Crossover",
    category: "INTRADAY",
    group: "MOMENTUM",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateEmaCross921(ctx, patch),
  };
}
