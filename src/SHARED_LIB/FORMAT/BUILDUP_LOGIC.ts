// src/SHARED_LIB/FORMAT/BUILDUP_LOGIC.ts

/**
 * ============================================================================
 * INSTITUTIONAL BUILD-UP CLASSIFICATION ENGINE
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Fail-safe Price + Open Interest buildup classification,
 * unit-safe multi-timeframe noise floors (% vs ₹ tick floor), self-healing
 * percentage derivation, thin-book starting-OI guards, and O(1) directional
 * & positioning predicates.
 * Zero DOM, Zero React, Zero Unit-Mismatch Bugs, Pure O(1) Branching.
 * ============================================================================
 */

export type BuildUpCode =
  | 'LONG_BUILD'
  | 'SHORT_BUILD'
  | 'SHORT_COVER'
  | 'LONG_UNWIND'
  | 'NEUTRAL';

/** Backward-compatible type alias for Market Flow & Option Scanner modules. */
export type BuildUp = BuildUpCode;

/** Canonical display label matching DATA_HUB `BuildupType`. */
export type BuildUpDisplayLabel =
  | 'Long Buildup'
  | 'Short Buildup'
  | 'Short Covering'
  | 'Long Unwinding'
  | 'Neutral';

export type BuildUpWindow = '1m' | '5m' | '15m' | '30m' | '1h' | '1d' | 'live';

export interface BuildUpNoiseFloor {
  /** Minimum Open Interest change in percent (%) */
  readonly oiPct: number;
  /** Minimum Price change in percent (%) when percentage or prevPrice is known */
  readonly pricePct: number;
  /** Minimum absolute Rupee tick move (₹0.05 = 1 NSE F&O tick) when only raw priceChg is known */
  readonly minPriceAbs: number;
}

const NSE_MIN_TICK_INR = 0.05;

/**
 * Frozen multi-timeframe noise floors.
 * Separates percentage floors (`pricePct`) from absolute tick floors (`minPriceAbs`)
 * so raw Rupee changes are never mistakenly compared against percentage thresholds.
 */
export const BUILD_UP_NOISE_FLOOR: Readonly<
  Record<BuildUpWindow, BuildUpNoiseFloor>
> = Object.freeze({
  '1m': Object.freeze({
    oiPct: 0.5,
    pricePct: 1.0,
    minPriceAbs: NSE_MIN_TICK_INR,
  }),
  '5m': Object.freeze({
    oiPct: 1.0,
    pricePct: 0.5,
    minPriceAbs: NSE_MIN_TICK_INR,
  }),
  '15m': Object.freeze({
    oiPct: 1.0,
    pricePct: 0.5,
    minPriceAbs: NSE_MIN_TICK_INR,
  }),
  '30m': Object.freeze({
    oiPct: 2.0,
    pricePct: 0.5,
    minPriceAbs: NSE_MIN_TICK_INR,
  }),
  '1h': Object.freeze({
    oiPct: 2.0,
    pricePct: 0.5,
    minPriceAbs: NSE_MIN_TICK_INR,
  }),
  '1d': Object.freeze({
    oiPct: 2.0,
    pricePct: 0.5,
    minPriceAbs: NSE_MIN_TICK_INR,
  }),
  live: Object.freeze({
    oiPct: 2.0,
    pricePct: 0.5,
    minPriceAbs: NSE_MIN_TICK_INR,
  }),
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

const DISPLAY_LABEL_MAP: Readonly<Record<BuildUpCode, BuildUpDisplayLabel>> =
  Object.freeze({
    LONG_BUILD: 'Long Buildup',
    SHORT_BUILD: 'Short Buildup',
    SHORT_COVER: 'Short Covering',
    LONG_UNWIND: 'Long Unwinding',
    NEUTRAL: 'Neutral',
  });

function isUsable(val: number | undefined | null): val is number {
  return typeof val === 'number' && Number.isFinite(val);
}

/**
 * O(1) Fail-Safe Institutional Build-Up Classifier:
 * - Guards every numeric input against NaN/Infinity before threshold comparisons.
 * - Unit-Safe Price Floor: compares `pricePct` ONLY against true percentages
 *   (`priceChgPct` or derived from `prevPrice`), and uses `minPriceAbs` (₹0.05)
 *   when only raw currency delta (`priceChg`) is supplied.
 * - Self-Healing OI %: derives `oiChgPct` from `(oiChg / prevOi) * 100` if omitted.
 * - Handles newly opened contracts (`prevOi === 0`) and thin-book `minStartOi` guards.
 */
export function classifyBuildUp(
  priceChg: number,
  oiChg: number,
  oiChgPct?: number | null,
  prevOi?: number | null,
  timeframe: BuildUpWindow = 'live',
  priceChgPct?: number | null,
  minStartOi = 0,
  prevPrice?: number | null
): BuildUpCode {
  if (!isUsable(priceChg) || !isUsable(oiChg)) {
    return 'NEUTRAL';
  }
  if (priceChg === 0 || oiChg === 0) {
    return 'NEUTRAL';
  }

  const floor = BUILD_UP_NOISE_FLOOR[timeframe] ?? BUILD_UP_NOISE_FLOOR.live;

  // 1. Unit-Safe Price Noise Floor Check (% vs ₹ tick floor)
  let resolvedPricePct: number | null = null;
  if (isUsable(priceChgPct)) {
    resolvedPricePct = Math.abs(priceChgPct);
  } else if (isUsable(prevPrice) && prevPrice > 0) {
    resolvedPricePct = (Math.abs(priceChg) / prevPrice) * 100;
  }

  if (resolvedPricePct !== null) {
    if (resolvedPricePct < floor.pricePct) {
      return 'NEUTRAL';
    }
  } else if (Math.abs(priceChg) < floor.minPriceAbs) {
    return 'NEUTRAL';
  }

  const safeMinOi = isUsable(minStartOi) && minStartOi > 0 ? minStartOi : 0;

  // 2. Freshly opened contract (0 starting OI, positive new OI added)
  if (prevOi === 0 && oiChg > 0) {
    if (safeMinOi > 0 && oiChg < safeMinOi) {
      return 'NEUTRAL';
    }
    return priceChg > 0 ? 'LONG_BUILD' : 'SHORT_BUILD';
  }

  // 3. Thin-book starting OI guard
  if (safeMinOi > 0 && isUsable(prevOi) && prevOi < safeMinOi) {
    return 'NEUTRAL';
  }

  // 4. Resolve or derive OI % change and apply OI noise floor
  let resolvedOiPct: number | null = null;
  if (isUsable(oiChgPct) && (oiChgPct !== 0 || oiChg === 0)) {
    resolvedOiPct = Math.abs(oiChgPct);
  } else if (isUsable(prevOi) && prevOi > 0) {
    resolvedOiPct = (Math.abs(oiChg) / prevOi) * 100;
  }

  if (resolvedOiPct === null || resolvedOiPct < floor.oiPct) {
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
  code: BuildUpCode | string | null | undefined
): boolean {
  const canonical = typeof code === 'string' ? normalizeBuildUpCode(code) : code;
  return canonical === 'LONG_BUILD' || canonical === 'SHORT_COVER';
}

/** Returns true for bearish positioning (Short build-up or Long unwinding). */
export function isBearishBuildUp(
  code: BuildUpCode | string | null | undefined
): boolean {
  const canonical = typeof code === 'string' ? normalizeBuildUpCode(code) : code;
  return canonical === 'SHORT_BUILD' || canonical === 'LONG_UNWIND';
}

/** Returns true when fresh positions are opening (OI rising: LB / SB). */
export function isFreshBuildUp(
  code: BuildUpCode | string | null | undefined
): boolean {
  const canonical = typeof code === 'string' ? normalizeBuildUpCode(code) : code;
  return canonical === 'LONG_BUILD' || canonical === 'SHORT_BUILD';
}

/** Returns true when existing positions are closing (OI falling: SC / LU). */
export function isUnwindingBuildUp(
  code: BuildUpCode | string | null | undefined
): boolean {
  const canonical = typeof code === 'string' ? normalizeBuildUpCode(code) : code;
  return canonical === 'SHORT_COVER' || canonical === 'LONG_UNWIND';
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

/**
 * O(1) Converter mapping any BuildUpCode or alias string into DATA_HUB's
 * canonical `BuildupType` display string ('Long Buildup', 'Short Covering', etc.).
 */
export function toBuildUpDisplayLabel(
  input: BuildUpCode | string | null | undefined
): BuildUpDisplayLabel {
  const canonical = normalizeBuildUpCode(input);
  return DISPLAY_LABEL_MAP[canonical];
}