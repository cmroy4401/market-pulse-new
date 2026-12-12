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
import { resolveStockSymbol } from './MASTER_STOCKS';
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
 * O(1) OI Walls Cache, Expiry-Keyed Structural Sharing, and Verified Leg Selector.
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

function canonicalizeSymbol(raw: string): string {
  const clean = (raw || '').toUpperCase().trim();
  if (!clean) return '';
  return resolveIndexSymbol(clean) ?? resolveStockSymbol(clean) ?? clean;
}

/**
 * Structural Sharing for individual contract quotes:
 * Reuses identical memory references when price, OI, depth, and Greeks haven't changed.
 */
function shareQuote(
  prev: ParsedContractQuote,
  next: ParsedContractQuote
): ParsedContractQuote {
  if (
    prev.ltp === next.ltp &&
    prev.oi === next.oi &&
    prev.prevOi === next.prevOi &&
    prev.volume === next.volume &&
    prev.bid === next.bid &&
    prev.ask === next.ask &&
    prev.iv === next.iv &&
    prev.delta === next.delta
  ) {
    return prev;
  }
  return next;
}

function shareQuoteList(
  prevList: readonly ParsedContractQuote[],
  nextList: ParsedContractQuote[]
): { list: ParsedContractQuote[]; changed: boolean } {
  let changed = prevList.length !== nextList.length;

  const prevMap = new Map<string, ParsedContractQuote>();
  for (let i = 0; i < prevList.length; i++) {
    const q = prevList[i];
    prevMap.set(`${q.strike}-${q.side}`, q);
  }

  const shared: ParsedContractQuote[] = new Array(nextList.length);
  for (let i = 0; i < nextList.length; i++) {
    const nq = nextList[i];
    const pq = prevMap.get(`${nq.strike}-${nq.side}`);
    if (pq) {
      const sq = shareQuote(pq, nq);
      shared[i] = sq;
      if (sq !== pq) changed = true;
    } else {
      shared[i] = nq;
      changed = true;
    }
  }

  return { list: shared, changed };
}

/**
 * Expiry-safe Structural Sharing for a ParsedContractSeries.
 * Strictly requires identical symbol, expiry, live flag, and lot size before reusing `prev`.
 */
function shareSeries(
  prev: ParsedContractSeries | undefined,
  next: ParsedContractSeries
): ParsedContractSeries {
  if (
    !prev ||
    prev.symbol !== next.symbol ||
    prev.expiry !== next.expiry ||
    prev.isLive !== next.isLive ||
    prev.lot !== next.lot
  ) {
    return next;
  }

  const activeRes = shareQuoteList(prev.quotes, next.quotes);
  const idleRes = shareQuoteList(prev.idleQuotes, next.idleQuotes);

  if (
    !activeRes.changed &&
    !idleRes.changed &&
    prev.spot === next.spot &&
    prev.atm === next.atm
  ) {
    return prev;
  }

  next.quotes = activeRes.list;
  next.idleQuotes = idleRes.list;
  return next;
}

class OptionChainService {
  private cachedMarket: ParsedMarketFile | null = null;
  private cachedAt = 0;
  private lastAttemptAt = 0;
  private lastError: string | null = null;
  private inFlightPromise: Promise<ParsedMarketFile | null> | null = null;

  private nearSeriesIndex = new Map<string, ParsedContractSeries>();
  private seriesByExpiryIndex = new Map<string, ParsedContractSeries>();
  private wallsCache = new WeakMap<ParsedContractSeries, MemoizedSeriesWalls>();

  private listeners = new Set<() => void>();
  private pollerTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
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
   * Returns sorted active expiry dates (YYYY-MM-DD) available for a symbol.
   */
  public getExpiries(symbol: string): string[] {
    if (!symbol || !this.cachedMarket) return [];
    const canonical = canonicalizeSymbol(symbol);
    if (!canonical) return [];

    const ladder = this.cachedMarket.ladders?.[canonical];
    if (ladder && ladder.length > 0) {
      return [...ladder];
    }

    const expiries: string[] = [];
    for (let i = 0; i < this.cachedMarket.series.length; i++) {
      const s = this.cachedMarket.series[i];
      if (s.symbol === canonical && s.isLive && !expiries.includes(s.expiry)) {
        expiries.push(s.expiry);
      }
    }
    return expiries.sort();
  }

  /**
   * O(1) lookup for the active near-expiry Option Chain series of a symbol.
   */
  public getNearSeries(symbol: string): ParsedContractSeries | null {
    if (!symbol) return null;
    const canonical = canonicalizeSymbol(symbol);
    return canonical ? this.nearSeriesIndex.get(canonical) ?? null : null;
  }

  /**
   * O(1) lookup for a specific symbol + expiry Option Chain series.
   */
  public getSeriesByExpiry(
    symbol: string,
    expiry: string
  ): ParsedContractSeries | null {
    if (!symbol || !expiry) return null;
    const canonical = canonicalizeSymbol(symbol);
    return canonical
      ? this.seriesByExpiryIndex.get(`${canonical}|${expiry.trim()}`) ?? null
      : null;
  }

  private rebuildSeriesIndexes(market: ParsedMarketFile): void {
    const nextNear = new Map<string, ParsedContractSeries>();
    const nextByExpiry = new Map<string, ParsedContractSeries>();

    for (let i = 0; i < market.series.length; i++) {
      const s = market.series[i];
      nextByExpiry.set(`${s.symbol}|${s.expiry}`, s);

      if (!s.isLive) continue;
      const existing = nextNear.get(s.symbol);
      if (!existing || s.expiry < existing.expiry) {
        nextNear.set(s.symbol, s);
      }
    }

    this.nearSeriesIndex = nextNear;
    this.seriesByExpiryIndex = nextByExpiry;
  }

  /**
   * Fetches and caches /api/market with single-flight JSON deduplication
   * and expiry-keyed Structural Sharing.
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

        // Apply Expiry-Keyed Structural Sharing & Rebuild Matrices only when modified
        for (let i = 0; i < parsed.series.length; i++) {
          const incoming = parsed.series[i];
          const prevSeries = this.seriesByExpiryIndex.get(
            `${incoming.symbol}|${incoming.expiry}`
          );
          const shared = shareSeries(prevSeries, incoming);
          parsed.series[i] = shared;

          if (shared !== prevSeries) {
            const matrixResult = buildStrikeMatrix(
              shared.quotes,
              shared.idleQuotes,
              shared.listedStrikes ?? []
            );
            shared.strikeMap = matrixResult.matrix;
            shared.strikes = matrixResult.strikes;
          }
        }

        this.cachedMarket = parsed;
        this.cachedAt = Date.now();
        this.lastError = null;
        this.rebuildSeriesIndexes(parsed);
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
    const pcr: number | null = cached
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
   * - Exposes unsigned |delta| magnitude (0..1) for option buying risk scaling.
   * - Zero fake prices or guessed deltas: returns null delta & 'unavailable' when missing.
   */
  public getOptionLegSnapshot(
    symbol: string,
    spotLtp: number,
    side: ContractSide,
    preferredStrike?: number
  ): OptionLegSnapshot {
    const sym = canonicalizeSymbol(symbol);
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
    const rawDelta = chainQuote?.delta ?? null;
    const delta =
      rawDelta !== null && Number.isFinite(rawDelta)
        ? Number(Math.abs(rawDelta).toFixed(3))
        : null;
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
      globalThis.clearTimeout(this.pollerTimer);
      this.pollerTimer = null;
    }
  }

  private async scheduleNextPoll(delayMs?: number): Promise<void> {
    if (!this.isPollingActive) return;

    if (this.pollerTimer !== null) {
      globalThis.clearTimeout(this.pollerTimer);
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

    this.pollerTimer = globalThis.setTimeout(async () => {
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