// src/DATA_HUB/MARKET_TYPES.ts

/**
 * 4 Institutional Derivative & Spot Buildup States
 */
export type BuildupType =
  | 'Long Buildup'
  | 'Short Buildup'
  | 'Short Covering'
  | 'Long Unwinding'
  | 'Neutral';

/**
 * Core Live Quote Snapshot (100% Spot Price & Real Option Chain metrics)
 */
export interface Quote {
  symbol: string;
  ltp: number;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  changePct: number;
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
 * Real-time SSE / WebSocket Connection States
 */
export type ConnectionStatus =
  | 'connected'
  | 'connecting'
  | 'disconnected'
  | 'error'
  | 'no-token';

export type MarketSource = 'real' | 'disconnected';

/**
 * Parameters for launching the Chart Page popup or inline view
 */
export interface ActiveChartItem {
  name: string;
  symbol: string;
  exchange?: string;
  instrumentKey?: string;
  isIndex?: boolean;
}

export interface IndexModalItem {
  name: string;
  symbol: string;
  url: string;
}

/**
 * Live ATM / 1-ITM Option Leg Payload from /api/options/atm
 */
export interface AtmOptionPremium {
  strike: number;
  expiry: number;
  ceKey: string;
  peKey: string;
  ceLtp: number;
  peLtp: number;
  updatedAt: number;
}

export interface LiveAtmExtended extends AtmOptionPremium {
  ceBid?: number;
  ceAsk?: number;
  peBid?: number;
  peAsk?: number;
  itmCeStrike?: number;
  itmCeLtp?: number;
  itmCeBid?: number;
  itmCeAsk?: number;
  itmPeStrike?: number;
  itmPeLtp?: number;
  itmPeBid?: number;
  itmPeAsk?: number;
}

/**
 * Verified Real Option Contract Snapshot (Zero Guessed Premiums).
 * - Index: 1-Step ITM (strict protection + volume)
 * - Stock: ATM (nearest strike)
 */
export interface OptionLegSnapshot {
  symbol: string;
  side: 'CE' | 'PE';
  isIndex: boolean;
  selectionMode: 'ITM1' | 'ATM';
  strike: number;
  expiry: string | null;
  ltp: number;
  bid: number;
  ask: number;
  spreadPct: number | null;
  delta: number | null;
  iv: number | null;
  oi: number;
  putWallStrike: number | null;
  callWallStrike: number | null;
  pcr: number | null;
  liquid: boolean;
  liquidityWarning: string | null;
  hasLiveData: boolean;
  source: 'chain+live' | 'chain' | 'live-atm' | 'unavailable';
}

/**
 * Static Instrument Definition (Indices & F&O Stocks)
 */
export interface InstrumentInfo {
  symbol: string;
  name: string;
  instrumentKey: string;
  isIndex?: boolean;
}

/**
 * Full Catalogue & Runtime Instrument
 */
export interface MasterInstrument extends InstrumentInfo {
  lot: number;
  sectorId?: string;
  sectorName?: string;
  baskets?: string[];
}