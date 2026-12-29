// src/features/market-flow/marketTabBridge.ts
/**
 * Market Tab Data Bridge (STEP 10):
 * Central thin adapter connecting the legacy Order Flow / Market Tab modules
 * (`src/pages/market/`, `src/features/market-flow/`, `src/features/options-scanner/`)
 * cleanly to the upgraded `DATA_HUB` and `SHARED_LIB` barrels — zero legacy imports.
 */
import React from 'react';
import {
  fetchHistoricalCandles,
  fetchIntradayCandles,
  resolveUniverseKey,
  type SpotCandle,
} from '@/DATA_HUB';
import {
  MARKET_SESSION_BOUNDS,
  StockLogoBadge,
  formatExpiryLabel,
  getLastCompletedTradingDay,
  getSessionBoundsMs,
  isMarketOpen,
  marketParts,
} from '@/SHARED_LIB';

// ── Session helpers (replaces @/lib/marketSession wrappers) ──
export const MARKET_OPEN_MINUTE = MARKET_SESSION_BOUNDS.CONTINUOUS_OPEN_MIN;

export function isMarketSessionTime(input: number | Date = Date.now()): boolean {
  return isMarketOpen(input);
}

export function getLatestTradingSessionDate(now: Date = new Date()): string {
  return getLastCompletedTradingDay(now);
}

export function marketCloseMinuteFor(input: number | Date = Date.now()): number {
  const dateKey = marketParts(input).dateKey;
  const bounds = getSessionBoundsMs(dateKey);
  if (bounds.closeMs !== null && Number.isFinite(bounds.closeMs)) {
    return marketParts(bounds.closeMs).minuteOfDay;
  }
  return MARKET_SESSION_BOUNDS.CONTINUOUS_CLOSE_MIN;
}

export function marketSessionBounds(input: number | Date = Date.now()): {
  readonly open: number;
  readonly close: number;
} {
  const dateKey = marketParts(input).dateKey;
  const bounds = getSessionBoundsMs(dateKey);
  const open =
    bounds.openMs ??
    bounds.istDayStartMs + MARKET_SESSION_BOUNDS.CONTINUOUS_OPEN_MIN * 60_000;
  const close =
    bounds.closeMs ??
    bounds.istDayStartMs + MARKET_SESSION_BOUNDS.CONTINUOUS_CLOSE_MIN * 60_000;
  return { open, close };
}

// ── Expiry formatting (replaces @/components/common/expiryDisplay) ──
export function expiryDisplay(
  expiry: string,
  asOf?: number | null,
): { readonly label: string; readonly days: number | null } {
  const label = formatExpiryLabel(expiry);
  if (!expiry || label === '—') {
    return { label: expiry || '—', days: null };
  }
  const tape =
    asOf && Number.isFinite(asOf) ? (asOf < 1e12 ? asOf * 1000 : asOf) : null;
  const days =
    tape === null
      ? null
      : Math.max(
          0,
          Math.round(
            (Date.parse(expiry) - Date.parse(marketParts(tape).dateKey)) /
              86_400_000,
          ),
        );
  return { label, days };
}

// ── Build-up classifier (replaces @/lib/buildUp) ──
export type BuildUp =
  | 'LONG_BUILD'
  | 'SHORT_BUILD'
  | 'SHORT_COVER'
  | 'LONG_UNWIND'
  | 'NEUTRAL';

export type BuildUpWindow = '1m' | '5m' | '15m' | '1h' | '1d';

type BuildUpTimeframe = BuildUpWindow | 'live';

const BUILD_UP_NOISE_FLOOR: Readonly<
  Record<BuildUpTimeframe, { readonly oiPct: number; readonly pricePct: number }>
> = Object.freeze({
  '1m': { oiPct: 0.5, pricePct: 1.0 },
  '5m': { oiPct: 1.0, pricePct: 0.5 },
  '15m': { oiPct: 1.0, pricePct: 0.5 },
  '1h': { oiPct: 2, pricePct: 0.5 },
  '1d': { oiPct: 2, pricePct: 0.5 },
  live: { oiPct: 2, pricePct: 0.5 },
});

export function classify(
  priceChg: number,
  oiChg: number,
  oiChgPct: number,
  prevOi?: number,
  timeframe: BuildUpTimeframe = 'live',
  priceChgPct?: number,
): BuildUp {
  if (prevOi === 0 && oiChg > 0) {
    if (priceChg > 0) return 'LONG_BUILD';
    if (priceChg < 0) return 'SHORT_BUILD';
    return 'NEUTRAL';
  }
  const havePct = typeof priceChgPct === 'number' && Number.isFinite(priceChgPct);
  const priceMetric = havePct ? Math.abs(priceChgPct) : Math.abs(priceChg);
  const floor = BUILD_UP_NOISE_FLOOR[timeframe];
  if (Math.abs(oiChgPct) < floor.oiPct || priceMetric < floor.pricePct) {
    return 'NEUTRAL';
  }
  if (priceChg > 0 && oiChg > 0) return 'LONG_BUILD';
  if (priceChg < 0 && oiChg > 0) return 'SHORT_BUILD';
  if (priceChg > 0 && oiChg < 0) return 'SHORT_COVER';
  if (priceChg < 0 && oiChg < 0) return 'LONG_UNWIND';
  return 'NEUTRAL';
}

// ── Logo mark wrapper (replaces @/components/common/SymbolMark) ──
export interface SymbolMarkProps {
  readonly symbol: string;
  readonly kind?: 'index' | 'stock' | string;
  readonly size?: number;
  readonly showTitle?: boolean;
  readonly className?: string;
}

export const SymbolMark: React.FC<SymbolMarkProps> = React.memo(
  ({ symbol, size = 18, showTitle = false, className }) =>
    React.createElement(StockLogoBadge, {
      symbol,
      size,
      rounded: 'full',
      showTitle,
      decorative: !showTitle,
      className,
    }),
);
SymbolMark.displayName = 'SymbolMark';

// ── Universe key & candle adapters (replaces @/data/instruments + @/services/candleApi) ──
export function resolveMarketTabInstrumentKey(symbol: string): string | null {
  const clean = symbol.trim().toUpperCase();
  if (clean === 'NIFTY') return 'NSE_INDEX|Nifty 50';
  if (clean === 'BANKNIFTY') return 'NSE_INDEX|Nifty Bank';
  if (clean === 'FINNIFTY') return 'NSE_INDEX|Nifty Fin Service';
  if (clean === 'MIDCPNIFTY') return 'NSE_INDEX|NIFTY MID SELECT';
  if (clean === 'SENSEX') return 'BSE_INDEX|SENSEX';
  return resolveUniverseKey(clean);
}

function spotCandlesToTuples(candles: readonly SpotCandle[]): unknown[] {
  return candles.map((c) => [c.time, c.open, c.high, c.low, c.close, c.volume ?? 0]);
}

export async function fetchTabIntradayCandles(
  symbol: string,
  signal?: AbortSignal,
): Promise<{ readonly ok: boolean; readonly candles: unknown[] }> {
  try {
    const res = await fetchIntradayCandles(symbol, { interval: '1m', signal });
    return { ok: res.candles.length > 0, candles: spotCandlesToTuples(res.candles) };
  } catch {
    return { ok: false, candles: [] };
  }
}

export async function fetchTabHistoryCandles(
  symbol: string,
  toDate: string,
  fromDate: string,
  signal?: AbortSignal,
): Promise<{ readonly ok: boolean; readonly candles: unknown[] }> {
  try {
    const res = await fetchHistoricalCandles(symbol, {
      interval: '1m',
      to: toDate,
      from: fromDate,
      signal,
    });
    return { ok: res.candles.length > 0, candles: spotCandlesToTuples(res.candles) };
  } catch {
    return { ok: false, candles: [] };
  }
}

// ── Decoupled chart-open event (replaces legacy useMarketStore.getState().openChart) ──
export function emitOpenChart(symbol: string, name?: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('sp:open-chart', { detail: { symbol, name: name ?? symbol } }),
  );
}
