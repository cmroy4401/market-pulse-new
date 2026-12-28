// src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/VAH_VAL_BOUNDS.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/VAH_VAL_BOUNDS.ts — (#16)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Computes exact auction-market Value Area bounds (`vah`, `val`, `poc`,
 *   `valueAreaVolume`, `valueAreaCoveragePct`) by symmetrically expanding
 *   from the POC bin on a `VpvrHistogramResult`, plus selector-aligned bias
 *   (`BULLISH` | `BEARISH` | `NEUTRAL` | `UNAVAILABLE`) and flat overlay
 *   summary. Zero trade boxes, zero UI, zero fake volume.
 *
 * INPUTS:
 *   - `VpvrHistogramResult` (from `VPVR_HISTOGRAM_ENGINE.ts` #15)
 *   - `ValueAreaConfigPatch` (`valueAreaPct`, `tieBreak`, `neutralBandPct`)
 *
 * EXPORTS:
 *   - Types: ValueAreaTieBreak, ValueAreaConfig, ValueAreaConfigPatch,
 *     ValueAreaResult
 *   - Constants: DEFAULT_VALUE_AREA_CONFIG
 *   - Functions: computeValueAreaBounds, toValueAreaOverlayPayload
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../CORE`, `VPVR_HISTOGRAM_ENGINE.ts` (#15)
 *   - Downstream: `VALUE_MIGRATION.ts` (#18), `FRESHNESS_TRACKER.ts` (#19),
 *     `index.ts` (#20)
 * ============================================================================
 */

import type {
  FeatureFrame,
  OverlayDataRecord,
  StructuralOverlayPayload,
} from "../CORE";
import type {
  VolumeProfileBias,
  VpvrHistogramResult,
} from "./VPVR_HISTOGRAM_ENGINE";

/** Tie-breaking rule when upper and lower adjacent bins carry equal volume. */
export type ValueAreaTieBreak = "HIGHER_BIN" | "LOWER_BIN";

/** Configuration for 70% Value Area expansion. */
export interface ValueAreaConfig {
  readonly valueAreaPct: number;
  readonly tieBreak: ValueAreaTieBreak;
  readonly neutralBandPct: number;
}

/** Optional partial overrides for `ValueAreaConfig`. */
export interface ValueAreaConfigPatch {
  readonly valueAreaPct?: number;
  readonly tieBreak?: ValueAreaTieBreak;
  readonly neutralBandPct?: number;
}

/** Value Area bounds output (no entry/SL/target/RR fields). */
export interface ValueAreaResult {
  readonly available: boolean;
  readonly bias: VolumeProfileBias;
  readonly valueAreaPct: number;
  readonly targetVolume: number;
  readonly valueAreaVolume: number;
  readonly actualCoveragePct: number;
  readonly pocIndex: number;
  readonly pocPrice: number;
  readonly vahIndex: number;
  readonly valIndex: number;
  readonly vahPrice: number;
  readonly valPrice: number;
  readonly valueAreaWidth: number;
}

/** Standard Auction Market Theory 70% Value Area configuration. */
export const DEFAULT_VALUE_AREA_CONFIG: ValueAreaConfig = Object.freeze({
  valueAreaPct: 0.7,
  tieBreak: "HIGHER_BIN",
  neutralBandPct: 0.05,
});

function resolveValueAreaConfig(
  patch?: ValueAreaConfigPatch
): ValueAreaConfig {
  const d = DEFAULT_VALUE_AREA_CONFIG;
  const pct =
    patch?.valueAreaPct !== undefined &&
    Number.isFinite(patch.valueAreaPct) &&
    patch.valueAreaPct > 0 &&
    patch.valueAreaPct <= 1
      ? patch.valueAreaPct
      : d.valueAreaPct;

  const tieBreak: ValueAreaTieBreak =
    patch?.tieBreak === "LOWER_BIN" ? "LOWER_BIN" : "HIGHER_BIN";

  const band =
    patch?.neutralBandPct !== undefined &&
    Number.isFinite(patch.neutralBandPct) &&
    patch.neutralBandPct >= 0
      ? patch.neutralBandPct
      : d.neutralBandPct;

  return { valueAreaPct: pct, tieBreak, neutralBandPct: band };
}
function classifyProfileBias(
  close: number,
  vah: number,
  val: number,
  neutralBandPct: number
): VolumeProfileBias {
  if (!Number.isFinite(close) || close <= 0) return "UNAVAILABLE";
  const span = Math.max(vah - val, 0);
  const pad = span * neutralBandPct;
  if (close > vah + pad) return "BULLISH";
  if (close < val - pad) return "BEARISH";
  return "NEUTRAL";
}

function resolveLastFiniteTimestampMs(frame: FeatureFrame): number {
  for (let i = frame.length - 1; i >= 0; i -= 1) {
    const ts = frame.timestampsMs[i];
    if (Number.isFinite(ts) && ts > 0) return ts;
  }
  return 0;
}

/**
 * Expands in two-bin AMT steps from the POC bin along the higher-volume
 * side until `valueAreaPct` (default 70%) of total histogram volume is
 * captured. Returns `available: false` when the histogram is unavailable or
 * malformed.
 */
export function computeValueAreaBounds(
  histogram: VpvrHistogramResult,
  configPatch?: ValueAreaConfigPatch
): ValueAreaResult {
  const cfg = resolveValueAreaConfig(configPatch);
  const bins = histogram.binCount;

  if (
    !histogram.available ||
    bins <= 0 ||
    histogram.totalVolume <= 0 ||
    histogram.pocIndex < 0 ||
    histogram.pocIndex >= bins ||
    histogram.binVolumes.length < bins ||
    histogram.binHighPrices.length < bins ||
    histogram.binLowPrices.length < bins
  ) {
    return {
      available: false,
      bias: "UNAVAILABLE",
      valueAreaPct: cfg.valueAreaPct,
      targetVolume: 0,
      valueAreaVolume: 0,
      actualCoveragePct: 0,
      pocIndex: -1,
      pocPrice: 0,
      vahIndex: -1,
      valIndex: -1,
      vahPrice: 0,
      valPrice: 0,
      valueAreaWidth: 0,
    };
  }

  const vols = histogram.binVolumes;
  const targetVolume = histogram.totalVolume * cfg.valueAreaPct;

  let lowIdx = histogram.pocIndex;
  let highIdx = histogram.pocIndex;
  let accumulated = vols[histogram.pocIndex];

  while (accumulated < targetVolume && (lowIdx > 0 || highIdx < bins - 1)) {
    const canGoLow = lowIdx > 0;
    const canGoHigh = highIdx < bins - 1;

    if (canGoLow && canGoHigh) {
      const low1 = vols[lowIdx - 1];
      const high1 = vols[highIdx + 1];

      const low2 = lowIdx - 2 >= 0 ? low1 + vols[lowIdx - 2] : low1;
      const high2 = highIdx + 2 < bins ? high1 + vols[highIdx + 2] : high1;

      const preferHigh =
        high2 > low2
          ? true
          : low2 > high2
            ? false
            : high1 > low1
              ? true
              : low1 > high1
                ? false
                : cfg.tieBreak === "HIGHER_BIN";

      if (preferHigh) {
        highIdx += 1;
        accumulated += vols[highIdx];
        if (accumulated < targetVolume && highIdx < bins - 1) {
          highIdx += 1;
          accumulated += vols[highIdx];
        }
      } else {
        lowIdx -= 1;
        accumulated += vols[lowIdx];
        if (accumulated < targetVolume && lowIdx > 0) {
          lowIdx -= 1;
          accumulated += vols[lowIdx];
        }
      }
    } else if (canGoHigh) {
      highIdx += 1;
      accumulated += vols[highIdx];
    } else {
      lowIdx -= 1;
      accumulated += vols[lowIdx];
    }
  }

  const vahPrice = histogram.binHighPrices[highIdx];
  const valPrice = histogram.binLowPrices[lowIdx];
  const actualCoveragePct = accumulated / histogram.totalVolume;
  const bias = classifyProfileBias(
    histogram.lastValidClose,
    vahPrice,
    valPrice,
    cfg.neutralBandPct
  );

  return {
    available: true,
    bias,
    valueAreaPct: cfg.valueAreaPct,
    targetVolume,
    valueAreaVolume: accumulated,
    actualCoveragePct,
    pocIndex: histogram.pocIndex,
    pocPrice: histogram.pocPrice,
    vahIndex: highIdx,
    valIndex: lowIdx,
    vahPrice,
    valPrice,
    valueAreaWidth: Math.max(0, vahPrice - valPrice),
  };
}

/** Converts `ValueAreaResult` into a flat `StructuralOverlayPayload`. */
export function toValueAreaOverlayPayload(
  frame: FeatureFrame,
  result: ValueAreaResult,
  id: string = "VAH_VAL_BOUNDS",
  name: string = "VAH / VAL Bounds"
): StructuralOverlayPayload {
  const data: OverlayDataRecord = {
    bias: result.bias,
    available: result.available,
    poc: result.available ? result.pocPrice : null,
    vah: result.available ? result.vahPrice : null,
    val: result.available ? result.valPrice : null,
    valueAreaPct: result.valueAreaPct,
    actualCoveragePct: result.available ? result.actualCoveragePct : null,
    valueAreaWidth: result.available ? result.valueAreaWidth : null,
  };

  return {
    kind: "OVERLAY",
    id,
    name,
    overlayType: "VOLUME_PROFILE_ENGINE",
    symbol: frame.symbol,
    timeframe: frame.timeframe,
    asOfMs: resolveLastFiniteTimestampMs(frame),
    data,
  };
}
