// src/STRATEGIES_LIB/SWING/MOMENTUM/SWING_HEIKIN_ASHI.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/MOMENTUM/SWING_HEIKIN_ASHI.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Heikin-Ashi consecutive impulse swing signals with
 *   flat/no opposite wicks filtered by `ema(20)` and `adx(sliced, 14).adx`
 *   strictly causally up to `ctx.evalIndex`, with structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingHeikinAshiConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingHeikinAshiConfig, SwingHeikinAshiConfigPatch
 *   - Constants: DEFAULT_SWING_HEIKIN_ASHI_CONFIG
 *   - Functions: evaluateSwingHeikinAshi, createSwingHeikinAshiDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`heikinAshi`, `ema`, `adx`, `atr`,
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
  ema,
  hasValidStructuralRR,
  heikinAshi,
  sliceFeatureFrame,
} from "../../CORE";

export interface SwingHeikinAshiConfig {
  readonly consecutiveBars: number;
  readonly emaPeriod: number;
  readonly minAdx: number;
  readonly wickTolAtr: number;
  readonly slAtrBuffer: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingHeikinAshiConfigPatch {
  readonly consecutiveBars?: number;
  readonly emaPeriod?: number;
  readonly minAdx?: number;
  readonly wickTolAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_HEIKIN_ASHI_CONFIG: SwingHeikinAshiConfig =
  Object.freeze({
    consecutiveBars: 3,
    emaPeriod: 20,
    minAdx: 20,
    wickTolAtr: 0.05,
    slAtrBuffer: 0.25,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingHeikinAshiConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingHeikinAshi(
  ctx: StrategyContext,
  patch?: SwingHeikinAshiConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_HEIKIN_ASHI";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const cfg: SwingHeikinAshiConfig = {
    ...DEFAULT_SWING_HEIKIN_ASHI_CONFIG,
    ...patch,
  };
  const streak = Math.max(2, Math.trunc(cfg.consecutiveBars));
  const len = frame.length;
  if (len < Math.max(21, streak)) {
    return {
      kind: "NONE",
      id,
      asOfMs: len > 0 ? frame.timestampsMs[len - 1] : 0,
      reason: "INSUFFICIENT_BARS",
    };
  }

  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const ha = heikinAshi(sliced);
  const emaVal = ema(sliced.close, cfg.emaPeriod)[barIndex];
  const adxVal = adx(sliced, 14).adx[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  if (
    !Number.isFinite(emaVal) ||
    !Number.isFinite(adxVal) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "HA_INDICATORS_UNAVAILABLE" };
  }
  if (adxVal < cfg.minAdx) {
    return { kind: "NONE", id, asOfMs, reason: "ADX_BELOW_THRESHOLD" };
  }

  const wickTol = atrVal * cfg.wickTolAtr;
  let allBull = barIndex + 1 >= streak;
  let allBear = barIndex + 1 >= streak;
  let windowLow = Infinity;
  let windowHigh = -Infinity;

  for (let i = barIndex - streak + 1; i <= barIndex; i += 1) {
    if (i < 0 || sliced.validMask[i] !== 1) {
      allBull = false;
      allBear = false;
      break;
    }
    const o = ha.haOpen[i];
    const c = ha.haClose[i];
    const h = ha.haHigh[i];
    const l = ha.haLow[i];
    if (
      !Number.isFinite(o) ||
      !Number.isFinite(c) ||
      !Number.isFinite(h) ||
      !Number.isFinite(l)
    ) {
      allBull = false;
      allBear = false;
      break;
    }
    if (l < windowLow) windowLow = l;
    if (h > windowHigh) windowHigh = h;
    if (!(c > o && Math.abs(o - l) <= wickTol)) allBull = false;
    if (!(c < o && Math.abs(h - o) <= wickTol)) allBear = false;
  }

  const close = sliced.close[barIndex];
  const isLong = allBull && close > emaVal;
  const isShort = allBear && close < emaVal;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_SWING_HA_IMPULSE" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? windowLow - atrVal * cfg.slAtrBuffer
      : windowHigh + atrVal * cfg.slAtrBuffer;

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
    name: "Swing Heikin Ashi Impulse",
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
    confidence: 0.78,
    reasons: [isLong ? "SWING_HA_BULL" : "SWING_HA_BEAR"],
    metadata: { streak, adx: adxVal, ema: emaVal },
  };
}

export function createSwingHeikinAshiDescriptor(
  patch?: SwingHeikinAshiConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_HEIKIN_ASHI",
    name: "Swing Heikin Ashi Impulse",
    category: "SWING",
    group: "MOMENTUM",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingHeikinAshi(ctx, patch),
  };
}
