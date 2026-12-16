/**
 * ============================================================================
 * FILE: server/CONFIG.mjs
 * CENTRAL CONFIGURATION & ENVIRONMENT VALIDATION (12-Factor App Pattern)
 * ============================================================================
 * Single Responsibility: Validates, normalizes, and safely seals all backend 
 * environment variables during the Node boot process.
 * Eliminates scattered "process.env" calls, creating a strict Single Source 
 * of Truth (SSoT).
 * ============================================================================
 */

const PORT = Number(process.env.PORT || process.env.SERVER_PORT) || 8787;
const HOST = process.env.HOST || '0.0.0.0';
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';
const PROVIDER_ID = (process.env.MP_PROVIDER || 'upstox').toLowerCase().trim();

// Upstox token loading. Strict isolation to prevent leaking token scope.
const UPSTOX_TOKEN = process.env.UPSTOX_ACCESS_TOKEN || process.env.VITE_UPSTOX_ACCESS_TOKEN || '';

/** 
 * Strongly isolated & strictly immutable configuration mapping 
 */
export const CONFIG = Object.freeze({
  ENV: process.env.NODE_ENV === 'production' ? 'production' : 'development',
  SERVER: Object.freeze({
    PORT,
    HOST,
    CORS_ORIGIN,
  }),
  UPSTOX: Object.freeze({
    ACCESS_TOKEN: UPSTOX_TOKEN,
  }),
  PROVIDER: Object.freeze({
    ID: PROVIDER_ID,
  }),
});

/**
 * Diagnostics boot script called strictly by `server/INDEX.mjs`.
 * Non-blocking Fail-Fast mechanism for environment limits validation.
 */
export function validateConfig() {
  console.log(`[Config] Booting in ${CONFIG.ENV.toUpperCase()} environment on ${CONFIG.SERVER.HOST}:${CONFIG.SERVER.PORT}`);
  
  if (!CONFIG.UPSTOX.ACCESS_TOKEN) {
    console.warn('\n⚠️  [Config Warning] UPSTOX_ACCESS_TOKEN is missing from the environment!');
    console.warn('⚠️  [Config Warning] Broker stream endpoints and API requests will operate in disconnected/error mode.\n');
  } else if (CONFIG.UPSTOX.ACCESS_TOKEN.length < 50) {
    console.warn('\n⚠️  [Config Warning] UPSTOX_ACCESS_TOKEN appears suspiciously short. Ensure you deployed the correct OAuth JWT token.\n');
  } else {
    console.log('[Config] Upstox provider token mounted successfully.');
  }
  
  if (CONFIG.SERVER.CORS_ORIGIN === '*') {
    console.warn('⚠️  [Config Warning] CORS is globally unrestricted. Set CORS_ORIGIN to secure connections in production.');
  }
}