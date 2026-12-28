// src/STRATEGIES_LIB/INTRADAY/MOMENTUM/HEIKIN_ASHI_IMPULSE.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/HEIKIN_ASHI_IMPULSE.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Heikin-Ashi consecutive impulse candles with
 *   flat/no opposite wicks (`open ≈ low` for LONG, `open ≈ high` for SHORT)
 *   filtered by `ema` and `adx` strictly causally up to `ctx.evalIndex`.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `HeikinAshiImpulseConfigPatch`
 *
 * EXPORTS:
 *   - Types: HeikinAshiImpulseConfig, HeikinAshiImpulseConfigPatch
 *   - Constants: DEFAULT_HEIKIN_ASHI_IMPULSE_CONFIG
 *   - Functions: evaluateHeikinAshiImpulse, createHeikinAshiImpulseDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`heikinAshi`, `ema`, `adx`, `atr`,
 *     `sliceFeatureFrame`, `toIstMinuteOfDay`, `hasValidStructuralRR`,
 *     `IST_SESSION_CONSTANTS`)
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

export interface HeikinAshiImpulseConfig {
  readonly consecutiveBars: number;
  readonly emaPeriod: number;
  readonly minAdx: number;
  readonly wickTolAtr: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface HeikinAshiImpulseConfigPatch {
  readonly consecutiveBars?: number;
  readonly emaPeriod?: number;
  readonly minAdx?: number;
  readonly wickTolAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_HEIKIN_ASHI_IMPULSE_CONFIG: HeikinAshiImpulseConfig =
  Object.freeze({
    consecutiveBars: 3,
    emaPeriod: 20,
    minAdx: 20,
    wickTolAtr: 0.05,
    slAtrBuffer: 0.25,
    t1R: 1.5,
    t2R: 2.25,
    t3R: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: HeikinAshiImpulseConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateHeikinAshiImpulse(
  ctx: StrategyContext,
  patch?: HeikinAshiImpulseConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "HEIKIN_ASHI_IMPULSE";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  const cfg: HeikinAshiImpulseConfig = {
    ...DEFAULT_HEIKIN_ASHI_IMPULSE_CONFIG,
    ...patch,
  };
  const streak = Math.max(2, Math.trunc(cfg.consecutiveBars));
  if (len < Math.max(21, streak)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };
  }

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
  const sessionKey = sliced.istDayKeys[barIndex];
  let allBull = barIndex + 1 >= streak && sessionKey > 0;
  let allBear = barIndex + 1 >= streak && sessionKey > 0;
  let windowLow = Infinity;
  let windowHigh = -Infinity;

  for (let i = barIndex - streak + 1; i <= barIndex; i += 1) {
    if (i < 0 || sliced.validMask[i] !== 1 || sliced.istDayKeys[i] !== sessionKey) {
      allBull = false;
      allBear = false;
      break;
    }
    const o = ha.haOpen[i];
    const c = ha.haClose[i];
    const h = ha.haHigh[i];
    const l = ha.haLow[i];
    if (!Number.isFinite(o) || !Number.isFinite(c) || !Number.isFinite(h) || !Number.isFinite(l)) {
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
    return { kind: "NONE", id, asOfMs, reason: "NO_HA_IMPULSE" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? windowLow - atrVal * cfg.slAtrBuffer
      : windowHigh + atrVal * cfg.slAtrBuffer;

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
    name: "Heikin Ashi Impulse",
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
    confidence: 0.78,
    reasons: [direction === "LONG" ? "HA_BULL_IMPULSE" : "HA_BEAR_IMPULSE"],
    metadata: { streak, adx: adxVal, ema: emaVal },
  };
}

export function createHeikinAshiImpulseDescriptor(
  patch?: HeikinAshiImpulseConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "HEIKIN_ASHI_IMPULSE",
    name: "Heikin Ashi Impulse",
    category: "INTRADAY",
    group: "MOMENTUM",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateHeikinAshiImpulse(ctx, patch),
  };
}
