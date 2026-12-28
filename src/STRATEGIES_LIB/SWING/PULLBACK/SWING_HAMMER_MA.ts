// src/STRATEGIES_LIB/SWING/PULLBACK/SWING_HAMMER_MA.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/PULLBACK/SWING_HAMMER_MA.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Hammer / Shooting Star rejection signals at `ema(20)`
 *   or `sma(50)` swing zones using `hammer` / `shootingStar` with
 *   `(sliced, atrSeries, { respectSessionBreaks: false })`, causal trend
 *   filters, and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingHammerMaConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingHammerMaConfig, SwingHammerMaConfigPatch
 *   - Constants: DEFAULT_SWING_HAMMER_MA_CONFIG
 *   - Functions: evaluateSwingHammerMa, createSwingHammerMaDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`hammer`, `shootingStar`, `ema`, `sma`, `atr`,
 *     `sliceFeatureFrame`, `hasValidStructuralRR`)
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
  ema,
  hammer,
  hasValidStructuralRR,
  shootingStar,
  sliceFeatureFrame,
  sma,
} from "../../CORE";

export interface SwingHammerMaConfig {
  readonly emaPeriod: number;
  readonly smaMidPeriod: number;
  readonly smaSlowPeriod: number;
  readonly touchTolAtr: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface SwingHammerMaConfigPatch {
  readonly emaPeriod?: number;
  readonly smaMidPeriod?: number;
  readonly smaSlowPeriod?: number;
  readonly touchTolAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_SWING_HAMMER_MA_CONFIG: SwingHammerMaConfig =
  Object.freeze({
    emaPeriod: 20,
    smaMidPeriod: 50,
    smaSlowPeriod: 200,
    touchTolAtr: 0.5,
    slAtrBuffer: 0.3,
    t1R: 1.5,
    t2R: 2.5,
    t3R: 4.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingHammerMaConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R, allocationPct: 25 },
  ];
}

export function evaluateSwingHammerMa(
  ctx: StrategyContext,
  patch?: SwingHammerMaConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_HAMMER_MA";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const len = frame.length;
  if (len < 205) {
    return {
      kind: "NONE",
      id,
      asOfMs: len > 0 ? frame.timestampsMs[len - 1] : 0,
      reason: "INSUFFICIENT_BARS",
    };
  }

  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const cfg: SwingHammerMaConfig = {
    ...DEFAULT_SWING_HAMMER_MA_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const atrSeries = atr(sliced, 14);
  const atrVal = atrSeries[barIndex];
  const ema20Val = ema(sliced.close, cfg.emaPeriod)[barIndex];
  const sma50Val = sma(sliced.close, cfg.smaMidPeriod)[barIndex];
  const sma200Val = sma(sliced.close, cfg.smaSlowPeriod)[barIndex];

  if (
    !Number.isFinite(atrVal) ||
    atrVal <= 0 ||
    !Number.isFinite(ema20Val) ||
    !Number.isFinite(sma50Val) ||
    !Number.isFinite(sma200Val)
  ) {
    return { kind: "NONE", id, asOfMs, reason: "INDICATORS_UNAVAILABLE" };
  }

  const hammerFlags = hammer(sliced, atrSeries, { respectSessionBreaks: false });
  const starFlags = shootingStar(sliced, atrSeries, { respectSessionBreaks: false });

  const close = sliced.close[barIndex];
  const low = sliced.low[barIndex];
  const high = sliced.high[barIndex];
  const tol = cfg.touchTolAtr * atrVal;

  const isUptrend = close > sma200Val && sma50Val >= sma200Val && ema20Val >= sma50Val;
  const isDowntrend = close < sma200Val && sma50Val <= sma200Val && ema20Val <= sma50Val;

  const isLong =
    isUptrend &&
    hammerFlags[barIndex] === 1 &&
    (low <= ema20Val + tol || low <= sma50Val + tol);
  const isShort =
    isDowntrend &&
    starFlags[barIndex] === 1 &&
    (high >= ema20Val - tol || high >= sma50Val - tol);

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_SWING_HAMMER_MA" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? low - cfg.slAtrBuffer * atrVal
      : high + cfg.slAtrBuffer * atrVal;

  const risk = Math.abs(entry - protectedSl);
  if (!Number.isFinite(protectedSl) || risk <= 0) {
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
    name: "Hammer / Shooting Star @ MA (Swing)",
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
    confidence: 0.76,
    reasons: [isLong ? "HAMMER_MA_LONG" : "SHOOTING_STAR_MA_SHORT"],
    metadata: { ema20: ema20Val, sma50: sma50Val, sma200: sma200Val, atr: atrVal },
  };
}

export function createSwingHammerMaDescriptor(
  patch?: SwingHammerMaConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_HAMMER_MA",
    name: "Hammer / Shooting Star @ MA (Swing)",
    category: "SWING",
    group: "PULLBACK",
    timeframes: ["1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingHammerMa(ctx, patch),
  };
}
