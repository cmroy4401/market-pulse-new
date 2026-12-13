// src/SHARED_LIB/FORMAT/BUILDUP_LOGIC.ts

/**
 * ============================================================================
 * INSTITUTIONAL BUILD-UP CLASSIFICATION ENGINE
 * Single Responsibility: Fail-safe Price + Open Interest buildup classification,
 * multi-timeframe noise floors, thin-book starting-OI guards, and O(1)
 * directional/positioning predicates.
 * Zero DOM, Zero React, Zero NaN Noise-Floor Bypass, Pure O(1) Branching.
 * ============================================================================
 */

export type BuildUpCode =
  | 'LONG_BUILD'
  | 'SHORT_BUILD'
  | 'SHORT_COVER'
  | 'LONG_UNWIND'
  | 'NEUTRAL';

/** Backward-compatible type alias for Market Flow & Option Scanner bridges. */
export type BuildUp = BuildUpCode;

export type BuildUpWindow = '1m' | '5m' | '15m' | '30m' | '1h' | '1d' | 'live';

export interface BuildUpNoiseFloor {
  readonly oiPct: number;
  readonly pricePct: number;
}

/**
 * Frozen multi-timeframe noise floors.
 * Moves strictly smaller than these percentage thresholds classify as 'NEUTRAL'
 * to filter out low-conviction intraday chop.
 */
export const BUILD_UP_NOISE_FLOOR: Readonly<
  Record<BuildUpWindow, BuildUpNoiseFloor>
> = Object.freeze({
  '1m': Object.freeze({ oiPct: 0.5, pricePct: 1.0 }),
  '5m': Object.freeze({ oiPct: 1.0, pricePct: 0.5 }),
  '15m': Object.freeze({ oiPct: 1.0, pricePct: 0.5 }),
  '30m': Object.freeze({ oiPct: 2.0, pricePct: 0.5 }),
  '1h': Object.freeze({ oiPct: 2.0, pricePct: 0.5 }),
  '1d': Object.freeze({ oiPct: 2.0, pricePct: 0.5 }),
  live: Object.freeze({ oiPct: 2.0, pricePct: 0.5 }),
});

const NORMALIZE_MAP: Readonly<Record<string, BuildUpCode>> = Object.freeze({
  LONG_BUILD: 'LONG_BUILD',
  'LONG BUILDUP': 'LONG_BUILD',
  'LONG BUILD-UP': 'LONG_BUILD',
  'LONG BUILD': 'LONG_BUILD',
  LB: 'LONG_BUILD',

  SHORT_BUILD: 'SHORT_BUILD',
  'SHORT BUILDUP': 'SHORT_BUILD',
  'SHORT BUILD-UP': 'SHORT_BUILD',
  'SHORT BUILD': 'SHORT_BUILD',
  SB: 'SHORT_BUILD',

  SHORT_COVER: 'SHORT_COVER',
  'SHORT COVERING': 'SHORT_COVER',
  'SHORT COVER': 'SHORT_COVER',
  SC: 'SHORT_COVER',

  LONG_UNWIND: 'LONG_UNWIND',
  'LONG UNWINDING': 'LONG_UNWIND',
  'LONG UNWIND': 'LONG_UNWIND',
  LU: 'LONG_UNWIND',

  NEUTRAL: 'NEUTRAL',
  'NO CLEAR PATTERN': 'NEUTRAL',
});

function isUsable(val: number | undefined | null): val is number {
  return typeof val === 'number' && Number.isFinite(val);
}

/**
 * O(1) Fail-Safe Institutional Build-Up Classifier:
 * - Guards every numeric input against NaN/Infinity before threshold comparisons
 * - Applies timeframe noise floors to both price and Open Interest changes
 * - Handles newly opened contracts (prevOi === 0) with price-floor protection
 * - Supports optional `minStartOi` thin-book guard to prevent tiny-base % distortion
 */
export function classifyBuildUp(
  priceChg: number,
  oiChg: number,
  oiChgPct: number,
  prevOi?: number,
  timeframe: BuildUpWindow = 'live',
  priceChgPct?: number,
  minStartOi = 0
): BuildUpCode {
  if (!isUsable(priceChg) || !isUsable(oiChg)) {
    return 'NEUTRAL';
  }
  if (priceChg === 0 || oiChg === 0) {
    return 'NEUTRAL';
  }

  const floor = BUILD_UP_NOISE_FLOOR[timeframe] ?? BUILD_UP_NOISE_FLOOR.live;
  const priceMetric = isUsable(priceChgPct)
    ? Math.abs(priceChgPct)
    : Math.abs(priceChg);

  // Price noise floor applies to all contracts (including fresh openings)
  if (priceMetric < floor.pricePct) {
    return 'NEUTRAL';
  }

  const safeMinOi =
    isUsable(minStartOi) && minStartOi > 0 ? minStartOi : 0;

  // Freshly opened contract (0 starting OI, positive new OI added)
  if (prevOi === 0 && oiChg > 0) {
    if (safeMinOi > 0 && oiChg < safeMinOi) {
      return 'NEUTRAL';
    }
    return priceChg > 0 ? 'LONG_BUILD' : 'SHORT_BUILD';
  }

  // Thin-book starting OI guard
  if (safeMinOi > 0 && isUsable(prevOi) && prevOi < safeMinOi) {
    return 'NEUTRAL';
  }

  // Strict NaN guard prevents IEEE-754 `Math.abs(NaN) < floor.oiPct === false` bypass
  if (!isUsable(oiChgPct) || Math.abs(oiChgPct) < floor.oiPct) {
    return 'NEUTRAL';
  }

  if (priceChg > 0) {
    return oiChg > 0 ? 'LONG_BUILD' : 'SHORT_COVER';
  }
  return oiChg > 0 ? 'SHORT_BUILD' : 'LONG_UNWIND';
}

/** Drop-in alias for Market Flow & Option Scanner modules. */
export const classify = classifyBuildUp;

/** Returns true for bullish positioning (Long build-up or Short covering). */
export function isBullishBuildUp(
  code: BuildUpCode | null | undefined
): boolean {
  return code === 'LONG_BUILD' || code === 'SHORT_COVER';
}

/** Returns true for bearish positioning (Short build-up or Long unwinding). */
export function isBearishBuildUp(
  code: BuildUpCode | null | undefined
): boolean {
  return code === 'SHORT_BUILD' || code === 'LONG_UNWIND';
}

/** Returns true when fresh positions are opening (OI rising: LB / SB). */
export function isFreshBuildUp(
  code: BuildUpCode | null | undefined
): boolean {
  return code === 'LONG_BUILD' || code === 'SHORT_BUILD';
}

/** Returns true when existing positions are closing (OI falling: SC / LU). */
export function isUnwindingBuildUp(
  code: BuildUpCode | null | undefined
): boolean {
  return code === 'SHORT_COVER' || code === 'LONG_UNWIND';
}

/**
 * O(1) Normalizer converting any canonical code, short code ('LB'), or display
 * label ('Long Buildup', 'Short covering') into a strict BuildUpCode.
 */
export function normalizeBuildUpCode(
  input: string | null | undefined
): BuildUpCode {
  if (!input) return 'NEUTRAL';
  const key = input.trim().toUpperCase().replace(/\s+/g, ' ');
  return NORMALIZE_MAP[key] ?? 'NEUTRAL';
}