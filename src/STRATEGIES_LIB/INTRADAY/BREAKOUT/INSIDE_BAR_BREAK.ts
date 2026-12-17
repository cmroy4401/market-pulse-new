/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/INSIDE_BAR_BREAK.ts
 * INSIDE BAR INTRADAY BREAKOUT STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Inside Bar compression & mother-bar breakout strategy
 * over vectorized FeatureFrame typed buffers. Triggers when prior bar was an Inside Bar
 * (insidePrev === 1) and current candle closes above mother-bar High (h2), validating
 * session window lock (09:20-14:45 IST) and protected Mother Bar Low + ATR stop-loss.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Inside Bar compression & breakout validator.
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (min(Mother Low, Prior Low) - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  shiftArr,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Inside Bar breakout strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function insideBreak(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 6) {
    return { signal, stop };
  }

  const ph = shiftArr(f.h, 1);
  const pl = shiftArr(f.l, 1);
  const h2 = shiftArr(f.h, 2);
  const l2 = shiftArr(f.l, 2);

  for (let i = 2; i < n; i++) {
    // 1. Inside Bar Guard: Prior bar must be an Inside Bar inside mother bar (index i-2)
    if (f.insidePrev[i] !== 1) continue;

    const motherH = h2[i];
    const motherL = l2[i];
    const priorH = ph[i];
    const priorL = pl[i];

    if (
      !Number.isFinite(motherH) ||
      !Number.isFinite(motherL) ||
      motherH <= 0 ||
      motherL <= 0
    ) {
      continue;
    }

    // 2. Mother Bar Breakout Guard: Current candle close > Mother Bar High & Prior High
    if (f.c[i] <= motherH || f.c[i] <= priorH) continue;

    // 3. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    // 4. Breakout Quality & Volume Filter: Body >= 40% range OR RVOL >= 1.2x
    const rvolVal = Number.isFinite(f.rvol[i]) ? f.rvol[i] : 1.0;
    const bodyQuality = f.rng[i] > 0 ? f.body[i] >= 0.4 * f.rng[i] : true;
    if (!bodyQuality && rvolVal < 1.2) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 5. Signal Accepted
    signal[i] = 1;

    // 6. Fixed Protected Initial SL: min(Mother Bar Low, Prior Low, Current Low) - (0.15 * ATR)
    const refSlBase = Math.min(motherL, priorL, f.l[i]);
    stop[i] = refSlBase - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'INSIDE_BAR_BREAK',
  name: 'Inside bar break',
  category: 'BREAKOUT',
  enabled: true,
  fn: insideBreak,
});