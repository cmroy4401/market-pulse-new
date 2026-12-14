// src/DATA_HUB/index.ts

/**
 * ============================================================================
 * CENTRAL DATA HUB MAIN BARREL EXPORT
 * Single Responsibility: Conflict-free single entry point re-exporting all
 * DATA_HUB micro-modules, typed contracts, master registries, stores, APIs,
 * and lifecycle coordinator.
 * Rule: Outer modules (SHARED_LIB, Strategies, UI Pages) MUST import via
 * `@/DATA_HUB` or `../DATA_HUB`.
 * ============================================================================
 */

// 01–02. Configuration, Timeout, Retry Budget & Shared Deduplicated Cache
export * from './API_CONFIG';
export * from './REQUEST_CACHE';

// 03–07. Domain Types & Single-Source Master Registries
export * from './MARKET_TYPES';
export * from './MASTER_INDICES';
export * from './MASTER_SECTORS';
export * from './MASTER_STOCKS';
export * from './UNIVERSE_STORE';

// 08–10. Live Spot Quotes, SSE Stream & ATM/1-ITM Option Premiums
export * from './QUOTES_API';
export * from './SSE_STREAM';
export {
  type AtmDriftReport,
  type AtmApiStatus,
  optionsAtmApi,
  getAtmPremium,
  getAtmQuote,
  getAllAtmQuotes,
  fetchAtmQuotes,
  detectAtmDrift,
  refreshIfAtmDrifted,
  startAtmPolling,
  stopAtmPolling,
  subscribeAtmUpdates,
  subscribeSymbolAtm,
} from './OPTIONS_ATM_API';

// 11–14. Option Chain Schema-1 Parser, Strike Matrix Indexer & Shared Service
export * from './OPTION_CHAIN_TYPES';
export * from './OPTION_CHAIN_PARSER';
export * from './STRIKE_MATRIX_INDEXER';
export { optionChainService } from './OPTION_CHAIN_SERVICE';

// 15–16. Spot Candles REST API & Shared Ring-Buffer Candle Cache
export * from './CANDLES_API';
export * from './CANDLE_CACHE';

// 17–18. Reactive Zustand Store & Central Lifecycle Coordinator
export {
  type MarketSourceMode,
  useMarketStore,
  canonicalSymbol,
  getQuote,
  useQuote,
  useQuoteLtp,
  useQuoteChangePct,
  useQuoteChangePts,
  useQuotesBySymbols,
  useFocusSymbol,
  useConnectionStatus,
  useConnectionError,
  useLastTickAt,
  useLiveQuoteCount,
  useMarketSource,
  useActiveChart,
} from './MARKET_STORE';
export * from './DATA_HUB_COORDINATOR';