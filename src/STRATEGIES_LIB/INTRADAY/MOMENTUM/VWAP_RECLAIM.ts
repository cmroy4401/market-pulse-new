// src/STRATEGIES_LIB/INTRADAY/MOMENTUM/VWAP_RECLAIM.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/VWAP_RECLAIM.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric `sessionVwap` crossover/reclaim signals (`crossUp`/
 *   `crossDown` on `close` vs VWAP) with ATR body gating, optional RVOL
 *   confirmation when volume > 0, and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `VwapReclaimConfigPatch`
 *
 * EXPORTS:
 *   - Types: VwapReclaimConfig, VwapReclaimConfigPatch
 *   - Constants: DEFAULT_VWAP_RECLAIM_CONFIG
 *   - Functions: evaluateVwapReclaim, createVwapReclaimDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`sessionVwap`, `crossUp`, `crossDown`, `atr`,
 *     `rvol`, `sliceFeatureFrame`, `toIstMinuteOfDay`, `hasValidStructuralRR`,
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
  crossDown,
  crossUp,
  hasValidStructuralRR,
  rvol,
  sessionVwap,
  sliceFeatureFrame,
} from "../../CORE";

export interface VwapReclaimConfig {
  readonly minBodyAtr: number;
  readonly minRvolWhenPresent: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface VwapReclaimConfigPatch {
  readonly minBodyAtr?: number;
  readonly minRvolWhenPresent?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_VWAP_RECLAIM_CONFIG: VwapReclaimConfig = Object.freeze({
  minBodyAtr: 0.35,
  minRvolWhenPresent: 1.15,
  slAtrBuffer: 0.25,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: VwapReclaimConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateVwapReclaim(
  ctx: StrategyContext,
  patch?: VwapReclaimConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "VWAP_RECLAIM";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len < 15) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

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

  const cfg: VwapReclaimConfig = { ...DEFAULT_VWAP_RECLAIM_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const vwapSeries = sessionVwap(sliced);
  const atrVal = atr(sliced, 14)[barIndex];
  if (!Number.isFinite(vwapSeries[barIndex]) || !Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "VWAP_ATR_UNAVAILABLE" };
  }

  const body = Math.abs(sliced.close[barIndex] - sliced.open[barIndex]);
  if (body < atrVal * cfg.minBodyAtr) {
    return { kind: "NONE", id, asOfMs, reason: "WEAK_RECLAIM_BODY" };
  }

  if (
    sliced.sessionBreakMask[barIndex] === 1 ||
    sliced.istDayKeys[barIndex] <= 0 ||
    sliced.istDayKeys[barIndex - 1] !== sliced.istDayKeys[barIndex]
  ) {
    return { kind: "NONE", id, asOfMs, reason: "CROSS_SESSION_BAR" };
  }

  const isLong = crossUp(sliced.close, vwapSeries)[barIndex] === 1;
  const isShort = crossDown(sliced.close, vwapSeries)[barIndex] === 1;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_VWAP_CROSS" };
  }

  const reasons: string[] = [isLong ? "VWAP_CROSS_UP" : "VWAP_CROSS_DOWN"];
  if (sliced.volume[barIndex] > 0) {
    const rv = rvol(sliced, 20)[barIndex];
    if (Number.isFinite(rv) && rv < cfg.minRvolWhenPresent) {
      return { kind: "NONE", id, asOfMs, reason: "LOW_RVOL" };
    }
    if (Number.isFinite(rv)) reasons.push(`RVOL_${rv.toFixed(2)}`);
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = sliced.close[barIndex];
  const vwapVal = vwapSeries[barIndex];
  const protectedSl =
    direction === "LONG"
      ? Math.min(sliced.low[barIndex], vwapVal) - atrVal * cfg.slAtrBuffer
      : Math.max(sliced.high[barIndex], vwapVal) + atrVal * cfg.slAtrBuffer;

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
    name: "VWAP Reclaim",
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
    reasons,
    metadata: { vwap: vwapVal, atr: atrVal },
  };
}

export function createVwapReclaimDescriptor(
  patch?: VwapReclaimConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "VWAP_RECLAIM",
    name: "VWAP Reclaim",
    category: "INTRADAY",
    group: "MOMENTUM",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateVwapReclaim(ctx, patch),
  };
}
