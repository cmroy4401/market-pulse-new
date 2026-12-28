// src/STRATEGIES_LIB/INTRADAY/BREAKOUT/DONCHIAN_20.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/DONCHIAN_20.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates causal 20-bar Donchian Channel breakout and breakdown signals
 *   shifted by 1 bar via `shiftArr` so the evaluating bar never self-includes
 *   its own high/low in the channel boundary, with structural R:R gates.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `Donchian20ConfigPatch`
 *
 * EXPORTS:
 *   - Types: Donchian20Config, Donchian20ConfigPatch
 *   - Constants: DEFAULT_DONCHIAN_20_CONFIG
 *   - Functions: evaluateDonchian20, createDonchian20Descriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`donchianChannels`, `shiftArr`, `atr`,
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
  donchianChannels,
  hasValidStructuralRR,
  shiftArr,
  sliceFeatureFrame,
} from "../../CORE";

export interface Donchian20Config {
  readonly lookback: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface Donchian20ConfigPatch {
  readonly lookback?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_DONCHIAN_20_CONFIG: Donchian20Config = Object.freeze({
  lookback: 20,
  slAtrBuffer: 0.3,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: Donchian20Config
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateDonchian20(
  ctx: StrategyContext,
  patch?: Donchian20ConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "DONCHIAN_20";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  const cfg: Donchian20Config = { ...DEFAULT_DONCHIAN_20_CONFIG, ...patch };
  const lookback = Math.max(2, Math.trunc(cfg.lookback));
  if (len < lookback + 1) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };
  }

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  if (barIndex < lookback) {
    return { kind: "NONE", id, asOfMs: frame.timestampsMs[barIndex] ?? 0, reason: "INSUFFICIENT_BARS" };
  }
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const ch = donchianChannels(sliced, lookback);
  const priorUpper = shiftArr(ch.dch, 1)[barIndex];
  const priorLower = shiftArr(ch.dcl, 1)[barIndex];
  const priorMid =
    Number.isFinite(priorUpper) && Number.isFinite(priorLower)
      ? 0.5 * (priorUpper + priorLower)
      : NaN;
  const atrVal = atr(sliced, 14)[barIndex];

  if (
    !Number.isFinite(priorUpper) ||
    !Number.isFinite(priorLower) ||
    !Number.isFinite(priorMid) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "DONCHIAN_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const isLong = close > priorUpper;
  const isShort = close < priorLower;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_DONCHIAN_BREAK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.max(priorMid, priorUpper - atrVal * cfg.slAtrBuffer * 2)
      : Math.min(priorMid, priorLower + atrVal * cfg.slAtrBuffer * 2);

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
    name: "Donchian 20 Breakout",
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
    confidence: 0.77,
    reasons: [
      direction === "LONG" ? "DONCHIAN_20_HIGH_BREAK" : "DONCHIAN_20_LOW_BREAK",
    ],
    metadata: { priorUpper, priorLower, priorMid },
  };
}

export function createDonchian20Descriptor(
  patch?: Donchian20ConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "DONCHIAN_20",
    name: "Donchian 20 Breakout",
    category: "INTRADAY",
    group: "BREAKOUT",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateDonchian20(ctx, patch),
  };
}
