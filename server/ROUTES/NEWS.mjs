// server/ROUTES/NEWS.mjs
/**
 * ============================================================================
 * FILE: server/ROUTES/NEWS.mjs — STEP 00 (FILE 17/18)
 * /api/news, /api/news/:symbol & /api/news/sources ROUTE HANDLER
 * ============================================================================
 *
 * Single Responsibility:
 *   Serve sanitized, deduplicated Indian equity market news and corporate
 *   announcements aggregated by ENGINE/NEWS_FEED.mjs (16 direct RSS feeds +
 *   2 on-demand per-symbol aggregators):
 *     - GET/HEAD /api/news (general market pool, ?sym=/?symbol= single stock
 *       or index, ?symbols= multi-symbol watchlist capped at 10 canonical
 *       tracked tickers, ?category=, ?sinceHours=, ?limit=, ?refresh=1).
 *     - GET/HEAD /api/news/:symbol (alias-aware path lookup, including
 *       encoded tickers like /api/news/M%26M and MARKET/ALL/GENERAL).
 *     - GET/HEAD /api/news/sources (16 direct source descriptors, 2 aggregator
 *       descriptors, and live health telemetry + lastFeedErrors).
 *     - Content-fingerprint weak ETag 304 Not Modified, adaptive gzip (>= 1 KB,
 *       Vary: Accept-Encoding), 30s bounded per-key ?refresh=1 cooldown,
 *       client-disconnect AbortSignal propagation, and honest 503 on outage.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (getIstDateKey)
 *              server/INSTRUMENTS_DATA.mjs (getInstrument,
 *                resolveInstrumentSymbol)
 *              server/UTILS/HTTP_CLIENT.mjs (runBoundedPool)
 *              server/ENGINE/NEWS_FEED.mjs (DIRECT_NEWS_FEEDS,
 *                fetchMarketNews, fetchSymbolNews, getNewsFeedStatus,
 *                getSymbolNewsStatus)
 *              server/ROUTES/QUOTES.mjs (acceptsGzip, isEtagFresh,
 *                parseSymbolsParam)
 *              Optional injected overrides for deterministic testing.
 *   - Exports: NEWS_CATEGORIES, MAX_NEWS_LIMIT, MAX_MARKET_NEWS_LIMIT,
 *              MAX_MULTI_SYMBOLS, MAX_SINCE_HOURS, DEFAULT_REFRESH_COOLDOWN_MS,
 *              parseNewsRoutePath, parseCategoriesParam, filterNewsHeadlines,
 *              createNewsRoute
 *   - State:   Bounded per-key ?refresh=1 cooldown Map (max 256 entries) and
 *              factual route throughput/compression/error counters.
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs, server/INSTRUMENTS_DATA.mjs,
 *              server/UTILS/HTTP_CLIENT.mjs, server/ENGINE/NEWS_FEED.mjs,
 *              server/ROUTES/QUOTES.mjs
 *   - Used by: server/INDEX.mjs
 * ============================================================================
 */

import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { getIstDateKey } from '../CONFIG.mjs';
import {
  getInstrument,
  resolveInstrumentSymbol,
} from '../INSTRUMENTS_DATA.mjs';
import { runBoundedPool } from '../UTILS/HTTP_CLIENT.mjs';
import {
  DIRECT_NEWS_FEEDS,
  fetchMarketNews as defaultFetchMarketNews,
  fetchSymbolNews as defaultFetchSymbolNews,
  getNewsFeedStatus as defaultGetNewsFeedStatus,
  getSymbolNewsStatus as defaultGetSymbolNewsStatus,
} from '../ENGINE/NEWS_FEED.mjs';
import {
  acceptsGzip,
  isEtagFresh,
  parseSymbolsParam,
} from './QUOTES.mjs';

export const NEWS_CATEGORIES = Object.freeze([
  'earnings',
  'dividend',
  'order-win',
  'regulatory',
  'block-deal',
  'm&a',
  'macro',
  'general',
]);

export const MAX_NEWS_LIMIT = 50;
export const MAX_MARKET_NEWS_LIMIT = 100;
export const MAX_MULTI_SYMBOLS = 10;
export const MAX_SINCE_HOURS = 336; // 14 days (matches NEWS_FEED retention)
export const DEFAULT_REFRESH_COOLDOWN_MS = 30_000;

const NEWS_PREFIX = '/api/news';
const DEFAULT_MARKET_LIMIT = 25;
const DEFAULT_SYMBOL_LIMIT = 10;
const SYMBOL_RECENT_HOURS = 168; // 7 days default symbol window
const MULTI_POOL_CONCURRENCY = 3;
const MAX_COOLDOWN_KEYS = 256;
const GZIP_MIN_BYTES = 1_024;
const RETRY_AFTER_SEC = '5';
const HOUR_MS = 3_600_000;

const MARKET_TOKENS = new Set(['MARKET', 'ALL', 'GENERAL']);
const ALLOWED_CATEGORY_SET = new Set(NEWS_CATEGORIES);

/**
 * Convenience aliases for URL query safety (e.g. `ma` / `mna` for `m&a` so
 * callers avoid unescaped `&` query splitting).
 *
 * @type {Readonly<Record<string, string>>}
 */
const CATEGORY_ALIASES = Object.freeze({
  results: 'earnings',
  result: 'earnings',
  profit: 'earnings',
  div: 'dividend',
  buyback: 'dividend',
  order: 'order-win',
  orders: 'order-win',
  orderwin: 'order-win',
  reg: 'regulatory',
  sebi: 'regulatory',
  rbi: 'regulatory',
  block: 'block-deal',
  blockdeal: 'block-deal',
  bulk: 'block-deal',
  deals: 'block-deal',
  ma: 'm&a',
  mna: 'm&a',
  merger: 'm&a',
  acquisition: 'm&a',
});

const AGGREGATOR_DESCRIPTORS = Object.freeze([
  Object.freeze({
    id: 'google-news-in',
    name: 'Google News India',
    region: 'en-IN',
    scope: 'per-symbol',
  }),
  Object.freeze({
    id: 'yahoo-finance-ns',
    name: 'Yahoo Finance NSE',
    suffix: '.NS',
    scope: 'per-symbol-equity',
  }),
]);

const BASE_SECURITY_HEADERS = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  Vary: 'Origin, Accept-Encoding',
});

const ERROR_CACHE_HEADERS = Object.freeze({
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
});

const NEWS_CACHE_HEADERS = Object.freeze({
  'Cache-Control': 'public, max-age=60, must-revalidate',
});

/**
 * @typedef {Object} NewsItem
 * @property {string} title
 * @property {string} source
 * @property {string} link
 * @property {number} time
 * @property {string} category
 * @property {string[]} [symbols]
 */

/**
 * @typedef {'root' | 'sources' | 'symbol' | 'unknown'} NewsRouteKind
 */

/**
 * @typedef {Object} ParsedNewsPath
 * @property {NewsRouteKind} route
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
    return new URL(req.url || NEWS_PREFIX, 'http://localhost');
  } catch {
    return new URL(NEWS_PREFIX, 'http://localhost');
  }
}

/**
 * Parses `/api/news` paths, matching static `/api/news/sources` strictly
 * before dynamic `/api/news/:symbol`.
 *
 * @param {string} pathname
 * @returns {ParsedNewsPath}
 */
export function parseNewsRoutePath(pathname) {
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
  if (clean === NEWS_PREFIX) {
    return {
      route: 'root',
      hasSegment: false,
      rawSymbol: '',
      invalidEncoding: false,
      extraSegments: false,
    };
  }

  if (!clean.startsWith(`${NEWS_PREFIX}/`)) {
    return {
      route: 'unknown',
      hasSegment: false,
      rawSymbol: '',
      invalidEncoding: false,
      extraSegments: false,
    };
  }

  const tail = clean.slice(NEWS_PREFIX.length + 1);
  const parts = tail.split('/');
  const firstRaw = parts[0] || '';

  let decoded = '';
  try {
    decoded = decodeURIComponent(firstRaw).trim();
  } catch {
    return {
      route: firstRaw.toLowerCase() === 'sources' ? 'sources' : 'symbol',
      hasSegment: true,
      rawSymbol: '',
      invalidEncoding: true,
      extraSegments: parts.length > 1,
    };
  }

  if (!decoded) {
    return {
      route: 'symbol',
      hasSegment: true,
      rawSymbol: '',
      invalidEncoding: true,
      extraSegments: parts.length > 1,
    };
  }

  if (decoded.toLowerCase() === 'sources') {
    return {
      route: 'sources',
      hasSegment: false,
      rawSymbol: '',
      invalidEncoding: false,
      extraSegments: parts.length > 1,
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
    rawSymbol: decoded,
    invalidEncoding: false,
    extraSegments: false,
  };
}

/**
 * Validates and normalizes a single or comma-separated `?category=` filter.
 *
 * @param {string | null | undefined} rawCategory
 * @returns {
 *   | { ok: true, categories: string[] }
 *   | { ok: false, error: string, invalid: string[] }
 * }
 */
export function parseCategoriesParam(rawCategory) {
  if (typeof rawCategory !== 'string' || !rawCategory.trim()) {
    return { ok: true, categories: [] };
  }

  /** @type {Set<string>} */
  const accepted = new Set();
  /** @type {string[]} */
  const invalid = [];

  for (const part of rawCategory.split(',')) {
    const token = part.trim().toLowerCase();
    if (!token) {
      continue;
    }

    if (ALLOWED_CATEGORY_SET.has(token)) {
      accepted.add(token);
      continue;
    }

    if (Object.hasOwn(CATEGORY_ALIASES, token)) {
      accepted.add(CATEGORY_ALIASES[token]);
      continue;
    }

    invalid.push(token.slice(0, 32));
  }

  if (invalid.length > 0) {
    return {
      ok: false,
      error: `Invalid category filter (${invalid.join(', ')}). Allowed: ${NEWS_CATEGORIES.join(', ')}.`,
      invalid,
    };
  }

  return {
    ok: true,
    categories: [...accepted],
  };
}

/**
 * Parses bounded `?limit=` integer parameter cleanly.
 *
 * @param {string | null} rawLimit
 * @param {number} fallback
 * @param {number} maxVal
 * @returns {{ ok: true, value: number } | { ok: false, error: string }}
 */
function parseLimitParam(rawLimit, fallback, maxVal) {
  if (rawLimit === null || rawLimit.trim() === '') {
    return { ok: true, value: fallback };
  }
  const trimmed = rawLimit.trim();
  if (!/^\d+$/.test(trimmed)) {
    return {
      ok: false,
      error: `Invalid "limit" parameter (expected integer 1..${maxVal}).`,
    };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return {
      ok: false,
      error: `Invalid "limit" parameter (expected integer 1..${maxVal}).`,
    };
  }
  return { ok: true, value: Math.min(maxVal, parsed) };
}

/**
 * Parses optional `?sinceHours=` recency window (0 < hours <= MAX_SINCE_HOURS).
 *
 * @param {string | null} rawHours
 * @param {number} [now]
 * @returns {{ ok: true, hours: number | null, sinceMs: number | null } | { ok: false, error: string }}
 */
function parseSinceHoursParam(rawHours, now = Date.now()) {
  if (rawHours === null || rawHours.trim() === '') {
    return { ok: true, hours: null, sinceMs: null };
  }
  const num = Number(rawHours.trim());
  if (!Number.isFinite(num) || num <= 0 || num > MAX_SINCE_HOURS) {
    return {
      ok: false,
      error: `Invalid "sinceHours" parameter (expected number > 0 and <= ${MAX_SINCE_HOURS}).`,
    };
  }
  return {
    ok: true,
    hours: Math.round(num * 100) / 100,
    sinceMs: Math.max(0, Math.floor(now - num * HOUR_MS)),
  };
}

/**
 * Pure filter for news headlines by category set, recency floor, and limit.
 * Preserves newest-first ordering and drops malformed entries safely.
 *
 * @param {unknown} items
 * @param {{
 *   categories?: readonly string[],
 *   sinceMs?: number | null,
 *   limit?: number | null
 * }} [options]
 * @returns {NewsItem[]}
 */
export function filterNewsHeadlines(items, options = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    return [];
  }

  const categorySet =
    Array.isArray(options.categories) && options.categories.length > 0
      ? new Set(options.categories.map((c) => String(c).toLowerCase()))
      : null;

  const sinceMs =
    typeof options.sinceMs === 'number' && Number.isFinite(options.sinceMs) && options.sinceMs > 0
      ? options.sinceMs
      : null;

  const limit =
    typeof options.limit === 'number' && Number.isInteger(options.limit) && options.limit > 0
      ? options.limit
      : null;

  /** @type {NewsItem[]} */
  const filtered = [];

  for (const raw of items) {
    if (!isPlainObject(raw)) {
      continue;
    }

    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    const link = typeof raw.link === 'string' ? raw.link.trim() : '';
    const time = typeof raw.time === 'number' && Number.isFinite(raw.time) ? raw.time : 0;
    const source = typeof raw.source === 'string' ? raw.source.trim() : 'Market Wire';
    const category =
      typeof raw.category === 'string' && raw.category.trim()
        ? raw.category.trim().toLowerCase()
        : 'general';

    if (!title || !link || time <= 0) {
      continue;
    }

    if (categorySet && !categorySet.has(category)) {
      continue;
    }

    if (sinceMs !== null && time < sinceMs) {
      continue;
    }

    /** @type {NewsItem} */
    const normalized = { title, source, link, time, category };
    if (Array.isArray(raw.symbols) && raw.symbols.length > 0) {
      normalized.symbols = raw.symbols.filter((s) => typeof s === 'string');
    }

    filtered.push(normalized);
  }

  filtered.sort((a, b) => b.time - a.time);
  return limit !== null ? filtered.slice(0, limit) : filtered;
}

/**
 * Builds a deterministic weak ETag from headline content rather than wall-clock
 * time so unchanged polling windows reliably return 304.
 *
 * @param {string} scopeTag
 * @param {readonly NewsItem[]} items
 * @param {string} [extraTag]
 * @returns {string}
 */
function buildContentEtag(scopeTag, items, extraTag = '') {
  const hash = createHash('sha1');
  hash.update(`${scopeTag}|${extraTag}|${items.length}`);
  for (const item of items) {
    const syms = Array.isArray(item.symbols) ? item.symbols.join(',') : '';
    hash.update(`|${item.link}#${item.time}#${item.category}#${syms}`);
  }
  return `W/"news-${hash.digest('hex').slice(0, 16)}"`;
}

/**
 * Extracts a safe hostname descriptor from a feed URL without leaking paths.
 *
 * @param {string} rawUrl
 * @returns {string}
 */
function extractDomain(rawUrl) {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

/**
 * Returns the newest headline timestamp (or fallback) for deterministic payloads.
 *
 * @param {readonly NewsItem[]} items
 * @param {number | null} fallbackTs
 * @returns {number}
 */
function resolvePayloadTimestamp(items, fallbackTs) {
  if (items.length > 0 && typeof items[0].time === 'number' && items[0].time > 0) {
    return items[0].time;
  }
  return typeof fallbackTs === 'number' && Number.isFinite(fallbackTs) && fallbackTs > 0
    ? fallbackTs
    : 0;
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
 * Writes a JSON news payload with RFC 9110 weak ETag 304 checks and adaptive
 * gzip compression (>= 1 KB, Vary: Accept-Encoding).
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {{
 *   etag: string,
 *   payload: Record<string, unknown>,
 *   cacheHeaders?: Readonly<Record<string, string>>,
 *   extraHeaders?: Record<string, string>,
 *   on304?: () => void,
 *   onGzip?: () => void
 * }} options
 */
function sendNewsResponse(req, res, options) {
  if (res.writableEnded || res.destroyed) {
    return;
  }

  const cacheHeaders = options.cacheHeaders || NEWS_CACHE_HEADERS;
  const extra = options.extraHeaders || {};

  if (isEtagFresh(req.headers['if-none-match'], options.etag)) {
    options.on304?.();
    res.writeHead(304, {
      ...cacheHeaders,
      ETag: options.etag,
      Vary: 'Origin, Accept-Encoding',
      ...extra,
    });
    res.end();
    return;
  }

  const rawBuf = Buffer.from(JSON.stringify(options.payload), 'utf8');
  const useGzip = rawBuf.byteLength >= GZIP_MIN_BYTES && acceptsGzip(req);
  let wireBuf = rawBuf;

  /** @type {Record<string, string>} */
  const headers = {
    ...BASE_SECURITY_HEADERS,
    ...cacheHeaders,
    ETag: options.etag,
    ...extra,
  };

  if (useGzip) {
    wireBuf = gzipSync(rawBuf, { level: 4 });
    headers['Content-Encoding'] = 'gzip';
    options.onGzip?.();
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
 * Merges multi-symbol headline arrays, deduplicating by canonical link and
 * normalized title while tracking which requested symbols matched.
 *
 * @param {Array<{ symbol: string, items: readonly NewsItem[] }>} buckets
 * @returns {NewsItem[]}
 */
function mergeSymbolNewsBuckets(buckets) {
  /** @type {Map<string, { item: NewsItem, symbolSet: Set<string> }>} */
  const byKey = new Map();
  /** @type {Map<string, string>} */
  const titleToKey = new Map();

  for (const bucket of buckets) {
    for (const raw of bucket.items) {
      if (!isPlainObject(raw)) {
        continue;
      }
      const link = typeof raw.link === 'string' ? raw.link.trim() : '';
      const title = typeof raw.title === 'string' ? raw.title.trim() : '';
      const time = typeof raw.time === 'number' && Number.isFinite(raw.time) ? raw.time : 0;
      if (!link || !title || time <= 0) {
        continue;
      }

      const linkKey = link.split('#')[0].replace(/\/+$/, '').toLowerCase();
      const titleKey = title
        .replace(/[\u2018\u2019]/g, "'")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();

      const existingKey = byKey.has(linkKey) ? linkKey : titleToKey.get(titleKey);
      const existing = existingKey ? byKey.get(existingKey) : undefined;

      if (existing) {
        existing.symbolSet.add(bucket.symbol);
        if (time > existing.item.time) {
          existing.item.time = time;
        }
      } else {
        byKey.set(linkKey, {
          item: {
            title,
            source: typeof raw.source === 'string' ? raw.source : 'Market Wire',
            link,
            time,
            category: typeof raw.category === 'string' ? raw.category : 'general',
            symbols: [],
          },
          symbolSet: new Set([bucket.symbol]),
        });
        if (titleKey) {
          titleToKey.set(titleKey, linkKey);
        }
      }
    }
  }

  /** @type {NewsItem[]} */
  const merged = [];
  for (const entry of byKey.values()) {
    entry.item.symbols = [...entry.symbolSet].sort((a, b) => a.localeCompare(b));
    merged.push(entry.item);
  }

  merged.sort((a, b) => b.time - a.time);
  return merged;
}

/**
 * Checks if an error was raised due to client disconnect / AbortSignal cancel.
 *
 * @param {unknown} err
 * @returns {boolean}
 */
function isAbortError(err) {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const obj = /** @type {{ name?: unknown, code?: unknown }} */ (err);
  return obj.name === 'AbortError' || obj.code === 'ABORTED' || obj.code === 'ABORT_ERR';
}

/**
 * Creates the `/api/news`, `/api/news/:symbol`, and `/api/news/sources` route
 * handler wired to ENGINE/NEWS_FEED.mjs.
 *
 * @param {{
 *   fetchMarketNews?: typeof defaultFetchMarketNews,
 *   fetchSymbolNews?: typeof defaultFetchSymbolNews,
 *   getNewsFeedStatus?: typeof defaultGetNewsFeedStatus,
 *   getSymbolNewsStatus?: typeof defaultGetSymbolNewsStatus,
 *   isShuttingDown?: () => boolean,
 *   refreshCooldownMs?: number
 * }} [deps]
 */
export function createNewsRoute(deps = {}) {
  const fetchMarketNewsFn =
    typeof deps.fetchMarketNews === 'function'
      ? deps.fetchMarketNews
      : defaultFetchMarketNews;
  const fetchSymbolNewsFn =
    typeof deps.fetchSymbolNews === 'function'
      ? deps.fetchSymbolNews
      : defaultFetchSymbolNews;
  const getFeedStatusFn =
    typeof deps.getNewsFeedStatus === 'function'
      ? deps.getNewsFeedStatus
      : defaultGetNewsFeedStatus;
  const getSymbolStatusFn =
    typeof deps.getSymbolNewsStatus === 'function'
      ? deps.getSymbolNewsStatus
      : typeof deps.fetchSymbolNews === 'function'
        ? () => null
        : defaultGetSymbolNewsStatus;
  const isShuttingDown = deps.isShuttingDown;

  const cooldownMs = Math.max(
    1_000,
    Number.isFinite(deps.refreshCooldownMs)
      ? Math.floor(deps.refreshCooldownMs)
      : DEFAULT_REFRESH_COOLDOWN_MS
  );

  const directFeedDescriptors = Object.freeze(
    DIRECT_NEWS_FEEDS.map((feed) =>
      Object.freeze({
        id: feed.id,
        source: feed.source,
        domain: extractDomain(feed.url),
      })
    )
  );

  /** @type {Map<string, number>} */
  const refreshCooldowns = new Map();

  const stats = {
    requestsTotal: 0,
    marketServedCount: 0,
    symbolServedCount: 0,
    multiSymbolServedCount: 0,
    sourcesServedCount: 0,
    notModified304Count: 0,
    gzipServedCount: 0,
    upstreamErrorsCount: 0,
    forceRefreshCount: 0,
    forceRefreshThrottledCount: 0,
    abortedClientsCount: 0,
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
   * Applies bounded LRU-evicted per-key cooldown to `?refresh=1` requests.
   *
   * @param {string} key
   * @param {boolean} wantsForce
   * @returns {{ shouldForce: boolean, throttled: boolean }}
   */
  function resolveForceRefresh(key, wantsForce) {
    if (!wantsForce) {
      return { shouldForce: false, throttled: false };
    }

    const now = Date.now();
    const lastAt = refreshCooldowns.get(key) ?? 0;
    if (now - lastAt < cooldownMs) {
      stats.forceRefreshThrottledCount += 1;
      return { shouldForce: false, throttled: true };
    }

    if (refreshCooldowns.has(key)) {
      refreshCooldowns.delete(key);
    } else if (refreshCooldowns.size >= MAX_COOLDOWN_KEYS) {
      const oldestKey = refreshCooldowns.keys().next().value;
      if (oldestKey !== undefined) {
        refreshCooldowns.delete(oldestKey);
      }
    }
    refreshCooldowns.set(key, now);
    stats.forceRefreshCount += 1;
    return { shouldForce: true, throttled: false };
  }

  /**
   * Creates an AbortController bound to premature HTTP response close.
   *
   * @param {import('node:http').ServerResponse} res
   */
  function attachClientAbort(res) {
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) {
        stats.abortedClientsCount += 1;
        controller.abort();
      }
    };
    if (typeof res.once === 'function') {
      res.once('close', onClose);
    }
    return {
      signal: controller.signal,
      detach: () => {
        if (typeof res.removeListener === 'function') {
          res.removeListener('close', onClose);
        }
      },
    };
  }

  /**
   * Serves GET/HEAD `/api/news/sources` exposing the 16 direct feeds,
   * 2 per-symbol aggregators, allowed categories, and live feed telemetry
   * including exact failure codes per feed.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   */
  function handleSources(req, res) {
    const feedStatus = getFeedStatusFn();
    stats.sourcesServedCount += 1;

    const lastPoolAt =
      typeof feedStatus?.lastPoolAt === 'number' ? feedStatus.lastPoolAt : 0;
    const failedIdsTag = Array.isArray(feedStatus?.failedSourceIds)
      ? feedStatus.failedSourceIds.join(',')
      : '';
    const hash = createHash('sha1')
      .update(`${directFeedDescriptors.length}|${feedStatus?.sourcesOk ?? 0}|${failedIdsTag}|${lastPoolAt}`)
      .digest('hex')
      .slice(0, 12);
    const etag = `W/"news-src-${hash}"`;

    sendNewsResponse(req, res, {
      etag,
      cacheHeaders: ERROR_CACHE_HEADERS,
      payload: {
        schema: 1,
        date: getIstDateKey(),
        at: lastPoolAt || Date.now(),
        directFeedsCount: directFeedDescriptors.length,
        aggregatorsCount: AGGREGATOR_DESCRIPTORS.length,
        categories: NEWS_CATEGORIES,
        directFeeds: directFeedDescriptors,
        aggregators: AGGREGATOR_DESCRIPTORS,
        status: feedStatus,
      },
      on304: () => {
        stats.notModified304Count += 1;
      },
      onGzip: () => {
        stats.gzipServedCount += 1;
      },
    });
  }

  /**
   * Serves general Indian market news pool (`GET /api/news`).
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {{
   *   categories: string[],
   *   sinceHours: number | null,
   *   sinceMs: number | null,
   *   limit: number,
   *   wantsForce: boolean
   * }} opts
   */
  async function handleMarketPool(req, res, opts) {
    const forceState = resolveForceRefresh('news:market', opts.wantsForce);
    const hasFilter = opts.categories.length > 0 || opts.sinceMs !== null;
    const fetchLimit = hasFilter
      ? MAX_MARKET_NEWS_LIMIT
      : Math.min(MAX_MARKET_NEWS_LIMIT, opts.limit);

    const abortCtx = attachClientAbort(res);
    try {
      const rawItems = await fetchMarketNewsFn(fetchLimit, {
        signal: abortCtx.signal,
        forceRefresh: forceState.shouldForce,
      });

      if (abortCtx.signal.aborted || res.writableEnded || res.destroyed) {
        return;
      }

      const items = filterNewsHeadlines(rawItems, {
        categories: opts.categories,
        sinceMs: opts.sinceMs,
        limit: opts.limit,
      });

      const feedStatus = getFeedStatusFn();
      const extraHeaders = forceState.throttled ? { 'X-Refresh-Throttled': '1' } : {};
      const filterTag =
        `c:${opts.categories.join(',')}|h:${opts.sinceHours ?? 'all'}|l:${opts.limit}`;
      const etag = buildContentEtag('market', items, filterTag);

      const poolSize = typeof feedStatus?.poolSize === 'number' && feedStatus.poolSize > 0
        ? feedStatus.poolSize
        : Array.isArray(rawItems)
          ? rawItems.length
          : 0;
      const failedSourceIds = Array.isArray(feedStatus?.failedSourceIds)
        ? feedStatus.failedSourceIds
        : [];
      const fetchedAt =
        typeof feedStatus?.lastPoolAt === 'number' && feedStatus.lastPoolAt > 0
          ? feedStatus.lastPoolAt
          : null;

      /** @type {Record<string, unknown>} */
      const payload = {
        schema: 1,
        mode: 'market',
        date: getIstDateKey(),
        at: resolvePayloadTimestamp(items, fetchedAt),
        fetchedAt,
        count: items.length,
        totalScanned: hasFilter
          ? Array.isArray(rawItems) ? rawItems.length : 0
          : poolSize,
        poolSize,
        limit: opts.limit,
        sourcesOk: feedStatus?.sourcesOk ?? 0,
        sourcesFailed: feedStatus?.sourcesFailed ?? failedSourceIds.length,
        sourcesTotal: feedStatus?.sourcesTotal ?? directFeedDescriptors.length,
        failedSourceIds,
        items,
      };
      if (opts.categories.length > 0) {
        payload.categories = opts.categories;
      }
      if (opts.sinceHours !== null) {
        payload.sinceHours = opts.sinceHours;
      }

      stats.marketServedCount += 1;
      sendNewsResponse(req, res, {
        etag,
        payload,
        extraHeaders,
        on304: () => {
          stats.notModified304Count += 1;
        },
        onGzip: () => {
          stats.gzipServedCount += 1;
        },
      });
    } catch (err) {
      if (abortCtx.signal.aborted || isAbortError(err) || res.writableEnded || res.destroyed) {
        return;
      }
      stats.upstreamErrorsCount += 1;
      console.warn(
        '[Route:NEWS] Market news pool failed:',
        err instanceof Error ? err.message : String(err)
      );
      writeErrorJson(
        req,
        res,
        503,
        {
          ok: false,
          code: 'NEWS_UNAVAILABLE',
          error: 'Financial news feeds are temporarily unavailable.',
          date: getIstDateKey(),
        },
        { 'Retry-After': RETRY_AFTER_SEC }
      );
    } finally {
      abortCtx.detach();
    }
  }

  /**
   * Serves single-symbol news (`/api/news/:symbol` or `?sym=` / `?symbol=`).
   * Strictly resolves canonical tracked instruments to prevent cache flooding.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {string} rawSymbol
   * @param {{
   *   categories: string[],
   *   sinceHours: number | null,
   *   sinceMs: number | null,
   *   limit: number,
   *   wantsForce: boolean
   * }} opts
   */
  async function handleSingleSymbol(req, res, rawSymbol, opts) {
    const upperRaw = rawSymbol.trim().toUpperCase();
    if (MARKET_TOKENS.has(upperRaw)) {
      await handleMarketPool(req, res, opts);
      return;
    }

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

    const forceState = resolveForceRefresh(`news:sym:${canonical}`, opts.wantsForce);
    const hasFilter = opts.categories.length > 0 || opts.sinceMs !== null;
    const fetchLimit = hasFilter
      ? MAX_NEWS_LIMIT
      : Math.min(MAX_NEWS_LIMIT, opts.limit);
    const includeStale = opts.sinceHours !== null && opts.sinceHours > SYMBOL_RECENT_HOURS;

    const abortCtx = attachClientAbort(res);
    try {
      const rawItems = await fetchSymbolNewsFn(
        canonical,
        meta.name || '',
        fetchLimit,
        {
          signal: abortCtx.signal,
          forceRefresh: forceState.shouldForce,
          includeStale,
        }
      );

      if (abortCtx.signal.aborted || res.writableEnded || res.destroyed) {
        return;
      }

      const items = filterNewsHeadlines(rawItems, {
        categories: opts.categories,
        sinceMs: opts.sinceMs,
        limit: opts.limit,
      });

      const feedStatus = getFeedStatusFn();
      const symbolStatus = getSymbolStatusFn(canonical);
      const extraHeaders = forceState.throttled ? { 'X-Refresh-Throttled': '1' } : {};
      const filterTag =
        `c:${opts.categories.join(',')}|h:${opts.sinceHours ?? 'all'}|l:${opts.limit}`;
      const etag = buildContentEtag(`sym:${canonical}`, items, filterTag);

      const fetchedAt =
        typeof symbolStatus?.fetchedAt === 'number' && symbolStatus.fetchedAt > 0
          ? symbolStatus.fetchedAt
          : typeof feedStatus?.lastPoolAt === 'number' && feedStatus.lastPoolAt > 0
            ? feedStatus.lastPoolAt
            : null;

      /** @type {Record<string, unknown>} */
      const payload = {
        schema: 1,
        mode: 'symbol',
        date: getIstDateKey(),
        at: resolvePayloadTimestamp(items, fetchedAt),
        fetchedAt,
        symbol: canonical,
        name: meta.name || canonical,
        count: items.length,
        totalScanned: Array.isArray(rawItems) ? rawItems.length : 0,
        limit: opts.limit,
        sourcesOk: symbolStatus?.sourcesOk ?? feedStatus?.sourcesOk ?? 0,
        sourcesFailed: symbolStatus?.sourcesFailed ?? feedStatus?.sourcesFailed ?? 0,
        sourcesTotal: symbolStatus?.sourcesTotal ?? feedStatus?.sourcesTotal ?? directFeedDescriptors.length,
        failedSourceIds: Array.isArray(symbolStatus?.failedSources)
          ? symbolStatus.failedSources
          : Array.isArray(feedStatus?.failedSourceIds)
            ? feedStatus.failedSourceIds
            : [],
        items,
      };
      if (opts.categories.length > 0) {
        payload.categories = opts.categories;
      }
      if (opts.sinceHours !== null) {
        payload.sinceHours = opts.sinceHours;
      }

      stats.symbolServedCount += 1;
      sendNewsResponse(req, res, {
        etag,
        payload,
        extraHeaders,
        on304: () => {
          stats.notModified304Count += 1;
        },
        onGzip: () => {
          stats.gzipServedCount += 1;
        },
      });
    } catch (err) {
      if (abortCtx.signal.aborted || isAbortError(err) || res.writableEnded || res.destroyed) {
        return;
      }
      stats.upstreamErrorsCount += 1;
      console.warn(
        `[Route:NEWS] Symbol news failed (${canonical}):`,
        err instanceof Error ? err.message : String(err)
      );
      writeErrorJson(
        req,
        res,
        503,
        {
          ok: false,
          code: 'NEWS_UNAVAILABLE',
          error: `News feeds for ${canonical} are temporarily unavailable.`,
          symbol: canonical,
        },
        { 'Retry-After': RETRY_AFTER_SEC }
      );
    } finally {
      abortCtx.detach();
    }
  }

  /**
   * Serves bounded multi-symbol watchlist news (`?symbols=NIFTY,RELIANCE,...`,
   * max 10 symbols) via pooled 3-worker execution with deduplication.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {string} rawSymbols
   * @param {{
   *   categories: string[],
   *   sinceHours: number | null,
   *   sinceMs: number | null,
   *   limit: number,
   *   wantsForce: boolean
   * }} opts
   */
  async function handleMultiSymbol(req, res, rawSymbols, opts) {
    const parsed = parseSymbolsParam(rawSymbols, MAX_MULTI_SYMBOLS);
    if (parsed.resolved.length === 0) {
      writeErrorJson(req, res, 400, {
        ok: false,
        code: 'NO_VALID_SYMBOLS',
        error: 'No valid tracked spot symbols provided in ?symbols= parameter.',
        unknown: parsed.unknown,
      });
      return;
    }

    const sortedKey = [...parsed.resolved].sort((a, b) => a.localeCompare(b)).join(',');
    const forceState = resolveForceRefresh(`news:multi:${sortedKey}`, opts.wantsForce);
    const perSymbolLimit = opts.categories.length > 0 || opts.sinceMs !== null
      ? 25
      : Math.min(20, opts.limit);
    const includeStale = opts.sinceHours !== null && opts.sinceHours > SYMBOL_RECENT_HOURS;

    const abortCtx = attachClientAbort(res);
    try {
      const outcomes = await runBoundedPool(
        parsed.resolved,
        async (sym) => {
          const meta = getInstrument(sym);
          const list = await fetchSymbolNewsFn(
            sym,
            meta?.name || '',
            perSymbolLimit,
            {
              signal: abortCtx.signal,
              forceRefresh: forceState.shouldForce,
              includeStale,
            }
          );
          return {
            symbol: sym,
            items: Array.isArray(list) ? list : [],
          };
        },
        {
          concurrency: MULTI_POOL_CONCURRENCY,
          signal: abortCtx.signal,
          stopOnAuthError: false,
        }
      );

      if (abortCtx.signal.aborted || res.writableEnded || res.destroyed) {
        return;
      }

      /** @type {Array<{ symbol: string, items: NewsItem[] }>} */
      const buckets = [];
      /** @type {string[]} */
      const failedSymbols = [];

      for (let i = 0; i < outcomes.length; i += 1) {
        const outcome = outcomes[i];
        const sym = parsed.resolved[i];
        if (outcome && outcome.ok) {
          buckets.push(outcome.value);
        } else {
          failedSymbols.push(sym);
        }
      }

      if (buckets.length === 0) {
        stats.upstreamErrorsCount += 1;
        writeErrorJson(
          req,
          res,
          503,
          {
            ok: false,
            code: 'NEWS_UNAVAILABLE',
            error: 'News feeds are temporarily unavailable for all requested symbols.',
            failedSymbols,
          },
          { 'Retry-After': RETRY_AFTER_SEC }
        );
        return;
      }

      const merged = mergeSymbolNewsBuckets(buckets);
      const items = filterNewsHeadlines(merged, {
        categories: opts.categories,
        sinceMs: opts.sinceMs,
        limit: opts.limit,
      });

      const feedStatus = getFeedStatusFn();
      const extraHeaders = forceState.throttled ? { 'X-Refresh-Throttled': '1' } : {};
      const filterTag =
        `s:${sortedKey}|c:${opts.categories.join(',')}|h:${opts.sinceHours ?? 'all'}|l:${opts.limit}`;
      const etag = buildContentEtag('multi', items, filterTag);

      const fetchedAt =
        typeof feedStatus?.lastPoolAt === 'number' && feedStatus.lastPoolAt > 0
          ? feedStatus.lastPoolAt
          : null;

      /** @type {Record<string, unknown>} */
      const payload = {
        schema: 1,
        mode: 'watchlist',
        date: getIstDateKey(),
        at: resolvePayloadTimestamp(items, fetchedAt),
        fetchedAt,
        status: failedSymbols.length > 0 ? 'partial' : 'complete',
        symbols: parsed.resolved,
        count: items.length,
        totalScanned: merged.length,
        limit: opts.limit,
        items,
      };

      if (opts.categories.length > 0) {
        payload.categories = opts.categories;
      }
      if (opts.sinceHours !== null) {
        payload.sinceHours = opts.sinceHours;
      }
      if (failedSymbols.length > 0) {
        payload.failedSymbols = failedSymbols;
      }
      if (parsed.unknown.length > 0) {
        payload.unknown = parsed.unknown;
      }
      if (parsed.truncated) {
        payload.truncated = true;
        payload.maxSymbols = MAX_MULTI_SYMBOLS;
      }

      stats.multiSymbolServedCount += 1;
      sendNewsResponse(req, res, {
        etag,
        payload,
        extraHeaders,
        on304: () => {
          stats.notModified304Count += 1;
        },
        onGzip: () => {
          stats.gzipServedCount += 1;
        },
      });
    } catch (err) {
      if (abortCtx.signal.aborted || isAbortError(err) || res.writableEnded || res.destroyed) {
        return;
      }
      stats.upstreamErrorsCount += 1;
      console.warn(
        '[Route:NEWS] Watchlist news failed:',
        err instanceof Error ? err.message : String(err)
      );
      writeErrorJson(
        req,
        res,
        503,
        {
          ok: false,
          code: 'NEWS_UNAVAILABLE',
          error: 'Watchlist news feeds are temporarily unavailable.',
        },
        { 'Retry-After': RETRY_AFTER_SEC }
      );
    } finally {
      abortCtx.detach();
    }
  }

  /**
   * Primary HTTP dispatcher for GET/HEAD:
   *   - `/api/news` (pool, `?sym=`, `?symbol=`, or `?symbols=`)
   *   - `/api/news/sources`
   *   - `/api/news/:symbol`
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {URL} [parsedUrl]
   */
  async function handleNews(req, res, parsedUrl) {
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
    const pathInfo = parseNewsRoutePath(url.pathname);

    if (pathInfo.route === 'unknown' || pathInfo.extraSegments) {
      writeErrorJson(req, res, 404, {
        ok: false,
        code: 'NOT_FOUND',
        error: 'Invalid news route path.',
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

    if (pathInfo.route === 'sources') {
      try {
        handleSources(req, res);
      } catch (err) {
        console.warn(
          '[Route:NEWS] Sources handler failed:',
          err instanceof Error ? err.message : String(err)
        );
        writeErrorJson(req, res, 500, {
          ok: false,
          code: 'NEWS_INTERNAL_ERROR',
          error: 'Unable to serve news source status at this moment.',
        });
      }
      return;
    }

    const catParsed = parseCategoriesParam(url.searchParams.get('category'));
    if (!catParsed.ok) {
      writeErrorJson(req, res, 400, {
        ok: false,
        code: 'INVALID_CATEGORY',
        error: catParsed.error,
        invalid: catParsed.invalid,
        allowed: NEWS_CATEGORIES,
      });
      return;
    }

    const sinceParsed = parseSinceHoursParam(url.searchParams.get('sinceHours'));
    if (!sinceParsed.ok) {
      writeErrorJson(req, res, 400, {
        ok: false,
        code: 'INVALID_SINCE_HOURS',
        error: sinceParsed.error,
      });
      return;
    }

    const rawSymbols = url.searchParams.get('symbols');
    const querySingleSym =
      (url.searchParams.get('symbol') || url.searchParams.get('sym') || '').trim();
    const isSingle = pathInfo.hasSegment || Boolean(querySingleSym);
    const isMulti = !pathInfo.hasSegment && rawSymbols !== null;

    const maxLimit = isSingle ? MAX_NEWS_LIMIT : MAX_MARKET_NEWS_LIMIT;
    const defaultLimit = isSingle ? DEFAULT_SYMBOL_LIMIT : DEFAULT_MARKET_LIMIT;
    const limitParsed = parseLimitParam(url.searchParams.get('limit'), defaultLimit, maxLimit);
    if (!limitParsed.ok) {
      writeErrorJson(req, res, 400, {
        ok: false,
        code: 'INVALID_LIMIT',
        error: limitParsed.error,
      });
      return;
    }

    const opts = {
      categories: catParsed.categories,
      sinceHours: sinceParsed.hours,
      sinceMs: sinceParsed.sinceMs,
      limit: limitParsed.value,
      wantsForce: isTruthyParam(url.searchParams.get('refresh')),
    };

    try {
      if (pathInfo.hasSegment) {
        await handleSingleSymbol(req, res, pathInfo.rawSymbol, opts);
        return;
      }
      if (isMulti) {
        await handleMultiSymbol(req, res, rawSymbols, opts);
        return;
      }
      if (querySingleSym) {
        await handleSingleSymbol(req, res, querySingleSym, opts);
        return;
      }
      await handleMarketPool(req, res, opts);
    } catch (err) {
      if (res.writableEnded || res.destroyed) {
        return;
      }
      console.warn(
        '[Route:NEWS] Unexpected handler failure:',
        err instanceof Error ? err.message : String(err)
      );
      writeErrorJson(req, res, 500, {
        ok: false,
        code: 'NEWS_INTERNAL_ERROR',
        error: 'Unable to serve news at this moment.',
      });
    }
  }

  /**
   * Returns factual /api/news throughput, compression & cooldown counters.
   */
  function getRouteStats() {
    return {
      ...stats,
      refreshCooldownMs: cooldownMs,
      cooldownKeysActive: refreshCooldowns.size,
      directFeedsCount: directFeedDescriptors.length,
    };
  }

  /**
   * Clears per-key refresh cooldown state on graceful server shutdown.
   */
  function destroy() {
    refreshCooldowns.clear();
  }

  return {
    handleNews,
    getRouteStats,
    destroy,
  };
}
