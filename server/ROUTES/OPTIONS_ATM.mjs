// server/ROUTES/OPTIONS_ATM.mjs
/**
 * ============================================================================
 * FILE: server/ROUTES/OPTIONS_ATM.mjs
 * STEP 11/16 — REAL ATM & 1-STEP ITM OPTION PREMIUMS ROUTE HANDLER
 * ============================================================================
 * Single Responsibility: Serves `GET /api/options/atm`.
 * Delivers real exchange ATM option premiums for all 220 F&O stocks and
 * 1-Step ITM option premiums for Core Indices (LTP, Bid, Ask, Real Option OI).
 *
 * Cold-Boot Guard: Falls back to restored disk `marketCache` if provider live map
 * is still warming up.
 *
 * Strict Rule #3 Compliance:
 *   - 100% REAL OPTION CHAIN PREMIUMS ONLY.
 *   - ZERO synthetic or delta-estimated prices.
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
 * Route handler for `GET /api/options/atm`.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {Object} context
 * @param {Object} context.provider - Active Upstox provider instance
 * @param {Object} [context.marketCache] - In-memory market cache with disk backup
 */
export function handleOptionsAtmRoute(req, res, { provider, marketCache }) {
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

  let premiums = provider?.getAtmPremiums ? provider.getAtmPremiums() : {};
  let count = Object.keys(premiums).length;

  // Cold-Boot Guard: If provider live premiums map is warming up, fallback to restored disk cache
  if (count === 0 && marketCache?.getAtmPremiumsMap) {
    const cachedMap = marketCache.getAtmPremiumsMap();
    if (cachedMap && cachedMap.size > 0) {
      premiums = Object.fromEntries(cachedMap);
      count = cachedMap.size;
    }
  }

  sendJson(res, 200, {
    success: true,
    count,
    premiums,
    timestamp: Date.now(),
  });
}