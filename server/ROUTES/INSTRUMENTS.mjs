/**
 * ============================================================================
 * FILE: server/ROUTES/INSTRUMENTS.mjs
 * STEP 14/16 — MASTER SPOT UNIVERSE (248 INSTRUMENTS) ROUTE HANDLER
 * ============================================================================
 * Single Responsibility: Serves `GET /api/instruments`.
 * Returns the complete validated Spot universe: 220 F&O stocks, 6 core benchmark
 * indices, and 22 official NSE sectoral benchmark indices (Total: 248).
 *
 * Strict Rule #3 Compliance:
 *   - 100% SPOT INSTRUMENTS ONLY.
 *   - ZERO Futures instruments.
 * ============================================================================
 */

import { CONFIG } from '../CONFIG.mjs';
import {
  ALL_INSTRUMENTS,
  TRACKED_INDICES,
  TRACKED_SECTOR_INDICES,
  TRACKED_STOCKS,
} from '../INSTRUMENTS_DATA.mjs';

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
 * Route handler for `GET /api/instruments`.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 */
export function handleInstrumentsRoute(req, res) {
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

  sendJson(res, 200, {
    success: true,
    total: ALL_INSTRUMENTS.length,
    indices: TRACKED_INDICES,
    sectorIndices: TRACKED_SECTOR_INDICES,
    stocks: TRACKED_STOCKS,
  });
}