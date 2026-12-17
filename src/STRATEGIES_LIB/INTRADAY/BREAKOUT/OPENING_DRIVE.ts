/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/OPENING_DRIVE.ts
 * OPENING DRIVE INTRADAY BREAKOUT STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Opening Drive strategy over vectorized FeatureFrame
 * typed buffers. Triggers strictly on the 1st candle of the session (09:15 IST / k=0)
 * when an institutional one-way green drive candle occurs (body >= 70% range, upper
 * wick <= 15% range, range >= 0.9x ATR).
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: 1st bar institutional momentum drive filter.
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (1st Bar Low - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Opening Drive strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function openDrive(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 2) {
    return { signal, stop };
  }

  for (let i = 0; i < n; i++) {
    // 1. Must be the very first candle of the trading session (k = 0)
    if (f.k[i] !== 0) continue;

    const c = f.c[i];
    const o = f.o[i];
    const h = f.h[i];
    const l = f.l[i];
    const rng = f.rng[i];

    if (c <= o || rng <= 0) continue;

    const body = f.body[i];
    const upperWick = h - c;
    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : rng;

    // 2. Marubozu-Style One-Way Drive Body Filter: body >= 70% of bar range
    if (body < 0.7 * rng) continue;

    // 3. Upper Wick Suppression: upper wick <= 15% of range (minimal seller pushback)
    if (upperWick > 0.15 * rng) continue;

    // 4. Bar Range Expansion: range >= 0.9x ATR
    if (rng < 0.9 * barAtr) continue;

    // 5. Gap safety: no severe gap-down trap (gap >= -0.2%)
    const gapVal = f.gap[i];
    if (Number.isFinite(gapVal) && gapVal < -0.2) continue;

    // 6. Signal Accepted
    signal[i] = 1;

    // 7. Fixed Protected Initial SL: 1st Bar Low - (0.2 * ATR)
    stop[i] = l - 0.2 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'OPENING_DRIVE',
  name: 'Opening drive',
  category: 'BREAKOUT',
  enabled: true,
  fn: openDrive,
});