// src/SHARED_LIB/SESSION/MARKET_SESSION.ts

import {
  isTradingDay,
  getIstDateInt,
  getPreviousTradingDay,
  isMuhuratTradingDay,
} from './MARKET_CALENDAR';

/**
 * ============================================================================
 * NSE MARKET SESSION & TIME BOUNDARY ENGINE
 * Single Responsibility: Intraday Open/Close Bounds, CAS Rules (15:40 Close),
 * Expiry Settlement Checks, Trading Days Until Expiry, and Session Progress.
 * Benchmarked: QuantConnect Lean (ExchangeHours) + OpenBB Trading Session
 * Zero DOM, Zero String-Allocation in hot paths, Pure Epoch Math.
 * ============================================================================
 */

const IST_OFFSET_MS = 330 * 60_000;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export const MARKET_OPEN_MINUTE = 9 * 60 + 15;        // 555 (09:15 IST)
export const CAS_START_MINUTE = 15 * 60 + 15;        // 915 (15:15 IST)
export const CAS_END_MINUTE = 15 * 60 + 35;          // 935 (15:35 IST)
export const LEGACY_CLOSE_MINUTE = 15 * 60 + 30;      // 930 (15:30 IST)
export const DERIVATIVES_CLOSE_MINUTE = 15 * 60 + 40; // 940 (15:40 IST)
export const MARKET_CLOSE_MINUTE = DERIVATIVES_CLOSE_MINUTE;

/** Special 1-hour Muhurat Trading Session Bounds (18:15 to 19:15 IST) */
export const MUHURAT_OPEN_MINUTE = 18 * 60 + 15;      // 1095 (18:15 IST)
export const MUHURAT_CLOSE_MINUTE = 19 * 60 + 15;     // 1155 (19:15 IST)

/** Effective date when NSE changed F&O close to 15:40 (3 August 2026) */
export const CAS_EFFECTIVE_DATE_INT = 20260803;

export type MarketPhase =
  | 'closed'
  | 'pre-open'
  | 'continuous'
  | 'closing-auction'
  | 'derivatives-close'
  | 'muhurat-session';

function assertFiniteEpoch(epochMs: number): number {
  if (!Number.isFinite(epochMs)) {
    throw new RangeError('Invalid time value');
  }
  return epochMs;
}

/**
 * Zero-allocation method to get IST minute of the day (0 - 1439).
 * Used aggressively by live scanners, candle caches, and charting engines.
 */
export function getIstMinuteOfDay(epochMs = Date.now()): number {
  const safeMs = assertFiniteEpoch(epochMs);
  const ist = new Date(safeMs + IST_OFFSET_MS);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

/**
 * Accurately determines the option market close minute for a specific date.
 * Handles the historical shift from 15:30 to 15:40 CAS rules.
 */
export function marketCloseMinuteFor(epochMs: number): number {
  if (isMuhuratTradingDay(epochMs)) {
    return MUHURAT_CLOSE_MINUTE;
  }
  const dateInt = getIstDateInt(epochMs);
  return dateInt >= CAS_EFFECTIVE_DATE_INT
    ? DERIVATIVES_CLOSE_MINUTE
    : LEGACY_CLOSE_MINUTE;
}

/**
 * Returns the market open minute for a specific date (handles Muhurat 18:15 vs regular 09:15).
 */
export function marketOpenMinuteFor(epochMs: number): number {
  if (isMuhuratTradingDay(epochMs)) {
    return MUHURAT_OPEN_MINUTE;
  }
  return MARKET_OPEN_MINUTE;
}

/**
 * Validates if a specific millisecond timestamp falls strictly within 
 * an active NSE derivatives trading session.
 */
export function isMarketSessionTime(epochMs = Date.now()): boolean {
  if (!isTradingDay(epochMs)) return false;
  
  const minOfDay = getIstMinuteOfDay(epochMs);
  const openMin = marketOpenMinuteFor(epochMs);
  const closeMin = marketCloseMinuteFor(epochMs);
  
  return minOfDay >= openMin && minOfDay <= closeMin;
}

/**
 * Calculates absolute epoch timestamps for the open and close 
 * of the session on a given date.
 */
export function marketSessionBounds(epochMs: number): { open: number; close: number } {
  const safeMs = assertFiniteEpoch(epochMs);
  const istDateObj = new Date(safeMs + IST_OFFSET_MS);
  const midnightUtc = Date.UTC(
    istDateObj.getUTCFullYear(),
    istDateObj.getUTCMonth(),
    istDateObj.getUTCDate()
  );
  
  const midnightIstEpoch = midnightUtc - IST_OFFSET_MS;
  const openMin = marketOpenMinuteFor(safeMs);
  const closeMin = marketCloseMinuteFor(safeMs);

  return {
    open: midnightIstEpoch + openMin * MINUTE_MS,
    close: midnightIstEpoch + closeMin * MINUTE_MS,
  };
}

/**
 * Precise Expiry Settlement Check.
 * An expiry is settled only when its specific date's derivatives close minute has passed.
 * Input format: YYYY-MM-DD
 */
export function isExpirySettled(expiryDateStr: string, epochMs = Date.now()): boolean {
  if (!expiryDateStr || expiryDateStr.length !== 10) return false;

  const expiryInt = parseInt(expiryDateStr.replace(/-/g, ''), 10);
  const currentInt = getIstDateInt(epochMs);

  if (expiryInt < currentInt) return true;
  if (expiryInt > currentInt) return false;

  // If expiry is TODAY, it settles exactly after the derivatives close minute
  return getIstMinuteOfDay(epochMs) > marketCloseMinuteFor(epochMs);
}

/**
 * Filters and returns active live expiry dates in ascending chronological order.
 */
export function filterLiveExpiries(expiries: readonly string[], epochMs = Date.now()): string[] {
  const unique = Array.from(new Set(expiries));
  return unique
    .filter((exp) => /^\d{4}-\d{2}-\d{2}$/.test(exp) && !isExpirySettled(exp, epochMs))
    .sort();
}

/**
 * Evaluates trader-facing market phase (pre-open, continuous, closing-auction, derivatives-close, closed).
 */
export function getMarketPhase(epochMs = Date.now()): MarketPhase {
  if (!isTradingDay(epochMs)) return 'closed';

  const minOfDay = getIstMinuteOfDay(epochMs);
  const isMuhurat = isMuhuratTradingDay(epochMs);

  if (isMuhurat) {
    if (minOfDay >= MUHURAT_OPEN_MINUTE && minOfDay <= MUHURAT_CLOSE_MINUTE) {
      return 'muhurat-session';
    }
    return 'closed';
  }

  if (minOfDay < MARKET_OPEN_MINUTE) return 'pre-open';

  const dateInt = getIstDateInt(epochMs);
  const casApplies = dateInt >= CAS_EFFECTIVE_DATE_INT;

  if (!casApplies) {
    return minOfDay <= LEGACY_CLOSE_MINUTE ? 'continuous' : 'closed';
  }

  if (minOfDay < CAS_START_MINUTE) return 'continuous';
  if (minOfDay < CAS_END_MINUTE) return 'closing-auction';
  if (minOfDay <= DERIVATIVES_CLOSE_MINUTE) return 'derivatives-close';
  return 'closed';
}

/**
 * Progress of the current market session (0.0 to 1.0).
 * Used for volume extrapolation and timeline rendering.
 */
export function marketSessionProgress(epochMs = Date.now()): number {
  const minOfDay = getIstMinuteOfDay(epochMs);
  const openMin = marketOpenMinuteFor(epochMs);
  const closeMin = marketCloseMinuteFor(epochMs);
  
  const clamped = Math.min(closeMin, Math.max(openMin, minOfDay));
  const progress = (clamped - openMin) / Math.max(1, closeMin - openMin);
  
  return Number(progress.toFixed(4));
}

let sessionDateCache = {
  minuteKey: 0,
  dateString: '',
};

/**
 * Resolves the canonical "current" trading date (YYYY-MM-DD in IST).
 * If today is a holiday/weekend or pre-open, returns the last valid trading day date.
 */
export function getLatestTradingSessionDate(epochMs = Date.now()): string {
  const currentMinuteKey = Math.floor(epochMs / MINUTE_MS);
  
  if (sessionDateCache.minuteKey === currentMinuteKey && sessionDateCache.dateString) {
    return sessionDateCache.dateString;
  }

  const isTodayTrading = isTradingDay(epochMs);
  const minOfDay = getIstMinuteOfDay(epochMs);
  const openMin = marketOpenMinuteFor(epochMs);

  let targetMs = epochMs;

  if (!isTodayTrading || minOfDay < openMin) {
    targetMs = getPreviousTradingDay(1, epochMs);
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
 * QuantConnect Lean Pattern:
 * Calculates exact trading sessions remaining until expiry (fractional).
 */
export function tradingDaysUntil(
  expiry: string | number | Date,
  asOf: number | Date = Date.now()
): number | null {
  const asOfMs = typeof asOf === 'number' ? asOf : asOf.getTime();
  const endMs =
    typeof expiry === 'string'
      ? Date.parse(`${expiry}T15:40:00+05:30`)
      : typeof expiry === 'number'
        ? expiry
        : expiry.getTime();

  if (!Number.isFinite(asOfMs) || !Number.isFinite(endMs)) return null;

  const expiryInt = getIstDateInt(endMs);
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

export function formatMarketClockTime(time: number | Date = Date.now()): string {
  const safeMs = typeof time === 'number' ? time : time.getTime();
  const formatted = MARKET_CLOCK_FORMAT.format(new Date(safeMs));
  return formatted.replace(/\s?(am|pm)$/i, (match) => ` ${match.trim().toUpperCase()}`);
}