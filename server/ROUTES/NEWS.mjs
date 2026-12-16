/**
 * ============================================================================
 * FILE: server/ROUTES/NEWS.mjs
 * STEP 15/16 — AI FINANCIAL NEWS & MACRO EVENTS ROUTE HANDLER
 * ============================================================================
 * Single Responsibility: Serves `GET /api/news`.
 * Handles query sanitization (`sym`, `symbol`, `name`, `limit`) and connects
 * directly to `server/NEWS_FEED.mjs` to deliver real financial news headlines
 * to the AI News & Sentiment Agent.
 *
 * Benchmarked: Fastify Route Handler pattern + Input Sanitization Guard.
 * ============================================================================
 */

import { CONFIG } from '../CONFIG.mjs';
import { fetchSymbolNews } from '../NEWS_FEED.mjs';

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
 * Route handler for `GET /api/news`.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {URL} url
 */
export async function handleNewsRoute(req, res, url) {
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

  const rawSym = url.searchParams.get('sym') || url.searchParams.get('symbol') || 'NIFTY';
  const sym = String(rawSym).toUpperCase().trim();
  const name = String(url.searchParams.get('name') || '').trim();

  const rawLimit = Number(url.searchParams.get('limit'));
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(30, Math.round(rawLimit)) : 10;

  try {
    const headlines = await fetchSymbolNews(sym, name, limit);

    sendJson(res, 200, {
      success: true,
      symbol: sym,
      count: headlines.length,
      headlines,
      timestamp: Date.now(),
    });
  } catch (err) {
    sendJson(res, 500, {
      success: false,
      symbol: sym,
      error: err?.message || 'Failed to fetch financial news headlines.',
      headlines: [],
    });
  }
}