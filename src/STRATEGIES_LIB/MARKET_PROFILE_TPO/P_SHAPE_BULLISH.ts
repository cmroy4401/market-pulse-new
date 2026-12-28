// src/STRATEGIES_LIB/MARKET_PROFILE_TPO/P_SHAPE_BULLISH.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/MARKET_PROFILE_TPO/P_SHAPE_BULLISH.ts — STEP 03 (#23)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Detects a bullish P-shape TPO profile (narrow lower stem + fat upper bell
 *   concentration + upper POC position) and outputs flat detection metrics
 *   (`detected`, `strength`, `pocPositionPct`, `stemRatio`, `reason`) plus
 *   `StructuralOverlayPayload`. Zero trade boxes, zero UI, zero fake prints.
 *
 * INPUTS:
 *   - `FeatureFrame`, `StructuralOverlayPayload`, `OverlayDataRecord` (from `../CORE`)
 *   - `TpoDistributionResult` (from `TPO_DISTRIBUTION_ENGINE.ts` #21)
 *   - `PShapeConfigPatch` (`minPocPositionPct`, `maxStemRatio`, `minBellSharePct`)
 *
 * EXPORTS:
 *   - Types: PShapeConfig, PShapeConfigPatch, PShapeDetectionResult
 *   - Constants: DEFAULT_P_SHAPE_CONFIG
 *   - Functions: detectPShapeBullish, toPShapeOverlayPayload
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless detector).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../CORE`, `TPO_DISTRIBUTION_ENGINE.ts` (#21)
 *   - Downstream: `B_SHAPE_BEARISH.ts` (#24), `THIN_PROFILE_TREND.ts` (#26),
 *     `index.ts` (#27)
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

/** Configuration thresholds for P-shape (upper-distribution) detection. */
export interface PShapeConfig {
  readonly minPocPositionPct: number;
  readonly maxStemRatio: number;
  readonly minUpperBellSharePct: number;
}

/** Optional partial overrides for `PShapeConfig`. */
export interface PShapeConfigPatch {
  readonly minPocPositionPct?: number;
  readonly maxStemRatio?: number;
  readonly minUpperBellSharePct?: number;
}

/** Typed P-shape structural output (no entry/SL/target/RR fields). */
export interface PShapeDetectionResult {
  readonly available: boolean;
  readonly detected: boolean;
  readonly strength: number;
  readonly pocPositionPct: number;
  readonly stemRatio: number;
  readonly upperBellSharePct: number;
  readonly lowerStemSharePct: number;
  readonly balance: TpoBalanceState;
  readonly reason: string;
}

/** Default structural thresholds for bullish P-shape profiles. */
export const DEFAULT_P_SHAPE_CONFIG: PShapeConfig = Object.freeze({
  minPocPositionPct: 0.62,
  maxStemRatio: 0.55,
  minUpperBellSharePct: 0.45,
});

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

function resolvePShapeConfig(patch?: PShapeConfigPatch): PShapeConfig {
  const d = DEFAULT_P_SHAPE_CONFIG;
  const minPoc =
    patch?.minPocPositionPct !== undefined &&
    Number.isFinite(patch.minPocPositionPct) &&
    patch.minPocPositionPct > 0 &&
    patch.minPocPositionPct < 1
      ? patch.minPocPositionPct
      : d.minPocPositionPct;
  const maxStem =
    patch?.maxStemRatio !== undefined &&
    Number.isFinite(patch.maxStemRatio) &&
    patch.maxStemRatio > 0
      ? patch.maxStemRatio
      : d.maxStemRatio;
  const minBell =
    patch?.minUpperBellSharePct !== undefined &&
    Number.isFinite(patch.minUpperBellSharePct) &&
    patch.minUpperBellSharePct > 0 &&
    patch.minUpperBellSharePct < 1
      ? patch.minUpperBellSharePct
      : d.minUpperBellSharePct;

  return {
    minPocPositionPct: minPoc,
    maxStemRatio: maxStem,
    minUpperBellSharePct: minBell,
  };
}
/**
 * Evaluates whether a `TpoDistributionResult` exhibits a bullish P-shape
 * (short-covering / upper-bell distribution with a narrow lower stem).
 */
export function detectPShapeBullish(
  tpo: TpoDistributionResult,
  configPatch?: PShapeConfigPatch
): PShapeDetectionResult {
  const cfg = resolvePShapeConfig(configPatch);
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
      upperBellSharePct: 0,
      lowerStemSharePct: 0,
      balance: "UNAVAILABLE",
      reason: "TPO_UNAVAILABLE",
    };
  }

  const splitIdx = Math.max(1, Math.min(rows - 1, Math.floor(rows * 0.5)));
  let lowerSum = 0;
  let upperSum = 0;
  let lowerRows = 0;
  let upperRows = 0;

  for (let i = 0; i < splitIdx; i += 1) {
    lowerSum += counts[i];
    lowerRows += 1;
  }
  for (let i = splitIdx; i < rows; i += 1) {
    upperSum += counts[i];
    upperRows += 1;
  }

  const total = lowerSum + upperSum;
  if (total <= 0) {
    return {
      available: false,
      detected: false,
      strength: 0,
      pocPositionPct: 0,
      stemRatio: 0,
      upperBellSharePct: 0,
      lowerStemSharePct: 0,
      balance: "UNAVAILABLE",
      reason: "EMPTY_TPO_BUCKETS",
    };
  }

  const lowerDensity = lowerRows > 0 ? lowerSum / lowerRows : 0;
  const upperDensity = upperRows > 0 ? upperSum / upperRows : 0;
  const stemRatio =
    upperDensity > 0 ? lowerDensity / upperDensity : lowerDensity > 0 ? 1 : 0;

  const upperBellSharePct = upperSum / total;
  const lowerStemSharePct = lowerSum / total;
  const pocPositionPct = rows > 1 ? tpo.pocIndex / (rows - 1) : 0.5;

  const pocOk = pocPositionPct >= cfg.minPocPositionPct;
  const stemOk = stemRatio <= cfg.maxStemRatio;
  const bellOk = upperBellSharePct >= cfg.minUpperBellSharePct;
  const detected = pocOk && stemOk && bellOk;

  const pocScore = clamp01(pocPositionPct);
  const stemScore = clamp01(1 - stemRatio);
  const bellScore = clamp01(upperBellSharePct);
  const strength = clamp01(0.4 * pocScore + 0.35 * stemScore + 0.25 * bellScore);

  const reason = detected
    ? "P_SHAPE_UPPER_BELL_CONFIRMED"
    : !pocOk
      ? "POC_NOT_IN_UPPER_ZONE"
      : !stemOk
        ? "LOWER_STEM_TOO_THICK"
        : "UPPER_BELL_SHARE_LOW";

  return {
    available: true,
    detected,
    strength,
    pocPositionPct,
    stemRatio,
    upperBellSharePct,
    lowerStemSharePct,
    balance: tpo.balance,
    reason,
  };
}

/** Converts `PShapeDetectionResult` into a flat `StructuralOverlayPayload`. */
export function toPShapeOverlayPayload(
  frame: FeatureFrame,
  result: PShapeDetectionResult,
  id: string = "P_SHAPE_BULLISH",
  name: string = "P-Shape Bullish TPO"
): StructuralOverlayPayload {
  const data: OverlayDataRecord = {
    balance: result.balance,
    available: result.available,
    shape: result.detected ? "P_SHAPE" : "NONE",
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
    category: "OVERLAY",
    overlayType: "MARKET_PROFILE_TPO",
    symbol: frame.symbol,
    timeframe: frame.timeframe,
    asOfMs: frame.length > 0 ? frame.timestampsMs[frame.length - 1] : 0,
    data,
  };
}
