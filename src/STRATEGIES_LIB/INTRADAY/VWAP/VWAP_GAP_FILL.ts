// src/STRATEGIES_LIB/INTRADAY/VWAP/VWAP_GAP_FILL.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/VWAP/VWAP_GAP_FILL.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric intraday gap-fill reversals vs `prevDayLevels().pdc`
 *   when price crosses back across `sessionVwap` toward the prior close
 *   (`LONG` gap-down reclaim, `SHORT` gap-up fade) strictly causally up to
 *   `ctx.evalIndex`, gated by structural R:R.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `VwapGapFillConfigPatch`
 *
 * EXPORTS:
 *   - Types: VwapGapFillConfig, VwapGapFillConfigPatch
 *   - Constants: DEFAULT_VWAP_GAP_FILL_CONFIG
 *   - Functions: evaluateVwapGapFill, createVwapGapFillDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`prevDayLevels`, `sessionVwap`, `crossUp`,
 *     `crossDown`, `atr`, `sliceFeatureFrame`, `toIstMinuteOfDay`,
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
  crossDown,
  crossUp,
  hasValidStructuralRR,
  IST_SESSION_CONSTANTS,
  prevDayLevels,
  sessionVwap,
  sliceFeatureFrame,
  toIstMinuteOfDay,
} from "../../CORE";

export interface VwapGapFillConfig {
  readonly minGapPct: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface VwapGapFillConfigPatch {
  readonly minGapPct?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_VWAP_GAP_FILL_CONFIG: VwapGapFillConfig = Object.freeze({
  minGapPct: 0.004,
  slAtrBuffer: 0.3,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function findSessionOpenPrice(frame: FeatureFrame, barIndex: number): number {
  const keys = frame.istDayKeys;
  if (!keys || keys.length <= barIndex) return frame.open[0];
  const active = keys[barIndex];
  if (active <= 0) return frame.open[0];
  for (let i = barIndex; i >= 0; i -= 1) {
    const k = keys[i];
    if (k > 0 && k !== active) {
      const next = i + 1;
      return next <= barIndex ? frame.open[next] : frame.open[barIndex];
    }
  }
  return frame.open[0];
}

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  pdcTarget: number,
  cfg: VwapGapFillConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  const gapDist = Math.abs(pdcTarget - entry);
  const t1Dist = Math.max(risk * cfg.t1R, gapDist);
  return [
    { label: "T1", price: entry + sign * t1Dist, rMultiple: t1Dist / risk },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rMultiple: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rMultiple: cfg.t3R },
  ];
}

export function evaluateVwapGapFill(
  ctx: StrategyContext,
  patch?: VwapGapFillConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "VWAP_GAP_FILL";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len < 2) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

  const barIndex = Math.max(1, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (toIstMinuteOfDay(asOfMs) > IST_SESSION_CONSTANTS.EOD_SQUARE_OFF_MIN) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: VwapGapFillConfig = {
    ...DEFAULT_VWAP_GAP_FILL_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const pdc = prevDayLevels(sliced).pdc[barIndex];
  const vwapSeries = sessionVwap(sliced);
  const atrVal = atr(sliced, 14)[barIndex];
  const vwapVal = vwapSeries[barIndex];

  if (
    !Number.isFinite(pdc) ||
    pdc <= 0 ||
    !Number.isFinite(vwapVal) ||
    !Number.isFinite(atrVal) ||
    atrVal <= 0
  ) {
    return { kind: "NONE", id, asOfMs, reason: "GAP_VWAP_UNAVAILABLE" };
  }

  const sessionOpen = findSessionOpenPrice(sliced, barIndex);
  if (!Number.isFinite(sessionOpen) || sessionOpen <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "SESSION_OPEN_UNAVAILABLE" };
  }

  const gapPct = (sessionOpen - pdc) / pdc;
  const close = sliced.close[barIndex];
  const crossedDown = crossDown(sliced.close, vwapSeries)[barIndex] === 1;
  const crossedUp = crossUp(sliced.close, vwapSeries)[barIndex] === 1;

  const isShort =
    gapPct >= cfg.minGapPct &&
    (crossedDown || close < vwapVal) &&
    close > pdc;
  const isLong =
    gapPct <= -cfg.minGapPct &&
    (crossedUp || close > vwapVal) &&
    close < pdc;

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_VWAP_GAP_FILL" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? Math.min(sliced.low[barIndex], vwapVal) - atrVal * cfg.slAtrBuffer
      : Math.max(sliced.high[barIndex], vwapVal) + atrVal * cfg.slAtrBuffer;

  const minRR = ctx.minStructuralRR ?? 1.5;
  const targets = buildTargets(direction, entry, protectedSl, pdc, cfg);
  if (
    !hasValidStructuralRR(direction, entry, protectedSl, targets[0].price, minRR)
  ) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_STRUCTURAL_RR" };
  }

  const risk = Math.abs(entry - protectedSl);
  return {
    kind: "SIGNAL",
    id,
    name: "VWAP Gap Fill",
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
    confidence: 0.74,
    reasons: [direction === "LONG" ? "GAP_DOWN_VWAP_FILL" : "GAP_UP_VWAP_FADE"],
    metadata: { pdc, sessionOpen, gapPct, vwap: vwapVal },
  };
}

export function createVwapGapFillDescriptor(
  patch?: VwapGapFillConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "VWAP_GAP_FILL",
    name: "VWAP Gap Fill",
    category: "INTRADAY",
    group: "VWAP",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateVwapGapFill(ctx, patch),
  };
}
