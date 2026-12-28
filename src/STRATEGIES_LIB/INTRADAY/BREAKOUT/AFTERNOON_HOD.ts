// src/STRATEGIES_LIB/INTRADAY/BREAKOUT/AFTERNOON_HOD.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/AFTERNOON_HOD.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates afternoon High-of-Day / Low-of-Day breakout signals after
 *   `AFTERNOON_START_MIN` (810 = 13:30 IST) up to `EOD_SQUARE_OFF_MIN` (915),
 *   using 1-bar shifted `sessionExtremes` to prevent lookahead and enforce
 *   symmetric LONG/SHORT stops and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `AfternoonHodConfigPatch`
 *
 * EXPORTS:
 *   - Types: AfternoonHodConfig, AfternoonHodConfigPatch
 *   - Constants: DEFAULT_AFTERNOON_HOD_CONFIG
 *   - Functions: evaluateAfternoonHod, createAfternoonHodDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`sessionExtremes`, `shiftArr`, `atr`,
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
  sessionExtremes,
  shiftArr,
  sliceFeatureFrame,
  toIstMinuteOfDay,
} from "../../CORE";

export interface AfternoonHodConfig {
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface AfternoonHodConfigPatch {
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_AFTERNOON_HOD_CONFIG: AfternoonHodConfig = Object.freeze({
  slAtrBuffer: 0.35,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: AfternoonHodConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateAfternoonHod(
  ctx: StrategyContext,
  patch?: AfternoonHodConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "AFTERNOON_HOD";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len < 2) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const minIst = toIstMinuteOfDay(asOfMs);
  if (minIst < IST_SESSION_CONSTANTS.AFTERNOON_START_MIN) {
    return { kind: "NONE", id, asOfMs, reason: "BEFORE_AFTERNOON_WINDOW" };
  }
  if (minIst < 0 || minIst >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: AfternoonHodConfig = { ...DEFAULT_AFTERNOON_HOD_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const extremes = sessionExtremes(sliced);
  const sameDayPrev =
    barIndex > 0 && frame.istDayKeys[barIndex - 1] === frame.istDayKeys[barIndex];
  if (!sameDayPrev) {
    return { kind: "NONE", id, asOfMs, reason: "FIRST_BAR_OF_SESSION" };
  }
  const priorHod = shiftArr(extremes.hod, 1)[barIndex];
  const priorLod = shiftArr(extremes.lod, 1)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  if (
    !Number.isFinite(priorHod) ||
    !Number.isFinite(priorLod) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "EXTREMES_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const isLong = close > priorHod;
  const isShort = close < priorLod;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_AFTERNOON_EXTREME_BREAK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const anchor = isLong ? priorHod : priorLod;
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
    name: "Afternoon HOD / LOD Breakout",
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
    reasons: [direction === "LONG" ? "AFTERNOON_HOD_BREAK" : "AFTERNOON_LOD_BREAK"],
    metadata: { priorHod, priorLod, atr: atrVal },
  };
}

export function createAfternoonHodDescriptor(
  patch?: AfternoonHodConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "AFTERNOON_HOD",
    name: "Afternoon HOD / LOD Breakout",
    category: "INTRADAY",
    group: "BREAKOUT",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateAfternoonHod(ctx, patch),
  };
}
