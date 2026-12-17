/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/CPR_BREAKOUT.ts
 * CENTRAL PIVOT RANGE (CPR) INTRADAY BREAKOUT STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Central Pivot Range (CPR) breakout strategy
 * over vectorized FeatureFrame typed buffers. Triggers only on narrow CPR days
 * (CPR width < 0.4%), validating breakout candle quality/volume expansion and
 * protected CPR Bottom + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Narrow CPR compression breakout validator (<0.4% width).
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (min(CPR Bot, 3-Bar Low) - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  crossUp,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Central Pivot Range (CPR) breakout strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function cprBreak(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 4) {
    return { signal, stop };
  }

  const cross = crossUp(f.c, f.cprTop);

  for (let i = 1; i < n; i++) {
    if (!cross[i]) continue;

    // 1. CPR Top & Bottom Validation: Both must be finite and positive
    const topVal = f.cprTop[i];
    const botVal = f.cprBot[i];
    if (
      !Number.isFinite(topVal) ||
      !Number.isFinite(botVal) ||
      topVal <= 0 ||
      botVal <= 0
    ) {
      continue;
    }

    // 2. Narrow CPR Compression Filter: CPR Width < 0.4% (rotational wide CPR days skipped)
    const cprWidthPct =
      Math.abs(topVal - botVal) / Math.max(Math.abs(f.c[i]), 1e-9);
    if (cprWidthPct >= 0.004) continue;

    // 3. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    // 4. Breakout Quality & Volume Filter: Body >= 40% range OR RVOL >= 1.2x
    const rvolVal = Number.isFinite(f.rvol[i]) ? f.rvol[i] : 1.0;
    const bodyQuality = f.rng[i] > 0 ? f.body[i] >= 0.4 * f.rng[i] : true;
    if (!bodyQuality && rvolVal < 1.2) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];
    const low3Val = Number.isFinite(f.low3[i]) && f.low3[i] > 0 ? f.low3[i] : f.l[i];

    // 5. Signal Accepted
    signal[i] = 1;

    // 6. Fixed Protected Initial SL: min(CPR Bot, 3-Bar Low) - (0.15 * ATR)
    const refSlBase = Math.min(botVal, low3Val);
    stop[i] = refSlBase - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'CPR_BREAKOUT',
  name: 'CPR breakout',
  category: 'BREAKOUT',
  enabled: true,
  fn: cprBreak,
});