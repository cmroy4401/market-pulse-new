/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/PULLBACK/SWING_RSI2_DIP.ts
 * CONNORS RSI(2) OVERSOLD DIP-BUY STRATEGY (SWING)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Larry Connors' 2-period RSI Mean-Reversion
 * Dip-Buying strategy over vectorized daily/swing FeatureFrame typed buffers.
 * Identifies extreme short-term washouts where the 2-period RSI drops into deep
 * oversold territory (prior bar RSI-2 < 12 or current bar < 15) in a confirmed
 * macro bull market (Price > 200 SMA / Uptrend), followed by a decisive turnaround
 * green candle closing above its open and prior close, confirmed by a structural
 * dual-anchor stop-loss placed below the washout low with an ATR safety clamp.
 *
 * Public Repo Benchmarks:
 *   - Larry Connors (Short Term Trading Strategies That Work): RSI(2) Mean Reversion.
 *   - QuantConnect Lean: 2-Period RSI Trend Pullback Algorithm.
 *   - TA-Lib / CCXT: O(1) typed-array vectorization without GC pauses.
 *   - LMAX Disruptor: Protected washout low structural SL with volatility clamping.
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  shiftArr,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Connors RSI(2) Dip strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swingRsi2(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 25) {
    return { signal, stop };
  }

  // Pre-shift prior close, prior RSI-2, and prior low to avoid lookahead bias
  const pc = shiftArr(f.c, 1);
  const prevRsi2 = shiftArr(f.rsi2, 1);
  const pl = shiftArr(f.l, 1);

  for (let i = 20; i < n; i++) {
    const rsi2Cur = f.rsi2[i];
    const rsi2Prev = prevRsi2[i];
    const prevCloseVal = pc[i];

    // 1. Finite Level Guard: RSI values, Close, and Open must be valid numbers
    if (
      !Number.isFinite(rsi2Cur) ||
      !Number.isFinite(f.c[i]) ||
      !Number.isFinite(f.o[i])
    ) {
      continue;
    }

    // 2. Extreme RSI-2 Washout Gate:
    // Prior bar must have plunged below 12 or current bar below 15
    const isWashedOut =
      (Number.isFinite(rsi2Prev) && rsi2Prev < 12) || rsi2Cur < 15;

    if (!isWashedOut) {
      continue;
    }

    // 3. Turnaround Confirmation Gate:
    // Avoids catching falling knives — candle must close green and above prior close
    const isReversalTurn =
      f.c[i] > f.o[i] &&
      (Number.isFinite(prevCloseVal) && prevCloseVal > 0
        ? f.c[i] > prevCloseVal
        : true);

    if (!isReversalTurn) {
      continue;
    }

    // 4. Macro Bull Market Regime: Price must be trading strictly above 200 SMA
    const above200 = Number.isFinite(f.sma200[i]) && f.sma200[i] > 0
      ? f.c[i] > f.sma200[i]
      : f.uptrend[i] === 1;

    if (!above200) {
      continue;
    }

    const curAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 5. Signal Confirmed
    signal[i] = 1;

    // 6. Structural Protected Initial SL: Anchored below the lower of current pullback low
    // and washout prior low with a 0.4x ATR buffer, capped at 2.5x ATR to prevent excessive risk.
    const prevLowVal = Number.isFinite(pl[i]) && pl[i] > 0 ? pl[i] : f.l[i];
    const structuralLow = Math.min(f.l[i], prevLowVal);
    const structuralSl = structuralLow - 0.4 * curAtr;
    const cappedSl = f.c[i] - 2.5 * curAtr;
    stop[i] = Math.max(structuralSl, cappedSl);
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SWING_RSI2_DIP',
  name: 'RSI(2) dip',
  category: 'SWING_PULLBACK',
  enabled: true,
  fn: swingRsi2,
});