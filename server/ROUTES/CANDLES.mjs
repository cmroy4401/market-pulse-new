/**
 * FILE: server/ROUTES/CANDLES.mjs
 * STEP 13/16 — SPOT CANDLES ROUTE
 *
 * Serves:
 *   GET /api/candles/history
 *   GET /api/candles/intraday
 *
 * Spot-only historical and intraday candle route with a bounded,
 * per-provider cache and concurrent request deduplication.
 *
 * No synthetic candles are created here.
 * Actual API availability and market data need live tests.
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

const HISTORY_INTERVALS = new Set([
  '1minute',
  '30minute',
  'day',
  'week',
  'month',
]);

const INTRADAY_INTERVALS = new Set([
  '1minute',
  '30minute',
]);

/**
 * Only cash-equity and index spot keys are accepted.
 * Derivative segments such as NSE_FO are rejected.
 */
const SPOT_KEY =
  /^(NSE_EQ|BSE_EQ|NSE_INDEX|BSE_INDEX)\|[^|/]+$/i;

const MAX_CACHE = 400;
const MAX_INFLIGHT = 200;

/**
 * Separate cache and in-flight requests per provider instance.
 *
 * This prevents results from one provider instance being reused
 * for a different provider instance.
 */
const states = new WeakMap();

/**
 * HEAD returns status and headers without a response body.
 */
function respond(
  req,
  res,
  code,
  data
) {
  res.writeHead(code, HEADERS);

  return res.end(
    req.method === 'HEAD'
      ? undefined
      : JSON.stringify(data)
  );
}

/**
 * Check both YYYY-MM-DD format and actual calendar validity.
 */
function validDate(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    return false;
  }

  const date = new Date(
    `${value}T00:00:00Z`
  );

  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

/**
 * Get or create one provider's cache state.
 */
function getState(provider) {
  let state = states.get(provider);

  if (!state) {
    state = {
      cache: new Map(),
      inflight: new Map(),
    };

    states.set(provider, state);
  }

  return state;
}

/**
 * Load candles from cache or provider.
 *
 * - Same concurrent request shares one upstream promise.
 * - Cache hits refresh LRU order.
 * - Only array-shaped provider results are cached.
 * - Empty arrays are allowed as valid empty candle results.
 */
async function getCached(
  provider,
  key,
  ttl,
  loader
) {
  const {
    cache,
    inflight,
  } = getState(provider);

  const hit = cache.get(key);

  if (
    hit &&
    Date.now() - hit.at < ttl
  ) {
    // Refresh actual LRU recency on hit.
    cache.delete(key);
    cache.set(key, hit);

    return hit.value;
  }

  if (hit) {
    cache.delete(key);
  }

  if (inflight.has(key)) {
    return inflight.get(key);
  }

  if (inflight.size >= MAX_INFLIGHT) {
    const error = new Error(
      'Candle request capacity reached'
    );

    error.status = 503;

    throw error;
  }

  const pending = (async () => {
    const value = await loader();

    if (!Array.isArray(value)) {
      throw new Error(
        'Invalid candle response'
      );
    }

    cache.set(key, {
      at: Date.now(),
      value,
    });

    while (cache.size > MAX_CACHE) {
      const oldestKey =
        cache.keys().next().value;

      cache.delete(oldestKey);
    }

    return value;
  })().finally(() => {
    inflight.delete(key);
  });

  inflight.set(key, pending);

  return pending;
}

/**
 * Handle historical and intraday spot candle requests.
 *
 * Existing INDEX.mjs provides the active provider.
 */
export async function handleCandlesRoute(
  req,
  res,
  url,
  pathname,
  { provider } = {}
) {
  /**
   * CORS preflight.
   */
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      ...HEADERS,

      'Access-Control-Max-Age':
        '86400',
    });

    return res.end();
  }

  /**
   * Only GET and HEAD are supported.
   */
  if (
    req.method !== 'GET' &&
    req.method !== 'HEAD'
  ) {
    return respond(
      req,
      res,
      405,
      {
        success: false,
        error: 'Method Not Allowed',
      }
    );
  }

  const history =
    pathname === '/api/candles/history';

  const intraday =
    pathname === '/api/candles/intraday';

  if (!history && !intraday) {
    return respond(
      req,
      res,
      404,
      {
        success: false,
        error: 'Route Not Found',
      }
    );
  }

  /**
   * The route depends on the provider for instrument resolution
   * and real upstream candle requests.
   */
  const method = history
    ? 'historicalCandles'
    : 'intradayCandles';

  if (
    !provider ||
    typeof provider !== 'object' ||
    typeof provider.resolveInstrumentKey !==
      'function' ||
    typeof provider[method] !== 'function'
  ) {
    return respond(
      req,
      res,
      503,
      {
        success: false,
        error: 'Candle provider unavailable',
      }
    );
  }

  const symbol = String(
    url?.searchParams?.get('symbol') ||
    url?.searchParams?.get('instrumentKey') ||
    ''
  ).trim();

  const interval = String(
    url?.searchParams?.get('interval') ||
    '1minute'
  ).trim();

  /**
   * Validate query input at the route boundary.
   */
  const validSymbol =
    symbol.length > 0 &&
    symbol.length <= 120 &&
    /^[A-Za-z0-9&._:| -]+$/.test(symbol);

  if (!validSymbol) {
    return respond(
      req,
      res,
      400,
      {
        success: false,
        error: 'Invalid symbol or instrumentKey',
      }
    );
  }

  const allowedIntervals = history
    ? HISTORY_INTERVALS
    : INTRADAY_INTERVALS;

  if (!allowedIntervals.has(interval)) {
    return respond(
      req,
      res,
      400,
      {
        success: false,
        error: 'Invalid candle interval',
      }
    );
  }

  /**
   * Resolve through the provider, then independently check that
   * the resolved key belongs to an allowed spot segment.
   */
  let key;

  try {
    key = provider.resolveInstrumentKey(
      symbol
    );
  } catch {
    key = null;
  }

  if (
    typeof key !== 'string' ||
    !SPOT_KEY.test(key)
  ) {
    return respond(
      req,
      res,
      400,
      {
        success: false,
        error: 'Unknown or non-spot instrument',
      }
    );
  }

  const toDate = history
    ? url.searchParams.get('toDate')
    : null;

  const fromDate = history
    ? url.searchParams.get('fromDate')
    : null;

  if (
    history &&
    (
      !validDate(toDate) ||
      !validDate(fromDate) ||
      fromDate > toDate
    )
  ) {
    return respond(
      req,
      res,
      400,
      {
        success: false,
        error: 'Invalid candle date range',
      }
    );
  }

  const cacheKey = JSON.stringify([
    history ? 'history' : 'intraday',
    key,
    interval,
    fromDate,
    toDate,
  ]);

  try {
    const candles = await getCached(
      provider,

      cacheKey,

      history
        ? 5 * 60_000
        : 3_000,

      () =>
        history
          ? provider.historicalCandles(
              key,
              interval,
              toDate,
              fromDate
            )
          : provider.intradayCandles(
              key,
              interval
            )
    );

    return respond(
      req,
      res,
      200,
      {
        success: true,

        // Preserve the existing response fields used by DATA_HUB.
        symbol,
        interval,
        count: candles.length,
        candles,
      }
    );
  } catch (err) {
    const status = [
      401,
      403,
      429,
      503,
    ].includes(err?.status)
      ? err.status
      : 502;

    /*
     * Do not expose raw upstream messages or internal paths.
     */
    return respond(
      req,
      res,
      status,
      {
        success: false,

        error:
          'Candle data unavailable. Please retry.',
      }
    );
  }
}