// src/types/market.types.ts

export type BuildupType =
  | 'Long Buildup'
  | 'Short Buildup'
  | 'Short Covering'
  | 'Long Unwinding'
  | 'Neutral';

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
}

export type ConnectionStatus =
  | 'connected'
  | 'connecting'
  | 'disconnected'
  | 'error'
  | 'no-token';

export interface ActiveChartItem {
  name: string;
  symbol: string;
  exchange?: string;
  instrumentKey?: string;
  isIndex?: boolean;
}