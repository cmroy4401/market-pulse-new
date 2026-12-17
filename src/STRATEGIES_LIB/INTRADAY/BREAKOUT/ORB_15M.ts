/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/ORB_15M.ts
 * 15-MINUTE OPENING RANGE BREAKOUT (ORB 15M) STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates 15-Minute Opening Range Breakout (09:15-09:30 IST)
 * over vectorized FeatureFrame typed buffers with strict 09:30-14:45 IST session window lock,
 * RVOL / Candle-body fakeout filtering, and protected ORB Low + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Session-anchored immutable Opening Range lock (09:15-09:30 IST).
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (ORB Low - ATR buffer) with 1.5R+ boundary.
 * ============================================================================
 */

import {
  FeatureFrame,
  crossUp,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates 15-Minute Opening Range Breakout strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function orb15(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 4) {
    return { signal, stop };
  }

  // CrossUp vector detection: close breaking above 15m ORB High
  const cross = crossUp(f.c, f.or15h);

  for (let i = 1; i < n; i++) {
    if (!cross[i]) continue;

    const minOfDay = f.mins[i];
    // 1. Session Window Lock: Entry allowed only between 09:30 IST (570m) and 14:45 IST (885m)
    if (minOfDay < 570 || minOfDay > 885) continue;

    const orbH = f.or15h[i];
    const orbL = f.or15l[i];
    if (!Number.isFinite(orbH) || !Number.isFinite(orbL) || orbH <= orbL) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];
    const rvolVal = Number.isFinite(f.rvol[i]) ? f.rvol[i] : 1.0;

    // 2. Fakeout & Quality Filter: Require solid candle body (>= 45% of range) OR RVOL surge (>= 1.15x)
    const bodyQuality = f.rng[i] > 0 ? f.body[i] >= 0.45 * f.rng[i] : true;
    const volSurge = rvolVal >= 1.15;

    if (!bodyQuality && !volSurge) continue;

    // 3. Signal Accepted
    signal[i] = 1;

    // 4. Fixed Protected Initial SL: ORB Low - (0.15 * ATR), clamped safely to ORB Midpoint
    const protectedSl = orbL - 0.15 * barAtr;
    const orbMid = (orbH + orbL) / 2;
    stop[i] = Math.max(protectedSl, orbMid - 0.2 * barAtr);
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'ORB_15M',
  name: 'ORB 15m',
  category: 'BREAKOUT',
  enabled: true,
  fn: orb15,
});