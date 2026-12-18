/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_VOL_SQUEEZE.ts
 * VOLATILITY SQUEEZE BREAKOUT STRATEGY (SWING)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Volatility Squeeze Breakout strategy (John Carter
 * TTM Squeeze / Bollinger Band Compression) over vectorized daily/swing FeatureFrame
 * typed buffers. Identifies extreme multi-day volatility contraction where Bollinger
 * Band Width compresses within 10% of its 120-bar low or compresses inside Keltner
 * Channels, followed by an expansion candle closing above the Upper Bollinger Band (bbu),
 * supported by macro trend alignment (200 SMA/EMA), institutional volume surge (> 1.25x),
 * and protected stop-loss anchored to the Middle Band (20 SMA) with an ATR buffer.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: TTM Squeeze Volatility Contraction & Expansion System.
 *   - TA-Lib / CCXT: O(1) typed-array vectorization without GC pauses.
 *   - LMAX Disruptor: Protected mean-reversion baseline (20 SMA) SL with ATR buffer.
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  shiftArr,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Volatility Squeeze Breakout strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swingSqueeze(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 25) {
    return { signal, stop };
  }

  // Pre-shift 1-bar historical values to prevent lookahead bias
  const prevBbw = shiftArr(f.bbw, 1);
  const prevMin = shiftArr(f.bbwMin, 1);

  for (let i = 20; i < n; i++) {
    const bbuVal = f.bbu[i];
    const bbmVal = f.bbm[i];
    const prevBbwVal = prevBbw[i];
    const prevMinVal = prevMin[i];

    // 1. Finite Level Guard: Bollinger Upper & Middle Bands must be valid numbers
    if (!Number.isFinite(bbuVal) || !Number.isFinite(bbmVal)) {
      continue;
    }

    // 2. Volatility Compression Gate:
    // Prior bar must be in a confirmed squeeze (BB inside Keltner) OR
    // Bollinger Band Width must be compressed within 10% of its 120-bar low
    const isCompressed =
      f.squeeze[i - 1] === 1 ||
      (Number.isFinite(prevBbwVal) &&
        Number.isFinite(prevMinVal) &&
        prevMinVal > 0 &&
        prevBbwVal <= prevMinVal * 1.1);

    if (!isCompressed) {
      continue;
    }

    // 3. Volatility Expansion Breakout: Daily close must break above the Upper Bollinger Band
    if (f.c[i] <= bbuVal) {
      continue;
    }

    // 4. Macro Trend Alignment: Must be trading above the 200 SMA / broader uptrend
    const above200 = Number.isFinite(f.sma200[i]) && f.sma200[i] > 0
      ? f.c[i] > f.sma200[i]
      : f.uptrend[i] === 1;

    if (!above200) {
      continue;
    }

    // 5. Volume Expansion Guard: Ignition bar volume must exceed 1.25x 20-bar average volume
    const volOk = f.vavg[i] > 0 ? f.v[i] > 1.25 * f.vavg[i] : true;
    if (!volOk) {
      continue;
    }

    const curAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 6. Signal Confirmed
    signal[i] = 1;

    // 7. Protected Initial SL: Anchored to the Middle Band (20 SMA) with a 0.4x ATR safety buffer,
    // capped at 2.5x ATR to avoid excessive capital risk.
    if (bbmVal > 0 && bbmVal < f.c[i]) {
      const baselineSl = bbmVal - 0.4 * curAtr;
      const cappedSl = f.c[i] - 2.5 * curAtr;
      stop[i] = Math.max(baselineSl, cappedSl);
    } else {
      stop[i] = f.c[i] - 2.2 * curAtr;
    }
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SWING_VOL_SQUEEZE',
  name: 'Volatility squeeze break',
  category: 'SWING_BREAKOUT',
  enabled: true,
  fn: swingSqueeze,
});