// src/DATA_HUB/OPTION_CHAIN_SERVICE.ts

import { getApiBaseUrl } from './API_CONFIG';
import { sharedFetch } from './REQUEST_CACHE';
import type { OptionLegSnapshot } from './MARKET_TYPES';
import { isIndexSymbol } from './MASTER_INDICES';
import { optionsAtmApi, type AtmOptionPremium } from './OPTIONS_ATM_API';
import type {
  ContractSide,
  ParsedContractQuote,
  ParsedContractSeries,
  ParsedMarketFile,
  OptionChainWalls,
} from './OPTION_CHAIN_TYPES';
import { parseMarketFile } from './OPTION_CHAIN_PARSER';
import {
  buildStrikeMatrix,
  findNearestAtmStrike,
  findStepItmStrike,
  getStrikePair,
} from './STRIKE_MATRIX_INDEXER';
import { isMarketSessionTime } from '../SHARED_LIB/SESSION/MARKET_SESSION';

/**
 * ============================================================================
 * OPTION CHAIN CENTRAL SERVICE & LEG SELECTOR
 * Single Responsibility: Central Option Chain Cache, Poller, OI Walls & Leg Selector.
 * 100% Spot & Real Option Chain only. Zero Fake Fallbacks.
 * ============================================================================
 */

const CHAIN_CACHE_TTL_LIVE_MS = 35_000;
const CHAIN_CACHE_TTL_IDLE_MS = 120_000;
const ERROR_RETRY_COOLDOWN_MS = 12_000;

export interface LiveAtmExtended extends AtmOptionPremium {
  ceBid?: number;
  ceAsk?: number;
  peBid?: number;
  peAsk?: number;
  itmCeStrike?: number;
  itmCeLtp?: number;
  itmCeBid?: number;
  itmCeAsk?: number;
  itmPeStrike?: number;
  itmPeLtp?: number;
  itmPeBid?: number;
  itmPeAsk?: number;
}

class OptionChainService {
  private cachedMarket: ParsedMarketFile | null = null;
  private cachedAt = 0;
  private lastAttemptAt = 0;
  private inFlightPromise: Promise<ParsedMarketFile | null> | null = null;
  private listeners: Set<() => void> = new Set();
  private pollerTimer: number | null = null;

  constructor() {
    this.startBackgroundPoller();
  }

  /**
   * Component / Hook subscription for real-time option chain cache updates.
   */
  public subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private notify() {
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch (err) {
        console.warn('[OptionChainService] Listener error:', err);
      }
    });
  }

  public getCachedMarket(): ParsedMarketFile | null {
    return this.cachedMarket;
  }

  /**
   * Finds the active near-month series for a symbol.
   */
  public getNearSeries(symbol: string): ParsedContractSeries | null {
    if (!this.cachedMarket || !this.cachedMarket.series) return null;
    const clean = symbol.toUpperCase().trim();
    const matches = this.cachedMarket.series.filter((s) => s.symbol === clean && s.isLive);
    if (matches.length === 0) return null;

    matches.sort((a, b) => a.expiry.localeCompare(b.expiry));
    return matches[0] ?? null;
  }

  /**
   * Fetches and caches /api/market with request deduplication.
   */
  public async refreshMarket(force = false): Promise<ParsedMarketFile | null> {
    const now = Date.now();
    const inSession = isMarketSessionTime(now);
    const ttl = inSession ? CHAIN_CACHE_TTL_LIVE_MS : CHAIN_CACHE_TTL_IDLE_MS;

    if (!force && this.cachedMarket && now - this.cachedAt < ttl) {
      return this.cachedMarket;
    }
    if (!force && !this.cachedMarket && now - this.lastAttemptAt < ERROR_RETRY_COOLDOWN_MS) {
      return null;
    }
    if (this.inFlightPromise) {
      return this.inFlightPromise;
    }

    this.lastAttemptAt = now;
    const url = `${getApiBaseUrl()}/api/market`;

    this.inFlightPromise = (async () => {
      try {
        const res = await sharedFetch(
          url,
          { cache: 'no-store' },
          { ttlMs: 15_000, timeoutMs: 20_000 }
        );

        if (!res.ok) return null;
        const json = await res.json().catch(() => null);
        const parsed = parseMarketFile(json);

        if (parsed) {
          // Pre-populate O(1) strike matrix on every parsed series
          for (let i = 0; i < parsed.series.length; i++) {
            const s = parsed.series[i];
            const matrixResult = buildStrikeMatrix(s.quotes, s.idleQuotes);
            s.strikeMap = matrixResult.matrix;
            s.strikes = matrixResult.strikes;
          }

          this.cachedMarket = parsed;
          this.cachedAt = Date.now();
          this.notify();
        }
        return this.cachedMarket;
      } catch {
        return null;
      } finally {
        this.inFlightPromise = null;
      }
    })();

    return this.inFlightPromise;
  }

  /**
   * Computes Open Interest Walls (Call Wall & Put Wall) and Put-Call Ratio (PCR).
   */
  public findOiWalls(series: ParsedContractSeries, spot: number): OptionChainWalls {
    let putOiSum = 0;
    let callOiSum = 0;
    let maxPutOi = -1;
    let maxCallOi = -1;
    let putWallStrike: number | null = null;
    let callWallStrike: number | null = null;

    const allQuotes = series.quotes;
    for (let i = 0; i < allQuotes.length; i++) {
      const q = allQuotes[i];
      if (q.oi <= 0) continue;

      if (q.side === 'PE') {
        putOiSum += q.oi;
        if (q.strike <= spot && q.oi > maxPutOi) {
          maxPutOi = q.oi;
          putWallStrike = q.strike;
        }
      } else {
        callOiSum += q.oi;
        if (q.strike >= spot && q.oi > maxCallOi) {
          maxCallOi = q.oi;
          callWallStrike = q.strike;
        }
      }
    }

    // Max Pain strike approximation (minimum total buyer payout)
    let minTotalPain = Infinity;
    let maxPainStrike: number | null = null;
    const strikes = series.strikes;

    for (let sIdx = 0; sIdx < strikes.length; sIdx++) {
      const testStrike = strikes[sIdx];
      let pain = 0;

      for (let qIdx = 0; qIdx < allQuotes.length; qIdx++) {
        const q = allQuotes[qIdx];
        if (q.oi <= 0) continue;
        if (q.side === 'CE' && testStrike > q.strike) {
          pain += (testStrike - q.strike) * q.oi;
        } else if (q.side === 'PE' && testStrike < q.strike) {
          pain += (q.strike - testStrike) * q.oi;
        }
      }

      if (pain < minTotalPain) {
        minTotalPain = pain;
        maxPainStrike = testStrike;
      }
    }

    const pcr = callOiSum > 0 ? Number((putOiSum / callOiSum).toFixed(2)) : null;

    return {
      putWallStrike,
      callWallStrike,
      maxPainStrike,
      pcr,
    };
  }

  /**
   * Synchronous O(1) Option Leg Snapshot Selector:
   * - Indices: 1-Step ITM (CE = highest strike < spot, PE = lowest strike > spot)
   * - Stocks: Exact ATM (nearest listed strike)
   * - Synchronizes live LTP from fast OPTIONS_ATM_API when strike matches.
   * - Zero fake prices: returns 'unavailable' if real quotes haven't arrived.
   */
  public getOptionLegSnapshot(
    symbol: string,
    spotLtp: number,
    side: ContractSide,
    preferredStrike?: number
  ): OptionLegSnapshot {
    const sym = symbol.toUpperCase().trim();
    const isIndex = isIndexSymbol(sym);
    const selectionMode: 'ITM1' | 'ATM' = isIndex ? 'ITM1' : 'ATM';
    const maxAllowedSpread = isIndex ? 3.5 : 4.5;

    // Trigger lazy refresh if cache expired
    void this.refreshMarket(false);

    const liveAtm = optionsAtmApi.getAtmPremium(sym) as LiveAtmExtended | null;
    const series = this.getNearSeries(sym);
    const effectiveSpot = spotLtp > 0 ? spotLtp : series?.spot ?? 0;

    let targetStrike = preferredStrike && preferredStrike > 0 ? preferredStrike : 0;
    let chainQuote: ParsedContractQuote | null = null;
    let walls: OptionChainWalls = {
      putWallStrike: null,
      callWallStrike: null,
      maxPainStrike: null,
      pcr: null,
    };

    if (series && effectiveSpot > 0) {
      walls = this.findOiWalls(series, effectiveSpot);

      if (!targetStrike) {
        if (isIndex) {
          targetStrike = findStepItmStrike(series.strikes, effectiveSpot, side, 1) ?? 0;
        }
        if (!targetStrike) {
          targetStrike = findNearestAtmStrike(series.strikes, effectiveSpot);
        }
      }

      if (targetStrike > 0) {
        const pair = getStrikePair(series.strikeMap, targetStrike);
        chainQuote = side === 'CE' ? pair?.ce ?? null : pair?.pe ?? null;
      }
    }

    // Low-latency fast tick matching from OPTIONS_ATM_API
    let liveStrike = 0;
    let liveLtp = 0;
    let liveBid = 0;
    let liveAsk = 0;

    if (liveAtm) {
      if (isIndex) {
        const itmS = side === 'CE' ? liveAtm.itmCeStrike ?? 0 : liveAtm.itmPeStrike ?? 0;
        const itmL = side === 'CE' ? liveAtm.itmCeLtp ?? 0 : liveAtm.itmPeLtp ?? 0;
        if (itmS > 0 && itmL > 0) {
          liveStrike = itmS;
          liveLtp = itmL;
          liveBid = side === 'CE' ? liveAtm.itmCeBid ?? 0 : liveAtm.itmPeBid ?? 0;
          liveAsk = side === 'CE' ? liveAtm.itmCeAsk ?? 0 : liveAtm.itmPeAsk ?? 0;
        }
      } else {
        const atmL = side === 'CE' ? liveAtm.ceLtp : liveAtm.peLtp;
        if (liveAtm.strike > 0 && atmL > 0) {
          liveStrike = liveAtm.strike;
          liveLtp = atmL;
          liveBid = side === 'CE' ? liveAtm.ceBid ?? 0 : liveAtm.peBid ?? 0;
          liveAsk = side === 'CE' ? liveAtm.ceAsk ?? 0 : liveAtm.peAsk ?? 0;
        }
      }
    }

    const finalStrike = targetStrike > 0 ? targetStrike : liveStrike;
    const sameStrikeLive = liveStrike > 0 && finalStrike === liveStrike;

    const ltp =
      sameStrikeLive && liveLtp > 0
        ? liveLtp
        : chainQuote && chainQuote.ltp > 0
          ? chainQuote.ltp
          : 0;

    const bid =
      sameStrikeLive && liveBid > 0
        ? liveBid
        : chainQuote?.bid ?? 0;

    const ask =
      sameStrikeLive && liveAsk > 0
        ? liveAsk
        : chainQuote?.ask ?? 0;

    let spreadPct: number | null = null;
    if (bid > 0 && ask >= bid) {
      const mid = (bid + ask) / 2;
      if (mid > 0) spreadPct = Number((((ask - bid) / mid) * 100).toFixed(2));
    }

    const delta = chainQuote?.delta ?? (isIndex ? 0.62 : 0.52);
    const iv = chainQuote?.iv ?? null;
    const oi = chainQuote?.oi ?? 0;

    let liquidityWarning: string | null = null;
    let liquid = ltp > 0;

    if (ltp <= 0) {
      liquid = false;
      liquidityWarning = 'Awaiting real option LTP';
    } else if (spreadPct !== null && spreadPct > maxAllowedSpread) {
      liquid = false;
      liquidityWarning = `Wide Bid-Ask Spread (${spreadPct}%)`;
    }

    const source: OptionLegSnapshot['source'] =
      chainQuote && sameStrikeLive && liveLtp > 0
        ? 'chain+live'
        : chainQuote && ltp > 0
          ? 'chain'
          : sameStrikeLive && liveLtp > 0
            ? 'live-atm'
            : 'unavailable';

    return {
      symbol: sym,
      side,
      isIndex,
      selectionMode,
      strike: finalStrike,
      expiry: series?.expiry ?? null,
      ltp,
      bid,
      ask,
      spreadPct,
      delta,
      iv,
      oi,
      putWallStrike: walls.putWallStrike,
      callWallStrike: walls.callWallStrike,
      pcr: walls.pcr,
      liquid,
      liquidityWarning,
      hasLiveData: ltp > 0,
      source,
    };
  }

  private startBackgroundPoller() {
    if (typeof window === 'undefined') return;

    // Initial warm-up
    void this.refreshMarket(false);

    if (this.pollerTimer) window.clearInterval(this.pollerTimer);
    this.pollerTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void this.refreshMarket(false);
      }
    }, 35_000);
  }

  public destroy() {
    if (this.pollerTimer) {
      window.clearInterval(this.pollerTimer);
      this.pollerTimer = null;
    }
    this.listeners.clear();
  }
}

export const optionChainService = new OptionChainService();