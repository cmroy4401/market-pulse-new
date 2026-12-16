// src/STRATEGIES_LIB/MARKET_PROFILE_TPO/TPO_DISTRIBUTION_ENGINE.ts

import type { LabCandle } from '../CORE/FEATURE_BUILDER';
import { MARKET_OPEN_MINUTE, marketParts } from '../../SHARED_LIB/SESSION';
import { universeStore } from '../../DATA_HUB';

/**
 * ============================================================================
 * TPO (TIME PRICE OPPORTUNITY) DISTRIBUTION ENGINE
 * Single Responsibility: Calculates Market Profile TPO distribution across 30-min
 * bracket time slots (A-M), Initial Balance (IB High/Low), TPO POC, and Single
 * Print Tails without drawing trade boxes.
 * Benchmarked: py-market-profile & awesome-institutional-trading.
 * 100% Real Candle Data. Zero Fake IB Fallbacks. Zero UI. Zero External Links.
 * ============================================================================
 */

export interface TpoBin {
  price: number;
  tpoCount: number;
  brackets: string[];
  isPoc: boolean;
  isSinglePrint: boolean;
}

export interface TpoReport {
  symbol: string;
  dateKey: string;
  ibHigh: number | null;
  ibLow: number | null;
  tpoPocPrice: number;
  tpoPocCount: number;
  totalTpos: number;
  topTailPrice: number | null; // Single-print selling tail at top
  botTailPrice: number | null; // Single-print buying tail at bottom
  step: number;
  bins: TpoBin[];
}

const BRACKET_LETTERS = [
  'A',
  'B',
  'C',
  'D',
  'E',
  'F',
  'G',
  'H',
  'I',
  'J',
  'K',
  'L',
  'M',
] as const;

const MAX_BINS_PER_BAR = 400;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function calculateDynamicTpoStep(symbol: string, currentPrice: number): number {
  const sym = symbol.toUpperCase().trim();
  const inst = universeStore.getInstrument(sym);

  if (inst?.isIndex) {
    if (sym === 'MIDCPNIFTY') return 5;
    if (sym === 'NIFTY' || sym === 'FINNIFTY') return 10;
    if (sym === 'BANKNIFTY' || sym === 'SENSEX' || sym === 'BANKEX') return 20;
  }

  if (currentPrice >= 1000) return 2;
  if (currentPrice >= 300) return 1;
  return 0.5;
}

function resolveLatestSessionDateKey(candles: LabCandle[]): string | null {
  for (let i = candles.length - 1; i >= 0; i--) {
    const c = candles[i];
    if (!Number.isFinite(c.time) || !(c.close > 0)) continue;
    const ms = c.time > 1e12 ? c.time : c.time * 1000;
    return marketParts(ms).dateKey;
  }
  return null;
}

/**
 * Calculates Market Profile TPO Distribution and Initial Balance (IB) for the
 * latest active IST trading session present in candles.
 */
export function calculateTpoDistribution(
  symbol: string,
  candles: LabCandle[]
): TpoReport | null {
  if (!candles || candles.length === 0) return null;

  const cleanSym = symbol.toUpperCase().trim();
  const sessionDateKey = resolveLatestSessionDateKey(candles);
  if (!sessionDateKey) return null;

  const sessionCandles: Array<{ c: LabCandle; minOfDay: number }> = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (
      !Number.isFinite(c.time) ||
      !(c.high > 0) ||
      !(c.low > 0) ||
      !(c.close > 0) ||
      c.high < c.low
    ) {
      continue;
    }
    const rawMs = c.time > 1e12 ? c.time : c.time * 1000;
    const parts = marketParts(rawMs);
    if (parts.dateKey === sessionDateKey) {
      sessionCandles.push({ c, minOfDay: parts.minuteOfDay });
    }
  }

  if (sessionCandles.length === 0) return null;

  const currentPrice = sessionCandles[sessionCandles.length - 1].c.close;
  const step = calculateDynamicTpoStep(cleanSym, currentPrice);

  // 1. Initial Balance (strictly 09:15–09:45 IST; null if morning bars missing)
  let rawIbHigh = -Infinity;
  let rawIbLow = Infinity;
  let hasIb = false;

  for (let i = 0; i < sessionCandles.length; i++) {
    const { c, minOfDay } = sessionCandles[i];
    if (minOfDay >= MARKET_OPEN_MINUTE && minOfDay < MARKET_OPEN_MINUTE + 30) {
      if (c.high > rawIbHigh) rawIbHigh = c.high;
      if (c.low < rawIbLow) rawIbLow = c.low;
      hasIb = true;
    }
  }

  const ibHigh = hasIb && Number.isFinite(rawIbHigh) ? round2(rawIbHigh) : null;
  const ibLow = hasIb && Number.isFinite(rawIbLow) ? round2(rawIbLow) : null;

  // 2. Bracket Allocation (30-min slots: A=09:15, B=09:45, C=10:15...)
  const bracketMap = new Map<number, Set<string>>();

  for (let i = 0; i < sessionCandles.length; i++) {
    const { c, minOfDay } = sessionCandles[i];
    const minDiff = Math.max(0, minOfDay - MARKET_OPEN_MINUTE);
    const bracketIdx = Math.min(
      BRACKET_LETTERS.length - 1,
      Math.floor(minDiff / 30)
    );
    const letter = BRACKET_LETTERS[bracketIdx];

    const startIdx = Math.floor(c.low / step);
    const endIdx = Math.floor(c.high / step);
    const span = Math.min(MAX_BINS_PER_BAR, Math.max(0, endIdx - startIdx));

    for (let s = 0; s <= span; s++) {
      const binPrice = round2((startIdx + s) * step);
      let set = bracketMap.get(binPrice);
      if (!set) {
        set = new Set<string>();
        bracketMap.set(binPrice, set);
      }
      set.add(letter);
    }
  }

  const sortedPrices = Array.from(bracketMap.keys()).sort((a, b) => a - b);
  if (sortedPrices.length === 0) return null;

  let maxTpoCount = -1;
  let tpoPocPrice = round2(Math.floor(currentPrice / step) * step);
  let totalTpos = 0;

  for (let i = 0; i < sortedPrices.length; i++) {
    const px = sortedPrices[i];
    const count = bracketMap.get(px)?.size ?? 0;
    totalTpos += count;
    if (count > maxTpoCount) {
      maxTpoCount = count;
      tpoPocPrice = px;
    }
  }

  // 3. Single-Print Tail Detection (TPO Count === 1 at extreme ends)
  let topTailPrice: number | null = null;
  let botTailPrice: number | null = null;

  if (sortedPrices.length >= 5) {
    const topPx = sortedPrices[sortedPrices.length - 1];
    const topCount = bracketMap.get(topPx)?.size ?? 0;
    if (topCount === 1) topTailPrice = topPx;

    const botPx = sortedPrices[0];
    const botCount = bracketMap.get(botPx)?.size ?? 0;
    if (botCount === 1) botTailPrice = botPx;
  }

  const bins: TpoBin[] = new Array(sortedPrices.length);
  for (let i = 0; i < sortedPrices.length; i++) {
    const price = sortedPrices[i];
    const set = bracketMap.get(price) ?? new Set<string>();
    const count = set.size;
    const isPoc = price === tpoPocPrice;
    const isSinglePrint =
      count === 1 && (i <= 1 || i >= sortedPrices.length - 2);

    bins[i] = {
      price,
      tpoCount: count,
      brackets: Array.from(set).sort(),
      isPoc,
      isSinglePrint,
    };
  }

  return {
    symbol: cleanSym,
    dateKey: sessionDateKey,
    ibHigh,
    ibLow,
    tpoPocPrice,
    tpoPocCount: Math.max(0, maxTpoCount),
    totalTpos,
    topTailPrice,
    botTailPrice,
    step,
    bins,
  };
}