// src/STRATEGIES_LIB/MARKET_PROFILE_TPO/D_SHAPE_BALANCE.ts

import type { LabCandle } from '../CORE/FEATURE_BUILDER';
import type { TpoReport } from './TPO_DISTRIBUTION_ENGINE';

/**
 * ============================================================================
 * D-SHAPE BALANCED MARKET PROFILE STRATEGY (VIDEO 3)
 * Single Responsibility: Detects D-Shape Profile (Symmetric Bell Curve / Rangebound)
 * and generates "Fade Edges to POC" mean-reversion signals.
 * Benchmarked: py-market-profile & awesome-institutional-trading.
 * 100% Real Candle & TPO Data. Zero Fake Signals. Zero UI.
 * ============================================================================
 */

export interface DShapeAnalysis {
  isDShape: boolean;
  pocPrice: number | null;
  vahEstimate: number | null;
  valEstimate: number | null;
  confidencePct: number;
  description: string;
}

export interface DShapeSignalResult {
  triggered: boolean;
  side: 'CE' | 'PE';
  entryPrice: number;
  stopLoss: number;
  target: number; // Always POC Price
  reason: string;
}

/**
 * Classifies if the TPO report represents a D-Shape Profile (Balanced / Rangebound).
 */
export function analyzeDShapeProfile(report: TpoReport | null): DShapeAnalysis {
  if (!report || !report.bins || report.bins.length < 5) {
    return {
      isDShape: false,
      pocPrice: null,
      vahEstimate: null,
      valEstimate: null,
      confidencePct: 0,
      description: 'Insufficient TPO bins to classify D-Shape',
    };
  }

  const minP = report.bins[0].price;
  const maxP = report.bins[report.bins.length - 1].price;
  const range = Math.max(maxP - minP, 1);
  const pocP = report.pocPrice;

  // 1. Condition: POC sits in the middle 38% to 62% zone of total price range
  const pocPosPct = (pocP - minP) / range;
  const pocCentered = pocPosPct >= 0.38 && pocPosPct <= 0.62;

  // 2. Condition: Bins near POC carry higher TPO count than extreme top and bottom bins
  const topTpoAvg = (report.bins[report.bins.length - 1].tpoCount + report.bins[report.bins.length - 2].tpoCount) / 2;
  const botTpoAvg = (report.bins[0].tpoCount + report.bins[1].tpoCount) / 2;

  const isBalancedShape = pocCentered && report.tpoPocCount > topTpoAvg * 1.5 && report.tpoPocCount > botTpoAvg * 1.5;

  const vahEstimate = Number((maxP - range * 0.15).toFixed(2));
  const valEstimate = Number((minP + range * 0.15).toFixed(2));
  const confidencePct = isBalancedShape ? 75 : 0;

  return {
    isDShape: isBalancedShape,
    pocPrice: pocP,
    vahEstimate,
    valEstimate,
    confidencePct,
    description: isBalancedShape
      ? `D-Shape Profile (Balanced Range) · POC @ ${pocP} · Fade VAH/VAL Edges`
      : 'Not a D-Shape profile',
  };
}

/**
 * Generates "Fade Edges to POC" signal (Sell VAH -> Target POC / Buy VAL -> Target POC).
 */
export function evaluateDShapeFadeSignal(
  analysis: DShapeAnalysis,
  candles: LabCandle[]
): DShapeSignalResult | null {
  if (
    !analysis.isDShape ||
    !analysis.pocPrice ||
    !analysis.vahEstimate ||
    !analysis.valEstimate ||
    !candles ||
    candles.length < 3
  ) {
    return null;
  }

  const { pocPrice, vahEstimate, valEstimate } = analysis;
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const atr = Math.max(last.high - last.low, last.close * 0.002);

  // 1. Fade VAH Edge (Price at/above VAH & closes red -> SELL / BUY PE targeting POC)
  if (last.high >= vahEstimate - atr * 0.25 && last.close < last.open && last.close < prev.close) {
    const entryPrice = Number(last.close.toFixed(2));
    const stopLoss = Number((Math.max(last.high, vahEstimate) + atr * 0.35).toFixed(2));
    const target = Number(pocPrice.toFixed(2));

    if (entryPrice > target) {
      return {
        triggered: true,
        side: 'PE',
        entryPrice,
        stopLoss,
        target,
        reason: `D-Shape Fade VAH Edge @ ${vahEstimate} (Target POC ${pocPrice})`,
      };
    }
  }

  // 2. Fade VAL Edge (Price at/below VAL & closes green -> BUY / BUY CE targeting POC)
  if (last.low <= valEstimate + atr * 0.25 && last.close > last.open && last.close > prev.close) {
    const entryPrice = Number(last.close.toFixed(2));
    const stopLoss = Number((Math.min(last.low, valEstimate) - atr * 0.35).toFixed(2));
    const target = Number(pocPrice.toFixed(2));

    if (entryPrice < target) {
      return {
        triggered: true,
        side: 'CE',
        entryPrice,
        stopLoss,
        target,
        reason: `D-Shape Fade VAL Edge @ ${valEstimate} (Target POC ${pocPrice})`,
      };
    }
  }

  return null;
}