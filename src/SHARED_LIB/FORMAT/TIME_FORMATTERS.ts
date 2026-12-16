// src/SHARED_LIB/FORMAT/TIME_FORMATTERS.ts

import { isMarketSessionTime } from '../SESSION';

/**
 * ============================================================================
 * INSTITUTIONAL IST TIME & LATENCY FORMATTING ENGINE
 * Single Responsibility: Pure UTC+05:30 shifted, zero-allocation IST Date,
 * Clock, Date-Key, Relative Age, and Live Latency formatters independent of
 * host OS timezone or Daylight Saving Time.
 * Zero DOM, Zero `Intl` GC overhead in hot loops, Zero Fake-Timestamp Fallbacks.
 * ============================================================================
 */

const IST_OFFSET_MS = 330 * 60_000; // +05:30 IST (constant year-round, no DST)
const EM_DASH = '—';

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
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function padZero(num: number): string {
  return num < 10 ? `0${num}` : String(num);
}

/**
 * Normalizes Unix seconds (< 1e12), Unix milliseconds (>= 1e12), or Date instances
 * into valid epoch milliseconds. Returns null for missing/invalid/non-positive values.
 */
export function normalizeEpochMs(
  ts: number | Date | null | undefined
): number | null {
  if (ts === null || ts === undefined) return null;

  if (ts instanceof Date) {
    const ms = ts.getTime();
    return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : null;
  }

  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) {
    return null;
  }

  return ts < 1e12 ? Math.round(ts * 1000) : Math.round(ts);
}

/**
 * Distinguishes omitted calls `fn()` (uses live clock) from explicit `fn(undefined)`
 * (returns null -> '—') so missing API timestamps never fabricate current time.
 */
function resolveOptionalEpochMs(
  argCount: number,
  ts: number | Date | null | undefined
): number | null {
  if (argCount === 0) return Date.now();
  return normalizeEpochMs(ts);
}

/**
 * Returns a pure UTC-shifted IST Date object (`epochMs + 05:30`).
 * Always read calendar/clock fields via `getUTC*()` methods so output is
 * 100% deterministic across every browser timezone and DST transition.
 * Throws RangeError on explicit invalid input (zero silent fake fallback).
 */
export function getISTDateObject(ts?: number | Date): Date {
  const epochMs =
    arguments.length === 0 ? Date.now() : normalizeEpochMs(ts);
  if (epochMs === null) {
    throw new RangeError('Invalid timestamp provided to getISTDateObject');
  }
  return new Date(epochMs + IST_OFFSET_MS);
}

/**
 * Full IST date-time header clock string.
 * Output: "Sunday, 13 Dec 2026 · 8:26:05 PM IST" (or '—' if explicit input is null/invalid).
 */
export function getISTDateTime(ts?: number | Date | null): string {
  const epochMs = resolveOptionalEpochMs(arguments.length, ts);
  if (epochMs === null) return EM_DASH;

  const ist = new Date(epochMs + IST_OFFSET_MS);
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
 * 12-hour IST clock string for trade timestamps & journal badges.
 * Output: "09:20 AM" (or "09:20:05 AM" when includeSeconds = true).
 */
export function formatISTClock(
  ts?: number | Date | null,
  includeSeconds = false
): string {
  const epochMs = resolveOptionalEpochMs(arguments.length, ts);
  if (epochMs === null) return EM_DASH;

  const ist = new Date(epochMs + IST_OFFSET_MS);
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
 * 24-hour IST clock string for chart axes, Market Flow & event timelines.
 * Output: "09:15" (or "09:15:30" when includeSeconds = true).
 */
export function formatIST24hClock(
  ts?: number | Date | null,
  includeSeconds = false
): string {
  const epochMs = resolveOptionalEpochMs(arguments.length, ts);
  if (epochMs === null) return EM_DASH;

  const ist = new Date(epochMs + IST_OFFSET_MS);
  const hours = padZero(ist.getUTCHours());
  const minutes = padZero(ist.getUTCMinutes());

  if (!includeSeconds) {
    return `${hours}:${minutes}`;
  }

  const seconds = padZero(ist.getUTCSeconds());
  return `${hours}:${minutes}:${seconds}`;
}

/**
 * Compact IST calendar date label.
 * Output: "13 Dec 2026"
 */
export function formatISTDate(ts?: number | Date | null): string {
  const epochMs = resolveOptionalEpochMs(arguments.length, ts);
  if (epochMs === null) return EM_DASH;

  const ist = new Date(epochMs + IST_OFFSET_MS);
  return `${ist.getUTCDate()} ${MONTHS_SHORT[ist.getUTCMonth()]} ${ist.getUTCFullYear()}`;
}

/**
 * Compact IST date + 24-hour time string for OfflineBanner & Alert Diagnostics.
 * Output: "13 Dec, 10:41:05" (or "13 Dec, 10:41" when includeSeconds = false).
 */
export function formatISTShortDateTime(
  ts?: number | Date | null,
  includeSeconds = true
): string {
  const epochMs = resolveOptionalEpochMs(arguments.length, ts);
  if (epochMs === null) return EM_DASH;

  const ist = new Date(epochMs + IST_OFFSET_MS);
  const day = padZero(ist.getUTCDate());
  const month = MONTHS_SHORT[ist.getUTCMonth()];
  const hours = padZero(ist.getUTCHours());
  const minutes = padZero(ist.getUTCMinutes());

  if (!includeSeconds) {
    return `${day} ${month}, ${hours}:${minutes}`;
  }

  const seconds = padZero(ist.getUTCSeconds());
  return `${day} ${month}, ${hours}:${minutes}:${seconds}`;
}

/**
 * Canonical IST calendar date key (YYYY-MM-DD) for Journal, ORB & API date ranges.
 * Output: "2026-12-13"
 */
export function formatISTDateKey(ts?: number | Date | null): string {
  const epochMs = resolveOptionalEpochMs(arguments.length, ts);
  if (epochMs === null) return EM_DASH;

  const ist = new Date(epochMs + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = padZero(ist.getUTCMonth() + 1);
  const d = padZero(ist.getUTCDate());
  return `${y}-${m}-${d}`;
}

/**
 * Compact live-feed latency formatter for Header Latency Badge & Doctor logs.
 * Output: "0.5s" | "14s" | "3m" | "2h" (or '—' if no tick received).
 */
export function formatLatency(
  fromMs: number | null | undefined,
  nowMs: number = Date.now()
): string {
  const startMs = normalizeEpochMs(fromMs);
  const refMs = normalizeEpochMs(nowMs);
  if (startMs === null || refMs === null) return EM_DASH;

  const diffSec = Math.max(0, (refMs - startMs) / 1000);
  if (diffSec < 10) return `${diffSec.toFixed(1)}s`;
  if (diffSec < 60) return `${Math.floor(diffSec)}s`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  return `${Math.floor(diffSec / 3600)}h`;
}

/**
 * Relative elapsed-time formatter for Journal rows, Doctor logs, News & Alerts.
 * Output: "just now" | "18s ago" | "5m ago" | "2h ago" | "3d ago" (or '—' if invalid).
 */
export function formatRelativeTime(
  ts: number | Date | null | undefined,
  nowMs: number = Date.now()
): string {
  const targetMs = normalizeEpochMs(ts);
  const refMs = normalizeEpochMs(nowMs);
  if (targetMs === null || refMs === null) return EM_DASH;

  const diffSec = Math.max(0, Math.floor((refMs - targetMs) / 1000));
  if (diffSec < 5) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;

  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;

  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

/**
 * Strictly checks if NSE domestic cash/F&O session is open at the given instant.
 */
export function isDomesticSessionOpen(ts?: number | Date): boolean {
  const epochMs =
    arguments.length === 0 ? Date.now() : normalizeEpochMs(ts);
  if (epochMs === null) return false;
  return isMarketSessionTime(epochMs);
}