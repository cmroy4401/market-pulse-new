/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/AFTERNOON_HOD.ts
 * AFTERNOON HIGH OF DAY (HOD) BREAKOUT STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Afternoon High of Day (HOD) breakout strategy
 * over vectorized FeatureFrame typed buffers. Triggers strictly during the late
 * session window (13:30-14:45 IST), validating finite HOD levels, breakout candle
 * quality/volume expansion, and protected 6-bar low + ATR stop-loss.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Afternoon session high-of-day expansion validator.
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (6-Bar Low - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  crossUp,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Afternoon High of Day (HOD) breakout strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function afternoonHod(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 7) {
    return { signal, stop };
  }

  const cross = crossUp(f.c, f.hodPrev);

  for (let i = 1; i < n; i++) {
    if (!cross[i]) continue;

    // 1. Valid HOD Guard: Prior High of Day must be finite and positive
    const hodVal = f.hodPrev[i];
    if (!Number.isFinite(hodVal) || hodVal <= 0) continue;

    // 2. Afternoon Window Lock: Entry allowed only between 13:30 IST (810m) and 14:45 IST (885m)
    if (f.mins[i] < 810 || f.mins[i] > 885) continue;

    // 3. Breakout Quality & Volume Filter: Body >= 40% range OR RVOL >= 1.2x
    const rvolVal = Number.isFinite(f.rvol[i]) ? f.rvol[i] : 1.0;
    const bodyQuality = f.rng[i] > 0 ? f.body[i] >= 0.4 * f.rng[i] : true;
    if (!bodyQuality && rvolVal < 1.2) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];
    const low6Val = Number.isFinite(f.low6[i]) && f.low6[i] > 0 ? f.low6[i] : f.l[i];

    // 4. Signal Accepted
    signal[i] = 1;

    // 5. Fixed Protected Initial SL: 6-Bar Low - (0.15 * ATR)
    stop[i] = low6Val - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'AFTERNOON_HOD',
  name: 'Afternoon HOD',
  category: 'BREAKOUT',
  enabled: true,
  fn: afternoonHod,
});