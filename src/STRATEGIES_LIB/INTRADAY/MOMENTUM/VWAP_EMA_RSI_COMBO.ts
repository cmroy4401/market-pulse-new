// src/STRATEGIES_LIB/INTRADAY/MOMENTUM/VWAP_EMA_RSI_COMBO.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/VWAP_EMA_RSI_COMBO.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates multi-factor intraday momentum confluence (`sessionVwap` side +
 *   `ema(9)`/`ema(21)` alignment + `rsi(14)` momentum band) strictly causally
 *   up to `ctx.evalIndex`, with ATR structural stops and R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `VwapEmaRsiComboConfigPatch`
 *
 * EXPORTS:
 *   - Types: VwapEmaRsiComboConfig, VwapEmaRsiComboConfigPatch
 *   - Constants: DEFAULT_VWAP_EMA_RSI_COMBO_CONFIG
 *   - Functions: evaluateVwapEmaRsiCombo, createVwapEmaRsiComboDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`sessionVwap`, `ema`, `rsi`, `atr`,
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
  ema,
  hasValidStructuralRR,
  rsi,
  sessionVwap,
  sliceFeatureFrame,
} from "../../CORE";

export interface VwapEmaRsiComboConfig {
  readonly fastEmaPeriod: number;
  readonly slowEmaPeriod: number;
  readonly rsiPeriod: number;
  readonly minLongRsi: number;
  readonly maxShortRsi: number;
  readonly slAtrMult: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface VwapEmaRsiComboConfigPatch {
  readonly fastEmaPeriod?: number;
  readonly slowEmaPeriod?: number;
  readonly rsiPeriod?: number;
  readonly minLongRsi?: number;
  readonly maxShortRsi?: number;
  readonly slAtrMult?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_VWAP_EMA_RSI_COMBO_CONFIG: VwapEmaRsiComboConfig =
  Object.freeze({
    fastEmaPeriod: 9,
    slowEmaPeriod: 21,
    rsiPeriod: 14,
    minLongRsi: 55,
    maxShortRsi: 45,
    slAtrMult: 1.0,
    t1R: 1.5,
    t2R: 2.25,
    t3R: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: VwapEmaRsiComboConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateVwapEmaRsiCombo(
  ctx: StrategyContext,
  patch?: VwapEmaRsiComboConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "VWAP_EMA_RSI_COMBO";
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

  const cfg: VwapEmaRsiComboConfig = {
    ...DEFAULT_VWAP_EMA_RSI_COMBO_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const vwapVal = sessionVwap(sliced)[barIndex];
  const emaFast = ema(sliced.close, cfg.fastEmaPeriod)[barIndex];
  const emaSlow = ema(sliced.close, cfg.slowEmaPeriod)[barIndex];
  const rsiVal = rsi(sliced.close, cfg.rsiPeriod)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  if (
    !Number.isFinite(vwapVal) ||
    !Number.isFinite(emaFast) ||
    !Number.isFinite(emaSlow) ||
    !Number.isFinite(rsiVal) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "COMBO_INDICATORS_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const isLong =
    close > vwapVal && emaFast > emaSlow && rsiVal >= cfg.minLongRsi;
  const isShort =
    close < vwapVal && emaFast < emaSlow && rsiVal <= cfg.maxShortRsi;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_COMBO_CONFLUENCE" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(sliced.low[barIndex], emaSlow) - atrVal * cfg.slAtrMult * 0.25
      : Math.max(sliced.high[barIndex], emaSlow) + atrVal * cfg.slAtrMult * 0.25;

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
    name: "VWAP + EMA + RSI Combo",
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
    confidence: 0.81,
    reasons: [direction === "LONG" ? "COMBO_BULL_CONFLUENCE" : "COMBO_BEAR_CONFLUENCE"],
    metadata: { vwap: vwapVal, emaFast, emaSlow, rsi: rsiVal },
  };
}

export function createVwapEmaRsiComboDescriptor(
  patch?: VwapEmaRsiComboConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "VWAP_EMA_RSI_COMBO",
    name: "VWAP + EMA + RSI Combo",
    category: "INTRADAY",
    group: "MOMENTUM",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateVwapEmaRsiCombo(ctx, patch),
  };
}
