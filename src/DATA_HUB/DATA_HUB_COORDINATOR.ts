// src/DATA_HUB/DATA_HUB_COORDINATOR.ts

import { isAbortError, isBrowserOnline, isTabVisible } from './API_CONFIG';
import {
  getRequestCacheStats,
  invalidateSharedFetchByTags,
  type RequestCacheStats,
} from './REQUEST_CACHE';
import {
  ALL_MASTER_INDICES,
  CORE_EXPRESS_INDEX_SYMBOLS,
} from './MASTER_INDICES';
import { MASTER_STOCKS } from './MASTER_STOCKS';
import { universeStore } from './UNIVERSE_STORE';
import { fetchBackendStatus, fetchLiveQuotes } from './QUOTES_API';
import { sseStream } from './SSE_STREAM';
import { optionsAtmApi } from './OPTIONS_ATM_API';
import { optionChainService } from './OPTION_CHAIN_SERVICE';
import { candleCache, type CandleCacheStats } from './CANDLE_CACHE';
import { useMarketStore } from './MARKET_STORE';
import type {
  ConnectionStatus,
  Quote,
  SessionActivePredicate,
} from './MARKET_TYPES';
import {
  isMarketSessionTime,
  getIstMinuteOfDay,
} from '../SHARED_LIB/SESSION';

/**
 * ============================================================================
 * CENTRAL DATA HUB LIFECYCLE COORDINATOR
 * Single Responsibility: Deterministic Boot, Teardown, Reconnect Gap-Fill,
 * Focus Express Seeding, Proactive ATM Drift Revalidation, Window Focus
 * Revalidation (with no-token & offline guards), Cold-Start Seed Recovery,
 * Unified SHARED_LIB Session Predicate Wiring, and Read-Only Health Telemetry.
 * Benchmarked Patterns:
 *   1. TanStack Query v5: Visibility & online revalidation + surgical tag reset.
 *   2. QuantConnect Lean: Express-lane index seeding & clock injection.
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
  readonly atmLastErrorStatus: number | null;
  readonly optionChainLoaded: boolean;
  readonly optionChainDate: string | null;
  readonly optionChainLastError: string | null;
  readonly optionChainLastErrorStatus: number | null;
  readonly candleStats: CandleCacheStats;
  readonly requestCacheStats: RequestCacheStats;
  readonly universeSyncedToday: boolean;
  readonly universeLastSyncedIst: string;
  readonly universeLastError: string | null;
}

type HealthListener = (snapshot: DataHubHealthSnapshot) => void;
type HubEventListener = (event: 'ready' | 'sync' | 'stale') => void;

const CORE_EXPRESS_SET = new Set<string>(CORE_EXPRESS_INDEX_SYMBOLS);

const PRE_OPEN_START_MIN = 9 * 60; // 09:00 IST
const PRE_OPEN_END_MIN = 9 * 60 + 15; // 09:15 IST
const UNIVERSE_CHECK_MS = 120_000;
const MOVER_SEED_COOLDOWN_MS = 30_000;
const RECONNECT_SYNC_COOLDOWN_MS = 5_000;
const VISIBILITY_STALE_THRESHOLD_MS = 30_000;

class DataHubCoordinator {
  private running = false;
  private bootedAt: number | null = null;
  private bootGeneration = 0;
  private bootAbortController: AbortController | null = null;
  private keysRegistered = false;
  private forceNextBoot = false;
  private initialExpressSeeded = false;

  private unsubscribers: Array<() => void> = [];
  private healthListeners = new Set<HealthListener>();
  private hubEventListeners = new Set<HubEventListener>();
  private universeTimer: ReturnType<typeof globalThis.setInterval> | null =
    null;
  private reconnectTimer: ReturnType<typeof globalThis.setTimeout> | null =
    null;
  private lastMoverSeedAt = 0;
  private lastReconnectSyncAt = 0;
  private lastVisibleAt = Date.now();
  private hasConnectedOnce = false;
  private prevSseStatus: ConnectionStatus = 'disconnected';
  private onlineListenerAttached = false;
  private visibilityListenerAttached = false;

  constructor() {
    // Automatically inject SHARED_LIB/SESSION unified session predicate on creation
    this.configureSessionPredicate(isMarketSessionTime);
  }

  /**
   * Wires a single external session-active predicate (defaults to SHARED_LIB `isMarketSessionTime`)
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
      // Isolate subscriber error
    }
    return () => {
      this.healthListeners.delete(listener);
    };
  }

  public subscribeEvents(listener: HubEventListener): () => void {
    this.hubEventListeners.add(listener);
    return () => {
      this.hubEventListeners.delete(listener);
    };
  }

  private emitEvent(event: 'ready' | 'sync' | 'stale'): void {
    this.hubEventListeners.forEach((fn) => {
      try {
        fn(event);
      } catch {
        // Isolate subscriber error
      }
    });
  }

  private notifyHealthListeners(): void {
    if (this.healthListeners.size === 0) return;
    const snap = this.getHealth();
    this.healthListeners.forEach((fn) => {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber error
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

  private seedCoreExpressAndFocus(): void {
    if (this.initialExpressSeeded || !isBrowserOnline()) return;
    this.initialExpressSeeded = true;
    const focusSym = useMarketStore.getState().focus;
    const expressTargets = Array.from(
      new Set([...CORE_EXPRESS_INDEX_SYMBOLS, ...(focusSym ? [focusSym] : [])])
    );
    void candleCache.seedBatch(expressTargets, true);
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
    if (!this.running || !isTabVisible() || !isBrowserOnline()) return;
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
      new Set([...CORE_EXPRESS_INDEX_SYMBOLS, ...topGainers, ...topLosers])
    );
    void candleCache.seedBatch(targets, false);
  }

  private async recoverMissedQuotesSnapshot(gen: number): Promise<void> {
    if (!isBrowserOnline()) return;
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
        this.emitEvent('sync');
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

  /**
   * TanStack Query v5 Window Focus Revalidation:
   * When user returns after >30s away (and online with valid token), revalidates quotes & chain.
   */
  private handleVisibilityChange = (): void => {
    if (!this.running || typeof document === 'undefined') return;

    if (document.visibilityState === 'visible') {
      const now = Date.now();
      const elapsed = now - this.lastVisibleAt;
      this.lastVisibleAt = now;

      const status = useMarketStore.getState().connectionStatus;
      if (status === 'no-token' || !isBrowserOnline()) {
        return;
      }

      if (elapsed >= VISIBILITY_STALE_THRESHOLD_MS) {
        this.emitEvent('stale');
        void this.recoverMissedQuotesSnapshot(this.bootGeneration);
        void optionsAtmApi.fetchAtmQuotes(true);
        void optionChainService.refreshMarket(true);
        if (!sseStream.isConnected()) {
          void sseStream.connect();
        }
      }
    } else {
      this.lastVisibleAt = Date.now();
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
        if (!this.initialExpressSeeded) {
          this.seedCoreExpressAndFocus();
        }
        if (
          (this.hasConnectedOnce &&
            (previous === 'disconnected' || previous === 'error')) ||
          useMarketStore.getState().liveQuoteCount === 0
        ) {
          void this.recoverMissedQuotesSnapshot(gen);
          void optionsAtmApi.fetchAtmQuotes(true);
          void optionChainService.refreshMarket(true);
        }
        this.hasConnectedOnce = true;
        this.emitEvent('ready');
      }
    });

    const unsubTick = sseStream.onTick((ts) => {
      if (!this.running || this.bootGeneration !== gen) return;
      useMarketStore.getState().setLastTickAt(ts);
    });

    const unsubFocus = useMarketStore.subscribe((state, prevState) => {
      if (!this.running || this.bootGeneration !== gen) return;
      if (state.focus && state.focus !== prevState.focus) {
        void candleCache.seedSymbol(state.focus, undefined, true);
      }
    });

    const unsubUniverse = universeStore.subscribe(() => {
      if (!this.running || this.bootGeneration !== gen) return;
      candleCache.registerInstrumentKeys(universeStore.getAllStocks());
      this.notifyHealthListeners();
      this.emitEvent('sync');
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

    if (typeof document !== 'undefined' && !this.visibilityListenerAttached) {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
      this.visibilityListenerAttached = true;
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
    this.initialExpressSeeded = false;
    this.prevSseStatus = 'connecting';

    const forceFresh = this.forceNextBoot;
    this.forceNextBoot = false;

    const gen = this.bootGeneration;
    const ac = new AbortController();
    this.bootAbortController = ac;

    // Ensure session clock is verified on start
    this.configureSessionPredicate(isMarketSessionTime);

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
      const statusRes = await fetchBackendStatus(signal, true);
      if (!this.running || this.bootGeneration !== gen || signal.aborted) {
        return;
      }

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

      if (statusRes.ok) {
        const initialQuotes = await fetchLiveQuotes(signal, forceFresh);
        if (!this.running || this.bootGeneration !== gen || signal.aborted) {
          return;
        }

        if (Object.keys(initialQuotes).length > 0) {
          useMarketStore.getState().updateBatchQuotes(initialQuotes, false);
          candleCache.ingestQuoteBatch(initialQuotes);
          this.scheduleTopMoverCandleSeeds(initialQuotes);
          this.emitEvent('sync');
        }
      }

      sseStream.start();
      optionsAtmApi.startAtmPolling();
      optionChainService.startPolling();

      if (forceFresh && statusRes.ok) {
        void optionsAtmApi.fetchAtmQuotes(true);
        void optionChainService.refreshMarket(true);
      }

      if (statusRes.ok) {
        this.seedCoreExpressAndFocus();
      }
      this.notifyHealthListeners();
      this.emitEvent('ready');
    } catch (err: unknown) {
      if (isAbortError(err)) return;
      if (!this.running || this.bootGeneration !== gen) return;

      sseStream.start();
      optionsAtmApi.startAtmPolling();
      optionChainService.startPolling();
      this.notifyHealthListeners();
    }
  }

  public stop(): void {
    if (this.reconnectTimer !== null) {
      globalThis.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (!this.running) return;

    this.running = false;
    this.bootGeneration += 1;
    this.initialExpressSeeded = false;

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

    if (typeof document !== 'undefined' && this.visibilityListenerAttached) {
      document.removeEventListener(
        'visibilitychange',
        this.handleVisibilityChange
      );
      this.visibilityListenerAttached = false;
    }

    for (let i = 0; i < this.unsubscribers.length; i++) {
      try {
        this.unsubscribers[i]();
      } catch {
        // Isolate cleanup failures
      }
    }
    this.unsubscribers = [];

    sseStream.disconnect();
    optionsAtmApi.stopAtmPolling();
    optionChainService.stopPolling();
    this.notifyHealthListeners();
  }

  public reconnect(): void {
    this.stop();
    invalidateSharedFetchByTags([
      'quotes',
      'options',
      'status',
      'market',
      'chain',
    ]);
    this.forceNextBoot = true;
    this.reconnectTimer = globalThis.setTimeout(() => {
      this.reconnectTimer = null;
      this.start();
    }, 250);
  }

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
      atmLastErrorStatus: atmStatus.lastErrorStatus,
      optionChainLoaded: chainDiag.loaded,
      optionChainDate: chainDiag.marketDate,
      optionChainLastError: chainDiag.lastError,
      optionChainLastErrorStatus: chainDiag.lastErrorStatus,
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
export const subscribeDataHubEvents = (
  listener: HubEventListener
): (() => void) => dataHubCoordinator.subscribeEvents(listener);
export const configureDataHubSessionPredicate = (
  predicate: SessionActivePredicate
): void => dataHubCoordinator.configureSessionPredicate(predicate);