/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_GOLDEN_CROSS.ts
 * GOLDEN CROSS (50 SMA / 200 SMA) STRATEGY (SWING)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates the classical institutional Golden Cross
 * strategy over vectorized daily/swing FeatureFrame typed buffers. Triggers when
 * the 50-day Simple Moving Average (sma50) crosses strictly above the 200-day
 * Simple Moving Average (sma200), confirming price leadership (Close > 50 SMA and
 * Close > Open), institutional volume participation (> 1.15x 20-day avg volume),
 * warm-up verification (>= 201 bars), and a structural stop-loss anchored to the
 * 20-day swing low with an ATR buffer.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: 50/200 Golden Cross Trend Following System.
 *   - Stan Weinstein (Stage Analysis): Stage 1 to Stage 2 Bullish Transition.
 *   - TA-Lib / CCXT: O(1) typed-array vectorization without GC pauses.
 *   - LMAX Disruptor: Structural 20-day low protected SL with ATR buffer.
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Golden Cross (50 SMA / 200 SMA) strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swingGoldenCross(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  // 1. Warm-up Guard: 50/200 Golden Cross requires at least 201 historical sessions
  if (n < 201) {
    return { signal, stop };
  }

  for (let i = 200; i < n; i++) {
    const sma50Cur = f.sma50[i];
    const sma200Cur = f.sma200[i];
    const sma50Prev = f.sma50[i - 1];
    const sma200Prev = f.sma200[i - 1];

    // 2. Finite Level Guard: Both moving averages must be valid, finite and positive
    if (
      !Number.isFinite(sma50Cur) ||
      !Number.isFinite(sma200Cur) ||
      !Number.isFinite(sma50Prev) ||
      !Number.isFinite(sma200Prev) ||
      sma50Cur <= 0 ||
      sma200Cur <= 0
    ) {
      continue;
    }

    // 3. Exact Crossover Trigger: 50-day SMA crosses strictly above 200-day SMA
    const isCrossover = sma50Cur > sma200Cur && sma50Prev <= sma200Prev;
    if (!isCrossover) {
      continue;
    }

    // 4. Price Leadership Gate:
    // Price must lead the crossover (Close > 50 SMA) and candle must close green
    if (f.c[i] <= sma50Cur || f.c[i] <= f.o[i]) {
      continue;
    }

    // 5. Volume Participation Guard: Daily volume must exceed 1.15x 20-bar average volume
    const volOk = f.vavg[i] > 0 ? f.v[i] > 1.15 * f.vavg[i] : true;
    if (!volOk) {
      continue;
    }

    const curAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 6. Signal Confirmed
    signal[i] = 1;

    // 7. Structural Protected Initial SL: Anchored below the 20-day swing low with a 0.4x ATR buffer,
    // capped at 2.8x ATR to prevent excessive capital drawdown on major regime shifts.
    const ll20Val = f.ll20[i];
    if (Number.isFinite(ll20Val) && ll20Val > 0 && ll20Val < f.c[i]) {
      const structuralSl = ll20Val - 0.4 * curAtr;
      const cappedSl = f.c[i] - 2.8 * curAtr;
      stop[i] = Math.max(structuralSl, cappedSl);
    } else {
      stop[i] = f.c[i] - 2.5 * curAtr;
    }
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SWING_GOLDEN_CROSS',
  name: 'Golden cross',
  category: 'SWING_BREAKOUT',
  enabled: true,
  fn: swingGoldenCross,
});