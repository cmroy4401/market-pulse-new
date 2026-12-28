// src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_NR7.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_NR7.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric NR7 narrow-range breakout and breakdown swing signals
 *   using `nr7(sliced, { respectSessionBreaks: false })` on `barIndex - 1`
 *   filtered by `ema(20)` vs `ema(50)` trend bias and structural R:R.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingNr7ConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingNr7Config, SwingNr7ConfigPatch
 *   - Constants: DEFAULT_SWING_NR7_CONFIG
 *   - Functions: evaluateSwingNr7, createSwingNr7Descriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`nr7`, `ema`, `atr`, `sliceFeatureFrame`,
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
  ema,
  hasValidStructuralRR,
  nr7,
  sliceFeatureFrame,
} from "../../CORE";

export interface SwingNr7Config {
  readonly fastEmaPeriod: number;
  readonly slowEmaPeriod: number;
  readonly slAtrBuffer: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingNr7ConfigPatch {
  readonly fastEmaPeriod?: number;
  readonly slowEmaPeriod?: number;
  readonly slAtrBuffer?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_NR7_CONFIG: SwingNr7Config = Object.freeze({
  fastEmaPeriod: 20,
  slowEmaPeriod: 50,
  slAtrBuffer: 0.2,
  t1Rr: 1.5,
  t2Rr: 2.25,
  t3Rr: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingNr7Config
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingNr7(
  ctx: StrategyContext,
  patch?: SwingNr7ConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_NR7";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const len = frame.length;
  if (len < 52) {
    return { kind: "NONE", id, asOfMs: len > 0 ? frame.timestampsMs[len - 1] : 0, reason: "INSUFFICIENT_BARS" };
  }

  const barIndex = Math.max(1, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const cfg: SwingNr7Config = { ...DEFAULT_SWING_NR7_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const nr7Flags = nr7(sliced, { respectSessionBreaks: false });
  if (nr7Flags[barIndex - 1] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "NO_PRIOR_NR7" };
  }

  const ema20 = ema(sliced.close, cfg.fastEmaPeriod)[barIndex];
  const ema50 = ema(sliced.close, cfg.slowEmaPeriod)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];
  if (!Number.isFinite(ema20) || !Number.isFinite(ema50) || !Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "INDICATORS_UNAVAILABLE" };
  }

  const nr7High = sliced.high[barIndex - 1];
  const nr7Low = sliced.low[barIndex - 1];
  const close = sliced.close[barIndex];
  const isLong = close > nr7High && ema20 >= ema50;
  const isShort = close < nr7Low && ema20 <= ema50;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_NR7_BREAKOUT" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? nr7Low - atrVal * cfg.slAtrBuffer
      : nr7High + atrVal * cfg.slAtrBuffer;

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
    name: "NR7 Compression Breakout",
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
    confidence: 0.76,
    reasons: [isLong ? "NR7_BREAK_LONG" : "NR7_BREAK_SHORT"],
    metadata: { nr7High, nr7Low, ema20, ema50 },
  };
}

export function createSwingNr7Descriptor(
  patch?: SwingNr7ConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_NR7",
    name: "NR7 Compression Breakout",
    category: "SWING",
    group: "BREAKOUT",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingNr7(ctx, patch),
  };
}
