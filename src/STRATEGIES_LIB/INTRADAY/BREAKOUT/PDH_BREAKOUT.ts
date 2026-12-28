// src/STRATEGIES_LIB/INTRADAY/BREAKOUT/PDH_BREAKOUT.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/PDH_BREAKOUT.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates Previous Day High (PDH) and Previous Day Low (PDL) breakout
 *   signals strictly causally up to `ctx.evalIndex`, enforcing an ATR body
 *   threshold, symmetric LONG/SHORT stop anchors, and structural R:R gates.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `PdhBreakoutConfigPatch`
 *
 * EXPORTS:
 *   - Types: PdhBreakoutConfig, PdhBreakoutConfigPatch
 *   - Constants: DEFAULT_PDH_BREAKOUT_CONFIG
 *   - Functions: evaluatePdhBreakout, createPdhBreakoutDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`prevDayLevels`, `atr`, `sliceFeatureFrame`,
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
  prevDayLevels,
  sliceFeatureFrame,
} from "../../CORE";

export interface PdhBreakoutConfig {
  readonly minBodyAtr: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface PdhBreakoutConfigPatch {
  readonly minBodyAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_PDH_BREAKOUT_CONFIG: PdhBreakoutConfig = Object.freeze({
  minBodyAtr: 0.4,
  slAtrBuffer: 0.35,
  t1R: 1.5,
  t2R: 2.2,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: PdhBreakoutConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluatePdhBreakout(
  ctx: StrategyContext,
  patch?: PdhBreakoutConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "PDH_BREAKOUT";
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

  const cfg: PdhBreakoutConfig = { ...DEFAULT_PDH_BREAKOUT_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const levels = prevDayLevels(sliced);
  const atrVal = atr(sliced, 14)[barIndex];
  const pdh = levels.pdh[barIndex];
  const pdl = levels.pdl[barIndex];
  if (
    !Number.isFinite(pdh) ||
    !Number.isFinite(pdl) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "PDH_PDL_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const open = sliced.open[barIndex];
  const body = Math.abs(close - open);
  if (body < atrVal * cfg.minBodyAtr) {
    return { kind: "NONE", id, asOfMs, reason: "WEAK_BREAKOUT_BODY" };
  }

  const isLong = close > pdh;
  const isShort = close < pdl;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_PDH_PDL_BREAK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const anchor = isLong ? pdh : pdl;
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? anchor - atrVal * cfg.slAtrBuffer
      : anchor + atrVal * cfg.slAtrBuffer;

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
    name: "PDH / PDL Breakout",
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
    reasons: [direction === "LONG" ? "CLOSE_ABOVE_PDH" : "CLOSE_BELOW_PDL"],
    metadata: { pdh, pdl, atr: atrVal },
  };
}

export function createPdhBreakoutDescriptor(
  patch?: PdhBreakoutConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "PDH_BREAKOUT",
    name: "PDH / PDL Breakout",
    category: "INTRADAY",
    group: "BREAKOUT",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluatePdhBreakout(ctx, patch),
  };
}
