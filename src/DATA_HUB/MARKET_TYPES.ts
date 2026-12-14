// src/DATA_HUB/MARKET_TYPES.ts

/**
 * ============================================================================
 * CENTRAL MARKET DOMAIN TYPE CONTRACTS
 * Single Responsibility: Pure TypeScript interfaces & discriminated unions for
 * Spot Quotes, Master Instruments/Sectors, Connection Telemetry, Real Options,
 * and Session Clock Injection.
 * Benchmarked: OpenBB EquityQuote + QuantConnect Lean OptionContract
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
 * Normalized Live Spot Quote Snapshot (100% Spot Price & Real Market Data).
 * Benchmarked against CCXT Ticker & OpenBB EquityQuote standards:
 * carries precomputed `changePts` (rupees delta) alongside `changePct`.
 */
export interface Quote {
  symbol: string;
  ltp: number;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  changePct: number;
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
 * Single Canonical Live ATM & 1-Step ITM Option Record from /api/options/atm.
 * Synced 1:1 with server/providers/upstox.mjs refreshAtmOptionPremiums().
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
 * Verified Real Option Leg Snapshot (Zero Guessed Premiums, Zero Fake Deltas).
 * Benchmarked: QuantConnect Lean & OpenBB (carries Delta, Gamma, Theta, Vega).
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
 * Full Master Catalogue Instrument with verified F&O lot size, optional strike step, and sector link.
 */
export interface MasterInstrument extends InstrumentInfo {
  readonly lot: number;
  readonly strikeStep?: number;
  readonly sectorId?: string;
  readonly sectorName?: string;
  readonly baskets?: readonly string[];
}

/**
 * Canonical NSE Sector Definition linking official Sectoral Index to F&O constituent stocks.
 */
export interface MasterSector {
  readonly id: string;
  readonly name: string;
  readonly fullName: string;
  readonly indexSymbol?: string;
  readonly secondaryIndexSymbols?: readonly string[];
  readonly stockSymbols: readonly string[];
}