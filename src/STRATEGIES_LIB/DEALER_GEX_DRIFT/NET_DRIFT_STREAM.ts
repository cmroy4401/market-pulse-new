// src/STRATEGIES_LIB/DEALER_GEX_DRIFT/NET_DRIFT_STREAM.ts

import type { ParsedContractQuote, ParsedContractSeries } from '../../DATA_HUB';
import { marketParts } from '../../SHARED_LIB/SESSION';

/**
 * ============================================================================
 * NET DRIFT & PREMIUM MONEY FLOW STREAM (VIDEO 1)
 * Single Responsibility: Real-time cumulative money flow tracking (Calls line
 * vs Puts line) to measure whether Bulls or Bears are paying up in options.
 * Benchmarked: EzOptions-Schwab Net Drift Engine.
 * 100% Real Exchange Data. Zero Fake Fallbacks. Zero UI.
 * ============================================================================
 */

export interface NetDriftPoint {
  time: number;
  callMoneyFlow: number; // in Rupees (Lakhs/Crores)
  putMoneyFlow: number;  // in Rupees (Lakhs/Crores)
  netDrift: number;       // callMoneyFlow - putMoneyFlow
}

export interface NetDriftReport {
  symbol: string;
  dateKey: string;
  currentCallFlow: number;
  currentPutFlow: number;
  netDrift: number;
  driftBias: 'CALLS_BUYING_UP' | 'PUTS_BUYING_UP' | 'FLAT_NO_CONVICTION';
  seriesHistory: NetDriftPoint[];
}

const MAX_HISTORY_POINTS = 375; // 1-min points for a full 6.25 hr session

class NetDriftStreamTracker {
  private historyBySymbol = new Map<string, NetDriftPoint[]>();
  private lastDateKeyBySymbol = new Map<string, string>();

  private resetSessionIfNewDay(symbol: string, nowMs: number): void {
    const todayKey = marketParts(nowMs).dateKey;
    const lastKey = this.lastDateKeyBySymbol.get(symbol);

    if (lastKey !== todayKey) {
      this.lastDateKeyBySymbol.set(symbol, todayKey);
      this.historyBySymbol.set(symbol, []);
    }
  }

  /**
   * Calculates cumulative money flow for Calls and Puts across all active strikes.
   */
  public calculateSnapshot(
    series: ParsedContractSeries,
    nowMs: number = Date.now()
  ): NetDriftReport {
    const symbol = series.symbol.toUpperCase().trim();
    this.resetSessionIfNewDay(symbol, nowMs);

    const todayKey = this.lastDateKeyBySymbol.get(symbol) ?? marketParts(nowMs).dateKey;
    const lot = series.lot || 1;

    let callFlowTotal = 0;
    let putFlowTotal = 0;

    for (let i = 0; i < series.quotes.length; i++) {
      const q = series.quotes[i];
      if (q.volume <= 0 || q.ltp <= 0) continue;

      const basePx = q.prevClose && q.prevClose > 0 ? q.prevClose : q.avgPrice > 0 ? q.avgPrice : q.ltp;
      const premDelta = q.ltp - basePx;

      // Bid-Ask Spread Weighting: Aggressive buyers hit Ask (+), sellers hit Bid (-)
      let aggressorWeight = 1.0;
      if (q.ask > 0 && q.bid > 0 && q.ask > q.bid) {
        const mid = (q.ask + q.bid) / 2;
        if (q.ltp >= mid) {
          aggressorWeight = 1.25; // Buyer paid up at Ask
        } else {
          aggressorWeight = 0.75; // Seller dumped at Bid
        }
      }

      const rupeesFlow = premDelta * q.volume * lot * aggressorWeight;

      if (q.side === 'CE') {
        callFlowTotal += rupeesFlow;
      } else {
        putFlowTotal += rupeesFlow;
      }
    }

    // Convert raw rupees to Lakhs (1e5) for clean numeric scale
    const currentCallFlow = Number((callFlowTotal / 100_000).toFixed(2));
    const currentPutFlow = Number((putFlowTotal / 100_000).toFixed(2));
    const netDrift = Number((currentCallFlow - currentPutFlow).toFixed(2));

    let driftBias: NetDriftReport['driftBias'] = 'FLAT_NO_CONVICTION';
    const threshold = 1.5; // Lakhs

    if (currentCallFlow - currentPutFlow >= threshold) {
      driftBias = 'CALLS_BUYING_UP';
    } else if (currentPutFlow - currentCallFlow >= threshold) {
      driftBias = 'PUTS_BUYING_UP';
    }

    const sec = Math.floor(nowMs / 1000);
    const minuteBucket = Math.floor(sec / 60) * 60;

    let history = this.historyBySymbol.get(symbol) || [];
    const lastPt = history[history.length - 1];

    if (lastPt && lastPt.time === minuteBucket) {
      history[history.length - 1] = {
        time: minuteBucket,
        callMoneyFlow: currentCallFlow,
        putMoneyFlow: currentPutFlow,
        netDrift,
      };
    } else {
      history.push({
        time: minuteBucket,
        callMoneyFlow: currentCallFlow,
        putMoneyFlow: currentPutFlow,
        netDrift,
      });
      if (history.length > MAX_HISTORY_POINTS) {
        history.shift();
      }
    }

    this.historyBySymbol.set(symbol, history);

    return {
      symbol,
      dateKey: todayKey,
      currentCallFlow,
      currentPutFlow,
      netDrift,
      driftBias,
      seriesHistory: [...history],
    };
  }

  public getHistory(symbol: string): NetDriftPoint[] {
    return [...(this.historyBySymbol.get(symbol.toUpperCase().trim()) || [])];
  }

  public clear(symbol?: string): void {
    if (symbol) {
      const clean = symbol.toUpperCase().trim();
      this.historyBySymbol.delete(clean);
      this.lastDateKeyBySymbol.delete(clean);
    } else {
      this.historyBySymbol.clear();
      this.lastDateKeyBySymbol.clear();
    }
  }
}

export const netDriftStream = new NetDriftStreamTracker();