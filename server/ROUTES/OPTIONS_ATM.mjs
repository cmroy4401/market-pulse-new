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

import { createHash } from 'node:crypto';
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
  Vary: 'Origin, Accept-Encoding',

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
/**
 * Resolves a verified positive integer option lot size strictly from real
 * backend sources (Flow Engine same-expiry series, verified catalogue metadata,
 * or consistent positive integers in chain rows). Never fabricates a lot size.
 *
 * @param {string} symbol
 * @param {string} expiry
 * @param {unknown[]} rows
 * @param {{ getSeries?: (sym: string) => Record<string, unknown> | null } | null} flowEngine
 * @returns {{ lot: number, source: 'flow-engine' | 'catalogue' | 'chain-row' } | null}
 */
function resolveVerifiedLotSize(symbol, expiry, rows, flowEngine) {
  if (flowEngine && typeof flowEngine.getSeries === 'function') {
    try {
      const series = flowEngine.getSeries(symbol);
      if (
        isPlainObject(series) &&
        series.e === expiry &&
        typeof series.lot === 'number' &&
        Number.isInteger(series.lot) &&
        series.lot > 0
      ) {
        return { lot: series.lot, source: 'flow-engine' };
      }
    } catch {
      // Fall through to next verified source.
    }
  }

  const meta = getInstrument(symbol);
  if (isPlainObject(meta)) {
    const lotCandidate = meta.lotSize;
    if (typeof lotCandidate === 'number' && Number.isInteger(lotCandidate) && lotCandidate > 0) {
      return { lot: lotCandidate, source: 'catalogue' };
    }
  }

  if (Array.isArray(rows) && rows.length > 0) {
    let found = /** @type {number | null} */ (null);
    for (const row of rows) {
      if (!isPlainObject(row)) {
        continue;
      }
      const rowLot = toPositive(row.lot_size);
      if (rowLot === null || !Number.isInteger(rowLot)) {
        continue;
      }
      if (found === null) {
        found = rowLot;
      } else if (found !== rowLot) {
        return null;
      }
    }
    if (found !== null) {
      return { lot: found, source: 'chain-row' };
    }
  }

  return null;
}

/**
 * Creates the `/api/options/atm`, `/api/options/expiries`, and `/api/options/chain`
 * route dispatcher wired to MARKET_FILE, Provider Orchestrator, Flow Engine,
 * and the shared bounded `'option-chains'` LRU + SWR cache store.
 *
 * @param {{
 *   marketCache: {
 *     getSummary: () => {
 *       at: number | null,
 *       date: string,
 *       quotesCount: number,
 *       atmPremiumsCount: number,
 *       revision: number
 *     },
 *     getAtmPremiumsJson: () => string,
 *     getAtmPremium: (symbol: string) => Record<string, unknown> | null,
 *     getAtmPremiumsMap?: () => Map<string, Record<string, unknown>>,
 *     getQuote: (symbol: string) => Record<string, unknown> | null
 *   },
 *   provider?: {
 *     refreshAtmOptionPremiums?: () => Promise<unknown>,
 *     getOptionExpiries?: (symbolOrKey: string) => string[],
 *     fetchOptionChain?: (
 *       symbolOrKey: string,
 *       expiryDate?: string,
 *       signal?: AbortSignal
 *     ) => Promise<{
 *       symbol: string,
 *       instrumentKey: string,
 *       expiry: string,
 *       rows: unknown[]
 *     }>,
 *     getStatus?: () => Record<string, unknown>
 *   } | null,
 *   flowEngine?: {
 *     getLadders?: () => Record<string, string[]>,
 *     getSeries?: (symbol: string) => Record<string, unknown> | null,
 *     getAnalytics?: (symbol: string) => Record<string, unknown> | null
 *   } | null,
 *   isShuttingDown?: () => boolean
 * }} deps
 */
export function createOptionsAtmRoute(deps) {
  if (!deps || !deps.marketCache || typeof deps.marketCache.getSummary !== 'function') {
    throw new Error('[Route:OPTIONS_ATM] A valid marketCache instance is required.');
  }

  const { marketCache, provider = null, flowEngine = null, isShuttingDown } = deps;

  const optionChainCache = serverCacheRegistry.getOrCreate('option-chains', {
    maxEntries: OPTION_CHAIN_CACHE_MAX_ENTRIES,
    maxBytes: OPTION_CHAIN_CACHE_MAX_BYTES,
    maxInflight: OPTION_CHAIN_MAX_INFLIGHT,
    defaultTtlMs: CHAIN_OPEN_TTL_MS,
    defaultSwrMs: CHAIN_SWR_MS,
  });

  /**
   * 2-slot full-universe wire Buffer cache keyed by marketCache revision.
   *
   * @type {{
   *   raw: { key: string, etag: string, rawBuf: Buffer, gzipBuf: Buffer | null } | null,
   *   enriched: { key: string, etag: string, rawBuf: Buffer, gzipBuf: Buffer | null } | null
   * }}
   */
  const fullBufferCache = {
    raw: null,
    enriched: null,
  };

  let lastWarmTriggerAt = 0;
  /** @type {Promise<void> | null} */
  let warmInFlight = null;

  const stats = {
    requestsTotal: 0,
    fullServedCount: 0,
    filteredServedCount: 0,
    singleServedCount: 0,
    expiriesServedCount: 0,
    chainServedCount: 0,
    chainErrorsCount: 0,
    notModified304Count: 0,
    gzipServedCount: 0,
    cold503Count: 0,
    warmTriggersCount: 0,
  };

  /**
   * Safely checks whether the server is draining for shutdown.
   *
   * @returns {boolean}
   */
  function checkShuttingDown() {
    if (typeof isShuttingDown !== 'function') {
      return false;
    }
    try {
      return Boolean(isShuttingDown());
    } catch {
      return false;
    }
  }

  /**
   * Triggers a single cooldown-guarded background ATM/ITM premium sweep when
   * same-day premiums are cold (0 entries) and Upstox credentials exist.
   */
  function triggerColdWarmUp() {
    if (
      !provider ||
      typeof provider.refreshAtmOptionPremiums !== 'function' ||
      !hasUpstoxToken() ||
      warmInFlight
    ) {
      return;
    }

    const pStatus =
      typeof provider.getStatus === 'function' ? provider.getStatus() : null;
    if (pStatus?.connectionStatus === 'token-expired') {
      return;
    }

    const now = Date.now();
    if (now - lastWarmTriggerAt < COLD_WARM_COOLDOWN_MS) {
      return;
    }

    lastWarmTriggerAt = now;
    stats.warmTriggersCount += 1;

    warmInFlight = Promise.resolve()
      .then(() => provider.refreshAtmOptionPremiums())
      .then((premiums) => {
        if (
          premiums &&
          typeof premiums === 'object' &&
          Object.keys(premiums).length > 0 &&
          typeof marketCache.replaceAtmPremiums === 'function'
        ) {
          marketCache.replaceAtmPremiums(premiums);
        }
      })
      .catch((err) => {
        console.warn(
          '[Route:OPTIONS_ATM] On-demand ATM sweep warm-up failed:',
          err instanceof Error ? err.message : String(err)
        );
      })
      .finally(() => {
        warmInFlight = null;
      });
  }

  /**
   * Sends an honest 503 + Retry-After when real option data is not yet ready.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {string} [symbol]
   * @param {string} [defaultCode]
   */
  function sendColdUnavailable(req, res, symbol, defaultCode = 'ATM_WARMING') {
    stats.cold503Count += 1;

    const pStatus =
      provider && typeof provider.getStatus === 'function' ? provider.getStatus() : null;
    const connStatus = String(pStatus?.connectionStatus || 'disconnected');
    const tokenConfigured = hasUpstoxToken();

    let code = defaultCode;
    let message = symbol
      ? `Real ATM/ITM option premiums for ${symbol} are not yet available for today.`
      : 'Real ATM/ITM option premiums are warming up for the current IST session.';

    if (!tokenConfigured || connStatus === 'no-token') {
      code = 'NO_UPSTOX_TOKEN';
      message = 'Upstox access token is not configured on the server.';
    } else if (connStatus === 'token-expired') {
      code = 'TOKEN_EXPIRED';
      message = 'Upstox access token has expired and must be refreshed.';
    } else if (defaultCode === 'ATM_WARMING') {
      triggerColdWarmUp();
    }

    writeErrorJson(
      req,
      res,
      503,
      {
        ok: false,
        code,
        error: message,
        date: getIstDateKey(),
        at: Date.now(),
      },
      { 'Retry-After': RETRY_AFTER_SEC }
    );
  }

  /**
   * Sends a pre-encoded UTF-8 Buffer with RFC 9110 weak ETag 304 support and
   * adaptive gzip compression (reusing cached Buffers when supplied).
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {{
   *   etag: string,
   *   rawBuf: Buffer,
   *   getGzipBuf?: () => Buffer
   * }} payload
   */
  function sendCachedBuffer(req, res, payload) {
    if (res.writableEnded || res.destroyed) {
      return;
    }

    if (isEtagFresh(req.headers['if-none-match'], payload.etag)) {
      stats.notModified304Count += 1;
      res.writeHead(304, {
        ...LIVE_REVALIDATE_HEADERS,
        ETag: payload.etag,
        Vary: 'Origin, Accept-Encoding',

      });
      res.end();
      return;
    }

    const useGzip = payload.rawBuf.byteLength >= GZIP_MIN_BYTES && acceptsGzip(req);
    /** @type {Buffer} */
    let wireBuf = payload.rawBuf;
    /** @type {Record<string, string>} */
    const headers = {
      ...BASE_SECURITY_HEADERS,
      ...LIVE_REVALIDATE_HEADERS,
      ETag: payload.etag,
    };

    if (useGzip) {
      wireBuf =
        typeof payload.getGzipBuf === 'function'
          ? payload.getGzipBuf()
          : gzipSync(payload.rawBuf, { level: 4 });
      headers['Content-Encoding'] = 'gzip';
      stats.gzipServedCount += 1;
    }

    headers['Content-Length'] = String(wireBuf.byteLength);
    res.writeHead(200, headers);

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    res.end(wireBuf);
  }

  /**
   * Builds or reuses the zero-copy revision-cached UTF-8 & lazy gzip Buffer
   * for full-universe GET /api/options/atm requests.
   *
   * @param {{
   *   at: number | null,
   *   date: string,
   *   atmPremiumsCount: number,
   *   revision: number
   * }} summary
   * @param {boolean} enrich
   */
  function getFullUniverseBuffer(summary, enrich) {
    const slotKey = enrich ? 'enriched' : 'raw';
    const cacheKey = `${summary.date}:r${summary.revision}:e${enrich ? 1 : 0}`;
    const existing = fullBufferCache[slotKey];

    if (existing && existing.key === cacheKey) {
      return existing;
    }

    const atVal = summary.at ?? 0;
    let bodyJson;

    if (!enrich) {
      const premiumsJson = marketCache.getAtmPremiumsJson();
      bodyJson =
        `{"schema":1,"at":${atVal},"date":${JSON.stringify(summary.date)},` +
        `"revision":${summary.revision},"count":${summary.atmPremiumsCount},` +
        `"trackedCount":${ALL_INSTRUMENTS.length},"enriched":false,` +
        `"atmPremiums":${premiumsJson}}`;
    } else {
      /** @type {Record<string, Record<string, unknown>>} */
      const enrichedMap = {};
      const sourceMap =
        typeof marketCache.getAtmPremiumsMap === 'function'
          ? marketCache.getAtmPremiumsMap()
          : null;

      if (sourceMap) {
        for (const [sym, prem] of sourceMap.entries()) {
          const spot = marketCache.getQuote(sym)?.ltp ?? null;
          const enriched = enrichAtmPremium(prem, spot);
          if (enriched) {
            enrichedMap[sym] = enriched;
          }
        }
      } else {
        const parsed = JSON.parse(marketCache.getAtmPremiumsJson());
        if (isPlainObject(parsed)) {
          for (const [sym, prem] of Object.entries(parsed)) {
            const spot = marketCache.getQuote(sym)?.ltp ?? null;
            const enriched = enrichAtmPremium(prem, spot);
            if (enriched) {
              enrichedMap[sym] = enriched;
            }
          }
        }
      }

      bodyJson = JSON.stringify({
        schema: 1,
        at: atVal,
        date: summary.date,
        revision: summary.revision,
        count: Object.keys(enrichedMap).length,
        trackedCount: ALL_INSTRUMENTS.length,
        enriched: true,
        atmPremiums: enrichedMap,
      });
    }

    const entry = {
      key: cacheKey,
      etag: `W/"atm-${summary.date}-r${summary.revision}-e${enrich ? 1 : 0}"`,
      rawBuf: Buffer.from(bodyJson, 'utf8'),
      gzipBuf: /** @type {Buffer | null} */ (null),
    };

    fullBufferCache[slotKey] = entry;
    return entry;
  }

  /**
   * Serves O(1) single-instrument GET /api/options/atm/:symbol enriched with
   * verified spread/mid-price/straddle metrics unless ?enrich=0 is supplied.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {string} rawSymbol
   * @param {URL} url
   */
  function handleSingleAtm(req, res, rawSymbol, url) {
    const canonical = resolveInstrumentSymbol(rawSymbol);
    const meta = canonical ? getInstrument(canonical) : null;

    if (!canonical || !meta) {
      writeErrorJson(req, res, 404, {
        ok: false,
        code: 'UNKNOWN_SYMBOL',
        error: `Unknown or untracked spot instrument: ${rawSymbol.slice(0, 48)}`,
      });
      return;
    }

    const summary = marketCache.getSummary();
    const rawPrem = marketCache.getAtmPremium(canonical);
    if (!rawPrem) {
      sendColdUnavailable(req, res, canonical);
      return;
    }

    const quote = marketCache.getQuote(canonical);
    const spotLtp = quote && typeof quote.ltp === 'number' ? quote.ltp : null;
    const enrich = !isFalsyParam(url.searchParams.get('enrich'));
    const atmPremium = enrich ? enrichAtmPremium(rawPrem, spotLtp) : rawPrem;

    const premTs = typeof rawPrem.updatedAt === 'number' ? rawPrem.updatedAt : 0;
    const quoteTs = quote && typeof quote.updatedAt === 'number' ? quote.updatedAt : 0;
    const etag = `W/"atms-${summary.date}-${canonical}-${premTs}-${quoteTs}-e${enrich ? 1 : 0}"`;

    const payload = {
      schema: 1,
      at: premTs || summary.at || Date.now(),
      date: summary.date,
      symbol: canonical,
      enriched: enrich,
      spotLtp,
      instrument: {
        symbol: meta.symbol,
        name: meta.name,
        instrumentKey: meta.instrumentKey,
        isIndex: Boolean(meta.isIndex),
        category: meta.category || (meta.isIndex ? 'core-index' : 'stock'),
      },
      atmPremium,
    };

    stats.singleServedCount += 1;
    sendCachedBuffer(req, res, {
      etag,
      rawBuf: Buffer.from(JSON.stringify(payload), 'utf8'),
    });
  }

  /**
   * Serves `?symbols=` or `?category=` sliced ATM/ITM option premiums.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {{
   *   at: number | null,
   *   date: string,
   *   atmPremiumsCount: number,
   *   revision: number
   * }} summary
   * @param {{
   *   targetSymbols: string[],
   *   unknownSymbols: string[],
   *   truncated: boolean,
   *   category: string | null,
   *   enrich: boolean
   * }} filter
   */
  function handleFilteredAtm(req, res, summary, filter) {
    if (summary.atmPremiumsCount === 0) {
      sendColdUnavailable(req, res);
      return;
    }

    const scope = filter.category
      ? `c${filter.category}`
      : `s${createHash('sha1').update(filter.targetSymbols.join(',')).digest('hex').slice(0, 12)}`;
    const etag = `W/"atmf-${summary.date}-r${summary.revision}-${scope}-e${filter.enrich ? 1 : 0}"`;

    if (isEtagFresh(req.headers['if-none-match'], etag)) {
      stats.notModified304Count += 1;
      res.writeHead(304, {
        ...LIVE_REVALIDATE_HEADERS,
        ETag: etag,
        Vary: 'Origin, Accept-Encoding',

      });
      res.end();
      return;
    }

    /** @type {Record<string, Record<string, unknown>>} */
    const out = {};
    /** @type {string[]} */
    const missing = [];

    for (const sym of filter.targetSymbols) {
      const prem = marketCache.getAtmPremium(sym);
      if (!prem) {
        missing.push(sym);
        continue;
      }
      if (filter.enrich) {
        const spot = marketCache.getQuote(sym)?.ltp ?? null;
        const enriched = enrichAtmPremium(prem, spot);
        if (enriched) {
          out[sym] = enriched;
        }
      } else {
        out[sym] = prem;
      }
    }

    const foundCount = Object.keys(out).length;
    if (foundCount === 0 && summary.atmPremiumsCount === 0) {
      sendColdUnavailable(req, res);
      return;
    }

    /** @type {Record<string, unknown>} */
    const payload = {
      schema: 1,
      at: summary.at ?? 0,
      date: summary.date,
      revision: summary.revision,
      count: foundCount,
      requestedCount: filter.targetSymbols.length,
      enriched: filter.enrich,
      atmPremiums: out,
    };

    if (filter.category) {
      payload.category = filter.category;
    }
    if (missing.length > 0) {
      payload.missing = missing;
    }
    if (filter.unknownSymbols.length > 0) {
      payload.unknown = filter.unknownSymbols;
    }
    if (filter.truncated) {
      payload.truncated = true;
      payload.maxSymbols = MAX_SYMBOLS_PARAM;
    }

    stats.filteredServedCount += 1;
    sendCachedBuffer(req, res, {
      etag,
      rawBuf: Buffer.from(JSON.stringify(payload), 'utf8'),
    });
  }

  /**
   * Resolves sorted active option expiries (>= today IST) from the Provider
   * master map, falling back to Flow Engine's same-day expiry ladders.
   *
   * @param {string} canonical
   * @returns {string[]}
   */
  function lookupActiveExpiries(canonical) {
    const today = getIstDateKey();

    if (provider && typeof provider.getOptionExpiries === 'function') {
      try {
        const list = provider.getOptionExpiries(canonical);
        if (Array.isArray(list) && list.length > 0) {
          return list.filter((exp) => isValidExpiryDate(exp) && exp >= today).sort();
        }
      } catch {
        // Fall through to Flow Engine ladder map.
      }
    }

    if (flowEngine && typeof flowEngine.getLadders === 'function') {
      try {
        const ladders = flowEngine.getLadders();
        const raw = isPlainObject(ladders) ? ladders[canonical] : null;
        if (Array.isArray(raw) && raw.length > 0) {
          return raw
            .filter((exp) => typeof exp === 'string' && isValidExpiryDate(exp) && exp >= today)
            .sort();
        }
      } catch {
        // Return empty when ladders are not yet initialized.
      }
    }

    return [];
  }

  /**
   * Serves GET/HEAD `/api/options/expiries/:symbol` (or `?symbol=NIFTY`).
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {string} rawSymbol
   */
  function handleExpiries(req, res, rawSymbol) {
    const canonical = resolveInstrumentSymbol(rawSymbol);
    const meta = canonical ? getInstrument(canonical) : null;

    if (!canonical || !meta) {
      writeErrorJson(req, res, 404, {
        ok: false,
        code: 'UNKNOWN_SYMBOL',
        error: `Unknown or untracked spot instrument: ${rawSymbol.slice(0, 48)}`,
      });
      return;
    }

    const expiries = lookupActiveExpiries(canonical);
    if (expiries.length === 0) {
      writeErrorJson(
        req,
        res,
        503,
        {
          ok: false,
          code: 'EXPIRIES_UNAVAILABLE',
          error: `Active option expiries for ${canonical} are not yet loaded.`,
          date: getIstDateKey(),
        },
        { 'Retry-After': RETRY_AFTER_SEC }
      );
      return;
    }

    const today = getIstDateKey();
    const etag = `W/"exp-${today}-${canonical}-${expiries.length}-${expiries[0]}"`;
    stats.expiriesServedCount += 1;

    sendCachedBuffer(req, res, {
      etag,
      rawBuf: Buffer.from(
        JSON.stringify({
          schema: 1,
          date: today,
          symbol: canonical,
          nearest: expiries[0],
          count: expiries.length,
          expiries,
        }),
        'utf8'
      ),
    });
  }
  /**
   * Serves GET/HEAD `/api/options/chain/:symbol` (or `?symbol=&expiry=&schema=1&analytics=1`)
   * with LRU + SWR singleflight caching, client-disconnect abort propagation,
   * and optional Schema-1 + GEX / OI Walls / Max Pain / PCR analytics.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {string} rawSymbol
   * @param {URL} url
   */
  async function handleOptionChain(req, res, rawSymbol, url) {
    const canonical = resolveInstrumentSymbol(rawSymbol);
    const meta = canonical ? getInstrument(canonical) : null;

    if (!canonical || !meta) {
      writeErrorJson(req, res, 404, {
        ok: false,
        code: 'UNKNOWN_SYMBOL',
        error: `Unknown or untracked spot instrument: ${rawSymbol.slice(0, 48)}`,
      });
      return;
    }

    if (!provider || typeof provider.fetchOptionChain !== 'function') {
      writeErrorJson(
        req,
        res,
        503,
        {
          ok: false,
          code: 'PROVIDER_UNAVAILABLE',
          error: 'Option chain provider is not available.',
        },
        { 'Retry-After': RETRY_AFTER_SEC }
      );
      return;
    }

    const rawExpiry = (url.searchParams.get('expiry') || '').trim();
    const today = getIstDateKey();

    if (rawExpiry && !isValidExpiryDate(rawExpiry)) {
      writeErrorJson(req, res, 400, {
        ok: false,
        code: 'INVALID_EXPIRY',
        error: 'Invalid expiry date format (expected YYYY-MM-DD).',
      });
      return;
    }
    if (rawExpiry && rawExpiry < today) {
      writeErrorJson(req, res, 400, {
        ok: false,
        code: 'EXPIRED_DATE',
        error: `Requested expiry ${rawExpiry} is earlier than today (${today} IST).`,
      });
      return;
    }

    if (!hasUpstoxToken()) {
      sendColdUnavailable(req, res, canonical, 'NO_UPSTOX_TOKEN');
      return;
    }

    const wantsSchema = isTruthyParam(url.searchParams.get('schema'));
    const wantsAnalytics = isTruthyParam(url.searchParams.get('analytics'));
    const forceRefresh = isTruthyParam(url.searchParams.get('refresh'));
    const rawIncludeRows = url.searchParams.get('includeRows');

    const cacheKey = rawExpiry
      ? `chain:${canonical}:${rawExpiry}`
      : `chain:${canonical}:nearest:${today}`;
    const ttlMs = resolveSessionTtlMs({
      openTtlMs: CHAIN_OPEN_TTL_MS,
      closedTtlMs: CHAIN_CLOSED_TTL_MS,
    });

    // Propagate premature client disconnects cleanly to ref-counted singleflight loads.
    const clientAbort = new AbortController();
    const onClientClose = () => {
      if (!res.writableEnded) {
        clientAbort.abort();
      }
    };

    if (typeof res.once === 'function') {
      res.once('close', onClientClose);
    }

    try {
      const cached = await optionChainCache.getOrLoad(
        cacheKey,
        async (signal) => {
          const result = await provider.fetchOptionChain(
            canonical,
            rawExpiry || undefined,
            signal
          );
          return {
            symbol: result.symbol || canonical,
            instrumentKey: result.instrumentKey || meta.instrumentKey,
            expiry: result.expiry,
            fetchedAt: Date.now(),
            rows: result.rows,
          };
        },
        {
          ttlMs,
          swrMs: CHAIN_SWR_MS,
          tags: ['option-chains', `sym:${canonical}`],
          forceRefresh,
          signal: clientAbort.signal,
          shouldCache: (val) =>
            isPlainObject(val) && Array.isArray(val.rows) && val.rows.length > 0,
        }
      );

      if (clientAbort.signal.aborted || res.writableEnded || res.destroyed) {
        return;
      }

      const quote = marketCache.getQuote(canonical);
      /** @type {Record<string, unknown> | null} */
      let encodedSeries = null;
      /** @type {Record<string, unknown> | null} */
      let analytics = null;
      /** @type {{ lot: number, source: string } | null} */
      let verifiedLot = null;

      if (wantsSchema || wantsAnalytics) {
        verifiedLot = resolveVerifiedLotSize(canonical, cached.expiry, cached.rows, flowEngine);
        if (verifiedLot) {
          encodedSeries = encodeOptionSeries(
            {
              symbol: canonical,
              kind: meta.isIndex ? 'index' : 'stock',
            },
            cached.expiry,
            verifiedLot.lot,
            cached.rows,
            quote,
            cached.fetchedAt
          );

          if (wantsAnalytics && encodedSeries) {
            let openAtm = /** @type {number | null} */ (null);
            if (flowEngine && typeof flowEngine.getAnalytics === 'function') {
              const prior = flowEngine.getAnalytics(canonical);
              if (
                isPlainObject(prior) &&
                prior.expiry === cached.expiry &&
                isPlainObject(prior.atmDrift) &&
                typeof prior.atmDrift.openAtm === 'number'
              ) {
                openAtm = prior.atmDrift.openAtm;
              }
            }

            analytics = computeSeriesAnalytics(
              cached.rows,
              /** @type {{ s: string, sp: number, atm: number, lot: number, e: string }} */ (encodedSeries),
              openAtm !== null ? { openAtm } : {}
            );
          }
        }
      }

      // Omit raw rows when compact Schema-1 succeeded unless explicitly requested.
      const includeRows =
        rawIncludeRows !== null
          ? !isFalsyParam(rawIncludeRows)
          : !(wantsSchema && encodedSeries !== null);

      const quoteTs = quote?.updatedAt ?? quote?.ts ?? quote?.at ?? 0;
      const etag =
        `W/"ch-${canonical}-${cached.expiry}-${cached.fetchedAt}-q${quoteTs}-` +
        `s${wantsSchema ? 1 : 0}-a${wantsAnalytics ? 1 : 0}-r${includeRows ? 1 : 0}"`;

      /** @type {Record<string, unknown>} */
      const payload = {
        schema: 1,
        date: today,
        at: cached.fetchedAt,
        symbol: cached.symbol,
        instrumentKey: cached.instrumentKey,
        expiry: cached.expiry,
        spotLtp: quote && typeof quote.ltp === 'number' ? quote.ltp : null,
        rowCount: cached.rows.length,
      };

      if (verifiedLot) {
        payload.lot = verifiedLot.lot;
        payload.lotSource = verifiedLot.source;
      } else if (wantsSchema || wantsAnalytics) {
        payload.lotSizeUnavailable = true;
      }

      if (wantsSchema) {
        payload.series = encodedSeries;
      }
      if (wantsAnalytics) {
        payload.analytics = analytics;
      }
      if (includeRows) {
        payload.rows = cached.rows;
      }

      stats.chainServedCount += 1;
      sendCachedBuffer(req, res, {
        etag,
        rawBuf: Buffer.from(JSON.stringify(payload), 'utf8'),
      });
    } catch (err) {
      if (clientAbort.signal.aborted || res.writableEnded || res.destroyed) {
        return;
      }

      stats.chainErrorsCount += 1;

      if (err instanceof HttpClientError) {
        const extraHeaders =
          err.status === 429 || err.status === 503
            ? { 'Retry-After': RETRY_AFTER_SEC }
            : {};
        writeErrorJson(
          req,
          res,
          err.status,
          {
            ok: false,
            code: err.code,
            error: err.message,
            symbol: canonical,
          },
          extraHeaders
        );
        return;
      }

      if (err instanceof CacheCapacityError) {
        writeErrorJson(
          req,
          res,
          err.status,
          {
            ok: false,
            code: err.code,
            error: err.message,
          },
          err.status === 503 ? { 'Retry-After': RETRY_AFTER_SEC } : {}
        );
        return;
      }

      console.warn(
        '[Route:OPTIONS_ATM] Option chain fetch failed:',
        err instanceof Error ? err.message : String(err)
      );
      writeErrorJson(
        req,
        res,
        503,
        {
          ok: false,
          code: 'OPTION_CHAIN_UNAVAILABLE',
          error: `Real option chain for ${canonical} is temporarily unavailable.`,
          symbol: canonical,
        },
        { 'Retry-After': RETRY_AFTER_SEC }
      );
    } finally {
      if (typeof res.removeListener === 'function') {
        res.removeListener('close', onClientClose);
      }
    }
  }

  /**
   * Primary dispatcher for GET/HEAD:
   *   - `/api/options/atm` & `/api/options/atm/:symbol`
   *   - `/api/options/expiries` & `/api/options/expiries/:symbol`
   *   - `/api/options/chain` & `/api/options/chain/:symbol`
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {URL} [parsedUrl]
   */
  async function handleOptionsAtm(req, res, parsedUrl) {
    stats.requestsTotal += 1;

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      writeErrorJson(
        req,
        res,
        405,
        { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Method not allowed' },
        { Allow: 'GET, HEAD' }
      );
      return;
    }

    if (checkShuttingDown()) {
      writeErrorJson(
        req,
        res,
        503,
        { ok: false, code: 'SERVER_SHUTTING_DOWN', error: 'Server is shutting down.' },
        { 'Retry-After': RETRY_AFTER_SEC }
      );
      return;
    }

    try {
      const url = resolveRequestUrl(req, parsedUrl);
      const pathInfo = parseOptionsRoutePath(url.pathname);

      if (pathInfo.route === 'unknown' || pathInfo.extraSegments) {
        writeErrorJson(req, res, 404, {
          ok: false,
          code: 'NOT_FOUND',
          error: 'Invalid options route path.',
        });
        return;
      }

      if (pathInfo.invalidEncoding) {
        writeErrorJson(req, res, 400, {
          ok: false,
          code: 'INVALID_SYMBOL',
          error: 'Malformed symbol encoding in URL path.',
        });
        return;
      }

      if (pathInfo.route === 'expiries') {
        const sym = pathInfo.hasSegment
          ? pathInfo.rawSymbol
          : (url.searchParams.get('symbol') || '').trim();
        if (!sym) {
          writeErrorJson(req, res, 400, {
            ok: false,
            code: 'SYMBOL_REQUIRED',
            error: 'Provide a tracked spot symbol in the path or ?symbol= parameter.',
          });
          return;
        }
        handleExpiries(req, res, sym);
        return;
      }

      if (pathInfo.route === 'chain') {
        const sym = pathInfo.hasSegment
          ? pathInfo.rawSymbol
          : (url.searchParams.get('symbol') || '').trim();
        if (!sym) {
          writeErrorJson(req, res, 400, {
            ok: false,
            code: 'SYMBOL_REQUIRED',
            error: 'Provide a tracked spot symbol in the path or ?symbol= parameter.',
          });
          return;
        }
        await handleOptionChain(req, res, sym, url);
        return;
      }

      // Route: /api/options/atm or /api/options/atm/:symbol
      if (pathInfo.hasSegment) {
        handleSingleAtm(req, res, pathInfo.rawSymbol, url);
        return;
      }

      const summary = marketCache.getSummary();
      const enrich = isTruthyParam(url.searchParams.get('enrich'));
      const rawSymbols = url.searchParams.get('symbols');
      const rawCategory = url.searchParams.get('category');

      if (rawSymbols !== null) {
        const parsed = parseSymbolsParam(rawSymbols, MAX_SYMBOLS_PARAM);
        if (parsed.resolved.length === 0) {
          writeErrorJson(req, res, 400, {
            ok: false,
            code: 'NO_VALID_SYMBOLS',
            error: 'No valid tracked spot symbols provided in ?symbols= parameter.',
            unknown: parsed.unknown,
          });
          return;
        }

        handleFilteredAtm(req, res, summary, {
          targetSymbols: parsed.resolved,
          unknownSymbols: parsed.unknown,
          truncated: parsed.truncated,
          category: null,
          enrich,
        });
        return;
      }

      if (rawCategory !== null && rawCategory.trim() !== '') {
        const cat = resolveCategoryUniverse(rawCategory);
        if (!cat) {
          writeErrorJson(req, res, 400, {
            ok: false,
            code: 'INVALID_CATEGORY',
            error: `Invalid category "${rawCategory.slice(0, 32)}". Allowed: ${ALLOWED_CATEGORIES.join(', ')}.`,
            allowed: ALLOWED_CATEGORIES,
          });
          return;
        }

        handleFilteredAtm(req, res, summary, {
          targetSymbols: cat.items.map((item) => item.symbol),
          unknownSymbols: [],
          truncated: false,
          category: cat.canonical,
          enrich,
        });
        return;
      }

      if (summary.atmPremiumsCount === 0) {
        sendColdUnavailable(req, res);
        return;
      }

      const cached = getFullUniverseBuffer(summary, enrich);
      stats.fullServedCount += 1;

      sendCachedBuffer(req, res, {
        etag: cached.etag,
        rawBuf: cached.rawBuf,
        getGzipBuf: () => {
          if (!cached.gzipBuf) {
            cached.gzipBuf = gzipSync(cached.rawBuf, { level: 4 });
          }
          return cached.gzipBuf;
        },
      });
    } catch (err) {
      console.warn(
        '[Route:OPTIONS_ATM] Unexpected handler failure:',
        err instanceof Error ? err.message : String(err)
      );
      writeErrorJson(req, res, 500, {
        ok: false,
        code: 'OPTIONS_INTERNAL_ERROR',
        error: 'Unable to serve option data at this moment.',
      });
    }
  }

  /**
   * Returns factual option-route throughput, compression & chain cache telemetry.
   */
  function getRouteStats() {
    return {
      ...stats,
      warmInFlight: warmInFlight !== null,
      cacheBufferSlotsActive:
        (fullBufferCache.raw ? 1 : 0) + (fullBufferCache.enriched ? 1 : 0),
      optionChainCache: optionChainCache.getStats(),
    };
  }

  /**
   * Clears cached wire buffers and the scoped option-chain LRU cache on shutdown.
   */
  function destroy() {
    fullBufferCache.raw = null;
    fullBufferCache.enriched = null;
    optionChainCache.clear();
  }

  return {
    handleOptionsAtm,
    getRouteStats,
    destroy,
  };
}
