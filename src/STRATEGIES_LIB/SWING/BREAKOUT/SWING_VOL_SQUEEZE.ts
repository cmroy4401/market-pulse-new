// src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_VOL_SQUEEZE.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_VOL_SQUEEZE.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric volatility-squeeze release swing breakouts using
 *   `bollingerBands(sliced.close, 20, 2)`, `keltnerChannels(sliced, 20, 14, 1.5)`,
 *   and `ttmSqueeze(sliced)` with momentum agreement and structural R:R.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingVolSqueezeConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingVolSqueezeConfig, SwingVolSqueezeConfigPatch
 *   - Constants: DEFAULT_SWING_VOL_SQUEEZE_CONFIG
 *   - Functions: evaluateSwingVolSqueeze, createSwingVolSqueezeDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`bollingerBands`, `keltnerChannels`, `ttmSqueeze`,
 *     `atr`, `sliceFeatureFrame`, `hasValidStructuralRR`)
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
  bollingerBands,
  hasValidStructuralRR,
  keltnerChannels,
  sliceFeatureFrame,
  ttmSqueeze,
} from "../../CORE";

export interface SwingVolSqueezeConfig {
  readonly bbPeriod: number;
  readonly bbMult: number;
  readonly kcEmaPeriod: number;
  readonly kcAtrPeriod: number;
  readonly kcMult: number;
  readonly slAtrBuffer: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingVolSqueezeConfigPatch {
  readonly bbPeriod?: number;
  readonly bbMult?: number;
  readonly kcEmaPeriod?: number;
  readonly kcAtrPeriod?: number;
  readonly kcMult?: number;
  readonly slAtrBuffer?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_VOL_SQUEEZE_CONFIG: SwingVolSqueezeConfig =
  Object.freeze({
    bbPeriod: 20,
    bbMult: 2,
    kcEmaPeriod: 20,
    kcAtrPeriod: 14,
    kcMult: 1.5,
    slAtrBuffer: 0.25,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingVolSqueezeConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingVolSqueeze(
  ctx: StrategyContext,
  patch?: SwingVolSqueezeConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_VOL_SQUEEZE";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const len = frame.length;
  if (len < 22) {
    return { kind: "NONE", id, asOfMs: len > 0 ? frame.timestampsMs[len - 1] : 0, reason: "INSUFFICIENT_BARS" };
  }

  const barIndex = Math.trunc(ctx.evalIndex);
  if (barIndex < 1 || barIndex >= len) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1 || frame.validMask[barIndex - 1] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const cfg: SwingVolSqueezeConfig = {
    ...DEFAULT_SWING_VOL_SQUEEZE_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const bb = bollingerBands(sliced.close, cfg.bbPeriod, cfg.bbMult);
  const kc = keltnerChannels(sliced, cfg.kcEmaPeriod, cfg.kcAtrPeriod, cfg.kcMult);
  const sq = ttmSqueeze(sliced, cfg.bbPeriod, cfg.bbMult, cfg.kcEmaPeriod, cfg.kcMult);
  const atrVal = atr(sliced, 14)[barIndex];

  const bbMid = bb.mid[barIndex];
  const kcMid = kc.mid[barIndex];
  const bbUpper = bb.upper[barIndex];
  const bbLower = bb.lower[barIndex];
  const kcUpper = kc.upper[barIndex];
  const kcLower = kc.lower[barIndex];
  const prevBbUpper = bb.upper[barIndex - 1];
  const prevBbLower = bb.lower[barIndex - 1];
  const prevKcUpper = kc.upper[barIndex - 1];
  const prevKcLower = kc.lower[barIndex - 1];
  const mom = sq.momentum[barIndex];

  if (
    !Number.isFinite(bbMid) ||
    !Number.isFinite(kcMid) ||
    !Number.isFinite(bbUpper) ||
    !Number.isFinite(bbLower) ||
    !Number.isFinite(kcUpper) ||
    !Number.isFinite(kcLower) ||
    !Number.isFinite(prevBbUpper) ||
    !Number.isFinite(prevBbLower) ||
    !Number.isFinite(prevKcUpper) ||
    !Number.isFinite(prevKcLower) ||
    !Number.isFinite(mom) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "SQUEEZE_UNAVAILABLE" };
  }

  const prevSqueezeOn = prevBbUpper < prevKcUpper && prevBbLower > prevKcLower;
  const currSqueezeOn = bbUpper < kcUpper && bbLower > kcLower;
  const released = prevSqueezeOn && !currSqueezeOn;
  if (!released) {
    return { kind: "NONE", id, asOfMs, reason: "NO_SQUEEZE_RELEASE" };
  }

  const close = sliced.close[barIndex];
  const isLong = close > bbUpper && mom > 0;
  const isShort = close < bbLower && mom < 0;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_VOL_SQUEEZE_BREAK" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(bbMid, kcMid) - atrVal * cfg.slAtrBuffer
      : Math.max(bbMid, kcMid) + atrVal * cfg.slAtrBuffer;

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
    name: "Volatility Squeeze Breakout",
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
    confidence: 0.8,
    reasons: [isLong ? "SQUEEZE_LONG_BREAK" : "SQUEEZE_SHORT_BREAK"],
    metadata: { bbUpper, bbLower, bbMid, kcMid, momentum: mom },
  };
}

export function createSwingVolSqueezeDescriptor(
  patch?: SwingVolSqueezeConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_VOL_SQUEEZE",
    name: "Volatility Squeeze Breakout",
    category: "SWING",
    group: "BREAKOUT",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingVolSqueeze(ctx, patch),
  };
}
