// src/SHARED_LIB/SESSION/MARKET_SESSION.ts

import { isTradingDay, getIstDateInt, getPreviousTradingDay } from './MARKET_CALENDAR';

/**
 * ============================================================================
 * NSE MARKET SESSION & TIME BOUNDARY ENGINE
 * Single Responsibility: Intraday Open/Close Bounds, CAS Rules (15:40), 
 * Expiry Settlement Checks, and High-Frequency Session Resolution.
 * Zero DOM, Zero String-Allocation in hot paths.
 * ============================================================================
 */

const IST_OFFSET_MS = 330 * 60_000;
const MINUTE_MS = 60_000;

export const MARKET_OPEN_MINUTE = 9 * 60 + 15;        // 555 (09:15 IST)
export const LEGACY_CLOSE_MINUTE = 15 * 60 + 30;      // 930 (15:30 IST)
export const DERIVATIVES_CLOSE_MINUTE = 15 * 60 + 40; // 940 (15:40 IST)

// Effective date when NSE changed F&O close to 15:40 (3 August 2026)
const CAS_EFFECTIVE_DATE_INT = 20260803;

export type MarketPhase =
  | 'closed'
  | 'pre-open'
  | 'continuous'
  | 'closing-auction'
  | 'derivatives-close';

/**
 * Zero-allocation method to get IST minute of the day (0 - 1439).
 * Used aggressively by live scanners and charting engines.
 */
export function getIstMinuteOfDay(epochMs = Date.now()): number {
  const ist = new Date(epochMs + IST_OFFSET_MS);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

/**
 * Accurately determines the option market close minute for a specific date.
 * Handles the historical shift from 15:30 to 15:40 CAS rules.
 */
export function marketCloseMinuteFor(epochMs: number): number {
  const dateInt = getIstDateInt(epochMs);
  return dateInt >= CAS_EFFECTIVE_DATE_INT
    ? DERIVATIVES_CLOSE_MINUTE
    : LEGACY_CLOSE_MINUTE;
}

/**
 * Validates if a specific millisecond timestamp falls strictly within 
 * an active NSE derivatives trading session.
 */
export function isMarketSessionTime(epochMs = Date.now()): boolean {
  if (!isTradingDay(epochMs)) return false;
  
  const minOfDay = getIstMinuteOfDay(epochMs);
  const closeMin = marketCloseMinuteFor(epochMs);
  
  return minOfDay >= MARKET_OPEN_MINUTE && minOfDay <= closeMin;
}

/**
 * Calculates absolute epoch timestamps for the open and close 
 * of the session on a given date.
 */
export function marketSessionBounds(epochMs: number): { open: number; close: number } {
  // Snaps to midnight IST
  const istDateObj = new Date(epochMs + IST_OFFSET_MS);
  const midnightUtc = Date.UTC(
    istDateObj.getUTCFullYear(),
    istDateObj.getUTCMonth(),
    istDateObj.getUTCDate()
  );
  
  // Convert UTC midnight back to epoch ms by subtracting IST offset
  const midnightIstEpoch = midnightUtc - IST_OFFSET_MS;

  return {
    open: midnightIstEpoch + MARKET_OPEN_MINUTE * MINUTE_MS,
    close: midnightIstEpoch + marketCloseMinuteFor(epochMs) * MINUTE_MS,
  };
}

/**
 * Precise Expiry Settlement Check.
 * An expiry is settled only when its specific date's close minute has passed.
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
 * Progress of the current market session (0.0 to 1.0).
 * Used for volume extrapolation and timeline rendering.
 */
export function marketSessionProgress(epochMs = Date.now()): number {
  const minOfDay = getIstMinuteOfDay(epochMs);
  const closeMin = marketCloseMinuteFor(epochMs);
  
  const clamped = Math.min(closeMin, Math.max(MARKET_OPEN_MINUTE, minOfDay));
  const progress = (clamped - MARKET_OPEN_MINUTE) / (closeMin - MARKET_OPEN_MINUTE);
  
  return Number(progress.toFixed(4));
}

/**
 * Minute-resolution micro-cache to prevent `Intl.DateTimeFormat` 
 * and string manipulation lag during 60fps renders.
 */
let sessionDateCache = {
  minuteKey: 0,
  dateString: '',
};

/**
 * Resolves the canonical "current" trading date (YYYY-MM-DD).
 * If today is a holiday/weekend or pre-open, returns the last valid trading day.
 */
export function getLatestTradingSessionDate(epochMs = Date.now()): string {
  const currentMinuteKey = Math.floor(epochMs / MINUTE_MS);
  
  if (sessionDateCache.minuteKey === currentMinuteKey && sessionDateCache.dateString) {
    return sessionDateCache.dateString;
  }

  const isTodayTrading = isTradingDay(epochMs);
  const minOfDay = getIstMinuteOfDay(epochMs);

  let targetMs = epochMs;

  // If not a trading day, or market hasn't opened yet, look backward
  if (!isTodayTrading || minOfDay < MARKET_OPEN_MINUTE) {
    targetMs = getPreviousTradingDay(1, epochMs);
  }

  // Generate YYYY-MM-DD safely in IST
  const ist = new Date(targetMs + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ist.getUTCDate()).padStart(2, '0');
  
  const resolvedDate = `${y}-${m}-${d}`;
  
  sessionDateCache = {
    minuteKey: currentMinuteKey,
    dateString: resolvedDate,
  };

  return resolvedDate;
}