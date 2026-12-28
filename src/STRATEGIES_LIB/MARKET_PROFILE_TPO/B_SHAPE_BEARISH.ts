// src/STRATEGIES_LIB/MARKET_PROFILE_TPO/B_SHAPE_BEARISH.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/MARKET_PROFILE_TPO/B_SHAPE_BEARISH.ts — STEP 03 (#24)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Detects a bearish b-shape TPO profile (narrow upper stem + fat lower bell
 *   concentration + lower POC position), 100% mathematically symmetric to
 *   `P_SHAPE_BULLISH.ts` (#23), and outputs flat detection metrics plus
 *   `StructuralOverlayPayload`. Zero trade boxes, zero UI, zero fake prints.
 *
 * INPUTS:
 *   - `FeatureFrame`, `StructuralOverlayPayload`, `OverlayDataRecord` (from `../CORE`)
 *   - `TpoDistributionResult` (from `TPO_DISTRIBUTION_ENGINE.ts` #21)
 *   - `BShapeConfigPatch` (`maxPocPositionPct`, `maxStemRatio`, `minLowerBellSharePct`)
 *
 * EXPORTS:
 *   - Types: BShapeConfig, BShapeConfigPatch, BShapeDetectionResult
 *   - Constants: DEFAULT_B_SHAPE_CONFIG
 *   - Functions: detectBShapeBearish, toBShapeOverlayPayload
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless detector).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../CORE`, `TPO_DISTRIBUTION_ENGINE.ts` (#21),
 *     `P_SHAPE_BULLISH.ts` (#23)
 *   - Downstream: `THIN_PROFILE_TREND.ts` (#26), `index.ts` (#27)
 * ============================================================================
 */

import type {
  FeatureFrame,
  OverlayDataRecord,
  StructuralOverlayPayload,
} from "../CORE";
import type {
  TpoBalanceState,
  TpoDistributionResult,
} from "./TPO_DISTRIBUTION_ENGINE";

/** Configuration thresholds for b-shape (lower-distribution) detection. */
export interface BShapeConfig {
  readonly maxPocPositionPct: number;
  readonly maxStemRatio: number;
  readonly minLowerBellSharePct: number;
}

/** Optional partial overrides for `BShapeConfig`. */
export interface BShapeConfigPatch {
  readonly maxPocPositionPct?: number;
  readonly maxStemRatio?: number;
  readonly minLowerBellSharePct?: number;
}

/** Typed b-shape structural output (no entry/SL/target/RR fields). */
export interface BShapeDetectionResult {
  readonly available: boolean;
  readonly detected: boolean;
  readonly strength: number;
  readonly pocPositionPct: number;
  readonly stemRatio: number;
  readonly lowerBellSharePct: number;
  readonly upperStemSharePct: number;
  readonly balance: TpoBalanceState;
  readonly reason: string;
}

/** Symmetric inverse of `DEFAULT_P_SHAPE_CONFIG` for bearish b-shape profiles. */
export const DEFAULT_B_SHAPE_CONFIG: BShapeConfig = Object.freeze({
  maxPocPositionPct: 1 - 0.62,
  maxStemRatio: 0.55,
  minLowerBellSharePct: 0.45,
});

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

function resolveBShapeConfig(patch?: BShapeConfigPatch): BShapeConfig {
  const d = DEFAULT_B_SHAPE_CONFIG;
  const maxPoc =
    patch?.maxPocPositionPct !== undefined &&
    Number.isFinite(patch.maxPocPositionPct) &&
    patch.maxPocPositionPct > 0 &&
    patch.maxPocPositionPct < 1
      ? patch.maxPocPositionPct
      : d.maxPocPositionPct;
  const maxStem =
    patch?.maxStemRatio !== undefined &&
    Number.isFinite(patch.maxStemRatio) &&
    patch.maxStemRatio > 0
      ? patch.maxStemRatio
      : d.maxStemRatio;
  const minBell =
    patch?.minLowerBellSharePct !== undefined &&
    Number.isFinite(patch.minLowerBellSharePct) &&
    patch.minLowerBellSharePct > 0 &&
    patch.minLowerBellSharePct < 1
      ? patch.minLowerBellSharePct
      : d.minLowerBellSharePct;

  return {
    maxPocPositionPct: maxPoc,
    maxStemRatio: maxStem,
    minLowerBellSharePct: minBell,
  };
}
function resolveLastFiniteTimestampMs(frame: FeatureFrame): number {
  for (let i = frame.length - 1; i >= 0; i -= 1) {
    const ts = frame.timestampsMs[i];
    if (Number.isFinite(ts) && ts > 0) return ts;
  }
  return 0;
}

/**
 * Evaluates whether a `TpoDistributionResult` exhibits a bearish b-shape
 * (long-liquidation / lower-bell distribution with a narrow upper stem),
 * 100% symmetric to `detectPShapeBullish` (#23).
 */
export function detectBShapeBearish(
  tpo: TpoDistributionResult,
  configPatch?: BShapeConfigPatch
): BShapeDetectionResult {
  const cfg = resolveBShapeConfig(configPatch);
  const rows = tpo.rowCount;
  const counts = tpo.bucketCounts;

  if (
    !tpo.available ||
    rows < 6 ||
    tpo.totalTpos <= 0 ||
    tpo.pocIndex < 0 ||
    counts.length < rows
  ) {
    return {
      available: false,
      detected: false,
      strength: 0,
      pocPositionPct: 0,
      stemRatio: 0,
      lowerBellSharePct: 0,
      upperStemSharePct: 0,
      balance: "UNAVAILABLE",
      reason: "TPO_UNAVAILABLE",
    };
  }

  // Symmetric split: on odd row counts, split the exact center row 50/50.
  const half = Math.floor(rows * 0.5);
  let lowerSum = 0;
  let upperSum = 0;
  let halfRows = half;

  for (let i = 0; i < half; i += 1) {
    lowerSum += counts[i];
  }
  for (let i = rows - half; i < rows; i += 1) {
    upperSum += counts[i];
  }
  if (rows % 2 === 1) {
    const midWeight = counts[half] * 0.5;
    lowerSum += midWeight;
    upperSum += midWeight;
    halfRows += 0.5;
  }

  const total = lowerSum + upperSum;
  if (total <= 0) {
    return {
      available: false,
      detected: false,
      strength: 0,
      pocPositionPct: 0,
      stemRatio: 0,
      lowerBellSharePct: 0,
      upperStemSharePct: 0,
      balance: "UNAVAILABLE",
      reason: "EMPTY_TPO_BUCKETS",
    };
  }

  const lowerDensity = halfRows > 0 ? lowerSum / halfRows : 0;
  const upperDensity = halfRows > 0 ? upperSum / halfRows : 0;
  const stemRatio =
    lowerDensity > 0 ? upperDensity / lowerDensity : upperDensity > 0 ? 1 : 0;

  const lowerBellSharePct = lowerSum / total;
  const upperStemSharePct = upperSum / total;
  const pocPositionPct = rows > 1 ? tpo.pocIndex / (rows - 1) : 0.5;

  const pocOk = pocPositionPct <= cfg.maxPocPositionPct;
  const stemOk = stemRatio <= cfg.maxStemRatio;
  const bellOk = lowerBellSharePct >= cfg.minLowerBellSharePct;
  const detected = pocOk && stemOk && bellOk;

  const pocScore = clamp01(1 - pocPositionPct);
  const stemScore = clamp01(1 - stemRatio);
  const bellScore = clamp01(lowerBellSharePct);
  const strength = clamp01(0.4 * pocScore + 0.35 * stemScore + 0.25 * bellScore);

  const reason = detected
    ? "B_SHAPE_LOWER_BELL_CONFIRMED"
    : !pocOk
      ? "POC_NOT_IN_LOWER_ZONE"
      : !stemOk
        ? "UPPER_STEM_TOO_THICK"
        : "LOWER_BELL_SHARE_LOW";

  return {
    available: true,
    detected,
    strength,
    pocPositionPct,
    stemRatio,
    lowerBellSharePct,
    upperStemSharePct,
    balance: tpo.balance,
    reason,
  };
}

/** Converts `BShapeDetectionResult` into a flat `StructuralOverlayPayload`. */
export function toBShapeOverlayPayload(
  frame: FeatureFrame,
  result: BShapeDetectionResult,
  id: string = "B_SHAPE_BEARISH",
  name: string = "b-Shape Bearish TPO"
): StructuralOverlayPayload {
  const data: OverlayDataRecord = {
    balance: result.balance,
    available: result.available,
    shape: result.detected ? "B_SHAPE" : "NONE",
    detected: result.detected,
    strength: result.available ? result.strength : null,
    pocPositionPct: result.available ? result.pocPositionPct : null,
    stemRatio: result.available ? result.stemRatio : null,
    reason: result.reason,
  };

  return {
    kind: "OVERLAY",
    id,
    name,
    overlayType: "MARKET_PROFILE_TPO",
    symbol: frame.symbol,
    timeframe: frame.timeframe,
    asOfMs: resolveLastFiniteTimestampMs(frame),
    data,
  };
}
