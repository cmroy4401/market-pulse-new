/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/EMA_CROSS_9_21.ts
 * 9/21 EMA CROSSOVER INTRADAY MOMENTUM STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates 9/21 EMA Crossover strategy over vectorized 
 * FeatureFrame typed buffers. Triggers when EMA9 crosses above EMA21, validating
 * finite EMA levels, macro trend alignment (Close > EMA50), momentum strength 
 * (ADX >= 20), session window lock (09:20-14:45 IST), and protected 6-bar low 
 * + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Dual MA Crossover with macro trend & ADX filters to block chop.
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
 * Evaluates 9/21 EMA Crossover strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function emaCross(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 7) {
    return { signal, stop };
  }

  // CrossUp vector detection: EMA9 crossing above EMA21
  const cross = crossUp(f.ema9, f.ema21);

  for (let i = 1; i < n; i++) {
    if (!cross[i]) continue;

    // 1. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    const ema9Val = f.ema9[i];
    const ema21Val = f.ema21[i];
    const ema50Val = f.ema50[i];
    const adxVal = f.adx[i];

    // 2. Valid Levels Guard: EMAs and ADX must be finite and positive
    if (
      !Number.isFinite(ema9Val) ||
      !Number.isFinite(ema21Val) ||
      !Number.isFinite(ema50Val) ||
      !Number.isFinite(adxVal) ||
      ema9Val <= 0
    ) {
      continue;
    }

    // 3. Macro Trend Alignment Filter: Price must be above the 50 EMA
    // (Prevents trading counter-trend to the medium-term momentum)
    if (f.c[i] <= ema50Val) continue;

    // 4. Trend Strength Guard: ADX must be >= 20 to avoid sideways/choppy market whipsaws
    if (adxVal < 20) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];
    const low6Val = Number.isFinite(f.low6[i]) && f.low6[i] > 0 ? f.low6[i] : f.l[i];

    // 5. Signal Accepted
    signal[i] = 1;

    // 6. Fixed Protected Initial SL: 6-Bar Low - (0.15 * ATR)
    stop[i] = low6Val - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'EMA_CROSS_9_21',
  name: 'EMA 9/21 cross',
  category: 'MOMENTUM',
  enabled: true,
  fn: emaCross,
});