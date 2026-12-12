// src/SHARED_LIB/FORMAT/NUMBER_FORMATTERS.ts

/**
 * ============================================================================
 * INSTITUTIONAL NUMBER FORMATTING ENGINE
 * Single Responsibility: Fast, zero-allocation number formatters for Prices, 
 * Options OI, Volatility, and Levels.
 * Zero DOM, Zero UI, Cached Intl.NumberFormat to prevent GC Pauses.
 * ============================================================================
 */

/**
 * Pre-instantiated formatters to completely eliminate Garbage Collection (GC)
 * lag during 60fps React renders. (Creating Intl.NumberFormat is expensive).
 * UX Rule: No digit grouping (commas) anywhere for faster cognitive parsing.
 */
const FORMATTER_0_DP = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0, useGrouping: false });
const FORMATTER_1_DP = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false });
const FORMATTER_2_DP = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });

/**
 * Safely calculates the mantissa for large numbers to prevent IEEE-754 
 * float rounding errors before applying `toFixed`.
 */
function unitMantissa(abs: number, unit: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(abs / (unit / f)) / f;
}

/**
 * Validates if a value is a strict, finite number.
 */
function isValidNumber(val: number | undefined | null): val is number {
  return val !== undefined && val !== null && !Number.isNaN(val) && Number.isFinite(val);
}

/**
 * Universal Compact Formatter (Thousands as K, Lakhs as L, Crores as Cr).
 * E.g. 150000 -> 1.5L
 */
export function fmtNum(num: number | undefined | null, decimals = 2): string {
  if (!isValidNumber(num)) return '—';
  if (num === 0) return '0';

  const absNum = Math.abs(num);
  const sign = num < 0 ? '-' : '';

  if (absNum >= 1_000) {
    if (absNum < 100_000) {
      const k = unitMantissa(absNum, 1_000, 1);
      if (k < 100) return `${sign}${k.toFixed(1)}K`;
    }
    if (absNum < 10_000_000) {
      const l = unitMantissa(absNum, 100_000, 1);
      if (l < 100) return `${sign}${l.toFixed(1)}L`;
    }
    return `${sign}${unitMantissa(absNum, 10_000_000, 2).toFixed(2)}Cr`;
  }
  
  if (decimals === 0) return `${sign}${FORMATTER_0_DP.format(absNum)}`;
  if (decimals === 1) return `${sign}${FORMATTER_1_DP.format(absNum)}`;
  return `${sign}${FORMATTER_2_DP.format(absNum)}`;
}

/**
 * Open Interest Formatter.
 * Specific rule: Keeps 2 decimals for Lakhs (e.g. 11.44L) and promotes to Crore at 1e7.
 */
export function fmtOiLakh(num: number | undefined | null): string {
  if (!isValidNumber(num)) return '—';
  if (num === 0) return '0';

  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';

  if (abs >= 1_000) {
    if (abs < 100_000) {
      const k = unitMantissa(abs, 1_000, 1);
      if (k < 100) return `${sign}${k.toFixed(1)}K`;
    }
    if (abs < 10_000_000) {
      const l = unitMantissa(abs, 100_000, 2);
      if (l < 100) return `${sign}${l.toFixed(2)}L`;
    }
    return `${sign}${unitMantissa(abs, 10_000_000, 2).toFixed(2)}Cr`;
  }
  
  return `${sign}${Math.round(abs)}`;
}

/**
 * Standard string rounding helper for large raw units without decimals.
 */
export function compactUnits(units: number | undefined | null): string {
  if (!isValidNumber(units) || units === 0) return '0';
  
  const abs = Math.abs(units);
  const sign = units < 0 ? '-' : '';
  
  if (abs >= 1e7) return `${sign}${(abs / 1e7).toFixed(2).replace(/\.?0+$/, '')} Cr`;
  if (abs >= 1e5) return `${sign}${(abs / 1e5).toFixed(2).replace(/\.?0+$/, '')} L`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1).replace(/\.?0+$/, '')} K`;
  
  return `${sign}${Math.round(abs)}`;
}

/**
 * Strict 2-decimal formatter for Trading Prices (LTP, Entry, StopLoss).
 */
export function fmtPrice(price: number | undefined | null): string {
  if (!isValidNumber(price)) return '—';
  return FORMATTER_2_DP.format(price);
}

/**
 * Strict 0-decimal formatter for Market Levels (Spot, Strikes, Max Pain).
 * Crucial: Prevents a 1550 point distance from reading as "1.6K pts".
 */
export function fmtLevel(level: number | undefined | null): string {
  if (!isValidNumber(level)) return '—';
  return FORMATTER_0_DP.format(Math.round(level));
}

/**
 * Implied Volatility (IV) Formatter.
 * Always returns exactly 2 decimals with a trailing '%' sign.
 */
export function fmtIv(iv: number | undefined | null): string {
  if (!isValidNumber(iv) || iv <= 0) return '—';
  return `${FORMATTER_2_DP.format(iv)}%`;
}

/**
 * Implied Volatility Change Formatter.
 * Explicitly signed with true minus (U+2212) rather than hyphen, appended with 'pts'.
 */
export function fmtIvChange(delta: number | undefined | null): string {
  if (!isValidNumber(delta)) return '—';
  
  const absDelta = Math.abs(delta);
  const digits = FORMATTER_2_DP.format(absDelta);
  
  if (Number(digits) === 0) return `${digits} pts`;
  return `${delta < 0 ? '−' : '+'}${digits} pts`;
}