// src/DATA_HUB/OPTION_CHAIN_SERVICE.ts

import {
  API_ENDPOINTS,
  API_TIMEOUTS,
  buildApiUrl,
  isBrowserOnline,
  isTabVisible,
} from './API_CONFIG';
import { sharedFetchJson } from './REQUEST_CACHE';
import type {
  AtmOptionRecord,
  OptionLegSnapshot,
  SessionActivePredicate,
} from './MARKET_TYPES';
import { isIndexSymbol, resolveIndexSymbol } from './MASTER_INDICES';
import { resolveStockSymbol } from './MASTER_STOCKS';
import { optionsAtmApi } from './OPTIONS_ATM_API';
import type {
  ContractSide,
  OptionChainDiagnostics,
  OptionChainServiceStatus,
  OptionChainWalls,
  ParsedContractQuote,
  ParsedContractSeries,
  ParsedMarketFile,
  RawMarketFilePayload,
} from './OPTION_CHAIN_TYPES';
import {
  computeSpreadPct,
  isLiveExpiry,
  parseMarketFile,
} from './OPTION_CHAIN_PARSER';
import {
  buildStrikeMatrix,
  computeOiWalls,
  findLiquidAtmStrike,
  findLiquidStepItmStrike,
  getStrikePair,
} from './STRIKE_MATRIX_INDEXER';

export type { OptionChainDiagnostics };

export interface OptionChainServiceDiagnostics extends OptionChainDiagnostics {
  readonly lastErrorStatus: number | null;
}

/**
 * ============================================================================
 * OPTION CHAIN CENTRAL SERVICE & MULTI-EXPIRY LEG SELECTOR
 * Single Responsibility: Central Option Chain Cache, 35s Adaptive Poller,
 * Monotonic Race-Guard, WeakMap OI Walls Cache with Expected Move & Straddle
 * Premium, Live-Expiry Rollover Filtering, Structural Sharing, Session-Aware
 * Depth Liquidity Guard, and Verified 1-ITM (Index) / ATM (Stock) Leg Selector.
 *
 * Benchmarked Patterns:
 *   1. QuantConnect Lean: Multi-expiry option chain snapshot, live-expiry
 *      rollover filtering, & liquid strike selection.
 *   2. Vercel SWR: Structural sharing on nested quote arrays.
 *   3. OpenBB: Session-aware bid-ask depth guard & straddle expected move.
 *
 * 100% Spot & Real Option Chain Only. Zero Fake Data, Zero Guessed Deltas.
 * ============================================================================
 */

interface MemoizedSeriesWalls {
  readonly maxPainStrike: number | null;
  readonly pcr: number | null;
  readonly straddlePremium: number | null;
  readonly expectedMovePts: number | null;
  lastSpot: number;
  walls: OptionChainWalls;
}

const CHAIN_CACHE_TTL_LIVE_MS = 35_000;
const CHAIN_CACHE_TTL_IDLE_MS = 120_000;
const ERROR_RETRY_COOLDOWN_MS = 12_000;
const MAX_RETRY_AFTER_POLL_MS = 60_000;
const IST_OFFSET_MS = 330 * 60_000;
const SESSION_OPEN_MIN = 9 * 60 + 15; // 09:15 IST
const SESSION_CLOSE_MIN = 15 * 60 + 40; // 15:40 IST (CAS close)

const NSE_HOLIDAY_INTS = new Set<number>([
  20250226, 20250314, 20250331, 20250410, 20250414, 20250418, 20250501,
  20250815, 20250827, 20251002, 20251021, 20251022, 20251105, 20251225,
  20260115, 20260126, 20260303, 20260326, 20260331, 20260403, 20260414,
  20260501, 20260528, 20260626, 20260914, 20261002, 20261020, 20261110,
  20261124, 20261225, 20270126, 20270308, 20270322, 20270414, 20270416,
  20270420, 20270815, 20270905, 20271002, 20271018, 20271029, 20271225,
]);

function defaultIsMarketSessionActive(nowMs = Date.now()): boolean {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  const day = ist.getUTCDay();
  if (day === 0 || day === 6) return false;

  const dateInt =
    ist.getUTCFullYear() * 10000 +
    (ist.getUTCMonth() + 1) * 100 +
    ist.getUTCDate();
  if (NSE_HOLIDAY_INTS.has(dateInt)) return false;

  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return mins >= SESSION_OPEN_MIN && mins <= SESSION_CLOSE_MIN;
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
  private lastErrorStatus: number | null = null;
  private lastRetryAfterMs: number | null = null;
  private inFlightPromise: Promise<ParsedMarketFile | null> | null = null;
  private fetchSeq = 0;
  private appliedSeq = 0;

  private nearSeriesIndex = new Map<string, ParsedContractSeries>();
  private seriesBySymbolAndExpiryIndex = new Map<string, ParsedContractSeries>();
  private expiriesBySymbol = new Map<string, string[]>();
  private wallsCache = new WeakMap<ParsedContractSeries, MemoizedSeriesWalls>();

  private sessionPredicate: SessionActivePredicate =
    defaultIsMarketSessionActive;

  private listeners = new Set<() => void>();
  private pollerTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  private isPollingActive = false;
  private visibilityHandler: (() => void) | null = null;
  private onlineHandler: (() => void) | null = null;

  constructor() {
    this.attachEnvironmentWatchdogs();
  }

  public setSessionActivePredicate(predicate: SessionActivePredicate): void {
    this.sessionPredicate = predicate;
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
        // Isolate subscriber failures
      }
    });
  }

  public getCachedMarket(): ParsedMarketFile | null {
    return this.cachedMarket;
  }

  public getDiagnostics(): OptionChainServiceDiagnostics {
    let status: OptionChainServiceStatus = 'idle';
    if (this.inFlightPromise && !this.cachedMarket) {
      status = 'loading';
    } else if (this.lastError && !this.cachedMarket) {
      status = 'error';
    } else if (this.cachedMarket) {
      const age = Date.now() - this.cachedAt;
      const staleThreshold = this.sessionPredicate(Date.now())
        ? CHAIN_CACHE_TTL_LIVE_MS * 3
        : CHAIN_CACHE_TTL_IDLE_MS * 3;
      status = age > staleThreshold ? 'stale' : 'ready';
    }

    return {
      isPolling: this.isPollingActive,
      loaded: this.cachedMarket !== null,
      status,
      marketDate: this.cachedMarket?.date ?? null,
      seriesCount: this.cachedMarket?.series.length ?? 0,
      lastUpdatedAt: this.cachedAt,
      lastFetchedAt: this.cachedAt,
      lastError: this.lastError,
      lastErrorStatus: this.lastErrorStatus,
    };
  }

  /**
   * Returns sorted active (non-settled) expiry dates (YYYY-MM-DD) for a symbol.
   * Dynamically filters against CAS settlement time so settled today expiries
   * never linger past 15:40 IST.
   */
  public getExpiries(symbol: string): string[] {
    if (!symbol || !this.cachedMarket) return [];
    const canonical = canonicalizeSymbol(symbol);
    if (!canonical) return [];

    const nowMs = Date.now();
    const marketDate = this.cachedMarket.date;

    let rawSorted = this.expiriesBySymbol.get(canonical);
    if (!rawSorted) {
      const ladder = this.cachedMarket.ladders?.[canonical];
      if (ladder && ladder.length > 0) {
        rawSorted = [...ladder].sort();
      } else {
        const expiries: string[] = [];
        for (let i = 0; i < this.cachedMarket.series.length; i++) {
          const s = this.cachedMarket.series[i];
          if (s.symbol === canonical && !expiries.includes(s.expiry)) {
            expiries.push(s.expiry);
          }
        }
        rawSorted = expiries.sort();
      }
      this.expiriesBySymbol.set(canonical, rawSorted);
    }

    return rawSorted.filter((exp) => isLiveExpiry(marketDate, exp, nowMs));
  }

  /**
   * O(1) lookup for the active near-expiry Option Chain series of a symbol,
   * automatically rolling over to the next live expiry once today's contract settles.
   */
  public getNearSeries(symbol: string): ParsedContractSeries | null {
    if (!symbol) return null;
    const canonical = canonicalizeSymbol(symbol);
    if (!canonical) return null;

    const candidate = this.nearSeriesIndex.get(canonical) ?? null;
    if (!candidate) return null;

    if (
      this.cachedMarket &&
      !isLiveExpiry(this.cachedMarket.date, candidate.expiry, Date.now())
    ) {
      const liveExpiries = this.getExpiries(canonical);
      for (let i = 0; i < liveExpiries.length; i++) {
        const nextSeries = this.seriesBySymbolAndExpiryIndex.get(
          `${canonical}|${liveExpiries[i]}`
        );
        if (nextSeries) return nextSeries;
      }
    }

    return candidate;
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
      ? this.seriesBySymbolAndExpiryIndex.get(
          `${canonical}|${expiry.trim()}`
        ) ?? null
      : null;
  }

  private rebuildSeriesIndexes(market: ParsedMarketFile): void {
    const nextNear = new Map<string, ParsedContractSeries>();
    const nextBySymbolAndExpiry = new Map<string, ParsedContractSeries>();

    for (let i = 0; i < market.series.length; i++) {
      const s = market.series[i];
      nextBySymbolAndExpiry.set(`${s.symbol}|${s.expiry}`, s);

      if (!s.isLive) continue;
      const existing = nextNear.get(s.symbol);
      if (!existing || s.expiry < existing.expiry) {
        nextNear.set(s.symbol, s);
      }
    }

    this.nearSeriesIndex = nextNear;
    this.seriesBySymbolAndExpiryIndex = nextBySymbolAndExpiry;
    this.expiriesBySymbol.clear();
  }

  /**
   * Fetches and caches /api/market with zero-copy JSON parsing, monotonic
   * race-condition guard, tagged cache coordination, and structural sharing.
   */
  public async refreshMarket(force = false): Promise<ParsedMarketFile | null> {
    if (!isBrowserOnline()) {
      this.lastError = 'Network offline';
      this.lastErrorStatus = 0;
      return this.cachedMarket;
    }

    const now = Date.now();
    const inSession = this.sessionPredicate(now);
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
    if (this.inFlightPromise && !force) {
      return this.inFlightPromise;
    }

    this.lastAttemptAt = now;
    const currentSeq = ++this.fetchSeq;
    const url = buildApiUrl(API_ENDPOINTS.MARKET);

    const run = (async (): Promise<ParsedMarketFile | null> => {
      try {
        const res = await sharedFetchJson<RawMarketFilePayload>(
          url,
          { cache: 'no-store' },
          {
            ttlMs: force ? 0 : 15_000,
            swrMs: 0,
            timeoutMs: API_TIMEOUTS.MARKET,
            bypassCache: force,
            clonePayload: false,
            tags: ['market', 'options', 'chain'],
          }
        );

        if (currentSeq < this.appliedSeq) {
          return this.cachedMarket;
        }

        if (!res.ok || !res.data) {
          this.lastErrorStatus = res.status;
          this.lastRetryAfterMs = res.retryAfterMs ?? null;
          this.lastError =
            res.error || `HTTP ${res.status} fetching /api/market`;
          return this.cachedMarket;
        }

        const parsed = parseMarketFile(res.data);
        if (!parsed) {
          this.lastErrorStatus = res.status;
          this.lastRetryAfterMs = null;
          this.lastError = 'Invalid /api/market schema-1 payload';
          return this.cachedMarket;
        }

        if (
          this.cachedMarket &&
          (parsed.date < this.cachedMarket.date ||
            (parsed.date === this.cachedMarket.date &&
              parsed.at < this.cachedMarket.at))
        ) {
          return this.cachedMarket;
        }

        this.appliedSeq = currentSeq;

        for (let i = 0; i < parsed.series.length; i++) {
          const incoming = parsed.series[i];
          const prevSeries = this.seriesBySymbolAndExpiryIndex.get(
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
        this.lastErrorStatus = null;
        this.lastRetryAfterMs = null;
        this.rebuildSeriesIndexes(parsed);
        this.notify();

        return this.cachedMarket;
      } catch (err: unknown) {
        if (currentSeq >= this.appliedSeq) {
          this.lastErrorStatus = 0;
          this.lastRetryAfterMs = null;
          this.lastError =
            err instanceof Error
              ? err.message
              : 'Network error fetching option chain';
        }
        return this.cachedMarket;
      } finally {
        if (this.inFlightPromise === run) {
          this.inFlightPromise = null;
        }
      }
    })();

    this.inFlightPromise = run;
    return run;
  }

  /**
   * Computes Open Interest Walls, Straddle Premium, and Expected Move via pure math
   * and memoizes per series instance via WeakMap.
   */
  public findOiWalls(
    series: ParsedContractSeries,
    spot: number
  ): OptionChainWalls & {
    straddlePremium: number | null;
    expectedMovePts: number | null;
  } {
    const effectiveSpot = spot > 0 ? spot : series.spot;
    const cached = this.wallsCache.get(series);

    if (cached && cached.lastSpot === effectiveSpot) {
      return {
        ...cached.walls,
        straddlePremium: cached.straddlePremium,
        expectedMovePts: cached.expectedMovePts,
      };
    }

    const walls = computeOiWalls(series.quotes, series.strikes, effectiveSpot, {
      maxPainStrike: cached?.maxPainStrike,
      pcr: cached?.pcr,
    });

    const atmStrike =
      series.atm && series.atm > 0
        ? series.atm
        : findLiquidAtmStrike(series.strikeMap, series.strikes, effectiveSpot);

    let straddlePremium: number | null = null;
    let expectedMovePts: number | null = null;

    if (atmStrike > 0) {
      const pair = getStrikePair(series.strikeMap, atmStrike);
      if (pair && pair.ce && pair.pe && pair.ce.ltp > 0 && pair.pe.ltp > 0) {
        straddlePremium = Number((pair.ce.ltp + pair.pe.ltp).toFixed(2));
        expectedMovePts = Number((straddlePremium * 0.85).toFixed(2));
      }
    }

    this.wallsCache.set(series, {
      maxPainStrike: walls.maxPainStrike,
      pcr: walls.pcr,
      straddlePremium,
      expectedMovePts,
      lastSpot: effectiveSpot,
      walls,
    });

    return {
      ...walls,
      straddlePremium,
      expectedMovePts,
    };
  }

  /**
   * Multi-Expiry Option Leg Snapshot Selector:
   * - Indices: 1-Step ITM (CE = highest liquid strike < spot, PE = lowest liquid strike > spot)
   * - Stocks: Exact ATM (nearest liquid listed strike)
   * - Session-Aware Zero-Depth Guard: flags `Zero Bid/Ask Depth` during live session,
   *   and preserves post-market contracts with valid LTP + OI during off-hours.
   * - Zero fake prices or guessed deltas: returns null delta & 'unavailable' when missing.
   */
  public getOptionLegSnapshot(
    symbol: string,
    spotLtp: number,
    side: ContractSide,
    preferredStrike?: number,
    targetExpiry?: string
  ): OptionLegSnapshot {
    const sym = canonicalizeSymbol(symbol);
    const isIndex = isIndexSymbol(sym);
    const selectionMode: 'ITM1' | 'ATM' = isIndex ? 'ITM1' : 'ATM';
    const maxAllowedSpread = isIndex ? 3.5 : 4.5;

    const liveAtm: AtmOptionRecord | null = optionsAtmApi.getAtmQuote(sym);

    const series = targetExpiry
      ? this.getSeriesByExpiry(sym, targetExpiry) ?? this.getNearSeries(sym)
      : this.getNearSeries(sym);

    const effectiveSpot = spotLtp > 0 ? spotLtp : series?.spot ?? 0;

    let targetStrike =
      preferredStrike && preferredStrike > 0 ? preferredStrike : 0;
    let chainQuote: ParsedContractQuote | null = null;
    let walls = {
      putWallStrike: null as number | null,
      callWallStrike: null as number | null,
      maxPainStrike: null as number | null,
      pcr: null as number | null,
      straddlePremium: null as number | null,
      expectedMovePts: null as number | null,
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

    const isNearExpiry =
      !targetExpiry ||
      (series && series.expiry === this.getNearSeries(sym)?.expiry);

    if (liveAtm && isNearExpiry) {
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
    const oi = sameStrikeLive && liveOi > 0 ? liveOi : chainQuote?.oi ?? 0;
    const prevOi = chainQuote?.prevOi ?? null;
    const oiChangePct =
      prevOi !== null && prevOi > 0 && oi > 0
        ? Number((((oi - prevOi) / prevOi) * 100).toFixed(2))
        : chainQuote?.oiChangePct ?? null;
    const volume = chainQuote?.volume ?? 0;

    const updatedAt =
      sameStrikeLive && liveAtm?.updatedAt
        ? liveAtm.updatedAt
        : chainQuote?.lastTradeAt ?? series?.at ?? null;

    const inSession = this.sessionPredicate(Date.now());
    let liquidityWarning: string | null = null;
    let liquid = ltp > 0;

    if (ltp <= 0) {
      liquid = false;
      liquidityWarning = 'Awaiting real option LTP';
    } else if (inSession && bid === 0 && ask === 0) {
      liquid = false;
      liquidityWarning = 'Zero Bid/Ask Depth';
    } else if (!inSession && bid === 0 && ask === 0 && oi <= 0) {
      liquid = false;
      liquidityWarning = 'No Open Interest / Depth';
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
      ...(chainQuote?.gamma !== undefined ? { gamma: chainQuote.gamma } : {}),
      ...(chainQuote?.theta !== undefined ? { theta: chainQuote.theta } : {}),
      ...(chainQuote?.vega !== undefined ? { vega: chainQuote.vega } : {}),
      iv,
      oi,
      prevOi,
      oiChangePct,
      volume,
      putWallStrike: walls.putWallStrike,
      callWallStrike: walls.callWallStrike,
      maxPainStrike: walls.maxPainStrike,
      pcr: walls.pcr,
      liquid,
      liquidityWarning,
      hasLiveData: ltp > 0,
      updatedAt,
      source,
    };
  }

  public startPolling(): void {
    if (this.isPollingActive) return;
    this.isPollingActive = true;
    this.attachEnvironmentWatchdogs();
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

    let baseInterval =
      !isBrowserOnline() || !isTabVisible()
        ? CHAIN_CACHE_TTL_IDLE_MS
        : this.sessionPredicate(Date.now())
          ? CHAIN_CACHE_TTL_LIVE_MS
          : CHAIN_CACHE_TTL_IDLE_MS;

    if (
      delayMs === undefined &&
      this.lastRetryAfterMs !== null &&
      this.lastRetryAfterMs > 0
    ) {
      baseInterval = Math.max(
        baseInterval,
        Math.min(MAX_RETRY_AFTER_POLL_MS, this.lastRetryAfterMs)
      );
    }

    const interval = delayMs !== undefined ? delayMs : baseInterval;

    this.pollerTimer = globalThis.setTimeout(async () => {
      if (!this.isPollingActive) return;
      if (isBrowserOnline() && isTabVisible()) {
        await this.refreshMarket(false);
      }
      void this.scheduleNextPoll();
    }, interval);
  }

  private attachEnvironmentWatchdogs(): void {
    if (typeof document !== 'undefined' && this.visibilityHandler === null) {
      this.visibilityHandler = () => {
        if (
          document.visibilityState === 'visible' &&
          this.isPollingActive &&
          isBrowserOnline()
        ) {
          const age = Date.now() - this.cachedAt;
          if (age >= CHAIN_CACHE_TTL_LIVE_MS) {
            void this.scheduleNextPoll(0);
          }
        }
      };
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }

    if (typeof window !== 'undefined' && this.onlineHandler === null) {
      this.onlineHandler = () => {
        if (this.isPollingActive && isTabVisible()) {
          this.lastRetryAfterMs = null;
          void this.scheduleNextPoll(0);
        }
      };
      window.addEventListener('online', this.onlineHandler);
    }
  }

  public destroy(): void {
    this.stopPolling();
    if (typeof document !== 'undefined' && this.visibilityHandler) {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
    if (typeof window !== 'undefined' && this.onlineHandler) {
      window.removeEventListener('online', this.onlineHandler);
      this.onlineHandler = null;
    }
    this.listeners.clear();
  }
}

export const optionChainService = new OptionChainService();