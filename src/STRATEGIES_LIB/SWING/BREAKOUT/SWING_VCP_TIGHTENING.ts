// src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_VCP_TIGHTENING.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_VCP_TIGHTENING.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Volatility Contraction Pattern (VCP) breakouts using
 *   causally confirmed `swingPoints(sliced, k, k)` contractions in trend
 *   (`sma50` vs `sma200`), zero lookahead, and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingVcpTighteningConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingVcpTighteningConfig, SwingVcpTighteningConfigPatch
 *   - Constants: DEFAULT_SWING_VCP_TIGHTENING_CONFIG
 *   - Functions: evaluateSwingVcpTightening, createSwingVcpTighteningDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`swingPoints`, `sma`, `atr`, `sliceFeatureFrame`,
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
  sma,
  swingPoints,
} from "../../CORE";

export interface SwingVcpTighteningConfig {
  readonly pivotK: number;
  readonly slAtrBuffer: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingVcpTighteningConfigPatch {
  readonly pivotK?: number;
  readonly slAtrBuffer?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_VCP_TIGHTENING_CONFIG: SwingVcpTighteningConfig =
  Object.freeze({
    pivotK: 3,
    slAtrBuffer: 0.25,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingVcpTighteningConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingVcpTightening(
  ctx: StrategyContext,
  patch?: SwingVcpTighteningConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_VCP_TIGHTENING";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const cfg: SwingVcpTighteningConfig = {
    ...DEFAULT_SWING_VCP_TIGHTENING_CONFIG,
    ...patch,
  };
  const k = Math.max(1, Math.trunc(cfg.pivotK));
  const len = frame.length;
  if (len < Math.max(202, k * 2 + 6)) {
    return { kind: "NONE", id, asOfMs: len > 0 ? frame.timestampsMs[len - 1] : 0, reason: "INSUFFICIENT_BARS" };
  }

  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const sma50 = sma(sliced.close, 50)[barIndex];
  const sma200 = sma(sliced.close, 200)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];
  if (!Number.isFinite(sma50) || !Number.isFinite(sma200) || !Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "INDICATORS_UNAVAILABLE" };
  }

  const swings = swingPoints(sliced, k, k);
  const maxConfirmed = barIndex - k;
  const highs: number[] = [];
  const lows: number[] = [];
  let prevH = NaN;
  let prevL = NaN;
  for (let i = k; i <= maxConfirmed; i += 1) {
    const h = swings.swh[i];
    if (Number.isFinite(h) && h !== prevH) {
      highs.push(h);
      prevH = h;
    }
    const l = swings.swl[i];
    if (Number.isFinite(l) && l !== prevL) {
      lows.push(l);
      prevL = l;
    }
  }

  if (highs.length < 3 || lows.length < 3) {
    return { kind: "NONE", id, asOfMs, reason: "INSUFFICIENT_VCP_SWINGS" };
  }

  const n = Math.min(highs.length, lows.length);
  const r0 = highs[n - 3] - lows[n - 3];
  const r1 = highs[n - 2] - lows[n - 2];
  const r2 = highs[n - 1] - lows[n - 1];
  const contracting = r0 > r1 && r1 > r2 && r2 > 0;
  if (!contracting) {
    return { kind: "NONE", id, asOfMs, reason: "NO_VCP_CONTRACTION" };
  }

  const close = sliced.close[barIndex];
  const lastHigh = highs[n - 1];
  const lastLow = lows[n - 1];
  const isLong = close > sma50 && sma50 > sma200 && close > lastHigh;
  const isShort = close < sma50 && sma50 < sma200 && close < lastLow;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_VCP_BREAKOUT" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? lastLow - atrVal * cfg.slAtrBuffer
      : lastHigh + atrVal * cfg.slAtrBuffer;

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
    name: "VCP Contraction Breakout",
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
    confidence: 0.79,
    reasons: [isLong ? "VCP_BREAK_LONG" : "VCP_BREAK_SHORT"],
    metadata: { r0, r1, r2, lastHigh, lastLow },
  };
}

export function createSwingVcpTighteningDescriptor(
  patch?: SwingVcpTighteningConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_VCP_TIGHTENING",
    name: "VCP Contraction Breakout",
    category: "SWING",
    group: "BREAKOUT",
    timeframes: ["1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingVcpTightening(ctx, patch),
  };
}
