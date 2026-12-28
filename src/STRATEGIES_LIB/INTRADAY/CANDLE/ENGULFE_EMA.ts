// src/STRATEGIES_LIB/INTRADAY/CANDLE/ENGULFE_EMA.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/CANDLE/ENGULFE_EMA.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric bullish/bearish engulfing reversal/continuation
 *   signals (`bullEngulf` / `bearEngulf` from `../../CORE`) at dynamic EMA
 *   pullback zones strictly causally up to `ctx.evalIndex`, enforcing ATR
 *   zone proximity, IST session cutoff, and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `EngulfeEmaConfigPatch`
 *
 * EXPORTS:
 *   - Types: EngulfeEmaConfig, EngulfeEmaConfigPatch
 *   - Constants: DEFAULT_ENGULFE_EMA_CONFIG
 *   - Functions: evaluateEngulfeEma, createEngulfeEmaDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`bullEngulf`, `bearEngulf`, `ema`, `atr`,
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
  atr,
  bearEngulf,
  bullEngulf,
  ema,
  hasValidStructuralRR,
  sliceFeatureFrame,
} from "../../CORE";

export interface EngulfeEmaConfig {
  readonly fastEmaPeriod: number;
  readonly slowEmaPeriod: number;
  readonly pullbackAtrBand: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface EngulfeEmaConfigPatch {
  readonly fastEmaPeriod?: number;
  readonly slowEmaPeriod?: number;
  readonly pullbackAtrBand?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_ENGULFE_EMA_CONFIG: EngulfeEmaConfig = Object.freeze({
  fastEmaPeriod: 9,
  slowEmaPeriod: 21,
  pullbackAtrBand: 0.75,
  slAtrBuffer: 0.2,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: EngulfeEmaConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateEngulfeEma(
  ctx: StrategyContext,
  patch?: EngulfeEmaConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "ENGULFE_EMA";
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

  const cfg: EngulfeEmaConfig = { ...DEFAULT_ENGULFE_EMA_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const fastEma = ema(sliced.close, cfg.fastEmaPeriod)[barIndex];
  const slowEma = ema(sliced.close, cfg.slowEmaPeriod)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  if (
    !Number.isFinite(fastEma) ||
    !Number.isFinite(slowEma) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "EMA_ATR_UNAVAILABLE" };
  }

  const bullFlags = bullEngulf(sliced);
  const bearFlags = bearEngulf(sliced);
  const close = sliced.close[barIndex];
  const low = sliced.low[barIndex];
  const high = sliced.high[barIndex];
  const band = atrVal * cfg.pullbackAtrBand;

  const isLong =
    bullFlags[barIndex] === 1 &&
    fastEma >= slowEma &&
    close > fastEma &&
    low <= fastEma + band;
  const isShort =
    bearFlags[barIndex] === 1 &&
    fastEma <= slowEma &&
    close < fastEma &&
    high >= fastEma - band;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_ENGULF_EMA_SETUP" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const prevLow = barIndex > 0 ? sliced.low[barIndex - 1] : low;
  const prevHigh = barIndex > 0 ? sliced.high[barIndex - 1] : high;
  const structLow = Math.min(low, prevLow);
  const structHigh = Math.max(high, prevHigh);
  const protectedSl =
    direction === "LONG"
      ? structLow - atrVal * cfg.slAtrBuffer
      : structHigh + atrVal * cfg.slAtrBuffer;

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
    name: "Engulfing EMA Pullback",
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
    reasons: [direction === "LONG" ? "BULL_ENGULF_EMA" : "BEAR_ENGULF_EMA"],
    metadata: { fastEma, slowEma, atr: atrVal },
  };
}

export function createEngulfeEmaDescriptor(
  patch?: EngulfeEmaConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "ENGULFE_EMA",
    name: "Engulfing EMA Pullback",
    category: "INTRADAY",
    group: "CANDLE",
    timeframes: ["3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateEngulfeEma(ctx, patch),
  };
}
