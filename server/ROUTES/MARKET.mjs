/**
 * FILE: server/ROUTES/MARKET.mjs
 * STEP 12/16 — OPTION CHAIN SNAPSHOT ROUTE
 *
 * Serves:
 *   GET /api/market
 *
 * Flow Engine se real option-chain Schema-1 snapshot return karta hai.
 *
 * Yahan structural validation hota hai. Isse live quote freshness,
 * har contract ki correctness ya complete universe verify nahi hota.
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

/**
 * HEAD request ko status aur headers milte hain, body nahi.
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
 * Check a YYYY-MM-DD calendar date.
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
 * Basic envelope validation for fields required by DATA_HUB.
 *
 * Individual series/contract records are not fully validated here.
 */
function validSnapshot(data) {
  return (
    data &&
    typeof data === 'object' &&
    !Array.isArray(data) &&

    data.schema === 1 &&

    Number.isFinite(data.t) &&
    data.t > 0 &&

    validDate(data.date) &&

    Array.isArray(data.series) &&
    data.series.length > 0
  );
}

/**
 * Handle GET /api/market.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {Object} context
 * @param {Object} context.flowEngine
 */
export async function handleMarketRoute(
  req,
  res,
  { flowEngine } = {}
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

  try {
    if (
      typeof flowEngine?.getMarket !==
      'function'
    ) {
      throw new Error(
        'Flow engine unavailable'
      );
    }

    const market =
      await flowEngine.getMarket();

    /*
     * Empty or malformed snapshots should not be reported
     * as a successful option-chain response.
     */
    if (!validSnapshot(market)) {
      return sendJson(
        req,
        res,
        503,
        {
          success: false,

          error:
            'Option chain snapshot unavailable or warming up. Please retry.',
        }
      );
    }

    /*
     * Preserve the existing Schema-1 payload.
     *
     * If Flow Engine supplies status: "partial", it remains
     * partial; this route does not overwrite it as complete.
     */
    return sendJson(
      req,
      res,
      200,
      market
    );
  } catch {
    /*
     * Raw provider/engine errors can include internal details.
     * Do not expose them in the public response.
     */
    console.warn(
      '[MarketRoute] Option chain snapshot unavailable.'
    );

    return sendJson(
      req,
      res,
      503,
      {
        success: false,

        error:
          'Option chain snapshot unavailable. Please retry.',
      }
    );
  }
}