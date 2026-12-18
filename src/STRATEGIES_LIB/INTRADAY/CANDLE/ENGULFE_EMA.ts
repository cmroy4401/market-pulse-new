/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/CANDLE/ENGULFE_EMA.ts
 * BULLISH / BEARISH ENGULFING @ EMA & VWAP STRATEGY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Candlestick Engulfing pattern at key dynamic
 * support levels (20 EMA and VWAP) over vectorized FeatureFrame typed buffers.
 * Validates finite EMA/VWAP levels, dynamic support proximity (<= 0.2% buffer),
 * volume expansion or solid candle body, session window lock (09:20-14:45 IST),
 * and protected pattern low + ATR stop-loss calculation.
 *
 * Public Repo Benchmarks:
 *   - QuantConnect Lean: Candlestick pattern recognition filtered by dynamic trend baseline.
 *   - TA-Lib / CCXT: O(1) typed-array calculation without heap memory allocation.
 *   - LMAX Disruptor: Fixed protected initial SL (min(Current Low, Prior Low) - ATR buffer).
 * ============================================================================
 */

import {
  FeatureFrame,
  shiftArr,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Engulfing @EMA/VWAP strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function engulfEma(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 4) {
    return { signal, stop };
  }

  const pl = shiftArr(f.l, 1);

  for (let i = 1; i < n; i++) {
    // 1. Candlestick Pattern Guard: Current bar must form an engulfing pattern
    // (Note: `f.bullEngulf` evaluates bullish engulfing on standard frame,
    // and bearish engulfing automatically on the mirrored fBear frame)
    if (f.bullEngulf[i] !== 1) continue;

    // 2. Session Window Lock: Entry allowed after 1st bar (k > 0) up to 14:45 IST (mins <= 885)
    if (f.k[i] <= 0 || f.mins[i] > 885) continue;

    const ema20Val = f.ema20[i];
    const vwapVal = f.vwap[i];

    // 3. Valid Levels Guard: EMA20 and VWAP must be finite and positive
    if (
      !Number.isFinite(ema20Val) ||
      !Number.isFinite(vwapVal) ||
      ema20Val <= 0 ||
      vwapVal <= 0
    ) {
      continue;
    }

    // 4. Dynamic Level Proximity: Pattern low must test near or below the dynamic baseline
    const ref = Math.max(ema20Val, vwapVal);
    const near =
      f.sign > 0
        ? f.l[i] <= ref * 1.002
        : f.l[i] <= ref * 0.998;

    if (!near) continue;

    // 5. Volume / Body Confluence Filter: Body >= 45% of range OR RVOL >= 1.0x
    // (Filters out weak, low-liquidity engulfing false-breakout candles)
    const rvolVal = Number.isFinite(f.rvol[i]) ? f.rvol[i] : 1.0;
    const bodyQuality = f.rng[i] > 0 ? f.body[i] >= 0.45 * f.rng[i] : true;
    if (!bodyQuality && rvolVal < 1.0) continue;

    const barAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];
    const priorL = Number.isFinite(pl[i]) ? pl[i] : f.l[i];

    // 6. Signal Accepted
    signal[i] = 1;

    // 7. Fixed Protected Initial SL: min(Current Low, Prior Low) - (0.15 * ATR)
    const refSlBase = Math.min(f.l[i], priorL);
    stop[i] = refSlBase - 0.15 * barAtr;
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'ENGULFE_EMA',
  name: 'Engulfing @EMA',
  category: 'CANDLE',
  enabled: true,
  fn: engulfEma,
});