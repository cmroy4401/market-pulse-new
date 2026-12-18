/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_BULL_FLAG.ts
 * SWING BULL FLAG BREAKOUT STRATEGY (SWING)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Thomas Bulkowski / QuantConnect Bull Flag
 * Breakout strategy over vectorized daily/swing FeatureFrame typed buffers.
 * Identifies a multi-session impulse pole (>= 8% gain or >= 2.5x ATR thrust)
 * followed by a tight 5-bar flag consolidation (< 2.2x ATR range) sustaining in
 * the upper half of the pole (> 45% pole retention), followed by a breakout close
 * above the flag high, confirmed by 50 SMA alignment, institutional volume surge
 * (> 1.25x 20-day avg volume), and a protected stop-loss anchored below the flag low.
 *
 * Public Repo Benchmarks:
 *   - Thomas Bulkowski (Encyclopedia of Chart Patterns): High-tight flag mechanics.
 *   - QuantConnect Lean: Bull Flag / Pennant pattern recognition algorithm.
 *   - TA-Lib / CCXT: O(1) typed-array vectorization without GC pauses.
 *   - LMAX Disruptor: Protected flag-low structural stop-loss with ATR buffer.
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
 * Evaluates Swing Bull Flag Breakout strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swingFlag(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 20) {
    return { signal, stop };
  }

  // Pre-shift historical values to prevent lookahead bias:
  // - c5: Pole apex close (5 bars ago)
  // - c15: Pole base close (15 bars ago)
  // - fh: 5-bar flag consolidation high (shifted by 1 bar)
  // - fl: 5-bar flag consolidation low (shifted by 1 bar)
  const c5 = shiftArr(f.c, 5);
  const c15 = shiftArr(f.c, 15);
  const fh = shiftArr(rollingMax(f.h, 5), 1);
  const fl = shiftArr(rollingMin(f.l, 5), 1);

  for (let i = 15; i < n; i++) {
    const poleTop = c5[i];
    const poleBot = c15[i];
    const flagHigh = fh[i];
    const flagLow = fl[i];
    const curAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 1. Finite Level Guard: Pole and flag levels must be valid and positive
    if (
      !Number.isFinite(poleTop) ||
      !Number.isFinite(poleBot) ||
      !Number.isFinite(flagHigh) ||
      !Number.isFinite(flagLow) ||
      Math.abs(poleBot) <= 1e-6 ||
      flagHigh <= flagLow
    ) {
      continue;
    }

    const poleMove = poleTop - poleBot;
    const polePct = f.sign * ((poleTop / poleBot - 1) * 100);

    // 2. Adaptive Impulse Pole Gate:
    // Requires a clear upward thrust (>= 8% gain OR >= 2.5x ATR move) over the 10-bar run
    if (polePct < 8.0 && poleMove < 2.5 * curAtr) {
      continue;
    }

    const flagRange = flagHigh - flagLow;

    // 3. Flag Tightness Gate: 5-bar consolidation range must be tight (< 2.2x ATR)
    if (flagRange > 2.2 * curAtr) {
      continue;
    }

    // 4. Upper-Half Retracement Gate: Flag low must remain in the upper half of the pole
    // (flag cannot retrace more than 55% of the initial impulse thrust)
    if (flagLow < poleBot + 0.45 * poleMove) {
      continue;
    }

    // 5. Macro Trend Alignment: Price must be trading above 50 SMA
    if (Number.isFinite(f.sma50[i]) && f.c[i] <= f.sma50[i]) {
      continue;
    }

    // 6. Flag Breakout Condition: Daily close must break above the flag consolidation high
    if (f.c[i] <= flagHigh) {
      continue;
    }

    // 7. Volume Expansion Guard: Breakout volume must exceed 1.25x 20-bar average volume
    const volOk = f.vavg[i] > 0 ? f.v[i] > 1.25 * f.vavg[i] : true;
    if (!volOk) {
      continue;
    }

    // 8. Signal Confirmed
    signal[i] = 1;

    // 9. Structural Protected Initial SL: Anchored below the flag low with 0.35x ATR buffer,
    // capped at 2.5x ATR to avoid excessive capital risk.
    const structuralSl = flagLow - 0.35 * curAtr;
    const cappedSl = f.c[i] - 2.5 * curAtr;
    stop[i] = Math.max(structuralSl, cappedSl);
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SWING_BULL_FLAG',
  name: 'Swing bull flag',
  category: 'SWING_BREAKOUT',
  enabled: true,
  fn: swingFlag,
});