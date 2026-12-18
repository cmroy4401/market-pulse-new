/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_POCKET_PIVOT.ts
 * POCKET PIVOT BREAKOUT STRATEGY (SWING)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Gil Morales & Chris Kacher's O'Neil Pocket Pivot
 * breakout strategy over vectorized daily/swing FeatureFrame typed buffers. Triggers
 * on an up-day closing above its open and prior close, emerging out of the 10 EMA
 * and within 5% of the 50 SMA baseline, where breakout volume exceeds the maximum
 * down-day volume of the prior 10 sessions AND clears the 20-day average volume baseline,
 * supported by macro uptrend alignment (200 SMA/EMA), finite level validation, and
 * a protected stop-loss anchored below the pocket pivot low with an ATR buffer.
 *
 * Public Repo Benchmarks:
 *   - Gil Morales & Chris Kacher (In the Trading Cockpit with the O'Neil Disciples): Pocket Pivot.
 *   - QuantConnect Lean: Institutional Volume Accumulation & Pocket Pivot Algorithm.
 *   - TA-Lib / CCXT: O(1) typed-array vectorization without GC pauses.
 *   - LMAX Disruptor: Protected pivot bar low structural SL with volatility clamping.
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  rollingMax,
  shiftArr,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Pocket Pivot strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swingPocketPivot(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 20) {
    return { signal, stop };
  }

  // Pre-shift prior close to avoid lookahead bias
  const pc = shiftArr(f.c, 1);

  // Precalculate down-day volume vector using Float64Array without heap garbage collection
  const downVol = new Float64Array(n);
  for (let j = 1; j < n; j++) {
    const prevC = pc[j];
    downVol[j] = Number.isFinite(prevC) && f.c[j] < prevC ? f.v[j] : 0;
  }

  // Max down-day volume over prior 10 sessions (shifted by 1 to exclude current bar)
  const maxDownVol = shiftArr(rollingMax(downVol, 10), 1);

  for (let i = 10; i < n; i++) {
    const prevCloseVal = pc[i];
    const ema10Val = f.ema10[i];
    const sma50Val = f.sma50[i];
    const maxDown = maxDownVol[i];

    // 1. Finite Level Guard: Prior close, moving averages, and volume benchmarks must be valid
    if (
      !Number.isFinite(prevCloseVal) ||
      !Number.isFinite(ema10Val) ||
      !Number.isFinite(sma50Val) ||
      !Number.isFinite(maxDown) ||
      prevCloseVal <= 0 ||
      sma50Val <= 0
    ) {
      continue;
    }

    // 2. Up Day Confirmation: Bar must close higher than prior close and close green
    if (f.c[i] <= prevCloseVal || f.c[i] <= f.o[i]) {
      continue;
    }

    // 3. Pocket Pivot Volume Signature:
    // Volume must exceed the highest down-day volume of the last 10 sessions
    // AND must clear the 20-bar average volume baseline (guards against low-volume dry-up anomalies)
    const volOk =
      f.v[i] > maxDown && (f.vavg[i] > 0 ? f.v[i] >= f.vavg[i] : true);
    if (!volOk) {
      continue;
    }

    // 4. Moving Average Eruption: Price must close above the 10-day EMA
    if (f.c[i] <= ema10Val) {
      continue;
    }

    // 5. Proximity to 50 SMA: Price must be emerging within 5% of the 50-day SMA
    // (Works symmetrically on mirrored fBear frame)
    const near50 =
      f.sign > 0
        ? f.l[i] <= sma50Val * 1.05 && f.c[i] >= sma50Val * 0.95
        : f.l[i] <= sma50Val * 0.95 && f.c[i] >= sma50Val * 1.05;

    if (!near50) {
      continue;
    }

    // 6. Macro Trend Alignment: Must be in confirmed structural uptrend (Price > SMA200, SMA50 >= SMA200)
    if (f.uptrend[i] !== 1) {
      continue;
    }

    const curAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 7. Signal Confirmed
    signal[i] = 1;

    // 8. Structural Protected Initial SL: Anchored below the pocket pivot bar low with 0.35x ATR buffer,
    // capped at 2.2x ATR to prevent excessive capital drawdown.
    const structuralSl = f.l[i] - 0.35 * curAtr;
    const cappedSl = f.c[i] - 2.2 * curAtr;
    stop[i] = Math.max(structuralSl, cappedSl);
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SWING_POCKET_PIVOT',
  name: 'Pocket pivot',
  category: 'SWING_BREAKOUT',
  enabled: true,
  fn: swingPocketPivot,
});