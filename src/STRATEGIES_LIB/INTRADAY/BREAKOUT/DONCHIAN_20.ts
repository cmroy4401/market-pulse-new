/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/DONCHIAN_20.ts
 * DONCHIAN 20-BAR INTRADAY BREAKOUT STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates 20-bar Donchian Channel breakout strategy over
 * vectorized FeatureFrame typed buffers. Validates finite DCH levels, session window
 * lock (09:20-14:45 IST), breakout candle body/volume expansion, and protected
 * 6-bar low + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Donchian 20-bar channel breakout validator.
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
 * Evaluates 20-bar Donchian Channel breakout strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function donchian20(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 6) {
    return { signal, stop };
  }

  const cross = crossUp(f.c, f.dch);

  for (let i = 1; i < n; i++) {
    if (!cross[i]) continue;

    // 1. Valid Donchian Level Guard: DCH upper channel must be finite and positive
    const dchVal = f.dch[i];
    if (!Number.isFinite(dchVal) || dchVal <= 0) continue;

    // 2. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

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
  id: 'DONCHIAN_20',
  name: 'Donchian 20',
  category: 'BREAKOUT',
  enabled: true,
  fn: donchian20,
});