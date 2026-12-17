/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/EMA20_PULLBACK.ts
 * 20 EMA PULLBACK & REBOUND INTRADAY STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates 20 EMA Dip-Buy / Pullback strategy over 
 * vectorized FeatureFrame typed buffers. Validates finite EMA levels, macro trend 
 * alignment (EMA20 > EMA50), ATR-based dynamic pullback tolerance zone, 
 * session window lock (09:20-14:45 IST), bullish rebound confirmation, 
 * and protected 3-bar low + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Dynamic tolerance band around Moving Average with rejection confirmation.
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
 * Evaluates 20 EMA Pullback strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function ema20Pullback(f: FeatureFrame): StrategyResult {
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

    // 2. Valid Levels Guard: EMAs must be finite and positive
    if (!Number.isFinite(ema20Val) || !Number.isFinite(ema50Val) || ema20Val <= 0) {
      continue;
    }

    // 3. Macro Trend Alignment: Fast EMA > Slow EMA (Uptrend required)
    // (Note: `f.sign` mirrors PE data automatically, so EMA20 > EMA50 works symmetrically)
    if (ema20Val <= ema50Val) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 4. ATR-Based Pullback Tolerance Zone: 
    // Low must touch or dip slightly below EMA20 (within +0.1 to -0.5 ATR)
    // Deep cuts (> 0.5 ATR below EMA20) are rejected as trend breaks
    const dipLowerBound = ema20Val - 0.5 * barAtr;
    const dipUpperBound = ema20Val + 0.1 * barAtr;
    
    if (f.l[i] > dipUpperBound || f.l[i] < dipLowerBound) {
      continue;
    }

    // 5. Rebound Confirmation: Close must be green (C > O) and reclaim above EMA20
    if (f.c[i] <= f.o[i] || f.c[i] <= ema20Val) continue;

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
  id: 'EMA20_PULLBACK',
  name: 'EMA20 pullback',
  category: 'MOMENTUM',
  enabled: true,
  fn: ema20Pullback,
});