// src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/VPVR_HISTOGRAM_ENGINE.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/VPVR_HISTOGRAM_ENGINE.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Builds a fixed-bin visible-range volume profile histogram (`Float64Array`
 *   bin prices, total volumes, buy/sell split volumes), Point of Control
 *   (`poc`), `binSize`, `minPrice`, `maxPrice`, and flat overlay summary
 *   strictly from valid `FeatureFrame` bars with positive volume. Zero trade
 *   boxes, zero UI, zero fabricated volume weights.
 *
 * INPUTS:
 *   - `FeatureFrame` (from `../CORE`)
 *   - `VpvrHistogramConfigPatch` (`binCount`, `startIndex`, `endIndex`)
 *
 * EXPORTS:
 *   - Types: VolumeProfileBias, VpvrHistogramConfig, VpvrHistogramConfigPatch,
 *     VpvrHistogramResult
 *   - Constants: DEFAULT_VPVR_HISTOGRAM_CONFIG
 *   - Functions: computeVpvrHistogram, toVpvrOverlayPayload
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../CORE` (`FeatureFrame`, `StructuralOverlayPayload`,
 *     `OverlayDataRecord`)
 *   - Downstream: `VAH_VAL_BOUNDS.ts` (#16), `LVN_NODE_DETECTOR.ts` (#17),
 *     `VALUE_MIGRATION.ts` (#18), `FRESHNESS_TRACKER.ts` (#19), `index.ts` (#20)
 * ============================================================================
 */

import type {
  FeatureFrame,
  OverlayDataRecord,
  StructuralOverlayPayload,
} from "../CORE";

/** Selector-aligned Volume Profile confluence bias (`data["bias"]`). */
export type VolumeProfileBias =
  | "BULLISH"
  | "BEARISH"
  | "NEUTRAL"
  | "UNAVAILABLE";

/** Histogram configuration with bounded bin-count guards. */
export interface VpvrHistogramConfig {
  readonly binCount: number;
  readonly minBinCount: number;
  readonly maxBinCount: number;
}

/** Optional partial overrides for `VpvrHistogramConfig`. */
export interface VpvrHistogramConfigPatch {
  readonly binCount?: number;
}

/** Visible-range volume histogram output (no entry/SL/target/RR fields). */
export interface VpvrHistogramResult {
  readonly available: boolean;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly validBarCount: number;
  readonly binCount: number;
  readonly binSize: number;
  readonly minPrice: number;
  readonly maxPrice: number;
  readonly totalVolume: number;
  readonly totalBuyVolume: number;
  readonly totalSellVolume: number;
  readonly pocIndex: number;
  readonly pocPrice: number;
  readonly pocVolume: number;
  readonly lastValidClose: number;
  readonly binLowPrices: Float64Array;
  readonly binHighPrices: Float64Array;
  readonly binMidPrices: Float64Array;
  readonly binVolumes: Float64Array;
  readonly binBuyVolumes: Float64Array;
  readonly binSellVolumes: Float64Array;
}

/** Default bounded histogram config for mobile/Acode 60fps safety. */
export const DEFAULT_VPVR_HISTOGRAM_CONFIG: VpvrHistogramConfig = Object.freeze({
  binCount: 64,
  minBinCount: 8,
  maxBinCount: 256,
});

function isPosFinite(v: number): boolean {
  return Number.isFinite(v) && v > 0;
}

function clampBinCount(
  raw: number | undefined,
  cfg: VpvrHistogramConfig
): number {
  if (raw === undefined || !Number.isFinite(raw)) {
    return cfg.binCount;
  }
  const truncated = Math.trunc(raw);
  if (truncated < cfg.minBinCount) return cfg.minBinCount;
  if (truncated > cfg.maxBinCount) return cfg.maxBinCount;
  return truncated;
}

function createEmptyVpvrResult(
  startIndex: number,
  endIndex: number,
  binCount: number
): VpvrHistogramResult {
  return {
    available: false,
    startIndex,
    endIndex,
    validBarCount: 0,
    binCount,
    binSize: 0,
    minPrice: 0,
    maxPrice: 0,
    totalVolume: 0,
    totalBuyVolume: 0,
    totalSellVolume: 0,
    pocIndex: -1,
    pocPrice: 0,
    pocVolume: 0,
    lastValidClose: 0,
    binLowPrices: new Float64Array(0),
    binHighPrices: new Float64Array(0),
    binMidPrices: new Float64Array(0),
    binVolumes: new Float64Array(0),
    binBuyVolumes: new Float64Array(0),
    binSellVolumes: new Float64Array(0),
  };
}
function resolveLastFiniteTimestampMs(
  frame: FeatureFrame,
  endIndex?: number
): number {
  const n = frame.length;
  const upper =
    endIndex !== undefined && Number.isFinite(endIndex)
      ? Math.max(0, Math.min(n, Math.trunc(endIndex)))
      : n;
  for (let i = upper - 1; i >= 0; i -= 1) {
    const ts = frame.timestampsMs[i];
    if (Number.isFinite(ts) && ts > 0) return ts;
  }
  return 0;
}

/**
 * Computes a visible-range volume profile histogram strictly from valid bars
 * where `validMask[i] === 1` and `volume[i] > 0`. Never fabricates volume
 * weights for zero-volume spot index bars.
 */
export function computeVpvrHistogram(
  frame: FeatureFrame,
  configPatch?: VpvrHistogramConfigPatch,
  rangeStart?: number,
  rangeEnd?: number,
  requiredDayKey?: number
): VpvrHistogramResult {
  const cfg = DEFAULT_VPVR_HISTOGRAM_CONFIG;
  const bins = clampBinCount(configPatch?.binCount, cfg);
  const n = frame.length;

  if (n === 0) {
    return createEmptyVpvrResult(0, 0, bins);
  }

  const start =
    rangeStart !== undefined && Number.isFinite(rangeStart)
      ? Math.max(0, Math.min(n, Math.trunc(rangeStart)))
      : 0;
  const end =
    rangeEnd !== undefined && Number.isFinite(rangeEnd)
      ? Math.max(start, Math.min(n, Math.trunc(rangeEnd)))
      : n;

  if (end <= start) {
    return createEmptyVpvrResult(start, end, bins);
  }

  const filterDay =
    requiredDayKey !== undefined &&
    Number.isFinite(requiredDayKey) &&
    requiredDayKey > 0
      ? Math.trunc(requiredDayKey)
      : 0;
  const dayKeys = frame.istDayKeys;
  const canFilterDay = filterDay > 0;
  if (canFilterDay && (!dayKeys || dayKeys.length < end)) {
    return createEmptyVpvrResult(start, end, bins);
  }

  let minPrice = Infinity;
  let maxPrice = -Infinity;
  let totalVolume = 0;
  let validBarCount = 0;
  let lastValidClose = NaN;

  for (let i = start; i < end; i += 1) {
    if (canFilterDay && dayKeys[i] !== filterDay) continue;
    if (frame.validMask[i] !== 1) continue;
    const vol = frame.volume[i];
    const lo = frame.low[i];
    const hi = frame.high[i];
    const cl = frame.close[i];
    if (
      !isPosFinite(vol) ||
      !isPosFinite(lo) ||
      !isPosFinite(hi) ||
      !isPosFinite(cl) ||
      hi < lo
    ) {
      continue;
    }

    if (lo < minPrice) minPrice = lo;
    if (hi > maxPrice) maxPrice = hi;
    totalVolume += vol;
    validBarCount += 1;
    lastValidClose = cl;
  }

  if (
    validBarCount === 0 ||
    totalVolume <= 0 ||
    !Number.isFinite(minPrice) ||
    !Number.isFinite(maxPrice) ||
    !Number.isFinite(lastValidClose)
  ) {
    return createEmptyVpvrResult(start, end, bins);
  }

  const priceSpan = maxPrice - minPrice;
  const binSize =
    priceSpan > 0 ? priceSpan / bins : Math.max(maxPrice * 1e-4, 1e-6);

  const binLowPrices = new Float64Array(bins);
  const binHighPrices = new Float64Array(bins);
  const binMidPrices = new Float64Array(bins);
  const binVolumes = new Float64Array(bins);
  const binBuyVolumes = new Float64Array(bins);
  const binSellVolumes = new Float64Array(bins);

  for (let b = 0; b < bins; b += 1) {
    const lowEdge = minPrice + b * binSize;
    const highEdge =
      b === bins - 1 ? Math.max(maxPrice, lowEdge + binSize) : lowEdge + binSize;
    binLowPrices[b] = lowEdge;
    binHighPrices[b] = highEdge;
    binMidPrices[b] = 0.5 * (lowEdge + highEdge);
  }

  // O(n + bins) range-add via difference arrays followed by one prefix-sum pass.
  const diffTotal = new Float64Array(bins + 1);
  const diffBuy = new Float64Array(bins + 1);
  const diffSell = new Float64Array(bins + 1);
  let totalBuyVolume = 0;
  let totalSellVolume = 0;

  for (let i = start; i < end; i += 1) {
    if (canFilterDay && dayKeys[i] !== filterDay) continue;
    if (frame.validMask[i] !== 1) continue;
    const vol = frame.volume[i];
    const lo = frame.low[i];
    const hi = frame.high[i];
    const cl = frame.close[i];
    if (
      !isPosFinite(vol) ||
      !isPosFinite(lo) ||
      !isPosFinite(hi) ||
      !isPosFinite(cl) ||
      hi < lo
    ) {
      continue;
    }

    const range = hi - lo;
    const closePos =
      range > 0 ? Math.max(0, Math.min(1, (cl - lo) / range)) : 0.5;
    const buyVol = vol * closePos;
    const sellVol = vol - buyVol;
    totalBuyVolume += buyVol;
    totalSellVolume += sellVol;

    const rawStartBin =
      priceSpan > 0 ? Math.floor((lo - minPrice) / binSize) : 0;
    const rawEndBin = priceSpan > 0 ? Math.floor((hi - minPrice) / binSize) : 0;
    const bStart = Math.max(0, Math.min(bins - 1, rawStartBin));
    const bEnd = Math.max(bStart, Math.min(bins - 1, rawEndBin));
    const share = 1 / (bEnd - bStart + 1);

    const vShare = vol * share;
    const buyShare = buyVol * share;
    const sellShare = sellVol * share;

    diffTotal[bStart] += vShare;
    diffTotal[bEnd + 1] -= vShare;
    diffBuy[bStart] += buyShare;
    diffBuy[bEnd + 1] -= buyShare;
    diffSell[bStart] += sellShare;
    diffSell[bEnd + 1] -= sellShare;
  }

  let runTotal = 0;
  let runBuy = 0;
  let runSell = 0;
  let pocIndex = 0;
  let pocVolume = -Infinity;

  for (let b = 0; b < bins; b += 1) {
    runTotal += diffTotal[b];
    runBuy += diffBuy[b];
    runSell += diffSell[b];
    const tv = runTotal > 0 ? runTotal : 0;
    const bv = runBuy > 0 ? runBuy : 0;
    const sv = runSell > 0 ? runSell : 0;
    binVolumes[b] = tv;
    binBuyVolumes[b] = bv;
    binSellVolumes[b] = sv;
    if (tv > pocVolume) {
      pocVolume = tv;
      pocIndex = b;
    }
  }

  return {
    available: true,
    startIndex: start,
    endIndex: end,
    validBarCount,
    binCount: bins,
    binSize,
    minPrice,
    maxPrice,
    totalVolume,
    totalBuyVolume,
    totalSellVolume,
    pocIndex,
    pocPrice: priceSpan > 0 ? binMidPrices[pocIndex] : minPrice,
    pocVolume: pocVolume > 0 ? pocVolume : 0,
    lastValidClose,
    binLowPrices,
    binHighPrices,
    binMidPrices,
    binVolumes,
    binBuyVolumes,
    binSellVolumes,
  };
}

/** Converts `VpvrHistogramResult` into a flat `StructuralOverlayPayload`. */
export function toVpvrOverlayPayload(
  frame: FeatureFrame,
  result: VpvrHistogramResult,
  id: string = "VPVR_HISTOGRAM_ENGINE",
  name: string = "VPVR Histogram Engine"
): StructuralOverlayPayload {
  const refPoc =
    result.maxPrice <= result.minPrice ? result.minPrice : result.pocPrice;
  const bias: VolumeProfileBias = !result.available
    ? "UNAVAILABLE"
    : result.lastValidClose > refPoc
      ? "BULLISH"
      : result.lastValidClose < refPoc
        ? "BEARISH"
        : "NEUTRAL";

  const data: OverlayDataRecord = {
    bias,
    available: result.available,
    poc: result.available ? result.pocPrice : null,
    pocVolume: result.available ? result.pocVolume : null,
    totalVolume: result.totalVolume,
    binCount: result.binCount,
    binSize: result.available ? result.binSize : null,
    minPrice: result.available ? result.minPrice : null,
    maxPrice: result.available ? result.maxPrice : null,
    validBarCount: result.validBarCount,
  };

  return {
    kind: "OVERLAY",
    id,
    name,
    overlayType: "VOLUME_PROFILE_ENGINE",
    symbol: frame.symbol,
    timeframe: frame.timeframe,
    asOfMs: resolveLastFiniteTimestampMs(
      frame,
      result.available ? result.endIndex : undefined
    ),
    data,
  };
}
