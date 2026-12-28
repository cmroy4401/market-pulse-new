// src/DATA_HUB/DATA_HUB_COORDINATOR.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/DATA_HUB_COORDINATOR.ts — STEP 01 (FILE 18/19)
 * SINGLE BOOT / TEARDOWN ORCHESTRATOR, SSE+REST FALLBACK & ADAPTIVE SCHEDULERS
 * ============================================================================
 *
 * Single Responsibility:
 *   Serve as the single lifecycle conductor for the entire `src/DATA_HUB/`
 *   layer so `src/App.tsx` calls only `startDataHub()` / `stopDataHub()` and
 *   no UI tab ever spawns duplicate timers, streams, or bootstrap fetches:
 *     - React 19 StrictMode-safe ref-counted boot lifecycle (`activeRefCount`)
 *       with a 150ms deferred teardown grace window preventing rapid
 *       mount -> unmount -> remount socket churn.
 *     - 4-phase boot orchestration:
 *         1. Concurrent `/api/instruments` universe sync + `/api/status` health.
 *         2. Live `/api/stream` SSE wiring into `marketStore` + parallel fast
 *            initial `/api/quotes` & `/api/options/atm` seed.
 *         3. Non-overlapping recursive `setTimeout` schedulers: REST quote
 *            fallback (auto-engages ONLY when SSE is down/stale; 0 REST quote
 *            polls while SSE is `open`), `/api/status` health check, ATM
 *            safety sync, and optional `/api/market` Schema-1 snapshot sync.
 *         4. Core benchmark index (`NIFTY`, `BANKNIFTY`, `FINNIFTY`,
 *            `MIDCPNIFTY`, `SENSEX`) `5m` candle warmup via `candleCache`.
 *     - Visibility & network wake orchestration (pauses background schedulers
 *       when tab is hidden; triggers instant catch-up on foreground / `online`).
 *     - Lightweight `1s` tick-flash expiry sweeper, IST midnight session
 *       rollover guard, manual `refreshDataHubNow()`, and tear-free
 *       diagnostics snapshots for `PROFILE_PAGE`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./API_CONFIG`, `./REQUEST_CACHE`, `./MARKET_TYPES`,
 *              `./UNIVERSE_STORE`, `./QUOTES_API`, `./SSE_STREAM`,
 *              `./OPTIONS_ATM_API`, `./OPTION_CHAIN_SERVICE`,
 *              `./CANDLE_CACHE`, `./MARKET_STORE`.
 *   - Exports: `DATA_HUB_DEFAULTS`, `DataHubBootOptions`,
 *              `DataHubRefreshOptions`, `DataHubRefreshResult`,
 *              `DataHubDiagnosticsSnapshot`, `DataHubCoordinatorInstance`,
 *              `createDataHubCoordinator`, `dataHubCoordinator`,
 *              `startDataHub`, `stopDataHub`, `reconnectDataHub`,
 *              `refreshDataHubNow`, `getDataHubDiagnostics`,
 *              `subscribeDataHub`.
 *   - State:   Shared lazy singleton `dataHubCoordinator` holding ref-count,
 *              lifecycle state, non-overlapping timer handles, SSE/DOM
 *              unsubscribe disposers, and diagnostics counters (zero network
 *              or timer side effects until `startDataHub()` is called).
 *
 * Connected Modules:
 *   - Imports: `./API_CONFIG`, `./REQUEST_CACHE`, `./MARKET_TYPES`,
 *              `./UNIVERSE_STORE`, `./QUOTES_API`, `./SSE_STREAM`,
 *              `./OPTIONS_ATM_API`, `./OPTION_CHAIN_SERVICE`,
 *              `./CANDLE_CACHE`, `./MARKET_STORE`
 *   - Used by: `src/DATA_HUB/index.ts`, `src/App.tsx`, `HEADER_SHELL/`,
 *              `PROFILE_PAGE/`, and `AI_AGENTS/` via `@/DATA_HUB`.
 * ============================================================================
 */

import { API_ENDPOINTS, API_TIMEOUTS } from './API_CONFIG';
import { cachedGetJson, isRequestCacheError } from './REQUEST_CACHE';
import type { ConnectionStatus, SseConnectionState } from './MARKET_TYPES';
import { isPlainRecord } from './MARKET_TYPES';
import * as UniverseStore from './UNIVERSE_STORE';
import * as QuotesApi from './QUOTES_API';
import * as SseStreamModule from './SSE_STREAM';
import type {
  NormalizedSseAtm,
  NormalizedSseShutdown,
  NormalizedSseSnapshot,
  NormalizedSseStatus,
  NormalizedSseTicks,
  SseStreamError,
} from './SSE_STREAM';
import {
  classifyOptionsError,
  fetchAllAtmPremiums,
  getTodayIstDateKey,
  invalidateOptionsAtmCache,
} from './OPTIONS_ATM_API';
import {
  invalidateOptionChainService,
  optionChainService,
} from './OPTION_CHAIN_SERVICE';
import { candleCache, invalidateCandleCache } from './CANDLE_CACHE';
import { marketStore } from './MARKET_STORE';
import type {
  DataHubLifecycleState,
  MarketAvailabilityBanner,
  MarketServerStatusSummary,
  MarketStoreApi,
} from './MARKET_STORE';

/** Adaptive scheduler intervals, warmup targets, and StrictMode teardown budgets. */
export const DATA_HUB_DEFAULTS = Object.freeze({
  UNMOUNT_GRACE_MS: 150,
  REST_FALLBACK_OPEN_MS: 5_000,
  REST_FALLBACK_CLOSED_MS: 20_000,
  STATUS_POLL_OPEN_MS: 30_000,
  STATUS_POLL_CLOSED_MS: 90_000,
  ATM_SYNC_OPEN_MS: 60_000,
  ATM_SYNC_CLOSED_MS: 5 * 60_000,
  MARKET_SNAPSHOT_OPEN_MS: 45_000,
  MARKET_SNAPSHOT_CLOSED_MS: 5 * 60_000,
  FLASH_SWEEP_MS: 1_000,
  FLASH_MAX_AGE_MS: 1_500,
  WARMUP_CORE_SYMBOLS: Object.freeze([
    'NIFTY',
    'BANKNIFTY',
    'FINNIFTY',
    'MIDCPNIFTY',
    'SENSEX',
  ] as readonly string[]),
} as const);

export interface DataHubBootOptions {
  /** Seed `/api/quotes` & `/api/options/atm` in parallel with SSE connect (default: `true`). */
  readonly seedInitialRest?: boolean;
  /** Warm Core 5 index `5m` candles via `candleCache` after boot (default: `true`). */
  readonly warmupCoreCandles?: boolean;
  /** Hydrate `/api/market` Schema-1 option-chain snapshot in background (default: `true`). */
  readonly syncOptionChainSnapshot?: boolean;
  /** Pause background schedulers while browser tab is hidden (default: `true`). */
  readonly pauseWhenHidden?: boolean;
  /** StrictMode unmount grace period in ms (default: `150`). */
  readonly unmountGraceMs?: number;
  /** Optional custom `MarketStoreApi` instance (defaults to shared `marketStore`). */
  readonly store?: MarketStoreApi;
}

export interface DataHubRefreshOptions {
  readonly includeUniverse?: boolean;
  readonly includeQuotes?: boolean;
  readonly includeAtm?: boolean;
  readonly includeStatus?: boolean;
  readonly includeOptionChain?: boolean;
  readonly forceRefresh?: boolean;
}

export interface DataHubRefreshResult {
  readonly startedAt: number;
  readonly finishedAt: number;
  readonly durationMs: number;
  readonly universeOk: boolean | null;
  readonly statusOk: boolean | null;
  readonly quotesOk: boolean | null;
  readonly atmOk: boolean | null;
  readonly optionChainOk: boolean | null;
}

export interface DataHubDiagnosticsSnapshot {
  readonly version: number;
  readonly lifecycle: DataHubLifecycleState;
  readonly activeRefCount: number;
  readonly sseState: SseConnectionState;
  readonly connectionStatus: ConnectionStatus;
  readonly marketOpen: boolean | null;
  readonly restFallbackActive: boolean;
  readonly tabHidden: boolean;
  readonly online: boolean;
  readonly sessionDate: string;
  readonly bootedAt: number | null;
  readonly lastBootDurationMs: number | null;
  readonly lastStatusSyncAt: number | null;
  readonly lastRestFallbackAt: number | null;
  readonly lastAtmSyncAt: number | null;
  readonly lastMarketSyncAt: number | null;
  readonly quotesCount: number;
  readonly atmCount: number;
  readonly cachedOptionBundles: number;
  readonly cachedCandleSeries: number;
  readonly queuedCandleWarmups: number;
  readonly availability: MarketAvailabilityBanner | null;
}

export interface DataHubCoordinatorInstance {
  start: (options?: DataHubBootOptions) => () => void;
  stop: (options?: { readonly force?: boolean }) => void;
  reconnect: (options?: { readonly resetCursor?: boolean }) => void;
  refreshNow: (options?: DataHubRefreshOptions) => Promise<DataHubRefreshResult>;
  getDiagnostics: () => Readonly<DataHubDiagnosticsSnapshot>;
  subscribe: (listener: () => void) => () => void;
}

interface ResolvedStreamHandle {
  connect: () => void;
  disconnect: () => void;
  reconnect?: (opts?: { readonly resetCursor?: boolean }) => void;
  getState?: () => SseConnectionState;
  subscribe: (handlers: {
    readonly onSnapshot?: (s: NormalizedSseSnapshot) => void;
    readonly onTicks?: (t: NormalizedSseTicks) => void;
    readonly onAtm?: (a: NormalizedSseAtm) => void;
    readonly onStatus?: (st: NormalizedSseStatus) => void;
    readonly onShutdown?: (sh: NormalizedSseShutdown) => void;
    readonly onError?: (err: SseStreamError) => void;
    readonly onStateChange?: (state: SseConnectionState) => void;
  }) => () => void;
}

function resolveSharedStream(): ResolvedStreamHandle | null {
  const mod = SseStreamModule as Record<string, unknown>;
  const candidate =
    mod.marketStream ?? mod.sseStream ?? mod.default ?? null;
  if (
    candidate &&
    typeof candidate === 'object' &&
    typeof (candidate as ResolvedStreamHandle).connect === 'function' &&
    typeof (candidate as ResolvedStreamHandle).disconnect === 'function' &&
    typeof (candidate as ResolvedStreamHandle).subscribe === 'function'
  ) {
    return candidate as ResolvedStreamHandle;
  }
  return null;
}

async function runUniverseSyncSafe(forceRefresh = false): Promise<boolean> {
  const mod = UniverseStore as Record<string, unknown>;
  const fn =
    mod.syncUniverseFromServer ??
    mod.syncUniverseFromBackend ??
    mod.syncUniverse ??
    mod.refreshUniverse ??
    mod.loadUniverse;
  if (typeof fn === 'function') {
    await (fn as (opts?: { forceRefresh?: boolean }) => Promise<unknown>)({
      forceRefresh,
    });
    return true;
  }
  return false;
}

async function fetchQuotesSnapshotSafe(
  forceRefresh = false
): Promise<{
  readonly quotes: Readonly<Record<string, import('./MARKET_TYPES').Quote>>;
  readonly date?: string;
  readonly revision?: number;
  readonly at?: number;
  readonly marketOpen?: boolean;
} | null> {
  const mod = QuotesApi as Record<string, unknown>;
  const fn = mod.fetchAllQuotes ?? mod.fetchQuotes;
  if (typeof fn === 'function') {
    const res = await (
      fn as (opts?: { forceRefresh?: boolean }) => Promise<Record<string, unknown>>
    )({ forceRefresh });
    if (isPlainRecord(res) && isPlainRecord(res.quotes)) {
      return {
        quotes: res.quotes as Readonly<
          Record<string, import('./MARKET_TYPES').Quote>
        >,
        date: typeof res.date === 'string' ? res.date : undefined,
        revision: typeof res.revision === 'number' ? res.revision : undefined,
        at: typeof res.at === 'number' ? res.at : undefined,
        marketOpen:
          typeof res.marketOpen === 'boolean' ? res.marketOpen : undefined,
      };
    }
  }
  return null;
}

function normalizeServerStatusPayload(
  raw: unknown,
  fetchedAt: number
): MarketServerStatusSummary | null {
  if (!isPlainRecord(raw)) {
    return null;
  }

  const providerObj = isPlainRecord(raw.provider) ? raw.provider : null;
  const countsObj = isPlainRecord(raw.counts) ? raw.counts : null;
  const marketCacheObj = isPlainRecord(raw.marketCache) ? raw.marketCache : null;
  const marketCacheSummary =
    marketCacheObj && isPlainRecord(marketCacheObj.summary)
      ? marketCacheObj.summary
      : null;
  const cacheObj = isPlainRecord(raw.cache) ? raw.cache : null;
  const streamObj = isPlainRecord(raw.stream) ? raw.stream : null;

  const rawConn = String(
    raw.connectionStatus ??
      providerObj?.connectionStatus ??
      (raw.ok ? 'live' : 'disconnected')
  ).toLowerCase();

  let connectionStatus: ConnectionStatus = 'disconnected';
  if (
    rawConn === 'live' ||
    rawConn === 'connected' ||
    rawConn === 'streaming'
  ) {
    connectionStatus = 'live';
  } else if (rawConn === 'warming' || rawConn === 'connecting') {
    connectionStatus = 'connecting';
  } else if (rawConn === 'no-token') {
    connectionStatus = 'no-token';
  } else if (rawConn === 'token-expired') {
    connectionStatus = 'token-expired';
  } else if (rawConn === 'shutting-down') {
    connectionStatus = 'shutting-down';
  }

  const marketOpen =
    typeof raw.marketOpen === 'boolean'
      ? raw.marketOpen
      : typeof providerObj?.marketOpen === 'boolean'
        ? providerObj.marketOpen
        : null;

  const quotesCount =
    typeof countsObj?.quotes === 'number'
      ? countsObj.quotes
      : typeof marketCacheSummary?.quotesCount === 'number'
        ? marketCacheSummary.quotesCount
        : typeof cacheObj?.quotesCount === 'number'
          ? cacheObj.quotesCount
          : typeof raw.quotesCount === 'number'
            ? raw.quotesCount
            : 0;

  const atmCount =
    typeof countsObj?.atmPremiums === 'number'
      ? countsObj.atmPremiums
      : typeof marketCacheSummary?.atmPremiumsCount === 'number'
        ? marketCacheSummary.atmPremiumsCount
        : typeof cacheObj?.atmPremiumsCount === 'number'
          ? cacheObj.atmPremiumsCount
          : typeof raw.atmCount === 'number'
            ? raw.atmCount
            : 0;

  const sseClients =
    typeof countsObj?.sseClients === 'number'
      ? countsObj.sseClients
      : typeof streamObj?.sseClients === 'number'
        ? streamObj.sseClients
        : typeof streamObj?.activeClients === 'number'
          ? streamObj.activeClients
          : typeof raw.sseClients === 'number'
            ? raw.sseClients
            : null;

  const uptimeSec =
    typeof raw.uptimeSec === 'number'
      ? raw.uptimeSec
      : typeof raw.uptime === 'number'
        ? Math.floor(raw.uptime)
        : null;

  const serverDate =
    typeof raw.date === 'string'
      ? raw.date
      : typeof cacheObj?.date === 'string'
        ? cacheObj.date
        : null;

  return Object.freeze({
    ok: raw.ok !== false,
    connectionStatus,
    marketOpen,
    quotesCount,
    atmCount,
    sseClients,
    uptimeSec,
    serverDate,
    fetchedAt,
    raw: raw as Readonly<Record<string, unknown>>,
  });
}

function classifyHttpErrorToBanner(error: unknown): MarketAvailabilityBanner {
  const now = Date.now();
  if (isRequestCacheError(error)) {
    const code = error.serverCode?.toUpperCase() ?? error.code;
    if (code === 'NO_UPSTOX_TOKEN') {
      return Object.freeze({
        kind: 'no-token',
        code,
        message: error.message,
        retryable: false,
        retryAfterMs: null,
        at: now,
      });
    }
    if (code === 'TOKEN_EXPIRED') {
      return Object.freeze({
        kind: 'token-expired',
        code,
        message: error.message,
        retryable: false,
        retryAfterMs: null,
        at: now,
      });
    }
    if (code === 'SERVER_SHUTTING_DOWN') {
      return Object.freeze({
        kind: 'shutting-down',
        code,
        message: error.message,
        retryable: true,
        retryAfterMs: error.retryAfterMs ?? 3_000,
        at: now,
      });
    }
    if (error.status === 429) {
      return Object.freeze({
        kind: 'rate-limited',
        code,
        message: error.message,
        retryable: true,
        retryAfterMs: error.retryAfterMs ?? 3_000,
        at: now,
      });
    }
    if (error.status === 503) {
      return Object.freeze({
        kind: 'warming',
        code,
        message: error.message,
        retryable: true,
        retryAfterMs: error.retryAfterMs ?? 3_000,
        at: now,
      });
    }
    if (error.code === 'NETWORK_ERROR' || error.code === 'TIMEOUT') {
      return Object.freeze({
        kind: 'offline',
        code,
        message: error.message,
        retryable: true,
        retryAfterMs: error.retryAfterMs ?? 3_000,
        at: now,
      });
    }
  }

  return Object.freeze({
    kind: 'error',
    code: 'DATA_HUB_ERROR',
    message:
      error instanceof Error && error.message
        ? error.message
        : 'Market data sync error.',
    retryable: true,
    retryAfterMs: 3_000,
    at: now,
  });
}

function readBrowserHidden(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  return document.visibilityState === 'hidden';
}

function readBrowserOnline(): boolean {
  if (typeof navigator === 'undefined') {
    return true;
  }
  return navigator.onLine !== false;
}
/**
 * Creates one isolated `DataHubCoordinatorInstance` orchestrating SSE live
 * streaming, automatic REST fallback polling, adaptive background syncs,
 * IST rollover resets, and Core Index candle warmup.
 */
export function createDataHubCoordinator(
  defaultOptions?: DataHubBootOptions
): DataHubCoordinatorInstance {
  const store = defaultOptions?.store ?? marketStore;

  let activeRefCount = 0;
  let version = 1;
  let running = false;
  let bootSeq = 0;

  let unmountGraceTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  let restFallbackTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  let statusPollTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  let atmSyncTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  let marketSyncTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  let flashSweepTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

  let restFallbackActive = false;
  let tabHidden = readBrowserHidden();
  let online = readBrowserOnline();

  let bootedAt: number | null = null;
  let lastBootDurationMs: number | null = null;
  let lastStatusSyncAt: number | null = null;
  let lastRestFallbackAt: number | null = null;
  let lastAtmSyncAt: number | null = null;
  let lastMarketSyncAt: number | null = null;

  let currentOpts: Required<
    Pick<
      DataHubBootOptions,
      | 'seedInitialRest'
      | 'warmupCoreCandles'
      | 'syncOptionChainSnapshot'
      | 'pauseWhenHidden'
      | 'unmountGraceMs'
    >
  > = {
    seedInitialRest: defaultOptions?.seedInitialRest !== false,
    warmupCoreCandles: defaultOptions?.warmupCoreCandles !== false,
    syncOptionChainSnapshot: defaultOptions?.syncOptionChainSnapshot !== false,
    pauseWhenHidden: defaultOptions?.pauseWhenHidden !== false,
    unmountGraceMs: Math.max(
      0,
      Math.floor(
        defaultOptions?.unmountGraceMs ?? DATA_HUB_DEFAULTS.UNMOUNT_GRACE_MS
      )
    ),
  };

  let unsubscribeStream: (() => void) | null = null;
  let detachDomListeners: (() => void) | null = null;
  let inFlightRefresh: Promise<DataHubRefreshResult> | null = null;

  const listeners = new Set<() => void>();
  let cachedDiagnostics: Readonly<DataHubDiagnosticsSnapshot> =
    buildDiagnostics();

  function buildDiagnostics(): Readonly<DataHubDiagnosticsSnapshot> {
    const st = store.getState();
    const ocSnap = optionChainService.getSnapshot();
    const cSnap = candleCache.getSnapshot();

    return Object.freeze({
      version,
      lifecycle: st.lifecycle,
      activeRefCount,
      sseState: st.sseState,
      connectionStatus: st.connectionStatus,
      marketOpen: st.marketOpen,
      restFallbackActive,
      tabHidden,
      online,
      sessionDate: st.sessionDate,
      bootedAt,
      lastBootDurationMs,
      lastStatusSyncAt,
      lastRestFallbackAt,
      lastAtmSyncAt,
      lastMarketSyncAt,
      quotesCount: st.quotesCount,
      atmCount: st.atmCount,
      cachedOptionBundles: ocSnap.cachedBundleCount,
      cachedCandleSeries: cSnap.stats.cachedSeriesCount,
      queuedCandleWarmups: cSnap.stats.queuedWarmups,
      availability: st.availability,
    });
  }

  function emit(): void {
    version += 1;
    cachedDiagnostics = buildDiagnostics();
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  function clearTimer(
    ref: ReturnType<typeof globalThis.setTimeout> | null
  ): null {
    if (ref !== null) {
      globalThis.clearTimeout(ref);
    }
    return null;
  }

  function clearAllSchedulers(): void {
    restFallbackTimer = clearTimer(restFallbackTimer);
    statusPollTimer = clearTimer(statusPollTimer);
    atmSyncTimer = clearTimer(atmSyncTimer);
    marketSyncTimer = clearTimer(marketSyncTimer);
    flashSweepTimer = clearTimer(flashSweepTimer);
    restFallbackActive = false;
  }

  function isPausedForBackground(): boolean {
    return (currentOpts.pauseWhenHidden && tabHidden) || !online;
  }

  function checkIstSessionRollover(): void {
    const today = getTodayIstDateKey();
    const st = store.getState();
    if (today > st.sessionDate) {
      st.resetSession(today);
      invalidateOptionsAtmCache();
      invalidateOptionChainService();
      invalidateCandleCache();
    }
  }

  async function syncServerStatus(forceRefresh = false): Promise<boolean> {
    const activeBoot = bootSeq;
    try {
      const res = await cachedGetJson<Record<string, unknown>>(
        API_ENDPOINTS.STATUS,
        {
          query: { compact: 1 },
          ttlMs: 10_000,
          staleWhileRevalidateMs: 25_000,
          timeoutMs: API_TIMEOUTS.DEFAULT,
          forceRefresh,
          tags: ['status'],
        }
      );

      if (!running || bootSeq !== activeBoot) {
        return false;
      }

      const summary = normalizeServerStatusPayload(res.data, res.fetchedAt);
      if (summary) {
        store.getState().setServerStatus(summary);
        lastStatusSyncAt = res.fetchedAt;
        emit();
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  async function syncQuotesViaRest(forceRefresh = false): Promise<boolean> {
    const activeBoot = bootSeq;
    try {
      const result = await fetchQuotesSnapshotSafe(forceRefresh);
      if (!result || !running || bootSeq !== activeBoot) {
        return false;
      }
      store.getState().applyQuotesSnapshot({
        quotes: result.quotes,
        date: result.date,
        revision: result.revision,
        at: result.at,
        marketOpen: result.marketOpen,
        replace: false,
      });
      lastRestFallbackAt = Date.now();
      emit();
      return true;
    } catch (err) {
      if (running && bootSeq === activeBoot && store.getState().quotesCount === 0) {
        store.getState().setAvailability(classifyHttpErrorToBanner(err));
      }
      return false;
    }
  }

  async function syncAtmViaRest(forceRefresh = false): Promise<boolean> {
    const activeBoot = bootSeq;
    try {
      const result = await fetchAllAtmPremiums({ forceRefresh });
      if (!running || bootSeq !== activeBoot) {
        return false;
      }
      store.getState().applyAtmSnapshot({
        atmPremiums: result.atmPremiums,
        date: result.date,
        at: result.at,
        replace: false,
      });
      lastAtmSyncAt = result.fetchedAt;
      emit();
      return true;
    } catch (err) {
      if (!running || bootSeq !== activeBoot) {
        return false;
      }
      const info = classifyOptionsError(err);
      if (info.state === 'no-token' || info.state === 'token-expired') {
        store.getState().setAvailability({
          kind: info.state,
          code: info.serverCode ?? info.state.toUpperCase(),
          message: info.message,
          retryable: false,
          retryAfterMs: null,
          at: Date.now(),
        });
      }
      return false;
    }
  }

  async function syncOptionChainSnapshotSafe(
    forceRefresh = false
  ): Promise<boolean> {
    if (!currentOpts.syncOptionChainSnapshot) {
      return false;
    }
    try {
      await optionChainService.loadMarketSnapshot({
        compact: true,
        forceRefresh,
      });
      lastMarketSyncAt = Date.now();
      emit();
      return true;
    } catch {
      return false;
    }
  }

  function scheduleRestFallback(): void {
    restFallbackTimer = clearTimer(restFallbackTimer);
    if (!running || !restFallbackActive || isPausedForBackground()) {
      return;
    }

    const delay =
      store.getState().marketOpen === false
        ? DATA_HUB_DEFAULTS.REST_FALLBACK_CLOSED_MS
        : DATA_HUB_DEFAULTS.REST_FALLBACK_OPEN_MS;

    const myBoot = bootSeq;
    restFallbackTimer = globalThis.setTimeout(() => {
      restFallbackTimer = null;
      if (!running || myBoot !== bootSeq || !restFallbackActive) {
        return;
      }
      checkIstSessionRollover();
      void syncQuotesViaRest(false).finally(() => {
        if (running && myBoot === bootSeq && restFallbackActive) {
          scheduleRestFallback();
        }
      });
    }, delay);
  }

  function setRestFallbackMode(active: boolean): void {
    if (restFallbackActive === active) {
      return;
    }
    restFallbackActive = active;
    if (active) {
      store.getState().setLifecycle('degraded');
      scheduleRestFallback();
    } else {
      restFallbackTimer = clearTimer(restFallbackTimer);
      if (running) {
        store.getState().setLifecycle('running');
      }
    }
    emit();
  }

  function scheduleStatusPoll(): void {
    statusPollTimer = clearTimer(statusPollTimer);
    if (!running || isPausedForBackground()) {
      return;
    }

    const delay =
      store.getState().marketOpen === false
        ? DATA_HUB_DEFAULTS.STATUS_POLL_CLOSED_MS
        : DATA_HUB_DEFAULTS.STATUS_POLL_OPEN_MS;

    const myBoot = bootSeq;
    statusPollTimer = globalThis.setTimeout(() => {
      statusPollTimer = null;
      if (!running || myBoot !== bootSeq) {
        return;
      }
      checkIstSessionRollover();
      void syncServerStatus(false).finally(() => {
        if (running && myBoot === bootSeq) {
          scheduleStatusPoll();
        }
      });
    }, delay);
  }

  function scheduleAtmSync(): void {
    atmSyncTimer = clearTimer(atmSyncTimer);
    if (!running || isPausedForBackground()) {
      return;
    }

    const delay =
      store.getState().marketOpen === false
        ? DATA_HUB_DEFAULTS.ATM_SYNC_CLOSED_MS
        : DATA_HUB_DEFAULTS.ATM_SYNC_OPEN_MS;

    const myBoot = bootSeq;
    atmSyncTimer = globalThis.setTimeout(() => {
      atmSyncTimer = null;
      if (!running || myBoot !== bootSeq) {
        return;
      }
      void syncAtmViaRest(false).finally(() => {
        if (running && myBoot === bootSeq) {
          scheduleAtmSync();
        }
      });
    }, delay);
  }

  function scheduleMarketSnapshotSync(): void {
    marketSyncTimer = clearTimer(marketSyncTimer);
    if (
      !running ||
      !currentOpts.syncOptionChainSnapshot ||
      isPausedForBackground()
    ) {
      return;
    }

    const delay =
      store.getState().marketOpen === false
        ? DATA_HUB_DEFAULTS.MARKET_SNAPSHOT_CLOSED_MS
        : DATA_HUB_DEFAULTS.MARKET_SNAPSHOT_OPEN_MS;

    const myBoot = bootSeq;
    marketSyncTimer = globalThis.setTimeout(() => {
      marketSyncTimer = null;
      if (!running || myBoot !== bootSeq) {
        return;
      }
      void syncOptionChainSnapshotSafe(false).finally(() => {
        if (running && myBoot === bootSeq) {
          scheduleMarketSnapshotSync();
        }
      });
    }, delay);
  }

  function scheduleFlashSweep(): void {
    flashSweepTimer = clearTimer(flashSweepTimer);
    if (!running || tabHidden) {
      return;
    }

    const myBoot = bootSeq;
    flashSweepTimer = globalThis.setTimeout(() => {
      flashSweepTimer = null;
      if (!running || myBoot !== bootSeq || tabHidden) {
        return;
      }
      store.getState().clearExpiredFlashes(DATA_HUB_DEFAULTS.FLASH_MAX_AGE_MS);
      scheduleFlashSweep();
    }, DATA_HUB_DEFAULTS.FLASH_SWEEP_MS);
  }

  function resumeAllSchedulers(): void {
    if (!running || isPausedForBackground()) {
      return;
    }
    if (restFallbackActive) {
      scheduleRestFallback();
    }
    scheduleStatusPoll();
    scheduleAtmSync();
    scheduleMarketSnapshotSync();
    scheduleFlashSweep();
  }

  function attachBrowserListeners(): void {
    if (detachDomListeners || typeof window === 'undefined') {
      return;
    }

    const onVisibilityChange = (): void => {
      tabHidden = readBrowserHidden();
      if (tabHidden) {
        restFallbackTimer = clearTimer(restFallbackTimer);
        statusPollTimer = clearTimer(statusPollTimer);
        atmSyncTimer = clearTimer(atmSyncTimer);
        marketSyncTimer = clearTimer(marketSyncTimer);
        flashSweepTimer = clearTimer(flashSweepTimer);
      } else if (running) {
        checkIstSessionRollover();
        void syncServerStatus(false);
        if (restFallbackActive) {
          void syncQuotesViaRest(false);
        }
        resumeAllSchedulers();
      }
      emit();
    };

    const onOnline = (): void => {
      online = true;
      if (running) {
        const stream = resolveSharedStream();
        const streamState = stream?.getState?.();
        if (stream && streamState !== 'open' && streamState !== 'connecting') {
          stream.reconnect?.({ resetCursor: false });
        }
        void syncServerStatus(false);
        void syncQuotesViaRest(false);
        resumeAllSchedulers();
      }
      emit();
    };

    const onOffline = (): void => {
      online = false;
      store.getState().setAvailability({
        kind: 'offline',
        code: 'BROWSER_OFFLINE',
        message: 'Device is offline; live market updates will resume automatically.',
        retryable: true,
        retryAfterMs: null,
        at: Date.now(),
      });
      restFallbackTimer = clearTimer(restFallbackTimer);
      statusPollTimer = clearTimer(statusPollTimer);
      atmSyncTimer = clearTimer(atmSyncTimer);
      marketSyncTimer = clearTimer(marketSyncTimer);
      emit();
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    detachDomListeners = () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      detachDomListeners = null;
    };
  }
  function wireSseStream(): void {
    const stream = resolveSharedStream();
    if (!stream) {
      setRestFallbackMode(true);
      return;
    }

    if (unsubscribeStream) {
      unsubscribeStream();
      unsubscribeStream = null;
    }

    unsubscribeStream = stream.subscribe({
      onSnapshot: (snap) => {
        store.getState().applySseSnapshot(snap);
        setRestFallbackMode(false);
        emit();
      },
      onTicks: (ticks) => {
        store.getState().applySseTicks(ticks);
      },
      onAtm: (atm) => {
        store.getState().applySseAtm(atm);
        lastAtmSyncAt = atm.at;
      },
      onStatus: (status) => {
        store.getState().applySseStatus(status);
        emit();
      },
      onShutdown: (shutdown) => {
        store.getState().applySseShutdown(shutdown);
        setRestFallbackMode(true);
      },
      onError: (err) => {
        store.getState().applySseError(err);
        if (err.code !== 'TOO_MANY_STREAMS') {
          setRestFallbackMode(true);
        }
      },
      onStateChange: (nextState) => {
        store.getState().setSseState(nextState);
        if (nextState === 'open') {
          setRestFallbackMode(false);
        } else if (
          running &&
          (nextState === 'reconnecting' ||
            nextState === 'stale' ||
            nextState === 'error')
        ) {
          setRestFallbackMode(true);
        }
        emit();
      },
    });

    stream.connect();
  }

  function executeBoot(myBoot: number): void {
    const startedAt = Date.now();
    bootedAt = startedAt;
    store.getState().setLifecycle('booting');
    emit();

    attachBrowserListeners();
    wireSseStream();

    void (async () => {
      // Phase 1 & 2: Concurrent universe sync, health check, and initial REST seed.
      const tasks: Promise<unknown>[] = [
        runUniverseSyncSafe(false).catch(() => false),
        syncServerStatus(false),
      ];

      if (currentOpts.seedInitialRest) {
        tasks.push(syncQuotesViaRest(false));
        tasks.push(syncAtmViaRest(false));
      }

      await Promise.allSettled(tasks);

      if (!running || myBoot !== bootSeq) {
        return;
      }

      lastBootDurationMs = Math.max(0, Date.now() - startedAt);
      store
        .getState()
        .setLifecycle(restFallbackActive ? 'degraded' : 'running');

      // Phase 3: Arm non-overlapping background schedulers.
      resumeAllSchedulers();

      // Phase 4: Warm Core 5 benchmark index 5m candles + Schema-1 option chain snapshot.
      if (currentOpts.warmupCoreCandles) {
        void candleCache
          .enqueueWarmup(DATA_HUB_DEFAULTS.WARMUP_CORE_SYMBOLS, {
            interval: '5m',
            priority: 'high',
          })
          .catch(() => {
            // Non-fatal background warmup failure.
          });
      }

      if (currentOpts.syncOptionChainSnapshot) {
        void syncOptionChainSnapshotSafe(false);
      }

      emit();
    })();
  }

  function performTeardown(): void {
    running = false;
    bootSeq += 1;
    clearAllSchedulers();

    if (unsubscribeStream) {
      unsubscribeStream();
      unsubscribeStream = null;
    }

    const stream = resolveSharedStream();
    stream?.disconnect();

    if (detachDomListeners) {
      detachDomListeners();
    }

    store.getState().setLifecycle('stopped');
    store.getState().setSseState('closed');
    emit();
  }

  /**
   * Starts the shared `DATA_HUB` coordinator (ref-counted & React 19
   * StrictMode-safe). Returns a cleanup disposer ideal for `useEffect()`.
   */
  function start(bootOptions?: DataHubBootOptions): () => void {
    if (bootOptions) {
      currentOpts = {
        seedInitialRest:
          bootOptions.seedInitialRest ?? currentOpts.seedInitialRest,
        warmupCoreCandles:
          bootOptions.warmupCoreCandles ?? currentOpts.warmupCoreCandles,
        syncOptionChainSnapshot:
          bootOptions.syncOptionChainSnapshot ??
          currentOpts.syncOptionChainSnapshot,
        pauseWhenHidden:
          bootOptions.pauseWhenHidden ?? currentOpts.pauseWhenHidden,
        unmountGraceMs:
          bootOptions.unmountGraceMs !== undefined
            ? Math.max(0, Math.floor(bootOptions.unmountGraceMs))
            : currentOpts.unmountGraceMs,
      };
    }

    if (unmountGraceTimer !== null) {
      unmountGraceTimer = clearTimer(unmountGraceTimer);
    }

    activeRefCount += 1;

    if (!running) {
      running = true;
      bootSeq += 1;
      executeBoot(bootSeq);
    } else {
      emit();
    }

    let disposed = false;
    return () => {
      if (disposed) {
        return;
      }
      disposed = true;
      stop();
    };
  }

  /**
   * Decrements the active ref-count and schedules StrictMode-safe teardown
   * when it reaches `0` (or tears down immediately when `{ force: true }`).
   */
  function stop(stopOptions?: { readonly force?: boolean }): void {
    if (stopOptions?.force) {
      activeRefCount = 0;
      unmountGraceTimer = clearTimer(unmountGraceTimer);
      if (running) {
        performTeardown();
      }
      return;
    }

    activeRefCount = Math.max(0, activeRefCount - 1);
    if (activeRefCount > 0 || !running) {
      emit();
      return;
    }

    if (currentOpts.unmountGraceMs === 0) {
      performTeardown();
      return;
    }

    unmountGraceTimer = clearTimer(unmountGraceTimer);
    unmountGraceTimer = globalThis.setTimeout(() => {
      unmountGraceTimer = null;
      if (activeRefCount === 0 && running) {
        performTeardown();
      }
    }, currentOpts.unmountGraceMs);
  }

  /**
   * Forces an immediate SSE reconnect and re-syncs quotes & server health.
   */
  function reconnect(opts?: { readonly resetCursor?: boolean }): void {
    if (!running) {
      return;
    }
    const stream = resolveSharedStream();
    if (stream?.reconnect) {
      stream.reconnect({ resetCursor: Boolean(opts?.resetCursor) });
    } else if (stream) {
      stream.disconnect();
      stream.connect();
    }
    void syncServerStatus(true);
    void syncQuotesViaRest(false);
    emit();
  }

  /**
   * Singleflight-safe manual refresh for `HEADER_SHELL` / `PROFILE_PAGE`
   * refresh buttons.
   */
  function refreshNow(
    refreshOpts?: DataHubRefreshOptions
  ): Promise<DataHubRefreshResult> {
    if (inFlightRefresh) {
      return inFlightRefresh;
    }

    const startedAt = Date.now();
    const force = Boolean(refreshOpts?.forceRefresh);

    const run = (async (): Promise<DataHubRefreshResult> => {
      checkIstSessionRollover();

      const includeUniverse = refreshOpts?.includeUniverse !== false;
      const includeStatus = refreshOpts?.includeStatus !== false;
      const includeQuotes = refreshOpts?.includeQuotes !== false;
      const includeAtm = refreshOpts?.includeAtm !== false;
      const includeOptionChain = Boolean(refreshOpts?.includeOptionChain);

      const [uRes, sRes, qRes, aRes, ocRes] = await Promise.all([
        includeUniverse
          ? runUniverseSyncSafe(force).catch(() => false)
          : Promise.resolve(null),
        includeStatus ? syncServerStatus(force) : Promise.resolve(null),
        includeQuotes ? syncQuotesViaRest(force) : Promise.resolve(null),
        includeAtm ? syncAtmViaRest(force) : Promise.resolve(null),
        includeOptionChain
          ? syncOptionChainSnapshotSafe(force)
          : Promise.resolve(null),
      ]);

      const finishedAt = Date.now();
      emit();
      return Object.freeze({
        startedAt,
        finishedAt,
        durationMs: Math.max(0, finishedAt - startedAt),
        universeOk: uRes,
        statusOk: sRes,
        quotesOk: qRes,
        atmOk: aRes,
        optionChainOk: ocRes,
      });
    })().finally(() => {
      inFlightRefresh = null;
    });

    inFlightRefresh = run;
    return run;
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  return {
    start,
    stop,
    reconnect,
    refreshNow,
    getDiagnostics: () => cachedDiagnostics,
    subscribe,
  };
}

/** Shared lazy singleton Data Hub coordinator (zero side effects on import). */
export const dataHubCoordinator: DataHubCoordinatorInstance =
  createDataHubCoordinator();

/** Starts the central `DATA_HUB` engine and returns its StrictMode-safe cleanup disposer. */
export function startDataHub(options?: DataHubBootOptions): () => void {
  return dataHubCoordinator.start(options);
}

/** Stops the central `DATA_HUB` engine (ref-counted, or immediate with `{ force: true }`). */
export function stopDataHub(options?: { readonly force?: boolean }): void {
  dataHubCoordinator.stop(options);
}

/** Forces an immediate SSE reconnect and quote/status re-sync. */
export function reconnectDataHub(options?: {
  readonly resetCursor?: boolean;
}): void {
  dataHubCoordinator.reconnect(options);
}

/** Executes a singleflight manual refresh across universe, status, quotes, and ATM premiums. */
export function refreshDataHubNow(
  options?: DataHubRefreshOptions
): Promise<DataHubRefreshResult> {
  return dataHubCoordinator.refreshNow(options);
}

/** Returns a frozen diagnostics snapshot for `PROFILE_PAGE` & system status panels. */
export function getDataHubDiagnostics(): Readonly<DataHubDiagnosticsSnapshot> {
  return dataHubCoordinator.getDiagnostics();
}

/** Subscribes to coordinator lifecycle & scheduler telemetry updates. */
export function subscribeDataHub(listener: () => void): () => void {
  return dataHubCoordinator.subscribe(listener);
}
