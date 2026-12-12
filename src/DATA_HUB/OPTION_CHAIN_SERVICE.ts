// src/DATA_HUB/OPTION_CHAIN_SERVICE.ts

import {
  API_ENDPOINTS,
  API_TIMEOUTS,
  buildApiUrl,
  isTabVisible,
} from './API_CONFIG';
import { sharedFetchJson } from './REQUEST_CACHE';
import type { OptionLegSnapshot } from './MARKET_TYPES';
import { isIndexSymbol, resolveIndexSymbol } from './MASTER_INDICES';
import { optionsAtmApi, type AtmOptionRecord } from './OPTIONS_ATM_API';
import type {
  ContractSide,
  OptionChainDiagnostics,
  OptionChainWalls,
  ParsedContractQuote,
  ParsedContractSeries,
  ParsedMarketFile,
  RawMarketFilePayload,
} from './OPTION_CHAIN_TYPES';
import { computeSpreadPct, parseMarketFile } from './OPTION_CHAIN_PARSER';
import {
  buildStrikeMatrix,
  findLiquidAtmStrike,
  findLiquidStepItmStrike,
  findNearestAtmStrike,
  getStrikePair,
} from './STRIKE_MATRIX_INDEXER';

export type { OptionChainDiagnostics };

/**
 * ============================================================================
 * OPTION CHAIN CENTRAL SERVICE & LEG SELECTOR
 * Single Responsibility: Central Option Chain Cache, Adaptive Poller,
 * O(1) OI Walls Cache, Structural Sharing (Zero-Lag), and Verified Leg Selector.
 * 100% Spot & Real Option Chain Only. Zero Fake Data, Zero Guessed Deltas.
 * ============================================================================
 */

interface MemoizedSeriesWalls {
  anchorAtmStrike: number;
  maxPainStrike: number | null;
  pcr: number | null;
  walls: OptionChainWalls;
}

const CHAIN_CACHE_TTL_LIVE_MS = 35_000;
const CHAIN_CACHE_TTL_IDLE_MS = 120_000;
const ERROR_RETRY_COOLDOWN_MS = 12_000;
const IST_OFFSET_MS = 330 * 60_000;

function isMarketSessionActive(nowMs = Date.now()): boolean {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  const day = ist.getUTCDay();
  if (day === 0 || day === 6) return false;
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return mins >= 9 * 60 + 15 && mins <= 15 * 60 + 40;
}

/**
 * Structural Sharing: Reuses identical object memory references across updates
 * to completely eliminate wasted React re-renders for unchanged option strikes.
 */
function shareQuote(prev: ParsedContractQuote, next: ParsedContractQuote): ParsedContractQuote {
  if (
    prev.ltp === next.ltp &&
    prev.oi === next.oi &&
    prev.volume === next.volume &&
    prev.bid === next.bid &&
    prev.ask === next.ask &&
    prev.iv === next.iv &&
    prev.delta === next.delta
  ) {
    return prev; // Identical memory reference
  }
  return next;
}

function shareSeries(prev: ParsedContractSeries | undefined, next: ParsedContractSeries): ParsedContractSeries {
  if (!prev) return next;

  let hasChanges = false;
  const prevMap = new Map<string, ParsedContractQuote>();
  for (let i = 0; i < prev.quotes.length; i++) {
    const q = prev.quotes[i];
    prevMap.set(`${q.strike}-${q.side}`, q);
  }

  const sharedQuotes: ParsedContractQuote[] = new Array(next.quotes.length);
  for (let i = 0; i < next.quotes.length; i++) {
    const nq = next.quotes[i];
    const pq = prevMap.get(`${nq.strike}-${nq.side}`);
    if (pq) {
      const sq = shareQuote(pq, nq);
      sharedQuotes[i] = sq;
      if (sq !== pq) hasChanges = true;
    } else {
      sharedQuotes[i] = nq;
      hasChanges = true;
    }
  }

  if (
    !hasChanges &&
    prev.quotes.length === next.quotes.length &&
    prev.spot === next.spot &&
    prev.atm === next.atm
  ) {
    return prev; // Entire series object reference is retained (0 UI lag)
  }

  next.quotes = sharedQuotes;
  return next;
}

class OptionChainService {
  private cachedMarket: ParsedMarketFile | null = null;
  private cachedAt = 0;
  private lastAttemptAt = 0;
  private lastError: string | null = null;
  private inFlightPromise: Promise<ParsedMarketFile | null> | null = null;

  private nearSeriesIndex = new Map<string, ParsedContractSeries>();
  private wallsCache = new WeakMap<ParsedContractSeries, MemoizedSeriesWalls>();

  private listeners = new Set<() => void>();
  private pollerTimer: ReturnType<typeof setTimeout> | null = null;
  private isPollingActive = false;
  private visibilityAttached = false;

  constructor() {
    this.attachVisibilityListener();
  }

  public subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private notify(): void {
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // isolate subscriber failures
      }
    });
  }

  public getCachedMarket(): ParsedMarketFile | null {
    return this.cachedMarket;
  }

  public getDiagnostics(): OptionChainDiagnostics {
    return {
      isPolling: this.isPollingActive,
      loaded: this.cachedMarket !== null,
      marketDate: this.cachedMarket?.date ?? null,
      seriesCount: this.cachedMarket?.series.length ?? 0,
      lastUpdatedAt: this.cachedAt,
      lastFetchedAt: this.cachedAt,
      lastError: this.lastError,
    };
  }

  /**
   * O(1) lookup for the active near-expiry Option Chain series of a symbol.
   */
  public getNearSeries(symbol: string): ParsedContractSeries | null {
    if (!symbol) return null;
    const raw = symbol.toUpperCase().trim();
    const canonical = resolveIndexSymbol(raw) ?? raw;
    return this.nearSeriesIndex.get(canonical) ?? null;
  }

  private rebuildNearSeriesIndex(market: ParsedMarketFile): void {
    const nextIndex = new Map<string, ParsedContractSeries>();
    for (let i = 0; i < market.series.length; i++) {
      const s = market.series[i];
      if (!s.isLive) continue;
      const existing = nextIndex.get(s.symbol);
      if (!existing || s.expiry < existing.expiry) {
        nextIndex.set(s.symbol, s);
      }
    }
    this.nearSeriesIndex = nextIndex;
  }

  /**
   * Fetches and caches /api/market with single-flight JSON deduplication
   * and deep Structural Sharing to completely eliminate UI lag.
   */
  public async refreshMarket(force = false): Promise<ParsedMarketFile | null> {
    const now = Date.now();
    const inSession = isMarketSessionActive(now);
    const ttl = inSession ? CHAIN_CACHE_TTL_LIVE_MS : CHAIN_CACHE_TTL_IDLE_MS;

    if (!force && this.cachedMarket && now - this.cachedAt < ttl) {
      return this.cachedMarket;
    }
    if (
      !force &&
      !this.cachedMarket &&
      now - this.lastAttemptAt < ERROR_RETRY_COOLDOWN_MS
    ) {
      return null;
    }
    if (this.inFlightPromise) {
      return this.inFlightPromise;
    }

    this.lastAttemptAt = now;
    const url = buildApiUrl(API_ENDPOINTS.MARKET);

    this.inFlightPromise = (async () => {
      try {
        const res = await sharedFetchJson<RawMarketFilePayload>(
          url,
          { cache: 'no-store' },
          {
            ttlMs: force ? 0 : 15_000,
            timeoutMs: API_TIMEOUTS.MARKET,
            bypassCache: force,
          }
        );

        if (!res.ok || !res.data) {
          this.lastError =
            res.error || `HTTP ${res.status} fetching /api/market`;
          return this.cachedMarket;
        }

        const parsed = parseMarketFile(res.data);
        if (!parsed) {
          this.lastError = 'Invalid /api/market schema-1 payload';
          return this.cachedMarket;
        }

        // Apply Structural Sharing & Rebuild Matrices
        for (let i = 0; i < parsed.series.length; i++) {
          let s = parsed.series[i];
          const prevSeries = this.nearSeriesIndex.get(s.symbol);
          
          // Structural share prevents React lag on unchanged options
          s = shareSeries(prevSeries, s);
          parsed.series[i] = s;

          const matrixResult = buildStrikeMatrix(
            s.quotes,
            s.idleQuotes,
            s.listedStrikes ?? []
          );
          s.strikeMap = matrixResult.matrix;
          s.strikes = matrixResult.strikes;
        }

        this.cachedMarket = parsed;
        this.cachedAt = Date.now();
        this.lastError = null;
        this.rebuildNearSeriesIndex(parsed);
        this.notify();

        return this.cachedMarket;
      } catch (err: unknown) {
        this.lastError =
          err instanceof Error
            ? err.message
            : 'Network error fetching option chain';
        return this.cachedMarket;
      } finally {
        this.inFlightPromise = null;
      }
    })();

    return this.inFlightPromise;
  }

  /**
   * Computes Open Interest Walls (Call Wall, Put Wall, Max Pain & PCR)
   * and memoizes per series instance via WeakMap for O(1) render reads.
   * Max Pain & PCR are computed at most ONCE per series (never re-run on live spot ticks).
   */
  public findOiWalls(
    series: ParsedContractSeries,
    spot: number
  ): OptionChainWalls {
    const effectiveSpot = spot > 0 ? spot : series.spot;
    const anchorAtm = findNearestAtmStrike(series.strikes, effectiveSpot);
    const cached = this.wallsCache.get(series);

    if (cached && cached.anchorAtmStrike === anchorAtm) {
      return cached.walls;
    }

    const allQuotes = series.quotes;
    let putOiSum = 0;
    let callOiSum = 0;
    let maxPutOi = -1;
    let maxCallOi = -1;
    let putWallStrike: number | null = null;
    let callWallStrike: number | null = null;

    for (let i = 0; i < allQuotes.length; i++) {
      const q = allQuotes[i];
      if (q.oi <= 0) continue;

      if (q.side === 'PE') {
        putOiSum += q.oi;
        if (q.strike <= effectiveSpot && q.oi > maxPutOi) {
          maxPutOi = q.oi;
          putWallStrike = q.strike;
        }
      } else {
        callOiSum += q.oi;
        if (q.strike >= effectiveSpot && q.oi > maxCallOi) {
          maxCallOi = q.oi;
          callWallStrike = q.strike;
        }
      }
    }

    let maxPainStrike: number | null = cached ? cached.maxPainStrike : null;
    let pcr: number | null = cached
      ? cached.pcr
      : callOiSum > 0
        ? Number((putOiSum / callOiSum).toFixed(2))
        : null;

    if (!cached) {
      let minTotalPain = Infinity;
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
    }

    const result: OptionChainWalls = {
      putWallStrike,
      callWallStrike,
      maxPainStrike,
      pcr,
    };

    this.wallsCache.set(series, {
      anchorAtmStrike: anchorAtm,
      maxPainStrike,
      pcr,
      walls: result,
    });

    return result;
  }

  /**
   * Synchronous O(1) Option Leg Snapshot Selector:
   * - Indices: 1-Step ITM (CE = highest liquid strike < spot, PE = lowest liquid strike > spot)
   * - Stocks: Exact ATM (nearest liquid listed strike)
   * - Synchronizes live LTP/Bid/Ask/OI from fast OPTIONS_ATM_API when strike matches.
   * - Zero fake prices or guessed deltas: returns null delta & 'unavailable' when missing.
   */
  public getOptionLegSnapshot(
    symbol: string,
    spotLtp: number,
    side: ContractSide,
    preferredStrike?: number
  ): OptionLegSnapshot {
    const rawSym = symbol.toUpperCase().trim();
    const sym = resolveIndexSymbol(rawSym) ?? rawSym;
    const isIndex = isIndexSymbol(sym);
    const selectionMode: 'ITM1' | 'ATM' = isIndex ? 'ITM1' : 'ATM';
    const maxAllowedSpread = isIndex ? 3.5 : 4.5;

    const liveAtm: AtmOptionRecord | null = optionsAtmApi.getAtmQuote(sym);
    const series = this.getNearSeries(sym);
    const effectiveSpot = spotLtp > 0 ? spotLtp : series?.spot ?? 0;

    let targetStrike =
      preferredStrike && preferredStrike > 0 ? preferredStrike : 0;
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
          targetStrike =
            findLiquidStepItmStrike(
              series.strikeMap,
              series.strikes,
              effectiveSpot,
              side,
              1
            ) ?? 0;
        }
        if (!targetStrike) {
          targetStrike = findLiquidAtmStrike(
            series.strikeMap,
            series.strikes,
            effectiveSpot,
            side
          );
        }
      }

      if (targetStrike > 0) {
        const pair = getStrikePair(series.strikeMap, targetStrike);
        chainQuote = side === 'CE' ? pair?.ce ?? null : pair?.pe ?? null;
      }
    }

    let liveStrike = 0;
    let liveLtp = 0;
    let liveBid = 0;
    let liveAsk = 0;
    let liveOi = 0;

    if (liveAtm) {
      if (isIndex) {
        const itmS =
          side === 'CE' ? liveAtm.itmCeStrike ?? 0 : liveAtm.itmPeStrike ?? 0;
        const itmL =
          side === 'CE' ? liveAtm.itmCeLtp ?? 0 : liveAtm.itmPeLtp ?? 0;
        if (itmS > 0 && itmL > 0) {
          liveStrike = itmS;
          liveLtp = itmL;
          liveBid =
            side === 'CE' ? liveAtm.itmCeBid ?? 0 : liveAtm.itmPeBid ?? 0;
          liveAsk =
            side === 'CE' ? liveAtm.itmCeAsk ?? 0 : liveAtm.itmPeAsk ?? 0;
          liveOi =
            side === 'CE' ? liveAtm.itmCeOi ?? 0 : liveAtm.itmPeOi ?? 0;
        }
      } else {
        const atmL = side === 'CE' ? liveAtm.ceLtp : liveAtm.peLtp;
        if (liveAtm.strike > 0 && atmL > 0) {
          liveStrike = liveAtm.strike;
          liveLtp = atmL;
          liveBid = side === 'CE' ? liveAtm.ceBid ?? 0 : liveAtm.peBid ?? 0;
          liveAsk = side === 'CE' ? liveAtm.ceAsk ?? 0 : liveAtm.peAsk ?? 0;
          liveOi = side === 'CE' ? liveAtm.ceOi ?? 0 : liveAtm.peOi ?? 0;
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
      sameStrikeLive && liveBid > 0 ? liveBid : chainQuote?.bid ?? 0;

    const ask =
      sameStrikeLive && liveAsk > 0 ? liveAsk : chainQuote?.ask ?? 0;

    const spreadPct = computeSpreadPct(bid, ask);
    const delta = chainQuote?.delta ?? null;
    const iv = chainQuote?.iv ?? null;
    const oi =
      sameStrikeLive && liveOi > 0 ? liveOi : chainQuote?.oi ?? 0;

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

  public startPolling(): void {
    if (this.isPollingActive) return;
    this.isPollingActive = true;
    void this.scheduleNextPoll(0);
  }

  public stopPolling(): void {
    this.isPollingActive = false;
    if (this.pollerTimer !== null) {
      clearTimeout(this.pollerTimer);
      this.pollerTimer = null;
    }
  }

  private async scheduleNextPoll(delayMs?: number): Promise<void> {
    if (!this.isPollingActive) return;

    if (this.pollerTimer !== null) {
      clearTimeout(this.pollerTimer);
      this.pollerTimer = null;
    }

    const interval =
      delayMs !== undefined
        ? delayMs
        : !isTabVisible()
          ? CHAIN_CACHE_TTL_IDLE_MS
          : isMarketSessionActive()
            ? CHAIN_CACHE_TTL_LIVE_MS
            : CHAIN_CACHE_TTL_IDLE_MS;

    this.pollerTimer = setTimeout(async () => {
      if (!this.isPollingActive) return;
      if (isTabVisible()) {
        await this.refreshMarket(false);
      }
      void this.scheduleNextPoll();
    }, interval);
  }

  private attachVisibilityListener(): void {
    if (typeof document === 'undefined' || this.visibilityAttached) return;
    this.visibilityAttached = true;

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.isPollingActive) {
        const age = Date.now() - this.cachedAt;
        if (age >= CHAIN_CACHE_TTL_LIVE_MS) {
          void this.scheduleNextPoll(0);
        }
      }
    });
  }

  public destroy(): void {
    this.stopPolling();
    this.listeners.clear();
  }
}

export const optionChainService = new OptionChainService();