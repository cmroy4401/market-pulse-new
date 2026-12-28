// src/STRATEGIES_LIB/SWING/MOMENTUM/SWING_ROC_ACCEL.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/MOMENTUM/SWING_ROC_ACCEL.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Rate-of-Change (`roc`) momentum acceleration swing
 *   signals filtered by `ema(20)` / `sma(200)` trend bias and ATR structural
 *   stops strictly causally up to `ctx.evalIndex`.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingRocAccelConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingRocAccelConfig, SwingRocAccelConfigPatch
 *   - Constants: DEFAULT_SWING_ROC_ACCEL_CONFIG
 *   - Functions: evaluateSwingRocAccel, createSwingRocAccelDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`roc`, `ema`, `sma`, `atr`, `sliceFeatureFrame`,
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
import {
  atr,
  ema,
  hasValidStructuralRR,
  roc,
  sliceFeatureFrame,
  sma,
} from "../../CORE";

export interface SwingRocAccelConfig {
  readonly rocPeriod: number;
  readonly minRocPct: number;
  readonly emaPeriod: number;
  readonly trendSmaPeriod: number;
  readonly slAtrMult: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingRocAccelConfigPatch {
  readonly rocPeriod?: number;
  readonly minRocPct?: number;
  readonly emaPeriod?: number;
  readonly trendSmaPeriod?: number;
  readonly slAtrMult?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_ROC_ACCEL_CONFIG: SwingRocAccelConfig =
  Object.freeze({
    rocPeriod: 12,
    minRocPct: 3.5,
    emaPeriod: 20,
    trendSmaPeriod: 200,
    slAtrMult: 1.2,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingRocAccelConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingRocAccel(
  ctx: StrategyContext,
  patch?: SwingRocAccelConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_ROC_ACCEL";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const len = frame.length;
  if (len < 202) {
    return {
      kind: "NONE",
      id,
      asOfMs: len > 0 ? frame.timestampsMs[len - 1] : 0,
      reason: "INSUFFICIENT_BARS",
    };
  }

  const barIndex = Math.trunc(ctx.evalIndex);
  if (barIndex < 1 || barIndex >= len) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1 || frame.validMask[barIndex - 1] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const cfg: SwingRocAccelConfig = {
    ...DEFAULT_SWING_ROC_ACCEL_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const rocSeries = roc(sliced.close, cfg.rocPeriod);
  const emaVal = ema(sliced.close, cfg.emaPeriod)[barIndex];
  const sma200 = sma(sliced.close, cfg.trendSmaPeriod)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  const rocCurr = rocSeries[barIndex];
  const rocPrev = rocSeries[barIndex - 1];
  if (
    !Number.isFinite(rocCurr) ||
    !Number.isFinite(rocPrev) ||
    !Number.isFinite(emaVal) ||
    !Number.isFinite(sma200) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "ROC_INDICATORS_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const isLong =
    rocCurr >= cfg.minRocPct &&
    rocCurr > rocPrev &&
    close > emaVal &&
    close > sma200;
  const isShort =
    rocCurr <= -cfg.minRocPct &&
    rocCurr < rocPrev &&
    close < emaVal &&
    close < sma200;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_ROC_ACCELERATION" };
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
    name: "Swing ROC Acceleration",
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
    reasons: [isLong ? "ROC_ACCEL_LONG" : "ROC_ACCEL_SHORT"],
    metadata: { roc: rocCurr, rocPrev, ema: emaVal, sma200 },
  };
}

export function createSwingRocAccelDescriptor(
  patch?: SwingRocAccelConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_ROC_ACCEL",
    name: "Swing ROC Acceleration",
    category: "SWING",
    group: "MOMENTUM",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingRocAccel(ctx, patch),
  };
}
