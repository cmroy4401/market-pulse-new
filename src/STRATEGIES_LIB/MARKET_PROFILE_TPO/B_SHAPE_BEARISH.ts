// src/STRATEGIES_LIB/MARKET_PROFILE_TPO/B_SHAPE_BEARISH.ts

import type { LabCandle } from '../CORE/FEATURE_BUILDER';
import type { TpoReport } from './TPO_DISTRIBUTION_ENGINE';

/**
 * ============================================================================
 * b-SHAPE BEARISH MARKET PROFILE CONFIRMATION ENGINE
 * Single Responsibility: Detects b-Shape Profile (Bottom-heavy volume node + top
 * thin single-print tail) and evaluates "Sell on Retest at Thin Tail" confirmation
 * signals for HUD & strategy cross-verification (Zero Chart R:R Boxes).
 * Benchmarked: py-market-profile & awesome-institutional-trading.
 * 100% Real Candle & TPO Data. Zero Fake Signals. Zero UI. Zero External Links.
 * ============================================================================
 */

export interface BShapeAnalysis {
  isBShape: boolean;
  sellingTailBot: number | null;
  pocPrice: number | null;
  confidencePct: number;
  description: string;
}

export interface BShapeSignalResult {
  triggered: boolean;
  side: 'PE';
  entryPrice: number;
  stopLoss: number;
  target: number;
  sellingTailBot: number;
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
 * Classifies if the TPO report represents a b-Shape Profile (Sellers in Control).
 */
export function analyzeBShapeProfile(report: TpoReport | null): BShapeAnalysis {
  if (!report || !report.bins || report.bins.length < 5) {
    return {
      isBShape: false,
      sellingTailBot: null,
      pocPrice: null,
      confidencePct: 0,
      description: 'Insufficient TPO bins to classify b-Shape',
    };
  }

  const minP = report.bins[0].price;
  const maxP = report.bins[report.bins.length - 1].price;
  const range = Math.max(maxP - minP, 1);
  const pocP = report.tpoPocPrice;

  // 1. Condition: TPO POC sits in the lower 45% of the total session price range
  const pocPosPct = (pocP - minP) / range;
  const pocInLowerHalf = pocPosPct <= 0.45;

  // 2. Condition: Upper 35% of profile range contains thin TPO counts (Selling Tail)
  const upperThreshold = maxP - range * 0.35;
  let thinTpoCount = 0;
  let thinTpoBins = 0;
  let lowestThinPx = maxP;

  for (let i = 0; i < report.bins.length; i++) {
    const b = report.bins[i];
    if (b.price >= upperThreshold) {
      thinTpoBins++;
      if (b.tpoCount <= Math.max(2, Math.floor(report.tpoPocCount * 0.3))) {
        thinTpoCount++;
        lowestThinPx = Math.min(lowestThinPx, b.price);
      }
    }
  }

  const hasThinTail = thinTpoBins > 0 && thinTpoCount / thinTpoBins >= 0.6;
  const isBShape = pocInLowerHalf && hasThinTail;

  let confidencePct = 0;
  if (isBShape) {
    confidencePct = Math.min(
      95,
      Math.round(55 + (1 - pocPosPct) * 25 + (report.topTailPrice ? 15 : 0))
    );
  }

  const sellingTailBot = isBShape ? round2(lowestThinPx) : null;

  return {
    isBShape,
    sellingTailBot,
    pocPrice: pocP,
    confidencePct,
    description: isBShape
      ? `b-Shape Profile · Sellers in Control · Defense Wall @ ${sellingTailBot}`
      : 'Not a b-Shape profile',
  };
}

/**
 * Evaluates "Sell on Retest at Thin Tail" confirmation when price pulls back up into the sellers wall.
 */
export function evaluateBShapeSellSignal(
  analysis: BShapeAnalysis,
  candles: LabCandle[]
): BShapeSignalResult | null {
  if (
    !analysis.isBShape ||
    !analysis.sellingTailBot ||
    !candles ||
    candles.length < 3
  ) {
    return null;
  }

  const tailBot = analysis.sellingTailBot;
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const atr = calcLocalAtr(candles, 14);

  // Trigger: Price pulled up into/near the Thin Tail and closed red below prior close
  const pulledInTail =
    last.high >= tailBot - atr * 0.35 && last.high <= tailBot + atr * 1.5;
  const closedRed = last.close < last.open && last.close < prev.close;

  if (pulledInTail && closedRed) {
    const entryPrice = round2(last.close);
    const stopLoss = round2(last.high + atr * 0.25);
    const risk = Math.max(1, stopLoss - entryPrice);
    const target = round2(entryPrice - risk * 2.2);

    return {
      triggered: true,
      side: 'PE',
      entryPrice,
      stopLoss,
      target,
      sellingTailBot: tailBot,
      reason: `b-Shape Sell on Retest @ Thin Tail ${tailBot} (Ref SL ${stopLoss})`,
    };
  }

  return null;
}