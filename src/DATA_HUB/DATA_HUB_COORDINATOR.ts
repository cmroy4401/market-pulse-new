// src/DATA_HUB/DATA_HUB_COORDINATOR.ts

import { ALL_MASTER_INDICES } from './MASTER_INDICES';
import { MASTER_STOCKS } from './MASTER_STOCKS';
import { universeStore } from './UNIVERSE_STORE';
import { fetchBackendStatus, fetchLiveQuotes } from './QUOTES_API';
import { sseStream } from './SSE_STREAM';
import { optionsAtmApi } from './OPTIONS_ATM_API';
import { optionChainService } from './OPTION_CHAIN_SERVICE';
import { candleCache } from './CANDLE_CACHE';
import { useMarketStore } from './MARKET_STORE';
import type { ConnectionStatus, Quote } from './MARKET_TYPES';

/**
 * ============================================================================
 * CENTRAL DATA HUB LIFECYCLE COORDINATOR
 * Single Responsibility: Deterministic Boot, Teardown, Reconnect Gap-Fill,
 * No-Token Fast Guard, and Read-Only Telemetry across all DATA_HUB services.
 * Zero UI, Zero Fake Data, React StrictMode Safe.
 * ============================================================================
 */

export interface DataHubHealthSnapshot {
  isRunning: boolean;
  bootedAt: number | null;
  connectionStatus: ConnectionStatus;
  lastTickAt: number | null;
  liveQuoteCount: number;
  sseLastMessageAt: number;
  atmCachedCount: number;
  atmLastFetchAt: number;
  atmLastError: string | null;
  optionChainLoaded: boolean;
  optionChainDate: string | null;
  universeSyncedToday: boolean;
  universeLastSyncedIst: string;
}

const CORE_EXPRESS_INDICES = [
  'NIFTY',
  'BANKNIFTY',
  'SENSEX',
  'FINNIFTY',
  'MIDCPNIFTY',
] as const;

const IST_OFFSET_MS = 330 * 60_000;
const PRE_OPEN_START_MIN = 9 * 60;      // 09:00 IST
const PRE_OPEN_END_MIN = 9 * 60 + 15;   // 09:15 IST
const UNIVERSE_CHECK_MS = 120_000;      // 2 min lightweight pre-open check
const MOVER_SEED_COOLDOWN_MS = 30_000;  // 30s throttle for background mover seeding
const RECONNECT_SYNC_COOLDOWN_MS = 5_000;

function getIstMinuteOfDay(nowMs = Date.now()): number {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

function isTabVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState === 'visible';
}

class DataHubCoordinator {
  private running = false;
  private bootedAt: number | null = null;
  private bootGeneration = 0;
  private bootAbortController: AbortController | null = null;
  private keysRegistered = false;

  private unsubscribers: Array<() => void> = [];
  private universeTimer: ReturnType<typeof setInterval> | null = null;
  private lastMoverSeedAt = 0;
  private lastReconnectSyncAt = 0;
  private hasConnectedOnce = false;
  private prevSseStatus: ConnectionStatus = 'disconnected';

  /**
   * Registers all canonical Upstox instrument keys into the shared candle cache once.
   */
  private ensureInstrumentKeysRegistered(): void {
    if (this.keysRegistered) return;
    candleCache.registerInstrumentKeys(ALL_MASTER_INDICES);
    candleCache.registerInstrumentKeys(MASTER_STOCKS);
    this.keysRegistered = true;
  }

  /**
   * Queues top active gainers & losers into the normal-lane candle seed pool
   * so Intraday Booster, Chart & AI Agents have warm 1m/5m buffers ready.
   */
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

    const targets = Array.from(new Set([...CORE_EXPRESS_INDICES, ...topGainers, ...topLosers]));
    void candleCache.seedBatch(targets, false);
  }

  /**
   * Reconnect Gap-Fill Recovery:
   * Fetches a fresh REST /api/quotes snapshot immediately after an SSE reconnect
   * so ticks missed during a brief drop are healed in both store & candle cache.
   */
  private async recoverMissedQuotesSnapshot(gen: number): Promise<void> {
    const now = Date.now();
    if (now - this.lastReconnectSyncAt < RECONNECT_SYNC_COOLDOWN_MS) return;
    this.lastReconnectSyncAt = now;

    try {
      const snapshot = await fetchLiveQuotes(this.bootAbortController?.signal, true);
      if (!this.running || this.bootGeneration !== gen) return;
      if (Object.keys(snapshot).length > 0) {
        useMarketStore.getState().updateBatchQuotes(snapshot);
        candleCache.ingestQuoteBatch(snapshot);
      }
    } catch {
      // Abort or transient network error — live SSE ticks will continue updating
    }
  }

  /**
   * Attaches SSE stream events to central store & candle cache cleanly.
   */
  private attachStreamBindings(gen: number): void {
    const unsubQuotes = sseStream.onQuotes((batch) => {
      if (!this.running || this.bootGeneration !== gen) return;
      useMarketStore.getState().updateBatchQuotes(batch);
      candleCache.ingestQuoteBatch(batch);
      this.scheduleTopMoverCandleSeeds(useMarketStore.getState().quotes);
    });

    const unsubStatus = sseStream.onStatusChange((status, error) => {
      if (!this.running || this.bootGeneration !== gen) return;
      const previous = this.prevSseStatus;
      this.prevSseStatus = status;

      useMarketStore.getState().setConnectionStatus(status, error);

      if (status === 'connected') {
        if (this.hasConnectedOnce && (previous === 'disconnected' || previous === 'error')) {
          void this.recoverMissedQuotesSnapshot(gen);
        }
        this.hasConnectedOnce = true;
      }
    });

    const unsubTick = sseStream.onTick((ts) => {
      if (!this.running || this.bootGeneration !== gen) return;
      useMarketStore.getState().setLastTickAt(ts);
    });

    this.unsubscribers.push(unsubQuotes, unsubStatus, unsubTick);
  }

  /**
   * Schedules daily 09:00–09:15 IST F&O lot-size & catalogue sync.
   */
  private startUniverseSyncScheduler(gen: number): void {
    this.stopUniverseSyncScheduler();
    void universeStore.syncFromCatalogue(false);

    this.universeTimer = setInterval(() => {
      if (!this.running || this.bootGeneration !== gen) return;
      const min = getIstMinuteOfDay();
      const inPreOpenWindow = min >= PRE_OPEN_START_MIN && min <= PRE_OPEN_END_MIN;
      if (inPreOpenWindow && !universeStore.isSyncedToday()) {
        void universeStore.syncFromCatalogue(true);
      }
    }, UNIVERSE_CHECK_MS);
  }

  private stopUniverseSyncScheduler(): void {
    if (this.universeTimer !== null) {
      clearInterval(this.universeTimer);
      this.universeTimer = null;
    }
  }

  /**
   * Idempotent Central Boot:
   * Safe under React StrictMode double-mounts; guarantees zero duplicate streams/pollers.
   */
  public start(): void {
    if (this.running) return;
    this.running = true;
    this.bootedAt = Date.now();
    this.bootGeneration += 1;
    this.hasConnectedOnce = false;
    this.prevSseStatus = 'connecting';

    const gen = this.bootGeneration;
    const ac = new AbortController();
    this.bootAbortController = ac;

    this.ensureInstrumentKeysRegistered();
    useMarketStore.getState().setConnectionStatus('connecting', null);

    // Pre-register SSE bindings before connecting
    this.attachStreamBindings(gen);

    // Start daily F&O lot-size catalogue sync
    this.startUniverseSyncScheduler(gen);

    void this.runOrderedBootSequence(gen, ac.signal);
  }

  private async runOrderedBootSequence(gen: number, signal: AbortSignal): Promise<void> {
    try {
      // Step 1: Check Backend Health & Token Status (/api/status)
      const statusRes = await fetchBackendStatus(signal);
      if (!this.running || this.bootGeneration !== gen || signal.aborted) return;

      // No-Token Fast Guard: stop immediately instead of spamming reconnect loops
      if (statusRes.ok && !statusRes.hasToken) {
        useMarketStore
          .getState()
          .setConnectionStatus(
            'no-token',
            statusRes.message || 'Upstox access token missing on backend'
          );
        return;
      }

      // Step 2: Fast REST Quotes Bootstrap (/api/quotes) for instant UI paint
      const initialQuotes = await fetchLiveQuotes(signal, false);
      if (!this.running || this.bootGeneration !== gen || signal.aborted) return;

      if (Object.keys(initialQuotes).length > 0) {
        useMarketStore.getState().updateBatchQuotes(initialQuotes);
        candleCache.ingestQuoteBatch(initialQuotes);
        this.scheduleTopMoverCandleSeeds(initialQuotes);
      }

      // Step 3: Boot Live Streams & Adaptive Option Pollers
      sseStream.start();
      optionsAtmApi.startAtmPolling();
      optionChainService.startPolling();

      // Step 4: Express-Lane Candle Seed for Core Indices
      void candleCache.seedBatch([...CORE_EXPRESS_INDICES], true);
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      if (!this.running || this.bootGeneration !== gen) return;

      // Backend may still be cold-starting — let SSE exponential backoff take over
      sseStream.start();
      optionsAtmApi.startAtmPolling();
      optionChainService.startPolling();
    }
  }

  /**
   * Clean Teardown: aborts in-flight boot calls, stops all pollers, closes SSE,
   * and unregisters all listeners cleanly.
   */
  public stop(): void {
    if (!this.running) return;
    this.running = false;
    this.bootGeneration += 1;

    if (this.bootAbortController) {
      this.bootAbortController.abort();
      this.bootAbortController = null;
    }

    this.stopUniverseSyncScheduler();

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
  }

  /**
   * Manual / Auto-Healer Hard Reconnect (used by WS Status Badge, Alert Bell & Doctor Agent).
   */
  public reconnect(): void {
    this.stop();
    globalThis.setTimeout(() => {
      this.start();
    }, 250);
  }

  /**
   * Read-only diagnostic snapshot for Alert Bell & System Doctor Agent.
   */
  public getHealth(): DataHubHealthSnapshot {
    const storeState = useMarketStore.getState();
    const atmStatus = optionsAtmApi.getStatus();
    const cachedChain = optionChainService.getCachedMarket();

    return {
      isRunning: this.running,
      bootedAt: this.bootedAt,
      connectionStatus: storeState.connectionStatus,
      lastTickAt: storeState.lastTickAt,
      liveQuoteCount: storeState.liveQuoteCount,
      sseLastMessageAt: sseStream.getLastMessageAt(),
      atmCachedCount: atmStatus.totalCached,
      atmLastFetchAt: atmStatus.lastFetchAt,
      atmLastError: atmStatus.lastError,
      optionChainLoaded: cachedChain !== null,
      optionChainDate: cachedChain?.date ?? null,
      universeSyncedToday: universeStore.isSyncedToday(),
      universeLastSyncedIst: universeStore.getLastSyncedTimeIst(),
    };
  }
}

export const dataHubCoordinator = new DataHubCoordinator();

// Clean Functional Exports for App.tsx, Header Badges & Agents
export const startDataHub = (): void => dataHubCoordinator.start();
export const stopDataHub = (): void => dataHubCoordinator.stop();
export const reconnectDataHub = (): void => dataHubCoordinator.reconnect();
export const getDataHubHealth = (): DataHubHealthSnapshot => dataHubCoordinator.getHealth();