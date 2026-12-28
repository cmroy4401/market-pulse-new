// src/STRATEGIES_LIB/SWING/PULLBACK/SWING_ENGULFING_EMA.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/PULLBACK/SWING_ENGULFING_EMA.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Engulfing @ EMA20 swing pullback signals using
 *   `bullEngulf` / `bearEngulf` with `(sliced, atrSeries, { respectSessionBreaks: false })`,
 *   symmetric ATR touch bands around `ema(20)`, and structural R:R gates.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingEngulfingEmaConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingEngulfingEmaConfig, SwingEngulfingEmaConfigPatch
 *   - Constants: DEFAULT_SWING_ENGULFING_EMA_CONFIG
 *   - Functions: evaluateSwingEngulfingEma, createSwingEngulfingEmaDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`bullEngulf`, `bearEngulf`, `ema`, `sma`, `atr`,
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
  bearEngulf,
  bullEngulf,
  ema,
  hasValidStructuralRR,
  sliceFeatureFrame,
  sma,
} from "../../CORE";

export interface SwingEngulfingEmaConfig {
  readonly emaPeriod: number;
  readonly smaMidPeriod: number;
  readonly smaSlowPeriod: number;
  readonly touchTolAtr: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface SwingEngulfingEmaConfigPatch {
  readonly emaPeriod?: number;
  readonly smaMidPeriod?: number;
  readonly smaSlowPeriod?: number;
  readonly touchTolAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_SWING_ENGULFING_EMA_CONFIG: SwingEngulfingEmaConfig =
  Object.freeze({
    emaPeriod: 20,
    smaMidPeriod: 50,
    smaSlowPeriod: 200,
    touchTolAtr: 0.5,
    slAtrBuffer: 0.3,
    t1R: 1.5,
    t2R: 2.5,
    t3R: 4.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingEngulfingEmaConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R, allocationPct: 25 },
  ];
}

export function evaluateSwingEngulfingEma(
  ctx: StrategyContext,
  patch?: SwingEngulfingEmaConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_ENGULFING_EMA";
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

  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const cfg: SwingEngulfingEmaConfig = {
    ...DEFAULT_SWING_ENGULFING_EMA_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const atrSeries = atr(sliced, 14);
  const atrVal = atrSeries[barIndex];
  const ema20Val = ema(sliced.close, cfg.emaPeriod)[barIndex];
  const sma50Val = sma(sliced.close, cfg.smaMidPeriod)[barIndex];
  const sma200Val = sma(sliced.close, cfg.smaSlowPeriod)[barIndex];

  if (
    !Number.isFinite(atrVal) ||
    atrVal <= 0 ||
    !Number.isFinite(ema20Val) ||
    !Number.isFinite(sma50Val) ||
    !Number.isFinite(sma200Val)
  ) {
    return { kind: "NONE", id, asOfMs, reason: "INDICATORS_UNAVAILABLE" };
  }

  const bullFlags = bullEngulf(sliced, atrSeries, { respectSessionBreaks: false });
  const bearFlags = bearEngulf(sliced, atrSeries, { respectSessionBreaks: false });

  const close = sliced.close[barIndex];
  const low = sliced.low[barIndex];
  const high = sliced.high[barIndex];
  const tol = cfg.touchTolAtr * atrVal;

  const isUptrend = close > sma200Val && sma50Val >= sma200Val && ema20Val >= sma50Val;
  const isDowntrend = close < sma200Val && sma50Val <= sma200Val && ema20Val <= sma50Val;

  const isLong =
    isUptrend &&
    bullFlags[barIndex] === 1 &&
    low <= ema20Val + tol &&
    close >= ema20Val;
  const isShort =
    isDowntrend &&
    bearFlags[barIndex] === 1 &&
    high >= ema20Val - tol &&
    close <= ema20Val;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_SWING_ENGULFING_EMA" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const prevLow = barIndex > 0 ? sliced.low[barIndex - 1] : low;
  const prevHigh = barIndex > 0 ? sliced.high[barIndex - 1] : high;
  const protectedSl =
    direction === "LONG"
      ? Math.min(low, prevLow) - cfg.slAtrBuffer * atrVal
      : Math.max(high, prevHigh) + cfg.slAtrBuffer * atrVal;

  const risk = Math.abs(entry - protectedSl);
  if (!Number.isFinite(protectedSl) || risk <= 0) {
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
    name: "Engulfing @ EMA20 (Swing)",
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
    reasons: [isLong ? "BULL_ENGULF_EMA20_SWING" : "BEAR_ENGULF_EMA20_SWING"],
    metadata: { ema20: ema20Val, sma50: sma50Val, sma200: sma200Val, atr: atrVal },
  };
}

export function createSwingEngulfingEmaDescriptor(
  patch?: SwingEngulfingEmaConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_ENGULFING_EMA",
    name: "Engulfing @ EMA20 (Swing)",
    category: "SWING",
    group: "PULLBACK",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingEngulfingEma(ctx, patch),
  };
}
