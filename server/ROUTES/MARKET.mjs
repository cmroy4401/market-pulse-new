// server/ROUTES/MARKET.mjs
/**
 * ============================================================================
 * FILE: server/ROUTES/MARKET.mjs — STEP 00 (FILE 14/18)
 * /api/market SCHEMA-1 SNAPSHOT, ANALYTICS, LADDERS & MINUTES ROUTE HANDLER
 * ============================================================================
 *
 * Single Responsibility:
 *   Serve validated Schema-1 option-chain snapshots and granular market slices
 *   built by ENGINE/FLOW_ENGINE.mjs with minimal CPU and bandwidth overhead:
 *     - GET/HEAD /api/market (full snapshot with bounded 4-slot LRU UTF-8 +
 *       lazy gzip Buffer cache, RFC 9110 weak ETag 304, ?compact=1 dropping
 *       idle `z` tuples without mutating cache, optional ?strikes=N ATM-
 *       centered unique-strike window [1..30 each side] preserving complete
 *       CE+PE row pairs, ?analytics=0/?minutes=0/?ladders=0 toggles, ?symbols=
 *       & ?category= slicing with SHA-1 ETag fingerprints, and 30s cooldown-
 *       guarded ?refresh=1).
 *     - GET/HEAD /api/market/analytics[/:symbol] (Dealer GEX, Zero-Gamma Flip,
 *       OI Walls, Max Pain, PCR, ATM Drift & Straddle %).
 *     - GET/HEAD /api/market/ladders[/:symbol] (active expiry ladders).
 *     - GET/HEAD /api/market/minutes (intraday IST minute buckets).
 *     - GET/HEAD /api/market/:symbol (O(1) single-underlying slice via a
 *       revision-keyed series Map index, with early symbol validation before
 *       triggering cold sweeps).
 *     - Strict validateSchema1Snapshot() gate and honest 503/429 errors on
 *       missing/expired token, open circuit breaker, or cold/invalid snapshot.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (getIstDateKey, hasUpstoxToken)
 *              server/INSTRUMENTS_DATA.mjs (TRACKED_INDICES,
 *                TRACKED_SECTOR_INDICES, TRACKED_STOCKS, getInstrument,
 *                resolveInstrumentSymbol)
 *              server/UTILS/HTTP_CLIENT.mjs (HttpClientError)
 *              server/ENGINE/MARKET_FILE.mjs (validateSchema1Snapshot)
 *              server/ROUTES/QUOTES.mjs (ALLOWED_CATEGORIES, MAX_SYMBOLS_PARAM,
 *                acceptsGzip, isEtagFresh, parseSymbolsParam)
 *              Injected runtime instances (flowEngine, isShuttingDown)
 *   - Exports: DEFAULT_REFRESH_COOLDOWN_MS, MAX_BUFFER_SLOTS,
 *              MAX_STRIKES_WINDOW, parseMarketRoutePath, projectSeriesEntry,
 *              createMarketRoute
 *   - State:   Bounded 4-slot LRU serialized Buffer Map (rawBuf + lazy gzipBuf),
 *              1-slot snapshot-keyed O(1) series Map index, 30s force-refresh
 *              cooldown timestamp, and factual route telemetry counters.
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs, server/INSTRUMENTS_DATA.mjs,
 *              server/UTILS/HTTP_CLIENT.mjs, server/ENGINE/MARKET_FILE.mjs,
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
  TRACKED_INDICES,
  TRACKED_SECTOR_INDICES,
  TRACKED_STOCKS,
  getInstrument,
  resolveInstrumentSymbol,
} from '../INSTRUMENTS_DATA.mjs';
import { HttpClientError } from '../UTILS/HTTP_CLIENT.mjs';
import { validateSchema1Snapshot } from '../ENGINE/MARKET_FILE.mjs';
import {
  ALLOWED_CATEGORIES,
  MAX_SYMBOLS_PARAM,
  acceptsGzip,
  isEtagFresh,
  parseSymbolsParam,
} from './QUOTES.mjs';

export const DEFAULT_REFRESH_COOLDOWN_MS = 30_000;
export const MAX_BUFFER_SLOTS = 4;
export const MAX_STRIKES_WINDOW = 30;

const MARKET_PREFIX = '/api/market';
const GZIP_MIN_BYTES = 1_024;
const RETRY_AFTER_SEC = '5';
const STATIC_SUBROUTES = new Set(['analytics', 'ladders', 'minutes']);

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
 * @typedef {Object} BufferCacheEntry
 * @property {string} etag
 * @property {Buffer} rawBuf
 * @property {Buffer | null} gzipBuf
 */

/**
 * @typedef {'root' | 'analytics' | 'ladders' | 'minutes' | 'symbol' | 'unknown'} MarketRouteKind
 */

/**
 * @typedef {Object} ParsedMarketPath
 * @property {MarketRouteKind} route
 * @property {boolean} hasSegment
 * @property {string} rawSymbol
 * @property {boolean} invalidEncoding
 * @property {boolean} extraSegments
 */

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
 * Parses optional `?strikes=N` ATM-centered window (integer 1..MAX_STRIKES_WINDOW).
 *
 * @param {string | null} rawStrikes
 * @returns {{ ok: true, value: number | null } | { ok: false, error: string }}
 */
function parseStrikesParam(rawStrikes) {
  if (rawStrikes === null || rawStrikes.trim() === '') {
    return { ok: true, value: null };
  }
  const trimmed = rawStrikes.trim();
  if (!/^\d+$/.test(trimmed)) {
    return {
      ok: false,
      error: `Invalid "strikes" parameter (expected integer 1..${MAX_STRIKES_WINDOW}).`,
    };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_STRIKES_WINDOW) {
    return {
      ok: false,
      error: `Invalid "strikes" parameter (expected integer 1..${MAX_STRIKES_WINDOW}).`,
    };
  }
  return { ok: true, value: parsed };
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
    return new URL(req.url || MARKET_PREFIX, 'http://localhost');
  } catch {
    return new URL(MARKET_PREFIX, 'http://localhost');
  }
}

/**
 * Safely decodes one URL path segment, flagging malformed percent-encoding.
 *
 * @param {string} rawSegment
 * @returns {{ value: string, invalid: boolean }}
 */
function decodePathSegment(rawSegment) {
  try {
    const decoded = decodeURIComponent(rawSegment).trim();
    return { value: decoded, invalid: decoded.length === 0 };
  } catch {
    return { value: '', invalid: true };
  }
}

/**
 * Parses `/api/market` paths, resolving static sub-routes (`analytics`,
 * `ladders`, `minutes`) strictly before treating the segment as `:symbol`.
 *
 * @param {string} pathname
 * @returns {ParsedMarketPath}
 */
export function parseMarketRoutePath(pathname) {
  if (typeof pathname !== 'string' || !pathname) {
    return {
      route: 'unknown',
      hasSegment: false,
      rawSymbol: '',
      invalidEncoding: false,
      extraSegments: false,
    };
  }

  const clean = pathname.replace(/\/+$/, '');
  if (clean === MARKET_PREFIX) {
    return {
      route: 'root',
      hasSegment: false,
      rawSymbol: '',
      invalidEncoding: false,
      extraSegments: false,
    };
  }

  if (!clean.startsWith(`${MARKET_PREFIX}/`)) {
    return {
      route: 'unknown',
      hasSegment: false,
      rawSymbol: '',
      invalidEncoding: false,
      extraSegments: false,
    };
  }

  const tail = clean.slice(MARKET_PREFIX.length + 1);
  const parts = tail.split('/');
  const firstRaw = parts[0] || '';
  const firstDecoded = decodePathSegment(firstRaw);

  if (firstDecoded.invalid) {
    return {
      route: STATIC_SUBROUTES.has(firstRaw.toLowerCase())
        ? /** @type {MarketRouteKind} */ (firstRaw.toLowerCase())
        : 'symbol',
      hasSegment: true,
      rawSymbol: '',
      invalidEncoding: true,
      extraSegments: parts.length > 2,
    };
  }

  const firstLower = firstDecoded.value.toLowerCase();

  // Match static sub-routes strictly before dynamic `:symbol`.
  if (STATIC_SUBROUTES.has(firstLower)) {
    const routeKind = /** @type {'analytics' | 'ladders' | 'minutes'} */ (firstLower);

    if (parts.length === 1) {
      return {
        route: routeKind,
        hasSegment: false,
        rawSymbol: '',
        invalidEncoding: false,
        extraSegments: false,
      };
    }

    if (routeKind === 'minutes' || parts.length > 2) {
      return {
        route: routeKind,
        hasSegment: true,
        rawSymbol: '',
        invalidEncoding: false,
        extraSegments: true,
      };
    }

    const symDecoded = decodePathSegment(parts[1] || '');
    return {
      route: routeKind,
      hasSegment: true,
      rawSymbol: symDecoded.value,
      invalidEncoding: symDecoded.invalid,
      extraSegments: false,
    };
  }

  if (parts.length > 1) {
    return {
      route: 'symbol',
      hasSegment: true,
      rawSymbol: '',
      invalidEncoding: false,
      extraSegments: true,
    };
  }

  return {
    route: 'symbol',
    hasSegment: true,
    rawSymbol: firstDecoded.value,
    invalidEncoding: false,
    extraSegments: false,
  };
}

/**
 * Extracts numeric strike from a Schema-1 tuple (`[strike, ...]`) or record.
 *
 * @param {unknown} row
 * @returns {number | null}
 */
function extractRowStrike(row) {
  if (Array.isArray(row) && row.length > 0) {
    const n = Number(row[0]);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  if (isPlainObject(row)) {
    const raw = row.k ?? row.strike ?? row.strike_price;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

/**
 * Slices a Schema-1 strike tuple array cleanly by UNIQUE strike prices
 * (`+/- strikesWindow` around the nearest ATM strike) so every kept strike
 * retains both its CE (0) and PE (1) rows intact without splitting pairs.
 *
 * @param {readonly unknown[]} rows
 * @param {number} atm
 * @param {number} strikesWindow
 * @returns {unknown[]}
 */
function sliceAroundAtm(rows, atm, strikesWindow) {
  /** @type {Set<number>} */
  const strikeSet = new Set();
  for (const row of rows) {
    const strike = extractRowStrike(row);
    if (strike !== null) {
      strikeSet.add(strike);
    }
  }

  if (strikeSet.size === 0 || strikeSet.size <= strikesWindow * 2 + 1) {
    return [...rows];
  }

  const uniqueStrikes = [...strikeSet].sort((a, b) => a - b);

  let bestIdx = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < uniqueStrikes.length; i += 1) {
    const dist = Math.abs(uniqueStrikes[i] - atm);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }

  const start = Math.max(0, bestIdx - strikesWindow);
  const end = Math.min(uniqueStrikes.length, bestIdx + strikesWindow + 1);
  const allowed = new Set(uniqueStrikes.slice(start, end));

  return rows.filter((row) => {
    const strike = extractRowStrike(row);
    return strike !== null && allowed.has(strike);
  });
}

/**
 * Projects one Schema-1 option series entry without mutating the cached object.
 * - `compact`: drops idle `z` strike tuples while keeping active `r` intact.
 * - `strikesWindow`: optionally trims `r` to `+/- N` unique strikes around `atm`.
 *
 * @param {unknown} entry
 * @param {boolean} compact
 * @param {number | null} [strikesWindow]
 * @returns {Record<string, unknown> | null}
 */
export function projectSeriesEntry(entry, compact, strikesWindow = null) {
  if (!isPlainObject(entry)) {
    return null;
  }

  const hasWindow =
    typeof strikesWindow === 'number' &&
    Number.isInteger(strikesWindow) &&
    strikesWindow > 0;

  if (!compact && !hasWindow) {
    return entry;
  }

  /** @type {Record<string, unknown>} */
  const out = { ...entry };
  if (compact) {
    out.z = [];
  }

  if (hasWindow && Array.isArray(entry.r) && entry.r.length > 0) {
    const atm = Number(entry.atm);
    if (Number.isFinite(atm) && atm > 0) {
      out.r = sliceAroundAtm(entry.r, atm, strikesWindow);
    }
  }

  return out;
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
 * Builds a collision-resistant SHA-1 ETag fragment for any filtered symbol set.
 * Sorting canonical symbols guarantees identical ETags regardless of query order.
 *
 * @param {readonly string[]} symbols
 * @param {string | null} category
 * @returns {string}
 */
function buildFilterTag(symbols, category) {
  if (category) {
    return `cat-${category}`;
  }
  const canonicalKey = [...symbols].sort((a, b) => a.localeCompare(b)).join(',');
  const hash = createHash('sha1').update(canonicalKey).digest('hex').slice(0, 12);
  return `sym-${symbols.length}-${hash}`;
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
 * Creates the `/api/market` route dispatcher wired to ENGINE/FLOW_ENGINE.mjs.
 *
 * @param {{
 *   flowEngine: {
 *     getMarket: (opts?: { force?: boolean }) => Promise<Record<string, unknown>>,
 *     getStatus?: () => Record<string, unknown>
 *   },
 *   isShuttingDown?: () => boolean,
 *   refreshCooldownMs?: number
 * }} deps
 */
export function createMarketRoute(deps) {
  if (!deps || !deps.flowEngine || typeof deps.flowEngine.getMarket !== 'function') {
    throw new Error('[Route:MARKET] A valid flowEngine instance is required.');
  }

  const { flowEngine, isShuttingDown } = deps;
  const cooldownMs = Math.max(
    1_000,
    Number.isFinite(deps.refreshCooldownMs)
      ? Math.floor(deps.refreshCooldownMs)
      : DEFAULT_REFRESH_COOLDOWN_MS
  );

  /**
   * Bounded 4-slot LRU serialized Buffer cache keyed by snapshot timestamp &
   * response variant flags so concurrent clients share RAM buffers cleanly.
   *
   * @type {Map<string, BufferCacheEntry>}
   */
  const fullBufferCache = new Map();

  // 1-slot O(1) symbol -> Schema-1 series index aligned to one atomic snapshot.
  let seriesIndexCache = {
    key: '',
    /** @type {Map<string, Record<string, unknown>>} */
    bySymbol: new Map(),
  };

  let lastForceRefreshAt = 0;

  const stats = {
    requestsTotal: 0,
    fullServedCount: 0,
    filteredServedCount: 0,
    singleServedCount: 0,
    analyticsServedCount: 0,
    laddersServedCount: 0,
    minutesServedCount: 0,
    notModified304Count: 0,
    gzipServedCount: 0,
    cold503Count: 0,
    forceRefreshCount: 0,
    forceRefreshThrottledCount: 0,
  };

  /**
   * Safely checks whether the server is currently draining for shutdown.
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
   * Safely reads Flow Engine status telemetry without throwing.
   *
   * @returns {Record<string, unknown> | null}
   */
  function readFlowStatus() {
    if (typeof flowEngine.getStatus !== 'function') {
      return null;
    }
    try {
      const s = flowEngine.getStatus();
      return isPlainObject(s) ? s : null;
    } catch {
      return null;
    }
  }

  /**
   * Reads or promotes one entry from the bounded 4-slot LRU buffer cache.
   *
   * @param {string} key
   * @returns {BufferCacheEntry | null}
   */
  function getBufferedEntry(key) {
    const existing = fullBufferCache.get(key);
    if (!existing) {
      return null;
    }
    fullBufferCache.delete(key);
    fullBufferCache.set(key, existing);
    return existing;
  }

  /**
   * Stores one serialized Buffer entry, evicting the oldest slot past 4 entries.
   *
   * @param {string} key
   * @param {BufferCacheEntry} entry
   */
  function setBufferedEntry(key, entry) {
    if (fullBufferCache.has(key)) {
      fullBufferCache.delete(key);
    } else if (fullBufferCache.size >= MAX_BUFFER_SLOTS) {
      const oldestKey = fullBufferCache.keys().next().value;
      if (oldestKey !== undefined) {
        fullBufferCache.delete(oldestKey);
      }
    }
    fullBufferCache.set(key, entry);
  }

  /**
   * Returns a cached O(1) symbol -> series Map for an atomic snapshot revision.
   *
   * @param {Record<string, unknown>} snapshot
   * @returns {Map<string, Record<string, unknown>>}
   */
  function getSeriesIndex(snapshot) {
    const snapKey = `${String(snapshot.date)}:t${String(snapshot.t)}`;
    if (seriesIndexCache.key === snapKey) {
      return seriesIndexCache.bySymbol;
    }

    /** @type {Map<string, Record<string, unknown>>} */
    const map = new Map();
    const list = Array.isArray(snapshot.series) ? snapshot.series : [];
    for (const item of list) {
      if (isPlainObject(item) && typeof item.s === 'string' && item.s.trim()) {
        map.set(item.s.trim().toUpperCase(), item);
      }
    }

    seriesIndexCache = { key: snapKey, bySymbol: map };
    return map;
  }

  /**
   * Translates Flow Engine / upstream failures into honest 503/429 responses
   * without leaking stack traces or fabricating fallback option data.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {unknown} err
   */
  function sendFlowError(req, res, err) {
    stats.cold503Count += 1;

    const flowStatus = readFlowStatus();
    const circuitState = String(flowStatus?.circuitState || 'CLOSED');

    let statusCode = 503;
    let code = 'MARKET_UNAVAILABLE';
    let message = 'Market option-chain snapshot is temporarily unavailable.';

    if (err instanceof HttpClientError) {
      if (err.code === 'NO_TOKEN' || !hasUpstoxToken()) {
        code = 'NO_UPSTOX_TOKEN';
        message = 'Upstox access token is not configured on the server.';
      } else if (err.isAuthError || err.status === 401 || err.status === 403) {
        code = 'TOKEN_EXPIRED';
        message = 'Upstox access token has expired and must be refreshed.';
      } else if (err.status === 429) {
        statusCode = 429;
        code = 'UPSTOX_RATE_LIMITED';
        message = 'Upstream market data rate limit reached; retry shortly.';
      } else if (circuitState === 'OPEN' || err.code === 'CIRCUIT_OPEN') {
        code = 'UPSTOX_CIRCUIT_OPEN';
        message = 'Upstream option-chain circuit breaker is open; retry shortly.';
      }
    } else if (circuitState === 'OPEN') {
      code = 'UPSTOX_CIRCUIT_OPEN';
      message = 'Upstream option-chain circuit breaker is open; retry shortly.';
    } else if (!hasUpstoxToken()) {
      code = 'NO_UPSTOX_TOKEN';
      message = 'Upstox access token is not configured on the server.';
    }

    writeErrorJson(
      req,
      res,
      statusCode,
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
   * Sends a pre-encoded UTF-8 Buffer with RFC 9110 weak ETag 304 checks and
   * adaptive gzip compression (reusing cached gzip Buffers when provided).
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {{
   *   etag: string,
   *   rawBuf: Buffer,
   *   getGzipBuf?: () => Buffer,
   *   extraHeaders?: Record<string, string>
   * }} payload
   */
  function sendCachedBuffer(req, res, payload) {
    if (res.writableEnded || res.destroyed) {
      return;
    }

    const extra = payload.extraHeaders || {};

    if (isEtagFresh(req.headers['if-none-match'], payload.etag)) {
      stats.notModified304Count += 1;
      res.writeHead(304, {
        ...LIVE_REVALIDATE_HEADERS,
        ETag: payload.etag,
        Vary: 'Origin, Accept-Encoding',
        ...extra,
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
      ...extra,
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
   * Loads and validates the current Schema-1 snapshot while enforcing the 30s
   * cooldown guard on explicit `?refresh=1` sweeps.
   *
   * @param {URL} url
   * @returns {Promise<{
   *   snapshot: Record<string, unknown> | null,
   *   extraHeaders: Record<string, string>,
   *   errorKind: 'none' | 'invalid'
   * }>}
   */
  async function loadValidatedSnapshot(url) {
    const wantsForce = isTruthyParam(url.searchParams.get('refresh'));
    let shouldForce = false;
    /** @type {Record<string, string>} */
    const extraHeaders = {};

    if (wantsForce) {
      const now = Date.now();
      if (now - lastForceRefreshAt >= cooldownMs) {
        lastForceRefreshAt = now;
        shouldForce = true;
        stats.forceRefreshCount += 1;
      } else {
        stats.forceRefreshThrottledCount += 1;
        extraHeaders['X-Refresh-Throttled'] = '1';
      }
    }

    const snapshot = await flowEngine.getMarket({ force: shouldForce });
    if (!validateSchema1Snapshot(snapshot)) {
      return {
        snapshot: null,
        extraHeaders,
        errorKind: 'invalid',
      };
    }

    return {
      snapshot,
      extraHeaders,
      errorKind: 'none',
    };
  }

  /**
   * Resolves `?symbols=` or `?category=` filtering for root or sub-routes.
   *
   * @param {URL} url
   * @returns {{
   *   active: boolean,
   *   errorStatus?: number,
   *   errorCode?: string,
   *   errorMessage?: string,
   *   errorExtra?: Record<string, unknown>,
   *   targetSymbols: string[],
   *   unknownSymbols: string[],
   *   truncated: boolean,
   *   category: string | null
   * }}
   */
  function parseUniverseFilter(url) {
    const rawSymbols = url.searchParams.get('symbols');
    const rawCategory = url.searchParams.get('category');

    if (rawSymbols !== null) {
      const parsed = parseSymbolsParam(rawSymbols, MAX_SYMBOLS_PARAM);
      if (parsed.resolved.length === 0) {
        return {
          active: true,
          errorStatus: 400,
          errorCode: 'NO_VALID_SYMBOLS',
          errorMessage: 'No valid tracked spot symbols provided in ?symbols= parameter.',
          errorExtra: { unknown: parsed.unknown },
          targetSymbols: [],
          unknownSymbols: parsed.unknown,
          truncated: false,
          category: null,
        };
      }
      return {
        active: true,
        targetSymbols: parsed.resolved,
        unknownSymbols: parsed.unknown,
        truncated: parsed.truncated,
        category: null,
      };
    }

    if (rawCategory !== null && rawCategory.trim() !== '') {
      const cat = resolveCategoryUniverse(rawCategory);
      if (!cat) {
        return {
          active: true,
          errorStatus: 400,
          errorCode: 'INVALID_CATEGORY',
          errorMessage: `Invalid category "${rawCategory.slice(0, 32)}". Allowed: ${ALLOWED_CATEGORIES.join(', ')}.`,
          errorExtra: { allowed: ALLOWED_CATEGORIES },
          targetSymbols: [],
          unknownSymbols: [],
          truncated: false,
          category: null,
        };
      }
      return {
        active: true,
        targetSymbols: cat.items.map((item) => item.symbol),
        unknownSymbols: [],
        truncated: false,
        category: cat.canonical,
      };
    }

    return {
      active: false,
      targetSymbols: [],
      unknownSymbols: [],
      truncated: false,
      category: null,
    };
  }

  /**
   * Serves `/api/market/analytics` and `/api/market/analytics/:symbol`.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {Record<string, unknown>} snapshot
   * @param {string | null} canonicalSymbol
   * @param {ReturnType<typeof parseUniverseFilter> | null} preFilter
   * @param {Record<string, string>} extraHeaders
   */
  function handleAnalytics(req, res, snapshot, canonicalSymbol, preFilter, extraHeaders) {
    const analyticsMap = isPlainObject(snapshot.analytics)
      ? /** @type {Record<string, unknown>} */ (snapshot.analytics)
      : {};
    const dateStr = String(snapshot.date);
    const snapTime = Number(snapshot.t);

    if (canonicalSymbol !== null) {
      const item = Object.hasOwn(analyticsMap, canonicalSymbol)
        ? analyticsMap[canonicalSymbol]
        : null;
      if (!item) {
        writeErrorJson(
          req,
          res,
          404,
          {
            ok: false,
            code: 'ANALYTICS_NOT_FOUND',
            error: `Analytics for ${canonicalSymbol} are not available in the current snapshot.`,
            symbol: canonicalSymbol,
            date: dateStr,
          },
          extraHeaders
        );
        return;
      }

      const etag = `W/"mkt-an-${dateStr}-t${snapTime}-${canonicalSymbol}"`;
      stats.analyticsServedCount += 1;
      sendCachedBuffer(req, res, {
        etag,
        rawBuf: Buffer.from(
          JSON.stringify({
            schema: 1,
            t: snapTime,
            date: dateStr,
            symbol: canonicalSymbol,
            analytics: item,
          }),
          'utf8'
        ),
        extraHeaders,
      });
      return;
    }

    const filter = preFilter || {
      active: false,
      targetSymbols: [],
      unknownSymbols: [],
      truncated: false,
      category: null,
    };

    if (!filter.active) {
      const etag = `W/"mkt-an-${dateStr}-t${snapTime}-all"`;
      stats.analyticsServedCount += 1;

      if (isEtagFresh(req.headers['if-none-match'], etag)) {
        stats.notModified304Count += 1;
        res.writeHead(304, {
          ...LIVE_REVALIDATE_HEADERS,
          ETag: etag,
          Vary: 'Origin, Accept-Encoding',
          ...extraHeaders,
        });
        res.end();
        return;
      }

      sendCachedBuffer(req, res, {
        etag,
        rawBuf: Buffer.from(
          JSON.stringify({
            schema: 1,
            t: snapTime,
            date: dateStr,
            status: snapshot.status ?? 'complete',
            count: Object.keys(analyticsMap).length,
            analytics: analyticsMap,
          }),
          'utf8'
        ),
        extraHeaders,
      });
      return;
    }

    const sortedTargets = [...filter.targetSymbols].sort((a, b) => a.localeCompare(b));
    /** @type {Record<string, unknown>} */
    const selected = {};
    /** @type {string[]} */
    const missing = [];

    for (const sym of sortedTargets) {
      if (Object.hasOwn(analyticsMap, sym)) {
        selected[sym] = analyticsMap[sym];
      } else {
        missing.push(sym);
      }
    }

    const filterTag = buildFilterTag(sortedTargets, filter.category);
    const etag = `W/"mkt-an-${dateStr}-t${snapTime}-${filterTag}"`;
    /** @type {Record<string, unknown>} */
    const payload = {
      schema: 1,
      t: snapTime,
      date: dateStr,
      count: Object.keys(selected).length,
      requestedCount: sortedTargets.length,
      analytics: selected,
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

    stats.analyticsServedCount += 1;
    sendCachedBuffer(req, res, {
      etag,
      rawBuf: Buffer.from(JSON.stringify(payload), 'utf8'),
      extraHeaders,
    });
  }

  /**
   * Serves `/api/market/ladders` and `/api/market/ladders/:symbol`.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {Record<string, unknown>} snapshot
   * @param {string | null} canonicalSymbol
   * @param {ReturnType<typeof parseUniverseFilter> | null} preFilter
   * @param {Record<string, string>} extraHeaders
   */
  function handleLadders(req, res, snapshot, canonicalSymbol, preFilter, extraHeaders) {
    const laddersMap = isPlainObject(snapshot.ladders)
      ? /** @type {Record<string, unknown>} */ (snapshot.ladders)
      : {};
    const dateStr = String(snapshot.date);
    const snapTime = Number(snapshot.t);

    if (canonicalSymbol !== null) {
      const rawList = Object.hasOwn(laddersMap, canonicalSymbol)
        ? laddersMap[canonicalSymbol]
        : null;
      if (!Array.isArray(rawList) || rawList.length === 0) {
        writeErrorJson(
          req,
          res,
          404,
          {
            ok: false,
            code: 'LADDERS_NOT_FOUND',
            error: `Active expiry ladder for ${canonicalSymbol} is not available in the current snapshot.`,
            symbol: canonicalSymbol,
            date: dateStr,
          },
          extraHeaders
        );
        return;
      }

      const etag = `W/"mkt-ld-${dateStr}-t${snapTime}-${canonicalSymbol}"`;
      stats.laddersServedCount += 1;
      sendCachedBuffer(req, res, {
        etag,
        rawBuf: Buffer.from(
          JSON.stringify({
            schema: 1,
            t: snapTime,
            date: dateStr,
            symbol: canonicalSymbol,
            nearest: rawList[0],
            count: rawList.length,
            expiries: rawList,
          }),
          'utf8'
        ),
        extraHeaders,
      });
      return;
    }

    const filter = preFilter || {
      active: false,
      targetSymbols: [],
      unknownSymbols: [],
      truncated: false,
      category: null,
    };

    if (!filter.active) {
      const etag = `W/"mkt-ld-${dateStr}-t${snapTime}-all"`;
      stats.laddersServedCount += 1;
      sendCachedBuffer(req, res, {
        etag,
        rawBuf: Buffer.from(
          JSON.stringify({
            schema: 1,
            t: snapTime,
            date: dateStr,
            count: Object.keys(laddersMap).length,
            ladders: laddersMap,
          }),
          'utf8'
        ),
        extraHeaders,
      });
      return;
    }

    const sortedTargets = [...filter.targetSymbols].sort((a, b) => a.localeCompare(b));
    /** @type {Record<string, unknown>} */
    const selected = {};
    /** @type {string[]} */
    const missing = [];

    for (const sym of sortedTargets) {
      if (Object.hasOwn(laddersMap, sym)) {
        selected[sym] = laddersMap[sym];
      } else {
        missing.push(sym);
      }
    }

    const filterTag = buildFilterTag(sortedTargets, filter.category);
    const etag = `W/"mkt-ld-${dateStr}-t${snapTime}-${filterTag}"`;
    /** @type {Record<string, unknown>} */
    const payload = {
      schema: 1,
      t: snapTime,
      date: dateStr,
      count: Object.keys(selected).length,
      requestedCount: sortedTargets.length,
      ladders: selected,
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

    stats.laddersServedCount += 1;
    sendCachedBuffer(req, res, {
      etag,
      rawBuf: Buffer.from(JSON.stringify(payload), 'utf8'),
      extraHeaders,
    });
  }

  /**
   * Serves `/api/market/minutes` intraday IST minute buckets.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {Record<string, unknown>} snapshot
   * @param {Record<string, string>} extraHeaders
   */
  function handleMinutes(req, res, snapshot, extraHeaders) {
    const minutes = Array.isArray(snapshot.minutes) ? snapshot.minutes : [];
    const dateStr = String(snapshot.date);
    const snapTime = Number(snapshot.t);
    const etag = `W/"mkt-mn-${dateStr}-t${snapTime}-${minutes.length}"`;

    stats.minutesServedCount += 1;
    sendCachedBuffer(req, res, {
      etag,
      rawBuf: Buffer.from(
        JSON.stringify({
          schema: 1,
          t: snapTime,
          date: dateStr,
          count: minutes.length,
          minutes,
        }),
        'utf8'
      ),
      extraHeaders,
    });
  }
  /**
   * Serves O(1) single-underlying `/api/market/:symbol` slice.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {Record<string, unknown>} snapshot
   * @param {string} canonical
   * @param {URL} url
   * @param {number | null} strikesWindow
   * @param {Record<string, string>} extraHeaders
   */
  function handleSingleSymbol(req, res, snapshot, canonical, url, strikesWindow, extraHeaders) {
    const index = getSeriesIndex(snapshot);
    const rawSeries = index.get(canonical) ?? null;
    if (!rawSeries) {
      writeErrorJson(
        req,
        res,
        404,
        {
          ok: false,
          code: 'SERIES_NOT_FOUND',
          error: `Option-chain series for ${canonical} is not available in the current snapshot.`,
          symbol: canonical,
          date: String(snapshot.date),
        },
        extraHeaders
      );
      return;
    }

    const compact = isTruthyParam(url.searchParams.get('compact'));
    const includeAnalytics = !isFalsyParam(url.searchParams.get('analytics'));
    const includeMinutes = isTruthyParam(url.searchParams.get('minutes'));
    const dateStr = String(snapshot.date);
    const snapTime = Number(snapshot.t);

    const etag =
      `W/"mkt-s-${dateStr}-t${snapTime}-${canonical}-` +
      `c${compact ? 1 : 0}-s${strikesWindow ?? 0}-` +
      `a${includeAnalytics ? 1 : 0}-m${includeMinutes ? 1 : 0}"`;

    if (isEtagFresh(req.headers['if-none-match'], etag)) {
      stats.notModified304Count += 1;
      res.writeHead(304, {
        ...LIVE_REVALIDATE_HEADERS,
        ETag: etag,
        Vary: 'Origin, Accept-Encoding',
        ...extraHeaders,
      });
      res.end();
      return;
    }

    const laddersMap = isPlainObject(snapshot.ladders)
      ? /** @type {Record<string, unknown>} */ (snapshot.ladders)
      : {};
    const analyticsMap = isPlainObject(snapshot.analytics)
      ? /** @type {Record<string, unknown>} */ (snapshot.analytics)
      : {};

    /** @type {Record<string, unknown>} */
    const payload = {
      schema: 1,
      t: snapTime,
      date: dateStr,
      symbol: canonical,
      compact,
      series: projectSeriesEntry(rawSeries, compact, strikesWindow),
      expiries: Object.hasOwn(laddersMap, canonical) ? laddersMap[canonical] : [],
    };

    if (strikesWindow !== null) {
      payload.strikes = strikesWindow;
    }
    if (includeAnalytics) {
      payload.analytics = Object.hasOwn(analyticsMap, canonical)
        ? analyticsMap[canonical]
        : null;
    }
    if (includeMinutes) {
      payload.minutes = Array.isArray(snapshot.minutes) ? snapshot.minutes : [];
    }

    stats.singleServedCount += 1;
    sendCachedBuffer(req, res, {
      etag,
      rawBuf: Buffer.from(JSON.stringify(payload), 'utf8'),
      extraHeaders,
    });
  }

  /**
   * Serves `?symbols=` or `?category=` sliced `/api/market` responses without
   * mutating the cached Flow Engine snapshot.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {Record<string, unknown>} snapshot
   * @param {{
   *   targetSymbols: string[],
   *   unknownSymbols: string[],
   *   truncated: boolean,
   *   category: string | null
   * }} filter
   * @param {{
   *   compact: boolean,
   *   strikesWindow: number | null,
   *   includeAnalytics: boolean,
   *   includeMinutes: boolean,
   *   includeLadders: boolean
   * }} opts
   * @param {Record<string, string>} extraHeaders
   */
  function handleFilteredMarket(req, res, snapshot, filter, opts, extraHeaders) {
    const dateStr = String(snapshot.date);
    const snapTime = Number(snapshot.t);
    const sortedTargets = [...filter.targetSymbols].sort((a, b) => a.localeCompare(b));
    const filterTag = buildFilterTag(sortedTargets, filter.category);
    const etag =
      `W/"mktf-${dateStr}-t${snapTime}-${filterTag}-` +
      `c${opts.compact ? 1 : 0}-s${opts.strikesWindow ?? 0}-` +
      `a${opts.includeAnalytics ? 1 : 0}-m${opts.includeMinutes ? 1 : 0}-` +
      `l${opts.includeLadders ? 1 : 0}"`;

    if (isEtagFresh(req.headers['if-none-match'], etag)) {
      stats.notModified304Count += 1;
      res.writeHead(304, {
        ...LIVE_REVALIDATE_HEADERS,
        ETag: etag,
        Vary: 'Origin, Accept-Encoding',
        ...extraHeaders,
      });
      res.end();
      return;
    }

    const index = getSeriesIndex(snapshot);
    const analyticsMap = isPlainObject(snapshot.analytics)
      ? /** @type {Record<string, unknown>} */ (snapshot.analytics)
      : {};
    const laddersMap = isPlainObject(snapshot.ladders)
      ? /** @type {Record<string, unknown>} */ (snapshot.ladders)
      : {};

    /** @type {Array<Record<string, unknown>>} */
    const selectedSeries = [];
    /** @type {Record<string, unknown>} */
    const selectedAnalytics = {};
    /** @type {Record<string, unknown>} */
    const selectedLadders = {};
    /** @type {string[]} */
    const missing = [];

    for (const sym of sortedTargets) {
      const seriesItem = index.get(sym);
      if (!seriesItem) {
        missing.push(sym);
        continue;
      }

      const projected = projectSeriesEntry(seriesItem, opts.compact, opts.strikesWindow);
      if (projected) {
        selectedSeries.push(projected);
      }

      if (opts.includeAnalytics && Object.hasOwn(analyticsMap, sym)) {
        selectedAnalytics[sym] = analyticsMap[sym];
      }
      if (opts.includeLadders && Object.hasOwn(laddersMap, sym)) {
        selectedLadders[sym] = laddersMap[sym];
      }
    }

    selectedSeries.sort((a, b) => String(a.s).localeCompare(String(b.s)));

    /** @type {Record<string, unknown>} */
    const payload = {
      schema: 1,
      t: snapTime,
      date: dateStr,
      compact: opts.compact,
      status: missing.length > 0 ? 'partial' : (snapshot.status ?? 'complete'),
      missingCount: missing.length,
      requestedCount: sortedTargets.length,
      series: selectedSeries,
    };

    if (opts.strikesWindow !== null) {
      payload.strikes = opts.strikesWindow;
    }
    if (filter.category) {
      payload.category = filter.category;
    }
    if (opts.includeAnalytics) {
      payload.analytics = selectedAnalytics;
    }
    if (opts.includeMinutes) {
      payload.minutes = Array.isArray(snapshot.minutes) ? snapshot.minutes : [];
    }
    if (opts.includeLadders) {
      payload.ladders = selectedLadders;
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
      extraHeaders,
    });
  }

  /**
   * Serves full Schema-1 `/api/market` using the bounded 4-slot LRU UTF-8 &
   * lazy gzip Buffer cache. Checks weak ETag before serializing.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {Record<string, unknown>} snapshot
   * @param {{
   *   compact: boolean,
   *   strikesWindow: number | null,
   *   includeAnalytics: boolean,
   *   includeMinutes: boolean,
   *   includeLadders: boolean
   * }} opts
   * @param {Record<string, string>} extraHeaders
   */
  function handleFullMarket(req, res, snapshot, opts, extraHeaders) {
    const dateStr = String(snapshot.date);
    const snapTime = Number(snapshot.t);
    const variant =
      `c${opts.compact ? 1 : 0}-s${opts.strikesWindow ?? 0}-` +
      `a${opts.includeAnalytics ? 1 : 0}-m${opts.includeMinutes ? 1 : 0}-` +
      `l${opts.includeLadders ? 1 : 0}`;
    const cacheKey = `${dateStr}:t${snapTime}:${variant}`;
    const etag = `W/"mkt-${dateStr}-t${snapTime}-${variant}"`;

    stats.fullServedCount += 1;

    if (isEtagFresh(req.headers['if-none-match'], etag)) {
      stats.notModified304Count += 1;
      res.writeHead(304, {
        ...LIVE_REVALIDATE_HEADERS,
        ETag: etag,
        Vary: 'Origin, Accept-Encoding',
        ...extraHeaders,
      });
      res.end();
      return;
    }

    let entry = getBufferedEntry(cacheKey);
    if (!entry) {
      const rawSeries = Array.isArray(snapshot.series) ? snapshot.series : [];
      const needsProjection = opts.compact || opts.strikesWindow !== null;
      const seriesOut = needsProjection
        ? rawSeries
            .map((item) => projectSeriesEntry(item, opts.compact, opts.strikesWindow))
            .filter(Boolean)
        : rawSeries;

      /** @type {Record<string, unknown>} */
      const payload = {
        schema: 1,
        t: snapTime,
        date: dateStr,
        series: seriesOut,
        status: snapshot.status ?? 'complete',
        missingCount:
          typeof snapshot.missingCount === 'number' ? snapshot.missingCount : 0,
      };

      if (opts.compact) {
        payload.compact = true;
      }
      if (opts.strikesWindow !== null) {
        payload.strikes = opts.strikesWindow;
      }
      if (opts.includeAnalytics && isPlainObject(snapshot.analytics)) {
        payload.analytics = snapshot.analytics;
      }
      if (opts.includeMinutes) {
        payload.minutes = Array.isArray(snapshot.minutes) ? snapshot.minutes : [];
      }
      if (opts.includeLadders) {
        payload.ladders = isPlainObject(snapshot.ladders) ? snapshot.ladders : {};
      }

      entry = {
        etag,
        rawBuf: Buffer.from(JSON.stringify(payload), 'utf8'),
        gzipBuf: null,
      };
      setBufferedEntry(cacheKey, entry);
    }

    const activeEntry = entry;
    sendCachedBuffer(req, res, {
      etag: activeEntry.etag,
      rawBuf: activeEntry.rawBuf,
      extraHeaders,
      getGzipBuf: () => {
        if (!activeEntry.gzipBuf) {
          activeEntry.gzipBuf = gzipSync(activeEntry.rawBuf, { level: 4 });
        }
        return activeEntry.gzipBuf;
      },
    });
  }

  /**
   * Primary dispatcher for GET/HEAD `/api/market` and all sub-routes:
   *   - `/api/market`
   *   - `/api/market/analytics[/:symbol]`
   *   - `/api/market/ladders[/:symbol]`
   *   - `/api/market/minutes`
   *   - `/api/market/:symbol`
   *
   * Validates symbols, filters, and `?strikes=` strictly BEFORE loading
   * snapshots so invalid requests never trigger cold Upstox sweeps.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {URL} [parsedUrl]
   */
  async function handleMarket(req, res, parsedUrl) {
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

    const url = resolveRequestUrl(req, parsedUrl);
    const pathInfo = parseMarketRoutePath(url.pathname);

    if (pathInfo.route === 'unknown' || pathInfo.extraSegments) {
      writeErrorJson(req, res, 404, {
        ok: false,
        code: 'NOT_FOUND',
        error: 'Invalid market route path.',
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

    // 1. Validate path :symbol early across symbol, analytics/:symbol & ladders/:symbol.
    /** @type {string | null} */
    let canonicalSymbol = null;
    if (pathInfo.hasSegment) {
      const resolved = resolveInstrumentSymbol(pathInfo.rawSymbol);
      const meta = resolved ? getInstrument(resolved) : null;
      if (!resolved || !meta) {
        writeErrorJson(req, res, 404, {
          ok: false,
          code: 'UNKNOWN_SYMBOL',
          error: `Unknown or untracked spot instrument: ${pathInfo.rawSymbol.slice(0, 48)}`,
        });
        return;
      }
      canonicalSymbol = resolved;
    }

    // 2. Validate ?symbols= / ?category= early across root, analytics & ladders.
    /** @type {ReturnType<typeof parseUniverseFilter> | null} */
    let universeFilter = null;
    if (
      !pathInfo.hasSegment &&
      (pathInfo.route === 'root' ||
        pathInfo.route === 'analytics' ||
        pathInfo.route === 'ladders')
    ) {
      universeFilter = parseUniverseFilter(url);
      if (universeFilter.errorStatus) {
        writeErrorJson(req, res, universeFilter.errorStatus, {
          ok: false,
          code: universeFilter.errorCode,
          error: universeFilter.errorMessage,
          ...(universeFilter.errorExtra || {}),
        });
        return;
      }
    }

    // 3. Validate optional ?strikes=N window early for root & single-symbol routes.
    /** @type {number | null} */
    let strikesWindow = null;
    if (pathInfo.route === 'root' || pathInfo.route === 'symbol') {
      const strikesParsed = parseStrikesParam(url.searchParams.get('strikes'));
      if (!strikesParsed.ok) {
        writeErrorJson(req, res, 400, {
          ok: false,
          code: 'INVALID_STRIKES',
          error: strikesParsed.error,
        });
        return;
      }
      strikesWindow = strikesParsed.value;
    }

    try {
      const loaded = await loadValidatedSnapshot(url);
      if (loaded.errorKind === 'invalid' || !loaded.snapshot) {
        stats.cold503Count += 1;
        writeErrorJson(
          req,
          res,
          503,
          {
            ok: false,
            code: 'MARKET_INVALID_SNAPSHOT',
            error: 'Schema-1 market snapshot failed structural validation.',
            date: getIstDateKey(),
          },
          { 'Retry-After': RETRY_AFTER_SEC }
        );
        return;
      }

      const { snapshot, extraHeaders } = loaded;

      if (pathInfo.route === 'analytics') {
        handleAnalytics(req, res, snapshot, canonicalSymbol, universeFilter, extraHeaders);
        return;
      }

      if (pathInfo.route === 'ladders') {
        handleLadders(req, res, snapshot, canonicalSymbol, universeFilter, extraHeaders);
        return;
      }

      if (pathInfo.route === 'minutes') {
        handleMinutes(req, res, snapshot, extraHeaders);
        return;
      }

      if (pathInfo.route === 'symbol' && canonicalSymbol !== null) {
        handleSingleSymbol(
          req,
          res,
          snapshot,
          canonicalSymbol,
          url,
          strikesWindow,
          extraHeaders
        );
        return;
      }

      const opts = {
        compact: isTruthyParam(url.searchParams.get('compact')),
        strikesWindow,
        includeAnalytics: !isFalsyParam(url.searchParams.get('analytics')),
        includeMinutes: !isFalsyParam(url.searchParams.get('minutes')),
        includeLadders: !isFalsyParam(url.searchParams.get('ladders')),
      };

      if (universeFilter && universeFilter.active) {
        handleFilteredMarket(req, res, snapshot, universeFilter, opts, extraHeaders);
        return;
      }

      handleFullMarket(req, res, snapshot, opts, extraHeaders);
    } catch (err) {
      if (res.writableEnded || res.destroyed) {
        return;
      }
      sendFlowError(req, res, err);
    }
  }

  /**
   * Returns factual /api/market throughput, compression & refresh telemetry.
   */
  function getRouteStats() {
    return {
      ...stats,
      refreshCooldownMs: cooldownMs,
      maxBufferSlots: MAX_BUFFER_SLOTS,
      bufferSlotsActive: fullBufferCache.size,
    };
  }

  /**
   * Clears cached serialized buffers and symbol index cleanly on shutdown.
   */
  function destroy() {
    fullBufferCache.clear();
    seriesIndexCache = { key: '', bySymbol: new Map() };
  }

  return {
    handleMarket,
    getRouteStats,
    destroy,
  };
}
