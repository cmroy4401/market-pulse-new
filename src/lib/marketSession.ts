const MARKET_TIME_ZONE = 'Asia/Kolkata';
export const MARKET_OPEN_MINUTE = 9 * 60 + 15;
export const CAS_EFFECTIVE_DATE = '2026-08-03';
export const CAS_START_MINUTE = 15 * 60 + 15;
export const CAS_END_MINUTE = 15 * 60 + 35;
const LEGACY_MARKET_CLOSE_MINUTE = 15 * 60 + 30;
export const DERIVATIVES_CLOSE_MINUTE = 15 * 60 + 40;
export const MARKET_CLOSE_MINUTE = DERIVATIVES_CLOSE_MINUTE;

export type MarketPhase =
  | 'closed'
  | 'pre-open'
  | 'continuous'
  | 'closing-auction'
  | 'derivatives-close';

const IST_OFFSET_MS = 330 * 60_000;

export function marketParts(time: number | Date) {
  const ms = typeof time === 'number' ? time : time.getTime();
  if (!Number.isFinite(ms)) throw new RangeError('Invalid time value');
  const ist = new Date(ms + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth() + 1;
  const day = ist.getUTCDate();
  const hour = ist.getUTCHours();
  const minute = ist.getUTCMinutes();
  return {
    year,
    month,
    day,
    weekday: ist.getUTCDay(),
    hour,
    minute,
    dateKey: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    minuteOfDay: hour * 60 + minute,
  };
}

const NSE_HOLIDAYS = new Set([
  '2025-02-26', '2025-03-14', '2025-03-31', '2025-04-10', '2025-04-14',
  '2025-04-18', '2025-05-01', '2025-08-15', '2025-08-27', '2025-10-02',
  '2025-10-21', '2025-10-22', '2025-11-05', '2025-12-25',
  '2026-01-15', '2026-01-26', '2026-03-03', '2026-03-26', '2026-03-31',
  '2026-04-03', '2026-04-14', '2026-05-01', '2026-05-28', '2026-06-26',
  '2026-09-14', '2026-10-02', '2026-10-20', '2026-11-10', '2026-11-24',
  '2026-12-25',
  '2027-01-26', '2027-03-08', '2027-03-22', '2027-04-14', '2027-04-16',
  '2027-04-20', '2027-08-15', '2027-09-05', '2027-10-02', '2027-10-18',
  '2027-10-29', '2027-12-25',
]);

function isMarketHoliday(dateKey: string): boolean {
  return NSE_HOLIDAYS.has(dateKey);
}

export function getPreviousTradingDay(daysBack: number, fromDate: Date = new Date()): Date {
  let currentMs = fromDate.getTime();
  let daysCounted = 0;
  let iterations = 0;
  while (daysCounted < daysBack && iterations < 100) {
    currentMs -= 86400_000;
    const parts = marketParts(currentMs);
    const isWeekend = parts.weekday === 0 || parts.weekday === 6;
    if (!isWeekend && !isMarketHoliday(parts.dateKey)) {
      daysCounted++;
    }
    iterations++;
  }
  return new Date(currentMs);
}

export function isMarketSessionTime(time: number | Date): boolean {
  const parts = marketParts(time);
  const isWeekend = parts.weekday === 0 || parts.weekday === 6;
  const isHoliday = NSE_HOLIDAYS.has(parts.dateKey);
  const closeMinute = marketCloseMinuteFor(time);
  return !isWeekend && !isHoliday && parts.minuteOfDay >= MARKET_OPEN_MINUTE && parts.minuteOfDay <= closeMinute;
}

export function marketCloseMinuteFor(time: number | Date): number {
  return marketParts(time).dateKey >= CAS_EFFECTIVE_DATE
    ? DERIVATIVES_CLOSE_MINUTE
    : LEGACY_MARKET_CLOSE_MINUTE;
}

export function marketSessionBounds(time: number | Date): { open: number; close: number } {
  const midnight = Date.parse(`${marketParts(time).dateKey}T00:00:00+05:30`);
  return {
    open: midnight + MARKET_OPEN_MINUTE * 60_000,
    close: midnight + marketCloseMinuteFor(time) * 60_000,
  };
}

export function isExpirySettled(expiry: string, time: number | Date = Date.now()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry)) return false;
  const parts = marketParts(time);
  if (expiry < parts.dateKey) return true;
  if (expiry > parts.dateKey) return false;
  return parts.minuteOfDay > marketCloseMinuteFor(time);
}

export function filterLiveExpiries(expiries: string[], time: number | Date = Date.now()): string[] {
  return Array.from(new Set(expiries))
    .filter(expiry => /^\d{4}-\d{2}-\d{2}$/.test(expiry) && !isExpirySettled(expiry, time))
    .sort((a, b) => a.localeCompare(b));
}

export function getMarketPhase(time: number | Date): MarketPhase {
  const parts = marketParts(time);
  if (!isTradingDay(time)) return 'closed';
  if (parts.minuteOfDay < MARKET_OPEN_MINUTE) return 'pre-open';

  const casApplies = parts.dateKey >= CAS_EFFECTIVE_DATE;
  if (!casApplies) {
    return parts.minuteOfDay <= LEGACY_MARKET_CLOSE_MINUTE ? 'continuous' : 'closed';
  }
  if (parts.minuteOfDay < CAS_START_MINUTE) return 'continuous';
  if (parts.minuteOfDay < CAS_END_MINUTE) return 'closing-auction';
  if (parts.minuteOfDay <= DERIVATIVES_CLOSE_MINUTE) return 'derivatives-close';
  return 'closed';
}

export function isTradingDay(time: number | Date): boolean {
  const parts = marketParts(time);
  const isWeekend = parts.weekday === 0 || parts.weekday === 6;
  return !isWeekend && !NSE_HOLIDAYS.has(parts.dateKey);
}

const SESSION_DAY_FORMAT = new Intl.DateTimeFormat('en-CA', { timeZone: MARKET_TIME_ZONE });
let latestSessionMemo: { minute: number; date: string } | null = null;

export function getLatestTradingSessionDate(fromDate: Date = new Date()): string {
  const minute = Math.floor(fromDate.getTime() / 60_000);
  if (latestSessionMemo && latestSessionMemo.minute === minute) return latestSessionMemo.date;
  const parts = marketParts(fromDate);
  const date = !isTradingDay(fromDate) || parts.minuteOfDay < MARKET_OPEN_MINUTE
    ? SESSION_DAY_FORMAT.format(getPreviousTradingDay(1, fromDate))
    : parts.dateKey;
  if (Number.isFinite(minute)) latestSessionMemo = { minute, date };
  return date;
}

export function tradingDaysUntil(expiry: string | number | Date, asOf: number | Date = Date.now()): number | null {
  const asOfMs = typeof asOf === 'number' ? asOf : asOf.getTime();
  const endMs = typeof expiry === 'string'
    ? new Date(`${expiry}T00:00:00+05:30`).getTime()
    : typeof expiry === 'number' ? expiry : expiry.getTime();
  if (!Number.isFinite(asOfMs) || !Number.isFinite(endMs)) return null;

  const expiryKey = marketParts(endMs).dateKey;
  const startParts = marketParts(asOfMs);
  if (startParts.dateKey > expiryKey) return 0;

  let sessions = 0;
  if (isTradingDay(asOfMs)) sessions += Math.max(0, 1 - marketSessionProgress(asOfMs));

  const DAY_MS = 86_400_000;
  const MAX_LOOKAHEAD_DAYS = 400;
  for (let i = 1; i <= MAX_LOOKAHEAD_DAYS; i += 1) {
    const cursor = asOfMs + i * DAY_MS;
    const parts = marketParts(cursor);
    if (parts.dateKey > expiryKey) break;
    if (isTradingDay(cursor)) sessions += 1;
  }
  return sessions;
}

export function marketSessionProgress(time: number | Date): number {
  const minute = marketParts(time).minuteOfDay;
  const closeMinute = marketCloseMinuteFor(time);
  const clamped = Math.min(closeMinute, Math.max(MARKET_OPEN_MINUTE, minute));
  return (clamped - MARKET_OPEN_MINUTE) / (closeMinute - MARKET_OPEN_MINUTE);
}

const MARKET_CLOCK_FORMAT = new Intl.DateTimeFormat('en-IN', {
  timeZone: MARKET_TIME_ZONE,
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

export function formatMarketClockTime(time: number | Date): string {
  const formatted = MARKET_CLOCK_FORMAT.format(typeof time === 'number' ? new Date(time) : time);
  return formatted.replace(/\s?(am|pm)$/i, match => ` ${match.trim().toUpperCase()}`);
}
