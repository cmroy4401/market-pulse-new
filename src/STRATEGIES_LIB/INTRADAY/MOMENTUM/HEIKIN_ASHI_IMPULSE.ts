/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/HEIKIN_ASHI_IMPULSE.ts
 * HEIKIN-ASHI IMPULSE INTRADAY MOMENTUM STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Heikin-Ashi impulse breakout strategy over 
 * vectorized FeatureFrame typed buffers. Triggers on the first no-lower-wick 
 * bullish Heikin-Ashi candle following a bearish sequence, validating macro trend 
 * alignment (Close > EMA50), session window lock (09:20-14:45 IST), breakout 
 * candle body/volume expansion, and protected 3-bar low + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Heikin-Ashi smoothed momentum validator with structural trend confirmation.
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
 * Evaluates Heikin-Ashi Impulse strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function heikinAshi(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 4) {
    return { signal, stop };
  }

  for (let i = 1; i < n; i++) {
    // 1. Heikin-Ashi Flip Guard: Current HA candle must be a strong impulse (no lower wick)
    // and the previous HA candle must have been bearish (or neutral, but not bullish).
    // (Note: f.sign mirroring handles PE vs CE symmetry seamlessly)
    if (f.haNowickBull[i] !== 1 || f.haBullPrev[i] === 1) continue;

    // 2. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    const ema50Val = f.ema50[i];

    // 3. Valid Levels Guard: EMA50 must be finite
    if (!Number.isFinite(ema50Val) || ema50Val <= 0) continue;

    // 4. Macro Trend Alignment: Price must be strictly above the 50 EMA.
    // (Prevents trading a counter-trend HA flip which is often a trap)
    if (f.c[i] <= ema50Val) continue;

    // 5. Breakout Quality & Volume Filter: Body >= 40% range OR RVOL >= 1.2x
    // (Ensures the impulse is backed by actual momentum, not just smoothing artifact)
    const rvolVal = Number.isFinite(f.rvol[i]) ? f.rvol[i] : 1.0;
    const bodyQuality = f.rng[i] > 0 ? f.body[i] >= 0.4 * f.rng[i] : true;
    if (!bodyQuality && rvolVal < 1.2) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];
    const low3Val = Number.isFinite(f.low3[i]) && f.low3[i] > 0 ? f.low3[i] : f.l[i];

    // 6. Signal Accepted
    signal[i] = 1;

    // 7. Fixed Protected Initial SL: min(Current Low, 3-Bar Low) - (0.15 * ATR)
    const refSlBase = Math.min(f.l[i], low3Val);
    stop[i] = refSlBase - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'HEIKIN_ASHI_IMPULSE',
  name: 'Heikin-Ashi',
  category: 'MOMENTUM',
  enabled: true,
  fn: heikinAshi,
});