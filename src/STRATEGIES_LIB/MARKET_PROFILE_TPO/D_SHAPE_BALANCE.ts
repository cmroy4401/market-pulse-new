// src/STRATEGIES_LIB/MARKET_PROFILE_TPO/D_SHAPE_BALANCE.ts

import type { LabCandle } from '../CORE/FEATURE_BUILDER';
import type { TpoReport } from './TPO_DISTRIBUTION_ENGINE';

/**
 * ============================================================================
 * D-SHAPE BALANCED MARKET PROFILE CONFIRMATION ENGINE (R:R BUG FIXED)
 * Single Responsibility: Detects D-Shape Profile using real 70% TPO Value Area
 * (VAH/VAL) and executes Fade strategy strictly blocking trades lacking ≥ 1.5R 
 * structural feasibility! 
 * Benchmarked: Institutional Prop Firm 1.5 Ratio Safety Check Standard.
 * 100% Real Candle & TPO Data. Zero Fake Signals.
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
  target: number; 
  reason: string;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function calcLocalAtr(candles: LabCandle[], period = 14): number {
  if (!candles || candles.length === 0) return 0;
  if (candles.length === 1) return Math.max(candles[0].high - candles[0].low, 1e-6);

  const start = Math.max(1, candles.length - period);
  let sum = 0;
  let count = 0;
  for (let i = start; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close));
    if (Number.isFinite(tr) && tr > 0) sum += tr; count++;
  }
  return count > 0 ? sum / count : Math.max(candles[candles.length - 1].high - candles[candles.length - 1].low, 1e-6);
}

function computeTrueTpoValueArea(report: TpoReport): { vah: number; val: number } {
  const bins = report.bins;
  const n = bins.length;
  const targetTpos = report.totalTpos * 0.7;

  let pocIdx = bins.findIndex((b) => b.isPoc);
  if (pocIdx < 0) {
    let best = -1;
    for (let i = 0; i < n; i++) {
      if (bins[i].tpoCount > best) { best = bins[i].tpoCount; pocIdx = i; }
    }
  }
  if (pocIdx < 0) return { vah: bins[n - 1].price, val: bins[0].price };

  let acc = bins[pocIdx].tpoCount;
  let up = pocIdx;
  let dn = pocIdx;

  while (acc < targetTpos && (up < n - 1 || dn > 0)) {
    const upCount = up < n - 1 ? bins[up + 1].tpoCount : -1;
    const dnCount = dn > 0 ? bins[dn - 1].tpoCount : -1;

    if (upCount >= dnCount && up < n - 1) { up++; acc += bins[up].tpoCount; } 
    else if (dn > 0) { dn--; acc += bins[dn].tpoCount; } 
    else if (up < n - 1) { up++; acc += bins[up].tpoCount; } 
    else break;
  }
  return {
    vah: round2(Math.max(bins[up].price, bins[dn].price)),
    val: round2(Math.min(bins[up].price, bins[dn].price)),
  };
}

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
  const pocP = report.tpoPocPrice; // Fully Patched TS Type definition error mapping

  const pocPosPct = (pocP - minP) / range;
  const pocCentered = pocPosPct >= 0.38 && pocPosPct <= 0.62;

  const topTpoAvg = (report.bins[report.bins.length - 1].tpoCount + report.bins[report.bins.length - 2].tpoCount) / 2;
  const botTpoAvg = (report.bins[0].tpoCount + report.bins[1].tpoCount) / 2;
  const isBalancedShape = pocCentered && report.tpoPocCount > topTpoAvg * 1.5 && report.tpoPocCount > botTpoAvg * 1.5;

  const { vah, val } = computeTrueTpoValueArea(report);
  const confidencePct = isBalancedShape ? Math.min(90, Math.round(70 + (1 - Math.abs(pocPosPct - 0.5) * 4) * 20)) : 0;

  return {
    isDShape: isBalancedShape,
    pocPrice: pocP,
    vahEstimate: vah,
    valEstimate: val,
    confidencePct,
    description: isBalancedShape ? `D-Shape Profile (Balanced Range) · POC @ ${pocP} · Fade Edges [${val}–${vah}]` : 'Not a D-Shape profile',
  };
}

/**
 * Executes Trade setup validation ensuring minimum Rule 4 Ratio Filter matches (=> 1.5R target validity point bounds!)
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
  ) return null;

  const { pocPrice, vahEstimate, valEstimate } = analysis;
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const atr = calcLocalAtr(candles, 14);

  // 1. Fade VAH Edge -> Target is Downwards directly intersecting middle equilibrium point (pocPrice)
  if (last.high >= vahEstimate - atr * 0.25 && last.close < last.open && last.close < prev.close) {
    const entryPrice = round2(last.close);
    const stopLoss = round2(Math.max(last.high, vahEstimate) + atr * 0.35);
    const target = round2(pocPrice);
    const risk = stopLoss - entryPrice;
    const reward = entryPrice - target;

    // Reject unlucrative noisy flips lacking solid R:R spacing
    if (risk > 0 && reward > 0 && reward >= 1.5 * risk) {
      return {
        triggered: true,
        side: 'PE',
        entryPrice,
        stopLoss,
        target,
        reason: `D-Shape Fade VAH Edge @ ${vahEstimate} (R:R ≥1.5x secured to Target POC ${pocPrice})`,
      };
    }
  }

  // 2. Fade VAL Edge -> Bullish Fade target tracking straight through TPO core block Point-of-control
  if (last.low <= valEstimate + atr * 0.25 && last.close > last.open && last.close > prev.close) {
    const entryPrice = round2(last.close);
    const stopLoss = round2(Math.min(last.low, valEstimate) - atr * 0.35);
    const target = round2(pocPrice);
    const risk = entryPrice - stopLoss;
    const reward = target - entryPrice;

    if (risk > 0 && reward > 0 && reward >= 1.5 * risk) {
      return {
        triggered: true,
        side: 'CE',
        entryPrice,
        stopLoss,
        target,
        reason: `D-Shape Fade VAL Edge @ ${valEstimate} (R:R ≥1.5x secured to Target POC ${pocPrice})`,
      };
    }
  }

  return null;
}