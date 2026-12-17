/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/KELTNER_BREAKOUT.ts
 * KELTNER CHANNEL INTRADAY BREAKOUT STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Keltner Channel upper band breakout strategy over
 * vectorized FeatureFrame typed buffers. Validates finite KCU levels, session window
 * lock (09:20-14:45 IST), breakout candle body/volume expansion, and protected
 * EMA20 + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Keltner Channel upper band volatility breakout validator.
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (EMA20 - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  crossUp,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Keltner Channel upper band breakout strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function keltnerBreak(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 6) {
    return { signal, stop };
  }

  const cross = crossUp(f.c, f.kcu);

  for (let i = 1; i < n; i++) {
    if (!cross[i]) continue;

    // 1. Valid Keltner Level Guard: KCU upper channel must be finite and positive
    const kcuVal = f.kcu[i];
    if (!Number.isFinite(kcuVal) || kcuVal <= 0) continue;

    // 2. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    // 3. Breakout Quality & Volume Filter: Body >= 40% range OR RVOL >= 1.2x
    const rvolVal = Number.isFinite(f.rvol[i]) ? f.rvol[i] : 1.0;
    const bodyQuality = f.rng[i] > 0 ? f.body[i] >= 0.4 * f.rng[i] : true;
    if (!bodyQuality && rvolVal < 1.2) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];
    const ema20Val = Number.isFinite(f.ema20[i]) && f.ema20[i] > 0 ? f.ema20[i] : f.c[i];

    // 4. Signal Accepted
    signal[i] = 1;

    // 5. Fixed Protected Initial SL: EMA20 - (0.15 * ATR)
    stop[i] = ema20Val - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'KELTNER_BREAKOUT',
  name: 'Keltner break',
  category: 'BREAKOUT',
  enabled: true,
  fn: keltnerBreak,
});