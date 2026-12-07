// src/ai-agents/orderFlowAgent.ts
import { masterUniverse } from '../data/masterUniverse';
import type { Quote } from '../types/market.types';
import type { LabCandle } from '../strategies/featureBuilder';

export interface OrderFlowAgentReport {
  agent: 'FLOW';
  symbol: string;
  sectorName: string;
  sectorAvgPct: number;
  niftyPct: number;
  relativeStrengthPct: number; // Stock % - Nifty %
  buyersVolPct: number; // % of volume on green candles
  displacement: number; // Move from open / normal range
  sectorAligned: boolean;
  indexAligned: boolean;
  flowBias: 'CE' | 'PE' | 'NEUTRAL';
  summary: string;
}

/**
 * AGENT 4 (FLOW): Checks institutional order-flow alignment:
 * 1. Sector peer average (is money flowing into or out of this sector?)
 * 2. Relative Strength vs NIFTY 50
 * 3. Up-candle Buyers Volume Share (%) & Displacement from Open
 */
export function runOrderFlowAgent(params: {
  symbol: string;
  targetBias: 'CE' | 'PE' | 'NEUTRAL';
  quotes: Record<string, Quote>;
  candles: LabCandle[];
}): OrderFlowAgentReport {
  const sym = params.symbol.toUpperCase().trim();
  const inst = masterUniverse.getInstrument(sym);
  const q = params.quotes[sym];
  const niftyQ = params.quotes['NIFTY'];

  const stockPct = q?.changePct ?? 0;
  const niftyPct = niftyQ?.changePct ?? 0;
  const relativeStrengthPct = Number((stockPct - niftyPct).toFixed(2));

  const isIndex = Boolean(inst?.isIndex);
  const sectorName = isIndex ? 'INDEX' : inst?.sectorName || 'F&O';
  const sectorId = inst?.sectorId;

  // Compute live peer sector average
  let sectorAvgPct = stockPct;
  if (!isIndex && sectorId) {
    const sectorObj = masterUniverse.getSectorsData().find((s) => s.id === sectorId);
    if (sectorObj && sectorObj.stocks.length > 0) {
      let sum = 0;
      let cnt = 0;
      for (const st of sectorObj.stocks) {
        const pq = params.quotes[st.symbol.toUpperCase()];
        if (pq && pq.ltp > 0) {
          sum += pq.changePct ?? 0;
          cnt++;
        }
      }
      if (cnt > 0) sectorAvgPct = Number((sum / cnt).toFixed(2));
    }
  }

  // Up-candle Buyers % from recent session candles
  let buyersVolPct = stockPct >= 0 ? 55 : 45;
  if (params.candles.length >= 4) {
    const recent = params.candles.slice(-30);
    let upV = 0;
    let totV = 0;
    for (const c of recent) {
      const w = c.volume > 0 ? c.volume : Math.abs(c.close - c.open);
      totV += w;
      if (c.close >= c.open) upV += w;
    }
    if (totV > 0) {
      buyersVolPct = Math.round((upV / totV) * 100);
    }
  }

  // Displacement from open
  const open = q?.open || q?.prevClose || q?.ltp || 0;
  const fromOpenPct = open > 0 && q?.ltp ? ((q.ltp - open) / open) * 100 : stockPct;
  const dayRangePct =
    open > 0 && q?.high && q?.low ? Math.max(0.5, ((q.high - q.low) / open) * 100) : 1.5;
  const displacement = Number((fromOpenPct / Math.max(1.0, dayRangePct * 0.65)).toFixed(2));

  const wantCE = params.targetBias === 'CE' || (params.targetBias === 'NEUTRAL' && stockPct >= 0);
  const sectorAligned = isIndex
    ? (wantCE ? stockPct >= 0 : stockPct <= 0)
    : wantCE
      ? sectorAvgPct >= -0.1
      : sectorAvgPct <= 0.1;
  const indexAligned = wantCE ? niftyPct >= -0.15 : niftyPct <= 0.15;

  let flowBias: 'CE' | 'PE' | 'NEUTRAL' = 'NEUTRAL';
  if (buyersVolPct >= 56 && displacement >= 0.45 && (isIndex || relativeStrengthPct >= 0)) {
    flowBias = 'CE';
  } else if (buyersVolPct <= 44 && displacement <= -0.45 && (isIndex || relativeStrengthPct <= 0)) {
    flowBias = 'PE';
  }

  const summary = isIndex
    ? `Index Flow: Buyers ${buyersVolPct}% · Displacement ${displacement >= 0 ? '+' : ''}${displacement}x · Move ${
        stockPct >= 0 ? '+' : ''
      }${stockPct.toFixed(2)}%`
    : `${sectorName} (${sectorAvgPct >= 0 ? '+' : ''}${sectorAvgPct}%) · RS vs NIFTY ${
        relativeStrengthPct >= 0 ? '+' : ''
      }${relativeStrengthPct}% · Buyers ${buyersVolPct}%`;

  return {
    agent: 'FLOW',
    symbol: sym,
    sectorName,
    sectorAvgPct,
    niftyPct,
    relativeStrengthPct,
    buyersVolPct,
    displacement,
    sectorAligned,
    indexAligned,
    flowBias,
    summary,
  };
}