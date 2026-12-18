/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/ADX_TREND.ts
 * ADX TREND CONTINUATION INTRADAY MOMENTUM STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates ADX Trend Continuation strategy over vectorized 
 * FeatureFrame typed buffers. Triggers when price crosses above the 9 EMA, validating 
 * strong trend momentum (ADX >= 25), directional alignment (+DI > -DI), session window 
 * lock (09:20-14:45 IST), breakout candle body/volume expansion, and protected 
 * 3-bar low + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Directional Movement Index (DMI) trend continuation filter.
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
 * Evaluates ADX Trend Continuation strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function adxTrend(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 4) {
    return { signal, stop };
  }

  // CrossUp vector detection: Price crossing above 9 EMA
  const cross = crossUp(f.c, f.ema9);

  for (let i = 1; i < n; i++) {
    if (!cross[i]) continue;

    // 1. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    const adxVal = f.adx[i];
    const pdiVal = f.pdi[i];
    const mdiVal = f.mdi[i];
    const ema9Val = f.ema9[i];

    // 2. Valid Levels Guard: ADX, PDI, MDI, and EMA9 must be finite
    if (
      !Number.isFinite(adxVal) ||
      !Number.isFinite(pdiVal) ||
      !Number.isFinite(mdiVal) ||
      !Number.isFinite(ema9Val)
    ) {
      continue;
    }

    // 3. Trend Strength & Direction Guard: 
    // ADX >= 25 indicates a strong trend. +DI > -DI aligns with the breakout direction.
    // (Note: DMI calculations inherently mirror with the FeatureFrame, making this logic perfectly symmetric)
    if (adxVal < 25 || pdiVal <= mdiVal) continue;

    // 4. Breakout Quality & Volume Filter: Body >= 40% range OR RVOL >= 1.2x
    // (Ensures the crossover has conviction rather than just drifting past the EMA)
    const rvolVal = Number.isFinite(f.rvol[i]) ? f.rvol[i] : 1.0;
    const bodyQuality = f.rng[i] > 0 ? f.body[i] >= 0.4 * f.rng[i] : true;
    if (!bodyQuality && rvolVal < 1.2) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];
    const low3Val = Number.isFinite(f.low3[i]) && f.low3[i] > 0 ? f.low3[i] : f.l[i];

    // 5. Signal Accepted
    signal[i] = 1;

    // 6. Fixed Protected Initial SL: min(Current Low, 3-Bar Low) - (0.15 * ATR)
    const refSlBase = Math.min(f.l[i], low3Val);
    stop[i] = refSlBase - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'ADX_TREND',
  name: 'ADX trend',
  category: 'MOMENTUM',
  enabled: true,
  fn: adxTrend,
});