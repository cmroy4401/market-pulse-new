// src/STRATEGIES_LIB/MARKET_PROFILE_TPO/D_SHAPE_BALANCE.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/MARKET_PROFILE_TPO/D_SHAPE_BALANCE.ts — STEP 03 (#25)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Detects a balanced D-shape (Gaussian / rotational) TPO profile with a
 *   central POC, symmetric upper/lower volume tails, and low distribution
 *   skew, outputting flat detection metrics (`detected`, `strength`,
 *   `pocCenterDistancePct`, `tailSymmetryScore`, `reason`) plus
 *   `StructuralOverlayPayload`. Zero trade boxes, zero UI, zero fake prints.
 *
 * INPUTS:
 *   - `FeatureFrame`, `StructuralOverlayPayload`, `OverlayDataRecord` (from `../CORE`)
 *   - `TpoDistributionResult` (from `TPO_DISTRIBUTION_ENGINE.ts` #21)
 *   - `DShapeConfigPatch` (`maxPocCenterOffsetPct`, `minTailSymmetryScore`,
 *     `maxSkewMagnitude`)
 *
 * EXPORTS:
 *   - Types: DShapeConfig, DShapeConfigPatch, DShapeDetectionResult
 *   - Constants: DEFAULT_D_SHAPE_CONFIG
 *   - Functions: detectDShapeBalance, toDShapeOverlayPayload
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless detector).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../CORE`, `TPO_DISTRIBUTION_ENGINE.ts` (#21)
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

/** Configuration thresholds for D-shape (balanced bell) detection. */
export interface DShapeConfig {
  readonly maxPocCenterOffsetPct: number;
  readonly minTailSymmetryScore: number;
  readonly maxSkewMagnitude: number;
}

/** Optional partial overrides for `DShapeConfig`. */
export interface DShapeConfigPatch {
  readonly maxPocCenterOffsetPct?: number;
  readonly minTailSymmetryScore?: number;
  readonly maxSkewMagnitude?: number;
}

/** Typed D-shape balance output (no entry/SL/target/RR fields). */
export interface DShapeDetectionResult {
  readonly available: boolean;
  readonly detected: boolean;
  readonly strength: number;
  readonly pocCenterOffsetPct: number;
  readonly tailSymmetryScore: number;
  readonly skewMagnitude: number;
  readonly balance: TpoBalanceState;
  readonly reason: string;
}

/** Default thresholds for balanced rotational D-shape profiles. */
export const DEFAULT_D_SHAPE_CONFIG: DShapeConfig = Object.freeze({
  maxPocCenterOffsetPct: 0.22,
  minTailSymmetryScore: 0.6,
  maxSkewMagnitude: 0.35,
});

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

function resolveDShapeConfig(patch?: DShapeConfigPatch): DShapeConfig {
  const d = DEFAULT_D_SHAPE_CONFIG;
  const maxOffset =
    patch?.maxPocCenterOffsetPct !== undefined &&
    Number.isFinite(patch.maxPocCenterOffsetPct) &&
    patch.maxPocCenterOffsetPct > 0 &&
    patch.maxPocCenterOffsetPct < 1
      ? patch.maxPocCenterOffsetPct
      : d.maxPocCenterOffsetPct;
  const minSym =
    patch?.minTailSymmetryScore !== undefined &&
    Number.isFinite(patch.minTailSymmetryScore) &&
    patch.minTailSymmetryScore >= 0 &&
    patch.minTailSymmetryScore <= 1
      ? patch.minTailSymmetryScore
      : d.minTailSymmetryScore;
  const maxSkew =
    patch?.maxSkewMagnitude !== undefined &&
    Number.isFinite(patch.maxSkewMagnitude) &&
    patch.maxSkewMagnitude >= 0
      ? patch.maxSkewMagnitude
      : d.maxSkewMagnitude;

  return {
    maxPocCenterOffsetPct: maxOffset,
    minTailSymmetryScore: minSym,
    maxSkewMagnitude: maxSkew,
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
 * Evaluates whether a `TpoDistributionResult` forms a balanced D-shape
 * (central POC, symmetric upper/lower distribution, rotational regime).
 */
export function detectDShapeBalance(
  tpo: TpoDistributionResult,
  configPatch?: DShapeConfigPatch
): DShapeDetectionResult {
  const cfg = resolveDShapeConfig(configPatch);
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
      pocCenterOffsetPct: 1,
      tailSymmetryScore: 0,
      skewMagnitude: 1,
      balance: "UNAVAILABLE",
      reason: "TPO_UNAVAILABLE",
    };
  }

  // Symmetric split: on odd row counts, split the exact center row 50/50.
  const half = Math.floor(rows * 0.5);
  let lowerSum = 0;
  let upperSum = 0;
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
  }

  const total = lowerSum + upperSum;
  if (total <= 0) {
    return {
      available: false,
      detected: false,
      strength: 0,
      pocCenterOffsetPct: 1,
      tailSymmetryScore: 0,
      skewMagnitude: 1,
      balance: "UNAVAILABLE",
      reason: "EMPTY_TPO_BUCKETS",
    };
  }

  const pocPos = rows > 1 ? tpo.pocIndex / (rows - 1) : 0.5;
  const pocCenterOffsetPct = Math.abs(pocPos - 0.5) * 2;

  const tailBand = Math.max(1, Math.floor(rows * 0.2));
  let lowerTail = 0;
  let upperTail = 0;
  for (let i = 0; i < tailBand; i += 1) {
    lowerTail += counts[i];
    upperTail += counts[rows - 1 - i];
  }

  const tailMax = Math.max(lowerTail, upperTail);
  const tailSymmetryScore =
    tailMax > 0 ? Math.min(lowerTail, upperTail) / tailMax : 0;

  const skewMagnitude = Math.abs(upperSum - lowerSum) / total;

  const centerOk = pocCenterOffsetPct <= cfg.maxPocCenterOffsetPct;
  const symOk = tailSymmetryScore >= cfg.minTailSymmetryScore;
  const skewOk = skewMagnitude <= cfg.maxSkewMagnitude;
  const detected = centerOk && symOk && skewOk;

  const centerScore = clamp01(1 - pocCenterOffsetPct);
  const skewScore = clamp01(1 - skewMagnitude);
  const strength = clamp01(
    0.4 * centerScore + 0.35 * tailSymmetryScore + 0.25 * skewScore
  );

  const reason = detected
    ? "D_SHAPE_BALANCE_CONFIRMED"
    : !centerOk
      ? "POC_OFF_CENTER"
      : !symOk
        ? "TAIL_ASYMMETRY_HIGH"
        : "DISTRIBUTION_SKEW_HIGH";

  return {
    available: true,
    detected,
    strength,
    pocCenterOffsetPct,
    tailSymmetryScore,
    skewMagnitude,
    balance: tpo.balance,
    reason,
  };
}

/** Converts `DShapeDetectionResult` into a flat `StructuralOverlayPayload`. */
export function toDShapeOverlayPayload(
  frame: FeatureFrame,
  result: DShapeDetectionResult,
  id: string = "D_SHAPE_BALANCE",
  name: string = "D-Shape Balance TPO"
): StructuralOverlayPayload {
  const data: OverlayDataRecord = {
    balance: result.balance,
    available: result.available,
    shape: result.detected ? "D_SHAPE" : "NONE",
    detected: result.detected,
    strength: result.available ? result.strength : null,
    pocCenterOffsetPct: result.available ? result.pocCenterOffsetPct : null,
    tailSymmetryScore: result.available ? result.tailSymmetryScore : null,
    skewMagnitude: result.available ? result.skewMagnitude : null,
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
