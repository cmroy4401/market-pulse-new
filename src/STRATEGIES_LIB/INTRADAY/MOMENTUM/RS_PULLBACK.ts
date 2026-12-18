/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/RS_PULLBACK.ts
 * RELATIVE STRENGTH LEADER EMA20 PULLBACK STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Relative Strength Leader Pullback strategy over 
 * vectorized FeatureFrame typed buffers. Triggers when a stock significantly 
 * outperforms the benchmark (RS > +0.5%) and dips into the 20 EMA zone 
 * ([EMA20 - 0.5*ATR, EMA20 + 0.1*ATR]) before closing green.
 * Validates finite data levels, macro trend alignment (EMA20 > EMA50), session 
 * window lock (09:20-14:45 IST), and protected 3-bar low + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Relative Strength ranking combined with structural moving average dip-buy (Zero cross-strategy dependencies).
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
 * Evaluates Relative Strength Pullback strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function rsPullback(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 4) {
    return { signal, stop };
  }

  for (let i = 1; i < n; i++) {
    // 1. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    const ema20Val = f.ema20[i];
    const ema50Val = f.ema50[i];
    const rsVal = f.rs[i];

    // 2. Valid Levels Guard: EMAs and Relative Strength must be finite
    if (
      !Number.isFinite(ema20Val) ||
      !Number.isFinite(ema50Val) ||
      !Number.isFinite(rsVal) ||
      ema20Val <= 0
    ) {
      continue;
    }

    // 3. Relative Strength Guard: Stock must be outperforming benchmark by > 0.5%
    if (rsVal <= 0.5) continue;

    // 4. Macro Trend Alignment: Fast EMA > Slow EMA (Uptrend required)
    if (ema20Val <= ema50Val) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 5. ATR-Based Pullback Tolerance Zone: 
    // Low must touch or dip slightly below EMA20 (within +0.1 to -0.5 ATR).
    // Deep cuts are rejected to avoid catching a falling knife.
    const dipLowerBound = ema20Val - 0.5 * barAtr;
    const dipUpperBound = ema20Val + 0.1 * barAtr;
    
    if (f.l[i] > dipUpperBound || f.l[i] < dipLowerBound) continue;

    // 6. Rebound Confirmation: Close must be green (C > O) and reclaim above EMA20
    if (f.c[i] <= f.o[i] || f.c[i] <= ema20Val) continue;

    const low3Val = Number.isFinite(f.low3[i]) && f.low3[i] > 0 ? f.low3[i] : f.l[i];

    // 7. Signal Accepted
    signal[i] = 1;

    // 8. Fixed Protected Initial SL: 3-Bar Low - (0.15 * ATR)
    stop[i] = low3Val - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'RS_PULLBACK',
  name: 'RS pullback',
  category: 'MOMENTUM',
  enabled: true,
  fn: rsPullback,
});