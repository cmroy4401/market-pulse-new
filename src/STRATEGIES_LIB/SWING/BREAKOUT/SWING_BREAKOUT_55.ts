// src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_BREAKOUT_55.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_BREAKOUT_55.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Turtle 55-bar Donchian (`hh55`) / rolling-low
 *   (`ll55`) breakout and breakdown swing signals filtered by `sma(200)`
 *   trend alignment, strictly causal 1-bar shift, and structural R:R.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingBreakout55ConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingBreakout55Config, SwingBreakout55ConfigPatch
 *   - Constants: DEFAULT_SWING_BREAKOUT_55_CONFIG
 *   - Functions: evaluateSwingBreakout55, createSwingBreakout55Descriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`donchianChannels`, `rollingMinDeque`, `sma`,
 *     `atr`, `shiftArr`, `sliceFeatureFrame`, `hasValidStructuralRR`)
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
  donchianChannels,
  hasValidStructuralRR,
  rollingMinDeque,
  shiftArr,
  sliceFeatureFrame,
  sma,
} from "../../CORE";

export interface SwingBreakout55Config {
  readonly period: number;
  readonly slAtrMult: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingBreakout55ConfigPatch {
  readonly period?: number;
  readonly slAtrMult?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_BREAKOUT_55_CONFIG: SwingBreakout55Config =
  Object.freeze({
    period: 55,
    slAtrMult: 1.3,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingBreakout55Config
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingBreakout55(
  ctx: StrategyContext,
  patch?: SwingBreakout55ConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_BREAKOUT_55";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const len = frame.length;
  if (len < 202) {
    return { kind: "NONE", id, asOfMs: len > 0 ? frame.timestampsMs[len - 1] : 0, reason: "INSUFFICIENT_BARS" };
  }

  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const cfg: SwingBreakout55Config = {
    ...DEFAULT_SWING_BREAKOUT_55_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const dc = donchianChannels(sliced, cfg.period);
  const priorHh55 = shiftArr(dc.hh55, 1)[barIndex];
  const ll55 = shiftArr(rollingMinDeque(sliced.low, cfg.period), 1)[barIndex];
  const sma200 = sma(sliced.close, 200)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  if (
    !Number.isFinite(priorHh55) ||
    !Number.isFinite(ll55) ||
    !Number.isFinite(sma200) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "INDICATORS_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const prevClose = barIndex > 0 ? sliced.close[barIndex - 1] : close;
  const isLong = close > priorHh55 && prevClose <= priorHh55 && close > sma200;
  const isShort = close < ll55 && prevClose >= ll55 && close < sma200;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_TURTLE_55_BREAK" };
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
    name: "Turtle 55-Bar Breakout",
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
    confidence: 0.8,
    reasons: [isLong ? "TURTLE_55_LONG" : "TURTLE_55_SHORT"],
    metadata: { priorHh55, ll55, sma200, atr: atrVal },
  };
}

export function createSwingBreakout55Descriptor(
  patch?: SwingBreakout55ConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_BREAKOUT_55",
    name: "Turtle 55-Bar Breakout",
    category: "SWING",
    group: "BREAKOUT",
    timeframes: ["1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingBreakout55(ctx, patch),
  };
}
