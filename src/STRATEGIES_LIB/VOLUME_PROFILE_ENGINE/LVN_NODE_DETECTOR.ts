// src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/LVN_NODE_DETECTOR.ts

import type { LabCandle } from '../CORE/FEATURE_BUILDER';
import type { VpvrReport, VpvrBin } from './VPVR_HISTOGRAM_ENGINE';

/**
 * ============================================================================
 * LOW VOLUME NODE (LVN) & OUTLIER DETECTOR ENGINE (VIDEO 2)
 * Single Responsibility: Identifies Low Volume Nodes (LVNs - thin liquidity
 * zones where price moves fast) and Delta Outliers / Volume Spike levels.
 * Benchmarked: srl-python-indicators & OrderFlow-Analysis-Pro.
 * 100% Real Volume Data. Zero Fake Nodes. Zero UI.
 * ============================================================================
 */

export interface LvnNode {
  price: number;
  volume: number;
  volumeRatio: number; // Volume relative to average bin volume
  kind: 'LVN' | 'OUTLIER';
  description: string;
}

export interface LvnDetectorReport {
  symbol: string;
  lvnNodes: LvnNode[];
  outlierNodes: LvnNode[];
  nearestLvnToSpot: LvnNode | null;
}

/**
 * Detects Low Volume Nodes (LVNs) and Volume Spike / Outlier levels.
 */
export function detectLowVolumeNodes(
  report: VpvrReport | null,
  candles: LabCandle[]
): LvnDetectorReport {
  if (!report || !report.bins || report.bins.length < 3) {
    return {
      symbol: report?.symbol ?? '',
      lvnNodes: [],
      outlierNodes: [],
      nearestLvnToSpot: null,
    };
  }

  const bins = report.bins;
  const n = bins.length;
  const avgBinVol = report.totalVolume / Math.max(1, n);

  const lvnNodes: LvnNode[] = [];

  // 1. Local Minimum Filter for LVN Detection
  for (let i = 1; i < n - 1; i++) {
    const prev = bins[i - 1].volume;
    const curr = bins[i].volume;
    const next = bins[i + 1].volume;

    const isLocalMin = curr <= prev && curr <= next;
    const isThinVolume = curr < avgBinVol * 0.45;

    if (isLocalMin && isThinVolume) {
      const volRatio = Number((curr / Math.max(1, avgBinVol)).toFixed(2));
      lvnNodes.push({
        price: bins[i].price,
        volume: curr,
        volumeRatio: volRatio,
        kind: 'LVN',
        description: `LVN Thin Liquidity Node @ ${bins[i].price} (${volRatio}x avg vol)`,
      });
    }
  }

  // 2. Volume Spike / Outlier Candle Level Detection
  const outlierNodes: LvnNode[] = [];
  if (candles && candles.length >= 10) {
    const recent = candles.slice(-120);
    let sumV = 0;
    for (let i = 0; i < recent.length; i++) {
      sumV += recent[i].volume || 0;
    }
    const avgCandleVol = sumV / Math.max(1, recent.length);

    const spikePriceSet = new Set<number>();
    for (let i = recent.length - 1; i >= 0; i--) {
      const c = recent[i];
      const v = c.volume || 0;
      if (v > avgCandleVol * 2.2 && avgCandleVol > 0) {
        const step = report.step || 1;
        const bPrice = Math.round(c.close / step) * step;

        if (!spikePriceSet.has(bPrice)) {
          spikePriceSet.add(bPrice);
          const ratio = Number((v / avgCandleVol).toFixed(2));
          outlierNodes.push({
            price: bPrice,
            volume: v,
            volumeRatio: ratio,
            kind: 'OUTLIER',
            description: `Volume Outlier Spike @ ${bPrice} (${ratio}x candle vol)`,
          });
        }
      }
      if (outlierNodes.length >= 6) break;
    }
  }

  // Find nearest LVN to current Spot
  const spot = candles && candles.length > 0 ? candles[candles.length - 1].close : report.pocPrice;
  let nearestLvnToSpot: LvnNode | null = null;
  let minDist = Infinity;

  for (let i = 0; i < lvnNodes.length; i++) {
    const dist = Math.abs(spot - lvnNodes[i].price);
    if (dist < minDist) {
      minDist = dist;
      nearestLvnToSpot = lvnNodes[i];
    }
  }

  return {
    symbol: report.symbol,
    lvnNodes,
    outlierNodes,
    nearestLvnToSpot,
  };
}