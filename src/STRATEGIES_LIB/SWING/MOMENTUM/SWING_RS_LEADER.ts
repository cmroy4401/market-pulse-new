// src/STRATEGIES_LIB/SWING/MOMENTUM/SWING_RS_LEADER.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/MOMENTUM/SWING_RS_LEADER.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Relative Strength leader/laggard swing signals vs
 *   `ctx.benchmarkFrame` (aligned causally by timestamp) using real `roc`
 *   spread. Fails closed with `BENCHMARK_UNAVAILABLE` when missing.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `benchmarkFrame`, `minStructuralRR`)
 *   - Optional `SwingRsLeaderConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingRsLeaderConfig, SwingRsLeaderConfigPatch
 *   - Constants: DEFAULT_SWING_RS_LEADER_CONFIG
 *   - Functions: evaluateSwingRsLeader, createSwingRsLeaderDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`roc`, `ema`, `atr`, `sliceFeatureFrame`,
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
import {
  atr,
  ema,
  hasValidStructuralRR,
  roc,
  sliceFeatureFrame,
} from "../../CORE";

export interface SwingRsLeaderConfig {
  readonly rocPeriod: number;
  readonly minRsSpread: number;
  readonly emaPeriod: number;
  readonly slAtrMult: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingRsLeaderConfigPatch {
  readonly rocPeriod?: number;
  readonly minRsSpread?: number;
  readonly emaPeriod?: number;
  readonly slAtrMult?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_RS_LEADER_CONFIG: SwingRsLeaderConfig =
  Object.freeze({
    rocPeriod: 20,
    minRsSpread: 3.0,
    emaPeriod: 20,
    slAtrMult: 1.2,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function findCausalBenchmarkIndex(bench: FeatureFrame, targetMs: number): number {
  let lo = 0;
  let hi = bench.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const ts = bench.timestampsMs[mid];
    if (Number.isFinite(ts) && ts <= targetMs) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  while (
    best >= 0 &&
    (!Number.isFinite(bench.timestampsMs[best]) ||
      bench.timestampsMs[best] > targetMs ||
      bench.validMask[best] !== 1)
  ) {
    best -= 1;
  }
  return best;
}

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingRsLeaderConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingRsLeader(
  ctx: StrategyContext,
  patch?: SwingRsLeaderConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_RS_LEADER";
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

  const barIndex = Math.trunc(ctx.evalIndex);
  if (barIndex < 0 || barIndex >= len) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const bench = ctx.benchmarkFrame;
  if (!bench || bench.length === 0 || bench.timeframe !== frame.timeframe) {
    return { kind: "NONE", id, asOfMs, reason: "BENCHMARK_UNAVAILABLE" };
  }
  const benchIdx = findCausalBenchmarkIndex(bench, asOfMs);
  if (benchIdx < 0 || bench.validMask[benchIdx] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "BENCHMARK_UNAVAILABLE" };
  }

  const cfg: SwingRsLeaderConfig = {
    ...DEFAULT_SWING_RS_LEADER_CONFIG,
    ...patch,
  };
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
  const isLong = spread >= cfg.minRsSpread && close > emaVal;
  const isShort = spread <= -cfg.minRsSpread && close < emaVal;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_RS_LEADER_EDGE" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(sliced.low[barIndex], entry - atrVal * cfg.slAtrMult)
      : Math.max(sliced.high[barIndex], entry + atrVal * cfg.slAtrMult);

  const risk = Math.abs(entry - protectedSl);
  if (risk <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_RISK" };
  }

  const minRR = Math.max(1.5, ctx.minStructuralRR ?? frame.config.minStructuralRR);
  const targets = buildTargets(direction, entry, protectedSl, cfg);
  if (!hasValidStructuralRR(direction, entry, protectedSl, targets[0].price, minRR)) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_STRUCTURAL_RR" };
  }

  return {
    kind: "SIGNAL",
    id,
    name: "Swing RS Leader",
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
    confidence: 0.79,
    reasons: [isLong ? "RS_LEADER_LONG" : "RS_LAGGARD_SHORT"],
    metadata: { stockRoc, benchRoc, spread },
  };
}

export function createSwingRsLeaderDescriptor(
  patch?: SwingRsLeaderConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_RS_LEADER",
    name: "Swing RS Leader",
    category: "SWING",
    group: "MOMENTUM",
    timeframes: ["1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingRsLeader(ctx, patch),
  };
}
