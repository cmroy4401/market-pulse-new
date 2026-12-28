// src/STRATEGIES_LIB/INTRADAY/PULLBACK/FIB_RETRACE.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/PULLBACK/FIB_RETRACE.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Fibonacci 0.50-0.618 retracement pullback-and-reclaim
 *   signals off causally confirmed `swingPoints` impulse legs (`swl -> swh`
 *   for LONG, `swh -> swl` for SHORT) without breaching 0.786/origin, gated
 *   by ATR impulse size, IST EOD cutoff, and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `FibRetraceConfigPatch`
 *
 * EXPORTS:
 *   - Types: FibRetraceConfig, FibRetraceConfigPatch
 *   - Constants: DEFAULT_FIB_RETRACE_CONFIG
 *   - Functions: evaluateFibRetrace, createFibRetraceDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`swingPoints`, `atr`, `sliceFeatureFrame`,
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
  sliceFeatureFrame,
  swingPoints,
} from "../../CORE";

export interface FibRetraceConfig {
  readonly pivotK: number;
  readonly minImpulseAtr: number;
  readonly fibMin: number;
  readonly fibMax: number;
  readonly fibInvalidation: number;
  readonly tolAtr: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface FibRetraceConfigPatch {
  readonly pivotK?: number;
  readonly minImpulseAtr?: number;
  readonly fibMin?: number;
  readonly fibMax?: number;
  readonly fibInvalidation?: number;
  readonly tolAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_FIB_RETRACE_CONFIG: FibRetraceConfig = Object.freeze({
  pivotK: 3,
  minImpulseAtr: 2.0,
  fibMin: 0.5,
  fibMax: 0.618,
  fibInvalidation: 0.786,
  tolAtr: 0.25,
  slAtrBuffer: 0.2,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  swingTarget: number,
  cfg: FibRetraceConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  const structDist = Math.abs(swingTarget - entry);
  const t1Dist = Math.max(risk * cfg.t1R, structDist);
  const t2Dist = Math.max(risk * cfg.t2R, t1Dist + 0.5 * risk);
  const t3Dist = Math.max(risk * cfg.t3R, t2Dist + 0.5 * risk);
  return [
    { label: "T1", price: entry + sign * t1Dist, rr: t1Dist / risk },
    { label: "T2", price: entry + sign * t2Dist, rr: t2Dist / risk },
    { label: "T3", price: entry + sign * t3Dist, rr: t3Dist / risk },
  ];
}

export function evaluateFibRetrace(
  ctx: StrategyContext,
  patch?: FibRetraceConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "FIB_RETRACE";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  const cfg: FibRetraceConfig = { ...DEFAULT_FIB_RETRACE_CONFIG, ...patch };
  const k = Math.max(1, Math.trunc(cfg.pivotK));
  if (len < k * 2 + 15) {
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
  const atrVal = atr(sliced, 14)[barIndex];
  if (!Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "ATR_UNAVAILABLE" };
  }

  const swings = swingPoints(sliced, k, k);
  let lastSwlIdx = -1;
  let lastSwlPrice = NaN;
  let lastSwhIdx = -1;
  let lastSwhPrice = NaN;
  let prevSwl = NaN;
  let prevSwh = NaN;

  for (let i = k; i <= barIndex; i += 1) {
    const sl = swings.swl[i];
    if (Number.isFinite(sl) && sl !== prevSwl) {
      lastSwlIdx = Math.max(0, i - k);
      lastSwlPrice = sl;
      prevSwl = sl;
    }
    const sh = swings.swh[i];
    if (Number.isFinite(sh) && sh !== prevSwh) {
      lastSwhIdx = Math.max(0, i - k);
      lastSwhPrice = sh;
      prevSwh = sh;
    }
  }

  if (lastSwlIdx < 0 || lastSwhIdx < 0) {
    return { kind: "NONE", id, asOfMs, reason: "SWINGS_UNAVAILABLE" };
  }

  const open = sliced.open[barIndex];
  const close = sliced.close[barIndex];
  const low = sliced.low[barIndex];
  const high = sliced.high[barIndex];
  const tol = atrVal * cfg.tolAtr;

  let isLong = false;
  let isShort = false;
  let fibInvalidLevel = NaN;
  let swingTarget = NaN;

  if (lastSwlIdx < lastSwhIdx) {
    const legSpan = lastSwhPrice - lastSwlPrice;
    if (legSpan >= atrVal * cfg.minImpulseAtr) {
      const zoneTop = lastSwhPrice - legSpan * cfg.fibMin + tol;
      const zoneBot = lastSwhPrice - legSpan * cfg.fibMax - tol;
      const invLevel = lastSwhPrice - legSpan * cfg.fibInvalidation;
      const touchedZone = low <= zoneTop && high >= zoneBot;
      const heldOrigin = low > invLevel && low > lastSwlPrice;
      if (touchedZone && heldOrigin && close > open && close >= zoneBot) {
        isLong = true;
        fibInvalidLevel = invLevel;
        swingTarget = lastSwhPrice;
      }
    }
  } else if (lastSwhIdx < lastSwlIdx) {
    const legSpan = lastSwhPrice - lastSwlPrice;
    if (legSpan >= atrVal * cfg.minImpulseAtr) {
      const zoneBot = lastSwlPrice + legSpan * cfg.fibMin - tol;
      const zoneTop = lastSwlPrice + legSpan * cfg.fibMax + tol;
      const invLevel = lastSwlPrice + legSpan * cfg.fibInvalidation;
      const touchedZone = high >= zoneBot && low <= zoneTop;
      const heldOrigin = high < invLevel && high < lastSwhPrice;
      if (touchedZone && heldOrigin && close < open && close <= zoneTop) {
        isShort = true;
        fibInvalidLevel = invLevel;
        swingTarget = lastSwlPrice;
      }
    }
  }

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_FIB_RETRACE_SETUP" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(low, fibInvalidLevel) - atrVal * cfg.slAtrBuffer
      : Math.max(high, fibInvalidLevel) + atrVal * cfg.slAtrBuffer;

  const minRR = ctx.minStructuralRR ?? frame.config.minStructuralRR;
  const targets = buildTargets(direction, entry, protectedSl, swingTarget, cfg);
  if (
    !hasValidStructuralRR(direction, entry, protectedSl, targets[0].price, minRR)
  ) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_STRUCTURAL_RR" };
  }

  const risk = Math.abs(entry - protectedSl);
  return {
    kind: "SIGNAL",
    id,
    name: "Fib 0.5-0.618 Retrace",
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
    reasons: [direction === "LONG" ? "FIB_LONG_RETRACE" : "FIB_SHORT_RETRACE"],
    metadata: { lastSwlPrice, lastSwhPrice, fibInvalidLevel, atr: atrVal },
  };
}

export function createFibRetraceDescriptor(
  patch?: FibRetraceConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "FIB_RETRACE",
    name: "Fib 0.5-0.618 Retrace",
    category: "INTRADAY",
    group: "PULLBACK",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateFibRetrace(ctx, patch),
  };
}
