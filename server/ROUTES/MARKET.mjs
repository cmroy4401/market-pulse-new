/**
 * ============================================================================
 * FILE: server/ROUTES/MARKET.mjs
 * STEP 12/16 — OPTION CHAIN SNAPSHOT & GREEKS ROUTE HANDLER
 * ============================================================================
 * Single Responsibility: Serves `GET /api/market`.
 * Delivers full Schema-1 compressed Option Chain series for all F&O underlyings
 * (real strikes, Spot price, Option Greeks Delta/IV, bid/ask depth, OI).
 *
 * Strict Rule #3 Compliance:
 *   - 100% SPOT PRICE + REAL OPTION CHAIN ONLY.
 *   - ZERO Futures data.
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

/**
 * Route handler for `GET /api/market`.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {Object} context
 * @param {Object} context.flowEngine - Active FlowEngine instance
 */
export async function handleMarketRoute(req, res, { flowEngine }) {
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

  try {
    const market = await flowEngine.getMarket();
    if (!market || !market.series) {
      return sendJson(res, 503, {
        success: false,
        error: 'Option chain market snapshot is warming up. Please retry in a few seconds.',
      });
    }

    sendJson(res, 200, market);
  } catch (err) {
    sendJson(res, 503, {
      success: false,
      error: err?.message || 'Error generating market option chain snapshot.',
    });
  }
}