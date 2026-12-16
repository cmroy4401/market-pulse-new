// src/STRATEGIES_LIB/MARKET_PROFILE_TPO/TPO_DISTRIBUTION_ENGINE.ts

import type { LabCandle } from '../CORE/FEATURE_BUILDER';
import { marketParts } from '../../SHARED_LIB/SESSION';
import { masterUniverse } from '../../DATA_HUB';

/**
 * ============================================================================
 * TPO (TIME PRICE OPPORTUNITY) DISTRIBUTION ENGINE (VIDEO 3)
 * Single Responsibility: Calculates Market Profile TPO distribution across 30-min
 * bracket time slots (A-M), Initial Balance (IB High/Low), TPO POC, and Single Print Tails.
 * Benchmarked: py-market-profile & awesome-institutional-trading.
 * 100% Real Candle Data. Zero Fake Data. Zero UI.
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
  ibHigh: number;
  ibLow: number;
  tpoPocPrice: number;
  tpoPocCount: number;
  totalTpos: number;
  topTailPrice: number | null; // Single-print selling tail at top
  botTailPrice: number | null; // Single-print buying tail at bottom
  step: number;
  bins: TpoBin[];
}

const BRACKET_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M'];
const MARKET_OPEN_MIN = 9 * 60 + 15; // 555 (09:15 IST)

function calculateDynamicTpoStep(symbol: string, currentPrice: number): number {
  const sym = symbol.toUpperCase().trim();
  const inst = masterUniverse.getInstrument(sym);

  if (inst?.isIndex) {
    if (sym === 'MIDCPNIFTY') return 5;
    if (sym === 'NIFTY' || sym === 'FINNIFTY') return 10;
    if (sym === 'BANKNIFTY' || sym === 'SENSEX') return 20;
  }

  if (currentPrice >= 1000) return 2;
  if (currentPrice >= 300) return 1;
  return 0.5;
}

/**
 * Calculates Market Profile TPO Distribution and Initial Balance (IB) for the active session.
 */
export function calculateTpoDistribution(
  symbol: string,
  candles: LabCandle[]
): TpoReport | null {
  if (!candles || candles.length === 0) return null;

  const cleanSym = symbol.toUpperCase().trim();
  const nowMs = Date.now();
  const todayKey = marketParts(nowMs).dateKey;

  // Filter candles belonging strictly to current IST session date
  const sessionCandles: LabCandle[] = [];
  for (let i = 0; i < candles.length; i++) {
    const rawT = candles[i].time > 1e12 ? candles[i].time : candles[i].time * 1000;
    if (marketParts(rawT).dateKey === todayKey) {
      sessionCandles.push(candles[i]);
    }
  }

  if (sessionCandles.length === 0) return null;

  const currentPrice = sessionCandles[sessionCandles.length - 1].close;
  const step = calculateDynamicTpoStep(cleanSym, currentPrice);

  // 1. Initial Balance (IB High & IB Low from 1st 30-min bracket 09:15-09:45 IST)
  let ibHigh = -Infinity;
  let ibLow = Infinity;
  let hasIb = false;

  for (let i = 0; i < sessionCandles.length; i++) {
    const c = sessionCandles[i];
    const rawT = c.time > 1e12 ? c.time : c.time * 1000;
    const parts = marketParts(rawT);
    if (parts.minuteOfDay >= MARKET_OPEN_MIN && parts.minuteOfDay < MARKET_OPEN_MIN + 30) {
      ibHigh = Math.max(ibHigh, c.high);
      ibLow = Math.min(ibLow, c.low);
      hasIb = true;
    }
  }

  if (!hasIb) {
    ibHigh = sessionCandles[0].high;
    ibLow = sessionCandles[0].low;
  }

  // 2. Bracket Allocation (30-min slots: A=09:15, B=09:45, C=10:15...)
  const bracketMap = new Map<number, Set<string>>();

  for (let i = 0; i < sessionCandles.length; i++) {
    const c = sessionCandles[i];
    const rawT = c.time > 1e12 ? c.time : c.time * 1000;
    const parts = marketParts(rawT);
    const minDiff = Math.max(0, parts.minuteOfDay - MARKET_OPEN_MIN);
    const bracketIdx = Math.min(BRACKET_LETTERS.length - 1, Math.floor(minDiff / 30));
    const letter = BRACKET_LETTERS[bracketIdx];

    const startBin = Math.floor(c.low / step) * step;
    const endBin = Math.floor(c.high / step) * step;

    for (let price = startBin; price <= endBin + 1e-9; price += step) {
      const roundedPx = Number(price.toFixed(2));
      let set = bracketMap.get(roundedPx);
      if (!set) {
        set = new Set<string>();
        bracketMap.set(roundedPx, set);
      }
      set.add(letter);
    }
  }

  const sortedPrices = Array.from(bracketMap.keys()).sort((a, b) => a - b);
  if (sortedPrices.length === 0) return null;

  let maxTpoCount = -1;
  let tpoPocPrice = Math.floor(currentPrice / step) * step;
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
    const set = bracketMap.get(price) ?? new Set();
    const count = set.size;
    const isPoc = price === tpoPocPrice;
    const isSinglePrint = count === 1 && (i <= 1 || i >= sortedPrices.length - 2);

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
    dateKey: todayKey,
    ibHigh: Number(ibHigh.toFixed(2)),
    ibLow: Number(ibLow.toFixed(2)),
    tpoPocPrice,
    tpoPocCount: Math.max(0, maxTpoCount),
    totalTpos,
    topTailPrice,
    botTailPrice,
    step,
    bins,
  };
}