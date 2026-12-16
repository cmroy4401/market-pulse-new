// src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/VPVR_HISTOGRAM_ENGINE.ts

import type { LabCandle } from '../CORE/FEATURE_BUILDER';
import { universeStore } from '../../DATA_HUB';

/**
 * ============================================================================
 * VOLUME PROFILE (VPVR) HISTOGRAM & POC ENGINE (Crash Fixed!)
 * Single Responsibility: Calculates intraday price-binned volume distribution,
 * total session volume, and Point of Control (POC) strictly from real candle
 * volumes (Zero Trade Boxes).
 * 
 * Safety Upgrade: Runtime types verified, explicitly tracking 
 * `.high` and `.low` of TS LabCandle definition. Zero fallback volume bypass.
 * Benchmarked: surajmannn/vpvr-discovery & srl-python-indicators.
 * 100% Real Candle Volume Data. Zero Fake Volume Fallbacks. Zero UI.
 * ============================================================================
 */

export interface VpvrBin {
  price: number;
  volume: number;
  pctOfTotal: number;
  isPoc: boolean;
}

export interface VpvrReport {
  symbol: string;
  minPrice: number;
  maxPrice: number;
  pocPrice: number;
  pocVolume: number;
  totalVolume: number;
  step: number;
  bins: VpvrBin[];
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function calculateDynamicStep(
  symbol: string,
  range: number,
  currentPrice: number
): number {
  const sym = symbol.toUpperCase().trim();
  const inst = universeStore.getInstrument(sym);

  if (inst?.isIndex) {
    if (sym === 'MIDCPNIFTY') return 5;
    if (sym === 'NIFTY' || sym === 'FINNIFTY') return 10;
    if (sym === 'BANKNIFTY' || sym === 'SENSEX' || sym === 'BANKEX') return 20;
  }

  if (range >= 500) return 10;
  if (range >= 200) return 5;
  if (range >= 50) return 2;
  if (currentPrice >= 1000) return 2;
  if (currentPrice >= 300) return 1;
  return 0.5;
}

/**
 * Calculates intraday Volume Profile (VPVR) and POC strictly over real-volume candles.
 * Returns null if candles are empty or total real traded volume is <= 0.
 */
export function calculateVolumeProfile(
  symbol: string,
  candles: LabCandle[]
): VpvrReport | null {
  if (!candles || candles.length === 0) return null;

  let minP = Infinity;
  let maxP = -Infinity;
  let totalVolume = 0;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    // Safety guard & properties precisely aligned with the declared 'LabCandle' Type format
    if (!(c.high > 0) || !(c.low > 0) || !(c.close > 0)) continue;
    
    if (c.high > maxP) maxP = c.high;
    if (c.low < minP) minP = c.low;
    if (c.volume > 0 && Number.isFinite(c.volume)) {
      totalVolume += c.volume;
    }
  }

  // Zero Fake Data: do not synthesize a fake Volume Profile from 0-volume anomalies
  if (minP === Infinity || maxP === -Infinity || totalVolume <= 0) {
    return null;
  }

  const currentPrice = candles[candles.length - 1].close;
  const range = Math.max(maxP - minP, 1);
  const step = calculateDynamicStep(symbol, range, currentPrice);

  const binMap = new Map<number, number>();

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (!(c.volume > 0) || !Number.isFinite(c.volume)) continue;
    if (!(c.high > 0) || !(c.low > 0) || !(c.close > 0)) continue;

    // Weight allocation over typical central gravity logic mapped for Volume clustering.
    const midPx = (c.high + c.low + c.close) / 3;
    const binKey = round2(Math.floor(midPx / step) * step);
    
    binMap.set(binKey, (binMap.get(binKey) ?? 0) + c.volume);
  }

  if (binMap.size === 0) return null;

  let maxBinVol = -1;
  let pocPrice = round2(Math.floor(currentPrice / step) * step);

  binMap.forEach((vol, price) => {
    if (vol > maxBinVol) {
      maxBinVol = vol;
      pocPrice = price;
    }
  });

  const sortedPrices = Array.from(binMap.keys()).sort((a, b) => a - b);
  const bins: VpvrBin[] = new Array(sortedPrices.length);

  for (let i = 0; i < sortedPrices.length; i++) {
    const price = sortedPrices[i];
    const vol = binMap.get(price) ?? 0;
    const pctOfTotal = round2((vol / totalVolume) * 100);
    const isPoc = price === pocPrice;

    bins[i] = {
      price,
      volume: vol,
      pctOfTotal,
      isPoc,
    };
  }

  return {
    symbol: symbol.toUpperCase().trim(),
    minPrice: minP,
    maxPrice: maxP,
    pocPrice,
    pocVolume: maxBinVol > 0 ? maxBinVol : 0,
    totalVolume,
    step,
    bins,
  };
}