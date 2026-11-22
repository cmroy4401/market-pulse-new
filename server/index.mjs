/**
 * Market Pulse Server (Node 22+ Plain ESM)
 * 
 * Endpoints:
 *   GET /api/status             - Provider health & WebSocket feed status
 *   GET /api/quotes             - Live quotes for all tracked instruments
 *   GET /api/quotes/:symbol     - Single instrument quote
 *   GET /api/options/atm        - Live ATM CE/PE option premiums
 *   GET /api/candles/history    - Historical candle data for charts
 *   GET /api/candles/intraday   - Intraday 1m/30m candles for charts
 *   GET /api/instruments        - Tracked universe list
 *   GET /api/stream             - Real-time Server-Sent Events (SSE) live ticks
 */
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProvider } from './providers/index.mjs';
import { ALL_INSTRUMENTS, TRACKED_INDICES, TRACKED_SECTOR_INDICES, TRACKED_STOCKS } from '../src/data/instruments.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || process.env.SERVER_PORT) || 8787;
const HOST = process.env.HOST || '0.0.0.0';
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';

const log = (...args) => console.log(new Date().toISOString(), '[Server]', ...args);

// 1. Initialize Universe & Provider
const universe = Array.isArray(ALL_INSTRUMENTS) && ALL_INSTRUMENTS.length > 0
  ? ALL_INSTRUMENTS
  : [...TRACKED_INDICES, ...TRACKED_SECTOR_INDICES, ...TRACKED_STOCKS];

const provider = createProvider(universe);

// 2. Real-time In-memory Store & SSE Listeners
const quoteCache = new Map();
const sseClients = new Set();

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

// Small TTL cache for candle requests (charts re-request the same ranges a lot)
const candleCache = new Map();
async function cachedCandles(key, ttlMs, loader) {
  const hit = candleCache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await loader();
  candleCache.set(key, { at: Date.now(), value });
  if (candleCache.size > 400) {
    const oldest = [...candleCache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, 100);
    for (const [k] of oldest) candleCache.delete(k);
  }
  return value;
}
const upstreamStatus = (err) => ([401, 403, 429].includes(err?.status) ? err.status : 502);

// 3. Security & CORS Headers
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

// 4. HTTP Request Router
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
  // CORS Preflight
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

  // --- API Routes ---

  // Health / Status
  if (pathname === '/api/status' || pathname === '/api/health') {
    const status = provider.getStatus ? provider.getStatus() : {};
    return sendJson(res, 200, {
      success: true,
      provider: status,
      universeCount: universe.length,
      cachedQuotesCount: quoteCache.size,
      connectedClients: sseClients.size,
      timestamp: Date.now(),
    });
  }

  // All Quotes Snapshot
  if (pathname === '/api/quotes') {
    const quotes = Object.fromEntries(quoteCache);
    return sendJson(res, 200, {
      success: true,
      count: quoteCache.size,
      quotes,
      timestamp: Date.now(),
    });
  }

  // Single Quote: /api/quotes/:symbol
  const quoteMatch = pathname.match(/^\/api\/quotes\/([A-Za-z0-9&._%-]+)$/);
  if (quoteMatch) {
    const symbol = quoteMatch[1].toUpperCase().trim();
    const quote = quoteCache.get(symbol);
    if (!quote) {
      return sendJson(res, 404, { success: false, error: `Quote not found for symbol: ${symbol}` });
    }
    return sendJson(res, 200, { success: true, quote });
  }

  // ATM Option Premiums: /api/options/atm
  if (pathname === '/api/options/atm') {
    const premiums = provider.getAtmPremiums ? provider.getAtmPremiums() : {};
    return sendJson(res, 200, {
      success: true,
      count: Object.keys(premiums).length,
      premiums,
      timestamp: Date.now(),
    });
  }

  // Historical Candles: /api/candles/history?symbol=NIFTY&interval=1minute&toDate=2026-11-20&fromDate=2026-11-15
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

  // Intraday Candles: /api/candles/intraday?symbol=NIFTY&interval=1minute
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

  // Tracked Instruments List
  if (pathname === '/api/instruments') {
    return sendJson(res, 200, {
      success: true,
      total: universe.length,
      indices: TRACKED_INDICES,
      sectorIndices: TRACKED_SECTOR_INDICES,
      stocks: TRACKED_STOCKS,
    });
  }

  // Real-time SSE Stream: GET /api/stream
  if (pathname === '/api/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': CORS_ORIGIN,
    });
    res.write(`data: ${JSON.stringify({ type: 'connected', timestamp: Date.now() })}\n\n`);

    sseClients.add(res);

    // Initial snapshot burst to newly connected client
    if (quoteCache.size > 0) {
      res.write(`data: ${JSON.stringify(Object.fromEntries(quoteCache))}\n\n`);
    }

    req.on('close', () => {
      sseClients.delete(res);
    });
    return;
  }

  // Root Welcome / Fallback
  if (pathname === '/' || pathname === '/api') {
    return sendJson(res, 200, {
      name: 'Market Pulse Backend Server',
      status: 'online',
      provider: provider.id,
      endpoints: [
        '/api/status',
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

// 5. Server Startup & Feed Lifecycle
server.listen(PORT, HOST, async () => {
  log(`Listening on http://${HOST}:${PORT}`);
  log(`Instruments loaded: ${universe.length} (${TRACKED_INDICES.length} indices, ${TRACKED_SECTOR_INDICES.length} sector indices, ${TRACKED_STOCKS.length} stocks)`);

  try {
    log('Initializing Upstox provider...');
    await provider.init?.();
    log('Provider initialized. Loading initial REST snapshot...');

    // 1. Initial REST snapshot
    const initialQuotes = await provider.fetchSnapshotQuotes?.();
    if (initialQuotes) {
      for (const [sym, q] of Object.entries(initialQuotes)) {
        quoteCache.set(sym, q);
      }
      log(`Initial snapshot seeded with ${quoteCache.size} quotes.`);
    }

    // 2. Start WebSocket live feed
    provider.startFeed?.(batch => {
      for (const [sym, q] of Object.entries(batch)) {
        quoteCache.set(sym, q);
      }
      broadcastToClients(batch);
    });
    log('Upstox WebSocket V3 live feed started.');

    // 3. Periodic REST backup during market hours (every 60s for VWAP / ATM premiums)
    setInterval(async () => {
      try {
        await provider.fetchSnapshotQuotes?.();
      } catch (err) {
        log('Background snapshot update warning:', err?.message || err);
      }
    }, 60_000);

  } catch (err) {
    log('Startup warning:', err?.message || err);
    log('Server will continue running. Check UPSTOX_ACCESS_TOKEN in environment.');
  }
});

// Graceful Shutdown
function handleShutdown() {
  log('Shutting down server gracefully...');
  try {
    provider.stopFeed?.();
  } catch {}
  server.close(() => {
    log('Server stopped.');
    process.exit(0);
  });
}

process.on('SIGINT', handleShutdown);
process.on('SIGTERM', handleShutdown);
