// src/STRATEGIES_LIB/SWING/PULLBACK/SWING_PULLBACK_50.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/PULLBACK/SWING_PULLBACK_50.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric institutional pullback-and-reclaim swing signals to
 *   `sma(sliced.close, 50)` inside a `sma50` vs `sma200` primary trend,
 *   strictly causal with ATR-buffered stops and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingPullback50ConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingPullback50Config, SwingPullback50ConfigPatch
 *   - Constants: DEFAULT_SWING_PULLBACK_50_CONFIG
 *   - Functions: evaluateSwingPullback50, createSwingPullback50Descriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`sma`, `atr`, `sliceFeatureFrame`,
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
import { atr, hasValidStructuralRR, sliceFeatureFrame, sma } from "../../CORE";

export interface SwingPullback50Config {
  readonly midSmaPeriod: number;
  readonly slowSmaPeriod: number;
  readonly touchTolAtr: number;
  readonly slAtrBuffer: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingPullback50ConfigPatch {
  readonly midSmaPeriod?: number;
  readonly slowSmaPeriod?: number;
  readonly touchTolAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_PULLBACK_50_CONFIG: SwingPullback50Config =
  Object.freeze({
    midSmaPeriod: 50,
    slowSmaPeriod: 200,
    touchTolAtr: 0.4,
    slAtrBuffer: 0.3,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingPullback50Config
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingPullback50(
  ctx: StrategyContext,
  patch?: SwingPullback50ConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_PULLBACK_50";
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

  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const cfg: SwingPullback50Config = {
    ...DEFAULT_SWING_PULLBACK_50_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const sma50 = sma(sliced.close, cfg.midSmaPeriod)[barIndex];
  const sma200 = sma(sliced.close, cfg.slowSmaPeriod)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  if (
    !Number.isFinite(sma50) ||
    !Number.isFinite(sma200) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "SMA_ATR_UNAVAILABLE" };
  }

  const tol = atrVal * cfg.touchTolAtr;
  const open = sliced.open[barIndex];
  const close = sliced.close[barIndex];
  const low = sliced.low[barIndex];
  const high = sliced.high[barIndex];

  const isLong =
    sma50 > sma200 &&
    low <= sma50 + tol &&
    close > sma50 &&
    close > open;
  const isShort =
    sma50 < sma200 &&
    high >= sma50 - tol &&
    close < sma50 &&
    close < open;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_SMA50_PULLBACK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(low, sma50) - atrVal * cfg.slAtrBuffer
      : Math.max(high, sma50) + atrVal * cfg.slAtrBuffer;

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
    name: "SMA50 Swing Pullback",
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
    confidence: 0.78,
    reasons: [isLong ? "SMA50_PULLBACK_LONG" : "SMA50_PULLBACK_SHORT"],
    metadata: { sma50, sma200, atr: atrVal },
  };
}

export function createSwingPullback50Descriptor(
  patch?: SwingPullback50ConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_PULLBACK_50",
    name: "SMA50 Swing Pullback",
    category: "SWING",
    group: "PULLBACK",
    timeframes: ["1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingPullback50(ctx, patch),
  };
}
