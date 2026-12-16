/**
 * ============================================================================
 * FILE: server/INDEX.mjs
 * STEP 16/16 — MASTER HTTP SERVER BOOT, ROUTER & ORCHESTRATOR
 * ============================================================================
 * Single Responsibility: Node.js HTTP server bootstrapper, modular route
 * dispatcher, background task coordinator, and graceful shutdown manager.
 *
 * Strict Rule #3 Compliance:
 *   - 100% SPOT PRICE + REAL OPTION CHAIN ONLY.
 *   - ZERO Futures data across all routes and background tasks.
 *
 * Endpoints Mounted:
 *   GET /api/status           — System health & Upstox WebSocket telemetry
 *   GET /api/quotes           — Real-time Spot quotes snapshot (248 instruments)
 *   GET /api/quotes/:symbol   — Single Spot instrument quote
 *   GET /api/stream           — Real-time SSE live spot ticks
 *   GET /api/options/atm      — Real ATM & 1-Step ITM Option Chain premiums
 *   GET /api/market           — Schema-1 Option Chain + Greeks (0 Futures)
 *   GET /api/candles/history  — Historical Spot candles
 *   GET /api/candles/intraday — Intraday 1m/30m Spot candles
 *   GET /api/instruments     — Master Spot universe (220 stocks + 28 indices)
 *   GET /api/news             — AI financial news headlines
 * ============================================================================
 */

import http from 'node:http';
import { CONFIG, validateConfig } from './CONFIG.mjs';
import { ALL_INSTRUMENTS } from './INSTRUMENTS_DATA.mjs';
import { createProvider } from './PROVIDERS/INDEX.mjs';
import { createFlowEngine } from './FLOW_ENGINE.mjs';
import { createMarketCache } from './MARKET_FILE.mjs';

// Modular Route Handlers
import { handleStatusRoute } from './ROUTES/STATUS.mjs';
import { handleQuotesRoute } from './ROUTES/QUOTES.mjs';
import { handleStreamRoute, broadcastToClients } from './ROUTES/STREAM.mjs';
import { handleOptionsAtmRoute } from './ROUTES/OPTIONS_ATM.mjs';
import { handleMarketRoute } from './ROUTES/MARKET.mjs';
import { handleCandlesRoute } from './ROUTES/CANDLES.mjs';
import { handleInstrumentsRoute } from './ROUTES/INSTRUMENTS.mjs';
import { handleNewsRoute } from './ROUTES/NEWS.mjs';

const log = (...args) => console.log(new Date().toISOString(), '[Server]', ...args);

// 1. Validate Environment Configurations
validateConfig();

// 2. Initialize Central In-Memory Cache with Atomic Disk Backup
const marketCache = createMarketCache({ dataDir: CONFIG.PATHS.CACHE_DIR });
marketCache.loadFromDisk();

// 3. Initialize Provider and Flow Engine (100% Spot + Real Option Chain)
const provider = createProvider(ALL_INSTRUMENTS);
const flowEngine = createFlowEngine({
  getQuoteCache: () => marketCache.getQuotesMap(),
});

// 4. Active Server-Sent Events (SSE) Subscribers Set
const sseClients = new Set();

const SECURITY_HEADERS = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Access-Control-Allow-Origin': CONFIG.SERVER.CORS_ORIGIN,
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
});

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, SECURITY_HEADERS);
  res.end(JSON.stringify(data));
}

// 5. Node.js HTTP Server Setup & Hardened Timeouts
const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...SECURITY_HEADERS,
        'Access-Control-Max-Age': '86400',
      });
      return res.end();
    }

    let url;
    let pathname;
    try {
      url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return sendJson(res, 400, { success: false, error: 'Malformed URL' });
    }

    // Health & System Status: /api/status | /api/health
    if (pathname === '/api/status' || pathname === '/api/health') {
      return handleStatusRoute(req, res, {
        provider,
        universe: ALL_INSTRUMENTS,
        quoteCache: marketCache.getQuotesMap(),
        sseClients,
      });
    }

    // Live Spot Quotes: /api/quotes | /api/quotes/:symbol
    if (pathname === '/api/quotes' || pathname.startsWith('/api/quotes/')) {
      return handleQuotesRoute(req, res, url, pathname, {
        quoteCache: marketCache.getQuotesMap(),
      });
    }

    // Real-Time Server-Sent Events (SSE) Stream: /api/stream
    if (pathname === '/api/stream') {
      return handleStreamRoute(req, res, {
        quoteCache: marketCache.getQuotesMap(),
        sseClients,
      });
    }

    // Real ATM & 1-Step ITM Option Premiums: /api/options/atm
    if (pathname === '/api/options/atm') {
      return handleOptionsAtmRoute(req, res, { provider });
    }

    // Option Chain Schema-1 Snapshot: /api/market
    if (pathname === '/api/market') {
      return handleMarketRoute(req, res, { flowEngine });
    }

    // Spot Candles (Historical & Intraday): /api/candles/history | /api/candles/intraday
    if (pathname === '/api/candles/history' || pathname === '/api/candles/intraday') {
      return handleCandlesRoute(req, res, url, pathname, { provider });
    }

    // Master Universe (248 Spot Instruments): /api/instruments
    if (pathname === '/api/instruments') {
      return handleInstrumentsRoute(req, res);
    }

    // AI Financial News Headlines: /api/news
    if (pathname === '/api/news') {
      return handleNewsRoute(req, res, url);
    }

    // Root Welcome & Diagnostic Endpoints Discovery
    if (pathname === '/' || pathname === '/api') {
      return sendJson(res, 200, {
        name: 'Stock Pulse Backend Server',
        status: 'online',
        provider: CONFIG.PROVIDER.ID,
        mode: '100% Spot + Real Option Chain',
        universeCount: ALL_INSTRUMENTS.length,
        endpoints: [
          '/api/status',
          '/api/quotes',
          '/api/quotes/:symbol',
          '/api/stream',
          '/api/options/atm',
          '/api/market',
          '/api/candles/history',
          '/api/candles/intraday',
          '/api/instruments',
          '/api/news',
        ],
      });
    }

    return sendJson(res, 404, { success: false, error: 'Route Not Found' });
  } catch (err) {
    log('Unhandled Request Error:', req.method, req.url, err?.message || err);
    if (!res.headersSent) {
      sendJson(res, 500, { success: false, error: 'Internal Server Error' });
    } else {
      res.destroy();
    }
  }
});

server.headersTimeout = 15_000;
server.requestTimeout = 30_000;
server.keepAliveTimeout = 5_000;

// 6. Background Schedulers
let heartbeatTimer = null;
let snapshotTimer = null;
let atmTimer = null;
let marketTimer = null;
let diskSaveTimer = null;

// 7. Server Boot & Warm-up Sequence
server.listen(CONFIG.SERVER.PORT, CONFIG.SERVER.HOST, async () => {
  log(`Listening on http://${CONFIG.SERVER.HOST}:${CONFIG.SERVER.PORT}`);
  log(`Loaded ${ALL_INSTRUMENTS.length} Spot instruments (220 F&O stocks + 28 indices). Zero Futures.`);

  try {
    log('Initializing Upstox provider and FlowEngine...');
    await provider.init?.();
    await flowEngine.init?.().catch(() => {});
    log('Provider and FlowEngine initialized.');

    // Seed Initial REST Quotes Snapshot
    const initialQuotes = await provider.fetchSnapshotQuotes?.();
    if (initialQuotes) {
      marketCache.mergeQuotes(initialQuotes);
      log(`Initial snapshot seeded with ${marketCache.getSummary().quotesCount} spot quotes.`);
    }

    // Seed Initial ATM / 1-Step ITM Option Chain Premiums
    provider
      .refreshAtmOptionPremiums?.()
      .then((prems) => {
        if (prems) marketCache.setAtmPremiums(prems);
        log(`Initial real ATM option premiums loaded: ${Object.keys(prems || {}).length} symbols.`);
      })
      .catch((err) => log('Initial option premiums warning:', err?.message || err));

    // Pre-warm full Option Chain + Greeks (/api/market)
    flowEngine
      .getMarket?.()
      .then((m) => log(`Option chain & Greeks pre-warmed: ${m?.series?.length || 0} series.`))
      .catch((err) => log('Option chain pre-warm warning:', err?.message || err));

    // Start Live WebSocket Feed (Subscribes strictly to 248 Spot keys)
    provider.startFeed?.((batch) => {
      marketCache.mergeQuotes(batch);
      broadcastToClients(batch, sseClients);
    });
    log('Upstox WebSocket V3 live spot feed started.');

    // 20s SSE Heartbeat
    heartbeatTimer = setInterval(() => {
      if (sseClients.size === 0) return;
      broadcastToClients({ type: 'ping', timestamp: Date.now() }, sseClients);
    }, CONFIG.STREAM.HEARTBEAT_INTERVAL_MS);

    // 60s Spot Quotes REST Snapshot Refresh
    snapshotTimer = setInterval(async () => {
      try {
        const quotes = await provider.fetchSnapshotQuotes?.();
        if (quotes) marketCache.mergeQuotes(quotes);
      } catch (err) {
        log('Background snapshot update warning:', err?.message || err);
      }
    }, CONFIG.TIMERS.SNAPSHOT_UPDATE_MS);

    // 20s Real ATM/ITM Option Premiums Refresh
    atmTimer = setInterval(async () => {
      try {
        const prems = await provider.refreshAtmOptionPremiums?.();
        if (prems) marketCache.setAtmPremiums(prems);
      } catch (err) {
        log('Background option premiums warning:', err?.message || err);
      }
    }, CONFIG.TIMERS.ATM_OPTIONS_REFRESH_MS);

    // 60s Option Chain Pre-Warm
    marketTimer = setInterval(async () => {
      try {
        await flowEngine.getMarket?.();
      } catch (err) {
        log('Background market chain refresh warning:', err?.message || err);
      }
    }, CONFIG.TIMERS.MARKET_CHAIN_REFRESH_MS);

    // 30s Atomic Disk Persistence
    diskSaveTimer = setInterval(() => {
      marketCache.saveToDisk();
    }, 30_000);
  } catch (err) {
    log('Startup warning:', err?.message || err);
    log('Server will continue running. Check UPSTOX_ACCESS_TOKEN in environment.');
  }
});

// 8. Graceful Shutdown Protocol
let shuttingDown = false;
function handleShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log(`Received ${signal}. Shutting down server gracefully...`);

  if (heartbeatTimer) clearInterval(heartbeatTimer);
  if (snapshotTimer) clearInterval(snapshotTimer);
  if (atmTimer) clearInterval(atmTimer);
  if (marketTimer) clearInterval(marketTimer);
  if (diskSaveTimer) clearInterval(diskSaveTimer);

  try {
    provider.stopFeed?.();
  } catch {}

  for (const client of sseClients) {
    try {
      client.end();
    } catch {}
  }
  sseClients.clear();

  try {
    marketCache.saveToDisk();
  } catch {}

  server.close(() => {
    log('Server stopped cleanly.');
    process.exit(0);
  });

  setTimeout(() => {
    log('Forced exit after timeout.');
    process.exit(0);
  }, 5_000).unref();
}

process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));