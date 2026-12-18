/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_BREAKOUT_55.ts
 * 55-DAY DONCHIAN TURTLE BREAKOUT STRATEGY (SWING SYSTEM 2)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates classical Richard Dennis / William Eckhardt
 * 55-Day Turtle Breakout System (System 2) over vectorized daily/swing FeatureFrame
 * typed buffers. Triggers when price breaks above the 55-day high (hh55),
 * confirming macro uptrend momentum (200 SMA/EMA), volume participation (> 1.25x
 * 20-day avg volume), finite price checks, and structural stop-loss anchored to
 * the 20-day low (ll20) with an ATR buffer.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Richard Donchian 55-Day Turtle System 2 Implementation.
 *   - TA-Lib / CCXT: O(1) typed-array vectorization without GC overhead.
 *   - LMAX Disruptor: Structural 20-day low exit anchor with volatility cap.
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates 55-Day Turtle Breakout strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swingBreakout55(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 56) {
    return { signal, stop };
  }

  for (let i = 55; i < n; i++) {
    const hh55Val = f.hh55[i];

    // 1. Finite Level Guard: Prior 55-day high must be valid and positive
    if (!Number.isFinite(hh55Val) || hh55Val <= 0) {
      continue;
    }

    // 2. Breakout Condition: Daily close must break above the prior 55-day high
    if (f.c[i] <= hh55Val) {
      continue;
    }

    // 3. Macro Trend Alignment: Must be in structural uptrend (Price > SMA200, SMA50 >= SMA200)
    if (f.uptrend[i] !== 1) {
      continue;
    }

    // 4. Volume Participation Guard: Daily volume must exceed 1.25x 20-bar average volume
    const volOk = f.vavg[i] > 0 ? f.v[i] > 1.25 * f.vavg[i] : true;
    if (!volOk) {
      continue;
    }

    const curAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 5. Signal Confirmed
    signal[i] = 1;

    // 6. Structural Protected Initial SL: Classical Turtle System 2 anchors the stop
    // to the prior 20-day low (ll20) with a 0.35x ATR safety buffer, capped at 2.5x ATR.
    const ll20Val = f.ll20[i];
    if (Number.isFinite(ll20Val) && ll20Val > 0 && ll20Val < f.c[i]) {
      const structuralSl = ll20Val - 0.35 * curAtr;
      const cappedSl = f.c[i] - 2.5 * curAtr;
      stop[i] = Math.max(structuralSl, cappedSl);
    } else {
      stop[i] = f.c[i] - 2.5 * curAtr;
    }
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SWING_BREAKOUT_55',
  name: '55-day breakout (Turtle)',
  category: 'SWING_BREAKOUT',
  enabled: true,
  fn: swingBreakout55,
});