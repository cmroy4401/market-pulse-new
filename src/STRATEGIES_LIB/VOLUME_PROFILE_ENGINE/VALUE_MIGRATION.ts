// src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/VALUE_MIGRATION.ts
import type { VpvrReport } from './VPVR_HISTOGRAM_ENGINE';
import type { ValueAreaBounds } from './VAH_VAL_BOUNDS';
/**
 * ============================================================================
 * VALUE AREA MIGRATION ENGINE
 * Single Responsibility: Compares current session's Value Area (VAH/VAL) 
 * against the previous session's Value Area to classify institutional 
 * acceptance or rejection of price levels.
 *
 * Benchmarked Patterns:
 *   1. Market Profile Standard: Value Area migration defines trend continuation 
 *      or reversal potential.
 *   2. TradingView VPVR: Day-over-day value comparison for structural context.
 *
 * Pure Math. Zero UI. Zero fake data.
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
  readonly state: ValueMigrationState;
  readonly bias: ValueMigrationBias;
  readonly todayBounds: ValueAreaBounds | null;
  readonly previousBounds: ValueAreaBounds | null;
  readonly pocShiftPts: number | null;
  readonly overlapPct: number | null;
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
  
  // Overlap percentage relative to the previous day's value area width
  return round2(Math.min(100, (overlapWidth / prevWidth) * 100));
}

/**
 * Pure comparator evaluating Value Area Migration between current and previous session bounds.
 */
export function analyzeValueAreaMigration(
  todayBounds: ValueAreaBounds | null,
  prevBounds: ValueAreaBounds | null
): ValueMigrationReport {
  if (!todayBounds || !prevBounds) {
    return {
      state: 'UNAVAILABLE',
      bias: 'NEUTRAL',
      todayBounds,
      previousBounds: prevBounds,
      pocShiftPts: null,
      overlapPct: null,
      description: 'Previous or current session Value Area unavailable',
    };
  }

  const pocShiftPts = round2(todayBounds.pocPrice - prevBounds.pocPrice);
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

  return {
    state,
    bias,
    todayBounds,
    previousBounds: prevBounds,
    pocShiftPts,
    overlapPct,
    description,
  };
}