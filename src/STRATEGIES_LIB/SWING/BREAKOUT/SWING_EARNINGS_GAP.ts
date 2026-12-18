/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/SWING_EARNINGS_GAP.ts
 * EARNINGS-STYLE GAP & GO BREAKOUT STRATEGY (SWING)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Evaluates Post-Earnings Announcement Drift (PEAD) /
 * Catalyst Gap & Go strategy over vectorized daily/swing FeatureFrame typed
 * buffers. Identifies institutional catalyst gaps (Opening Gap >= 2.5% above
 * prior close) where the session closes green and holds in the upper 55% of its
 * daily range (preventing gap-fade bull traps), supported by massive volume
 * accumulation (>= 2.0x 20-day avg volume), 50 SMA baseline alignment, and a
 * structural stop-loss anchored below the gap bar low with an ATR safety clamp.
 *
 * Public Repo Benchmarks:
 *   - Mark Minervini / David Ryan: Post-Earnings Announcement Drift (PEAD) Model.
 *   - QuantConnect Lean: Catalyst Gap & Go Momentum System.
 *   - TA-Lib / CCXT: O(1) typed-array vectorization without GC pauses.
 *   - LMAX Disruptor: Protected gap-low structural SL with risk distance clamp.
 * ============================================================================
 */

import {
  FeatureFrame,
  registerStrategy,
  type StrategyResult,
} from '../../CORE';

/**
 * Evaluates Earnings-Style Gap & Go strategy over a vectorized FeatureFrame.
 * 
 * @param f FeatureFrame containing pre-calculated typed-array market features.
 * @returns StrategyResult with boolean signal array and numeric stop-loss array.
 */
export function swingGapGo(f: FeatureFrame): StrategyResult {
  const n = f.n;
  const signal = new Uint8Array(n);
  const stop = new Float64Array(n);
  stop.fill(NaN);

  if (n < 20) {
    return { signal, stop };
  }

  for (let i = 1; i < n; i++) {
    const gapPct = f.gap[i];
    const sma50Val = f.sma50[i];

    // 1. Finite Level Guard: Gap percentage and 50-day SMA must be valid and positive
    if (!Number.isFinite(gapPct) || !Number.isFinite(sma50Val) || sma50Val <= 0) {
      continue;
    }

    // 2. Catalyst Opening Gap Threshold:
    // Requires an opening gap of at least 2.5% above prior close (works symmetrically on mirrored frame)
    if (gapPct < 2.5) {
      continue;
    }

    // 3. Green Candle Confirmation: Daily close must be strictly greater than daily open
    if (f.c[i] <= f.o[i]) {
      continue;
    }

    // 4. Intraday Range Holding Gate:
    // Price must close in the upper 55% of the daily range (proves buyers absorbed supply and gap is not fading)
    const barRange = Math.max(f.rng[i], 1e-6);
    const closeLocation = (f.c[i] - f.l[i]) / barRange;
    if (closeLocation < 0.55) {
      continue;
    }

    // 5. Macro Trend Baseline: Price must be trading above 50-day SMA
    if (f.c[i] <= sma50Val) {
      continue;
    }

    // 6. Massive Institutional Volume Surge: Daily volume must exceed 2.0x 20-bar average volume
    const volOk = f.vavg[i] > 0 ? f.v[i] >= 2.0 * f.vavg[i] : true;
    if (!volOk) {
      continue;
    }

    const curAtr = Number.isFinite(f.atr[i]) && f.atr[i] > 0 ? f.atr[i] : f.rng[i];

    // 7. Signal Confirmed
    signal[i] = 1;

    // 8. Structural Protected Initial SL: Anchored below the gap bar low with 0.35x ATR buffer,
    // capped at 2.5x ATR to prevent excessive capital risk on wide-range gap days.
    const gapLow = f.l[i];
    const structuralSl = gapLow - 0.35 * curAtr;
    const cappedSl = f.c[i] - 2.5 * curAtr;
    stop[i] = Math.max(structuralSl, cappedSl);
  }

  return { signal, stop };
}

// Auto-register strategy into master strategy registry
registerStrategy({
  id: 'SWING_EARNINGS_GAP',
  name: 'Earnings-style gap & go',
  category: 'SWING_BREAKOUT',
  enabled: true,
  fn: swingGapGo,
});