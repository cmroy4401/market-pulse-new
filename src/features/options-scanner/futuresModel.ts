import { SCAN_WINDOW_MINUTES, SCAN_WINDOW_TOLERANCE_MS, type ScanWindow } from './contractScanModel';

interface FuturesCandle { at: number; close: number; oi: number }

export interface FuturesSeries {
  symbol: string;
  contractDate: string;
  months: string[];
  prevClose: number | null;
  prevOi: number | null;
  candles: FuturesCandle[];
}

export interface FuturesMonth { date: string; prevClose: number | null; prevOi: number | null; candles: FuturesCandle[] }

export function combineMonths(symbol: string, months: readonly FuturesMonth[]): FuturesSeries | null {
  const near = months[0];
  if (!near) return null;
  const others = months.slice(1).map(month => ({ ...month, cursor: -1 }));
  const candles = near.candles.map(candle => {
    let oi = candle.oi;
    for (const month of others) {
      while (month.cursor + 1 < month.candles.length && month.candles[month.cursor + 1].at <= candle.at) month.cursor++;
      oi += month.cursor >= 0 ? month.candles[month.cursor].oi : month.prevOi ?? 0;
    }
    return { at: candle.at, close: candle.close, oi };
  });
  const prevOi = near.prevOi == null ? null : months.reduce((sum, month) => sum + (month.prevOi ?? 0), 0);
  return { symbol, contractDate: near.date, months: months.map(month => month.date), prevClose: near.prevClose, prevOi, candles };
}

export type FuturesBuildUp = 'LONG_BUILD' | 'SHORT_BUILD' | 'SHORT_COVER' | 'LONG_UNWIND' | 'NEUTRAL';

export interface FuturesReading {
  contractDate: string;
  months: string[];
  price: number;
  priceFrom: number;
  priceChange: number;
  priceChangePct: number;
  oi: number;
  oiFrom: number;
  oiChange: number;
  oiChangePct: number | null;
  from: number | null;
  to: number;
  buildUp: FuturesBuildUp;
}

export function futuresBuildUp(priceChange: number, oiChange: number): FuturesBuildUp {
  if (!(Math.abs(priceChange) > 1e-9) || !(Math.abs(oiChange) > 0)) return 'NEUTRAL';
  if (priceChange > 0) return oiChange > 0 ? 'LONG_BUILD' : 'SHORT_COVER';
  return oiChange > 0 ? 'SHORT_BUILD' : 'LONG_UNWIND';
}

const MINUTE = 60_000;

export function readFuturesWindow(series: FuturesSeries, window: ScanWindow): FuturesReading | null {
  const last = series.candles.at(-1);
  if (!last || !(last.close > 0)) return null;
  const to = last.at + MINUTE;
  let priceFrom: number | null = null;
  let oiFrom: number | null = null;
  let from: number | null = null;
  if (window === 'day') {
    priceFrom = series.prevClose;
    oiFrom = series.prevOi;
  } else {
    const target = to - SCAN_WINDOW_MINUTES[window] * MINUTE;
    let best: FuturesCandle | null = null;
    for (const candle of series.candles) {
      const end = candle.at + MINUTE;
      if (end >= to) continue;
      if (!best || Math.abs(end - target) < Math.abs(best.at + MINUTE - target)) best = candle;
    }
    if (best && Math.abs(best.at + MINUTE - target) <= SCAN_WINDOW_TOLERANCE_MS[window]) {
      priceFrom = best.close; oiFrom = best.oi; from = best.at + MINUTE;
    }
  }
  if (priceFrom == null || !(priceFrom > 0) || oiFrom == null || !(oiFrom >= 0)) return null;
  const priceChange = last.close - priceFrom;
  const oiChange = last.oi - oiFrom;
  return {
    contractDate: series.contractDate, months: series.months,
    price: last.close, priceFrom, priceChange, priceChangePct: priceChange / priceFrom * 100,
    oi: last.oi, oiFrom, oiChange, oiChangePct: oiFrom > 0 ? oiChange / oiFrom * 100 : null,
    from, to, buildUp: futuresBuildUp(priceChange, oiChange),
  };
}
