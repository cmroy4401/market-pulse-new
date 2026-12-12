// src/SHARED_LIB/FORMAT/BUILDUP_LOGIC.ts

/**
 * ============================================================================
 * INSTITUTIONAL BUILD-UP CLASSIFICATION ENGINE
 * Single Responsibility: Determines Long/Short Buildup based on Price & OI Delta.
 * Zero DOM, HFT-Optimized Early-Exit Branching, Strict Readonly Thresholds.
 * ============================================================================
 */

/**
 * Core institutional build-up classifications.
 * Replaces loose strings with strict type union.
 */
export type BuildUpCode = 
  | 'LONG_BUILD' 
  | 'SHORT_BUILD' 
  | 'SHORT_COVER' 
  | 'LONG_UNWIND' 
  | 'NEUTRAL';

export type BuildUpWindow = '1m' | '5m' | '15m' | '1h' | '1d' | 'live';

/**
 * Pre-defined noise floors per timeframe.
 * If moves are smaller than these percentages, it is classified as 'NEUTRAL' 
 * to filter out standard market chop.
 * Typed as strictly readonly for V8 engine optimization.
 */
export const BUILD_UP_NOISE_FLOOR: Record<BuildUpWindow, { readonly oiPct: number; readonly pricePct: number }> = {
  '1m':   { oiPct: 0.5, pricePct: 1.0 },
  '5m':   { oiPct: 1.0, pricePct: 0.5 },
  '15m':  { oiPct: 1.0, pricePct: 0.5 },
  '1h':   { oiPct: 2.0, pricePct: 0.5 },
  '1d':   { oiPct: 2.0, pricePct: 0.5 },
  'live': { oiPct: 2.0, pricePct: 0.5 },
} as const;

/**
 * Safely validates if a metric is usable for math.
 */
function isUsable(val: number | undefined | null): val is number {
  return val !== undefined && val !== null && !Number.isNaN(val) && Number.isFinite(val);
}

/**
 * O(1) Classifies market direction based on Price and Open Interest (OI) changes.
 * Handles edge cases like new contracts (0 previous OI).
 */
export function classifyBuildUp(
  priceChg: number,
  oiChg: number,
  oiChgPct: number,
  prevOi?: number,
  timeframe: BuildUpWindow = 'live',
  priceChgPct?: number
): BuildUpCode {
  
  // Guard: New listed contracts with 0 previous OI but positive new OI
  if (prevOi === 0 && oiChg > 0) {
    if (priceChg > 0) return 'LONG_BUILD';
    if (priceChg < 0) return 'SHORT_BUILD';
    return 'NEUTRAL';
  }

  const hasPct = isUsable(priceChgPct);
  const priceMetric = hasPct ? Math.abs(priceChgPct) : Math.abs(priceChg);
  
  const floor = BUILD_UP_NOISE_FLOOR[timeframe];

  // HFT Early-Exit: Ignore chops inside the noise floor
  if (Math.abs(oiChgPct) < floor.oiPct || priceMetric < floor.pricePct) {
    return 'NEUTRAL';
  }

  // Branch-optimized Institutional Classification logic
  if (priceChg > 0) {
    return oiChg > 0 ? 'LONG_BUILD' : 'SHORT_COVER';
  }
  
  if (priceChg < 0) {
    return oiChg > 0 ? 'SHORT_BUILD' : 'LONG_UNWIND';
  }

  return 'NEUTRAL';
}