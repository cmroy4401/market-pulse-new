/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_BREAKOUT_20.ts
 * 20-DAY DONCHIAN CHANNEL BREAKOUT STRATEGY (SWING)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates 20-Day Donchian Breakout strategy over
 * vectorized daily/swing FeatureFrame typed buffers. Triggers when price
 * closes above the prior 20-day high (hh20), validating macro uptrend alignment (200 SMA),
 * volume participation (> 1.2x 20-day avg volume), finite price checks,
 * and structural stop-loss anchored to the 10-day low + ATR buffer.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Richard Donchian 20-Day Turtle Breakout System (System 1).
 *   - TA-Lib / CCXT: O(1) typed-array vectorization without GC overhead.
 *   - LMAX Disruptor: Structural multi-day swing low protected SL.
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates 20-Day Breakout strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swingBreakout20(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 21) {
    return { signal, stop };
  }

  for (let i = 20; i < n; i++) {
    const hh20Val = f.hh20[i];

    // 1. Finite Level Guard: Prior 20-day high must be valid and positive
    if (!Number.isFinite(hh20Val) || hh20Val <= 0) {
      continue;
    }

    // 2. Breakout Condition: Daily close must break above the prior 20-day high
    if (f.c[i] <= hh20Val) {
      continue;
    }

    // 3. Macro Trend Alignment: Must be in structural uptrend (Price > SMA200, SMA50 >= SMA200)
    if (f.uptrend[i] !== 1) {
      continue;
    }

    // 4. Volume Participation Guard: Daily volume must exceed 1.2x 20-bar average volume
    const volOk = f.vavg[i] > 0 ? f.v[i] > 1.2 * f.vavg[i] : true;
    if (!volOk) {
      continue;
    }

    const curAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 5. Signal Confirmed
    signal[i] = 1;

    // 6. Structural Protected Initial SL: Anchored to 10-day low with ATR buffer or 2.2x ATR cap
    const ll10Val = f.ll10[i];
    if (Number.isFinite(ll10Val) && ll10Val > 0 && ll10Val < f.c[i]) {
      const structuralSl = ll10Val - 0.3 * curAtr;
      const cappedSl = f.c[i] - 2.2 * curAtr;
      stop[i] = Math.max(structuralSl, cappedSl);
    } else {
      stop[i] = f.c[i] - 2.0 * curAtr;
    }
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SWING_BREAKOUT_20',
  name: '20-day breakout',
  category: 'SWING_BREAKOUT',
  enabled: true,
  fn: swingBreakout20,
});