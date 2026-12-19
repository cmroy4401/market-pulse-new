// src/DATA_HUB/index.ts

// Configuration and shared request cache
export * from './API_CONFIG';
export * from './REQUEST_CACHE';

// Market types, master registries and universe
export * from './MARKET_TYPES';
export * from './MASTER_INDICES';
export * from './MASTER_SECTORS';
export * from './MASTER_STOCKS';
export * from './UNIVERSE_STORE';

// Quotes, SSE and ATM options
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

// Option-chain contracts, parser, indexer and service
export * from './OPTION_CHAIN_TYPES';
export * from './OPTION_CHAIN_PARSER';
export * from './STRIKE_MATRIX_INDEXER';

export { optionChainService } from './OPTION_CHAIN_SERVICE';

export type {
  OptionChainServiceDiagnostics,
} from './OPTION_CHAIN_SERVICE';

// Candle API and cache
export * from './CANDLES_API';
export * from './CANDLE_CACHE';

// Market store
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

// Lifecycle coordinator
export * from './DATA_HUB_COORDINATOR';