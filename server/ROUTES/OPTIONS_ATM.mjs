/**
 * FILE: server/ROUTES/OPTIONS_ATM.mjs
 * STEP 11/16 — REAL ATM & ITM OPTION PREMIUMS ROUTE
 *
 * Serves:
 *   GET /api/options/atm
 *
 * Provider ya optional market cache se actual ATM/ITM option
 * premiums return karta hai.
 *
 * Ye route prices, CE/PE legs ya expiry invent nahi karta.
 *
 * Response `timestamp` request ka time hai.
 * Ye individual premiums ki freshness guarantee nahi hai.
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
 * Send JSON for GET requests.
 *
 * HEAD returns the status and headers without a body.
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
 * Convert a Map or plain object to an object.
 */
function asObject(value) {
  if (value instanceof Map) {
    return Object.fromEntries(value);
  }

  if (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value)
  ) {
    return value;
  }

  return {};
}

/**
 * Keep only symbol entries with object-shaped premium records.
 *
 * This is a structural check; it does not independently verify
 * whether a premium is current or an option leg is tradeable.
 */
function cleanRecords(value) {
  const entries = Object.entries(
    asObject(value)
  );

  return Object.fromEntries(
    entries.filter(
      ([symbol, record]) =>
        symbol &&
        record &&
        typeof record === 'object' &&
        !Array.isArray(record)
    )
  );
}

/**
 * Report available per-record update timestamps.
 *
 * No age threshold or market-open status is inferred here.
 */
function freshnessInfo(
  premiums,
  now
) {
  const records = Object.values(
    premiums
  );

  const times = records
    .map(
      (item) => Number(item.updatedAt)
    )
    .filter(
      (time) =>
        Number.isFinite(time) &&
        time > 0 &&
        time <= now
    );

  return {
    measuredAt: now,

    oldestUpdatedAt: times.length
      ? Math.min(...times)
      : null,

    newestUpdatedAt: times.length
      ? Math.max(...times)
      : null,

    missingOrInvalidTimestamps:
      records.length - times.length,
  };
}

/**
 * Handle GET /api/options/atm.
 *
 * provider:
 *   Active market-data provider.
 *
 * marketCache:
 *   Optional cached-premium fallback.
 *
 * IMPORTANT:
 * Existing INDEX.mjs must pass marketCache to this handler
 * before the fallback can actually be used.
 */
export function handleOptionsAtmRoute(
  req,
  res,
  {
    provider,
    marketCache,
  } = {}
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

  let premiums = {};
  let source = 'provider';

  /**
   * First preference: current provider premium map.
   */
  try {
    if (
      typeof provider?.getAtmPremiums ===
      'function'
    ) {
      premiums = cleanRecords(
        provider.getAtmPremiums()
      );
    }
  } catch (err) {
    console.warn(
      '[OptionsATM] Provider premiums unavailable:',
      err?.message || err
    );
  }

  /**
   * Optional fallback: market cache.
   *
   * This only runs when INDEX.mjs passes marketCache.
   */
  if (!Object.keys(premiums).length) {
    try {
      if (
        typeof marketCache?.getAtmPremiumsMap ===
        'function'
      ) {
        premiums = cleanRecords(
          marketCache.getAtmPremiumsMap()
        );

        source = 'cache';
      }
    } catch (err) {
      console.warn(
        '[OptionsATM] Cache fallback unavailable:',
        err?.message || err
      );
    }
  }

  const now = Date.now();

  const count = Object.keys(
    premiums
  ).length;

  /**
   * No premium records: report unavailable/warming-up instead
   * of pretending an empty dataset is a successful market feed.
   */
  if (!count) {
    return sendJson(
      req,
      res,
      503,
      {
        success: false,

        error:
          'Option premiums unavailable or warming up',

        count: 0,
        premiums: {},

        timestamp: now,
        source: 'unavailable',
      }
    );
  }

  /**
   * Existing fields are preserved for DATA_HUB:
   *   success, count, premiums, timestamp
   *
   * Additional fields:
   *   source    — provider or cache
   *   freshness — available update timestamps
   */
  return sendJson(
    req,
    res,
    200,
    {
      success: true,

      count,
      premiums,

      // Response time, not quote update time.
      timestamp: now,

      source,

      freshness: freshnessInfo(
        premiums,
        now
      ),
    }
  );
}