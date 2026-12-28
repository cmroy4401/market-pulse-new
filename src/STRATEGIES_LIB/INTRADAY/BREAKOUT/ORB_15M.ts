// src/STRATEGIES_LIB/INTRADAY/BREAKOUT/ORB_15M.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/ORB_15M.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates 15-minute Opening Range (IST 09:15-09:30, `ORB_15_END_MIN = 570`)
 *   breakout and breakdown signals strictly causally up to `ctx.evalIndex`,
 *   using symmetric LONG/SHORT geometry, optional ATR body & RVOL gates
 *   (only when positive volume exists), and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `Orb15mConfigPatch`
 *
 * EXPORTS:
 *   - Types: Orb15mConfig, Orb15mConfigPatch
 *   - Constants: DEFAULT_ORB_15M_CONFIG
 *   - Functions: evaluateOrb15m, createOrb15mDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`openingRange`, `atr`, `rvol`, `sliceFeatureFrame`,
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
  openingRange,
  rvol,
  sliceFeatureFrame,
  toIstMinuteOfDay,
} from "../../CORE";

export interface Orb15mConfig {
  readonly minAtrMultipleForBody: number;
  readonly minRvolWhenPresent: number;
  readonly slBufferAtr: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface Orb15mConfigPatch {
  readonly minAtrMultipleForBody?: number;
  readonly minRvolWhenPresent?: number;
  readonly slBufferAtr?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_ORB_15M_CONFIG: Orb15mConfig = Object.freeze({
  minAtrMultipleForBody: 0.35,
  minRvolWhenPresent: 1.2,
  slBufferAtr: 0.15,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: Orb15mConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateOrb15m(
  ctx: StrategyContext,
  patch?: Orb15mConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "ORB_15M";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len === 0) return { kind: "NONE", id, asOfMs: 0, reason: "EMPTY_FRAME" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const minIst = toIstMinuteOfDay(asOfMs);
  if (minIst < IST_SESSION_CONSTANTS.ORB_15_END_MIN) {
    return { kind: "NONE", id, asOfMs, reason: "ORB_15_FORMING" };
  }
  if (minIst < 0 || minIst >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: Orb15mConfig = { ...DEFAULT_ORB_15M_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const or = openingRange(sliced);
  const atrSeries = atr(sliced, 14);
  const atrVal = atrSeries[barIndex];
  const orHigh = or.or15h[barIndex];
  const orLow = or.or15l[barIndex];
  const prevOrHigh = barIndex > 0 ? or.or15h[barIndex - 1] : NaN;
  const prevOrLow = barIndex > 0 ? or.or15l[barIndex - 1] : NaN;

  if (
    !Number.isFinite(orHigh) ||
    !Number.isFinite(orLow) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0 ||
    orHigh <= orLow
  ) {
    return { kind: "NONE", id, asOfMs, reason: "ORB_OR_ATR_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const open = sliced.open[barIndex];
  const prevClose = barIndex > 0 ? sliced.close[barIndex - 1] : close;
  const body = Math.abs(close - open);
  if (body < atrVal * cfg.minAtrMultipleForBody) {
    return { kind: "NONE", id, asOfMs, reason: "INSUFFICIENT_BODY" };
  }

  const isLong =
    close > orHigh &&
    (barIndex === 0 ||
      !Number.isFinite(prevOrHigh) ||
      prevClose <= prevOrHigh ||
      close > open);
  const isShort =
    close < orLow &&
    (barIndex === 0 ||
      !Number.isFinite(prevOrLow) ||
      prevClose >= prevOrLow ||
      close < open);

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_ORB_15M_BREAKOUT" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const reasons: string[] = ["ORB_15M_BREAKOUT"];

  const hasPositiveVol = sliced.volume[barIndex] > 0;
  if (hasPositiveVol) {
    const rvolSeries = rvol(sliced, 20);
    const rv = rvolSeries[barIndex];
    if (Number.isFinite(rv) && rv < cfg.minRvolWhenPresent) {
      return { kind: "NONE", id, asOfMs, reason: "LOW_RVOL" };
    }
    if (Number.isFinite(rv)) reasons.push(`RVOL_${rv.toFixed(2)}`);
  }

  const orMid = 0.5 * (orHigh + orLow);
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.max(orLow, orMid - atrVal * cfg.slBufferAtr)
      : Math.min(orHigh, orMid + atrVal * cfg.slBufferAtr);

  const minRR = ctx.minStructuralRR ?? frame.config.minStructuralRR;
  const targets = buildTargets(direction, entry, protectedSl, cfg);
  if (
    !hasValidStructuralRR(direction, entry, protectedSl, targets[0].price, minRR)
  ) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_STRUCTURAL_RR" };
  }

  const risk = Math.abs(entry - protectedSl);
  const rr = Math.abs(targets[0].price - entry) / risk;
  const confidence = Math.min(
    0.95,
    Math.max(0.55, 0.65 + (body / atrVal) * 0.15)
  );

  return {
    kind: "SIGNAL",
    id,
    name: "ORB 15m Breakout",
    category: "INTRADAY",
    symbol: frame.symbol,
    timeframe: frame.timeframe,
    asOfMs,
    barIndex,
    direction,
    entry,
    protectedSl,
    targets,
    rr,
    confidence,
    reasons,
    metadata: { orHigh, orLow, atr: atrVal },
  };
}

export function createOrb15mDescriptor(
  patch?: Orb15mConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "ORB_15M",
    name: "ORB 15m Breakout",
    category: "INTRADAY",
    group: "BREAKOUT",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateOrb15m(ctx, patch),
  };
}
