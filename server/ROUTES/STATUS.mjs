/**
 * FILE: server/ROUTES/STATUS.mjs
 * STEP 08/16 — SYSTEM HEALTH & PROVIDER STATUS
 *
 * Serves:
 *   GET /api/status
 *   GET /api/health
 *
 * HTTP 200 means the status handler responded.
 *
 * `ready` indicates only the reported stream connection.
 * It does not prove quote freshness or complete market availability.
 */

import { CONFIG } from '../CONFIG.mjs';

const HEADERS = Object.freeze({
  'Content-Type':
    'application/json; charset=utf-8',

  'Cache-Control':
    'no-store, no-cache, must-revalidate',

  'X-Content-Type-Options':
    'nosniff',

  'Referrer-Policy':
    'no-referrer',

  'Access-Control-Allow-Origin':
    CONFIG.SERVER.CORS_ORIGIN,

  'Access-Control-Allow-Methods':
    'GET, HEAD, OPTIONS',

  'Access-Control-Allow-Headers':
    'Content-Type, Authorization',
});

const ALLOWED_STATUS = new Set([
  'connected',
  'connecting',
  'disconnected',
  'error',
  'no-token',
]);

/**
 * Normalize a non-negative count.
 */
const count = (value) => {
  return (
    Number.isFinite(value) &&
    value >= 0
  )
    ? Math.floor(value)
    : 0;
};

/**
 * Normalize a positive timestamp.
 */
const timeOrNull = (value) => {
  return (
    Number.isFinite(value) &&
    value > 0
  )
    ? Math.floor(value)
    : null;
};

/**
 * Send JSON for GET and errors.
 *
 * HEAD returns headers and status only, without a response body.
 */
function sendJson(
  req,
  res,
  code,
  body
) {
  res.writeHead(code, HEADERS);

  return res.end(
    req.method === 'HEAD'
      ? undefined
      : JSON.stringify(body)
  );
}

/**
 * Handle /api/status and /api/health.
 *
 * Existing INDEX.mjs supplies:
 *   - provider
 *   - universe
 *   - quoteCache
 *   - sseClients
 *
 * The token value, raw provider object and raw error strings
 * are not returned to the client.
 */
export function handleStatusRoute(
  req,
  res,
  {
    provider,
    universe,
    quoteCache,
    sseClients,
  } = {}
) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      ...HEADERS,

      'Access-Control-Max-Age':
        '86400',
    });

    return res.end();
  }

  if (
    req.method !== 'GET' &&
    req.method !== 'HEAD'
  ) {
    return sendJson(
      req,
      res,
      405,
      {
        success: false,
        error: 'Method Not Allowed',
      }
    );
  }

  let raw = {};
  let statusReadFailed = false;

  try {
    const result =
      provider?.getStatus?.();

    if (
      result &&
      typeof result === 'object'
    ) {
      raw = result;
    }
  } catch {
    /*
     * Keep the endpoint responsive if provider status fails.
     * Do not expose the raw exception.
     */
    statusReadFailed = true;
  }

  const hasToken = Boolean(
    CONFIG.UPSTOX.ACCESS_TOKEN
  );

  const reported = ALLOWED_STATUS.has(
    raw.connectionStatus
  )
    ? raw.connectionStatus
    : 'disconnected';

  const status = !hasToken
    ? 'no-token'
    : statusReadFailed
      ? 'error'
      : reported;

  /*
   * This checks the provider's reported connection state only.
   * It does not independently verify current quote freshness.
   */
  const ready =
    hasToken &&
    status === 'connected';

  /*
   * Do not send raw provider error strings to clients:
   * they might contain URLs, credentials or internal details.
   */
  const errorMessage =
    status === 'no-token'
      ? 'Upstox token is not configured.'
      : statusReadFailed
        ? 'Provider status is unavailable.'
        : status === 'error'
          ? 'Provider connection error.'
          : null;

  const quotesCount =
    quoteCache instanceof Map
      ? quoteCache.size
      : quoteCache &&
          typeof quoteCache === 'object' &&
          !Array.isArray(quoteCache)
        ? Object.keys(quoteCache).length
        : 0;

  const payload = {
    // The status endpoint itself responded.
    success: true,

    // Stream connection readiness; not a quote-freshness guarantee.
    ready,

    status,
    hasToken,

    lastError: errorMessage
      ? { message: errorMessage }
      : null,

    /*
     * Explicitly allow only known provider telemetry fields.
     * Never spread the complete provider status object.
     */
    provider: {
      id: CONFIG.PROVIDER.ID,

      label:
        CONFIG.PROVIDER.LABEL ||
        'Upstox',

      connectionStatus: status,
      connectionError: errorMessage,

      lastTickAt: timeOrNull(
        raw.lastTickAt
      ),

      quotesCount: count(
        raw.quotesCount
      ),

      optionChainsMapped: count(
        raw.optionChainsMapped
      ),

      atmPremiumsCount: count(
        raw.atmPremiumsCount
      ),

      instrumentsLoadedAt: timeOrNull(
        raw.instrumentsLoadedAt
      ),

      alwaysLive: false,
    },

    universeCount: Array.isArray(universe)
      ? universe.length
      : 0,

    cachedQuotesCount: quotesCount,

    connectedClients:
      sseClients instanceof Set
        ? sseClients.size
        : 0,

    timestamp: Date.now(),
  };

  return sendJson(
    req,
    res,
    200,
    payload
  );
}