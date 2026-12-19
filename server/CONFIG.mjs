/**
 * ============================================================================
 * FILE: server/CONFIG.mjs
 * CENTRAL BACKEND CONFIGURATION & ENVIRONMENT VALIDATOR
 * ============================================================================
 *
 * Single Responsibility:
 *   Backend ke environment variables, server settings, local file paths,
 *   provider configuration aur timing constants ko ek jagah define karna.
 *
 * Security Rules:
 *   - Access token sirf server-side UPSTOX_ACCESS_TOKEN se read hota hai.
 *   - VITE_UPSTOX_ACCESS_TOKEN ko token fallback ki tarah use nahi kiya jata.
 *   - Token value logs mein print nahi hoti.
 *
 * Data Rules:
 *   - Is file mein koi market price, quote ya option-chain data generate
 *     nahi hota.
 *   - Official API aur instrument-master endpoints provider aur flow engine
 *     ke use ke liye configure kiye jaate hain.
 *
 * Compatibility:
 *   - Existing CAPITAL server files ke CONFIG property names preserve hain.
 *   - PORT hosting platform se mil sakta hai; local default 8787 hai.
 * ============================================================================
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Current file ke location se project root determine karte hain.
 *
 * Expected structure:
 *   project-root/
 *   ├── public/
 *   └── server/
 *       └── CONFIG.mjs
 *
 * Isse process kis working directory se start hua hai, us par paths
 * depend nahi karte.
 */
const ROOT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);

/**
 * Optional environment variable read karta hai.
 *
 * - String value ho toh surrounding whitespace remove karta hai.
 * - Missing variable ke liye empty string return karta hai.
 * - Secret ki value yahan ya caller mein log nahi ki jaati.
 *
 * @param {string} name
 * @returns {string}
 */
function optionalEnv(name) {
  const value = process.env[name];

  return typeof value === 'string'
    ? value.trim()
    : '';
}

/**
 * Optional integer setting validate karta hai.
 *
 * - Variable missing ho toh declared default use hota hai.
 * - Supplied value integer aur allowed range mein honi chahiye.
 * - Invalid value ko silently kisi aur number mein convert nahi karta.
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
    throw new Error(
      `[Config] ${name} must be an integer.`
    );
  }

  const value = Number(raw);

  if (
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  ) {
    throw new Error(
      `[Config] ${name} must be between ${min} and ${max}.`
    );
  }

  return value;
}

/**
 * CORS_ORIGIN ko validate aur normalize karta hai.
 *
 * Supported configuration:
 *   - Empty / missing value: wildcard, existing behavior ke liye.
 *   - "*": wildcard.
 *   - Ek HTTP ya HTTPS origin.
 *
 * Important:
 *   - Multiple comma-separated origins is version mein supported nahi hain.
 *   - Path, query, fragment aur embedded credentials allowed nahi hain.
 *   - Production mein wildcard ki jagah trusted frontend origin rakhein.
 *
 * @returns {string}
 */
function corsOrigin() {
  const raw = optionalEnv('CORS_ORIGIN');

  if (!raw || raw === '*') {
    return '*';
  }

  let url;

  try {
    url = new URL(raw);
  } catch {
    throw new Error(
      '[Config] CORS_ORIGIN must be one valid origin or *.'
    );
  }

  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    raw === 'null'
  ) {
    throw new Error(
      '[Config] CORS_ORIGIN must be one valid origin without a path.'
    );
  }

  return url.origin;
}

/**
 * Runtime environment.
 *
 * NODE_ENV missing ho toh development mode use hota hai.
 * Supplied value supported modes mein se honi chahiye.
 */
const env = optionalEnv('NODE_ENV') || 'development';

if (
  !['development', 'production', 'test'].includes(env)
) {
  throw new Error(
    '[Config] NODE_ENV must be development, production, or test.'
  );
}

/**
 * Server listening host.
 *
 * Default 0.0.0.0 server ko configured network interface par
 * listen karne deta hai. Hosting environment HOST supply kare
 * toh wahi value use hoti hai.
 */
const host = optionalEnv('HOST') || '0.0.0.0';

if (/\s/.test(host)) {
  throw new Error(
    '[Config] HOST must not contain whitespace.'
  );
}

/**
 * Port selection priority:
 *
 *   1. PORT        — normally hosting platform supply karta hai.
 *   2. SERVER_PORT — optional local/server configuration.
 *   3. 8787        — local default.
 */
const rawPort = optionalEnv('PORT')
  ? 'PORT'
  : 'SERVER_PORT';

/**
 * Active provider selection.
 *
 * Abhi CAPITAL server ki provider factory mein Upstox registered hai.
 * Unsupported provider silently select karne ke bajaye error diya jata hai.
 */
const provider = (
  optionalEnv('MP_PROVIDER') || 'upstox'
).toLowerCase();

if (provider !== 'upstox') {
  throw new Error(
    '[Config] MP_PROVIDER is not supported.'
  );
}

/**
 * Immutable backend configuration tree.
 *
 * Object.freeze top-level object aur yahan defined nested objects/array
 * ko accidental reassignment se protect karta hai.
 *
 * Note:
 *   Access token runtime memory mein provider use ke liye available hota
 *   hai. Is CONFIG object ko HTTP response ya frontend bundle mein
 *   kabhi serialize/export nahi karna hai.
 */
export const CONFIG = Object.freeze({
  /**
   * Runtime mode and production flag.
   */
  ENV: env,

  IS_PROD: env === 'production',

  /**
   * HTTP server address and CORS configuration.
   */
  SERVER: Object.freeze({
    PORT: positiveInteger(
      rawPort,
      8787,
      1,
      65535
    ),

    HOST: host,

    CORS_ORIGIN: corsOrigin(),
  }),

  /**
   * Local project paths used by backend modules.
   *
   * CACHE_DIR is used for server-side disk snapshots.
   * Public catalogue/manifest paths point to existing project assets.
   */
  PATHS: Object.freeze({
    ROOT: ROOT_DIR,

    PUBLIC: path.join(
      ROOT_DIR,
      'public'
    ),

    CACHE_DIR: path.join(
      ROOT_DIR,
      'server',
      'data'
    ),

    UNDERLYINGS_JSON: path.join(
      ROOT_DIR,
      'public',
      'underlyings.json'
    ),

    BRAND_MANIFEST_JSON: path.join(
      ROOT_DIR,
      'public',
      'brand',
      'underlyings',
      'manifest.json'
    ),
  }),

  /**
   * Provider connection configuration.
   *
   * ACCESS_TOKEN:
   *   Sirf backend environment se read hota hai. Missing token ke saath
   *   configuration load ho sakti hai, lekin live data available nahi hoga.
   *
   * API_BASE:
   *   API origin hai; individual provider methods apna versioned path
   *   is origin ke aage append karte hain.
   *
   * INSTRUMENTS_URLS:
   *   Official exchange-wise instrument-master files ke addresses.
   *
   * MAX_REQUESTS_PER_SECOND:
   *   Existing shared throttler ke liye per-second setting. Ye setting
   *   akeli longer-window rate limits enforce nahi karti.
   */
  UPSTOX: Object.freeze({
    ACCESS_TOKEN: optionalEnv(
      'UPSTOX_ACCESS_TOKEN'
    ),

    API_BASE: 'https://api.upstox.com',

    INSTRUMENTS_URLS: Object.freeze([
      'https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz',
      'https://assets.upstox.com/market-quote/instruments/exchange/BSE.json.gz',
    ]),

    MAX_REQUESTS_PER_SECOND: positiveInteger(
      'UPSTOX_MAX_REQUESTS_PER_SECOND',
      10,
      1,
      50
    ),

    REQUEST_TIMEOUT_MS: positiveInteger(
      'UPSTOX_REQUEST_TIMEOUT_MS',
      20_000,
      100,
      120_000
    ),

    INSTRUMENTS_DOWNLOAD_TIMEOUT_MS: positiveInteger(
      'UPSTOX_INSTRUMENTS_TIMEOUT_MS',
      60_000,
      100,
      300_000
    ),
  }),

  /**
   * SSE heartbeat and provider tick-batch timing.
   *
   * Actual stream behavior server aur route modules implement karte hain;
   * yahan sirf timing values define hoti hain.
   */
  STREAM: Object.freeze({
    HEARTBEAT_INTERVAL_MS: 20_000,

    TICK_BATCH_FLUSH_MS: 50,
  }),

  /**
   * Existing server background refresh intervals.
   *
   * Individual jobs ki execution aur error handling server bootstrap
   * module ki responsibility hai.
   */
  TIMERS: Object.freeze({
    SNAPSHOT_UPDATE_MS: 60_000,

    ATM_OPTIONS_REFRESH_MS: 20_000,

    MARKET_CHAIN_REFRESH_MS: 60_000,
  }),

  /**
   * Active provider identity for the provider factory and status output.
   */
  PROVIDER: Object.freeze({
    ID: provider,

    LABEL: 'Upstox',
  }),
});

/**
 * Startup diagnostics.
 *
 * Structural configuration validation module load ke time hoti hai.
 * Ye function non-secret startup information aur configuration warnings
 * log karta hai.
 *
 * Important:
 *   - Token ki value log nahi hoti.
 *   - VITE_ warning sirf is server process ke environment ko dekh sakti hai;
 *     alag frontend deployment environment ko nahi.
 *   - Token present hone se uski validity ya live connection confirm nahi hoti.
 */
export function validateConfig() {
  console.log(
    `[Config] Environment: ${CONFIG.ENV}; port: ${CONFIG.SERVER.PORT}.`
  );

  if (!CONFIG.UPSTOX.ACCESS_TOKEN) {
    console.warn(
      '[Config] UPSTOX_ACCESS_TOKEN is missing; live data is unavailable.'
    );
  }

  if (optionalEnv('VITE_UPSTOX_ACCESS_TOKEN')) {
    console.warn(
      '[Config] Remove VITE_UPSTOX_ACCESS_TOKEN: frontend variables may be exposed.'
    );
  }

  if (CONFIG.SERVER.CORS_ORIGIN === '*') {
    console.warn(
      '[Config] CORS allows any origin. Configure a trusted origin for production.'
    );
  }
}