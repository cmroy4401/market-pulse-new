/**
 * ============================================================================
 * FILE: server/PROVIDERS/INDEX.mjs
 * STEP 07/16 — PROVIDER REGISTRY & FACTORY BARREL
 * ============================================================================
 * Single Responsibility: Provider registry and factory layer.
 * Instantiates the active market data provider based on environment configuration.
 *
 * Benchmarked Patterns:
 *   1. CCXT Exchange Factory Pattern: Pluggable, decoupled provider registry.
 *   2. Immutable Provider Map: Sealed provider catalogue (Object.freeze).
 * ============================================================================
 */

import { CONFIG } from '../CONFIG.mjs';
import { createUpstoxProvider } from './UPSTOX.mjs';

/**
 * Supported market data provider factory map.
 */
export const PROVIDERS = Object.freeze({
  upstox: createUpstoxProvider,
});

/**
 * Creates the active market data provider for the given instrument universe.
 * @param {Array<{ symbol: string, name: string, instrumentKey: string, isIndex?: boolean }>} universe
 * @param {string} [id]
 */
export function createProvider(universe, id = CONFIG.PROVIDER.ID) {
  const key = String(id || 'upstox').trim().toLowerCase();
  const providerFactory = PROVIDERS[key];

  if (!providerFactory) {
    throw new Error(
      `Unknown data provider "${key}". Supported providers: ${Object.keys(PROVIDERS).join(', ')}.`
    );
  }

  return providerFactory(universe);
}

export * from './UPSTOX.mjs';