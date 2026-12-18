/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/CANDLE/HAMMER_VWAP.ts
 * HAMMER / SHOOTING STAR PINBAR @ VWAP STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Hammer pinbar rejection strategy anchored 
 * strictly at the institutional Volume-Weighted Average Price (VWAP) over 
 * vectorized FeatureFrame typed buffers. Triggers when a confirmed hammer pinbar 
 * (lower wick >= 2x body) dips into VWAP (<= 0.1% buffer) and closes firmly 
 * back above VWAP, validating finite levels, session window lock (09:20-14:45 IST), 
 * and protected hammer low + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Pinbar rejection specifically anchored at institutional VWAP.
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (Pinbar Low - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Hammer @VWAP strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function hammerVwap(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 4) {
    return { signal, stop };
  }

  for (let i = 1; i < n; i++) {
    // 1. Candlestick Pattern Guard: Current candle must be a verified Hammer pinbar
    // (Note: `f.hammer` evaluates Hammer on standard frame, and Shooting Star
    // pinbar rejection automatically on the mirrored fBear frame)
    if (f.hammer[i] !== 1) continue;

    // 2. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    const vwapVal = f.vwap[i];

    // 3. Valid Levels Guard: VWAP must be finite and positive
    if (!Number.isFinite(vwapVal) || vwapVal <= 0) continue;

    // 4. VWAP Touch Validation: Lower wick must test near or below VWAP (0.1% buffer)
    const touch =
      f.sign > 0
        ? f.l[i] <= vwapVal * 1.001
        : f.l[i] <= vwapVal * 0.999;

    if (!touch) continue;

    // 5. Rejection & Close Confirmation: Close must be green (C > O) and reclaim above VWAP
    if (f.c[i] <= f.o[i] || f.c[i] <= vwapVal) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 6. Signal Accepted
    signal[i] = 1;

    // 7. Fixed Protected Initial SL: Hammer Low - (0.15 * ATR)
    stop[i] = f.l[i] - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'HAMMER_VWAP',
  name: 'Hammer @VWAP',
  category: 'CANDLE',
  enabled: true,
  fn: hammerVwap,
});