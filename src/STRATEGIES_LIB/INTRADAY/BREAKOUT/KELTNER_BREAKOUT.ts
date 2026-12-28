// src/STRATEGIES_LIB/INTRADAY/BREAKOUT/KELTNER_BREAKOUT.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/KELTNER_BREAKOUT.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates Keltner Channel breakout and breakdown signals gated by ATR
 *   volatility and ADX trend strength strictly causally up to `ctx.evalIndex`,
 *   with symmetric LONG/SHORT stops and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `KeltnerBreakoutConfigPatch`
 *
 * EXPORTS:
 *   - Types: KeltnerBreakoutConfig, KeltnerBreakoutConfigPatch
 *   - Constants: DEFAULT_KELTNER_BREAKOUT_CONFIG
 *   - Functions: evaluateKeltnerBreakout, createKeltnerBreakoutDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`keltnerChannels`, `adx`, `atr`,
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
  hasValidStructuralRR,
  keltnerChannels,
  sliceFeatureFrame,
} from "../../CORE";

export interface KeltnerBreakoutConfig {
  readonly kcPeriod: number;
  readonly kcMult: number;
  readonly minAdx: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface KeltnerBreakoutConfigPatch {
  readonly kcPeriod?: number;
  readonly kcMult?: number;
  readonly minAdx?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_KELTNER_BREAKOUT_CONFIG: KeltnerBreakoutConfig = Object.freeze({
  kcPeriod: 20,
  kcMult: 1.5,
  minAdx: 20,
  slAtrBuffer: 0.3,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: KeltnerBreakoutConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateKeltnerBreakout(
  ctx: StrategyContext,
  patch?: KeltnerBreakoutConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "KELTNER_BREAKOUT";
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

  const cfg: KeltnerBreakoutConfig = { ...DEFAULT_KELTNER_BREAKOUT_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const kc = keltnerChannels(sliced, cfg.kcPeriod, 14, cfg.kcMult);
  const adxVal = adx(sliced, 14).adx[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  if (!Number.isFinite(adxVal) || adxVal < cfg.minAdx) {
    return { kind: "NONE", id, asOfMs, reason: "ADX_BELOW_THRESHOLD" };
  }

  const upper = kc.upper[barIndex];
  const lower = kc.lower[barIndex];
  const mid = kc.mid[barIndex];
  if (
    !Number.isFinite(upper) ||
    !Number.isFinite(lower) ||
    !Number.isFinite(mid) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "KC_ATR_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const isLong = close > upper;
  const isShort = close < lower;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_KC_BREAKOUT" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? mid - atrVal * cfg.slAtrBuffer
      : mid + atrVal * cfg.slAtrBuffer;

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
    name: "Keltner Channel Breakout",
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
    confidence: Math.min(0.92, 0.65 + (adxVal - cfg.minAdx) * 0.01),
    reasons: [
      direction === "LONG" ? "KC_UPPER_BREAK" : "KC_LOWER_BREAK",
      `ADX_${adxVal.toFixed(0)}`,
    ],
    metadata: { upper, lower, mid, adx: adxVal },
  };
}

export function createKeltnerBreakoutDescriptor(
  patch?: KeltnerBreakoutConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "KELTNER_BREAKOUT",
    name: "Keltner Channel Breakout",
    category: "INTRADAY",
    group: "BREAKOUT",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateKeltnerBreakout(ctx, patch),
  };
}
