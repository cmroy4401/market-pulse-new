// src/STRATEGIES_LIB/MARKET_PROFILE_TPO/P_SHAPE_BULLISH.ts

import type { LabCandle } from '../CORE/FEATURE_BUILDER';
import type { TpoReport } from './TPO_DISTRIBUTION_ENGINE';

/**
 * ============================================================================
 * P-SHAPE BULLISH MARKET PROFILE STRATEGY (VIDEO 3)
 * Single Responsibility: Detects P-Shape Profile (Top-heavy volume node + bottom
 * thin single-print tail) and generates "Buy on Dip at Thin Tail" signals.
 * Benchmarked: py-market-profile & awesome-institutional-trading.
 * 100% Real Candle & TPO Data. Zero Fake Signals. Zero UI.
 * ============================================================================
 */

export interface PShapeAnalysis {
  isPShape: boolean;
  buyingTailTop: number | null;
  pocPrice: number | null;
  confidencePct: number;
  description: string;
}

export interface PShapeSignalResult {
  triggered: boolean;
  side: 'CE';
  entryPrice: number;
  stopLoss: number;
  target: number;
  buyingTailTop: number;
  reason: string;
}

/**
 * Classifies if the TPO report represents a P-Shape Profile (Buyers in Control).
 */
export function analyzePShapeProfile(report: TpoReport | null): PShapeAnalysis {
  if (!report || !report.bins || report.bins.length < 5) {
    return {
      isPShape: false,
      buyingTailTop: null,
      pocPrice: null,
      confidencePct: 0,
      description: 'Insufficient TPO bins to classify P-Shape',
    };
  }

  const minP = report.bins[0].price;
  const maxP = report.bins[report.bins.length - 1].price;
  const range = Math.max(maxP - minP, 1);
  const pocP = report.pocPrice;

  // 1. Condition: POC sits in the upper 45% of the total session price range
  const pocPosPct = (pocP - minP) / range;
  const pocInUpperHalf = pocPosPct >= 0.55;

  // 2. Condition: Lower 35% of profile range contains thin TPO counts (Buying Tail)
  const lowerThreshold = minP + range * 0.35;
  let thinTpoCount = 0;
  let thinTpoBins = 0;
  let highestThinPx = minP;

  for (let i = 0; i < report.bins.length; i++) {
    const b = report.bins[i];
    if (b.price <= lowerThreshold) {
      thinTpoBins++;
      if (b.tpoCount <= Math.max(2, Math.floor(report.tpoPocCount * 0.3))) {
        thinTpoCount++;
        highestThinPx = Math.max(highestThinPx, b.price);
      }
    }
  }

  const hasThinTail = thinTpoBins > 0 && thinTpoCount / thinTpoBins >= 0.6;
  const isPShape = pocInUpperHalf && hasThinTail;

  let confidencePct = 0;
  if (isPShape) {
    confidencePct = Math.min(95, Math.round(55 + pocPosPct * 25 + (report.botTailPrice ? 15 : 0)));
  }

  const buyingTailTop = isPShape ? Number(highestThinPx.toFixed(2)) : null;

  return {
    isPShape,
    buyingTailTop,
    pocPrice: pocP,
    confidencePct,
    description: isPShape
      ? `P-Shape Profile detected · Buyers in Control · Defense Wall @ ${buyingTailTop}`
      : 'Not a P-Shape profile',
  };
}

/**
 * Generates "Buy on Dip at Thin Tail" signal when price pulls back into the buying wall.
 */
export function evaluatePShapeBuySignal(
  analysis: PShapeAnalysis,
  candles: LabCandle[]
): PShapeSignalResult | null {
  if (!analysis.isPShape || !analysis.buyingTailTop || !candles || candles.length < 3) {
    return null;
  }

  const tailTop = analysis.buyingTailTop;
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const atr = Math.max(last.high - last.low, last.close * 0.002);

  // Trigger: Price dipped into/near the Thin Tail (tailTop +/- 0.3% ATR) and closed green
  const dippedInTail = last.low <= tailTop + atr * 0.35 && last.low >= tailTop - atr * 1.5;
  const closedGreen = last.close > last.open && last.close > prev.close;

  if (dippedInTail && closedGreen) {
    const entryPrice = Number(last.close.toFixed(2));
    const stopLoss = Number((last.low - atr * 0.25).toFixed(2));
    const risk = Math.max(1, entryPrice - stopLoss);
    const target = Number((entryPrice + risk * 2.2).toFixed(2));

    return {
      triggered: true,
      side: 'CE',
      entryPrice,
      stopLoss,
      target,
      buyingTailTop: tailTop,
      reason: `P-Shape Buy on Dip @ Thin Tail ${tailTop} (SL ${stopLoss})`,
    };
  }

  return null;
}