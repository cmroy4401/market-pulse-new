// src/DATA_HUB/index.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/index.ts — STEP 01 (FILE 19/19)
 * CENTRAL DATA HUB BARREL EXPORT (SINGLE ENTRY POINT)
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the single, conflict-free barrel entry point for all 18 modules
 *   of `STEP 01: src/DATA_HUB/` (transport config, request cache, market
 *   types, master universes, quotes/SSE/ATM APIs, Schema-1 option-chain
 *   types/parser/indexer/service, spot-only candles API & ring-buffer cache,
 *   central Zustand v5 store & atomic hooks, and coordinator lifecycle).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  Files `01/19` through `18/19` inside `./*`.
 *   - Exports: Re-exports all public values, functions, constants, hooks,
 *              and TypeScript types from `src/DATA_HUB/` with explicit
 *              disambiguation where sibling modules share helper names
 *              (e.g., `RequestCacheError`, `invalidate*Cache`,
 *              `isValidExpiryDate`, `getTodayIstDateKey`).
 *   - State:   Zero mutable state (pure re-export barrel).
 *
 * Connected Modules:
 *   - Imports: `./API_CONFIG` .. `./DATA_HUB_COORDINATOR`
 *   - Used by: `src/App.tsx`, `src/main.tsx`, `src/SHARED_LIB/`,
 *              `src/STRATEGIES_LIB/`, `HEADER_SHELL/`, `PROFILE_PAGE/`,
 *              `AI_AGENTS/`, `INTRADAY_BOOSTER/`, `STOCKS_TAB/`,
 *              `CHART_PAGE/`, and `STEP 10 Market Tab Bridge` via `@/DATA_HUB`.
 * ============================================================================
 */

// 01. API Config
export {
  API_BASE_URL,
  API_ENDPOINTS,
  API_HEADERS,
  API_LIMITS,
  API_RETRY_CONFIG,
  API_TIMEOUTS,
  ApiUrlLengthError,
  SERVER_CADENCES,
  buildApiUrl,
  buildSafeHeaders,
  composeAbortSignals,
  computeRetryDelayMs,
  createRequestSignal,
  createRetryBudget,
  extractServerResponseMeta,
  isAbortError,
} from './API_CONFIG';
export type { ApiQueryParams, ServerResponseMeta } from './API_CONFIG';

// 02. Request Cache
export {
  CACHE_TAGS,
  RequestCacheError,
  buildRequestCacheKey,
  cachedGetJson,
  clearRequestCache,
  createRequestCache,
  fetchJsonNoCache,
  getRequestCacheStats,
  invalidateCacheKey,
  invalidateCachePrefix,
  invalidateCacheTag,
  isRequestCacheError,
  prefetchJson,
  requestCache,
  symbolTag,
} from './REQUEST_CACHE';
export type {
  CacheDataSource,
  CacheEntryMeta,
  CacheFetchOptions,
  CacheFetchResult,
  CacheTag,
  RequestCacheConfig,
  RequestCacheErrorCode,
  RequestCacheInstance,
  RequestCacheStats,
  UncachedFetchOptions,
} from './REQUEST_CACHE';

// 03. Market Types
export {
  CANDLE_TIMEFRAMES,
  SERVER_INSTRUMENT_CATEGORIES,
  SYSTEM_HEALTH_ISSUES,
  extractIsinFromKey,
  isMasterInstrument,
  isOptionLegSnapshot,
  isPlainRecord,
  isServerSpotQuote,
  isSpotInstrumentKey,
  isValidSpotCandle,
} from './MARKET_TYPES';
export type {
  CandleTimeframe,
  CompactStatusApiResponse,
  ConnectionStatus,
  FullStatusApiResponse,
  HealthProbeResponse,
  InstrumentCategoryFilter,
  InstrumentsApiResponse,
  InstrumentsStatusApiResponse,
  InstrumentsSyncApiResponse,
  MasterInstrument,
  MasterSector,
  NewsApiResponse,
  NewsItem,
  NewsSourceMeta,
  OptionLegSnapshot,
  Quote,
  QuoteInstrumentSummary,
  QuotesApiResponse,
  ServerSpotQuote,
  SingleQuoteApiResponse,
  SseAtmEvent,
  SseConnectionState,
  SseShutdownEvent,
  SseSnapshotEvent,
  SseStatusEvent,
  SseTicksEvent,
} from './MARKET_TYPES';

// 04–07. Master Universes & Runtime Universe Store
export * from './MASTER_INDICES';
export * from './MASTER_SECTORS';
export * from './MASTER_STOCKS';
export * from './UNIVERSE_STORE';

// 08. Quotes API
export {
  QUOTES_API_LIMITS,
  classifyQuotesError,
  createQuoteBatchLoader,
  fetchAllQuotes,
  fetchCompactStatus,
  fetchFullStatus,
  fetchHealthProbe,
  fetchQuotesByBoardCard,
  fetchQuotesByCategory,
  fetchQuotesBySector,
  fetchQuotesBySymbols,
  fetchSingleQuote,
  getQuotesRevisionWatermark,
  invalidateQuotesCache,
  partitionQuoteSymbolBatches,
  prefetchAllQuotes,
  resetQuotesRevisionWatermark,
  sanitizeAtmPremiumsMap,
  sanitizeQuotesMap,
} from './QUOTES_API';
export type {
  ChunkedQuotesFetchOptions,
  NormalizedQuotesResult,
  NormalizedSingleQuoteResult,
  QuoteBatchItemResult,
  QuoteBatchLoader,
  QuoteBatchLoaderOptions,
  QuotesAvailabilityInfo,
  QuotesAvailabilityState,
  QuotesFetchOptions,
  QuotesRevisionWatermark,
  SectorQuotesFetchOptions,
  SingleQuoteFetchOptions,
  StatusFetchOptions,
} from './QUOTES_API';

// 09. SSE Stream
export * from './SSE_STREAM';

// 10. Options ATM API (explicit disambiguation of shared helpers)
export {
  OPTIONS_ATM_LIMITS,
  assessOptionLegLiquidity,
  classifyOptionsError,
  computeDaysToExpiryIst,
  computeOptionLegMetrics,
  createAtmBatchLoader,
  enrichAtmOptionPremium,
  fetchAllAtmPremiums,
  fetchAtmPremiumsByCategory,
  fetchAtmPremiumsBySymbols,
  fetchOptionChainPayload,
  fetchOptionExpiries,
  fetchSingleAtmPremium,
  getAtmRevisionWatermark,
  getTodayIstDateKey,
  invalidateOptionChainCache,
  invalidateOptionExpiriesCache,
  invalidateOptionsAtmCache,
  isOptionEligibleSymbol,
  isValidExpiryDate,
  partitionAtmSymbolBatches,
  prefetchAllAtmPremiums,
  resetAtmRevisionWatermark,
  sanitizeEnrichedAtmMap,
} from './OPTIONS_ATM_API';
export type {
  AtmBatchItemResult,
  AtmBatchLoader,
  AtmBatchLoaderOptions,
  AtmFetchOptions,
  AtmPremiumMetrics,
  AtmRevisionWatermark,
  ChunkedAtmFetchOptions,
  EnrichedOptionLegSnapshot,
  NormalizedAtmResult,
  NormalizedExpiriesResult,
  NormalizedOptionChainResult,
  NormalizedSingleAtmResult,
  OptionChainFetchOptions,
  OptionChainLotSource,
  OptionChainRawResponse,
  OptionExpiryEntry,
  OptionLegLiquidityAssessment,
  OptionLegLiquidityGrade,
  OptionLegMetrics,
  OptionsAvailabilityInfo,
  OptionsAvailabilityState,
  SingleAtmFetchOptions,
} from './OPTIONS_ATM_API';

// 11. Option Chain Types
export {
  SCHEMA1_TUPLE_FIELDS,
  SCHEMA1_TUPLE_LENGTH,
  isMarketMinuteBucket,
  isRawUpstoxOptionChainRow,
  isSchema1MarketSnapshot,
  isSchema1Series,
  isSchema1Tuple,
  isSeriesAnalytics,
} from './OPTION_CHAIN_TYPES';
export type {
  DecodedOptionLeg,
  DecodedOptionSeries,
  DecodedSeriesSource,
  DecodedStrikeRow,
  DeltaStrikeMatch,
  GexRegime,
  IvSkewSnapshot,
  MarketAnalyticsApiResponse,
  MarketAvailabilityInfo,
  MarketAvailabilityState,
  MarketLaddersApiResponse,
  MarketMinuteBucket,
  MarketMinutesApiResponse,
  MarketSingleAnalyticsApiResponse,
  MarketSingleLadderApiResponse,
  MarketSingleSymbolApiResponse,
  MarketSnapshotApiResponse,
  MarketSnapshotStatus,
  OiBuildupLabel,
  OiWallLevel,
  OptionMoneyness,
  OptionSeriesKind,
  OptionSide,
  OptionSideCode,
  RawUpstoxOptionChainRow,
  RawUpstoxOptionGreeks,
  RawUpstoxOptionLeg,
  RawUpstoxOptionMarketData,
  Schema1MarketSnapshot,
  Schema1Series,
  Schema1Tuple,
  SeriesAnalytics,
  SeriesAtmDriftAnalytics,
  SeriesGexAnalytics,
  SeriesOiWallsAnalytics,
  SeriesPcrAnalytics,
  StrikeMatrixColumnarArrays,
  StrikeMatrixIndex,
  StrikeMatrixSummary,
  StrikeWindowSlice,
} from './OPTION_CHAIN_TYPES';

// 12. Option Chain Parser
export {
  classifyOptionBuildup,
  classifyOptionMoneyness,
  decodeMarketSnapshot,
  decodeSchema1Series,
  decodeSchema1Tuple,
  decodeUpstoxChainRows,
  decodeUpstoxOptionLeg,
  findNearestStrikeIndex,
  inferStrikeStep,
  normalizeIvPercent,
} from './OPTION_CHAIN_PARSER';
export type {
  DecodeLegContext,
  DecodeMarketSnapshotOptions,
  DecodeSchema1SeriesOptions,
  DecodeUpstoxChainInput,
  DecodedMarketSnapshotResult,
} from './OPTION_CHAIN_PARSER';

// 13. Strike Matrix Indexer
export {
  bisectStrikeLeft,
  bisectStrikeRight,
  buildStrikeMatrixIndex,
  computeIvSkewSnapshot,
  computeMaxPainStrikeLinear,
  computeOiClusterNearSpot,
  computePinRiskProfile,
  findNearestRow,
  findStrikeByDelta,
  findStrikeByDeltaInRows,
  getAtmRow,
  getLegByInstrumentKey,
  getOptionLeg,
  getOrBuildStrikeMatrix,
  getStepRow,
  getStrikeIndex,
  getStrikeRow,
  getTopOiChangeWalls,
  getTopOiWalls,
  resolveDefaultExecutionMode,
  selectExecutionLeg,
  sliceStrikesAround,
  sliceStrikesAroundAtm,
  sliceStrikesInRange,
} from './STRIKE_MATRIX_INDEXER';
export type {
  DeltaStrikeQueryOptions,
  OiChangeDirection,
  OiClusterBandSummary,
  PinRiskProfile,
  RankedStrikeWall,
  StrikeExecutionMode,
} from './STRIKE_MATRIX_INDEXER';

// 14. Option Chain Service
export {
  OPTION_CHAIN_SERVICE_LIMITS,
  buildOptionChainDeskBundle,
  buildOptionExecutionDeskView,
  classifyMarketError,
  createOptionChainService,
  fetchMarketAnalytics,
  fetchMarketLadders,
  fetchMarketMinutes,
  fetchMarketSnapshot,
  fetchSingleMarketAnalytics,
  fetchSingleMarketLadders,
  fetchSingleMarketSeries,
  getCachedExpiryLadder,
  getCachedMarketAnalytics,
  getCachedMarketMinutes,
  getCachedOptionChainBundle,
  getOptionChainServiceSnapshot,
  getOptionExecutionDeskView,
  invalidateOptionChainService,
  loadMarketSnapshot,
  loadSymbolOptionChain,
  optionChainService,
  prefetchSymbolOptionChain,
  subscribeOptionChainService,
  subscribeOptionChainSymbol,
} from './OPTION_CHAIN_SERVICE';
export type {
  MarketSnapshotFetchOptions,
  MarketSubRouteFetchOptions,
  NormalizedMarketAnalyticsResult,
  NormalizedMarketLaddersResult,
  NormalizedMarketMinutesResult,
  NormalizedMarketSnapshot,
  NormalizedSingleMarketResult,
  OptionChainBundleSource,
  OptionChainDeskBundle,
  OptionChainServiceInstance,
  OptionChainServiceOptions,
  OptionChainServiceSnapshot,
  OptionExecutionDeskView,
  OptionExecutionLegView,
  SingleMarketFetchOptions,
  SymbolChainQueryOptions,
} from './OPTION_CHAIN_SERVICE';

// 15. Candles API (explicit disambiguation of `invalidateCandlesCache`)
export {
  CANDLES_API_LIMITS,
  CANDLE_INTERVAL_SPECS,
  buildCandleColumnarArrays,
  classifyCandlesError,
  fetchCandlesBatch,
  fetchHistoricalCandles,
  fetchIntradayCandles,
  fetchStitchedIntradaySeries,
  getCandleRefreshCooldownRemainingMs,
  getIntervalStepMs,
  invalidateCandlesCache as invalidateCandlesApiCache,
  isIntradayInterval,
  mergeSpotCandleSeries,
  normalizeCandleInterval,
  planHistoryDateRange,
  prefetchCandles,
  resampleSpotCandles,
  resetCandleRefreshCooldowns,
  sanitizeSpotCandles,
  tuplesToChartBars,
  tuplesToSpotCandles,
} from './CANDLES_API';
export type {
  BatchCandlesFetchOptions,
  BatchCandlesResult,
  CandleColumnarArrays,
  CandleHistoryRangePlan,
  CandleIntervalSpec,
  CandleRouteKind,
  CandleWireFormat,
  CandlesAvailabilityInfo,
  CandlesAvailabilityState,
  CandlesFetchBaseOptions,
  CanonicalCandleInterval,
  ChartBar,
  HistoryCandlesFetchOptions,
  IntradayCandleInterval,
  IntradayCandlesFetchOptions,
  NormalizedCandlesResult,
  SanitizedCandlesResult,
  SpotCandle,
  SpotCandleTuple,
  StitchedCandlesFetchOptions,
  StitchedCandlesResult,
} from './CANDLES_API';

// 16. Candle Cache
export {
  CANDLE_CACHE_LIMITS,
  ORB_WINDOWS_MINUTES,
  candleCache,
  computeIstOrbLocks,
  computeSessionAnchors,
  createCandleCache,
  createCandleRingBuffer,
  enqueueCandleWarmup,
  getCachedCandleColumns,
  getCachedCandles,
  getCachedSessionAnchors,
  getCandleCacheSnapshot,
  getDerivedCachedCandles,
  getIntradayOrbLocks,
  ingestSpotQuotesIntoCandleCache,
  ingestSpotTickIntoCandleCache,
  invalidateCandleCache,
  loadCachedCandles,
  subscribeCandleCache,
  subscribeCandleSeries,
} from './CANDLE_CACHE';
export type {
  CandleCacheInstance,
  CandleCacheInterval,
  CandleCacheOptions,
  CandleCacheSnapshot,
  CandleCacheStats,
  CandleLoadOptions,
  CandleRingBuffer,
  CandleSeriesEntry,
  CandleWarmupJobResult,
  CandleWarmupOptions,
  CandleWarmupPriority,
  IntradaySessionAnchors,
  OrbWindowLock,
  OrbWindowMinutes,
  SpotTickIngestInput,
} from './CANDLE_CACHE';

// 17. Market Store
export {
  CORE_INDEX_SYMBOLS,
  SECTOR_BOARD_DEFINITIONS,
  computeMarketBreadth,
  computeSectorBoardSummaries,
  createMarketStore,
  marketStore,
  selectAtmPremium,
  selectConnectionSummary,
  selectCoreIndexQuotes,
  selectEnrichedAtmPremium,
  selectMarketBreadth,
  selectQuote,
  selectSectorBoardSummaries,
  selectTickFlash,
  selectTopMovers,
  useAtmPremium,
  useConnectionStatus,
  useCoreIndexQuotes,
  useEnrichedAtmPremium,
  useMarketAvailability,
  useMarketBreadth,
  useMarketShallow,
  useMarketStore,
  useMarketStoreMeta,
  useSectorBoardSummaries,
  useSectorBoardSummary,
  useSpotLtp,
  useSpotQuote,
  useTickFlash,
} from './MARKET_STORE';
export type {
  AtmSnapshotIngestInput,
  ConnectionSummary,
  CoreIndexQuoteItem,
  CreateMarketStoreOptions,
  DataHubLifecycleState,
  MarketAvailabilityBanner,
  MarketBreadthSummary,
  MarketMoverEntry,
  MarketMoverKind,
  MarketMoverQueryOptions,
  MarketServerStatusSummary,
  MarketStore,
  MarketStoreActions,
  MarketStoreApi,
  MarketStoreState,
  QuotesSnapshotIngestInput,
  SectorBoardDefinition,
  SectorBoardSummary,
  TickFlashDirection,
  TickFlashEntry,
} from './MARKET_STORE';

// 18. Data Hub Coordinator
export {
  DATA_HUB_DEFAULTS,
  createDataHubCoordinator,
  dataHubCoordinator,
  getDataHubDiagnostics,
  reconnectDataHub,
  refreshDataHubNow,
  startDataHub,
  stopDataHub,
  subscribeDataHub,
} from './DATA_HUB_COORDINATOR';
export type {
  DataHubBootOptions,
  DataHubCoordinatorInstance,
  DataHubDiagnosticsSnapshot,
  DataHubRefreshOptions,
  DataHubRefreshResult,
} from './DATA_HUB_COORDINATOR';
