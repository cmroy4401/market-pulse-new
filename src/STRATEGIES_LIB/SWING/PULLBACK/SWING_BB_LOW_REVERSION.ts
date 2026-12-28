// src/STRATEGIES_LIB/SWING/PULLBACK/SWING_BB_LOW_REVERSION.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/PULLBACK/SWING_BB_LOW_REVERSION.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Bollinger Band mean-reversion swing signals using
 *   `bollingerBands(sliced.close, 20, 2)` (`upper`, `mid`, `lower`) and
 *   `rsi(sliced.close, 14)` filters, targeting `bb.mid` when structural
 *   R:R satisfies `minRR`.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingBbLowReversionConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingBbLowReversionConfig, SwingBbLowReversionConfigPatch
 *   - Constants: DEFAULT_SWING_BB_LOW_REVERSION_CONFIG
 *   - Functions: evaluateSwingBbLowReversion, createSwingBbLowReversionDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`bollingerBands`, `rsi`, `atr`,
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
  atr,
  bollingerBands,
  hasValidStructuralRR,
  rsi,
  sliceFeatureFrame,
} from "../../CORE";

export interface SwingBbLowReversionConfig {
  readonly period: number;
  readonly mult: number;
  readonly maxLongRsi: number;
  readonly minShortRsi: number;
  readonly slAtrBuffer: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingBbLowReversionConfigPatch {
  readonly period?: number;
  readonly mult?: number;
  readonly maxLongRsi?: number;
  readonly minShortRsi?: number;
  readonly slAtrBuffer?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_BB_LOW_REVERSION_CONFIG: SwingBbLowReversionConfig =
  Object.freeze({
    period: 20,
    mult: 2,
    maxLongRsi: 38,
    minShortRsi: 62,
    slAtrBuffer: 0.25,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  midTarget: number,
  cfg: SwingBbLowReversionConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  const t1Price =
    direction === "LONG"
      ? Math.max(midTarget, entry + risk * cfg.t1Rr)
      : Math.min(midTarget, entry - risk * cfg.t1Rr);
  const t1Rr = Math.abs(t1Price - entry) / risk;
  const t2Price =
    direction === "LONG"
      ? Math.max(t1Price + risk * 0.5, entry + risk * cfg.t2Rr)
      : Math.min(t1Price - risk * 0.5, entry - risk * cfg.t2Rr);
  const t3Price =
    direction === "LONG"
      ? Math.max(t2Price + risk * 0.5, entry + risk * cfg.t3Rr)
      : Math.min(t2Price - risk * 0.5, entry - risk * cfg.t3Rr);
  return [
    { label: "T1", price: t1Price, rr: t1Rr, allocationPct: 45 },
    { label: "T2", price: t2Price, rr: Math.abs(t2Price - entry) / risk, allocationPct: 35 },
    { label: "T3", price: t3Price, rr: Math.abs(t3Price - entry) / risk, allocationPct: 20 },
  ];
}

export function evaluateSwingBbLowReversion(
  ctx: StrategyContext,
  patch?: SwingBbLowReversionConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_BB_LOW_REVERSION";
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

  const barIndex = Math.max(1, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const cfg: SwingBbLowReversionConfig = {
    ...DEFAULT_SWING_BB_LOW_REVERSION_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const bb = bollingerBands(sliced.close, cfg.period, cfg.mult);
  const rsiVal = rsi(sliced.close, 14)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  const prevLower = bb.lower[barIndex - 1];
  const prevUpper = bb.upper[barIndex - 1];
  const currLower = bb.lower[barIndex];
  const currUpper = bb.upper[barIndex];
  const mid = bb.mid[barIndex];

  if (
    !Number.isFinite(prevLower) ||
    !Number.isFinite(prevUpper) ||
    !Number.isFinite(currLower) ||
    !Number.isFinite(currUpper) ||
    !Number.isFinite(mid) ||
    !Number.isFinite(rsiVal) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "BB_RSI_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const prevClose = sliced.close[barIndex - 1];
  const isLong =
    (prevClose <= prevLower || sliced.low[barIndex - 1] <= prevLower) &&
    close > currLower &&
    rsiVal <= cfg.maxLongRsi;
  const isShort =
    (prevClose >= prevUpper || sliced.high[barIndex - 1] >= prevUpper) &&
    close < currUpper &&
    rsiVal >= cfg.minShortRsi;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_BB_REVERSION" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(sliced.low[barIndex], sliced.low[barIndex - 1]) -
        atrVal * cfg.slAtrBuffer
      : Math.max(sliced.high[barIndex], sliced.high[barIndex - 1]) +
        atrVal * cfg.slAtrBuffer;

  const risk = Math.abs(entry - protectedSl);
  if (risk <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_RISK" };
  }

  const minRR = Math.max(1.5, ctx.minStructuralRR ?? frame.config.minStructuralRR);
  const targets = buildTargets(direction, entry, protectedSl, mid, cfg);
  if (!hasValidStructuralRR(direction, entry, protectedSl, targets[0].price, minRR)) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_STRUCTURAL_RR" };
  }

  return {
    kind: "SIGNAL",
    id,
    name: "Bollinger Band Reversion",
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
    confidence: 0.74,
    reasons: [isLong ? "BB_LOWER_RECLAIM" : "BB_UPPER_RECLAIM", `RSI_${rsiVal.toFixed(0)}`],
    metadata: { mid, currLower, currUpper, rsi: rsiVal },
  };
}

export function createSwingBbLowReversionDescriptor(
  patch?: SwingBbLowReversionConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_BB_LOW_REVERSION",
    name: "Bollinger Band Reversion",
    category: "SWING",
    group: "PULLBACK",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingBbLowReversion(ctx, patch),
  };
}
