/**
 * Provider registry for Market Pulse.
 * Wired strictly to the live Upstox provider (no demo/recorded/archive).
 */
import { createUpstoxProvider } from './upstox.mjs';

export const PROVIDERS = {
  upstox: createUpstoxProvider,
};

/**
 * Create the active market data provider for the given instrument universe.
 * @param {Array<{ symbol: string, name: string, instrumentKey: string, isIndex?: boolean }>} universe
 * @param {string} [id]
 */
export function createProvider(universe, id = process.env.MP_PROVIDER || 'upstox') {
  const key = String(id || 'upstox').trim().toLowerCase();
  const create = PROVIDERS[key];
  if (!create) {
    throw new Error(`Unknown provider "${key}". Supported: ${Object.keys(PROVIDERS).join(', ')}.`);
  }
  return create(universe);
}
