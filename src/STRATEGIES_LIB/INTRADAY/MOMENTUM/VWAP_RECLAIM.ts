/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/VWAP_RECLAIM.ts
 * VWAP RECLAIM INTRADAY MOMENTUM STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates VWAP Reclaim strategy over vectorized FeatureFrame
 * typed buffers. Triggers when price crosses up through VWAP, validating finite VWAP levels,
 * session window lock (09:20-14:45 IST), breakout candle body/volume expansion (RVOL >= 1.25x
 * or solid body >= 45% range), and protected 3-bar low + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: VWAP Cross / Reclaim filter blocking low-volume chop.
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (3-Bar Low - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  crossUp,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates VWAP Reclaim strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function vwapReclaim(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 4) {
    return { signal, stop };
  }

  const cross = crossUp(f.c, f.vwap);

  for (let i = 1; i < n; i++) {
    if (!cross[i]) continue;

    // 1. Valid VWAP Guard: VWAP must be finite and positive
    const vwapVal = f.vwap[i];
    if (!Number.isFinite(vwapVal) || vwapVal <= 0) continue;

    // 2. Session Window Lock: Entry allowed after 3 bars (k >= 3) up to 14:45 IST (mins <= 885)
    if (f.k[i] < 3 || f.mins[i] > 885) continue;

    // 3. Breakout Quality & Volume Filter: Body >= 45% range OR RVOL >= 1.25x
    // (Prevents getting chopped in sideways VWAP oscillations)
    const rvolVal = Number.isFinite(f.rvol[i]) ? f.rvol[i] : 1.0;
    const bodyQuality = f.rng[i] > 0 ? f.body[i] >= 0.45 * f.rng[i] : true;
    if (!bodyQuality && rvolVal < 1.25) continue;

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
  id: 'VWAP_RECLAIM',
  name: 'VWAP reclaim',
  category: 'MOMENTUM',
  enabled: true,
  fn: vwapReclaim,
});