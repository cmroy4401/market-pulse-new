// src/strategies/swing/swingPullbackStrategies.ts
import { FeatureFrame, shiftArr } from '../featureBuilder';
import { StrategyFn, StrategyResult } from '../intraday/breakoutStrategies';

// 13. Pullback to 20 EMA
export function swingPullback20(f: FeatureFrame): StrategyResult {
  const pl = shiftArr(f.l, 1);
  const sig = f.c.map(
    (c, i) =>
      f.l[i] <= f.ema20[i] && c > f.ema20[i] && c > f.o[i] && f.uptrend[i]
  );
  const stop = f.l.map((l, i) => Math.min(l, pl[i]) - 0.5 * f.atr[i]);
  return { signal: sig, stop };
}

// 14. Pullback to 50 SMA
export function swingPullback50(f: FeatureFrame): StrategyResult {
  const sig = f.c.map((c, i) => {
    const near50 = f.sign > 0 ? f.l[i] <= f.sma50[i] * 1.01 : f.l[i] <= f.sma50[i] * 0.99;
    return (
      near50 &&
      c > f.sma50[i] &&
      c > f.o[i] &&
      c > f.sma200[i] &&
      f.sma50[i] > f.sma200[i]
    );
  });
  const stop = f.l.map((l, i) => l - 0.5 * f.atr[i]);
  return { signal: sig, stop };
}

// 15. RSI(2) Dip (Oversold RSI(2) < 10 above 200 SMA)
export function swingRsi2(f: FeatureFrame): StrategyResult {
  const sig = f.c.map((c, i) => f.rsi2[i] < 10 && c > f.sma200[i]);
  const stop = f.c.map((c, i) => c - 2.5 * f.atr[i]);
  return { signal: sig, stop };
}

// 16. 3 Down Days in Uptrend
export function swing3Down(f: FeatureFrame): StrategyResult {
  const c1 = shiftArr(f.c, 1);
  const c2 = shiftArr(f.c, 2);
  const c3 = shiftArr(f.c, 3);
  const sig = f.c.map(
    (c, i) => c < c1[i] && c1[i] < c2[i] && c2[i] < c3[i] && f.uptrend[i]
  );
  const stop = f.c.map((c, i) => c - 2.5 * f.atr[i]);
  return { signal: sig, stop };
}

// 17. Close Under Lower Bollinger (Mean Reversion above 200 SMA)
export function swingBbLow(f: FeatureFrame): StrategyResult {
  const sig = f.c.map((c, i) => c < f.bbl[i] && c > f.sma200[i]);
  const stop = f.c.map((c, i) => c - 2.5 * f.atr[i]);
  return { signal: sig, stop };
}

// 18. MACD Cross > 0
export function swingMacd(f: FeatureFrame): StrategyResult {
  const sig = f.macd.map(
    (m, i) =>
      i > 0 &&
      m > f.macds[i] &&
      f.macd[i - 1] <= f.macds[i - 1] &&
      m > 0 &&
      f.uptrend[i]
  );
  const stop = f.c.map((c, i) => c - 2.5 * f.atr[i]);
  return { signal: sig, stop };
}

// 19. Supertrend Flip (Swing above 200 SMA)
export function swingSupertrend(f: FeatureFrame): StrategyResult {
  const sig = f.stDir.map(
    (d, i) => i > 0 && d > 0 && f.stDir[i - 1] < 0 && f.c[i] > f.sma200[i]
  );
  return { signal: sig, stop: [...f.stLine] };
}

// 20. ADX Trend Dip-Buy (ADX > 25 & +DI > -DI, closes back above 10 EMA)
export function swingAdxDip(f: FeatureFrame): StrategyResult {
  const pc = shiftArr(f.c, 1);
  const pe10 = shiftArr(f.ema10, 1);
  const sig = f.c.map(
    (c, i) =>
      f.adx[i] > 25 &&
      f.pdi[i] > f.mdi[i] &&
      c > f.ema10[i] &&
      pc[i] <= pe10[i] &&
      f.uptrend[i]
  );
  const stop = f.ll10.map((l, i) => l - 0.3 * f.atr[i]);
  return { signal: sig, stop };
}

// 21. Bullish Engulfing @EMA (Swing)
export function swingEngulf(f: FeatureFrame): StrategyResult {
  const pl = shiftArr(f.l, 1);
  const sig = f.bullEngulf.map((be, i) => {
    const near20 = f.sign > 0 ? f.l[i] <= f.ema20[i] * 1.01 : f.l[i] <= f.ema20[i] * 0.99;
    return be && near20 && f.uptrend[i];
  });
  const stop = f.l.map((l, i) => Math.min(l, pl[i]) - 0.3 * f.atr[i]);
  return { signal: sig, stop };
}

// 22. Hammer @MA (Swing Hammer at 20 EMA or 50 SMA)
export function swingHammer(f: FeatureFrame): StrategyResult {
  const sig = f.hammer.map((hm, i) => {
    const near50 = f.sign > 0 ? f.l[i] <= f.sma50[i] * 1.01 : f.l[i] <= f.sma50[i] * 0.99;
    const near20 = f.l[i] <= f.ema20[i];
    return hm && (near50 || near20) && f.uptrend[i];
  });
  const stop = f.l.map((l, i) => l - 0.3 * f.atr[i]);
  return { signal: sig, stop };
}

// 23. RS Leader Dip-Buy (Strong 63-bar Momentum > 15%, closes back above 10 EMA)
export function swingRsLeader(f: FeatureFrame): StrategyResult {
  const pc = shiftArr(f.c, 1);
  const pe10 = shiftArr(f.ema10, 1);
  const sig = f.c.map(
    (c, i) =>
      c > f.ema10[i] &&
      pc[i] <= pe10[i] &&
      f.roc63[i] > 15 &&
      f.uptrend[i]
  );
  const stop = f.ll10.map((l, i) => l - 0.3 * f.atr[i]);
  return { signal: sig, stop };
}

export const SWING_PULLBACK_STRATEGIES: Record<string, StrategyFn> = {
  'Pullback to 20 EMA': swingPullback20,
  'Pullback to 50 SMA': swingPullback50,
  'RSI(2) dip': swingRsi2,
  '3 down days in uptrend': swing3Down,
  'Close under lower Bollinger': swingBbLow,
  'MACD cross > 0': swingMacd,
  'Supertrend flip (Swing)': swingSupertrend,
  'ADX trend dip-buy': swingAdxDip,
  'Bullish engulfing @EMA': swingEngulf,
  'Hammer @MA': swingHammer,
  'RS leader dip-buy': swingRsLeader,
};