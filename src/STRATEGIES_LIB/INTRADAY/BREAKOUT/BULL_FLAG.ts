/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/BULL_FLAG.ts
 * BULL FLAG INTRADAY BREAKOUT STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Bull Flag pattern strategy over vectorized
 * FeatureFrame typed buffers. Validates 6-bar impulse pole (> 2x ATR), 4-bar tight
 * flag consolidation in the upper half of pole range, 09:20-14:45 IST window lock,
 * and protected Flag Low + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Flag/Pennant impulse pole & consolidation breakout engine.
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (Flag Low - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  rollingMax,
  rollingMin,
  shiftArr,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Bull Flag strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function bullFlag(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 13) {
    return { signal, stop };
  }

  const fh = shiftArr(rollingMax(f.h, 4), 1);
  const fl = shiftArr(rollingMin(f.l, 4), 1);
  const poleTop = shiftArr(f.c, 5);
  const poleBot = shiftArr(f.c, 11);

  for (let i = 12; i < n; i++) {
    // 1. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    const pTop = poleTop[i];
    const pBot = poleBot[i];
    const flagH = fh[i];
    const flagL = fl[i];

    if (
      !Number.isFinite(pTop) ||
      !Number.isFinite(pBot) ||
      !Number.isFinite(flagH) ||
      !Number.isFinite(flagL)
    ) {
      continue;
    }

    const pole = pTop - pBot;
    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 2. Impulse Pole Filter: Pole height > 2x ATR
    if (pole <= 2 * barAtr) continue;

    // 3. Tight Flag Consolidation Filter: Flag range < 0.8x ATR & Flag Low in upper half of pole
    if (flagH - flagL >= 0.8 * barAtr) continue;
    if (flagL <= pBot + 0.5 * pole) continue;

    // 4. Flag Breakout Guard: Current candle close > Flag High
    if (f.c[i] <= flagH) continue;

    // 5. Signal Accepted
    signal[i] = 1;

    // 6. Fixed Protected Initial SL: Flag Low - (0.15 * ATR)
    stop[i] = flagL - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'BULL_FLAG',
  name: 'Bull flag',
  category: 'BREAKOUT',
  enabled: true,
  fn: bullFlag,
});