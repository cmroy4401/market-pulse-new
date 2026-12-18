/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/PULLBACK/SWING_PULLBACK_20.ts
 * 20 EMA PULLBACK & BOUNCE STRATEGY (SWING)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Linda Raschke's Holy Grail / QuantConnect
 * 20 EMA Pullback and Rebound strategy over vectorized daily/swing FeatureFrame
 * typed buffers. Identifies high-probability swing dip-buying opportunities where
 * price in an established macro uptrend pulls back to test the rising 20-day EMA
 * (Low <= 20 EMA) and rebounds to close above the 20 EMA with a decisive green
 * candle, confirmed by lower-wick absorption (> 20% of range), macro uptrend
 * alignment (200 SMA/EMA), finite level checks, and a structural dual-anchor
 * stop-loss placed below the lower of current and prior bar with an ATR buffer.
 *
 * Public Repo Benchmarks:
 *   - Linda Raschke (Street Smarts): Holy Grail 20 EMA Pullback System.
 *   - QuantConnect Lean: Institutional Moving Average Pullback Algorithm.
 *   - TA-Lib / CCXT: O(1) typed-array vectorization without GC pauses.
 *   - LMAX Disruptor: Dual-low protected structural SL with volatility clamping.
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  shiftArr,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates 20 EMA Pullback strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swingPullback20(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 25) {
    return { signal, stop };
  }

  // Pre-shift prior day low to avoid lookahead bias
  const pl = shiftArr(f.l, 1);

  for (let i = 20; i < n; i++) {
    const ema20Val = f.ema20[i];

    // 1. Finite Level Guard: 20-day EMA and Close must be valid and positive
    if (!Number.isFinite(ema20Val) || !Number.isFinite(f.c[i]) || ema20Val <= 0) {
      continue;
    }

    // 2. 20 EMA Touch Gate:
    // Low dips down to test or slightly pierce the 20 EMA (symmetric on mirrored frame)
    const touchedEma =
      f.sign > 0
        ? f.l[i] <= ema20Val * 1.002
        : f.l[i] <= ema20Val * 0.998;

    if (!touchedEma) {
      continue;
    }

    // 3. Rebound & Close Above EMA Gate:
    // Price must reclaim and close above 20 EMA with a green closing candle
    if (f.c[i] <= ema20Val || f.c[i] <= f.o[i]) {
      continue;
    }

    // 4. Lower Rejection Wick Confirmation:
    // Requires a lower wick of at least 20% of candle range, proving buyers defended the 20 EMA
    const barRange = Math.max(f.rng[i], 1e-6);
    const lowerWick = Math.min(f.o[i], f.c[i]) - f.l[i];
    if (lowerWick < 0.2 * barRange) {
      continue;
    }

    // 5. Macro Trend Alignment: Must be in confirmed structural uptrend (Price > SMA200, SMA50 >= SMA200)
    if (f.uptrend[i] !== 1) {
      continue;
    }

    const curAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : barRange;

    // 6. Signal Confirmed
    signal[i] = 1;

    // 7. Structural Protected Initial SL: Anchored below the lower of current pullback low
    // and prior bar low with 0.35x ATR buffer, capped at 2.2x ATR to prevent excessive risk.
    const prevLowVal = Number.isFinite(pl[i]) && pl[i] > 0 ? pl[i] : f.l[i];
    const structuralLow = Math.min(f.l[i], prevLowVal);
    const structuralSl = structuralLow - 0.35 * curAtr;
    const cappedSl = f.c[i] - 2.2 * curAtr;
    stop[i] = Math.max(structuralSl, cappedSl);
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SWING_PULLBACK_20',
  name: 'Pullback to 20 EMA',
  category: 'SWING_PULLBACK',
  enabled: true,
  fn: swingPullback20,
});