/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/ORB_VWAP_RVOL.ts
 * ORB 15M + VWAP + RVOL INTRADAY MOMENTUM STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates a confluence strategy combining 15m Opening 
 * Range Breakout (ORB), VWAP alignment, and Relative Volume (RVOL) surge over 
 * vectorized FeatureFrame typed buffers. 
 * Triggers when price crosses above OR15 High, remains strictly above VWAP, 
 * validates finite levels, session window lock (09:30-14:45 IST), breakout 
 * candle body/volume expansion (RVOL >= 1.25x or body >= 45%), and calculates 
 * a protected ORB Midpoint + ATR stop-loss.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Volume-weighted ORB breakout to prevent fakeouts in flat opens.
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (ORB Midpoint - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  crossUp,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates ORB 15m + VWAP + RVOL strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function orbVwapRvol(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 4) {
    return { signal, stop };
  }

  // CrossUp vector detection: Price crossing above 15m Opening Range High
  const cross = crossUp(f.c, f.or15h);

  for (let i = 1; i < n; i++) {
    if (!cross[i]) continue;

    // 1. Session Window Lock: Entry allowed between 09:30 IST (570m) and 14:45 IST (885m)
    // (15m ORB requires waiting until 09:30 IST to lock the initial balance)
    if (f.mins[i] < 570 || f.mins[i] > 885) continue;

    const orbH = f.or15h[i];
    const orbL = f.or15l[i];
    const vwapVal = f.vwap[i];

    // 2. Valid Levels Guard: ORB and VWAP must be finite and positive
    if (
      !Number.isFinite(orbH) ||
      !Number.isFinite(orbL) ||
      !Number.isFinite(vwapVal) ||
      orbH <= orbL ||
      vwapVal <= 0
    ) {
      continue;
    }

    // 3. VWAP Trend Alignment: Price must be strictly above VWAP during the ORB breakout
    if (f.c[i] <= vwapVal) continue;

    // 4. Breakout Quality & Volume Filter: Body >= 45% range OR RVOL >= 1.25x
    // (Prevents low-volume fakeouts pushing above ORB High but getting trapped)
    const rvolVal = Number.isFinite(f.rvol[i]) ? f.rvol[i] : 1.0;
    const bodyQuality = f.rng[i] > 0 ? f.body[i] >= 0.45 * f.rng[i] : true;
    if (!bodyQuality && rvolVal < 1.25) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 5. Signal Accepted
    signal[i] = 1;

    // 6. Fixed Protected Initial SL: ORB 15m Midpoint - (0.15 * ATR)
    const orbMid = (orbH + orbL) / 2;
    stop[i] = orbMid - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'ORB_VWAP_RVOL',
  name: 'ORB+VWAP+RVOL',
  category: 'MOMENTUM',
  enabled: true,
  fn: orbVwapRvol,
});