// src/STRATEGIES_LIB/INTRADAY/BREAKOUT/GAP_AND_GO.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/GAP_AND_GO.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates IST session Gap-and-Go continuation breakouts using prior
 *   session close (`pdc`), 15-minute opening range bounds, ATR gap gating,
 *   symmetric LONG/SHORT stops, and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `GapAndGoConfigPatch`
 *
 * EXPORTS:
 *   - Types: GapAndGoConfig, GapAndGoConfigPatch
 *   - Constants: DEFAULT_GAP_AND_GO_CONFIG
 *   - Functions: evaluateGapAndGo, createGapAndGoDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`prevDayLevels`, `openingRange`, `atr`,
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
  IST_SESSION_CONSTANTS,
  openingRange,
  prevDayLevels,
  sessionExtremes,
  sliceFeatureFrame,
  toIstMinuteOfDay,
} from "../../CORE";

export interface GapAndGoConfig {
  readonly minGapAtr: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface GapAndGoConfigPatch {
  readonly minGapAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_GAP_AND_GO_CONFIG: GapAndGoConfig = Object.freeze({
  minGapAtr: 0.5,
  slAtrBuffer: 0.3,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: GapAndGoConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateGapAndGo(
  ctx: StrategyContext,
  patch?: GapAndGoConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "GAP_AND_GO";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len === 0) return { kind: "NONE", id, asOfMs: 0, reason: "EMPTY_FRAME" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const minIst = toIstMinuteOfDay(asOfMs);
  if (minIst < IST_SESSION_CONSTANTS.ORB_15_END_MIN) {
    return { kind: "NONE", id, asOfMs, reason: "ORB_15_FORMING" };
  }
  if (minIst < 0 || minIst >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: GapAndGoConfig = { ...DEFAULT_GAP_AND_GO_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const prev = prevDayLevels(sliced);
  const or = openingRange(sliced);
  const extremes = sessionExtremes(sliced);
  const atrVal = atr(sliced, 14)[barIndex];
  const pdc = prev.pdc[barIndex];
  const dopen = extremes.dopen[barIndex];
  const orHigh = or.or15h[barIndex];
  const orLow = or.or15l[barIndex];

  if (
    !Number.isFinite(pdc) ||
    !Number.isFinite(dopen) ||
    !Number.isFinite(orHigh) ||
    !Number.isFinite(orLow) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "GAP_OR_ATR_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const gapSize = dopen - pdc;
  const isGapUpGo = gapSize >= atrVal * cfg.minGapAtr && close > orHigh && orLow > pdc;
  const isGapDownGo = gapSize <= -atrVal * cfg.minGapAtr && close < orLow && orHigh < pdc;
  if (!isGapUpGo && !isGapDownGo) {
    return { kind: "NONE", id, asOfMs, reason: "NO_GAP_AND_GO" };
  }

  const direction = isGapUpGo ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.max(pdc, orLow - atrVal * cfg.slAtrBuffer)
      : Math.min(pdc, orHigh + atrVal * cfg.slAtrBuffer);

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
    name: "Gap and Go",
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
    reasons: [direction === "LONG" ? "GAP_UP_AND_GO" : "GAP_DOWN_AND_GO"],
    metadata: { pdc, gapSize, orHigh, orLow },
  };
}

export function createGapAndGoDescriptor(
  patch?: GapAndGoConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "GAP_AND_GO",
    name: "Gap and Go",
    category: "INTRADAY",
    group: "BREAKOUT",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateGapAndGo(ctx, patch),
  };
}
