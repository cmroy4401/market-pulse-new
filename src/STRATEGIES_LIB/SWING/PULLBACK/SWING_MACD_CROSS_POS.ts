// src/STRATEGIES_LIB/SWING/PULLBACK/SWING_MACD_CROSS_POS.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/PULLBACK/SWING_MACD_CROSS_POS.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric MACD signal-line crossover swing signals via
 *   `macd(sliced.close, 12, 26, 9)` (`macdLine`, `signalLine`, `histogram`)
 *   and `crossUp` / `crossDown` filtered by `sma(200)` trend context and
 *   structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingMacdCrossPosConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingMacdCrossPosConfig, SwingMacdCrossPosConfigPatch
 *   - Constants: DEFAULT_SWING_MACD_CROSS_POS_CONFIG
 *   - Functions: evaluateSwingMacdCrossPos, createSwingMacdCrossPosDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`macd`, `crossUp`, `crossDown`, `sma`, `atr`,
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
  crossDown,
  crossUp,
  hasValidStructuralRR,
  macd,
  sliceFeatureFrame,
  sma,
} from "../../CORE";

export interface SwingMacdCrossPosConfig {
  readonly fastPeriod: number;
  readonly slowPeriod: number;
  readonly signalPeriod: number;
  readonly trendSmaPeriod: number;
  readonly slAtrMult: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingMacdCrossPosConfigPatch {
  readonly fastPeriod?: number;
  readonly slowPeriod?: number;
  readonly signalPeriod?: number;
  readonly trendSmaPeriod?: number;
  readonly slAtrMult?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_MACD_CROSS_POS_CONFIG: SwingMacdCrossPosConfig =
  Object.freeze({
    fastPeriod: 12,
    slowPeriod: 26,
    signalPeriod: 9,
    trendSmaPeriod: 200,
    slAtrMult: 1.15,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingMacdCrossPosConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingMacdCrossPos(
  ctx: StrategyContext,
  patch?: SwingMacdCrossPosConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_MACD_CROSS_POS";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const len = frame.length;
  if (len < 205) {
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

  const cfg: SwingMacdCrossPosConfig = {
    ...DEFAULT_SWING_MACD_CROSS_POS_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const m = macd(sliced.close, cfg.fastPeriod, cfg.slowPeriod, cfg.signalPeriod);
  const sma200 = sma(sliced.close, cfg.trendSmaPeriod)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  const macdCurr = m.macdLine[barIndex];
  const sigCurr = m.signalLine[barIndex];
  const histCurr = m.histogram[barIndex];
  if (
    !Number.isFinite(macdCurr) ||
    !Number.isFinite(sigCurr) ||
    !Number.isFinite(histCurr) ||
    !Number.isFinite(sma200) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "MACD_SMA_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const isLong =
    crossUp(m.macdLine, m.signalLine)[barIndex] === 1 &&
    macdCurr > 0 &&
    close > sma200;
  const isShort =
    crossDown(m.macdLine, m.signalLine)[barIndex] === 1 &&
    macdCurr < 0 &&
    close < sma200;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_MACD_SIGNAL_CROSS" };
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
    name: "Swing MACD Cross",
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
    reasons: [isLong ? "MACD_BULL_CROSS_POS_SMA200" : "MACD_BEAR_CROSS_NEG_SMA200"],
    metadata: { macdLine: macdCurr, signalLine: sigCurr, histogram: histCurr, sma200 },
  };
}

export function createSwingMacdCrossPosDescriptor(
  patch?: SwingMacdCrossPosConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_MACD_CROSS_POS",
    name: "Swing MACD Cross",
    category: "SWING",
    group: "PULLBACK",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingMacdCrossPos(ctx, patch),
  };
}
