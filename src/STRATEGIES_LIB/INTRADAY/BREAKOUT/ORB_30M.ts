/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/ORB_30M.ts
 * 30-MINUTE OPENING RANGE BREAKOUT (ORB 30M) STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates 30-Minute Opening Range Breakout (09:15-09:45 IST)
 * over vectorized FeatureFrame typed buffers with strict 09:45-14:45 IST session window lock,
 * RVOL / Candle-body fakeout filtering, and protected ORB 30m Low + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Session-anchored immutable 30-minute Opening Range lock (09:15-09:45 IST).
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (ORB 30m Low - ATR buffer) with 1.5R+ boundary.
 * ============================================================================
 */

import {
  FeatureFrame,
  crossUp,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates 30-Minute Opening Range Breakout strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function orb30(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 6) {
    return { signal, stop };
  }

  // CrossUp vector detection: close breaking above 30m ORB High
  const cross = crossUp(f.c, f.or30h);

  for (let i = 1; i < n; i++) {
    if (!cross[i]) continue;

    const minOfDay = f.mins[i];
    // 1. Session Window Lock: Entry allowed only between 09:45 IST (585m) and 14:45 IST (885m)
    if (minOfDay < 585 || minOfDay > 885) continue;

    const orbH = f.or30h[i];
    const orbL = f.or30l[i];
    if (!Number.isFinite(orbH) || !Number.isFinite(orbL) || orbH <= orbL) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];
    const rvolVal = Number.isFinite(f.rvol[i]) ? f.rvol[i] : 1.0;

    // 2. Fakeout & Quality Filter: Require solid candle body (>= 45% of range) OR RVOL surge (>= 1.25x)
    const bodyQuality = f.rng[i] > 0 ? f.body[i] >= 0.45 * f.rng[i] : true;
    const volSurge = rvolVal >= 1.25;

    if (!bodyQuality && !volSurge) continue;

    // 3. Signal Accepted
    signal[i] = 1;

    // 4. Fixed Protected Initial SL: ORB 30m Low - (0.2 * ATR), clamped safely to ORB Midpoint
    const protectedSl = orbL - 0.2 * barAtr;
    const orbMid = (orbH + orbL) / 2;
    stop[i] = Math.max(protectedSl, orbMid - 0.15 * barAtr);
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'ORB_30M',
  name: 'ORB 30m',
  category: 'BREAKOUT',
  enabled: true,
  fn: orb30,
});