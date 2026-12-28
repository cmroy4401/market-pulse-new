// src/STRATEGIES_LIB/CORE/index.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/CORE/index.ts — STEP 03 (FILE 09/90)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Clean barrel for `src/STRATEGIES_LIB/CORE/` (#01–#08), re-exporting all
 *   public values and `export type` contracts with zero circular imports and
 *   zero UI/React dependencies.
 *
 * INPUTS:
 *   - Modules #01–#08 inside `src/STRATEGIES_LIB/CORE/`
 *
 * EXPORTS:
 *   - All public value & type exports from `FEATURE_BUILDER`,
 *     `INCREMENTAL_INDICATORS`, `CANDLE_PATTERNS`, `BACKTESTER`,
 *     `OPTION_CALC`, `RESEARCH_NOTE`, `STRATEGY_REGISTRY`, and
 *     `STRATEGY_SELECTOR`.
 *
 * IN-MEMORY STATE:
 *   None (pure barrel module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `CORE/FEATURE_BUILDER.ts` (#01) through `CORE/STRATEGY_SELECTOR.ts` (#08)
 *   - Downstream: `src/STRATEGIES_LIB/index.ts`, `DEALER_GEX_DRIFT/`,
 *     `VOLUME_PROFILE_ENGINE/`, `MARKET_PROFILE_TPO/`, `INTRADAY/`, `SWING/`
 * ============================================================================
 */

export {
  DEFAULT_FEATURE_CONFIG,
  IST_SESSION_CONSTANTS,
  toIstDayKey,
  toIstMinuteOfDay,
  buildFeatureFrame,
  sliceFeatureFrame,
  mirrorCandles,
  hasValidStructuralRR,
} from "./FEATURE_BUILDER";
export type {
  TradeSide,
  MarketRegime,
  StrategyCategory,
  StructuralOverlayType,
  OverlayDataValue,
  OverlayDataRecord,
  SignalMetaRecord,
  OhlcCandle,
  TargetLevel,
  StructuralOverlayPayload,
  BoxEligibleSignal,
  StrategyNeutralResult,
  StrategyEvaluationResult,
  IstSessionConstants,
  FeatureFrameConfig,
  FeatureFrameConfigPatch,
  FeatureFrameInput,
  FeatureFrame,
  StrategyContext,
} from "./FEATURE_BUILDER";

export {
  sma,
  ema,
  rma,
  wma,
  atr,
  rollingMaxDeque,
  rollingMinDeque,
  bollingerBands,
  keltnerChannels,
  ttmSqueeze,
  rsi,
  macd,
  adx,
  supertrend,
  roc,
  vavg,
  rvol,
  sessionVwap,
  openingRange,
  sessionExtremes,
  prevDayLevels,
  cprPivots,
  swingPoints,
  donchianChannels,
  crossUp,
  crossDown,
  shiftArr,
  updateEmaTick,
  updateRsiTick,
  updateAtrTick,
  updateVwapTick,
} from "./INCREMENTAL_INDICATORS";
export type {
  BollingerBandsResult,
  KeltnerChannelsResult,
  TtmSqueezeResult,
  MacdResult,
  AdxResult,
  SupertrendResult,
  OpeningRangeResult,
  SessionExtremesResult,
  PrevDayLevelsResult,
  CprPivotsResult,
  SwingPointsResult,
  DonchianChannelsResult,
  EmaTickState,
  RsiTickState,
  AtrTickState,
  VwapTickState,
} from "./INCREMENTAL_INDICATORS";

export {
  DEFAULT_CANDLE_PATTERN_CONFIG,
  bullEngulf,
  bearEngulf,
  hammer,
  shootingStar,
  insideBar,
  nr7,
  marubozuBull,
  marubozuBear,
  threeWhiteSoldiers,
  threeBlackCrows,
  morningStar,
  eveningStar,
  heikinAshi,
  computeCandlePatternFrame,
} from "./CANDLE_PATTERNS";
export type {
  CandlePatternConfig,
  CandlePatternConfigPatch,
  HeikinAshiResult,
  CandlePatternFrame,
} from "./CANDLE_PATTERNS";

export {
  DEFAULT_BACKTEST_COST_CONFIG,
  DEFAULT_BACKTEST_CONFIG,
  computeIndianTransactionCost,
  runBacktest,
  runWalkForwardBacktest,
} from "./BACKTESTER";
export type {
  BacktestInstrumentMode,
  BacktestExitReason,
  BacktestCostConfig,
  BacktestCostConfigPatch,
  BacktestConfig,
  BacktestConfigPatch,
  BacktestSignalProvider,
  BacktestTrade,
  BacktestMetrics,
  BacktestReport,
  WalkForwardWindowReport,
  WalkForwardReport,
} from "./BACKTESTER";

export {
  DEFAULT_OPTION_CALC_CONFIG,
  normalPdf,
  normalCdf,
  calcBlackScholesOption,
  solveImpliedVolatility,
  selectOptionStrike,
  buildOptionPositionPlan,
} from "./OPTION_CALC";
export type {
  OptionRight,
  OptionStrikeMode,
  OptionCalcConfig,
  BlackScholesInput,
  BlackScholesResult,
  ImpliedVolInput,
  StrikeSelectionInput,
  StrikeSelectionResult,
  OptionPlanInput,
  OptionPositionPlan,
} from "./OPTION_CALC";

export {
  formatOverlaySummary,
  buildResearchNote,
  formatResearchNoteText,
} from "./RESEARCH_NOTE";
export type {
  ResearchWarningCode,
  ResearchWarning,
  ResearchNoteSection,
  OverlaySummaryItem,
  ResearchNoteInput,
  ResearchNote,
} from "./RESEARCH_NOTE";

export {
  isOverlayDescriptor,
  isSignalDescriptor,
  getOverlayDescriptors,
  getSignalDescriptors,
  createStrategyRegistry,
} from "./STRATEGY_REGISTRY";
export type {
  StrategyGroup,
  StrategyTimeframeTag,
  OverlayEvaluator,
  SignalEvaluator,
  StrategyDescriptorBase,
  OverlayStrategyDescriptor,
  SignalStrategyDescriptor,
  StrategyDescriptor,
  StrategyRegistryStats,
  StrategyRegistrySnapshot,
  StrategyRegistry,
} from "./STRATEGY_REGISTRY";

export {
  DEFAULT_SELECTOR_CONFIG,
  inferMarketRegime,
  selectPrimaryStrategy,
} from "./STRATEGY_SELECTOR";
export type {
  SelectorWeights,
  SelectorConfig,
  SelectorConfigPatch,
  ScoredSignalCandidate,
  SelectorTelemetry,
  StrategySelectionResult,
} from "./STRATEGY_SELECTOR";
