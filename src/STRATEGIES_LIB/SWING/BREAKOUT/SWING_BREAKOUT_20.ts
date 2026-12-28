// src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_BREAKOUT_20.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_BREAKOUT_20.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric 20-bar Donchian Channel (`dch`/`dcl`) breakout and
 *   breakdown swing signals gated by `adx(sliced, 14).adx[barIndex]`,
 *   strictly causal 1-bar shift, and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingBreakout20ConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingBreakout20Config, SwingBreakout20ConfigPatch
 *   - Constants: DEFAULT_SWING_BREAKOUT_20_CONFIG
 *   - Functions: evaluateSwingBreakout20, createSwingBreakout20Descriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`donchianChannels`, `adx`, `atr`, `shiftArr`,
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
  donchianChannels,
  hasValidStructuralRR,
  shiftArr,
  sliceFeatureFrame,
} from "../../CORE";

export interface SwingBreakout20Config {
  readonly period: number;
  readonly minAdx: number;
  readonly slAtrBuffer: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingBreakout20ConfigPatch {
  readonly period?: number;
  readonly minAdx?: number;
  readonly slAtrBuffer?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_BREAKOUT_20_CONFIG: SwingBreakout20Config =
  Object.freeze({
    period: 20,
    minAdx: 20,
    slAtrBuffer: 0.25,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingBreakout20Config
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingBreakout20(
  ctx: StrategyContext,
  patch?: SwingBreakout20ConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_BREAKOUT_20";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const len = frame.length;
  if (len < 22) {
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

  const cfg: SwingBreakout20Config = {
    ...DEFAULT_SWING_BREAKOUT_20_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const dc = donchianChannels(sliced, cfg.period);
  const priorDch = shiftArr(dc.dch, 1)[barIndex];
  const priorDcl = shiftArr(dc.dcl, 1)[barIndex];
  const priorMid = Number.isFinite(priorDch) && Number.isFinite(priorDcl)
    ? 0.5 * (priorDch + priorDcl)
    : NaN;

  const adxVal = adx(sliced, 14).adx[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];
  if (
    !Number.isFinite(priorDch) ||
    !Number.isFinite(priorDcl) ||
    !Number.isFinite(priorMid) ||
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
  const prevClose = barIndex > 0 ? sliced.close[barIndex - 1] : close;
  const isLong = close > priorDch && prevClose <= priorDch;
  const isShort = close < priorDcl && prevClose >= priorDcl;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_DONCHIAN_20_BREAK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(sliced.low[barIndex], priorMid) - atrVal * cfg.slAtrBuffer
      : Math.max(sliced.high[barIndex], priorMid) + atrVal * cfg.slAtrBuffer;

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
    name: "20-Bar Donchian Breakout",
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
    confidence: Math.min(0.92, 0.68 + (adxVal - cfg.minAdx) * 0.01),
    reasons: [isLong ? "DCH_20_BREAK_LONG" : "DCL_20_BREAK_SHORT", `ADX_${adxVal.toFixed(0)}`],
    metadata: { priorDch, priorDcl, priorMid, adx: adxVal },
  };
}

export function createSwingBreakout20Descriptor(
  patch?: SwingBreakout20ConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_BREAKOUT_20",
    name: "20-Bar Donchian Breakout",
    category: "SWING",
    group: "BREAKOUT",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingBreakout20(ctx, patch),
  };
}
