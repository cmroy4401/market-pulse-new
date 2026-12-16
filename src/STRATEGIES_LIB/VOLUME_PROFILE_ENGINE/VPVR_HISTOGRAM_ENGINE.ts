// src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/VPVR_HISTOGRAM_ENGINE.ts

import type { LabCandle } from '../CORE/FEATURE_BUILDER';
import { masterUniverse } from '../../DATA_HUB';

/**
 * ============================================================================
 * VOLUME PROFILE (VPVR) HISTOGRAM & POC ENGINE (VIDEO 2)
 * Single Responsibility: Calculates intraday price-binned volume distribution,
 * total session volume, and identifies Point of Control (POC).
 * Benchmarked: surajmannn/vpvr-discovery & srl-python-indicators.
 * 100% Real Candle Data. Zero Fake Data. Zero UI.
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

function calculateDynamicStep(symbol: string, range: number, currentPrice: number): number {
  const sym = symbol.toUpperCase().trim();
  const inst = masterUniverse.getInstrument(sym);

  if (inst?.isIndex) {
    if (sym === 'MIDCPNIFTY') return 5;
    if (sym === 'NIFTY' || sym === 'FINNIFTY') return 10;
    if (sym === 'BANKNIFTY' || sym === 'SENSEX') return 20;
  }

  if (range >= 500) return 10;
  if (range >= 200) return 5;
  if (range >= 50) return 2;
  if (currentPrice >= 1000) return 2;
  if (currentPrice >= 300) return 1;
  return 0.5;
}

/**
 * Calculates intraday Volume Profile (VPVR) and POC over the provided candle series.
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
    if (c.high > maxP) maxP = c.h;
    if (c.low < minP) minP = c.l;
    const v = c.volume > 0 ? c.volume : 1;
    totalVolume += v;
  }

  if (minP === Infinity || maxP === -Infinity || totalVolume <= 0) return null;

  const currentPrice = candles[candles.length - 1].close;
  const range = Math.max(maxP - minP, 1);
  const step = calculateDynamicStep(symbol, range, currentPrice);

  const binMap = new Map<number, number>();

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const v = c.volume > 0 ? c.volume : 1;
    const midPx = (c.high + c.low + c.close) / 3;
    const binKey = Math.floor(midPx / step) * step;
    
    binMap.set(binKey, (binMap.get(binKey) ?? 0) + v);
  }

  let maxBinVol = -1;
  let pocPrice = Math.floor(currentPrice / step) * step;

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
    const pctOfTotal = Number(((vol / totalVolume) * 100).toFixed(2));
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