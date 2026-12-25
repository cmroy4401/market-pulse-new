// server/ROUTES/QUOTES.mjs
/**
 * ============================================================================
 * FILE: server/ROUTES/QUOTES.mjs — STEP 00 (FILE 11/18)
 * HIGH-THROUGHPUT /api/quotes & /api/quotes/:symbol ROUTE HANDLER
 * ============================================================================
 *
 * Single Responsibility:
 *   Serve live same-day spot quotes and optional real ATM/ITM option premiums
 *   with near-zero serialization overhead:
 *     - Revision-keyed zero-copy full-universe UTF-8 & lazy gzip Buffer cache
 *       (built from MARKET_FILE dirty-cached JSON strings, zero re-stringify).
 *     - RFC 9110 weak ETag + If-None-Match 304 Not Modified support.
 *     - Adaptive gzip compression (Accept-Encoding with q=0 guard, >= 1 KB,
 *       Vary: Accept-Encoding for Cloudflare/Render CDN safety).
 *     - Bounded ?symbols= filtering (max 100, alias resolution, honest missing[]),
 *       ?category= slicing (core-index | sector-index | indices | stock), and
 *       O(1) single-instrument GET /api/quotes/:symbol.
 *     - Honest 503 + Retry-After: 3 on cold boot with cooldown-guarded
 *       background snapshot warm trigger (never fabricates empty/zero prices).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (CONFIG, getIstDateKey, hasUpstoxToken)
 *              server/INSTRUMENTS_DATA.mjs (ALL_INSTRUMENTS, TRACKED_INDICES,
 *                TRACKED_SECTOR_INDICES, TRACKED_STOCKS, getInstrument,
 *                resolveInstrumentSymbol)
 *              Injected runtime instances (marketCache, provider, isShuttingDown)
 *   - Exports: MAX_SYMBOLS_PARAM, ALLOWED_CATEGORIES, parseSymbolsParam,
 *              isEtagFresh, acceptsGzip, createQuotesRoute
 *   - State:   Per-route 2-slot revision buffer cache (quotes-only & with-ATM),
 *              background warm-up cooldown timestamp & singleflight guard,
 *              and factual route counters (requestsTotal, notModified304Count,
 *              gzipServedCount, cold503Count).
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs, server/INSTRUMENTS_DATA.mjs
 *   - Used by: server/INDEX.mjs
 * ============================================================================
 */

import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import {
  CONFIG,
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

export const MAX_SYMBOLS_PARAM = 100;

export const ALLOWED_CATEGORIES = Object.freeze([
  'core-index',
  'sector-index',
  'indices',
  'stock',
]);

const GZIP_MIN_BYTES = 1_024;
const COLD_WARM_COOLDOWN_MS = 15_000;
const RETRY_AFTER_COLD_SEC = '3';
const QUOTES_PATH_PREFIX = '/api/quotes';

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
 * Safely parses a request URL without throwing on malformed paths.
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
    return new URL(req.url || QUOTES_PATH_PREFIX, 'http://localhost');
  } catch {
    return new URL(QUOTES_PATH_PREFIX, 'http://localhost');
  }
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
 * Checks whether the client accepts gzip content encoding (honoring q=0 opt-out).
 *
 * @param {import('node:http').IncomingMessage} req
 * @returns {boolean}
 */
export function acceptsGzip(req) {
  const header = req?.headers?.['accept-encoding'];
  const raw = Array.isArray(header) ? header.join(',') : header;
  if (typeof raw !== 'string' || !raw) {
    return false;
  }

  for (const part of raw.split(',')) {
    const segments = part.trim().toLowerCase().split(';');
    const coding = segments[0]?.trim();
    if (coding !== 'gzip' && coding !== 'x-gzip') {
      continue;
    }

    let q = 1;
    for (let i = 1; i < segments.length; i += 1) {
      const param = segments[i].trim();
      if (param.startsWith('q=')) {
        const parsed = Number(param.slice(2));
        if (Number.isFinite(parsed)) {
          q = parsed;
        }
      }
    }

    if (q > 0) {
      return true;
    }
  }

  return false;
}

/**
 * Strips the weak prefix (`W/`) from an entity tag for RFC 9110 weak comparison.
 *
 * @param {string} tag
 * @returns {string}
 */
function stripWeakPrefix(tag) {
  const trimmed = tag.trim();
  return trimmed.startsWith('W/') || trimmed.startsWith('w/')
    ? trimmed.slice(2).trim()
    : trimmed;
}

/**
 * RFC 9110 weak ETag validator supporting `*` and comma-separated If-None-Match lists.
 *
 * @param {string | string[] | undefined} ifNoneMatchHeader
 * @param {string} currentEtag
 * @returns {boolean}
 */
export function isEtagFresh(ifNoneMatchHeader, currentEtag) {
  if (!ifNoneMatchHeader || typeof currentEtag !== 'string' || !currentEtag.trim()) {
    return false;
  }

  const headerValue = Array.isArray(ifNoneMatchHeader)
    ? ifNoneMatchHeader.join(',')
    : ifNoneMatchHeader;

  if (typeof headerValue !== 'string' || !headerValue.trim()) {
    return false;
  }

  const trimmed = headerValue.trim();
  if (trimmed === '*') {
    return true;
  }

  const target = stripWeakPrefix(currentEtag);
  if (!target) {
    return false;
  }

  // Split comma-separated ETags without splitting commas inside quoted opaque-tags.
  /** @type {string[]} */
  const candidates = [];
  let inQuotes = false;
  let start = 0;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '"' && trimmed[i - 1] !== '\\') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      candidates.push(trimmed.slice(start, i));
      start = i + 1;
    }
  }
  candidates.push(trimmed.slice(start));

  for (const candidate of candidates) {
    if (stripWeakPrefix(candidate) === target) {
      return true;
    }
  }

  return false;
}

/**
 * Sanitizes and resolves a comma-separated `?symbols=` query parameter into
 * deduplicated canonical tracked symbols, honoring a hard DoS ceiling.
 *
 * @param {string | null | undefined} rawParam
 * @param {number} [maxSymbols]
 * @returns {{
 *   resolved: string[],
 *   unknown: string[],
 *   truncated: boolean
 * }}
 */
export function parseSymbolsParam(rawParam, maxSymbols = MAX_SYMBOLS_PARAM) {
  const cap =
    Number.isFinite(maxSymbols) && maxSymbols > 0
      ? Math.min(MAX_SYMBOLS_PARAM, Math.floor(maxSymbols))
      : MAX_SYMBOLS_PARAM;

  if (typeof rawParam !== 'string' || !rawParam.trim()) {
    return { resolved: [], unknown: [], truncated: false };
  }

  const rawParts = rawParam.split(',');
  /** @type {Set<string>} */
  const resolvedSet = new Set();
  /** @type {Set<string>} */
  const unknownSet = new Set();
  let seenTokens = 0;
  let truncated = false;

  for (const part of rawParts) {
    const token = part.trim();
    if (!token) {
      continue;
    }

    if (seenTokens >= cap) {
      truncated = true;
      break;
    }
    seenTokens += 1;

    const canonical = resolveInstrumentSymbol(token);
    if (canonical && getInstrument(canonical)) {
      resolvedSet.add(canonical);
    } else {
      unknownSet.add(token.toUpperCase().slice(0, 48));
    }
  }

  return {
    resolved: [...resolvedSet],
    unknown: [...unknownSet],
    truncated,
  };
}

/**
 * Resolves a `?category=` query filter into the corresponding tracked instrument list.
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
 * Safely extracts and decodes an optional `:symbol` path segment after `/api/quotes/`.
 * Returns `{ hasSegment: false }` for root `/api/quotes`, or `{ invalidEncoding: true }`
 * on malformed percent-encoding.
 *
 * @param {string} pathname
 * @returns {{
 *   hasSegment: boolean,
 *   rawSymbol: string,
 *   invalidEncoding: boolean,
 *   extraSegments: boolean
 * }}
 */
function extractSymbolPathSegment(pathname) {
  const cleanPath = pathname.replace(/\/+$/, '');
  if (cleanPath === QUOTES_PATH_PREFIX || cleanPath === '') {
    return {
      hasSegment: false,
      rawSymbol: '',
      invalidEncoding: false,
      extraSegments: false,
    };
  }

  if (!cleanPath.startsWith(`${QUOTES_PATH_PREFIX}/`)) {
    return {
      hasSegment: false,
      rawSymbol: '',
      invalidEncoding: false,
      extraSegments: false,
    };
  }

  const tail = cleanPath.slice(QUOTES_PATH_PREFIX.length + 1);
  if (tail.includes('/')) {
    return {
      hasSegment: true,
      rawSymbol: '',
      invalidEncoding: false,
      extraSegments: true,
    };
  }

  try {
    const decoded = decodeURIComponent(tail).trim();
    return {
      hasSegment: true,
      rawSymbol: decoded,
      invalidEncoding: decoded.length === 0,
      extraSegments: false,
    };
  } catch {
    return {
      hasSegment: true,
      rawSymbol: '',
      invalidEncoding: true,
      extraSegments: false,
    };
  }
}

/**
 * Writes a JSON error response with strict no-store headers, supporting HEAD cleanly.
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
 * Creates the /api/quotes and /api/quotes/:symbol route handler wired to
 * MARKET_FILE and the active Provider Orchestrator.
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
 *     getQuotesJson: () => string,
 *     getAtmPremiumsJson: () => string,
 *     getQuote: (symbol: string) => Record<string, unknown> | null,
 *     getAtmPremium: (symbol: string) => Record<string, unknown> | null
 *   },
 *   provider?: {
 *     fetchSnapshotQuotes?: () => Promise<unknown>,
 *     getStatus?: () => Record<string, unknown>
 *   } | null,
 *   isShuttingDown?: () => boolean
 * }} deps
 */
export function createQuotesRoute(deps) {
  if (!deps || !deps.marketCache || typeof deps.marketCache.getSummary !== 'function') {
    throw new Error('[Route:QUOTES] A valid marketCache instance is required.');
  }

  const { marketCache, provider = null, isShuttingDown } = deps;

  /**
   * 2-slot zero-copy full-universe wire buffer cache keyed by revision & includeAtm.
   * Gzip buffer is computed lazily once per revision on the first gzip request.
   *
   * @type {{
   *   quotesOnly: { key: string, etag: string, rawBuf: Buffer, gzipBuf: Buffer | null } | null,
   *   withAtm: { key: string, etag: string, rawBuf: Buffer, gzipBuf: Buffer | null } | null
   * }}
   */
  const fullBufferCache = {
    quotesOnly: null,
    withAtm: null,
  };

  let lastWarmTriggerAt = 0;
  /** @type {Promise<void> | null} */
  let warmInFlight = null;

  const stats = {
    requestsTotal: 0,
    fullServedCount: 0,
    filteredServedCount: 0,
    singleServedCount: 0,
    notModified304Count: 0,
    gzipServedCount: 0,
    cold503Count: 0,
    warmTriggersCount: 0,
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
   * Triggers a single cooldown-guarded background REST spot snapshot when the
   * server is cold (0 same-day quotes) and Upstox credentials are valid.
   */
  function triggerColdWarmUp() {
    if (
      !provider ||
      typeof provider.fetchSnapshotQuotes !== 'function' ||
      !hasUpstoxToken() ||
      warmInFlight
    ) {
      return;
    }

    const providerStatus =
      typeof provider.getStatus === 'function' ? provider.getStatus() : null;
    if (providerStatus?.connectionStatus === 'token-expired') {
      return;
    }

    const now = Date.now();
    if (now - lastWarmTriggerAt < COLD_WARM_COOLDOWN_MS) {
      return;
    }

    lastWarmTriggerAt = now;
    stats.warmTriggersCount += 1;

    warmInFlight = Promise.resolve()
      .then(() => provider.fetchSnapshotQuotes())
      .then((quotes) => {
        if (
          quotes &&
          typeof quotes === 'object' &&
          Object.keys(quotes).length > 0 &&
          typeof marketCache.mergeQuotes === 'function'
        ) {
          marketCache.mergeQuotes(quotes);
        }
      })
      .catch((err) => {
        console.warn(
          '[Route:QUOTES] On-demand cold warm-up failed:',
          err instanceof Error ? err.message : String(err)
        );
      })
      .finally(() => {
        warmInFlight = null;
      });
  }

  /**
   * Responds with honest 503 when same-day spot quotes are not yet available.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {string} [symbol]
   */
  function sendColdUnavailable(req, res, symbol) {
    stats.cold503Count += 1;

    const providerStatus =
      provider && typeof provider.getStatus === 'function' ? provider.getStatus() : null;
    const connStatus = String(providerStatus?.connectionStatus || 'disconnected');
    const tokenConfigured = hasUpstoxToken();

    let code = 'QUOTES_WARMING';
    let message = symbol
      ? `Live spot quote for ${symbol} is not yet available for today.`
      : 'Live spot quotes are warming up for the current IST session.';

    if (!tokenConfigured || connStatus === 'no-token') {
      code = 'NO_UPSTOX_TOKEN';
      message = 'Upstox access token is not configured on the server.';
    } else if (connStatus === 'token-expired') {
      code = 'TOKEN_EXPIRED';
      message = 'Upstox access token has expired and must be refreshed.';
    } else {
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
      { 'Retry-After': RETRY_AFTER_COLD_SEC }
    );
  }

  /**
   * Delivers a pre-encoded UTF-8 Buffer with weak ETag 304 checks and adaptive
   * gzip compression (reusing cached compressed buffers when supplied).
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
   * Builds or reuses the zero-copy revision-cached UTF-8 & gzip Buffer for
   * full-universe GET /api/quotes requests without re-stringifying quote maps.
   *
   * @param {{
   *   at: number | null,
   *   date: string,
   *   quotesCount: number,
   *   atmPremiumsCount: number,
   *   revision: number
   * }} summary
   * @param {boolean} includeAtm
   */
  function getFullUniverseBuffer(summary, includeAtm) {
    const slotKey = includeAtm ? 'withAtm' : 'quotesOnly';
    const cacheKey = `${summary.date}:r${summary.revision}:a${includeAtm ? 1 : 0}`;
    const existing = fullBufferCache[slotKey];

    if (existing && existing.key === cacheKey) {
      return existing;
    }

    const quotesJson = marketCache.getQuotesJson();
    const atVal = summary.at ?? 0;

    let fullJson;
    if (includeAtm) {
      const atmJson = marketCache.getAtmPremiumsJson();
      fullJson =
        `{"schema":1,"at":${atVal},"date":${JSON.stringify(summary.date)},` +
        `"revision":${summary.revision},"count":${summary.quotesCount},` +
        `"atmCount":${summary.atmPremiumsCount},"trackedCount":${ALL_INSTRUMENTS.length},` +
        `"quotes":${quotesJson},"atmPremiums":${atmJson}}`;
    } else {
      fullJson =
        `{"schema":1,"at":${atVal},"date":${JSON.stringify(summary.date)},` +
        `"revision":${summary.revision},"count":${summary.quotesCount},` +
        `"trackedCount":${ALL_INSTRUMENTS.length},"quotes":${quotesJson}}`;
    }

    const entry = {
      key: cacheKey,
      etag: `W/"q-${summary.date}-r${summary.revision}-a${includeAtm ? 1 : 0}"`,
      rawBuf: Buffer.from(fullJson, 'utf8'),
      gzipBuf: /** @type {Buffer | null} */ (null),
    };

    fullBufferCache[slotKey] = entry;
    return entry;
  }

  /**
   * Serves O(1) single-instrument GET /api/quotes/:symbol with real quote +
   * optional real ATM/ITM option premium (enabled by default unless ?includeAtm=0).
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {string} rawSymbol
   * @param {URL} url
   */
  function handleSingleSymbol(req, res, rawSymbol, url) {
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
    const quote = marketCache.getQuote(canonical);
    if (!quote) {
      sendColdUnavailable(req, res, canonical);
      return;
    }

    const includeAtm = !isFalsyParam(url.searchParams.get('includeAtm'));
    const atmPremium = includeAtm ? marketCache.getAtmPremium(canonical) : null;

    const quoteTs = typeof quote.updatedAt === 'number' ? quote.updatedAt : 0;
    const atmTs =
      atmPremium && typeof atmPremium.updatedAt === 'number' ? atmPremium.updatedAt : 0;
    const etag = `W/"qs-${summary.date}-${canonical}-${quoteTs}-${includeAtm ? atmTs : 'n'}"`;

    /** @type {Record<string, unknown>} */
    const body = {
      schema: 1,
      at: quoteTs || summary.at || Date.now(),
      date: summary.date,
      symbol: canonical,
      instrument: {
        symbol: meta.symbol,
        name: meta.name,
        instrumentKey: meta.instrumentKey,
        isIndex: Boolean(meta.isIndex),
        category: meta.category || (meta.isIndex ? 'core-index' : 'stock'),
      },
      quote,
    };

    if (includeAtm) {
      body.atmPremium = atmPremium;
    }

    stats.singleServedCount += 1;
    sendCachedBuffer(req, res, {
      etag,
      rawBuf: Buffer.from(JSON.stringify(body), 'utf8'),
    });
  }

  /**
   * Serves targeted `?symbols=` or `?category=` filtered quotes with weak ETag
   * revalidation and honest `missing[]` reporting (zero fabricated quotes).
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {{
   *   at: number | null,
   *   date: string,
   *   quotesCount: number,
   *   revision: number
   * }} summary
   * @param {{
   *   targetSymbols: string[],
   *   unknownSymbols: string[],
   *   truncated: boolean,
   *   category: string | null,
   *   includeAtm: boolean
   * }} filter
   */
  function handleFilteredQuotes(req, res, summary, filter) {
    if (summary.quotesCount === 0) {
      sendColdUnavailable(req, res);
      return;
    }

    const etagScope = filter.category
      ? `c${filter.category}`
      : `s${createHash('sha1').update(filter.targetSymbols.join(',')).digest('hex').slice(0, 12)}`;
    const etag = `W/"qf-${summary.date}-r${summary.revision}-${etagScope}-a${filter.includeAtm ? 1 : 0}"`;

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
    const quotesOut = {};
    /** @type {Record<string, Record<string, unknown>>} */
    const atmOut = {};
    /** @type {string[]} */
    const missing = [];

    for (const sym of filter.targetSymbols) {
      const q = marketCache.getQuote(sym);
      if (q) {
        quotesOut[sym] = q;
      } else {
        missing.push(sym);
      }

      if (filter.includeAtm) {
        const prem = marketCache.getAtmPremium(sym);
        if (prem) {
          atmOut[sym] = prem;
        }
      }
    }

    const foundCount = Object.keys(quotesOut).length;
    if (foundCount === 0 && summary.quotesCount === 0) {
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
      quotes: quotesOut,
    };

    if (filter.category) {
      payload.category = filter.category;
    }
    if (filter.includeAtm) {
      payload.atmCount = Object.keys(atmOut).length;
      payload.atmPremiums = atmOut;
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
   * Primary HTTP handler for GET/HEAD `/api/quotes` and `/api/quotes/:symbol`.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {URL} [parsedUrl]
   */
  function handleQuotes(req, res, parsedUrl) {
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
        { 'Retry-After': RETRY_AFTER_COLD_SEC }
      );
      return;
    }

    try {
      const url = resolveRequestUrl(req, parsedUrl);
      const pathInfo = extractSymbolPathSegment(url.pathname);

      if (pathInfo.extraSegments) {
        writeErrorJson(req, res, 404, {
          ok: false,
          code: 'NOT_FOUND',
          error: 'Invalid quotes route path.',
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

      if (pathInfo.hasSegment) {
        handleSingleSymbol(req, res, pathInfo.rawSymbol, url);
        return;
      }

      const summary = marketCache.getSummary();
      const includeAtm = isTruthyParam(url.searchParams.get('includeAtm'));
      const rawSymbols = url.searchParams.get('symbols');
      const rawCategory = url.searchParams.get('category');

      // 1. Filtered by explicit `?symbols=` list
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

        handleFilteredQuotes(req, res, summary, {
          targetSymbols: parsed.resolved,
          unknownSymbols: parsed.unknown,
          truncated: parsed.truncated,
          category: null,
          includeAtm,
        });
        return;
      }

      // 2. Filtered by `?category=` tab slice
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

        handleFilteredQuotes(req, res, summary, {
          targetSymbols: cat.items.map((item) => item.symbol),
          unknownSymbols: [],
          truncated: false,
          category: cat.canonical,
          includeAtm,
        });
        return;
      }

      // 3. Full-universe zero-copy revision-cached response
      if (summary.quotesCount === 0) {
        sendColdUnavailable(req, res);
        return;
      }

      const cached = getFullUniverseBuffer(summary, includeAtm);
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
        '[Route:QUOTES] Unexpected handler failure:',
        err instanceof Error ? err.message : String(err)
      );
      writeErrorJson(req, res, 500, {
        ok: false,
        code: 'QUOTES_INTERNAL_ERROR',
        error: 'Unable to serve quotes at this moment.',
      });
    }
  }

  /**
   * Returns factual /api/quotes route throughput & compression counters.
   */
  function getRouteStats() {
    return {
      ...stats,
      maxSymbolsParam: MAX_SYMBOLS_PARAM,
      warmInFlight: warmInFlight !== null,
      cacheBufferSlotsActive:
        (fullBufferCache.quotesOnly ? 1 : 0) + (fullBufferCache.withAtm ? 1 : 0),
    };
  }

  /**
   * Releases cached wire buffers cleanly on server shutdown.
   */
  function destroy() {
    fullBufferCache.quotesOnly = null;
    fullBufferCache.withAtm = null;
  }

  return {
    handleQuotes,
    getRouteStats,
    destroy,
  };
}
