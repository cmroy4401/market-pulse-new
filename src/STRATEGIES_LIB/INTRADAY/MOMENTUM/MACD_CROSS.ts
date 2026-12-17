/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/MACD_CROSS.ts
 * MACD CROSSOVER INTRADAY MOMENTUM STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates MACD Crossover strategy over vectorized 
 * FeatureFrame typed buffers. Triggers when the MACD line crosses above the 
 * MACD Signal line, validating finite values, macro trend alignment (Close > EMA50),
 * session window lock (09:20-14:45 IST), and protected 6-bar low + ATR stop-loss.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: MACD signal cross filter integrated with macro trend validation.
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
 * Evaluates MACD Crossover strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function macdCross(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 7) {
    return { signal, stop };
  }

  // CrossUp vector detection: MACD line crossing above MACD Signal line
  const cross = crossUp(f.macd, f.macds);

  for (let i = 1; i < n; i++) {
    if (!cross[i]) continue;

    // 1. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    const macdVal = f.macd[i];
    const macdsVal = f.macds[i];
    const ema50Val = f.ema50[i];

    // 2. Valid Levels Guard: MACD and EMA50 must be finite
    if (
      !Number.isFinite(macdVal) ||
      !Number.isFinite(macdsVal) ||
      !Number.isFinite(ema50Val) ||
      ema50Val <= 0
    ) {
      continue;
    }

    // 3. Macro Trend Alignment: Price must be strictly above the 50 EMA.
    // (A MACD cross below the 50 EMA is a weak counter-trend pullback and is rejected)
    if (f.c[i] <= ema50Val) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];
    const low6Val = Number.isFinite(f.low6[i]) && f.low6[i] > 0 ? f.low6[i] : f.l[i];

    // 4. Signal Accepted
    signal[i] = 1;

    // 5. Fixed Protected Initial SL: 6-Bar Low - (0.15 * ATR)
    stop[i] = low6Val - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'MACD_CROSS',
  name: 'MACD cross',
  category: 'MOMENTUM',
  enabled: true,
  fn: macdCross,
});