// src/PROFILE_PAGE/PNL_CALENDAR.tsx
/**
 * ============================================================================
 * FILE: src/PROFILE_PAGE/PNL_CALENDAR.tsx — STEP 05 (FILE 07/13)
 * IST MONTHLY P&L CALENDAR GRID, DAY DRILL-DOWN & DAILY REVIEW NOTE EDITOR
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the interactive Mon–Sun IST Monthly P&L Calendar and selected-day
 *   drill-down panel with zero fake data and full keyboard/touch accessibility:
 *     - Anchors every date cell strictly to IST (`toIstDateKey`) and marks
 *       non-trading weekends/NSE holidays subtly via `isTradingDay()`.
 *     - Scales green/red cell intensity (`level 1..4`) proportionally to the
 *       month's peak absolute daily Net P&L, showing compact P&L, trade count,
 *       and a tiny dot indicator on days that have a saved `DailyJournalNote`.
 *     - Selecting any day opens the drill-down drawer/panel displaying:
 *         1) Day KPIs & discipline telemetry (`buildDayDisciplineSummary`).
 *         2) Quick "Log Trade on This Date" CTA + clickable trade list.
 *         3) Editable Daily Review Note form (`preMarketBias`, `moodRating`,
 *            `marketSummary`, `endOfDayLesson`) persisted via `getDailyNote` /
 *            `upsertDailyNote` in IndexedDB.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `AddCircleIcon`, `AlertTriangleIcon`, `Button`, `CheckMarkIcon`,
 *              `ChevronLeftIcon`, `ChevronRightIcon`, `CloseIcon`, `fmtInr`,
 *              `fmtR`, `formatISTClock`, `isTradingDay`, `StockLogoBadge`,
 *              `toIstDateKey` from `../SHARED_LIB`; `buildDayDisciplineSummary`
 *              from `./DISCIPLINE_ENGINE`; `DailyPnlBucket` from
 *              `./JOURNAL_ANALYTICS`; `getDailyNote`, `upsertDailyNote` from
 *              `./JOURNAL_DB`; domain types & helpers from `./JOURNAL_TYPES`.
 *   - Exports: `PnlCalendarProps`, `PNL_CALENDAR`.
 *   - State:   Local `viewYear`, `viewMonth` (0–11), `selectedDateKey`,
 *              `noteDraft`, `isLoadingNote`, `isSavingNote`, and `saveFeedback`.
 *
 * Connected Modules:
 *   - Upstream:   `src/SHARED_LIB`, `JOURNAL_TYPES.ts` (01/13),
 *                 `JOURNAL_DB.ts` (03/13), `JOURNAL_ANALYTICS.ts` (04/13),
 *                 `DISCIPLINE_ENGINE.ts` (05/13).
 *   - Downstream: `PROFILE_PAGE.tsx` (11/13) and `index.ts` (13/13).
 * ============================================================================
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AddCircleIcon,
  AlertTriangleIcon,
  Button,
  CheckMarkIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  fmtInr,
  fmtR,
  formatISTClock,
  isTradingDay,
  StockLogoBadge,
  toIstDateKey,
} from "../SHARED_LIB";
import { buildDayDisciplineSummary } from "./DISCIPLINE_ENGINE";
import type { DailyPnlBucket } from "./JOURNAL_ANALYTICS";
import { getDailyNote, upsertDailyNote } from "./JOURNAL_DB";
import {
  DAILY_BIAS_OPTIONS,
  resolveTradeSetupLabel,
  type DailyBias,
  type DailyJournalNote,
  type JournalTradeRecord,
  type MoodRating,
  type TraderProfileSettings,
} from "./JOURNAL_TYPES";

export interface PnlCalendarProps {
  readonly trades: readonly JournalTradeRecord[];
  readonly dailyMap: Readonly<Record<string, DailyPnlBucket>>;
  readonly dailyNotesByDate: Readonly<Record<string, DailyJournalNote>>;
  readonly settings: TraderProfileSettings;
  readonly onAddTradeForDate?: (dateKey: string) => void;
  readonly onEditTrade?: (trade: JournalTradeRecord) => void;
  readonly onDailyNoteSaved?: (note: DailyJournalNote) => void;
  readonly className?: string;
}

interface CalendarCell {
  readonly dateKey: string;
  readonly dayNumber: number;
  readonly inCurrentMonth: boolean;
  readonly tradingDay: boolean;
  readonly isToday: boolean;
  readonly bucket: DailyPnlBucket | null;
  readonly hasSavedNote: boolean;
  readonly intensityLevel: 0 | 1 | 2 | 3 | 4;
}

interface NoteDraftState {
  readonly preMarketBias: DailyBias;
  readonly moodRating: MoodRating;
  readonly marketSummary: string;
  readonly endOfDayLesson: string;
}

const WEEKDAY_HEADERS: readonly string[] = Object.freeze([
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
  "Sun",
]);

const MONTH_FULL_NAMES: readonly string[] = Object.freeze([
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]);

const MOOD_RATINGS: readonly MoodRating[] = Object.freeze([1, 2, 3, 4, 5]);

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function makeDateKey(year: number, monthZeroIdx: number, day: number): string {
  return `${year}-${pad2(monthZeroIdx + 1)}-${pad2(day)}`;
}

function parseYearMonthFromKey(dateKey: string): {
  readonly year: number;
  readonly month: number;
} {
  const parts = dateKey.split("-");
  const y = Number(parts[0]);
  const m = Number(parts[1]) - 1;
  if (Number.isInteger(y) && Number.isInteger(m) && m >= 0 && m <= 11) {
    return { year: y, month: m };
  }
  const istToday = String(toIstDateKey(new Date())).split("-");
  return {
    year: Number(istToday[0]) || 2026,
    month: Math.max(0, (Number(istToday[1]) || 1) - 1),
  };
}

function formatCompactCellInr(value: number): string {
  if (!Number.isFinite(value)) return "₹0";
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs >= 10_000_000) return `${sign}₹${(abs / 10_000_000).toFixed(1)}Cr`;
  if (abs >= 100_000) return `${sign}₹${(abs / 100_000).toFixed(1)}L`;
  if (abs >= 1_000) return `${sign}₹${(abs / 1_000).toFixed(1)}k`;
  return `${sign}₹${Math.round(abs)}`;
}

function computeIntensityLevel(
  netPnl: number,
  maxAbsPnl: number,
): 0 | 1 | 2 | 3 | 4 {
  if (!Number.isFinite(netPnl) || Math.abs(netPnl) < 1e-6 || maxAbsPnl <= 0) {
    return 0;
  }
  const ratio = Math.abs(netPnl) / maxAbsPnl;
  if (ratio >= 0.75) return 4;
  if (ratio >= 0.45) return 3;
  if (ratio >= 0.2) return 2;
  return 1;
}

function hasNonEmptyNoteContent(note: DailyJournalNote | undefined): boolean {
  if (!note) return false;
  return (
    note.marketSummary.trim().length > 0 ||
    note.endOfDayLesson.trim().length > 0 ||
    note.preMarketBias !== "NEUTRAL" ||
    note.moodRating !== 3
  );
}

function createEmptyNoteDraft(): NoteDraftState {
  return {
    preMarketBias: "NEUTRAL",
    moodRating: 3,
    marketSummary: "",
    endOfDayLesson: "",
  };
}

function noteToDraft(note: DailyJournalNote | null | undefined): NoteDraftState {
  if (!note) return createEmptyNoteDraft();
  return {
    preMarketBias: note.preMarketBias,
    moodRating: note.moodRating,
    marketSummary: note.marketSummary,
    endOfDayLesson: note.endOfDayLesson,
  };
}
/**
 * Interactive IST Monthly P&L Calendar with color-scaled net P&L tiles,
 * saved-note indicators, day drill-down trades, discipline badges, and
 * IndexedDB-backed Daily Review Note editor.
 */
export const PNL_CALENDAR = memo(function PNL_CALENDAR({
  trades,
  dailyMap,
  dailyNotesByDate,
  settings,
  onAddTradeForDate,
  onEditTrade,
  onDailyNoteSaved,
  className = "",
}: PnlCalendarProps) {
  const todayKey = useMemo(() => String(toIstDateKey(new Date())), []);
  const initialYm = useMemo(() => parseYearMonthFromKey(todayKey), [todayKey]);

  const [viewYm, setViewYm] = useState<{
    readonly year: number;
    readonly month: number;
  }>(initialYm);
  const viewYear = viewYm.year;
  const viewMonth = viewYm.month;
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(
    todayKey,
  );
  const [noteDraft, setNoteDraft] = useState<NoteDraftState>(() =>
    noteToDraft(dailyNotesByDate[todayKey]),
  );
  const [isLoadingNote, setIsLoadingNote] = useState<boolean>(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const dailyNotesRef = useRef(dailyNotesByDate);
  dailyNotesRef.current = dailyNotesByDate;

  // Sync draft only when user switches IST date (never wipe feedback or drafts on save)
  useEffect(() => {
    if (!selectedDateKey) return;
    let cancelled = false;
    setSaveFeedback(null);

    const cached = dailyNotesRef.current[selectedDateKey];
    setNoteDraft(noteToDraft(cached));

    setIsLoadingNote(true);
    void getDailyNote(selectedDateKey)
      .then((fresh) => {
        if (cancelled) return;
        if (fresh) {
          setNoteDraft(noteToDraft(fresh));
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingNote(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedDateKey]);

  const monthPrefix = useMemo(
    () => `${viewYear}-${pad2(viewMonth + 1)}-`,
    [viewYear, viewMonth],
  );

  const monthSummary = useMemo(() => {
    let netPnl = 0;
    let tradeCount = 0;
    let winDays = 0;
    let lossDays = 0;
    let maxAbsPnl = 0;

    for (const [dateKey, bucket] of Object.entries(dailyMap)) {
      if (!dateKey.startsWith(monthPrefix)) continue;
      netPnl += bucket.netPnl;
      tradeCount += bucket.trades;
      if (bucket.netPnl > 0) winDays += 1;
      else if (bucket.netPnl < 0) lossDays += 1;
      const abs = Math.abs(bucket.netPnl);
      if (abs > maxAbsPnl) maxAbsPnl = abs;
    }

    return {
      netPnl: Math.round(netPnl * 100) / 100,
      tradeCount,
      winDays,
      lossDays,
      maxAbsPnl,
    };
  }, [dailyMap, monthPrefix]);

  const calendarCells = useMemo<readonly CalendarCell[]>(() => {
    const firstOfMonth = new Date(Date.UTC(viewYear, viewMonth, 1));
    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
    // Monday-first offset: Sun(0)->6, Mon(1)->0, ..., Sat(6)->5
    const leadingBlanks = (firstOfMonth.getUTCDay() + 6) % 7;
    const totalSlots = Math.ceil((leadingBlanks + daysInMonth) / 7) * 7;

    const cells: CalendarCell[] = [];
    for (let slot = 0; slot < totalSlots; slot += 1) {
      const dayOffset = slot - leadingBlanks + 1;
      const cellDateUtc = new Date(Date.UTC(viewYear, viewMonth, dayOffset));
      const y = cellDateUtc.getUTCFullYear();
      const m = cellDateUtc.getUTCMonth();
      const d = cellDateUtc.getUTCDate();
      const dateKey = makeDateKey(y, m, d);
      const inCurrentMonth = y === viewYear && m === viewMonth;
      const bucket = dailyMap[dateKey] ?? null;
      const tradingDay = isTradingDay(dateKey);
      const hasSavedNote = hasNonEmptyNoteContent(dailyNotesByDate[dateKey]);
      const intensityLevel =
        inCurrentMonth && bucket
          ? computeIntensityLevel(bucket.netPnl, monthSummary.maxAbsPnl)
          : 0;

      cells.push({
        dateKey,
        dayNumber: d,
        inCurrentMonth,
        tradingDay,
        isToday: dateKey === todayKey,
        bucket,
        hasSavedNote,
        intensityLevel,
      });
    }

    return cells;
  }, [
    viewYear,
    viewMonth,
    dailyMap,
    dailyNotesByDate,
    monthSummary.maxAbsPnl,
    todayKey,
  ]);

  const selectedDayTrades = useMemo(() => {
    if (!selectedDateKey) return [];
    return trades
      .filter((t) => {
        const anchorMs =
          typeof t.exitTimeMs === "number" &&
          Number.isFinite(t.exitTimeMs) &&
          t.exitTimeMs >= t.entryTimeMs
            ? t.exitTimeMs
            : t.entryTimeMs;
        return String(toIstDateKey(new Date(anchorMs))) === selectedDateKey;
      })
      .sort((a, b) => a.entryTimeMs - b.entryTimeMs);
  }, [selectedDateKey, trades]);

  const selectedDayDiscipline = useMemo(() => {
    if (!selectedDateKey) return null;
    return buildDayDisciplineSummary(
      selectedDateKey,
      trades,
      dailyMap,
      settings,
    );
  }, [selectedDateKey, trades, dailyMap, settings]);

  const goPrevMonth = useCallback(() => {
    setViewYm((prev) =>
      prev.month === 0
        ? { year: prev.year - 1, month: 11 }
        : { year: prev.year, month: prev.month - 1 },
    );
  }, []);

  const goNextMonth = useCallback(() => {
    setViewYm((prev) =>
      prev.month === 11
        ? { year: prev.year + 1, month: 0 }
        : { year: prev.year, month: prev.month + 1 },
    );
  }, []);

  const goToday = useCallback(() => {
    setViewYm(parseYearMonthFromKey(todayKey));
    setSelectedDateKey(todayKey);
  }, [todayKey]);

  const handleSaveNote = useCallback(async () => {
    if (!selectedDateKey) return;
    setSaveFeedback(null);
    try {
      const saved = await upsertDailyNote({
        dateKey: selectedDateKey,
        preMarketBias: noteDraft.preMarketBias,
        moodRating: noteDraft.moodRating,
        marketSummary: noteDraft.marketSummary.trim(),
        endOfDayLesson: noteDraft.endOfDayLesson.trim(),
        updatedAtMs: Date.now(),
      });
      onDailyNoteSaved?.(saved);
      setSaveFeedback("Note saved locally");
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : "Failed to save note locally.";
      setSaveFeedback(`Error: ${msg}`);
    }
  }, [selectedDateKey, noteDraft, onDailyNoteSaved]);

  const selectedBucket = selectedDateKey ? dailyMap[selectedDateKey] : undefined;

  return (
    <section
      aria-label="Monthly P&L calendar"
      className={`sp-profile-calendar-layout ${className}`.trim()}
    >
      {/* Left / Main Calendar Card */}
      <div className="sp-profile-card sp-profile-calendar-card">
        <header className="sp-profile-calendar-toolbar">
          <div className="sp-profile-calendar-nav">
            <Button
              size="SM"
              intent="secondary"
              iconOnly={true}
              aria-label="Previous month"
              onClick={goPrevMonth}
              leadingIcon={<ChevronLeftIcon size={15} />}
            />
            <h3 className="sp-profile-calendar-title">
              {MONTH_FULL_NAMES[viewMonth]} {viewYear}
            </h3>
            <Button
              size="SM"
              intent="secondary"
              iconOnly={true}
              aria-label="Next month"
              onClick={goNextMonth}
              leadingIcon={<ChevronRightIcon size={15} />}
            />
            <Button size="XS" intent="tertiary" onClick={goToday}>
              Today
            </Button>
          </div>

          <div className="sp-profile-calendar-month-meta">
            <span className="sp-profile-meta-pill">
              Month Net:{" "}
              <strong
                className={`sp-profile-num ${
                  monthSummary.netPnl > 0
                    ? "sp-profile-pos"
                    : monthSummary.netPnl < 0
                      ? "sp-profile-neg"
                      : ""
                }`}
              >
                {fmtInr(monthSummary.netPnl)}
              </strong>
            </span>
            <span className="sp-profile-meta-pill sp-profile-num">
              {monthSummary.tradeCount} trades · {monthSummary.winDays}G /{" "}
              {monthSummary.lossDays}R
            </span>
          </div>
        </header>

        <div className="sp-profile-cal-grid-wrap" role="grid" aria-label="Monthly trading calendar">
          <div className="sp-profile-cal-weekdays" role="row">
            {WEEKDAY_HEADERS.map((day) => (
              <div key={day} className="sp-profile-cal-weekday" role="columnheader">
                {day}
              </div>
            ))}
          </div>

          {Array.from(
            { length: Math.ceil(calendarCells.length / 7) },
            (_, weekIdx) => {
              const weekCells = calendarCells.slice(weekIdx * 7, weekIdx * 7 + 7);
              return (
                <div key={`week-${weekIdx}`} className="sp-profile-cal-grid" role="row">
                  {weekCells.map((cell) => {
                    const isSelected = cell.dateKey === selectedDateKey;
                    const tone =
                      cell.bucket && cell.bucket.netPnl > 0
                        ? "pos"
                        : cell.bucket && cell.bucket.netPnl < 0
                          ? "neg"
                          : "flat";

                    const cellClasses = [
                      "sp-profile-cal-cell",
                      cell.inCurrentMonth ? "" : "is-outside",
                      cell.tradingDay ? "" : "is-non-trading",
                      cell.isToday ? "is-today" : "",
                      isSelected ? "is-selected" : "",
                      cell.intensityLevel > 0 ? `is-${tone}-${cell.intensityLevel}` : "",
                    ]
                      .filter(Boolean)
                      .join(" ");

                    return (
                      <div key={cell.dateKey} role="gridcell">
                        <button
                          type="button"
                          className={cellClasses}
                          aria-pressed={isSelected}
                          aria-label={`${cell.dateKey}${
                            cell.bucket
                              ? `, Net ${fmtInr(cell.bucket.netPnl)}, ${cell.bucket.trades} trades`
                              : ", no closed trades"
                          }${cell.hasSavedNote ? ", has daily note" : ""}`}
                          onClick={() => {
                            setSelectedDateKey(cell.dateKey);
                            if (!cell.inCurrentMonth) {
                              setViewYm(parseYearMonthFromKey(cell.dateKey));
                            }
                          }}
                        >
                          <span className="sp-profile-cal-day-row">
                            <span className="sp-profile-cal-day-num sp-profile-num">
                              {cell.dayNumber}
                            </span>
                            {cell.hasSavedNote ? (
                              <span
                                className="sp-profile-cal-note-dot"
                                title="Daily review note saved"
                                aria-hidden="true"
                              />
                            ) : null}
                          </span>

                          {cell.bucket ? (
                            <span className="sp-profile-cal-metrics">
                              <span
                                className={`sp-profile-cal-pnl sp-profile-num ${
                                  cell.bucket.netPnl > 0
                                    ? "sp-profile-pos"
                                    : cell.bucket.netPnl < 0
                                      ? "sp-profile-neg"
                                      : ""
                                }`}
                              >
                                {formatCompactCellInr(cell.bucket.netPnl)}
                              </span>
                              <span className="sp-profile-cal-count sp-profile-num">
                                {cell.bucket.trades}t
                              </span>
                            </span>
                          ) : (
                            <span className="sp-profile-cal-empty-label">
                              {!cell.tradingDay && cell.inCurrentMonth ? "Closed" : ""}
                            </span>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              );
            },
          )}
        </div>
      </div>

      {/* Right / Bottom Day Drill-Down Panel */}
      {selectedDateKey ? (
        <aside
          aria-label={`Day details for ${selectedDateKey}`}
          className="sp-profile-card sp-profile-cal-drawer"
        >
          <header className="sp-profile-drawer-header">
            <div>
              <h4 className="sp-profile-card-title sp-profile-num">
                {selectedDateKey}
              </h4>
              <p className="sp-profile-card-sub">
                {selectedBucket
                  ? `${selectedBucket.trades} closed · ${selectedBucket.wins}W / ${selectedBucket.losses}L`
                  : "No closed trades logged on this IST session"}
              </p>
            </div>
            <div className="sp-profile-drawer-header-actions">
              {onAddTradeForDate ? (
                <Button
                  size="XS"
                  intent="primary"
                  leadingIcon={<AddCircleIcon size={13} />}
                  onClick={() => onAddTradeForDate(selectedDateKey)}
                >
                  Log Trade
                </Button>
              ) : null}
              <Button
                size="XS"
                intent="tertiary"
                iconOnly={true}
                aria-label="Close day drill-down"
                onClick={() => setSelectedDateKey(null)}
                leadingIcon={<CloseIcon size={14} />}
              />
            </div>
          </header>

          {/* Day Discipline & P&L Summary */}
          {selectedDayDiscipline ? (
            <div className="sp-profile-day-summary">
              <div className="sp-profile-day-stat">
                <span>Net P&amp;L</span>
                <strong
                  className={`sp-profile-num ${
                    selectedDayDiscipline.netPnl > 0
                      ? "sp-profile-pos"
                      : selectedDayDiscipline.netPnl < 0
                        ? "sp-profile-neg"
                        : ""
                  }`}
                >
                  {fmtInr(selectedDayDiscipline.netPnl)}
                </strong>
              </div>
              <div className="sp-profile-day-stat">
                <span>SL Recorded</span>
                <strong className="sp-profile-num">
                  {selectedDayDiscipline.slDefinedCount}/
                  {selectedDayDiscipline.tradeCount}
                </strong>
              </div>
              <div className="sp-profile-day-stat">
                <span>Checklist Avg</span>
                <strong className="sp-profile-num">
                  {selectedDayDiscipline.checklistAvgPct !== null
                    ? `${selectedDayDiscipline.checklistAvgPct}%`
                    : "—"}
                </strong>
              </div>
            </div>
          ) : null}

          {selectedDayDiscipline &&
          (selectedDayDiscipline.breachedDailyLossLimit ||
            selectedDayDiscipline.isOvertradingDay ||
            selectedDayDiscipline.revengeTradeIds.length > 0) ? (
            <div className="sp-profile-day-flags" role="status">
              {selectedDayDiscipline.breachedDailyLossLimit ? (
                <span className="sp-profile-badge sp-profile-badge--critical">
                  <AlertTriangleIcon size={12} /> Daily Loss Cap Breached
                </span>
              ) : null}
              {selectedDayDiscipline.isOvertradingDay ? (
                <span className="sp-profile-badge sp-profile-badge--warn">
                  <AlertTriangleIcon size={12} /> Overtrading Day
                </span>
              ) : null}
              {selectedDayDiscipline.revengeTradeIds.length > 0 ? (
                <span className="sp-profile-badge sp-profile-badge--warn">
                  <AlertTriangleIcon size={12} />{" "}
                  {selectedDayDiscipline.revengeTradeIds.length} Revenge Flag
                </span>
              ) : null}
            </div>
          ) : null}

          {/* Trades on Selected IST Date */}
          <div className="sp-profile-day-trades">
            <h5 className="sp-profile-section-label">
              Trades ({selectedDayTrades.length})
            </h5>
            {selectedDayTrades.length === 0 ? (
              <p className="sp-profile-muted-copy">
                No trades recorded on {selectedDateKey}.
              </p>
            ) : (
              <ul className="sp-profile-day-trade-list">
                {selectedDayTrades.map((trade) => {
                  const hasNetPnl =
                    typeof trade.netPnl === "number" &&
                    Number.isFinite(trade.netPnl);
                  const pnl = hasNetPnl ? trade.netPnl : 0;
                  const innerContent = (
                    <>
                      <div className="sp-profile-day-trade-left">
                        <StockLogoBadge
                          symbol={trade.symbol}
                          size="xs"
                          decorative={true}
                        />
                        <div>
                          <div className="sp-profile-day-trade-sym">
                            {trade.symbol}
                            <span className="sp-profile-chip-mini">
                              {trade.side}
                            </span>
                          </div>
                          <div className="sp-profile-day-trade-meta">
                            <span className="sp-profile-num">
                              {formatISTClock(trade.entryTimeMs)}
                            </span>{" "}
                            ·{" "}
                            {resolveTradeSetupLabel(
                              trade.strategyId,
                              trade.customSetupTag,
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="sp-profile-day-trade-right">
                        <span
                          className={`sp-profile-num ${
                            trade.status !== "CLOSED" || !hasNetPnl
                              ? ""
                              : pnl >= 0
                                ? "sp-profile-pos"
                                : "sp-profile-neg"
                          }`}
                        >
                          {trade.status === "CLOSED"
                            ? hasNetPnl
                              ? fmtInr(pnl)
                              : "—"
                            : trade.status}
                        </span>
                        {trade.rMultiple !== undefined ? (
                          <span className="sp-profile-day-trade-meta sp-profile-num">
                            {fmtR(trade.rMultiple)}
                          </span>
                        ) : null}
                      </div>
                    </>
                  );
                  return (
                    <li key={trade.id}>
                      {onEditTrade ? (
                        <button
                          type="button"
                          className="sp-profile-day-trade-item"
                          onClick={() => onEditTrade(trade)}
                        >
                          {innerContent}
                        </button>
                      ) : (
                        <div className="sp-profile-day-trade-item">
                          {innerContent}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Editable Daily Review Note (IndexedDB dailyNotes store) */}
          <div className="sp-profile-daily-note-box">
            <div className="sp-profile-daily-note-head">
              <h5 className="sp-profile-section-label">Daily Review Note</h5>
              {isLoadingNote ? (
                <span className="sp-profile-muted-copy">Loading…</span>
              ) : saveFeedback ? (
                <span className="sp-profile-pos sp-profile-note-saved">
                  <CheckMarkIcon size={12} /> {saveFeedback}
                </span>
              ) : null}
            </div>

            <div className="sp-profile-note-row">
              <label className="sp-profile-field">
                <span>Pre-Market Bias</span>
                <select
                  className="sp-profile-input"
                  value={noteDraft.preMarketBias}
                  onChange={(e) => {
                    const nextBias = e.target.value as DailyBias;
                    setNoteDraft((prev) => ({
                      ...prev,
                      preMarketBias: nextBias,
                    }));
                    setSaveFeedback(null);
                  }}
                >
                  {DAILY_BIAS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="sp-profile-field">
                <span>Mood (1–5)</span>
                <div
                  className="sp-profile-mood-row"
                  role="group"
                  aria-label="Mood rating 1 to 5"
                >
                  {MOOD_RATINGS.map((rating) => (
                    <button
                      key={rating}
                      type="button"
                      className={`sp-profile-mood-btn sp-profile-num ${
                        noteDraft.moodRating === rating ? "is-active" : ""
                      }`}
                      aria-pressed={noteDraft.moodRating === rating}
                      onClick={() => {
                        setNoteDraft((prev) => ({
                          ...prev,
                          moodRating: rating,
                        }));
                        setSaveFeedback(null);
                      }}
                    >
                      {rating}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <label className="sp-profile-field">
              <span>Market Summary</span>
              <textarea
                rows={2}
                className="sp-profile-input sp-profile-textarea"
                placeholder="Session structure, volatility regime, key index levels..."
                value={noteDraft.marketSummary}
                onChange={(e) => {
                  setNoteDraft((prev) => ({
                    ...prev,
                    marketSummary: e.target.value,
                  }));
                  setSaveFeedback(null);
                }}
              />
            </label>

            <label className="sp-profile-field">
              <span>End-of-Day Lesson</span>
              <textarea
                rows={2}
                className="sp-profile-input sp-profile-textarea"
                placeholder="One execution takeaway to carry into tomorrow..."
                value={noteDraft.endOfDayLesson}
                onChange={(e) => {
                  setNoteDraft((prev) => ({
                    ...prev,
                    endOfDayLesson: e.target.value,
                  }));
                  setSaveFeedback(null);
                }}
              />
            </label>

            <Button
              size="SM"
              intent="primary"
              fullWidth={true}
              lockWhilePending={true}
              loadingText="Saving..."
              onClick={handleSaveNote}
            >
              Save Daily Note
            </Button>
          </div>
        </aside>
      ) : null}
    </section>
  );
});
