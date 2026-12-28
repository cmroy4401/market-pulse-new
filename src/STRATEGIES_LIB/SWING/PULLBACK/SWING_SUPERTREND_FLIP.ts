// src/STRATEGIES_LIB/SWING/PULLBACK/SWING_SUPERTREND_FLIP.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/PULLBACK/SWING_SUPERTREND_FLIP.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Supertrend flip swing signals via
 *   `supertrend(sliced, 10, 3.0)` (`dir`, `line`) on fresh `-1 -> +1`
 *   (LONG) and `+1 -> -1` (SHORT) flips with ATR-buffered SL and R:R gates.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingSupertrendFlipConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingSupertrendFlipConfig, SwingSupertrendFlipConfigPatch
 *   - Constants: DEFAULT_SWING_SUPERTREND_FLIP_CONFIG
 *   - Functions: evaluateSwingSupertrendFlip, createSwingSupertrendFlipDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`supertrend`, `atr`, `sliceFeatureFrame`,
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
  sliceFeatureFrame,
  supertrend,
} from "../../CORE";

export interface SwingSupertrendFlipConfig {
  readonly atrPeriod: number;
  readonly multiplier: number;
  readonly slAtrBuffer: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingSupertrendFlipConfigPatch {
  readonly atrPeriod?: number;
  readonly multiplier?: number;
  readonly slAtrBuffer?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_SUPERTREND_FLIP_CONFIG: SwingSupertrendFlipConfig =
  Object.freeze({
    atrPeriod: 10,
    multiplier: 3.0,
    slAtrBuffer: 0.15,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingSupertrendFlipConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingSupertrendFlip(
  ctx: StrategyContext,
  patch?: SwingSupertrendFlipConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_SUPERTREND_FLIP";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const len = frame.length;
  if (len < 12) {
    return {
      kind: "NONE",
      id,
      asOfMs: len > 0 ? frame.timestampsMs[len - 1] : 0,
      reason: "INSUFFICIENT_BARS",
    };
  }

  const barIndex = Math.trunc(ctx.evalIndex);
  if (barIndex < 1 || barIndex >= len) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1 || frame.validMask[barIndex - 1] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const cfg: SwingSupertrendFlipConfig = {
    ...DEFAULT_SWING_SUPERTREND_FLIP_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const st = supertrend(sliced, cfg.atrPeriod, cfg.multiplier);
  const atrVal = atr(sliced, cfg.atrPeriod)[barIndex];
  const line = st.line[barIndex];
  if (!Number.isFinite(line) || line <= 0 || !Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "SUPERTREND_UNAVAILABLE" };
  }

  const prevDir = st.dir[barIndex - 1];
  const currDir = st.dir[barIndex];
  const close = sliced.close[barIndex];
  const open = sliced.open[barIndex];

  const isLong = prevDir === -1 && currDir === 1 && close > open;
  const isShort = prevDir === 1 && currDir === -1 && close < open;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_SUPERTREND_FLIP" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? line - atrVal * cfg.slAtrBuffer
      : line + atrVal * cfg.slAtrBuffer;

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
    name: "Supertrend Swing Flip",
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
    confidence: 0.78,
    reasons: [isLong ? "ST_FLIP_LONG" : "ST_FLIP_SHORT"],
    metadata: { stLine: line, prevDir, currDir },
  };
}

export function createSwingSupertrendFlipDescriptor(
  patch?: SwingSupertrendFlipConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_SUPERTREND_FLIP",
    name: "Supertrend Swing Flip",
    category: "SWING",
    group: "PULLBACK",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingSupertrendFlip(ctx, patch),
  };
}
