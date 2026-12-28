// src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_EARNINGS_GAP.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_EARNINGS_GAP.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric earnings/event gap-and-hold swing breakouts requiring
 *   a multi-ATR and percentage gap, directional close hold, and mandatory
 *   real volume expansion (`rvol >= minRvol`). Fails closed with
 *   `VOLUME_UNAVAILABLE` when volume or `vavg` is missing/zero.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingEarningsGapConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingEarningsGapConfig, SwingEarningsGapConfigPatch
 *   - Constants: DEFAULT_SWING_EARNINGS_GAP_CONFIG
 *   - Functions: evaluateSwingEarningsGap, createSwingEarningsGapDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`atr`, `rvol`, `vavg`, `sliceFeatureFrame`,
 *     `hasValidStructuralRR`)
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
  rvol,
  sliceFeatureFrame,
  vavg,
} from "../../CORE";

export interface SwingEarningsGapConfig {
  readonly minGapPct: number;
  readonly minGapAtr: number;
  readonly minRvol: number;
  readonly slAtrBuffer: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingEarningsGapConfigPatch {
  readonly minGapPct?: number;
  readonly minGapAtr?: number;
  readonly minRvol?: number;
  readonly slAtrBuffer?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_EARNINGS_GAP_CONFIG: SwingEarningsGapConfig =
  Object.freeze({
    minGapPct: 0.025,
    minGapAtr: 1.5,
    minRvol: 1.8,
    slAtrBuffer: 0.35,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingEarningsGapConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingEarningsGap(
  ctx: StrategyContext,
  patch?: SwingEarningsGapConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_EARNINGS_GAP";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const len = frame.length;
  if (len < 21) {
    return { kind: "NONE", id, asOfMs: len > 0 ? frame.timestampsMs[len - 1] : 0, reason: "INSUFFICIENT_BARS" };
  }

  const barIndex = Math.trunc(ctx.evalIndex);
  if (barIndex < 1 || barIndex >= len) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1 || frame.validMask[barIndex - 1] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const vol = frame.volume[barIndex];
  if (!Number.isFinite(vol) || vol <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "VOLUME_UNAVAILABLE" };
  }

  const cfg: SwingEarningsGapConfig = {
    ...DEFAULT_SWING_EARNINGS_GAP_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const avgVol = vavg(sliced, 20)[barIndex];
  const rv = rvol(sliced, 20)[barIndex];
  if (!Number.isFinite(avgVol) || avgVol <= 0 || !Number.isFinite(rv) || rv <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "VOLUME_UNAVAILABLE" };
  }
  if (rv < cfg.minRvol) {
    return { kind: "NONE", id, asOfMs, reason: "RVOL_BELOW_THRESHOLD" };
  }

  const atrVal = atr(sliced, 14)[barIndex];
  const prevClose = sliced.close[barIndex - 1];
  const open = sliced.open[barIndex];
  const close = sliced.close[barIndex];
  if (
    !Number.isFinite(atrVal) ||
    atrVal <= 0 ||
    !Number.isFinite(prevClose) ||
    prevClose <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "ATR_UNAVAILABLE" };
  }

  const gap = open - prevClose;
  const gapPct = Math.abs(gap) / prevClose;
  const gapAtr = Math.abs(gap) / atrVal;
  if (gapPct < cfg.minGapPct || gapAtr < cfg.minGapAtr) {
    return { kind: "NONE", id, asOfMs, reason: "GAP_BELOW_THRESHOLD" };
  }

  const isLong = gap > 0 && close > open;
  const isShort = gap < 0 && close < open;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "GAP_NOT_HELD" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(sliced.low[barIndex], open) - atrVal * cfg.slAtrBuffer
      : Math.max(sliced.high[barIndex], open) + atrVal * cfg.slAtrBuffer;

  const risk = Math.abs(entry - protectedSl);
  if (risk <= 0) {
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
    name: "Earnings Gap & Hold",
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
    confidence: Math.min(0.95, 0.72 + (rv - cfg.minRvol) * 0.06),
    reasons: [isLong ? "GAP_UP_HOLD" : "GAP_DOWN_HOLD", `RVOL_${rv.toFixed(2)}`],
    metadata: { gap, gapPct, gapAtr, rvol: rv },
  };
}

export function createSwingEarningsGapDescriptor(
  patch?: SwingEarningsGapConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_EARNINGS_GAP",
    name: "Earnings Gap & Hold",
    category: "SWING",
    group: "BREAKOUT",
    timeframes: ["1d"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingEarningsGap(ctx, patch),
  };
}
