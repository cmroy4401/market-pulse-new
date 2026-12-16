// src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/VALUE_MIGRATION.ts

import type { LabCandle } from '../CORE/FEATURE_BUILDER';
import { marketParts } from '../../SHARED_LIB/SESSION';
import { calculateVolumeProfile } from './VPVR_HISTOGRAM_ENGINE';
import {
  calculateValueAreaBounds,
  type ValueAreaBounds,
} from './VAH_VAL_BOUNDS';

/**
 * ============================================================================
 * DAY-OVER-DAY VALUE AREA MIGRATION ENGINE (VOLUME PROFILE ENHANCEMENT)
 * Single Responsibility: Compares current session's 70% Value Area (VAH/VAL/POC)
 * against previous session's Value Area to classify institutional Value Acceptance
 * vs Rejection without drawing trade boxes.
 * Benchmarked: py-market-profile & surajmannn/vpvr-discovery.
 * 100% Real Candle Data. Zero Fake Fallbacks. Zero UI.
 * ============================================================================
 */

export type ValueMigrationState =
  | 'STRICTLY_HIGHER_VALUE'
  | 'OVERLAPPING_HIGHER'
  | 'INSIDE_VALUE'
  | 'OUTSIDE_EXPANSION'
  | 'OVERLAPPING_LOWER'
  | 'STRICTLY_LOWER_VALUE'
  | 'UNAVAILABLE';

export type ValueMigrationBias =
  | 'BULLISH'
  | 'BEARISH'
  | 'BALANCED'
  | 'VOLATILE'
  | 'NEUTRAL';

export interface ValueMigrationReport {
  readonly symbol: string;
  readonly currentDateKey: string | null;
  readonly previousDateKey: string | null;
  readonly state: ValueMigrationState;
  readonly bias: ValueMigrationBias;
  readonly todayBounds: ValueAreaBounds | null;
  readonly previousBounds: ValueAreaBounds | null;
  readonly pocShiftPts: number | null;
  readonly pocShiftPct: number | null;
  readonly overlapPct: number | null;
  readonly spotAcceptedAbovePrevVah: boolean;
  readonly spotAcceptedBelowPrevVal: boolean;
  readonly description: string;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function calculateValueOverlapPct(
  today: ValueAreaBounds,
  prev: ValueAreaBounds
): number {
  const overlapHigh = Math.min(today.vahPrice, prev.vahPrice);
  const overlapLow = Math.max(today.valPrice, prev.valPrice);

  if (overlapHigh <= overlapLow) return 0;

  const overlapWidth = overlapHigh - overlapLow;
  const prevWidth = Math.max(prev.vahPrice - prev.valPrice, 1e-6);
  const todayWidth = Math.max(today.vahPrice - today.valPrice, 1e-6);
  const baseWidth = Math.min(prevWidth, todayWidth);

  return round2(Math.min(100, (overlapWidth / baseWidth) * 100));
}

/**
 * Pure comparator evaluating Value Area Migration between current and previous session bounds.
 */
export function analyzeValueAreaMigration(
  todayBounds: ValueAreaBounds | null,
  prevBounds: ValueAreaBounds | null,
  options?: {
    currentSpot?: number;
    currentDateKey?: string | null;
    previousDateKey?: string | null;
  }
): ValueMigrationReport {
  const symbol = (todayBounds?.symbol || prevBounds?.symbol || '')
    .toUpperCase()
    .trim();
  const currentDateKey = options?.currentDateKey ?? null;
  const previousDateKey = options?.previousDateKey ?? null;

  if (!todayBounds || !prevBounds) {
    return {
      symbol,
      currentDateKey,
      previousDateKey,
      state: 'UNAVAILABLE',
      bias: 'NEUTRAL',
      todayBounds,
      previousBounds: prevBounds,
      pocShiftPts: null,
      pocShiftPct: null,
      overlapPct: null,
      spotAcceptedAbovePrevVah: false,
      spotAcceptedBelowPrevVal: false,
      description: 'Previous or current session Value Area unavailable',
    };
  }

  const pocShiftPts = round2(todayBounds.pocPrice - prevBounds.pocPrice);
  const pocShiftPct =
    prevBounds.pocPrice > 0
      ? round2((pocShiftPts / prevBounds.pocPrice) * 100)
      : null;

  const overlapPct = calculateValueOverlapPct(todayBounds, prevBounds);

  const curVah = todayBounds.vahPrice;
  const curVal = todayBounds.valPrice;
  const prevVah = prevBounds.vahPrice;
  const prevVal = prevBounds.valPrice;

  let state: ValueMigrationState;
  let bias: ValueMigrationBias;
  let description: string;

  if (curVal > prevVah) {
    state = 'STRICTLY_HIGHER_VALUE';
    bias = 'BULLISH';
    description = `Value Accepted Strictly Above Yesterday VAH (${prevVah}) · Strong Bullish Migration`;
  } else if (curVah < prevVal) {
    state = 'STRICTLY_LOWER_VALUE';
    bias = 'BEARISH';
    description = `Value Accepted Strictly Below Yesterday VAL (${prevVal}) · Strong Bearish Migration`;
  } else if (curVah <= prevVah && curVal >= prevVal) {
    state = 'INSIDE_VALUE';
    bias = 'BALANCED';
    description = `Inside Yesterday Value [${prevVal}–${prevVah}] (${overlapPct}% overlap) · Breakout Watch`;
  } else if (curVah > prevVah && curVal < prevVal) {
    state = 'OUTSIDE_EXPANSION';
    bias = 'VOLATILE';
    description = `Value Area Expanded Outside [${prevVal}–${prevVah}] · High Volatility Session`;
  } else if (curVah > prevVah && curVal >= prevVal) {
    state = 'OVERLAPPING_HIGHER';
    bias = 'BULLISH';
    description = `Value Migrating Higher above ${prevVah} (POC ${pocShiftPts >= 0 ? '+' : ''}${pocShiftPts})`;
  } else {
    state = 'OVERLAPPING_LOWER';
    bias = 'BEARISH';
    description = `Value Migrating Lower below ${prevVal} (POC ${pocShiftPts >= 0 ? '+' : ''}${pocShiftPts})`;
  }

  const spot = options?.currentSpot;
  const spotAcceptedAbovePrevVah =
    typeof spot === 'number' &&
    Number.isFinite(spot) &&
    spot > prevVah &&
    todayBounds.pocPrice >= prevVah;
  const spotAcceptedBelowPrevVal =
    typeof spot === 'number' &&
    Number.isFinite(spot) &&
    spot < prevVal &&
    todayBounds.pocPrice <= prevVal;

  return {
    symbol,
    currentDateKey,
    previousDateKey,
    state,
    bias,
    todayBounds,
    previousBounds: prevBounds,
    pocShiftPts,
    pocShiftPct,
    overlapPct,
    spotAcceptedAbovePrevVah,
    spotAcceptedBelowPrevVal,
    description,
  };
}

/**
 * Splits a multi-day candle array by IST trading session date and computes
 * Value Area Migration between the two most recent complete/active sessions.
 */
export function computeSessionValueMigration(
  symbol: string,
  multiDayCandles: LabCandle[]
): ValueMigrationReport {
  const cleanSym = symbol.toUpperCase().trim();

  if (!multiDayCandles || multiDayCandles.length < 2) {
    return analyzeValueAreaMigration(null, null);
  }

  const byDate = new Map<string, LabCandle[]>();
  for (let i = 0; i < multiDayCandles.length; i++) {
    const c = multiDayCandles[i];
    if (!Number.isFinite(c.time) || !(c.close > 0)) continue;
    const ms = c.time > 1e12 ? c.time : c.time * 1000;
    const dateKey = marketParts(ms).dateKey;

    let bucket = byDate.get(dateKey);
    if (!bucket) {
      bucket = [];
      byDate.set(dateKey, bucket);
    }
    bucket.push(c);
  }

  const sortedDates = Array.from(byDate.keys()).sort();
  if (sortedDates.length < 2) {
    const onlyDate = sortedDates[0] ?? null;
    const onlyCandles = onlyDate ? byDate.get(onlyDate) ?? [] : [];
    const onlyVp = onlyCandles.length > 0 ? calculateVolumeProfile(cleanSym, onlyCandles) : null;
    const onlyBounds = calculateValueAreaBounds(onlyVp, 70);

    return analyzeValueAreaMigration(onlyBounds, null, {
      currentDateKey: onlyDate,
      previousDateKey: null,
    });
  }

  const currentDateKey = sortedDates[sortedDates.length - 1];
  const previousDateKey = sortedDates[sortedDates.length - 2];

  const todayCandles = byDate.get(currentDateKey) ?? [];
  const prevCandles = byDate.get(previousDateKey) ?? [];

  const todayVp = calculateVolumeProfile(cleanSym, todayCandles);
  const prevVp = calculateVolumeProfile(cleanSym, prevCandles);

  const todayBounds = calculateValueAreaBounds(todayVp, 70);
  const prevBounds = calculateValueAreaBounds(prevVp, 70);
  const currentSpot =
    todayCandles.length > 0
      ? todayCandles[todayCandles.length - 1].close
      : undefined;

  return analyzeValueAreaMigration(todayBounds, prevBounds, {
    currentSpot,
    currentDateKey,
    previousDateKey,
  });
}