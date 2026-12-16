// src/STRATEGIES_LIB/MARKET_PROFILE_TPO/INITIAL_BALANCE_EXT.ts

import type { LabCandle } from '../CORE/FEATURE_BUILDER';
import { marketParts, MARKET_OPEN_MINUTE } from '../../SHARED_LIB/SESSION';

/**
 * ============================================================================
 * INITIAL BALANCE (IB) & RANGE EXTENSION ENGINE (MARKET PROFILE ENHANCEMENT)
 * Single Responsibility: Computes morning Initial Balance (IB High / IB Low),
 * 1.5x / 2.0x IB Range Extension levels, Narrow vs Wide IB Width regime, and
 * breakout/double-distribution extension status without drawing trade boxes.
 * Benchmarked: py-market-profile & awesome-institutional-trading.
 * 100% Real Candle Data. Zero Fake Fallbacks. Zero UI.
 * ============================================================================
 */

export type IbWindowMinutes = 30 | 60;

export type IbWidthRegime =
  | 'NARROW_TREND_WATCH'
  | 'NORMAL'
  | 'WIDE_ROTATIONAL'
  | 'UNAVAILABLE';

export type IbExtensionState =
  | 'IB_FORMING'
  | 'INSIDE_IB'
  | 'EXTENDED_UP'
  | 'EXTENDED_DOWN'
  | 'DOUBLE_SIDE_EXPANSION'
  | 'IB_UNAVAILABLE';

export interface InitialBalanceReport {
  readonly symbol: string;
  readonly dateKey: string | null;
  readonly ibMinutes: IbWindowMinutes;
  readonly locked: boolean;
  readonly ibHigh: number | null;
  readonly ibLow: number | null;
  readonly ibMid: number | null;
  readonly ibRange: number | null;
  readonly ibWidthPct: number | null;
  readonly ext15Up: number | null;
  readonly ext20Up: number | null;
  readonly ext15Dn: number | null;
  readonly ext20Dn: number | null;
  readonly widthRegime: IbWidthRegime;
  readonly extensionState: IbExtensionState;
  readonly description: string;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Computes Initial Balance (09:15-09:45 or 09:15-10:15 IST) & Range Extensions
 * for the latest trading session present in the supplied candle array.
 */
export function calculateInitialBalanceExtensions(
  symbol: string,
  candles: LabCandle[],
  ibMinutes: IbWindowMinutes = 30
): InitialBalanceReport {
  const cleanSym = symbol.toUpperCase().trim();
  const emptyReport = (
    dateKey: string | null,
    description: string
  ): InitialBalanceReport => ({
    symbol: cleanSym,
    dateKey,
    ibMinutes,
    locked: false,
    ibHigh: null,
    ibLow: null,
    ibMid: null,
    ibRange: null,
    ibWidthPct: null,
    ext15Up: null,
    ext20Up: null,
    ext15Dn: null,
    ext20Dn: null,
    widthRegime: 'UNAVAILABLE',
    extensionState: 'IB_UNAVAILABLE',
    description,
  });

  if (!candles || candles.length === 0) {
    return emptyReport(null, 'No candles available for Initial Balance');
  }

  // Resolve latest trading session date present in candles
  let latestDateKey = '';
  for (let i = candles.length - 1; i >= 0; i--) {
    const c = candles[i];
    if (!Number.isFinite(c.time) || !(c.close > 0)) continue;
    const ms = c.time > 1e12 ? c.time : c.time * 1000;
    latestDateKey = marketParts(ms).dateKey;
    break;
  }

  if (!latestDateKey) {
    return emptyReport(null, 'Invalid candle timestamps');
  }

  const ibEndMin = MARKET_OPEN_MINUTE + ibMinutes;
  const sessionCandles: Array<{ c: LabCandle; minOfDay: number }> = [];

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (!Number.isFinite(c.time) || !(c.high > 0) || !(c.low > 0)) continue;
    const ms = c.time > 1e12 ? c.time : c.time * 1000;
    const parts = marketParts(ms);
    if (parts.dateKey === latestDateKey) {
      sessionCandles.push({ c, minOfDay: parts.minuteOfDay });
    }
  }

  if (sessionCandles.length === 0) {
    return emptyReport(latestDateKey, 'No session candles found');
  }

  let rawHigh = -Infinity;
  let rawLow = Infinity;
  let ibBarCount = 0;

  for (let i = 0; i < sessionCandles.length; i++) {
    const { c, minOfDay } = sessionCandles[i];
    if (minOfDay >= MARKET_OPEN_MINUTE && minOfDay < ibEndMin) {
      if (c.high > rawHigh) rawHigh = c.high;
      if (c.low < rawLow) rawLow = c.low;
      ibBarCount += 1;
    }
  }

  // Zero Fake Data guard: never fabricate IB from midday candles if morning IB window is absent
  if (ibBarCount === 0 || rawHigh === -Infinity || rawLow === Infinity) {
    return emptyReport(
      latestDateKey,
      `Morning IB (${ibMinutes}m) candles unavailable — no synthetic IB used`
    );
  }

  const ibHigh = round2(rawHigh);
  const ibLow = round2(rawLow);
  const ibMid = round2((ibHigh + ibLow) / 2);
  const ibRange = round2(Math.max(0, ibHigh - ibLow));
  const ibWidthPct = ibMid > 0 ? round2((ibRange / ibMid) * 100) : 0;

  const ext15Up = round2(ibHigh + ibRange * 0.5);
  const ext20Up = round2(ibHigh + ibRange * 1.0);
  const ext15Dn = round2(Math.max(0.05, ibLow - ibRange * 0.5));
  const ext20Dn = round2(Math.max(0.05, ibLow - ibRange * 1.0));

  const nowParts = marketParts(Date.now());
  const isToday = latestDateKey === nowParts.dateKey;
  const locked = !isToday || nowParts.minuteOfDay >= ibEndMin;

  let widthRegime: IbWidthRegime = 'NORMAL';
  if (ibWidthPct < 0.45) {
    widthRegime = 'NARROW_TREND_WATCH';
  } else if (ibWidthPct > 1.0) {
    widthRegime = 'WIDE_ROTATIONAL';
  }

  if (!locked) {
    return {
      symbol: cleanSym,
      dateKey: latestDateKey,
      ibMinutes,
      locked: false,
      ibHigh,
      ibLow,
      ibMid,
      ibRange,
      ibWidthPct,
      ext15Up,
      ext20Up,
      ext15Dn,
      ext20Dn,
      widthRegime,
      extensionState: 'IB_FORMING',
      description: `IB Forming [${ibLow}–${ibHigh}] (${ibWidthPct}%) · Locks @ ${
        ibMinutes === 30 ? '09:45' : '10:15'
      } IST`,
    };
  }

  let extendedUp = false;
  let extendedDn = false;
  for (let i = 0; i < sessionCandles.length; i++) {
    const { c, minOfDay } = sessionCandles[i];
    if (minOfDay < ibEndMin) continue;
    if (c.close > ibHigh) extendedUp = true;
    if (c.close < ibLow) extendedDn = true;
  }

  const lastClose = sessionCandles[sessionCandles.length - 1].c.close;
  let extensionState: IbExtensionState = 'INSIDE_IB';

  if (extendedUp && extendedDn) {
    extensionState = 'DOUBLE_SIDE_EXPANSION';
  } else if (extendedUp) {
    extensionState = 'EXTENDED_UP';
  } else if (extendedDn) {
    extensionState = 'EXTENDED_DOWN';
  }

  let description: string;
  if (extensionState === 'EXTENDED_UP') {
    description = `IB Extended Up ↑ (${ibHigh} broken, Spot ${round2(
      lastClose
    )}) · Next Ext 1.5x ${ext15Up} / 2x ${ext20Up}`;
  } else if (extensionState === 'EXTENDED_DOWN') {
    description = `IB Extended Down ↓ (${ibLow} broken, Spot ${round2(
      lastClose
    )}) · Next Ext 1.5x ${ext15Dn} / 2x ${ext20Dn}`;
  } else if (extensionState === 'DOUBLE_SIDE_EXPANSION') {
    description = `Double-Side IB Expansion [${ibLow}–${ibHigh}] · Volatile Two-Way Session`;
  } else {
    description = `Inside IB [${ibLow}–${ibHigh}] (${ibWidthPct}% · ${
      widthRegime === 'NARROW_TREND_WATCH'
        ? 'Narrow IB: Breakout Watch'
        : widthRegime === 'WIDE_ROTATIONAL'
          ? 'Wide IB: Rotational'
          : 'Normal Width'
    })`;
  }

  return {
    symbol: cleanSym,
    dateKey: latestDateKey,
    ibMinutes,
    locked: true,
    ibHigh,
    ibLow,
    ibMid,
    ibRange,
    ibWidthPct,
    ext15Up,
    ext20Up,
    ext15Dn,
    ext20Dn,
    widthRegime,
    extensionState,
    description,
  };
}