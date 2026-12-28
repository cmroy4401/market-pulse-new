// server/ROUTES/CALENDAR.mjs
/**
 * ============================================================================
 * FILE: server/ROUTES/CALENDAR.mjs
 * /api/calendar/holidays ROUTE HANDLER (AUTO-UPDATING NSE CALENDAR)
 * ============================================================================
 *
 * Single Responsibility:
 *   Serve verified + auto-synced NSE Equity & F&O trading holidays and
 *   special live sessions (Union Budget weekend / Diwali Muhurat) matching
 *   `src/SHARED_LIB/SESSION/MARKET_CALENDAR.ts`:
 *     - GET/HEAD /api/calendar/holidays (?year=YYYY, ?refresh=1)
 *     - Primary upstream sync: Upstox v2 `/v2/market/holidays` (live fetch
 *       with 12h TTL cache, 30s ?refresh=1 cooldown, bounded timeout).
 *     - Guaranteed fallback: Built-in verified NSE 2026 & 2027 calendars
 *       (`NSE/FAOP/78112`) + env overrides (`MARKET_HOLIDAY_DATES`,
 *       `SPECIAL_MARKET_DATES`) + 2028+ fixed national holidays (01-26, 08-15,
 *       10-02, 12-25) when upstream has not yet published next year's circular.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (CONFIG, getIstDateKey, getUpstoxToken)
 *              server/ROUTES/QUOTES.mjs (isEtagFresh)
 *   - Exports: BUILTIN_HOLIDAYS_2026, BUILTIN_HOLIDAYS_2027,
 *              BUILTIN_SPECIAL_SESSIONS, BUILTIN_CALENDAR_YEARS,
 *              parseUpstoxHolidaysPayload, createCalendarRoute
 *   - State:   Single in-memory cache entry (12h TTL) + in-flight sync promise.
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs, server/ROUTES/QUOTES.mjs
 *   - Used by: server/INDEX.mjs
 * ============================================================================
 */

import { createHash } from 'node:crypto';
import { CONFIG, getIstDateKey, getUpstoxToken } from '../CONFIG.mjs';
import { isEtagFresh } from './QUOTES.mjs';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const YEAR_RE = /^\d{4}$/;
const CALENDAR_CACHE_TTL_MS = 12 * 60 * 60_000;
const CALENDAR_ERROR_RETRY_MS = 60_000;
const CALENDAR_REFRESH_COOLDOWN_MS = 30_000;
const UPSTREAM_TIMEOUT_MS = 8_000;

const ALL_EQUITY_FO_SEGMENTS = Object.freeze(['EQ', 'FO']);
const EQUITY_FO_EXCHANGES = new Set(['NSE', 'NFO', 'NSE_EQ', 'NSE_FO']);

export const BUILTIN_CALENDAR_YEARS = Object.freeze([2026, 2027]);

/** Official 2026 NSE Equity & F&O weekday trading holidays. */
export const BUILTIN_HOLIDAYS_2026 = Object.freeze([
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

/** Official 2027 NSE Equity & F&O weekday trading holidays (`NSE/FAOP/78112`). */
export const BUILTIN_HOLIDAYS_2027 = Object.freeze([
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
export const BUILTIN_SPECIAL_SESSIONS = Object.freeze([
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

const FIXED_NATIONAL_HOLIDAYS = Object.freeze([
  Object.freeze({ mmdd: '01-26', name: 'Republic Day' }),
  Object.freeze({ mmdd: '08-15', name: 'Independence Day' }),
  Object.freeze({ mmdd: '10-02', name: 'Mahatma Gandhi Jayanti' }),
  Object.freeze({ mmdd: '12-25', name: 'Christmas' }),
]);

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function isWeekendDateKey(dateKey) {
  const dow = new Date(`${dateKey}T00:00:00Z`).getUTCDay();
  return dow === 0 || dow === 6;
}

/**
 * Converts an epoch millisecond timestamp inside a trading session to IST
 * minutes since midnight (`0..1439`).
 *
 * @param {unknown} rawMs
 * @returns {number | null}
 */
function epochMsToIstMinute(rawMs) {
  const ms = Number(rawMs);
  if (!Number.isFinite(ms) || ms <= 0) {
    return null;
  }
  const ist = new Date(ms + 330 * 60_000);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

/**
 * Parses Upstox v2 `/v2/market/holidays` payload into normalized holiday and
 * special-session arrays filtered to NSE Equity & F&O.
 *
 * @param {unknown} payload
 */
export function parseUpstoxHolidaysPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const rows = Array.isArray(/** @type {{ data?: unknown }} */ (payload).data)
    ? /** @type {{ data: unknown[] }} */ (payload).data
    : null;
  if (!rows) {
    return null;
  }

  /** @type {Array<Record<string, unknown>>} */
  const holidays = [];
  /** @type {Array<Record<string, unknown>>} */
  const specialSessions = [];
  /** @type {Set<number>} */
  const years = new Set();

  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') {
      continue;
    }
    const row = /** @type {Record<string, unknown>} */ (raw);
    const date = typeof row.date === 'string' ? row.date.trim() : '';
    if (!isValidIsoDate(date)) {
      continue;
    }

    const name =
      typeof row.description === 'string' && row.description.trim()
        ? row.description.trim()
        : 'NSE Exchange Holiday';
    const holidayType =
      typeof row.holiday_type === 'string'
        ? row.holiday_type.trim().toUpperCase()
        : 'TRADING_HOLIDAY';

    const closed = Array.isArray(row.closed_exchanges)
      ? row.closed_exchanges.map((x) => String(x || '').trim().toUpperCase())
      : [];
    const openEntries = Array.isArray(row.open_exchanges)
      ? row.open_exchanges
      : [];

    const nseClosed = closed.some((ex) => EQUITY_FO_EXCHANGES.has(ex));
    const nseOpen = openEntries.find(
      (entry) =>
        entry &&
        typeof entry === 'object' &&
        EQUITY_FO_EXCHANGES.has(
          String(/** @type {Record<string, unknown>} */ (entry).exchange || '')
            .trim()
            .toUpperCase()
        )
    );

    const year = Number(date.slice(0, 4));
    if (Number.isInteger(year)) {
      years.add(year);
    }

    if (holidayType === 'TRADING_HOLIDAY' && nseClosed) {
      holidays.push(
        Object.freeze({
          date,
          name,
          segments: ALL_EQUITY_FO_SEGMENTS,
          verified: true,
          source: 'upstox-api',
        })
      );
    }

    const isMuhurat = /muhurat|diwali|laxmi/i.test(name);
    const utcDay = new Date(`${date}T00:00:00Z`).getUTCDay();
    const isWeekendDate = utcDay === 0 || utcDay === 6;

    if (
      nseOpen &&
      typeof nseOpen === 'object' &&
      (holidayType === 'SPECIAL_TIMING' || isMuhurat || isWeekendDate)
    ) {
      const openObj = /** @type {Record<string, unknown>} */ (nseOpen);
      const openMinuteIst = epochMsToIstMinute(openObj.start_time);
      const closeMinuteIst = epochMsToIstMinute(openObj.end_time);
      specialSessions.push(
        Object.freeze({
          date,
          name,
          kind: isMuhurat ? 'muhurat-session' : 'special-weekend-session',
          preOpenMinuteIst:
            openMinuteIst !== null ? Math.max(0, openMinuteIst - 15) : null,
          openMinuteIst,
          closeMinuteIst,
          verified: true,
          source: 'upstox-api',
        })
      );
    }
  }

  return {
    holidays,
    specialSessions,
    coveredYears: [...years].sort((a, b) => a - b),
  };
}

/**
 * Merges built-in verified calendars, env overrides, upstream Upstox rows,
 * and optional fixed national holidays for requested years beyond built-in data.
 */
function buildMergedCalendar({ upstream, targetYear }) {
  /** @type {Map<string, Record<string, unknown>>} */
  const holidayMap = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  const specialMap = new Map();
  /** @type {Set<number>} */
  const coveredYears = new Set(BUILTIN_CALENDAR_YEARS);

  for (const h of BUILTIN_HOLIDAYS_2026) holidayMap.set(h.date, h);
  for (const h of BUILTIN_HOLIDAYS_2027) holidayMap.set(h.date, h);
  for (const s of BUILTIN_SPECIAL_SESSIONS) specialMap.set(s.date, s);

  if (upstream) {
    for (const y of upstream.coveredYears) {
      coveredYears.add(y);
    }
    for (const h of upstream.holidays) {
      holidayMap.set(String(h.date), h);
    }
    for (const s of upstream.specialSessions) {
      specialMap.set(String(s.date), s);
    }
  }

  for (const envDate of CONFIG.MARKET_SESSION?.HOLIDAY_DATES || []) {
    if (isValidIsoDate(envDate) && !holidayMap.has(envDate)) {
      holidayMap.set(
        envDate,
        Object.freeze({
          date: envDate,
          name: 'Configured Market Holiday',
          segments: ALL_EQUITY_FO_SEGMENTS,
          verified: true,
          source: 'manual-override',
        })
      );
    }
  }

  for (const envDate of CONFIG.MARKET_SESSION?.SPECIAL_MARKET_DATES || []) {
    if (isValidIsoDate(envDate) && !specialMap.has(envDate)) {
      specialMap.set(
        envDate,
        Object.freeze({
          date: envDate,
          name: 'Configured Special Market Session',
          kind: 'special-weekend-session',
          preOpenMinuteIst: CONFIG.MARKET_SESSION?.PRE_OPEN_START_MIN ?? 540,
          openMinuteIst: CONFIG.MARKET_SESSION?.OPEN_MIN ?? 555,
          closeMinuteIst: CONFIG.MARKET_SESSION?.CLOSE_MIN ?? 930,
          verified: true,
          source: 'manual-override',
        })
      );
    }
  }

  // Only add fixed national holiday fallbacks for requested future years not covered upstream.
  if (
    targetYear !== null &&
    targetYear >= 2028 &&
    !coveredYears.has(targetYear)
  ) {
    for (const fixed of FIXED_NATIONAL_HOLIDAYS) {
      const dateKey = `${targetYear}-${fixed.mmdd}`;
      if (!isWeekendDateKey(dateKey) && !holidayMap.has(dateKey)) {
        holidayMap.set(
          dateKey,
          Object.freeze({
            date: dateKey,
            name: fixed.name,
            segments: ALL_EQUITY_FO_SEGMENTS,
            verified: false,
            source: 'fixed-national-fallback',
          })
        );
      }
    }
  }

  const allHolidays = [...holidayMap.values()].sort((a, b) =>
    String(a.date).localeCompare(String(b.date))
  );
  const allSpecials = [...specialMap.values()].sort((a, b) =>
    String(a.date).localeCompare(String(b.date))
  );

  const holidays =
    targetYear !== null
      ? allHolidays.filter((h) => String(h.date).startsWith(`${targetYear}-`))
      : allHolidays;
  const specialSessions =
    targetYear !== null
      ? allSpecials.filter((s) => String(s.date).startsWith(`${targetYear}-`))
      : allSpecials;

  return {
    holidays,
    specialSessions,
    coveredYears: [...coveredYears].sort((a, b) => a - b),
  };
}

function writeCalendarJson(req, res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  const etag = `"${createHash('sha1').update(body).digest('hex').slice(0, 16)}"`;
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control':
      statusCode === 200
        ? 'public, max-age=300, stale-while-revalidate=3600'
        : 'no-store',
    ETag: etag,
    ...extraHeaders,
  };

  if (statusCode === 200 && isEtagFresh(req, etag)) {
    res.writeHead(304, headers);
    res.end();
    return;
  }

  headers['Content-Length'] = String(Buffer.byteLength(body, 'utf8'));
  res.writeHead(statusCode, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(body);
}

/**
 * Factory creating the `/api/calendar/holidays` route handler with live Upstox
 * v2 holiday sync, 12h TTL cache, 30s refresh cooldown, and verified fallbacks.
 *
 * @param {{ isShuttingDown?: () => boolean, fetchImpl?: typeof fetch }} [deps]
 */
export function createCalendarRoute(deps = {}) {
  const fetchImpl = deps.fetchImpl || globalThis.fetch;

  /** @type {{ at: number, upstream: ReturnType<typeof parseUpstoxHolidaysPayload>, error: string | null } | null} */
  let cache = null;
  /** @type {Promise<ReturnType<typeof parseUpstoxHolidaysPayload>> | null} */
  let inFlight = null;
  let lastRefreshAttemptAt = 0;

  async function syncFromUpstox() {
    if (typeof fetchImpl !== 'function') {
      return null;
    }

    const base = CONFIG.UPSTOX?.API_BASE || 'https://api.upstox.com';
    const path = CONFIG.UPSTOX?.ENDPOINTS?.MARKET_HOLIDAYS || '/v2/market/holidays';
    const url = `${base}${path}`;
    const token = getUpstoxToken();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

    try {
      /** @type {Record<string, string>} */
      const headers = { Accept: 'application/json' };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const response = await fetchImpl(url, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Upstox holidays HTTP ${response.status}`);
      }

      const json = await response.json();
      const parsed = parseUpstoxHolidaysPayload(json);
      if (!parsed || (parsed.holidays.length === 0 && parsed.specialSessions.length === 0)) {
        throw new Error('Upstox holidays payload empty or unrecognized');
      }

      cache = {
        at: Date.now(),
        upstream: parsed,
        error: null,
        failed: false,
        failedAt: 0,
      };
      return parsed;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      cache = {
        at: cache?.upstream ? cache.at : 0,
        upstream: cache?.upstream ?? null,
        error: msg,
        failed: true,
        failedAt: Date.now(),
      };
      return cache.upstream;
    } finally {
      clearTimeout(timer);
    }
  }

  async function getUpstreamHolidays(forceRefresh) {
    const now = Date.now();
    const successFresh =
      cache !== null &&
      cache.upstream !== null &&
      !cache.failed &&
      now - cache.at < CALENDAR_CACHE_TTL_MS;
    const errorBackoffActive =
      cache !== null &&
      cache.failed &&
      now - cache.failedAt < CALENDAR_ERROR_RETRY_MS;
    const cacheFresh = successFresh || errorBackoffActive;
    const cooldownActive =
      forceRefresh && now - lastRefreshAttemptAt < CALENDAR_REFRESH_COOLDOWN_MS;

    if (cacheFresh && (!forceRefresh || cooldownActive)) {
      return {
        upstream: cache.upstream,
        throttled: cooldownActive,
        syncedAt: cache.upstream ? cache.at : null,
        error: cache.error,
      };
    }

    if (!inFlight) {
      lastRefreshAttemptAt = now;
      const run = syncFromUpstox();
      inFlight = run;
      run.finally(() => {
        if (inFlight === run) {
          inFlight = null;
        }
      });
    }

    const upstream = await inFlight;
    return {
      upstream,
      throttled: false,
      syncedAt: cache?.upstream ? cache.at : null,
      error: cache?.error ?? null,
    };
  }

  /**
   * Handles GET/HEAD `/api/calendar/holidays`.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {URL} url
   */
  async function handleCalendar(req, res, url) {
    if (deps.isShuttingDown?.()) {
      writeCalendarJson(req, res, 503, {
        ok: false,
        code: 'SERVER_SHUTTING_DOWN',
        error: 'Server is shutting down.',
      });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      writeCalendarJson(
        req,
        res,
        405,
        { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Method not allowed' },
        { Allow: 'GET, HEAD' }
      );
      return;
    }

    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    if (pathname !== '/api/calendar/holidays') {
      writeCalendarJson(req, res, 404, {
        ok: false,
        code: 'NOT_FOUND',
        error: 'Calendar route not found.',
      });
      return;
    }

    const rawYear = (url.searchParams.get('year') || '').trim();
    /** @type {number | null} */
    let targetYear = null;
    if (rawYear) {
      if (!YEAR_RE.test(rawYear)) {
        writeCalendarJson(req, res, 400, {
          ok: false,
          code: 'INVALID_YEAR',
          error: 'Query param "year" must be a 4-digit year (e.g. 2027).',
        });
        return;
      }
      targetYear = Number(rawYear);
    }

    const rawRefresh = (url.searchParams.get('refresh') || '').trim().toLowerCase();
    const forceRefresh = rawRefresh === '1' || rawRefresh === 'true';

    const { upstream, throttled, syncedAt, error } = await getUpstreamHolidays(forceRefresh);
    const merged = buildMergedCalendar({ upstream, targetYear });

    const source = upstream ? 'upstox-api' : 'builtin-official';
    const currentYear = Number(getIstDateKey().slice(0, 4));
    const coversTarget =
      targetYear === null
        ? merged.coveredYears.includes(currentYear)
        : merged.coveredYears.includes(targetYear);

    writeCalendarJson(
      req,
      res,
      200,
      {
        ok: true,
        source,
        year: targetYear,
        coveredYears: merged.coveredYears,
        holidays: merged.holidays,
        specialSessions: merged.specialSessions,
        syncedAt,
        upstreamAvailable: Boolean(upstream),
        upstreamError: upstream ? null : error,
        coversRequestedYear: coversTarget,
        throttled,
      },
      throttled ? { 'X-Refresh-Throttled': '1' } : {}
    );
  }

  function destroy() {
    cache = null;
    inFlight = null;
  }

  return {
    handleCalendar,
    destroy,
  };
}
