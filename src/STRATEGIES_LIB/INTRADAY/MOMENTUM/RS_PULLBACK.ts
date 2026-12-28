// src/STRATEGIES_LIB/INTRADAY/MOMENTUM/RS_PULLBACK.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/RS_PULLBACK.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates Relative Strength pullback/reclaim signals vs `ctx.benchmarkFrame`
 *   (aligned causally by timestamp) using real `roc` spread. Fails closed with
 *   `reason: "BENCHMARK_UNAVAILABLE"` when no benchmark frame is present.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `benchmarkFrame`, `minStructuralRR`)
 *   - Optional `RsPullbackConfigPatch`
 *
 * EXPORTS:
 *   - Types: RsPullbackConfig, RsPullbackConfigPatch
 *   - Constants: DEFAULT_RS_PULLBACK_CONFIG
 *   - Functions: evaluateRsPullback, createRsPullbackDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`roc`, `ema`, `atr`, `sliceFeatureFrame`,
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
  roc,
  sliceFeatureFrame,
} from "../../CORE";

export interface RsPullbackConfig {
  readonly rocPeriod: number;
  readonly minRsSpread: number;
  readonly emaPeriod: number;
  readonly slAtrMult: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface RsPullbackConfigPatch {
  readonly rocPeriod?: number;
  readonly minRsSpread?: number;
  readonly emaPeriod?: number;
  readonly slAtrMult?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_RS_PULLBACK_CONFIG: RsPullbackConfig = Object.freeze({
  rocPeriod: 10,
  minRsSpread: 0.35,
  emaPeriod: 20,
  slAtrMult: 1.0,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: RsPullbackConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

function findCausalBenchmarkIndex(bench: FeatureFrame, targetMs: number): number {
  let best = -1;
  for (let i = 0; i < bench.length; i += 1) {
    const ts = bench.timestampsMs[i];
    if (!Number.isFinite(ts) || bench.validMask[i] !== 1) continue;
    if (ts <= targetMs) best = i;
    else break;
  }
  return best;
}

export function evaluateRsPullback(
  ctx: StrategyContext,
  patch?: RsPullbackConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "RS_PULLBACK";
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

  const bench = ctx.benchmarkFrame;
  if (!bench || bench.length === 0 || bench.timeframe !== frame.timeframe) {
    return { kind: "NONE", id, asOfMs, reason: "BENCHMARK_UNAVAILABLE" };
  }

  const benchIdx = findCausalBenchmarkIndex(bench, asOfMs);
  if (
    benchIdx < 0 ||
    bench.validMask[benchIdx] !== 1 ||
    frame.istDayKeys[barIndex] <= 0 ||
    bench.istDayKeys[benchIdx] !== frame.istDayKeys[barIndex]
  ) {
    return { kind: "NONE", id, asOfMs, reason: "BENCHMARK_UNAVAILABLE" };
  }

  const cfg: RsPullbackConfig = { ...DEFAULT_RS_PULLBACK_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const benchSliced = sliceFeatureFrame(bench, 0, benchIdx + 1);

  const stockRoc = roc(sliced.close, cfg.rocPeriod)[barIndex];
  const benchRoc = roc(benchSliced.close, cfg.rocPeriod)[benchIdx];
  const emaVal = ema(sliced.close, cfg.emaPeriod)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  if (
    !Number.isFinite(stockRoc) ||
    !Number.isFinite(benchRoc) ||
    !Number.isFinite(emaVal) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "RS_METRICS_UNAVAILABLE" };
  }

  const spread = stockRoc - benchRoc;
  const close = sliced.close[barIndex];
  const open = sliced.open[barIndex];

  const isLong = spread >= cfg.minRsSpread && close > emaVal && close > open;
  const isShort = spread <= -cfg.minRsSpread && close < emaVal && close < open;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_RS_PULLBACK_EDGE" };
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
    name: "Relative Strength Pullback",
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
    reasons: [direction === "LONG" ? "RS_OUTPERFORM_LONG" : "RS_UNDERPERFORM_SHORT"],
    metadata: { stockRoc, benchRoc, spread },
  };
}

export function createRsPullbackDescriptor(
  patch?: RsPullbackConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "RS_PULLBACK",
    name: "Relative Strength Pullback",
    category: "INTRADAY",
    group: "MOMENTUM",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateRsPullback(ctx, patch),
  };
}
