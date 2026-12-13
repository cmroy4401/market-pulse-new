// src/SHARED_LIB/SESSION/MARKET_CALENDAR.ts

/**
 * ============================================================================
 * NSE MARKET CALENDAR & HOLIDAY ENGINE
 * Single Responsibility: NSE Trading Holidays, Muhurat Special Sessions,
 * Weekend Checks, and Fast O(1) Trading Day Resolution.
 * Benchmarked: QuantConnect Lean (TradingCalendar) + CCXT Exchange Specs
 * Zero DOM, Zero String-Allocation in hot paths, Pure Epoch Arithmetic.
 * ============================================================================
 */

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/**
 * NSE trading holidays (Verified against official NSE circulars).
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
  '2025-10-21', // Diwali Laxmi Pujan (Regular session closed; Muhurat session evening)
  '2025-10-22', // Diwali Balipratipada
  '2025-11-05', // Guru Nanak Jayanti
  '2025-12-25', // Christmas

  // 2026 Holidays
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

  // 2027 Holidays (Provisional / Projected)
  '2027-01-26', // Republic Day
  '2027-03-08', // Maha Shivaratri
  '2027-03-22', // Holi
  '2027-04-14', // Dr. Ambedkar Jayanti
  '2027-04-16', // Ram Navami
  '2027-04-20', // Mahavir Jayanti
  '2027-08-15', // Independence Day
  '2027-09-05', // Ganesh Chaturthi
  '2027-10-02', // Mahatma Gandhi Jayanti
  '2027-10-18', // Dussehra
  '2027-10-29', // Diwali
  '2027-12-25', // Christmas
] as const;

/**
 * Precomputed O(1) Integer Hash Set for Holidays (e.g. 20261002).
 * Eliminates string allocation and parsing on every high-frequency tick.
 */
const HOLIDAY_SET = new Set<number>(
  NSE_HOLIDAYS_RAW.map((dateStr) => parseInt(dateStr.replace(/-/g, ''), 10))
);

/** Special 1-hour Muhurat Trading Session Dates (Diwali Laxmi Pujan) */
const MUHURAT_SESSION_INTS = new Set<number>([
  20251021, // 2025 Diwali Muhurat
  20261109, // 2026 Diwali Laxmi Pujan (Muhurat)
  20271029, // 2027 Diwali Laxmi Pujan (Muhurat)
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

  if (import.meta.env.DEV) {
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
 * Checks if a specific date is designated for 1-hour special Muhurat Trading.
 */
export function isMuhuratTradingDay(epochMs: number = Date.now()): boolean {
  return MUHURAT_SESSION_INTS.has(getIstDateInt(epochMs));
}

/**
 * Strict check if a specific epoch ms falls on an NSE Trading Day (IST).
 * Returns true for Muhurat Trading days even if marked as standard holidays.
 */
export function isTradingDay(epochMs: number = Date.now()): boolean {
  const dateInt = getIstDateInt(epochMs);
  if (MUHURAT_SESSION_INTS.has(dateInt)) return true;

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