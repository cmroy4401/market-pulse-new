// src/STRATEGIES_LIB/INTRADAY/VWAP/VWAP_BAND_BOUNCE.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/VWAP/VWAP_BAND_BOUNCE.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric mean-reversion bounce signals off intraday
 *   volume-weighted `VWAP ± k * σ` bands (`k = 1.0` and `2.0`, computed
 *   strictly causally per IST session from `typicalPrice` and `volume` with
 *   variance clamped `>= 0`). Fails closed with `VOLUME_UNAVAILABLE` on
 *   zero-volume spot indices.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `VwapBandBounceConfigPatch`
 *
 * EXPORTS:
 *   - Types: VwapBandBounceConfig, VwapBandBounceConfigPatch
 *   - Constants: DEFAULT_VWAP_BAND_BOUNCE_CONFIG
 *   - Functions: evaluateVwapBandBounce, createVwapBandBounceDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`atr`, `sliceFeatureFrame`, `toIstMinuteOfDay`,
 *     `hasValidStructuralRR`, `IST_SESSION_CONSTANTS`)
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
} from "../../CORE";

export interface VwapBandBounceConfig {
  readonly innerBandMult: number;
  readonly outerBandMult: number;
  readonly minBodyToRange: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface VwapBandBounceConfigPatch {
  readonly innerBandMult?: number;
  readonly outerBandMult?: number;
  readonly minBodyToRange?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_VWAP_BAND_BOUNCE_CONFIG: VwapBandBounceConfig =
  Object.freeze({
    innerBandMult: 1.0,
    outerBandMult: 2.0,
    minBodyToRange: 0.4,
    slAtrBuffer: 0.25,
    t1R: 1.5,
    t2R: 2.25,
    t3R: 3.0,
  });

interface SessionBandState {
  readonly vwap: number;
  readonly stdDev: number;
  readonly hasVolume: boolean;
}

function computeCausalSessionBands(frame: FeatureFrame, barIndex: number): SessionBandState {
  const keys = frame.istDayKeys;
  const activeDayKey = keys && keys.length > barIndex ? keys[barIndex] : 0;
  if (activeDayKey <= 0) {
    return { vwap: NaN, stdDev: 0, hasVolume: false };
  }

  let startIdx = 0;
  for (let i = barIndex; i >= 0; i -= 1) {
    const k = keys[i];
    if (k > 0 && k !== activeDayKey) {
      startIdx = i + 1;
      break;
    }
  }

  let cumVol = 0;
  let cumPvShift = 0;
  let cumPv2Shift = 0;
  let tpRef = NaN;

  for (let i = startIdx; i <= barIndex; i += 1) {
    if (frame.validMask[i] !== 1 || keys[i] !== activeDayKey) continue;
    const vol = frame.volume[i];
    if (!Number.isFinite(vol) || vol <= 0) continue;
    const tp = (frame.high[i] + frame.low[i] + frame.close[i]) / 3;
    if (!Number.isFinite(tp)) continue;
    if (!Number.isFinite(tpRef)) tpRef = tp;
    const d = tp - tpRef;
    cumVol += vol;
    cumPvShift += d * vol;
    cumPv2Shift += d * d * vol;
  }

  if (cumVol <= 0 || !Number.isFinite(tpRef)) {
    return { vwap: NaN, stdDev: 0, hasVolume: false };
  }

  const meanShift = cumPvShift / cumVol;
  const vwap = tpRef + meanShift;
  const variance = Math.max(0, cumPv2Shift / cumVol - meanShift * meanShift);
  return { vwap, stdDev: Math.sqrt(variance), hasVolume: true };
}

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  vwapTarget: number,
  cfg: VwapBandBounceConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  const meanDist = Math.abs(vwapTarget - entry);
  const t1Dist = Math.max(risk * cfg.t1R, meanDist);
  const t2Dist = Math.max(risk * cfg.t2R, t1Dist + 0.5 * risk);
  const t3Dist = Math.max(risk * cfg.t3R, t2Dist + 0.5 * risk);
  return [
    { label: "T1", price: entry + sign * t1Dist, rr: t1Dist / risk },
    { label: "T2", price: entry + sign * t2Dist, rr: t2Dist / risk },
    { label: "T3", price: entry + sign * t3Dist, rr: t3Dist / risk },
  ];
}

export function evaluateVwapBandBounce(
  ctx: StrategyContext,
  patch?: VwapBandBounceConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "VWAP_BAND_BOUNCE";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len === 0) return { kind: "NONE", id, asOfMs: 0, reason: "EMPTY_FRAME" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: VwapBandBounceConfig = {
    ...DEFAULT_VWAP_BAND_BOUNCE_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const bands = computeCausalSessionBands(sliced, barIndex);
  if (!bands.hasVolume || !Number.isFinite(bands.vwap)) {
    return { kind: "NONE", id, asOfMs, reason: "VOLUME_UNAVAILABLE" };
  }

  const atrVal = atr(sliced, 14)[barIndex];
  if (!Number.isFinite(atrVal) || atrVal <= 0 || bands.stdDev <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "BANDS_ATR_UNAVAILABLE" };
  }

  const open = sliced.open[barIndex];
  const high = sliced.high[barIndex];
  const low = sliced.low[barIndex];
  const close = sliced.close[barIndex];
  const range = high - low;
  if (range <= 0 || Math.abs(close - open) / range < cfg.minBodyToRange) {
    return { kind: "NONE", id, asOfMs, reason: "WEAK_REJECTION_BODY" };
  }

  const lower1 = bands.vwap - cfg.innerBandMult * bands.stdDev;
  const lower2 = bands.vwap - cfg.outerBandMult * bands.stdDev;
  const upper1 = bands.vwap + cfg.innerBandMult * bands.stdDev;
  const upper2 = bands.vwap + cfg.outerBandMult * bands.stdDev;

  const isLong =
    (low <= lower1 || low <= lower2) &&
    close > lower1 &&
    close > open;
  const isShort =
    (high >= upper1 || high >= upper2) &&
    close < upper1 &&
    close < open;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_VWAP_BAND_BOUNCE" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? low - atrVal * cfg.slAtrBuffer
      : high + atrVal * cfg.slAtrBuffer;

  const minRR = ctx.minStructuralRR ?? frame.config.minStructuralRR;
  const targets = buildTargets(direction, entry, protectedSl, bands.vwap, cfg);
  if (
    !hasValidStructuralRR(direction, entry, protectedSl, targets[0].price, minRR)
  ) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_STRUCTURAL_RR" };
  }

  const risk = Math.abs(entry - protectedSl);
  return {
    kind: "SIGNAL",
    id,
    name: "VWAP Band Bounce",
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
    confidence: 0.76,
    reasons: [direction === "LONG" ? "VWAP_LOWER_BAND_BOUNCE" : "VWAP_UPPER_BAND_BOUNCE"],
    metadata: {
      vwap: bands.vwap,
      stdDev: bands.stdDev,
      lower1,
      lower2,
      upper1,
      upper2,
    },
  };
}

export function createVwapBandBounceDescriptor(
  patch?: VwapBandBounceConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "VWAP_BAND_BOUNCE",
    name: "VWAP Band Bounce",
    category: "INTRADAY",
    group: "VWAP",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateVwapBandBounce(ctx, patch),
  };
}
