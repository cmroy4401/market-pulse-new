// src/STRATEGIES_LIB/INTRADAY/VWAP/VWAP_TREND_HOLD.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/VWAP/VWAP_TREND_HOLD.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric multi-bar `sessionVwap` acceptance and continuation
 *   signals (`minHoldBars` consecutive closes on one side of VWAP, shallow
 *   pullback holding VWAP, and `adx` trend filter) strictly causally up to
 *   `ctx.evalIndex`, with ATR structural stops and R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `VwapTrendHoldConfigPatch`
 *
 * EXPORTS:
 *   - Types: VwapTrendHoldConfig, VwapTrendHoldConfigPatch
 *   - Constants: DEFAULT_VWAP_TREND_HOLD_CONFIG
 *   - Functions: evaluateVwapTrendHold, createVwapTrendHoldDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`sessionVwap`, `adx`, `atr`, `sliceFeatureFrame`,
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
  adx,
  atr,
  hasValidStructuralRR,
  sessionVwap,
  sliceFeatureFrame,
} from "../../CORE";

export interface VwapTrendHoldConfig {
  readonly minHoldBars: number;
  readonly minAdx: number;
  readonly pullbackAtrBand: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface VwapTrendHoldConfigPatch {
  readonly minHoldBars?: number;
  readonly minAdx?: number;
  readonly pullbackAtrBand?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_VWAP_TREND_HOLD_CONFIG: VwapTrendHoldConfig =
  Object.freeze({
    minHoldBars: 4,
    minAdx: 18,
    pullbackAtrBand: 0.4,
    slAtrBuffer: 0.25,
    t1R: 1.5,
    t2R: 2.25,
    t3R: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: VwapTrendHoldConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateVwapTrendHold(
  ctx: StrategyContext,
  patch?: VwapTrendHoldConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "VWAP_TREND_HOLD";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len < 16) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: VwapTrendHoldConfig = {
    ...DEFAULT_VWAP_TREND_HOLD_CONFIG,
    ...patch,
  };
  const holdBars = Math.max(2, Math.trunc(cfg.minHoldBars));
  if (barIndex + 1 < holdBars) {
    return { kind: "NONE", id, asOfMs, reason: "INSUFFICIENT_HOLD_BARS" };
  }

  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const vwap = sessionVwap(sliced);
  const adxVal = adx(sliced, 14).adx[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];
  if (!Number.isFinite(vwap[barIndex]) || !Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "VWAP_ATR_UNAVAILABLE" };
  }
  if (!Number.isFinite(adxVal) || adxVal < cfg.minAdx) {
    return { kind: "NONE", id, asOfMs, reason: "ADX_BELOW_THRESHOLD" };
  }

  const sessionKey = sliced.istDayKeys[barIndex];
  let heldAbove = sessionKey > 0;
  let heldBelow = sessionKey > 0;
  let touchedBand = false;
  const band = atrVal * cfg.pullbackAtrBand;

  for (let i = barIndex - holdBars + 1; i <= barIndex; i += 1) {
    if (sliced.validMask[i] !== 1 || sliced.istDayKeys[i] !== sessionKey) {
      heldAbove = false;
      heldBelow = false;
      break;
    }
    const v = vwap[i];
    const c = sliced.close[i];
    const l = sliced.low[i];
    const h = sliced.high[i];
    if (!Number.isFinite(v)) {
      heldAbove = false;
      heldBelow = false;
      break;
    }
    if (c <= v) heldAbove = false;
    if (c >= v) heldBelow = false;
    if (l <= v + band && h >= v - band) touchedBand = true;
  }

  const close = sliced.close[barIndex];
  const open = sliced.open[barIndex];
  const isLong = heldAbove && touchedBand && close > open;
  const isShort = heldBelow && touchedBand && close < open;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_VWAP_TREND_HOLD" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const vCurr = vwap[barIndex];
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(sliced.low[barIndex], vCurr) - atrVal * cfg.slAtrBuffer
      : Math.max(sliced.high[barIndex], vCurr) + atrVal * cfg.slAtrBuffer;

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
    name: "VWAP Trend Hold",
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
    confidence: 0.77,
    reasons: [direction === "LONG" ? "VWAP_HOLD_LONG" : "VWAP_HOLD_SHORT"],
    metadata: { vwap: vCurr, adx: adxVal, holdBars },
  };
}

export function createVwapTrendHoldDescriptor(
  patch?: VwapTrendHoldConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "VWAP_TREND_HOLD",
    name: "VWAP Trend Hold",
    category: "INTRADAY",
    group: "VWAP",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateVwapTrendHold(ctx, patch),
  };
}
