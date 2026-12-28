// src/STRATEGIES_LIB/INTRADAY/PULLBACK/SWING_LEG_PULLBACK.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/PULLBACK/SWING_LEG_PULLBACK.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Higher-High/Higher-Low (`LONG`) and Lower-Low/
 *   Lower-High (`SHORT`) swing-leg continuation pullbacks using causally
 *   confirmed `swingPoints` (`swh`, `swl`) and `ema(20)`/`ema(50)` alignment
 *   strictly up to `ctx.evalIndex`, with structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingLegPullbackConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingLegPullbackConfig, SwingLegPullbackConfigPatch
 *   - Constants: DEFAULT_SWING_LEG_PULLBACK_CONFIG
 *   - Functions: evaluateSwingLegPullback, createSwingLegPullbackDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`swingPoints`, `ema`, `atr`, `sliceFeatureFrame`,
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
  ema,
  hasValidStructuralRR,
  sliceFeatureFrame,
  swingPoints,
} from "../../CORE";

export interface SwingLegPullbackConfig {
  readonly pivotK: number;
  readonly fastEmaPeriod: number;
  readonly slowEmaPeriod: number;
  readonly retestTolAtr: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface SwingLegPullbackConfigPatch {
  readonly pivotK?: number;
  readonly fastEmaPeriod?: number;
  readonly slowEmaPeriod?: number;
  readonly retestTolAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_SWING_LEG_PULLBACK_CONFIG: SwingLegPullbackConfig =
  Object.freeze({
    pivotK: 3,
    fastEmaPeriod: 20,
    slowEmaPeriod: 50,
    retestTolAtr: 0.35,
    slAtrBuffer: 0.25,
    t1R: 1.5,
    t2R: 2.25,
    t3R: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingLegPullbackConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateSwingLegPullback(
  ctx: StrategyContext,
  patch?: SwingLegPullbackConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_LEG_PULLBACK";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  const cfg: SwingLegPullbackConfig = {
    ...DEFAULT_SWING_LEG_PULLBACK_CONFIG,
    ...patch,
  };
  const k = Math.max(1, Math.trunc(cfg.pivotK));
  const minBars = Math.max(cfg.slowEmaPeriod + 1, cfg.fastEmaPeriod + 1, 15, k * 2 + 4);
  if (len < minBars) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };
  }

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const ema20 = ema(sliced.close, cfg.fastEmaPeriod)[barIndex];
  const ema50 = ema(sliced.close, cfg.slowEmaPeriod)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];
  if (
    !Number.isFinite(ema20) ||
    !Number.isFinite(ema50) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "EMA_ATR_UNAVAILABLE" };
  }

  const swings = swingPoints(sliced, k, k);
  const highs: number[] = [];
  const lows: number[] = [];
  let prevSwh = NaN;
  let prevSwl = NaN;
  for (let i = k; i <= barIndex; i += 1) {
    const sh = swings.swh[i];
    if (Number.isFinite(sh) && sh !== prevSwh) {
      highs.push(sh);
      prevSwh = sh;
    }
    const sl = swings.swl[i];
    if (Number.isFinite(sl) && sl !== prevSwl) {
      lows.push(sl);
      prevSwl = sl;
    }
  }
  if (highs.length < 2 || lows.length < 2) {
    return { kind: "NONE", id, asOfMs, reason: "INSUFFICIENT_SWINGS" };
  }

  const hPrev = highs[highs.length - 2];
  const hCurr = highs[highs.length - 1];
  const lPrev = lows[lows.length - 2];
  const lCurr = lows[lows.length - 1];

  const tol = atrVal * cfg.retestTolAtr;
  const open = sliced.open[barIndex];
  const close = sliced.close[barIndex];
  const low = sliced.low[barIndex];
  const high = sliced.high[barIndex];

  const isLongStructure = hCurr > hPrev && lCurr > lPrev && ema20 > ema50;
  const isShortStructure = hCurr < hPrev && lCurr < lPrev && ema20 < ema50;

  const isLong =
    isLongStructure &&
    low <= lCurr + tol &&
    close > lCurr &&
    close > open;
  const isShort =
    isShortStructure &&
    high >= hCurr - tol &&
    close < hCurr &&
    close < open;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_SWING_LEG_PULLBACK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(low, lCurr) - atrVal * cfg.slAtrBuffer
      : Math.max(high, hCurr) + atrVal * cfg.slAtrBuffer;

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
    name: "Swing Leg Pullback",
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
    reasons: [direction === "LONG" ? "HH_HL_PULLBACK_LONG" : "LL_LH_PULLBACK_SHORT"],
    metadata: { hPrev, hCurr, lPrev, lCurr, ema20, ema50 },
  };
}

export function createSwingLegPullbackDescriptor(
  patch?: SwingLegPullbackConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_LEG_PULLBACK",
    name: "Swing Leg Pullback",
    category: "INTRADAY",
    group: "PULLBACK",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingLegPullback(ctx, patch),
  };
}
