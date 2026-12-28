// src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_52WK_HIGH.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_52WK_HIGH.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric 52-week (252-bar) high/low breakout and breakdown
 *   swing signals using causally shifted `donchianChannels` (`hh252`) and
 *   `rollingMinDeque` (`ll252`), filtered by `sma50`/`sma200` trend bias,
 *   optional RVOL confirmation when volume is present, and structural R:R.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `Swing52wkHighConfigPatch`
 *
 * EXPORTS:
 *   - Types: Swing52wkHighConfig, Swing52wkHighConfigPatch
 *   - Constants: DEFAULT_SWING_52WK_HIGH_CONFIG
 *   - Functions: evaluateSwing52wkHigh, createSwing52wkHighDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`donchianChannels`, `rollingMinDeque`, `sma`,
 *     `atr`, `rvol`, `shiftArr`, `sliceFeatureFrame`, `hasValidStructuralRR`)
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
  rvol,
  shiftArr,
  sliceFeatureFrame,
  sma,
} from "../../CORE";

export interface Swing52wkHighConfig {
  readonly lookback: number;
  readonly minRvolWhenPresent: number;
  readonly slAtrMult: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface Swing52wkHighConfigPatch {
  readonly lookback?: number;
  readonly minRvolWhenPresent?: number;
  readonly slAtrMult?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_52WK_HIGH_CONFIG: Swing52wkHighConfig =
  Object.freeze({
    lookback: 252,
    minRvolWhenPresent: 1.15,
    slAtrMult: 1.25,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: Swing52wkHighConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwing52wkHigh(
  ctx: StrategyContext,
  patch?: Swing52wkHighConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_52WK_HIGH";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const len = frame.length;
  if (len < 202) {
    return { kind: "NONE", id, asOfMs: len > 0 ? frame.timestampsMs[len - 1] : 0, reason: "INSUFFICIENT_BARS" };
  }

  const barIndex = Math.trunc(ctx.evalIndex);
  if (barIndex < 0 || barIndex >= len) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const cfg: Swing52wkHighConfig = {
    ...DEFAULT_SWING_52WK_HIGH_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const dc = donchianChannels(sliced, cfg.lookback);
  const priorHh252 = shiftArr(dc.dch, 1)[barIndex];
  const priorLl252 = shiftArr(dc.dcl, 1)[barIndex];

  const sma50 = sma(sliced.close, 50)[barIndex];
  const sma200 = sma(sliced.close, 200)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  if (
    !Number.isFinite(priorHh252) ||
    !Number.isFinite(priorLl252) ||
    !Number.isFinite(sma50) ||
    !Number.isFinite(sma200) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "INDICATORS_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const prevClose = barIndex > 0 ? sliced.close[barIndex - 1] : close;
  const isLong = close > priorHh252 && prevClose <= priorHh252 && sma50 >= sma200;
  const isShort = close < priorLl252 && prevClose >= priorLl252 && sma50 <= sma200;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_52WK_BREAKOUT" };
  }

  const reasons: string[] = [isLong ? "BREAK_52WK_HIGH" : "BREAK_52WK_LOW"];
  if (sliced.volume[barIndex] > 0) {
    const rv = rvol(sliced, 20)[barIndex];
    if (Number.isFinite(rv) && rv < cfg.minRvolWhenPresent) {
      return { kind: "NONE", id, asOfMs, reason: "LOW_RVOL" };
    }
    if (Number.isFinite(rv)) reasons.push(`RVOL_${rv.toFixed(2)}`);
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(sliced.low[barIndex], entry - atrVal * cfg.slAtrMult)
      : Math.max(sliced.high[barIndex], entry + atrVal * cfg.slAtrMult);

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
    name: "52-Week High/Low Breakout",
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
    reasons,
    metadata: { priorHh252, priorLl252, sma50, sma200, atr: atrVal },
  };
}

export function createSwing52wkHighDescriptor(
  patch?: Swing52wkHighConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_52WK_HIGH",
    name: "52-Week High/Low Breakout",
    category: "SWING",
    group: "BREAKOUT",
    timeframes: ["1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwing52wkHigh(ctx, patch),
  };
}
