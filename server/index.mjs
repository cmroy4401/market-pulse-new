/**
 * Market Pulse Server (Node 22+ Plain ESM)
 *
 * Endpoints:
 *   GET /api/status             - Provider health & WebSocket feed status
 *   GET /api/market             - Option chain snapshot + Greeks (delta, iv, oi, bid, ask)
 *   GET /api/futures/:symbol    - Futures candles & OI
 *   GET /api/quotes             - Live quotes for all tracked instruments
 *   GET /api/quotes/:symbol     - Single instrument quote
 *   GET /api/options/atm        - Live ATM & Index 1-Step ITM option premiums
 *   GET /api/candles/history    - Historical candle data for charts
 *   GET /api/candles/intraday   - Intraday 1m/30m candles for charts
 *   GET /api/instruments        - Tracked universe list
 *   GET /api/news               - Latest financial news headlines for a symbol
 *   GET /api/stream             - Real-time Server-Sent Events (SSE) live ticks
 */

import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProvider } from './providers/index.mjs';
import { createFlowEngine } from './flowEngine.mjs';
import { fetchSymbolNews } from './newsFeed.mjs';
import { ALL_INSTRUMENTS, TRACKED_INDICES, TRACKED_SECTOR_INDICES, TRACKED_STOCKS } from '../src/data/instruments.data.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || process.env.SERVER_PORT) || 8787;
const HOST = process.env.HOST || '0.0.0.0';
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';

const SSE_HEARTBEAT_MS = 20_000;
const SESSION_RE = /^\d{4}-\d{2}-\d{2}$/;

const log = (...args) => console.log(new Date().toISOString(), '[Server]', ...args);

const universe = Array.isArray(ALL_INSTRUMENTS) && ALL_INSTRUMENTS.length > 0
  ? ALL_INSTRUMENTS
  : [...TRACKED_INDICES, ...TRACKED_SECTOR_INDICES, ...TRACKED_STOCKS];

const provider = createProvider(universe);
const quoteCache = new Map();
const sseClients = new Set();
const flowEngine = createFlowEngine({ rootDir: ROOT, getQuoteCache: () => quoteCache });

function broadcastToClients(batch) {
  if (sseClients.size === 0) return;
  const payload = `data: ${JSON.stringify(batch)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

const candleCache = new Map();
const candleInflight = new Map();
async function cachedCandles(key, ttlMs, loader) {
  const hit = candleCache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;

  if (candleInflight.has(key)) return candleInflight.get(key);

  const promise = (async () => {
    const value = await loader();
    candleCache.set(key, { at: Date.now(), value });
    if (candleCache.size > 400) {
      const oldest = [...candleCache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, 100);
      for (const [k] of oldest) candleCache.delete(k);
    }
    return value;
  })().finally(() => candleInflight.delete(key));

  candleInflight.set(key, promise);
  return promise;
}

const upstreamStatus = (err) => ([401, 403, 429].includes(err?.status) ? err.status : 502);

const getHeaders = (extra = {}) => ({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Access-Control-Allow-Origin': CORS_ORIGIN,
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  ...extra,
});

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, getHeaders({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    ...extraHeaders,
  }));
  res.end(body);
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch(err => {
    log('Unhandled Request Error:', req.method, req.url, err?.message || err);
    if (!res.headersSent) {
      sendJson(res, 500, { success: false, error: 'Internal Server Error' });
    } else {
      res.destroy();
    }
  });
});

server.headersTimeout = 15_000;
server.requestTimeout = 30_000;
server.keepAliveTimeout = 5_000;

async function handleRequest(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, getHeaders({ 'Access-Control-Max-Age': '86400' }));
    return res.end();
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' }, { Allow: 'GET, HEAD, OPTIONS' });
  }

  let url;
  let pathname;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return sendJson(res, 400, { success: false, error: 'Malformed URL' });
  }

  if (pathname === '/api/status' || pathname === '/api/health') {
    const status = provider.getStatus ? provider.getStatus() : {};
    return sendJson(res, 200, {
      success: true,
      ready: true,
      lastError: status.connectionError ? { message: status.connectionError } : null,
      provider: {
        ...status,
        id: status.id || 'upstox',
        label: status.label || 'Upstox',
        alwaysLive: false,
      },
      universeCount: universe.length,
      cachedQuotesCount: quoteCache.size,
      connectedClients: sseClients.size,
      timestamp: Date.now(),
    });
  }

  if (pathname === '/api/market') {
    try {
      const market = await flowEngine.getMarket();
      return sendJson(res, 200, market);
    } catch (err) {
      return sendJson(res, 503, { error: err?.message || 'Market loading' });
    }
  }

  const futMatch = pathname.match(/^\/api\/futures\/([A-Za-z0-9&._%-]+)$/);
  if (futMatch) {
    const symbol = futMatch[1].toUpperCase().trim();
    const session = url.searchParams.get('session') || new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    if (!SESSION_RE.test(session)) {
      return sendJson(res, 400, { success: false, error: 'Invalid session. Use YYYY-MM-DD.' });
    }
    try {
      const data = await flowEngine.getFutures(symbol, session);
      return sendJson(res, 200, data);
    } catch (err) {
      return sendJson(res, 502, { error: err?.message || 'Futures error' });
    }
  }

  if (pathname === '/api/news') {
    const sym = (url.searchParams.get('sym') || url.searchParams.get('symbol') || 'NIFTY').toUpperCase().trim();
    const name = url.searchParams.get('name') || '';
    const headlines = await fetchSymbolNews(sym, name, 8);
    return sendJson(res, 200, {
      success: true,
      symbol: sym,
      count: headlines.length,
      headlines,
      timestamp: Date.now(),
    });
  }

  if (pathname === '/api/quotes') {
    const quotes = Object.fromEntries(quoteCache);
    return sendJson(res, 200, {
      success: true,
      count: quoteCache.size,
      quotes,
      timestamp: Date.now(),
    });
  }

  const quoteMatch = pathname.match(/^\/api\/quotes\/([A-Za-z0-9&._%-]+)$/);
  if (quoteMatch) {
    const symbol = quoteMatch[1].toUpperCase().trim();
    const quote = quoteCache.get(symbol);
    if (!quote) {
      return sendJson(res, 404, { success: false, error: `Quote not found for symbol: ${symbol}` });
    }
    return sendJson(res, 200, { success: true, quote });
  }

  if (pathname === '/api/options/atm') {
    const premiums = provider.getAtmPremiums ? provider.getAtmPremiums() : {};
    return sendJson(res, 200, {
      success: true,
      count: Object.keys(premiums).length,
      premiums,
      timestamp: Date.now(),
    });
  }

  if (pathname === '/api/candles/history') {
    const symbol = url.searchParams.get('symbol') || url.searchParams.get('instrumentKey');
    const interval = url.searchParams.get('interval') || '1minute';
    const toDate = url.searchParams.get('toDate');
    const fromDate = url.searchParams.get('fromDate');

    if (!symbol || !toDate || !fromDate) {
      return sendJson(res, 400, {
        success: false,
        error: 'Missing query parameters: symbol (or instrumentKey), interval, toDate, fromDate are required.',
      });
    }

    try {
      const candles = await cachedCandles(`h|${symbol}|${interval}|${fromDate}|${toDate}`, 5 * 60_000, () =>
        provider.historicalCandles(symbol, interval, toDate, fromDate));
      return sendJson(res, 200, { success: true, symbol, interval, count: candles.length, candles });
    } catch (err) {
      return sendJson(res, upstreamStatus(err), { success: false, error: err?.message || 'Failed to fetch historical candles' });
    }
  }

  if (pathname === '/api/candles/intraday') {
    const symbol = url.searchParams.get('symbol') || url.searchParams.get('instrumentKey');
    const interval = url.searchParams.get('interval') || '1minute';

    if (!symbol) {
      return sendJson(res, 400, { success: false, error: 'Missing query parameter: symbol is required.' });
    }

    try {
      const candles = await cachedCandles(`i|${symbol}|${interval}`, 3_000, () =>
        provider.intradayCandles(symbol, interval));
      return sendJson(res, 200, { success: true, symbol, interval, count: candles.length, candles });
    } catch (err) {
      return sendJson(res, upstreamStatus(err), { success: false, error: err?.message || 'Failed to fetch intraday candles' });
    }
  }

  if (pathname === '/api/instruments') {
    return sendJson(res, 200, {
      success: true,
      total: universe.length,
      indices: TRACKED_INDICES,
      sectorIndices: TRACKED_SECTOR_INDICES,
      stocks: TRACKED_STOCKS,
    });
  }

  if (pathname === '/api/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': CORS_ORIGIN,
    });
    res.write(`data: ${JSON.stringify({ type: 'connected', timestamp: Date.now() })}\n\n`);

    sseClients.add(res);

    if (quoteCache.size > 0) {
      res.write(`data: ${JSON.stringify(Object.fromEntries(quoteCache))}\n\n`);
    }

    const cleanup = () => sseClients.delete(res);
    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
    return;
  }

  if (pathname === '/' || pathname === '/api') {
    return sendJson(res, 200, {
      name: 'Market Pulse Backend Server',
      status: 'online',
      provider: provider.id,
      endpoints: [
        '/api/status',
        '/api/market',
        '/api/futures/:symbol',
        '/api/news',
        '/api/quotes',
        '/api/quotes/:symbol',
        '/api/options/atm',
        '/api/candles/history',
        '/api/candles/intraday',
        '/api/instruments',
        '/api/stream',
      ],
    });
  }

  return sendJson(res, 404, { success: false, error: 'Route Not Found' });
}

const heartbeatTimer = setInterval(() => {
  if (sseClients.size === 0) return;
  broadcastToClients({ type: 'ping', timestamp: Date.now() });
}, SSE_HEARTBEAT_MS);

let snapshotTimer = null;
let atmTimer = null;
let marketTimer = null;

server.listen(PORT, HOST, async () => {
  if (CORS_ORIGIN === '*') {
    log('Warning: CORS_ORIGIN set nahi hai (allow all). Production me apna domain set karo.');
  }
  log(`Listening on http://${HOST}:${PORT}`);
  log(`Instruments loaded: ${universe.length} (${TRACKED_INDICES.length} indices, ${TRACKED_SECTOR_INDICES.length} sector indices, ${TRACKED_STOCKS.length} stocks)`);

  try {
    log('Initializing Upstox provider...');
    await provider.init?.();
    await flowEngine.init().catch(() => {});
    log('Provider initialized. Loading initial REST snapshot...');

    const initialQuotes = await provider.fetchSnapshotQuotes?.();
    if (initialQuotes) {
      for (const [sym, q] of Object.entries(initialQuotes)) {
        quoteCache.set(sym, q);
      }
      log(`Initial snapshot seeded with ${quoteCache.size} quotes.`);
    }

    provider.refreshAtmOptionPremiums?.()
      .then((prems) => log(`Initial ATM/ITM option premiums loaded: ${Object.keys(prems || {}).length} symbols.`))
      .catch((err) => log('Initial option premiums warning:', err?.message || err));

    // Pre-warm full Option Chain + Greeks (/api/market) in background on boot
    flowEngine.getMarket()
      .then((m) => log(`Option chain & Greeks pre-warmed: ${m?.series?.length || 0} series.`))
      .catch((err) => log('Option chain pre-warm warning:', err?.message || err));

    provider.startFeed?.(batch => {
      for (const [sym, q] of Object.entries(batch)) {
        quoteCache.set(sym, q);
      }
      broadcastToClients(batch);
    });
    log('Upstox WebSocket V3 live feed started.');

    snapshotTimer = setInterval(async () => {
      try {
        await provider.fetchSnapshotQuotes?.();
      } catch (err) {
        log('Background snapshot update warning:', err?.message || err);
      }
    }, 60_000);

    // Refresh ATM (stocks) & 1-Step ITM (indices) premiums every 20 seconds
    atmTimer = setInterval(async () => {
      try {
        await provider.refreshAtmOptionPremiums?.();
      } catch (err) {
        log('Background option premiums warning:', err?.message || err);
      }
    }, 20_000);

    // Keep /api/market (Option Chain + Greeks + OI Walls) warm in background
    marketTimer = setInterval(async () => {
      try {
        await flowEngine.getMarket();
      } catch (err) {
        log('Background market chain refresh warning:', err?.message || err);
      }
    }, 60_000);
  } catch (err) {
    log('Startup warning:', err?.message || err);
    log('Server will continue running. Check UPSTOX_ACCESS_TOKEN in environment.');
  }
});

let shuttingDown = false;
function handleShutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  log('Shutting down server gracefully...');

  clearInterval(heartbeatTimer);
  if (snapshotTimer) clearInterval(snapshotTimer);
  if (atmTimer) clearInterval(atmTimer);
  if (marketTimer) clearInterval(marketTimer);

  try {
    provider.stopFeed?.();
  } catch {}

  for (const client of sseClients) {
    try {
      client.end();
    } catch {}
  }
  sseClients.clear();

  server.close(() => {
    log('Server stopped.');
    process.exit(0);
  });

  setTimeout(() => process.exit(0), 5_000).unref();
}

process.on('SIGINT', handleShutdown);
process.on('SIGTERM', handleShutdown);