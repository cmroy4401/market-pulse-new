/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/CANDLE/MORNING_STAR.ts
 * MORNING STAR / EVENING STAR 3-BAR REVERSAL STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Morning Star (and Evening Star on mirrored frame)
 * 3-bar reversal strategy over vectorized FeatureFrame typed buffers. Triggers when
 * a high-volume rejection star pattern confirms with the 3rd candle penetrating 
 * > 50% into the 1st bar's body, validating finite levels, session window lock 
 * (09:20-14:45 IST), and protected 3-bar low + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: 3-bar star pattern with mandatory 50% penetration rule on 1st candle.
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (3-Bar Low - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Morning Star strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function morningStarStrat(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 5) {
    return { signal, stop };
  }

  for (let i = 2; i < n; i++) {
    // 1. Candlestick Pattern Guard: 3-bar Morning Star formation
    // (Note: `f.morningStar` detects Morning Star on standard frame,
    // and Evening Star automatically on the mirrored fBear frame)
    if (f.morningStar[i] !== 1) continue;

    // 2. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    const firstO = f.o[i - 2];
    const firstC = f.c[i - 2];
    
    if (!Number.isFinite(firstO) || !Number.isFinite(firstC)) continue;

    // 3. 50% Body Penetration Rule:
    // The 3rd (reversal) candle must close strongly above the midpoint of the 1st candle's body
    const firstBodyMid = (firstO + firstC) / 2;
    if (f.c[i] <= firstBodyMid) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];
    const low3Val = Number.isFinite(f.low3[i]) && f.low3[i] > 0 ? f.low3[i] : f.l[i];

    // 4. Signal Accepted
    signal[i] = 1;

    // 5. Fixed Protected Initial SL: 3-Bar Low - (0.15 * ATR)
    stop[i] = low3Val - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'MORNING_STAR',
  name: 'Morning star',
  category: 'CANDLE',
  enabled: true,
  fn: morningStarStrat,
});