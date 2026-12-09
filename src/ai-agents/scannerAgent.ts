// src/ai-agents/scannerAgent.ts
import type { Quote } from '../types/market.types';
import {
  autoSelectBestStrategy,
  AutoSelectionResult,
} from '../strategies/autoStrategySelector';
import type { LabCandle } from '../strategies/featureBuilder';
import type { ExitMode } from '../strategies/walkForwardBacktester';

export interface ScannerAgentReport {
  agent: 'SCAN';
  symbol: string;
  mode: 'intraday' | 'swing';
  bias: 'CE' | 'PE' | 'NEUTRAL';
  regime: string;
  autoPickedStrategy: string;
  totalTested: number;
  passedCount: number;
  failedCount: number;
  ceTriggers: number;
  peTriggers: number;
  thesis: string;
  selection: AutoSelectionResult;
}

export function runScannerAgent(params: {
  symbol: string;
  quote: Quote | null;
  candles: LabCandle[];
  mode?: 'intraday' | 'swing';
  tfMin?: number;
  exitMode?: ExitMode;
  forcedStrategy?: string | null;
  preferredSide?: 'CE' | 'PE' | null;
}): ScannerAgentReport {
  const mode = params.mode ?? 'intraday';
  const selection = autoSelectBestStrategy(params.symbol, params.candles, {
    mode,
    tfMin: params.tfMin,
    exitMode: params.exitMode,
    forcedStrategy: params.forcedStrategy,
    preferredSide: params.preferredSide,
  });

  const activeReports = selection.rankedReports.filter((r) => r.latestActiveTrade !== null);
  const ceTriggers = activeReports.filter((r) => r.latestActiveTrade?.side === 'CE').length;
  const peTriggers = activeReports.filter((r) => r.latestActiveTrade?.side === 'PE').length;

  const active = selection.activeTrade;
  const best = selection.bestStrategy;
  const dayTrade = best?.latestDayTrade ?? null;
  const chg = params.quote?.changePct ?? 0;

  let bias: 'CE' | 'PE' | 'NEUTRAL' = 'NEUTRAL';
  if (active) {
    bias = active.side;
  } else if (dayTrade) {
    bias = dayTrade.side;
  } else if (ceTriggers > peTriggers) {
    bias = 'CE';
  } else if (peTriggers > ceTriggers) {
    bias = 'PE';
  } else if (chg >= 0.25) {
    bias = 'CE';
  } else if (chg <= -0.25) {
    bias = 'PE';
  } else if (params.preferredSide) {
    bias = params.preferredSide;
  }

  let regime = 'Rangebound / Waiting';
  if (best && (active || dayTrade)) {
    const s = best.strategy.toLowerCase();
    if (s.includes('orb') || s.includes('break') || s.includes('flag') || s.includes('vcp') || s.includes('squeeze')) {
      regime = bias === 'CE' ? 'Bullish Breakout Expansion' : 'Bearish Breakdown Expansion';
    } else if (s.includes('bos') || s.includes('order block') || s.includes('fvg') || s.includes('sweep')) {
      regime = bias === 'CE' ? 'SMC / ICT Bullish Reclaim' : 'SMC / ICT Bearish Rejection';
    } else if (s.includes('pullback') || s.includes('vwap') || s.includes('dip')) {
      regime = bias === 'CE' ? 'Trend Continuation Pullback' : 'Bearish Trend Pullback';
    } else {
      regime = bias === 'CE' ? 'Bullish Momentum' : 'Bearish Momentum';
    }
  } else if (Math.abs(chg) >= 1.2) {
    regime = chg > 0 ? 'Strong Intraday Uptrend' : 'Strong Intraday Downtrend';
  } else if (Math.abs(chg) < 0.25) {
    regime = 'Low-Volatility Chop';
  }

  const autoPickedStrategy = best?.strategy || 'No Active Trigger';
  const refTrade = active ?? dayTrade;

  const thesis = refTrade
    ? `${autoPickedStrategy} triggered ${refTrade.side === 'CE' ? 'BUY CE' : 'BUY PE'} @ ₹${refTrade.entryPrice.toFixed(1)} (Spot SL ₹${refTrade.stopPrice.toFixed(1)}). ${ceTriggers} CE vs ${peTriggers} PE active triggers across ${selection.totalTested} strategies.`
    : `Scanned ${selection.totalTested} strategies (${selection.passedCount} passed historical gate, ${selection.failedCount} rejected). Monitoring for fresh ${
        bias === 'PE' ? 'BUY PE' : 'BUY CE'
      } trigger.`;

  return {
    agent: 'SCAN',
    symbol: params.symbol.toUpperCase(),
    mode,
    bias,
    regime,
    autoPickedStrategy,
    totalTested: selection.totalTested,
    passedCount: selection.passedCount,
    failedCount: selection.failedCount,
    ceTriggers,
    peTriggers,
    thesis,
    selection,
  };
}