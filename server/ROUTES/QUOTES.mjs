/**
 * FILE: server/ROUTES/QUOTES.mjs
 * STEP 09/16 — LIVE SPOT QUOTES ROUTE HANDLER
 *
 * Serves:
 *   GET /api/quotes
 *   GET /api/quotes/:symbol
 *
 * Returns cached spot quotes without fabricating prices or
 * percentage changes.
 *
 * The response timestamp is the request time. It is not proof
 * that every individual quote is fresh or live.
 */

import { CONFIG } from '../CONFIG.mjs';

import {
  resolveInstrumentSymbol,
} from '../INSTRUMENTS_DATA.mjs';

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

/**
 * Send JSON for GET requests.
 *
 * HEAD returns the same status and headers without a body.
 */
function sendJson(
  req,
  res,
  status,
  body
) {
  res.writeHead(status, HEADERS);

  return res.end(
    req.method === 'HEAD'
      ? undefined
      : JSON.stringify(body)
  );
}

/**
 * Quote route handler.
 *
 * INDEX.mjs passes an already decoded pathname and a quote-cache Map.
 *
 * The URL argument is retained for compatibility with the existing
 * server router.
 */
export function handleQuotesRoute(
  req,
  res,
  url,
  pathname,
  { quoteCache } = {}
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

  /**
   * The current server integration provides a Map.
   * Do not report a successful empty snapshot if the cache is absent.
   */
  if (!(quoteCache instanceof Map)) {
    return sendJson(
      req,
      res,
      503,
      {
        success: false,
        error: 'Quote cache unavailable',
      }
    );
  }

  /**
   * All cached quotes:
   *
   * GET /api/quotes
   */
  if (pathname === '/api/quotes') {
    return sendJson(
      req,
      res,
      200,
      {
        success: true,

        count: quoteCache.size,

        quotes: Object.fromEntries(
          quoteCache
        ),

        // Response time, not individual quote freshness.
        timestamp: Date.now(),
      }
    );
  }

  /**
   * Single cached quote:
   *
   * GET /api/quotes/:symbol
   */
  const prefix = '/api/quotes/';

  if (
    typeof pathname !== 'string' ||
    !pathname.startsWith(prefix)
  ) {
    return sendJson(
      req,
      res,
      404,
      {
        success: false,
        error: 'Route Not Found',
      }
    );
  }

  /*
   * Do not decode the symbol again.
   * INDEX.mjs already called decodeURIComponent on pathname.
   */
  const rawSymbol = pathname
    .slice(prefix.length)
    .trim();

  const validSymbol =
    rawSymbol.length > 0 &&
    rawSymbol.length <= 120 &&
    /^[A-Za-z0-9&._:| -]+$/.test(
      rawSymbol
    );

  if (!validSymbol) {
    return sendJson(
      req,
      res,
      400,
      {
        success: false,
        error: 'Invalid quote symbol',
      }
    );
  }

  const normalized =
    rawSymbol.toUpperCase();

  const canonical =
    resolveInstrumentSymbol(rawSymbol) ||
    normalized;

  const quote =
    quoteCache.get(canonical) ||
    quoteCache.get(normalized);

  if (!quote) {
    return sendJson(
      req,
      res,
      404,
      {
        success: false,

        error:
          `Quote not found for symbol: ${rawSymbol}`,
      }
    );
  }

  return sendJson(
    req,
    res,
    200,
    {
      success: true,
      quote,
    }
  );
}