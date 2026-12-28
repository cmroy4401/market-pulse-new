// src/STRATEGIES_LIB/INTRADAY/VWAP/VWAP_PINCH_BREAK.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/VWAP/VWAP_PINCH_BREAK.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric VWAP + EMA9/EMA21 pinch compression breakouts where
 *   `ema(9)`, `ema(21)`, and `sessionVwap` converge within an ATR band for
 *   `minPinchBars` prior bars followed by a directional expansion close.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `VwapPinchBreakConfigPatch`
 *
 * EXPORTS:
 *   - Types: VwapPinchBreakConfig, VwapPinchBreakConfigPatch
 *   - Constants: DEFAULT_VWAP_PINCH_BREAK_CONFIG
 *   - Functions: evaluateVwapPinchBreak, createVwapPinchBreakDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`ema`, `sessionVwap`, `atr`, `sliceFeatureFrame`,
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
  sessionVwap,
  sliceFeatureFrame,
} from "../../CORE";

export interface VwapPinchBreakConfig {
  readonly fastEmaPeriod: number;
  readonly slowEmaPeriod: number;
  readonly pinchAtrMult: number;
  readonly minPinchBars: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface VwapPinchBreakConfigPatch {
  readonly fastEmaPeriod?: number;
  readonly slowEmaPeriod?: number;
  readonly pinchAtrMult?: number;
  readonly minPinchBars?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_VWAP_PINCH_BREAK_CONFIG: VwapPinchBreakConfig =
  Object.freeze({
    fastEmaPeriod: 9,
    slowEmaPeriod: 21,
    pinchAtrMult: 0.35,
    minPinchBars: 3,
    slAtrBuffer: 0.25,
    t1R: 1.5,
    t2R: 2.25,
    t3R: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: VwapPinchBreakConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateVwapPinchBreak(
  ctx: StrategyContext,
  patch?: VwapPinchBreakConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "VWAP_PINCH_BREAK";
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

  const cfg: VwapPinchBreakConfig = {
    ...DEFAULT_VWAP_PINCH_BREAK_CONFIG,
    ...patch,
  };
  const pinchBars = Math.max(1, Math.trunc(cfg.minPinchBars));
  if (barIndex < pinchBars) {
    return { kind: "NONE", id, asOfMs, reason: "INSUFFICIENT_PINCH_HISTORY" };
  }

  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const ema9 = ema(sliced.close, cfg.fastEmaPeriod);
  const ema21 = ema(sliced.close, cfg.slowEmaPeriod);
  const vwap = sessionVwap(sliced);
  const atrSeries = atr(sliced, 14);
  const atrVal = atrSeries[barIndex];
  if (!Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "ATR_UNAVAILABLE" };
  }

  const sessionKey = sliced.istDayKeys[barIndex];
  if (sessionKey <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_SESSION_KEY" };
  }

  let pinchHigh = -Infinity;
  let pinchLow = Infinity;
  for (let i = barIndex - pinchBars; i < barIndex; i += 1) {
    if (sliced.validMask[i] !== 1 || sliced.istDayKeys[i] !== sessionKey) {
      return { kind: "NONE", id, asOfMs, reason: "CROSS_SESSION_PINCH" };
    }
    const f = ema9[i];
    const s = ema21[i];
    const v = vwap[i];
    const a = atrSeries[i];
    if (
      !Number.isFinite(f) ||
      !Number.isFinite(s) ||
      !Number.isFinite(v) ||
      !Number.isFinite(a) ||
      a <= 0
    ) {
      return { kind: "NONE", id, asOfMs, reason: "PINCH_DATA_UNAVAILABLE" };
    }
    const maxSpread = a * cfg.pinchAtrMult;
    if (
      Math.abs(f - v) > maxSpread ||
      Math.abs(s - v) > maxSpread ||
      Math.abs(f - s) > maxSpread
    ) {
      return { kind: "NONE", id, asOfMs, reason: "NO_PRIOR_PINCH" };
    }
    const hi = Math.max(f, s, v, sliced.high[i]);
    const lo = Math.min(f, s, v, sliced.low[i]);
    if (hi > pinchHigh) pinchHigh = hi;
    if (lo < pinchLow) pinchLow = lo;
  }

  const close = sliced.close[barIndex];
  const fCurr = ema9[barIndex];
  const sCurr = ema21[barIndex];
  const vCurr = vwap[barIndex];
  if (!Number.isFinite(fCurr) || !Number.isFinite(sCurr) || !Number.isFinite(vCurr)) {
    return { kind: "NONE", id, asOfMs, reason: "PINCH_DATA_UNAVAILABLE" };
  }

  const isLong =
    close > pinchHigh &&
    close > vCurr &&
    fCurr >= sCurr;
  const isShort =
    close < pinchLow &&
    close < vCurr &&
    fCurr <= sCurr;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_PINCH_BREAKOUT" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? pinchLow - atrVal * cfg.slAtrBuffer
      : pinchHigh + atrVal * cfg.slAtrBuffer;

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
    name: "VWAP Pinch Breakout",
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
    reasons: [direction === "LONG" ? "VWAP_PINCH_LONG" : "VWAP_PINCH_SHORT"],
    metadata: { pinchHigh, pinchLow, vwap: vCurr },
  };
}

export function createVwapPinchBreakDescriptor(
  patch?: VwapPinchBreakConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "VWAP_PINCH_BREAK",
    name: "VWAP Pinch Breakout",
    category: "INTRADAY",
    group: "VWAP",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateVwapPinchBreak(ctx, patch),
  };
}
