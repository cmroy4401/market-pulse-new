// src/PROFILE_PAGE/index.ts
/**
 * ============================================================================
 * FILE: src/PROFILE_PAGE/index.ts — STEP 05 (FILE 13/13)
 * MAIN BARREL EXPORT FOR STOCK PULSE PROFILE_PAGE & TRADING JOURNAL MODULE
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the single explicit named export barrel for `src/PROFILE_PAGE/`
 *   without `export *` collisions, `verbatimModuleSyntax` issues, or duplicate
 *   stylesheet side effects:
 *     - Imports `./PROFILE_PAGE.css` once at module entry.
 *     - Re-exports all pure contracts, charge/sizing math, IndexedDB/CSV/JSON
 *       storage APIs, analytics engines, discipline evaluators, and UI
 *       components (`PROFILE_PAGE`, `PROFILE_CHARTS`, `PNL_CALENDAR`,
 *       `TRADE_FORM_MODAL`, `TRADE_LOG_TABLE`, `IMPORT_PREVIEW_MODAL`).
 *     - Re-exports every TypeScript contract strictly via `export type`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  Files #01 through #12 inside `src/PROFILE_PAGE/`.
 *   - Exports: Explicit named values & `export type` contracts for the 13-file
 *              `PROFILE_PAGE` module.
 *   - State:   Zero runtime state (single `./PROFILE_PAGE.css` import).
 *
 * Connected Modules:
 *   - Upstream:   `./JOURNAL_TYPES`, `./INDIA_CHARGES_CALC`, `./JOURNAL_DB`,
 *                 `./JOURNAL_ANALYTICS`, `./DISCIPLINE_ENGINE`,
 *                 `./PROFILE_CHARTS`, `./PNL_CALENDAR`, `./TRADE_FORM_MODAL`,
 *                 `./TRADE_LOG_TABLE`, `./IMPORT_PREVIEW_MODAL`,
 *                 `./PROFILE_PAGE`, `./PROFILE_PAGE.css`.
 *   - Downstream: Root `src/App.tsx` (wired during final cutover) and
 *                 STEP 09 `src/CHART_PAGE/` (`onOpenOnChart` handoff).
 * ============================================================================
 */

import "./PROFILE_PAGE.css";

// ── 01. JOURNAL_TYPES ────────────────────────────────────────────────────────
export {
  DAILY_BIAS_OPTIONS,
  DATE_RANGE_OPTIONS,
  DEFAULT_CHECKLIST_ITEMS,
  EMOTION_TAGS,
  INSTRUMENT_TYPES,
  INSTRUMENT_TYPE_OPTIONS,
  JOURNAL_SCHEMA_VERSION,
  JOURNAL_STRATEGY_CATALOG,
  MISTAKE_TAGS,
  OUTCOME_FILTER_OPTIONS,
  TRADE_GRADES,
  TRADE_SIDES,
  TRADE_STATUSES,
  TRADING_STYLES,
  ZERO_CHARGES_BREAKDOWN,
  createDefaultJournalFilterState,
  createDefaultTraderProfileSettings,
  createZeroChargesBreakdown,
  formatInstrumentLabel,
  formatTagLabel,
  getJournalStrategyMeta,
  isDailyBias,
  isEmotionTag,
  isInstrumentType,
  isMistakeTag,
  isTradeGrade,
  isTradeSide,
  isTradeStatus,
  isTradingStyle,
  isValidIstDateKey,
  isValidMoodRating,
  normalizeCanonicalSymbol,
  resolveTradeSetupLabel,
} from "./JOURNAL_TYPES";

export type {
  ChecklistItem,
  DailyBias,
  DailyJournalNote,
  EmotionTag,
  InstrumentType,
  JournalBackupPayload,
  JournalDateRange,
  JournalFilterState,
  JournalOutcomeFilter,
  JournalTradeRecord,
  LabeledOption,
  MistakeTag,
  MoodRating,
  StrategyTagMeta,
  TradeChargesBreakdown,
  TradeGrade,
  TradeSide,
  TradeStatus,
  TraderProfileSettings,
  TradingStyle,
} from "./JOURNAL_TYPES";

// ── 02. INDIA_CHARGES_CALC ───────────────────────────────────────────────────
export {
  DEFAULT_INDIA_CHARGE_RATES,
  INDIA_CHARGE_RATES_EFFECTIVE_DATE,
  calculatePositionSize,
  calculateTradeCharges,
  computeTradeRMultiple,
} from "./INDIA_CHARGES_CALC";

export type {
  IndiaChargeRateConfig,
  InstrumentChargeRateRule,
  PositionSizeInput,
  PositionSizeResult,
  TradeChargesInput,
  TradeChargesResult,
  TradeRMultipleInput,
} from "./INDIA_CHARGES_CALC";

// ── 03. JOURNAL_DB ───────────────────────────────────────────────────────────
export {
  DEFAULT_CSV_COLUMN_MAP,
  JOURNAL_DB_NAME,
  JOURNAL_DB_VERSION,
  clearAllTrades,
  computeTradeImportHash,
  deleteDailyNote,
  deleteTrade,
  deleteTradesBulk,
  detectCsvColumnMapping,
  exportTradesCsv,
  exportTradesJson,
  generateTradeId,
  getDailyNote,
  getJournalStorageStatus,
  getLegacyLocalStorageCount,
  importTradesJson,
  listDailyNotes,
  listTrades,
  loadProfileSettings,
  parseBrokerCsv,
  parseCsvRows,
  saveProfileSettings,
  upsertDailyNote,
  upsertTrade,
  upsertTradesBulk,
} from "./JOURNAL_DB";

export type {
  BulkUpsertResult,
  CsvColumnField,
  CsvColumnMapping,
  CsvParseResult,
  CsvParsedTradeRow,
  CsvUnmatchedPosition,
  JournalStorageStatus,
  JsonImportResult,
} from "./JOURNAL_DB";

// ── 04. JOURNAL_ANALYTICS ────────────────────────────────────────────────────
export {
  buildDailyPnlMap,
  buildDailyPnlSeries,
  buildEquityCurve,
  buildHourHeatmap,
  buildMonthlyPnlSeries,
  buildRMultipleHistogram,
  buildRollingWinRate,
  buildStrategyPerformance,
  buildSymbolBreakdown,
  buildWeekdayBreakdown,
  computeJournalKpis,
  filterJournalTrades,
} from "./JOURNAL_ANALYTICS";

export type {
  DailyPnlBucket,
  EquityCurvePoint,
  HourHeatmapSlot,
  JournalKpiSummary,
  MonthlyPnlBucket,
  RMultipleBucket,
  RollingWinRatePoint,
  StrategyPerformanceRow,
  SymbolPerformanceRow,
  WeekdayPerformanceRow,
} from "./JOURNAL_ANALYTICS";

// ── 05. DISCIPLINE_ENGINE ────────────────────────────────────────────────────
export {
  DEFAULT_REVENGE_WINDOW_MINUTES,
  OVERTRADING_MIN_SAMPLE_DAYS,
  OVERTRADING_STD_MULTIPLIER,
  buildDayDisciplineSummary,
  buildDisciplineAlerts,
  computeDisciplineScore,
  detectOvertradingDays,
  detectRevengeTrades,
  evaluateChecklistStatus,
  suggestTradeGrade,
} from "./DISCIPLINE_ENGINE";

export type {
  ChecklistEvaluation,
  DayDisciplineSummary,
  DisciplineAlert,
  DisciplineAlertCode,
  DisciplineAlertSeverity,
  DisciplineScoreBreakdown,
  OvertradingDayFlag,
  RevengeTradeFlag,
  RevengeTradeReason,
} from "./DISCIPLINE_ENGINE";

// ── 06–11. UI COMPONENTS ─────────────────────────────────────────────────────
export { PROFILE_CHARTS } from "./PROFILE_CHARTS";
export type { PnlBarPeriod, ProfileChartsProps } from "./PROFILE_CHARTS";

export { PNL_CALENDAR } from "./PNL_CALENDAR";
export type { PnlCalendarProps } from "./PNL_CALENDAR";

export { TRADE_FORM_MODAL } from "./TRADE_FORM_MODAL";
export type { TradeFormModalProps } from "./TRADE_FORM_MODAL";

export { TRADE_LOG_TABLE } from "./TRADE_LOG_TABLE";
export type {
  TradeLogTableProps,
  TradeSortColumn,
  TradeSortDirection,
} from "./TRADE_LOG_TABLE";

export { IMPORT_PREVIEW_MODAL } from "./IMPORT_PREVIEW_MODAL";
export type { ImportPreviewModalProps } from "./IMPORT_PREVIEW_MODAL";

export { PROFILE_PAGE } from "./PROFILE_PAGE";
export type { ProfilePageProps, ProfileTabId } from "./PROFILE_PAGE";
