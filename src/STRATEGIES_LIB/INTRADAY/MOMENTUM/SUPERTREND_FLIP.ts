/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/SUPERTREND_FLIP.ts
 * SUPERTREND FLIP INTRADAY MOMENTUM STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Supertrend directional flip strategy over 
 * vectorized FeatureFrame typed buffers. Triggers when the Supertrend (10, 3.0) 
 * flips from bearish to bullish, validating finite trend lines, session window 
 * lock (09:20-14:45 IST), momentum/volatility confirmation (ADX >= 20 or RVOL >= 1.25x),
 * and protected Supertrend Line + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Trend flip momentum expansion validator (filters chop).
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (Trend Line - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Supertrend Flip strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function supertrendFlip(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 2) {
    return { signal, stop };
  }

  for (let i = 1; i < n; i++) {
    // 1. Flip Detection: Current bar direction is Bullish (> 0) while prior was Bearish (< 0)
    // (Note: `f.sign` mirrors PE data automatically, making this logic perfectly symmetric)
    if (!(f.stDir[i] > 0 && f.stDir[i - 1] < 0)) continue;

    // 2. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    const stLineVal = f.stLine[i];
    
    // 3. Valid Levels Guard: Supertrend line must be finite and positive
    if (!Number.isFinite(stLineVal) || stLineVal <= 0) continue;

    const adxVal = Number.isFinite(f.adx[i]) ? f.adx[i] : 0;
    const rvolVal = Number.isFinite(f.rvol[i]) ? f.rvol[i] : 1.0;

    // 4. Momentum / Volatility Expansion Guard:
    // Supertrend frequently whipsaws in sideways/chop zones.
    // Require either a strong ADX trend confirmation (>= 20) OR a volume surge (>= 1.25x).
    if (adxVal < 20 && rvolVal < 1.25) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 5. Signal Accepted
    signal[i] = 1;

    // 6. Fixed Protected Initial SL: Supertrend Line - (0.15 * ATR)
    stop[i] = stLineVal - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SUPERTREND_FLIP',
  name: 'Supertrend flip',
  category: 'MOMENTUM',
  enabled: true,
  fn: supertrendFlip,
});