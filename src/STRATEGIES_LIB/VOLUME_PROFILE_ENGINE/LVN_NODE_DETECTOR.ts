// src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/LVN_NODE_DETECTOR.ts
import type { VpvrReport } from './VPVR_HISTOGRAM_ENGINE';

/**
 * ============================================================================
 * LOW VOLUME NODE (LVN) & VOLUME SPIKE OUTLIER DETECTOR
 * Single Responsibility: Identifies Low Volume Nodes (thin liquidity zones)
 * and significant Volume Spikes (institutional absorption) within the VPVR histogram.
 *
 * Benchmarked Patterns:
 *   1. Market Profile Standard: LVNs act as weak support/resistance prone to breakout.
 *   2. Order Flow Analysis: Volume spikes indicate aggressive institutional participation.
 *
 * Pure Math. Zero UI. Zero Fake Data.
 * ============================================================================
 */
export interface LvnNode {
  price: number;
  volume: number;
  pctOfAvg: number; 
  isSignificant: boolean;
}

export interface VolumeSpike {
  price: number;
  volume: number;
  multiplier: number; 
  direction: 'BUY' | 'SELL' | 'NEUTRAL';
}

export interface LvnReport {
  symbol: string;
  avgVolumePerBin: number;
  lvnNodes: LvnNode[];
  volumeSpikes: VolumeSpike[];
  totalBinsAnalyzed: number;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Detects Low Volume Nodes (LVN) and Volume Spikes from a VPVR report.
 * LVN Threshold: Volume < 30% of Average Bin Volume.
 * Spike Threshold: Volume > 2.5x Average Bin Volume.
 */
export function detectLvnAndSpikes(report: VpvrReport | null): LvnReport | null {
  if (!report || !report.bins || report.bins.length === 0 || report.totalVolume <= 0) {
    return null;
  }

  const bins = report.bins;
  const n = bins.length;
  
  // Calculate Average Volume per Bin
  const avgVolume = report.totalVolume / n;
  if (avgVolume <= 0) return null;

  const lvnThreshold = avgVolume * 0.30; // 30% of average
  const spikeThreshold = avgVolume * 2.50; // 2.5x average

  const lvnNodes: LvnNode[] = [];
  const volumeSpikes: VolumeSpike[] = [];

  for (let i = 0; i < n; i++) {
    const bin = bins[i];
    const vol = bin.volume;

    // Skip zero-volume bins for LVN logic (they are just gaps, not thin nodes)
    if (vol === 0) continue;

    const pctOfAvg = (vol / avgVolume) * 100;

    // Detect LVN
    if (vol < lvnThreshold) {
      lvnNodes.push({
        price: bin.price,
        volume: vol,
        pctOfAvg: round2(pctOfAvg),
        isSignificant: vol < (avgVolume * 0.15), // Extra significant if < 15%
      });
    }

    // Detect Volume Spike
    if (vol >= spikeThreshold) {
      const multiplier = vol / avgVolume;
      // Simple heuristic for direction based on price location relative to range midpoint
      let direction: 'BUY' | 'SELL' | 'NEUTRAL' = 'NEUTRAL';
      const midPrice = (report.maxPrice + report.minPrice) / 2;
      if (bin.price > midPrice) direction = 'BUY'; 
      else if (bin.price < midPrice) direction = 'SELL';

      volumeSpikes.push({
        price: bin.price,
        volume: vol,
        multiplier: round2(multiplier),
        direction,
      });
    }
  }

  return {
    symbol: report.symbol,
    avgVolumePerBin: round2(avgVolume),
    lvnNodes,
    volumeSpikes,
    totalBinsAnalyzed: n,
  };
}