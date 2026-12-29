// server/INDEX.mjs
/**
 * ============================================================================
 * FILE: server/INDEX.mjs — STEP 00 (FILE 18/18)
 * MASTER HTTP SERVER, ROUTE DISPATCHER, SCHEDULER & GRACEFUL SHUTDOWN
 * ============================================================================
 *
 * Single Responsibility:
 *   Act as the zero-dependency composition root for the Stock Pulse Node.js
 *   backend (pure ESM, Render 512MB RAM & Cloudflare CORS hardened):
 *     - Listen-first boot sequence so /health responds immediately on deploy.
 *     - Wires MARKET_FILE, FLOW_ENGINE, PROVIDERS/INDEX (createProvider),
 *       NEWS_FEED, daily F&O catalogue scheduler, and all 8 ROUTES/* handlers.
 *     - Uses CONFIG.resolveCorsOrigin() for exact, multi-origin & *.pages.dev
 *       allowlisting with ETag / Retry-After / X-Refresh-Throttled exposed.
 *     - Render-tuned HTTP keep-alive & header timeouts (SSE exempted from
 *       requestTimeout), URL length guard, pathname write-back normalization,
 *       and security headers.
 *     - Overlap-safe background schedulers with per-task auto-clearing error
 *       state, dirty-checked disk persistence, session-aware ATM sweep, Flow
 *       Engine refresh, and structural-only catalogue rotation propagation.
 *     - Single-source SSE tick broadcast via provider.onTickBatch(batch, entry)
 *       using entry.seq plus cold-boot broadcastSnapshot({ onlyAwaiting: true })
 *       promotion after initial REST spot snapshot hydration.
 *     - Two-phase SIGINT/SIGTERM graceful drain (503 /health -> SSE shutdown
 *       event -> HTTP close -> disk snapshot save -> subsystem teardown).
 *     - Main-module entry guard so Termux can import/test createAppServer()
 *       without auto-binding a live port.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs, server/INSTRUMENTS_DATA.mjs,
 *              server/UTILS/CACHE_STORE.mjs, server/ENGINE/MARKET_FILE.mjs,
 *              server/ENGINE/FLOW_ENGINE.mjs, server/ENGINE/NEWS_FEED.mjs,
 *              server/PROVIDERS/INDEX.mjs, server/ROUTES/*
 *   - Exports: createAppServer, startServer
 *   - State:   http.Server handle, shuttingDown flag, scheduler timer handle
 *              with inFlight guards & per-task error state, daily F&O scheduler
 *              object, catalogue unsubscribe handle, and safety shutdown timer.
 *
 * Connected Modules:
 *   - Imports: All 18 modular files under server/
 *   - Used by: package.json ("start": "node server/INDEX.mjs")
 * ============================================================================
 */

import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  CONFIG,
  getIstDateKey,
  hasUpstoxToken,
  isIstMarketSession,
  resolveCorsOrigin,
} from './CONFIG.mjs';
import {
  ALL_INSTRUMENTS,
  TRACKED_INDICES,
  TRACKED_SECTOR_INDICES,
  TRACKED_STOCKS,
  startDailyFnoUniverseScheduler,
  subscribeCatalogue,
  syncFnoUniverseFromUpstox,
} from './INSTRUMENTS_DATA.mjs';
import { serverCacheRegistry } from './UTILS/CACHE_STORE.mjs';
import { createMarketCache } from './ENGINE/MARKET_FILE.mjs';
import { createFlowEngine } from './ENGINE/FLOW_ENGINE.mjs';
import { clearNewsCache, warmNewsPool } from './ENGINE/NEWS_FEED.mjs';
import { createProvider } from './PROVIDERS/INDEX.mjs';

import { createStatusRoute } from './ROUTES/STATUS.mjs';
import { createQuotesRoute } from './ROUTES/QUOTES.mjs';
import { createStreamRoute } from './ROUTES/STREAM.mjs';
import { createOptionsAtmRoute } from './ROUTES/OPTIONS_ATM.mjs';
import { createMarketRoute } from './ROUTES/MARKET.mjs';
import { createCandlesRoute } from './ROUTES/CANDLES.mjs';
import { createInstrumentsRoute } from './ROUTES/INSTRUMENTS.mjs';
import { createNewsRoute } from './ROUTES/NEWS.mjs';
import { createCalendarRoute } from './ROUTES/CALENDAR.mjs';
import { createAiRoute } from './ROUTES/AI.mjs';

const MAX_URL_LENGTH = 2_048;
const KEEP_ALIVE_TIMEOUT_MS = 65_000;
const HEADERS_TIMEOUT_MS = 66_000;
const REQUEST_TIMEOUT_MS = 30_000;
const SHUTDOWN_TIMEOUT_MS = 10_000;

const ATM_SWEEP_OPEN_MS = 12_000;
const ATM_SWEEP_CLOSED_MS = 5 * 60_000;
const FLOW_REFRESH_OPEN_MS = 60_000;
const FLOW_REFRESH_CLOSED_MS = 10 * 60_000;
const SCHEDULER_TICK_MS = 5_000;
const DISK_SAVE_INTERVAL_MS = 30_000;

const BASE_SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
});

const CORS_ALLOW_METHODS = 'GET, HEAD, POST, OPTIONS';
const CORS_ALLOW_HEADERS =
  'Content-Type, Accept, Authorization, If-None-Match, Last-Event-ID, X-Sync-Key';
const CORS_EXPOSE_HEADERS =
  'ETag, Retry-After, X-Refresh-Throttled, Content-Encoding';

const API_MANIFEST_ROUTES = Object.freeze([
  '/health',
  '/healthz',
  '/api/health',
  '/api/status',
  '/api/calendar/holidays',
  '/api/quotes',
  '/api/quotes/:symbol',
  '/api/stream',
  '/api/options/atm',
  '/api/options/atm/:symbol',
  '/api/options/expiries/:symbol',
  '/api/options/chain/:symbol',
  '/api/market',
  '/api/market/analytics',
  '/api/market/analytics/:symbol',
  '/api/market/ladders',
  '/api/market/ladders/:symbol',
  '/api/market/minutes',
  '/api/market/:symbol',
  '/api/candles/history',
  '/api/candles/history/:symbol',
  '/api/candles/intraday',
  '/api/candles/intraday/:symbol',
  '/api/instruments',
  '/api/instruments/search',
  '/api/instruments/sectors',
  '/api/instruments/sectors/:sector',
  '/api/instruments/status',
  '/api/instruments/sync',
  '/api/instruments/:symbol',
  '/api/news',
  '/api/news/sources',
  '/api/news/:symbol',
  '/api/ai/status',
  '/api/ai/analyze',
  '/api/ai/chat',
]);

/**
 * Applies security and CORS headers using CONFIG.mjs `resolveCorsOrigin()`,
 * supporting exact origins, multi-origin lists, and `*.pages.dev` previews.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @returns {boolean} True when the request was an OPTIONS preflight and ended.
 */
function applyCorsAndSecurityHeaders(req, res) {
  for (const [k, v] of Object.entries(BASE_SECURITY_HEADERS)) {
    res.setHeader(k, v);
  }

  const rawOrigin = Array.isArray(req.headers.origin)
    ? req.headers.origin[0]
    : req.headers.origin;
  const resolvedOrigin = resolveCorsOrigin(rawOrigin);

  if (resolvedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', resolvedOrigin);
    res.setHeader('Access-Control-Expose-Headers', CORS_EXPOSE_HEADERS);
    if (resolvedOrigin !== '*') {
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }
  } else if (rawOrigin) {
    res.setHeader('Vary', 'Origin');
  }

  if (req.method === 'OPTIONS') {
    if (!resolvedOrigin && rawOrigin) {
      res.writeHead(403, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(
        JSON.stringify({
          ok: false,
          code: 'CORS_FORBIDDEN',
          error: 'Origin not allowed.',
        })
      );
      return true;
    }

    res.writeHead(204, {
      'Access-Control-Allow-Methods': CORS_ALLOW_METHODS,
      'Access-Control-Allow-Headers': CORS_ALLOW_HEADERS,
      'Access-Control-Max-Age': '86400',
    });
    res.end();
    return true;
  }

  return false;
}

/**
 * Writes a JSON response with no-store headers, honoring HEAD requests.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {number} statusCode
 * @param {Record<string, unknown>} payload
 * @param {Record<string, string>} [extraHeaders]
 */
function writeJson(req, res, statusCode, payload, extraHeaders = {}) {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
    Pragma: 'no-cache',
    'Content-Length': String(body.byteLength),
    ...extraHeaders,
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(body);
}

/**
 * Normalizes request pathname safely (collapses trailing/double slashes and
 * writes the canonical pathname back onto `url` for downstream route parsers).
 *
 * @param {string} rawUrl
 * @returns {{ ok: true, url: URL, pathname: string } | { ok: false, status: number, code: string, error: string }}
 */
function parseSafeRequestUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) {
    return {
      ok: true,
      url: new URL('/', 'http://localhost'),
      pathname: '/',
    };
  }

  if (rawUrl.length > MAX_URL_LENGTH) {
    return {
      ok: false,
      status: 414,
      code: 'URI_TOO_LONG',
      error: `Request URL exceeds maximum length (${MAX_URL_LENGTH}).`,
    };
  }

  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    const collapsed = parsed.pathname.replace(/\/{2,}/g, '/');
    const normalized =
      collapsed.length > 1 ? collapsed.replace(/\/+$/, '') : collapsed;
    parsed.pathname = normalized;
    return { ok: true, url: parsed, pathname: normalized };
  } catch {
    return {
      ok: false,
      status: 400,
      code: 'BAD_REQUEST',
      error: 'Malformed request URL.',
    };
  }
}

/**
 * Safe helper to check whether a function exists on an injected object.
 *
 * @param {unknown} obj
 * @param {string} key
 * @returns {boolean}
 */
function hasMethod(obj, key) {
  return Boolean(
    obj &&
      typeof obj === 'object' &&
      typeof /** @type {Record<string, unknown>} */ (obj)[key] === 'function'
  );
}

/**
 * Builds the complete Stock Pulse HTTP server, wires all subsystems & routes,
 * and returns lifecycle controls without auto-binding a port.
 *
 * @param {{
 *   marketCache?: ReturnType<typeof createMarketCache>,
 *   flowEngine?: ReturnType<typeof createFlowEngine>,
 *   provider?: Record<string, unknown>,
 *   cacheDir?: string
 * }} [overrides]
 */
export function createAppServer(overrides = {}) {
  let shuttingDown = false;
  let started = false;
  let stopped = false;

  /** @type {{ stop?: () => void, triggerNow?: (reason?: string) => Promise<unknown>, getSyncState?: () => Record<string, unknown> } | null} */
  let fnoScheduler = null;

  const taskErrors = {
    atm: /** @type {string | null} */ (null),
    flow: /** @type {string | null} */ (null),
    disk: /** @type {string | null} */ (null),
  };

  const schedulerState = {
    lastAtmSweepAt: /** @type {number | null} */ (null),
    lastFlowRefreshAt: /** @type {number | null} */ (null),
    lastDiskSaveAt: /** @type {number | null} */ (null),
    atmInFlight: false,
    flowInFlight: false,
    diskSaveInFlight: false,
    lastError: /** @type {string | null} */ (null),
  };

  /**
   * Records or clears one background task's error and recomputes `lastError`
   * so recovered sweeps never leave stale boot errors in `/api/status`.
   *
   * @param {'atm' | 'flow' | 'disk'} task
   * @param {unknown} err
   */
  function setTaskError(task, err) {
    taskErrors[task] =
      err === null ? null : err instanceof Error ? err.message : String(err);
    schedulerState.lastError =
      taskErrors.flow || taskErrors.atm || taskErrors.disk || null;
  }

  // 1. Core state stores & engines (exact CONFIG.PATHS.CACHE_DIR & contracts)
  const marketCache =
    overrides.marketCache ||
    createMarketCache({
      dataDir: overrides.cacheDir ?? CONFIG.PATHS.CACHE_DIR,
    });

  const provider =
    overrides.provider ||
    createProvider(ALL_INSTRUMENTS);

  const flowEngine =
    overrides.flowEngine ||
    createFlowEngine({
      getQuoteCache: () => marketCache.getQuotesMap(),
    });

  // 2. Wire all 9 modular route handlers
  const streamRoute = createStreamRoute({
    marketCache,
    provider,
    isShuttingDown: () => shuttingDown,
  });

  const statusRoute = createStatusRoute({
    provider,
    marketCache,
    flowEngine,
    getSseClientCount: () => streamRoute.getClientCount(),
    getSchedulerState: () => fnoScheduler?.getSyncState?.() ?? { ...schedulerState },
    isShuttingDown: () => shuttingDown,
  });

  const quotesRoute = createQuotesRoute({
    marketCache,
    provider,
    isShuttingDown: () => shuttingDown,
  });

  const optionsAtmRoute = createOptionsAtmRoute({
    marketCache,
    provider,
    flowEngine,
    isShuttingDown: () => shuttingDown,
  });

  const marketRoute = createMarketRoute({
    flowEngine,
    isShuttingDown: () => shuttingDown,
  });

  const candlesRoute = createCandlesRoute({
    provider,
    isShuttingDown: () => shuttingDown,
  });

  // Real daily F&O universe sync hook wired to scheduler & POST /api/instruments/sync
  const runFnoSync = async (opts) => {
    const reason = opts?.reason || 'manual-api';
    return syncFnoUniverseFromUpstox({ pass: reason });
  };

  const instrumentsRoute = createInstrumentsRoute({
    getSchedulerState: () => fnoScheduler?.getSyncState?.() ?? null,
    triggerSync: runFnoSync,
    isShuttingDown: () => shuttingDown,
  });

  const newsRoute = createNewsRoute({
    isShuttingDown: () => shuttingDown,
  });

  const calendarRoute = createCalendarRoute({
    isShuttingDown: () => shuttingDown,
  });

  const aiRoute = createAiRoute({
    isShuttingDown: () => shuttingDown,
  });

  // 3. Reactive live fan-out wiring (single-source SSE ticks via entry.seq)
  /** @type {Array<() => void>} */
  const unsubscribers = [];

  if (hasMethod(provider, 'onTickBatch')) {
    const unsub = /** @type {Function} */ (provider.onTickBatch)((batch, entry) => {
      streamRoute.broadcastTicks(batch, entry?.seq);
    });
    if (typeof unsub === 'function') {
      unsubscribers.push(unsub);
    }
  } else if (hasMethod(provider, 'on')) {
    const onTicks = (batch, entry) => {
      if (batch && typeof batch === 'object') {
        marketCache.mergeQuotes(batch);
        streamRoute.broadcastTicks(batch, typeof entry === 'number' ? entry : entry?.seq);
      }
    };
    const onAtm = (premiums, at) => {
      if (premiums && typeof premiums === 'object') {
        marketCache.replaceAtmPremiums(premiums);
        streamRoute.broadcastAtmPremiums(premiums, at);
      }
    };
    const onStatus = (payload) => streamRoute.broadcastStatus(payload);
    /** @type {Function} */ (provider.on)('ticks', onTicks);
    /** @type {Function} */ (provider.on)('atm', onAtm);
    /** @type {Function} */ (provider.on)('status', onStatus);
    if (hasMethod(provider, 'off')) {
      unsubscribers.push(() => {
        /** @type {Function} */ (provider.off)('ticks', onTicks);
        /** @type {Function} */ (provider.off)('atm', onAtm);
        /** @type {Function} */ (provider.off)('status', onStatus);
      });
    }
  }

  if (hasMethod(provider, 'onStatusChange')) {
    const unsub = /** @type {Function} */ (provider.onStatusChange)((payload) => {
      streamRoute.broadcastStatus(payload);
    });
    if (typeof unsub === 'function') {
      unsubscribers.push(unsub);
    }
  }

  // Propagate structural daily catalogue rotations into provider & marketCache;
  // metadata-only updates (lotSize / sector backfill) keep WS & option maps warm.
  const unsubCatalogue = subscribeCatalogue((event) => {
    const diff = event?.diff;
    const isStructural =
      !diff ||
      (Array.isArray(diff.added) && diff.added.length > 0) ||
      (Array.isArray(diff.removed) && diff.removed.length > 0) ||
      (Array.isArray(diff.keyChanged) && diff.keyChanged.length > 0);

    if (isStructural) {
      if (hasMethod(provider, 'setUniverse')) {
        try {
          /** @type {Function} */ (provider.setUniverse)(ALL_INSTRUMENTS);
        } catch {
          // Keep active universe if provider swap throws.
        }
      }
      if (hasMethod(marketCache, 'setUniverse')) {
        try {
          marketCache.setUniverse(ALL_INSTRUMENTS);
        } catch {
          // Keep active cache universe if swap throws.
        }
      }
    }

    streamRoute.broadcastStatus({
      event: 'catalogue-rotated',
      structural: isStructural,
      revision: event?.meta?.revision ?? null,
      totalUniqueSpotCount: ALL_INSTRUMENTS.length,
    });
  });
  unsubscribers.push(unsubCatalogue);
  // 4. Overlap-safe background scheduler loop (ATM sweep + Flow Engine + dirty disk save)
  /** @type {NodeJS.Timeout | null} */
  let schedulerTimer = null;

  async function runSchedulerTick() {
    if (shuttingDown || !hasUpstoxToken()) {
      return;
    }

    const now = Date.now();
    const marketOpen = isIstMarketSession(now);
    const atmCadence = marketOpen ? ATM_SWEEP_OPEN_MS : ATM_SWEEP_CLOSED_MS;
    const flowCadence = marketOpen ? FLOW_REFRESH_OPEN_MS : FLOW_REFRESH_CLOSED_MS;

    if (
      !schedulerState.atmInFlight &&
      hasMethod(provider, 'refreshAtmOptionPremiums') &&
      (schedulerState.lastAtmSweepAt === null ||
        now - schedulerState.lastAtmSweepAt >= atmCadence)
    ) {
      schedulerState.atmInFlight = true;
      schedulerState.lastAtmSweepAt = now;
      Promise.resolve()
        .then(() => /** @type {Function} */ (provider.refreshAtmOptionPremiums)())
        .then((premiums) => {
          setTaskError('atm', null);
          if (premiums && typeof premiums === 'object' && Object.keys(premiums).length > 0) {
            marketCache.replaceAtmPremiums(premiums);
            streamRoute.broadcastAtmPremiums(premiums, Date.now());
          }
        })
        .catch((err) => {
          setTaskError('atm', err);
        })
        .finally(() => {
          schedulerState.atmInFlight = false;
        });
    }

    if (
      !schedulerState.flowInFlight &&
      hasMethod(flowEngine, 'getMarket') &&
      (schedulerState.lastFlowRefreshAt === null ||
        now - schedulerState.lastFlowRefreshAt >= flowCadence)
    ) {
      schedulerState.flowInFlight = true;
      schedulerState.lastFlowRefreshAt = now;
      Promise.resolve()
        .then(() => flowEngine.getMarket({ force: false }))
        .then(() => {
          setTaskError('flow', null);
        })
        .catch((err) => {
          setTaskError('flow', err);
        })
        .finally(() => {
          schedulerState.flowInFlight = false;
        });
    }

    const hasUnsavedChanges = hasMethod(marketCache, 'getSummary')
      ? Boolean(marketCache.getSummary()?.unsavedChanges)
      : true;

    if (
      hasUnsavedChanges &&
      !schedulerState.diskSaveInFlight &&
      hasMethod(marketCache, 'saveToDiskAsync') &&
      (schedulerState.lastDiskSaveAt === null ||
        now - schedulerState.lastDiskSaveAt >= DISK_SAVE_INTERVAL_MS)
    ) {
      schedulerState.diskSaveInFlight = true;
      schedulerState.lastDiskSaveAt = now;
      Promise.resolve()
        .then(() => /** @type {Function} */ (marketCache.saveToDiskAsync)())
        .then(() => {
          setTaskError('disk', null);
        })
        .catch((err) => {
          setTaskError('disk', err);
        })
        .finally(() => {
          schedulerState.diskSaveInFlight = false;
        });
    }
  }

  // 5. Primary HTTP Request Dispatcher (O(1) prefix routing)
  const server = http.createServer(async (req, res) => {
    try {
      const handledPreflight = applyCorsAndSecurityHeaders(req, res);
      if (handledPreflight) {
        return;
      }

      const parsed = parseSafeRequestUrl(req.url || '/');
      if (!parsed.ok) {
        writeJson(req, res, parsed.status, {
          ok: false,
          code: parsed.code,
          error: parsed.error,
        });
        return;
      }

      const { url, pathname } = parsed;

      // Exempt long-lived SSE connections from the 30s HTTP request timeout.
      if (pathname === '/api/stream') {
        req.setTimeout(0);
        res.setTimeout(0);
        streamRoute.handleStream(req, res, url);
        return;
      }

      // Root API manifest
      if (pathname === '/') {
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
        writeJson(req, res, 200, {
          ok: true,
          service: 'Stock Pulse Market API',
          schema: 1,
          date: getIstDateKey(),
          marketOpen: isIstMarketSession(),
          counts: {
            coreIndices: TRACKED_INDICES.length,
            sectorIndices: TRACKED_SECTOR_INDICES.length,
            stocks: TRACKED_STOCKS.length,
            totalUniqueSpot: ALL_INSTRUMENTS.length,
          },
          routes: API_MANIFEST_ROUTES,
        });
        return;
      }

      // Liveness probes (Render zero-downtime deploy checks)
      if (
        pathname === '/health' ||
        pathname === '/healthz' ||
        pathname === '/api/health'
      ) {
        statusRoute.handleHealth(req, res);
        return;
      }

      if (pathname === '/api/status') {
        await statusRoute.handleStatus(req, res, url);
        return;
      }

      if (pathname === '/api/quotes' || pathname.startsWith('/api/quotes/')) {
        quotesRoute.handleQuotes(req, res, url);
        return;
      }

      if (
        pathname === '/api/options/atm' ||
        pathname.startsWith('/api/options/atm/') ||
        pathname === '/api/options/expiries' ||
        pathname.startsWith('/api/options/expiries/') ||
        pathname === '/api/options/chain' ||
        pathname.startsWith('/api/options/chain/')
      ) {
        await optionsAtmRoute.handleOptionsAtm(req, res, url);
        return;
      }

      if (pathname === '/api/market' || pathname.startsWith('/api/market/')) {
        await marketRoute.handleMarket(req, res, url);
        return;
      }

      if (
        pathname === '/api/candles/history' ||
        pathname.startsWith('/api/candles/history/') ||
        pathname === '/api/candles/intraday' ||
        pathname.startsWith('/api/candles/intraday/')
      ) {
        await candlesRoute.handleCandles(req, res, url);
        return;
      }

      if (
        pathname === '/api/instruments' ||
        pathname.startsWith('/api/instruments/')
      ) {
        await instrumentsRoute.handleInstruments(req, res, url);
        return;
      }

      if (pathname === '/api/news' || pathname.startsWith('/api/news/')) {
        await newsRoute.handleNews(req, res, url);
        return;
      }

      if (pathname === '/api/calendar/holidays' || pathname.startsWith('/api/calendar/')) {
        await calendarRoute.handleCalendar(req, res, url);
        return;
      }

      if (pathname === '/api/ai' || pathname.startsWith('/api/ai/')) {
        await aiRoute.handleAi(req, res, url);
        return;
      }

      writeJson(req, res, 404, {
        ok: false,
        code: 'NOT_FOUND',
        error: `Route not found: ${pathname}`,
      });
    } catch (err) {
      console.error(
        '[SERVER] Unhandled request error:',
        err instanceof Error ? err.message : String(err)
      );
      if (!res.headersSent) {
        writeJson(req, res, 500, {
          ok: false,
          code: 'INTERNAL_SERVER_ERROR',
          error: 'An unexpected server error occurred.',
        });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // Render / reverse-proxy timeout tuning (headersTimeout > keepAliveTimeout).
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  server.requestTimeout = REQUEST_TIMEOUT_MS;

  /**
   * Starts non-blocking background warm-up (news pool, daily F&O scheduler,
   * initial REST quote snapshot + SSE promotion, Upstox WS startFeed, and
   * ATM/Flow schedulers).
   */
  function startBackgroundServices() {
    if (started || shuttingDown) {
      return;
    }
    started = true;

    // Warm 16-feed direct news pool asynchronously (never blocks boot/health).
    warmNewsPool().catch(() => {});

    // Start daily 06:00/08:00 IST F&O universe rotation scheduler.
    if (typeof startDailyFnoUniverseScheduler === 'function') {
      try {
        fnoScheduler = startDailyFnoUniverseScheduler();
      } catch (err) {
        console.warn(
          '[SERVER] Daily F&O scheduler start skipped:',
          err instanceof Error ? err.message : String(err)
        );
      }
    }

    // Start provider live WebSocket via startFeed(onQuotes) & initial REST snapshot.
    if (hasUpstoxToken()) {
      if (hasMethod(provider, 'fetchSnapshotQuotes')) {
        Promise.resolve()
          .then(() => /** @type {Function} */ (provider.fetchSnapshotQuotes)())
          .then((quotes) => {
            if (quotes && typeof quotes === 'object' && Object.keys(quotes).length > 0) {
              marketCache.mergeQuotes(quotes);
              if (hasMethod(streamRoute, 'broadcastSnapshot')) {
                streamRoute.broadcastSnapshot({ onlyAwaiting: true });
              }
            }
          })
          .catch((err) => {
            console.warn(
              '[SERVER] Initial quote snapshot skipped:',
              err instanceof Error ? err.message : String(err)
            );
          });
      }

      if (hasMethod(provider, 'startFeed')) {
        Promise.resolve()
          .then(() =>
            /** @type {Function} */ (provider.startFeed)((batch) => {
              if (batch && typeof batch === 'object') {
                marketCache.mergeQuotes(batch);
              }
            })
          )
          .catch((err) => {
            console.warn(
              '[SERVER] Provider startFeed skipped:',
              err instanceof Error ? err.message : String(err)
            );
          });
      }
    }

    schedulerTimer = setInterval(() => {
      runSchedulerTick().catch(() => {});
    }, SCHEDULER_TICK_MS);
    if (typeof schedulerTimer.unref === 'function') {
      schedulerTimer.unref();
    }
  }

  /**
   * Two-phase graceful shutdown:
   *   Phase 1: Mark shuttingDown (503 on /health), stop schedulers, emit SSE
   *            shutdown event, and stop accepting new HTTP connections.
   *   Phase 2: Close idle keep-alive sockets, persist marketCache to disk, and
   *            deterministically destroy all routes, engines, provider & caches.
   */
  async function shutdown(reason = 'manual') {
    if (stopped) {
      return;
    }
    stopped = true;
    shuttingDown = true;

    console.log(`[SERVER] Graceful shutdown initiated (${reason})...`);

    if (schedulerTimer) {
      clearInterval(schedulerTimer);
      schedulerTimer = null;
    }

    if (fnoScheduler && typeof fnoScheduler.stop === 'function') {
      try {
        fnoScheduler.stop();
      } catch {
        // Continue shutdown.
      }
      fnoScheduler = null;
    }

    for (const unsub of unsubscribers) {
      try {
        unsub();
      } catch {
        // Continue draining remaining listeners.
      }
    }
    unsubscribers.length = 0;

    // Drain SSE streams first so clients reconnect cleanly.
    streamRoute.destroy();

    await new Promise((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
      if (typeof server.closeIdleConnections === 'function') {
        server.closeIdleConnections();
      }
    });

    // Persist same-day spot & ATM snapshot cleanly before tearing down.
    if (hasMethod(marketCache, 'saveToDiskAsync')) {
      try {
        await /** @type {Function} */ (marketCache.saveToDiskAsync)();
      } catch {
        // Non-fatal on shutdown.
      }
    } else if (hasMethod(marketCache, 'saveToDisk')) {
      try {
        /** @type {Function} */ (marketCache.saveToDisk)();
      } catch {
        // Non-fatal on shutdown.
      }
    }

    statusRoute.destroy();
    quotesRoute.destroy();
    optionsAtmRoute.destroy();
    marketRoute.destroy();
    candlesRoute.destroy();
    instrumentsRoute.destroy();
    newsRoute.destroy();

    if (hasMethod(provider, 'destroy')) {
      try {
        await /** @type {Function} */ (provider.destroy)();
      } catch {
        // Ignore provider cleanup errors during shutdown.
      }
    } else if (hasMethod(provider, 'stopFeed')) {
      try {
        await /** @type {Function} */ (provider.stopFeed)();
      } catch {
        // Ignore provider stop errors during shutdown.
      }
    }

    if (hasMethod(flowEngine, 'destroy')) {
      try {
        flowEngine.destroy();
      } catch {
        // Ignore flow engine cleanup errors during shutdown.
      }
    }

    clearNewsCache();
    calendarRoute.destroy();
    serverCacheRegistry.clearAll?.();

    if (hasMethod(marketCache, 'destroy')) {
      try {
        marketCache.destroy();
      } catch {
        // Ignore market cache cleanup errors during shutdown.
      }
    }

    console.log('[SERVER] Shutdown complete.');
  }

  return {
    server,
    startBackgroundServices,
    shutdown,
    isShuttingDown: () => shuttingDown,
    routes: {
      statusRoute,
      quotesRoute,
      streamRoute,
      optionsAtmRoute,
      marketRoute,
      candlesRoute,
      instrumentsRoute,
      newsRoute,
      calendarRoute,
    },
    subsystems: {
      marketCache,
      flowEngine,
      provider,
    },
  };
}

/**
 * Boots the Stock Pulse HTTP server (listen-first for Render health checks),
 * attaches SIGINT/SIGTERM & crash safety handlers, and begins background warm-up.
 *
 * @param {Parameters<typeof createAppServer>[0] & { host?: string, port?: number }} [options]
 */
export async function startServer(options = {}) {
  const host = options.host || CONFIG.SERVER?.HOST || '0.0.0.0';
  const port = Number(options.port ?? CONFIG.SERVER?.PORT ?? 4000);

  const app = createAppServer(options);

  // Restore persisted same-day market snapshot before binding (non-fatal).
  if (hasMethod(app.subsystems.marketCache, 'loadFromDisk')) {
    try {
      await /** @type {Function} */ (app.subsystems.marketCache.loadFromDisk)();
    } catch {
      // Cold boot continues cleanly.
    }
  }

  await new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(port, host, () => {
      app.server.removeListener('error', reject);
      resolve();
    });
  });

  console.log(
    `[SERVER] Stock Pulse API listening on http://${host}:${port} ` +
      `(env=${CONFIG.ENV || 'development'}, ` +
      `instruments=${ALL_INSTRUMENTS.length}, token=${hasUpstoxToken() ? 'set' : 'missing'})`
  );

  app.startBackgroundServices();

  let exitStarted = false;
  const handleSignal = (signal) => {
    if (exitStarted) {
      return;
    }
    exitStarted = true;

    const forceExitTimer = setTimeout(() => {
      console.error(`[SERVER] Forced exit after ${SHUTDOWN_TIMEOUT_MS}ms timeout.`);
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    if (typeof forceExitTimer.unref === 'function') {
      forceExitTimer.unref();
    }

    app
      .shutdown(signal)
      .then(() => {
        clearTimeout(forceExitTimer);
        process.exit(0);
      })
      .catch(() => {
        clearTimeout(forceExitTimer);
        process.exit(1);
      });
  };

  process.once('SIGTERM', () => handleSignal('SIGTERM'));
  process.once('SIGINT', () => handleSignal('SIGINT'));

  process.on('unhandledRejection', (reason) => {
    console.error(
      '[SERVER] Unhandled rejection:',
      reason instanceof Error ? reason.message : String(reason)
    );
  });

  process.on('uncaughtException', (err) => {
    console.error(
      '[SERVER] Uncaught exception:',
      err instanceof Error ? err.message : String(err)
    );
  });

  return app;
}

// Direct-execution entry guard (safe for Termux import/smoke tests).
const isMainModule =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMainModule) {
  startServer().catch((err) => {
    console.error(
      '[SERVER] Fatal boot error:',
      err instanceof Error ? err.message : String(err)
    );
    process.exit(1);
  });
}
