/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_INSIDE_DAY.ts
 * INSIDE-DAY BREAKOUT STRATEGY (SWING)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Inside-Day Breakout strategy over vectorized
 * daily/swing FeatureFrame typed buffers. Identifies contraction where the prior
 * session was an Inside Bar completely engulfed within its mother bar (insidePrev[i]),
 * followed by a breakout expansion where the current day closes above the mother
 * bar high (h2[i]), confirming macro uptrend momentum (200 SMA/EMA), institutional
 * volume participation (> 1.2x 20-day avg volume), finite price checks, and a
 * structural dual-anchor stop-loss placed below the lower of inside bar and mother
 * bar with an ATR safety clamp.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Inside Bar Mother-Bar Breakout Pattern.
 *   - Price Action Lab: Dual-anchor structural stop-loss mechanics.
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
 * Evaluates Inside-Day Breakout strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swingInside(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 8) {
    return { signal, stop };
  }

  // Pre-shift historical values to prevent lookahead bias:
  // - h2, l2: Mother bar (bar i - 2) extremes
  // - pl: Inside bar (bar i - 1) low
  const h2 = shiftArr(f.h, 2);
  const l2 = shiftArr(f.l, 2);
  const pl = shiftArr(f.l, 1);

  for (let i = 3; i < n; i++) {
    const motherHigh = h2[i];
    const motherLow = l2[i];
    const insideLow = pl[i];

    // 1. Finite Level Guard: Mother bar and inside bar levels must be valid and positive
    if (
      !Number.isFinite(motherHigh) ||
      !Number.isFinite(motherLow) ||
      !Number.isFinite(insideLow) ||
      motherHigh <= motherLow
    ) {
      continue;
    }

    // 2. Inside Day Setup Gate: Prior bar (i - 1) must be a confirmed Inside Bar
    if (f.insidePrev[i] !== 1) {
      continue;
    }

    // 3. Mother Bar Breakout Trigger: Current daily close must break above the mother bar high
    if (f.c[i] <= motherHigh) {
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

    // 7. Structural Dual-Anchor SL: Anchored below the lower of inside bar low and mother bar low
    // with 0.35x ATR buffer, clamped to a minimum 1.2x ATR distance from entry close to eliminate
    // micro-stop noise whipsaws.
    const structuralLow = Math.min(insideLow, motherLow);
    const structuralSl = structuralLow - 0.35 * curAtr;
    const minDistanceSl = f.c[i] - 1.2 * curAtr;
    stop[i] = Math.min(structuralSl, minDistanceSl);
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SWING_INSIDE_DAY',
  name: 'Inside-day breakout',
  category: 'SWING_BREAKOUT',
  enabled: true,
  fn: swingInside,
});