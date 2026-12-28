// src/STRATEGIES_LIB/INTRADAY/MOMENTUM/ADX_TREND.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/ADX_TREND.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric ADX trend-surge and Directional Index (`+DI`/`-DI`)
 *   crossover/spread momentum signals filtered by `ema(20)` slope and anchored
 *   to ATR structural stops strictly causally up to `ctx.evalIndex`.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `AdxTrendConfigPatch`
 *
 * EXPORTS:
 *   - Types: AdxTrendConfig, AdxTrendConfigPatch
 *   - Constants: DEFAULT_ADX_TREND_CONFIG
 *   - Functions: evaluateAdxTrend, createAdxTrendDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`adx`, `ema`, `atr`, `crossUp`, `crossDown`,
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
  crossDown,
  crossUp,
  ema,
  hasValidStructuralRR,
  sliceFeatureFrame,
} from "../../CORE";

export interface AdxTrendConfig {
  readonly adxPeriod: number;
  readonly minAdx: number;
  readonly minDiSpread: number;
  readonly emaPeriod: number;
  readonly slAtrMult: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface AdxTrendConfigPatch {
  readonly adxPeriod?: number;
  readonly minAdx?: number;
  readonly minDiSpread?: number;
  readonly emaPeriod?: number;
  readonly slAtrMult?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_ADX_TREND_CONFIG: AdxTrendConfig = Object.freeze({
  adxPeriod: 14,
  minAdx: 22,
  minDiSpread: 4,
  emaPeriod: 20,
  slAtrMult: 1.1,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: AdxTrendConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateAdxTrend(
  ctx: StrategyContext,
  patch?: AdxTrendConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "ADX_TREND";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len < 22) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: AdxTrendConfig = { ...DEFAULT_ADX_TREND_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const dmi = adx(sliced, cfg.adxPeriod);
  const emaSeries = ema(sliced.close, cfg.emaPeriod);
  const atrVal = atr(sliced, 14)[barIndex];

  const adxVal = dmi.adx[barIndex];
  const plusDi = dmi.pdi[barIndex];
  const minusDi = dmi.mdi[barIndex];
  const emaCurr = emaSeries[barIndex];
  const emaPrev = barIndex > 0 ? emaSeries[barIndex - 1] : emaCurr;

  if (
    !Number.isFinite(adxVal) ||
    !Number.isFinite(plusDi) ||
    !Number.isFinite(minusDi) ||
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
    (upCross || plusDi - minusDi >= cfg.minDiSpread) &&
    plusDi > minusDi &&
    close > emaCurr &&
    emaCurr >= emaPrev;
  const isShort =
    (dnCross || minusDi - plusDi >= cfg.minDiSpread) &&
    minusDi > plusDi &&
    close < emaCurr &&
    emaCurr <= emaPrev;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_ADX_TREND_SETUP" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(sliced.low[barIndex], entry - atrVal * cfg.slAtrMult)
      : Math.max(sliced.high[barIndex], entry + atrVal * cfg.slAtrMult);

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
    name: "ADX Trend Surge",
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
    reasons: [direction === "LONG" ? "ADX_LONG_TREND" : "ADX_SHORT_TREND"],
    metadata: { adx: adxVal, plusDi, minusDi, ema: emaCurr },
  };
}

export function createAdxTrendDescriptor(
  patch?: AdxTrendConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "ADX_TREND",
    name: "ADX Trend Surge",
    category: "INTRADAY",
    group: "MOMENTUM",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateAdxTrend(ctx, patch),
  };
}
