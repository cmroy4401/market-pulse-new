// server/ROUTES/STATUS.mjs
/**
 * ============================================================================
 * FILE: server/ROUTES/STATUS.mjs — STEP 00 (FILE 10/18)
 * /health LIVENESS PROBE & /api/status SYSTEM DIAGNOSTICS ROUTE HANDLER
 * ============================================================================
 *
 * Single Responsibility:
 *   Serve fast Render liveness probes (/health, /healthz) with graceful-drain
 *   503 signaling and comprehensive zero-leak system diagnostics (/api/status,
 *   supporting ?compact=1 for Header Shell & ?verify=1 cooldown-guarded Upstox
 *   token probes) aggregating WebSocket, Stale Watchdog, Ring Buffer, HTTP
 *   latency/circuit breaker, Cache Store RAM, Market File freshness, Flow
 *   Engine, News Feed, and 06:00/08:00 IST F&O sync telemetry.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (CONFIG, getIstDateKey, hasUpstoxToken,
 *                isIstMarketSession)
 *              server/INSTRUMENTS_DATA.mjs (TRACKED_INDICES,
 *                TRACKED_SECTOR_INDICES, TRACKED_STOCKS, ALL_INSTRUMENTS,
 *                getInstrumentCatalogueStatus)
 *              server/UTILS/HTTP_CLIENT.mjs (upstoxHttpClient)
 *              server/UTILS/CACHE_STORE.mjs (serverCacheRegistry)
 *              server/ENGINE/NEWS_FEED.mjs (getNewsFeedStatus)
 *              Injected runtime instances (provider, marketCache, flowEngine,
 *                getSseClientCount, getSchedulerState, isShuttingDown)
 *   - Exports: computeOverallHealth, createProcessMonitor, createStatusRoute
 *   - State:   Per-instance native perf_hooks event-loop delay histogram,
 *              server boot timestamp, and force-verify rate-limit timestamp.
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs, server/INSTRUMENTS_DATA.mjs,
 *              server/UTILS/HTTP_CLIENT.mjs, server/UTILS/CACHE_STORE.mjs,
 *              server/ENGINE/NEWS_FEED.mjs
 *   - Used by: server/INDEX.mjs
 * ============================================================================
 */

import { monitorEventLoopDelay } from 'node:perf_hooks';
import {
  CONFIG,
  getIstDateKey,
  hasUpstoxToken,
  isIstMarketSession,
} from '../CONFIG.mjs';
import {
  ALL_INSTRUMENTS,
  TRACKED_INDICES,
  TRACKED_SECTOR_INDICES,
  TRACKED_STOCKS,
  getInstrumentCatalogueStatus,
} from '../INSTRUMENTS_DATA.mjs';
import { upstoxHttpClient } from '../UTILS/HTTP_CLIENT.mjs';
import { serverCacheRegistry } from '../UTILS/CACHE_STORE.mjs';
import { getNewsFeedStatus } from '../ENGINE/NEWS_FEED.mjs';

const DEFAULT_RAM_BUDGET_MB = 512;
const HIGH_RAM_PRESSURE_PCT = 88;
const HIGH_EVENT_LOOP_LAG_MS = 250;
const FORCE_VERIFY_COOLDOWN_MS = 10_000;
const EVENT_LOOP_RESOLUTION_MS = 20;

const NO_STORE_HEADERS = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
  Expires: '0',
  'X-Content-Type-Options': 'nosniff',
});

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
 * Rounds a finite number to 2 decimal places.
 *
 * @param {number} n
 * @returns {number}
 */
function round2(n) {
  return Math.round(n * 100) / 100;
}

/**
 * Converts bytes to megabytes rounded to 2 decimal places.
 *
 * @param {number} bytes
 * @returns {number}
 */
function bytesToMb(bytes) {
  return Number.isFinite(bytes) && bytes >= 0 ? round2(bytes / (1024 * 1024)) : 0;
}

/**
 * Converts a perf_hooks nanosecond percentile reading into milliseconds.
 *
 * @param {number} ns
 * @returns {number | null}
 */
function nsToMs(ns) {
  if (!Number.isFinite(ns) || ns < 0) {
    return null;
  }
  return round2(ns / 1_000_000);
}

/**
 * Safely resolves the configured container RAM budget (defaults to Render 512 MB).
 *
 * @returns {number}
 */
function resolveRamBudgetMb() {
  const raw = Number(process.env.RENDER_RAM_LIMIT_MB);
  if (Number.isFinite(raw) && raw >= 128 && raw <= 65_536) {
    return Math.round(raw);
  }
  return DEFAULT_RAM_BUDGET_MB;
}

/**
 * Safely parses a request URL without throwing on malformed query strings.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {URL | null | undefined} providedUrl
 * @returns {URL}
 */
function resolveRequestUrl(req, providedUrl) {
  if (providedUrl instanceof URL) {
    return providedUrl;
  }
  try {
    return new URL(req.url || '/', 'http://localhost');
  } catch {
    return new URL('/', 'http://localhost');
  }
}

/**
 * Writes a JSON response with strict no-store headers, supporting HEAD cleanly.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {number} statusCode
 * @param {unknown} payload
 * @param {Record<string, string>} [extraHeaders]
 */
function writeJson(req, res, statusCode, payload, extraHeaders = {}) {
  if (res.writableEnded) {
    return;
  }

  const body = JSON.stringify(payload);
  const byteLength = Buffer.byteLength(body, 'utf8');

  res.writeHead(statusCode, {
    ...NO_STORE_HEADERS,
    'Content-Length': String(byteLength),
    ...extraHeaders,
  });

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  res.end(body);
}

/**
 * Creates a lightweight native Node.js process memory & event-loop delay monitor.
 * Keeps Render 512MB RAM and event-loop lag observable with zero dependencies.
 *
 * @param {{ ramBudgetMb?: number }} [options]
 */
export function createProcessMonitor({ ramBudgetMb = resolveRamBudgetMb() } = {}) {
  const startedAt = Date.now();
  const budgetMb = Math.max(128, Math.round(ramBudgetMb));

  /** @type {import('node:perf_hooks').IntervalHistogram | null} */
  let histogram = null;
  try {
    histogram = monitorEventLoopDelay({ resolution: EVENT_LOOP_RESOLUTION_MS });
    histogram.enable();
  } catch {
    histogram = null;
  }

  /**
   * Captures current RSS/heap memory usage, uptime, and event-loop lag metrics.
   */
  function snapshot() {
    const mem = process.memoryUsage();
    const rssMb = bytesToMb(mem.rss);
    const heapUsedMb = bytesToMb(mem.heapUsed);
    const heapTotalMb = bytesToMb(mem.heapTotal);
    const externalMb = bytesToMb(mem.external);
    const ramUsagePct = round2((rssMb / budgetMb) * 100);

    let eventLoopLag = {
      meanMs: /** @type {number | null} */ (null),
      p95Ms: /** @type {number | null} */ (null),
      p99Ms: /** @type {number | null} */ (null),
      maxMs: /** @type {number | null} */ (null),
    };

    if (histogram) {
      try {
        eventLoopLag = {
          meanMs: nsToMs(histogram.mean),
          p95Ms: nsToMs(histogram.percentile(95)),
          p99Ms: nsToMs(histogram.percentile(99)),
          maxMs: nsToMs(histogram.max),
        };
      } catch {
        // Keep null lag metrics if histogram read fails.
      }
    }

    return {
      nodeVersion: process.version,
      pid: process.pid,
      env: CONFIG.ENV || process.env.NODE_ENV || 'development',

      startedAt,
      uptimeSec: Math.max(0, Math.floor(process.uptime())),
      memory: {
        rssMb,
        heapUsedMb,
        heapTotalMb,
        externalMb,
        ramBudgetMb: budgetMb,
        ramUsagePct,
      },
      eventLoopLag,
    };
  }

  /**
   * Disables the native perf_hooks histogram handle on server shutdown.
   */
  function destroy() {
    if (histogram) {
      try {
        histogram.disable();
      } catch {
        // Ignore disable errors during shutdown.
      }
      histogram = null;
    }
  }

  return {
    snapshot,
    destroy,
  };
}

/**
 * Deterministically evaluates overall backend health status and structured
 * issue codes from factual subsystem telemetry (zero guesswork).
 *
 * @param {{
 *   shuttingDown: boolean,
 *   hasToken: boolean,
 *   tokenStatus: string,
 *   marketOpen: boolean,
 *   connectionStatus: string,
 *   isFeedStale: boolean,
 *   quotesCount: number,
 *   circuitState: string,
 *   ramUsagePct: number,
 *   eventLoopP99Ms: number | null,
 *   flowError: string | null,
 *   newsSourcesTotal: number,
 *   newsSourcesOk: number,
 *   newsLastPoolAt: number | null
 * }} input
 * @returns {{
 *   status: 'healthy' | 'degraded' | 'unhealthy' | 'shutting-down',
 *   ok: boolean,
 *   issues: string[]
 * }}
 */
export function computeOverallHealth(input) {
  /** @type {string[]} */
  const issues = [];

  if (input.shuttingDown) {
    issues.push('SERVER_SHUTTING_DOWN');
    return {
      status: 'shutting-down',
      ok: false,
      issues,
    };
  }

  let unhealthy = false;
  let degraded = false;

  if (!input.hasToken || input.tokenStatus === 'no-token') {
    issues.push('NO_UPSTOX_TOKEN');
    unhealthy = true;
  } else if (
    input.tokenStatus === 'expired' ||
    input.connectionStatus === 'token-expired'
  ) {
    issues.push('TOKEN_EXPIRED');
    unhealthy = true;
  }

  if (input.circuitState === 'OPEN') {
    issues.push('UPSTOX_CIRCUIT_OPEN');
    degraded = true;
  }

  if (input.marketOpen && input.hasToken && !unhealthy) {
    if (input.isFeedStale) {
      issues.push('WS_FEED_STALE');
      degraded = true;
    }
    if (input.connectionStatus !== 'connected') {
      issues.push('WS_DISCONNECTED');
      degraded = true;
    }
    if (input.quotesCount === 0) {
      issues.push('NO_LIVE_QUOTES');
      degraded = true;
    }
  }

  if (Number.isFinite(input.ramUsagePct) && input.ramUsagePct >= HIGH_RAM_PRESSURE_PCT) {
    issues.push('HIGH_MEMORY_PRESSURE');
    degraded = true;
  }

  if (
    typeof input.eventLoopP99Ms === 'number' &&
    Number.isFinite(input.eventLoopP99Ms) &&
    input.eventLoopP99Ms >= HIGH_EVENT_LOOP_LAG_MS
  ) {
    issues.push('HIGH_EVENT_LOOP_LAG');
    degraded = true;
  }

  if (input.flowError) {
    issues.push('FLOW_ENGINE_ERROR');
    degraded = true;
  }

  if (
    input.newsLastPoolAt !== null &&
    input.newsSourcesTotal > 0 &&
    input.newsSourcesOk === 0
  ) {
    issues.push('NEWS_FEEDS_UNAVAILABLE');
    degraded = true;
  }

  /** @type {'healthy' | 'degraded' | 'unhealthy'} */
  const status = unhealthy ? 'unhealthy' : degraded ? 'degraded' : 'healthy';

  return {
    status,
    ok: status !== 'unhealthy',
    issues,
  };
}
/**
 * Safely extracts non-sensitive runtime configuration metadata.
 * Never reads or exposes UPSTOX_ACCESS_TOKEN or secret environment keys.
 */
function getSafeRuntimeMeta() {
  return {
    providerId: CONFIG.PROVIDER?.ID || 'upstox',
    maxWorkers: CONFIG.UPSTOX?.MAX_WORKERS ?? 4,
    maxRequestsPerSecond: CONFIG.UPSTOX?.MAX_REQUESTS_PER_SECOND ?? 10,
    streamMaxClients: CONFIG.STREAM?.MAX_CLIENTS ?? 200,
    tickBatchFlushMs: CONFIG.STREAM?.TICK_BATCH_FLUSH_MS ?? 50,
  };
}

/**
 * Safely invokes an optional subsystem telemetry callback without throwing.
 *
 * @template T
 * @param {(() => T) | undefined} fn
 * @param {T} fallback
 * @returns {T}
 */
function safeRead(fn, fallback) {
  if (typeof fn !== 'function') {
    return fallback;
  }
  try {
    const val = fn();
    return val === undefined ? fallback : val;
  } catch {
    return fallback;
  }
}

/**
 * Creates the /health and /api/status route handlers wired to all backend
 * subsystems (Provider Orchestrator, Market Cache, Flow Engine, HTTP Client,
 * Cache Registry, News Feed, and Daily F&O Scheduler).
 *
 * @param {{
 *   provider?: {
 *     getStatus?: () => Record<string, unknown>,
 *     verifyToken?: (opts?: { force?: boolean }) => Promise<Record<string, unknown>>
 *   } | null,
 *   marketCache?: {
 *     getSummary?: () => Record<string, unknown>,
 *     getFreshnessStats?: (now?: number) => Record<string, unknown>
 *   } | null,
 *   flowEngine?: {
 *     getStatus?: () => Record<string, unknown>
 *   } | null,
 *   getSseClientCount?: () => number,
 *   getSchedulerState?: () => Record<string, unknown> | null,
 *   isShuttingDown?: () => boolean,
 *   ramBudgetMb?: number
 * }} [deps]
 */
export function createStatusRoute(deps = {}) {
  const processMonitor = createProcessMonitor({ ramBudgetMb: deps.ramBudgetMb });
  let lastForceVerifyAt = 0;

  /**
   * Builds either the compact Header Shell payload or the full diagnostics
   * payload for /api/status.
   *
   * @param {{ compact?: boolean, forceVerify?: boolean }} [options]
   */
  async function buildStatusPayload({ compact = false, forceVerify = false } = {}) {
    const now = Date.now();
    const istDate = getIstDateKey(now);
    const marketOpen = isIstMarketSession(now);
    const shuttingDown = Boolean(safeRead(deps.isShuttingDown, false));
    const tokenPresent = hasUpstoxToken();

    // Optionally probe Upstox /v2/user/profile with anti-abuse cooldown on ?verify=1.
    /** @type {Record<string, unknown> | null} */
    let verifiedToken = null;
    if (deps.provider && typeof deps.provider.verifyToken === 'function') {
      const shouldForce =
        forceVerify && now - lastForceVerifyAt >= FORCE_VERIFY_COOLDOWN_MS;
      if (shouldForce) {
        lastForceVerifyAt = now;
      }
      if (forceVerify || tokenPresent) {
        try {
          verifiedToken = await deps.provider.verifyToken({ force: shouldForce });
        } catch {
          verifiedToken = null;
        }
      }
    }

    const providerStatus = safeRead(
      deps.provider?.getStatus ? () => deps.provider.getStatus() : undefined,
      /** @type {Record<string, unknown>} */ ({})
    );
    const cacheSummary = safeRead(
      deps.marketCache?.getSummary ? () => deps.marketCache.getSummary() : undefined,
      /** @type {Record<string, unknown>} */ ({})
    );
    const freshness = safeRead(
      deps.marketCache?.getFreshnessStats
        ? () => deps.marketCache.getFreshnessStats(now)
        : undefined,
      /** @type {Record<string, unknown>} */ ({})
    );
    const flowStatus = safeRead(
      deps.flowEngine?.getStatus ? () => deps.flowEngine.getStatus() : undefined,
      /** @type {Record<string, unknown>} */ ({})
    );

    const httpDiagnostics = upstoxHttpClient.getDiagnostics();
    const cacheRegistryStats = serverCacheRegistry.getAllStats();
    const newsStatus = getNewsFeedStatus();
    const catalogueMeta = getInstrumentCatalogueStatus();
    const schedulerState = safeRead(deps.getSchedulerState, null);
    const sseClients = Math.max(0, Number(safeRead(deps.getSseClientCount, 0)) || 0);
    const proc = processMonitor.snapshot();

    const tokenHealthObj =
      verifiedToken ||
      (isPlainObject(providerStatus.tokenHealth) ? providerStatus.tokenHealth : null) || {
        checkedAt: null,
        valid: tokenPresent ? null : false,
        status: tokenPresent ? 'unknown' : 'no-token',
        errorCode: tokenPresent ? null : 'NO_TOKEN',
      };

    const connectionStatus =
      typeof providerStatus.connectionStatus === 'string'
        ? providerStatus.connectionStatus
        : tokenPresent
          ? 'disconnected'
          : 'no-token';

    const quotesCount =
      typeof cacheSummary.quotesCount === 'number'
        ? cacheSummary.quotesCount
        : typeof providerStatus.quotesCount === 'number'
          ? providerStatus.quotesCount
          : 0;

    const atmPremiumsCount =
      typeof cacheSummary.atmPremiumsCount === 'number'
        ? cacheSummary.atmPremiumsCount
        : typeof providerStatus.atmPremiumsCount === 'number'
          ? providerStatus.atmPremiumsCount
          : 0;

    const health = computeOverallHealth({
      shuttingDown,
      hasToken: tokenPresent,
      tokenStatus: String(tokenHealthObj.status || 'unknown'),
      marketOpen,
      connectionStatus,
      isFeedStale: Boolean(providerStatus.isFeedStale),
      quotesCount,
      circuitState: httpDiagnostics.circuit.state,
      ramUsagePct: proc.memory.ramUsagePct,
      eventLoopP99Ms: proc.eventLoopLag.p99Ms,
      flowError: typeof flowStatus.error === 'string' ? flowStatus.error : null,
      newsSourcesTotal: newsStatus.sourcesTotal,
      newsSourcesOk: newsStatus.sourcesOk,
      newsLastPoolAt: newsStatus.lastPoolAt,
    });

    if (compact) {
      return {
        ok: health.ok,
        status: health.status,
        issues: health.issues,
        at: now,
        date: istDate,
        marketOpen,
        provider: {
          id: providerStatus.id || CONFIG.PROVIDER?.ID || 'upstox',
          connectionStatus,
          isFeedStale: Boolean(providerStatus.isFeedStale),
          lastTickAt: providerStatus.lastTickAt ?? null,
        },
        token: {
          configured: tokenPresent,
          status: tokenHealthObj.status,
          valid: tokenHealthObj.valid ?? null,
        },
        counts: {
          quotes: quotesCount,
          atmPremiums: atmPremiumsCount,
          trackedInstruments: ALL_INSTRUMENTS.length,
          sseClients,
        },
        latencyMs: httpDiagnostics.avgLatencyMs,
        uptimeSec: proc.uptimeSec,
      };
    }

    return {
      ok: health.ok,
      status: health.status,
      issues: health.issues,
      at: now,
      date: istDate,
      marketOpen,
      shuttingDown,
      token: {
        configured: tokenPresent,
        ...tokenHealthObj,
      },
      provider: providerStatus,
      marketCache: {
        summary: cacheSummary,
        freshness,
      },
      flowEngine: flowStatus,
      httpClient: httpDiagnostics,
      caches: cacheRegistryStats,
      newsFeed: newsStatus,
      stream: {
        sseClients,
        maxClients: CONFIG.STREAM?.MAX_CLIENTS ?? 200,
      },
      catalogue: {
        coreIndicesCount: TRACKED_INDICES.length,
        sectorIndicesCount: TRACKED_SECTOR_INDICES.length,
        stocksCount: TRACKED_STOCKS.length,
        totalUniqueSpotCount: ALL_INSTRUMENTS.length,
        meta: catalogueMeta,
        scheduler: schedulerState,
      },
      runtime: getSafeRuntimeMeta(),
      process: proc,
    };
  }

  /**
   * Fast zero-I/O Render liveness/readiness handler (/health, /healthz).
   * Returns 503 during graceful shutdown so upstream load balancers drain traffic.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   */
  function handleHealth(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      writeJson(
        req,
        res,
        405,
        { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Method not allowed' },
        { Allow: 'GET, HEAD' }
      );
      return;
    }

    const shuttingDown = Boolean(safeRead(deps.isShuttingDown, false));
    const statusCode = shuttingDown ? 503 : 200;

    writeJson(req, res, statusCode, {
      ok: !shuttingDown,
      status: shuttingDown ? 'shutting-down' : 'alive',
      at: Date.now(),
      date: getIstDateKey(),
      uptimeSec: Math.max(0, Math.floor(process.uptime())),
    });
  }

  /**
   * Full or compact /api/status diagnostics handler.
   * Supports ?compact=1 and ?verify=1 query flags.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {URL} [parsedUrl]
   */
  async function handleStatus(req, res, parsedUrl) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      writeJson(
        req,
        res,
        405,
        { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Method not allowed' },
        { Allow: 'GET, HEAD' }
      );
      return;
    }

    try {
      const url = resolveRequestUrl(req, parsedUrl);
      const compactParam = (url.searchParams.get('compact') || '').trim().toLowerCase();
      const verifyParam = (url.searchParams.get('verify') || '').trim().toLowerCase();

      const compact = compactParam === '1' || compactParam === 'true';
      const forceVerify = verifyParam === '1' || verifyParam === 'true';

      const payload = await buildStatusPayload({ compact, forceVerify });
      const statusCode = payload.status === 'shutting-down' ? 503 : 200;
      writeJson(req, res, statusCode, payload);
    } catch (err) {
      console.warn(
        '[Route:STATUS] Status aggregation failed:',
        err instanceof Error ? err.message : String(err)
      );
      writeJson(req, res, 500, {
        ok: false,
        code: 'STATUS_INTERNAL_ERROR',
        status: 'unhealthy',
        error: 'Status diagnostics temporarily unavailable.',
        at: Date.now(),
      });
    }
  }

  /**
   * Releases the perf_hooks event-loop monitor on graceful server shutdown.
   */
  function destroy() {
    processMonitor.destroy();
  }

  return {
    handleHealth,
    handleStatus,
    buildStatusPayload,
    destroy,
  };
}
