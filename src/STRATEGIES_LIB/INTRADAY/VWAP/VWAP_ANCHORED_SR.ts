// src/STRATEGIES_LIB/INTRADAY/VWAP/VWAP_ANCHORED_SR.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/VWAP/VWAP_ANCHORED_SR.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric pullbacks and rejections off Anchored VWAP (AVWAP)
 *   anchored to the latest causally confirmed `swingPoints` (`swl` for LONG,
 *   `swh` for SHORT) or session open (`istDayKeys` > 0 change). Fails closed
 *   with `VOLUME_UNAVAILABLE` when cumulative anchor volume is zero.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `VwapAnchoredSrConfigPatch`
 *
 * EXPORTS:
 *   - Types: VwapAnchoredSrConfig, VwapAnchoredSrConfigPatch
 *   - Constants: DEFAULT_VWAP_ANCHORED_SR_CONFIG
 *   - Functions: evaluateVwapAnchoredSr, createVwapAnchoredSrDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`swingPoints`, `atr`, `sliceFeatureFrame`,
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
  sliceFeatureFrame,
  swingPoints,
} from "../../CORE";

export interface VwapAnchoredSrConfig {
  readonly pivotLeftRight: number;
  readonly touchToleranceAtr: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface VwapAnchoredSrConfigPatch {
  readonly pivotLeftRight?: number;
  readonly touchToleranceAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_VWAP_ANCHORED_SR_CONFIG: VwapAnchoredSrConfig =
  Object.freeze({
    pivotLeftRight: 3,
    touchToleranceAtr: 0.35,
    slAtrBuffer: 0.25,
    t1R: 1.5,
    t2R: 2.25,
    t3R: 3.0,
  });

function findSessionAnchor(frame: FeatureFrame, barIndex: number): number {
  const keys = frame.istDayKeys;
  if (!keys || keys.length <= barIndex) return -1;
  const active = keys[barIndex];
  if (active <= 0) return -1;
  for (let i = barIndex; i >= 0; i -= 1) {
    const k = keys[i];
    if (k > 0 && k !== active) return i + 1;
  }
  return 0;
}

function computeAnchoredVwap(
  frame: FeatureFrame,
  anchorIdx: number,
  barIndex: number
): { readonly avwap: number; readonly prevAvwap: number; readonly valid: boolean } {
  const sessionKey = frame.istDayKeys[barIndex];
  if (anchorIdx < 0 || sessionKey <= 0) {
    return { avwap: NaN, prevAvwap: NaN, valid: false };
  }
  let cumVol = 0;
  let cumPv = 0;
  let prevAvwap = NaN;

  for (let i = anchorIdx; i <= barIndex; i += 1) {
    if (frame.validMask[i] !== 1 || frame.istDayKeys[i] !== sessionKey) continue;
    const vol = frame.volume[i];
    if (!Number.isFinite(vol) || vol <= 0) continue;
    const tp = (frame.high[i] + frame.low[i] + frame.close[i]) / 3;
    if (!Number.isFinite(tp)) continue;
    cumVol += vol;
    cumPv += tp * vol;
    if (i < barIndex && cumVol > 0) prevAvwap = cumPv / cumVol;
  }

  if (cumVol <= 0) return { avwap: NaN, prevAvwap: NaN, valid: false };
  const avwap = cumPv / cumVol;
  return {
    avwap,
    prevAvwap: Number.isFinite(prevAvwap) ? prevAvwap : avwap,
    valid: true,
  };
}

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: VwapAnchoredSrConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateVwapAnchoredSr(
  ctx: StrategyContext,
  patch?: VwapAnchoredSrConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "VWAP_ANCHORED_SR";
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

  const cfg: VwapAnchoredSrConfig = {
    ...DEFAULT_VWAP_ANCHORED_SR_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const sessionAnchor = findSessionAnchor(sliced, barIndex);
  if (sessionAnchor < 0) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_SESSION_KEY" };
  }

  const atrVal = atr(sliced, 14)[barIndex];
  if (!Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "ATR_UNAVAILABLE" };
  }

  const k = Math.max(1, Math.trunc(cfg.pivotLeftRight));
  const swings = swingPoints(sliced, k, k);

  let lastSwlIdx = -1;
  let lastSwhIdx = -1;
  let prevSwl = NaN;
  let prevSwh = NaN;
  for (let i = k; i <= barIndex; i += 1) {
    const swl = swings.swl[i];
    if (Number.isFinite(swl) && swl !== prevSwl) {
      lastSwlIdx = Math.max(0, i - k);
      prevSwl = swl;
    }
    const swh = swings.swh[i];
    if (Number.isFinite(swh) && swh !== prevSwh) {
      lastSwhIdx = Math.max(0, i - k);
      prevSwh = swh;
    }
  }

  const bullAnchor = lastSwlIdx >= sessionAnchor ? lastSwlIdx : sessionAnchor;
  const bearAnchor = lastSwhIdx >= sessionAnchor ? lastSwhIdx : sessionAnchor;

  const bullAvwap = computeAnchoredVwap(sliced, bullAnchor, barIndex);
  const bearAvwap = computeAnchoredVwap(sliced, bearAnchor, barIndex);
  if (!bullAvwap.valid && !bearAvwap.valid) {
    return { kind: "NONE", id, asOfMs, reason: "VOLUME_UNAVAILABLE" };
  }

  const tol = atrVal * cfg.touchToleranceAtr;
  const open = sliced.open[barIndex];
  const low = sliced.low[barIndex];
  const high = sliced.high[barIndex];
  const close = sliced.close[barIndex];

  const isLong =
    bullAvwap.valid &&
    bullAvwap.avwap >= bullAvwap.prevAvwap &&
    low <= bullAvwap.avwap + tol &&
    close > bullAvwap.avwap &&
    close > open;

  const isShort =
    bearAvwap.valid &&
    bearAvwap.avwap <= bearAvwap.prevAvwap &&
    high >= bearAvwap.avwap - tol &&
    close < bearAvwap.avwap &&
    close < open;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_AVWAP_REJECTION" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const anchorAvwap = isLong ? bullAvwap.avwap : bearAvwap.avwap;
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(low, anchorAvwap) - atrVal * cfg.slAtrBuffer
      : Math.max(high, anchorAvwap) + atrVal * cfg.slAtrBuffer;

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
    name: "Anchored VWAP S/R",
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
    confidence: 0.77,
    reasons: [direction === "LONG" ? "AVWAP_SUPPORT_BOUNCE" : "AVWAP_RESISTANCE_REJECT"],
    metadata: { avwap: anchorAvwap, anchorIdx: isLong ? bullAnchor : bearAnchor },
  };
}

export function createVwapAnchoredSrDescriptor(
  patch?: VwapAnchoredSrConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "VWAP_ANCHORED_SR",
    name: "Anchored VWAP S/R",
    category: "INTRADAY",
    group: "VWAP",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateVwapAnchoredSr(ctx, patch),
  };
}
