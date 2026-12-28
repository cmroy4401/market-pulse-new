// server/CONFIG.mjs
/**
 * ============================================================================
 * FILE: server/CONFIG.mjs — STEP 00 (FILE 01/18)
 * CENTRAL BACKEND CONFIGURATION, ENV VALIDATOR & RENDER/CLOUDFLARE SECURITY
 * ============================================================================
 *
 * Single Responsibility:
 *   Centralize fail-fast environment validation, zero-leak token access,
 *   multi-origin CORS & security header construction, Render proxy socket
 *   timeouts, Upstox v2/v3 endpoints/lookbacks, bounded concurrency caps,
 *   and UTC-offset IST market session resolvers.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  process.env (PORT, SERVER_PORT, HOST, NODE_ENV, CORS_ORIGIN,
 *              CACHE_DIR, MP_PROVIDER, UPSTOX_ACCESS_TOKEN,
 *              UPSTOX_MAX_REQUESTS_PER_SECOND, UPSTOX_MAX_WORKERS,
 *              UPSTOX_REQUEST_TIMEOUT_MS, UPSTOX_INSTRUMENTS_TIMEOUT_MS,
 *              SPECIAL_MARKET_DATES, MARKET_HOLIDAY_DATES)
 *   - Exports: CONFIG, getUpstoxToken, hasUpstoxToken, resolveCorsOrigin,
 *              buildSecurityHeaders, buildSseHeaders, getIstDateKey,
 *              getIstMinutesOfDay, isIstMarketSession, getV3LookbackDays,
 *              validateConfig
 *   - State:   Immutable deeply frozen configuration tree (zero runtime
 *              mutation; Upstox secret is never enumerable or serialized)
 *
 * Connected Modules:
 *   - server/INSTRUMENTS_DATA.mjs, server/ENGINE/MARKET_FILE.mjs, server/ENGINE/FLOW_ENGINE.mjs, server/ENGINE/NEWS_FEED.mjs
 *   - server/PROVIDERS/UPSTOX.mjs, server/PROVIDERS/INDEX.mjs
 *   - server/ROUTES/*.mjs (STATUS, QUOTES, STREAM, OPTIONS_ATM, MARKET,
 *     CANDLES, INSTRUMENTS, NEWS)
 *   - server/INDEX.mjs
 * ============================================================================
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);

const IST_OFFSET_MINUTES = 330;
const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60_000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WILDCARD_ORIGIN_RE = /^(https?):\/\/\*\.([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::(\d{1,5}))?$/i;

/**
 * Recursively freezes plain objects and arrays while skipping accessor
 * descriptors so lazy secret getters are never invoked during boot.
 *
 * @template T
 * @param {T} target
 * @returns {Readonly<T>}
 */
function deepFreeze(target) {
  if (target === null || typeof target !== 'object') {
    return target;
  }

  const names = Object.getOwnPropertyNames(target);
  for (const name of names) {
    const desc = Object.getOwnPropertyDescriptor(target, name);
    if (!desc || !('value' in desc)) {
      continue;
    }
    const val = desc.value;
    if (val !== null && typeof val === 'object' && !Object.isFrozen(val)) {
      deepFreeze(val);
    }
  }

  return Object.freeze(target);
}

/**
 * Reads an optional trimmed environment string without logging its value.
 *
 * @param {string} name
 * @returns {string}
 */
function optionalEnv(name) {
  const value = process.env[name];
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Validates a bounded positive integer environment variable with fail-fast errors.
 *
 * @param {string} name
 * @param {number} defaultValue
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function positiveInteger(name, defaultValue, min, max) {
  const raw = optionalEnv(name);
  if (!raw) {
    return defaultValue;
  }

  if (!/^\d+$/.test(raw)) {
    throw new Error(`[Config] ${name} must be a positive integer.`);
  }

  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`[Config] ${name} must be between ${min} and ${max}.`);
  }

  return value;
}

/**
 * Escapes regex metacharacters for safe wildcard origin matching.
 *
 * @param {string} value
 * @returns {string}
 */
function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Validates an ISO calendar date string (YYYY-MM-DD) including leap years.
 *
 * @param {string} value
 * @returns {boolean}
 */
function isValidIsoDate(value) {
  if (!ISO_DATE_RE.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/**
 * Parses a comma-separated list of YYYY-MM-DD calendar dates from env.
 *
 * @param {string} name
 * @returns {readonly string[]}
 */
function parseDateListEnv(name) {
  const raw = optionalEnv(name);
  if (!raw) {
    return Object.freeze([]);
  }

  /** @type {Set<string>} */
  const dates = new Set();
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    if (!isValidIsoDate(trimmed)) {
      throw new Error(`[Config] ${name} contains invalid YYYY-MM-DD date: "${trimmed}".`);
    }
    dates.add(trimmed);
  }

  return Object.freeze([...dates].sort());
}

/**
 * Resolves disk cache directory with optional Render Persistent Disk override.
 *
 * @returns {string}
 */
function resolveCacheDir() {
  const raw = optionalEnv('CACHE_DIR');
  if (!raw) {
    return path.join(ROOT_DIR, 'server', 'data');
  }
  if (/[\u0000-\u001f\u007f]/.test(raw)) {
    throw new Error('[Config] CACHE_DIR contains invalid control characters.');
  }
  return path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(ROOT_DIR, raw);
}

/**
 * Parses CORS_ORIGIN into exact origins and subdomain wildcard matchers
 * (supporting Cloudflare Pages production domains + *.pages.dev previews).
 *
 * @returns {{
 *   readonly allowAll: boolean,
 *   readonly primary: string,
 *   readonly origins: readonly string[],
 *   readonly exact: readonly string[],
 *   readonly patterns: readonly RegExp[]
 * }}
 */
function parseCorsConfig() {
  const raw = optionalEnv('CORS_ORIGIN');
  if (!raw || raw === '*') {
    return Object.freeze({
      allowAll: true,
      primary: '*',
      origins: Object.freeze(['*']),
      exact: Object.freeze([]),
      patterns: Object.freeze([]),
    });
  }

  /** @type {string[]} */
  const origins = [];
  /** @type {string[]} */
  const exact = [];
  /** @type {RegExp[]} */
  const patterns = [];
  /** @type {Set<string>} */
  const seen = new Set();

  for (const token of raw.split(',')) {
    const entry = token.trim();
    if (!entry) {
      continue;
    }
    if (entry === '*') {
      return Object.freeze({
        allowAll: true,
        primary: '*',
        origins: Object.freeze(['*']),
        exact: Object.freeze([]),
        patterns: Object.freeze([]),
      });
    }

    const wildcardMatch = WILDCARD_ORIGIN_RE.exec(entry);
    if (wildcardMatch) {
      const proto = wildcardMatch[1].toLowerCase();
      const baseHost = wildcardMatch[2].toLowerCase();
      const port = wildcardMatch[3] || '';
      if (port) {
        const portNum = Number(port);
        if (!Number.isSafeInteger(portNum) || portNum < 1 || portNum > 65535) {
          throw new Error(`[Config] CORS_ORIGIN invalid wildcard port: "${entry}".`);
        }
      }
      const normalized = `${proto}://*.${baseHost}${port ? `:${port}` : ''}`;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        origins.push(normalized);
        const portSuffix = port ? `:${escapeRegex(port)}` : '';
        patterns.push(
          new RegExp(
            `^${proto}:\\/\\/[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.${escapeRegex(baseHost)}${portSuffix}$`,
            'i'
          )
        );
      }
      continue;
    }

    /** @type {URL} */
    let url;
    try {
      url = new URL(entry);
    } catch {
      throw new Error(`[Config] CORS_ORIGIN entry is not a valid origin: "${entry}".`);
    }

    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash ||
      entry === 'null'
    ) {
      throw new Error(
        `[Config] CORS_ORIGIN must contain origin(s) without path, query, hash, or auth: "${entry}".`
      );
    }

    const lowerOrigin = url.origin.toLowerCase();
    if (!seen.has(lowerOrigin)) {
      seen.add(lowerOrigin);
      origins.push(lowerOrigin);
      exact.push(lowerOrigin);
    }
  }

  if (origins.length === 0) {
    throw new Error('[Config] CORS_ORIGIN resolved to an empty allowlist.');
  }

  return Object.freeze({
    allowAll: false,
    primary: exact[0] || origins[0] || '',
    origins: Object.freeze(origins),
    exact: Object.freeze(exact),
    patterns: Object.freeze(patterns),
  });
}
/**
 * Lazily reads the Upstox OAuth access token directly from server environment.
 * Never falls back to VITE_* variables and never prints or exposes token values.
 *
 * @returns {string}
 */
export function getUpstoxToken() {
  return optionalEnv('UPSTOX_ACCESS_TOKEN');
}

/**
 * Checks whether a non-empty Upstox access token is configured on the server.
 *
 * @returns {boolean}
 */
export function hasUpstoxToken() {
  return getUpstoxToken().length > 0;
}

const ENV_MODE = optionalEnv('NODE_ENV') || 'development';
if (ENV_MODE !== 'development' && ENV_MODE !== 'production' && ENV_MODE !== 'test') {
  throw new Error('[Config] NODE_ENV must be development, production, or test.');
}

const SERVER_HOST = optionalEnv('HOST') || '0.0.0.0';
if (/\s/.test(SERVER_HOST)) {
  throw new Error('[Config] HOST must not contain whitespace.');
}

const PORT_ENV_KEY = optionalEnv('PORT') ? 'PORT' : 'SERVER_PORT';
const PROVIDER_ID = (optionalEnv('MP_PROVIDER') || 'upstox').toLowerCase();
if (PROVIDER_ID !== 'upstox') {
  throw new Error(`[Config] MP_PROVIDER "${PROVIDER_ID}" is not supported.`);
}

const CORS_SETTINGS = parseCorsConfig();
const SPECIAL_MARKET_DATES = parseDateListEnv('SPECIAL_MARKET_DATES');
const MARKET_HOLIDAY_DATES = parseDateListEnv('MARKET_HOLIDAY_DATES');
const SPECIAL_DATE_SET = new Set(SPECIAL_MARKET_DATES);
const HOLIDAY_DATE_SET = new Set(MARKET_HOLIDAY_DATES);

/** @type {Readonly<Record<string, number>>} */
const V3_LOOKBACK_DAYS = Object.freeze({
  '1minute': 30,
  '30minute': 90,
  day: 365,
  week: 1825,
  month: 3650,
});

const UPSTOX_CONFIG = {
  /**
   * Backward-compatible lazy accessor (converted to non-enumerable below).
   * Always prefer getUpstoxToken() in new modules.
   */
  get ACCESS_TOKEN() {
    return getUpstoxToken();
  },

  API_BASE: 'https://api.upstox.com',

  ENDPOINTS: {
    USER_PROFILE: '/v2/user/profile',
    MARKET_QUOTES: '/v2/market-quote/quotes',
    OPTION_CONTRACT: '/v2/option/contract',
    OPTION_CHAIN: '/v2/option/chain',
    HISTORICAL_CANDLE_V3: '/v3/historical-candle',
    INTRADAY_CANDLE_V3: '/v3/historical-candle/intraday',
    WS_AUTHORIZE_V3: '/v3/feed/market-data-feed/authorize',
    MARKET_HOLIDAYS: '/v2/market/holidays',
  },

  INSTRUMENTS_URLS: [
    'https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz',
    'https://assets.upstox.com/market-quote/instruments/exchange/BSE.json.gz',
  ],

  MAX_REQUESTS_PER_SECOND: positiveInteger(
    'UPSTOX_MAX_REQUESTS_PER_SECOND',
    10,
    1,
    50
  ),

  /**
   * Strict bounded worker pool cap (<= 4) to prevent Upstox 429 bursts
   * and stay well inside Render 512MB RAM limits.
   */
  MAX_WORKERS: positiveInteger(
    'UPSTOX_MAX_WORKERS',
    4,
    1,
    4
  ),

  REQUEST_TIMEOUT_MS: positiveInteger(
    'UPSTOX_REQUEST_TIMEOUT_MS',
    20_000,
    1_000,
    120_000
  ),

  INSTRUMENTS_DOWNLOAD_TIMEOUT_MS: positiveInteger(
    'UPSTOX_INSTRUMENTS_TIMEOUT_MS',
    60_000,
    5_000,
    300_000
  ),

  WS_SUB_CHUNK_SIZE: 50,
  WS_SUB_STAGGER_MS: 350,
  WS_RECONNECT_BASE_MS: 3_000,
  WS_RECONNECT_MAX_MS: 30_000,

  V3_LOOKBACK_DAYS,

  RETRY: {
    MAX_ATTEMPTS: 3,
    BASE_DELAY_MS: 350,
    MAX_DELAY_MS: 4_000,
    RETRYABLE_STATUSES: [408, 429, 500, 502, 503, 504],
    CIRCUIT_FAILURE_THRESHOLD: 8,
    CIRCUIT_COOLDOWN_MS: 30_000,
  },
};

// Enforce non-enumerable secret getter so JSON.stringify(CONFIG) and console.log never leak token.
Object.defineProperty(UPSTOX_CONFIG, 'ACCESS_TOKEN', {
  get: getUpstoxToken,
  enumerable: false,
  configurable: false,
});

/**
 * Immutable central backend configuration tree.
 * Safe for inspection/serialization because UPSTOX.ACCESS_TOKEN is non-enumerable.
 */
export const CONFIG = deepFreeze({
  ENV: ENV_MODE,
  IS_PROD: ENV_MODE === 'production',

  SERVER: {
    PORT: positiveInteger(PORT_ENV_KEY, 8787, 1, 65535),
    HOST: SERVER_HOST,
    CORS_ORIGIN: CORS_SETTINGS.allowAll ? '*' : CORS_SETTINGS.primary,
    CORS_ORIGINS: CORS_SETTINGS.origins,
    CORS_ALLOW_ALL: CORS_SETTINGS.allowAll,
    // Render load balancer keep-alive alignment (prevents intermittent 502 socket race).
    KEEP_ALIVE_TIMEOUT_MS: 65_000,
    HEADERS_TIMEOUT_MS: 66_000,
    REQUEST_TIMEOUT_MS: 30_000,
    SHUTDOWN_GRACE_MS: 5_000,
  },

  PATHS: {
    ROOT: ROOT_DIR,
    PUBLIC: path.join(ROOT_DIR, 'public'),
    CACHE_DIR: resolveCacheDir(),
    UNDERLYINGS_JSON: path.join(ROOT_DIR, 'public', 'underlyings.json'),
    BRAND_MANIFEST_JSON: path.join(ROOT_DIR, 'public', 'brand', 'underlyings', 'manifest.json'),
  },

  UPSTOX: UPSTOX_CONFIG,

  STREAM: {
    HEARTBEAT_INTERVAL_MS: 20_000,
    TICK_BATCH_FLUSH_MS: 50,
    MAX_CLIENTS: positiveInteger('SSE_MAX_CLIENTS', 200, 10, 2000),
  },

  TIMERS: {
    SNAPSHOT_UPDATE_MS: 60_000,
    ATM_OPTIONS_REFRESH_MS: 12_000,
    MARKET_CHAIN_REFRESH_MS: 60_000,
    DISK_PERSIST_MS: 30_000,
    INSTRUMENT_MASTER_TTL_MS: 6 * 60 * 60_000,
    PROVIDER_INIT_RETRY_MS: 5 * 60_000,
  },

  CACHE: {
    CANDLE_HISTORY_TTL_MS: 5 * 60_000,
    CANDLE_INTRADAY_TTL_MS: 3_000,
    CANDLE_MAX_ENTRIES: 400,
    CANDLE_MAX_INFLIGHT: 200,
    NEWS_POOL_TTL_MS: 5 * 60_000,
    NEWS_SYMBOL_TTL_MS: 15 * 60_000,
    NEWS_MAX_ENTRIES: 300,
    NEWS_MAX_XML_BYTES: 2_000_000,
    MARKET_CHAIN_TTL_MS: 55_000,
  },

  MARKET_SESSION: {
    IST_OFFSET_MINUTES,
    PRE_OPEN_START_MIN: 540,
    OPEN_MIN: 555,
    CLOSE_MIN: 930,
    SPECIAL_MARKET_DATES,
    HOLIDAY_DATES: MARKET_HOLIDAY_DATES,
  },

  PROVIDER: {
    ID: PROVIDER_ID,
    LABEL: 'Upstox',
  },
});
/**
 * Resolves the Access-Control-Allow-Origin value for a request Origin header.
 * Returns '*' when wildcard mode is active, the matched origin when allowed,
 * or null when a disallowed browser origin must be rejected.
 *
 * @param {string | undefined} requestOrigin
 * @returns {string | null}
 */
export function resolveCorsOrigin(requestOrigin) {
  if (CORS_SETTINGS.allowAll) {
    return '*';
  }

  const candidate = typeof requestOrigin === 'string' ? requestOrigin.trim() : '';
  if (!candidate) {
    return CORS_SETTINGS.primary || null;
  }

  const normalized = candidate.toLowerCase();
  if (CORS_SETTINGS.exact.includes(normalized)) {
    return candidate;
  }

  for (const pattern of CORS_SETTINGS.patterns) {
    if (pattern.test(candidate)) {
      return candidate;
    }
  }

  return null;
}

/**
 * Extracts normalized Origin header from an incoming Node HTTP request.
 *
 * @param {import('node:http').IncomingMessage | { headers?: Record<string, string | string[] | undefined> } | undefined} req
 * @returns {string}
 */
function readRequestOrigin(req) {
  const origin = req?.headers?.origin;
  return typeof origin === 'string' ? origin.trim() : '';
}

/**
 * Builds standard JSON API security + dynamic Cloudflare-safe CORS headers.
 * Always emits Vary: Origin when allowlist mode is enabled.
 *
 * @param {import('node:http').IncomingMessage | { headers?: Record<string, string | string[] | undefined> } | undefined} [req]
 * @param {Record<string, string>} [extraHeaders]
 * @returns {Record<string, string>}
 */
export function buildSecurityHeaders(req, extraHeaders) {
  const allowedOrigin = resolveCorsOrigin(readRequestOrigin(req));

  /** @type {Record<string, string>} */
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Accept, Authorization, If-None-Match, Last-Event-ID, X-Sync-Key',
    'Access-Control-Expose-Headers':
      'ETag, Retry-After, X-Refresh-Throttled, Content-Encoding',
  };

  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
  }

  if (!CORS_SETTINGS.allowAll) {
    headers.Vary = 'Origin';
  }

  if (extraHeaders && typeof extraHeaders === 'object') {
    for (const [key, value] of Object.entries(extraHeaders)) {
      if (typeof value === 'string') {
        headers[key] = value;
      }
    }
  }

  return headers;
}

/**
 * Builds Server-Sent Events (SSE) response headers safe for Render & Cloudflare proxies.
 *
 * @param {import('node:http').IncomingMessage | { headers?: Record<string, string | string[] | undefined> } | undefined} [req]
 * @returns {Record<string, string>}
 */
export function buildSseHeaders(req) {
  const allowedOrigin = resolveCorsOrigin(readRequestOrigin(req));

  /** @type {Record<string, string>} */
  const headers = {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Content-Type-Options': 'nosniff',
    'X-Accel-Buffering': 'no',
  };

  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
  }

  if (!CORS_SETTINGS.allowAll) {
    headers.Vary = 'Origin';
  }

  return headers;
}

/**
 * Returns the IST calendar date string (YYYY-MM-DD) using pure UTC+05:30 offset.
 * Independent of host OS timezone on Render or local machines.
 *
 * @param {number} [ms]
 * @returns {string}
 */
export function getIstDateKey(ms = Date.now()) {
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  return new Date(safeMs + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Returns elapsed minutes since IST midnight (0..1439) using pure UTC+05:30 math.
 *
 * @param {number} [ms]
 * @returns {number}
 */
export function getIstMinutesOfDay(ms = Date.now()) {
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  const ist = new Date(safeMs + IST_OFFSET_MS);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

const BUILTIN_HOLIDAY_DATE_SET = new Set([
  // 2026 NSE Equity & F&O weekday trading holidays
  '2026-01-26', '2026-03-03', '2026-03-26', '2026-03-31', '2026-04-03',
  '2026-04-14', '2026-05-01', '2026-05-28', '2026-06-26', '2026-09-14',
  '2026-10-02', '2026-10-20', '2026-11-10', '2026-11-24', '2026-12-25',
  // 2027 NSE Equity & F&O weekday trading holidays (NSE/FAOP/78112)
  '2027-01-26', '2027-03-10', '2027-03-22', '2027-03-26', '2027-04-14',
  '2027-04-15', '2027-04-19', '2027-05-17', '2027-06-16', '2027-10-29',
]);

/** @type {Readonly<Record<string, { openMin: number | null, closeMin: number | null }>>} */
const BUILTIN_SPECIAL_SESSION_WINDOWS = Object.freeze({
  '2026-02-01': Object.freeze({ openMin: 555, closeMin: 930 }),
  '2026-11-08': Object.freeze({ openMin: 1095, closeMin: 1155 }),
  // Diwali Laxmi Pujan Muhurat timings notified separately by NSE closer to Diwali.
  '2027-10-29': Object.freeze({ openMin: null, closeMin: null }),
});

/**
 * Checks if the supplied epoch timestamp falls inside Indian domestic market hours
 * (09:15 <= t < 15:30 IST), respecting built-in 2026-2027 NSE holidays,
 * special-session precedence (Budget Day & Diwali Muhurat evening hours),
 * and env overrides (`MARKET_HOLIDAY_DATES`, `SPECIAL_MARKET_DATES`).
 *
 * @param {number} [ms]
 * @returns {boolean}
 */
export function isIstMarketSession(ms = Date.now()) {
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  const dateKey = getIstDateKey(safeMs);

  const ist = new Date(safeMs + IST_OFFSET_MS);
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();

  // Special sessions take precedence over holiday exclusions (e.g. 2027-10-29 Diwali Muhurat).
  if (Object.hasOwn(BUILTIN_SPECIAL_SESSION_WINDOWS, dateKey)) {
    const win = BUILTIN_SPECIAL_SESSION_WINDOWS[dateKey];
    if (win.openMin === null || win.closeMin === null) {
      return false;
    }
    return minutes >= win.openMin && minutes < win.closeMin;
  }

  if (SPECIAL_DATE_SET.has(dateKey)) {
    return (
      minutes >= CONFIG.MARKET_SESSION.OPEN_MIN &&
      minutes < CONFIG.MARKET_SESSION.CLOSE_MIN
    );
  }

  if (HOLIDAY_DATE_SET.has(dateKey) || BUILTIN_HOLIDAY_DATE_SET.has(dateKey)) {
    return false;
  }

  const weekday = ist.getUTCDay();
  const isTradingWeekday = weekday >= 1 && weekday <= 5;
  if (!isTradingWeekday) {
    return false;
  }

  return (
    minutes >= CONFIG.MARKET_SESSION.OPEN_MIN &&
    minutes < CONFIG.MARKET_SESSION.CLOSE_MIN
  );
}

/**
 * Returns the configured Upstox v3 historical lookback window in days.
 *
 * @param {string} interval
 * @returns {number}
 */
export function getV3LookbackDays(interval) {
  const key = String(interval || '').trim().toLowerCase();
  if (Object.hasOwn(V3_LOOKBACK_DAYS, key)) {
    /** @type {Record<string, number>} */
    const table = V3_LOOKBACK_DAYS;
    return table[key];
  }
  return V3_LOOKBACK_DAYS['1minute'];
}

/**
 * Logs non-secret boot diagnostics and configuration safety warnings.
 * Never prints UPSTOX_ACCESS_TOKEN or raw secret values.
 */
export function validateConfig() {
  const corsMode = CONFIG.SERVER.CORS_ALLOW_ALL
    ? 'wildcard (*)'
    : `${CONFIG.SERVER.CORS_ORIGINS.length} allowed origin rule(s)`;

  console.log(
    `[Config] Env: ${CONFIG.ENV} | Bind: ${CONFIG.SERVER.HOST}:${CONFIG.SERVER.PORT} | ` +
    `Workers: ${CONFIG.UPSTOX.MAX_WORKERS} | Rate: ${CONFIG.UPSTOX.MAX_REQUESTS_PER_SECOND}/s | ` +
    `CORS: ${corsMode}.`
  );

  if (!hasUpstoxToken()) {
    console.warn(
      '[Config] UPSTOX_ACCESS_TOKEN is missing; live Upstox market feeds are unavailable.'
    );
  }

  if (optionalEnv('VITE_UPSTOX_ACCESS_TOKEN')) {
    console.warn(
      '[Config] Security warning: remove VITE_UPSTOX_ACCESS_TOKEN from environment to prevent frontend bundle exposure.'
    );
  }

  if (CONFIG.IS_PROD && CONFIG.SERVER.CORS_ALLOW_ALL) {
    console.warn(
      '[Config] Production CORS allows any origin (*). Set CORS_ORIGIN to your Cloudflare domain(s), e.g. "https://yourdomain.com,https://*.pages.dev".'
    );
  }
}
