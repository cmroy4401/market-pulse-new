// src/SHARED_LIB/SESSION/MARKET_CALENDAR.ts

/**
 * ============================================================================
 * NSE MARKET CALENDAR & HOLIDAY ENGINE
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: NSE Trading Holidays, Per-Date Muhurat Special Session
 * Schedule, Weekend Checks, and Fast O(1) Trading Day Resolution.
 * Zero DOM, Zero String-Allocation in hot paths, Pure Epoch Arithmetic.
 * ============================================================================
 */

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

export interface MuhuratSessionBounds {
  readonly openMin: number;
  readonly closeMin: number;
}

/**
 * NSE trading holidays (2025–2026 verified; 2027 tentative until NSE circular).
 * Format: YYYY-MM-DD.
 */
const NSE_HOLIDAYS_RAW = [
  // 2025 NSE trading holidays
  '2025-02-26', // Mahashivratri
  '2025-03-14', // Holi
  '2025-03-31', // Id-Ul-Fitr
  '2025-04-10', // Mahavir Jayanti
  '2025-04-14', // Ambedkar Jayanti
  '2025-04-18', // Good Friday
  '2025-05-01', // Maharashtra Day
  '2025-08-15', // Independence Day
  '2025-08-27', // Ganesh Chaturthi
  '2025-10-02', // Gandhi Jayanti / Dussehra
  '2025-10-21', // Diwali Laxmi Pujan (Regular session closed; Muhurat session only)
  '2025-10-22', // Diwali Balipratipada
  '2025-11-05', // Guru Nanak Jayanti
  '2025-12-25', // Christmas

  // 2026 NSE trading holidays
  '2026-01-15', // Municipal Corporation Election (Maharashtra)
  '2026-01-26', // Republic Day
  '2026-03-03', // Holi
  '2026-03-26', // Shri Ram Navami
  '2026-03-31', // Shri Mahavir Jayanti
  '2026-04-03', // Good Friday
  '2026-04-14', // Dr. Ambedkar Jayanti
  '2026-05-01', // Maharashtra Day
  '2026-05-28', // Bakri Id (Eid ul-Adha)
  '2026-06-26', // Muharram
  '2026-09-14', // Ganesh Chaturthi
  '2026-10-02', // Mahatma Gandhi Jayanti
  '2026-10-20', // Dussehra
  '2026-11-10', // Diwali (Balipratipada)
  '2026-11-24', // Guru Nanak Jayanti
  '2026-12-25', // Christmas

  // 2027 Holidays (Tentative until official NSE circular)
  '2027-01-26', // Republic Day (Tue)
  '2027-03-06', // Maha Shivaratri (Sat)
  '2027-03-10', // Id-Ul-Fitr / Ramzan Eid (Wed, tentative lunar)
  '2027-03-22', // Holi (Mon, tentative)
  '2027-03-26', // Good Friday (Fri)
  '2027-04-14', // Dr. Ambedkar Jayanti (Wed)
  '2027-04-15', // Shri Ram Navami (Thu)
  '2027-04-19', // Shri Mahavir Jayanti (Mon)
  '2027-05-01', // Maharashtra Day (Sat)
  '2027-05-17', // Bakri Id / Eid-ul-Zuha (Mon, tentative lunar)
  '2027-06-16', // Muharram (Wed, tentative lunar)
  '2027-08-15', // Independence Day (Sun)
  '2027-09-04', // Ganesh Chaturthi (Sat)
  '2027-10-02', // Mahatma Gandhi Jayanti (Sat)
  '2027-10-09', // Dussehra (Sat)
  '2027-10-29', // Diwali Laxmi Pujan (Fri; regular closed, Muhurat session only)
  '2027-11-14', // Guru Nanak Jayanti (Sun)
  '2027-12-25', // Christmas (Sat)
] as const;

/**
 * Precomputed O(1) Integer Hash Set for Holidays (e.g. 20261002).
 * Eliminates string allocation and parsing on every high-frequency tick.
 */
const HOLIDAY_SET = new Set<number>(
  NSE_HOLIDAYS_RAW.map((dateStr) => parseInt(dateStr.replace(/-/g, ''), 10))
);

/**
 * Special Muhurat Trading Session Schedule (Diwali Laxmi Pujan) keyed by YYYYMMDD integer.
 * - 2025-10-21: 13:45 – 14:45 IST
 * - 2026-11-08: 14:20 – 15:40 IST
 * - 2027-10-29: 18:15 – 19:15 IST (Provisional until NSE circular)
 */
const MUHURAT_SESSION_BOUNDS: ReadonlyMap<number, MuhuratSessionBounds> =
  new Map<number, MuhuratSessionBounds>([
    [20251021, Object.freeze({ openMin: 13 * 60 + 45, closeMin: 14 * 60 + 45 })],
    [20261108, Object.freeze({ openMin: 14 * 60 + 20, closeMin: 15 * 60 + 40 })],
    [20271029, Object.freeze({ openMin: 18 * 60 + 15, closeMin: 19 * 60 + 15 })],
  ]);

const MAX_MAPPED_HOLIDAY_YEAR = 2027;
const warnedUnmappedYears = new Set<number>();

function assertFiniteEpoch(epochMs: number): number {
  if (!Number.isFinite(epochMs)) {
    throw new RangeError('Invalid time value');
  }
  return epochMs;
}

/**
 * Fast Integer Date Generator (YYYYMMDD) aligned to IST.
 */
export function getIstDateInt(epochMs: number = Date.now()): number {
  const safeMs = assertFiniteEpoch(epochMs);
  const ist = new Date(safeMs + IST_OFFSET_MS);
  return (
    ist.getUTCFullYear() * 10000 +
    (ist.getUTCMonth() + 1) * 100 +
    ist.getUTCDate()
  );
}

/**
 * Zero-Allocation Weekday Math.
 * 1970-01-01 was a Thursday (index 4).
 * Returns 0 (Sun) to 6 (Sat) in IST.
 */
export function getIstWeekday(epochMs: number = Date.now()): number {
  const safeMs = assertFiniteEpoch(epochMs);
  const daysSinceEpoch = Math.floor((safeMs + IST_OFFSET_MS) / DAY_MS);
  return (((daysSinceEpoch + 4) % 7) + 7) % 7;
}

/**
 * Returns true if the given IST timestamp falls on a declared NSE holiday.
 */
export function isMarketHoliday(epochMs: number = Date.now()): boolean {
  const dateInt = getIstDateInt(epochMs);

  const isDev =
    typeof import.meta !== 'undefined' && Boolean(import.meta.env?.DEV);
  if (isDev) {
    const year = Math.floor(dateInt / 10000);
    if (year > MAX_MAPPED_HOLIDAY_YEAR && !warnedUnmappedYears.has(year)) {
      warnedUnmappedYears.add(year);
      console.warn(
        `[MARKET_CALENDAR] NSE holidays are unmapped for ${year}. Update NSE_HOLIDAYS_RAW.`
      );
    }
  }

  return HOLIDAY_SET.has(dateInt);
}

/**
 * Checks if a specific date is designated for special Muhurat Trading.
 */
export function isMuhuratTradingDay(epochMs: number = Date.now()): boolean {
  return MUHURAT_SESSION_BOUNDS.has(getIstDateInt(epochMs));
}

/**
 * Returns exact IST open/close minutes for a Muhurat Trading date, or null for regular days.
 */
export function getMuhuratSessionBoundsMinutes(
  epochMs: number = Date.now()
): MuhuratSessionBounds | null {
  return MUHURAT_SESSION_BOUNDS.get(getIstDateInt(epochMs)) ?? null;
}

/**
 * Strict check if a specific epoch ms falls on an NSE Trading Day (IST).
 * Returns true for Muhurat Trading days even if they fall on a weekend or regular holiday.
 */
export function isTradingDay(epochMs: number = Date.now()): boolean {
  const dateInt = getIstDateInt(epochMs);
  if (MUHURAT_SESSION_BOUNDS.has(dateInt)) return true;

  const weekday = getIstWeekday(epochMs);
  if (weekday === 0 || weekday === 6) return false;
  return !HOLIDAY_SET.has(dateInt);
}

/**
 * Bounded LRU cache storing exact integer `calendarDaysBack` per (dateInt, daysBack)
 * so any intraday time-of-day query returns the exact prior trading session without
 * ever dropping a day due to timestamp ordering.
 */
const prevTradingDayCache = new Map<string, number>();
const MAX_CACHE_SIZE = 64;

/**
 * Returns the epoch timestamp of the exact same time `daysBack` trading days ago.
 * Skips weekends and official NSE holidays while preserving exact time-of-day.
 */
export function getPreviousTradingDay(
  daysBack: number,
  fromMs: number = Date.now()
): number {
  const safeMs = assertFiniteEpoch(fromMs);
  const safeDaysBack = Number.isFinite(daysBack)
    ? Math.max(0, Math.floor(daysBack))
    : 0;
  if (safeDaysBack === 0) return safeMs;

  const dateInt = getIstDateInt(safeMs);
  const cacheKey = `${dateInt}_${safeDaysBack}`;
  const cachedCalendarDays = prevTradingDayCache.get(cacheKey);

  if (cachedCalendarDays !== undefined) {
    // True LRU promotion on hit
    prevTradingDayCache.delete(cacheKey);
    prevTradingDayCache.set(cacheKey, cachedCalendarDays);
    return safeMs - cachedCalendarDays * DAY_MS;
  }

  let calendarDaysBack = 0;
  let tradingDaysCounted = 0;
  const maxCalendarWalk = Math.max(100, safeDaysBack * 3 + 30);

  while (tradingDaysCounted < safeDaysBack && calendarDaysBack < maxCalendarWalk) {
    calendarDaysBack += 1;
    if (isTradingDay(safeMs - calendarDaysBack * DAY_MS)) {
      tradingDaysCounted += 1;
    }
  }

  if (prevTradingDayCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = prevTradingDayCache.keys().next().value;
    if (oldestKey !== undefined) {
      prevTradingDayCache.delete(oldestKey);
    }
  }

  prevTradingDayCache.set(cacheKey, calendarDaysBack);
  return safeMs - calendarDaysBack * DAY_MS;
}

/**
 * Returns canonical IST string date YYYY-MM-DD safely shifted back by `daysBack` trading days.
 */
export function getShiftedTradingDateStr(
  daysBack: number,
  fromMs: number = Date.now()
): string {
  const targetMs = getPreviousTradingDay(daysBack, fromMs);
  const dateInt = getIstDateInt(targetMs);
  const y = Math.floor(dateInt / 10000);
  const m = String(Math.floor((dateInt % 10000) / 100)).padStart(2, '0');
  const d = String(dateInt % 100).padStart(2, '0');
  return `${y}-${m}-${d}`;
}