// src/STRATEGIES_LIB/SWING/MOMENTUM/SWING_ADX_TREND.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/MOMENTUM/SWING_ADX_TREND.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric ADX trend-surge and Directional Index (`pdi`/`mdi`)
 *   crossover swing momentum signals filtered by `ema(20)` slope and anchored
 *   to ATR structural stops strictly causally up to `ctx.evalIndex`.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingAdxTrendConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingAdxTrendConfig, SwingAdxTrendConfigPatch
 *   - Constants: DEFAULT_SWING_ADX_TREND_CONFIG
 *   - Functions: evaluateSwingAdxTrend, createSwingAdxTrendDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`adx`, `ema`, `atr`, `crossUp`, `crossDown`,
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

export interface SwingAdxTrendConfig {
  readonly adxPeriod: number;
  readonly minAdx: number;
  readonly minDiSpread: number;
  readonly emaPeriod: number;
  readonly slAtrMult: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingAdxTrendConfigPatch {
  readonly adxPeriod?: number;
  readonly minAdx?: number;
  readonly minDiSpread?: number;
  readonly emaPeriod?: number;
  readonly slAtrMult?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_ADX_TREND_CONFIG: SwingAdxTrendConfig =
  Object.freeze({
    adxPeriod: 14,
    minAdx: 22,
    minDiSpread: 4,
    emaPeriod: 20,
    slAtrMult: 1.25,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingAdxTrendConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingAdxTrend(
  ctx: StrategyContext,
  patch?: SwingAdxTrendConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_ADX_TREND";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const len = frame.length;
  if (len < 22) {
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

  const cfg: SwingAdxTrendConfig = {
    ...DEFAULT_SWING_ADX_TREND_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const dmi = adx(sliced, cfg.adxPeriod);
  const emaSeries = ema(sliced.close, cfg.emaPeriod);
  const atrVal = atr(sliced, 14)[barIndex];

  const adxVal = dmi.adx[barIndex];
  const pdi = dmi.pdi[barIndex];
  const mdi = dmi.mdi[barIndex];
  const emaCurr = emaSeries[barIndex];
  const emaPrev = barIndex > 0 ? emaSeries[barIndex - 1] : emaCurr;

  if (
    !Number.isFinite(adxVal) ||
    !Number.isFinite(pdi) ||
    !Number.isFinite(mdi) ||
    !Number.isFinite(emaCurr) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "ADX_INDICATORS_UNAVAILABLE" };
  }
  if (adxVal < cfg.minAdx) {
    return { kind: "NONE", id, asOfMs, reason: "ADX_BELOW_THRESHOLD" };
  }

  const upCross = crossUp(dmi.pdi, dmi.mdi)[barIndex] === 1;
  const dnCross = crossDown(dmi.pdi, dmi.mdi)[barIndex] === 1;
  const close = sliced.close[barIndex];

  const isLong =
    (upCross || pdi - mdi >= cfg.minDiSpread) &&
    pdi > mdi &&
    close > emaCurr &&
    emaCurr >= emaPrev;
  const isShort =
    (dnCross || mdi - pdi >= cfg.minDiSpread) &&
    mdi > pdi &&
    close < emaCurr &&
    emaCurr <= emaPrev;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_SWING_ADX_TREND" };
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
    name: "Swing ADX Trend Surge",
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
    reasons: [isLong ? "SWING_ADX_LONG" : "SWING_ADX_SHORT", `ADX_${adxVal.toFixed(0)}`],
    metadata: { adx: adxVal, pdi, mdi, ema: emaCurr },
  };
}

export function createSwingAdxTrendDescriptor(
  patch?: SwingAdxTrendConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_ADX_TREND",
    name: "Swing ADX Trend Surge",
    category: "SWING",
    group: "MOMENTUM",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingAdxTrend(ctx, patch),
  };
}
