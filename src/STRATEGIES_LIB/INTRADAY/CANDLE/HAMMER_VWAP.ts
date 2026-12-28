// src/STRATEGIES_LIB/INTRADAY/CANDLE/HAMMER_VWAP.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/CANDLE/HAMMER_VWAP.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Hammer (`LONG`) and Shooting Star (`SHORT`) rejection
 *   signals off intraday `sessionVwap` (`hammer` / `shootingStar` from
 *   `../../CORE`) strictly causally up to `ctx.evalIndex`, safe for
 *   zero-volume spot indices and gated by structural R:R.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `HammerVwapConfigPatch`
 *
 * EXPORTS:
 *   - Types: HammerVwapConfig, HammerVwapConfigPatch
 *   - Constants: DEFAULT_HAMMER_VWAP_CONFIG
 *   - Functions: evaluateHammerVwap, createHammerVwapDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`hammer`, `shootingStar`, `sessionVwap`, `atr`,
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
  hammer,
  hasValidStructuralRR,
  sessionVwap,
  shootingStar,
  sliceFeatureFrame,
} from "../../CORE";

export interface HammerVwapConfig {
  readonly vwapBandAtr: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface HammerVwapConfigPatch {
  readonly vwapBandAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_HAMMER_VWAP_CONFIG: HammerVwapConfig = Object.freeze({
  vwapBandAtr: 0.45,
  slAtrBuffer: 0.2,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: HammerVwapConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateHammerVwap(
  ctx: StrategyContext,
  patch?: HammerVwapConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "HAMMER_VWAP";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len < 15) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: HammerVwapConfig = { ...DEFAULT_HAMMER_VWAP_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const vwapVal = sessionVwap(sliced)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];
  if (!Number.isFinite(vwapVal) || !Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "VWAP_ATR_UNAVAILABLE" };
  }

  const hammerFlags = hammer(sliced);
  const starFlags = shootingStar(sliced);
  const close = sliced.close[barIndex];
  const low = sliced.low[barIndex];
  const high = sliced.high[barIndex];
  const band = atrVal * cfg.vwapBandAtr;

  const isLong =
    hammerFlags[barIndex] === 1 &&
    close > vwapVal &&
    low <= vwapVal + band;
  const isShort =
    starFlags[barIndex] === 1 &&
    close < vwapVal &&
    high >= vwapVal - band;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_HAMMER_VWAP_REJECTION" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? low - atrVal * cfg.slAtrBuffer
      : high + atrVal * cfg.slAtrBuffer;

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
    name: "Hammer / Shooting Star VWAP",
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
    confidence: 0.74,
    reasons: [direction === "LONG" ? "HAMMER_VWAP_LONG" : "SHOOTING_STAR_VWAP_SHORT"],
    metadata: { vwap: vwapVal, atr: atrVal },
  };
}

export function createHammerVwapDescriptor(
  patch?: HammerVwapConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "HAMMER_VWAP",
    name: "Hammer / Shooting Star VWAP",
    category: "INTRADAY",
    group: "CANDLE",
    timeframes: ["3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateHammerVwap(ctx, patch),
  };
}
