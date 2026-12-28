// src/STRATEGIES_LIB/INTRADAY/MOMENTUM/VWAP_PULLBACK.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/VWAP_PULLBACK.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric intraday `sessionVwap` pullback-and-reclaim signals
 *   after establishing distance from VWAP, strictly causally up to
 *   `ctx.evalIndex`, safe for zero-volume spot indices with R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `VwapPullbackConfigPatch`
 *
 * EXPORTS:
 *   - Types: VwapPullbackConfig, VwapPullbackConfigPatch
 *   - Constants: DEFAULT_VWAP_PULLBACK_CONFIG
 *   - Functions: evaluateVwapPullback, createVwapPullbackDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`sessionVwap`, `atr`, `sliceFeatureFrame`,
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
  hasValidStructuralRR,
  sessionVwap,
  sliceFeatureFrame,
} from "../../CORE";

export interface VwapPullbackConfig {
  readonly priorExtensionAtr: number;
  readonly bandAtr: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface VwapPullbackConfigPatch {
  readonly priorExtensionAtr?: number;
  readonly bandAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_VWAP_PULLBACK_CONFIG: VwapPullbackConfig = Object.freeze({
  priorExtensionAtr: 0.9,
  bandAtr: 0.35,
  slAtrBuffer: 0.25,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: VwapPullbackConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateVwapPullback(
  ctx: StrategyContext,
  patch?: VwapPullbackConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "VWAP_PULLBACK";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len < 16) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  if (barIndex < 1) return { kind: "NONE", id, asOfMs: frame.timestampsMs[barIndex] ?? 0, reason: "INSUFFICIENT_BARS" };
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: VwapPullbackConfig = { ...DEFAULT_VWAP_PULLBACK_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const vwapSeries = sessionVwap(sliced);
  const atrVal = atr(sliced, 14)[barIndex];
  const vwapCurr = vwapSeries[barIndex];
  if (!Number.isFinite(vwapCurr) || !Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "VWAP_ATR_UNAVAILABLE" };
  }

  const lookStart = Math.max(0, barIndex - 8);
  const sessionKey = sliced.istDayKeys[barIndex];
  let maxExtUp = 0;
  let maxExtDn = 0;
  for (let i = lookStart; i < barIndex; i += 1) {
    if (sliced.validMask[i] !== 1 || sessionKey <= 0 || sliced.istDayKeys[i] !== sessionKey) {
      continue;
    }
    const v = vwapSeries[i];
    if (!Number.isFinite(v)) continue;
    const diff = sliced.close[i] - v;
    if (diff > maxExtUp) maxExtUp = diff;
    if (-diff > maxExtDn) maxExtDn = -diff;
  }

  const close = sliced.close[barIndex];
  const open = sliced.open[barIndex];
  const low = sliced.low[barIndex];
  const high = sliced.high[barIndex];
  const band = atrVal * cfg.bandAtr;

  const isLong =
    maxExtUp >= atrVal * cfg.priorExtensionAtr &&
    low <= vwapCurr + band &&
    close > vwapCurr &&
    close > open;
  const isShort =
    maxExtDn >= atrVal * cfg.priorExtensionAtr &&
    high >= vwapCurr - band &&
    close < vwapCurr &&
    close < open;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_VWAP_PULLBACK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(low, vwapCurr) - atrVal * cfg.slAtrBuffer
      : Math.max(high, vwapCurr) + atrVal * cfg.slAtrBuffer;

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
    name: "VWAP Pullback Reclaim",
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
    reasons: [direction === "LONG" ? "VWAP_PULLBACK_LONG" : "VWAP_PULLBACK_SHORT"],
    metadata: { vwap: vwapCurr, atr: atrVal },
  };
}

export function createVwapPullbackDescriptor(
  patch?: VwapPullbackConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "VWAP_PULLBACK",
    name: "VWAP Pullback Reclaim",
    category: "INTRADAY",
    group: "MOMENTUM",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateVwapPullback(ctx, patch),
  };
}
