/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/VWAP_EMA_RSI_COMBO.ts
 * VWAP + EMA + RSI MULTI-FACTOR MOMENTUM STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates a multi-factor momentum strategy combining 
 * VWAP, EMA, and RSI over vectorized FeatureFrame typed buffers. Triggers when 
 * RSI crosses above 50, price is strictly above VWAP, and EMA9 > EMA21.
 * Validates finite data levels, session window lock (09:20-14:45 IST), 
 * breakout candle body/volume expansion (RVOL >= 1.25x or body >= 40%), 
 * and protected 6-bar low + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Multi-factor momentum confluence engine with volume filters to avoid fakeouts.
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (6-Bar Low - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  crossUp,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates VWAP + EMA + RSI Combo strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function momentumCombo(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 7) {
    return { signal, stop };
  }

  // CrossUp vector detection: RSI crossing above 50 mid-line
  const cross = crossUp(f.rsi, 50);

  for (let i = 1; i < n; i++) {
    if (!cross[i]) continue;

    // 1. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    const vwapVal = f.vwap[i];
    const ema9Val = f.ema9[i];
    const ema21Val = f.ema21[i];
    const rsiVal = f.rsi[i];

    // 2. Valid Levels Guard: VWAP, EMAs, and RSI must be finite
    if (
      !Number.isFinite(vwapVal) ||
      !Number.isFinite(ema9Val) ||
      !Number.isFinite(ema21Val) ||
      !Number.isFinite(rsiVal) ||
      vwapVal <= 0
    ) {
      continue;
    }

    // 3. Multi-Factor Confluence: Price > VWAP and EMA9 > EMA21
    // (Ensures the RSI 50 cross happens in an established trend, not a counter-trend chop)
    if (f.c[i] <= vwapVal || ema9Val <= ema21Val) continue;

    // 4. Breakout Quality & Volume Filter: Body >= 40% range OR RVOL >= 1.25x
    // (High-confluence setups require volume confirmation to avoid flat-market whipsaws)
    const rvolVal = Number.isFinite(f.rvol[i]) ? f.rvol[i] : 1.0;
    const bodyQuality = f.rng[i] > 0 ? f.body[i] >= 0.4 * f.rng[i] : true;
    if (!bodyQuality && rvolVal < 1.25) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];
    const low6Val = Number.isFinite(f.low6[i]) && f.low6[i] > 0 ? f.low6[i] : f.l[i];

    // 5. Signal Accepted
    signal[i] = 1;

    // 6. Fixed Protected Initial SL: 6-Bar Low - (0.15 * ATR)
    stop[i] = low6Val - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'VWAP_EMA_RSI_COMBO',
  name: 'VWAP+EMA+RSI',
  category: 'MOMENTUM',
  enabled: true,
  fn: momentumCombo,
});