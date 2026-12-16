// src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/VAH_VAL_BOUNDS.ts

import type { VpvrReport } from './VPVR_HISTOGRAM_ENGINE';

/**
 * ============================================================================
 * 70% VALUE AREA BOUNDS ENGINE (VAH & VAL)
 * Single Responsibility: Calculates Value Area High (VAH) & Value Area Low (VAL)
 * by expanding radially outward from Point of Control (POC) until 70% of total
 * session volume is enclosed (Zero Trade Boxes).
 * Benchmarked: surajmannn/vpvr-discovery & py-market-profile.
 * 100% Real Volume Data. Zero Fake Bounds. Zero UI. Zero External Links.
 * ============================================================================
 */

export interface ValueAreaBounds {
  symbol: string;
  vahPrice: number;
  valPrice: number;
  pocPrice: number;
  totalVolume: number;
  valueAreaVolume: number;
  valueAreaPct: number;
}

export type ValueAreaPosition =
  | 'ABOVE_VAH'
  | 'BELOW_VAL'
  | 'INSIDE_VALUE'
  | 'UNAVAILABLE';

/**
 * Calculates VAH (Value Area High) and VAL (Value Area Low) enclosing targetPct (default 70%) of total volume.
 * Algorithm: Starts at POC index and iteratively adds adjacent upper/lower bins with higher volume.
 */
export function calculateValueAreaBounds(
  report: VpvrReport | null,
  valueAreaTargetPct = 70
): ValueAreaBounds | null {
  if (
    !report ||
    !report.bins ||
    report.bins.length === 0 ||
    report.totalVolume <= 0
  ) {
    return null;
  }

  const clampedPct = Math.max(10, Math.min(100, valueAreaTargetPct));
  const bins = report.bins;
  const n = bins.length;
  const targetVolume = (report.totalVolume * clampedPct) / 100;

  let pocIdx = -1;
  for (let i = 0; i < n; i++) {
    if (bins[i].isPoc) {
      pocIdx = i;
      break;
    }
  }

  if (pocIdx < 0) {
    let maxV = -1;
    for (let i = 0; i < n; i++) {
      if (bins[i].volume > maxV) {
        maxV = bins[i].volume;
        pocIdx = i;
      }
    }
  }

  if (pocIdx < 0) return null;

  let accumulatedVolume = bins[pocIdx].volume;
  let upperIdx = pocIdx;
  let lowerIdx = pocIdx;

  while (accumulatedVolume < targetVolume && (upperIdx < n - 1 || lowerIdx > 0)) {
    const nextUpperVol = upperIdx < n - 1 ? bins[upperIdx + 1].volume : -1;
    const nextLowerVol = lowerIdx > 0 ? bins[lowerIdx - 1].volume : -1;

    if (nextUpperVol >= nextLowerVol && upperIdx < n - 1) {
      upperIdx++;
      accumulatedVolume += bins[upperIdx].volume;
    } else if (lowerIdx > 0) {
      lowerIdx--;
      accumulatedVolume += bins[lowerIdx].volume;
    } else if (upperIdx < n - 1) {
      upperIdx++;
      accumulatedVolume += bins[upperIdx].volume;
    } else {
      break;
    }
  }

  const vahPrice = bins[upperIdx].price;
  const valPrice = bins[lowerIdx].price;
  const valueAreaPct = Number(
    ((accumulatedVolume / report.totalVolume) * 100).toFixed(2)
  );

  return {
    symbol: report.symbol,
    vahPrice: Math.max(vahPrice, valPrice),
    valPrice: Math.min(vahPrice, valPrice),
    pocPrice: report.pocPrice,
    totalVolume: report.totalVolume,
    valueAreaVolume: accumulatedVolume,
    valueAreaPct,
  };
}

/**
 * Classifies current price relative to Value Area (ABOVE_VAH, BELOW_VAL, INSIDE_VALUE, or UNAVAILABLE).
 */
export function getValueAreaPosition(
  price: number,
  bounds: ValueAreaBounds | null
): ValueAreaPosition {
  if (!bounds || !(price > 0) || !Number.isFinite(price)) return 'UNAVAILABLE';
  if (price > bounds.vahPrice) return 'ABOVE_VAH';
  if (price < bounds.valPrice) return 'BELOW_VAL';
  return 'INSIDE_VALUE';
}