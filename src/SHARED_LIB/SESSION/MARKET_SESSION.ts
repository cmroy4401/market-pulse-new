// src/SHARED_LIB/SESSION/MARKET_SESSION.ts

import {
  getIstDateInt,
  getMuhuratSessionBoundsMinutes,
  getPreviousTradingDay,
  isMuhuratTradingDay,
  isTradingDay,
} from './MARKET_CALENDAR';

/**
 * ============================================================================
 * NSE MARKET SESSION & TIME BOUNDARY ENGINE
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Intraday Open/Close Bounds, Historical & Revised CAS
 * Rules (Aug 2026 & Dec 7, 2026), Per-Date Muhurat Bounds, Expiry Settlement
 * Checks, Trading Days Until Expiry, Session Progress, and IST Parts.
 * Zero DOM, Zero `new Date()` Allocation in Hot Tick Paths, Pure Epoch Math.
 * ============================================================================
 */

const IST_OFFSET_MS = 330 * 60_000;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const EXPIRY_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const MARKET_OPEN_MINUTE = 9 * 60 + 15;             // 555 (09:15 IST)
export const LEGACY_CLOSE_MINUTE = 15 * 60 + 30;           // 930 (15:30 IST)

// Phase 1 CAS (3 Aug 2026 – 6 Dec 2026)
export const CAS_EFFECTIVE_DATE = '2026-08-03';
export const CAS_EFFECTIVE_DATE_INT = 20260803;
export const CAS_PHASE1_START_MINUTE = 15 * 60 + 15;       // 915 (15:15 IST)
export const CAS_PHASE1_END_MINUTE = 15 * 60 + 35;         // 935 (15:35 IST)
export const CAS_PHASE1_CLOSE_MINUTE = 15 * 60 + 40;       // 940 (15:40 IST)

// Phase 2 Revised CAS (Effective 7 Dec 2026 onward)
export const REVISED_CAS_EFFECTIVE_DATE = '2026-12-07';
export const REVISED_CAS_EFFECTIVE_DATE_INT = 20261207;
export const CAS_START_MINUTE = 15 * 60 + 30;              // 930 (15:30 IST)
export const CAS_END_MINUTE = 15 * 60 + 40;                // 940 (15:40 IST)
export const DERIVATIVES_CLOSE_MINUTE = 15 * 60 + 45;      // 945 (15:45 IST)
export const INDEX_EXPIRY_CLOSE_MINUTE = 15 * 60 + 30;     // 930 (15:30 IST for expiring Index contracts)
export const MARKET_CLOSE_MINUTE = DERIVATIVES_CLOSE_MINUTE;

// Fallback Muhurat defaults (actual dates read per-date schedule from MARKET_CALENDAR)
export const MUHURAT_OPEN_MINUTE = 18 * 60 + 15;
export const MUHURAT_CLOSE_MINUTE = 19 * 60 + 15;

export type MarketPhase =
  | 'closed'
  | 'pre-open'
  | 'continuous'
  | 'closing-auction'
  | 'derivatives-close'
  | 'muhurat-session';

export interface MarketTimeParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly weekday: number;
  readonly hour: number;
  readonly minute: number;
  readonly dateKey: string;
  readonly minuteOfDay: number;
}

export interface SessionCloseOptions {
  /** Expiring Index derivatives settle at 15:30 IST on their expiry day (post 7 Dec 2026). */
  readonly isIndex?: boolean;
}

/**
 * Normalizes Unix seconds (< 1e12), Unix milliseconds (>= 1e12), or Date objects
 * into validated epoch milliseconds. Throws RangeError on non-finite or <= 0 inputs.
 */
export function normalizeSessionEpochMs(
  time: number | Date = Date.now()
): number {
  const rawMs = typeof time === 'number' ? time : time.getTime();
  if (!Number.isFinite(rawMs) || rawMs <= 0) {
    throw new RangeError('Invalid time value');
  }
  return rawMs < 1e12 ? Math.round(rawMs * 1000) : Math.round(rawMs);
}

/**
 * Parses a YYYY-MM-DD date string into a calendar-verified integer (YYYYMMDD) or null.
 * Rejects impossible dates like 2026-02-31.
 */
function parseYmdToInt(dateStr: string): number | null {
  if (!dateStr || !EXPIRY_DATE_RE.test(dateStr)) return null;
  const y = Number(dateStr.slice(0, 4));
  const m = Number(dateStr.slice(5, 7));
  const d = Number(dateStr.slice(8, 10));
  if (
    !Number.isInteger(y) ||
    !Number.isInteger(m) ||
    !Number.isInteger(d) ||
    m < 1 ||
    m > 12 ||
    d < 1 ||
    d > 31
  ) {
    return null;
  }
  const verify = new Date(Date.UTC(y, m - 1, d));
  if (
    verify.getUTCFullYear() !== y ||
    verify.getUTCMonth() + 1 !== m ||
    verify.getUTCDate() !== d
  ) {
    return null;
  }
  return y * 10000 + m * 100 + d;
}

/**
 * Decomposes any epoch timestamp (ms/s) or Date into IST calendar and clock components.
 */
export function marketParts(
  time: number | Date = Date.now()
): MarketTimeParts {
  const safeMs = normalizeSessionEpochMs(time);
  const ist = new Date(safeMs + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth() + 1;
  const day = ist.getUTCDate();
  const weekday = ist.getUTCDay();
  const hour = ist.getUTCHours();
  const minute = ist.getUTCMinutes();

  return {
    year,
    month,
    day,
    weekday,
    hour,
    minute,
    dateKey: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    minuteOfDay: hour * 60 + minute,
  };
}

/**
 * Zero-allocation method to get IST minute of the day (0 - 1439).
 * Uses pure integer modulo arithmetic (zero `new Date()` heap allocations).
 */
export function getIstMinuteOfDay(time: number | Date = Date.now()): number {
  const safeMs = normalizeSessionEpochMs(time);
  const istMsInDay = (((safeMs + IST_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS;
  return Math.floor(istMsInDay / MINUTE_MS);
}

/**
 * Returns the market open minute for a specific date (handles per-date Muhurat vs regular 09:15 IST).
 */
export function marketOpenMinuteFor(time: number | Date = Date.now()): number {
  const safeMs = normalizeSessionEpochMs(time);
  const muhurat = getMuhuratSessionBoundsMinutes(safeMs);
  if (muhurat) return muhurat.openMin;
  return MARKET_OPEN_MINUTE;
}

/**
 * Accurately determines the market/derivatives close minute for a specific IST date:
 * - Muhurat Day: exact annual Muhurat close minute from MARKET_CALENDAR
 * - Pre 3 Aug 2026: 15:30 IST
 * - 3 Aug 2026 – 6 Dec 2026: 15:40 IST (CAS Phase 1)
 * - From 7 Dec 2026: 15:45 IST (Revised CAS; 15:30 IST if expiring Index option)
 */
export function marketCloseMinuteFor(
  time: number | Date = Date.now(),
  options?: SessionCloseOptions
): number {
  const safeMs = normalizeSessionEpochMs(time);
  const muhurat = getMuhuratSessionBoundsMinutes(safeMs);
  if (muhurat) return muhurat.closeMin;

  const dateInt = getIstDateInt(safeMs);
  if (dateInt >= REVISED_CAS_EFFECTIVE_DATE_INT) {
    return options?.isIndex
      ? INDEX_EXPIRY_CLOSE_MINUTE
      : DERIVATIVES_CLOSE_MINUTE;
  }
  if (dateInt >= CAS_EFFECTIVE_DATE_INT) {
    return CAS_PHASE1_CLOSE_MINUTE;
  }
  return LEGACY_CLOSE_MINUTE;
}

/**
 * Validates if a specific timestamp falls strictly within an active NSE trading session.
 */
export function isMarketSessionTime(time: number | Date = Date.now()): boolean {
  const safeMs = normalizeSessionEpochMs(time);
  if (!isTradingDay(safeMs)) return false;

  const minOfDay = getIstMinuteOfDay(safeMs);
  const openMin = marketOpenMinuteFor(safeMs);
  const closeMin = marketCloseMinuteFor(safeMs);

  return minOfDay >= openMin && minOfDay <= closeMin;
}

/**
 * Calculates absolute epoch millisecond timestamps for the open and close
 * of the session on a given date using zero-allocation integer math.
 */
export function marketSessionBounds(
  time: number | Date = Date.now(),
  options?: SessionCloseOptions
): { open: number; close: number } {
  const safeMs = normalizeSessionEpochMs(time);
  const istDayStartMs =
    Math.floor((safeMs + IST_OFFSET_MS) / DAY_MS) * DAY_MS;
  const midnightIstEpoch = istDayStartMs - IST_OFFSET_MS;
  const openMin = marketOpenMinuteFor(safeMs);
  const closeMin = marketCloseMinuteFor(safeMs, options);

  return {
    open: midnightIstEpoch + openMin * MINUTE_MS,
    close: midnightIstEpoch + closeMin * MINUTE_MS,
  };
}

/**
 * Precise Expiry Settlement Check.
 * An expiry is settled only when its specific date's derivatives close minute has passed
 * (15:30 IST for expiring Index contracts post 7 Dec 2026; 15:45 IST for stock F&O).
 * Malformed date strings safely return false.
 */
export function isExpirySettled(
  expiryDateStr: string,
  time: number | Date = Date.now(),
  options?: SessionCloseOptions
): boolean {
  const expiryInt = parseYmdToInt(expiryDateStr);
  if (expiryInt === null) return false;

  const safeMs = normalizeSessionEpochMs(time);
  const currentInt = getIstDateInt(safeMs);

  if (expiryInt < currentInt) return true;
  if (expiryInt > currentInt) return false;

  return getIstMinuteOfDay(safeMs) > marketCloseMinuteFor(safeMs, options);
}

/**
 * Filters and returns active live expiry dates in ascending chronological order.
 */
export function filterLiveExpiries(
  expiries: readonly string[],
  time: number | Date = Date.now(),
  options?: SessionCloseOptions
): string[] {
  const safeMs = normalizeSessionEpochMs(time);
  const unique = Array.from(new Set(expiries));
  return unique
    .filter(
      (exp) =>
        parseYmdToInt(exp) !== null && !isExpirySettled(exp, safeMs, options)
    )
    .sort();
}

/**
 * Evaluates trader-facing market phase across Pre-CAS, CAS Phase 1,
 * Revised CAS (Dec 7, 2026+), and Muhurat special sessions.
 */
export function getMarketPhase(time: number | Date = Date.now()): MarketPhase {
  const safeMs = normalizeSessionEpochMs(time);
  if (!isTradingDay(safeMs)) return 'closed';

  const minOfDay = getIstMinuteOfDay(safeMs);

  if (isMuhuratTradingDay(safeMs)) {
    const muhurat = getMuhuratSessionBoundsMinutes(safeMs);
    if (!muhurat) return 'closed';
    if (minOfDay < muhurat.openMin) return 'pre-open';
    return minOfDay <= muhurat.closeMin ? 'muhurat-session' : 'closed';
  }

  if (minOfDay < MARKET_OPEN_MINUTE) return 'pre-open';

  const dateInt = getIstDateInt(safeMs);

  if (dateInt >= REVISED_CAS_EFFECTIVE_DATE_INT) {
    if (minOfDay < CAS_START_MINUTE) return 'continuous';
    if (minOfDay < CAS_END_MINUTE) return 'closing-auction';
    if (minOfDay <= DERIVATIVES_CLOSE_MINUTE) return 'derivatives-close';
    return 'closed';
  }

  if (dateInt >= CAS_EFFECTIVE_DATE_INT) {
    if (minOfDay < CAS_PHASE1_START_MINUTE) return 'continuous';
    if (minOfDay < CAS_PHASE1_END_MINUTE) return 'closing-auction';
    if (minOfDay <= CAS_PHASE1_CLOSE_MINUTE) return 'derivatives-close';
    return 'closed';
  }

  return minOfDay <= LEGACY_CLOSE_MINUTE ? 'continuous' : 'closed';
}

/**
 * Progress of the current market session (0.0 to 1.0).
 * Used for intraday volume pace & timeline normalization.
 */
export function marketSessionProgress(time: number | Date = Date.now()): number {
  const safeMs = normalizeSessionEpochMs(time);
  const minOfDay = getIstMinuteOfDay(safeMs);
  const openMin = marketOpenMinuteFor(safeMs);
  const closeMin = marketCloseMinuteFor(safeMs);

  const clamped = Math.min(closeMin, Math.max(openMin, minOfDay));
  const progress = (clamped - openMin) / Math.max(1, closeMin - openMin);

  return Number(progress.toFixed(4));
}

let sessionDateCache = {
  minuteKey: -1,
  dateString: '',
};

/**
 * Resolves the canonical "current" trading date (YYYY-MM-DD in IST).
 * If today is a holiday/weekend or pre-open, returns the last valid trading day date.
 */
export function getLatestTradingSessionDate(
  time: number | Date = Date.now()
): string {
  const safeMs = normalizeSessionEpochMs(time);
  const currentMinuteKey = Math.floor(safeMs / MINUTE_MS);

  if (
    sessionDateCache.minuteKey === currentMinuteKey &&
    sessionDateCache.dateString
  ) {
    return sessionDateCache.dateString;
  }

  const isTodayTrading = isTradingDay(safeMs);
  const minOfDay = getIstMinuteOfDay(safeMs);
  const openMin = marketOpenMinuteFor(safeMs);

  let targetMs = safeMs;
  if (!isTodayTrading || minOfDay < openMin) {
    targetMs = getPreviousTradingDay(1, safeMs);
  }

  const dateInt = getIstDateInt(targetMs);
  const y = Math.floor(dateInt / 10000);
  const m = String(Math.floor((dateInt % 10000) / 100)).padStart(2, '0');
  const d = String(dateInt % 100).padStart(2, '0');

  const resolvedDate = `${y}-${m}-${d}`;

  sessionDateCache = {
    minuteKey: currentMinuteKey,
    dateString: resolvedDate,
  };

  return resolvedDate;
}

/**
 * Calculates exact trading sessions remaining until expiry (fractional).
 */
export function tradingDaysUntil(
  expiry: string | number | Date,
  asOf: number | Date = Date.now()
): number | null {
  let asOfMs: number;
  try {
    asOfMs = normalizeSessionEpochMs(asOf);
  } catch {
    return null;
  }

  let expiryInt: number | null = null;
  if (typeof expiry === 'string') {
    expiryInt = parseYmdToInt(expiry.trim());
  } else {
    try {
      const endMs = normalizeSessionEpochMs(expiry);
      expiryInt = getIstDateInt(endMs);
    } catch {
      return null;
    }
  }

  if (expiryInt === null) return null;

  const startInt = getIstDateInt(asOfMs);
  if (startInt > expiryInt) return 0;

  let sessions = 0;
  if (isTradingDay(asOfMs)) {
    sessions += Math.max(0, 1 - marketSessionProgress(asOfMs));
  }

  const MAX_LOOKAHEAD_DAYS = 400;
  for (let i = 1; i <= MAX_LOOKAHEAD_DAYS; i += 1) {
    const cursor = asOfMs + i * DAY_MS;
    const cursorInt = getIstDateInt(cursor);
    if (cursorInt > expiryInt) break;
    if (isTradingDay(cursor)) {
      sessions += 1;
    }
  }

  return Number(sessions.toFixed(2));
}

const MARKET_CLOCK_FORMAT = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

export function formatMarketClockTime(
  time: number | Date = Date.now()
): string {
  const safeMs = normalizeSessionEpochMs(time);
  const formatted = MARKET_CLOCK_FORMAT.format(new Date(safeMs));
  return formatted.replace(
    /\s?(am|pm)$/i,
    (match) => ` ${match.trim().toUpperCase()}`
  );
}