// server/PROVIDERS/INDEX.mjs
/**
 * ============================================================================
 * FILE: server/PROVIDERS/INDEX.mjs — STEP 00 (FILE 06/18)
 * PROVIDER REGISTRY, ORCHESTRATOR, O(1) TICK RING BUFFER & STALE WATCHDOG
 * ============================================================================
 *
 * Single Responsibility:
 *   Expose the strict provider factory registry and wrap active market-data
 *   providers with an institutional ingestion orchestrator:
 *     - Fixed-capacity O(1) circular tick ring buffer with monotonic sequence
 *       IDs (zero GC spikes, SSE Last-Event-ID delta replay & gap detection,
 *       preserved across metadata-only catalogue updates).
 *     - Fixed 60-slot rolling throughput telemetry (ticks/sec & batches/min).
 *     - Session-aware zombie-socket stale watchdog (09:15–15:30 IST) with
 *       reconnect cooldown, unref'd timer, and automatic pause on missing or
 *       expired tokens.
 *     - Error-isolated multi-listener tick fan-out and deterministic teardown.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (CONFIG, hasUpstoxToken, isIstMarketSession)
 *              server/PROVIDERS/UPSTOX.mjs (createUpstoxProvider + re-exports)
 *   - Exports: PROVIDERS, listProviders, createTickRingBuffer,
 *              createStaleFeedWatchdog, createProviderOrchestrator,
 *              createProvider, plus all exports from ./UPSTOX.mjs
 *   - State:   Per-orchestrator fixed circular buffer (default 512 slots),
 *              60-second rolling throughput ring, watchdog interval handle,
 *              and isolated tick-batch listener Set.
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs, server/PROVIDERS/UPSTOX.mjs
 *   - Used by: server/ENGINE/FLOW_ENGINE.mjs, server/ROUTES/STATUS.mjs,
 *              server/ROUTES/STREAM.mjs, server/ROUTES/OPTIONS_ATM.mjs,
 *              server/ROUTES/CANDLES.mjs, server/INDEX.mjs
 * ============================================================================
 */

import {
  CONFIG,
  hasUpstoxToken,
  isIstMarketSession,
} from '../CONFIG.mjs';
import { createUpstoxProvider } from './UPSTOX.mjs';

const DEFAULT_RING_CAPACITY = 512;
const MIN_RING_CAPACITY = 16;
const MAX_RING_CAPACITY = 4_096;
const DEFAULT_WATCHDOG_CHECK_MS = 10_000;
const DEFAULT_STALE_THRESHOLD_MS = 45_000;
const DEFAULT_RECONNECT_COOLDOWN_MS = 30_000;
const THROUGHPUT_SLOTS = 60;

/**
 * Runtime guard for plain non-array objects.
 *
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Explicitly registered market-data provider factories.
 * Only own properties are accepted; inherited prototype keys are rejected.
 */
export const PROVIDERS = Object.freeze({
  upstox: createUpstoxProvider,
});

/**
 * Resolves a registered provider factory strictly from own properties.
 *
 * @param {string} key
 * @returns {typeof createUpstoxProvider | null}
 */
function resolveProviderFactory(key) {
  if (!Object.hasOwn(PROVIDERS, key)) {
    return null;
  }
  /** @type {Record<string, typeof createUpstoxProvider>} */
  const registry = PROVIDERS;
  return registry[key];
}

/**
 * Lists all explicitly registered provider identifiers.
 *
 * @returns {string[]}
 */
export function listProviders() {
  return Object.keys(PROVIDERS);
}

/**
 * @typedef {Object} TickRingEntry
 * @property {number} seq
 * @property {number} at
 * @property {number} symbolCount
 * @property {Readonly<Record<string, Record<string, unknown>>>} batch
 */

/**
 * Creates a fixed-capacity O(1) circular buffer for live spot tick batches.
 * Prevents unbounded memory growth under Render 512MB RAM limits and supports
 * monotonic sequence replay with exact gap detection for SSE reconnects.
 *
 * @param {{ capacity?: number }} [options]
 */
export function createTickRingBuffer({ capacity = DEFAULT_RING_CAPACITY } = {}) {
  const cap = Math.min(
    MAX_RING_CAPACITY,
    Math.max(
      MIN_RING_CAPACITY,
      Number.isFinite(capacity) ? Math.floor(capacity) : DEFAULT_RING_CAPACITY
    )
  );

  /** @type {Array<TickRingEntry | null>} */
  const buffer = new Array(cap).fill(null);

  let head = 0;
  let count = 0;
  let seq = 0;
  let totalBatches = 0;
  let totalSymbols = 0;
  let overwritten = 0;

  /**
   * Appends a shallow-frozen copy of a non-empty tick batch in O(1) time.
   *
   * @param {unknown} batch
   * @param {number} [receivedAt]
   * @returns {TickRingEntry | null}
   */
  function push(batch, receivedAt = Date.now()) {
    if (!isPlainObject(batch)) {
      return null;
    }

    const keys = Object.keys(batch);
    if (keys.length === 0) {
      return null;
    }

    /** @type {Record<string, Record<string, unknown>>} */
    const snapshot = {};
    for (const sym of keys) {
      const rec = batch[sym];
      if (isPlainObject(rec)) {
        snapshot[sym] = rec;
      }
    }

    const symbolCount = Object.keys(snapshot).length;
    if (symbolCount === 0) {
      return null;
    }

    seq += 1;
    totalBatches += 1;
    totalSymbols += symbolCount;

    /** @type {TickRingEntry} */
    const entry = Object.freeze({
      seq,
      at: Number.isFinite(receivedAt) && receivedAt > 0 ? Math.round(receivedAt) : Date.now(),
      symbolCount,
      batch: Object.freeze(snapshot),
    });

    if (count === cap) {
      overwritten += 1;
    } else {
      count += 1;
    }

    buffer[head] = entry;
    head = (head + 1) % cap;
    return entry;
  }

  /**
   * Returns up to `limit` newest entries in chronological order (oldest -> newest).
   *
   * @param {number} [limit]
   * @returns {TickRingEntry[]}
   */
  function getRecent(limit = 20) {
    if (count === 0) {
      return [];
    }

    const safeLimit =
      Number.isFinite(limit) && limit > 0 ? Math.min(count, Math.floor(limit)) : Math.min(count, 20);
    const oldestIndex = (head - count + cap) % cap;
    const startOffset = count - safeLimit;

    /** @type {TickRingEntry[]} */
    const out = [];
    for (let i = 0; i < safeLimit; i += 1) {
      const item = buffer[(oldestIndex + startOffset + i) % cap];
      if (item) {
        out.push(item);
      }
    }
    return out;
  }

  /**
   * Replays buffered tick batches strictly after `sinceSeq` in O(K) time.
   * Sets `gapDetected: true` when requested history was overwritten or when a
   * reconnecting client carries a sequence higher than the current server boot.
   *
   * @param {number} sinceSeq
   * @param {number} [limit]
   * @returns {{
   *   entries: TickRingEntry[],
   *   latestSeq: number,
   *   gapDetected: boolean
   * }}
   */
  function getSince(sinceSeq, limit = 100) {
    const safeSince =
      Number.isFinite(sinceSeq) && sinceSeq >= 0 ? Math.floor(sinceSeq) : 0;
    const safeLimit =
      Number.isFinite(limit) && limit > 0 ? Math.min(cap, Math.floor(limit)) : 100;

    if (count === 0) {
      return {
        entries: [],
        latestSeq: seq,
        gapDetected: safeSince > 0 && safeSince !== seq,
      };
    }

    const oldestIndex = (head - count + cap) % cap;
    const oldest = buffer[oldestIndex];
    if (!oldest) {
      return { entries: [], latestSeq: seq, gapDetected: false };
    }

    if (safeSince > seq) {
      return { entries: [], latestSeq: seq, gapDetected: true };
    }

    const gapDetected = safeSince > 0 && safeSince < oldest.seq - 1;
    const firstSeq = Math.max(oldest.seq, safeSince + 1);
    if (firstSeq > seq) {
      return { entries: [], latestSeq: seq, gapDetected: false };
    }

    const startOffset = firstSeq - oldest.seq;
    const available = count - startOffset;
    const take = Math.min(available, safeLimit);

    /** @type {TickRingEntry[]} */
    const entries = [];
    for (let i = 0; i < take; i += 1) {
      const item = buffer[(oldestIndex + startOffset + i) % cap];
      if (item) {
        entries.push(item);
      }
    }

    return {
      entries,
      latestSeq: seq,
      gapDetected,
    };
  }

  /**
   * Returns the latest monotonic sequence ID assigned by this ring buffer.
   *
   * @returns {number}
   */
  function getLatestSeq() {
    return seq;
  }

  /**
   * Resets buffered entries while preserving the monotonic sequence counter
   * so clients detect any universe-reset discontinuity cleanly.
   */
  function clear() {
    buffer.fill(null);
    head = 0;
    count = 0;
  }

  /**
   * Returns ring-buffer occupancy and throughput counters.
   */
  function getStats() {
    const oldest = count > 0 ? buffer[(head - count + cap) % cap] : null;
    const newest = count > 0 ? buffer[(head - 1 + cap) % cap] : null;

    return {
      capacity: cap,
      size: count,
      latestSeq: seq,
      oldestSeq: oldest ? oldest.seq : null,
      newestAt: newest ? newest.at : null,
      totalBatches,
      totalSymbols,
      overwritten,
    };
  }

  return {
    push,
    getRecent,
    getSince,
    getLatestSeq,
    clear,
    getStats,
  };
}

/**
 * Fixed 60-second circular bucket tracker computing live ticks/sec (10s window)
 * and batches/min (60s window) with O(1) memory footprint.
 */
function createThroughputTracker() {
  /** @type {Array<{ sec: number, ticks: number, batches: number }>} */
  const buckets = Array.from({ length: THROUGHPUT_SLOTS }, () => ({
    sec: 0,
    ticks: 0,
    batches: 0,
  }));

  let totalTicksReceived = 0;
  let totalBatchesReceived = 0;
  let lastBatchAt = /** @type {number | null} */ (null);

  /**
   * Records one ingested tick batch into the current second bucket.
   *
   * @param {number} symbolCount
   * @param {number} [now]
   */
  function record(symbolCount, now = Date.now()) {
    const safeCount = Number.isFinite(symbolCount) && symbolCount > 0 ? Math.floor(symbolCount) : 0;
    if (safeCount === 0) {
      return;
    }

    const sec = Math.floor(now / 1_000);
    const slot = buckets[sec % THROUGHPUT_SLOTS];
    if (slot.sec !== sec) {
      slot.sec = sec;
      slot.ticks = 0;
      slot.batches = 0;
    }

    slot.ticks += safeCount;
    slot.batches += 1;
    totalTicksReceived += safeCount;
    totalBatchesReceived += 1;
    lastBatchAt = now;
  }

  /**
   * Resets all rolling counters.
   */
  function reset() {
    for (const slot of buckets) {
      slot.sec = 0;
      slot.ticks = 0;
      slot.batches = 0;
    }
    totalTicksReceived = 0;
    totalBatchesReceived = 0;
    lastBatchAt = null;
  }

  /**
   * Computes rolling 10s ticks/sec and 60s batches/min throughput metrics.
   *
   * @param {number} [now]
   */
  function getStats(now = Date.now()) {
    const currentSec = Math.floor(now / 1_000);
    let ticks10s = 0;
    let batches60s = 0;

    for (const slot of buckets) {
      const ageSec = currentSec - slot.sec;
      if (slot.sec > 0 && ageSec >= 0 && ageSec < THROUGHPUT_SLOTS) {
        batches60s += slot.batches;
        if (ageSec < 10) {
          ticks10s += slot.ticks;
        }
      }
    }

    return {
      ticksPerSec: Math.round((ticks10s / 10) * 10) / 10,
      batchesPerMin: batches60s,
      totalTicksReceived,
      totalBatchesReceived,
      lastBatchAt,
    };
  }

  return {
    record,
    reset,
    getStats,
  };
}
/**
 * Creates a session-aware zombie-socket stale feed watchdog.
 * During active IST trading hours (09:15–15:30 IST), if no live frame or tick
 * arrives within `staleThresholdMs`, triggers cooldown-protected reconnectFeed().
 * Automatically pauses when no token is configured or when the token is expired.
 *
 * @param {{
 *   provider: ReturnType<typeof createUpstoxProvider>,
 *   checkIntervalMs?: number,
 *   staleThresholdMs?: number,
 *   reconnectCooldownMs?: number,
 *   enforceOutsideSession?: boolean,
 *   onStale?: (info: { now: number, silenceMs: number, connectionStatus: string }) => void
 * }} options
 */
export function createStaleFeedWatchdog({
  provider,
  checkIntervalMs = DEFAULT_WATCHDOG_CHECK_MS,
  staleThresholdMs = DEFAULT_STALE_THRESHOLD_MS,
  reconnectCooldownMs = DEFAULT_RECONNECT_COOLDOWN_MS,
  enforceOutsideSession = false,
  onStale,
}) {
  if (!provider || typeof provider !== 'object') {
    throw new Error('[Watchdog] A valid provider instance is required.');
  }

  const intervalMs = Math.max(
    1_000,
    Number.isFinite(checkIntervalMs) ? Math.floor(checkIntervalMs) : DEFAULT_WATCHDOG_CHECK_MS
  );
  const thresholdMs = Math.max(
    5_000,
    Number.isFinite(staleThresholdMs) ? Math.floor(staleThresholdMs) : DEFAULT_STALE_THRESHOLD_MS
  );
  const cooldownMs = Math.max(
    5_000,
    Number.isFinite(reconnectCooldownMs)
      ? Math.floor(reconnectCooldownMs)
      : DEFAULT_RECONNECT_COOLDOWN_MS
  );

  /** @type {ReturnType<typeof setInterval> | null} */
  let timer = null;
  let running = false;
  let startedAt = 0;
  let lastActivityAt = 0;
  let lastCheckedAt = /** @type {number | null} */ (null);
  let lastStaleAt = /** @type {number | null} */ (null);
  let lastReconnectAt = 0;
  let isFeedStale = false;
  let watchdogReconnects = 0;

  /**
   * Records fresh tick/frame ingestion to reset the silence timer.
   *
   * @param {number} [now]
   */
  function recordActivity(now = Date.now()) {
    lastActivityAt = Number.isFinite(now) && now > 0 ? Math.round(now) : Date.now();
    isFeedStale = false;
  }

  /**
   * Evaluates live feed freshness and triggers reconnect on zombie sockets.
   *
   * @param {number} [now]
   */
  function evaluate(now = Date.now()) {
    if (!running) {
      return;
    }

    lastCheckedAt = now;

    if (!hasUpstoxToken()) {
      isFeedStale = false;
      return;
    }

    const status = typeof provider.getStatus === 'function' ? provider.getStatus() : null;
    const connState = status?.connectionStatus || 'disconnected';

    if (connState === 'no-token' || connState === 'token-expired') {
      isFeedStale = false;
      return;
    }

    if (!enforceOutsideSession && !isIstMarketSession(now)) {
      isFeedStale = false;
      return;
    }

    const latestRef = Math.max(
      lastActivityAt,
      typeof status?.lastTickAt === 'number' ? status.lastTickAt : 0,
      typeof status?.lastFrameAt === 'number' ? status.lastFrameAt : 0,
      typeof status?.wsConnectedAt === 'number' ? status.wsConnectedAt : 0,
      startedAt
    );

    const silenceMs = latestRef > 0 ? Math.max(0, now - latestRef) : 0;
    if (silenceMs < thresholdMs) {
      isFeedStale = false;
      return;
    }

    isFeedStale = true;
    lastStaleAt = now;

    if (now - lastReconnectAt < cooldownMs) {
      return;
    }

    lastReconnectAt = now;
    watchdogReconnects += 1;

    if (typeof onStale === 'function') {
      try {
        onStale({ now, silenceMs, connectionStatus: connState });
      } catch (err) {
        console.warn(
          '[Watchdog] onStale listener error:',
          err instanceof Error ? err.message : String(err)
        );
      }
    }

    console.warn(
      `[Watchdog] Feed silent for ${Math.round(silenceMs / 1000)}s during active session ` +
      `(state=${connState}); triggering reconnect #${watchdogReconnects}.`
    );

    try {
      if (typeof provider.reconnectFeed === 'function') {
        provider.reconnectFeed();
      }
    } catch (err) {
      console.warn(
        '[Watchdog] Reconnect invocation failed:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  /**
   * Starts the periodic stale-feed evaluation loop.
   */
  function start() {
    if (running) {
      return;
    }
    running = true;
    startedAt = Date.now();
    lastActivityAt = startedAt;
    isFeedStale = false;
    timer = setInterval(() => evaluate(), intervalMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  /**
   * Deterministically stops the watchdog timer on feed pause or shutdown.
   */
  function stop() {
    running = false;
    isFeedStale = false;
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  /**
   * Returns factual stale-watchdog health diagnostics for /api/status.
   */
  function getStatus() {
    const now = Date.now();
    const silenceMs = lastActivityAt > 0 ? Math.max(0, now - lastActivityAt) : null;
    return {
      running,
      isFeedStale,
      staleThresholdMs: thresholdMs,
      reconnectCooldownMs: cooldownMs,
      silenceMs,
      lastCheckedAt,
      lastStaleAt,
      lastReconnectAt: lastReconnectAt || null,
      watchdogReconnects,
    };
  }

  return {
    start,
    stop,
    recordActivity,
    evaluate,
    getStatus,
  };
}

/**
 * Wraps a raw market-data provider with the O(1) tick ring buffer, rolling
 * throughput telemetry, isolated multi-listener fan-out, and stale watchdog.
 * Preserves 100% of the underlying provider API contract.
 *
 * @param {ReturnType<typeof createUpstoxProvider>} provider
 * @param {{
 *   ringCapacity?: number,
 *   staleThresholdMs?: number,
 *   watchdogCheckMs?: number,
 *   reconnectCooldownMs?: number,
 *   onStale?: (info: { now: number, silenceMs: number, connectionStatus: string }) => void
 * }} [options]
 */
export function createProviderOrchestrator(provider, options = {}) {
  if (!provider || typeof provider !== 'object') {
    throw new Error('[Providers] Cannot orchestrate an invalid provider instance.');
  }

  const ringBuffer = createTickRingBuffer({
    capacity: options.ringCapacity ?? DEFAULT_RING_CAPACITY,
  });
  const throughput = createThroughputTracker();
  const watchdog = createStaleFeedWatchdog({
    provider,
    checkIntervalMs: options.watchdogCheckMs ?? DEFAULT_WATCHDOG_CHECK_MS,
    staleThresholdMs: options.staleThresholdMs ?? DEFAULT_STALE_THRESHOLD_MS,
    reconnectCooldownMs: options.reconnectCooldownMs ?? DEFAULT_RECONNECT_COOLDOWN_MS,
    onStale: options.onStale,
  });

  /** @type {((batch: Record<string, Record<string, unknown>>) => void) | null} */
  let primaryCallback = null;
  /** @type {Set<(batch: Readonly<Record<string, Record<string, unknown>>>, entry: TickRingEntry) => void>} */
  const extraListeners = new Set();

  /**
   * Central ingestion handler invoked on every micro-batched live tick flush
   * or REST snapshot update from the underlying provider.
   *
   * @param {Record<string, Record<string, unknown>>} batch
   */
  function ingestBatch(batch) {
    const now = Date.now();
    const entry = ringBuffer.push(batch, now);
    if (!entry) {
      return;
    }

    throughput.record(entry.symbolCount, now);
    watchdog.recordActivity(now);

    if (primaryCallback) {
      try {
        primaryCallback(batch);
      } catch (err) {
        console.warn(
          '[Providers] Primary tick callback error:',
          err instanceof Error ? err.message : String(err)
        );
      }
    }

    if (extraListeners.size > 0) {
      for (const listener of extraListeners) {
        try {
          listener(entry.batch, entry);
        } catch (err) {
          console.warn(
            '[Providers] Subscriber tick callback error:',
            err instanceof Error ? err.message : String(err)
          );
        }
      }
    }
  }

  /**
   * Registers an additional isolated listener for live ingested tick batches.
   *
   * @param {(batch: Readonly<Record<string, Record<string, unknown>>>, entry: TickRingEntry) => void} listener
   * @returns {() => void}
   */
  function onTickBatch(listener) {
    if (typeof listener !== 'function') {
      throw new Error('[Providers] Tick batch listener must be a function.');
    }
    extraListeners.add(listener);
    return () => {
      extraListeners.delete(listener);
    };
  }

  /**
   * Returns buffered tick batches strictly after `sinceSeq` (or recent batches
   * when `sinceSeq` is omitted) for SSE catch-up and diagnostics.
   *
   * @param {number} [sinceSeq]
   * @param {number} [limit]
   */
  function getRecentTicks(sinceSeq, limit = 50) {
    if (typeof sinceSeq === 'number' && Number.isFinite(sinceSeq) && sinceSeq > 0) {
      return ringBuffer.getSince(sinceSeq, limit);
    }
    return {
      entries: ringBuffer.getRecent(limit),
      latestSeq: ringBuffer.getLatestSeq(),
      gapDetected: false,
    };
  }

  return {
    id: provider.id,
    label: provider.label,

    init: () => provider.init(),

    startFeed(onQuotes) {
      primaryCallback = typeof onQuotes === 'function' ? onQuotes : null;
      provider.startFeed(ingestBatch);
      watchdog.start();
    },

    stopFeed() {
      watchdog.stop();
      provider.stopFeed();
    },

    reconnectFeed() {
      watchdog.recordActivity(Date.now());
      provider.reconnectFeed();
    },

    setUniverse(items) {
      const changed = provider.setUniverse(items);
      if (changed !== false) {
        ringBuffer.clear();
      }
      return changed;
    },

    ensureInstrumentMaps: (force) => provider.ensureInstrumentMaps(force),
    fetchSnapshotQuotes: () => provider.fetchSnapshotQuotes(),
    refreshAtmOptionPremiums: () => provider.refreshAtmOptionPremiums(),
    fetchOptionChain: (symbolOrKey, expiryDate, signal) =>
      provider.fetchOptionChain(symbolOrKey, expiryDate, signal),
    getOptionExpiries: (symbolOrKey) => provider.getOptionExpiries(symbolOrKey),
    historicalCandles: (symbolOrKey, interval, toDate, fromDate, signal) =>
      provider.historicalCandles(symbolOrKey, interval, toDate, fromDate, signal),
    intradayCandles: (symbolOrKey, interval, signal) =>
      provider.intradayCandles(symbolOrKey, interval, signal),
    verifyToken: (opts) => provider.verifyToken(opts),
    resolveInstrumentKey: (input) => provider.resolveInstrumentKey(input),
    getQuotes: () => provider.getQuotes(),
    getAtmPremiums: () => provider.getAtmPremiums(),

    onTickBatch,
    getRecentTicks,
    getLatestTickSeq: () => ringBuffer.getLatestSeq(),

    getStatus() {
      const base = provider.getStatus();
      const wd = watchdog.getStatus();
      return {
        ...base,
        isFeedStale: wd.isFeedStale,
        watchdogReconnects: wd.watchdogReconnects,
        ingestion: throughput.getStats(),
        ringBuffer: ringBuffer.getStats(),
        watchdog: wd,
      };
    },

    destroy() {
      watchdog.stop();
      provider.stopFeed();
      primaryCallback = null;
      extraListeners.clear();
      ringBuffer.clear();
      throughput.reset();
    },
  };
}

/**
 * Instantiates the selected market-data provider for a spot universe.
 * Returns the orchestrated provider (ring buffer + stale watchdog) by default;
 * pass `{ raw: true }` if the unwrapped provider adapter is explicitly needed.
 *
 * @param {Array<{
 *   symbol: string,
 *   name?: string,
 *   instrumentKey: string,
 *   isIndex?: boolean
 * }>} universe
 * @param {string} [id]
 * @param {{
 *   raw?: boolean,
 *   ringCapacity?: number,
 *   staleThresholdMs?: number,
 *   watchdogCheckMs?: number,
 *   reconnectCooldownMs?: number,
 *   onStale?: (info: { now: number, silenceMs: number, connectionStatus: string }) => void
 * }} [options]
 */
export function createProvider(universe, id = CONFIG.PROVIDER.ID, options = {}) {
  if (!Array.isArray(universe) || universe.length === 0) {
    throw new Error('[Providers] A non-empty instrument universe is required.');
  }

  if (typeof id !== 'string' || !id.trim()) {
    throw new Error('[Providers] Provider ID must be a non-empty string.');
  }

  const key = id.trim().toLowerCase();
  const factory = resolveProviderFactory(key);
  if (!factory) {
    throw new Error(
      `[Providers] Unknown provider "${key}". Supported: ${listProviders().join(', ')}.`
    );
  }

  const rawProvider = factory(universe);
  return options.raw === true
    ? rawProvider
    : createProviderOrchestrator(rawProvider, options);
}

export * from './UPSTOX.mjs';
