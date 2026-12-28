// src/STRATEGIES_LIB/INTRADAY/REVERSAL/PIVOT_REVERSAL.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/REVERSAL/PIVOT_REVERSAL.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric mean-reversion reversal signals off `cprPivots`
 *   (`r1`, `s1`, `cprTop`, `cprBot`, `pivot`) when price sweeps/touches an
 *   outer band and closes back inside with a rejection candle strictly causally
 *   up to `ctx.evalIndex`.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `PivotReversalConfigPatch`
 *
 * EXPORTS:
 *   - Types: PivotReversalConfig, PivotReversalConfigPatch
 *   - Constants: DEFAULT_PIVOT_REVERSAL_CONFIG
 *   - Functions: evaluatePivotReversal, createPivotReversalDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`cprPivots`, `atr`, `sliceFeatureFrame`,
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
  cprPivots,
  hasValidStructuralRR,
  sliceFeatureFrame,
} from "../../CORE";

export interface PivotReversalConfig {
  readonly touchToleranceAtr: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface PivotReversalConfigPatch {
  readonly touchToleranceAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_PIVOT_REVERSAL_CONFIG: PivotReversalConfig =
  Object.freeze({
    touchToleranceAtr: 0.2,
    slAtrBuffer: 0.25,
    t1R: 1.5,
    t2R: 2.25,
    t3R: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  pivotAnchor: number,
  cfg: PivotReversalConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  const pivotDist = Math.abs(pivotAnchor - entry);
  const t1Dist = Math.max(risk * cfg.t1R, pivotDist);
  const t2Dist = Math.max(risk * cfg.t2R, t1Dist + 0.5 * risk);
  const t3Dist = Math.max(risk * cfg.t3R, t2Dist + 0.5 * risk);
  return [
    { label: "T1", price: entry + sign * t1Dist, rr: t1Dist / risk },
    { label: "T2", price: entry + sign * t2Dist, rr: t2Dist / risk },
    { label: "T3", price: entry + sign * t3Dist, rr: t3Dist / risk },
  ];
}

export function evaluatePivotReversal(
  ctx: StrategyContext,
  patch?: PivotReversalConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "PIVOT_REVERSAL";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len === 0) return { kind: "NONE", id, asOfMs: 0, reason: "EMPTY_FRAME" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: PivotReversalConfig = {
    ...DEFAULT_PIVOT_REVERSAL_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const pivots = cprPivots(sliced);
  const atrVal = atr(sliced, 14)[barIndex];

  const r1 = pivots.r1[barIndex];
  const s1 = pivots.s1[barIndex];
  const cprTop = pivots.cprTop[barIndex];
  const cprBot = pivots.cprBot[barIndex];
  const pivot = pivots.pivot[barIndex];

  if (
    !Number.isFinite(r1) ||
    !Number.isFinite(s1) ||
    !Number.isFinite(pivot) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "PIVOT_ATR_UNAVAILABLE" };
  }

  const open = sliced.open[barIndex];
  const high = sliced.high[barIndex];
  const low = sliced.low[barIndex];
  const close = sliced.close[barIndex];
  const tol = atrVal * cfg.touchToleranceAtr;

  const upperBand = Number.isFinite(cprTop) ? Math.max(r1, cprTop) : r1;
  const lowerBand = Number.isFinite(cprBot) ? Math.min(s1, cprBot) : s1;

  const isShort =
    high >= r1 - tol && close < r1 && close < open && high > close;
  const isLong =
    low <= s1 + tol && close > s1 && close > open && low < close;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_PIVOT_REVERSAL" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? low - atrVal * cfg.slAtrBuffer
      : high + atrVal * cfg.slAtrBuffer;

  const anchor =
    direction === "LONG"
      ? Number.isFinite(cprBot)
        ? Math.max(pivot, cprBot)
        : pivot
      : Number.isFinite(cprTop)
        ? Math.min(pivot, cprTop)
        : pivot;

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
    name: "Pivot / CPR Reversal",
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
    confidence: 0.75,
    reasons: [direction === "LONG" ? "S1_CPR_REVERSAL_LONG" : "R1_CPR_REVERSAL_SHORT"],
    metadata: { r1, s1, cprTop, cprBot, pivot, upperBand, lowerBand },
  };
}

export function createPivotReversalDescriptor(
  patch?: PivotReversalConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "PIVOT_REVERSAL",
    name: "Pivot / CPR Reversal",
    category: "INTRADAY",
    group: "REVERSAL",
    timeframes: ["3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluatePivotReversal(ctx, patch),
  };
}
