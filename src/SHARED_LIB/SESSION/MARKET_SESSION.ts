// src/SHARED_LIB/SESSION/MARKET_SESSION.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/SESSION/MARKET_SESSION.ts — STEP 02 (FILE 02/37)
 * IST CLOCK PARTS, NSE/BSE CAS PHASE 1/2 ENGINE, EXPIRY SETTLEMENT & DTE MATH
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the deterministic, timezone-immune NSE/BSE intraday session state
 *   machine, Call Auction Session (CAS) Phase 1/2 bounds, expiry settlement
 *   checks, and trading-time DTE math built directly atop `MARKET_CALENDAR.ts`:
 *     - Zero-allocation fixed UTC+5:30 arithmetic (`marketParts`) avoiding
 *       hot-path `Intl.DateTimeFormat` churn and local device timezone drift.
 *     - Complete NSE/BSE session state machine (`weekend`, `holiday`,
 *       `pre-market`, `pre-open-order-entry`, `pre-open-matching`,
 *       `pre-open-buffer`, `continuous`, `closing-vwap`, `post-close`,
 *       `after-hours`, `muhurat-live`, `muhurat-tba`) synced automatically with
 *       special weekend / Diwali Muhurat sessions from `MARKET_CALENDAR.ts`.
 *     - Explicit CAS Phase 1 & Phase 2 bounds (`pre-open-phase-1`,
 *       `pre-open-phase-2`, `closing-phase-1`, `closing-phase-2`, plus IPO
 *       Special Pre-Open `spos-phase-1` & `spos-phase-2`).
 *     - Exact `15:30 IST` (or Muhurat close) expiry settlement evaluation
 *       (`getExpirySettlementMs`, `isExpirySettled`, `getExpirySettlementInfo`)
 *       with NSE preceding-trading-day holiday roll parity.
 *     - Monotonic integer & continuous fractional trading-day DTE
 *       (`tradingDaysUntil`) and 252-day `annualizedTimeToExpiry()` for GEX,
 *       IV-skew, and option-decay engines.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./MARKET_CALENDAR`.
 *   - Exports: `IST_OFFSET_MINUTES`, `IST_OFFSET_MS`,
 *              `REGULAR_SESSION_MINUTES`, `TRADING_DAYS_PER_YEAR`,
 *              `MARKET_SESSION_BOUNDS`, `CAS_PHASE_BOUNDS`, `IstMarketParts`,
 *              `MarketSessionPhase`, `CasPhaseId`, `CasWindowBounds`,
 *              `SessionBoundsMs`, `MarketSessionSnapshot`,
 *              `SessionTransitionInfo`, `TradingDaysUntilOptions`,
 *              `ExpirySettlementInfo`, `marketParts`, `istMinuteToEpochMs`,
 *              `getSessionBoundsMs`, `getCasPhaseInfo`, `isInCasPhase`,
 *              `getMarketSessionSnapshot`, `getMarketSessionPhase`,
 *              `isMarketOpen`, `isPreOpenSession`, `isPostCloseSession`,
 *              `isExtendedSessionActive`, `getSessionProgress`,
 *              `getExpirySettlementMs`, `isExpirySettled`,
 *              `getExpirySettlementInfo`, `tradingDaysUntil`,
 *              `annualizedTimeToExpiry`, `getNextSessionTransition`,
 *              `getActiveTradingDate`, `getLastCompletedTradingDay`.
 *   - State:   Zero mutable module state (100% pure deterministic functions
 *              reading `MARKET_CALENDAR.ts` snapshots on demand).
 *
 * Connected Modules:
 *   - Imports: `./MARKET_CALENDAR`
 *   - Used by: `SESSION/index.ts`, `FORMAT/TIME_FORMATTERS.ts`,
 *              `STRATEGIES_LIB/`, `HEADER_SHELL/`, `CHART_PAGE/`,
 *              `INTRADAY_BOOSTER/`, and `AI_AGENTS/` via `@/SHARED_LIB`.
 * ============================================================================
 */

import {
  adjustExpiryForHoliday,
  countTradingDaysBetween,
  getCalendarDayStatus,
  getNextTradingDay,
  getPreviousTradingDay,
  isValidDateKey,
} from './MARKET_CALENDAR';
import type {
  CalendarDayStatus,
  DayOfWeek,
  SpecialSessionEntry,
} from './MARKET_CALENDAR';

/** Fixed Indian Standard Time offset (+05:30, India observes no DST). */
export const IST_OFFSET_MINUTES = 330;
export const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60_000;

/** Standard NSE/BSE continuous trading duration (`09:15` to `15:30` = 375 mins). */
export const REGULAR_SESSION_MINUTES = 375;

/** Institutional equity/derivatives annualization convention (252 trading days). */
export const TRADING_DAYS_PER_YEAR = 252;

/**
 * Canonical NSE/BSE equity & F&O intraday session boundaries expressed as
 * integer minutes from IST midnight (`0..1439`).
 */
export const MARKET_SESSION_BOUNDS = Object.freeze({
  PRE_OPEN_START_MIN: 540, // 09:00 IST — Pre-Open CAS Phase 1 opens
  PRE_OPEN_RANDOM_CLOSE_START_MIN: 547, // 09:07 IST — Random order-entry close window begins
  PRE_OPEN_ORDER_END_MIN: 548, // 09:08 IST — Pre-Open CAS Phase 1 ends / Phase 2 begins
  PRE_OPEN_MATCH_END_MIN: 552, // 09:12 IST — Price discovery & order matching ends
  CONTINUOUS_OPEN_MIN: 555, // 09:15 IST — Continuous trading opens
  CONTINUOUS_CLOSE_MIN: 930, // 15:30 IST — Continuous trading closes / Expiry settlement
  CLOSING_VWAP_END_MIN: 940, // 15:40 IST — Closing session Phase 1 (VWAP calc) ends
  POST_CLOSE_END_MIN: 960, // 16:00 IST — Post-close session Phase 2 ends
  SPOS_ORDER_END_MIN: 585, // 09:45 IST — IPO / Re-listed Special Pre-Open Phase 1 ends
  SPOS_OPEN_MIN: 600, // 10:00 IST — IPO / Re-listed continuous trading opens
} as const);

export type CasPhaseId =
  | 'pre-open-phase-1'
  | 'pre-open-phase-2'
  | 'closing-phase-1'
  | 'closing-phase-2'
  | 'spos-phase-1'
  | 'spos-phase-2';

export interface CasWindowBounds {
  readonly id: CasPhaseId;
  readonly label: string;
  readonly startMinuteIst: number;
  readonly endMinuteIst: number;
  readonly randomCloseStartMinuteIst: number | null;
  readonly allowsOrderEntry: boolean;
  readonly isSpecialPreOpen: boolean;
}

/** Explicit NSE Call Auction Session (CAS) Phase 1 & Phase 2 window definitions. */
export const CAS_PHASE_BOUNDS: Readonly<Record<CasPhaseId, CasWindowBounds>> =
  Object.freeze({
    'pre-open-phase-1': Object.freeze({
      id: 'pre-open-phase-1',
      label: 'Pre-Open CAS Phase 1 (Order Entry)',
      startMinuteIst: MARKET_SESSION_BOUNDS.PRE_OPEN_START_MIN,
      endMinuteIst: MARKET_SESSION_BOUNDS.PRE_OPEN_ORDER_END_MIN,
      randomCloseStartMinuteIst:
        MARKET_SESSION_BOUNDS.PRE_OPEN_RANDOM_CLOSE_START_MIN,
      allowsOrderEntry: true,
      isSpecialPreOpen: false,
    }),
    'pre-open-phase-2': Object.freeze({
      id: 'pre-open-phase-2',
      label: 'Pre-Open CAS Phase 2 (Matching & Buffer)',
      startMinuteIst: MARKET_SESSION_BOUNDS.PRE_OPEN_ORDER_END_MIN,
      endMinuteIst: MARKET_SESSION_BOUNDS.CONTINUOUS_OPEN_MIN,
      randomCloseStartMinuteIst: null,
      allowsOrderEntry: false,
      isSpecialPreOpen: false,
    }),
    'closing-phase-1': Object.freeze({
      id: 'closing-phase-1',
      label: 'Closing Session Phase 1 (VWAP Calculation)',
      startMinuteIst: MARKET_SESSION_BOUNDS.CONTINUOUS_CLOSE_MIN,
      endMinuteIst: MARKET_SESSION_BOUNDS.CLOSING_VWAP_END_MIN,
      randomCloseStartMinuteIst: null,
      allowsOrderEntry: false,
      isSpecialPreOpen: false,
    }),
    'closing-phase-2': Object.freeze({
      id: 'closing-phase-2',
      label: 'Closing Session Phase 2 (Post-Close)',
      startMinuteIst: MARKET_SESSION_BOUNDS.CLOSING_VWAP_END_MIN,
      endMinuteIst: MARKET_SESSION_BOUNDS.POST_CLOSE_END_MIN,
      randomCloseStartMinuteIst: null,
      allowsOrderEntry: true,
      isSpecialPreOpen: false,
    }),
    'spos-phase-1': Object.freeze({
      id: 'spos-phase-1',
      label: 'Special Pre-Open Phase 1 (IPO/Re-list Order Entry)',
      startMinuteIst: MARKET_SESSION_BOUNDS.PRE_OPEN_START_MIN,
      endMinuteIst: MARKET_SESSION_BOUNDS.SPOS_ORDER_END_MIN,
      randomCloseStartMinuteIst: 584,
      allowsOrderEntry: true,
      isSpecialPreOpen: true,
    }),
    'spos-phase-2': Object.freeze({
      id: 'spos-phase-2',
      label: 'Special Pre-Open Phase 2 (IPO/Re-list Matching & Buffer)',
      startMinuteIst: MARKET_SESSION_BOUNDS.SPOS_ORDER_END_MIN,
      endMinuteIst: MARKET_SESSION_BOUNDS.SPOS_OPEN_MIN,
      randomCloseStartMinuteIst: null,
      allowsOrderEntry: false,
      isSpecialPreOpen: true,
    }),
  });

export type MarketSessionPhase =
  | 'weekend'
  | 'holiday'
  | 'pre-market'
  | 'pre-open-order-entry'
  | 'pre-open-matching'
  | 'pre-open-buffer'
  | 'continuous'
  | 'closing-vwap'
  | 'post-close'
  | 'after-hours'
  | 'muhurat-live'
  | 'muhurat-tba';

export interface IstMarketParts {
  readonly epochMs: number;
  readonly year: number;
  /** 1-indexed calendar month (`1..12`). */
  readonly month: number;
  /** 1-indexed day of month (`1..31`). */
  readonly day: number;
  /** 24-hour IST hour (`0..23`). */
  readonly hour: number;
  /** IST minute (`0..59`). */
  readonly minute: number;
  /** IST second (`0..59`). */
  readonly second: number;
  /** Millisecond (`0..999`). */
  readonly millisecond: number;
  /** `0 = Sunday .. 6 = Saturday`. */
  readonly dayOfWeek: DayOfWeek;
  /** Canonical `YYYY-MM-DD` IST date string. */
  readonly dateKey: string;
  /** Integer minutes elapsed since IST midnight (`0..1439`). */
  readonly minuteOfDay: number;
  /** Integer seconds elapsed since IST midnight (`0..86399`). */
  readonly secondOfDay: number;
  /** Compact `HHMM` integer (`915`, `1530`, etc.) matching `/api/market/minutes`. */
  readonly hhmm: number;
}

export interface SessionBoundsMs {
  readonly date: string;
  readonly isTradingDay: boolean;
  readonly isRegularSession: boolean;
  readonly isSpecialSession: boolean;
  readonly isMuhurat: boolean;
  /** `false` only on future Muhurat sessions whose timings are not yet notified by NSE. */
  readonly timingsConfirmed: boolean;
  readonly istDayStartMs: number;
  readonly preOpenStartMs: number | null;
  readonly openMs: number | null;
  readonly closeMs: number | null;
  readonly postCloseEndMs: number | null;
  readonly durationMinutes: number;
  readonly specialSession: SpecialSessionEntry | null;
}

export interface MarketSessionSnapshot {
  readonly nowMs: number;
  readonly parts: IstMarketParts;
  readonly dayStatus: CalendarDayStatus;
  readonly bounds: SessionBoundsMs;
  readonly phase: MarketSessionPhase;
  readonly casPhase: CasWindowBounds | null;
  /** `true` strictly during continuous trading or confirmed live Muhurat trading. */
  readonly isOpen: boolean;
  /** `true` during Pre-Open CAS (`09:00–09:15`) or Muhurat pre-open. */
  readonly isPreOpen: boolean;
  /** `true` during Closing VWAP (`15:30–15:40`) or Post-Close (`15:40–16:00`). */
  readonly isPostClose: boolean;
  /** `true` whenever exchange activity is live (`pre-open`, `continuous`, `muhurat-live`, `closing-vwap`, `post-close`). */
  readonly isExtendedActive: boolean;
  /** Continuous elapsed minutes since session open (`0` before open, `durationMinutes` after close). */
  readonly elapsedMinutes: number;
  /** Continuous remaining minutes until session close (`0` when closed). */
  readonly remainingMinutes: number;
  /** Clamped session completion ratio in `[0, 1]`. */
  readonly progressRatio: number;
}

export interface SessionTransitionInfo {
  readonly fromPhase: MarketSessionPhase;
  readonly toPhase: MarketSessionPhase;
  readonly targetDate: string;
  readonly atMs: number;
  readonly msUntil: number;
  readonly nextOpenMs: number;
  readonly nextCloseMs: number;
}

export interface TradingDaysUntilOptions {
  /** Return continuous fractional trading days (`remainingMinutes / durationMinutes`) for Theta/GEX models (default: `false`). */
  readonly fractional?: boolean;
  /** Automatically roll holiday/weekend targets to the preceding NSE trading day (default: `true`). */
  readonly adjustHoliday?: boolean;
}

export interface ExpirySettlementInfo {
  readonly requestedExpiry: string;
  readonly effectiveExpiry: string;
  readonly rolledForHoliday: boolean;
  readonly settlementMs: number;
  readonly settled: boolean;
  readonly msUntilSettlement: number;
  readonly tradingDaysLeft: number;
  readonly fractionalTradingDaysLeft: number;
  readonly isExpiryDay: boolean;
}

const MIN_ANNUALIZED_TIME_YEARS =
  1 / (TRADING_DAYS_PER_YEAR * REGULAR_SESSION_MINUTES);

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function toEpochMs(input: number | Date = Date.now()): number {
  const ms = input instanceof Date ? input.getTime() : input;
  if (!Number.isFinite(ms)) {
    throw new RangeError('Invalid timestamp passed to MARKET_SESSION helper.');
  }
  return Math.round(ms);
}

/**
 * Extracts exact Indian Standard Time (`Asia/Kolkata`, UTC+05:30) date and
 * clock components using pure UTC arithmetic — zero `Intl` allocation overhead
 * and 100% immune to device timezone or DST settings.
 */
export function marketParts(input: number | Date = Date.now()): IstMarketParts {
  const epochMs = toEpochMs(input);
  const shifted = new Date(epochMs + IST_OFFSET_MS);

  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const second = shifted.getUTCSeconds();
  const millisecond = shifted.getUTCMilliseconds();
  const dayOfWeek = shifted.getUTCDay() as DayOfWeek;

  const dateKey = `${year}-${pad2(month)}-${pad2(day)}`;
  const minuteOfDay = hour * 60 + minute;
  const secondOfDay = minuteOfDay * 60 + second;
  const hhmm = hour * 100 + minute;

  return Object.freeze({
    epochMs,
    year,
    month,
    day,
    hour,
    minute,
    second,
    millisecond,
    dayOfWeek,
    dateKey,
    minuteOfDay,
    secondOfDay,
    hhmm,
  });
}

/**
 * Converts a civil IST date (`YYYY-MM-DD`) and minute-of-day (`0..1440`, e.g.
 * `555` for `09:15 IST`, `930` for `15:30 IST`) into exact Unix epoch ms.
 */
export function istMinuteToEpochMs(dateKey: string, minuteOfDay: number): number {
  if (!isValidDateKey(dateKey)) {
    throw new RangeError(
      `Invalid IST date key "${String(dateKey).slice(0, 32)}" (expected YYYY-MM-DD).`
    );
  }
  if (!Number.isFinite(minuteOfDay)) {
    throw new RangeError('minuteOfDay must be a finite number.');
  }
  const parts = dateKey.split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  const istMidnightUtcMs = Date.UTC(y, m - 1, d) - IST_OFFSET_MS;
  return Math.round(istMidnightUtcMs + minuteOfDay * 60_000);
}
/**
 * Computes exact Unix epoch boundaries (`preOpenStartMs`, `openMs`, `closeMs`,
 * `postCloseEndMs`, and `durationMinutes`) for any IST calendar date, honoring
 * special weekend sessions and Diwali Muhurat timings from `MARKET_CALENDAR.ts`.
 */
export function getSessionBoundsMs(dateKey: string): SessionBoundsMs {
  const dayStatus = getCalendarDayStatus(dateKey);
  const istDayStartMs = istMinuteToEpochMs(dateKey, 0);

  if (!dayStatus.isTradingDay) {
    return Object.freeze({
      date: dateKey,
      isTradingDay: false,
      isRegularSession: false,
      isSpecialSession: false,
      isMuhurat: false,
      timingsConfirmed: true,
      istDayStartMs,
      preOpenStartMs: null,
      openMs: null,
      closeMs: null,
      postCloseEndMs: null,
      durationMinutes: 0,
      specialSession: null,
    });
  }

  const special = dayStatus.specialSession;
  if (special) {
    const isMuhurat = special.kind === 'muhurat-session';
    if (special.openMinuteIst === null || special.closeMinuteIst === null) {
      return Object.freeze({
        date: dateKey,
        isTradingDay: true,
        isRegularSession: false,
        isSpecialSession: true,
        isMuhurat,
        timingsConfirmed: false,
        istDayStartMs,
        preOpenStartMs: null,
        openMs: null,
        closeMs: null,
        postCloseEndMs: null,
        durationMinutes: 0,
        specialSession: special,
      });
    }

    const preOpenMin =
      special.preOpenMinuteIst ?? Math.max(0, special.openMinuteIst - 15);
    const preOpenStartMs = istMinuteToEpochMs(dateKey, preOpenMin);
    const openMs = istMinuteToEpochMs(dateKey, special.openMinuteIst);
    const closeMs = istMinuteToEpochMs(dateKey, special.closeMinuteIst);
    const postCloseEndMs =
      special.kind === 'special-weekend-session'
        ? istMinuteToEpochMs(dateKey, MARKET_SESSION_BOUNDS.POST_CLOSE_END_MIN)
        : closeMs;

    return Object.freeze({
      date: dateKey,
      isTradingDay: true,
      isRegularSession: special.kind === 'special-weekend-session',
      isSpecialSession: true,
      isMuhurat,
      timingsConfirmed: true,
      istDayStartMs,
      preOpenStartMs,
      openMs,
      closeMs,
      postCloseEndMs,
      durationMinutes: Math.max(0, special.closeMinuteIst - special.openMinuteIst),
      specialSession: special,
    });
  }

  return Object.freeze({
    date: dateKey,
    isTradingDay: true,
    isRegularSession: true,
    isSpecialSession: false,
    isMuhurat: false,
    timingsConfirmed: true,
    istDayStartMs,
    preOpenStartMs: istMinuteToEpochMs(
      dateKey,
      MARKET_SESSION_BOUNDS.PRE_OPEN_START_MIN
    ),
    openMs: istMinuteToEpochMs(
      dateKey,
      MARKET_SESSION_BOUNDS.CONTINUOUS_OPEN_MIN
    ),
    closeMs: istMinuteToEpochMs(
      dateKey,
      MARKET_SESSION_BOUNDS.CONTINUOUS_CLOSE_MIN
    ),
    postCloseEndMs: istMinuteToEpochMs(
      dateKey,
      MARKET_SESSION_BOUNDS.POST_CLOSE_END_MIN
    ),
    durationMinutes: REGULAR_SESSION_MINUTES,
    specialSession: null,
  });
}

/**
 * Returns the active standard NSE Call Auction Session (CAS) Phase 1/2 window
 * (`pre-open-phase-1`, `pre-open-phase-2`, `closing-phase-1`, `closing-phase-2`),
 * or `null` outside standard CAS windows.
 */
export function getCasPhaseInfo(
  input: number | Date = Date.now()
): CasWindowBounds | null {
  const parts = marketParts(input);
  const dayStatus = getCalendarDayStatus(parts.dateKey);
  if (!dayStatus.isRegularSession) {
    return null;
  }

  const m = parts.minuteOfDay;
  if (
    m >= MARKET_SESSION_BOUNDS.PRE_OPEN_START_MIN &&
    m < MARKET_SESSION_BOUNDS.PRE_OPEN_ORDER_END_MIN
  ) {
    return CAS_PHASE_BOUNDS['pre-open-phase-1'];
  }
  if (
    m >= MARKET_SESSION_BOUNDS.PRE_OPEN_ORDER_END_MIN &&
    m < MARKET_SESSION_BOUNDS.CONTINUOUS_OPEN_MIN
  ) {
    return CAS_PHASE_BOUNDS['pre-open-phase-2'];
  }
  if (
    m >= MARKET_SESSION_BOUNDS.CONTINUOUS_CLOSE_MIN &&
    m < MARKET_SESSION_BOUNDS.CLOSING_VWAP_END_MIN
  ) {
    return CAS_PHASE_BOUNDS['closing-phase-1'];
  }
  if (
    m >= MARKET_SESSION_BOUNDS.CLOSING_VWAP_END_MIN &&
    m < MARKET_SESSION_BOUNDS.POST_CLOSE_END_MIN
  ) {
    return CAS_PHASE_BOUNDS['closing-phase-2'];
  }
  return null;
}

/**
 * Checks whether `input` currently sits inside any specific CAS window,
 * including Special Pre-Open (`spos-phase-1` / `spos-phase-2`) for IPO/re-list days.
 */
export function isInCasPhase(
  phase: CasPhaseId,
  input: number | Date = Date.now()
): boolean {
  const parts = marketParts(input);
  const dayStatus = getCalendarDayStatus(parts.dateKey);
  if (!dayStatus.isRegularSession) {
    return false;
  }
  const spec = CAS_PHASE_BOUNDS[phase];
  return (
    parts.minuteOfDay >= spec.startMinuteIst &&
    parts.minuteOfDay < spec.endMinuteIst
  );
}

/**
 * Computes the complete live NSE/BSE session snapshot for `input`:
 * exact phase, CAS window, open/pre-open/post-close flags, elapsed/remaining
 * trading minutes, and `[0, 1]` progress ratio.
 */
export function getMarketSessionSnapshot(
  input: number | Date = Date.now()
): MarketSessionSnapshot {
  const nowMs = toEpochMs(input);
  const parts = marketParts(nowMs);
  const dayStatus = getCalendarDayStatus(parts.dateKey);
  const bounds = getSessionBoundsMs(parts.dateKey);

  let phase: MarketSessionPhase;
  let casPhase: CasWindowBounds | null = null;

  if (!dayStatus.isTradingDay) {
    phase = dayStatus.kind === 'weekend' ? 'weekend' : 'holiday';
  } else if (bounds.isMuhurat) {
    if (!bounds.timingsConfirmed || bounds.openMs === null || bounds.closeMs === null) {
      phase = 'muhurat-tba';
    } else if (
      bounds.preOpenStartMs !== null &&
      nowMs < bounds.preOpenStartMs
    ) {
      phase = 'pre-market';
    } else if (nowMs < bounds.openMs) {
      const minsToOpen = (bounds.openMs - nowMs) / 60_000;
      phase = minsToOpen <= 7 ? 'pre-open-matching' : 'pre-open-order-entry';
    } else if (nowMs < bounds.closeMs) {
      phase = 'muhurat-live';
    } else {
      phase = 'after-hours';
    }
  } else {
    const m = parts.minuteOfDay;
    if (m < MARKET_SESSION_BOUNDS.PRE_OPEN_START_MIN) {
      phase = 'pre-market';
    } else if (m < MARKET_SESSION_BOUNDS.PRE_OPEN_ORDER_END_MIN) {
      phase = 'pre-open-order-entry';
      casPhase = CAS_PHASE_BOUNDS['pre-open-phase-1'];
    } else if (m < MARKET_SESSION_BOUNDS.PRE_OPEN_MATCH_END_MIN) {
      phase = 'pre-open-matching';
      casPhase = CAS_PHASE_BOUNDS['pre-open-phase-2'];
    } else if (m < MARKET_SESSION_BOUNDS.CONTINUOUS_OPEN_MIN) {
      phase = 'pre-open-buffer';
      casPhase = CAS_PHASE_BOUNDS['pre-open-phase-2'];
    } else if (m < MARKET_SESSION_BOUNDS.CONTINUOUS_CLOSE_MIN) {
      phase = 'continuous';
    } else if (m < MARKET_SESSION_BOUNDS.CLOSING_VWAP_END_MIN) {
      phase = 'closing-vwap';
      casPhase = CAS_PHASE_BOUNDS['closing-phase-1'];
    } else if (m < MARKET_SESSION_BOUNDS.POST_CLOSE_END_MIN) {
      phase = 'post-close';
      casPhase = CAS_PHASE_BOUNDS['closing-phase-2'];
    } else {
      phase = 'after-hours';
    }
  }

  let elapsedMinutes = 0;
  let remainingMinutes = 0;
  let progressRatio = 0;

  if (
    bounds.openMs !== null &&
    bounds.closeMs !== null &&
    bounds.durationMinutes > 0
  ) {
    if (nowMs <= bounds.openMs) {
      elapsedMinutes = 0;
      remainingMinutes = bounds.durationMinutes;
      progressRatio = 0;
    } else if (nowMs >= bounds.closeMs) {
      elapsedMinutes = bounds.durationMinutes;
      remainingMinutes = 0;
      progressRatio = 1;
    } else {
      const totalMs = bounds.closeMs - bounds.openMs;
      const elapsedMs = nowMs - bounds.openMs;
      elapsedMinutes = round4(elapsedMs / 60_000);
      remainingMinutes = round4((totalMs - elapsedMs) / 60_000);
      progressRatio = round4(elapsedMs / totalMs);
    }
  }

  const isOpen = phase === 'continuous' || phase === 'muhurat-live';
  const isPreOpen =
    phase === 'pre-open-order-entry' ||
    phase === 'pre-open-matching' ||
    phase === 'pre-open-buffer';
  const isPostClose = phase === 'closing-vwap' || phase === 'post-close';
  const isExtendedActive = isOpen || isPreOpen || isPostClose;

  return Object.freeze({
    nowMs,
    parts,
    dayStatus,
    bounds,
    phase,
    casPhase,
    isOpen,
    isPreOpen,
    isPostClose,
    isExtendedActive,
    elapsedMinutes,
    remainingMinutes,
    progressRatio,
  });
}

/** Returns the current NSE/BSE `MarketSessionPhase` enum string. */
export function getMarketSessionPhase(
  input: number | Date = Date.now()
): MarketSessionPhase {
  return getMarketSessionSnapshot(input).phase;
}

/** Returns `true` strictly when NSE/BSE continuous or live Muhurat trading is active. */
export function isMarketOpen(input: number | Date = Date.now()): boolean {
  return getMarketSessionSnapshot(input).isOpen;
}

/** Returns `true` during Pre-Open CAS (`09:00–09:15 IST`) or Muhurat pre-open. */
export function isPreOpenSession(input: number | Date = Date.now()): boolean {
  return getMarketSessionSnapshot(input).isPreOpen;
}

/** Returns `true` during Closing VWAP (`15:30–15:40`) or Post-Close (`15:40–16:00`). */
export function isPostCloseSession(input: number | Date = Date.now()): boolean {
  return getMarketSessionSnapshot(input).isPostClose;
}

/** Returns `true` across full exchange activity (`09:00–16:00 IST` or live Muhurat). */
export function isExtendedSessionActive(
  input: number | Date = Date.now()
): boolean {
  return getMarketSessionSnapshot(input).isExtendedActive;
}

/** Returns session progress ratio in `[0, 1]` (`0` before open, `1` after close). */
export function getSessionProgress(input: number | Date = Date.now()): number {
  return getMarketSessionSnapshot(input).progressRatio;
}
/**
 * Resolves the exact Unix epoch ms when an NSE/BSE F&O expiry settles:
 * applies the preceding-trading-day holiday roll rule and uses that day's
 * exact closing timestamp (`15:30 IST` on regular sessions, or Muhurat close).
 */
export function getExpirySettlementMs(
  expiryDateKey: string,
  adjustHoliday = true
): number {
  if (!isValidDateKey(expiryDateKey)) {
    throw new RangeError(
      `Invalid expiry date "${String(expiryDateKey).slice(0, 32)}" (expected YYYY-MM-DD).`
    );
  }
  const effectiveDate = adjustHoliday
    ? adjustExpiryForHoliday(expiryDateKey)
    : expiryDateKey;
  const bounds = getSessionBoundsMs(effectiveDate);
  if (bounds.closeMs !== null) {
    return bounds.closeMs;
  }
  return istMinuteToEpochMs(
    effectiveDate,
    MARKET_SESSION_BOUNDS.CONTINUOUS_CLOSE_MIN
  );
}

/**
 * Returns `true` once `input` has reached or passed the exact settlement close
 * (`15:30 IST` on regular expiry days) of the effective expiry date.
 * Keeps 0-DTE contracts active until `15:29:59.999 IST`.
 */
export function isExpirySettled(
  expiryDateKey: string,
  input: number | Date = Date.now(),
  adjustHoliday = true
): boolean {
  const nowMs = toEpochMs(input);
  return nowMs >= getExpirySettlementMs(expiryDateKey, adjustHoliday);
}

/**
 * Computes exchange trading days remaining until `targetDateKey`:
 *   - Integer mode (`fractional: false`, default): exact NSE UI DTE convention
 *     (`0` on expiry day before `15:30`, `1` for next trading day, `0` after settlement).
 *   - Fractional mode (`fractional: true`): continuous, monotonic trading-time
 *     DTE (`1.0` at open of 0-DTE, `0.5` mid-session, `0.0` at `15:30`; continuous
 *     across overnight gaps, weekends, and holidays for Theta/GEX models).
 */
export function tradingDaysUntil(
  targetDateKey: string,
  input: number | Date = Date.now(),
  options?: TradingDaysUntilOptions
): number {
  if (!isValidDateKey(targetDateKey)) {
    throw new RangeError(
      `Invalid target date "${String(targetDateKey).slice(0, 32)}" (expected YYYY-MM-DD).`
    );
  }

  const adjustHoliday = options?.adjustHoliday !== false;
  const effectiveTarget = adjustHoliday
    ? adjustExpiryForHoliday(targetDateKey)
    : targetDateKey;
  const nowMs = toEpochMs(input);
  const settlementMs = getExpirySettlementMs(effectiveTarget, false);

  if (nowMs >= settlementMs) {
    return 0;
  }

  const parts = marketParts(nowMs);
  const todayKey = parts.dateKey;

  if (!options?.fractional) {
    if (todayKey >= effectiveTarget) {
      return 0;
    }
    return countTradingDaysBetween(todayKey, effectiveTarget, {
      includeStart: false,
      includeEnd: true,
    });
  }

  // Continuous fractional trading-time calculation:
  let todayRemainingFraction = 0;
  const todayBounds = getSessionBoundsMs(todayKey);
  if (
    todayBounds.isTradingDay &&
    todayBounds.openMs !== null &&
    todayBounds.closeMs !== null &&
    todayBounds.closeMs > todayBounds.openMs
  ) {
    if (nowMs <= todayBounds.openMs) {
      todayRemainingFraction = 1;
    } else if (nowMs < todayBounds.closeMs) {
      todayRemainingFraction =
        (todayBounds.closeMs - nowMs) / (todayBounds.closeMs - todayBounds.openMs);
    }
  } else if (todayBounds.isTradingDay && !todayBounds.timingsConfirmed) {
    todayRemainingFraction = 1;
  }

  if (todayKey === effectiveTarget) {
    return round4(todayRemainingFraction);
  }

  const futureFullDays = countTradingDaysBetween(todayKey, effectiveTarget, {
    includeStart: false,
    includeEnd: true,
  });

  return round4(todayRemainingFraction + futureFullDays);
}

/**
 * Returns complete expiry settlement & DTE diagnostics for option chains,
 * strike badges, and strategy expiry filters.
 */
export function getExpirySettlementInfo(
  expiryDateKey: string,
  input: number | Date = Date.now()
): ExpirySettlementInfo {
  if (!isValidDateKey(expiryDateKey)) {
    throw new RangeError(
      `Invalid expiry date "${String(expiryDateKey).slice(0, 32)}" (expected YYYY-MM-DD).`
    );
  }

  const nowMs = toEpochMs(input);
  const parts = marketParts(nowMs);
  const effectiveExpiry = adjustExpiryForHoliday(expiryDateKey);
  const settlementMs = getExpirySettlementMs(effectiveExpiry, false);
  const settled = nowMs >= settlementMs;

  return Object.freeze({
    requestedExpiry: expiryDateKey,
    effectiveExpiry,
    rolledForHoliday: effectiveExpiry !== expiryDateKey,
    settlementMs,
    settled,
    msUntilSettlement: Math.max(0, settlementMs - nowMs),
    tradingDaysLeft: tradingDaysUntil(effectiveExpiry, nowMs, {
      fractional: false,
      adjustHoliday: false,
    }),
    fractionalTradingDaysLeft: tradingDaysUntil(effectiveExpiry, nowMs, {
      fractional: true,
      adjustHoliday: false,
    }),
    isExpiryDay: parts.dateKey === effectiveExpiry,
  });
}

/**
 * Computes annualized time-to-expiry `T` in trading years (`252`-day convention)
 * using continuous intraday trading-time decay. Returns `0` once settled, and
 * enforces a 1-trading-minute floor (`1 / (252 * 375)`) while active to guard
 * Black-Scholes / GEX divisions against zero.
 */
export function annualizedTimeToExpiry(
  expiryDateKey: string,
  input: number | Date = Date.now()
): number {
  const fracDays = tradingDaysUntil(expiryDateKey, input, {
    fractional: true,
    adjustHoliday: true,
  });
  if (fracDays <= 0) {
    return 0;
  }
  return Math.max(MIN_ANNUALIZED_TIME_YEARS, fracDays / TRADING_DAYS_PER_YEAR);
}

function findNextConfirmedTradingBounds(afterDateKey: string): SessionBoundsMs {
  let cursor = getNextTradingDay(afterDateKey, 1);
  let guard = 0;
  while (guard < 20) {
    const b = getSessionBoundsMs(cursor);
    if (b.timingsConfirmed && b.openMs !== null && b.closeMs !== null) {
      return b;
    }
    cursor = getNextTradingDay(cursor, 1);
    guard += 1;
  }
  return getSessionBoundsMs(cursor);
}

/**
 * Resolves the exact next NSE/BSE phase transition, plus the next market open
 * and next market close Unix epoch ms for header countdowns and schedulers.
 */
export function getNextSessionTransition(
  input: number | Date = Date.now()
): SessionTransitionInfo {
  const snap = getMarketSessionSnapshot(input);
  const { nowMs, parts, bounds, phase } = snap;
  const today = parts.dateKey;

  if (
    bounds.isTradingDay &&
    bounds.timingsConfirmed &&
    bounds.openMs !== null &&
    bounds.closeMs !== null
  ) {
    if (phase === 'pre-market') {
      const targetMs = bounds.preOpenStartMs ?? bounds.openMs;
      const toPhase: MarketSessionPhase =
        bounds.preOpenStartMs !== null
          ? 'pre-open-order-entry'
          : bounds.isMuhurat
            ? 'muhurat-live'
            : 'continuous';
      return Object.freeze({
        fromPhase: phase,
        toPhase,
        targetDate: today,
        atMs: targetMs,
        msUntil: Math.max(0, targetMs - nowMs),
        nextOpenMs: bounds.openMs,
        nextCloseMs: bounds.closeMs,
      });
    }

    if (phase === 'pre-open-order-entry') {
      const targetMs =
        bounds.isMuhurat && bounds.openMs !== null
          ? bounds.openMs - 7 * 60_000
          : istMinuteToEpochMs(today, MARKET_SESSION_BOUNDS.PRE_OPEN_ORDER_END_MIN);
      return Object.freeze({
        fromPhase: phase,
        toPhase: 'pre-open-matching',
        targetDate: today,
        atMs: targetMs,
        msUntil: Math.max(0, targetMs - nowMs),
        nextOpenMs: bounds.openMs,
        nextCloseMs: bounds.closeMs,
      });
    }

    if (phase === 'pre-open-matching') {
      const targetMs = bounds.isMuhurat
        ? bounds.openMs
        : istMinuteToEpochMs(today, MARKET_SESSION_BOUNDS.PRE_OPEN_MATCH_END_MIN);
      return Object.freeze({
        fromPhase: phase,
        toPhase: bounds.isMuhurat ? 'muhurat-live' : 'pre-open-buffer',
        targetDate: today,
        atMs: targetMs,
        msUntil: Math.max(0, targetMs - nowMs),
        nextOpenMs: bounds.openMs,
        nextCloseMs: bounds.closeMs,
      });
    }

    if (phase === 'pre-open-buffer') {
      return Object.freeze({
        fromPhase: phase,
        toPhase: 'continuous',
        targetDate: today,
        atMs: bounds.openMs,
        msUntil: Math.max(0, bounds.openMs - nowMs),
        nextOpenMs: bounds.openMs,
        nextCloseMs: bounds.closeMs,
      });
    }

    if (phase === 'continuous') {
      const nextBounds = findNextConfirmedTradingBounds(today);
      return Object.freeze({
        fromPhase: phase,
        toPhase: 'closing-vwap',
        targetDate: today,
        atMs: bounds.closeMs,
        msUntil: Math.max(0, bounds.closeMs - nowMs),
        nextOpenMs: nextBounds.openMs ?? bounds.openMs,
        nextCloseMs: bounds.closeMs,
      });
    }

    if (phase === 'muhurat-live') {
      const nextBounds = findNextConfirmedTradingBounds(today);
      return Object.freeze({
        fromPhase: phase,
        toPhase: 'after-hours',
        targetDate: today,
        atMs: bounds.closeMs,
        msUntil: Math.max(0, bounds.closeMs - nowMs),
        nextOpenMs: nextBounds.openMs ?? bounds.openMs,
        nextCloseMs: bounds.closeMs,
      });
    }

    if (phase === 'closing-vwap') {
      const nextBounds = findNextConfirmedTradingBounds(today);
      const targetMs = istMinuteToEpochMs(
        today,
        MARKET_SESSION_BOUNDS.CLOSING_VWAP_END_MIN
      );
      return Object.freeze({
        fromPhase: phase,
        toPhase: 'post-close',
        targetDate: today,
        atMs: targetMs,
        msUntil: Math.max(0, targetMs - nowMs),
        nextOpenMs: nextBounds.openMs ?? targetMs,
        nextCloseMs: nextBounds.closeMs ?? targetMs,
      });
    }

    if (phase === 'post-close') {
      const nextBounds = findNextConfirmedTradingBounds(today);
      const targetMs =
        bounds.postCloseEndMs ??
        istMinuteToEpochMs(today, MARKET_SESSION_BOUNDS.POST_CLOSE_END_MIN);
      return Object.freeze({
        fromPhase: phase,
        toPhase: 'after-hours',
        targetDate: today,
        atMs: targetMs,
        msUntil: Math.max(0, targetMs - nowMs),
        nextOpenMs: nextBounds.openMs ?? targetMs,
        nextCloseMs: nextBounds.closeMs ?? targetMs,
      });
    }
  }

  // Weekend, holiday, after-hours, or unconfirmed Muhurat -> next confirmed trading day.
  const nextBounds = findNextConfirmedTradingBounds(today);
  const nextStartMs =
    nextBounds.preOpenStartMs ??
    nextBounds.openMs ??
    istMinuteToEpochMs(
      nextBounds.date,
      MARKET_SESSION_BOUNDS.PRE_OPEN_START_MIN
    );

  return Object.freeze({
    fromPhase: phase,
    toPhase:
      nextBounds.preOpenStartMs !== null
        ? 'pre-open-order-entry'
        : nextBounds.isMuhurat
          ? 'muhurat-live'
          : 'continuous',
    targetDate: nextBounds.date,
    atMs: nextStartMs,
    msUntil: Math.max(0, nextStartMs - nowMs),
    nextOpenMs: nextBounds.openMs ?? nextStartMs,
    nextCloseMs: nextBounds.closeMs ?? nextStartMs,
  });
}

/**
 * Returns the active reference trading session date (`YYYY-MM-DD`):
 *   - On a trading day at or after Pre-Open start (`09:00 IST`) -> today.
 *   - Before Pre-Open start, or on weekends / holidays -> previous trading day.
 */
export function getActiveTradingDate(
  input: number | Date = Date.now()
): string {
  const nowMs = toEpochMs(input);
  const parts = marketParts(nowMs);
  const bounds = getSessionBoundsMs(parts.dateKey);

  if (bounds.isTradingDay) {
    if (!bounds.timingsConfirmed) {
      return parts.dateKey;
    }
    const anchorMs = bounds.preOpenStartMs ?? bounds.openMs;
    if (anchorMs !== null && nowMs >= anchorMs) {
      return parts.dateKey;
    }
  }

  return getPreviousTradingDay(parts.dateKey, 1);
}

/**
 * Returns the most recently completed trading session date (`YYYY-MM-DD`):
 *   - On a trading day at or after closing bell (`15:30 IST` / Muhurat close) -> today.
 *   - Otherwise -> previous trading day.
 */
export function getLastCompletedTradingDay(
  input: number | Date = Date.now()
): string {
  const nowMs = toEpochMs(input);
  const parts = marketParts(nowMs);
  const bounds = getSessionBoundsMs(parts.dateKey);

  if (bounds.isTradingDay && bounds.closeMs !== null && nowMs >= bounds.closeMs) {
    return parts.dateKey;
  }

  return getPreviousTradingDay(parts.dateKey, 1);
}
