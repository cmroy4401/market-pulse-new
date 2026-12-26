// src/SHARED_LIB/FORMAT/index.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/FORMAT/index.ts — STEP 02 (FILE 08/37)
 * FORMAT SUB-BARREL EXPORT (NUMBERS, IST TIME, BUILDUP LOGIC & VOCABULARY)
 * ============================================================================
 *
 * Single Responsibility:
 *   Expose the unified, conflict-free public surface of `SHARED_LIB/FORMAT/`
 *   combining `NUMBER_FORMATTERS.ts` (en-IN flyweight numeric/OI/tick/Greek
 *   formatters), `TIME_FORMATTERS.ts` (zero-Intl IST clock/latency/relative
 *   time/chart labels), `BUILDUP_LOGIC.ts` (unit-safe adaptive buildup, CE/PE
 *   underlying decoder, strike-pair & MTF consensus), and
 *   `MARKET_VOCABULARY.ts` (canonical terminology, 27-term glossary, dynamic
 *   tooltips & SEBI-safe advisory copy guard).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./NUMBER_FORMATTERS`, `./TIME_FORMATTERS`, `./BUILDUP_LOGIC`,
 *              `./MARKET_VOCABULARY`.
 *   - Exports: All public constants, functions, and TypeScript types from
 *              all four format modules with explicit `export type` separation.
 *   - State:   Zero mutable state (pure re-export barrel).
 *
 * Connected Modules:
 *   - Imports: `./NUMBER_FORMATTERS`, `./TIME_FORMATTERS`, `./BUILDUP_LOGIC`,
 *              `./MARKET_VOCABULARY`
 *   - Used by: `src/SHARED_LIB/index.ts`, `CHROME_UI/PAGE_INFO_CONTENT.ts`,
 *              `STRATEGIES_LIB/`, `HEADER_SHELL/`, `PROFILE_PAGE/`,
 *              `AI_AGENTS/`, `INTRADAY_BOOSTER/`, `STOCKS_TAB/`, and
 *              `CHART_PAGE/` via `@/SHARED_LIB`.
 * ============================================================================
 */

// 04. Number Formatters (en-IN Flyweight Pool, Tick Quantizer, OI/GEX/Greeks)
export {
  DEFAULT_MISSING_DISPLAY,
  GREEK_DEFAULT_DECIMALS,
  INDIAN_NUMBER_LOCALE,
  NSE_DEFAULT_TICK_SIZE,
  fmtGexCr,
  fmtGreek,
  fmtInr,
  fmtIv,
  fmtLevel,
  fmtNum,
  fmtOiChangeLakh,
  fmtOiLakh,
  fmtPct,
  fmtPrice,
  fmtR,
  fmtStrike,
  fmtTickPrice,
  fmtVolume,
  isFiniteNumber,
  normalizeZero,
  roundToDecimals,
  roundToTick,
} from './NUMBER_FORMATTERS';
export type {
  FmtGexOptions,
  FmtGreekOptions,
  FmtInrOptions,
  FmtIvOptions,
  FmtLevelOptions,
  FmtNumOptions,
  FmtOiOptions,
  FmtPctOptions,
  FmtPriceOptions,
  FmtROptions,
  FmtStrikeOptions,
  FmtTickPriceOptions,
  FmtVolumeOptions,
  GreekKind,
  NumericInput,
  SignMode,
} from './NUMBER_FORMATTERS';

// 05. Time Formatters (Zero-Intl IST Clock, Latency, Relative Time & Charts)
export {
  IST_LABEL,
  IST_TIMEZONE_ID,
  MONTH_NAMES_SHORT,
  WEEKDAY_NAMES_SHORT,
  classifyLatency,
  formatChartTimeLabel,
  formatDurationMs,
  formatExpiryLabel,
  formatISTClock,
  formatISTDate,
  formatLatency,
  formatRelativeTime,
  getISTDateObject,
  getISTDateTime,
  normalizeTimestampMs,
} from './TIME_FORMATTERS';
export type {
  ChartTimeLabelMode,
  DurationFormatOptions,
  ExpiryLabelOptions,
  IstClockOptions,
  IstDateOptions,
  IstDateTimeOptions,
  LatencyFormatOptions,
  LatencySeverity,
  RelativeTimeOptions,
  TimestampInput,
} from './TIME_FORMATTERS';

// 06. BuildUp Logic (Unit-Safe Classifier, Adaptive Floors & Strike Pairs)
export {
  BUILDUP_HYSTERESIS_RATIO,
  BUILDUP_INSTRUMENT_MULTIPLIERS,
  BUILDUP_SHORT_CODES,
  BUILDUP_TIMEFRAME_FLOORS,
  analyzeStrikeBuildupPair,
  classifyBuildUp,
  classifyOptionLegBuildUp,
  computeMultiTimeframeConsensus,
  fromShortBuildupCode,
  getBuildUpNoiseFloor,
  interpretOptionBuildup,
  isActionableBuildUp,
  resolveDeltaPct,
  summarizeBuildupDistribution,
  toShortBuildupCode,
} from './BUILDUP_LOGIC';
export type {
  BuildUpClassification,
  BuildUpCode,
  BuildUpDistributionSummary,
  BuildUpInput,
  BuildUpInstrumentKind,
  BuildUpNoiseFloor,
  BuildUpStrength,
  BuildUpTimeframe,
  DeltaResolveInput,
  DeltaUnit,
  DirectionalBias,
  MultiTimeframeBuildupEntry,
  MultiTimeframeConsensus,
  OptionBuildUpInterpretation,
  OptionContractSide,
  OptionDeskAction,
  ShortBuildUpCode,
  StrikePairBuildupAnalysis,
  StrikePairRegime,
} from './BUILDUP_LOGIC';

// 07. Market Vocabulary (Registries, Glossary, Tooltips & Advisory Guard)
export {
  ANALYTICS_DISCLAIMER_FULL,
  ANALYTICS_DISCLAIMER_SHORT,
  BUILDUP_STRENGTH_VOCABULARY,
  BUILDUP_VOCABULARY,
  GEX_REGIME_VOCABULARY,
  MARKET_METRIC_VOCABULARY,
  OPTION_DESK_ACTION_VOCABULARY,
  OPTION_MONEYNESS_VOCABULARY,
  OPTION_SIDE_VOCABULARY,
  SESSION_PHASE_VOCABULARY,
  STRIKE_PAIR_REGIME_VOCABULARY,
  auditAdvisoryCopy,
  buildBuildupTooltip,
  buildOptionLegTooltip,
  describeGexRegime,
  describeIvSkewRegime,
  describePcrRegime,
  getBuildUpVocabulary,
  getMetricGlossaryEntry,
  getOptionDeskActionInfo,
  getOptionMoneynessInfo,
  getOptionSideLabel,
  getSessionPhaseVocabulary,
  getStrikePairRegimeInfo,
  isObservationalCopySafe,
  listMetricsByCategory,
  sanitizeAdvisoryCopy,
  searchMetricGlossary,
} from './MARKET_VOCABULARY';
export type {
  AdvisoryAuditResult,
  AdvisoryViolation,
  BuildUpVocabularyEntry,
  GexRegimeKey,
  MetricCategory,
  MetricGlossaryEntry,
  MetricGlossaryKey,
  OptionMoneynessKey,
  OptionSideEntry,
  RegimeDescriptor,
  VocabularyEntry,
  VocabularyTone,
} from './MARKET_VOCABULARY';
