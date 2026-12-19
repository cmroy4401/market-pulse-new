/**
 * FILE: server/ROUTES/INSTRUMENTS.mjs
 * STEP 14/16 — MASTER SPOT UNIVERSE ROUTE
 *
 * Serves:
 *   GET /api/instruments
 *
 * Returns the current backend spot catalogue.
 * This route does not download or refresh the catalogue.
 *
 * A core index and sector display role may share one actual
 * instrument key. Group counts can therefore add up to more
 * than the unique-instrument total.
 */

import { CONFIG } from '../CONFIG.mjs';

import * as catalogue from '../INSTRUMENTS_DATA.mjs';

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
 * Send JSON for GET.
 * HEAD returns status and headers without a response body.
 */
function sendJson(
  req,
  res,
  code,
  payload
) {
  res.writeHead(code, HEADERS);

  return res.end(
    req.method === 'HEAD'
      ? undefined
      : JSON.stringify(payload)
  );
}

/**
 * Handle GET /api/instruments.
 *
 * `timestamp` is response time.
 *
 * `catalogue.sourceDate` and `catalogue.updatedAt` are catalogue
 * metadata. A recent response timestamp alone does not prove that
 * the underlying F&O list is current.
 */
export function handleInstrumentsRoute(
  req,
  res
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
    /*
     * Read the module's current exported bindings on every request.
     *
     * Do not keep a one-time local snapshot at module startup:
     * File 02 can replace its stock array after a validated refresh.
     */
    const {
      ALL_INSTRUMENTS,
      TRACKED_INDICES,
      TRACKED_SECTOR_INDICES,
      TRACKED_STOCKS,
    } = catalogue;

    const allArrays = [
      ALL_INSTRUMENTS,
      TRACKED_INDICES,
      TRACKED_SECTOR_INDICES,
      TRACKED_STOCKS,
    ];

    const arraysValid = allArrays.every(
      Array.isArray
    );

    if (
      !arraysValid ||
      !ALL_INSTRUMENTS.length ||
      !TRACKED_INDICES.length ||
      !TRACKED_STOCKS.length
    ) {
      return sendJson(
        req,
        res,
        503,
        {
          success: false,
          error: 'Instrument catalogue unavailable',
        }
      );
    }

    /**
     * File 02 provides catalogue metadata.
     *
     * If an older compatible catalogue has no status function,
     * return null instead of inventing a freshness value.
     */
    const metadata =
      typeof catalogue.getInstrumentCatalogueStatus ===
      'function'
        ? catalogue.getInstrumentCatalogueStatus()
        : null;

    const info =
      metadata &&
      typeof metadata === 'object'
        ? {
            source:
              typeof metadata.source === 'string'
                ? metadata.source
                : null,

            sourceDate:
              typeof metadata.sourceDate === 'string'
                ? metadata.sourceDate
                : null,

            updatedAt:
              Number.isFinite(metadata.updatedAt) &&
              metadata.updatedAt > 0
                ? metadata.updatedAt
                : null,

            revision:
              Number.isInteger(metadata.revision) &&
              metadata.revision >= 0
                ? metadata.revision
                : null,
          }
        : null;

    return sendJson(
      req,
      res,
      200,
      {
        success: true,

        /*
         * Existing response fields:
         * DATA_HUB already reads the `stocks` field.
         */
        total: ALL_INSTRUMENTS.length,

        indices: TRACKED_INDICES,

        sectorIndices:
          TRACKED_SECTOR_INDICES,

        stocks: TRACKED_STOCKS,

        /*
         * Group counts are display-role counts.
         * Unique total comes from File 02's combined catalogue.
         */
        counts: {
          uniqueInstruments:
            ALL_INSTRUMENTS.length,

          indices:
            TRACKED_INDICES.length,

          sectorIndices:
            TRACKED_SECTOR_INDICES.length,

          stocks:
            TRACKED_STOCKS.length,
        },

        catalogue: info,

        // Time this API response was created.
        timestamp: Date.now(),
      }
    );
  } catch {
    return sendJson(
      req,
      res,
      503,
      {
        success: false,
        error: 'Instrument catalogue unavailable',
      }
    );
  }
}