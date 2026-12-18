/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/PULLBACK/SWING_3_DOWN_DAYS.ts
 * 3 CONSECUTIVE DOWN DAYS IN UPTREND STRATEGY (SWING)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Larry Connors / Arthur Merrill 3-Day Pullback
 * Mean-Reversion strategy over vectorized daily/swing FeatureFrame typed buffers.
 * Identifies counter-trend pullbacks where the prior 3 consecutive trading sessions
 * recorded sequential lower closes (c1 < c2 and c2 < c3) in a confirmed macro
 * uptrend (Price > 200 SMA / Uptrend), followed by a decisive turnaround session
 * where price closes green and reclaims above the prior day close (Close > Open and
 * Close > Prior Close), eliminating falling-knife traps and protected by a
 * structural stop-loss anchored below the 3-day pullback low with an ATR buffer.
 *
 * Public Repo Benchmarks:
 *   - Larry Connors (Short Term Trading Strategies That Work): 3-Day Pullback System.
 *   - QuantConnect Lean: Consecutive Down-Days Turnaround Reversal Model.
 *   - TA-Lib / CCXT: O(1) typed-array vectorization without GC pauses.
 *   - LMAX Disruptor: 3-day low protected structural SL with volatility clamping.
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  shiftArr,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates 3 Down Days in Uptrend strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swing3Down(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 25) {
    return { signal, stop };
  }

  // Pre-shift prior 3 sessions' close and prior day low to prevent lookahead bias
  const c1 = shiftArr(f.c, 1);
  const c2 = shiftArr(f.c, 2);
  const c3 = shiftArr(f.c, 3);
  const pl = shiftArr(f.l, 1);

  for (let i = 4; i < n; i++) {
    const close1 = c1[i];
    const close2 = c2[i];
    const close3 = c3[i];

    // 1. Finite Level Guard: Prior 3 closes must be valid and positive numbers
    if (
      !Number.isFinite(close1) ||
      !Number.isFinite(close2) ||
      !Number.isFinite(close3) ||
      !Number.isFinite(f.c[i]) ||
      !Number.isFinite(f.o[i]) ||
      close1 <= 0 ||
      close2 <= 0 ||
      close3 <= 0
    ) {
      continue;
    }

    // 2. 3-Day Pullback Pattern Gate:
    // Prior 3 sessions must show consecutive lower closes (c1 < c2 < c3)
    const hadThreeDownDays = close1 < close2 && close2 < close3;
    if (!hadThreeDownDays) {
      continue;
    }

    // 3. Reversal Turnaround Gate:
    // Eliminates falling knife traps — current day must turn green and close above prior day close
    const isTurnaroundGreen = f.c[i] > f.o[i] && f.c[i] > close1;
    if (!isTurnaroundGreen) {
      continue;
    }

    // 4. Macro Bull Market Regime: Must be in a confirmed structural uptrend (Price > 200 SMA / Uptrend)
    if (f.uptrend[i] !== 1) {
      continue;
    }

    const curAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 5. Signal Confirmed
    signal[i] = 1;

    // 6. Structural Protected Initial SL: Anchored below the lowest low of the 3-day pullback
    // with a 0.35x ATR buffer, capped at 2.5x ATR to avoid excessive capital risk.
    const prevLowVal = Number.isFinite(pl[i]) && pl[i] > 0 ? pl[i] : f.l[i];
    const low3Val =
      Number.isFinite(f.low3[i]) && f.low3[i] > 0 ? f.low3[i] : Math.min(f.l[i], prevLowVal);
    const structuralLow = Math.min(f.l[i], prevLowVal, low3Val);
    const structuralSl = structuralLow - 0.35 * curAtr;
    const cappedSl = f.c[i] - 2.5 * curAtr;
    stop[i] = Math.max(structuralSl, cappedSl);
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SWING_3_DOWN_DAYS',
  name: '3 down days in uptrend',
  category: 'SWING_PULLBACK',
  enabled: true,
  fn: swing3Down,
});