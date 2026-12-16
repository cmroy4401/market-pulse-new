/**
 * ============================================================================
 * FILE: server/ROUTES/CANDLES.mjs
 * STEP 13/16 — SPOT CANDLES (HISTORICAL & INTRADAY) ROUTE HANDLER
 * ============================================================================
 * Single Responsibility: Serves `GET /api/candles/history` and
 * `GET /api/candles/intraday` strictly for Spot instruments (stocks and indices).
 * Includes bounded LRU in-memory caching and concurrent in-flight deduplication
 * to prevent upstream rate-limit exhaustion.
 *
 * Strict Rule #3 Compliance:
 *   - 100% SPOT CANDLES ONLY.
 *   - ZERO Futures candles.
 * ============================================================================
 */

import { CONFIG } from '../CONFIG.mjs';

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

const upstreamStatus = (err) => ([401, 403, 429].includes(err?.status) ? err.status : 502);

// LRU In-memory candle cache & promise coalescer
const candleCache = new Map();
const candleInflight = new Map();

async function getCachedCandles(key, ttlMs, loader) {
  const hit = candleCache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) {
    return hit.value;
  }

  if (candleInflight.has(key)) {
    return candleInflight.get(key);
  }

  const promise = (async () => {
    const value = await loader();
    candleCache.set(key, { at: Date.now(), value });

    // Bounded LRU eviction
    if (candleCache.size > 400) {
      const oldest = [...candleCache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, 100);
      for (const [k] of oldest) candleCache.delete(k);
    }
    return value;
  })().finally(() => {
    candleInflight.delete(key);
  });

  candleInflight.set(key, promise);
  return promise;
}

/**
 * Route handler for `GET /api/candles/history` and `GET /api/candles/intraday`.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {URL} url
 * @param {string} pathname
 * @param {Object} context
 * @param {Object} context.provider - Active Upstox provider instance
 */
export async function handleCandlesRoute(req, res, url, pathname, { provider }) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      ...SECURITY_HEADERS,
      'Access-Control-Max-Age': '86400',
    });
    return res.end();
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendJson(res, 405, {
      success: false,
      error: 'Method Not Allowed',
    });
  }

  // 1. Historical Candles: GET /api/candles/history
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
      const cacheKey = `hist|${symbol}|${interval}|${fromDate}|${toDate}`;
      const candles = await getCachedCandles(cacheKey, 5 * 60_000, () =>
        provider.historicalCandles(symbol, interval, toDate, fromDate)
      );

      return sendJson(res, 200, {
        success: true,
        symbol,
        interval,
        count: Array.isArray(candles) ? candles.length : 0,
        candles: candles || [],
      });
    } catch (err) {
      return sendJson(res, upstreamStatus(err), {
        success: false,
        error: err?.message || 'Failed to fetch historical candles.',
      });
    }
  }

  // 2. Intraday Candles: GET /api/candles/intraday
  if (pathname === '/api/candles/intraday') {
    const symbol = url.searchParams.get('symbol') || url.searchParams.get('instrumentKey');
    const interval = url.searchParams.get('interval') || '1minute';

    if (!symbol) {
      return sendJson(res, 400, {
        success: false,
        error: 'Missing query parameter: symbol (or instrumentKey) is required.',
      });
    }

    try {
      const cacheKey = `intra|${symbol}|${interval}`;
      const candles = await getCachedCandles(cacheKey, 3_000, () =>
        provider.intradayCandles(symbol, interval)
      );

      return sendJson(res, 200, {
        success: true,
        symbol,
        interval,
        count: Array.isArray(candles) ? candles.length : 0,
        candles: candles || [],
      });
    } catch (err) {
      return sendJson(res, upstreamStatus(err), {
        success: false,
        error: err?.message || 'Failed to fetch intraday candles.',
      });
    }
  }

  return sendJson(res, 404, {
    success: false,
    error: 'Route Not Found',
  });
}