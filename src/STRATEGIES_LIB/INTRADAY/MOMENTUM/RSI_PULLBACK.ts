/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/RSI_PULLBACK.ts
 * RSI PULLBACK & REBOUND INTRADAY MOMENTUM STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates RSI Pullback strategy over vectorized FeatureFrame
 * typed buffers. Triggers when RSI (14) crosses back above 50 after a recent dip 
 * below 40 (within 6 bars), validating macro trend alignment (Close > EMA50) to 
 * filter out dead-cat bounces, session window lock (09:20-14:45 IST), and protected 
 * 6-bar low + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: RSI trend rebound with structural trend confirmation.
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (6-Bar Low - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  crossUp,
  rollingMin,
  shiftArr,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates RSI Pullback strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function rsiPullback(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 7) {
    return { signal, stop };
  }

  // Find the minimum RSI value over the previous 6 bars
  const lowRsi = shiftArr(rollingMin(f.rsi, 6), 1);
  
  // CrossUp vector detection: RSI crossing above 50 mid-line
  const cross = crossUp(f.rsi, 50);

  for (let i = 1; i < n; i++) {
    if (!cross[i]) continue;

    // 1. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    const currentRsi = f.rsi[i];
    const prevMinRsi = lowRsi[i];
    const ema50Val = f.ema50[i];

    // 2. Valid Levels Guard: RSI and EMA50 must be finite
    if (
      !Number.isFinite(currentRsi) ||
      !Number.isFinite(prevMinRsi) ||
      !Number.isFinite(ema50Val) ||
      ema50Val <= 0
    ) {
      continue;
    }

    // 3. Washout Dip Guard: RSI must have dipped below 40 recently (momentum reload)
    if (prevMinRsi >= 40) continue;

    // 4. Macro Trend Alignment: Price must be strictly above the 50 EMA.
    // (Prevents treating a weak oversold bounce in a downtrend as a momentum buy)
    if (f.c[i] <= ema50Val) continue;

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
  id: 'RSI_PULLBACK',
  name: 'RSI pullback',
  category: 'MOMENTUM',
  enabled: true,
  fn: rsiPullback,
});