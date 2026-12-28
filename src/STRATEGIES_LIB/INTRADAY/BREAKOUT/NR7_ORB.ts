// src/STRATEGIES_LIB/INTRADAY/BREAKOUT/NR7_ORB.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/NR7_ORB.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates Narrowest Range 7 (NR7) volatility compression combined with
 *   15-minute or 30-minute Opening Range breakout/breakdown signals strictly
 *   causally up to `ctx.evalIndex`, using symmetric LONG/SHORT geometry and
 *   structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `Nr7OrbConfigPatch`
 *
 * EXPORTS:
 *   - Types: Nr7OrbConfig, Nr7OrbConfigPatch
 *   - Constants: DEFAULT_NR7_ORB_CONFIG
 *   - Functions: evaluateNr7Orb, createNr7OrbDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`nr7`, `openingRange`, `atr`, `sliceFeatureFrame`,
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
  IST_SESSION_CONSTANTS,
  nr7,
  openingRange,
  sliceFeatureFrame,
  toIstMinuteOfDay,
} from "../../CORE";

export interface Nr7OrbConfig {
  readonly use30mOr: boolean;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface Nr7OrbConfigPatch {
  readonly use30mOr?: boolean;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_NR7_ORB_CONFIG: Nr7OrbConfig = Object.freeze({
  use30mOr: false,
  slAtrBuffer: 0.25,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: Nr7OrbConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateNr7Orb(
  ctx: StrategyContext,
  patch?: Nr7OrbConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "NR7_ORB";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len < 8) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const minIst = toIstMinuteOfDay(asOfMs);
  const cfg: Nr7OrbConfig = { ...DEFAULT_NR7_ORB_CONFIG, ...patch };
  const minStart = cfg.use30mOr
    ? IST_SESSION_CONSTANTS.ORB_30_END_MIN
    : IST_SESSION_CONSTANTS.ORB_15_END_MIN;
  if (minIst < minStart) return { kind: "NONE", id, asOfMs, reason: "OR_FORMING" };
  if (minIst < 0 || minIst >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const nr7Flags = nr7(sliced);
  const hasNr7Compression =
    nr7Flags[barIndex] === 1 || (barIndex > 0 && nr7Flags[barIndex - 1] === 1);
  if (!hasNr7Compression) {
    return { kind: "NONE", id, asOfMs, reason: "NO_NR7_COMPRESSION" };
  }

  const or = openingRange(sliced);
  const atrVal = atr(sliced, 14)[barIndex];
  const orHigh = cfg.use30mOr ? or.or30h[barIndex] : or.or15h[barIndex];
  const orLow = cfg.use30mOr ? or.or30l[barIndex] : or.or15l[barIndex];
  if (
    !Number.isFinite(orHigh) ||
    !Number.isFinite(orLow) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "OR_ATR_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const isLong = close > orHigh;
  const isShort = close < orLow;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_NR7_ORB_BREAK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? orLow - atrVal * cfg.slAtrBuffer
      : orHigh + atrVal * cfg.slAtrBuffer;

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
    name: "NR7 ORB Breakout",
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
    reasons: [
      "NR7_COMPRESSION",
      cfg.use30mOr ? "ORB_30M_BREAK" : "ORB_15M_BREAK",
    ],
    metadata: { orHigh, orLow, atr: atrVal },
  };
}

export function createNr7OrbDescriptor(
  patch?: Nr7OrbConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "NR7_ORB",
    name: "NR7 ORB Breakout",
    category: "INTRADAY",
    group: "BREAKOUT",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateNr7Orb(ctx, patch),
  };
}
