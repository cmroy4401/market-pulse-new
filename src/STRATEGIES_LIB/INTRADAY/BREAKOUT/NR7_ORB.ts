/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/NR7_ORB.ts
 * NR7 + ORB 15M INTRADAY BREAKOUT STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Narrowest Range of 7 bars (NR7) combined with
 * 15-Minute Opening Range Breakout strategy over vectorized FeatureFrame typed buffers.
 * Validates NR7 compression (f.nr7 === 1), 09:30-14:45 IST window lock, breakout candle
 * quality/volume expansion, and protected ORB midpoint + ATR stop-loss.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: NR7 narrow volatility compression breakout engine.
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (ORB 15m Midpoint - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  crossUp,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates NR7 + ORB 15m breakout strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function nr7Orb(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 6) {
    return { signal, stop };
  }

  const cross = crossUp(f.c, f.or15h);

  for (let i = 1; i < n; i++) {
    if (!cross[i]) continue;

    // 1. NR7 Compression Filter: Current or prior candle must be the narrowest range of 7 bars
    if (f.nr7[i] !== 1 && f.nr7[i - 1] !== 1) continue;

    const orbH = f.or15h[i];
    const orbL = f.or15l[i];
    if (!Number.isFinite(orbH) || !Number.isFinite(orbL) || orbH <= orbL) continue;

    // 2. Session Window Lock: Entry allowed between 09:30 IST (570m) and 14:45 IST (885m)
    if (f.mins[i] < 570 || f.mins[i] > 885) continue;

    // 3. Breakout Quality & Volume Filter: Body >= 40% range OR RVOL >= 1.2x
    const rvolVal = Number.isFinite(f.rvol[i]) ? f.rvol[i] : 1.0;
    const bodyQuality = f.rng[i] > 0 ? f.body[i] >= 0.4 * f.rng[i] : true;
    if (!bodyQuality && rvolVal < 1.2) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 4. Signal Accepted
    signal[i] = 1;

    // 5. Fixed Protected Initial SL: ORB 15m Midpoint - (0.15 * ATR)
    const orbMid = (orbH + orbL) / 2;
    stop[i] = orbMid - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'NR7_ORB',
  name: 'NR7 + ORB',
  category: 'BREAKOUT',
  enabled: true,
  fn: nr7Orb,
});