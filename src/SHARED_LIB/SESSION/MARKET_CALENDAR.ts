// src/SHARED_LIB/SESSION/MARKET_CALENDAR.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/SESSION/MARKET_CALENDAR.ts — STEP 02 (FILE 01/37)
 * NSE/BSE TRADING CALENDAR, MUHURAT SESSIONS, ROLL RULES & YEARLY AUTO-SYNC
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the zero-dependency, timezone-safe Indian exchange (NSE/BSE)
 *   calendar engine for session status, expiry rolling, trading-day counts,
 *   and automatic yearly holiday synchronization:
 *     - Built-in verified registries: 2026 (365-day daily/swing lookback) +
 *       official 2027 circular (`NSE/FAOP/78112`) + special Muhurat / Budget
 *       sessions.
 *     - Automatic future-year (`2028+`) fixed Indian national holiday fallback
 *       (`26 Jan`, `15 Aug`, `2 Oct`, `25 Dec`) so offline mode never breaks.
 *     - Self-updating yearly sync engine (`syncMarketCalendar`,
 *       `ensureMarketCalendarFresh`) with `localStorage` persistence and a
 *       dual parser supporting Upstox v2 `/v2/market/holidays`, NSE official
 *       holiday-master (`CM`/`FO`), and normalized backend JSON payloads.
 *     - Pure UTC-safe `YYYY-MM-DD` civil-date arithmetic (zero browser TZ or
 *       DST drift), O(1) hash + O(log H) sorted bisect lookups, exact O(log H)
 *       trading-day counting, and QuantLib-style `Preceding`/`Following`
 *       holiday expiry roll conventions.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `API_ENDPOINTS`, `buildApiUrl` from `../../DATA_HUB` (used only
 *              when `syncMarketCalendar` runs; calendar math stays pure and
 *              safe in browser, Web Workers, and Termux/Node tests).
 *   - Exports: `CALENDAR_STORAGE_KEY`, `DEFAULT_CALENDAR_SYNC_ENDPOINT`,
 *              `NSE_HOLIDAYS_2026`, `NSE_HOLIDAYS_2027`,
 *              `NSE_SPECIAL_SESSIONS`, `IstDateKey`, `DayOfWeek`,
 *              `CalendarDayKind`, `HolidaySegment`, `HolidaySource`,
 *              `ExchangeHolidayEntry`, `SpecialSessionKind`,
 *              `SpecialSessionEntry`, `CalendarDayStatus`,
 *              `BusinessDayConvention`, `TradingDayCountOptions`,
 *              `CalendarOverridePatch`, `CalendarCoverageInfo`,
 *              `ParsedExternalCalendarPayload`, `CalendarSyncOptions`,
 *              `CalendarSyncResult`, `isValidDateKey`, `toIstDateKey`,
 *              `addCalendarDays`, `diffCalendarDays`, `getDayOfWeek`,
 *              `isWeekend`, `getHolidayInfo`, `isExchangeHoliday`,
 *              `getSpecialSessionInfo`, `isMuhuratTradingDay`,
 *              `isSpecialTradingDay`, `isTradingDay`, `isRegularTradingDay`,
 *              `getCalendarDayStatus`, `getPreviousTradingDay`,
 *              `getNextTradingDay`, `adjustToTradingDay`,
 *              `adjustExpiryForHoliday`, `countTradingDaysBetween`,
 *              `listTradingDaysInRange`, `getUpcomingHolidays`,
 *              `getCalendarCoverage`, `registerCalendarOverrides`,
 *              `resetCalendarOverrides`, `subscribeCalendarUpdates`,
 *              `parseExternalHolidayPayload`, `needsCalendarSync`,
 *              `syncMarketCalendar`, `ensureMarketCalendarFresh`.
 *   - State:   Module-scoped indexed holiday/special-session maps hydrated
 *              from built-in 2026–2027 registries plus persisted `localStorage`
 *              auto-synced overrides, singleflight sync promise, and listeners.
 *
 * Connected Modules:
 *   - Imports: `../../DATA_HUB` (`API_ENDPOINTS`, `buildApiUrl`).
 *   - Used by: `SESSION/MARKET_SESSION.ts`, `FORMAT/TIME_FORMATTERS.ts`,
 *              `STRATEGIES_LIB/`, `CHART_PAGE/`, `INTRADAY_BOOSTER/`,
 *              `HEADER_SHELL/`, and `DATA_HUB` consumers via `@/SHARED_LIB`.
 * ============================================================================
 */

import { API_ENDPOINTS, buildApiUrl } from '../../DATA_HUB';

export type IstDateKey = `${number}-${string}-${string}`;

/** `0 = Sunday, 1 = Monday, ..., 6 = Saturday`. */
export type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type HolidaySegment = 'EQ' | 'FO' | 'CD' | 'COM';

export type HolidaySource =
  | 'builtin-official'
  | 'fixed-national-fallback'
  | 'synced-upstox'
  | 'synced-nse'
  | 'synced-backend'
  | 'runtime-override';

export type CalendarDayKind =
  | 'regular-trading'
  | 'special-weekend-session'
  | 'muhurat-session'
  | 'exchange-holiday'
  | 'weekend';

export type SpecialSessionKind =
  | 'muhurat-session'
  | 'special-weekend-session';

export type BusinessDayConvention = 'preceding' | 'following';

export interface ExchangeHolidayEntry {
  readonly date: string;
  readonly name: string;
  readonly segments: readonly HolidaySegment[];
  readonly verified: boolean;
  readonly source: HolidaySource;
  readonly circular?: string;
}

export interface SpecialSessionEntry {
  readonly date: string;
  readonly name: string;
  readonly kind: SpecialSessionKind;
  /** Session open minute of day in IST (e.g., `555` = `09:15`, `1095` = `18:15`), or `null` if exchange timings TBA. */
  readonly openMinuteIst: number | null;
  /** Session close minute of day in IST (e.g., `930` = `15:30`, `1155` = `19:15`), or `null` if exchange timings TBA. */
  readonly closeMinuteIst: number | null;
  /** Optional pre-open start minute in IST (`null` if TBA). */
  readonly preOpenMinuteIst: number | null;
  readonly verified: boolean;
  readonly source: HolidaySource;
  readonly note?: string;
}

export interface CalendarDayStatus {
  readonly date: string;
  readonly dayOfWeek: DayOfWeek;
  readonly kind: CalendarDayKind;
  /** `true` whenever NSE/BSE has an active trading session (regular, weekend budget, or Muhurat). */
  readonly isTradingDay: boolean;
  /** `true` only for standard full-length `09:15–15:30` trading sessions. */
  readonly isRegularSession: boolean;
  readonly isWeekend: boolean;
  readonly holiday: ExchangeHolidayEntry | null;
  readonly specialSession: SpecialSessionEntry | null;
}

export interface TradingDayCountOptions {
  readonly includeStart?: boolean;
  readonly includeEnd?: boolean;
}

export interface CalendarOverridePatch {
  readonly holidays?: readonly ExchangeHolidayEntry[];
  readonly specialSessions?: readonly SpecialSessionEntry[];
  /** Explicit calendar years now covered by verified/synced exchange data. */
  readonly coveredYears?: readonly number[];
  /** Persist synced overrides into `localStorage` (default: `false`). */
  readonly persist?: boolean;
  readonly syncedAt?: number;
  readonly source?: HolidaySource;
}

export interface CalendarCoverageInfo {
  readonly builtinYears: readonly number[];
  readonly syncedYears: readonly number[];
  readonly coveredYears: readonly number[];
  readonly totalHolidays: number;
  readonly totalSpecialSessions: number;
  readonly lastSyncedAt: number | null;
  readonly lastSyncSource: HolidaySource | null;
  readonly version: number;
}

export interface ParsedExternalCalendarPayload {
  readonly holidays: readonly ExchangeHolidayEntry[];
  readonly specialSessions: readonly SpecialSessionEntry[];
  readonly coveredYears: readonly number[];
  readonly source: HolidaySource;
}

export interface CalendarSyncOptions {
  /** Backend or proxy endpoint returning NSE / Upstox / normalized holiday JSON. */
  readonly endpoint?: string;
  /** Optional year query hint (defaults to current IST year, or next year in December). */
  readonly year?: number;
  /** Bypass freshness check and force a network refresh. */
  readonly force?: boolean;
  /** Suppress network/404 errors and return `{ ok: false }` gracefully (default: `false`). */
  readonly silent?: boolean;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal | null;
}

export interface CalendarSyncResult {
  readonly ok: boolean;
  readonly skipped: boolean;
  readonly source: HolidaySource | null;
  readonly holidaysApplied: number;
  readonly specialSessionsApplied: number;
  readonly coveredYears: readonly number[];
  readonly syncedAt: number;
  readonly error: string | null;
}

export const CALENDAR_STORAGE_KEY = 'sp_market_calendar_cache_v1';
export const DEFAULT_CALENDAR_SYNC_ENDPOINT = '/api/calendar/holidays';

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1_000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SYNC_STALE_MS = 7 * DAY_MS;
const DEFAULT_SYNC_TIMEOUT_MS = 8_000;

const ALL_EQUITY_FO_SEGMENTS: readonly HolidaySegment[] = Object.freeze([
  'EQ',
  'FO',
]);

/**
 * Official 2026 NSE Equity & F&O weekday trading holidays
 * (retained for 365-day daily/swing candle lookbacks and prior-year DTE math).
 */
export const NSE_HOLIDAYS_2026: readonly ExchangeHolidayEntry[] = Object.freeze([
  Object.freeze({ date: '2026-01-26', name: 'Republic Day', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official' }),
  Object.freeze({ date: '2026-03-03', name: 'Holi', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official' }),
  Object.freeze({ date: '2026-03-26', name: 'Shri Ram Navami', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official' }),
  Object.freeze({ date: '2026-03-31', name: 'Shri Mahavir Jayanti', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official' }),
  Object.freeze({ date: '2026-04-03', name: 'Good Friday', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official' }),
  Object.freeze({ date: '2026-04-14', name: 'Dr. Baba Saheb Ambedkar Jayanti', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official' }),
  Object.freeze({ date: '2026-05-01', name: 'Maharashtra Day', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official' }),
  Object.freeze({ date: '2026-05-28', name: 'Bakri Id', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official' }),
  Object.freeze({ date: '2026-06-26', name: 'Muharram', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official' }),
  Object.freeze({ date: '2026-09-14', name: 'Ganesh Chaturthi', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official' }),
  Object.freeze({ date: '2026-10-02', name: 'Mahatma Gandhi Jayanti', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official' }),
  Object.freeze({ date: '2026-10-20', name: 'Dussehra', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official' }),
  Object.freeze({ date: '2026-11-10', name: 'Diwali-Balipratipada', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official' }),
  Object.freeze({ date: '2026-11-24', name: 'Prakash Gurpurb Sri Guru Nanak Dev', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official' }),
  Object.freeze({ date: '2026-12-25', name: 'Christmas', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official' }),
]);

/**
 * Official 2027 NSE Equity & F&O weekday trading holidays
 * (NSE Circular `NSE/FAOP/78112` issued 22 Dec 2026).
 */
export const NSE_HOLIDAYS_2027: readonly ExchangeHolidayEntry[] = Object.freeze([
  Object.freeze({ date: '2027-01-26', name: 'Republic Day', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official', circular: 'NSE/FAOP/78112' }),
  Object.freeze({ date: '2027-03-10', name: 'Id-Ul-Fitr (Ramadan Eid)', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official', circular: 'NSE/FAOP/78112' }),
  Object.freeze({ date: '2027-03-22', name: 'Holi', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official', circular: 'NSE/FAOP/78112' }),
  Object.freeze({ date: '2027-03-26', name: 'Good Friday', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official', circular: 'NSE/FAOP/78112' }),
  Object.freeze({ date: '2027-04-14', name: 'Dr. Baba Saheb Ambedkar Jayanti', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official', circular: 'NSE/FAOP/78112' }),
  Object.freeze({ date: '2027-04-15', name: 'Shri Ram Navami', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official', circular: 'NSE/FAOP/78112' }),
  Object.freeze({ date: '2027-04-19', name: 'Shri Mahavir Jayanti', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official', circular: 'NSE/FAOP/78112' }),
  Object.freeze({ date: '2027-05-17', name: 'Bakri Id', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official', circular: 'NSE/FAOP/78112' }),
  Object.freeze({ date: '2027-06-16', name: 'Muharram', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official', circular: 'NSE/FAOP/78112' }),
  Object.freeze({ date: '2027-10-29', name: 'Diwali Laxmi Pujan', segments: ALL_EQUITY_FO_SEGMENTS, verified: true, source: 'builtin-official', circular: 'NSE/FAOP/78112' }),
]);

/** Special live exchange sessions (Union Budget weekend & Diwali Muhurat). */
export const NSE_SPECIAL_SESSIONS: readonly SpecialSessionEntry[] = Object.freeze([
  Object.freeze({
    date: '2026-02-01',
    name: 'Union Budget Special Live Session',
    kind: 'special-weekend-session',
    preOpenMinuteIst: 540,
    openMinuteIst: 555,
    closeMinuteIst: 930,
    verified: true,
    source: 'builtin-official',
  }),
  Object.freeze({
    date: '2026-11-08',
    name: 'Diwali Laxmi Pujan Muhurat Trading',
    kind: 'muhurat-session',
    preOpenMinuteIst: 1080,
    openMinuteIst: 1095,
    closeMinuteIst: 1155,
    verified: true,
    source: 'builtin-official',
  }),
  Object.freeze({
    date: '2027-10-29',
    name: 'Diwali Laxmi Pujan Muhurat Trading',
    kind: 'muhurat-session',
    preOpenMinuteIst: null,
    openMinuteIst: null,
    closeMinuteIst: null,
    verified: true,
    source: 'builtin-official',
    note: 'Muhurat session timings are notified separately by NSE closer to Diwali.',
  }),
]);

const BUILTIN_YEARS: readonly number[] = Object.freeze([2026, 2027]);

const FIXED_NATIONAL_HOLIDAYS: readonly {
  readonly mmdd: string;
  readonly name: string;
}[] = Object.freeze([
  Object.freeze({ mmdd: '01-26', name: 'Republic Day' }),
  Object.freeze({ mmdd: '08-15', name: 'Independence Day' }),
  Object.freeze({ mmdd: '10-02', name: 'Mahatma Gandhi Jayanti' }),
  Object.freeze({ mmdd: '12-25', name: 'Christmas' }),
]);

/** Validates a real calendar date string strictly in `YYYY-MM-DD` format. */
export function isValidDateKey(value: unknown): value is IstDateKey {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/**
 * Converts a Unix epoch ms, `Date`, or `YYYY-MM-DD` string into a canonical
 * IST calendar date key (`YYYY-MM-DD`), completely immune to device timezone.
 */
export function toIstDateKey(input: number | Date | string = Date.now()): string {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (isValidDateKey(trimmed)) {
      return trimmed;
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed)) {
      return new Date(parsed + IST_OFFSET_MS).toISOString().slice(0, 10);
    }
    throw new RangeError(`Invalid calendar date input "${trimmed.slice(0, 32)}".`);
  }

  const ms = input instanceof Date ? input.getTime() : input;
  if (!Number.isFinite(ms)) {
    throw new RangeError('Invalid numeric/Date timestamp for IST date key.');
  }
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function parseValidatedDateParts(dateKey: string): {
  readonly y: number;
  readonly m: number;
  readonly d: number;
} {
  if (!isValidDateKey(dateKey)) {
    throw new RangeError(
      `Invalid calendar date "${String(dateKey).slice(0, 32)}" (expected YYYY-MM-DD).`
    );
  }
  const parts = dateKey.split('-');
  return {
    y: Number(parts[0]),
    m: Number(parts[1]),
    d: Number(parts[2]),
  };
}

/** Pure UTC civil-date shift (`YYYY-MM-DD` + `deltaDays`) with zero DST drift. */
export function addCalendarDays(dateKey: string, deltaDays: number): string {
  const { y, m, d } = parseValidatedDateParts(dateKey);
  const safeDelta = Number.isFinite(deltaDays) ? Math.trunc(deltaDays) : 0;
  return new Date(Date.UTC(y, m - 1, d + safeDelta)).toISOString().slice(0, 10);
}

/** Signed integer calendar days between two dates (`toDateKey - fromDateKey`). */
export function diffCalendarDays(fromDateKey: string, toDateKey: string): number {
  const from = parseValidatedDateParts(fromDateKey);
  const to = parseValidatedDateParts(toDateKey);
  const a = Date.UTC(from.y, from.m - 1, from.d);
  const b = Date.UTC(to.y, to.m - 1, to.d);
  return Math.round((b - a) / DAY_MS);
}

/** Returns civil day of week (`0 = Sun .. 6 = Sat`) strictly in UTC civil math. */
export function getDayOfWeek(dateKey: string): DayOfWeek {
  const { y, m, d } = parseValidatedDateParts(dateKey);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() as DayOfWeek;
}

/** Returns `true` for Saturday (`6`) or Sunday (`0`). */
export function isWeekend(dateKey: string): boolean {
  const dow = getDayOfWeek(dateKey);
  return dow === 0 || dow === 6;
}
interface PersistedCalendarBlob {
  readonly schema: 1;
  readonly syncedAt: number;
  readonly source: HolidaySource;
  readonly coveredYears: readonly number[];
  readonly holidays: readonly ExchangeHolidayEntry[];
  readonly specialSessions: readonly SpecialSessionEntry[];
}

const holidayMap = new Map<string, ExchangeHolidayEntry>();
const specialSessionMap = new Map<string, SpecialSessionEntry>();
const syncedYearsSet = new Set<number>();
const coveredYearsSet = new Set<number>();
const calendarListeners = new Set<() => void>();

let sortedHolidayDates: string[] = [];
let sortedSpecialDates: string[] = [];
let lastSyncedAt: number | null = null;
let lastSyncSource: HolidaySource | null = null;
let calendarVersion = 1;

function rebuildSortedIndexes(): void {
  sortedHolidayDates = [...holidayMap.keys()].sort((a, b) => a.localeCompare(b));
  sortedSpecialDates = [...specialSessionMap.keys()].sort((a, b) =>
    a.localeCompare(b)
  );
  calendarVersion += 1;
}

function notifyCalendarListeners(): void {
  for (const listener of calendarListeners) {
    try {
      listener();
    } catch {
      // Isolate subscriber failures.
    }
  }
}

function loadBuiltinEntries(): void {
  holidayMap.clear();
  specialSessionMap.clear();
  syncedYearsSet.clear();
  coveredYearsSet.clear();

  for (const year of BUILTIN_YEARS) {
    coveredYearsSet.add(year);
  }
  for (const h of NSE_HOLIDAYS_2026) {
    holidayMap.set(h.date, h);
  }
  for (const h of NSE_HOLIDAYS_2027) {
    holidayMap.set(h.date, h);
  }
  for (const s of NSE_SPECIAL_SESSIONS) {
    specialSessionMap.set(s.date, s);
  }
  lastSyncedAt = null;
  lastSyncSource = null;
}

function readPersistedBlob(): PersistedCalendarBlob | null {
  if (typeof globalThis.localStorage === 'undefined') {
    return null;
  }
  try {
    const raw = globalThis.localStorage.getItem(CALENDAR_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      (parsed as Record<string, unknown>).schema !== 1
    ) {
      return null;
    }
    const rec = parsed as Record<string, unknown>;
    if (
      !Array.isArray(rec.holidays) ||
      !Array.isArray(rec.specialSessions) ||
      !Array.isArray(rec.coveredYears) ||
      typeof rec.syncedAt !== 'number'
    ) {
      return null;
    }
    return parsed as PersistedCalendarBlob;
  } catch {
    return null;
  }
}

function writePersistedBlob(blob: PersistedCalendarBlob): void {
  if (typeof globalThis.localStorage === 'undefined') {
    return;
  }
  try {
    globalThis.localStorage.setItem(CALENDAR_STORAGE_KEY, JSON.stringify(blob));
  } catch {
    // Ignore private-mode / quota storage errors gracefully.
  }
}

function clearPersistedBlob(): void {
  if (typeof globalThis.localStorage === 'undefined') {
    return;
  }
  try {
    globalThis.localStorage.removeItem(CALENDAR_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors.
  }
}

function applyPatchInternal(patch: CalendarOverridePatch): void {
  if (Array.isArray(patch.holidays)) {
    for (const h of patch.holidays) {
      if (!h || !isValidDateKey(h.date) || typeof h.name !== 'string') {
        continue;
      }
      const cleanName = h.name.trim();
      if (!cleanName) {
        continue;
      }
      holidayMap.set(
        h.date,
        Object.freeze({
          date: h.date,
          name: cleanName,
          segments:
            Array.isArray(h.segments) && h.segments.length > 0
              ? Object.freeze([...h.segments])
              : ALL_EQUITY_FO_SEGMENTS,
          verified: Boolean(h.verified),
          source: h.source ?? patch.source ?? 'runtime-override',
          circular: h.circular,
        })
      );
      const yr = Number(h.date.slice(0, 4));
      if (Number.isInteger(yr) && yr >= 2026) {
        syncedYearsSet.add(yr);
      }
    }
  }

  if (Array.isArray(patch.specialSessions)) {
    for (const s of patch.specialSessions) {
      if (!s || !isValidDateKey(s.date) || typeof s.name !== 'string') {
        continue;
      }
      const cleanName = s.name.trim();
      if (!cleanName) {
        continue;
      }
      specialSessionMap.set(
        s.date,
        Object.freeze({
          date: s.date,
          name: cleanName,
          kind: s.kind,
          openMinuteIst:
            typeof s.openMinuteIst === 'number' && Number.isFinite(s.openMinuteIst)
              ? Math.round(s.openMinuteIst)
              : null,
          closeMinuteIst:
            typeof s.closeMinuteIst === 'number' && Number.isFinite(s.closeMinuteIst)
              ? Math.round(s.closeMinuteIst)
              : null,
          preOpenMinuteIst:
            typeof s.preOpenMinuteIst === 'number' &&
            Number.isFinite(s.preOpenMinuteIst)
              ? Math.round(s.preOpenMinuteIst)
              : null,
          verified: Boolean(s.verified),
          source: s.source ?? patch.source ?? 'runtime-override',
          note: s.note,
        })
      );
      const yr = Number(s.date.slice(0, 4));
      if (Number.isInteger(yr) && yr >= 2026) {
        syncedYearsSet.add(yr);
      }
    }
  }

  if (Array.isArray(patch.coveredYears)) {
    for (const yr of patch.coveredYears) {
      if (Number.isInteger(yr) && yr >= 2026) {
        syncedYearsSet.add(yr);
        coveredYearsSet.add(yr);
      }
    }
  }

  if (typeof patch.syncedAt === 'number' && Number.isFinite(patch.syncedAt)) {
    lastSyncedAt = Math.round(patch.syncedAt);
  }
  if (patch.source) {
    lastSyncSource = patch.source;
  }

  rebuildSortedIndexes();

  if (patch.persist) {
    const persistedHolidays = [...holidayMap.values()].filter(
      (h) => h.source !== 'builtin-official'
    );
    const persistedSpecials = [...specialSessionMap.values()].filter(
      (s) => s.source !== 'builtin-official'
    );
    writePersistedBlob({
      schema: 1,
      syncedAt: lastSyncedAt ?? Date.now(),
      source: lastSyncSource ?? 'synced-backend',
      coveredYears: [...syncedYearsSet].sort((a, b) => a - b),
      holidays: persistedHolidays,
      specialSessions: persistedSpecials,
    });
  }
}

// Initial hydration: built-in 2026–2027 + any previously auto-synced years in localStorage.
loadBuiltinEntries();
const initialPersisted = readPersistedBlob();
if (initialPersisted) {
  applyPatchInternal({
    holidays: initialPersisted.holidays,
    specialSessions: initialPersisted.specialSessions,
    coveredYears: initialPersisted.coveredYears,
    syncedAt: initialPersisted.syncedAt,
    source: initialPersisted.source,
    persist: false,
  });
} else {
  rebuildSortedIndexes();
}

function bisectDateLeft(dates: readonly string[], target: string): number {
  let lo = 0;
  let hi = dates.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((dates[mid] ?? '') < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function getFixedNationalHolidayFallback(
  dateKey: string
): ExchangeHolidayEntry | null {
  const year = Number(dateKey.slice(0, 4));
  if (!Number.isInteger(year) || year < 2028 || coveredYearsSet.has(year)) {
    return null;
  }
  const mmdd = dateKey.slice(5);
  for (const fixed of FIXED_NATIONAL_HOLIDAYS) {
    if (fixed.mmdd === mmdd && !isWeekend(dateKey)) {
      return Object.freeze({
        date: dateKey,
        name: fixed.name,
        segments: ALL_EQUITY_FO_SEGMENTS,
        verified: false,
        source: 'fixed-national-fallback',
      });
    }
  }
  return null;
}

/**
 * Returns exchange holiday metadata for `dateKey`, checking verified/synced
 * entries first and falling back to fixed national holidays on unsynced `2028+` years.
 */
export function getHolidayInfo(dateKey: string): ExchangeHolidayEntry | null {
  if (!isValidDateKey(dateKey)) {
    return null;
  }
  const direct = holidayMap.get(dateKey);
  if (direct) {
    return direct;
  }
  return getFixedNationalHolidayFallback(dateKey);
}

/** Returns `true` if `dateKey` is an NSE/BSE exchange holiday (including Muhurat day regular close). */
export function isExchangeHoliday(dateKey: string): boolean {
  return getHolidayInfo(dateKey) !== null;
}

/** Returns special live session metadata (Diwali Muhurat or Union Budget weekend), if any. */
export function getSpecialSessionInfo(
  dateKey: string
): SpecialSessionEntry | null {
  if (!isValidDateKey(dateKey)) {
    return null;
  }
  return specialSessionMap.get(dateKey) ?? null;
}

/** Returns `true` if `dateKey` is a Diwali Muhurat trading session. */
export function isMuhuratTradingDay(dateKey: string): boolean {
  const special = getSpecialSessionInfo(dateKey);
  return special?.kind === 'muhurat-session';
}

/** Returns `true` for any special exchange session (Muhurat or weekend Budget session). */
export function isSpecialTradingDay(dateKey: string): boolean {
  return getSpecialSessionInfo(dateKey) !== null;
}

/**
 * Returns `true` whenever NSE/BSE conducts live trading on `dateKey`:
 *   - Special sessions (`muhurat-session`, `special-weekend-session`) -> `true`
 *   - Weekends (`Sat`/`Sun`) without a special session -> `false`
 *   - Full exchange holidays without a special session -> `false`
 *   - All other Monday–Friday weekdays -> `true`
 */
export function isTradingDay(dateKey: string): boolean {
  if (!isValidDateKey(dateKey)) {
    return false;
  }
  if (specialSessionMap.has(dateKey)) {
    return true;
  }
  if (isWeekend(dateKey)) {
    return false;
  }
  return getHolidayInfo(dateKey) === null;
}

/**
 * Returns `true` strictly for full-hours `09:15–15:30 IST` sessions
 * (standard trading weekdays + full-hours weekend Budget sessions; excludes
 * short evening-only Muhurat sessions).
 */
export function isRegularTradingDay(dateKey: string): boolean {
  if (!isValidDateKey(dateKey)) {
    return false;
  }
  const special = specialSessionMap.get(dateKey);
  if (special) {
    return special.kind === 'special-weekend-session';
  }
  if (isWeekend(dateKey)) {
    return false;
  }
  return getHolidayInfo(dateKey) === null;
}

/** Returns complete classification for any IST calendar date. */
export function getCalendarDayStatus(dateKey: string): CalendarDayStatus {
  const dow = getDayOfWeek(dateKey);
  const weekend = dow === 0 || dow === 6;
  const holiday = getHolidayInfo(dateKey);
  const specialSession = getSpecialSessionInfo(dateKey);

  let kind: CalendarDayKind;
  if (specialSession) {
    kind = specialSession.kind;
  } else if (weekend) {
    kind = 'weekend';
  } else if (holiday) {
    kind = 'exchange-holiday';
  } else {
    kind = 'regular-trading';
  }

  return Object.freeze({
    date: dateKey,
    dayOfWeek: dow,
    kind,
    isTradingDay:
      kind === 'regular-trading' ||
      kind === 'special-weekend-session' ||
      kind === 'muhurat-session',
    isRegularSession:
      kind === 'regular-trading' || kind === 'special-weekend-session',
    isWeekend: weekend,
    holiday,
    specialSession,
  });
}

/**
 * Walks backward `steps` exchange trading days from `dateKey` (default `1`).
 * Never returns `dateKey` itself when `steps >= 1`.
 */
export function getPreviousTradingDay(dateKey: string, steps = 1): string {
  parseValidatedDateParts(dateKey);
  const targetSteps = Math.max(1, Math.floor(Number.isFinite(steps) ? steps : 1));
  let cursor = dateKey;
  let remaining = targetSteps;
  let guard = 0;

  while (remaining > 0 && guard < targetSteps * 10 + 30) {
    cursor = addCalendarDays(cursor, -1);
    if (isTradingDay(cursor)) {
      remaining -= 1;
    }
    guard += 1;
  }

  return cursor;
}

/**
 * Walks forward `steps` exchange trading days from `dateKey` (default `1`).
 * Never returns `dateKey` itself when `steps >= 1`.
 */
export function getNextTradingDay(dateKey: string, steps = 1): string {
  parseValidatedDateParts(dateKey);
  const targetSteps = Math.max(1, Math.floor(Number.isFinite(steps) ? steps : 1));
  let cursor = dateKey;
  let remaining = targetSteps;
  let guard = 0;

  while (remaining > 0 && guard < targetSteps * 10 + 30) {
    cursor = addCalendarDays(cursor, 1);
    if (isTradingDay(cursor)) {
      remaining -= 1;
    }
    guard += 1;
  }

  return cursor;
}

/**
 * QuantLib-style business-day adjuster: returns `dateKey` unchanged if it is a
 * trading day, otherwise rolls to the nearest `'preceding'` or `'following'`
 * trading day.
 */
export function adjustToTradingDay(
  dateKey: string,
  convention: BusinessDayConvention = 'preceding'
): string {
  parseValidatedDateParts(dateKey);
  if (isTradingDay(dateKey)) {
    return dateKey;
  }
  return convention === 'following'
    ? getNextTradingDay(dateKey, 1)
    : getPreviousTradingDay(dateKey, 1);
}

/**
 * NSE/BSE F&O expiry roll rule: if a scheduled expiry falls on a holiday or
 * weekend, the contract expires on the immediately preceding trading day.
 */
export function adjustExpiryForHoliday(dateKey: string): string {
  return adjustToTradingDay(dateKey, 'preceding');
}

/**
 * Exact O(log H + years) exchange trading-day counter between `startDateKey`
 * and `endDateKey` (default inclusive on both bounds). Returns `0` when
 * `endDateKey < startDateKey`.
 */
export function countTradingDaysBetween(
  startDateKey: string,
  endDateKey: string,
  options?: TradingDayCountOptions
): number {
  parseValidatedDateParts(startDateKey);
  parseValidatedDateParts(endDateKey);

  const includeStart = options?.includeStart !== false;
  const includeEnd = options?.includeEnd !== false;

  const effStart = includeStart ? startDateKey : addCalendarDays(startDateKey, 1);
  const effEnd = includeEnd ? endDateKey : addCalendarDays(endDateKey, -1);

  if (effStart > effEnd) {
    return 0;
  }

  // 1. O(1) weekday count in [effStart, effEnd]
  const totalDays = diffCalendarDays(effStart, effEnd) + 1;
  const fullWeeks = Math.floor(totalDays / 7);
  const rem = totalDays % 7;
  const startDow = getDayOfWeek(effStart);

  let count = fullWeeks * 5;
  for (let r = 0; r < rem; r += 1) {
    const dow = (startDow + r) % 7;
    if (dow >= 1 && dow <= 5) {
      count += 1;
    }
  }

  // 2. Subtract registered weekday holidays that do NOT have a special session (e.g. Muhurat)
  let hIdx = bisectDateLeft(sortedHolidayDates, effStart);
  while (hIdx < sortedHolidayDates.length) {
    const hDate = sortedHolidayDates[hIdx]!;
    if (hDate > effEnd) {
      break;
    }
    if (!isWeekend(hDate) && !specialSessionMap.has(hDate)) {
      count -= 1;
    }
    hIdx += 1;
  }

  // 3. Subtract automatic fixed national holidays for unsynced 2028+ years
  const startYear = Number(effStart.slice(0, 4));
  const endYear = Number(effEnd.slice(0, 4));
  for (let yr = Math.max(2028, startYear); yr <= endYear; yr += 1) {
    if (coveredYearsSet.has(yr)) {
      continue;
    }
    for (const fixed of FIXED_NATIONAL_HOLIDAYS) {
      const candidate = `${yr}-${fixed.mmdd}`;
      if (
        candidate >= effStart &&
        candidate <= effEnd &&
        !isWeekend(candidate) &&
        !holidayMap.has(candidate) &&
        !specialSessionMap.has(candidate)
      ) {
        count -= 1;
      }
    }
  }

  // 4. Add special live sessions falling on weekends (e.g. Union Budget / Sunday Muhurat)
  let sIdx = bisectDateLeft(sortedSpecialDates, effStart);
  while (sIdx < sortedSpecialDates.length) {
    const sDate = sortedSpecialDates[sIdx]!;
    if (sDate > effEnd) {
      break;
    }
    if (isWeekend(sDate)) {
      count += 1;
    }
    sIdx += 1;
  }

  return Math.max(0, count);
}

/** Lists all trading dates (ascending `YYYY-MM-DD`) inside inclusive `[startDateKey, endDateKey]`. */
export function listTradingDaysInRange(
  startDateKey: string,
  endDateKey: string
): readonly string[] {
  parseValidatedDateParts(startDateKey);
  parseValidatedDateParts(endDateKey);

  if (startDateKey > endDateKey) {
    return Object.freeze([]);
  }

  const out: string[] = [];
  let cursor = startDateKey;
  while (cursor <= endDateKey) {
    if (isTradingDay(cursor)) {
      out.push(cursor);
    }
    cursor = addCalendarDays(cursor, 1);
  }
  return Object.freeze(out);
}

/** Returns the next `limit` upcoming NSE/BSE exchange holidays on or after `fromDateKey`. */
export function getUpcomingHolidays(
  fromDateKey: string = toIstDateKey(),
  limit = 5
): readonly ExchangeHolidayEntry[] {
  parseValidatedDateParts(fromDateKey);
  const safeLimit = Number.isFinite(limit)
    ? Math.max(1, Math.min(30, Math.floor(limit)))
    : 5;
  const out: ExchangeHolidayEntry[] = [];

  let idx = bisectDateLeft(sortedHolidayDates, fromDateKey);
  while (idx < sortedHolidayDates.length && out.length < safeLimit) {
    const entry = holidayMap.get(sortedHolidayDates[idx]!);
    if (entry) {
      out.push(entry);
    }
    idx += 1;
  }

  // Append fixed national fallback dates for unsynced future years if needed.
  if (out.length < safeLimit) {
    const startYr = Math.max(2028, Number(fromDateKey.slice(0, 4)));
    for (let yr = startYr; yr <= startYr + 2 && out.length < safeLimit; yr += 1) {
      if (coveredYearsSet.has(yr)) {
        continue;
      }
      for (const fixed of FIXED_NATIONAL_HOLIDAYS) {
        const candidate = `${yr}-${fixed.mmdd}`;
        if (candidate < fromDateKey || holidayMap.has(candidate) || isWeekend(candidate)) {
          continue;
        }
        out.push(
          Object.freeze({
            date: candidate,
            name: fixed.name,
            segments: ALL_EQUITY_FO_SEGMENTS,
            verified: false,
            source: 'fixed-national-fallback',
          })
        );
        if (out.length >= safeLimit) {
          break;
        }
      }
    }
  }

  return Object.freeze(out);
}

/** Returns current calendar year coverage, entry totals, and sync telemetry. */
export function getCalendarCoverage(): CalendarCoverageInfo {
  return Object.freeze({
    builtinYears: BUILTIN_YEARS,
    syncedYears: Object.freeze([...syncedYearsSet].sort((a, b) => a - b)),
    coveredYears: Object.freeze([...coveredYearsSet].sort((a, b) => a - b)),
    totalHolidays: holidayMap.size,
    totalSpecialSessions: specialSessionMap.size,
    lastSyncedAt,
    lastSyncSource,
    version: calendarVersion,
  });
}

/** Merges runtime or synced exchange holidays/special sessions into the calendar. */
export function registerCalendarOverrides(patch: CalendarOverridePatch): void {
  applyPatchInternal(patch);
  notifyCalendarListeners();
}

/** Resets runtime overrides (and clears persisted `localStorage` cache) back to built-in 2026–2027. */
export function resetCalendarOverrides(): void {
  calendarResetGeneration += 1;
  inFlightCalendarSync = null;
  clearPersistedBlob();
  loadBuiltinEntries();
  rebuildSortedIndexes();
  notifyCalendarListeners();
}

/** Subscribes to runtime/auto-synced calendar updates (returns unsubscribe disposer). */
export function subscribeCalendarUpdates(listener: () => void): () => void {
  calendarListeners.add(listener);
  return () => {
    calendarListeners.delete(listener);
  };
}
const NSE_MONTH_MAP: Readonly<Record<string, string>> = Object.freeze({
  JAN: '01',
  FEB: '02',
  MAR: '03',
  APR: '04',
  MAY: '05',
  JUN: '06',
  JUL: '07',
  AUG: '08',
  SEP: '09',
  OCT: '10',
  NOV: '11',
  DEC: '12',
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parses NSE `DD-Mon-YYYY` (e.g. `26-Jan-2028`) or ISO `YYYY-MM-DD` to `YYYY-MM-DD`. */
function parseFlexibleExchangeDate(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (isValidDateKey(trimmed)) {
    return trimmed;
  }
  const match = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(trimmed);
  if (!match) {
    return null;
  }
  const day = match[1]!.padStart(2, '0');
  const month = NSE_MONTH_MAP[match[2]!.toUpperCase()];
  const year = match[3]!;
  if (!month) {
    return null;
  }
  const iso = `${year}-${month}-${day}`;
  return isValidDateKey(iso) ? iso : null;
}

function epochMsToIstMinuteOfDay(ms: unknown): number | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) {
    return null;
  }
  const istMod = (((ms + IST_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS;
  return Math.floor(istMod / 60_000);
}

function isMuhuratDescription(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes('muhurat') ||
    lower.includes('laxmi pujan') ||
    lower.includes('lakshmi pujan')
  );
}

/**
 * Parses external holiday JSON from any of three official/backend formats:
 *   1. **Upstox v2 `/v2/market/holidays`** (`data: [{ date, description, holiday_type, closed_exchanges, open_exchanges }]`)
 *   2. **NSE Holiday Master API** (`/api/holiday-master?type=trading` -> `{ CM: [...], FO: [...] }`)
 *   3. **Normalized Backend JSON** (`{ holidays: [...], specialSessions?: [...], coveredYears?: [...] }`)
 * Returns `null` if the payload does not match any supported format.
 */
export function parseExternalHolidayPayload(
  rawPayload: unknown
): ParsedExternalCalendarPayload | null {
  if (!isRecord(rawPayload)) {
    return null;
  }

  const holidays: ExchangeHolidayEntry[] = [];
  const specialSessions: SpecialSessionEntry[] = [];
  const years = new Set<number>();

  // Format 1: Normalized Stock Pulse backend schema
  if (Array.isArray(rawPayload.holidays)) {
    const normalizeBackendSource = (raw: unknown): HolidaySource => {
      switch (raw) {
        case 'builtin-official':
          return 'builtin-official';
        case 'fixed-national-fallback':
          return 'fixed-national-fallback';
        case 'upstox-api':
        case 'synced-upstox':
          return 'synced-upstox';
        case 'synced-nse':
          return 'synced-nse';
        case 'manual-override':
        case 'runtime-override':
          return 'runtime-override';
        default:
          return 'synced-backend';
      }
    };

    for (const item of rawPayload.holidays) {
      if (!isRecord(item)) {
        continue;
      }
      const date = parseFlexibleExchangeDate(item.date ?? item.tradingDate);
      const name =
        typeof item.name === 'string'
          ? item.name.trim()
          : typeof item.description === 'string'
            ? item.description.trim()
            : '';
      if (!date || !name) {
        continue;
      }
      const verified = item.verified !== false;
      const source = normalizeBackendSource(item.source);
      holidays.push(
        Object.freeze({
          date,
          name,
          segments: ALL_EQUITY_FO_SEGMENTS,
          verified,
          source,
          circular:
            typeof item.circular === 'string' ? item.circular : undefined,
        })
      );
      if (verified && source !== 'fixed-national-fallback') {
        years.add(Number(date.slice(0, 4)));
      }
    }

    if (Array.isArray(rawPayload.specialSessions)) {
      for (const s of rawPayload.specialSessions) {
        if (!isRecord(s)) {
          continue;
        }
        const date = parseFlexibleExchangeDate(s.date);
        const name = typeof s.name === 'string' ? s.name.trim() : '';
        if (!date || !name) {
          continue;
        }
        const verified = s.verified !== false;
        const source = normalizeBackendSource(s.source);
        specialSessions.push(
          Object.freeze({
            date,
            name,
            kind:
              s.kind === 'special-weekend-session'
                ? 'special-weekend-session'
                : 'muhurat-session',
            openMinuteIst:
              typeof s.openMinuteIst === 'number' ? s.openMinuteIst : null,
            closeMinuteIst:
              typeof s.closeMinuteIst === 'number' ? s.closeMinuteIst : null,
            preOpenMinuteIst:
              typeof s.preOpenMinuteIst === 'number'
                ? s.preOpenMinuteIst
                : null,
            verified,
            source,
            note: typeof s.note === 'string' ? s.note : undefined,
          })
        );
        if (verified && source !== 'fixed-national-fallback') {
          years.add(Number(date.slice(0, 4)));
        }
      }
    }

    if (Array.isArray(rawPayload.coveredYears)) {
      const uncoveredYear =
        rawPayload.coversRequestedYear === false &&
        typeof rawPayload.year === 'number' &&
        Number.isInteger(rawPayload.year)
          ? rawPayload.year
          : null;
      for (const yr of rawPayload.coveredYears) {
        if (
          typeof yr === 'number' &&
          Number.isInteger(yr) &&
          yr >= 2026 &&
          yr !== uncoveredYear
        ) {
          years.add(yr);
        }
      }
    }

    if (holidays.length === 0 && specialSessions.length === 0) {
      return null;
    }

    return Object.freeze({
      holidays: Object.freeze(holidays),
      specialSessions: Object.freeze(specialSessions),
      coveredYears: Object.freeze([...years].sort((a, b) => a - b)),
      source: 'synced-backend',
    });
  }

  // Format 2: Upstox v2 `/v2/market/holidays`
  if (Array.isArray(rawPayload.data)) {
    for (const item of rawPayload.data) {
      if (!isRecord(item)) {
        continue;
      }
      const date = parseFlexibleExchangeDate(item.date);
      const name =
        typeof item.description === 'string' ? item.description.trim() : '';
      if (!date || !name) {
        continue;
      }

      const closedExchanges = Array.isArray(item.closed_exchanges)
        ? item.closed_exchanges.map((x) => String(x).toUpperCase())
        : [];
      const openExchanges = Array.isArray(item.open_exchanges)
        ? item.open_exchanges
        : [];

      const nseClosed =
        closedExchanges.includes('NSE') || closedExchanges.includes('NFO');
      const nseOpenEntry = openExchanges.find(
        (ex) =>
          isRecord(ex) &&
          (String(ex.exchange ?? '').toUpperCase() === 'NSE' ||
            String(ex.exchange ?? '').toUpperCase() === 'NFO')
      ) as Record<string, unknown> | undefined;

      const holidayType = String(item.holiday_type ?? '').toUpperCase();

      if (nseClosed && holidayType !== 'SETTLEMENT_HOLIDAY') {
        holidays.push(
          Object.freeze({
            date,
            name,
            segments: ALL_EQUITY_FO_SEGMENTS,
            verified: true,
            source: 'synced-upstox',
          })
        );
        years.add(Number(date.slice(0, 4)));
      }

      if (
        nseOpenEntry &&
        (holidayType === 'SPECIAL_TIMING' ||
          isMuhuratDescription(name) ||
          isWeekend(date))
      ) {
        const openMin = epochMsToIstMinuteOfDay(nseOpenEntry.start_time);
        const closeMin = epochMsToIstMinuteOfDay(nseOpenEntry.end_time);
        specialSessions.push(
          Object.freeze({
            date,
            name,
            kind: isMuhuratDescription(name)
              ? 'muhurat-session'
              : 'special-weekend-session',
            preOpenMinuteIst: openMin !== null ? Math.max(0, openMin - 15) : null,
            openMinuteIst: openMin,
            closeMinuteIst: closeMin,
            verified: true,
            source: 'synced-upstox',
          })
        );
        years.add(Number(date.slice(0, 4)));
      }
    }

    if (holidays.length === 0 && specialSessions.length === 0) {
      return null;
    }

    return Object.freeze({
      holidays: Object.freeze(holidays),
      specialSessions: Object.freeze(specialSessions),
      coveredYears: Object.freeze([...years].sort((a, b) => a - b)),
      source: 'synced-upstox',
    });
  }

  // Format 3: NSE Holiday Master (`/api/holiday-master?type=trading`)
  const nseRows = Array.isArray(rawPayload.FO)
    ? rawPayload.FO
    : Array.isArray(rawPayload.CM)
      ? rawPayload.CM
      : null;

  if (nseRows) {
    for (const item of nseRows) {
      if (!isRecord(item)) {
        continue;
      }
      const date = parseFlexibleExchangeDate(item.tradingDate);
      const name =
        typeof item.description === 'string' ? item.description.trim() : '';
      if (!date || !name) {
        continue;
      }

      holidays.push(
        Object.freeze({
          date,
          name,
          segments: ALL_EQUITY_FO_SEGMENTS,
          verified: true,
          source: 'synced-nse',
        })
      );
      years.add(Number(date.slice(0, 4)));

      if (isMuhuratDescription(name)) {
        specialSessions.push(
          Object.freeze({
            date,
            name: `${name} (Muhurat Trading)`,
            kind: 'muhurat-session',
            preOpenMinuteIst: null,
            openMinuteIst: null,
            closeMinuteIst: null,
            verified: true,
            source: 'synced-nse',
          })
        );
      }
    }

    if (holidays.length === 0) {
      return null;
    }

    return Object.freeze({
      holidays: Object.freeze(holidays),
      specialSessions: Object.freeze(specialSessions),
      coveredYears: Object.freeze([...years].sort((a, b) => a - b)),
      source: 'synced-nse',
    });
  }

  return null;
}

/**
 * Returns `true` when the calendar should check for updated exchange holidays:
 *   - Current IST year is missing from verified/synced coverage, OR
 *   - It is December (`month === 12`) and next year (`currentYear + 1`) is not
 *     yet covered (NSE issues next year's circular in December), OR
 *   - More than 7 days have passed since the last successful sync (picks up
 *     mid-year NSE circular updates such as Diwali Muhurat timings).
 */
export function needsCalendarSync(nowMs: number = Date.now()): boolean {
  const today = toIstDateKey(nowMs);
  const currentYear = Number(today.slice(0, 4));
  const currentMonth = Number(today.slice(5, 7));

  if (!coveredYearsSet.has(currentYear)) {
    return true;
  }
  if (currentMonth === 12 && !coveredYearsSet.has(currentYear + 1)) {
    return true;
  }
  if (lastSyncedAt !== null && nowMs - lastSyncedAt >= SYNC_STALE_MS) {
    return true;
  }
  return false;
}

let inFlightCalendarSync: Promise<CalendarSyncResult> | null = null;
let calendarResetGeneration = 0;

/**
 * Fetches latest NSE/BSE holidays from the configured backend/proxy endpoint,
 * parses Upstox v2 / NSE Holiday Master / normalized JSON automatically,
 * merges them into memory + `localStorage`, and notifies subscribers.
 */
export async function syncMarketCalendar(
  options?: CalendarSyncOptions
): Promise<CalendarSyncResult> {
  const nowMs = Date.now();

  if (!options?.force && !needsCalendarSync(nowMs)) {
    return Object.freeze({
      ok: true,
      skipped: true,
      source: lastSyncSource,
      holidaysApplied: 0,
      specialSessionsApplied: 0,
      coveredYears: Object.freeze([...coveredYearsSet].sort((a, b) => a - b)),
      syncedAt: lastSyncedAt ?? nowMs,
      error: null,
    });
  }

  if (inFlightCalendarSync && !options?.force) {
    return inFlightCalendarSync;
  }

  const startGeneration = calendarResetGeneration;
  const run = (async (): Promise<CalendarSyncResult> => {
    if (typeof globalThis.fetch !== 'function') {
      return Object.freeze({
        ok: false,
        skipped: false,
        source: null,
        holidaysApplied: 0,
        specialSessionsApplied: 0,
        coveredYears: Object.freeze([...coveredYearsSet].sort((a, b) => a - b)),
        syncedAt: nowMs,
        error: 'Fetch API is not available in this runtime.',
      });
    }

    const today = toIstDateKey(nowMs);
    const currentYear = Number(today.slice(0, 4));
    const currentMonth = Number(today.slice(5, 7));
    const targetYear =
      options?.year ?? (currentMonth === 12 ? currentYear + 1 : currentYear);

    const customEndpoint = options?.endpoint?.trim();
    let url: string;
    if (customEndpoint && /^https?:\/\//i.test(customEndpoint)) {
      const separator = customEndpoint.includes('?') ? '&' : '?';
      url = `${customEndpoint}${separator}year=${encodeURIComponent(String(targetYear))}`;
    } else {
      url = buildApiUrl(customEndpoint || API_ENDPOINTS.CALENDAR_HOLIDAYS, {
        year: targetYear,
      });
    }

    const rawTimeout = options?.timeoutMs;
    const timeoutMs =
      typeof rawTimeout === 'number' && Number.isFinite(rawTimeout)
        ? Math.max(1_500, Math.floor(rawTimeout))
        : DEFAULT_SYNC_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

    const externalSignal = options?.signal ?? null;
    const onExternalAbort = (): void => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    try {
      const response = await globalThis.fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });

      if (!response.ok) {
        const msg = `Calendar sync endpoint returned HTTP ${response.status}.`;
        if (!options?.silent) {
          throw new Error(msg);
        }
        return Object.freeze({
          ok: false,
          skipped: false,
          source: null,
          holidaysApplied: 0,
          specialSessionsApplied: 0,
          coveredYears: Object.freeze([...coveredYearsSet].sort((a, b) => a - b)),
          syncedAt: Date.now(),
          error: msg,
        });
      }

      const rawJson: unknown = await response.json();
      const parsed = parseExternalHolidayPayload(rawJson);
      if (!parsed) {
        const msg = 'Calendar sync response did not match NSE, Upstox, or normalized schema.';
        if (!options?.silent) {
          throw new Error(msg);
        }
        return Object.freeze({
          ok: false,
          skipped: false,
          source: null,
          holidaysApplied: 0,
          specialSessionsApplied: 0,
          coveredYears: Object.freeze([...coveredYearsSet].sort((a, b) => a - b)),
          syncedAt: Date.now(),
          error: msg,
        });
      }

      const syncedAt = Date.now();
      if (startGeneration !== calendarResetGeneration) {
        return Object.freeze({
          ok: false,
          skipped: true,
          source: null,
          holidaysApplied: 0,
          specialSessionsApplied: 0,
          coveredYears: Object.freeze([...coveredYearsSet].sort((a, b) => a - b)),
          syncedAt,
          error: 'Calendar reset occurred during sync; stale payload discarded.',
        });
      }

      registerCalendarOverrides({
        holidays: parsed.holidays,
        specialSessions: parsed.specialSessions,
        coveredYears: parsed.coveredYears,
        syncedAt,
        source: parsed.source,
        persist: true,
      });

      return Object.freeze({
        ok: true,
        skipped: false,
        source: parsed.source,
        holidaysApplied: parsed.holidays.length,
        specialSessionsApplied: parsed.specialSessions.length,
        coveredYears: Object.freeze([...coveredYearsSet].sort((a, b) => a - b)),
        syncedAt,
        error: null,
      });
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Market calendar sync failed.';
      if (!options?.silent) {
        throw err;
      }
      return Object.freeze({
        ok: false,
        skipped: false,
        source: null,
        holidaysApplied: 0,
        specialSessionsApplied: 0,
        coveredYears: Object.freeze([...coveredYearsSet].sort((a, b) => a - b)),
        syncedAt: Date.now(),
        error: msg,
      });
    } finally {
      globalThis.clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  })();

  const syncPromise = run.finally(() => {
    if (inFlightCalendarSync === syncPromise) {
      inFlightCalendarSync = null;
    }
  });
  inFlightCalendarSync = syncPromise;

  return syncPromise;
}

/**
 * Silent background guard ideal for app boot: checks `needsCalendarSync()`
 * (year rollover, December circular release, or 7-day staleness) and updates
 * `localStorage` + runtime memory without ever throwing on offline/404.
 */
export function ensureMarketCalendarFresh(
  options?: Omit<CalendarSyncOptions, 'silent'>
): Promise<CalendarSyncResult> {
  return syncMarketCalendar({ ...options, silent: true });
}
