/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_52WK_HIGH.ts
 * 52-WEEK HIGH BREAKOUT STRATEGY (SWING)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates 52-Week / 252-Session High Breakout strategy
 * with institutional volume expansion over vectorized daily/swing FeatureFrame
 * typed buffers. Triggers when price closes above the prior 252-day high (hh252),
 * confirming macro uptrend alignment (200 SMA/EMA), heavy institutional volume
 * surge (>= 1.5x 20-day average volume), finite level verification, and a
 * structural stop-loss anchored to the prior 20-day base low with an ATR buffer.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Stan Weinstein Stage 2 / Minervini 52-Week High Breakout.
 *   - TA-Lib / CCXT: O(1) typed-array vectorization without GC pauses.
 *   - LMAX Disruptor: Structural multi-day consolidation low protected SL.
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates 52-Week High Breakout strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swing52Wk(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 60) {
    return { signal, stop };
  }

  for (let i = 20; i < n; i++) {
    const hh252Val = f.hh252[i];

    // 1. Finite Level Guard: Prior 52-week (252-day) high must be valid and non-zero
    if (!Number.isFinite(hh252Val) || Math.abs(hh252Val) <= 1e-6) {
      continue;
    }

    // 2. 52-Week Breakout Condition: Daily close must break above the prior 252-day high
    // (Note: works symmetrically on mirrored fBear frame for 52-week breakdown)
    if (f.c[i] <= hh252Val) {
      continue;
    }

    // 3. Macro Trend Alignment: Must be in confirmed structural uptrend (Price > SMA200, SMA50 >= SMA200)
    if (f.uptrend[i] !== 1) {
      continue;
    }

    // 4. Institutional Volume Surge Guard: Breakout volume must be >= 1.5x 20-day average volume
    const volOk = f.vavg[i] > 0 ? f.v[i] >= 1.5 * f.vavg[i] : true;
    if (!volOk) {
      continue;
    }

    const curAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 5. Signal Confirmed
    signal[i] = 1;

    // 6. Structural Protected Initial SL: Anchored below the 20-day base low with a 0.4x ATR buffer,
    // capped at 2.5x ATR to avoid excessive capital drawdown.
    const ll20Val = f.ll20[i];
    if (Number.isFinite(ll20Val) && ll20Val > 0 && ll20Val < f.c[i]) {
      const structuralSl = ll20Val - 0.4 * curAtr;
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
  id: 'SWING_52WK_HIGH',
  name: '52-week high + volume',
  category: 'SWING_BREAKOUT',
  enabled: true,
  fn: swing52Wk,
});