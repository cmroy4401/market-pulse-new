// src/STRATEGIES_LIB/INTRADAY/BREAKOUT/OPENING_DRIVE.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/OPENING_DRIVE.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates strong directional opening-drive breakout/breakdown signals
 *   during the first 15-30 minutes of the IST session (`MARKET_OPEN_MIN` to
 *   `ORB_30_END_MIN`), enforcing body-to-range quality, ATR expansion,
 *   symmetric LONG/SHORT stops, and structural R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `OpeningDriveConfigPatch`
 *
 * EXPORTS:
 *   - Types: OpeningDriveConfig, OpeningDriveConfigPatch
 *   - Constants: DEFAULT_OPENING_DRIVE_CONFIG
 *   - Functions: evaluateOpeningDrive, createOpeningDriveDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`sessionExtremes`, `atr`, `sliceFeatureFrame`,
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
  IST_SESSION_CONSTANTS,
  sessionExtremes,
  sliceFeatureFrame,
  toIstMinuteOfDay,
} from "../../CORE";

export interface OpeningDriveConfig {
  readonly minBodyToRange: number;
  readonly minBodyAtr: number;
  readonly slAtrBuffer: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface OpeningDriveConfigPatch {
  readonly minBodyToRange?: number;
  readonly minBodyAtr?: number;
  readonly slAtrBuffer?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_OPENING_DRIVE_CONFIG: OpeningDriveConfig = Object.freeze({
  minBodyToRange: 0.65,
  minBodyAtr: 0.6,
  slAtrBuffer: 0.25,
  t1R: 1.5,
  t2R: 2.25,
  t3R: 3.0,
});

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: OpeningDriveConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateOpeningDrive(
  ctx: StrategyContext,
  patch?: OpeningDriveConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "OPENING_DRIVE";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len === 0) return { kind: "NONE", id, asOfMs: 0, reason: "EMPTY_FRAME" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }

  const minIst = toIstMinuteOfDay(asOfMs);
  if (minIst < IST_SESSION_CONSTANTS.MARKET_OPEN_MIN) {
    return { kind: "NONE", id, asOfMs, reason: "PRE_MARKET" };
  }
  if (minIst > IST_SESSION_CONSTANTS.ORB_30_END_MIN) {
    return { kind: "NONE", id, asOfMs, reason: "OUTSIDE_DRIVE_WINDOW" };
  }

  const cfg: OpeningDriveConfig = { ...DEFAULT_OPENING_DRIVE_CONFIG, ...patch };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const extremes = sessionExtremes(sliced);
  const atrVal = atr(sliced, 14)[barIndex];
  const open = sliced.open[barIndex];
  const high = sliced.high[barIndex];
  const low = sliced.low[barIndex];
  const close = sliced.close[barIndex];
  const range = high - low;
  const body = Math.abs(close - open);

  if (!Number.isFinite(atrVal) || atrVal <= 0 || range <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "ATR_OR_RANGE_INVALID" };
  }

  const bodyRatio = body / range;
  if (bodyRatio < cfg.minBodyToRange || body < atrVal * cfg.minBodyAtr) {
    return { kind: "NONE", id, asOfMs, reason: "WEAK_OPENING_DRIVE" };
  }

  const isLong = close > open && high >= extremes.hod[barIndex];
  const isShort = close < open && low <= extremes.lod[barIndex];
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_DRIVE_DIRECTION" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = close;
  const protectedSl =
    direction === "LONG"
      ? low - atrVal * cfg.slAtrBuffer
      : high + atrVal * cfg.slAtrBuffer;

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
    name: "Opening Drive Breakout",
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
    confidence: Math.min(0.92, 0.68 + bodyRatio * 0.2),
    reasons: [direction === "LONG" ? "BULL_OPENING_DRIVE" : "BEAR_OPENING_DRIVE"],
    metadata: { bodyRatio, atr: atrVal },
  };
}

export function createOpeningDriveDescriptor(
  patch?: OpeningDriveConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "OPENING_DRIVE",
    name: "Opening Drive Breakout",
    category: "INTRADAY",
    group: "BREAKOUT",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateOpeningDrive(ctx, patch),
  };
}
