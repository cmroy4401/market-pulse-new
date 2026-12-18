/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_EMA_CROSS.ts
 * EMA20 / SMA50 DUAL MOVING AVERAGE CROSSOVER STRATEGY (SWING)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates QuantConnect / Stan Weinstein Stage 2 Dual
 * Moving Average Crossover strategy over vectorized daily/swing FeatureFrame
 * typed buffers. Triggers when the fast 20-day EMA crosses above the medium
 * 50-day SMA, confirming macro uptrend baseline alignment (Price > 200 SMA/EMA),
 * decisive bullish candle close (Close > Open), volume participation (> 1.15x
 * 20-day avg volume), and a structural stop-loss anchored to the prior 10-day low
 * with an ATR buffer.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Dual Moving Average Trend Crossover Algorithm.
 *   - Stan Weinstein (Secrets for Profiting in Bull and Bear Markets): Stage 2 Transition.
 *   - TA-Lib / CCXT: O(1) typed-array vectorization without GC pauses.
 *   - LMAX Disruptor: Structural 10-day swing low protected SL with ATR buffer.
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates EMA20/SMA50 Crossover strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swingEmaCross(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 51) {
    return { signal, stop };
  }

  for (let i = 50; i < n; i++) {
    const ema20Cur = f.ema20[i];
    const sma50Cur = f.sma50[i];
    const ema20Prev = f.ema20[i - 1];
    const sma50Prev = f.sma50[i - 1];

    // 1. Finite Level Guard: Moving average levels must be valid and positive
    if (
      !Number.isFinite(ema20Cur) ||
      !Number.isFinite(sma50Cur) ||
      !Number.isFinite(ema20Prev) ||
      !Number.isFinite(sma50Prev) ||
      ema20Cur <= 0 ||
      sma50Cur <= 0
    ) {
      continue;
    }

    // 2. Exact Crossover Trigger: Fast EMA20 crosses strictly above Medium SMA50
    const isCrossover = ema20Cur > sma50Cur && ema20Prev <= sma50Prev;
    if (!isCrossover) {
      continue;
    }

    // 3. Macro Trend Alignment: Price must be trading above 200 SMA macro baseline
    const above200 = Number.isFinite(f.sma200[i]) && f.sma200[i] > 0
      ? f.c[i] > f.sma200[i]
      : f.uptrend[i] === 1;

    if (!above200) {
      continue;
    }

    // 4. Bullish Confirmation Candle: Bar must close green
    if (f.c[i] <= f.o[i]) {
      continue;
    }

    // 5. Volume Expansion Guard: Daily volume must exceed 1.15x 20-bar average volume
    const volOk = f.vavg[i] > 0 ? f.v[i] > 1.15 * f.vavg[i] : true;
    if (!volOk) {
      continue;
    }

    const curAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 6. Signal Confirmed
    signal[i] = 1;

    // 7. Structural Protected Initial SL: Anchored below the 10-day base low with a 0.4x ATR buffer,
    // capped at 2.5x ATR to avoid excessive capital drawdown.
    const ll10Val = f.ll10[i];
    if (Number.isFinite(ll10Val) && ll10Val > 0 && ll10Val < f.c[i]) {
      const structuralSl = ll10Val - 0.4 * curAtr;
      const cappedSl = f.c[i] - 2.5 * curAtr;
      stop[i] = Math.max(structuralSl, cappedSl);
    } else {
      stop[i] = f.c[i] - 2.2 * curAtr;
    }
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SWING_EMA_CROSS',
  name: 'EMA20/SMA50 cross',
  category: 'SWING_BREAKOUT',
  enabled: true,
  fn: swingEmaCross,
});