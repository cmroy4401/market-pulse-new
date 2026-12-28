// src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/LVN_NODE_DETECTOR.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/LVN_NODE_DETECTOR.ts (#17)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Detects High Volume Nodes (HVN) and Low Volume Nodes (LVN) from a
 *   `VpvrHistogramResult` using local-extrema + percentile thresholds on a
 *   deterministic smoothed volume curve. Zero trade boxes, zero UI, zero
 *   fabricated nodes on flat/empty profiles.
 *
 * INPUTS:
 *   - `VpvrHistogramResult` (from `VPVR_HISTOGRAM_ENGINE.ts` #15)
 *   - `VolumeNodeConfigPatch` (`smoothRadius`, `hvnPercentile`, `lvnPercentile`,
 *     `maxNodesPerKind`)
 *
 * EXPORTS:
 *   - Types: VolumeNodeKind, VolumeNodeConfig, VolumeNodeConfigPatch,
 *     VolumeProfileNode, VolumeNodeDetectionResult
 *   - Constants: DEFAULT_VOLUME_NODE_CONFIG
 *   - Functions: detectVolumeProfileNodes, toVolumeNodeOverlayPayload
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../CORE`, `VPVR_HISTOGRAM_ENGINE.ts` (#15)
 *   - Downstream: `FRESHNESS_TRACKER.ts` (#19), `index.ts` (#20)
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

/** Structural node classification inside a volume profile histogram. */
export type VolumeNodeKind = "HVN" | "LVN";

/** Configuration for HVN/LVN detection over `binVolumes`. */
export interface VolumeNodeConfig {
  readonly smoothRadius: number;
  readonly hvnPercentile: number;
  readonly lvnPercentile: number;
  readonly maxNodesPerKind: number;
}

/** Optional partial overrides for `VolumeNodeConfig`. */
export interface VolumeNodeConfigPatch {
  readonly smoothRadius?: number;
  readonly hvnPercentile?: number;
  readonly lvnPercentile?: number;
  readonly maxNodesPerKind?: number;
}

/** Single detected HVN or LVN structural level. */
export interface VolumeProfileNode {
  readonly kind: VolumeNodeKind;
  readonly binIndex: number;
  readonly price: number;
  readonly lowPrice: number;
  readonly highPrice: number;
  readonly volume: number;
  readonly smoothedVolume: number;
  readonly relativeStrength: number;
}

/** HVN/LVN detection result (no entry/SL/target/RR fields). */
export interface VolumeNodeDetectionResult {
  readonly available: boolean;
  readonly hvnThreshold: number;
  readonly lvnThreshold: number;
  readonly hvnNodes: readonly VolumeProfileNode[];
  readonly lvnNodes: readonly VolumeProfileNode[];
}

/** Default HVN/LVN thresholds calibrated for 64-bin VPVR histograms. */
export const DEFAULT_VOLUME_NODE_CONFIG: VolumeNodeConfig = Object.freeze({
  smoothRadius: 1,
  hvnPercentile: 0.75,
  lvnPercentile: 0.25,
  maxNodesPerKind: 8,
});

function resolveNodeConfig(patch?: VolumeNodeConfigPatch): VolumeNodeConfig {
  const d = DEFAULT_VOLUME_NODE_CONFIG;
  const smoothRadius =
    patch?.smoothRadius !== undefined && Number.isFinite(patch.smoothRadius)
      ? Math.max(0, Math.min(4, Math.trunc(patch.smoothRadius)))
      : d.smoothRadius;

  const hvnPercentile =
    patch?.hvnPercentile !== undefined &&
    Number.isFinite(patch.hvnPercentile) &&
    patch.hvnPercentile > 0 &&
    patch.hvnPercentile < 1
      ? patch.hvnPercentile
      : d.hvnPercentile;

  const lvnPercentile =
    patch?.lvnPercentile !== undefined &&
    Number.isFinite(patch.lvnPercentile) &&
    patch.lvnPercentile > 0 &&
    patch.lvnPercentile < 1
      ? patch.lvnPercentile
      : d.lvnPercentile;

  const maxNodesPerKind =
    patch?.maxNodesPerKind !== undefined &&
    Number.isFinite(patch.maxNodesPerKind) &&
    patch.maxNodesPerKind > 0
      ? Math.trunc(patch.maxNodesPerKind)
      : d.maxNodesPerKind;

  return { smoothRadius, hvnPercentile, lvnPercentile, maxNodesPerKind };
}

function smoothVolumes(
  vols: Float64Array,
  radius: number
): Float64Array {
  const n = vols.length;
  const out = new Float64Array(n);
  if (radius <= 0) {
    out.set(vols);
    return out;
  }

  for (let i = 0; i < n; i += 1) {
    const lo = Math.max(0, i - radius);
    const hi = Math.min(n - 1, i + radius);
    let sum = 0;
    let count = 0;
    for (let j = lo; j <= hi; j += 1) {
      sum += vols[j];
      count += 1;
    }
    out[i] = count > 0 ? sum / count : vols[i];
  }
  return out;
}

function calcPercentile(values: Float64Array, p: number): number {
  const n = values.length;
  if (n === 0) return 0;
  const sorted = new Float64Array(n);
  sorted.set(values);
  sorted.sort();
  const idx = Math.max(0, Math.min(n - 1, Math.floor(p * (n - 1))));
  return sorted[idx];
}
function resolveLastFiniteTimestampMs(frame: FeatureFrame): number {
  for (let i = frame.length - 1; i >= 0; i -= 1) {
    const ts = frame.timestampsMs[i];
    if (Number.isFinite(ts) && ts > 0) return ts;
  }
  return 0;
}

/**
 * Detects High Volume Nodes (HVN) and Low Volume Nodes (LVN) from a valid
 * `VpvrHistogramResult`. Returns `available: false` when the profile is
 * empty, unavailable, or completely flat with zero spread.
 */
export function detectVolumeProfileNodes(
  histogram: VpvrHistogramResult,
  configPatch?: VolumeNodeConfigPatch
): VolumeNodeDetectionResult {
  const cfg = resolveNodeConfig(configPatch);
  const bins = histogram.binCount;

  if (
    !histogram.available ||
    bins < 3 ||
    histogram.totalVolume <= 0 ||
    histogram.maxPrice <= histogram.minPrice ||
    histogram.binVolumes.length < bins ||
    histogram.binMidPrices.length < bins ||
    histogram.binLowPrices.length < bins ||
    histogram.binHighPrices.length < bins
  ) {
    return {
      available: false,
      hvnThreshold: 0,
      lvnThreshold: 0,
      hvnNodes: [],
      lvnNodes: [],
    };
  }

  const rawVols = histogram.binVolumes;
  const smoothed = smoothVolumes(rawVols, cfg.smoothRadius);

  const hvnThreshold = calcPercentile(smoothed, cfg.hvnPercentile);
  const lvnThreshold = calcPercentile(smoothed, cfg.lvnPercentile);
  const maxSmoothed = calcPercentile(smoothed, 1);

  if (maxSmoothed <= 0 || hvnThreshold <= lvnThreshold) {
    return {
      available: false,
      hvnThreshold: 0,
      lvnThreshold: 0,
      hvnNodes: [],
      lvnNodes: [],
    };
  }

  const hvns: VolumeProfileNode[] = [];
  const lvns: VolumeProfileNode[] = [];

  for (let i = 0; i < bins; i += 1) {
    const curr = smoothed[i];
    let isLocalMax = false;
    let isLocalMin = false;

    if (i === 0) {
      const next = smoothed[1];
      isLocalMax = curr > next;
      isLocalMin = curr < next;
    } else if (i === bins - 1) {
      const prev = smoothed[bins - 2];
      isLocalMax = curr > prev;
      isLocalMin = curr < prev;
    } else {
      const prev = smoothed[i - 1];
      const next = smoothed[i + 1];
      isLocalMax = curr >= prev && curr >= next && (curr > prev || curr > next);
      isLocalMin = curr <= prev && curr <= next && (curr < prev || curr < next);
    }

    if (isLocalMax && curr >= hvnThreshold) {
      hvns.push({
        kind: "HVN",
        binIndex: i,
        price: histogram.binMidPrices[i],
        lowPrice: histogram.binLowPrices[i],
        highPrice: histogram.binHighPrices[i],
        volume: rawVols[i],
        smoothedVolume: curr,
        relativeStrength: curr / maxSmoothed,
      });
    } else if (isLocalMin && curr <= lvnThreshold) {
      lvns.push({
        kind: "LVN",
        binIndex: i,
        price: histogram.binMidPrices[i],
        lowPrice: histogram.binLowPrices[i],
        highPrice: histogram.binHighPrices[i],
        volume: rawVols[i],
        smoothedVolume: curr,
        relativeStrength: curr / maxSmoothed,
      });
    }
  }

  hvns.sort(
    (a, b) => b.smoothedVolume - a.smoothedVolume || a.binIndex - b.binIndex
  );
  lvns.sort(
    (a, b) => a.smoothedVolume - b.smoothedVolume || a.binIndex - b.binIndex
  );

  return {
    available: true,
    hvnThreshold,
    lvnThreshold,
    hvnNodes: hvns.slice(0, cfg.maxNodesPerKind),
    lvnNodes: lvns.slice(0, cfg.maxNodesPerKind),
  };
}

/** Converts `VolumeNodeDetectionResult` into a flat `StructuralOverlayPayload`. */
export function toVolumeNodeOverlayPayload(
  frame: FeatureFrame,
  histogram: VpvrHistogramResult,
  nodes: VolumeNodeDetectionResult,
  id: string = "LVN_NODE_DETECTOR",
  name: string = "LVN / HVN Node Detector"
): StructuralOverlayPayload {
  const topHvn = nodes.hvnNodes.length > 0 ? nodes.hvnNodes[0].price : null;
  const topLvn = nodes.lvnNodes.length > 0 ? nodes.lvnNodes[0].price : null;

  const bias: VolumeProfileBias =
    !nodes.available || !histogram.available
      ? "UNAVAILABLE"
      : topHvn !== null && histogram.lastValidClose > topHvn
        ? "BULLISH"
        : topHvn !== null && histogram.lastValidClose < topHvn
          ? "BEARISH"
          : "NEUTRAL";

  const data: OverlayDataRecord = {
    bias,
    available: nodes.available,
    hvnCount: nodes.hvnNodes.length,
    lvnCount: nodes.lvnNodes.length,
    topHvnPrice: topHvn,
    topLvnPrice: topLvn,
    hvnThreshold: nodes.available ? nodes.hvnThreshold : null,
    lvnThreshold: nodes.available ? nodes.lvnThreshold : null,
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
