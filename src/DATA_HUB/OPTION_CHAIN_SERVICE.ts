// src/DATA_HUB/OPTION_CHAIN_SERVICE.ts

import { API_ENDPOINTS, API_TIMEOUTS, buildApiUrl, isBrowserOnline, isTabVisible, } from './API_CONFIG';
import { sharedFetchJson } from './REQUEST_CACHE';
import type { AtmOptionRecord, OptionLegSnapshot, SessionActivePredicate, } from './MARKET_TYPES';
import { isIndexSymbol, resolveIndexSymbol, } from './MASTER_INDICES';
import { resolveStockSymbol } from './MASTER_STOCKS';
import { universeStore } from './UNIVERSE_STORE';
import { optionsAtmApi } from './OPTIONS_ATM_API';
import type { ContractSide, OptionChainDiagnostics, OptionChainServiceStatus, OptionChainWalls, ParsedContractQuote, ParsedContractSeries, ParsedMarketFile, RawMarketFilePayload, } from './OPTION_CHAIN_TYPES';
import { computeSpreadPct, parseMarketFile, } from './OPTION_CHAIN_PARSER';
import { buildStrikeMatrix, computeOiWalls, findLiquidAtmStrike, findLiquidStepItmStrike, getStrikePair, } from './STRIKE_MATRIX_INDEXER';
import { isMarketSessionTime, isExpirySettled, } from '../SHARED_LIB/SESSION';
export type { OptionChainDiagnostics };

export interface OptionChainServiceDiagnostics extends OptionChainDiagnostics {
    readonly lastErrorStatus: number | null;
}

interface MemoizedSeriesWalls {
    readonly maxPainStrike: number | null;
    readonly pcr: number | null;
    readonly straddlePremium: number | null;
    readonly expectedMovePts: number | null;
    lastSpot: number;
    walls: OptionChainWalls;
}

// Keep active-session polling more frequent than idle-session polling.
const CHAIN_CACHE_TTL_LIVE_MS = 35000;
const CHAIN_CACHE_TTL_IDLE_MS = 120000;
const ERROR_RETRY_COOLDOWN_MS = 12000;
const MAX_RETRY_AFTER_POLL_MS = 60000;

function canonicalizeSymbol(raw: string): string {
    const clean = (raw || '').toUpperCase().trim();
    if (!clean)
        return '';
    return (universeStore.getInstrument(clean)?.symbol ??
        resolveIndexSymbol(clean) ??
        resolveStockSymbol(clean) ??
        clean);
}

class OptionChainService {
    private cachedMarket: ParsedMarketFile | null = null;
    private cachedAt = 0;
    private lastAttemptAt = 0;
    private lastError: string | null = null;
    private lastErrorStatus: number | null = null;
    private lastRetryAfterMs: number | null = null;
    private inFlightPromise: Promise<ParsedMarketFile | null> | null = null;

    // Sequence guards prevent an older response from replacing a newer request.
    private fetchSeq = 0;
    private appliedSeq = 0;

    private nearSeriesIndex = new Map<string, ParsedContractSeries>();
    private seriesBySymbolAndExpiryIndex = new Map<string, ParsedContractSeries>();
    private expiriesBySymbol = new Map<string, string[]>();
    private wallsCache = new WeakMap<ParsedContractSeries, MemoizedSeriesWalls>();
    private sessionPredicate: SessionActivePredicate = isMarketSessionTime;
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
            }
            catch {
                // Isolate subscriber failures.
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
        }
        else if (this.lastError && !this.cachedMarket) {
            status = 'error';
        }
        else if (this.cachedMarket) {
            const age = Date.now() - this.cachedMarket.at;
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

    public getExpiries(symbol: string): string[] {
        if (!symbol || !this.cachedMarket)
            return [];
        const canonical = canonicalizeSymbol(symbol);
        if (!canonical)
            return [];
        const nowMs = Date.now();
        let rawSorted = this.expiriesBySymbol.get(canonical);
        if (!rawSorted) {
            const ladder = this.cachedMarket.ladders?.[canonical];
            if (ladder && ladder.length > 0) {
                rawSorted = [...ladder].sort();
            }
            else {
                const expiries: string[] = [];
                for (let i = 0; i < this.cachedMarket.series.length; i++) {
                    const series = this.cachedMarket.series[i];
                    if (series.symbol === canonical &&
                        !expiries.includes(series.expiry)) {
                        expiries.push(series.expiry);
                    }
                }
                rawSorted = expiries.sort();
            }
            this.expiriesBySymbol.set(canonical, rawSorted);
        }
        return rawSorted.filter((expiry) => !isExpirySettled(expiry, nowMs));
    }

    public getNearSeries(symbol: string): ParsedContractSeries | null {
        if (!symbol)
            return null;
        const canonical = canonicalizeSymbol(symbol);
        if (!canonical)
            return null;
        const candidate = this.nearSeriesIndex.get(canonical) ?? null;
        if (!candidate)
            return null;
        if (isExpirySettled(candidate.expiry, Date.now())) {
            const liveExpiries = this.getExpiries(canonical);
            for (const expiry of liveExpiries) {
                const nextSeries = this.seriesBySymbolAndExpiryIndex.get(`${canonical}|${expiry}`);
                if (nextSeries)
                    return nextSeries;
            }
        }
        return isExpirySettled(candidate.expiry, Date.now())
            ? null
            : candidate;
    }

    public getSeriesByExpiry(symbol: string, expiry: string): ParsedContractSeries | null {
        if (!symbol || !expiry)
            return null;
        const canonical = canonicalizeSymbol(symbol);
        return canonical
            ? this.seriesBySymbolAndExpiryIndex.get(`${canonical}|${expiry.trim()}`) ?? null
            : null;
    }

    private rebuildSeriesIndexes(market: ParsedMarketFile): void {
        const nextNear = new Map<string, ParsedContractSeries>();
        const nextBySymbolAndExpiry = new Map<string, ParsedContractSeries>();
        const nowMs = Date.now();
        for (const series of market.series) {
            nextBySymbolAndExpiry.set(`${series.symbol}|${series.expiry}`, series);
            if (isExpirySettled(series.expiry, nowMs)) {
                continue;
            }
            const existing = nextNear.get(series.symbol);
            if (!existing || series.expiry < existing.expiry) {
                nextNear.set(series.symbol, series);
            }
        }
        this.nearSeriesIndex = nextNear;
        this.seriesBySymbolAndExpiryIndex =
            nextBySymbolAndExpiry;
        this.expiriesBySymbol.clear();
    }

    public async refreshMarket(force = false): Promise<ParsedMarketFile | null> {
        if (!isBrowserOnline()) {
            this.lastError = 'Network offline';
            this.lastErrorStatus = 0;
            return this.cachedMarket;
        }
        const now = Date.now();
        const inSession = this.sessionPredicate(now);

        // Reuse the cached snapshot within its session-dependent TTL.
        const ttl = inSession
            ? CHAIN_CACHE_TTL_LIVE_MS
            : CHAIN_CACHE_TTL_IDLE_MS;
        if (!force &&
            this.cachedMarket &&
            now - this.cachedAt < ttl) {
            return this.cachedMarket;
        }
        if (!force &&
            !this.cachedMarket &&
            now - this.lastAttemptAt < ERROR_RETRY_COOLDOWN_MS) {
            return null;
        }

        // Non-forced callers share the current request instead of starting another.
        if (this.inFlightPromise && !force) {
            return this.inFlightPromise;
        }
        this.lastAttemptAt = now;
        const currentSeq = ++this.fetchSeq;
        const url = buildApiUrl(API_ENDPOINTS.MARKET);
        let run!: Promise<ParsedMarketFile | null>;

        run = (async (): Promise<ParsedMarketFile | null> => {
            try {
                const res = await sharedFetchJson<RawMarketFilePayload>(url, {
                    cache: 'no-store',
                }, {
                    ttlMs: force ? 0 : 15000,
                    swrMs: 0,
                    timeoutMs: API_TIMEOUTS.MARKET,
                    bypassCache: force,
                    clonePayload: false,
                    tags: ['market', 'options', 'chain'],
                });

                // Discard responses superseded by a newer request or destruction.
                if (currentSeq !== this.fetchSeq) {
                    return this.cachedMarket;
                }
                if (!res.ok || !res.data) {
                    this.lastErrorStatus = res.status;
                    this.lastRetryAfterMs = res.retryAfterMs ?? null;
                    this.lastError =
                        res.error ||
                            `HTTP ${res.status} fetching /api/market`;
                    return this.cachedMarket;
                }
                const parsed = parseMarketFile(res.data);
                if (!parsed) {
                    this.lastErrorStatus = res.status;
                    this.lastRetryAfterMs = null;
                    this.lastError =
                        'Invalid /api/market schema-1 payload';
                    return this.cachedMarket;
                }

                // Do not replace a newer market snapshot with an older one.
                if (this.cachedMarket &&
                    (parsed.date < this.cachedMarket.date ||
                        (parsed.date === this.cachedMarket.date &&
                            parsed.at < this.cachedMarket.at))) {
                    return this.cachedMarket;
                }
                this.appliedSeq = currentSeq;

                // Build each strike matrix before exposing the new snapshot.
                for (const incoming of parsed.series) {
                    const matrixResult = buildStrikeMatrix(incoming.quotes, incoming.idleQuotes, incoming.listedStrikes ?? []);
                    incoming.strikeMap = matrixResult.matrix;
                    incoming.strikes = matrixResult.strikes;
                }
                this.cachedMarket = parsed;
                this.cachedAt = Date.now();
                this.lastError = null;
                this.lastErrorStatus = null;
                this.lastRetryAfterMs = null;
                this.rebuildSeriesIndexes(parsed);
                this.notify();
                return this.cachedMarket;
            }
            catch (err: unknown) {
                if (currentSeq === this.fetchSeq) {
                    this.lastErrorStatus = 0;
                    this.lastRetryAfterMs = null;
                    this.lastError =
                        err instanceof Error
                            ? err.message
                            : 'Network error fetching option chain';
                }
                return this.cachedMarket;
            }
            finally {
                if (this.inFlightPromise === run) {
                    this.inFlightPromise = null;
                }
            }
        })();
        this.inFlightPromise = run;
        return run;
    }

    public findOiWalls(series: ParsedContractSeries, spot: number): OptionChainWalls & {
        straddlePremium: number | null;
        expectedMovePts: number | null;
    } {
        const effectiveSpot = spot > 0 ? spot : series.spot;

        // Reuse walls only for the same series object and spot price.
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
        const atmStrike = series.atm && series.atm > 0
            ? series.atm
            : findLiquidAtmStrike(series.strikeMap, series.strikes, effectiveSpot);
        let straddlePremium: number | null = null;
        let expectedMovePts: number | null = null;
        if (atmStrike > 0) {
            const pair = getStrikePair(series.strikeMap, atmStrike);

            // The indexer returns null unless both legs have real positive LTPs.
            if (pair?.straddlePremium !== null && pair?.straddlePremium !== undefined) {
                straddlePremium = pair.straddlePremium;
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

    public getOptionLegSnapshot(symbol: string, spotLtp: number, side: ContractSide, preferredStrike?: number, targetExpiry?: string): OptionLegSnapshot {
        const sym = canonicalizeSymbol(symbol);
        const isIndex = isIndexSymbol(sym);
        const selectionMode: 'ITM1' | 'ATM' = isIndex ? 'ITM1' : 'ATM';
        const maxAllowedSpread = isIndex ? 3.5 : 4.5;
        const liveAtm: AtmOptionRecord | null = optionsAtmApi.getAtmQuote(sym);
        const series = targetExpiry
            ? this.getSeriesByExpiry(sym, targetExpiry)
            : this.getNearSeries(sym);
        const effectiveSpot = spotLtp > 0 ? spotLtp : series?.spot ?? 0;
        let targetStrike = preferredStrike && preferredStrike > 0
            ? preferredStrike
            : 0;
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
                        findLiquidStepItmStrike(series.strikeMap, series.strikes, effectiveSpot, side, 1) ?? 0;
                }
                if (!targetStrike && !isIndex) {
                    targetStrike = findLiquidAtmStrike(series.strikeMap, series.strikes, effectiveSpot, side);
                }
            }
            if (targetStrike > 0) {
                const pair = getStrikePair(series.strikeMap, targetStrike);
                chainQuote =
                    side === 'CE'
                        ? pair?.ce ?? null
                        : pair?.pe ?? null;
            }
        }

        let liveStrike = 0;
        let liveLtp = 0;
        let liveBid = 0;
        let liveAsk = 0;
        let liveOi = 0;

        // Do not merge ATM data with an expiry-specific chain
        // until both feeds expose a verified matching expiry.
        const isNearExpiry = !targetExpiry && !series;
        if (liveAtm && isNearExpiry) {
            if (isIndex) {
                const itmStrike = side === 'CE'
                    ? liveAtm.itmCeStrike ?? 0
                    : liveAtm.itmPeStrike ?? 0;
                const itmLtp = side === 'CE'
                    ? liveAtm.itmCeLtp ?? 0
                    : liveAtm.itmPeLtp ?? 0;
                if (itmStrike > 0 && itmLtp > 0) {
                    liveStrike = itmStrike;
                    liveLtp = itmLtp;
                    liveBid =
                        side === 'CE'
                            ? liveAtm.itmCeBid ?? 0
                            : liveAtm.itmPeBid ?? 0;
                    liveAsk =
                        side === 'CE'
                            ? liveAtm.itmCeAsk ?? 0
                            : liveAtm.itmPeAsk ?? 0;
                    liveOi =
                        side === 'CE'
                            ? liveAtm.itmCeOi ?? 0
                            : liveAtm.itmPeOi ?? 0;
                }
            }
            else {
                const atmLtp = side === 'CE'
                    ? liveAtm.ceLtp
                    : liveAtm.peLtp;
                if (liveAtm.strike > 0 && atmLtp > 0) {
                    liveStrike = liveAtm.strike;
                    liveLtp = atmLtp;
                    liveBid =
                        side === 'CE'
                            ? liveAtm.ceBid ?? 0
                            : liveAtm.peBid ?? 0;
                    liveAsk =
                        side === 'CE'
                            ? liveAtm.ceAsk ?? 0
                            : liveAtm.peAsk ?? 0;
                    liveOi =
                        side === 'CE'
                            ? liveAtm.ceOi ?? 0
                            : liveAtm.peOi ?? 0;
                }
            }
        }

        const finalStrike = targetStrike > 0 ? targetStrike : liveStrike;
        const sameStrikeLive = liveStrike > 0 && finalStrike === liveStrike;
        const ltp = sameStrikeLive && liveLtp > 0
            ? liveLtp
            : chainQuote && chainQuote.ltp !== null && chainQuote.ltp > 0
                ? chainQuote.ltp
                : 0;
        const bid = sameStrikeLive && liveBid > 0
            ? liveBid
            : chainQuote?.bid ?? 0;
        const ask = sameStrikeLive && liveAsk > 0
            ? liveAsk
            : chainQuote?.ask ?? 0;
        const spreadPct = computeSpreadPct(bid, ask);
        const rawDelta = chainQuote?.delta ?? null;
        const delta = rawDelta !== null && Number.isFinite(rawDelta)
            ? Number(Math.abs(rawDelta).toFixed(3))
            : null;
        const iv = chainQuote?.iv ?? null;

        // Legacy OptionLegSnapshot still uses numeric zero for missing OI/volume.
        // Consumers must not treat these fallbacks as verified market data.
        const oi = sameStrikeLive && liveOi > 0
            ? liveOi
            : chainQuote?.oi ?? 0;
        const prevOi = chainQuote?.prevOi ?? null;
        const oiChangePct = prevOi !== null && prevOi > 0 && oi > 0
            ? Number((((oi - prevOi) / prevOi) * 100).toFixed(2))
            : chainQuote?.oiChangePct ?? null;
        const volume = chainQuote?.volume ?? 0;
        const updatedAt = sameStrikeLive && liveAtm?.updatedAt
            ? liveAtm.updatedAt
            : chainQuote?.lastTradeAt ?? series?.at ?? null;
        const inSession = this.sessionPredicate(Date.now());
        let liquidityWarning: string | null = null;
        let liquid = ltp > 0;

        if (ltp <= 0) {
            liquid = false;
            liquidityWarning = 'Awaiting real option LTP';
        }
        else if (inSession &&
            (bid <= 0 || ask <= 0 || ask < bid)) {
            liquid = false;
            liquidityWarning = 'Missing or invalid Bid/Ask Depth';
        }
        else if (!inSession &&
            bid === 0 &&
            ask === 0 &&
            oi <= 0) {
            liquid = false;
            liquidityWarning = 'No Open Interest / Depth';
        }
        else if (spreadPct !== null &&
            spreadPct > maxAllowedSpread) {
            liquid = false;
            liquidityWarning =
                `Wide Bid-Ask Spread (${spreadPct}%)`;
        }

        // Source describes where the price came from; it does not prove freshness.
        const source: OptionLegSnapshot['source'] = chainQuote && sameStrikeLive && liveLtp > 0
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
            ...(chainQuote?.gamma !== undefined
                ? { gamma: chainQuote.gamma }
                : {}),
            ...(chainQuote?.theta !== undefined
                ? { theta: chainQuote.theta }
                : {}),
            ...(chainQuote?.vega !== undefined
                ? { vega: chainQuote.vega }
                : {}),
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
        if (this.isPollingActive)
            return;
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
        if (!this.isPollingActive)
            return;
        if (this.pollerTimer !== null) {
            globalThis.clearTimeout(this.pollerTimer);
            this.pollerTimer = null;
        }
        let baseInterval = !isBrowserOnline() || !isTabVisible()
            ? CHAIN_CACHE_TTL_IDLE_MS
            : this.sessionPredicate(Date.now())
                ? CHAIN_CACHE_TTL_LIVE_MS
                : CHAIN_CACHE_TTL_IDLE_MS;

        // Honor retry-after up to the configured polling cap.
        if (delayMs === undefined &&
            this.lastRetryAfterMs !== null &&
            this.lastRetryAfterMs > 0) {
            baseInterval = Math.max(baseInterval, Math.min(MAX_RETRY_AFTER_POLL_MS, this.lastRetryAfterMs));
        }
        const interval = delayMs !== undefined ? delayMs : baseInterval;
        this.pollerTimer = globalThis.setTimeout(async () => {
            if (!this.isPollingActive)
                return;
            if (isBrowserOnline() && isTabVisible()) {
                await this.refreshMarket(false);
            }
            void this.scheduleNextPoll();
        }, interval);
    }

    private attachEnvironmentWatchdogs(): void {
        if (typeof document !== 'undefined' &&
            this.visibilityHandler === null) {
            this.visibilityHandler = () => {
                if (document.visibilityState === 'visible' &&
                    this.isPollingActive &&
                    isBrowserOnline()) {
                    const age = Date.now() - this.cachedAt;
                    if (age >= CHAIN_CACHE_TTL_LIVE_MS) {
                        void this.scheduleNextPoll(0);
                    }
                }
            };
            document.addEventListener('visibilitychange', this.visibilityHandler);
        }
        if (typeof window !== 'undefined' &&
            this.onlineHandler === null) {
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

        // Invalidate outstanding responses when this service is destroyed.
        ++this.fetchSeq;

        if (typeof document !== 'undefined' &&
            this.visibilityHandler) {
            document.removeEventListener('visibilitychange', this.visibilityHandler);
            this.visibilityHandler = null;
        }
        if (typeof window !== 'undefined' &&
            this.onlineHandler) {
            window.removeEventListener('online', this.onlineHandler);
            this.onlineHandler = null;
        }
        this.listeners.clear();
    }
}

export const optionChainService = new OptionChainService();