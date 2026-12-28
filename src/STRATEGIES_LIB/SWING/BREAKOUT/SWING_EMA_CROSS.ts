// src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_EMA_CROSS.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_EMA_CROSS.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric `ema(20)` / `ema(50)` crossover swing signals via
 *   `crossUp` / `crossDown` confirmed by candle direction and
 *   `adx(sliced, 14).adx[barIndex]`, strictly causal with R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingEmaCrossConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingEmaCrossConfig, SwingEmaCrossConfigPatch
 *   - Constants: DEFAULT_SWING_EMA_CROSS_CONFIG
 *   - Functions: evaluateSwingEmaCross, createSwingEmaCrossDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`ema`, `crossUp`, `crossDown`, `adx`, `atr`,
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
  adx,
  atr,
  crossDown,
  crossUp,
  ema,
  hasValidStructuralRR,
  sliceFeatureFrame,
} from "../../CORE";

export interface SwingEmaCrossConfig {
  readonly fastPeriod: number;
  readonly slowPeriod: number;
  readonly minAdx: number;
  readonly slAtrMult: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingEmaCrossConfigPatch {
  readonly fastPeriod?: number;
  readonly slowPeriod?: number;
  readonly minAdx?: number;
  readonly slAtrMult?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_EMA_CROSS_CONFIG: SwingEmaCrossConfig =
  Object.freeze({
    fastPeriod: 20,
    slowPeriod: 50,
    minAdx: 18,
    slAtrMult: 1.15,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingEmaCrossConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingEmaCross(
  ctx: StrategyContext,
  patch?: SwingEmaCrossConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_EMA_CROSS";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const len = frame.length;
  if (len < 52) {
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

  const cfg: SwingEmaCrossConfig = {
    ...DEFAULT_SWING_EMA_CROSS_CONFIG,
    ...patch,
  };
  if (cfg.fastPeriod >= cfg.slowPeriod) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_CONFIG" };
  }
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const fast = ema(sliced.close, cfg.fastPeriod);
  const slow = ema(sliced.close, cfg.slowPeriod);
  const adxVal = adx(sliced, 14).adx[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  if (
    !Number.isFinite(fast[barIndex]) ||
    !Number.isFinite(slow[barIndex]) ||
    !Number.isFinite(adxVal) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "INDICATORS_UNAVAILABLE" };
  }
  if (adxVal < cfg.minAdx) {
    return { kind: "NONE", id, asOfMs, reason: "ADX_BELOW_THRESHOLD" };
  }

  const close = sliced.close[barIndex];
  const open = sliced.open[barIndex];
  const isLong = crossUp(fast, slow)[barIndex] === 1 && close > open;
  const isShort = crossDown(fast, slow)[barIndex] === 1 && close < open;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_EMA_CROSS" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(slow[barIndex], entry - atrVal * cfg.slAtrMult)
      : Math.max(slow[barIndex], entry + atrVal * cfg.slAtrMult);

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
    name: "Swing EMA 20/50 Cross",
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
    confidence: 0.76,
    reasons: [isLong ? `EMA_BULL_CROSS_${cfg.fastPeriod}_${cfg.slowPeriod}` : `EMA_BEAR_CROSS_${cfg.fastPeriod}_${cfg.slowPeriod}`],
    metadata: { fast: fast[barIndex], slow: slow[barIndex], adx: adxVal },
  };
}

export function createSwingEmaCrossDescriptor(
  patch?: SwingEmaCrossConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_EMA_CROSS",
    name: "Swing EMA 20/50 Cross",
    category: "SWING",
    group: "BREAKOUT",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingEmaCross(ctx, patch),
  };
}
