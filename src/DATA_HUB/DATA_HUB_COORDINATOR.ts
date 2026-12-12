// src/DATA_HUB/DATA_HUB_COORDINATOR.ts

import { isAbortError, isTabVisible } from './API_CONFIG';
import {
  getRequestCacheStats,
  type RequestCacheStats,
} from './REQUEST_CACHE';
import { ALL_MASTER_INDICES } from './MASTER_INDICES';
import { MASTER_STOCKS } from './MASTER_STOCKS';
import { universeStore } from './UNIVERSE_STORE';
import { fetchBackendStatus, fetchLiveQuotes } from './QUOTES_API';
import { sseStream } from './SSE_STREAM';
import { optionsAtmApi } from './OPTIONS_ATM_API';
import { optionChainService } from './OPTION_CHAIN_SERVICE';
import { candleCache, type CandleCacheStats } from './CANDLE_CACHE';
import { useMarketStore } from './MARKET_STORE';
import type { ConnectionStatus, Quote } from './MARKET_TYPES';

/**
 * ============================================================================
 * CENTRAL DATA HUB LIFECYCLE COORDINATOR
 * Single Responsibility: Deterministic Boot, Teardown, Reconnect Gap-Fill,
 * Focus Express Seeding, Proactive ATM Drift Revalidation, No-Token Guard,
 * Unified Session Predicate Wiring, and Read-Only Health Telemetry.
 * Zero UI, Zero Fake Data, React StrictMode Safe.
 * ============================================================================
 */

export interface DataHubHealthSnapshot {
  readonly isRunning: boolean;
  readonly bootedAt: number | null;
  readonly connectionStatus: ConnectionStatus;
  readonly connectionError: string | null;
  readonly lastTickAt: number | null;
  readonly liveQuoteCount: number;
  readonly sseLastMessageAt: number;
  readonly sseTotalTicks: number;
  readonly sseTotalReconnects: number;
  readonly atmCachedCount: number;
  readonly atmLastFetchAt: number;
  readonly atmLastError: string | null;
  readonly optionChainLoaded: boolean;
  readonly optionChainDate: string | null;
  readonly optionChainLastError: string | null;
  readonly candleStats: CandleCacheStats;
  readonly requestCacheStats: RequestCacheStats;
  readonly universeSyncedToday: boolean;
  readonly universeLastSyncedIst: string;
  readonly universeLastError: string | null;
}

type HealthListener = (snapshot: DataHubHealthSnapshot) => void;
export type SessionActivePredicate = (nowMs: number) => boolean;

const CORE_EXPRESS_INDICES = [
  'NIFTY',
  'BANKNIFTY',
  'SENSEX',
  'FINNIFTY',
  'MIDCPNIFTY',
] as const;

const CORE_EXPRESS_SET = new Set<string>(CORE_EXPRESS_INDICES);

const IST_OFFSET_MS = 330 * 60_000;
const PRE_OPEN_START_MIN = 9 * 60; // 09:00 IST
const PRE_OPEN_END_MIN = 9 * 60 + 15; // 09:15 IST
const UNIVERSE_CHECK_MS = 120_000;
const MOVER_SEED_COOLDOWN_MS = 30_000;
const RECONNECT_SYNC_COOLDOWN_MS = 5_000;

function getIstMinuteOfDay(nowMs = Date.now()): number {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

class DataHubCoordinator {
  private running = false;
  private bootedAt: number | null = null;
  private bootGeneration = 0;
  private bootAbortController: AbortController | null = null;
  private keysRegistered = false;
  private forceNextBoot = false;

  private unsubscribers: Array<() => void> = [];
  private healthListeners = new Set<HealthListener>();
  private universeTimer: ReturnType<typeof globalThis.setInterval> | null =
    null;
  private reconnectTimer: ReturnType<typeof globalThis.setTimeout> | null =
    null;
  private lastMoverSeedAt = 0;
  private lastReconnectSyncAt = 0;
  private hasConnectedOnce = false;
  private prevSseStatus: ConnectionStatus = 'disconnected';
  private onlineListenerAttached = false;

  /**
   * Wires a single external session-active predicate (e.g. SHARED_LIB `isMarketSessionTime`)
   * across SSE Stream, Options ATM Poller, Option Chain Poller, and Candle Cache in one call.
   */
  public configureSessionPredicate(predicate: SessionActivePredicate): void {
    sseStream.setSessionActivePredicate(predicate);
    optionsAtmApi.setSessionActivePredicate(predicate);
    optionChainService.setSessionActivePredicate(predicate);
    candleCache.setSessionActivePredicate(predicate);
  }

  public subscribeHealth(listener: HealthListener): () => void {
    this.healthListeners.add(listener);
    try {
      listener(this.getHealth());
    } catch {
      // isolate subscriber error
    }
    return () => {
      this.healthListeners.delete(listener);
    };
  }

  private notifyHealthListeners(): void {
    if (this.healthListeners.size === 0) return;
    const snap = this.getHealth();
    this.healthListeners.forEach((fn) => {
      try {
        fn(snap);
      } catch {
        // isolate subscriber error
      }
    });
  }

  private ensureInstrumentKeysRegistered(): void {
    if (!this.keysRegistered) {
      candleCache.registerInstrumentKeys(ALL_MASTER_INDICES);
      candleCache.registerInstrumentKeys(MASTER_STOCKS);
      this.keysRegistered = true;
    }
    candleCache.registerInstrumentKeys(universeStore.getAllStocks());
  }

  private checkAtmDriftOnBatch(batch: Record<string, Quote>): void {
    const focusSym = useMarketStore.getState().focus;
    const entries = Object.entries(batch);
    for (let i = 0; i < entries.length; i++) {
      const [sym, q] = entries[i];
      if (!q || !(q.ltp > 0)) continue;
      if (CORE_EXPRESS_SET.has(sym) || sym === focusSym) {
        optionsAtmApi.refreshIfAtmDrifted(sym, q.ltp);
      }
    }
  }

  private scheduleTopMoverCandleSeeds(quotes: Record<string, Quote>): void {
    if (!this.running || !isTabVisible()) return;
    const now = Date.now();
    if (now - this.lastMoverSeedAt < MOVER_SEED_COOLDOWN_MS) return;
    this.lastMoverSeedAt = now;

    const active = Object.values(quotes).filter(
      (q) => q && q.ltp > 0 && candleCache.getInstrumentKey(q.symbol) !== null
    );
    if (active.length === 0) return;

    const topGainers = active
      .filter((q) => (q.changePct ?? 0) >= 0)
      .sort((a, b) => (b.changePct ?? 0) - (a.changePct ?? 0))
      .slice(0, 10)
      .map((q) => q.symbol);

    const topLosers = active
      .filter((q) => (q.changePct ?? 0) < 0)
      .sort((a, b) => (a.changePct ?? 0) - (b.changePct ?? 0))
      .slice(0, 10)
      .map((q) => q.symbol);

    const targets = Array.from(
      new Set([...CORE_EXPRESS_INDICES, ...topGainers, ...topLosers])
    );
    void candleCache.seedBatch(targets, false);
  }

  private async recoverMissedQuotesSnapshot(gen: number): Promise<void> {
    const now = Date.now();
    if (now - this.lastReconnectSyncAt < RECONNECT_SYNC_COOLDOWN_MS) return;
    this.lastReconnectSyncAt = now;

    try {
      const snapshot = await fetchLiveQuotes(
        this.bootAbortController?.signal,
        true
      );
      if (!this.running || this.bootGeneration !== gen) return;
      if (Object.keys(snapshot).length > 0) {
        useMarketStore.getState().updateBatchQuotes(snapshot, true);
        candleCache.ingestQuoteBatch(snapshot);
      }
    } catch {
      // Abort or transient error — SSE continues updating
    }
  }

  private handleBrowserOnline = (): void => {
    if (!this.running) return;
    const status = useMarketStore.getState().connectionStatus;
    if (status === 'no-token') return;

    if (!universeStore.isSyncedToday()) {
      void universeStore.syncFromCatalogue(true);
    }

    if (status === 'disconnected' || status === 'error') {
      void this.recoverMissedQuotesSnapshot(this.bootGeneration);
      void optionsAtmApi.fetchAtmQuotes(true);
      void optionChainService.refreshMarket(true);
      void sseStream.connect();
    }
  };

  private attachBindings(gen: number): void {
    const unsubQuotes = sseStream.onQuotes((batch) => {
      if (!this.running || this.bootGeneration !== gen) return;
      useMarketStore.getState().updateBatchQuotes(batch, true);
      candleCache.ingestQuoteBatch(batch);
      this.checkAtmDriftOnBatch(batch);
      this.scheduleTopMoverCandleSeeds(useMarketStore.getState().quotes);
    });

    const unsubStatus = sseStream.onStatusChange((status, error) => {
      if (!this.running || this.bootGeneration !== gen) return;
      const previous = this.prevSseStatus;
      this.prevSseStatus = status;

      useMarketStore.getState().setConnectionStatus(status, error);
      this.notifyHealthListeners();

      if (status === 'connected') {
        if (
          this.hasConnectedOnce &&
          (previous === 'disconnected' || previous === 'error')
        ) {
          // Reconnect hook: refresh Spot, Options ATM & Option Chain immediately
          void this.recoverMissedQuotesSnapshot(gen);
          void optionsAtmApi.fetchAtmQuotes(true);
          void optionChainService.refreshMarket(true);
        }
        this.hasConnectedOnce = true;
      }
    });

    const unsubTick = sseStream.onTick((ts) => {
      if (!this.running || this.bootGeneration !== gen) return;
      useMarketStore.getState().setLastTickAt(ts);
    });

    // Express-Lane Candle Seed whenever user switches focus symbol
    const unsubFocus = useMarketStore.subscribe((state, prevState) => {
      if (!this.running || this.bootGeneration !== gen) return;
      if (state.focus && state.focus !== prevState.focus) {
        void candleCache.seedSymbol(state.focus, undefined, true);
      }
    });

    // Register any newly discovered F&O stock keys after daily universe sync
    const unsubUniverse = universeStore.subscribe(() => {
      if (!this.running || this.bootGeneration !== gen) return;
      candleCache.registerInstrumentKeys(universeStore.getAllStocks());
      this.notifyHealthListeners();
    });

    this.unsubscribers.push(
      unsubQuotes,
      unsubStatus,
      unsubTick,
      unsubFocus,
      unsubUniverse
    );

    if (typeof window !== 'undefined' && !this.onlineListenerAttached) {
      window.addEventListener('online', this.handleBrowserOnline);
      this.onlineListenerAttached = true;
    }
  }

  private startUniverseSyncScheduler(gen: number): void {
    this.stopUniverseSyncScheduler();
    void universeStore.syncFromCatalogue(false);

    this.universeTimer = globalThis.setInterval(() => {
      if (!this.running || this.bootGeneration !== gen) return;
      const min = getIstMinuteOfDay();
      const inPreOpenWindow =
        min >= PRE_OPEN_START_MIN && min <= PRE_OPEN_END_MIN;
      if (inPreOpenWindow && !universeStore.isSyncedToday()) {
        void universeStore.syncFromCatalogue(true);
      }
    }, UNIVERSE_CHECK_MS);
  }

  private stopUniverseSyncScheduler(): void {
    if (this.universeTimer !== null) {
      globalThis.clearInterval(this.universeTimer);
      this.universeTimer = null;
    }
  }

  /**
   * Idempotent Central Boot:
   * Safe under React StrictMode double-mounts; guarantees zero duplicate streams/pollers.
   */
  public start(): void {
    if (this.reconnectTimer !== null) {
      globalThis.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.running) return;

    this.running = true;
    this.bootedAt = Date.now();
    this.bootGeneration += 1;
    this.hasConnectedOnce = false;
    this.prevSseStatus = 'connecting';

    const forceFresh = this.forceNextBoot;
    this.forceNextBoot = false;

    const gen = this.bootGeneration;
    const ac = new AbortController();
    this.bootAbortController = ac;

    this.ensureInstrumentKeysRegistered();
    useMarketStore.getState().setConnectionStatus('connecting', null);

    this.attachBindings(gen);
    this.startUniverseSyncScheduler(gen);
    this.notifyHealthListeners();

    void this.runOrderedBootSequence(gen, ac.signal, forceFresh);
  }

  private async runOrderedBootSequence(
    gen: number,
    signal: AbortSignal,
    forceFresh = false
  ): Promise<void> {
    try {
      // Step 1: Always verify live Backend Health & Token Status (bypassCache = true)
      const statusRes = await fetchBackendStatus(signal, true);
      if (!this.running || this.bootGeneration !== gen || signal.aborted) {
        return;
      }

      // No-Token Fast Guard: stop immediately instead of spamming reconnect loops
      if (statusRes.ok && !statusRes.hasToken) {
        useMarketStore
          .getState()
          .setConnectionStatus(
            'no-token',
            statusRes.message || 'Upstox access token missing on backend'
          );
        this.notifyHealthListeners();
        return;
      }

      // Step 2: Fast REST Quotes Bootstrap (/api/quotes)
      if (statusRes.ok) {
        const initialQuotes = await fetchLiveQuotes(signal, forceFresh);
        if (!this.running || this.bootGeneration !== gen || signal.aborted) {
          return;
        }

        if (Object.keys(initialQuotes).length > 0) {
          // updateTickTimer = false here so we don't fake a 0s latency tick on boot
          useMarketStore.getState().updateBatchQuotes(initialQuotes, false);
          candleCache.ingestQuoteBatch(initialQuotes);
          this.scheduleTopMoverCandleSeeds(initialQuotes);
        }
      }

      // Step 3: Start Live Stream & Adaptive Option Pollers
      sseStream.start();
      optionsAtmApi.startAtmPolling();
      optionChainService.startPolling();

      if (forceFresh && statusRes.ok) {
        void optionsAtmApi.fetchAtmQuotes(true);
        void optionChainService.refreshMarket(true);
      }

      // Step 4: Express-Lane Candle Seed for Core Indices + Active Focus Symbol
      if (statusRes.ok) {
        const focusSym = useMarketStore.getState().focus;
        const expressTargets = Array.from(
          new Set([...CORE_EXPRESS_INDICES, ...(focusSym ? [focusSym] : [])])
        );
        void candleCache.seedBatch(expressTargets, true);
      }
      this.notifyHealthListeners();
    } catch (err: unknown) {
      if (isAbortError(err)) return;
      if (!this.running || this.bootGeneration !== gen) return;

      // If REST snapshot fails, still start live stream & pollers
      sseStream.start();
      optionsAtmApi.startAtmPolling();
      optionChainService.startPolling();
      this.notifyHealthListeners();
    }
  }

  /**
   * Clean Teardown: aborts in-flight boot calls & candle seed workers, stops all
   * pollers, closes SSE, and unregisters all listeners cleanly.
   */
  public stop(): void {
    if (this.reconnectTimer !== null) {
      globalThis.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (!this.running) return;

    this.running = false;
    this.bootGeneration += 1;

    if (this.bootAbortController) {
      this.bootAbortController.abort();
      this.bootAbortController = null;
    }

    this.stopUniverseSyncScheduler();
    candleCache.abortPendingSeeds();

    if (typeof window !== 'undefined' && this.onlineListenerAttached) {
      window.removeEventListener('online', this.handleBrowserOnline);
      this.onlineListenerAttached = false;
    }

    for (let i = 0; i < this.unsubscribers.length; i++) {
      try {
        this.unsubscribers[i]();
      } catch {
        // isolate cleanup failures
      }
    }
    this.unsubscribers = [];

    sseStream.disconnect();
    optionsAtmApi.stopAtmPolling();
    optionChainService.stopPolling();
    this.notifyHealthListeners();
  }

  /**
   * Manual / Auto-Healer Hard Reconnect (used by WS Status Badge, Alert Bell & Doctor Agent).
   * Bypasses cached status/quotes/options snapshots so recovery takes effect immediately.
   */
  public reconnect(): void {
    this.stop();
    this.forceNextBoot = true;
    this.reconnectTimer = globalThis.setTimeout(() => {
      this.reconnectTimer = null;
      this.start();
    }, 250);
  }

  /**
   * Read-only diagnostic snapshot for Alert Bell & System Doctor Agent.
   */
  public getHealth(): DataHubHealthSnapshot {
    const storeState = useMarketStore.getState();
    const sseStats = sseStream.getConnectionStats();
    const atmStatus = optionsAtmApi.getStatus();
    const chainDiag = optionChainService.getDiagnostics();

    return {
      isRunning: this.running,
      bootedAt: this.bootedAt,
      connectionStatus: storeState.connectionStatus,
      connectionError: storeState.connectionError,
      lastTickAt: storeState.lastTickAt,
      liveQuoteCount: storeState.liveQuoteCount,
      sseLastMessageAt: sseStats.lastMessageAt,
      sseTotalTicks: sseStats.totalTicksReceived,
      sseTotalReconnects: sseStats.totalReconnects,
      atmCachedCount: atmStatus.totalCached,
      atmLastFetchAt: atmStatus.lastFetchAt,
      atmLastError: atmStatus.lastError,
      optionChainLoaded: chainDiag.loaded,
      optionChainDate: chainDiag.marketDate,
      optionChainLastError: chainDiag.lastError,
      candleStats: candleCache.getStats(),
      requestCacheStats: getRequestCacheStats(),
      universeSyncedToday: universeStore.isSyncedToday(),
      universeLastSyncedIst: universeStore.getLastSyncedTimeIst(),
      universeLastError: universeStore.getLastSyncError(),
    };
  }
}

export const dataHubCoordinator = new DataHubCoordinator();

export const startDataHub = (): void => dataHubCoordinator.start();
export const stopDataHub = (): void => dataHubCoordinator.stop();
export const reconnectDataHub = (): void => dataHubCoordinator.reconnect();
export const getDataHubHealth = (): DataHubHealthSnapshot =>
  dataHubCoordinator.getHealth();
export const subscribeDataHubHealth = (
  listener: HealthListener
): (() => void) => dataHubCoordinator.subscribeHealth(listener);
export const configureDataHubSessionPredicate = (
  predicate: SessionActivePredicate
): void => dataHubCoordinator.configureSessionPredicate(predicate);