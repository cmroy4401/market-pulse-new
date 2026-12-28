// src/SHARED_LIB/FORMAT/TIME_FORMATTERS.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/FORMAT/TIME_FORMATTERS.ts — STEP 02 (FILE 05/37)
 * ZERO-INTL IST CLOCK, DATETIME, LATENCY, RELATIVE TIME & CHART FORMATTERS
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide fast, timezone-immune Indian Standard Time (`Asia/Kolkata`,
 *   UTC+05:30) formatting helpers for live headers, 60fps chart crosshairs,
 *   option expiry badges, session countdowns, and feed-latency telemetry:
 *     - Zero `Intl.DateTimeFormat` allocations on hot paths — powered directly
 *       by `SESSION/marketParts` and static short-name lookup tables.
 *     - Dual-epoch safe `normalizeTimestampMs()` handling Unix ms, Unix
 *       seconds (Lightweight Charts / Canvas bars), `Date`, ISO strings, and
 *       civil `YYYY-MM-DD` keys without ever leaking `"Invalid Date"`.
 *     - Explicit missing-value safety: passing `formatISTClock(quote?.updatedAt)`
 *       when `updatedAt` is `undefined` cleanly returns `'—'`, whereas calling
 *       `formatISTClock()` with 0 arguments formats the live current IST clock.
 *     - Clock-skew-safe `formatRelativeTime()` clamping small server-ahead
 *       offsets (`<= 2s`) to `'Just now'` so `"-1s ago"` never appears.
 *     - Multi-scale `formatLatency()` + `classifyLatency()`, countdown
 *       `formatDurationMs()`, NSE `formatExpiryLabel()`, and
 *       `formatChartTimeLabel()`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `../SESSION`, `./NUMBER_FORMATTERS`.
 *   - Exports: `IST_TIMEZONE_ID`, `IST_LABEL`, `MONTH_NAMES_SHORT`,
 *              `WEEKDAY_NAMES_SHORT`, `TimestampInput`, `LatencySeverity`,
 *              `IstClockOptions`, `IstDateOptions`, `IstDateTimeOptions`,
 *              `LatencyFormatOptions`, `RelativeTimeOptions`,
 *              `DurationFormatOptions`, `ExpiryLabelOptions`,
 *              `ChartTimeLabelMode`, `normalizeTimestampMs`,
 *              `getISTDateObject`, `formatISTDate`, `formatISTClock`,
 *              `getISTDateTime`, `formatLatency`, `classifyLatency`,
 *              `formatRelativeTime`, `formatDurationMs`, `formatExpiryLabel`,
 *              `formatChartTimeLabel`.
 *   - State:   Zero mutable state (100% pure deterministic formatters).
 *
 * Connected Modules:
 *   - Imports: `../SESSION`, `./NUMBER_FORMATTERS`
 *   - Used by: `FORMAT/index.ts`, `HEADER_SHELL/`, `PROFILE_PAGE/`,
 *              `AI_AGENTS/`, `INTRADAY_BOOSTER/`, `STOCKS_TAB/`, and
 *              `CHART_PAGE/` via `@/SHARED_LIB`.
 * ============================================================================
 */

import {
  IST_OFFSET_MS,
  getDayOfWeek,
  isValidDateKey,
  marketParts,
} from '../SESSION';
import { DEFAULT_MISSING_DISPLAY } from './NUMBER_FORMATTERS';

export const IST_TIMEZONE_ID = 'Asia/Kolkata';
export const IST_LABEL = 'IST';

export const MONTH_NAMES_SHORT: readonly string[] = Object.freeze([
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]);

export const WEEKDAY_NAMES_SHORT: readonly string[] = Object.freeze([
  'Sun',
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
]);

export type TimestampInput = number | Date | string | null | undefined;
export type LatencySeverity = 'fast' | 'normal' | 'slow' | 'critical';
export type ChartTimeLabelMode = 'intraday' | 'session' | 'daily' | 'monthly';

export interface IstClockOptions {
  /** Include seconds (`09:15:00` vs `09:15`, default: `true`). */
  readonly includeSeconds?: boolean;
  /** Format in 12-hour AM/PM clock instead of 24-hour clock (default: `false`). */
  readonly hour12?: boolean;
  /** Append `' IST'` timezone suffix (default: `true`). */
  readonly includeTz?: boolean;
  readonly fallback?: string;
}

export interface IstDateOptions {
  /** Include 4-digit year (`26 Dec 2026` vs `26 Dec`, default: `true`). */
  readonly includeYear?: boolean;
  /** Prepend short weekday (`Sat, 26 Dec 2026`, default: `false`). */
  readonly includeWeekday?: boolean;
  /** Zero-pad single-digit day (`05 Dec` vs `5 Dec`, default: `true`). */
  readonly padDay?: boolean;
  readonly fallback?: string;
}

export interface IstDateTimeOptions {
  readonly includeSeconds?: boolean;
  readonly includeYear?: boolean;
  readonly includeWeekday?: boolean;
  readonly hour12?: boolean;
  readonly includeTz?: boolean;
  /** Separator between date and clock parts (default: `', '`). */
  readonly separator?: string;
  readonly fallback?: string;
}

export interface LatencyFormatOptions {
  /** Decimal places when rendering seconds (`>= 1000ms`, default: `2` under 10s, `1` at/above 10s). */
  readonly secondsDecimals?: number;
  /** Insert space before unit (`42 ms` vs `42ms`, default: `false`). */
  readonly space?: boolean;
  readonly fallback?: string;
}

export interface RelativeTimeOptions {
  /** Reference epoch ms (default: `Date.now()`). */
  readonly nowMs?: number;
  /** Compact units (`5s ago`, `3m ago`) vs verbose (`5 seconds ago`, default: `true`). */
  readonly compact?: boolean;
  /** Elapsed threshold rendered as `'Just now'` (default: `3_000` ms). */
  readonly justNowThresholdMs?: number;
  /** Future server-clock skew still clamped to `'Just now'` (default: `2_000` ms). */
  readonly clockSkewToleranceMs?: number;
  /** Keep relative wording beyond 30 days instead of switching to IST date (default: `false`). */
  readonly alwaysRelative?: boolean;
  readonly fallback?: string;
}

export interface DurationFormatOptions {
  /** `'labeled'` (`01h 14m 22s`) or `'colon'` (`01:14:22`, default: `'labeled'`). */
  readonly style?: 'labeled' | 'colon';
  /** Include seconds component (default: `true`). */
  readonly includeSeconds?: boolean;
  readonly fallback?: string;
}

export interface ExpiryLabelOptions {
  /** Include 4-digit year (`31 Dec 2026` vs `31 Dec`, default: `false`). */
  readonly includeYear?: boolean;
  /** Prepend short weekday (`Thu, 31 Dec`, default: `false`). */
  readonly includeWeekday?: boolean;
  /** Render uppercase contract badge text (`31 DEC`, default: `false`). */
  readonly uppercase?: boolean;
  readonly fallback?: string;
}

const UNIX_SECONDS_THRESHOLD = 1_000_000_000_000;
const NUMERIC_STRING_RE = /^\d+(?:\.\d+)?$/;
const SECOND_MS = 1_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * Normalizes Unix milliseconds, Unix seconds (automatically promoted when
 * strictly below `1e12`), `Date`, ISO strings, or `YYYY-MM-DD` civil dates
 * into Unix epoch milliseconds. Returns `null` for missing or invalid inputs.
 */
export function normalizeTimestampMs(input: TimestampInput): number | null {
  if (input === null || input === undefined) {
    return null;
  }

  if (input instanceof Date) {
    const ms = input.getTime();
    return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : null;
  }

  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) {
      return null;
    }
    return input < UNIX_SECONDS_THRESHOLD
      ? Math.round(input * 1_000)
      : Math.round(input);
  }

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) {
      return null;
    }

    if (isValidDateKey(trimmed)) {
      const parts = trimmed.split('-');
      const y = Number(parts[0]);
      const m = Number(parts[1]);
      const d = Number(parts[2]);
      return Date.UTC(y, m - 1, d) - IST_OFFSET_MS;
    }

    if (NUMERIC_STRING_RE.test(trimmed)) {
      const numeric = Number(trimmed);
      if (!Number.isFinite(numeric) || numeric <= 0) {
        return null;
      }
      return numeric < UNIX_SECONDS_THRESHOLD
        ? Math.round(numeric * 1_000)
        : Math.round(numeric);
    }

    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null;
  }

  return null;
}

/**
 * Returns a wall-clock `Date` object whose local getters (`.getFullYear()`,
 * `.getMonth()`, `.getDate()`, `.getHours()`, `.getMinutes()`, `.getSeconds()`)
 * mirror Indian Standard Time (`Asia/Kolkata`).
 *
 * Call with 0 arguments for the current IST clock; returns `null` when passed
 * an explicit `null`, `undefined`, or invalid timestamp.
 */
export function getISTDateObject(): Date;
export function getISTDateObject(input: TimestampInput): Date | null;
export function getISTDateObject(input?: TimestampInput): Date | null {
  const ms =
    arguments.length === 0 ? Date.now() : normalizeTimestampMs(input);
  if (ms === null) {
    return null;
  }
  const p = marketParts(ms);
  return new Date(
    p.year,
    p.month - 1,
    p.day,
    p.hour,
    p.minute,
    p.second,
    p.millisecond
  );
}

/**
 * Formats an IST calendar date (`'26 Dec 2026'`, `'Sat, 26 Dec'`, etc.).
 * Call with 0 arguments for today's IST date; explicit missing values return `'—'`.
 */
export function formatISTDate(
  input?: TimestampInput,
  options?: IstDateOptions
): string {
  const fallback = options?.fallback ?? DEFAULT_MISSING_DISPLAY;
  const ms =
    arguments.length === 0 ? Date.now() : normalizeTimestampMs(input);
  if (ms === null) {
    return fallback;
  }

  const p = marketParts(ms);
  const dayText = options?.padDay === false ? String(p.day) : pad2(p.day);
  const monthText = MONTH_NAMES_SHORT[p.month - 1] ?? '';
  const yearPart = options?.includeYear === false ? '' : ` ${p.year}`;
  const weekdayPart = options?.includeWeekday
    ? `${WEEKDAY_NAMES_SHORT[p.dayOfWeek] ?? ''}, `
    : '';

  return `${weekdayPart}${dayText} ${monthText}${yearPart}`;
}

/**
 * Formats an IST wall-clock time (`'09:15:00 IST'`, `'09:15'`, `'9:15 AM IST'`).
 * Call with 0 arguments for the current IST clock; explicit missing values return `'—'`.
 */
export function formatISTClock(
  input?: TimestampInput,
  options?: IstClockOptions
): string {
  const fallback = options?.fallback ?? DEFAULT_MISSING_DISPLAY;
  const ms =
    arguments.length === 0 ? Date.now() : normalizeTimestampMs(input);
  if (ms === null) {
    return fallback;
  }

  const p = marketParts(ms);
  const includeSeconds = options?.includeSeconds !== false;
  const includeTz = options?.includeTz !== false;
  const tzSuffix = includeTz ? ` ${IST_LABEL}` : '';
  const secPart = includeSeconds ? `:${pad2(p.second)}` : '';

  if (options?.hour12) {
    const meridiem = p.hour >= 12 ? 'PM' : 'AM';
    const hour12Val = p.hour % 12 === 0 ? 12 : p.hour % 12;
    return `${hour12Val}:${pad2(p.minute)}${secPart} ${meridiem}${tzSuffix}`;
  }

  return `${pad2(p.hour)}:${pad2(p.minute)}${secPart}${tzSuffix}`;
}

/**
 * Formats a complete IST date-and-time desk stamp (`'26 Dec 2026, 09:15:00 IST'`).
 * Call with 0 arguments for the current IST timestamp; explicit missing values return `'—'`.
 */
export function getISTDateTime(
  input?: TimestampInput,
  options?: IstDateTimeOptions
): string {
  const fallback = options?.fallback ?? DEFAULT_MISSING_DISPLAY;
  const ms =
    arguments.length === 0 ? Date.now() : normalizeTimestampMs(input);
  if (ms === null) {
    return fallback;
  }

  const dateStr = formatISTDate(ms, {
    includeYear: options?.includeYear,
    includeWeekday: options?.includeWeekday,
    fallback,
  });
  const clockStr = formatISTClock(ms, {
    includeSeconds: options?.includeSeconds,
    hour12: options?.hour12,
    includeTz: options?.includeTz,
    fallback,
  });

  return `${dateStr}${options?.separator ?? ', '}${clockStr}`;
}
/**
 * Classifies transport/SSE round-trip latency into severity buckets for
 * `HEADER_SHELL` and `PROFILE_PAGE` status pills.
 */
export function classifyLatency(
  ms: number | null | undefined
): LatencySeverity | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
    return null;
  }
  if (ms <= 150) {
    return 'fast';
  }
  if (ms <= 500) {
    return 'normal';
  }
  if (ms <= 1_500) {
    return 'slow';
  }
  return 'critical';
}

/**
 * Formats network/feed latency across sub-ms, millisecond, second, and minute
 * scales (`'<1ms'`, `'42ms'`, `'1.45s'`, `'1m 15s'`).
 */
export function formatLatency(
  ms: number | null | undefined,
  options?: LatencyFormatOptions
): string {
  const fallback = options?.fallback ?? DEFAULT_MISSING_DISPLAY;
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
    return fallback;
  }

  const sep = options?.space ? ' ' : '';

  if (ms === 0) {
    return `0${sep}ms`;
  }
  if (ms < 1) {
    return `<1${sep}ms`;
  }
  if (ms < 999.5) {
    return `${Math.round(ms)}${sep}ms`;
  }
  if (ms < 59_950) {
    const decimals =
      typeof options?.secondsDecimals === 'number' &&
      Number.isFinite(options.secondsDecimals)
        ? Math.max(0, Math.min(3, Math.floor(options.secondsDecimals)))
        : ms >= 10_000
          ? 1
          : 2;
    const roundedSec = Number((ms / SECOND_MS).toFixed(decimals));
    if (roundedSec < 60) {
      return `${roundedSec.toFixed(decimals)}${sep}s`;
    }
  }

  return formatDurationMs(ms, { style: 'labeled', includeSeconds: true, fallback });
}

function pluralizeUnit(count: number, singular: string): string {
  return count === 1 ? `${count} ${singular}` : `${count} ${singular}s`;
}

/**
 * Formats feed/event freshness relative to `nowMs` (`'Just now'`, `'5s ago'`,
 * `'3m ago'`, `'2h ago'`, `'in 12m'`), clamping small server-ahead clock skew
 * (`<= 2s` by default) to `'Just now'` so negative durations never appear.
 */
export function formatRelativeTime(
  input: TimestampInput,
  options?: RelativeTimeOptions
): string {
  const fallback = options?.fallback ?? DEFAULT_MISSING_DISPLAY;
  const tsMs = normalizeTimestampMs(input);
  if (tsMs === null) {
    return fallback;
  }

  const nowMs =
    typeof options?.nowMs === 'number' && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();
  const compact = options?.compact !== false;
  const rawJustNow = options?.justNowThresholdMs;
  const justNowMs =
    typeof rawJustNow === 'number' && Number.isFinite(rawJustNow)
      ? Math.max(0, rawJustNow)
      : 3_000;
  const rawSkew = options?.clockSkewToleranceMs;
  const skewMs =
    typeof rawSkew === 'number' && Number.isFinite(rawSkew)
      ? Math.max(0, rawSkew)
      : 2_000;

  const deltaMs = nowMs - tsMs;

  if (deltaMs === 0 || (deltaMs >= -skewMs && deltaMs < justNowMs)) {
    return 'Just now';
  }

  const isFuture = deltaMs < 0;
  const absMs = Math.abs(deltaMs);

  // Switch past timestamps older than 30 days to crisp IST date unless forced relative.
  if (!isFuture && !options?.alwaysRelative && absMs >= 30 * DAY_MS) {
    const sameYear = marketParts(tsMs).year === marketParts(nowMs).year;
    return formatISTDate(tsMs, { includeYear: !sameYear, fallback });
  }

  let unitText: string;
  if (absMs < MINUTE_MS) {
    const secs = Math.max(1, Math.floor(absMs / SECOND_MS));
    unitText = compact ? `${secs}s` : pluralizeUnit(secs, 'second');
  } else if (absMs < HOUR_MS) {
    const mins = Math.floor(absMs / MINUTE_MS);
    unitText = compact ? `${mins}m` : pluralizeUnit(mins, 'minute');
  } else if (absMs < DAY_MS) {
    const hrs = Math.floor(absMs / HOUR_MS);
    unitText = compact ? `${hrs}h` : pluralizeUnit(hrs, 'hour');
  } else {
    const days = Math.floor(absMs / DAY_MS);
    unitText = compact ? `${days}d` : pluralizeUnit(days, 'day');
  }

  return isFuture ? `in ${unitText}` : `${unitText} ago`;
}

/**
 * Formats session countdowns and elapsed durations (`'01h 14m 22s'`,
 * `'14m 22s'`, `'2d 04h 15m'`, or colon style `'01:14:22'`).
 */
export function formatDurationMs(
  ms: number | null | undefined,
  options?: DurationFormatOptions
): string {
  const fallback = options?.fallback ?? DEFAULT_MISSING_DISPLAY;
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
    return fallback;
  }

  const includeSeconds = options?.includeSeconds !== false;
  const totalSeconds = Math.floor(ms / SECOND_MS);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;

  if (options?.style === 'colon') {
    const totalHours = days * 24 + hours;
    if (totalHours > 0) {
      return includeSeconds
        ? `${pad2(totalHours)}:${pad2(minutes)}:${pad2(seconds)}`
        : `${pad2(totalHours)}:${pad2(minutes)}`;
    }
    return includeSeconds
      ? `${pad2(minutes)}:${pad2(seconds)}`
      : `00:${pad2(minutes)}`;
  }

  if (days > 0) {
    return `${days}d ${pad2(hours)}h ${pad2(minutes)}m`;
  }
  if (hours > 0) {
    return includeSeconds
      ? `${pad2(hours)}h ${pad2(minutes)}m ${pad2(seconds)}s`
      : `${pad2(hours)}h ${pad2(minutes)}m`;
  }
  if (minutes > 0) {
    return includeSeconds ? `${minutes}m ${pad2(seconds)}s` : `${minutes}m`;
  }
  return includeSeconds ? `${seconds}s` : '0m';
}

/**
 * Formats a civil NSE/BSE F&O expiry date key (`'2026-12-31'`) into compact
 * option-chain labels (`'31 Dec'`, `'Thu, 31 Dec'`, `'31 DEC'`) with zero
 * timezone conversion shift.
 */
export function formatExpiryLabel(
  expiryDateKey: string | null | undefined,
  options?: ExpiryLabelOptions
): string {
  const fallback = options?.fallback ?? DEFAULT_MISSING_DISPLAY;
  if (!isValidDateKey(expiryDateKey)) {
    return fallback;
  }

  const parts = expiryDateKey.split('-');
  const year = parts[0] ?? '';
  const monthIdx = Number(parts[1]) - 1;
  const day = parts[2] ?? '';
  const monthName = MONTH_NAMES_SHORT[monthIdx] ?? '';
  const yearPart = options?.includeYear ? ` ${year}` : '';
  const weekdayPart = options?.includeWeekday
    ? `${WEEKDAY_NAMES_SHORT[getDayOfWeek(expiryDateKey)] ?? ''}, `
    : '';

  const label = `${weekdayPart}${day} ${monthName}${yearPart}`;
  return options?.uppercase ? label.toUpperCase() : label;
}

/**
 * Ultra-fast IST axis & crosshair tooltip formatter for 60fps HTML5 Canvas
 * charts (`'intraday'` -> `'09:15'`, `'session'` -> `'26 Dec, 09:15'`,
 * `'daily'` -> `'26 Dec'`, `'monthly'` -> `'Dec 2026'`).
 */
export function formatChartTimeLabel(
  input: TimestampInput,
  mode: ChartTimeLabelMode = 'intraday'
): string {
  const ms = normalizeTimestampMs(input);
  if (ms === null) {
    return DEFAULT_MISSING_DISPLAY;
  }

  const p = marketParts(ms);
  const monthName = MONTH_NAMES_SHORT[p.month - 1] ?? '';

  if (mode === 'intraday') {
    return `${pad2(p.hour)}:${pad2(p.minute)}`;
  }
  if (mode === 'session') {
    return `${pad2(p.day)} ${monthName}, ${pad2(p.hour)}:${pad2(p.minute)}`;
  }
  if (mode === 'monthly') {
    return `${monthName} ${p.year}`;
  }
  return `${pad2(p.day)} ${monthName}`;
}
