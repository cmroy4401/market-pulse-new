/**
 * FILE: server/ROUTES/NEWS.mjs
 * STEP 15/16 — FINANCIAL NEWS ROUTE
 *
 * Serves:
 *   GET /api/news
 *
 * Publisher aggregation belongs to NEWS_FEED.mjs.
 *
 * A successful empty result means no headlines were returned.
 * It does not guarantee that every source succeeded or that
 * no relevant news exists.
 */

import { CONFIG } from '../CONFIG.mjs';

import {
  fetchSymbolNews,
} from '../NEWS_FEED.mjs';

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
 * HEAD returns the status and headers without a response body.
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
 * Handle GET /api/news.
 *
 * Query parameters:
 *   sym or symbol — stock/index symbol; defaults to NIFTY
 *   name          — optional company name
 *   limit         — integer from 1 to 30; defaults to 10
 */
export async function handleNewsRoute(
  req,
  res,
  url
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

  if (!url?.searchParams) {
    return sendJson(
      req,
      res,
      400,
      {
        success: false,
        error: 'Invalid request',
      }
    );
  }

  const sym = String(
    url.searchParams.get('sym') ||
    url.searchParams.get('symbol') ||
    'NIFTY'
  )
    .trim()
    .toUpperCase();

  const name = String(
    url.searchParams.get('name') ||
    ''
  ).trim();

  const rawLimit =
    url.searchParams.get('limit');

  const limit =
    rawLimit === null || rawLimit === ''
      ? 10
      : Number(rawLimit);

  /**
   * Validate symbol before sending it to the news aggregator.
   *
   * Supports common names such as M&M, BAJAJ-AUTO and FINNIFTY.
   */
  const validSymbol =
    sym.length > 0 &&
    sym.length <= 64 &&
    /^[A-Z0-9&._ -]+$/.test(sym);

  if (!validSymbol) {
    return sendJson(
      req,
      res,
      400,
      {
        success: false,
        error: 'Invalid news symbol',
      }
    );
  }

  /**
   * Company name is optional.
   *
   * Limit excessive input and reject control characters.
   */
  const invalidName =
    name.length > 160 ||
    /[\u0000-\u001f\u007f]/.test(name);

  if (invalidName) {
    return sendJson(
      req,
      res,
      400,
      {
        success: false,
        error: 'Invalid company name',
      }
    );
  }

  /**
   * Keep the news request within the supported result limit.
   */
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 30
  ) {
    return sendJson(
      req,
      res,
      400,
      {
        success: false,

        error:
          'Limit must be an integer between 1 and 30',
      }
    );
  }

  try {
    /**
     * NEWS_FEED.mjs handles the individual sources.
     *
     * If one source fails, other successful sources can still
     * provide headlines.
     */
    const headlines = await fetchSymbolNews(
      sym,
      name,
      limit
    );

    if (!Array.isArray(headlines)) {
      return sendJson(
        req,
        res,
        502,
        {
          success: false,
          symbol: sym,
          error: 'Invalid news response',
          headlines: [],
        }
      );
    }

    /**
     * A valid empty array is allowed.
     *
     * It means no matching headlines were returned—not that
     * every source was available or no news exists anywhere.
     */
    return sendJson(
      req,
      res,
      200,
      {
        success: true,

        symbol: sym,
        count: headlines.length,
        headlines,

        // Response time, not necessarily article publication time.
        timestamp: Date.now(),
      }
    );
  } catch {
    /**
     * Updated NEWS_FEED.mjs throws if every source request fails.
     *
     * Do not expose upstream URLs or raw internal errors.
     */
    return sendJson(
      req,
      res,
      503,
      {
        success: false,

        symbol: sym,

        error:
          'News sources unavailable. Please retry.',

        headlines: [],
      }
    );
  }
}