// src/STRATEGIES_LIB/INTRADAY/MOMENTUM/ORB_VWAP_RVOL.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/ORB_VWAP_RVOL.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates triple-confluence Opening Range + VWAP + real RVOL breakout
 *   signals strictly causally up to `ctx.evalIndex`. Fails closed with
 *   `reason: "VOLUME_UNAVAILABLE"` on zero-volume spot indices or NaN RVOL.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `OrbVwapRvolConfigPatch`
 *
 * EXPORTS:
 *   - Types: OrbVwapRvolConfig, OrbVwapRvolConfigPatch
 *   - Constants: DEFAULT_ORB_VWAP_RVOL_CONFIG
 *   - Functions: evaluateOrbVwapRvol, createOrbVwapRvolDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`openingRange`, `sessionVwap`, `rvol`, `atr`,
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
  rvol,
  sessionVwap,
  sliceFeatureFrame,
  toIstMinuteOfDay,
} from "../../CORE";

export interface OrbVwapRvolConfig {
  readonly orMinutes: number;
  readonly minRvol: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface OrbVwapRvolConfigPatch {
  readonly orMinutes?: number;
  readonly minRvol?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_ORB_VWAP_RVOL_CONFIG: OrbVwapRvolConfig = Object.freeze({
  orMinutes: 15,
  minRvol: 1.5,
  slAtrBuffer: 0.25,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: OrbVwapRvolConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateOrbVwapRvol(
  ctx: StrategyContext,
  patch?: OrbVwapRvolConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "ORB_VWAP_RVOL";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len === 0) return { kind: "NONE", id, asOfMs: 0, reason: "EMPTY_FRAME" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const cfg: OrbVwapRvolConfig = { ...DEFAULT_ORB_VWAP_RVOL_CONFIG, ...patch };
  const minIst = toIstMinuteOfDay(asOfMs);
  const endMin =
    cfg.orMinutes >= 30
      ? IST_SESSION_CONSTANTS.ORB_30_END_MIN
      : IST_SESSION_CONSTANTS.ORB_15_END_MIN;
  if (minIst < endMin) return { kind: "NONE", id, asOfMs, reason: "ORB_FORMING" };
  if (minIst < 0 || minIst >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const vol = frame.volume[barIndex];
  if (!Number.isFinite(vol) || vol <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "VOLUME_UNAVAILABLE" };
  }

  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const rv = rvol(sliced, 20)[barIndex];
  if (!Number.isFinite(rv) || rv <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "VOLUME_UNAVAILABLE" };
  }
  if (rv < cfg.minRvol) {
    return { kind: "NONE", id, asOfMs, reason: "RVOL_BELOW_THRESHOLD" };
  }

  const or = openingRange(sliced);
  const vwapVal = sessionVwap(sliced)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];
  const orHigh = cfg.orMinutes >= 30 ? or.or30h[barIndex] : or.or15h[barIndex];
  const orLow = cfg.orMinutes >= 30 ? or.or30l[barIndex] : or.or15l[barIndex];

  if (
    !Number.isFinite(orHigh) ||
    !Number.isFinite(orLow) ||
    !Number.isFinite(vwapVal) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "ORB_VWAP_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const isLong = close > orHigh && close > vwapVal;
  const isShort = close < orLow && close < vwapVal;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_ORB_VWAP_BREAK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(orLow, vwapVal) - atrVal * cfg.slAtrBuffer
      : Math.max(orHigh, vwapVal) + atrVal * cfg.slAtrBuffer;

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
    name: "ORB + VWAP + RVOL",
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
    confidence: Math.min(0.95, 0.72 + (rv - cfg.minRvol) * 0.08),
    reasons: ["ORB_BREAK", "VWAP_ALIGNED", `RVOL_${rv.toFixed(2)}`],
    metadata: { orHigh, orLow, vwap: vwapVal, rvol: rv },
  };
}

export function createOrbVwapRvolDescriptor(
  patch?: OrbVwapRvolConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "ORB_VWAP_RVOL",
    name: "ORB + VWAP + RVOL",
    category: "INTRADAY",
    group: "MOMENTUM",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateOrbVwapRvol(ctx, patch),
  };
}
