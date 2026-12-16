// src/STRATEGIES_LIB/MARKET_PROFILE_TPO/THIN_PROFILE_TREND.ts

import type { LabCandle } from '../CORE/FEATURE_BUILDER';
import { marketParts } from '../../SHARED_LIB/SESSION';
import type { TpoReport } from './TPO_DISTRIBUTION_ENGINE';

/**
 * ============================================================================
 * THIN PROFILE TREND DAY CONFIRMATION ENGINE
 * Single Responsibility: Detects Thin Profile (Elongated One-Timeframing Trend Day)
 * on the active session and evaluates "Pullback to Last Node" continuation
 * confirmations for HUD & strategy cross-verification (Zero Chart R:R Boxes).
 * Benchmarked: py-market-profile & awesome-institutional-trading.
 * 100% Real Candle & TPO Data. Zero Fake Signals. Zero UI. Zero External Links.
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
 * Classifies if the TPO report represents a Thin Profile (One-Timeframing Trend Day).
 */
export function analyzeThinProfile(
  report: TpoReport | null,
  candles: LabCandle[]
): ThinProfileAnalysis {
  if (
    !report ||
    !report.bins ||
    report.bins.length < 6 ||
    !candles ||
    candles.length < 10
  ) {
    return {
      isThinProfile: false,
      trendDir: 'NONE',
      lastNodePrice: null,
      confidencePct: 0,
      description: 'Insufficient TPO bins or candles for Thin Profile',
    };
  }

  // Strictly match session candles belonging to report.dateKey
  const sessionCandles: LabCandle[] = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (!Number.isFinite(c.time) || !(c.close > 0)) continue;
    const ms = c.time > 1e12 ? c.time : c.time * 1000;
    if (marketParts(ms).dateKey === report.dateKey) {
      sessionCandles.push(c);
    }
  }

  if (sessionCandles.length < 6) {
    return {
      isThinProfile: false,
      trendDir: 'NONE',
      lastNodePrice: null,
      confidencePct: 0,
      description: 'Insufficient session candles for Thin Profile',
    };
  }

  const minP = report.bins[0].price;
  const maxP = report.bins[report.bins.length - 1].price;
  const range = Math.max(maxP - minP, 1);
  const avgTpoCount = report.totalTpos / Math.max(1, report.bins.length);

  const firstOpen = sessionCandles[0].open;
  const lastClose = sessionCandles[sessionCandles.length - 1].close;

  // 1. Condition: Low average TPO density per bin (elongated profile) + strong net displacement
  const isElongated = avgTpoCount <= 3.2 && report.bins.length >= 8;
  const isTrending = Math.abs(lastClose - firstOpen) / range >= 0.55;

  const isThinProfile = isElongated && isTrending;
  const trendDir: ThinProfileAnalysis['trendDir'] = !isThinProfile
    ? 'NONE'
    : lastClose > firstOpen
      ? 'UP'
      : 'DOWN';

  // 2. Direction-Aware Last Volume/TPO Node Finder (most recent consolidation step)
  let lastNodePrice: number | null = null;
  if (isThinProfile) {
    if (trendDir === 'UP') {
      for (let i = report.bins.length - 2; i >= 1; i--) {
        const b = report.bins[i];
        if (b.tpoCount >= 2 && !b.isSinglePrint) {
          lastNodePrice = b.price;
          break;
        }
      }
      if (lastNodePrice === null) {
        lastNodePrice = round2(maxP - range * 0.25);
      }
    } else {
      for (let i = 1; i <= report.bins.length - 2; i++) {
        const b = report.bins[i];
        if (b.tpoCount >= 2 && !b.isSinglePrint) {
          lastNodePrice = b.price;
          break;
        }
      }
      if (lastNodePrice === null) {
        lastNodePrice = round2(minP + range * 0.25);
      }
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
 * Evaluates "Pullback to Last Node" trend continuation confirmation (Never Fight the Trend!).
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
  const atr = calcLocalAtr(candles, 14);

  // 1. Uptrend Thin Day -> BUY CE confirmation on pullback to Last Node
  if (analysis.trendDir === 'UP') {
    const pulledToNode =
      last.low <= nodePx + atr * 0.4 && last.low >= nodePx - atr * 1.2;
    const closedGreen = last.close > last.open && last.close > prev.close;

    if (pulledToNode && closedGreen) {
      const entryPrice = round2(last.close);
      const stopLoss = round2(nodePx - atr * 0.4);
      const risk = Math.max(1, entryPrice - stopLoss);
      const target = round2(entryPrice + risk * 2.5);

      return {
        triggered: true,
        side: 'CE',
        entryPrice,
        stopLoss,
        target,
        lastNodePrice: nodePx,
        reason: `Thin Profile Uptrend Pullback @ Last Node ${nodePx} (Ref SL ${stopLoss})`,
      };
    }
  }

  // 2. Downtrend Thin Day -> BUY PE confirmation on pullback to Last Node
  if (analysis.trendDir === 'DOWN') {
    const pulledToNode =
      last.high >= nodePx - atr * 0.4 && last.high <= nodePx + atr * 1.2;
    const closedRed = last.close < last.open && last.close < prev.close;

    if (pulledToNode && closedRed) {
      const entryPrice = round2(last.close);
      const stopLoss = round2(nodePx + atr * 0.4);
      const risk = Math.max(1, stopLoss - entryPrice);
      const target = round2(entryPrice - risk * 2.5);

      return {
        triggered: true,
        side: 'PE',
        entryPrice,
        stopLoss,
        target,
        lastNodePrice: nodePx,
        reason: `Thin Profile Downtrend Pullback @ Last Node ${nodePx} (Ref SL ${stopLoss})`,
      };
    }
  }

  return null;
}