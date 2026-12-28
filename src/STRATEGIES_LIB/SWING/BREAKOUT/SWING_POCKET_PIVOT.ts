// src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_POCKET_PIVOT.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_POCKET_PIVOT.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric O'Neil-style Pocket Pivot swing signals requiring
 *   mandatory real volume exceeding the prior 10-bar opposite-day peak
 *   volume, EMA/SMA support proximity, and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingPocketPivotConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingPocketPivotConfig, SwingPocketPivotConfigPatch
 *   - Constants: DEFAULT_SWING_POCKET_PIVOT_CONFIG
 *   - Functions: evaluateSwingPocketPivot, createSwingPocketPivotDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`ema`, `sma`, `atr`, `sliceFeatureFrame`,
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
import { atr, ema, hasValidStructuralRR, sliceFeatureFrame, sma } from "../../CORE";

export interface SwingPocketPivotConfig {
  readonly lookbackDays: number;
  readonly slAtrMult: number;
  readonly t1Rr: number;
  readonly t2Rr: number;
  readonly t3Rr: number;
}

export interface SwingPocketPivotConfigPatch {
  readonly lookbackDays?: number;
  readonly slAtrMult?: number;
  readonly t1Rr?: number;
  readonly t2Rr?: number;
  readonly t3Rr?: number;
}

export const DEFAULT_SWING_POCKET_PIVOT_CONFIG: SwingPocketPivotConfig =
  Object.freeze({
    lookbackDays: 10,
    slAtrMult: 1.1,
    t1Rr: 1.5,
    t2Rr: 2.25,
    t3Rr: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingPocketPivotConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1Rr, rr: cfg.t1Rr, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2Rr, rr: cfg.t2Rr, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3Rr, rr: cfg.t3Rr, allocationPct: 25 },
  ];
}

export function evaluateSwingPocketPivot(
  ctx: StrategyContext,
  patch?: SwingPocketPivotConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_POCKET_PIVOT";
  const frame: FeatureFrame = ctx.frame;
  if (!Number.isFinite(ctx.evalIndex)) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const len = frame.length;
  if (len < 52) {
    return { kind: "NONE", id, asOfMs: len > 0 ? frame.timestampsMs[len - 1] : 0, reason: "INSUFFICIENT_BARS" };
  }

  const barIndex = Math.trunc(ctx.evalIndex);
  if (barIndex < 10 || barIndex >= len) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  }
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1 || frame.validMask[barIndex - 1] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const vol = frame.volume[barIndex];
  if (!Number.isFinite(vol) || vol <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "VOLUME_UNAVAILABLE" };
  }

  const cfg: SwingPocketPivotConfig = {
    ...DEFAULT_SWING_POCKET_PIVOT_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const ema10 = ema(sliced.close, 10)[barIndex];
  const ema20 = ema(sliced.close, 20)[barIndex];
  const sma50 = sma(sliced.close, 50)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];
  if (
    !Number.isFinite(ema10) ||
    !Number.isFinite(ema20) ||
    !Number.isFinite(sma50) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "INDICATORS_UNAVAILABLE" };
  }

  const start = Math.max(1, barIndex - Math.max(1, Math.trunc(cfg.lookbackDays)));
  let maxDownVol = 0;
  let maxUpVol = 0;
  for (let i = start; i < barIndex; i += 1) {
    if (sliced.validMask[i] !== 1 || sliced.validMask[i - 1] !== 1) continue;
    const v = sliced.volume[i];
    if (!Number.isFinite(v) || v <= 0) continue;
    if (sliced.close[i] < sliced.close[i - 1] && v > maxDownVol) maxDownVol = v;
    if (sliced.close[i] > sliced.close[i - 1] && v > maxUpVol) maxUpVol = v;
  }

  const close = sliced.close[barIndex];
  const prevClose = sliced.close[barIndex - 1];
  const nearSupport =
    sliced.low[barIndex] <= Math.max(ema10, ema20, sma50) &&
    close >= Math.min(ema10, ema20, sma50);
  const nearResistance =
    sliced.high[barIndex] >= Math.min(ema10, ema20, sma50) &&
    close <= Math.max(ema10, ema20, sma50);

  const isLong = close > prevClose && maxDownVol > 0 && vol > maxDownVol && nearSupport;
  const isShort = close < prevClose && maxUpVol > 0 && vol > maxUpVol && nearResistance;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_POCKET_PIVOT" };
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
    name: "Pocket Pivot",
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
    reasons: [isLong ? "POCKET_PIVOT_LONG" : "POCKET_PIVOT_SHORT"],
    metadata: { volume: vol, maxDownVol, maxUpVol },
  };
}

export function createSwingPocketPivotDescriptor(
  patch?: SwingPocketPivotConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_POCKET_PIVOT",
    name: "Pocket Pivot",
    category: "SWING",
    group: "BREAKOUT",
    timeframes: ["1d"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingPocketPivot(ctx, patch),
  };
}
