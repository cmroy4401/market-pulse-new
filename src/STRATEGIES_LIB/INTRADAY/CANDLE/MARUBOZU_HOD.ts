/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/CANDLE/MARUBOZU_HOD.ts
 * MARUBOZU HIGH OF DAY (HOD) BREAKOUT STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Marubozu High of Day (and Low of Day on mirrored
 * frame) breakout strategy over vectorized FeatureFrame typed buffers. Triggers when
 * an institutional impulse Marubozu candle (body >= 80% range, range > 1.2x ATR)
 * expands past the prior session High of Day (hodPrev), validating finite levels,
 * session window lock (09:20-14:45 IST), and protected Marubozu low + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Institutional Marubozu momentum breakout past session extremes.
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (Marubozu Low - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Marubozu HOD strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function marubozuHod(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 4) {
    return { signal, stop };
  }

  for (let i = 1; i < n; i++) {
    // 1. Candlestick Pattern Guard: Current candle must be a verified Marubozu impulse candle
    // (Note: `f.marubozuBull` detects Bull Marubozu on standard frame,
    // and Bear Marubozu automatically on the mirrored fBear frame)
    if (f.marubozuBull[i] !== 1) continue;

    // 2. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    const hodVal = f.hodPrev[i];

    // 3. Valid HOD Guard: Prior High of Day must be finite and positive
    if (!Number.isFinite(hodVal) || hodVal <= 0) continue;

    // 4. Session Extreme Breakout: Current candle close must expand past prior High of Day
    if (f.c[i] <= hodVal) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 5. Signal Accepted
    signal[i] = 1;

    // 6. Fixed Protected Initial SL: Marubozu Low - (0.15 * ATR)
    stop[i] = f.l[i] - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'MARUBOZU_HOD',
  name: 'Marubozu HOD',
  category: 'CANDLE',
  enabled: true,
  fn: marubozuHod,
});