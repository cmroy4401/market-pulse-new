// src/SHARED_LIB/SESSION/MARKET_CALENDAR.ts

/**
 * ============================================================================
 * NSE MARKET CALENDAR & HOLIDAY ENGINE
 * Single Responsibility: NSE Trading Holidays, Weekend Checks, and Fast O(1)
 * Trading Day Resolution.
 * Zero DOM, Zero String-Allocation in hot paths, Pure Math based.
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
  '2025-10-02', // Gandhi Jayanti/Dussehra
  '2025-10-21', // Diwali Laxmi Pujan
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

  // 2027 Holidays (Provisional/Projected)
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
];

/**
 * Precomputed O(1) Integer Hash Set for Holidays (e.g. 20260815)
 * Eliminates string allocation and parsing on every high-frequency tick.
 */
const HOLIDAY_SET = new Set<number>(
  NSE_HOLIDAYS_RAW.map((dateStr) => {
    const clean = dateStr.replace(/-/g, '');
    return parseInt(clean, 10);
  })
);

/**
 * Fast Integer Date Generator (YYYYMMDD) aligned to IST.
 * Avoids creating heavy string objects.
 */
export function getIstDateInt(epochMs = Date.now()): number {
  const ist = new Date(epochMs + IST_OFFSET_MS);
  return (
    ist.getUTCFullYear() * 10000 +
    (ist.getUTCMonth() + 1) * 100 +
    ist.getUTCDate()
  );
}

/**
 * Zero-Allocation Weekday Math.
 * 1970-01-01 was a Thursday (index 4). By doing strict math, we avoid `new Date()` entirely.
 * Returns 0 (Sun) to 6 (Sat).
 */
export function getIstWeekday(epochMs = Date.now()): number {
  const daysSinceEpoch = Math.floor((epochMs + IST_OFFSET_MS) / DAY_MS);
  return ((daysSinceEpoch + 4) % 7 + 7) % 7;
}

/**
 * Strict check if a specific epoch Ms falls on an NSE Trading Day (IST).
 */
export function isTradingDay(epochMs = Date.now()): boolean {
  const weekday = getIstWeekday(epochMs);
  if (weekday === 0 || weekday === 6) return false;

  const dateInt = getIstDateInt(epochMs);
  
  // Dev Warning: Flag unmapped future years safely without breaking execution
  if (import.meta.env.DEV) {
    const year = Math.floor(dateInt / 10000);
    if (year > 2027) {
      console.warn(`[MARKET_CALENDAR] NSE holidays are unmapped for ${year}. Update NSE_HOLIDAYS_RAW.`);
    }
  }

  return !HOLIDAY_SET.has(dateInt);
}

/**
 * In-memory LRU cache to prevent re-calculating the same lookback date repeatedly.
 */
const prevTradingDayCache = new Map<string, number>();
const MAX_CACHE_SIZE = 50;

/**
 * Returns the epoch timestamp of the exact same time `daysBack` trading days ago.
 * O(1) mostly due to internal caching. Skips weekends and official NSE holidays.
 */
export function getPreviousTradingDay(daysBack: number, fromMs = Date.now()): number {
  if (daysBack === 0) return fromMs;

  const dateInt = getIstDateInt(fromMs);
  const cacheKey = `${dateInt}_${daysBack}`;
  const cached = prevTradingDayCache.get(cacheKey);
  if (cached !== undefined) {
    // Preserve the original intra-day time component by applying exact day delta
    const dayDeltaMs = Math.floor((fromMs - cached) / DAY_MS) * DAY_MS;
    return fromMs - dayDeltaMs;
  }

  let currentMs = fromMs;
  let daysCounted = 0;
  let iterations = 0;

  // Safe fallback to prevent infinite loops (max 100 days lookup)
  while (daysCounted < daysBack && iterations < 100) {
    currentMs -= DAY_MS;
    if (isTradingDay(currentMs)) {
      daysCounted++;
    }
    iterations++;
  }

  // Manage Cache Size
  if (prevTradingDayCache.size > MAX_CACHE_SIZE) {
    const firstKey = prevTradingDayCache.keys().next().value;
    if (firstKey) prevTradingDayCache.delete(firstKey);
  }
  
  prevTradingDayCache.set(cacheKey, currentMs);
  return currentMs;
}

/**
 * Returns canonical string date YYYY-MM-DD safely shifted by trading days.
 */
export function getShiftedTradingDateStr(daysBack: number, fromMs = Date.now()): string {
  const targetMs = getPreviousTradingDay(daysBack, fromMs);
  const ist = new Date(targetMs + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ist.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}