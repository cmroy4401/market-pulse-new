/**
 * ============================================================================
 * FILE: server/ROUTES/STATUS.mjs
 * STEP 08/16 — SYSTEM HEALTH & PROVIDER STATUS ROUTE HANDLER
 * ============================================================================
 * Single Responsibility: Serves `GET /api/status` and `GET /api/health`.
 * Provides health telemetry, Upstox WebSocket state, tracked universe count,
 * in-memory quote cache volume, and active client stream subscriptions.
 *
 * Benchmarked Patterns:
 *   1. Kubernetes / Liveness & Readiness Probes standard format.
 *   2. Strict HTTP caching semantics (`no-store`, `no-cache`, `must-revalidate`).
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
 * Route handler for `GET /api/status` and `GET /api/health`.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {Object} context
 * @param {Object} context.provider - Active Upstox provider instance
 * @param {Array} context.universe - Tracked Spot instruments (248 total)
 * @param {Map|Object} context.quoteCache - In-memory quotes cache
 * @param {Set} context.sseClients - Active SSE client connections
 */
export function handleStatusRoute(req, res, { provider, universe, quoteCache, sseClients }) {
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

  const providerStatus = provider?.getStatus ? provider.getStatus() : {};
  const quotesCount =
    quoteCache instanceof Map
      ? quoteCache.size
      : quoteCache && typeof quoteCache === 'object'
        ? Object.keys(quoteCache).length
        : 0;

  const payload = {
    success: true,
    ready: true,
    status: providerStatus.connectionStatus || 'disconnected',
    hasToken: Boolean(CONFIG.UPSTOX.ACCESS_TOKEN),
    lastError: providerStatus.connectionError ? { message: providerStatus.connectionError } : null,
    provider: {
      ...providerStatus,
      id: providerStatus.id || CONFIG.PROVIDER.ID,
      label: providerStatus.label || CONFIG.PROVIDER.LABEL,
      alwaysLive: false,
    },
    universeCount: Array.isArray(universe) ? universe.length : 0,
    cachedQuotesCount: quotesCount,
    connectedClients: sseClients instanceof Set ? sseClients.size : 0,
    timestamp: Date.now(),
  };

  sendJson(res, 200, payload);
}