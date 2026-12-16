// src/STRATEGIES_LIB/DEALER_GEX_DRIFT/NET_DRIFT_STREAM.ts

import type { ParsedContractSeries } from '../../DATA_HUB';
import { marketParts } from '../../SHARED_LIB/SESSION';

/**
 * ============================================================================
 * NET DRIFT & PREMIUM MONEY FLOW STREAM
 * Single Responsibility: Real-time cumulative money flow tracking (Calls line
 * vs Puts line) strictly from real Option Chain premiums, volumes, and bid/ask
 * depth to measure whether Bulls or Bears are paying up (Zero Trade Boxes).
 * Benchmarked: EzOptions-Schwab Net Drift Engine.
 * 100% Real Exchange Data. Zero Dummy History. Zero UI. Zero External Links.
 * ============================================================================
 */

export interface NetDriftPoint {
  time: number;
  callMoneyFlow: number; // in Rupees Lakhs
  putMoneyFlow: number;  // in Rupees Lakhs
  netDrift: number;      // callMoneyFlow - putMoneyFlow
}

export interface NetDriftReport {
  symbol: string;
  dateKey: string;
  hasRealFlow: boolean;
  currentCallFlow: number;
  currentPutFlow: number;
  netDrift: number;
  driftBias:
    | 'CALLS_BUYING_UP'
    | 'PUTS_BUYING_UP'
    | 'FLAT_NO_CONVICTION'
    | 'UNAVAILABLE';
  seriesHistory: NetDriftPoint[];
}

const MAX_HISTORY_POINTS = 375; // 1-min points for 09:15–15:30 IST session

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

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
   * Calculates cumulative money flow for Calls and Puts across active strikes.
   */
  public calculateSnapshot(
    series: ParsedContractSeries,
    nowMs: number = Date.now()
  ): NetDriftReport {
    const symbol = series.symbol.toUpperCase().trim();
    this.resetSessionIfNewDay(symbol, nowMs);

    const todayKey =
      this.lastDateKeyBySymbol.get(symbol) ?? marketParts(nowMs).dateKey;
    const lot = series.lot || 1;

    let callFlowTotal = 0;
    let putFlowTotal = 0;
    let activeQuotesCount = 0;

    for (let i = 0; i < series.quotes.length; i++) {
      const q = series.quotes[i];
      if (!(q.volume > 0) || !(q.ltp > 0)) continue;

      activeQuotesCount += 1;

      const basePx =
        q.prevClose && q.prevClose > 0
          ? q.prevClose
          : q.avgPrice > 0
            ? q.avgPrice
            : q.ltp;
      const premDelta = q.ltp - basePx;

      // Bid-Ask Spread Weighting: Aggressive buyers hit Ask (+), sellers hit Bid (-)
      let aggressorWeight = 1.0;
      if (q.ask > 0 && q.bid > 0 && q.ask > q.bid) {
        const mid = (q.ask + q.bid) / 2;
        aggressorWeight = q.ltp >= mid ? 1.25 : 0.75;
      }

      const rupeesFlow = premDelta * q.volume * lot * aggressorWeight;

      if (q.side === 'CE') {
        callFlowTotal += rupeesFlow;
      } else {
        putFlowTotal += rupeesFlow;
      }
    }

    const existingHistory = this.historyBySymbol.get(symbol) ?? [];

    // Zero Fake Data: do not append dummy zero points when Option Chain has no active volume
    if (activeQuotesCount === 0) {
      return {
        symbol,
        dateKey: todayKey,
        hasRealFlow: false,
        currentCallFlow: 0,
        currentPutFlow: 0,
        netDrift: 0,
        driftBias: 'UNAVAILABLE',
        seriesHistory: [...existingHistory],
      };
    }

    const currentCallFlow = round2(callFlowTotal / 100_000);
    const currentPutFlow = round2(putFlowTotal / 100_000);
    const netDrift = round2(currentCallFlow - currentPutFlow);

    let driftBias: NetDriftReport['driftBias'] = 'FLAT_NO_CONVICTION';
    const threshold = 1.5; // Lakhs

    if (currentCallFlow - currentPutFlow >= threshold) {
      driftBias = 'CALLS_BUYING_UP';
    } else if (currentPutFlow - currentCallFlow >= threshold) {
      driftBias = 'PUTS_BUYING_UP';
    }

    const sec = Math.floor(nowMs / 1000);
    const minuteBucket = Math.floor(sec / 60) * 60;

    const history = [...existingHistory];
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
      hasRealFlow: true,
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