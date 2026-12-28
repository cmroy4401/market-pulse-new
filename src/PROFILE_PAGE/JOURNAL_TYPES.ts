// src/PROFILE_PAGE/JOURNAL_TYPES.ts
/**
 * ============================================================================
 * FILE: src/PROFILE_PAGE/JOURNAL_TYPES.ts — STEP 05 (FILE 01/13)
 * STRICT TRADING JOURNAL CONTRACTS, ENUMS, DEFAULTS & STRATEGY TAG LINKING
 * ============================================================================
 *
 * Single Responsibility:
 *   Define all canonical TypeScript contracts, frozen option catalogs, safe
 *   defaults, runtime validation guards, and O(1) `STRATEGIES_LIB` descriptor
 *   lookups for the Stock Pulse Trading Journal:
 *     - Restricts instruments strictly to Indian Spot Equity & Options
 *       (`EQUITY_INTRADAY | EQUITY_DELIVERY | OPTION_CE | OPTION_PE`, zero
 *       Futures).
 *     - Keeps trader identity strictly empty by default (`displayName: ""`),
 *       with zero fabricated/demo trades.
 *     - Defines `JournalTradeRecord`, `TradeChargesBreakdown`,
 *       `TraderProfileSettings`, `DailyJournalNote`, `JournalFilterState`,
 *       and versioned `JournalBackupPayload`.
 *     - Links `strategyId` deterministically to `ALL_SIGNAL_DESCRIPTORS`
 *       (68 Intraday + Swing signal strategies) via frozen O(1) lookup helpers.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `ALL_SIGNAL_DESCRIPTORS`, `SignalStrategyDescriptor` from
 *              `../STRATEGIES_LIB`.
 *   - Exports: Domain unions (`InstrumentType`, `TradeSide`, `TradeStatus`,
 *              `TradeGrade`, `EmotionTag`, `MistakeTag`, `TradingStyle`,
 *              `DailyBias`, `MoodRating`, `JournalDateRange`,
 *              `JournalOutcomeFilter`), interfaces (`ChecklistItem`,
 *              `TradeChargesBreakdown`, `TraderProfileSettings`,
 *              `JournalTradeRecord`, `DailyJournalNote`, `JournalFilterState`,
 *              `JournalBackupPayload`, `StrategyTagMeta`), frozen catalogs,
 *              default factories, type guards, and strategy lookup helpers.
 *   - State:   Immutable frozen constants & O(1) strategy lookup map; zero
 *              mutable runtime state.
 *
 * Connected Modules:
 *   - Upstream:   `src/STRATEGIES_LIB/index.ts`.
 *   - Downstream: All `src/PROFILE_PAGE/*` modules (`02`–`13`).
 * ============================================================================
 */

import {
  ALL_SIGNAL_DESCRIPTORS,
  type SignalStrategyDescriptor,
} from "../STRATEGIES_LIB";

export const JOURNAL_SCHEMA_VERSION = 1 as const;

export type InstrumentType =
  | "EQUITY_INTRADAY"
  | "EQUITY_DELIVERY"
  | "OPTION_CE"
  | "OPTION_PE";

export type TradeSide = "LONG" | "SHORT";

export type TradeStatus = "OPEN" | "CLOSED" | "CANCELLED";

export type TradeGrade = "A" | "B" | "C" | "D";

export type EmotionTag =
  | "CALM"
  | "FOCUSED"
  | "FOMO"
  | "REVENGE"
  | "FEAR"
  | "GREEDY"
  | "BORED"
  | "HESITANT";

export type MistakeTag =
  | "EARLY_ENTRY"
  | "LATE_ENTRY"
  | "NO_SL"
  | "MOVED_SL"
  | "EARLY_EXIT"
  | "OVERSIZED"
  | "AGAINST_TREND"
  | "CHASING"
  | "REVENGE_TRADE"
  | "RULE_BREAK";

export type TradingStyle =
  | "SCALPING"
  | "INTRADAY"
  | "SWING"
  | "OPTION_BUYING"
  | "OPTION_SELLING"
  | "MIXED";

export type DailyBias = "BULLISH" | "BEARISH" | "NEUTRAL" | "VOLATILE";

export type MoodRating = 1 | 2 | 3 | 4 | 5;

export type JournalDateRange = "7D" | "30D" | "90D" | "YTD" | "ALL";

export type JournalOutcomeFilter = "ALL" | "WIN" | "LOSS" | "BE";

export interface ChecklistItem {
  readonly id: string;
  readonly label: string;
  readonly required: boolean;
}

export interface TradeChargesBreakdown {
  readonly brokerage: number;
  readonly stt: number;
  readonly exchangeTxn: number;
  readonly sebiFee: number;
  readonly stampDuty: number;
  readonly gst: number;
  readonly totalCharges: number;
}

export interface TraderProfileSettings {
  readonly displayName: string;
  readonly tradingStyle: TradingStyle;
  readonly startingCapitalInr: number;
  readonly maxDailyLossInr: number;
  readonly maxTradesPerDay: number;
  readonly defaultRiskPct: number;
  readonly brokeragePerOrderInr: number;
  readonly defaultChecklistItems: readonly ChecklistItem[];
  readonly updatedAtMs: number;
}

export interface JournalTradeRecord {
  readonly id: string;
  readonly symbol: string;
  readonly instrumentType: InstrumentType;
  readonly optionStrike?: number;
  readonly optionExpiry?: string;
  readonly side: TradeSide;
  readonly status: TradeStatus;
  readonly entryTimeMs: number;
  readonly exitTimeMs?: number;
  readonly entryPrice: number;
  readonly exitPrice?: number;
  readonly qty: number;
  readonly stopLoss?: number;
  readonly target?: number;
  readonly charges: TradeChargesBreakdown;
  readonly grossPnl?: number;
  readonly netPnl?: number;
  readonly rMultiple?: number;
  readonly mae?: number;
  readonly mfe?: number;
  readonly strategyId?: string;
  readonly customSetupTag?: string;
  readonly grade?: TradeGrade;
  readonly emotionsBefore: readonly EmotionTag[];
  readonly emotionsAfter: readonly EmotionTag[];
  readonly mistakes: readonly MistakeTag[];
  readonly checklistPassedIds: readonly string[];
  readonly notes: string;
  readonly lessonLearned: string;
  readonly importHash?: string;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface DailyJournalNote {
  readonly dateKey: string;
  readonly preMarketBias: DailyBias;
  readonly marketSummary: string;
  readonly endOfDayLesson: string;
  readonly moodRating: MoodRating;
  readonly updatedAtMs: number;
}

export interface JournalFilterState {
  readonly dateRange: JournalDateRange;
  readonly instrumentType: InstrumentType | "ALL";
  readonly strategyId: string | "ALL";
  readonly grade: TradeGrade | "ALL";
  readonly status: TradeStatus | "ALL";
  readonly outcome: JournalOutcomeFilter;
  readonly searchQuery: string;
}

export interface JournalBackupPayload {
  readonly schemaVersion: number;
  readonly exportedAtMs: number;
  readonly settings: TraderProfileSettings;
  readonly trades: readonly JournalTradeRecord[];
  readonly dailyNotes: readonly DailyJournalNote[];
}

export interface StrategyTagMeta {
  readonly id: string;
  readonly name: string;
  readonly category: "INTRADAY" | "SWING";
  readonly group: string;
  readonly timeframes: readonly string[];
  readonly minStructuralRR: number;
}

export interface LabeledOption<T extends string> {
  readonly value: T;
  readonly label: string;
}
export const INSTRUMENT_TYPES: readonly InstrumentType[] = Object.freeze([
  "EQUITY_INTRADAY",
  "EQUITY_DELIVERY",
  "OPTION_CE",
  "OPTION_PE",
]);

export const INSTRUMENT_TYPE_OPTIONS: readonly LabeledOption<InstrumentType>[] =
  Object.freeze([
    { value: "EQUITY_INTRADAY", label: "Equity Intraday" },
    { value: "EQUITY_DELIVERY", label: "Equity Delivery" },
    { value: "OPTION_CE", label: "Option Call (CE)" },
    { value: "OPTION_PE", label: "Option Put (PE)" },
  ]);

export const TRADE_SIDES: readonly TradeSide[] = Object.freeze([
  "LONG",
  "SHORT",
]);

export const TRADE_STATUSES: readonly TradeStatus[] = Object.freeze([
  "OPEN",
  "CLOSED",
  "CANCELLED",
]);

export const TRADE_GRADES: readonly TradeGrade[] = Object.freeze([
  "A",
  "B",
  "C",
  "D",
]);

export const EMOTION_TAGS: readonly EmotionTag[] = Object.freeze([
  "CALM",
  "FOCUSED",
  "FOMO",
  "REVENGE",
  "FEAR",
  "GREEDY",
  "BORED",
  "HESITANT",
]);

export const MISTAKE_TAGS: readonly MistakeTag[] = Object.freeze([
  "EARLY_ENTRY",
  "LATE_ENTRY",
  "NO_SL",
  "MOVED_SL",
  "EARLY_EXIT",
  "OVERSIZED",
  "AGAINST_TREND",
  "CHASING",
  "REVENGE_TRADE",
  "RULE_BREAK",
]);

export const TRADING_STYLES: readonly LabeledOption<TradingStyle>[] =
  Object.freeze([
    { value: "SCALPING", label: "Scalping" },
    { value: "INTRADAY", label: "Intraday" },
    { value: "SWING", label: "Swing" },
    { value: "OPTION_BUYING", label: "Option Buying" },
    { value: "OPTION_SELLING", label: "Option Selling" },
    { value: "MIXED", label: "Mixed" },
  ]);

export const DAILY_BIAS_OPTIONS: readonly LabeledOption<DailyBias>[] =
  Object.freeze([
    { value: "BULLISH", label: "Bullish" },
    { value: "BEARISH", label: "Bearish" },
    { value: "NEUTRAL", label: "Neutral / Range" },
    { value: "VOLATILE", label: "Volatile / Event" },
  ]);

export const DATE_RANGE_OPTIONS: readonly LabeledOption<JournalDateRange>[] =
  Object.freeze([
    { value: "7D", label: "7D" },
    { value: "30D", label: "30D" },
    { value: "90D", label: "90D" },
    { value: "YTD", label: "YTD" },
    { value: "ALL", label: "All" },
  ]);

export const OUTCOME_FILTER_OPTIONS: readonly LabeledOption<JournalOutcomeFilter>[] =
  Object.freeze([
    { value: "ALL", label: "All" },
    { value: "WIN", label: "Wins" },
    { value: "LOSS", label: "Losses" },
    { value: "BE", label: "Breakeven" },
  ]);

export const DEFAULT_CHECKLIST_ITEMS: readonly ChecklistItem[] = Object.freeze([
  Object.freeze({
    id: "chk_trend_aligned",
    label: "Aligned with higher-timeframe structure & market bias",
    required: true,
  }),
  Object.freeze({
    id: "chk_sl_defined",
    label: "Hard Stop Loss placed before entry (structural level)",
    required: true,
  }),
  Object.freeze({
    id: "chk_rr_valid",
    label: "Minimum 1.5R structural Reward-to-Risk verified",
    required: true,
  }),
  Object.freeze({
    id: "chk_position_sized",
    label: "Position size strictly within daily risk cap",
    required: true,
  }),
  Object.freeze({
    id: "chk_calm_state",
    label: "Entry taken without FOMO or post-loss revenge impulse",
    required: false,
  }),
]);

export const ZERO_CHARGES_BREAKDOWN: TradeChargesBreakdown = Object.freeze({
  brokerage: 0,
  stt: 0,
  exchangeTxn: 0,
  sebiFee: 0,
  stampDuty: 0,
  gst: 0,
  totalCharges: 0,
});

const INSTRUMENT_SET = new Set<string>(INSTRUMENT_TYPES);
const SIDE_SET = new Set<string>(TRADE_SIDES);
const STATUS_SET = new Set<string>(TRADE_STATUSES);
const GRADE_SET = new Set<string>(TRADE_GRADES);
const EMOTION_SET = new Set<string>(EMOTION_TAGS);
const MISTAKE_SET = new Set<string>(MISTAKE_TAGS);
const STYLE_SET = new Set<string>(TRADING_STYLES.map((item) => item.value));
const BIAS_SET = new Set<string>(DAILY_BIAS_OPTIONS.map((item) => item.value));

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Returns a fresh zeroed charges breakdown object. */
export function createZeroChargesBreakdown(): TradeChargesBreakdown {
  return { ...ZERO_CHARGES_BREAKDOWN };
}

/**
 * Creates a clean default trader profile with an empty display name
 * (never hardcodes a persona) and realistic Indian retail risk defaults.
 */
export function createDefaultTraderProfileSettings(
  nowMs: number = Date.now(),
): TraderProfileSettings {
  const safeNow = Number.isFinite(nowMs) && nowMs > 0 ? nowMs : Date.now();
  return {
    displayName: "",
    tradingStyle: "INTRADAY",
    startingCapitalInr: 100_000,
    maxDailyLossInr: 2_000,
    maxTradesPerDay: 5,
    defaultRiskPct: 1,
    brokeragePerOrderInr: 20,
    defaultChecklistItems: DEFAULT_CHECKLIST_ITEMS.map((item) => ({ ...item })),
    updatedAtMs: safeNow,
  };
}

/** Creates the default unfiltered journal view state. */
export function createDefaultJournalFilterState(): JournalFilterState {
  return {
    dateRange: "ALL",
    instrumentType: "ALL",
    strategyId: "ALL",
    grade: "ALL",
    status: "ALL",
    outcome: "ALL",
    searchQuery: "",
  };
}

/** Normalizes any trading symbol to trimmed uppercase canonical form. */
export function normalizeCanonicalSymbol(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, " ");
}

/** Runtime type guard for Spot Equity & Options instrument types (no Futures). */
export function isInstrumentType(value: unknown): value is InstrumentType {
  return typeof value === "string" && INSTRUMENT_SET.has(value);
}

/** Runtime type guard for trade side. */
export function isTradeSide(value: unknown): value is TradeSide {
  return typeof value === "string" && SIDE_SET.has(value);
}

/** Runtime type guard for trade lifecycle status. */
export function isTradeStatus(value: unknown): value is TradeStatus {
  return typeof value === "string" && STATUS_SET.has(value);
}

/** Runtime type guard for setup execution grade. */
export function isTradeGrade(value: unknown): value is TradeGrade {
  return typeof value === "string" && GRADE_SET.has(value);
}

/** Runtime type guard for trader psychology emotion tag. */
export function isEmotionTag(value: unknown): value is EmotionTag {
  return typeof value === "string" && EMOTION_SET.has(value);
}

/** Runtime type guard for behavioral mistake tag. */
export function isMistakeTag(value: unknown): value is MistakeTag {
  return typeof value === "string" && MISTAKE_SET.has(value);
}

/** Runtime type guard for trading style. */
export function isTradingStyle(value: unknown): value is TradingStyle {
  return typeof value === "string" && STYLE_SET.has(value);
}

/** Runtime type guard for daily pre-market bias. */
export function isDailyBias(value: unknown): value is DailyBias {
  return typeof value === "string" && BIAS_SET.has(value);
}

/** Runtime type guard for daily mood rating (1..5 integer). */
export function isValidMoodRating(value: unknown): value is MoodRating {
  return (
    value === 1 || value === 2 || value === 3 || value === 4 || value === 5
  );
}

/** Validates IST `YYYY-MM-DD` date keys used by `dailyNotes` and calendar. */
export function isValidIstDateKey(value: unknown): value is string {
  return typeof value === "string" && DATE_KEY_PATTERN.test(value);
}

/** Formats human-readable label for a tag code (`EARLY_ENTRY` -> `Early Entry`). */
export function formatTagLabel(code: string): string {
  return code
    .trim()
    .toLowerCase()
    .split("_")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/** Returns display label for an instrument type. */
export function formatInstrumentLabel(instrumentType: InstrumentType): string {
  for (const option of INSTRUMENT_TYPE_OPTIONS) {
    if (option.value === instrumentType) return option.label;
  }
  return instrumentType;
}

function toStrategyTagMeta(desc: SignalStrategyDescriptor): StrategyTagMeta {
  return Object.freeze({
    id: desc.id,
    name: desc.name,
    category: desc.category,
    group: desc.group,
    timeframes: Object.freeze([...desc.timeframes]),
    minStructuralRR: desc.minStructuralRR,
  });
}

/** Frozen list of all 68 signal strategies linked from `STRATEGIES_LIB`. */
export const JOURNAL_STRATEGY_CATALOG: readonly StrategyTagMeta[] =
  Object.freeze(ALL_SIGNAL_DESCRIPTORS.map(toStrategyTagMeta));

const STRATEGY_LOOKUP_MAP = new Map<string, StrategyTagMeta>();
for (const entry of JOURNAL_STRATEGY_CATALOG) {
  STRATEGY_LOOKUP_MAP.set(entry.id, entry);
}

/** O(1) lookup returning strategy metadata for a stored `strategyId`. */
export function getJournalStrategyMeta(
  strategyId: string | undefined,
): StrategyTagMeta | undefined {
  if (!strategyId) return undefined;
  return STRATEGY_LOOKUP_MAP.get(strategyId);
}

/**
 * Resolves a human-readable strategy/setup label from `strategyId` (canonical
 * 68-strategy catalog) or `customSetupTag`, returning `"Untagged"` if neither
 * is present.
 */
export function resolveTradeSetupLabel(
  strategyId?: string,
  customSetupTag?: string,
): string {
  const catalogMatch = getJournalStrategyMeta(strategyId);
  if (catalogMatch) return catalogMatch.name;
  const trimmedCustom = customSetupTag?.trim();
  if (trimmedCustom) return trimmedCustom;
  if (strategyId?.trim()) return strategyId.trim();
  return "Untagged";
}
