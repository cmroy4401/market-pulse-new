// src/STRATEGIES_LIB/SWING/PULLBACK/SWING_PULLBACK_20.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/PULLBACK/SWING_PULLBACK_20.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric dynamic pullback-and-reclaim swing signals to
 *   `ema(sliced.close, 20)` inside an established `ema(20)`/`ema(50)` and
 *   `sma(200)` trend, strictly causal with structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingPullback20ConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingPullback20Config, SwingPullback20ConfigPatch
 *   - Constants: DEFAULT_SWING_PULLBACK_20_CONFIG
 *   - Functions: evaluateSwingPullback20, createSwingPullback20Descriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`ema`, `sma`, `atr`, `sliceFeatureFrame`,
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
import { atr, ema, hasValidStructuralRR, sliceFeatureFrame, sma } from "../../CORE";

export interface SwingPullback20Config {
  readonly fastEmaPeriod: number;
  readonly slowEmaPeriod: number;
  readonly trendSmaPeriod: number;
  readonly touchTolAtr: number;
  readonly slAtrBuffer: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingPullback20ConfigPatch {
  readonly fastEmaPeriod?: number;
  readonly slowEmaPeriod?: number;
  readonly trendSmaPeriod?: number;
  readonly touchTolAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_PULLBACK_20_CONFIG: SwingPullback20Config =
  Object.freeze({
    fastEmaPeriod: 20,
    slowEmaPeriod: 50,
    trendSmaPeriod: 200,
    touchTolAtr: 0.35,
    slAtrBuffer: 0.25,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingPullback20Config
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingPullback20(
  ctx: StrategyContext,
  patch?: SwingPullback20ConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_PULLBACK_20";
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

  const cfg: SwingPullback20Config = {
    ...DEFAULT_SWING_PULLBACK_20_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const ema20 = ema(sliced.close, cfg.fastEmaPeriod)[barIndex];
  const ema50 = ema(sliced.close, cfg.slowEmaPeriod)[barIndex];
  const sma200 = sma(sliced.close, cfg.trendSmaPeriod)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  if (
    !Number.isFinite(ema20) ||
    !Number.isFinite(ema50) ||
    !Number.isFinite(sma200) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "INDICATORS_UNAVAILABLE" };
  }

  const tol = atrVal * cfg.touchTolAtr;
  const open = sliced.open[barIndex];
  const close = sliced.close[barIndex];
  const low = sliced.low[barIndex];
  const high = sliced.high[barIndex];

  const isLong =
    ema20 > ema50 &&
    close > sma200 &&
    low <= ema20 + tol &&
    close > ema20 &&
    close > open;
  const isShort =
    ema20 < ema50 &&
    close < sma200 &&
    high >= ema20 - tol &&
    close < ema20 &&
    close < open;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_EMA20_PULLBACK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(low, ema20) - atrVal * cfg.slAtrBuffer
      : Math.max(high, ema20) + atrVal * cfg.slAtrBuffer;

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
    name: "EMA20 Swing Pullback",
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
    confidence: 0.77,
    reasons: [isLong ? "EMA20_PULLBACK_LONG" : "EMA20_PULLBACK_SHORT"],
    metadata: { ema20, ema50, sma200, atr: atrVal },
  };
}

export function createSwingPullback20Descriptor(
  patch?: SwingPullback20ConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_PULLBACK_20",
    name: "EMA20 Swing Pullback",
    category: "SWING",
    group: "PULLBACK",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingPullback20(ctx, patch),
  };
}
