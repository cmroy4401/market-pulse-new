// src/STRATEGIES_LIB/INTRADAY/REVERSAL/FAILED_BREAKOUT.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/REVERSAL/FAILED_BREAKOUT.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric failed-breakout / liquidity-sweep reversal signals
 *   (`LONG` sweep below PDL/OR low + reclaim; `SHORT` sweep above PDH/OR high
 *   + reclaim) using `prevDayLevels` (`pdh`, `pdl`, `pdc`) and `openingRange`
 *   (`or15h`, `or15l`, `or30h`, `or30l`) strictly causally up to `ctx.evalIndex`.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `FailedBreakoutConfigPatch`
 *
 * EXPORTS:
 *   - Types: FailedBreakoutConfig, FailedBreakoutConfigPatch
 *   - Constants: DEFAULT_FAILED_BREAKOUT_CONFIG
 *   - Functions: evaluateFailedBreakout, createFailedBreakoutDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`openingRange`, `prevDayLevels`, `atr`,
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
  hasValidStructuralRR,
  openingRange,
  prevDayLevels,
  sliceFeatureFrame,
} from "../../CORE";

export interface FailedBreakoutConfig {
  readonly lookbackBars: number;
  readonly minBodyToRange: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface FailedBreakoutConfigPatch {
  readonly lookbackBars?: number;
  readonly minBodyToRange?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_FAILED_BREAKOUT_CONFIG: FailedBreakoutConfig =
  Object.freeze({
    lookbackBars: 4,
    minBodyToRange: 0.45,
    slAtrBuffer: 0.25,
    t1R: 1.5,
    t2R: 2.25,
    t3R: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  targetAnchor: number,
  cfg: FailedBreakoutConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  const structDist = Math.abs(targetAnchor - entry);
  const t1Dist = Math.max(risk * cfg.t1R, structDist);
  const t2Dist = Math.max(risk * cfg.t2R, t1Dist + 0.5 * risk);
  const t3Dist = Math.max(risk * cfg.t3R, t2Dist + 0.5 * risk);
  return [
    { label: "T1", price: entry + sign * t1Dist, rr: t1Dist / risk },
    { label: "T2", price: entry + sign * t2Dist, rr: t2Dist / risk },
    { label: "T3", price: entry + sign * t3Dist, rr: t3Dist / risk },
  ];
}

export function evaluateFailedBreakout(
  ctx: StrategyContext,
  patch?: FailedBreakoutConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "FAILED_BREAKOUT";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len < 3) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  const minIst = frame.istMinutes[barIndex];
  if (minIst < 0 || minIst >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: FailedBreakoutConfig = {
    ...DEFAULT_FAILED_BREAKOUT_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const prev = prevDayLevels(sliced);
  const or = openingRange(sliced);
  const atrVal = atr(sliced, 14)[barIndex];
  if (!Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "ATR_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const open = sliced.open[barIndex];
  const high = sliced.high[barIndex];
  const low = sliced.low[barIndex];
  const range = high - low;
  if (range <= 0 || Math.abs(close - open) / range < cfg.minBodyToRange) {
    return { kind: "NONE", id, asOfMs, reason: "WEAK_REJECTION_BODY" };
  }

  const lookStart = Math.max(0, barIndex - Math.max(1, Math.trunc(cfg.lookbackBars)));
  const sessionKey = sliced.istDayKeys[barIndex];
  let sweepHigh = high;
  let sweepLow = low;
  let sweptUpper = false;
  let sweptLower = false;

  const upperRaw = [prev.pdh[barIndex]];
  const lowerRaw = [prev.pdl[barIndex]];
  if (minIst >= 570) {
    upperRaw.push(or.or15h[barIndex]);
    lowerRaw.push(or.or15l[barIndex]);
  }
  if (minIst >= 585) {
    upperRaw.push(or.or30h[barIndex]);
    lowerRaw.push(or.or30l[barIndex]);
  }
  const upperCandidates = upperRaw.filter((v) => Number.isFinite(v));
  const lowerCandidates = lowerRaw.filter((v) => Number.isFinite(v));

  for (let i = lookStart; i <= barIndex; i += 1) {
    if (sliced.validMask[i] !== 1 || sessionKey <= 0 || sliced.istDayKeys[i] !== sessionKey) {
      continue;
    }
    if (sliced.high[i] > sweepHigh) sweepHigh = sliced.high[i];
    if (sliced.low[i] < sweepLow) sweepLow = sliced.low[i];
    for (let u = 0; u < upperCandidates.length; u += 1) {
      if (sliced.high[i] > upperCandidates[u]) sweptUpper = true;
    }
    for (let l = 0; l < lowerCandidates.length; l += 1) {
      if (sliced.low[i] < lowerCandidates[l]) sweptLower = true;
    }
  }

  const upperRef = upperCandidates.length > 0 ? Math.min(...upperCandidates) : NaN;
  const lowerRef = lowerCandidates.length > 0 ? Math.max(...lowerCandidates) : NaN;

  const isShort =
    sweptUpper &&
    Number.isFinite(upperRef) &&
    close < upperRef &&
    close < open;
  const isLong =
    sweptLower &&
    Number.isFinite(lowerRef) &&
    close > lowerRef &&
    close > open;

  if ((!isLong && !isShort) || (isLong && isShort)) {
    return { kind: "NONE", id, asOfMs, reason: "NO_FAILED_BREAKOUT" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? sweepLow - atrVal * cfg.slAtrBuffer
      : sweepHigh + atrVal * cfg.slAtrBuffer;

  const fallbackAnchor =
    direction === "LONG"
      ? Number.isFinite(upperRef)
        ? upperRef
        : prev.pdc[barIndex]
      : Number.isFinite(lowerRef)
        ? lowerRef
        : prev.pdc[barIndex];
  const anchor =
    Number.isFinite(fallbackAnchor) && fallbackAnchor > 0
      ? fallbackAnchor
      : entry + (direction === "LONG" ? atrVal * 2 : -atrVal * 2);

  const minRR = ctx.minStructuralRR ?? frame.config.minStructuralRR;
  const targets = buildTargets(direction, entry, protectedSl, anchor, cfg);
  if (
    !hasValidStructuralRR(direction, entry, protectedSl, targets[0].price, minRR)
  ) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_STRUCTURAL_RR" };
  }

  const risk = Math.abs(entry - protectedSl);
  return {
    kind: "SIGNAL",
    id,
    name: "Failed Breakout Sweep",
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
    reasons: [direction === "LONG" ? "FAILED_BREAKDOWN_LONG" : "FAILED_BREAKOUT_SHORT"],
    metadata: { sweepHigh, sweepLow, atr: atrVal },
  };
}

export function createFailedBreakoutDescriptor(
  patch?: FailedBreakoutConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "FAILED_BREAKOUT",
    name: "Failed Breakout Sweep",
    category: "INTRADAY",
    group: "REVERSAL",
    timeframes: ["3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateFailedBreakout(ctx, patch),
  };
}
