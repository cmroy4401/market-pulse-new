/**
 * ============================================================================
 * FILE: server/ROUTES/QUOTES.mjs
 * STEP 09/16 — LIVE SPOT QUOTES ROUTE HANDLER
 * ============================================================================
 * Single Responsibility: Serves `GET /api/quotes` and `GET /api/quotes/:symbol`.
 * Delivers real-time Spot quotes (LTP, OHLC, % change, volume, VWAP) with
 * O(1) canonical symbol alias resolution.
 *
 * Strict Rule #3 Compliance:
 *   - 100% SPOT PRICE ONLY.
 *   - ZERO Futures pricing, zero synthetic fallback quotes.
 * ============================================================================
 */

import { CONFIG } from '../CONFIG.mjs';
import { resolveInstrumentSymbol } from '../INSTRUMENTS_DATA.mjs';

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

/**
 * Route handler for `GET /api/quotes` and `GET /api/quotes/:symbol`.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {URL} url
 * @param {string} pathname
 * @param {Object} context
 * @param {Map} context.quoteCache - In-memory Map of current Spot quotes
 */
export function handleQuotesRoute(req, res, url, pathname, { quoteCache }) {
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

  // 1. Single Quote Endpoint: GET /api/quotes/:symbol
  const quoteMatch = pathname.match(/^\/api\/quotes\/([A-Za-z0-9&._%-]+)$/);
  if (quoteMatch) {
    const rawSym = decodeURIComponent(quoteMatch[1]);
    const canonical = resolveInstrumentSymbol(rawSym) || rawSym.toUpperCase().trim();

    const quote = quoteCache.get(canonical) || quoteCache.get(rawSym.toUpperCase().trim());
    if (!quote) {
      return sendJson(res, 404, {
        success: false,
        error: `Quote not found for symbol: ${rawSym}`,
      });
    }

    return sendJson(res, 200, {
      success: true,
      quote,
    });
  }

  // 2. All Quotes Snapshot Endpoint: GET /api/quotes
  if (pathname === '/api/quotes') {
    const quotesObj = Object.fromEntries(quoteCache);
    return sendJson(res, 200, {
      success: true,
      count: quoteCache.size,
      quotes: quotesObj,
      timestamp: Date.now(),
    });
  }

  return sendJson(res, 404, {
    success: false,
    error: 'Route Not Found',
  });
}