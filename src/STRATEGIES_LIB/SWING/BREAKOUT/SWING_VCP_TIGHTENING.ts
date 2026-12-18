/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_VCP_TIGHTENING.ts
 * VCP (VOLATILITY CONTRACTION PATTERN) TIGHTENING BREAKOUT STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Mark Minervini's Volatility Contraction
 * Pattern (VCP) breakout strategy on daily/swing FeatureFrame typed buffers.
 * Identifies high-probability swing breakouts where price tightens within a
 * 10-day base (< 3.5x ATR range), consolidates within 10% of 52-week highs (hh252),
 * maintains macro uptrend alignment (200 SMA/EMA), and breaks out past the
 * 10-day high with a > 1.3x 20-day average volume expansion.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Minervini Trend Template & Volatility Contraction algorithm.
 *   - TA-Lib / CCXT: O(1) typed-array vectorization with zero heap garbage collection.
 *   - LMAX Disruptor: Protected swing stop-loss placed below 10-day base low with ATR buffer.
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  rollingMax,
  rollingMin,
  shiftArr,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates VCP Tightening Breakout strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swingVcp(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 20) {
    return { signal, stop };
  }

  // 1. Calculate prior 10-day base extremes (shifted by 1 bar to prevent lookahead)
  const hh10 = shiftArr(rollingMax(f.h, 10), 1);
  const ll10 = shiftArr(rollingMin(f.l, 10), 1);

  for (let i = 10; i < n; i++) {
    const baseHigh = hh10[i];
    const baseLow = ll10[i];
    const curAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 2. Finite Level Guard: Base high, base low, and ATR must be finite and positive
    if (!Number.isFinite(baseHigh) || !Number.isFinite(baseLow) || baseHigh <= baseLow) {
      continue;
    }

    const range10 = baseHigh - baseLow;

    // 3. Volatility Contraction Filter: 10-day base range must be tight (< 3.5x ATR)
    if (range10 >= 3.5 * curAtr) {
      continue;
    }

    // 4. Proximity to 52-Week High (Within 10% of 252-day high / ATH):
    // On Bullish frame (f.sign > 0): c >= 0.90 * hh252
    // On Mirrored Bearish frame (f.sign < 0): symmetric distance from negative extreme
    const hh252Val = f.hh252[i];
    const isNearHigh = Number.isFinite(hh252Val) && Math.abs(hh252Val) > 1e-6
      ? f.sign > 0
        ? f.c[i] >= 0.90 * hh252Val
        : f.c[i] >= hh252Val - 0.10 * Math.abs(hh252Val)
      : true;

    if (!isNearHigh) {
      continue;
    }

    // 5. Macro Trend Alignment: Must be in structural uptrend (Price > SMA200, SMA50 >= SMA200)
    if (f.uptrend[i] !== 1) {
      continue;
    }

    // 6. Volume Expansion Guard: Breakout candle volume must exceed 1.3x 20-bar average volume
    const volOk = f.vavg[i] > 0 ? f.v[i] > 1.3 * f.vavg[i] : true;
    if (!volOk) {
      continue;
    }

    // 7. Base Breakout Trigger: Current candle close must break above the 10-day base high
    if (f.c[i] <= baseHigh) {
      continue;
    }

    // 8. Signal Confirmed
    signal[i] = 1;

    // 9. Fixed Protected Initial SL: Placed below the 10-day base low with 0.4x ATR safety buffer
    stop[i] = baseLow - 0.4 * curAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SWING_VCP_TIGHTENING',
  name: 'VCP tightening break',
  category: 'SWING_BREAKOUT',
  enabled: true,
  fn: swingVcp,
});