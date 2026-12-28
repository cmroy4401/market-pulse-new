// src/STRATEGIES_LIB/INTRADAY/PULLBACK/SR_FLIP_PULLBACK.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/PULLBACK/SR_FLIP_PULLBACK.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Support/Resistance polarity-flip retest signals using
 *   causally confirmed `swingPoints` (`swh`, `swl`) and `prevDayLevels`
 *   (`pdh`, `pdl`), requiring a breakout within `retestWindowBars` followed
 *   by a retest hold and reclaim close strictly up to `ctx.evalIndex`.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SrFlipPullbackConfigPatch`
 *
 * EXPORTS:
 *   - Types: SrFlipPullbackConfig, SrFlipPullbackConfigPatch
 *   - Constants: DEFAULT_SR_FLIP_PULLBACK_CONFIG
 *   - Functions: evaluateSrFlipPullback, createSrFlipPullbackDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`swingPoints`, `prevDayLevels`, `atr`,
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
  hasValidStructuralRR,
  prevDayLevels,
  sliceFeatureFrame,
  swingPoints,
} from "../../CORE";

export interface SrFlipPullbackConfig {
  readonly pivotK: number;
  readonly retestWindowBars: number;
  readonly tolAtr: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface SrFlipPullbackConfigPatch {
  readonly pivotK?: number;
  readonly retestWindowBars?: number;
  readonly tolAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_SR_FLIP_PULLBACK_CONFIG: SrFlipPullbackConfig =
  Object.freeze({
    pivotK: 3,
    retestWindowBars: 12,
    tolAtr: 0.3,
    slAtrBuffer: 0.25,
    t1R: 1.5,
    t2R: 2.25,
    t3R: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SrFlipPullbackConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateSrFlipPullback(
  ctx: StrategyContext,
  patch?: SrFlipPullbackConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SR_FLIP_PULLBACK";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  const cfg: SrFlipPullbackConfig = {
    ...DEFAULT_SR_FLIP_PULLBACK_CONFIG,
    ...patch,
  };
  const k = Math.max(1, Math.trunc(cfg.pivotK));
  if (len < k * 2 + 3) {
    return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };
  }

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const atrVal = atr(sliced, 14)[barIndex];
  if (!Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "ATR_UNAVAILABLE" };
  }

  const swings = swingPoints(sliced, k, k);
  const prev = prevDayLevels(sliced);

  const candidates: Array<{ level: number; kind: "RES" | "SUP" }> = [];
  if (Number.isFinite(prev.pdh[barIndex])) {
    candidates.push({ level: prev.pdh[barIndex], kind: "RES" });
  }
  if (Number.isFinite(prev.pdl[barIndex])) {
    candidates.push({ level: prev.pdl[barIndex], kind: "SUP" });
  }
  let prevSwh = NaN;
  let prevSwl = NaN;
  for (let i = k; i <= barIndex; i += 1) {
    const sh = swings.swh[i];
    if (Number.isFinite(sh) && sh !== prevSwh) {
      candidates.push({ level: sh, kind: "RES" });
      prevSwh = sh;
    }
    const sl = swings.swl[i];
    if (Number.isFinite(sl) && sl !== prevSwl) {
      candidates.push({ level: sl, kind: "SUP" });
      prevSwl = sl;
    }
  }

  const sessionKey = sliced.istDayKeys[barIndex];
  const winStart = Math.max(1, barIndex - Math.max(1, Math.trunc(cfg.retestWindowBars)));
  const tol = atrVal * cfg.tolAtr;
  const open = sliced.open[barIndex];
  const close = sliced.close[barIndex];
  const low = sliced.low[barIndex];
  const high = sliced.high[barIndex];

  let flippedLevel = NaN;
  let isLong = false;
  let isShort = false;

  for (let c = candidates.length - 1; c >= 0; c -= 1) {
    const item = candidates[c];
    if (item.kind === "RES") {
      let brokeUp = false;
      for (let i = winStart; i < barIndex; i += 1) {
        if (
          sliced.validMask[i] === 1 &&
          sessionKey > 0 &&
          sliced.istDayKeys[i] === sessionKey &&
          sliced.close[i - 1] <= item.level &&
          sliced.close[i] > item.level
        ) {
          brokeUp = true;
          break;
        }
      }
      if (
        brokeUp &&
        low <= item.level + tol &&
        close > item.level &&
        close > open
      ) {
        isLong = true;
        flippedLevel = item.level;
        break;
      }
    } else {
      let brokeDown = false;
      for (let i = winStart; i < barIndex; i += 1) {
        if (
          sliced.validMask[i] === 1 &&
          sessionKey > 0 &&
          sliced.istDayKeys[i] === sessionKey &&
          sliced.close[i - 1] >= item.level &&
          sliced.close[i] < item.level
        ) {
          brokeDown = true;
          break;
        }
      }
      if (
        brokeDown &&
        high >= item.level - tol &&
        close < item.level &&
        close < open
      ) {
        isShort = true;
        flippedLevel = item.level;
        break;
      }
    }
  }

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_SR_FLIP_RETEST" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(low, flippedLevel) - atrVal * cfg.slAtrBuffer
      : Math.max(high, flippedLevel) + atrVal * cfg.slAtrBuffer;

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
    name: "S/R Flip Retest",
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
    reasons: [direction === "LONG" ? "RES_TO_SUP_FLIP_LONG" : "SUP_TO_RES_FLIP_SHORT"],
    metadata: { flippedLevel, atr: atrVal },
  };
}

export function createSrFlipPullbackDescriptor(
  patch?: SrFlipPullbackConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SR_FLIP_PULLBACK",
    name: "S/R Flip Retest",
    category: "INTRADAY",
    group: "PULLBACK",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSrFlipPullback(ctx, patch),
  };
}
