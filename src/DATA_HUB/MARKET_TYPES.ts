// src/DATA_HUB/MARKET_TYPES.ts

/**
 * ============================================================================
 * CENTRAL MARKET DOMAIN TYPE CONTRACTS
 * ============================================================================
 * Type contracts only. Runtime validation belongs to DATA_HUB services.
 *
 * Single Responsibility: Pure TypeScript interfaces & discriminated unions for
 * Spot Quotes, Master Instruments/Sectors, Connection Telemetry, Real Options,
 * and Session Clock Injection.
 *
 * Zero runtime logic, zero UI, zero network fetch, zero `any`.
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
 * Existing normalized spot quote contract used by current consumers.
 * Numeric fields do not express unavailable values. Some existing consumers
 * currently use zero as a fallback; migrate those consumers before changing
 * this interface to nullable fields. See ServerSpotQuote for the wire shape.
 */
export interface Quote {
  symbol: string;
  ltp: number;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  changePct: number;
  /** False means the numeric changePct is a legacy fallback, not market data. */
  changePctAvailable?: boolean;
  /** False means the numeric prevClose is a legacy fallback, not market data. */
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
}

/**
 * A number reported by the server may be missing or explicitly null.
 * Do not convert null/undefined to zero without an explicit display policy.
 */
export type NullableMarketNumber = number | null;

/**
 * Expected spot quote values before runtime validation/normalization.
 * Optional fields accommodate partial payloads; actual untrusted HTTP/SSE
 * input must still be parsed from unknown and checked for finite numbers.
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
}

/**
 * Server option-premium values may be absent or null when a leg is missing.
 * This wire shape is not proof that a quote is live, fresh or valid.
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
 * Canonical store source mode (synced across MARKET_STORE & Header badges).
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

export type OptionSide = 'CE' | 'PE';
export type OptionSelectionMode = 'ITM1' | 'ATM';

export type OptionLegSource =
  | 'chain+live'
  | 'chain'
  | 'live-atm'
  | 'unavailable';

/**
 * Existing normalized ATM & 1-step ITM option record for DATA_HUB consumers.
 * The server may send missing/null legs; see ServerAtmOptionRecord for its
 * expected wire shape. The consuming service must validate freshness.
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
 * Option leg snapshot contract. Real values and freshness require runtime checks.
 * May carry Delta, Gamma, Theta, Vega and liquidity metadata:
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

/**
 * Base static instrument identity (Indices & F&O Stocks).
 */
export interface InstrumentInfo {
  readonly symbol: string;
  readonly name: string;
  readonly instrumentKey: string;
  readonly isIndex?: boolean;
}

/**
 * Catalogue instrument with lot, optional strike step and sector link.
 * This type alone does not verify lot size or source freshness.
 */
export interface MasterInstrument extends InstrumentInfo {
  readonly lot: number;
  readonly strikeStep?: number;
  readonly sectorId?: string;
  readonly sectorName?: string;
  readonly baskets?: readonly string[];
}

/**
 * Application sector definition and related index display metadata.
 * stockSymbols are application grouping data, not proof of official index membership.
 */
export interface MasterSector {
  readonly id: string;
  readonly name: string;
  readonly fullName: string;
  readonly indexSymbol?: string;
  readonly secondaryIndexSymbols?: readonly string[];
  readonly stockSymbols: readonly string[];
}