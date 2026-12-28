// src/SHARED_LIB/FORMAT/NUMBER_FORMATTERS.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/FORMAT/NUMBER_FORMATTERS.ts — STEP 02 (FILE 04/37)
 * ZERO-THRASH INDIAN LOCALE, NSE TICK, OI LAKH, GREEK & DESK FORMATTERS
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide fast, deterministic, zero-dependency numeric formatting utilities
 *   tailored for Indian equity & F&O trading desks (NSE/BSE):
 *     - Flyweight `Intl.NumberFormat('en-IN')` cache eliminating hot-path GC
 *       pressure across 220+ live stock rows and 60fps HTML5 Canvas labels.
 *     - Strict finite-value guards (`null`/`undefined`/`NaN`/`±Infinity` ->
 *       `'—'`) and negative-zero (`-0.00`) elimination across every formatter.
 *     - Exact Indian Lakh/Crore scaling (`fmtOiLakh`, `fmtOiChangeLakh`,
 *       `fmtInr`, `fmtVolume`, `fmtGexCr`), NSE `₹0.05` tick-size quantization
 *       (`roundToTick`, `fmtTickPrice`), and clean level/strike formatting
 *       (`fmtLevel`, `fmtStrike`).
 *     - Institutional option precision (`fmtIv`, `fmtGreek` per-Greek decimals)
 *       and desk multipliers (`fmtPct`, `fmtR`).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  None (100% pure leaf module; safe in browser, Canvas, Web
 *              Workers, and Termux/Node tests).
 *   - Exports: `DEFAULT_MISSING_DISPLAY`, `INDIAN_NUMBER_LOCALE`,
 *              `NSE_DEFAULT_TICK_SIZE`, `GREEK_DEFAULT_DECIMALS`,
 *              `NumericInput`, `SignMode`, `GreekKind`, `FmtNumOptions`,
 *              `FmtPriceOptions`, `FmtTickPriceOptions`, `FmtLevelOptions`,
 *              `FmtStrikeOptions`, `FmtOiOptions`, `FmtIvOptions`,
 *              `FmtGreekOptions`, `FmtPctOptions`, `FmtROptions`,
 *              `FmtInrOptions`, `FmtVolumeOptions`, `FmtGexOptions`,
 *              `isFiniteNumber`, `normalizeZero`, `roundToDecimals`,
 *              `roundToTick`, `fmtNum`, `fmtOiLakh`, `fmtOiChangeLakh`,
 *              `fmtPrice`, `fmtTickPrice`, `fmtLevel`, `fmtStrike`, `fmtIv`,
 *              `fmtGreek`, `fmtPct`, `fmtR`, `fmtInr`, `fmtVolume`,
 *              `fmtGexCr`.
 *   - State:   Bounded module-scoped `Intl.NumberFormat('en-IN')` flyweight
 *              Map keyed by `(minDecimals, maxDecimals, useGrouping)`.
 *
 * Connected Modules:
 *   - Imports: None (leaf foundation).
 *   - Used by: `FORMAT/index.ts`, `FORMAT/MARKET_VOCABULARY.ts`,
 *              `STRATEGIES_LIB/`, `HEADER_SHELL/`, `PROFILE_PAGE/`,
 *              `AI_AGENTS/`, `INTRADAY_BOOSTER/`, `STOCKS_TAB/`, and
 *              `CHART_PAGE/` via `@/SHARED_LIB`.
 * ============================================================================
 */

export const DEFAULT_MISSING_DISPLAY = '—';
export const INDIAN_NUMBER_LOCALE = 'en-IN';
export const NSE_DEFAULT_TICK_SIZE = 0.05;

export type NumericInput = number | null | undefined;
export type SignMode = 'auto' | 'always' | 'exceptZero' | 'never';
export type GreekKind = 'delta' | 'gamma' | 'theta' | 'vega' | 'rho';

/** Institutional decimal precision per option Greek. */
export const GREEK_DEFAULT_DECIMALS: Readonly<Record<GreekKind, number>> =
  Object.freeze({
    delta: 3,
    gamma: 4,
    theta: 2,
    vega: 2,
    rho: 3,
  });

export interface FmtNumOptions {
  /** Fixed decimal places (sets both min & max decimals). */
  readonly decimals?: number;
  readonly minDecimals?: number;
  readonly maxDecimals?: number;
  /** Apply Indian digit grouping `en-IN` (default: `true`). */
  readonly useGrouping?: boolean;
  readonly sign?: SignMode;
  readonly prefix?: string;
  readonly suffix?: string;
  readonly fallback?: string;
}

export interface FmtPriceOptions {
  readonly decimals?: number;
  /** Prepend `'₹'` symbol (default: `false`). */
  readonly currency?: boolean;
  readonly useGrouping?: boolean;
  readonly sign?: SignMode;
  readonly fallback?: string;
}

export interface FmtTickPriceOptions {
  readonly decimals?: number;
  /** Prepend `'₹'` symbol (default: `false`). */
  readonly currency?: boolean;
  readonly useGrouping?: boolean;
  readonly sign?: SignMode;
  readonly fallback?: string;
}

export interface FmtLevelOptions {
  /** Maximum decimals kept for non-integer levels (default: `2`). */
  readonly maxDecimals?: number;
  /** Pad fractional levels to `maxDecimals` (`24,500.50` vs `24,500.5`, default: `true`). */
  readonly padFraction?: boolean;
  readonly currency?: boolean;
  readonly useGrouping?: boolean;
  readonly fallback?: string;
}

export interface FmtStrikeOptions {
  readonly useGrouping?: boolean;
  readonly currency?: boolean;
  readonly fallback?: string;
}

export interface FmtOiOptions {
  readonly decimals?: number;
  /** Automatically promote `>= 1 Cr` (`1e7`) into `Cr` units (default: `false` to keep OI tables uniform in Lakhs). */
  readonly autoCrore?: boolean;
  readonly sign?: SignMode;
  /** Insert a space before `L`/`Cr` unit (default: `false` -> `12.45L`). */
  readonly space?: boolean;
  readonly fallback?: string;
}

export interface FmtIvOptions {
  readonly decimals?: number;
  /** `'percent'` expects `14.25` -> `14.25%`; `'ratio'` expects `0.1425` -> `14.25%` (default: `'percent'`). */
  readonly inputUnit?: 'percent' | 'ratio';
  readonly sign?: SignMode;
  readonly suffix?: string;
  readonly fallback?: string;
}

export interface FmtGreekOptions {
  readonly decimals?: number;
  readonly sign?: SignMode;
  readonly fallback?: string;
}

export interface FmtPctOptions {
  readonly decimals?: number;
  /** `'percent'` expects `1.45` -> `+1.45%`; `'ratio'` expects `0.0145` -> `+1.45%` (default: `'percent'`). */
  readonly inputUnit?: 'percent' | 'ratio';
  /** Defaults to `'exceptZero'` (`+1.45%`, `-0.82%`, `0.00%`). */
  readonly sign?: SignMode;
  readonly useGrouping?: boolean;
  readonly fallback?: string;
}

export interface FmtROptions {
  readonly decimals?: number;
  readonly sign?: SignMode;
  readonly suffix?: string;
  readonly fallback?: string;
}

export interface FmtInrOptions {
  readonly decimals?: number;
  /** Use Indian compact units (`L` / `Cr`) for amounts `>= ₹1,00,000` (default: `false`). */
  readonly compact?: boolean;
  readonly sign?: SignMode;
  /** Insert space between `₹` and digits (default: `false` -> `₹1,24,500.50`). */
  readonly spaceAfterSymbol?: boolean;
  readonly fallback?: string;
}

export interface FmtVolumeOptions {
  readonly decimals?: number;
  /** Use compact `K`/`L`/`Cr` Indian suffixes (default: `true`). */
  readonly compact?: boolean;
  readonly fallback?: string;
}

export interface FmtGexOptions {
  readonly decimals?: number;
  /** `'inr'` divides by `1e7` into Crores; `'crore'` formats already-scaled Crore values (default: `'inr'`). */
  readonly inputUnit?: 'inr' | 'crore';
  readonly currency?: boolean;
  readonly sign?: SignMode;
  readonly fallback?: string;
}

const LAKH = 100_000;
const CRORE = 10_000_000;
const THOUSAND = 1_000;

const formatterPool = new Map<string, Intl.NumberFormat>();

function clampDecimals(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(8, Math.floor(value)));
}

function getIndianFormatter(
  minFractionDigits: number,
  maxFractionDigits: number,
  useGrouping: boolean
): Intl.NumberFormat {
  const minF = clampDecimals(minFractionDigits, 0);
  const maxF = Math.max(minF, clampDecimals(maxFractionDigits, minF));
  const key = `${minF}:${maxF}:${useGrouping ? 1 : 0}`;

  let nf = formatterPool.get(key);
  if (!nf) {
    nf = new Intl.NumberFormat(INDIAN_NUMBER_LOCALE, {
      minimumFractionDigits: minF,
      maximumFractionDigits: maxF,
      useGrouping,
    });
    formatterPool.set(key, nf);
  }
  return nf;
}

/** Type guard verifying that `value` is a finite `number` (excludes `NaN`, `±Infinity`, `null`, `undefined`). */
export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Eliminates IEEE-754 negative zero (`-0` -> `0`) while preserving all other numbers. */
export function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

/**
 * Deterministic half-away-from-zero decimal rounding with floating-point
 * epsilon compensation (`1.005` -> `1.01`, `-0.0004` -> `0`).
 */
export function roundToDecimals(value: number, decimals = 2): number {
  if (!Number.isFinite(value)) {
    return value;
  }
  const d = clampDecimals(decimals, 2);
  if (d === 0) {
    const abs = Math.abs(value);
    const nudged = abs + abs * Number.EPSILON;
    return normalizeZero(Math.sign(value) * Math.floor(nudged + 0.5));
  }
  const factor = 10 ** d;
  const scaled = value * factor;
  if (!Number.isFinite(scaled)) {
    return value;
  }
  const absScaled = Math.abs(scaled);
  const nudged = absScaled + absScaled * Number.EPSILON;
  return normalizeZero((Math.sign(scaled) * Math.floor(nudged + 0.5)) / factor);
}

function inferDecimalPlaces(step: number): number {
  if (!Number.isFinite(step) || step <= 0 || Number.isInteger(step)) {
    return 0;
  }
  const fixed = step.toFixed(8).replace(/0+$/, '');
  const dotIdx = fixed.indexOf('.');
  return dotIdx === -1 ? 0 : fixed.length - dotIdx - 1;
}

/**
 * Quantizes a price strictly to an exchange tick grid (default NSE `₹0.05`)
 * without IEEE-754 trailing-digit artifacts (`24500.150000000002` -> `24500.15`).
 */
export function roundToTick(
  value: number,
  tickSize: number = NSE_DEFAULT_TICK_SIZE
): number {
  if (!Number.isFinite(value)) {
    return value;
  }
  if (!Number.isFinite(tickSize) || tickSize <= 0) {
    return normalizeZero(value);
  }
  const tickDecimals = inferDecimalPlaces(tickSize);
  const quantized = Math.round(value / tickSize) * tickSize;
  return roundToDecimals(quantized, Math.max(tickDecimals, 0));
}

function resolveSignPrefix(roundedValue: number, signMode: SignMode): string {
  if (signMode === 'never') {
    return '';
  }
  if (roundedValue < 0) {
    return '-';
  }
  if (roundedValue > 0) {
    return signMode === 'always' || signMode === 'exceptZero' ? '+' : '';
  }
  return signMode === 'always' ? '+' : '';
}

function formatSignedValue(
  rawValue: number,
  minDecimals: number,
  maxDecimals: number,
  useGrouping: boolean,
  signMode: SignMode,
  prefix: string,
  suffix: string
): string {
  const rounded = roundToDecimals(rawValue, maxDecimals);
  const sign = resolveSignPrefix(rounded, signMode);
  const absText = getIndianFormatter(minDecimals, maxDecimals, useGrouping).format(
    Math.abs(rounded)
  );
  return `${sign}${prefix}${absText}${suffix}`;
}
/**
 * Formats any finite number using cached `en-IN` grouping with strict `-0`
 * elimination. Accepts either a decimal-count number (`fmtNum(x, 2)`) or an
 * options object. Returns `'—'` (or custom `fallback`) on non-finite input.
 */
export function fmtNum(
  value: NumericInput,
  options?: FmtNumOptions | number
): string {
  const opts: FmtNumOptions =
    typeof options === 'number' ? { decimals: options } : (options ?? {});
  const fallback = opts.fallback ?? DEFAULT_MISSING_DISPLAY;

  if (!isFiniteNumber(value)) {
    return fallback;
  }

  const minDecimals =
    opts.decimals !== undefined
      ? clampDecimals(opts.decimals, 0)
      : clampDecimals(opts.minDecimals, 0);
  const maxDecimals =
    opts.decimals !== undefined
      ? clampDecimals(opts.decimals, 2)
      : clampDecimals(opts.maxDecimals, Math.max(minDecimals, 2));

  return formatSignedValue(
    value,
    minDecimals,
    maxDecimals,
    opts.useGrouping !== false,
    opts.sign ?? 'auto',
    opts.prefix ?? '',
    opts.suffix ?? ''
  );
}

/**
 * Formats Open Interest in Indian Lakhs (`12,45,000` -> `'12.45L'`), or
 * optionally promotes `>= 1 Cr` to `'1.25Cr'` when `autoCrore: true`.
 */
export function fmtOiLakh(
  value: NumericInput,
  options?: FmtOiOptions
): string {
  const fallback = options?.fallback ?? DEFAULT_MISSING_DISPLAY;
  if (!isFiniteNumber(value)) {
    return fallback;
  }

  const decimals = clampDecimals(options?.decimals, 2);
  const sep = options?.space ? ' ' : '';
  const signMode = options?.sign ?? 'auto';
  const useCrore = Boolean(options?.autoCrore) && Math.abs(value) >= CRORE;

  const scaled = useCrore ? value / CRORE : value / LAKH;
  const unit = useCrore ? `${sep}Cr` : `${sep}L`;

  return formatSignedValue(
    scaled,
    decimals,
    decimals,
    true,
    signMode,
    '',
    unit
  );
}

/**
 * Signed Open Interest change formatter in Indian Lakhs (`'+3.20L'`, `'-1.15L'`,
 * `'0.00L'`) for option-chain COI columns and buildup badges.
 */
export function fmtOiChangeLakh(
  value: NumericInput,
  options?: FmtOiOptions
): string {
  return fmtOiLakh(value, {
    sign: 'exceptZero',
    ...options,
  });
}

/**
 * Formats spot / option / futures prices with `en-IN` grouping (`24,512.35` or
 * `₹24,512.35`). Never coerces missing prices into `0.00`.
 */
export function fmtPrice(
  value: NumericInput,
  options?: FmtPriceOptions
): string {
  const fallback = options?.fallback ?? DEFAULT_MISSING_DISPLAY;
  if (!isFiniteNumber(value)) {
    return fallback;
  }

  const decimals = clampDecimals(options?.decimals, 2);
  return formatSignedValue(
    value,
    decimals,
    decimals,
    options?.useGrouping !== false,
    options?.sign ?? 'auto',
    options?.currency ? '₹' : '',
    ''
  );
}

/**
 * Quantizes a price onto an exchange tick grid (default NSE `₹0.05`) before
 * formatting, guaranteeing clean order/SL/target & option-book price labels.
 */
export function fmtTickPrice(
  value: NumericInput,
  tickSize: number = NSE_DEFAULT_TICK_SIZE,
  options?: FmtTickPriceOptions
): string {
  const fallback = options?.fallback ?? DEFAULT_MISSING_DISPLAY;
  if (!isFiniteNumber(value)) {
    return fallback;
  }

  const snapped = roundToTick(value, tickSize);
  const inferredDecimals = Math.max(2, inferDecimalPlaces(tickSize));
  const decimals = clampDecimals(options?.decimals, inferredDecimals);

  return formatSignedValue(
    snapped,
    decimals,
    decimals,
    options?.useGrouping !== false,
    options?.sign ?? 'auto',
    options?.currency ? '₹' : '',
    ''
  );
}

/**
 * Formats chart/strategy levels (PDH, PDL, VWAP, Support/Resistance, Pivot):
 * omits redundant `.00` on exact integers (`24,500`) while keeping clean
 * decimals on fractional levels (`24,500.50`).
 */
export function fmtLevel(
  value: NumericInput,
  options?: FmtLevelOptions
): string {
  const fallback = options?.fallback ?? DEFAULT_MISSING_DISPLAY;
  if (!isFiniteNumber(value)) {
    return fallback;
  }

  const maxDecimals = clampDecimals(options?.maxDecimals, 2);
  const rounded = roundToDecimals(value, maxDecimals);
  const isWhole = Number.isInteger(rounded);
  const minDecimals = isWhole
    ? 0
    : options?.padFraction !== false
      ? maxDecimals
      : 1;

  return formatSignedValue(
    rounded,
    minDecimals,
    isWhole ? 0 : maxDecimals,
    options?.useGrouping !== false,
    'auto',
    options?.currency ? '₹' : '',
    ''
  );
}

/**
 * Formats option strike prices (`24,500`, `452.5`) without trailing `.00`.
 */
export function fmtStrike(
  value: NumericInput,
  options?: FmtStrikeOptions
): string {
  return fmtLevel(value, {
    maxDecimals: 2,
    padFraction: false,
    useGrouping: options?.useGrouping !== false,
    currency: options?.currency,
    fallback: options?.fallback,
  });
}

/**
 * Formats Implied Volatility (`14.25` -> `'14.25%'`; set `inputUnit: 'ratio'`
 * if passing `0.1425`).
 */
export function fmtIv(
  value: NumericInput,
  options?: FmtIvOptions
): string {
  const fallback = options?.fallback ?? DEFAULT_MISSING_DISPLAY;
  if (!isFiniteNumber(value)) {
    return fallback;
  }

  const decimals = clampDecimals(options?.decimals, 2);
  const scaled = options?.inputUnit === 'ratio' ? value * 100 : value;

  return formatSignedValue(
    scaled,
    decimals,
    decimals,
    false,
    options?.sign ?? 'auto',
    '',
    options?.suffix ?? '%'
  );
}

/**
 * Formats option Greeks using institutional per-Greek precision:
 * `delta` (3), `gamma` (4), `theta` (2), `vega` (2), `rho` (3).
 */
export function fmtGreek(
  value: NumericInput,
  kind: GreekKind = 'delta',
  options?: FmtGreekOptions
): string {
  const fallback = options?.fallback ?? DEFAULT_MISSING_DISPLAY;
  if (!isFiniteNumber(value)) {
    return fallback;
  }

  const decimals = clampDecimals(
    options?.decimals,
    GREEK_DEFAULT_DECIMALS[kind]
  );

  return formatSignedValue(
    value,
    decimals,
    decimals,
    false,
    options?.sign ?? 'auto',
    '',
    ''
  );
}

/**
 * Formats signed percentage moves (`'+1.45%'`, `'-0.82%'`, `'0.00%'`).
 */
export function fmtPct(
  value: NumericInput,
  options?: FmtPctOptions
): string {
  const fallback = options?.fallback ?? DEFAULT_MISSING_DISPLAY;
  if (!isFiniteNumber(value)) {
    return fallback;
  }

  const decimals = clampDecimals(options?.decimals, 2);
  const scaled = options?.inputUnit === 'ratio' ? value * 100 : value;

  return formatSignedValue(
    scaled,
    decimals,
    decimals,
    Boolean(options?.useGrouping),
    options?.sign ?? 'exceptZero',
    '',
    '%'
  );
}

/**
 * Formats Risk-Reward multiples (`'2.4R'`, `'+1.8R'`, `'-1.0R'`).
 */
export function fmtR(
  value: NumericInput,
  options?: FmtROptions
): string {
  const fallback = options?.fallback ?? DEFAULT_MISSING_DISPLAY;
  if (!isFiniteNumber(value)) {
    return fallback;
  }

  const decimals = clampDecimals(options?.decimals, 1);

  return formatSignedValue(
    value,
    decimals,
    decimals,
    false,
    options?.sign ?? 'auto',
    '',
    options?.suffix ?? 'R'
  );
}

/**
 * Formats Indian Rupee amounts either verbatim (`'₹1,24,500.50'`) or in
 * compact Indian `L`/`Cr` notation (`'₹12.45L'`, `'₹3.20Cr'`).
 */
export function fmtInr(
  value: NumericInput,
  options?: FmtInrOptions
): string {
  const fallback = options?.fallback ?? DEFAULT_MISSING_DISPLAY;
  if (!isFiniteNumber(value)) {
    return fallback;
  }

  const symbol = options?.spaceAfterSymbol ? '₹ ' : '₹';
  const signMode = options?.sign ?? 'auto';
  const decimals = clampDecimals(options?.decimals, 2);

  if (options?.compact) {
    const absVal = Math.abs(value);
    if (absVal >= CRORE) {
      return formatSignedValue(
        value / CRORE,
        decimals,
        decimals,
        true,
        signMode,
        symbol,
        'Cr'
      );
    }
    if (absVal >= LAKH) {
      return formatSignedValue(
        value / LAKH,
        decimals,
        decimals,
        true,
        signMode,
        symbol,
        'L'
      );
    }
  }

  return formatSignedValue(
    value,
    decimals,
    decimals,
    true,
    signMode,
    symbol,
    ''
  );
}

/**
 * Formats spot/equity share volume in Indian compact units (`'1.25Cr'`,
 * `'4.82L'`, `'18.4K'`, `'850'`) or grouped integers when `compact: false`.
 */
export function fmtVolume(
  value: NumericInput,
  options?: FmtVolumeOptions
): string {
  const fallback = options?.fallback ?? DEFAULT_MISSING_DISPLAY;
  if (!isFiniteNumber(value) || value < 0) {
    return fallback;
  }

  if (options?.compact === false) {
    return formatSignedValue(value, 0, 0, true, 'never', '', '');
  }

  if (value >= CRORE) {
    const d = clampDecimals(options?.decimals, 2);
    return formatSignedValue(value / CRORE, d, d, true, 'never', '', 'Cr');
  }
  if (value >= LAKH) {
    const d = clampDecimals(options?.decimals, 2);
    return formatSignedValue(value / LAKH, d, d, true, 'never', '', 'L');
  }
  if (value >= THOUSAND) {
    const d = clampDecimals(options?.decimals, 1);
    return formatSignedValue(value / THOUSAND, d, d, true, 'never', '', 'K');
  }

  return formatSignedValue(value, 0, 0, true, 'never', '', '');
}

/**
 * Formats Dealer Gamma Exposure (GEX) in INR Crores (`'+₹142.5 Cr'`,
 * `'-₹68.2 Cr'`). Expects raw INR by default; pass `inputUnit: 'crore'` if
 * already scaled to Crores.
 */
export function fmtGexCr(
  value: NumericInput,
  options?: FmtGexOptions
): string {
  const fallback = options?.fallback ?? DEFAULT_MISSING_DISPLAY;
  if (!isFiniteNumber(value)) {
    return fallback;
  }

  const decimals = clampDecimals(options?.decimals, 1);
  const scaled = options?.inputUnit === 'crore' ? value : value / CRORE;

  return formatSignedValue(
    scaled,
    decimals,
    decimals,
    true,
    options?.sign ?? 'exceptZero',
    options?.currency !== false ? '₹' : '',
    ' Cr'
  );
}
