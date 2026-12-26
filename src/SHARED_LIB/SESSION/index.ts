// src/SHARED_LIB/SESSION/index.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/SESSION/index.ts — STEP 02 (FILE 03/37)
 * SESSION SUB-BARREL EXPORT (CALENDAR + INTRADAY SESSION ENGINE)
 * ============================================================================
 *
 * Single Responsibility:
 *   Expose the unified, conflict-free public surface of `SHARED_LIB/SESSION/`
 *   combining `MARKET_CALENDAR.ts` (NSE/BSE holidays, Muhurat sessions, roll
 *   rules & yearly auto-sync) and `MARKET_SESSION.ts` (IST clock parts, CAS
 *   Phase 1/2 bounds, expiry settlement & trading-day DTE math).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./MARKET_CALENDAR`, `./MARKET_SESSION`.
 *   - Exports: All public constants, functions, and TypeScript types from
 *              both session modules with explicit `export type` separation.
 *   - State:   Zero mutable state (pure re-export barrel).
 *
 * Connected Modules:
 *   - Imports: `./MARKET_CALENDAR`, `./MARKET_SESSION`
 *   - Used by: `src/SHARED_LIB/index.ts`, `FORMAT/TIME_FORMATTERS.ts`,
 *              `STRATEGIES_LIB/`, `HEADER_SHELL/`, `CHART_PAGE/`,
 *              `INTRADAY_BOOSTER/`, and `AI_AGENTS/` via `@/SHARED_LIB`.
 * ============================================================================
 */

// 01. Market Calendar (NSE/BSE Holidays, Special Sessions & Yearly Auto-Sync)
export {
  CALENDAR_STORAGE_KEY,
  DEFAULT_CALENDAR_SYNC_ENDPOINT,
  NSE_HOLIDAYS_2026,
  NSE_HOLIDAYS_2027,
  NSE_SPECIAL_SESSIONS,
  addCalendarDays,
  adjustExpiryForHoliday,
  adjustToTradingDay,
  countTradingDaysBetween,
  diffCalendarDays,
  ensureMarketCalendarFresh,
  getCalendarCoverage,
  getCalendarDayStatus,
  getDayOfWeek,
  getHolidayInfo,
  getNextTradingDay,
  getPreviousTradingDay,
  getSpecialSessionInfo,
  getUpcomingHolidays,
  isExchangeHoliday,
  isMuhuratTradingDay,
  isRegularTradingDay,
  isSpecialTradingDay,
  isTradingDay,
  isValidDateKey,
  isWeekend,
  listTradingDaysInRange,
  needsCalendarSync,
  parseExternalHolidayPayload,
  registerCalendarOverrides,
  resetCalendarOverrides,
  subscribeCalendarUpdates,
  syncMarketCalendar,
  toIstDateKey,
} from './MARKET_CALENDAR';
export type {
  BusinessDayConvention,
  CalendarCoverageInfo,
  CalendarDayKind,
  CalendarDayStatus,
  CalendarOverridePatch,
  CalendarSyncOptions,
  CalendarSyncResult,
  DayOfWeek,
  ExchangeHolidayEntry,
  HolidaySegment,
  HolidaySource,
  IstDateKey,
  ParsedExternalCalendarPayload,
  SpecialSessionEntry,
  SpecialSessionKind,
  TradingDayCountOptions,
} from './MARKET_CALENDAR';

// 02. Market Session (IST Parts, CAS Phase 1/2, Settlement & DTE Math)
export {
  CAS_PHASE_BOUNDS,
  IST_OFFSET_MINUTES,
  IST_OFFSET_MS,
  MARKET_SESSION_BOUNDS,
  REGULAR_SESSION_MINUTES,
  TRADING_DAYS_PER_YEAR,
  annualizedTimeToExpiry,
  getActiveTradingDate,
  getCasPhaseInfo,
  getExpirySettlementInfo,
  getExpirySettlementMs,
  getLastCompletedTradingDay,
  getMarketSessionPhase,
  getMarketSessionSnapshot,
  getNextSessionTransition,
  getSessionBoundsMs,
  getSessionProgress,
  isExpirySettled,
  isExtendedSessionActive,
  isInCasPhase,
  isMarketOpen,
  isPostCloseSession,
  isPreOpenSession,
  istMinuteToEpochMs,
  marketParts,
  tradingDaysUntil,
} from './MARKET_SESSION';
export type {
  CasPhaseId,
  CasWindowBounds,
  ExpirySettlementInfo,
  IstMarketParts,
  MarketSessionPhase,
  MarketSessionSnapshot,
  SessionBoundsMs,
  SessionTransitionInfo,
  TradingDaysUntilOptions,
} from './MARKET_SESSION';
