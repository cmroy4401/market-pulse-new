// server/ROUTES/OPTIONS_ATM.mjs
/**
 * ============================================================================
 * FILE: server/ROUTES/OPTIONS_ATM.mjs — STEP 00 (FILE 13/18)
 * /api/options/atm, /expiries & /chain REAL OPTION-DESK ROUTE HANDLER
 * ============================================================================
 *
 * Single Responsibility:
 *   Serve real same-day ATM / 1-step ITM option premiums and on-demand real
 *   Upstox v2 option chains with bounded memory and zero fabricated quotes:
 *     - GET/HEAD /api/options/atm (revision-keyed zero-copy UTF-8 + lazy gzip
 *       Buffer cache, RFC 9110 weak ETag 304, ?symbols=, ?category=, ?enrich=1).
 *     - GET/HEAD /api/options/atm/:symbol (O(1) single-symbol ATM + 1-step ITM
 *       legs enriched with real bid-ask spread, mid-price & straddle metrics).
 *     - GET/HEAD /api/options/expiries/:symbol (active sorted expiries >= IST today).
 *     - GET/HEAD /api/options/chain/:symbol (or ?symbol=&expiry=&schema=1&analytics=1)
 *       backed by dedicated O(1) LRU + SWR + singleflight 'option-chains' cache,
 *       client-disconnect AbortSignal propagation, and optional Schema-1 +
 *       GEX / OI Walls / Max Pain / PCR analytics when verified lot size exists.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (getIstDateKey, hasUpstoxToken)
 *              server/INSTRUMENTS_DATA.mjs (ALL_INSTRUMENTS, TRACKED_INDICES,
 *                TRACKED_SECTOR_INDICES, TRACKED_STOCKS, getInstrument,
 *                resolveInstrumentSymbol)
 *              server/UTILS/CACHE_STORE.mjs (CacheCapacityError,
 *                resolveSessionTtlMs, serverCacheRegistry)
 *              server/UTILS/HTTP_CLIENT.mjs (HttpClientError)
 *              server/ENGINE/MARKET_FILE.mjs (encodeOptionSeries)
 *              server/ENGINE/FLOW_ENGINE.mjs (computeSeriesAnalytics)
 *              server/ROUTES/QUOTES.mjs (ALLOWED_CATEGORIES, MAX_SYMBOLS_PARAM,
 *                acceptsGzip, isEtagFresh, parseSymbolsParam)
 *              Injected runtime instances (marketCache, provider, flowEngine,
 *                isShuttingDown)
 *   - Exports: OPTION_CHAIN_CACHE_MAX_ENTRIES, isValidExpiryDate,
 *              computeLegMetrics, enrichAtmPremium, createOptionsAtmRoute
 *   - State:   2-slot full-universe revision Buffer cache (raw & enriched),
 *              scoped 'option-chains' LRU/SWR store in serverCacheRegistry,
 *              cooldown-guarded ATM sweep warm-up state, and route counters.
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs, server/INSTRUMENTS_DATA.mjs,
 *              server/UTILS/CACHE_STORE.mjs, server/UTILS/HTTP_CLIENT.mjs,
 *              server/ENGINE/MARKET_FILE.mjs, server/ENGINE/FLOW_ENGINE.mjs,
 *              server/ROUTES/QUOTES.mjs
 *   - Used by: server/INDEX.mjs
 * ============================================================================
 */

import { gzipSync } from 'node:zlib';
import {
  getIstDateKey,
  hasUpstoxToken,
} from '../CONFIG.mjs';
import {
  ALL_INSTRUMENTS,
  TRACKED_INDICES,
  TRACKED_SECTOR_INDICES,
  TRACKED_STOCKS,
  getInstrument,
  resolveInstrumentSymbol,
} from '../INSTRUMENTS_DATA.mjs';
import {
  CacheCapacityError,
  resolveSessionTtlMs,
  serverCacheRegistry,
} from '../UTILS/CACHE_STORE.mjs';
import { HttpClientError } from '../UTILS/HTTP_CLIENT.mjs';
import { encodeOptionSeries } from '../ENGINE/MARKET_FILE.mjs';
import { computeSeriesAnalytics } from '../ENGINE/FLOW_ENGINE.mjs';
import {
  ALLOWED_CATEGORIES,
  MAX_SYMBOLS_PARAM,
  acceptsGzip,
  isEtagFresh,
  parseSymbolsParam,
} from './QUOTES.mjs';

export const OPTION_CHAIN_CACHE_MAX_ENTRIES = 120;

const OPTION_CHAIN_CACHE_MAX_BYTES = 16 * 1024 * 1024; // 16 MB Render RAM cap
const OPTION_CHAIN_MAX_INFLIGHT = 32;
const CHAIN_OPEN_TTL_MS = 25_000;
const CHAIN_CLOSED_TTL_MS = 5 * 60_000;
const CHAIN_SWR_MS = 60_000;
const GZIP_MIN_BYTES = 1_024;
const COLD_WARM_COOLDOWN_MS = 15_000;
const RETRY_AFTER_SEC = '3';
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const ATM_PREFIX = '/api/options/atm';
const EXPIRIES_PREFIX = '/api/options/expiries';
const CHAIN_PREFIX = '/api/options/chain';

const BASE_SECURITY_HEADERS = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  Vary: 'Accept-Encoding',
});

const ERROR_CACHE_HEADERS = Object.freeze({
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
});

const LIVE_REVALIDATE_HEADERS = Object.freeze({
  'Cache-Control': 'no-cache, must-revalidate',
});

/**
 * Runtime guard for plain non-array objects.
 *
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Converts unknown input into a finite number or null (never invents zero).
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Converts unknown input into a strictly positive finite number or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toPositive(value) {
  const n = toFiniteNumber(value);
  return n !== null && n > 0 ? n : null;
}

/**
 * Converts unknown input into a non-negative finite number or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toNonNegative(value) {
  const n = toFiniteNumber(value);
  return n !== null && n >= 0 ? n : null;
}

/**
 * Converts unknown input into a rounded non-negative integer or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toNonNegativeInt(value) {
  const n = toNonNegative(value);
  return n === null ? null : Math.round(n);
}

/**
 * Rounds a finite number to 2 decimal places.
 *
 * @param {number} n
 * @returns {number}
 */
function round2(n) {
  return Math.round(n * 100) / 100;
}

/**
 * Rounds a nullable number to 2 decimal places while preserving null.
 *
 * @param {number | null} n
 * @returns {number | null}
 */
function roundNullable(n) {
  return n === null ? null : round2(n);
}

/**
 * Parses truthy query flags ("1", "true", "yes").
 *
 * @param {string | null} value
 * @returns {boolean}
 */
function isTruthyParam(value) {
  if (typeof value !== 'string') {
    return false;
  }
  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

/**
 * Parses falsy query flags ("0", "false", "no").
 *
 * @param {string | null} value
 * @returns {boolean}
 */
function isFalsyParam(value) {
  if (typeof value !== 'string') {
    return false;
  }
  const normalized = value.trim().toLowerCase();
  return normalized === '0' || normalized === 'false' || normalized === 'no';
}

/**
 * Safely parses a request URL without throwing on malformed query strings.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {URL | null | undefined} providedUrl
 * @returns {URL}
 */
function resolveRequestUrl(req, providedUrl) {
  if (providedUrl instanceof URL) {
    return providedUrl;
  }
  try {
    return new URL(req.url || ATM_PREFIX, 'http://localhost');
  } catch {
    return new URL(ATM_PREFIX, 'http://localhost');
  }
}

/**
 * Validates a real calendar date string in YYYY-MM-DD format.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidExpiryDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Computes real bid-ask spread and mid-price metrics for one option leg.
 * Rejects inverted books (bid > ask) and preserves null on missing quotes.
 *
 * @param {unknown} rawLtp
 * @param {unknown} rawBid
 * @param {unknown} rawAsk
 * @param {unknown} rawOi
 */
export function computeLegMetrics(rawLtp, rawBid, rawAsk, rawOi) {
  const ltp = toNonNegative(rawLtp);
  const rawBidVal = toNonNegative(rawBid);
  const rawAskVal = toNonNegative(rawAsk);
  const oi = toNonNegativeInt(rawOi);

  const inverted =
    rawBidVal !== null &&
    rawAskVal !== null &&
    rawBidVal > 0 &&
    rawAskVal > 0 &&
    rawBidVal > rawAskVal;

  const bid = inverted ? null : rawBidVal;
  const ask = inverted ? null : rawAskVal;
  const hasLiveBook =
    bid !== null && ask !== null && bid > 0 && ask > 0 && ask >= bid;

  let midPrice = /** @type {number | null} */ (null);
  let spreadPts = /** @type {number | null} */ (null);
  let spreadPct = /** @type {number | null} */ (null);

  if (hasLiveBook) {
    const mid = (bid + ask) / 2;
    const spread = ask - bid;
    midPrice = round2(mid);
    spreadPts = round2(spread);
    spreadPct = mid > 0 ? round2((spread / mid) * 100) : null;
  }

  return {
    ltp: roundNullable(ltp),
    bid: roundNullable(bid),
    ask: roundNullable(ask),
    oi,
    midPrice,
    spreadPts,
    spreadPct,
    hasLiveBook,
  };
}

/**
 * Enriches a real ATM / 1-step ITM option-premium record with verified leg
 * spread metrics, real ATM straddle premium/percentage, and spot-to-ATM drift.
 * Never fabricates missing prices, legs, or spreads.
 *
 * @param {unknown} premium
 * @param {unknown} [rawSpotLtp]
 * @returns {Record<string, unknown> | null}
 */
export function enrichAtmPremium(premium, rawSpotLtp = null) {
  if (!isPlainObject(premium)) {
    return null;
  }

  const strike = toPositive(premium.strike);
  if (strike === null) {
    return null;
  }

  const spotLtp = toPositive(rawSpotLtp);
  const atmCe = computeLegMetrics(premium.ceLtp, premium.ceBid, premium.ceAsk, premium.ceOi);
  const atmPe = computeLegMetrics(premium.peLtp, premium.peBid, premium.peAsk, premium.peOi);
  const itmCe = computeLegMetrics(
    premium.itmCeLtp,
    premium.itmCeBid,
    premium.itmCeAsk,
    premium.itmCeOi
  );
  const itmPe = computeLegMetrics(
    premium.itmPeLtp,
    premium.itmPeBid,
    premium.itmPeAsk,
    premium.itmPeOi
  );

  const straddlePremium =
    atmCe.ltp !== null && atmCe.ltp > 0 && atmPe.ltp !== null && atmPe.ltp > 0
      ? round2(atmCe.ltp + atmPe.ltp)
      : null;

  const straddlePct =
    straddlePremium !== null && spotLtp !== null
      ? round2((straddlePremium / spotLtp) * 100)
      : null;

  const spotToAtmPts = spotLtp !== null ? round2(spotLtp - strike) : null;
  const spotToAtmPct =
    spotLtp !== null ? round2(((spotLtp - strike) / spotLtp) * 100) : null;

  return {
    ...premium,
    metrics: {
      spotLtp: roundNullable(spotLtp),
      spotToAtmPts,
      spotToAtmPct,
      straddlePremium,
      straddlePct,
      atmCe,
      atmPe,
      itmCe,
      itmPe,
    },
  };
}

/**
 * Resolves a `?category=` query filter into its corresponding tracked universe.
 *
 * @param {string} rawCategory
 * @returns {{ canonical: string, items: readonly { symbol: string }[] } | null}
 */
function resolveCategoryUniverse(rawCategory) {
  const key = rawCategory.trim().toLowerCase();
  if (key === 'core-index' || key === 'core') {
    return { canonical: 'core-index', items: TRACKED_INDICES };
  }
  if (key === 'sector-index' || key === 'sector') {
    return { canonical: 'sector-index', items: TRACKED_SECTOR_INDICES };
  }
  if (key === 'indices' || key === 'index') {
    return {
      canonical: 'indices',
      items: [...TRACKED_INDICES, ...TRACKED_SECTOR_INDICES],
    };
  }
  if (key === 'stock' || key === 'stocks' || key === 'fno' || key === 'equity') {
    return { canonical: 'stock', items: TRACKED_STOCKS };
  }
  return null;
}

/**
 * Parses `/api/options/{atm|expiries|chain}[/:symbol]` routes safely.
 *
 * @param {string} pathname
 * @returns {{
 *   route: 'atm' | 'expiries' | 'chain' | 'unknown',
 *   hasSegment: boolean,
 *   rawSymbol: string,
 *   invalidEncoding: boolean,
 *   extraSegments: boolean
 * }}
 */
function parseOptionsRoutePath(pathname) {
  const clean = pathname.replace(/\/+$/, '');

  /** @type {Array<['atm' | 'expiries' | 'chain', string]>} */
  const routes = [
    ['atm', ATM_PREFIX],
    ['expiries', EXPIRIES_PREFIX],
    ['chain', CHAIN_PREFIX],
  ];

  for (const [route, prefix] of routes) {
    if (clean === prefix) {
      return {
        route,
        hasSegment: false,
        rawSymbol: '',
        invalidEncoding: false,
        extraSegments: false,
      };
    }
    if (clean.startsWith(`${prefix}/`)) {
      const tail = clean.slice(prefix.length + 1);
      if (tail.includes('/')) {
        return {
          route,
          hasSegment: true,
          rawSymbol: '',
          invalidEncoding: false,
          extraSegments: true,
        };
      }
      try {
        const decoded = decodeURIComponent(tail).trim();
        return {
          route,
          hasSegment: true,
          rawSymbol: decoded,
          invalidEncoding: decoded.length === 0,
          extraSegments: false,
        };
      } catch {
        return {
          route,
          hasSegment: true,
          rawSymbol: '',
          invalidEncoding: true,
          extraSegments: false,
        };
      }
    }
  }

  return {
    route: 'unknown',
    hasSegment: false,
    rawSymbol: '',
    invalidEncoding: false,
    extraSegments: false,
  };
}

/**
 * Writes a JSON error response with strict no-store headers, honoring HEAD.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {number} statusCode
 * @param {Record<string, unknown>} payload
 * @param {Record<string, string>} [extraHeaders]
 */
function writeErrorJson(req, res, statusCode, payload, extraHeaders = {}) {
  if (res.writableEnded || res.destroyed) {
    return;
  }

  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(statusCode, {
    ...BASE_SECURITY_HEADERS,
    ...ERROR_CACHE_HEADERS,
    'Content-Length': String(body.byteLength),
    ...extraHeaders,
  });

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  res.end(body);
}
