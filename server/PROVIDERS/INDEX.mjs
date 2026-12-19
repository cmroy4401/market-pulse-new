/**
 * FILE: server/PROVIDERS/INDEX.mjs
 * STEP 07/16 — PROVIDER REGISTRY & FACTORY BARREL
 *
 * Selects a configured provider and creates it for a spot universe.
 *
 * Provider networking, credentials, rate limits and refresh remain
 * in UPSTOX.mjs.
 *
 * No automatic fallback to another provider or fabricated market data.
 */

import { CONFIG } from '../CONFIG.mjs';

import {
  createUpstoxProvider,
} from './UPSTOX.mjs';

/**
 * Add future providers explicitly.
 *
 * The current project supports Upstox only.
 */
export const PROVIDERS = Object.freeze({
  upstox: createUpstoxProvider,
});

/**
 * List only explicitly registered provider identifiers.
 */
export function listProviders() {
  return Object.keys(PROVIDERS);
}

/**
 * Instantiate the selected provider.
 *
 * @param {Array<{
 *   symbol: string,
 *   name?: string,
 *   instrumentKey: string,
 *   isIndex?: boolean
 * }>} universe
 *
 * @param {string} [id]
 * Provider ID; defaults to existing CONFIG.PROVIDER.ID.
 */
export function createProvider(
  universe,
  id = CONFIG.PROVIDER.ID
) {
  if (
    !Array.isArray(universe) ||
    universe.length === 0
  ) {
    throw new Error(
      '[Providers] A non-empty instrument universe is required.'
    );
  }

  if (
    typeof id !== 'string' ||
    !id.trim()
  ) {
    throw new Error(
      '[Providers] Provider ID must be a non-empty string.'
    );
  }

  const key = id
    .trim()
    .toLowerCase();

  /*
   * Only own properties are registered providers.
   *
   * Inherited names such as "constructor" and "toString"
   * must not be treated as provider factories.
   */
  if (!Object.hasOwn(PROVIDERS, key)) {
    throw new Error(
      `[Providers] Unknown provider "${key}". ` +
      `Supported: ${listProviders().join(', ')}.`
    );
  }

  return PROVIDERS[key](universe);
}

/**
 * Preserve the existing provider barrel exports.
 *
 * FLOW_ENGINE.mjs can continue importing upstoxThrottle here.
 */
export * from './UPSTOX.mjs';