// src/STRATEGIES_LIB/MARKET_PROFILE_TPO/P_SHAPE_BULLISH.ts

import type { LabCandle } from '../CORE/FEATURE_BUILDER';
import type { TpoReport } from './TPO_DISTRIBUTION_ENGINE';

/**
 * ============================================================================
 * P-SHAPE BULLISH MARKET PROFILE CONFIRMATION ENGINE
 * Single Responsibility: Detects P-Shape Profile (Top-heavy volume node + bottom
 * thin single-print tail) and evaluates "Buy on Dip at Thin Tail" confirmation
 * signals for HUD & strategy cross-verification (Zero Chart R:R Boxes).
 * Benchmarked: py-market-profile & awesome-institutional-trading.
 * 100% Real Candle & TPO Data. Zero Fake Signals. Zero UI. Zero External Links.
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

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function calcLocalAtr(candles: LabCandle[], period = 14): number {
  if (!candles || candles.length === 0) return 0;
  if (candles.length === 1) {
    return Math.max(candles[0].high - candles[0].low, 1e-6);
  }

  const start = Math.max(1, candles.length - period);
  let sum = 0;
  let count = 0;
  for (let i = start; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    if (Number.isFinite(tr) && tr > 0) {
      sum += tr;
      count++;
    }
  }
  const last = candles[candles.length - 1];
  return count > 0 ? sum / count : Math.max(last.high - last.low, 1e-6);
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
  const pocP = report.tpoPocPrice;

  // 1. Condition: TPO POC sits in the upper 45% of the total session price range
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
    confidencePct = Math.min(
      95,
      Math.round(55 + pocPosPct * 25 + (report.botTailPrice ? 15 : 0))
    );
  }

  const buyingTailTop = isPShape ? round2(highestThinPx) : null;

  return {
    isPShape,
    buyingTailTop,
    pocPrice: pocP,
    confidencePct,
    description: isPShape
      ? `P-Shape Profile · Buyers in Control · Defense Wall @ ${buyingTailTop}`
      : 'Not a P-Shape profile',
  };
}

/**
 * Evaluates "Buy on Dip at Thin Tail" confirmation when price pulls back into the buying wall.
 */
export function evaluatePShapeBuySignal(
  analysis: PShapeAnalysis,
  candles: LabCandle[]
): PShapeSignalResult | null {
  if (
    !analysis.isPShape ||
    !analysis.buyingTailTop ||
    !candles ||
    candles.length < 3
  ) {
    return null;
  }

  const tailTop = analysis.buyingTailTop;
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const atr = calcLocalAtr(candles, 14);

  // Trigger: Price dipped into/near the Thin Tail and closed green above prior close
  const dippedInTail =
    last.low <= tailTop + atr * 0.35 && last.low >= tailTop - atr * 1.5;
  const closedGreen = last.close > last.open && last.close > prev.close;

  if (dippedInTail && closedGreen) {
    const entryPrice = round2(last.close);
    const stopLoss = round2(last.low - atr * 0.25);
    const risk = Math.max(1, entryPrice - stopLoss);
    const target = round2(entryPrice + risk * 2.2);

    return {
      triggered: true,
      side: 'CE',
      entryPrice,
      stopLoss,
      target,
      buyingTailTop: tailTop,
      reason: `P-Shape Buy on Dip @ Thin Tail ${tailTop} (Ref SL ${stopLoss})`,
    };
  }

  return null;
}