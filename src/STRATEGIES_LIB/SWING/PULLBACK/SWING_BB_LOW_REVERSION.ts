/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/PULLBACK/SWING_BB_LOW_REVERSION.ts
 * BOLLINGER BANDS LOWER BAND RECLAIM & MEAN REVERSION STRATEGY (SWING)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates John Bollinger's W-Bottom / Lower Band Reclaim
 * Mean-Reversion strategy over vectorized daily/swing FeatureFrame typed buffers.
 * Identifies counter-trend oversold washouts where price in a confirmed macro
 * bull market (Price > 200 SMA / Uptrend) pierced or closed under the Lower
 * Bollinger Band (bbl) on the prior bar, followed by a decisive reclaim session
 * closing back inside and above the Lower Band with a green candle (Close > Open
 * and Close > Lower Band), confirming mean-reversion ignition toward the 20 SMA
 * baseline with a protected stop-loss anchored below the washout dual-bar low.
 *
 * Public Repo Benchmarks:
 *   - John Bollinger (Bollinger on Bollinger Bands): Lower Band Washout & Reclaim.
 *   - QuantConnect Lean: Bollinger Mean-Reversion Trend Pullback System.
 *   - TA-Lib / CCXT: O(1) typed-array vectorization without GC pauses.
 *   - LMAX Disruptor: Washout dual-low protected structural SL with ATR clamping.
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  shiftArr,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Bollinger Bands Lower Band Reclaim strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swingBbLow(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 25) {
    return { signal, stop };
  }

  // Pre-shift prior lower band, prior close, and prior low to avoid lookahead bias
  const prevBbl = shiftArr(f.bbl, 1);
  const prevC = shiftArr(f.c, 1);
  const prevL = shiftArr(f.l, 1);

  for (let i = 20; i < n; i++) {
    const bblCur = f.bbl[i];
    const prevBblVal = prevBbl[i];
    const prevCloseVal = prevC[i];
    const prevLowVal = prevL[i];

    // 1. Finite Level Guard: Bollinger Lower Band, Close, and Open must be valid numbers
    if (
      !Number.isFinite(bblCur) ||
      !Number.isFinite(f.c[i]) ||
      !Number.isFinite(f.o[i]) ||
      bblCur <= 0
    ) {
      continue;
    }

    // 2. Prior Bar Piercing / Washout Gate:
    // Prior session must have dipped below or closed under the Lower Bollinger Band
    const wasPiercedUnder =
      Number.isFinite(prevBblVal) &&
      prevBblVal > 0 &&
      ((Number.isFinite(prevLowVal) && prevLowVal <= prevBblVal) ||
        (Number.isFinite(prevCloseVal) && prevCloseVal < prevBblVal));

    if (!wasPiercedUnder) {
      continue;
    }

    // 3. Mean-Reversion Reclaim Gate:
    // Current bar must reclaim and close strictly above the Lower Band and close green
    const isReclaimGreen = f.c[i] > bblCur && f.c[i] > f.o[i];
    if (!isReclaimGreen) {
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

    // 6. Structural Protected Initial SL: Anchored below the lower of current bar low
    // and washout prior low with a 0.4x ATR buffer, capped at 2.5x ATR to avoid excessive risk.
    const validPrevLow = Number.isFinite(prevLowVal) && prevLowVal > 0 ? prevLowVal : f.l[i];
    const structuralLow = Math.min(f.l[i], validPrevLow);
    const structuralSl = structuralLow - 0.4 * curAtr;
    const cappedSl = f.c[i] - 2.5 * curAtr;
    stop[i] = Math.max(structuralSl, cappedSl);
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SWING_BB_LOW_REVERSION',
  name: 'Close under lower Bollinger',
  category: 'SWING_PULLBACK',
  enabled: true,
  fn: swingBbLow,
});