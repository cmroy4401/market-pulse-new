// src/PROFILE_PAGE/JOURNAL_ANALYTICS.ts
/**
 * ============================================================================
 * FILE: src/PROFILE_PAGE/JOURNAL_ANALYTICS.ts — STEP 05 (FILE 04/13)
 * PURE INSTITUTIONAL TRADING JOURNAL ANALYTICS ENGINE (ZERO UI / ZERO FAKE DATA)
 * ============================================================================
 *
 * Single Responsibility:
 *   Compute deterministic performance analytics exclusively from real stored
 *   `JournalTradeRecord` arrays with zero React, DOM, or fabricated series:
 *     - Filters trades canonically via `filterJournalTrades()` (IST date ranges,
 *       instrument, strategy, grade, status, outcome, and search query).
 *     - Computes `computeJournalKpis()` over CLOSED trades: Net/Gross P&L,
 *       Charges, Win Rate, Profit Factor, Expectancy, Avg Win/Loss, Avg R,
 *       MAE/MFE, Max Drawdown (INR & %), Streaks, annualized Sharpe/Sortino
 *       (252-day), Calmar, Avg Holding Duration, and Profit Retention %.
 *     - Builds `buildEquityCurve()` (negative drawdown values for downward area
 *       charts), `buildDailyPnlMap()` (IST-anchored via `toIstDateKey`),
 *       `buildDailyPnlSeries()`, `buildMonthlyPnlSeries()`,
 *       `buildRMultipleHistogram()`, `buildRollingWinRate()`,
 *       `buildWeekdayBreakdown()`, `buildHourHeatmap()` (09:00–15:30 IST),
 *       `buildStrategyPerformance()` (joined to the 68-strategy
 *       `ALL_SIGNAL_DESCRIPTORS` catalog), and `buildSymbolBreakdown()`.
 *     - Guarantees zero `NaN` / `Infinity` leaks (`null` for undefined ratios).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `toIstDateKey` from `../SHARED_LIB`; `computeTradeRMultiple`
 *              from `./INDIA_CHARGES_CALC`; contracts & strategy catalog helpers
 *              from `./JOURNAL_TYPES`.
 *   - Exports: `JournalKpiSummary`, `EquityCurvePoint`, `DailyPnlBucket`,
 *              `MonthlyPnlBucket`, `RMultipleBucket`, `RollingWinRatePoint`,
 *              `WeekdayPerformanceRow`, `HourHeatmapSlot`,
 *              `StrategyPerformanceRow`, `SymbolPerformanceRow`,
 *              `filterJournalTrades`, `computeJournalKpis`, `buildEquityCurve`,
 *              `buildDailyPnlMap`, `buildDailyPnlSeries`,
 *              `buildMonthlyPnlSeries`, `buildRMultipleHistogram`,
 *              `buildRollingWinRate`, `buildWeekdayBreakdown`,
 *              `buildHourHeatmap`, `buildStrategyPerformance`,
 *              `buildSymbolBreakdown`.
 *   - State:   Pure functions; zero mutable runtime state.
 *
 * Connected Modules:
 *   - Upstream:   `src/SHARED_LIB`, `JOURNAL_TYPES.ts` (01/13),
 *                 `INDIA_CHARGES_CALC.ts` (02/13).
 *   - Downstream: `DISCIPLINE_ENGINE.ts` (05/13), `PROFILE_CHARTS.tsx` (06/13),
 *                 `PNL_CALENDAR.tsx` (07/13), `PROFILE_PAGE.tsx` (11/13),
 *                 and `index.ts` (13/13).
 * ============================================================================
 */

import { toIstDateKey } from "../SHARED_LIB";
import { computeTradeRMultiple } from "./INDIA_CHARGES_CALC";
import {
  getJournalStrategyMeta,
  resolveTradeSetupLabel,
  type JournalFilterState,
  type JournalTradeRecord,
} from "./JOURNAL_TYPES";

const IST_OFFSET_MS = 19_800_000; // +05:30 fixed (India has no DST)
const DAY_MS = 86_400_000;
const TRADING_DAYS_PER_YEAR = 252;
const BREAKEVEN_EPSILON = 1e-6;

export interface JournalKpiSummary {
  readonly netPnl: number;
  readonly grossPnl: number;
  readonly totalCharges: number;
  readonly tradeCount: number;
  readonly winCount: number;
  readonly lossCount: number;
  readonly breakevenCount: number;
  readonly winRatePct: number | null;
  readonly profitFactor: number | null;
  readonly expectancyInr: number | null;
  readonly avgWinInr: number | null;
  readonly avgLossInr: number | null;
  readonly avgR: number | null;
  readonly avgMae: number | null;
  readonly avgMfe: number | null;
  readonly largestWin: number | null;
  readonly largestLoss: number | null;
  readonly maxDrawdownInr: number;
  readonly maxDrawdownPct: number | null;
  readonly currentStreak: number;
  readonly bestWinStreak: number;
  readonly worstLossStreak: number;
  readonly sharpe252: number | null;
  readonly sortino252: number | null;
  readonly calmar: number | null;
  readonly avgHoldingMs: number | null;
  readonly profitRetentionPct: number | null;
}

export interface EquityCurvePoint {
  readonly index: number;
  readonly dateKey: string;
  readonly tradeId: string;
  readonly symbol: string;
  readonly tradeNetPnl: number;
  readonly cumulativePnl: number;
  readonly equity: number;
  readonly peakEquity: number;
  /** Non-positive drawdown in INR (`0` at equity high, negative below peak). */
  readonly drawdownInr: number;
  /** Non-positive drawdown percentage (`0` at equity high, negative below peak). */
  readonly drawdownPct: number;
}

export interface DailyPnlBucket {
  readonly dateKey: string;
  readonly netPnl: number;
  readonly grossPnl: number;
  readonly charges: number;
  readonly trades: number;
  readonly wins: number;
  readonly losses: number;
  readonly breakeven: number;
  readonly winRatePct: number | null;
}

export interface MonthlyPnlBucket {
  readonly monthKey: string;
  readonly label: string;
  readonly netPnl: number;
  readonly grossPnl: number;
  readonly charges: number;
  readonly trades: number;
  readonly wins: number;
  readonly losses: number;
  readonly tradingDays: number;
  readonly winRatePct: number | null;
}

export interface RMultipleBucket {
  readonly label: string;
  readonly minR: number | null;
  readonly maxR: number | null;
  readonly count: number;
  readonly netPnl: number;
  readonly isPositive: boolean;
}

export interface RollingWinRatePoint {
  readonly index: number;
  readonly dateKey: string;
  readonly tradeId: string;
  readonly rollingWinRatePct: number;
  readonly cumulativeWinRatePct: number;
}

export interface WeekdayPerformanceRow {
  readonly weekdayIndex: number;
  readonly label: string;
  readonly trades: number;
  readonly wins: number;
  readonly losses: number;
  readonly winRatePct: number | null;
  readonly netPnl: number;
  readonly avgPnl: number | null;
}

export interface HourHeatmapSlot {
  readonly slotKey: string;
  readonly label: string;
  readonly startHourIst: number;
  readonly trades: number;
  readonly wins: number;
  readonly losses: number;
  readonly winRatePct: number | null;
  readonly netPnl: number;
  readonly avgPnl: number | null;
}

export interface StrategyPerformanceRow {
  readonly strategyId: string;
  readonly name: string;
  readonly category: "INTRADAY" | "SWING" | "CUSTOM";
  readonly group: string;
  readonly trades: number;
  readonly wins: number;
  readonly losses: number;
  readonly breakeven: number;
  readonly winRatePct: number | null;
  readonly netPnl: number;
  readonly grossPnl: number;
  readonly charges: number;
  readonly avgR: number | null;
  readonly profitFactor: number | null;
  readonly expectancyInr: number | null;
}

export interface SymbolPerformanceRow {
  readonly symbol: string;
  readonly trades: number;
  readonly wins: number;
  readonly losses: number;
  readonly breakeven: number;
  readonly winRatePct: number | null;
  readonly netPnl: number;
  readonly grossPnl: number;
  readonly charges: number;
  readonly avgR: number | null;
  readonly profitFactor: number | null;
}

interface ResolvedClosedTrade {
  readonly trade: JournalTradeRecord;
  readonly entryTimeMs: number;
  readonly exitTimeMs: number;
  readonly dateKey: string;
  readonly netPnl: number;
  readonly grossPnl: number;
  readonly charges: number;
  readonly rMultiple: number | null;
  readonly holdingMs: number | null;
}

const WEEKDAY_LABELS: readonly string[] = Object.freeze([
  "Sun",
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
]);

const MONTH_SHORT_LABELS: readonly string[] = Object.freeze([
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]);

const IST_SESSION_HOUR_SLOTS: readonly {
  readonly key: string;
  readonly label: string;
  readonly startHourIst: number;
}[] = Object.freeze([
  { key: "09", label: "09:00–10:00", startHourIst: 9 },
  { key: "10", label: "10:00–11:00", startHourIst: 10 },
  { key: "11", label: "11:00–12:00", startHourIst: 11 },
  { key: "12", label: "12:00–13:00", startHourIst: 12 },
  { key: "13", label: "13:00–14:00", startHourIst: 13 },
  { key: "14", label: "14:00–15:00", startHourIst: 14 },
  { key: "15", label: "15:00–15:30", startHourIst: 15 },
]);

function isFiniteNum(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function roundTo(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function getIstComponents(ms: number): {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly weekday: number;
  readonly hour: number;
  readonly minute: number;
} {
  const shifted = new Date(ms + IST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

function resolveTradeDateKey(ms: number): string {
  return String(toIstDateKey(new Date(ms)));
}

function resolveClosedTrade(
  trade: JournalTradeRecord,
): ResolvedClosedTrade | null {
  if (trade.status !== "CLOSED") return null;
  if (!isFiniteNum(trade.entryTimeMs) || trade.entryTimeMs <= 0) return null;

  const charges = isFiniteNum(trade.charges?.totalCharges)
    ? Math.max(0, trade.charges.totalCharges)
    : 0;

  let netPnl: number | null = null;
  let grossPnl: number | null = null;

  if (isFiniteNum(trade.netPnl)) {
    netPnl = trade.netPnl;
    grossPnl = isFiniteNum(trade.grossPnl) ? trade.grossPnl : netPnl + charges;
  } else if (isFiniteNum(trade.grossPnl)) {
    grossPnl = trade.grossPnl;
    netPnl = grossPnl - charges;
  } else if (
    isFiniteNum(trade.exitPrice) &&
    isFiniteNum(trade.entryPrice) &&
    isFiniteNum(trade.qty) &&
    trade.qty > 0
  ) {
    grossPnl =
      trade.side === "LONG"
        ? (trade.exitPrice - trade.entryPrice) * trade.qty
        : (trade.entryPrice - trade.exitPrice) * trade.qty;
    netPnl = grossPnl - charges;
  }

  if (netPnl === null || grossPnl === null) return null;

  const hasValidExitTime =
    isFiniteNum(trade.exitTimeMs) && trade.exitTimeMs >= trade.entryTimeMs;
  const exitTimeMs = hasValidExitTime ? trade.exitTimeMs : trade.entryTimeMs;
  const holdingMs = hasValidExitTime ? exitTimeMs - trade.entryTimeMs : null;

  const rMultiple = isFiniteNum(trade.rMultiple)
    ? trade.rMultiple
    : computeTradeRMultiple({
        side: trade.side,
        entryPrice: trade.entryPrice,
        exitPrice: trade.exitPrice,
        stopLoss: trade.stopLoss,
        qty: trade.qty,
        netPnl,
      });

  return {
    trade,
    entryTimeMs: trade.entryTimeMs,
    exitTimeMs,
    dateKey: resolveTradeDateKey(exitTimeMs),
    netPnl: roundTo(netPnl, 2),
    grossPnl: roundTo(grossPnl, 2),
    charges: roundTo(charges, 2),
    rMultiple,
    holdingMs,
  };
}

function getChronologicalClosedTrades(
  trades: readonly JournalTradeRecord[],
): ResolvedClosedTrade[] {
  const resolved: ResolvedClosedTrade[] = [];
  for (const trade of trades) {
    const item = resolveClosedTrade(trade);
    if (item) resolved.push(item);
  }
  resolved.sort((a, b) => {
    if (a.exitTimeMs !== b.exitTimeMs) return a.exitTimeMs - b.exitTimeMs;
    if (a.entryTimeMs !== b.entryTimeMs) return a.entryTimeMs - b.entryTimeMs;
    return a.trade.id.localeCompare(b.trade.id);
  });
  return resolved;
}

function classifyOutcome(netPnl: number): "WIN" | "LOSS" | "BE" {
  if (Math.abs(netPnl) < BREAKEVEN_EPSILON) return "BE";
  return netPnl > 0 ? "WIN" : "LOSS";
}

function getDateRangeCutoffMs(
  dateRange: JournalFilterState["dateRange"],
  nowMs: number,
): number | null {
  if (dateRange === "ALL") return null;
  if (dateRange === "7D") return nowMs - 7 * DAY_MS;
  if (dateRange === "30D") return nowMs - 30 * DAY_MS;
  if (dateRange === "90D") return nowMs - 90 * DAY_MS;

  // YTD anchored to Jan 1 00:00:00 IST of current IST year
  const { year } = getIstComponents(nowMs);
  return Date.UTC(year, 0, 1, 0, 0, 0) - IST_OFFSET_MS;
}

/**
 * Applies the canonical `JournalFilterState` to any list of journal trades.
 */
export function filterJournalTrades(
  trades: readonly JournalTradeRecord[],
  filter: JournalFilterState,
  nowMs: number = Date.now(),
): JournalTradeRecord[] {
  const safeNow = isFiniteNum(nowMs) && nowMs > 0 ? nowMs : Date.now();
  const cutoffMs = getDateRangeCutoffMs(filter.dateRange, safeNow);
  const query = filter.searchQuery.trim().toLowerCase();

  return trades.filter((trade) => {
    const anchorMs =
      isFiniteNum(trade.exitTimeMs) && trade.exitTimeMs >= trade.entryTimeMs
        ? trade.exitTimeMs
        : trade.entryTimeMs;

    if (cutoffMs !== null && anchorMs < cutoffMs) return false;
    if (
      filter.instrumentType !== "ALL" &&
      trade.instrumentType !== filter.instrumentType
    ) {
      return false;
    }
    if (filter.strategyId !== "ALL" && trade.strategyId !== filter.strategyId) {
      return false;
    }
    if (filter.grade !== "ALL" && trade.grade !== filter.grade) return false;
    if (filter.status !== "ALL" && trade.status !== filter.status) return false;

    if (filter.outcome !== "ALL") {
      const closed = resolveClosedTrade(trade);
      if (!closed) return false;
      if (classifyOutcome(closed.netPnl) !== filter.outcome) return false;
    }

    if (query) {
      const setupLabel = resolveTradeSetupLabel(
        trade.strategyId,
        trade.customSetupTag,
      );
      const haystack = [
        trade.symbol,
        trade.instrumentType,
        setupLabel,
        trade.notes,
        trade.lessonLearned,
        trade.optionExpiry ?? "",
        trade.optionStrike !== undefined ? String(trade.optionStrike) : "",
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }

    return true;
  });
}

/**
 * Builds the chronological trade-by-trade equity & drawdown series over CLOSED
 * trades. Drawdown values are `<= 0` for downward area charts.
 */
export function buildEquityCurve(
  trades: readonly JournalTradeRecord[],
  startingCapital: number,
): EquityCurvePoint[] {
  const closed = getChronologicalClosedTrades(trades);
  if (closed.length === 0) return [];

  const baseCapital =
    isFiniteNum(startingCapital) && startingCapital > 0 ? startingCapital : 0;
  let cumulativePnl = 0;
  let peakEquity = baseCapital;

  const points: EquityCurvePoint[] = [];
  for (let i = 0; i < closed.length; i += 1) {
    const item = closed[i];
    if (!item) continue;
    cumulativePnl = roundTo(cumulativePnl + item.netPnl, 2);
    const equity = roundTo(baseCapital + cumulativePnl, 2);
    if (equity > peakEquity) peakEquity = equity;

    const rawDdInr = Math.min(0, equity - peakEquity);
    const drawdownInr = roundTo(rawDdInr, 2);
    const drawdownPct =
      peakEquity > 0 ? roundTo((rawDdInr / peakEquity) * 100, 2) : 0;

    points.push({
      index: i + 1,
      dateKey: item.dateKey,
      tradeId: item.trade.id,
      symbol: item.trade.symbol,
      tradeNetPnl: item.netPnl,
      cumulativePnl,
      equity,
      peakEquity: roundTo(peakEquity, 2),
      drawdownInr,
      drawdownPct,
    });
  }

  return points;
}

/**
 * Aggregates CLOSED trades by IST trading date (`YYYY-MM-DD`) via
 * `toIstDateKey()`.
 */
export function buildDailyPnlMap(
  trades: readonly JournalTradeRecord[],
): Record<string, DailyPnlBucket> {
  const closed = getChronologicalClosedTrades(trades);
  const acc = new Map<
    string,
    {
      netPnl: number;
      grossPnl: number;
      charges: number;
      trades: number;
      wins: number;
      losses: number;
      breakeven: number;
    }
  >();

  for (const item of closed) {
    const existing = acc.get(item.dateKey) ?? {
      netPnl: 0,
      grossPnl: 0,
      charges: 0,
      trades: 0,
      wins: 0,
      losses: 0,
      breakeven: 0,
    };

    existing.netPnl += item.netPnl;
    existing.grossPnl += item.grossPnl;
    existing.charges += item.charges;
    existing.trades += 1;

    const outcome = classifyOutcome(item.netPnl);
    if (outcome === "WIN") existing.wins += 1;
    else if (outcome === "LOSS") existing.losses += 1;
    else existing.breakeven += 1;

    acc.set(item.dateKey, existing);
  }

  const result: Record<string, DailyPnlBucket> = {};
  const sortedKeys = Array.from(acc.keys()).sort((a, b) => a.localeCompare(b));
  for (const dateKey of sortedKeys) {
    const row = acc.get(dateKey);
    if (!row) continue;
    result[dateKey] = {
      dateKey,
      netPnl: roundTo(row.netPnl, 2),
      grossPnl: roundTo(row.grossPnl, 2),
      charges: roundTo(row.charges, 2),
      trades: row.trades,
      wins: row.wins,
      losses: row.losses,
      breakeven: row.breakeven,
      winRatePct:
        row.trades > 0 ? roundTo((row.wins / row.trades) * 100, 2) : null,
    };
  }

  return result;
}
/** Returns daily P&L buckets sorted chronologically (`YYYY-MM-DD` ascending). */
export function buildDailyPnlSeries(
  dailyMap: Readonly<Record<string, DailyPnlBucket>>,
): DailyPnlBucket[] {
  return Object.keys(dailyMap)
    .sort((a, b) => a.localeCompare(b))
    .map((key) => dailyMap[key])
    .filter((item): item is DailyPnlBucket => item !== undefined);
}

/**
 * Rolls up IST daily P&L buckets into chronological monthly bars (`YYYY-MM`)
 * for the `Daily | Monthly` switch on `PROFILE_CHARTS`.
 */
export function buildMonthlyPnlSeries(
  dailyMap: Readonly<Record<string, DailyPnlBucket>>,
): MonthlyPnlBucket[] {
  const dailySeries = buildDailyPnlSeries(dailyMap);
  const acc = new Map<
    string,
    {
      netPnl: number;
      grossPnl: number;
      charges: number;
      trades: number;
      wins: number;
      losses: number;
      tradingDays: number;
    }
  >();

  for (const day of dailySeries) {
    const monthKey = day.dateKey.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(monthKey)) continue;

    const existing = acc.get(monthKey) ?? {
      netPnl: 0,
      grossPnl: 0,
      charges: 0,
      trades: 0,
      wins: 0,
      losses: 0,
      tradingDays: 0,
    };

    existing.netPnl += day.netPnl;
    existing.grossPnl += day.grossPnl;
    existing.charges += day.charges;
    existing.trades += day.trades;
    existing.wins += day.wins;
    existing.losses += day.losses;
    existing.tradingDays += 1;
    acc.set(monthKey, existing);
  }

  return Array.from(acc.keys())
    .sort((a, b) => a.localeCompare(b))
    .map((monthKey) => {
      const row = acc.get(monthKey);
      const yearStr = monthKey.slice(0, 4);
      const monthIdx = Number(monthKey.slice(5, 7)) - 1;
      const monthLabel = MONTH_SHORT_LABELS[monthIdx] ?? monthKey.slice(5, 7);
      return {
        monthKey,
        label: `${monthLabel} ${yearStr}`,
        netPnl: roundTo(row?.netPnl ?? 0, 2),
        grossPnl: roundTo(row?.grossPnl ?? 0, 2),
        charges: roundTo(row?.charges ?? 0, 2),
        trades: row?.trades ?? 0,
        wins: row?.wins ?? 0,
        losses: row?.losses ?? 0,
        tradingDays: row?.tradingDays ?? 0,
        winRatePct:
          row && row.trades > 0
            ? roundTo((row.wins / row.trades) * 100, 2)
            : null,
      };
    });
}

/**
 * Computes institutional KPIs over CLOSED trades with strict finite guards
 * (zero `NaN` / `Infinity` leaks; `null` for mathematically undefined ratios).
 */
export function computeJournalKpis(
  trades: readonly JournalTradeRecord[],
  startingCapital: number,
): JournalKpiSummary {
  const closed = getChronologicalClosedTrades(trades);
  const tradeCount = closed.length;

  if (tradeCount === 0) {
    return {
      netPnl: 0,
      grossPnl: 0,
      totalCharges: 0,
      tradeCount: 0,
      winCount: 0,
      lossCount: 0,
      breakevenCount: 0,
      winRatePct: null,
      profitFactor: null,
      expectancyInr: null,
      avgWinInr: null,
      avgLossInr: null,
      avgR: null,
      avgMae: null,
      avgMfe: null,
      largestWin: null,
      largestLoss: null,
      maxDrawdownInr: 0,
      maxDrawdownPct: null,
      currentStreak: 0,
      bestWinStreak: 0,
      worstLossStreak: 0,
      sharpe252: null,
      sortino252: null,
      calmar: null,
      avgHoldingMs: null,
      profitRetentionPct: null,
    };
  }

  let netPnlSum = 0;
  let grossPnlSum = 0;
  let chargesSum = 0;
  let winCount = 0;
  let lossCount = 0;
  let breakevenCount = 0;
  let grossWinSum = 0;
  let grossLossAbs = 0;
  let largestWin: number | null = null;
  let largestLoss: number | null = null;

  let rSum = 0;
  let rCount = 0;
  let maeSum = 0;
  let maeCount = 0;
  let mfeSum = 0;
  let mfeCount = 0;
  let holdSum = 0;
  let holdCount = 0;

  let currentStreak = 0;
  let bestWinStreak = 0;
  let worstLossStreak = 0;

  for (const item of closed) {
    netPnlSum += item.netPnl;
    grossPnlSum += item.grossPnl;
    chargesSum += item.charges;

    const outcome = classifyOutcome(item.netPnl);
    if (outcome === "WIN") {
      winCount += 1;
      grossWinSum += item.netPnl;
      if (largestWin === null || item.netPnl > largestWin) {
        largestWin = item.netPnl;
      }
      currentStreak = currentStreak > 0 ? currentStreak + 1 : 1;
      if (currentStreak > bestWinStreak) bestWinStreak = currentStreak;
    } else if (outcome === "LOSS") {
      lossCount += 1;
      grossLossAbs += Math.abs(item.netPnl);
      if (largestLoss === null || item.netPnl < largestLoss) {
        largestLoss = item.netPnl;
      }
      currentStreak = currentStreak < 0 ? currentStreak - 1 : -1;
      if (Math.abs(currentStreak) > worstLossStreak) {
        worstLossStreak = Math.abs(currentStreak);
      }
    } else {
      breakevenCount += 1;
      currentStreak = 0;
    }

    if (item.rMultiple !== null && Number.isFinite(item.rMultiple)) {
      rSum += item.rMultiple;
      rCount += 1;
    }
    if (isFiniteNum(item.trade.mae)) {
      maeSum += item.trade.mae;
      maeCount += 1;
    }
    if (isFiniteNum(item.trade.mfe)) {
      mfeSum += item.trade.mfe;
      mfeCount += 1;
    }
    if (item.holdingMs !== null && Number.isFinite(item.holdingMs)) {
      holdSum += item.holdingMs;
      holdCount += 1;
    }
  }

  const netPnl = roundTo(netPnlSum, 2);
  const grossPnl = roundTo(grossPnlSum, 2);
  const totalCharges = roundTo(chargesSum, 2);

  const equityCurve = buildEquityCurve(trades, startingCapital);
  let minDrawdownInr = 0;
  let minDrawdownPct = 0;
  for (const pt of equityCurve) {
    if (pt.drawdownInr < minDrawdownInr) minDrawdownInr = pt.drawdownInr;
    if (pt.drawdownPct < minDrawdownPct) minDrawdownPct = pt.drawdownPct;
  }

  const hasValidCapital =
    isFiniteNum(startingCapital) && startingCapital > 0;
  const maxDrawdownInr = roundTo(Math.abs(minDrawdownInr), 2);
  const maxDrawdownPct = hasValidCapital
    ? roundTo(Math.abs(minDrawdownPct), 2)
    : null;

  // Risk-adjusted annualized metrics computed over IST daily returns
  let sharpe252: number | null = null;
  let sortino252: number | null = null;
  let calmar: number | null = null;

  if (hasValidCapital) {
    const dailySeries = buildDailyPnlSeries(buildDailyPnlMap(trades));
    const dailyReturns: number[] = [];
    let runningEquity = startingCapital;

    for (const day of dailySeries) {
      if (runningEquity > 0) {
        dailyReturns.push(day.netPnl / runningEquity);
      }
      runningEquity += day.netPnl;
    }

    if (dailyReturns.length >= 2) {
      const n = dailyReturns.length;
      const mean = dailyReturns.reduce((acc, r) => acc + r, 0) / n;
      const variance =
        dailyReturns.reduce((acc, r) => acc + (r - mean) ** 2, 0) / (n - 1);
      const stdDev = Math.sqrt(Math.max(0, variance));

      if (stdDev > 1e-12) {
        const rawSharpe = (mean / stdDev) * Math.sqrt(TRADING_DAYS_PER_YEAR);
        if (Number.isFinite(rawSharpe)) sharpe252 = roundTo(rawSharpe, 2);
      }

      const downsideSqSum = dailyReturns.reduce((acc, r) => {
        const neg = Math.min(0, r);
        return acc + neg * neg;
      }, 0);
      const downsideDev = Math.sqrt(downsideSqSum / n);
      if (downsideDev > 1e-12) {
        const rawSortino =
          (mean / downsideDev) * Math.sqrt(TRADING_DAYS_PER_YEAR);
        if (Number.isFinite(rawSortino)) sortino252 = roundTo(rawSortino, 2);
      }

      if (maxDrawdownPct !== null && maxDrawdownPct > 1e-6) {
        const totalReturnPct = (netPnl / startingCapital) * 100;
        const firstKey = dailySeries[0]?.dateKey;
        const lastKey = dailySeries[dailySeries.length - 1]?.dateKey;
        let elapsedDays = n;
        if (firstKey && lastKey) {
          const firstMs = Date.parse(`${firstKey}T00:00:00Z`);
          const lastMs = Date.parse(`${lastKey}T00:00:00Z`);
          if (Number.isFinite(firstMs) && Number.isFinite(lastMs)) {
            elapsedDays = Math.max(
              n,
              Math.round((lastMs - firstMs) / 86_400_000) + 1,
            );
          }
        }
        const annualizedReturnPct =
          elapsedDays >= 30
            ? (totalReturnPct / elapsedDays) * 365
            : (totalReturnPct / Math.max(n, 1)) * TRADING_DAYS_PER_YEAR;
        const rawCalmar = annualizedReturnPct / maxDrawdownPct;
        if (Number.isFinite(rawCalmar)) calmar = roundTo(rawCalmar, 2);
      }
    }
  }

  return {
    netPnl,
    grossPnl,
    totalCharges,
    tradeCount,
    winCount,
    lossCount,
    breakevenCount,
    winRatePct: roundTo((winCount / tradeCount) * 100, 2),
    profitFactor:
      grossLossAbs > BREAKEVEN_EPSILON
        ? roundTo(grossWinSum / grossLossAbs, 2)
        : null,
    expectancyInr: roundTo(netPnl / tradeCount, 2),
    avgWinInr: winCount > 0 ? roundTo(grossWinSum / winCount, 2) : null,
    avgLossInr: lossCount > 0 ? roundTo(-grossLossAbs / lossCount, 2) : null,
    avgR: rCount > 0 ? roundTo(rSum / rCount, 2) : null,
    avgMae: maeCount > 0 ? roundTo(maeSum / maeCount, 2) : null,
    avgMfe: mfeCount > 0 ? roundTo(mfeSum / mfeCount, 2) : null,
    largestWin: largestWin !== null ? roundTo(largestWin, 2) : null,
    largestLoss: largestLoss !== null ? roundTo(largestLoss, 2) : null,
    maxDrawdownInr,
    maxDrawdownPct,
    currentStreak,
    bestWinStreak,
    worstLossStreak,
    sharpe252,
    sortino252,
    calmar,
    avgHoldingMs: holdCount > 0 ? Math.round(holdSum / holdCount) : null,
    profitRetentionPct:
      grossPnl > BREAKEVEN_EPSILON
        ? roundTo((netPnl / grossPnl) * 100, 2)
        : null,
  };
}

/**
 * Buckets CLOSED trades with finite R-multiples into 7 institutional R bins:
 * `<-2R`, `-2..-1R`, `-1..0R`, `0..1R`, `1..2R`, `2..3R`, `>3R`.
 */
export function buildRMultipleHistogram(
  trades: readonly JournalTradeRecord[],
): RMultipleBucket[] {
  const closed = getChronologicalClosedTrades(trades);
  const specs: readonly {
    readonly label: string;
    readonly minR: number | null;
    readonly maxR: number | null;
    readonly isPositive: boolean;
    readonly matches: (r: number) => boolean;
  }[] = [
    {
      label: "<-2R",
      minR: null,
      maxR: -2,
      isPositive: false,
      matches: (r) => r < -2,
    },
    {
      label: "-2..-1R",
      minR: -2,
      maxR: -1,
      isPositive: false,
      matches: (r) => r >= -2 && r < -1,
    },
    {
      label: "-1..0R",
      minR: -1,
      maxR: 0,
      isPositive: false,
      matches: (r) => r >= -1 && r < 0,
    },
    {
      label: "0..1R",
      minR: 0,
      maxR: 1,
      isPositive: true,
      matches: (r) => r >= 0 && r < 1,
    },
    {
      label: "1..2R",
      minR: 1,
      maxR: 2,
      isPositive: true,
      matches: (r) => r >= 1 && r < 2,
    },
    {
      label: "2..3R",
      minR: 2,
      maxR: 3,
      isPositive: true,
      matches: (r) => r >= 2 && r < 3,
    },
    {
      label: ">3R",
      minR: 3,
      maxR: null,
      isPositive: true,
      matches: (r) => r >= 3,
    },
  ];

  const counts = new Array<number>(specs.length).fill(0);
  const pnls = new Array<number>(specs.length).fill(0);

  for (const item of closed) {
    if (item.rMultiple === null || !Number.isFinite(item.rMultiple)) continue;
    const idx = specs.findIndex((spec) => spec.matches(item.rMultiple!));
    if (idx < 0) continue;
    counts[idx] = (counts[idx] ?? 0) + 1;
    pnls[idx] = (pnls[idx] ?? 0) + item.netPnl;
  }

  return specs.map((spec, idx) => ({
    label: spec.label,
    minR: spec.minR,
    maxR: spec.maxR,
    count: counts[idx] ?? 0,
    netPnl: roundTo(pnls[idx] ?? 0, 2),
    isPositive: spec.isPositive,
  }));
}

/**
 * Computes rolling and cumulative win rate over chronological CLOSED trades.
 */
export function buildRollingWinRate(
  trades: readonly JournalTradeRecord[],
  windowSize: number = 10,
): RollingWinRatePoint[] {
  const closed = getChronologicalClosedTrades(trades);
  if (closed.length === 0) return [];

  const safeWindow =
    Number.isInteger(windowSize) && windowSize >= 1 ? windowSize : 10;
  const winFlags: number[] = [];
  let cumulativeWins = 0;
  let windowWins = 0;

  const points: RollingWinRatePoint[] = [];
  for (let i = 0; i < closed.length; i += 1) {
    const item = closed[i];
    if (!item) continue;
    const isWin = classifyOutcome(item.netPnl) === "WIN" ? 1 : 0;
    winFlags.push(isWin);
    cumulativeWins += isWin;
    windowWins += isWin;

    if (i >= safeWindow) {
      windowWins -= winFlags[i - safeWindow] ?? 0;
    }

    const denom = Math.min(i + 1, safeWindow);
    points.push({
      index: i + 1,
      dateKey: item.dateKey,
      tradeId: item.trade.id,
      rollingWinRatePct: roundTo((windowWins / denom) * 100, 2),
      cumulativeWinRatePct: roundTo((cumulativeWins / (i + 1)) * 100, 2),
    });
  }

  return points;
}

/**
 * Breaks down CLOSED trade performance by IST weekday (Mon–Fri always shown;
 * Sat/Sun appended if special-session trades exist).
 */
export function buildWeekdayBreakdown(
  trades: readonly JournalTradeRecord[],
): WeekdayPerformanceRow[] {
  const closed = getChronologicalClosedTrades(trades);
  const buckets = new Map<
    number,
    { trades: number; wins: number; losses: number; netPnl: number }
  >();

  for (const dayIdx of [1, 2, 3, 4, 5]) {
    buckets.set(dayIdx, { trades: 0, wins: 0, losses: 0, netPnl: 0 });
  }

  for (const item of closed) {
    const { weekday } = getIstComponents(item.entryTimeMs);
    const row = buckets.get(weekday) ?? {
      trades: 0,
      wins: 0,
      losses: 0,
      netPnl: 0,
    };
    row.trades += 1;
    row.netPnl += item.netPnl;
    const outcome = classifyOutcome(item.netPnl);
    if (outcome === "WIN") row.wins += 1;
    else if (outcome === "LOSS") row.losses += 1;
    buckets.set(weekday, row);
  }

  const orderedDays = [1, 2, 3, 4, 5];
  if ((buckets.get(6)?.trades ?? 0) > 0) orderedDays.push(6);
  if ((buckets.get(0)?.trades ?? 0) > 0) orderedDays.push(0);

  return orderedDays.map((weekdayIndex) => {
    const row = buckets.get(weekdayIndex) ?? {
      trades: 0,
      wins: 0,
      losses: 0,
      netPnl: 0,
    };
    return {
      weekdayIndex,
      label: WEEKDAY_LABELS[weekdayIndex] ?? "Day",
      trades: row.trades,
      wins: row.wins,
      losses: row.losses,
      winRatePct:
        row.trades > 0 ? roundTo((row.wins / row.trades) * 100, 2) : null,
      netPnl: roundTo(row.netPnl, 2),
      avgPnl: row.trades > 0 ? roundTo(row.netPnl / row.trades, 2) : null,
    };
  });
}

/**
 * Breaks down CLOSED trade performance across NSE IST session hour slots
 * (`09:00–15:30 IST`), based on trade entry timestamp.
 */
export function buildHourHeatmap(
  trades: readonly JournalTradeRecord[],
): HourHeatmapSlot[] {
  const closed = getChronologicalClosedTrades(trades);
  const acc = new Map<
    string,
    { trades: number; wins: number; losses: number; netPnl: number }
  >();

  for (const slot of IST_SESSION_HOUR_SLOTS) {
    acc.set(slot.key, { trades: 0, wins: 0, losses: 0, netPnl: 0 });
  }

  for (const item of closed) {
    const { hour, minute } = getIstComponents(item.entryTimeMs);
    if (hour < 9 || hour > 15 || (hour === 15 && minute > 30)) {
      continue;
    }
    const key = String(hour).padStart(2, "0");
    const row = acc.get(key);
    if (!row) continue;

    row.trades += 1;
    row.netPnl += item.netPnl;
    const outcome = classifyOutcome(item.netPnl);
    if (outcome === "WIN") row.wins += 1;
    else if (outcome === "LOSS") row.losses += 1;
  }

  return IST_SESSION_HOUR_SLOTS.map((slot) => {
    const row = acc.get(slot.key) ?? {
      trades: 0,
      wins: 0,
      losses: 0,
      netPnl: 0,
    };
    return {
      slotKey: slot.key,
      label: slot.label,
      startHourIst: slot.startHourIst,
      trades: row.trades,
      wins: row.wins,
      losses: row.losses,
      winRatePct:
        row.trades > 0 ? roundTo((row.wins / row.trades) * 100, 2) : null,
      netPnl: roundTo(row.netPnl, 2),
      avgPnl: row.trades > 0 ? roundTo(row.netPnl / row.trades, 2) : null,
    };
  });
}

/**
 * Computes per-strategy performance joined against the 68-strategy
 * `ALL_SIGNAL_DESCRIPTORS` catalog (plus custom/untagged setups).
 */
export function buildStrategyPerformance(
  trades: readonly JournalTradeRecord[],
): StrategyPerformanceRow[] {
  const closed = getChronologicalClosedTrades(trades);
  const groups = new Map<
    string,
    {
      strategyId: string;
      name: string;
      category: "INTRADAY" | "SWING" | "CUSTOM";
      group: string;
      trades: number;
      wins: number;
      losses: number;
      breakeven: number;
      netPnl: number;
      grossPnl: number;
      charges: number;
      winSum: number;
      lossAbs: number;
      rSum: number;
      rCount: number;
    }
  >();

  for (const item of closed) {
    const meta = getJournalStrategyMeta(item.trade.strategyId);
    const trimmedStrategyId = item.trade.strategyId?.trim();
    const key = meta
      ? meta.id
      : item.trade.customSetupTag?.trim()
        ? `custom:${item.trade.customSetupTag.trim().toUpperCase()}`
        : trimmedStrategyId
          ? `unknown:${trimmedStrategyId}`
          : "UNTAGGED";

    const existing = groups.get(key) ?? {
      strategyId: meta ? meta.id : key,
      name: meta
        ? meta.name
        : resolveTradeSetupLabel(
            item.trade.strategyId,
            item.trade.customSetupTag,
          ),
      category: meta ? meta.category : "CUSTOM",
      group: meta ? meta.group : "CUSTOM",
      trades: 0,
      wins: 0,
      losses: 0,
      breakeven: 0,
      netPnl: 0,
      grossPnl: 0,
      charges: 0,
      winSum: 0,
      lossAbs: 0,
      rSum: 0,
      rCount: 0,
    };

    existing.trades += 1;
    existing.netPnl += item.netPnl;
    existing.grossPnl += item.grossPnl;
    existing.charges += item.charges;

    const outcome = classifyOutcome(item.netPnl);
    if (outcome === "WIN") {
      existing.wins += 1;
      existing.winSum += item.netPnl;
    } else if (outcome === "LOSS") {
      existing.losses += 1;
      existing.lossAbs += Math.abs(item.netPnl);
    } else {
      existing.breakeven += 1;
    }

    if (item.rMultiple !== null && Number.isFinite(item.rMultiple)) {
      existing.rSum += item.rMultiple;
      existing.rCount += 1;
    }

    groups.set(key, existing);
  }

  return Array.from(groups.values())
    .map((row) => ({
      strategyId: row.strategyId,
      name: row.name,
      category: row.category,
      group: row.group,
      trades: row.trades,
      wins: row.wins,
      losses: row.losses,
      breakeven: row.breakeven,
      winRatePct:
        row.trades > 0 ? roundTo((row.wins / row.trades) * 100, 2) : null,
      netPnl: roundTo(row.netPnl, 2),
      grossPnl: roundTo(row.grossPnl, 2),
      charges: roundTo(row.charges, 2),
      avgR: row.rCount > 0 ? roundTo(row.rSum / row.rCount, 2) : null,
      profitFactor:
        row.lossAbs > BREAKEVEN_EPSILON
          ? roundTo(row.winSum / row.lossAbs, 2)
          : null,
      expectancyInr:
        row.trades > 0 ? roundTo(row.netPnl / row.trades, 2) : null,
    }))
    .sort((a, b) => {
      if (b.netPnl !== a.netPnl) return b.netPnl - a.netPnl;
      return b.trades - a.trades;
    });
}

/**
 * Computes per-symbol P&L and win-rate summary sorted by Net P&L descending.
 */
export function buildSymbolBreakdown(
  trades: readonly JournalTradeRecord[],
): SymbolPerformanceRow[] {
  const closed = getChronologicalClosedTrades(trades);
  const map = new Map<
    string,
    {
      trades: number;
      wins: number;
      losses: number;
      breakeven: number;
      netPnl: number;
      grossPnl: number;
      charges: number;
      winSum: number;
      lossAbs: number;
      rSum: number;
      rCount: number;
    }
  >();

  for (const item of closed) {
    const symbol = item.trade.symbol;
    const row = map.get(symbol) ?? {
      trades: 0,
      wins: 0,
      losses: 0,
      breakeven: 0,
      netPnl: 0,
      grossPnl: 0,
      charges: 0,
      winSum: 0,
      lossAbs: 0,
      rSum: 0,
      rCount: 0,
    };

    row.trades += 1;
    row.netPnl += item.netPnl;
    row.grossPnl += item.grossPnl;
    row.charges += item.charges;

    const outcome = classifyOutcome(item.netPnl);
    if (outcome === "WIN") {
      row.wins += 1;
      row.winSum += item.netPnl;
    } else if (outcome === "LOSS") {
      row.losses += 1;
      row.lossAbs += Math.abs(item.netPnl);
    } else {
      row.breakeven += 1;
    }

    if (item.rMultiple !== null && Number.isFinite(item.rMultiple)) {
      row.rSum += item.rMultiple;
      row.rCount += 1;
    }

    map.set(symbol, row);
  }

  return Array.from(map.entries())
    .map(([symbol, row]) => ({
      symbol,
      trades: row.trades,
      wins: row.wins,
      losses: row.losses,
      breakeven: row.breakeven,
      winRatePct:
        row.trades > 0 ? roundTo((row.wins / row.trades) * 100, 2) : null,
      netPnl: roundTo(row.netPnl, 2),
      grossPnl: roundTo(row.grossPnl, 2),
      charges: roundTo(row.charges, 2),
      avgR: row.rCount > 0 ? roundTo(row.rSum / row.rCount, 2) : null,
      profitFactor:
        row.lossAbs > BREAKEVEN_EPSILON
          ? roundTo(row.winSum / row.lossAbs, 2)
          : null,
    }))
    .sort((a, b) => {
      if (b.netPnl !== a.netPnl) return b.netPnl - a.netPnl;
      return b.trades - a.trades;
    });
}
