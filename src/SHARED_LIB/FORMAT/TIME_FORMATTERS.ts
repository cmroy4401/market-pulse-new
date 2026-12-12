// src/SHARED_LIB/FORMAT/TIME_FORMATTERS.ts

import { isMarketSessionTime } from '../SESSION/MARKET_SESSION';

/**
 * ============================================================================
 * INSTITUTIONAL TIME FORMATTING ENGINE
 * Single Responsibility: Pure UTC-shifted, zero-allocation IST Time & Clock
 * formatters independent of host browser timezone or DST rules.
 * Zero DOM, Zero `getTimezoneOffset()`, Zero `Intl` GC overhead in tick-loops.
 * ============================================================================
 */

const IST_OFFSET_MS = 330 * 60_000; // +05:30 IST (constant year-round, no DST)

const DAYS_OF_WEEK = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sept',
  'Oct',
  'Nov',
  'Dec',
] as const;

function padZero(num: number): string {
  return num < 10 ? `0${num}` : String(num);
}

/**
 * Returns a pure UTC-shifted IST Date object (`epochMs + 05:30`).
 * Always read calendar/clock fields using `getUTC*()` methods so output is
 * 100% deterministic across every host browser timezone and DST transition.
 */
export function getISTDateObject(epochMs: number = Date.now()): Date {
  const safeMs = Number.isFinite(epochMs) ? epochMs : Date.now();
  return new Date(safeMs + IST_OFFSET_MS);
}

/**
 * High-performance IST date-time clock formatter.
 * Output: "Saturday, 12 Dec 2026 · 6:14:30 PM IST"
 */
export function getISTDateTime(epochMs: number = Date.now()): string {
  const ist = getISTDateObject(epochMs);

  const dayName = DAYS_OF_WEEK[ist.getUTCDay()];
  const date = ist.getUTCDate();
  const month = MONTHS_SHORT[ist.getUTCMonth()];
  const year = ist.getUTCFullYear();

  const rawHours = ist.getUTCHours();
  const minutes = padZero(ist.getUTCMinutes());
  const seconds = padZero(ist.getUTCSeconds());

  const ampm = rawHours >= 12 ? 'PM' : 'AM';
  const hours12 = rawHours % 12 || 12;

  return `${dayName}, ${date} ${month} ${year} · ${hours12}:${minutes}:${seconds} ${ampm} IST`;
}

/**
 * Fast IST clock string for trade timestamps & badges.
 * Output: "09:20 AM" (or "09:20:05 AM" when includeSeconds = true).
 */
export function formatISTClock(
  epochMs: number = Date.now(),
  includeSeconds = false
): string {
  const ist = getISTDateObject(epochMs);
  const rawHours = ist.getUTCHours();
  const ampm = rawHours >= 12 ? 'PM' : 'AM';
  const hours12 = padZero(rawHours % 12 || 12);
  const minutes = padZero(ist.getUTCMinutes());

  if (!includeSeconds) {
    return `${hours12}:${minutes} ${ampm}`;
  }

  const seconds = padZero(ist.getUTCSeconds());
  return `${hours12}:${minutes}:${seconds} ${ampm}`;
}

/**
 * Fast IST calendar date label.
 * Output: "12 Dec 2026"
 */
export function formatISTDate(epochMs: number = Date.now()): string {
  const ist = getISTDateObject(epochMs);
  return `${ist.getUTCDate()} ${MONTHS_SHORT[ist.getUTCMonth()]} ${ist.getUTCFullYear()}`;
}

/**
 * Strictly wraps the continuous domestic session logic (Spot F&O).
 */
export function isDomesticSessionOpen(epochMs: number = Date.now()): boolean {
  return isMarketSessionTime(epochMs);
}