// src/STRATEGIES_LIB/SWING/PULLBACK/SWING_3_DOWN_DAYS.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/PULLBACK/SWING_3_DOWN_DAYS.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric 3-bar counter-trend pullback and reversal signals
 *   (`LONG`: 3 consecutive down bars in `close > sma200` uptrend + bullish
 *   reversal reclaiming prior high; `SHORT`: mirrored 3 consecutive up bars
 *   in downtrend + bearish reversal), strictly causal with R:R gates.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `Swing3DownDaysConfigPatch`
 *
 * EXPORTS:
 *   - Types: Swing3DownDaysConfig, Swing3DownDaysConfigPatch
 *   - Constants: DEFAULT_SWING_3_DOWN_DAYS_CONFIG
 *   - Functions: evaluateSwing3DownDays, createSwing3DownDaysDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`sma`, `atr`, `sliceFeatureFrame`,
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
import { atr, hasValidStructuralRR, sliceFeatureFrame, sma } from "../../CORE";

export interface Swing3DownDaysConfig {
  readonly consecutiveBars: number;
  readonly trendSmaPeriod: number;
  readonly slAtrBuffer: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface Swing3DownDaysConfigPatch {
  readonly consecutiveBars?: number;
  readonly trendSmaPeriod?: number;
  readonly slAtrBuffer?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_3_DOWN_DAYS_CONFIG: Swing3DownDaysConfig =
  Object.freeze({
    consecutiveBars: 3,
    trendSmaPeriod: 200,
    slAtrBuffer: 0.25,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: Swing3DownDaysConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwing3DownDays(
  ctx: StrategyContext,
  patch?: Swing3DownDaysConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_3_DOWN_DAYS";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const cfg: Swing3DownDaysConfig = {
    ...DEFAULT_SWING_3_DOWN_DAYS_CONFIG,
    ...patch,
  };
  const streak = Math.max(2, Math.trunc(cfg.consecutiveBars));
  const len = frame.length;
  if (len < Math.max(201, streak + 2)) {
    return {
      kind: "NONE",
      id,
      asOfMs: len > 0 ? frame.timestampsMs[len - 1] : 0,
      reason: "INSUFFICIENT_BARS",
    };
  }

  const barIndex = Math.trunc(ctx.evalIndex);
  if (barIndex < streak || barIndex >= len) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const sma200 = sma(sliced.close, cfg.trendSmaPeriod)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];
  if (!Number.isFinite(sma200) || !Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "INDICATORS_UNAVAILABLE" };
  }

  let allDown = true;
  let allUp = true;
  let pullLow = Infinity;
  let pullHigh = -Infinity;

  for (let i = barIndex - streak; i < barIndex; i += 1) {
    const c = sliced.close[i];
    const o = sliced.open[i];
    const prevC = i > 0 ? sliced.close[i - 1] : c;
    if (sliced.low[i] < pullLow) pullLow = sliced.low[i];
    if (sliced.high[i] > pullHigh) pullHigh = sliced.high[i];
    if (!(c < o && c < prevC)) allDown = false;
    if (!(c > o && c > prevC)) allUp = false;
  }

  const close = sliced.close[barIndex];
  const open = sliced.open[barIndex];
  const prevHigh = sliced.high[barIndex - 1];
  const prevLow = sliced.low[barIndex - 1];

  const isLong =
    allDown && close > sma200 && close > open && close > prevHigh;
  const isShort =
    allUp && close < sma200 && close < open && close < prevLow;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_3_BAR_PULLBACK_REVERSAL" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(sliced.low[barIndex], pullLow) - atrVal * cfg.slAtrBuffer
      : Math.max(sliced.high[barIndex], pullHigh) + atrVal * cfg.slAtrBuffer;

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
    name: "3-Bar Counter-Trend Pullback",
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
    confidence: 0.75,
    reasons: [isLong ? "3_DOWN_DAYS_RECLAIM" : "3_UP_DAYS_REJECT"],
    metadata: { sma200, pullLow, pullHigh, atr: atrVal },
  };
}

export function createSwing3DownDaysDescriptor(
  patch?: Swing3DownDaysConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_3_DOWN_DAYS",
    name: "3-Bar Counter-Trend Pullback",
    category: "SWING",
    group: "PULLBACK",
    timeframes: ["1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwing3DownDays(ctx, patch),
  };
}
