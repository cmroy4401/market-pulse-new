// src/STRATEGIES_LIB/DEALER_GEX_DRIFT/NET_DRIFT_STREAM.ts

import type { ParsedContractSeries } from '../../DATA_HUB';
import { marketParts } from '../../SHARED_LIB/SESSION';

/**
 * ============================================================================
 * NET DRIFT & PREMIUM MONEY FLOW STREAM
 * Single Responsibility: Tracks cumulative Call vs Put premium money flow
 * strictly from real option chain volumes and prices.
 *
 * Logic Upgrade: Robust session reset and flow accumulation.
 * Safety: Returns empty history if no active quotes. No dummy points.
 *
 * Pure Math. Zero UI. Zero Fake Data.
 * ============================================================================
 */

export interface NetDriftPoint {
  time: number;
  callMoneyFlow: number; // Lakhs
  putMoneyFlow: number;  // Lakhs
  netDrift: number;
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

class NetDriftStreamTracker {
  private history = new Map<string, NetDriftPoint[]>();
  private lastDate = new Map<string, string>();

  public calculateSnapshot(
    series: ParsedContractSeries,
    nowMs = Date.now()
  ): NetDriftReport {
    const sym = series.symbol.toUpperCase();
    const today = marketParts(nowMs).dateKey;

    // Session Reset
    if (this.lastDate.get(sym) !== today) {
      this.lastDate.set(sym, today);
      this.history.set(sym, []);
    }

    // A missing/invalid lot size must not be replaced with an invented lot.
    const lot = Number.isSafeInteger(series.lot) && series.lot > 0
      ? series.lot
      : null;

    let cFlow = 0;
    let pFlow = 0;
    let active = 0;

    for (const q of series.quotes) {
      // All inputs must be present and valid. A missing previous close is
      // not replaced with LTP, which would create a false zero price change.
      if (
        lot === null ||
        q.volume === null || !Number.isFinite(q.volume) || q.volume <= 0 ||
        q.ltp === null || !Number.isFinite(q.ltp) || q.ltp <= 0 ||
        q.prevClose === null || !Number.isFinite(q.prevClose) || q.prevClose <= 0
      ) continue;

      active++;

      const base = q.prevClose;
      const delta = q.ltp - base;
      const rupees = delta * q.volume * lot;

      if (q.side === 'CE') cFlow += rupees;
      else pFlow += rupees;
    }

    const hist = this.history.get(sym) || [];

    if (active === 0) {
      return {
        symbol: sym,
        dateKey: today,
        hasRealFlow: false,
        currentCallFlow: 0,
        currentPutFlow: 0,
        netDrift: 0,
        driftBias: 'UNAVAILABLE',
        seriesHistory: [...hist]
      };
    }

    const cL = round2(cFlow / 100000);
    const pL = round2(pFlow / 100000);
    const net = round2(cL - pL);

    // Bucket to minute
    const bucket = Math.floor(nowMs / 60000) * 60;
    const pt: NetDriftPoint = {
      time: bucket,
      callMoneyFlow: cL,
      putMoneyFlow: pL,
      netDrift: net
    };

    const last = hist[hist.length - 1];

    if (last && last.time === bucket) {
      hist[hist.length - 1] = pt;
    } else {
      hist.push(pt);
      if (hist.length > 375) hist.shift(); // Max 1 day of 1-min bars
    }

    this.history.set(sym, hist);

    // These labels describe this heuristic, not verified trade-side buying.
    let bias: NetDriftReport['driftBias'] = 'FLAT_NO_CONVICTION';
    if (net >= 1.5) bias = 'CALLS_BUYING_UP';
    else if (net <= -1.5) bias = 'PUTS_BUYING_UP';

    return {
      symbol: sym,
      dateKey: today,
      hasRealFlow: true,
      currentCallFlow: cL,
      currentPutFlow: pL,
      netDrift: net,
      driftBias: bias,
      seriesHistory: [...hist]
    };
  }
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export const netDriftStream = new NetDriftStreamTracker();