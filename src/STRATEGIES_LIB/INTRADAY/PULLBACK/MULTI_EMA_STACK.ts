// src/STRATEGIES_LIB/INTRADAY/PULLBACK/MULTI_EMA_STACK.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/PULLBACK/MULTI_EMA_STACK.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric triple-EMA stack (`ema(9)`, `ema(20)`, `ema(50)`)
 *   pullback-and-reclaim continuation signals with rising/falling EMA20 slope,
 *   EMA50 invalidation guard, and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `MultiEmaStackConfigPatch`
 *
 * EXPORTS:
 *   - Types: MultiEmaStackConfig, MultiEmaStackConfigPatch
 *   - Constants: DEFAULT_MULTI_EMA_STACK_CONFIG
 *   - Functions: evaluateMultiEmaStack, createMultiEmaStackDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`ema`, `atr`, `sliceFeatureFrame`,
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
  sliceFeatureFrame,
} from "../../CORE";

export interface MultiEmaStackConfig {
  readonly fastPeriod: number;
  readonly midPeriod: number;
  readonly slowPeriod: number;
  readonly tolAtr: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface MultiEmaStackConfigPatch {
  readonly fastPeriod?: number;
  readonly midPeriod?: number;
  readonly slowPeriod?: number;
  readonly tolAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_MULTI_EMA_STACK_CONFIG: MultiEmaStackConfig =
  Object.freeze({
    fastPeriod: 9,
    midPeriod: 20,
    slowPeriod: 50,
    tolAtr: 0.25,
    slAtrBuffer: 0.2,
    t1R: 1.5,
    t2R: 2.25,
    t3R: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: MultiEmaStackConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateMultiEmaStack(
  ctx: StrategyContext,
  patch?: MultiEmaStackConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "MULTI_EMA_STACK";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  const cfg: MultiEmaStackConfig = {
    ...DEFAULT_MULTI_EMA_STACK_CONFIG,
    ...patch,
  };
  const minBars = Math.max(cfg.slowPeriod, cfg.midPeriod, cfg.fastPeriod, 14) + 1;
  if (len < minBars) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const ema9Series = ema(sliced.close, cfg.fastPeriod);
  const ema20Series = ema(sliced.close, cfg.midPeriod);
  const ema50Series = ema(sliced.close, cfg.slowPeriod);
  const atrVal = atr(sliced, 14)[barIndex];

  const e9 = ema9Series[barIndex];
  const e20 = ema20Series[barIndex];
  const e50 = ema50Series[barIndex];
  const e20Prev = barIndex > 0 ? ema20Series[barIndex - 1] : e20;

  if (
    !Number.isFinite(e9) ||
    !Number.isFinite(e20) ||
    !Number.isFinite(e20Prev) ||
    !Number.isFinite(e50) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "EMA_STACK_UNAVAILABLE" };
  }

  const tol = atrVal * cfg.tolAtr;
  const open = sliced.open[barIndex];
  const close = sliced.close[barIndex];
  const low = sliced.low[barIndex];
  const high = sliced.high[barIndex];

  const isLong =
    e9 > e20 &&
    e20 > e50 &&
    e20 >= e20Prev &&
    low <= e9 + tol &&
    low >= e20 - tol &&
    close > e50 &&
    close > e9 &&
    close > open;

  const isShort =
    e9 < e20 &&
    e20 < e50 &&
    e20 <= e20Prev &&
    high >= e9 - tol &&
    high <= e20 + tol &&
    close < e50 &&
    close < e9 &&
    close < open;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_EMA_STACK_PULLBACK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.max(e50 - atrVal * cfg.slAtrBuffer, Math.min(low, e20) - atrVal * cfg.slAtrBuffer)
      : Math.min(e50 + atrVal * cfg.slAtrBuffer, Math.max(high, e20) + atrVal * cfg.slAtrBuffer);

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
    name: "Multi-EMA Stack Pullback",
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
    reasons: [direction === "LONG" ? "EMA_STACK_BULL_PULLBACK" : "EMA_STACK_BEAR_PULLBACK"],
    metadata: { ema9: e9, ema20: e20, ema50: e50 },
  };
}

export function createMultiEmaStackDescriptor(
  patch?: MultiEmaStackConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "MULTI_EMA_STACK",
    name: "Multi-EMA Stack Pullback",
    category: "INTRADAY",
    group: "PULLBACK",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateMultiEmaStack(ctx, patch),
  };
}
