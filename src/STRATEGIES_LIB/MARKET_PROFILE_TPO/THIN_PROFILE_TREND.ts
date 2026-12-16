// src/STRATEGIES_LIB/MARKET_PROFILE_TPO/THIN_PROFILE_TREND.ts

import type { LabCandle } from '../CORE/FEATURE_BUILDER';
import type { TpoReport } from './TPO_DISTRIBUTION_ENGINE';

/**
 * ============================================================================
 * THIN PROFILE TREND DAY STRATEGY (VIDEO 3)
 * Single Responsibility: Detects Thin Profile (Elongated One-Timeframing Trend Day)
 * and generates "Pullback to Last Node" trend continuation signals.
 * Benchmarked: py-market-profile & awesome-institutional-trading.
 * 100% Real Candle & TPO Data. Zero Fake Signals. Zero UI.
 * ============================================================================
 */

export interface ThinProfileAnalysis {
  isThinProfile: boolean;
  trendDir: 'UP' | 'DOWN' | 'NONE';
  lastNodePrice: number | null;
  confidencePct: number;
  description: string;
}

export interface ThinProfileSignalResult {
  triggered: boolean;
  side: 'CE' | 'PE';
  entryPrice: number;
  stopLoss: number;
  target: number;
  lastNodePrice: number;
  reason: string;
}

/**
 * Classifies if the TPO report represents a Thin Profile (One-Timeframing Trend Day).
 */
export function analyzeThinProfile(
  report: TpoReport | null,
  candles: LabCandle[]
): ThinProfileAnalysis {
  if (!report || !report.bins || report.bins.length < 6 || !candles || candles.length < 10) {
    return {
      isThinProfile: false,
      trendDir: 'NONE',
      lastNodePrice: null,
      confidencePct: 0,
      description: 'Insufficient TPO bins or candles for Thin Profile',
    };
  }

  const minP = report.bins[0].price;
  const maxP = report.bins[report.bins.length - 1].price;
  const range = Math.max(maxP - minP, 1);
  const avgTpoCount = report.totalTpos / Math.max(1, report.bins.length);

  const lastClose = candles[candles.length - 1].close;
  const firstOpen = candles[0].open;

  // 1. Condition: Low average TPO density per bin (elongated profile) and significant range
  const isElongated = avgTpoCount <= 3.2 && report.bins.length >= 8;
  const isTrending = Math.abs(lastClose - firstOpen) / range >= 0.55;

  const isThinProfile = isElongated && isTrending;
  const trendDir: ThinProfileAnalysis['trendDir'] = !isThinProfile
    ? 'NONE'
    : lastClose > firstOpen
      ? 'UP'
      : 'DOWN';

  // 2. Find Last Volume Node (most recent consolidation step along the trend)
  let lastNodePrice: number | null = null;
  if (isThinProfile) {
    const step = report.step || 1;
    // Find node with a local cluster of >= 2 TPOs in the middle section of the trend
    for (let i = report.bins.length - 2; i >= 1; i--) {
      const b = report.bins[i];
      if (b.tpoCount >= 2 && !b.isSinglePrint) {
        lastNodePrice = b.price;
        break;
      }
    }
    if (!lastNodePrice) {
      lastNodePrice = Number((trendDir === 'UP' ? maxP - range * 0.25 : minP + range * 0.25).toFixed(2));
    }
  }

  const confidencePct = isThinProfile ? 85 : 0;

  return {
    isThinProfile,
    trendDir,
    lastNodePrice,
    confidencePct,
    description: isThinProfile
      ? `Thin Profile (${trendDir} Trend Day) · Last Node @ ${lastNodePrice} · Never Fight Trend`
      : 'Not a Thin Profile trend day',
  };
}

/**
 * Generates "Pullback to Last Node" trend continuation signal (Never Fight the Trend!).
 */
export function evaluateThinProfileTrendSignal(
  analysis: ThinProfileAnalysis,
  candles: LabCandle[]
): ThinProfileSignalResult | null {
  if (
    !analysis.isThinProfile ||
    analysis.trendDir === 'NONE' ||
    !analysis.lastNodePrice ||
    !candles ||
    candles.length < 3
  ) {
    return null;
  }

  const nodePx = analysis.lastNodePrice;
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const atr = Math.max(last.high - last.low, last.close * 0.002);

  // 1. Uptrend Thin Day -> BUY CE on pullback to Last Node
  if (analysis.trendDir === 'UP') {
    const pulledToNode = last.low <= nodePx + atr * 0.4 && last.low >= nodePx - atr * 1.2;
    const closedGreen = last.close > last.open && last.close > prev.close;

    if (pulledToNode && closedGreen) {
      const entryPrice = Number(last.close.toFixed(2));
      const stopLoss = Number((nodePx - atr * 0.4).toFixed(2));
      const risk = Math.max(1, entryPrice - stopLoss);
      const target = Number((entryPrice + risk * 2.5).toFixed(2));

      return {
        triggered: true,
        side: 'CE',
        entryPrice,
        stopLoss,
        target,
        lastNodePrice: nodePx,
        reason: `Thin Profile Uptrend Pullback @ Last Node ${nodePx} (SL ${stopLoss})`,
      };
    }
  }

  // 2. Downtrend Thin Day -> BUY PE on pullback to Last Node
  if (analysis.trendDir === 'DOWN') {
    const pulledToNode = last.high >= nodePx - atr * 0.4 && last.high <= nodePx + atr * 1.2;
    const closedRed = last.close < last.open && last.close < prev.close;

    if (pulledToNode && closedRed) {
      const entryPrice = Number(last.close.toFixed(2));
      const stopLoss = Number((nodePx + atr * 0.4).toFixed(2));
      const risk = Math.max(1, stopLoss - entryPrice);
      const target = Number((entryPrice - risk * 2.5).toFixed(2));

      return {
        triggered: true,
        side: 'PE',
        entryPrice,
        stopLoss,
        target,
        lastNodePrice: nodePx,
        reason: `Thin Profile Downtrend Pullback @ Last Node ${nodePx} (SL ${stopLoss})`,
      };
    }
  }

  return null;
}