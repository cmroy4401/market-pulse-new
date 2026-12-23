// src/DATA_HUB/MARKET_TYPES.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/MARKET_TYPES.ts — STEP 01 (FILE 03/19)
 * CENTRAL MARKET DOMAIN TYPE CONTRACTS & BACKEND WIRE SCHEMAS
 * ============================================================================
 *
 * Single Responsibility:
 *   Define pure, strictly typed TypeScript interfaces, literal unions, and
 *   wire-to-internal domain contracts shared across all Stock Pulse modules:
 *     - Session clock injection predicate.
 *     - Spot Quote wire shape (ServerSpotQuote) & normalized Quote model
 *       (including server-parity updatedAt timestamp).
 *     - Live SSE connection & store source lifecycle unions.
 *     - Real ATM / 1-Step ITM Option records & OptionLegSnapshot contracts.
 *     - Backend FLOW_ENGINE.mjs institutional analytics contracts (Dealer GEX,
 *       Zero-Gamma Flip, OI Walls, Max Pain, PCR, ATM Drift & Straddle %).
 *     - Spot-only 6-column Candle tuples (CANDLES.mjs) & News Feed contracts
 *       (NEWS_FEED.mjs).
 *     - Master Instrument & Sector taxonomy contracts.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  None (pure type definitions only; zero runtime logic)
 *   - Exports: SessionActivePredicate, BuildupType, NullableMarketNumber,
 *              Quote, ServerSpotQuote, ServerAtmOptionRecord, ConnectionStatus,
 *              MarketSource, ActiveChartItem, OptionSide, OptionSelectionMode,
 *              OptionLegSource, AtmOptionRecord, LiveAtmExtended,
 *              AtmOptionPremium, OptionLegSnapshot, GexRegime, OiWallLevel,
 *              PcrMetrics, OiWallsSnapshot, GexSnapshot, AtmDriftSnapshot,
 *              SeriesAnalyticsSnapshot, SpotCandleTuple, SpotCandleObject,
 *              NewsCategory, NewsHeadline, InstrumentCategory, InstrumentInfo,
 *              MasterInstrument, MasterSector
 *   - State:   Zero runtime state, zero UI, zero network fetch, zero `any`.
 *
 * Connected Modules:
 *   - Imports: None (pure leaf contract module)
 *   - Used by: MASTER_INDICES.ts, MASTER_SECTORS.ts, MASTER_STOCKS.ts,
 *              UNIVERSE_STORE.ts, QUOTES_API.ts, SSE_STREAM.ts,
 *              OPTIONS_ATM_API.ts, OPTION_CHAIN_SERVICE.ts, CANDLE_CACHE.ts,
 *              MARKET_STORE.ts, DATA_HUB_COORDINATOR.ts, and all UI tabs
 * ============================================================================
 */

/**
 * Injects an external exchange-session clock (e.g. SHARED_LIB `isMarketSessionTime`)
 * into DATA_HUB pollers, streams, and candle buffers without circular imports.
 */
export type SessionActivePredicate = (nowMs: number) => boolean;

/**
 * Institutional Price + Open Interest buildup classifications.
 */
export type BuildupType =
  | 'Long Buildup'
  | 'Short Buildup'
  | 'Short Covering'
  | 'Long Unwinding'
  | 'Neutral';

/**
 * Numeric value reported by the server that may be absent or explicitly null.
 * Never coerce null/undefined to zero without an explicit display policy.
 */
export type NullableMarketNumber = number | null;

/**
 * Normalized spot quote contract used across DATA_HUB and UI consumers.
 * `changePctAvailable` and `prevCloseAvailable` flag whether numeric values
 * came from verified market data vs legacy numeric fallback.
 */
export interface Quote {
  symbol: string;
  ltp: number;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  changePct: number;
  /** False means numeric changePct is a legacy fallback, not market data. */
  changePctAvailable?: boolean;
  /** False means numeric prevClose is a legacy fallback, not market data. */
  prevCloseAvailable?: boolean;
  changePts?: number;
  volume: number;
  vwap?: number;
  oi?: number;
  prevOi?: number;
  oiChangePct?: number;
  avgVolume?: number;
  volumeSurgeRatio?: number;
  buildup?: BuildupType;
  lastTradeAt?: number;
  /** Server-side normalization timestamp (epoch ms) matching MARKET_FILE.mjs. */
  updatedAt?: number;
}

/**
 * Expected raw spot quote wire shape before runtime validation/normalization.
 */
export interface ServerSpotQuote {
  symbol?: string;
  ltp?: NullableMarketNumber;
  open?: NullableMarketNumber;
  high?: NullableMarketNumber;
  low?: NullableMarketNumber;
  prevClose?: NullableMarketNumber;
  changePct?: NullableMarketNumber;
  changePts?: NullableMarketNumber;
  volume?: NullableMarketNumber;
  vwap?: NullableMarketNumber;
  oi?: NullableMarketNumber;
  prevOi?: NullableMarketNumber;
  oiChangePct?: NullableMarketNumber;
  avgVolume?: NullableMarketNumber;
  volumeSurgeRatio?: NullableMarketNumber;
  lastTradeAt?: NullableMarketNumber;
  updatedAt?: NullableMarketNumber;
}

/**
 * Expected raw ATM & 1-Step ITM option record wire shape from /api/options/atm.
 */
export interface ServerAtmOptionRecord {
  symbol?: string;
  strike?: NullableMarketNumber;
  expiry?: NullableMarketNumber;
  ceKey?: string;
  peKey?: string;
  ceLtp?: NullableMarketNumber;
  peLtp?: NullableMarketNumber;
  ceBid?: NullableMarketNumber;
  ceAsk?: NullableMarketNumber;
  ceOi?: NullableMarketNumber;
  peBid?: NullableMarketNumber;
  peAsk?: NullableMarketNumber;
  peOi?: NullableMarketNumber;
  itmCeStrike?: NullableMarketNumber;
  itmCeKey?: string;
  itmCeLtp?: NullableMarketNumber;
  itmCeBid?: NullableMarketNumber;
  itmCeAsk?: NullableMarketNumber;
  itmCeOi?: NullableMarketNumber;
  itmPeStrike?: NullableMarketNumber;
  itmPeKey?: string;
  itmPeLtp?: NullableMarketNumber;
  itmPeBid?: NullableMarketNumber;
  itmPeAsk?: NullableMarketNumber;
  itmPeOi?: NullableMarketNumber;
  updatedAt?: NullableMarketNumber;
}

/**
 * Live SSE / Backend feed lifecycle states.
 */
export type ConnectionStatus =
  | 'connected'
  | 'connecting'
  | 'disconnected'
  | 'error'
  | 'no-token';

/**
 * Canonical store source mode synced across MARKET_STORE and Header badges.
 */
export type MarketSource = 'live' | 'disconnected';

/**
 * Parameters for opening a Chart popup or focused symbol view.
 */
export interface ActiveChartItem {
  name: string;
  symbol: string;
  exchange?: string;
  instrumentKey?: string;
  isIndex?: boolean;
}
/** Option contract side. */
export type OptionSide = 'CE' | 'PE';

/** Option selection rule: 1-Step ITM for Indices, exact ATM for Stocks. */
export type OptionSelectionMode = 'ITM1' | 'ATM';

/** Provenance indicator for an OptionLegSnapshot price. */
export type OptionLegSource =
  | 'chain+live'
  | 'chain'
  | 'live-atm'
  | 'unavailable';

/**
 * Normalized ATM & 1-Step ITM option record cached by OPTIONS_ATM_API.
 */
export interface AtmOptionRecord {
  symbol: string;
  strike: number;
  expiry: number;
  ceKey: string;
  peKey: string;
  ceLtp: number;
  peLtp: number;
  ceBid?: number;
  ceAsk?: number;
  ceOi?: number;
  peBid?: number;
  peAsk?: number;
  peOi?: number;
  itmCeStrike?: number;
  itmCeKey?: string;
  itmCeLtp?: number;
  itmCeBid?: number;
  itmCeAsk?: number;
  itmCeOi?: number;
  itmPeStrike?: number;
  itmPeKey?: string;
  itmPeLtp?: number;
  itmPeBid?: number;
  itmPeAsk?: number;
  itmPeOi?: number;
  updatedAt: number;
}

export type LiveAtmExtended = AtmOptionRecord;
export type AtmOptionPremium = AtmOptionRecord;

/**
 * Real option leg snapshot consumed by strategies and option setup cards.
 * - Index: 1-Step ITM (ITM1)
 * - Stock: Exact ATM (ATM)
 */
export interface OptionLegSnapshot {
  symbol: string;
  side: OptionSide;
  isIndex: boolean;
  selectionMode: OptionSelectionMode;
  strike: number;
  expiry: string | null;
  ltp: number;
  bid: number;
  ask: number;
  spreadPct: number | null;
  delta: number | null;
  gamma?: number | null;
  theta?: number | null;
  vega?: number | null;
  iv: number | null;
  oi: number;
  prevOi: number | null;
  oiChangePct: number | null;
  volume: number;
  putWallStrike: number | null;
  callWallStrike: number | null;
  maxPainStrike: number | null;
  pcr: number | null;
  liquid: boolean;
  liquidityWarning: string | null;
  hasLiveData: boolean;
  updatedAt: number | null;
  source: OptionLegSource;
}

/** Dealer Gamma Exposure regime derived by FLOW_ENGINE.mjs. */
export type GexRegime = 'positive-gamma' | 'negative-gamma' | 'neutral' | null;

/** Single Open Interest resistance/support wall entry. */
export interface OiWallLevel {
  readonly strike: number;
  readonly oi: number;
  readonly oiChange: NullableMarketNumber;
}

/** Real Put-Call Ratio and aggregate chain OI/Volume totals. */
export interface PcrMetrics {
  readonly oi: NullableMarketNumber;
  readonly volume: NullableMarketNumber;
  readonly oiChange: NullableMarketNumber;
  readonly totalCallOi: number;
  readonly totalPutOi: number;
  readonly totalCallVolume: number;
  readonly totalPutVolume: number;
  readonly callOiChange: NullableMarketNumber;
  readonly putOiChange: NullableMarketNumber;
}

/** Top Call/Put OI walls and exact expiry Max Pain. */
export interface OiWallsSnapshot {
  readonly callWall: NullableMarketNumber;
  readonly callWallOi: NullableMarketNumber;
  readonly putWall: NullableMarketNumber;
  readonly putWallOi: NullableMarketNumber;
  readonly maxPain: NullableMarketNumber;
  readonly topCallStrikes: readonly OiWallLevel[];
  readonly topPutStrikes: readonly OiWallLevel[];
}

/** Dealer GEX and Zero-Gamma Flip strike (computed from real gamma only). */
export interface GexSnapshot {
  readonly netGex: NullableMarketNumber;
  readonly callGex: NullableMarketNumber;
  readonly putGex: NullableMarketNumber;
  readonly flipStrike: NullableMarketNumber;
  readonly regime: GexRegime;
}

/** Intraday ATM drift relative to session open and ATM straddle % of spot. */
export interface AtmDriftSnapshot {
  readonly openAtm: number;
  readonly currentAtm: number;
  readonly driftPts: number;
  readonly straddlePremium: NullableMarketNumber;
  readonly straddlePct: NullableMarketNumber;
}

/**
 * Full server-computed option-chain analytics for one underlying expiry,
 * matching server/ROUTES/MARKET.mjs (`/api/market/analytics`).
 */
export interface SeriesAnalyticsSnapshot {
  readonly symbol: string;
  readonly expiry: string;
  readonly spot: number;
  readonly pcr: PcrMetrics;
  readonly oiWalls: OiWallsSnapshot;
  readonly gex: GexSnapshot;
  readonly atmDrift: AtmDriftSnapshot;
}

/**
 * Canonical 6-column spot-only OHLCV tuple returned by CANDLES.mjs.
 * Format: [timestampMs, open, high, low, close, volume] (no Futures OI).
 */
export type SpotCandleTuple = readonly [
  number,
  number,
  number,
  number,
  number,
  NullableMarketNumber
];

/** Object projection of a spot-only OHLCV candle bar. */
export interface SpotCandleObject {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: NullableMarketNumber;
}

/** Corporate announcement & market news category matching NEWS_FEED.mjs. */
export type NewsCategory =
  | 'earnings'
  | 'dividend'
  | 'order-win'
  | 'regulatory'
  | 'block-deal'
  | 'm&a'
  | 'macro'
  | 'general';

/** Sanitized news headline contract matching /api/news responses. */
export interface NewsHeadline {
  readonly title: string;
  readonly source: string;
  readonly link: string;
  readonly time: number;
  readonly category: NewsCategory;
}

/** Instrument classification matching INSTRUMENTS.mjs. */
export type InstrumentCategory = 'core-index' | 'sector-index' | 'stock';

/** Base static instrument identity (Indices & F&O Stocks). */
export interface InstrumentInfo {
  readonly symbol: string;
  readonly name: string;
  readonly instrumentKey: string;
  readonly isIndex?: boolean;
}

/**
 * Catalogue instrument with lot size, optional strike step, and sector link.
 */
export interface MasterInstrument extends InstrumentInfo {
  readonly lot: number;
  readonly strikeStep?: number;
  readonly sectorId?: string;
  readonly sectorName?: string;
  readonly baskets?: readonly string[];
}

/**
 * Application sector definition and related benchmark index metadata.
 */
export interface MasterSector {
  readonly id: string;
  readonly name: string;
  readonly fullName: string;
  readonly indexSymbol?: string;
  readonly secondaryIndexSymbols?: readonly string[];
  readonly stockSymbols: readonly string[];
}
