/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/PULLBACK/SWING_SUPERTREND_FLIP.ts
 * SUPERTREND BULLISH FLIP & REGIME SHIFT STRATEGY (SWING)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Olivier Seban's Supertrend (10, 3.0) Bullish
 * Flip strategy over vectorized daily/swing FeatureFrame typed buffers. Triggers
 * when the Supertrend direction flips from bearish (-1) to bullish (+1) in an
 * established macro bull regime (Price > 200 SMA / Uptrend), confirmed by a
 * decisive green candle close (Close > Open) and a protected stop-loss anchored
 * to the Supertrend trailing support line with an ATR safety clamp.
 *
 * Public Repo Benchmarks:
 *   - Olivier Seban: Supertrend Volatility Trailing System.
 *   - QuantConnect Lean: Supertrend Regime Shift & Momentum Model.
 *   - TA-Lib / CCXT: O(1) typed-array vectorization without GC pauses.
 *   - LMAX Disruptor: Protected trailing line SL with volatility clamping.
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Supertrend Flip strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swingSupertrend(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 25) {
    return { signal, stop };
  }

  for (let i = 20; i < n; i++) {
    const stDirCur = f.stDir[i];
    const stDirPrev = f.stDir[i - 1];
    const stLineVal = f.stLine[i];

    // 1. Finite Level Guard: Supertrend line, Close, and Open must be valid numbers
    if (
      !Number.isFinite(stLineVal) ||
      !Number.isFinite(f.c[i]) ||
      !Number.isFinite(f.o[i]) ||
      stLineVal <= 0
    ) {
      continue;
    }

    // 2. Exact Supertrend Bullish Flip Trigger:
    // Direction flips from bearish (-1) to bullish (+1)
    const isFlip = stDirCur > 0 && stDirPrev < 0;
    if (!isFlip) {
      continue;
    }

    // 3. Bullish Reversal Candle Confirmation:
    // Avoids flipping on single-bar down gaps or whipsaws — bar must close green
    if (f.c[i] <= f.o[i]) {
      continue;
    }

    // 4. Macro Bull Market Regime: Price must be trading strictly above 200 SMA
    const above200 = Number.isFinite(f.sma200[i]) && f.sma200[i] > 0
      ? f.c[i] > f.sma200[i]
      : f.uptrend[i] === 1;

    if (!above200) {
      continue;
    }

    const curAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 5. Signal Confirmed
    signal[i] = 1;

    // 6. Structural Protected Initial SL: Anchored to the Supertrend trailing support line,
    // clamped to ensure it is at least 0.4x ATR below current entry close and capped at 2.8x ATR.
    const baselineSl = Math.min(stLineVal, f.c[i] - 0.4 * curAtr);
    const cappedSl = f.c[i] - 2.8 * curAtr;
    stop[i] = Math.max(baselineSl, cappedSl);
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SWING_SUPERTREND_FLIP',
  name: 'Supertrend flip (Swing)',
  category: 'SWING_PULLBACK',
  enabled: true,
  fn: swingSupertrend,
});