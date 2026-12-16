// src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/LVN_NODE_DETECTOR.ts

import type { LabCandle } from '../CORE/FEATURE_BUILDER';
import type { VpvrReport } from './VPVR_HISTOGRAM_ENGINE';

/**
 * ============================================================================
 * LOW VOLUME NODE (LVN), OUTLIER & SPOT ABSORPTION DETECTOR
 * Single Responsibility: Identifies Low Volume Nodes (LVNs - thin liquidity
 * zones where price moves fast), Volume Spike Outliers, and High-Volume
 * Wick Absorption candles (Zero Trade Boxes).
 * Benchmarked: srl-python-indicators & ModFlow-OrderFlow-Analysis-Suite.
 * 100% Real Candle & Volume Data. Zero Fake Nodes. Zero UI. Zero External Links.
 * ============================================================================
 */

export interface LvnNode {
  price: number;
  volume: number;
  volumeRatio: number; // Volume relative to average bin/candle volume
  kind: 'LVN' | 'OUTLIER';
  description: string;
}

export interface SpotAbsorptionSignal {
  detected: boolean;
  side: 'BULL_ABSORPTION' | 'BEAR_ABSORPTION' | 'NONE';
  price: number | null;
  volumeRatio: number;
  wickPct: number;
  description: string;
}

export interface LvnDetectorReport {
  symbol: string;
  lvnNodes: LvnNode[];
  outlierNodes: LvnNode[];
  nearestLvnToSpot: LvnNode | null;
  latestAbsorption: SpotAbsorptionSignal;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function detectLatestSpotAbsorption(
  candles: LabCandle[],
  avgCandleVol: number
): SpotAbsorptionSignal {
  const none: SpotAbsorptionSignal = {
    detected: false,
    side: 'NONE',
    price: null,
    volumeRatio: 0,
    wickPct: 0,
    description: 'No high-volume wick absorption on latest candle',
  };

  if (!candles || candles.length === 0 || !(avgCandleVol > 0)) return none;

  const last = candles[candles.length - 1];
  const v = last.volume || 0;
  if (!(v > 0)) return none;

  const volRatio = round2(v / avgCandleVol);
  if (volRatio < 1.8) return none;

  const rng = last.high - last.low;
  if (!(rng > 0)) return none;

  const upperWick = last.high - Math.max(last.open, last.close);
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const upperPct = round2((upperWick / rng) * 100);
  const lowerPct = round2((lowerWick / rng) * 100);

  if (lowerPct >= 50 && lowerPct > upperPct) {
    return {
      detected: true,
      side: 'BULL_ABSORPTION',
      price: round2(last.low),
      volumeRatio: volRatio,
      wickPct: lowerPct,
      description: `Bull Absorption @ ${round2(last.low)} (${volRatio}x vol · ${lowerPct}% lower rejection wick)`,
    };
  }

  if (upperPct >= 50 && upperPct > lowerPct) {
    return {
      detected: true,
      side: 'BEAR_ABSORPTION',
      price: round2(last.high),
      volumeRatio: volRatio,
      wickPct: upperPct,
      description: `Bear Absorption @ ${round2(last.high)} (${volRatio}x vol · ${upperPct}% upper rejection wick)`,
    };
  }

  return none;
}

/**
 * Detects Low Volume Nodes (LVNs), Volume Spike Outliers, and Spot Wick Absorption.
 */
export function detectLowVolumeNodes(
  report: VpvrReport | null,
  candles: LabCandle[]
): LvnDetectorReport {
  const emptyAbsorption: SpotAbsorptionSignal = {
    detected: false,
    side: 'NONE',
    price: null,
    volumeRatio: 0,
    wickPct: 0,
    description: 'No high-volume wick absorption on latest candle',
  };

  if (!report || !report.bins || report.bins.length < 3) {
    return {
      symbol: report?.symbol ?? '',
      lvnNodes: [],
      outlierNodes: [],
      nearestLvnToSpot: null,
      latestAbsorption: emptyAbsorption,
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
      const volRatio = round2(curr / Math.max(1, avgBinVol));
      lvnNodes.push({
        price: bins[i].price,
        volume: curr,
        volumeRatio: volRatio,
        kind: 'LVN',
        description: `LVN Thin Liquidity Node @ ${bins[i].price} (${volRatio}x avg vol)`,
      });
    }
  }

  // 2. Volume Spike / Outlier Candle Level Detection (only real positive-volume bars)
  const outlierNodes: LvnNode[] = [];
  let latestAbsorption = emptyAbsorption;

  if (candles && candles.length >= 10) {
    const recent = candles.slice(-120);
    let sumV = 0;
    let posVolCount = 0;

    for (let i = 0; i < recent.length; i++) {
      const vol = recent[i].volume || 0;
      if (vol > 0 && Number.isFinite(vol)) {
        sumV += vol;
        posVolCount += 1;
      }
    }

    const avgCandleVol = posVolCount > 0 ? sumV / posVolCount : 0;

    if (avgCandleVol > 0) {
      latestAbsorption = detectLatestSpotAbsorption(candles, avgCandleVol);

      const step = report.step || 1;
      const spikePriceSet = new Set<number>();

      for (let i = recent.length - 1; i >= 0; i--) {
        const c = recent[i];
        const v = c.volume || 0;
        if (v > avgCandleVol * 2.2) {
          const bPrice = round2(Math.round(c.close / step) * step);

          if (!spikePriceSet.has(bPrice)) {
            spikePriceSet.add(bPrice);
            const ratio = round2(v / avgCandleVol);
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
  }

  // 3. Nearest LVN to Current Spot
  const spot =
    candles && candles.length > 0
      ? candles[candles.length - 1].close
      : report.pocPrice;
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
    latestAbsorption,
  };
}