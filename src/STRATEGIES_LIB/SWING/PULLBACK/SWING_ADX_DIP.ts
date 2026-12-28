// src/STRATEGIES_LIB/SWING/PULLBACK/SWING_ADX_DIP.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/PULLBACK/SWING_ADX_DIP.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric ADX trend dip-buy / rally-sell swing signals using
 *   `adx(sliced, 14)` (`adx`, `pdi`, `mdi`), `crossUp`/`crossDown` against
 *   `ema(10)`, `sma50`/`sma200`/`ema20` trend filters, and `rollingMinDeque`/
 *   `rollingMaxDeque` structural stops with R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SwingAdxDipConfigPatch`
 *
 * EXPORTS:
 *   - Types: SwingAdxDipConfig, SwingAdxDipConfigPatch
 *   - Constants: DEFAULT_SWING_ADX_DIP_CONFIG
 *   - Functions: evaluateSwingAdxDip, createSwingAdxDipDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`adx`, `ema`, `sma`, `atr`, `crossUp`,
 *     `crossDown`, `rollingMinDeque`, `rollingMaxDeque`, `sliceFeatureFrame`,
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
  adx,
  atr,
  crossDown,
  crossUp,
  ema,
  hasValidStructuralRR,
  rollingMaxDeque,
  rollingMinDeque,
  sliceFeatureFrame,
  sma,
} from "../../CORE";

export interface SwingAdxDipConfig {
  readonly adxPeriod: number;
  readonly minAdx: number;
  readonly emaFastPeriod: number;
  readonly trendEmaPeriod: number;
  readonly smaMidPeriod: number;
  readonly smaSlowPeriod: number;
  readonly stopLookback: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface SwingAdxDipConfigPatch {
  readonly adxPeriod?: number;
  readonly minAdx?: number;
  readonly emaFastPeriod?: number;
  readonly trendEmaPeriod?: number;
  readonly smaMidPeriod?: number;
  readonly smaSlowPeriod?: number;
  readonly stopLookback?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_SWING_ADX_DIP_CONFIG: SwingAdxDipConfig = Object.freeze({
  adxPeriod: 14,
  minAdx: 25,
  emaFastPeriod: 10,
  trendEmaPeriod: 20,
  smaMidPeriod: 50,
  smaSlowPeriod: 200,
  stopLookback: 10,
  slAtrBuffer: 0.3,
  t1R: 1.5,
  t2R: 2.5,
  t3R: 4.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SwingAdxDipConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R, allocationPct: 40 },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R, allocationPct: 35 },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R, allocationPct: 25 },
  ];
}

export function evaluateSwingAdxDip(
  ctx: StrategyContext,
  patch?: SwingAdxDipConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SWING_ADX_DIP";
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

  const cfg: SwingAdxDipConfig = { ...DEFAULT_SWING_ADX_DIP_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const dmi = adx(sliced, cfg.adxPeriod);
  const ema10 = ema(sliced.close, cfg.emaFastPeriod);
  const ema20Val = ema(sliced.close, cfg.trendEmaPeriod)[barIndex];
  const sma50Val = sma(sliced.close, cfg.smaMidPeriod)[barIndex];
  const sma200Val = sma(sliced.close, cfg.smaSlowPeriod)[barIndex];
  const atrVal = atr(sliced, 14)[barIndex];

  const adxVal = dmi.adx[barIndex];
  const pdiVal = dmi.pdi[barIndex];
  const mdiVal = dmi.mdi[barIndex];

  if (
    !Number.isFinite(adxVal) ||
    !Number.isFinite(pdiVal) ||
    !Number.isFinite(mdiVal) ||
    !Number.isFinite(ema10[barIndex]) ||
    !Number.isFinite(ema20Val) ||
    !Number.isFinite(sma50Val) ||
    !Number.isFinite(sma200Val) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "INDICATORS_UNAVAILABLE" };
  }

  const close = sliced.close[barIndex];
  const isUptrend = close > sma200Val && sma50Val >= sma200Val && ema20Val >= sma50Val;
  const isDowntrend = close < sma200Val && sma50Val <= sma200Val && ema20Val <= sma50Val;

  const isLong =
    adxVal > cfg.minAdx &&
    pdiVal > mdiVal &&
    crossUp(sliced.close, ema10)[barIndex] === 1 &&
    isUptrend;
  const isShort =
    adxVal > cfg.minAdx &&
    mdiVal > pdiVal &&
    crossDown(sliced.close, ema10)[barIndex] === 1 &&
    isDowntrend;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_SWING_ADX_DIP" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const stopLookback = Math.max(1, Math.trunc(cfg.stopLookback));
  const rollLow = rollingMinDeque(sliced.low, stopLookback)[barIndex];
  const rollHigh = rollingMaxDeque(sliced.high, stopLookback)[barIndex];
  const protectedSl =
    direction === "LONG"
      ? rollLow - cfg.slAtrBuffer * atrVal
      : rollHigh + cfg.slAtrBuffer * atrVal;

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
    name: "ADX Trend Dip-Buy / Rally-Sell",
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
    confidence: Math.min(0.92, 0.7 + (adxVal - cfg.minAdx) * 0.008),
    reasons: [isLong ? "ADX_DIP_BUY_LONG" : "ADX_RALLY_SELL_SHORT", `ADX_${adxVal.toFixed(0)}`],
    metadata: { adx: adxVal, pdi: pdiVal, mdi: mdiVal, ema20: ema20Val, sma50: sma50Val, sma200: sma200Val },
  };
}

export function createSwingAdxDipDescriptor(
  patch?: SwingAdxDipConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SWING_ADX_DIP",
    name: "ADX Trend Dip-Buy / Rally-Sell",
    category: "SWING",
    group: "PULLBACK",
    timeframes: ["4h", "1d", "1w"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSwingAdxDip(ctx, patch),
  };
}
