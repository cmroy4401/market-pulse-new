// server/ROUTES/CANDLES.mjs
/**
 * ============================================================================
 * FILE: server/ROUTES/CANDLES.mjs — STEP 00 (FILE 15/18)
 * /api/candles/history & /api/candles/intraday SPOT-ONLY V3 ROUTE HANDLER
 * ============================================================================
 *
 * Single Responsibility:
 *   Serve validated, spot-only Upstox v3 historical and intraday OHLCV candles
 *   through the pre-registered shared 'candles' O(1) LRU + SWR + singleflight
 *   cache store:
 *     - GET/HEAD /api/candles/history[/:symbol] (?symbol=, ?interval=, ?from=,
 *       ?to=, ?limit=, ?format=tuple|object, ?refresh=1)
 *     - GET/HEAD /api/candles/intraday[/:symbol] (?symbol=, ?interval=, ?limit=,
 *       ?format=tuple|object, ?refresh=1)
 *     - Strict 6-column spot-only normalization [tsMs, o, h, l, c, vol] (drops
 *       trailing derivatives OI column, sorts ascending, deduplicates tsMs,
 *       preserves null on missing volume, never fabricates bars).
 *     - Interval-specific IST lookback clamping and 3-tier session-aware TTLs
 *       (active intraday, today's history, and immutable past windows).
 *     - Weak ETag 304 validation (including live last-bar OHLCV signature),
 *       adaptive gzip (>= 1 KB), per-key ?refresh=1 cooldown, and client-
 *       disconnect AbortSignal propagation.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (CONFIG, getIstDateKey, hasUpstoxToken,
 *                isIstMarketSession)
 *              server/INSTRUMENTS_DATA.mjs (getInstrument,
 *                isSpotInstrumentKey, resolveInstrumentSymbol)
 *              server/UTILS/CACHE_STORE.mjs (CacheCapacityError,
 *                resolveSessionTtlMs, serverCacheRegistry)
 *              server/UTILS/HTTP_CLIENT.mjs (HttpClientError)
 *              server/PROVIDERS/UPSTOX.mjs (mapIntervalToV3)
 *              server/ROUTES/QUOTES.mjs (acceptsGzip, isEtagFresh)
 *              Injected runtime instances (provider, isShuttingDown)
 *   - Exports: MAX_CANDLE_LIMIT, DEFAULT_REFRESH_COOLDOWN_MS,
 *              INTERVAL_LOOKBACK_DAYS, isValidCalendarDate,
 *              parseCandlesRoutePath, resolveHistoryDateRange,
 *              normalizeSpotCandles, formatCandlesOutput, createCandlesRoute
 *   - State:   Shared 'candles' LRU/SWR store via serverCacheRegistry, bounded
 *              per-key refresh-cooldown Map (max 256 keys), and route counters.
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs, server/INSTRUMENTS_DATA.mjs,
 *              server/UTILS/CACHE_STORE.mjs, server/UTILS/HTTP_CLIENT.mjs,
 *              server/PROVIDERS/UPSTOX.mjs, server/ROUTES/QUOTES.mjs
 *   - Used by: server/INDEX.mjs
 * ============================================================================
 */

import { gzipSync } from 'node:zlib';
import {
  CONFIG,
  getIstDateKey,
  hasUpstoxToken,
  isIstMarketSession,
} from '../CONFIG.mjs';
import {
  getInstrument,
  isSpotInstrumentKey,
  resolveInstrumentSymbol,
} from '../INSTRUMENTS_DATA.mjs';
import {
  CacheCapacityError,
  resolveSessionTtlMs,
  serverCacheRegistry,
} from '../UTILS/CACHE_STORE.mjs';
import { HttpClientError } from '../UTILS/HTTP_CLIENT.mjs';
import { mapIntervalToV3 } from '../PROVIDERS/UPSTOX.mjs';
import { acceptsGzip, isEtagFresh } from './QUOTES.mjs';

export const MAX_CANDLE_LIMIT = 5_000;
export const DEFAULT_REFRESH_COOLDOWN_MS = 10_000;

const CANDLES_HISTORY_PREFIX = '/api/candles/history';
const CANDLES_INTRADAY_PREFIX = '/api/candles/intraday';
const DEFAULT_HISTORY_INTERVAL = 'day';
const DEFAULT_INTRADAY_INTERVAL = '5minute';

const INTRADAY_OPEN_TTL_MS = CONFIG.CACHE?.CANDLE_INTRADAY_TTL_MS ?? 25_000;
const INTRADAY_CLOSED_TTL_MS = 5 * 60_000;
const INTRADAY_SWR_MS = 60_000;

const TODAY_HISTORY_OPEN_TTL_MS = 60_000;
const TODAY_HISTORY_CLOSED_TTL_MS = 10 * 60_000;
const TODAY_HISTORY_SWR_MS = 120_000;

const IMMUTABLE_HISTORY_TTL_MS = Math.max(
  4 * 60 * 60_000,
  CONFIG.CACHE?.CANDLE_HISTORY_TTL_MS ?? 0
);
const IMMUTABLE_HISTORY_SWR_MS = 30 * 60_000;
const EMPTY_RESULT_TTL_MS = 60_000;

const GZIP_MIN_BYTES = 1_024;
const MAX_COOLDOWN_KEYS = 256;
const RETRY_AFTER_SEC = '3';
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/**
 * Conservative Upstox v3 historical lookback rules keyed by `${unit}:${interval}`.
 * Keeps requests within upstream API limits and Render payload budgets.
 *
 * @type {Readonly<Record<string, { readonly defaultDays: number, readonly maxDays: number }>>}
 */
export const INTERVAL_LOOKBACK_DAYS = Object.freeze({
  'minutes:1': Object.freeze({ defaultDays: 7, maxDays: 30 }),
  'minutes:3': Object.freeze({ defaultDays: 7, maxDays: 30 }),
  'minutes:5': Object.freeze({ defaultDays: 14, maxDays: 30 }),
  'minutes:15': Object.freeze({ defaultDays: 14, maxDays: 30 }),
  'minutes:30': Object.freeze({ defaultDays: 30, maxDays: 90 }),
  'hours:1': Object.freeze({ defaultDays: 30, maxDays: 90 }),
  'days:1': Object.freeze({ defaultDays: 365, maxDays: 1_095 }),
  'weeks:1': Object.freeze({ defaultDays: 1_825, maxDays: 3_650 }),
  'months:1': Object.freeze({ defaultDays: 1_825, maxDays: 3_650 }),
});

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

const IMMUTABLE_CACHE_HEADERS = Object.freeze({
  'Cache-Control': 'public, max-age=300, stale-while-revalidate=600',
});

/**
 * Canonical 6-column spot-only candle tuple: [tsMs, open, high, low, close, volume].
 *
 * @typedef {[number, number, number, number, number, number | null]} SpotCandleTuple
 */

/**
 * @typedef {{
 *   time: number,
 *   open: number,
 *   high: number,
 *   low: number,
 *   close: number,
 *   volume: number | null
 * }} SpotCandleObject
 */

/**
 * @typedef {'history' | 'intraday' | 'unknown'} CandlesRouteKind
 */

/**
 * @typedef {{
 *   route: CandlesRouteKind,
 *   hasSegment: boolean,
 *   rawSymbol: string,
 *   invalidEncoding: boolean,
 *   extraSegments: boolean
 * }} ParsedCandlesPath
 */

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
 * Converts unknown input into a rounded non-negative integer or null.
 * Preserves explicit 0 (e.g., index bars) and null when absent.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toNonNegativeInt(value) {
  const n = toFiniteNumber(value);
  if (n === null || n < 0) {
    return null;
  }
  return Math.round(n);
}

/**
 * Rounds a finite price value to 2 decimal places.
 *
 * @param {number} n
 * @returns {number}
 */
function round2(n) {
  return Math.round(n * 100) / 100;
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
    return new URL(req.url || CANDLES_HISTORY_PREFIX, 'http://localhost');
  } catch {
    return new URL(CANDLES_HISTORY_PREFIX, 'http://localhost');
  }
}

/**
 * Validates a real calendar date string in YYYY-MM-DD format.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidCalendarDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Shifts a validated YYYY-MM-DD calendar date by `deltaDays` in UTC (no DST drift).
 *
 * @param {string} dateStr
 * @param {number} deltaDays
 * @returns {string}
 */
function shiftCalendarDate(dateStr, deltaDays) {
  const parts = dateStr.split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

/**
 * Computes integer calendar day difference `(toDate - fromDate)`.
 *
 * @param {string} fromDate
 * @param {string} toDate
 * @returns {number}
 */
function diffCalendarDays(fromDate, toDate) {
  const a = Date.parse(`${fromDate}T00:00:00Z`);
  const b = Date.parse(`${toDate}T00:00:00Z`);
  return Math.round((b - a) / DAY_MS);
}

/**
 * Parses `/api/candles/{history|intraday}[/:symbol]` routes safely.
 *
 * @param {string} pathname
 * @returns {ParsedCandlesPath}
 */
export function parseCandlesRoutePath(pathname) {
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
  /** @type {Array<['history' | 'intraday', string]>} */
  const prefixes = [
    ['history', CANDLES_HISTORY_PREFIX],
    ['intraday', CANDLES_INTRADAY_PREFIX],
  ];

  for (const [route, prefix] of prefixes) {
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
 * Resolves and clamps a historical candle date range according to IST today
 * and interval-specific Upstox v3 lookback caps.
 *
 * @param {string} interval
 * @param {string | null | undefined} rawFrom
 * @param {string | null | undefined} rawTo
 * @param {number} [nowMs]
 * @returns {
 *   | {
 *       ok: true,
 *       fromDate: string,
 *       toDate: string,
 *       unit: string,
 *       v3Interval: string,
 *       clamped: boolean,
 *       defaultLookbackDays: number,
 *       maxLookbackDays: number,
 *       isPastImmutable: boolean
 *     }
 *   | {
 *       ok: false,
 *       code: string,
 *       error: string
 *     }
 * }
 */
export function resolveHistoryDateRange(interval, rawFrom, rawTo, nowMs = Date.now()) {
  const spec = mapIntervalToV3(interval, false);
  if (!spec) {
    return {
      ok: false,
      code: 'INVALID_INTERVAL',
      error: `Unsupported historical candle interval "${String(interval || '').slice(0, 24)}".`,
    };
  }

  const ruleKey = `${spec.unit}:${spec.interval}`;
  const rule = Object.hasOwn(INTERVAL_LOOKBACK_DAYS, ruleKey)
    ? INTERVAL_LOOKBACK_DAYS[ruleKey]
    : { defaultDays: 30, maxDays: 90 };

  const todayIst = getIstDateKey(nowMs);
  const fromInput = typeof rawFrom === 'string' ? rawFrom.trim() : '';
  const toInput = typeof rawTo === 'string' ? rawTo.trim() : '';

  if (toInput && !isValidCalendarDate(toInput)) {
    return {
      ok: false,
      code: 'INVALID_TO_DATE',
      error: 'Invalid "to" date format (expected YYYY-MM-DD).',
    };
  }
  if (fromInput && !isValidCalendarDate(fromInput)) {
    return {
      ok: false,
      code: 'INVALID_FROM_DATE',
      error: 'Invalid "from" date format (expected YYYY-MM-DD).',
    };
  }

  let clamped = false;
  let toDate = toInput || todayIst;
  if (toDate > todayIst) {
    toDate = todayIst;
    clamped = true;
  }

  let fromDate = fromInput || shiftCalendarDate(toDate, -rule.defaultDays);
  if (fromDate > toDate) {
    return {
      ok: false,
      code: 'INVALID_DATE_RANGE',
      error: `Start date (${fromDate}) must not be later than end date (${toDate}).`,
    };
  }

  const spanDays = diffCalendarDays(fromDate, toDate);
  if (spanDays > rule.maxDays) {
    fromDate = shiftCalendarDate(toDate, -rule.maxDays);
    clamped = true;
  }

  return {
    ok: true,
    fromDate,
    toDate,
    unit: spec.unit,
    v3Interval: spec.interval,
    clamped,
    defaultLookbackDays: rule.defaultDays,
    maxLookbackDays: rule.maxDays,
    isPastImmutable: toDate < todayIst,
  };
}

/**
 * Parses a candle timestamp (ISO-8601 string or Unix seconds/ms) to epoch ms.
 *
 * @param {unknown} rawTs
 * @returns {number | null}
 */
function parseCandleTimestampMs(rawTs) {
  if (typeof rawTs === 'string') {
    const trimmed = rawTs.trim();
    if (!trimmed) {
      return null;
    }
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric) && numeric > 0) {
        return Math.round(numeric < 1e12 ? numeric * 1_000 : numeric);
      }
      return null;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null;
  }

  if (typeof rawTs === 'number' && Number.isFinite(rawTs) && rawTs > 0) {
    return Math.round(rawTs < 1e12 ? rawTs * 1_000 : rawTs);
  }

  return null;
}

/**
 * Sanitizes upstream Upstox candle rows into ascending, deduplicated 6-column
 * spot-only tuples `[tsMs, open, high, low, close, volume]`.
 * Strictly strips derivatives OI (index 6), drops invalid/NaN/non-positive
 * bars, enforces `low <= open,close <= high`, and preserves null volume.
 *
 * @param {unknown} rawCandles
 * @param {{ limit?: number | null }} [options]
 * @returns {SpotCandleTuple[]}
 */
export function normalizeSpotCandles(rawCandles, { limit = null } = {}) {
  if (!Array.isArray(rawCandles) || rawCandles.length === 0) {
    return [];
  }

  /** @type {Map<number, SpotCandleTuple>} */
  const byTimestamp = new Map();

  for (const row of rawCandles) {
    if (!Array.isArray(row) || row.length < 5) {
      continue;
    }

    const tsMs = parseCandleTimestampMs(row[0]);
    const open = toPositive(row[1]);
    const rawHigh = toPositive(row[2]);
    const rawLow = toPositive(row[3]);
    const close = toPositive(row[4]);

    if (
      tsMs === null ||
      open === null ||
      rawHigh === null ||
      rawLow === null ||
      close === null
    ) {
      continue;
    }

    const high = Math.max(open, rawHigh, rawLow, close);
    const low = Math.min(open, rawHigh, rawLow, close);
    const volume = row.length >= 6 ? toNonNegativeInt(row[5]) : null;

    /** @type {SpotCandleTuple} */
    const tuple = [
      tsMs,
      round2(open),
      round2(high),
      round2(low),
      round2(close),
      volume,
    ];

    const existing = byTimestamp.get(tsMs);
    if (!existing) {
      byTimestamp.set(tsMs, tuple);
    } else if (
      volume !== null &&
      (existing[5] === null || volume >= existing[5])
    ) {
      byTimestamp.set(tsMs, tuple);
    }
  }

  if (byTimestamp.size === 0) {
    return [];
  }

  const sorted = [...byTimestamp.values()].sort((a, b) => a[0] - b[0]);

  if (typeof limit === 'number' && Number.isInteger(limit) && limit > 0) {
    return sorted.length > limit ? sorted.slice(-limit) : sorted;
  }

  return sorted;
}

/**
 * Formats canonical spot-only tuples as compact arrays (`'tuple'`) or keyed
 * objects (`'object'`) for chart and strategy consumers.
 *
 * @param {readonly SpotCandleTuple[]} tuples
 * @param {'tuple' | 'object'} [format]
 * @returns {readonly SpotCandleTuple[] | SpotCandleObject[]}
 */
export function formatCandlesOutput(tuples, format = 'tuple') {
  if (format !== 'object') {
    return tuples;
  }
  return tuples.map((bar) => ({
    time: bar[0],
    open: bar[1],
    high: bar[2],
    low: bar[3],
    close: bar[4],
    volume: bar[5],
  }));
}
/**
 * Builds a compact signature of the latest candle bar so active intraday bars
 * invalidate ETags immediately when OHLCV updates mid-minute, while unchanged
 * bars return 304 Not Modified.
 *
 * @param {readonly SpotCandleTuple[]} tuples
 * @returns {string}
 */
function buildLastBarSignature(tuples) {
  if (tuples.length === 0) {
    return 'empty';
  }
  const last = tuples[tuples.length - 1];
  return `${last[0]}-${last[4]}-${last[2]}-${last[3]}-${last[5] ?? 'n'}`;
}

/**
 * Parses optional `?limit=` query parameter bounded to `1..MAX_CANDLE_LIMIT`.
 *
 * @param {string | null} rawLimit
 * @returns {{ ok: true, value: number | null } | { ok: false, error: string }}
 */
function parseLimitParam(rawLimit) {
  if (rawLimit === null || rawLimit.trim() === '') {
    return { ok: true, value: null };
  }
  const trimmed = rawLimit.trim();
  if (!/^\d+$/.test(trimmed)) {
    return {
      ok: false,
      error: `Invalid "limit" parameter (expected integer 1..${MAX_CANDLE_LIMIT}).`,
    };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return {
      ok: false,
      error: `Invalid "limit" parameter (expected integer 1..${MAX_CANDLE_LIMIT}).`,
    };
  }
  return { ok: true, value: Math.min(MAX_CANDLE_LIMIT, parsed) };
}

/**
 * Parses optional `?format=` parameter (`tuple` default, or `object`).
 *
 * @param {string | null} rawFormat
 * @returns {{ ok: true, value: 'tuple' | 'object' } | { ok: false, error: string }}
 */
function parseFormatParam(rawFormat) {
  if (rawFormat === null || rawFormat.trim() === '') {
    return { ok: true, value: 'tuple' };
  }
  const key = rawFormat.trim().toLowerCase();
  if (key === 'tuple' || key === 'array') {
    return { ok: true, value: 'tuple' };
  }
  if (key === 'object' || key === 'obj') {
    return { ok: true, value: 'object' };
  }
  return {
    ok: false,
    error: 'Invalid "format" parameter (allowed: tuple, object).',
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
 * Writes a JSON candle payload with RFC 9110 weak ETag 304 support and
 * adaptive gzip compression (>= 1 KB, Vary: Accept-Encoding).
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {{
 *   etag: string,
 *   payload: Record<string, unknown>,
 *   cacheHeaders: Readonly<Record<string, string>>,
 *   extraHeaders?: Record<string, string>,
 *   on304?: () => void,
 *   onGzip?: () => void
 * }} options
 */
function sendCandleResponse(req, res, options) {
  if (res.writableEnded || res.destroyed) {
    return;
  }

  const extra = options.extraHeaders || {};

  if (isEtagFresh(req.headers['if-none-match'], options.etag)) {
    options.on304?.();
    res.writeHead(304, {
      ...options.cacheHeaders,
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
    ...options.cacheHeaders,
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
 * Creates the `/api/candles/history` and `/api/candles/intraday` route handler
 * wired to the shared pre-registered `'candles'` LRU + SWR cache store and the
 * active Upstox v3 provider.
 *
 * @param {{
 *   provider?: {
 *     historicalCandles?: (
 *       symbolOrKey: string,
 *       interval: string,
 *       toDate: string,
 *       fromDate: string,
 *       signal?: AbortSignal
 *     ) => Promise<unknown[]>,
 *     intradayCandles?: (
 *       symbolOrKey: string,
 *       interval: string,
 *       signal?: AbortSignal
 *     ) => Promise<unknown[]>,
 *     getStatus?: () => Record<string, unknown>
 *   } | null,
 *   isShuttingDown?: () => boolean,
 *   refreshCooldownMs?: number
 * }} [deps]
 */
export function createCandlesRoute(deps = {}) {
  const { provider = null, isShuttingDown } = deps;
  const cooldownMs = Math.max(
    1_000,
    Number.isFinite(deps.refreshCooldownMs)
      ? Math.floor(deps.refreshCooldownMs)
      : DEFAULT_REFRESH_COOLDOWN_MS
  );

  // Reuse the pre-registered shared 'candles' LRU store so /api/status tracks it.
  const candlesCache = serverCacheRegistry.getOrCreate('candles', {
    maxEntries: CONFIG.CACHE?.CANDLE_MAX_ENTRIES ?? 400,
    maxInflight: CONFIG.CACHE?.CANDLE_MAX_INFLIGHT ?? 200,
    defaultTtlMs: IMMUTABLE_HISTORY_TTL_MS,
    defaultSwrMs: IMMUTABLE_HISTORY_SWR_MS,
  });

  /** @type {Map<string, number>} */
  const refreshCooldowns = new Map();

  const stats = {
    requestsTotal: 0,
    historyServedCount: 0,
    intradayServedCount: 0,
    emptyResponsesCount: 0,
    notModified304Count: 0,
    gzipServedCount: 0,
    upstreamErrorsCount: 0,
    forceRefreshCount: 0,
    forceRefreshThrottledCount: 0,
    abortedClientsCount: 0,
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
   * Applies bounded per-key cooldown protection to explicit `?refresh=1` requests.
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
   * Translates upstream HTTP / cache capacity errors into honest status codes.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {unknown} err
   * @param {string} canonicalSymbol
   */
  function sendUpstreamError(req, res, err, canonicalSymbol) {
    stats.upstreamErrorsCount += 1;

    if (err instanceof HttpClientError) {
      const validErrStatus =
        Number.isInteger(err.status) && err.status >= 400 && err.status <= 599
          ? err.status
          : 503;
      const status =
        err.isAuthError || err.status === 401 || err.status === 403 ? 503 : validErrStatus;
      const code =
        err.code === 'NO_TOKEN'
          ? 'NO_UPSTOX_TOKEN'
          : err.isAuthError || err.status === 401 || err.status === 403
            ? 'TOKEN_EXPIRED'
            : err.code;
      const extraHeaders =
        status === 429 || status === 503 ? { 'Retry-After': RETRY_AFTER_SEC } : {};

      writeErrorJson(
        req,
        res,
        status,
        {
          ok: false,
          code,
          error: err.message,
          symbol: canonicalSymbol,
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
      '[Route:CANDLES] Upstream candle fetch failed:',
      err instanceof Error ? err.message : String(err)
    );
    writeErrorJson(
      req,
      res,
      503,
      {
        ok: false,
        code: 'CANDLES_UNAVAILABLE',
        error: `Spot candles for ${canonicalSymbol} are temporarily unavailable.`,
        symbol: canonicalSymbol,
      },
      { 'Retry-After': RETRY_AFTER_SEC }
    );
  }
  /**
   * Primary HTTP dispatcher for GET/HEAD:
   *   - `/api/candles/history` & `/api/candles/history/:symbol`
   *   - `/api/candles/intraday` & `/api/candles/intraday/:symbol`
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {URL} [parsedUrl]
   */
  async function handleCandles(req, res, parsedUrl) {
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
    const pathInfo = parseCandlesRoutePath(url.pathname);

    if (pathInfo.route === 'unknown' || pathInfo.extraSegments) {
      writeErrorJson(req, res, 404, {
        ok: false,
        code: 'NOT_FOUND',
        error: 'Invalid candles route path.',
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

    const rawSymbol = pathInfo.hasSegment
      ? pathInfo.rawSymbol
      : (url.searchParams.get('symbol') || '').trim();
    if (!rawSymbol) {
      writeErrorJson(req, res, 400, {
        ok: false,
        code: 'SYMBOL_REQUIRED',
        error: 'Provide a tracked spot symbol in the path or ?symbol= parameter.',
      });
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

    if (!isSpotInstrumentKey(meta.instrumentKey)) {
      writeErrorJson(req, res, 400, {
        ok: false,
        code: 'NON_SPOT_INSTRUMENT',
        error: 'Candles endpoint serves spot indices and equities only.',
      });
      return;
    }

    const formatParsed = parseFormatParam(url.searchParams.get('format'));
    if (!formatParsed.ok) {
      writeErrorJson(req, res, 400, {
        ok: false,
        code: 'INVALID_FORMAT',
        error: formatParsed.error,
      });
      return;
    }

    const limitParsed = parseLimitParam(url.searchParams.get('limit'));
    if (!limitParsed.ok) {
      writeErrorJson(req, res, 400, {
        ok: false,
        code: 'INVALID_LIMIT',
        error: limitParsed.error,
      });
      return;
    }

    const kind = pathInfo.route;
    const rawInterval =
      (url.searchParams.get('interval') || '').trim() ||
      (kind === 'intraday' ? DEFAULT_INTRADAY_INTERVAL : DEFAULT_HISTORY_INTERVAL);

    const spec = mapIntervalToV3(rawInterval, kind === 'intraday');
    if (!spec) {
      writeErrorJson(req, res, 400, {
        ok: false,
        code: 'INVALID_INTERVAL',
        error:
          kind === 'intraday'
            ? `Unsupported intraday interval "${rawInterval.slice(0, 24)}". Allowed: 1m, 3m, 5m, 15m, 30m, 1h.`
            : `Unsupported historical interval "${rawInterval.slice(0, 24)}".`,
      });
      return;
    }

    /** @type {ReturnType<typeof resolveHistoryDateRange> | null} */
    let historyRange = null;
    if (kind === 'history') {
      historyRange = resolveHistoryDateRange(
        rawInterval,
        url.searchParams.get('from'),
        url.searchParams.get('to')
      );
      if (!historyRange.ok) {
        writeErrorJson(req, res, 400, {
          ok: false,
          code: historyRange.code,
          error: historyRange.error,
        });
        return;
      }
    }

    const fetcherFn =
      kind === 'intraday' ? provider?.intradayCandles : provider?.historicalCandles;
    if (!provider || typeof fetcherFn !== 'function') {
      writeErrorJson(
        req,
        res,
        503,
        {
          ok: false,
          code: 'PROVIDER_UNAVAILABLE',
          error: 'Candle data provider is not available.',
        },
        { 'Retry-After': RETRY_AFTER_SEC }
      );
      return;
    }

    const todayIst = getIstDateKey();
    const rangeTag =
      kind === 'history' && historyRange && historyRange.ok
        ? `${historyRange.fromDate}_${historyRange.toDate}`
        : todayIst;

    // Share one cache key across ?format= and ?limit= variants to prevent duplicate Upstox calls.
    const cacheKey = `cdl:${kind}:${canonical}:${spec.unit}:${spec.interval}:${rangeTag}`;
    const existingMeta = candlesCache.peekWithMeta(cacheKey);
    if (!existingMeta.hit && !hasUpstoxToken()) {
      writeErrorJson(
        req,
        res,
        503,
        {
          ok: false,
          code: 'NO_UPSTOX_TOKEN',
          error: 'Upstox access token is not configured on the server.',
          date: todayIst,
        },
        { 'Retry-After': RETRY_AFTER_SEC }
      );
      return;
    }

    const forceState = resolveForceRefresh(
      cacheKey,
      isTruthyParam(url.searchParams.get('refresh'))
    );

    const isPastImmutable =
      kind === 'history' && historyRange !== null && historyRange.ok && historyRange.isPastImmutable;

    const ttlMs =
      kind === 'intraday'
        ? resolveSessionTtlMs({
            openTtlMs: INTRADAY_OPEN_TTL_MS,
            closedTtlMs: INTRADAY_CLOSED_TTL_MS,
          })
        : isPastImmutable
          ? IMMUTABLE_HISTORY_TTL_MS
          : resolveSessionTtlMs({
              openTtlMs: TODAY_HISTORY_OPEN_TTL_MS,
              closedTtlMs: TODAY_HISTORY_CLOSED_TTL_MS,
            });

    const swrMs =
      kind === 'intraday'
        ? INTRADAY_SWR_MS
        : isPastImmutable
          ? IMMUTABLE_HISTORY_SWR_MS
          : TODAY_HISTORY_SWR_MS;

    const tags = ['candles', `cdl:${kind}`, `sym:${canonical}`];

    // Propagate premature client disconnects to CACHE_STORE's ref-counted abort signal.
    const clientAbort = new AbortController();
    const onClientClose = () => {
      if (!res.writableEnded) {
        stats.abortedClientsCount += 1;
        clientAbort.abort();
      }
    };

    if (typeof res.once === 'function') {
      res.once('close', onClientClose);
    }

    try {
      const cached = await candlesCache.getOrLoad(
        cacheKey,
        async (signal) => {
          const rawRows =
            kind === 'intraday'
              ? await provider.intradayCandles(canonical, rawInterval, signal)
              : await provider.historicalCandles(
                  canonical,
                  rawInterval,
                  historyRange && historyRange.ok ? historyRange.toDate : todayIst,
                  historyRange && historyRange.ok ? historyRange.fromDate : todayIst,
                  signal
                );

          const normalized = normalizeSpotCandles(rawRows);
          const bundle = {
            fetchedAt: Date.now(),
            date: todayIst,
            candles: normalized,
          };

          // Cache empty responses (e.g., holiday/weekend) briefly only on cold misses to preserve stale SWR.
          if (normalized.length === 0 && !existingMeta.hit) {
            candlesCache.set(cacheKey, bundle, {
              ttlMs: EMPTY_RESULT_TTL_MS,
              swrMs: 0,
              tags,
            });
          }

          return bundle;
        },
        {
          ttlMs,
          swrMs,
          tags,
          forceRefresh: forceState.shouldForce,
          signal: clientAbort.signal,
          shouldCache: (val) =>
            Boolean(
              val &&
                typeof val === 'object' &&
                Array.isArray(/** @type {{ candles?: unknown }} */ (val).candles) &&
                /** @type {{ candles: unknown[] }} */ (val).candles.length > 0
            ),
        }
      );

      if (clientAbort.signal.aborted || res.writableEnded || res.destroyed) {
        return;
      }

      const fullTuples = cached.candles;
      const sliced =
        limitParsed.value !== null && fullTuples.length > limitParsed.value
          ? fullTuples.slice(-limitParsed.value)
          : fullTuples;

      const format = formatParsed.value;
      const lastBarSig = buildLastBarSignature(sliced);
      const etag =
        `W/"cdl-${kind}-${canonical}-${spec.unit}${spec.interval}-${rangeTag}-` +
        `${sliced.length}-${lastBarSig}-f${format === 'object' ? 'o' : 't'}"`;

      /** @type {Record<string, string>} */
      const extraHeaders = {};
      if (forceState.throttled) {
        extraHeaders['X-Refresh-Throttled'] = '1';
      }

      const cacheHeaders =
        isPastImmutable && sliced.length > 0 && !forceState.shouldForce
          ? IMMUTABLE_CACHE_HEADERS
          : LIVE_REVALIDATE_HEADERS;

      /** @type {Record<string, unknown>} */
      const payload = {
        schema: 1,
        kind,
        spotOnly: true,
        symbol: canonical,
        instrumentKey: meta.instrumentKey,
        interval: rawInterval.toLowerCase(),
        v3Unit: spec.unit,
        v3Interval: spec.interval,
        date: todayIst,
        at: cached.fetchedAt,
        marketOpen: isIstMarketSession(),
        format,
        columns: ['time', 'open', 'high', 'low', 'close', 'volume'],
        count: sliced.length,
        totalAvailable: fullTuples.length,
        candles: formatCandlesOutput(sliced, format),
      };

      if (kind === 'history' && historyRange && historyRange.ok) {
        payload.from = historyRange.fromDate;
        payload.to = historyRange.toDate;
        payload.clamped = historyRange.clamped;
        payload.maxLookbackDays = historyRange.maxLookbackDays;
      }

      if (kind === 'intraday') {
        stats.intradayServedCount += 1;
      } else {
        stats.historyServedCount += 1;
      }
      if (sliced.length === 0) {
        stats.emptyResponsesCount += 1;
      }

      sendCandleResponse(req, res, {
        etag,
        payload,
        cacheHeaders,
        extraHeaders,
        on304: () => {
          stats.notModified304Count += 1;
        },
        onGzip: () => {
          stats.gzipServedCount += 1;
        },
      });
    } catch (err) {
      if (clientAbort.signal.aborted || res.writableEnded || res.destroyed) {
        return;
      }
      if (err && typeof err === 'object' && /** @type {{ code?: string }} */ (err).code === 'ABORTED') {
        return;
      }
      sendUpstreamError(req, res, err, canonical);
    } finally {
      if (typeof res.removeListener === 'function') {
        res.removeListener('close', onClientClose);
      }
    }
  }

  /**
   * Returns factual /api/candles throughput and shared 'candles' LRU telemetry.
   */
  function getRouteStats() {
    return {
      ...stats,
      refreshCooldownMs: cooldownMs,
      cooldownKeysActive: refreshCooldowns.size,
      candlesCache: candlesCache.getStats(),
    };
  }

  /**
   * Clears local per-key cooldown state on graceful shutdown.
   * Shared 'candles' store teardown is managed centrally by serverCacheRegistry.
   */
  function destroy() {
    refreshCooldowns.clear();
  }

  return {
    handleCandles,
    getRouteStats,
    destroy,
  };
}
