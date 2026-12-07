// src/strategies/intraday/momentumStrategies.ts
import {
  FeatureFrame,
  crossUp,
  rollingMin,
  shiftArr,
} from '../featureBuilder';
import { orb15, StrategyFn, StrategyResult } from './breakoutStrategies';

// 15. VWAP Pullback (Touches VWAP and closes back above VWAP as a green candle)
export function vwapPullback(f: FeatureFrame): StrategyResult {
  const sig = f.c.map((c, i) => {
    const touch = f.sign > 0 ? f.l[i] <= f.vwap[i] * 1.0008 : f.l[i] <= f.vwap[i] * 0.9992;
    return touch && c > f.vwap[i] && c > f.o[i] && f.k[i] >= 3;
  });
  const stop = f.l.map((l, i) => Math.min(l, f.low3[i]) - 0.2 * f.atr[i]);
  return { signal: sig, stop };
}

// 16. VWAP Reclaim (Crosses up through VWAP after first 3 bars)
export function vwapReclaim(f: FeatureFrame): StrategyResult {
  const cross = crossUp(f.c, f.vwap);
  const sig = cross.map((cx, i) => cx && f.k[i] >= 3);
  const stop = f.low3.map((l3, i) => l3 - 0.2 * f.atr[i]);
  return { signal: sig, stop };
}

// 17. EMA 9/21 Cross (9 EMA crosses above 21 EMA)
export function emaCross(f: FeatureFrame): StrategyResult {
  const sig = crossUp(f.ema9, f.ema21);
  const stop = f.low6.map((l6, i) => l6 - 0.1 * f.atr[i]);
  return { signal: sig, stop };
}

// 18. EMA20 Pullback (Pullback to 20 EMA inside EMA20 > EMA50 trend)
export function ema20Pullback(f: FeatureFrame): StrategyResult {
  const sig = f.c.map(
    (c, i) =>
      f.l[i] <= f.ema20[i] &&
      c > f.ema20[i] &&
      c > f.o[i] &&
      f.ema20[i] > f.ema50[i]
  );
  const stop = f.low3.map((l3, i) => l3 - 0.2 * f.atr[i]);
  return { signal: sig, stop };
}

// 19. Supertrend Flip (Supertrend 10, 3.0 flips from bearish to bullish)
export function supertrendFlip(f: FeatureFrame): StrategyResult {
  const sig = f.stDir.map((d, i) => i > 0 && d > 0 && f.stDir[i - 1] < 0);
  return { signal: sig, stop: [...f.stLine] };
}

// 20. MACD Cross (MACD crosses above signal line while price > EMA50)
export function macdCross(f: FeatureFrame): StrategyResult {
  const cross = crossUp(f.macd, f.macds);
  const sig = cross.map((cx, i) => cx && f.c[i] > f.ema50[i]);
  const stop = f.low6.map((l6, i) => l6 - 0.1 * f.atr[i]);
  return { signal: sig, stop };
}

// 21. RSI Pullback (6-bar low RSI < 40, then RSI crosses back above 50)
export function rsiPullback(f: FeatureFrame): StrategyResult {
  const lowRsi = shiftArr(rollingMin(f.rsi, 6), 1);
  const cross = crossUp(f.rsi, 50);
  const sig = cross.map((cx, i) => cx && lowRsi[i] < 40);
  const stop = f.low6.map((l6, i) => l6 - 0.1 * f.atr[i]);
  return { signal: sig, stop };
}

// 22. RSI2 Dip (Connors 2-period RSI washout < 10 inside EMA50 uptrend, turns green)
export function rsi2Dip(f: FeatureFrame): StrategyResult {
  const prevRsi2 = shiftArr(f.rsi2, 1);
  const sig = f.c.map(
    (c, i) => prevRsi2[i] < 10 && c > f.o[i] && c > f.ema50[i]
  );
  const stop = f.c.map((c, i) => c - 1.5 * f.atr[i]);
  return { signal: sig, stop };
}

// 23. ADX Trend (ADX > 25 & +DI > -DI, price crosses above 9 EMA)
export function adxTrend(f: FeatureFrame): StrategyResult {
  const cross = crossUp(f.c, f.ema9);
  const sig = cross.map(
    (cx, i) => cx && f.adx[i] > 25 && f.pdi[i] > f.mdi[i]
  );
  const stop = f.low3.map((l3, i) => l3 - 0.2 * f.atr[i]);
  return { signal: sig, stop };
}

// 24. Heikin-Ashi (First no-lower-wick bullish HA candle after bearish HA)
export function heikinAshi(f: FeatureFrame): StrategyResult {
  const sig = f.haNowickBull.map((nw, i) => nw && !f.haBullPrev[i]);
  const stop = f.low3.map((l3, i) => l3 - 0.2 * f.atr[i]);
  return { signal: sig, stop };
}

// 25. VWAP + EMA + RSI Combo (Price > VWAP, EMA9 > EMA21, RSI crosses above 50)
export function momentumCombo(f: FeatureFrame): StrategyResult {
  const cross = crossUp(f.rsi, 50);
  const sig = cross.map(
    (cx, i) => cx && f.c[i] > f.vwap[i] && f.ema9[i] > f.ema21[i]
  );
  const stop = f.low6.map((l6, i) => l6 - 0.1 * f.atr[i]);
  return { signal: sig, stop };
}

// 26. ORB + VWAP + RVOL (15m ORB breakout + Price > VWAP + Relative Volume >= 1.5x)
export function orbVwapRvol(f: FeatureFrame): StrategyResult {
  const { signal: orbSig, stop } = orb15(f);
  const sig = orbSig.map(
    (s, i) =>
      s &&
      f.c[i] > f.vwap[i] &&
      (Number.isFinite(f.rvol[i]) ? f.rvol[i] : 1.5) >= 1.5
  );
  return { signal: sig, stop };
}

// 27. RS Pullback (Relative strength leader > +0.5% bought on EMA20 pullback)
export function rsPullback(f: FeatureFrame): StrategyResult {
  const { signal: pbSig, stop } = ema20Pullback(f);
  const sig = pbSig.map((s, i) => s && f.rs[i] > 0.5);
  return { signal: sig, stop };
}

export const MOMENTUM_STRATEGIES: Record<string, StrategyFn> = {
  'VWAP pullback': vwapPullback,
  'VWAP reclaim': vwapReclaim,
  'EMA 9/21 cross': emaCross,
  'EMA20 pullback': ema20Pullback,
  'Supertrend flip': supertrendFlip,
  'MACD cross': macdCross,
  'RSI pullback': rsiPullback,
  'RSI2 dip': rsi2Dip,
  'ADX trend': adxTrend,
  'Heikin-Ashi': heikinAshi,
  'VWAP+EMA+RSI': momentumCombo,
  'ORB+VWAP+RVOL': orbVwapRvol,
  'RS pullback': rsPullback,
};