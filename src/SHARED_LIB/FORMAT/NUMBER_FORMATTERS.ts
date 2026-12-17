// src/SHARED_LIB/FORMAT/NUMBER_FORMATTERS.ts

/**
 * ============================================================================
 * INSTITUTIONAL NUMBER FORMATTING ENGINE
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: High-frequency, zero-allocation number formatters for
 * Spot Prices, Tick-Snapped Prices, Option Greeks, Strikes/Levels, Option OI,
 * Implied Volatility, Percentages, R-Multiples, and INR Capital/Risk metrics.
 * Zero DOM, Zero React, Zero Fake-Zero Fallbacks, Zero Negative-Zero Glitches.
 * ============================================================================
 */

export type GreekKind = 'delta' | 'gamma' | 'theta' | 'vega' | 'rho' | 'iv';

const EM_DASH = '—';
const TRUE_MINUS = '−'; // U+2212 for crisp tabular column alignment

/**
 * Pre-instantiated no-grouping formatters (0 to 4 decimal places) to eliminate
 * Garbage Collection (GC) pauses during 60fps tick updates.
 * UX Rule: Market prices, strikes, and chain metrics never carry commas.
 */
const FIXED_DP_FORMATTERS: readonly Intl.NumberFormat[] = Object.freeze([
  new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
    useGrouping: false,
  }),
  new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    useGrouping: false,
  }),
  new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: false,
  }),
  new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
    useGrouping: false,
  }),
  new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
    useGrouping: false,
  }),
]);

/**
 * Pre-instantiated Indian grouping formatters for Rupee Capital & Risk displays.
 */
const INR_FORMATTERS: readonly Intl.NumberFormat[] = Object.freeze([
  new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
    useGrouping: true,
  }),
  new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    useGrouping: true,
  }),
  new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: true,
  }),
]);

const GREEK_DECIMALS: Readonly<Record<Exclude<GreekKind, 'iv'>, number>> =
  Object.freeze({
    delta: 3,
    gamma: 4,
    theta: 2,
    vega: 2,
    rho: 2,
  });

function isValidNumber(val: number | undefined | null): val is number {
  return typeof val === 'number' && Number.isFinite(val);
}

function clampDecimals(decimals: number, max = 4): number {
  if (!Number.isFinite(decimals)) return 2;
  return Math.max(0, Math.min(max, Math.floor(decimals)));
}

/**
 * Rounds |value| to `decimals` places and returns normalized non-negative zero
 * to eliminate `-0` / `-0.00` visual glitches.
 */
function roundFixedAbs(absVal: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(absVal * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Integer-shifted decimal mantissa scaling so binary IEEE-754 midpoints
 * (e.g. 555000 / 1e5 = 5.549999...) round to exact decimal midpoints (5.6L)
 * and unit seams (99.997L) promote cleanly to 1.00Cr.
 */
function unitMantissa(abs: number, unit: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(abs / (unit / factor)) / factor;
}

function trimTrailingZeros(fixedStr: string): string {
  return fixedStr.replace(/\.?0+$/, '');
}

/**
 * Universal Compact Formatter (Thousands as K, Lakhs as L, Crores as Cr).
 * Supports 0 to 4 decimal places for sub-1000 values (e.g. Option Greeks).
 */
export function fmtNum(
  num: number | undefined | null,
  decimals = 2
): string {
  if (!isValidNumber(num)) return EM_DASH;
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

  const dp = clampDecimals(decimals, 4);
  const rounded = roundFixedAbs(absNum, dp);
  if (rounded === 0) return '0';
  return `${sign}${FIXED_DP_FORMATTERS[dp].format(rounded)}`;
}

/**
 * Open Interest Formatter:
 * Keeps 2 decimals for Lakhs (e.g. 11.44L) and promotes seamlessly to Crore at 1e7.
 */
export function fmtOiLakh(num: number | undefined | null): string {
  if (!isValidNumber(num)) return EM_DASH;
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

  const rounded = Math.round(abs);
  return rounded === 0 ? '0' : `${sign}${rounded}`;
}

/**
 * Compact Unit Formatter with space separator ("1.5 L", "2.4 Cr", "12.5 K").
 * Zero Fake Data Rule: Returns '—' when input is missing/invalid (never '0').
 */
export function compactUnits(units: number | undefined | null): string {
  if (!isValidNumber(units)) return EM_DASH;
  if (units === 0) return '0';

  const abs = Math.abs(units);
  const sign = units < 0 ? '-' : '';

  if (abs >= 1_000) {
    if (abs < 100_000) {
      const k = unitMantissa(abs, 1_000, 1);
      if (k < 100) return `${sign}${trimTrailingZeros(k.toFixed(1))} K`;
    }
    if (abs < 10_000_000) {
      const l = unitMantissa(abs, 100_000, 2);
      if (l < 100) return `${sign}${trimTrailingZeros(l.toFixed(2))} L`;
    }
    const cr = unitMantissa(abs, 10_000_000, 2);
    return `${sign}${trimTrailingZeros(cr.toFixed(2))} Cr`;
  }

  const rounded = Math.round(abs);
  return rounded === 0 ? '0' : `${sign}${rounded}`;
}

/**
 * Signed Compact Unit Formatter for OI Additions / Volume Deltas ("+1.25 L", "−40.5 K", "0").
 * Uses true Unicode minus (U+2212) and returns '—' on missing/invalid inputs.
 */
export function signedCompactUnits(units: number | undefined | null): string {
  if (!isValidNumber(units)) return EM_DASH;
  if (units === 0) return '0';

  const body = compactUnits(Math.abs(units));
  if (body === EM_DASH || body === '0') return body;
  return `${units < 0 ? TRUE_MINUS : '+'}${body}`;
}

/**
 * Strict 2-decimal formatter for Spot Prices, Option Premiums, Entry, SL, and Targets.
 * Eliminates negative-zero ("-0.00") output.
 */
export function fmtPrice(price: number | undefined | null): string {
  if (!isValidNumber(price)) return EM_DASH;
  const rounded = roundFixedAbs(Math.abs(price), 2);
  const sign = price < 0 && rounded > 0 ? '-' : '';
  return `${sign}${FIXED_DP_FORMATTERS[2].format(rounded)}`;
}

/**
 * Tick-Size Precision Formatter:
 * Snaps prices to exact exchange tick increments (default NSE ₹0.05) before formatting.
 */
export function fmtTickPrice(
  price: number | undefined | null,
  tickSize = 0.05,
  decimals = 2
): string {
  if (!isValidNumber(price)) return EM_DASH;
  const dp = clampDecimals(decimals, 4);
  const safeTick =
    isValidNumber(tickSize) && tickSize > 0 ? tickSize : 0.05;

  const snapped = Math.round(price / safeTick) * safeTick;
  const rounded = roundFixedAbs(Math.abs(snapped), dp);
  const sign = snapped < 0 && rounded > 0 ? '-' : '';
  return `${sign}${FIXED_DP_FORMATTERS[dp].format(rounded)}`;
}

/**
 * Strict 0-decimal formatter for Market Levels (Strikes, Spot Anchors, Max Pain).
 * Never compacts or inserts grouping commas.
 */
export function fmtLevel(level: number | undefined | null): string {
  if (!isValidNumber(level)) return EM_DASH;
  const rounded = Math.round(Math.abs(level));
  const sign = level < 0 && rounded > 0 ? '-' : '';
  return `${sign}${FIXED_DP_FORMATTERS[0].format(rounded)}`;
}

/**
 * Implied Volatility (IV) Formatter.
 * Always returns 2 decimals with '%' for positive IV; '—' for non-positive/missing values.
 */
export function fmtIv(iv: number | undefined | null): string {
  if (!isValidNumber(iv) || iv <= 0) return EM_DASH;
  return `${FIXED_DP_FORMATTERS[2].format(iv)}%`;
}

/**
 * Signed Implied Volatility Change Formatter in vol points.
 * Uses true Unicode minus (U+2212) and renders rounded zero unsigned.
 */
export function fmtIvChange(delta: number | undefined | null): string {
  if (!isValidNumber(delta)) return EM_DASH;
  const rounded = roundFixedAbs(Math.abs(delta), 2);
  const digits = FIXED_DP_FORMATTERS[2].format(rounded);
  if (rounded === 0) return `${digits} pts`;
  return `${delta < 0 ? TRUE_MINUS : '+'}${digits} pts`;
}

/**
 * Option Greek Formatter:
 * - delta: 3 decimals (e.g. "+0.524", "−0.480")
 * - gamma: 4 decimals (e.g. "0.0018")
 * - theta / vega / rho: 2 decimals (e.g. "−14.25", "+12.40")
 * - iv: delegates to `fmtIv`
 */
export function fmtGreek(
  value: number | undefined | null,
  kind: GreekKind,
  signed = kind === 'delta' || kind === 'theta'
): string {
  if (kind === 'iv') return fmtIv(value);
  if (!isValidNumber(value)) return EM_DASH;

  const dp = GREEK_DECIMALS[kind] ?? 2;
  const rounded = roundFixedAbs(Math.abs(value), dp);
  const digits = FIXED_DP_FORMATTERS[dp].format(rounded);

  if (rounded === 0) return digits;
  if (value < 0) return `${TRUE_MINUS}${digits}`;
  return signed ? `+${digits}` : digits;
}

/**
 * Signed/Unsigned Percentage Formatter (e.g. "+1.45%", "−0.82%", "0.00%").
 * Uses true Unicode minus (U+2212) and pre-instantiated formatters.
 */
export function fmtPct(
  pct: number | undefined | null,
  decimals = 2,
  signed = true
): string {
  if (!isValidNumber(pct)) return EM_DASH;
  const dp = clampDecimals(decimals, 4);
  const rounded = roundFixedAbs(Math.abs(pct), dp);
  const digits = FIXED_DP_FORMATTERS[dp].format(rounded);

  if (rounded === 0) return `${digits}%`;
  if (!signed) return `${pct < 0 ? TRUE_MINUS : ''}${digits}%`;
  return `${pct < 0 ? TRUE_MINUS : '+'}${digits}%`;
}

/**
 * Signed Points / Delta Formatter (e.g. "+24.50", "−12.10", "0.00").
 */
export function fmtSigned(
  value: number | undefined | null,
  decimals = 2
): string {
  if (!isValidNumber(value)) return EM_DASH;
  const dp = clampDecimals(decimals, 4);
  const rounded = roundFixedAbs(Math.abs(value), dp);
  const digits = FIXED_DP_FORMATTERS[dp].format(rounded);

  if (rounded === 0) return digits;
  return `${value < 0 ? TRUE_MINUS : '+'}${digits}`;
}

/**
 * R-Multiple Formatter for Backtester, Journal & AI Agents (e.g. "+2.20R", "−1.00R", "0.00R").
 */
export function fmtR(
  rValue: number | undefined | null,
  decimals = 2,
  signed = true
): string {
  if (!isValidNumber(rValue)) return EM_DASH;
  const dp = clampDecimals(decimals, 3);
  const rounded = roundFixedAbs(Math.abs(rValue), dp);
  const digits = FIXED_DP_FORMATTERS[dp].format(rounded);

  if (rounded === 0) return `${digits}R`;
  if (!signed) return `${rValue < 0 ? TRUE_MINUS : ''}${digits}R`;
  return `${rValue < 0 ? TRUE_MINUS : '+'}${digits}R`;
}

/**
 * Cached Indian Rupee (INR) Currency Formatter for Capital, Margin, P&L & Risk displays.
 */
export function fmtInr(
  amount: number | undefined | null,
  decimals = 0,
  signed = false
): string {
  if (!isValidNumber(amount)) return EM_DASH;
  const dp = clampDecimals(decimals, 2);
  const rounded = roundFixedAbs(Math.abs(amount), dp);
  const digits = INR_FORMATTERS[dp].format(rounded);

  if (rounded === 0) return `₹${digits}`;
  if (amount < 0) return `${TRUE_MINUS}₹${digits}`;
  return signed ? `+₹${digits}` : `₹${digits}`;
}

/**
 * Compact Indian Rupee (INR) Formatter ("₹1.25 Cr", "₹14.5 L", "₹25.0 K").
 */
export function fmtInrCompact(
  amount: number | undefined | null,
  signed = false
): string {
  if (!isValidNumber(amount)) return EM_DASH;
  if (amount === 0) return '₹0';

  const abs = Math.abs(amount);
  const prefix = amount < 0 ? `${TRUE_MINUS}₹` : signed ? '+₹' : '₹';

  if (abs >= 1_000) {
    if (abs < 100_000) {
      const k = unitMantissa(abs, 1_000, 1);
      if (k < 100) return `${prefix}${trimTrailingZeros(k.toFixed(1))} K`;
    }
    if (abs < 10_000_000) {
      const l = unitMantissa(abs, 100_000, 2);
      if (l < 100) return `${prefix}${trimTrailingZeros(l.toFixed(2))} L`;
    }
    const cr = unitMantissa(abs, 10_000_000, 2);
    return `${prefix}${trimTrailingZeros(cr.toFixed(2))} Cr`;
  }

  const rounded = Math.round(abs);
  if (rounded === 0) return '₹0';
  return `${prefix}${INR_FORMATTERS[0].format(rounded)}`;
}