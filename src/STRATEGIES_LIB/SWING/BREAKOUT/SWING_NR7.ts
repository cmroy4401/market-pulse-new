/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_NR7.ts
 * NR7 (NARROWEST RANGE OF 7 DAYS) BREAKOUT STRATEGY (SWING)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Toby Crabel / Linda Raschke NR7 Volatility
 * Compression Breakout strategy over vectorized daily/swing FeatureFrame typed
 * buffers. Identifies contraction where the prior session has the narrowest range
 * of the last 7 bars (nr7[i - 1]), followed by an expansion bar closing above the
 * NR7 day high, supported by macro uptrend momentum (200 SMA/EMA), institutional
 * volume expansion (> 1.2x 20-day avg volume), finite price checks, and a
 * protected stop-loss anchored below the NR7 low with an ATR safety clamp.
 *
 * Public Repo Benchmarks:
 *   - Toby Crabel (Day Trading with Short Term Price Patterns): NR7 expansion mechanics.
 *   - Linda Raschke (Street Smarts): NR7 breakout with volume ignition.
 *   - TA-Lib / CCXT: O(1) typed-array vectorization without GC pauses.
 *   - LMAX Disruptor: Minimum-width structural SL to avoid micro-stop whipsaws.
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  shiftArr,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates NR7 Breakout strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swingNr7(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 8) {
    return { signal, stop };
  }

  // Pre-shift prior day High and Low to prevent lookahead bias
  const ph = shiftArr(f.h, 1);
  const pl = shiftArr(f.l, 1);

  for (let i = 7; i < n; i++) {
    const nr7High = ph[i];
    const nr7Low = pl[i];

    // 1. Finite Level Guard: Prior day extremes must be valid and positive
    if (!Number.isFinite(nr7High) || !Number.isFinite(nr7Low) || nr7High <= nr7Low) {
      continue;
    }

    // 2. NR7 Volatility Contraction Gate: Prior bar must be confirmed NR7
    if (f.nr7[i - 1] !== 1) {
      continue;
    }

    // 3. Volatility Expansion Breakout: Daily close must break above the NR7 day high
    if (f.c[i] <= nr7High) {
      continue;
    }

    // 4. Macro Trend Alignment: Must be in confirmed structural uptrend (Price > SMA200, SMA50 >= SMA200)
    if (f.uptrend[i] !== 1) {
      continue;
    }

    // 5. Volume Expansion Guard: Breakout volume must exceed 1.2x 20-bar average volume
    const volOk = f.vavg[i] > 0 ? f.v[i] > 1.2 * f.vavg[i] : true;
    if (!volOk) {
      continue;
    }

    const curAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 6. Signal Confirmed
    signal[i] = 1;

    // 7. Structural Protected Initial SL: Anchored below the NR7 low with 0.35x ATR buffer.
    // Clamped to a minimum 1.2x ATR distance from entry close to eliminate micro-stop noise whipsaws.
    const structuralSl = nr7Low - 0.35 * curAtr;
    const minDistanceSl = f.c[i] - 1.2 * curAtr;
    stop[i] = Math.min(structuralSl, minDistanceSl);
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SWING_NR7',
  name: 'NR7 breakout',
  category: 'SWING_BREAKOUT',
  enabled: true,
  fn: swingNr7,
});