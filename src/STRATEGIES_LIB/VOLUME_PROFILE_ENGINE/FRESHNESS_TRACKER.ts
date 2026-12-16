// src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/FRESHNESS_TRACKER.ts

import type { LabCandle } from '../CORE/FEATURE_BUILDER';
import { marketParts } from '../../SHARED_LIB/SESSION';

/**
 * ============================================================================
 * LEVEL FRESHNESS & RETEST TRACKER ENGINE (VIDEO 2)
 * Single Responsibility: Tracks intraday retest count for active levels (Call/Put
 * Wall, VAH, VAL, LVN), rating 1st Touch (Strongest) vs 3+ Retests (Weak/Breakdown).
 * Benchmarked: ModFlow OrderFlow Analysis Suite Level Lifecycle Tracker.
 * 100% Real Candle Data. Zero Fake Counters. Zero UI.
 * ============================================================================
 */

export type FreshnessRating =
  | 'UNTESTED_FRESH'
  | 'FIRST_TOUCH_STRONGEST'
  | 'SECOND_TOUCH_MODERATE'
  | 'MULTIPLE_TOUCH_WEAK';

export interface LevelFreshnessInfo {
  levelPrice: number;
  label: string;
  touchCount: number;
  rating: FreshnessRating;
  isFresh: boolean;
  lastTouchIdx: number | null;
  lastTouchTime: number | null;
}

export interface FreshnessReport {
  symbol: string;
  dateKey: string;
  trackedLevels: LevelFreshnessInfo[];
}

/**
 * Evaluates intraday retest count and freshness rating for a single price level.
 */
export function evaluateLevelFreshness(
  symbol: string,
  levelPrice: number,
  label: string,
  candles: LabCandle[],
  toleranceBufferPct = 0.15
): LevelFreshnessInfo {
  if (!(levelPrice > 0) || !candles || candles.length === 0) {
    return {
      levelPrice,
      label,
      touchCount: 0,
      rating: 'UNTESTED_FRESH',
      isFresh: true,
      lastTouchIdx: null,
      lastTouchTime: null,
    };
  }

  const nowMs = Date.now();
  const todayKey = marketParts(nowMs).dateKey;

  // Filter candles belonging strictly to current IST session date
  const sessionCandles: Array<{ c: LabCandle; idx: number }> = [];
  for (let i = 0; i < candles.length; i++) {
    const rawT = candles[i].time > 1e12 ? candles[i].time : candles[i].time * 1000;
    if (marketParts(rawT).dateKey === todayKey) {
      sessionCandles.push({ c: candles[i], idx: i });
    }
  }

  if (sessionCandles.length === 0) {
    return {
      levelPrice,
      label,
      touchCount: 0,
      rating: 'UNTESTED_FRESH',
      isFresh: true,
      lastTouchIdx: null,
      lastTouchTime: null,
    };
  }

  const buffer = (levelPrice * toleranceBufferPct) / 100;
  const topBound = levelPrice + buffer;
  const botBound = levelPrice - buffer;

  let touchCount = 0;
  let lastTouchIdx: number | null = null;
  let lastTouchTime: number | null = null;
  let inProximity = false;

  for (let i = 0; i < sessionCandles.length; i++) {
    const { c, idx } = sessionCandles[i];
    const touchesLevel = c.high >= botBound && c.low <= topBound;

    if (touchesLevel) {
      if (!inProximity) {
        touchCount += 1;
        inProximity = true;
      }
      lastTouchIdx = idx;
      lastTouchTime = c.time;
    } else {
      inProximity = false;
    }
  }

  let rating: FreshnessRating = 'UNTESTED_FRESH';
  let isFresh = true;

  if (touchCount === 1) {
    rating = 'FIRST_TOUCH_STRONGEST';
    isFresh = true;
  } else if (touchCount === 2) {
    rating = 'SECOND_TOUCH_MODERATE';
    isFresh = false;
  } else if (touchCount >= 3) {
    rating = 'MULTIPLE_TOUCH_WEAK';
    isFresh = false;
  }

  return {
    levelPrice,
    label,
    touchCount,
    rating,
    isFresh,
    lastTouchIdx,
    lastTouchTime,
  };
}

/**
 * Evaluates freshness across multiple levels at once.
 */
export function evaluateMultipleLevelsFreshness(
  symbol: string,
  levels: Array<{ price: number; label: string }>,
  candles: LabCandle[]
): FreshnessReport {
  const cleanSym = symbol.toUpperCase().trim();
  const todayKey = marketParts(Date.now()).dateKey;

  const trackedLevels: LevelFreshnessInfo[] = [];

  for (let i = 0; i < levels.length; i++) {
    const { price, label } = levels[i];
    if (price > 0) {
      const info = evaluateLevelFreshness(cleanSym, price, label, candles);
      trackedLevels.push(info);
    }
  }

  return {
    symbol: cleanSym,
    dateKey: todayKey,
    trackedLevels,
  };
}