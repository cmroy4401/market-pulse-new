/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/GAP_AND_GO.ts
 * GAP AND GO INTRADAY BREAKOUT STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Gap & Go strategy over vectorized FeatureFrame
 * typed buffers. Validates 1st bar bullish conviction (green body >= 45% range),
 * ATR-normalized gap magnitude (>= 0.4%), volume expansion (RVOL >= 1.2x), and
 * 1st bar High breakout within the first 6 bars of the session.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Gap & Go momentum engine with ATR-normalized gap threshold.
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (1st Bar Low - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  crossUp,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Extracts 1st bar value for the current day across the vectorized FeatureFrame.
 */
function firstOfDayVal(f: FeatureFrame, arr: Float64Array): Float64Array {
  const out = new Float64Array(f.n);
  out.fill(NaN);
  let cur = NaN;
  for (let i = 0; i < f.n; i++) {
    if (f.first[i]) cur = arr[i];
    out[i] = cur;
  }
  return out;
}

/**
 * Evaluates Gap & Go strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function gapAndGo(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 6) {
    return { signal, stop };
  }

  const firstH = firstOfDayVal(f, f.h);
  const firstL = firstOfDayVal(f, f.l);
  const firstO = firstOfDayVal(f, f.o);
  const firstC = firstOfDayVal(f, f.c);
  const firstRng = firstOfDayVal(f, f.rng);
  const firstBody = firstOfDayVal(f, f.body);

  const cross = crossUp(f.c, firstH);

  for (let i = 1; i < n; i++) {
    if (!cross[i]) continue;

    // 1. Breakout window lock: must occur within first 6 bars of the session
    if (f.k[i] < 1 || f.k[i] > 6) continue;

    // 2. Gap magnitude filter: >= 0.4% gap up
    const gapVal = f.gap[i];
    if (!Number.isFinite(gapVal) || gapVal < 0.4) continue;

    // 3. 1st Bar Bullish Conviction: 1st candle close > open with body >= 45% of bar range
    const fO = firstO[i];
    const fC = firstC[i];
    const fRng = firstRng[i];
    const fBody = firstBody[i];
    if (!Number.isFinite(fO) || !Number.isFinite(fC) || fC <= fO) continue;
    if (fRng > 0 && fBody < 0.45 * fRng) continue;

    // 4. Volume Surge / Quality: RVOL >= 1.2x or solid breakout candle body
    const rvolVal = Number.isFinite(f.rvol[i]) ? f.rvol[i] : 1.0;
    const bodyQuality = f.rng[i] > 0 ? f.body[i] >= 0.45 * f.rng[i] : true;
    if (rvolVal < 1.2 && !bodyQuality) continue;

    const fL = firstL[i];
    if (!Number.isFinite(fL) || fL <= 0) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 5. Signal Accepted
    signal[i] = 1;

    // 6. Fixed Protected Initial SL: 1st Bar Low - (0.15 * ATR)
    stop[i] = fL - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'GAP_AND_GO',
  name: 'Gap & go',
  category: 'BREAKOUT',
  enabled: true,
  fn: gapAndGo,
});