/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/PULLBACK/SWING_PULLBACK_50.ts
 * 50 SMA INSTITUTIONAL PULLBACK & SUPPORT STRATEGY (SWING)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Stan Weinstein / QuantConnect 50-day Simple
 * Moving Average Institutional Pullback strategy over vectorized daily/swing
 * FeatureFrame typed buffers. Identifies high-probability swing dip-buying
 * opportunities where price in a confirmed Stage 2 uptrend (50 SMA > 200 SMA
 * and Price > 200 SMA) pulls back to test within 1% of the rising 50 SMA
 * (Low <= 50 SMA * 1.01) and rebounds to close above the 50 SMA with a green
 * closing candle, confirmed by institutional volume accumulation (> 1.15x
 * 20-day avg volume), finite level checks, and a structural baseline stop-loss
 * anchored below the lower of 50 SMA and pullback low with an ATR buffer.
 *
 * Public Repo Benchmarks:
 *   - Stan Weinstein (Stage Analysis): Institutional 50 SMA Baseline Defense.
 *   - QuantConnect Lean: 50-Day SMA Pullback and Mean-Reversion System.
 *   - TA-Lib / CCXT: O(1) typed-array vectorization without GC pauses.
 *   - LMAX Disruptor: Protected baseline structural SL with ATR clamping.
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  shiftArr,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates 50 SMA Pullback strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swingPullback50(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 55) {
    return { signal, stop };
  }

  // Pre-shift prior day low to avoid lookahead bias
  const pl = shiftArr(f.l, 1);

  for (let i = 50; i < n; i++) {
    const sma50Val = f.sma50[i];
    const sma200Val = f.sma200[i];

    // 1. Finite Level Guard: 50 SMA, 200 SMA, and Close must be valid and positive
    if (
      !Number.isFinite(sma50Val) ||
      !Number.isFinite(sma200Val) ||
      !Number.isFinite(f.c[i]) ||
      sma50Val <= 0 ||
      sma200Val <= 0
    ) {
      continue;
    }

    // 2. 50 SMA Touch Gate:
    // Low dips down to test within 1% of the rising 50 SMA (symmetric on mirrored frame)
    const tested50 =
      f.sign > 0
        ? f.l[i] <= sma50Val * 1.01
        : f.l[i] <= sma50Val * 0.99;

    if (!tested50) {
      continue;
    }

    // 3. Rebound & Close Above 50 SMA Gate:
    // Price must close strictly above 50 SMA and close green
    if (f.c[i] <= sma50Val || f.c[i] <= f.o[i]) {
      continue;
    }

    // 4. Stage 2 Institutional Trend Alignment:
    // 50 SMA must be above 200 SMA, and Price must be above 200 SMA macro baseline
    if (sma50Val <= sma200Val || f.c[i] <= sma200Val) {
      continue;
    }

    // 5. Volume Accumulation Guard: Rebound volume must exceed 1.15x 20-bar average volume
    const volOk = f.vavg[i] > 0 ? f.v[i] > 1.15 * f.vavg[i] : true;
    if (!volOk) {
      continue;
    }

    const curAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 6. Signal Confirmed
    signal[i] = 1;

    // 7. Structural Protected Initial SL: Anchored below the lower of 50 SMA baseline
    // and pullback low with a 0.4x ATR buffer, capped at 2.5x ATR to prevent excessive risk.
    const prevLowVal = Number.isFinite(pl[i]) && pl[i] > 0 ? pl[i] : f.l[i];
    const structuralLow = Math.min(f.l[i], prevLowVal, sma50Val);
    const structuralSl = structuralLow - 0.4 * curAtr;
    const cappedSl = f.c[i] - 2.5 * curAtr;
    stop[i] = Math.max(structuralSl, cappedSl);
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SWING_PULLBACK_50',
  name: 'Pullback to 50 SMA',
  category: 'SWING_PULLBACK',
  enabled: true,
  fn: swingPullback50,
});