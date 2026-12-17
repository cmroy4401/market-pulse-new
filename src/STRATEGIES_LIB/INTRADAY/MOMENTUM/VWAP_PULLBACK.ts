/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/VWAP_PULLBACK.ts
 * VWAP PULLBACK & REBOUND INTRADAY STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates VWAP Pullback strategy over vectorized 
 * FeatureFrame typed buffers. Validates finite VWAP/EMA levels, macro trend 
 * alignment (EMA9 > EMA21), VWAP dip-touch, session window lock (09:20-14:45 IST),
 * green closing confirmation, and protected 3-bar low + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: VWAP bounce reversion filter with trend alignment.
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
 * Evaluates VWAP Pullback & Rebound strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function vwapPullback(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 4) {
    return { signal, stop };
  }

  for (let i = 1; i < n; i++) {
    // 1. Session Window Lock: Entry allowed after 3 bars (k >= 3) up to 14:45 IST (mins <= 885)
    if (f.k[i] < 3 || f.mins[i] > 885) continue;

    const vwapVal = f.vwap[i];
    const ema9Val = f.ema9[i];
    const ema21Val = f.ema21[i];

    // 2. Valid Levels Guard: VWAP and EMAs must be finite
    if (
      !Number.isFinite(vwapVal) ||
      !Number.isFinite(ema9Val) ||
      !Number.isFinite(ema21Val)
    ) {
      continue;
    }

    // 3. Macro Trend Alignment: Fast EMA > Slow EMA
    // (Note: `f.sign` safely mirrors PE data, so EMA9 > EMA21 works symmetrically for both CE & PE)
    if (ema9Val <= ema21Val) continue;

    // 4. VWAP Touch Validation: Low must dip near or below VWAP (0.08% buffer)
    const touch =
      f.sign > 0
        ? f.l[i] <= vwapVal * 1.0008
        : f.l[i] <= vwapVal * 0.9992;

    if (!touch) continue;

    // 5. Rebound Confirmation: Close must be green (C > O) and reclaim above VWAP (C > VWAP)
    if (f.c[i] <= f.o[i] || f.c[i] <= vwapVal) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];
    const low3Val = Number.isFinite(f.low3[i]) && f.low3[i] > 0 ? f.low3[i] : f.l[i];

    // 6. Signal Accepted
    signal[i] = 1;

    // 7. Fixed Protected Initial SL: 3-Bar Low - (0.2 * ATR)
    stop[i] = low3Val - 0.2 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'VWAP_PULLBACK',
  name: 'VWAP pullback',
  category: 'MOMENTUM',
  enabled: true,
  fn: vwapPullback,
});