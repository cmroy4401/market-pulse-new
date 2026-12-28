// src/STRATEGIES_LIB/INTRADAY/BREAKOUT/BB_SQUEEZE.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/BB_SQUEEZE.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates Bollinger Band squeeze release and band breakout/breakdown
 *   signals using `bollingerBands`, `keltnerChannels`, and `ttmSqueeze` strictly
 *   causally up to `ctx.evalIndex`, with symmetric stops and R:R gates.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `BbSqueezeConfigPatch`
 *
 * EXPORTS:
 *   - Types: BbSqueezeConfig, BbSqueezeConfigPatch
 *   - Constants: DEFAULT_BB_SQUEEZE_CONFIG
 *   - Functions: evaluateBbSqueeze, createBbSqueezeDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`bollingerBands`, `keltnerChannels`, `ttmSqueeze`,
 *     `atr`, `sliceFeatureFrame`, `toIstMinuteOfDay`, `hasValidStructuralRR`,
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
  bollingerBands,
  hasValidStructuralRR,
  keltnerChannels,
  sliceFeatureFrame,
  ttmSqueeze,
} from "../../CORE";

export interface BbSqueezeConfig {
  readonly bbPeriod: number;
  readonly bbStdDev: number;
  readonly kcPeriod: number;
  readonly kcMult: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface BbSqueezeConfigPatch {
  readonly bbPeriod?: number;
  readonly bbStdDev?: number;
  readonly kcPeriod?: number;
  readonly kcMult?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_BB_SQUEEZE_CONFIG: BbSqueezeConfig = Object.freeze({
  bbPeriod: 20,
  bbStdDev: 2,
  kcPeriod: 20,
  kcMult: 1.5,
  slAtrBuffer: 0.35,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: BbSqueezeConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateBbSqueeze(
  ctx: StrategyContext,
  patch?: BbSqueezeConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "BB_SQUEEZE";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len < 22) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: BbSqueezeConfig = { ...DEFAULT_BB_SQUEEZE_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const bb = bollingerBands(sliced.close, cfg.bbPeriod, cfg.bbStdDev);
  const kc = keltnerChannels(sliced, cfg.kcPeriod, cfg.kcPeriod, cfg.kcMult);
  const sq = ttmSqueeze(
    sliced,
    cfg.bbPeriod,
    cfg.bbStdDev,
    cfg.kcPeriod,
    cfg.kcMult
  );
  const atrVal = atr(sliced, 14)[barIndex];

  const wasSqueezed =
    sq.squeezeOn[barIndex - 1] === 1 ||
    (barIndex >= 2 && sq.squeezeOn[barIndex - 2] === 1);
  if (sq.squeezeOn[barIndex] !== 0 || !wasSqueezed) {
    return { kind: "NONE", id, asOfMs, reason: "NO_PRIOR_SQUEEZE" };
  }

  const upper = bb.upper[barIndex];
  const lower = bb.lower[barIndex];
  const mid = bb.mid[barIndex];
  const kcLower = kc.lower[barIndex];
  const kcUpper = kc.upper[barIndex];
  if (
    !Number.isFinite(upper) ||
    !Number.isFinite(lower) ||
    !Number.isFinite(mid) ||
    !Number.isFinite(kcLower) ||
    !Number.isFinite(kcUpper) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "BB_KC_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const isLong = close > upper;
  const isShort = close < lower;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_BB_EXPANSION" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.max(mid, kcLower - atrVal * cfg.slAtrBuffer)
      : Math.min(mid, kcUpper + atrVal * cfg.slAtrBuffer);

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
    name: "BB Squeeze Expansion",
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
    confidence: 0.79,
    reasons: [
      "SQUEEZE_RELEASE",
      direction === "LONG" ? "BB_UPPER_BREAK" : "BB_LOWER_BREAK",
    ],
    metadata: { upper, lower, mid },
  };
}

export function createBbSqueezeDescriptor(
  patch?: BbSqueezeConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "BB_SQUEEZE",
    name: "BB Squeeze Expansion",
    category: "INTRADAY",
    group: "BREAKOUT",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateBbSqueeze(ctx, patch),
  };
}
