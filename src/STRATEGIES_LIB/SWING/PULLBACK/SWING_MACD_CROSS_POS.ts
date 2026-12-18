/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/PULLBACK/SWING_MACD_CROSS_POS.ts
 * MACD BULLISH CROSSOVER IN POSITIVE TERRITORY STRATEGY (SWING)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Gerald Appel's Positive-Territory MACD Momentum
 * Crossover strategy over vectorized daily/swing FeatureFrame typed buffers.
 * Identifies high-conviction swing momentum continuation where the MACD line
 * crosses strictly above the Signal line (macds) while remaining in positive
 * territory above the zero centerline (MACD > 0), confirmed by a decisive green
 * candle close (Close > Open), macro uptrend alignment (200 SMA/EMA), finite
 * level checks, and a structural stop-loss anchored to the prior 10-day swing low
 * with an ATR buffer.
 *
 * Public Repo Benchmarks:
 *   - Gerald Appel (Technical Analysis): Positive MACD Centerline Crossover System.
 *   - QuantConnect Lean: MACD Momentum Trend Continuation Model.
 *   - TA-Lib / CCXT: O(1) typed-array vectorization without GC pauses.
 *   - LMAX Disruptor: 10-day low protected structural SL with ATR clamping.
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Positive MACD Crossover strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swingMacd(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 35) {
    return { signal, stop };
  }

  for (let i = 30; i < n; i++) {
    const macdCur = f.macd[i];
    const macdsCur = f.macds[i];
    const macdPrev = f.macd[i - 1];
    const macdsPrev = f.macds[i - 1];

    // 1. Finite Level Guard: MACD and Signal line values must be valid and finite
    if (
      !Number.isFinite(macdCur) ||
      !Number.isFinite(macdsCur) ||
      !Number.isFinite(macdPrev) ||
      !Number.isFinite(macdsPrev) ||
      !Number.isFinite(f.c[i]) ||
      !Number.isFinite(f.o[i])
    ) {
      continue;
    }

    // 2. Exact MACD Crossover Trigger: MACD line crosses strictly above Signal line
    const isCrossover = macdCur > macdsCur && macdPrev <= macdsPrev;
    if (!isCrossover) {
      continue;
    }

    // 3. Positive Momentum Baseline Gate:
    // Crossover must occur in positive territory above the zero centerline (MACD > 0)
    if (macdCur <= 0) {
      continue;
    }

    // 4. Bullish Reversal Candle Confirmation: Bar must close green
    if (f.c[i] <= f.o[i]) {
      continue;
    }

    // 5. Macro Bull Market Regime: Must be in a confirmed structural uptrend (Price > 200 SMA / Uptrend)
    if (f.uptrend[i] !== 1) {
      continue;
    }

    const curAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 6. Signal Confirmed
    signal[i] = 1;

    // 7. Structural Protected Initial SL: Anchored below the 10-day swing low with a 0.4x ATR buffer,
    // capped at 2.5x ATR to prevent excessive capital risk.
    const ll10Val = f.ll10[i];
    if (Number.isFinite(ll10Val) && ll10Val > 0 && ll10Val < f.c[i]) {
      const structuralSl = ll10Val - 0.4 * curAtr;
      const cappedSl = f.c[i] - 2.5 * curAtr;
      stop[i] = Math.max(structuralSl, cappedSl);
    } else {
      stop[i] = f.c[i] - 2.2 * curAtr;
    }
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SWING_MACD_CROSS_POS',
  name: 'MACD cross > 0',
  category: 'SWING_PULLBACK',
  enabled: true,
  fn: swingMacd,
});