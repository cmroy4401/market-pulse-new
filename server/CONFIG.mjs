/**
 * ============================================================================
 * FILE: server/CONFIG.mjs
 * STEP 01/16 — CENTRAL BACKEND CONFIGURATION & ENVIRONMENT VALIDATOR
 * ============================================================================
 * Single Responsibility: Centralizes, normalizes, validates, and freezes all
 * backend environment variables, server ports, CORS policies, timeout limits,
 * and filesystem paths.
 *
 * Benchmarked Patterns:
 *   1. 12-Factor App Methodology: Strict config-code isolation.
 *   2. AWS SDK v3 Client Config: Deep immutable freeze (Object.freeze) and
 *      isolated credential boundaries.
 *
 * 100% Spot & Option Chain only. Zero Futures data. Zero external links/credits.
 * ============================================================================
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const PORT = Number(process.env.PORT || process.env.SERVER_PORT) || 8787;
const HOST = (process.env.HOST || '0.0.0.0').trim();
const CORS_ORIGIN = (process.env.CORS_ORIGIN || '*').trim();
const PROVIDER_ID = (process.env.MP_PROVIDER || 'upstox').toLowerCase().trim();

// Upstox OAuth Access Token (strictly isolated on server side)
const UPSTOX_ACCESS_TOKEN = (
  process.env.UPSTOX_ACCESS_TOKEN ||
  process.env.VITE_UPSTOX_ACCESS_TOKEN ||
  ''
).trim();

/**
 * Immutable backend runtime configuration tree.
 */
export const CONFIG = Object.freeze({
  ENV: process.env.NODE_ENV === 'production' ? 'production' : 'development',
  IS_PROD: process.env.NODE_ENV === 'production',

  SERVER: Object.freeze({
    PORT,
    HOST,
    CORS_ORIGIN,
  }),

  PATHS: Object.freeze({
    ROOT: ROOT_DIR,
    PUBLIC: path.join(ROOT_DIR, 'public'),
    UNDERLYINGS_JSON: path.join(ROOT_DIR, 'public', 'underlyings.json'),
    BRAND_MANIFEST_JSON: path.join(ROOT_DIR, 'public', 'brand', 'underlyings', 'manifest.json'),
  }),

  UPSTOX: Object.freeze({
    ACCESS_TOKEN: UPSTOX_ACCESS_TOKEN,
    API_BASE: 'https://api.upstox.com',
    INSTRUMENTS_URLS: Object.freeze([
      'https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz',
      'https://assets.upstox.com/market-quote/instruments/exchange/BSE.json.gz',
    ]),
    MAX_REQUESTS_PER_SECOND: 10,
    REQUEST_TIMEOUT_MS: 20_000,
    INSTRUMENTS_DOWNLOAD_TIMEOUT_MS: 60_000,
  }),

  STREAM: Object.freeze({
    HEARTBEAT_INTERVAL_MS: 20_000,
    TICK_BATCH_FLUSH_MS: 50,
  }),

  TIMERS: Object.freeze({
    SNAPSHOT_UPDATE_MS: 60_000,
    ATM_OPTIONS_REFRESH_MS: 20_000,
    MARKET_CHAIN_REFRESH_MS: 60_000,
  }),

  PROVIDER: Object.freeze({
    ID: PROVIDER_ID,
    LABEL: 'Upstox',
  }),
});

/**
 * Startup sanity check and diagnostic logger called by `server/INDEX.mjs`.
 */
export function validateConfig() {
  console.log(`[Config] Starting server in ${CONFIG.ENV.toUpperCase()} mode.`);
  console.log(`[Config] Bound address: http://${CONFIG.SERVER.HOST}:${CONFIG.SERVER.PORT}`);

  if (!CONFIG.UPSTOX.ACCESS_TOKEN) {
    console.warn('\n⚠️  [Config Warning] UPSTOX_ACCESS_TOKEN is missing in server environment.');
    console.warn('⚠️  [Config Warning] WebSocket feed and live REST calls will operate in disconnected mode.\n');
  } else if (CONFIG.UPSTOX.ACCESS_TOKEN.length < 50) {
    console.warn('\n⚠️  [Config Warning] UPSTOX_ACCESS_TOKEN appears suspiciously short. Ensure full OAuth JWT token is set.\n');
  } else {
    console.log('[Config] Upstox access token loaded.');
  }

  if (CONFIG.SERVER.CORS_ORIGIN === '*') {
    console.warn('[Config Warning] CORS_ORIGIN is set to "*". In production, set your specific frontend domain.');
  }
}