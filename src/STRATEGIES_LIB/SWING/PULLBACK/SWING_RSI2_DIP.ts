// src/STRATEGIES_LIB/SWING/PULLBACK/SWING_RSI2_DIP.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/PULLBACK/SWING_RSI2_DIP.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Connors RSI(2) extreme dip/pop swing pullbacks
 *   (`rsi2 <= 10` in `close > sma200` LONG; `rsi2 >= 90` in `close < sma200`
 *   SHORT) using causally confirmed `swingPoints(sliced, k, k)` stops and
 *   structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingRsi2DipConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingRsi2DipConfig, SwingRsi2DipConfigPatch
 *   - Constants: DEFAULT_SWING_RSI2_DIP_CONFIG
 *   - Functions: evaluateSwingRsi2Dip, createSwingRsi2DipDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`rsi`, `sma`, `atr`, `swingPoints`,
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
  hasValidStructuralRR,
  rsi,
  sliceFeatureFrame,
  sma,
  swingPoints,
} from "../../CORE";

export interface SwingRsi2DipConfig {
  readonly rsiPeriod: number;
  readonly oversold: number;
  readonly overbought: number;
  readonly trendSmaPeriod: number;
  readonly pivotK: number;
  readonly slAtrBuffer: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingRsi2DipConfigPatch {
  readonly rsiPeriod?: number;
  readonly oversold?: number;
  readonly overbought?: number;
  readonly trendSmaPeriod?: number;
  readonly pivotK?: number;
  readonly slAtrBuffer?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_RSI2_DIP_CONFIG: SwingRsi2DipConfig = Object.freeze({
  rsiPeriod: 2,
  oversold: 10,
  overbought: 90,
  trendSmaPeriod: 200,
  pivotK: 3,
  slAtrBuffer: 0.25,
  t1Rr: 1.5,
  t2Rr: 2.25,
  t3Rr: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingRsi2DipConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingRsi2Dip(
  ctx: StrategyContext,
  patch?: SwingRsi2DipConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_RSI2_DIP";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const cfg: SwingRsi2DipConfig = {
    ...DEFAULT_SWING_RSI2_DIP_CONFIG,
    ...patch,
  };
  const k = Math.max(1, Math.trunc(cfg.pivotK));
  const len = frame.length;
  if (len < Math.max(202, k * 2 + 2)) {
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

  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const rsi2 = rsi(sliced.close, cfg.rsiPeriod);
  const sma200 = sma(sliced.close, cfg.trendSmaPeriod)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];
  if (
    !Number.isFinite(rsi2[barIndex]) ||
    !Number.isFinite(rsi2[barIndex - 1]) ||
    !Number.isFinite(sma200) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "RSI2_SMA_UNAVAILABLE" };
  }

  const swings = swingPoints(sliced, k, k);
  const lastSwl = swings.swl[barIndex];
  const lastSwh = swings.swh[barIndex];

  const open = sliced.open[barIndex];
  const close = sliced.close[barIndex];
  const isLong =
    close > sma200 &&
    rsi2[barIndex - 1] <= cfg.oversold &&
    close > open;
  const isShort =
    close < sma200 &&
    rsi2[barIndex - 1] >= cfg.overbought &&
    close < open;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_RSI2_PULLBACK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const swingAnchor = isLong
    ? Number.isFinite(lastSwl)
      ? Math.min(sliced.low[barIndex], lastSwl)
      : sliced.low[barIndex]
    : Number.isFinite(lastSwh)
      ? Math.max(sliced.high[barIndex], lastSwh)
      : sliced.high[barIndex];
  const protectedSl =
    direction === "LONG"
      ? swingAnchor - atrVal * cfg.slAtrBuffer
      : swingAnchor + atrVal * cfg.slAtrBuffer;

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
    name: "RSI(2) Swing Dip",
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
    reasons: [isLong ? "RSI2_OVERSOLD_LONG" : "RSI2_OVERBOUGHT_SHORT"],
    metadata: { rsi2Prev: rsi2[barIndex - 1], sma200, swingAnchor },
  };
}

export function createSwingRsi2DipDescriptor(
  patch?: SwingRsi2DipConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_RSI2_DIP",
    name: "RSI(2) Swing Dip",
    category: "SWING",
    group: "PULLBACK",
    timeframes: ["1d"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingRsi2Dip(ctx, patch),
  };
}
