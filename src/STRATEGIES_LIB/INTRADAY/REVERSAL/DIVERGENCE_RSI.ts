// src/STRATEGIES_LIB/INTRADAY/REVERSAL/DIVERGENCE_RSI.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/REVERSAL/DIVERGENCE_RSI.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric causal price vs `rsi(close, 14)` divergences
 *   (`LONG` bullish divergence on confirmed swing lows; `SHORT` bearish
 *   divergence on confirmed swing highs) with zero lookahead and R:R gates.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `DivergenceRsiConfigPatch`
 *
 * EXPORTS:
 *   - Types: DivergenceRsiConfig, DivergenceRsiConfigPatch
 *   - Constants: DEFAULT_DIVERGENCE_RSI_CONFIG
 *   - Functions: evaluateDivergenceRsi, createDivergenceRsiDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`rsi`, `swingPoints`, `atr`, `sliceFeatureFrame`,
 *     `toIstMinuteOfDay`, `hasValidStructuralRR`, `IST_SESSION_CONSTANTS`)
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
  hasValidStructuralRR,
  IST_SESSION_CONSTANTS,
  rsi,
  sliceFeatureFrame,
  swingPoints,
  toIstMinuteOfDay,
} from "../../CORE";

export interface DivergenceRsiConfig {
  readonly rsiPeriod: number;
  readonly pivotK: number;
  readonly minRsiDiff: number;
  readonly priceToleranceAtr: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface DivergenceRsiConfigPatch {
  readonly rsiPeriod?: number;
  readonly pivotK?: number;
  readonly minRsiDiff?: number;
  readonly priceToleranceAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_DIVERGENCE_RSI_CONFIG: DivergenceRsiConfig =
  Object.freeze({
    rsiPeriod: 14,
    pivotK: 3,
    minRsiDiff: 3,
    priceToleranceAtr: 0.25,
    slAtrBuffer: 0.25,
    t1R: 1.5,
    t2R: 2.25,
    t3R: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: DivergenceRsiConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rMultiple: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rMultiple: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rMultiple: cfg.t3R },
  ];
}

export function evaluateDivergenceRsi(
  ctx: StrategyContext,
  patch?: DivergenceRsiConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "DIVERGENCE_RSI";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  const cfg: DivergenceRsiConfig = {
    ...DEFAULT_DIVERGENCE_RSI_CONFIG,
    ...patch,
  };
  const k = Math.max(1, Math.trunc(cfg.pivotK));
  if (len < k * 2 + 15) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };
  }

  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (toIstMinuteOfDay(asOfMs) > IST_SESSION_CONSTANTS.EOD_SQUARE_OFF_MIN) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const rsiSeries = rsi(sliced.close, cfg.rsiPeriod);
  const atrVal = atr(sliced, 14)[barIndex];
  if (!Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "ATR_UNAVAILABLE" };
  }

  const swings = swingPoints(sliced, k);
  const maxConfirmedIdx = barIndex - k;
  const lowPivots: Array<{ idx: number; price: number; rsiVal: number }> = [];
  const highPivots: Array<{ idx: number; price: number; rsiVal: number }> = [];

  for (let i = k; i <= maxConfirmedIdx; i += 1) {
    const rv = rsiSeries[i];
    if (!Number.isFinite(rv)) continue;
    if (Number.isFinite(swings.swl[i])) {
      lowPivots.push({ idx: i, price: swings.swl[i], rsiVal: rv });
    }
    if (Number.isFinite(swings.swh[i])) {
      highPivots.push({ idx: i, price: swings.swh[i], rsiVal: rv });
    }
  }

  const close = sliced.close[barIndex];
  const open = sliced.open[barIndex];
  const tol = atrVal * cfg.priceToleranceAtr;

  let isBullDiv = false;
  let bullSwingLow = Infinity;
  if (lowPivots.length >= 2) {
    const l2 = lowPivots[lowPivots.length - 1];
    const l1 = lowPivots[lowPivots.length - 2];
    if (
      l2.price <= l1.price + tol &&
      l2.rsiVal - l1.rsiVal >= cfg.minRsiDiff &&
      close > open
    ) {
      isBullDiv = true;
      bullSwingLow = Math.min(l1.price, l2.price);
    }
  }

  let isBearDiv = false;
  let bearSwingHigh = -Infinity;
  if (!isBullDiv && highPivots.length >= 2) {
    const h2 = highPivots[highPivots.length - 1];
    const h1 = highPivots[highPivots.length - 2];
    if (
      h2.price >= h1.price - tol &&
      h1.rsiVal - h2.rsiVal >= cfg.minRsiDiff &&
      close < open
    ) {
      isBearDiv = true;
      bearSwingHigh = Math.max(h1.price, h2.price);
    }
  }

  if (!isBullDiv && !isBearDiv) {
    return { kind: "NONE", id, asOfMs, reason: "NO_RSI_DIVERGENCE" };
  }

  const direction = isBullDiv ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? bullSwingLow - atrVal * cfg.slAtrBuffer
      : bearSwingHigh + atrVal * cfg.slAtrBuffer;

  const minRR = ctx.minStructuralRR ?? 1.5;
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
    name: "RSI Divergence Reversal",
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
    confidence: 0.76,
    reasons: [direction === "LONG" ? "BULLISH_RSI_DIVERGENCE" : "BEARISH_RSI_DIVERGENCE"],
    metadata: { bullSwingLow, bearSwingHigh, atr: atrVal },
  };
}

export function createDivergenceRsiDescriptor(
  patch?: DivergenceRsiConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "DIVERGENCE_RSI",
    name: "RSI Divergence Reversal",
    category: "INTRADAY",
    group: "REVERSAL",
    timeframes: ["3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateDivergenceRsi(ctx, patch),
  };
}
