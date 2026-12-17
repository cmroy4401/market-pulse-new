/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/BB_SQUEEZE.ts
 * BOLLINGER BAND SQUEEZE INTRADAY BREAKOUT STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Bollinger Band Squeeze strategy over vectorized
 * FeatureFrame typed buffers. Triggers when Bollinger Band was inside Keltner Channel
 * on prior bar (f.squeeze[i-1] === 1) and current candle closes above upper BB band (f.bbu),
 * validating session window lock (09:20-14:45 IST) and protected 20 SMA + ATR stop-loss.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: TTM Squeeze momentum expansion validator.
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (BB Middle / 20 SMA - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Bollinger Band Squeeze strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function bbSqueeze(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 6) {
    return { signal, stop };
  }

  for (let i = 1; i < n; i++) {
    // 1. Squeeze Guard: Bollinger Band must be inside Keltner Channel on prior bar
    if (f.squeeze[i - 1] !== 1) continue;

    const bbuVal = f.bbu[i];
    const bbmVal = f.bbm[i];
    if (!Number.isFinite(bbuVal) || !Number.isFinite(bbmVal) || bbuVal <= 0) continue;

    // 2. Breakout Guard: Current candle close > Upper Bollinger Band
    if (f.c[i] <= bbuVal) continue;

    // 3. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    // 4. Breakout Quality & Volume Filter: Body >= 40% range OR RVOL >= 1.2x
    const rvolVal = Number.isFinite(f.rvol[i]) ? f.rvol[i] : 1.0;
    const bodyQuality = f.rng[i] > 0 ? f.body[i] >= 0.4 * f.rng[i] : true;
    if (!bodyQuality && rvolVal < 1.2) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 5. Signal Accepted
    signal[i] = 1;

    // 6. Fixed Protected Initial SL: BB Middle Band (20 SMA) - (0.15 * ATR)
    stop[i] = bbmVal - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'BB_SQUEEZE',
  name: 'BB squeeze',
  category: 'BREAKOUT',
  enabled: true,
  fn: bbSqueeze,
});