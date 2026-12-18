/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/CANDLE/THREE_SOLDIERS.ts
 * THREE WHITE SOLDIERS / THREE BLACK CROWS STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Three White Soldiers (and Three Black Crows 
 * on mirrored frame) strategy over vectorized FeatureFrame typed buffers. 
 * Triggers when a 3-bar consecutive directional expansion confirms above VWAP, 
 * validating finite levels, exhaustion bounds (<= 3.2x ATR total move to avoid 
 * buying blow-off tops), session window lock (09:20-14:45 IST), and protected 
 * 3-bar low + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: 3-bar consecutive directional impulse sequence with exhaustion filter.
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
 * Evaluates Three Soldiers strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function threeSoldiers(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 5) {
    return { signal, stop };
  }

  for (let i = 2; i < n; i++) {
    // 1. Candlestick Pattern Guard: 3 consecutive expanding directional candles
    // (Note: `f.soldiers` evaluates Three White Soldiers on standard frame, 
    // and Three Black Crows automatically on the mirrored fBear frame)
    if (f.soldiers[i] !== 1) continue;

    // 2. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    const vwapVal = f.vwap[i];

    // 3. Valid Levels Guard: VWAP must be finite and positive
    if (!Number.isFinite(vwapVal) || vwapVal <= 0) continue;

    // 4. Trend Alignment: Final candle must close strictly above VWAP
    if (f.c[i] <= vwapVal) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 5. Exhaustion Guard: Prevent buying the blow-off top of an overstretched move
    // The entire 3-bar run must not exceed 3.2x ATR
    const threeBarExpansion = f.c[i] - f.l[i - 2];
    if (threeBarExpansion > 3.2 * barAtr) continue;

    const low3Val = Number.isFinite(f.low3[i]) && f.low3[i] > 0 ? f.low3[i] : f.l[i];

    // 6. Signal Accepted
    signal[i] = 1;

    // 7. Fixed Protected Initial SL: 3-Bar Low - (0.15 * ATR)
    stop[i] = low3Val - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'THREE_SOLDIERS',
  name: '3 soldiers',
  category: 'CANDLE',
  enabled: true,
  fn: threeSoldiers,
});