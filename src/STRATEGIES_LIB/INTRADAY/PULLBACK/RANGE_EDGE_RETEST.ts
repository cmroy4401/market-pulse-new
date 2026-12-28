// src/STRATEGIES_LIB/INTRADAY/PULLBACK/RANGE_EDGE_RETEST.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/PULLBACK/RANGE_EDGE_RETEST.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric consolidation-box breakout and edge-retest signals
 *   using `rollingMaxDeque` / `rollingMinDeque` strictly causally up to
 *   `ctx.evalIndex`, anchoring stops back inside the box edge with ATR buffer
 *   and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `RangeEdgeRetestConfigPatch`
 *
 * EXPORTS:
 *   - Types: RangeEdgeRetestConfig, RangeEdgeRetestConfigPatch
 *   - Constants: DEFAULT_RANGE_EDGE_RETEST_CONFIG
 *   - Functions: evaluateRangeEdgeRetest, createRangeEdgeRetestDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`rollingMaxDeque`, `rollingMinDeque`, `atr`,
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
  rollingMaxDeque,
  rollingMinDeque,
  sliceFeatureFrame,
} from "../../CORE";

export interface RangeEdgeRetestConfig {
  readonly lookbackBars: number;
  readonly maxBoxAtr: number;
  readonly retestWindowBars: number;
  readonly tolAtr: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface RangeEdgeRetestConfigPatch {
  readonly lookbackBars?: number;
  readonly maxBoxAtr?: number;
  readonly retestWindowBars?: number;
  readonly tolAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_RANGE_EDGE_RETEST_CONFIG: RangeEdgeRetestConfig =
  Object.freeze({
    lookbackBars: 15,
    maxBoxAtr: 2.2,
    retestWindowBars: 6,
    tolAtr: 0.25,
    slAtrBuffer: 0.25,
    t1R: 1.5,
    t2R: 2.25,
    t3R: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: RangeEdgeRetestConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateRangeEdgeRetest(
  ctx: StrategyContext,
  patch?: RangeEdgeRetestConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "RANGE_EDGE_RETEST";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  const cfg: RangeEdgeRetestConfig = {
    ...DEFAULT_RANGE_EDGE_RETEST_CONFIG,
    ...patch,
  };
  const lookback = Math.max(5, Math.trunc(cfg.lookbackBars));
  if (len < lookback + 2) {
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
  const atrSeries = atr(sliced, 14);
  const atrVal = atrSeries[barIndex];
  if (!Number.isFinite(atrVal) || atrVal <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "ATR_UNAVAILABLE" };
  }

  const rollHigh = rollingMaxDeque(sliced.high, lookback);
  const rollLow = rollingMinDeque(sliced.low, lookback);

  const sessionKey = sliced.istDayKeys[barIndex];
  const winStart = Math.max(1, barIndex - Math.max(1, Math.trunc(cfg.retestWindowBars)));
  const tol = atrVal * cfg.tolAtr;
  const open = sliced.open[barIndex];
  const close = sliced.close[barIndex];
  const low = sliced.low[barIndex];
  const high = sliced.high[barIndex];

  let boxHigh = NaN;
  let boxLow = NaN;
  let isLong = false;
  let isShort = false;

  for (let b = barIndex - 1; b >= winStart; b -= 1) {
    if (sliced.validMask[b] !== 1 || sessionKey <= 0 || sliced.istDayKeys[b] !== sessionKey) {
      continue;
    }
    const bh = rollHigh[b - 1];
    const bl = rollLow[b - 1];
    const bAtr = Number.isFinite(atrSeries[b]) && atrSeries[b] > 0 ? atrSeries[b] : atrVal;
    if (!Number.isFinite(bh) || !Number.isFinite(bl) || bh <= bl) continue;
    if (bh - bl > bAtr * cfg.maxBoxAtr) continue;

    if (
      sliced.close[b - 1] <= bh &&
      sliced.close[b] > bh &&
      low <= bh + tol &&
      close > bh &&
      close > open
    ) {
      boxHigh = bh;
      boxLow = bl;
      isLong = true;
      break;
    }
    if (
      sliced.close[b - 1] >= bl &&
      sliced.close[b] < bl &&
      high >= bl - tol &&
      close < bl &&
      close < open
    ) {
      boxHigh = bh;
      boxLow = bl;
      isShort = true;
      break;
    }
  }

  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_RANGE_EDGE_RETEST" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? boxHigh - atrVal * cfg.slAtrBuffer
      : boxLow + atrVal * cfg.slAtrBuffer;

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
    name: "Range Edge Retest",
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
    reasons: [direction === "LONG" ? "BOX_HIGH_RETEST_LONG" : "BOX_LOW_RETEST_SHORT"],
    metadata: { boxHigh, boxLow, atr: atrVal },
  };
}

export function createRangeEdgeRetestDescriptor(
  patch?: RangeEdgeRetestConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "RANGE_EDGE_RETEST",
    name: "Range Edge Retest",
    category: "INTRADAY",
    group: "PULLBACK",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateRangeEdgeRetest(ctx, patch),
  };
}
