/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/RSI2_DIP.ts
 * CONNORS RSI(2) WASHOUT DIP-BUY STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Connors RSI(2) washout dip-buy strategy over 
 * vectorized FeatureFrame typed buffers. Triggers when the 2-period RSI dips below 
 * extreme thresholds (< 10) on the prior bar, validating macro trend alignment 
 * (Close > EMA50), session window lock (09:20-14:45 IST), bullish rebound confirmation
 * (green candle), and protected 3-bar low + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: High-frequency mean-reversion algorithm using short-period RSI.
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (min(Current Low, 3-Bar Low) - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  shiftArr,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Connors RSI(2) Dip-Buy strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function rsi2Dip(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 4) {
    return { signal, stop };
  }

  const prevRsi2 = shiftArr(f.rsi2, 1);

  for (let i = 1; i < n; i++) {
    // 1. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    const currentRsi2 = f.rsi2[i];
    const prevRsi2Val = prevRsi2[i];
    const ema50Val = f.ema50[i];

    // 2. Valid Levels Guard: RSI2 and EMA50 must be finite
    if (
      !Number.isFinite(currentRsi2) ||
      !Number.isFinite(prevRsi2Val) ||
      !Number.isFinite(ema50Val) ||
      ema50Val <= 0
    ) {
      continue;
    }

    // 3. Washout Dip Guard: Prior bar RSI(2) must be in extreme oversold territory (< 10)
    if (prevRsi2Val >= 10) continue;

    // 4. Macro Trend Alignment: Price must be strictly above the 50 EMA.
    // (A deep washout in a downtrend is a falling knife, not a dip-buy)
    if (f.c[i] <= ema50Val) continue;

    // 5. Rebound Confirmation: Close must be green (C > O)
    if (f.c[i] <= f.o[i]) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];
    const low3Val = Number.isFinite(f.low3[i]) && f.low3[i] > 0 ? f.low3[i] : f.l[i];

    // 6. Signal Accepted
    signal[i] = 1;

    // 7. Fixed Protected Initial SL: min(Current Low, 3-Bar Low) - (0.15 * ATR)
    const refSlBase = Math.min(f.l[i], low3Val);
    stop[i] = refSlBase - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'RSI2_DIP',
  name: 'RSI2 dip',
  category: 'MOMENTUM',
  enabled: true,
  fn: rsi2Dip,
});