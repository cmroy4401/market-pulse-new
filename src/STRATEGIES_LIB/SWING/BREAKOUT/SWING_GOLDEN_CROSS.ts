// src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_GOLDEN_CROSS.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_GOLDEN_CROSS.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Golden Cross (`sma(50)` crossing above `sma(200)`)
 *   and Death Cross (`sma(50)` crossing below `sma(200)`) swing signals via
 *   `crossUp` / `crossDown` requiring `len >= 205`, strictly causal with R:R.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingGoldenCrossConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingGoldenCrossConfig, SwingGoldenCrossConfigPatch
 *   - Constants: DEFAULT_SWING_GOLDEN_CROSS_CONFIG
 *   - Functions: evaluateSwingGoldenCross, createSwingGoldenCrossDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`sma`, `crossUp`, `crossDown`, `atr`,
 *     `sliceFeatureFrame`, `hasValidStructuralRR`)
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
  hasValidStructuralRR,
  sliceFeatureFrame,
  sma,
} from "../../CORE";

export interface SwingGoldenCrossConfig {
  readonly fastPeriod: number;
  readonly slowPeriod: number;
  readonly slAtrMult: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingGoldenCrossConfigPatch {
  readonly fastPeriod?: number;
  readonly slowPeriod?: number;
  readonly slAtrMult?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_GOLDEN_CROSS_CONFIG: SwingGoldenCrossConfig =
  Object.freeze({
    fastPeriod: 50,
    slowPeriod: 200,
    slAtrMult: 1.5,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingGoldenCrossConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingGoldenCross(
  ctx: StrategyContext,
  patch?: SwingGoldenCrossConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_GOLDEN_CROSS";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const len = frame.length;
  if (len < 205) {
    return { kind: "NONE", id, asOfMs: len > 0 ? frame.timestampsMs[len - 1] : 0, reason: "INSUFFICIENT_BARS" };
  }

  const barIndex = Math.trunc(ctx.evalIndex);
  if (barIndex < 0 || barIndex >= len) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const cfg: SwingGoldenCrossConfig = {
    ...DEFAULT_SWING_GOLDEN_CROSS_CONFIG,
    ...patch,
  };
  if (cfg.fastPeriod >= cfg.slowPeriod) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_CONFIG" };
  }
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const sma50 = sma(sliced.close, cfg.fastPeriod);
  const sma200 = sma(sliced.close, cfg.slowPeriod);
  const atrVal = atr(sliced, 14)[barIndex];

  if (
    !Number.isFinite(sma50[barIndex]) ||
    !Number.isFinite(sma200[barIndex]) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "SMA_UNAVAILABLE" };
  }

  const isLong = crossUp(sma50, sma200)[barIndex] === 1;
  const isShort = crossDown(sma50, sma200)[barIndex] === 1;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_GOLDEN_DEATH_CROSS" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = sliced.close[barIndex];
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
    name: "Golden / Death Cross",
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
    reasons: [isLong ? "GOLDEN_CROSS_50_200" : "DEATH_CROSS_50_200"],
    metadata: { sma50: sma50[barIndex], sma200: sma200[barIndex] },
  };
}

export function createSwingGoldenCrossDescriptor(
  patch?: SwingGoldenCrossConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_GOLDEN_CROSS",
    name: "Golden / Death Cross",
    category: "SWING",
    group: "BREAKOUT",
    timeframes: ["1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingGoldenCross(ctx, patch),
  };
}
