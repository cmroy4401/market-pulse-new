// src/SHARED_LIB/FORMAT/TIME_FORMATTERS.ts

import { isMarketSessionTime } from '../SESSION/MARKET_SESSION';

/**
 * ============================================================================
 * INSTITUTIONAL TIME FORMATTING ENGINE
 * Single Responsibility: Fast, allocation-light IST Time & Clock formatters.
 * Zero DOM, Zero Intl.DateTimeFormat overhead in tick-loops, Spot-Only (No Futures).
 * ============================================================================
 */

const IST_OFFSET_MS = 330 * 60_000; // +05:30 IST

const DAYS_OF_WEEK = [
  'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'
] as const;

const MONTHS_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'
] as const;

/**
 * Fast helper to pad single digits with a leading zero (e.g. 9 -> '09').
 * Avoids the slight overhead of `.padStart(2, '0')` in extreme high-frequency loops.
 */
function padZero(num: number): string {
  return num < 10 ? `0${num}` : num.toString();
}

/**
 * Converts any Epoch MS to an exact IST Date object.
 * (Bypasses local system timezone to strictly enforce Indian Standard Time).
 */
export function getISTDateObject(epochMs: number = Date.now()): Date {
  const utc = epochMs + new Date().getTimezoneOffset() * 60_000;
  return new Date(utc + IST_OFFSET_MS);
}

/**
 * High-performance clock formatter.
 * Output: "Saturday, 12 Oct 2026 · 12:45:30 PM IST"
 * Memory Profile: Zero-allocation arrays, prevents GC pauses during 60fps clock ticks.
 */
export function getISTDateTime(epochMs: number = Date.now()): string {
  const istDate = getISTDateObject(epochMs);
  
  const dayName = DAYS_OF_WEEK[istDate.getDay()];
  const date = istDate.getDate();
  const month = MONTHS_SHORT[istDate.getMonth()];
  const year = ist.getFullYear();

  let hours = istDate.getHours();
  const minutes = padZero(istDate.getMinutes());
  const seconds = padZero(istDate.getSeconds());
  
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12; // '0' hours becomes '12'

  return `${dayName}, ${date} ${month} ${year} · ${hours}:${minutes}:${seconds} ${ampm} IST`;
}

/**
 * Strictly wraps the continuous domestic session logic (Spot F&O).
 * (Gift Nifty / Futures logic has been permanently eradicated).
 */
export function isDomesticSessionOpen(epochMs: number = Date.now()): boolean {
  return isMarketSessionTime(epochMs);
}