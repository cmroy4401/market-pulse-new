// src/STRATEGIES_LIB/INTRADAY/MOMENTUM/SUPERTREND_FLIP.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/SUPERTREND_FLIP.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Evaluates symmetric Supertrend direction flips (`-1 -> +1` LONG,
 *   `+1 -> -1` SHORT) strictly causally up to `ctx.evalIndex`, anchoring
 *   protective stops to the Supertrend line and enforcing R:R validation.
 *
 * INPUTS:
 *   - `StrategyContext` (`frame`, `evalIndex`, `regime`, `minStructuralRR`)
 *   - Optional `SupertrendFlipConfigPatch`
 *
 * EXPORTS:
 *   - Types: SupertrendFlipConfig, SupertrendFlipConfigPatch
 *   - Constants: DEFAULT_SUPERTREND_FLIP_CONFIG
 *   - Functions: evaluateSupertrendFlip, createSupertrendFlipDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../../CORE` (`supertrend`, `sliceFeatureFrame`,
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
  hasValidStructuralRR,
  sliceFeatureFrame,
  supertrend,
} from "../../CORE";

export interface SupertrendFlipConfig {
  readonly atrPeriod: number;
  readonly multiplier: number;
  readonly t1R: number;
  readonly t2R: number;
  readonly t3R: number;
}

export interface SupertrendFlipConfigPatch {
  readonly atrPeriod?: number;
  readonly multiplier?: number;
  readonly t1R?: number;
  readonly t2R?: number;
  readonly t3R?: number;
}

export const DEFAULT_SUPERTREND_FLIP_CONFIG: SupertrendFlipConfig =
  Object.freeze({
    atrPeriod: 10,
    multiplier: 3,
    t1R: 1.5,
    t2R: 2.25,
    t3R: 3.0,
  });

function buildTargets(
  direction: "LONG" | "SHORT",
  entry: number,
  sl: number,
  cfg: SupertrendFlipConfig
): readonly TargetLevel[] {
  const risk = Math.abs(entry - sl);
  const sign = direction === "LONG" ? 1 : -1;
  return [
    { label: "T1", price: entry + sign * risk * cfg.t1R, rr: cfg.t1R },
    { label: "T2", price: entry + sign * risk * cfg.t2R, rr: cfg.t2R },
    { label: "T3", price: entry + sign * risk * cfg.t3R, rr: cfg.t3R },
  ];
}

export function evaluateSupertrendFlip(
  ctx: StrategyContext,
  patch?: SupertrendFlipConfigPatch
): BoxEligibleSignal | StrategyNeutralResult {
  const id = "SUPERTREND_FLIP";
  const frame: FeatureFrame = ctx.frame;
  const len = frame.length;
  if (len < 12) return { kind: "NONE", id, asOfMs: 0, reason: "INSUFFICIENT_BARS" };

  if (!Number.isFinite(ctx.evalIndex)) return { kind: "NONE", id, asOfMs: 0, reason: "INVALID_EVAL_INDEX" };
  const barIndex = Math.max(0, Math.min(len - 1, Math.trunc(ctx.evalIndex)));
  if (barIndex < 1) return { kind: "NONE", id, asOfMs: frame.timestampsMs[barIndex] ?? 0, reason: "INSUFFICIENT_BARS" };
  const asOfMs = frame.timestampsMs[barIndex];
  if (frame.validMask[barIndex] !== 1) {
    return { kind: "NONE", id, asOfMs, reason: "INVALID_BAR" };
  }
  if (frame.istMinutes[barIndex] < 0 || frame.istMinutes[barIndex] >= frame.config.eodSquareOffMin) {
    return { kind: "NONE", id, asOfMs, reason: "PAST_EOD_CUTOFF" };
  }

  const cfg: SupertrendFlipConfig = {
    ...DEFAULT_SUPERTREND_FLIP_CONFIG,
    ...patch,
  };
  const sliced = sliceFeatureFrame(frame, 0, barIndex + 1);
  const st = supertrend(sliced, cfg.atrPeriod, cfg.multiplier);
  const dirCurr = st.dir[barIndex];
  const dirPrev = st.dir[barIndex - 1];
  const line = st.line[barIndex];

  if (!Number.isFinite(line) || line <= 0) {
    return { kind: "NONE", id, asOfMs, reason: "SUPERTREND_UNAVAILABLE" };
  }

  const isLong = dirPrev < 0 && dirCurr > 0;
  const isShort = dirPrev > 0 && dirCurr < 0;
  if (!isLong && !isShort) {
    return { kind: "NONE", id, asOfMs, reason: "NO_SUPERTREND_FLIP" };
  }

  const direction = isLong ? "LONG" : "SHORT";
  const entry = sliced.close[barIndex];
  const protectedSl = line;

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
    name: "Supertrend Flip",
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
    confidence: 0.78,
    reasons: [direction === "LONG" ? "ST_FLIP_LONG" : "ST_FLIP_SHORT"],
    metadata: { stLine: line, dirPrev, dirCurr },
  };
}

export function createSupertrendFlipDescriptor(
  patch?: SupertrendFlipConfigPatch
): SignalStrategyDescriptor {
  return {
    id: "SUPERTREND_FLIP",
    name: "Supertrend Flip",
    category: "INTRADAY",
    group: "MOMENTUM",
    timeframes: ["1m", "3m", "5m", "15m", "30m"],
    minStructuralRR: 1.5,
    defaultEnabled: true,
    evaluate: (ctx) => evaluateSupertrendFlip(ctx, patch),
  };
}
