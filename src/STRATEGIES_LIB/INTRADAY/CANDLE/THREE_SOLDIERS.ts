// src/STRATEGIES_LIB/INTRADAY/CANDLE/THREE_SOLDIERS.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/CANDLE/THREE_SOLDIERS.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Three White Soldiers (`LONG`) and Three Black Crows
 *   (`SHORT`) momentum continuation signals (`threeWhiteSoldiers` /
 *   `threeBlackCrows` from `../../CORE`) off EMA/VWAP with ADX trend gating,
 *   overextension protection, and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `ThreeSoldiersConfigPatch`
 *
 * EXPORTS:
 *   - Types: ThreeSoldiersConfig, ThreeSoldiersConfigPatch
 *   - Constants: DEFAULT_THREE_SOLDIERS_CONFIG
 *   - Functions: evaluateThreeSoldiers, createThreeSoldiersDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`threeWhiteSoldiers`, `threeBlackCrows`, `ema`,
 *     `sessionVwap`, `atr`, `adx`, `sliceFeatureFrame`, `toIstMinuteOfDay`,
 *     `hasValidStructuralRR`, `IST_SESSION_CONSTANTS`)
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
  sessionVwap,
  sliceFeatureFrame,
  threeBlackCrows,
  threeWhiteSoldiers,
} from "../../CORE";

export interface ThreeSoldiersConfig {
  readonly emaPeriod: number;
  readonly minAdx: number;
  readonly maxAtrExtension: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface ThreeSoldiersConfigPatch {
  readonly emaPeriod?: number;
  readonly minAdx?: number;
  readonly maxAtrExtension?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_THREE_SOLDIERS_CONFIG: ThreeSoldiersConfig = Object.freeze({
  emaPeriod: 20,
  minAdx: 18,
  maxAtrExtension: 3.5,
  slAtrBuffer: 0.25,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: ThreeSoldiersConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateThreeSoldiers(
  ctx: StrategyContext,
  patch?: ThreeSoldiersConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "THREE_SOLDIERS";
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

  const cfg: ThreeSoldiersConfig = { ...DEFAULT_THREE_SOLDIERS_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const emaVal = ema(sliced.close, cfg.emaPeriod)[barIndex];
  const vwapVal = sessionVwap(sliced)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];
  const adxVal = adx(sliced, 14).adx[barIndex];

  if (
    !Number.isFinite(emaVal) ||
    !Number.isFinite(vwapVal) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0 ||
    !Number.isFinite(adxVal)
  ) {
    return { kind: "NONE", id, asOfMs, reason: "INDICATORS_UNAVAILABLE" };
  }
  if (adxVal < cfg.minAdx) {
    return { kind: "NONE", id, asOfMs, reason: "ADX_BELOW_THRESHOLD" };
  }

  const close = sliced.close[barIndex];
  const extFromEma = Math.abs(close - emaVal) / atrVal;
  if (extFromEma > cfg.maxAtrExtension) {
    return { kind: "NONE", id, asOfMs, reason: "OVEREXTENDED_FROM_EMA" };
  }

  const bullFlags = threeWhiteSoldiers(sliced);
  const bearFlags = threeBlackCrows(sliced);
  const isLong = bullFlags[barIndex] === 1 && close > emaVal && close >= vwapVal;
  const isShort = bearFlags[barIndex] === 1 && close < emaVal && close <= vwapVal;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_THREE_SOLDIERS_SETUP" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const windowLow = Math.min(
    sliced.low[barIndex],
    barIndex > 0 ? sliced.low[barIndex - 1] : sliced.low[barIndex],
    barIndex > 1 ? sliced.low[barIndex - 2] : sliced.low[barIndex]
  );
  const windowHigh = Math.max(
    sliced.high[barIndex],
    barIndex > 0 ? sliced.high[barIndex - 1] : sliced.high[barIndex],
    barIndex > 1 ? sliced.high[barIndex - 2] : sliced.high[barIndex]
  );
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
    name: "Three Soldiers / Crows",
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
    reasons: [direction === "LONG" ? "THREE_WHITE_SOLDIERS" : "THREE_BLACK_CROWS"],
    metadata: { ema: emaVal, vwap: vwapVal, adx: adxVal, extFromEma },
  };
}

export function createThreeSoldiersDescriptor(
  patch?: ThreeSoldiersConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "THREE_SOLDIERS",
    name: "Three Soldiers / Crows",
    category: "INTRADAY",
    group: "CANDLE",
    timeframes: ["3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateThreeSoldiers(ctx, patch),
  };
}
