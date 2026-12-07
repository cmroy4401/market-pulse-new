// src/strategies/swing/swingBreakoutStrategies.ts
import {
  FeatureFrame,
  rollingMax,
  rollingMin,
  shiftArr,
} from '../featureBuilder';
import { StrategyFn, StrategyResult } from '../intraday/breakoutStrategies';

// 1. VCP Tightening Break (market-lab #1 Swing Winner: tight 10-day base near 52w high + 1.3x vol breakout)
export function swingVcp(f: FeatureFrame): StrategyResult {
  const hh10 = shiftArr(rollingMax(f.h, 10), 1);
  const ll10 = shiftArr(rollingMin(f.l, 10), 1);

  const sig = f.c.map((c, i) => {
    const r10 = hh10[i] - ll10[i];
    const nearHigh = Number.isFinite(f.hh252[i])
      ? f.sign > 0
        ? c >= 0.92 * f.hh252[i]
        : c >= f.hh252[i] - 0.08 * Math.abs(f.hh252[i])
      : true;
    const volOk = f.vavg[i] > 0 ? f.v[i] > 1.3 * f.vavg[i] : true;
    return (
      Number.isFinite(r10) &&
      r10 < 3.6 * f.atr[i] &&
      nearHigh &&
      c > hh10[i] &&
      f.uptrend[i] &&
      volOk
    );
  });
  const stop = ll10.map((l, i) => l - 0.3 * f.atr[i]);
  return { signal: sig, stop };
}

// 2. 20-Day Breakout
export function swingBreakout20(f: FeatureFrame): StrategyResult {
  const sig = f.c.map((c, i) => c > f.hh20[i] && f.uptrend[i]);
  const stop = f.c.map((c, i) => c - 2 * f.atr[i]);
  return { signal: sig, stop };
}

// 3. 55-Day Breakout (Turtle)
export function swingBreakout55(f: FeatureFrame): StrategyResult {
  const sig = f.c.map((c, i) => c > f.hh55[i] && f.uptrend[i]);
  const stop = f.c.map((c, i) => c - 2.5 * f.atr[i]);
  return { signal: sig, stop };
}

// 4. 52-Week High + 1.5x Volume
export function swing52Wk(f: FeatureFrame): StrategyResult {
  const sig = f.c.map(
    (c, i) =>
      Number.isFinite(f.hh252[i]) &&
      c > f.hh252[i] &&
      (f.vavg[i] > 0 ? f.v[i] > 1.5 * f.vavg[i] : true)
  );
  const stop = f.c.map((c, i) => c - 2.5 * f.atr[i]);
  return { signal: sig, stop };
}

// 5. Volatility Squeeze Break (BB Width within 10% of 120-bar low, breaks Upper BB)
export function swingSqueeze(f: FeatureFrame): StrategyResult {
  const prevBbw = shiftArr(f.bbw, 1);
  const prevMin = shiftArr(f.bbwMin, 1);
  const sig = f.c.map(
    (c, i) =>
      prevBbw[i] <= prevMin[i] * 1.1 && c > f.bbu[i] && c > f.sma200[i]
  );
  const stop = f.sma20.map((s, i) => s - 0.5 * f.atr[i]);
  return { signal: sig, stop };
}

// 6. NR7 Breakout (Narrowest range of 7 bars, next bar breaks prior high)
export function swingNr7(f: FeatureFrame): StrategyResult {
  const ph = shiftArr(f.h, 1);
  const pl = shiftArr(f.l, 1);
  const sig = f.c.map((c, i) => i > 0 && f.nr7[i - 1] && c > ph[i] && f.uptrend[i]);
  const stop = pl.map((l, i) => l - 0.3 * f.atr[i]);
  return { signal: sig, stop };
}

// 7. Inside-Day Breakout
export function swingInside(f: FeatureFrame): StrategyResult {
  const h2 = shiftArr(f.h, 2);
  const pl = shiftArr(f.l, 1);
  const sig = f.c.map(
    (c, i) => f.insidePrev[i] && Number.isFinite(h2[i]) && c > h2[i] && f.uptrend[i]
  );
  const stop = pl.map((l, i) => l - 0.3 * f.atr[i]);
  return { signal: sig, stop };
}

// 8. Swing Bull Flag (12%+ pole in 10 bars, tight 5-bar flag < 2 ATR, breaks flag high)
export function swingFlag(f: FeatureFrame): StrategyResult {
  const c5 = shiftArr(f.c, 5);
  const c15 = shiftArr(f.c, 15);
  const fh = shiftArr(rollingMax(f.h, 5), 1);
  const fl = shiftArr(rollingMin(f.l, 5), 1);

  const sig = f.c.map((c, i) => {
    const polePct =
      Number.isFinite(c5[i]) && Number.isFinite(c15[i]) && Math.abs(c15[i]) > 1e-9
        ? f.sign * ((c5[i] / c15[i] - 1) * 100)
        : 0;
    return (
      polePct > 12 &&
      fh[i] - fl[i] < 2.0 * f.atr[i] &&
      c > fh[i] &&
      c > f.sma50[i]
    );
  });
  const stop = fl.map((l, i) => l - 0.3 * f.atr[i]);
  return { signal: sig, stop };
}

// 9. EMA20 / SMA50 Cross
export function swingEmaCross(f: FeatureFrame): StrategyResult {
  const sig = f.ema20.map(
    (e, i) =>
      i > 0 &&
      e > f.sma50[i] &&
      f.ema20[i - 1] <= f.sma50[i - 1] &&
      f.c[i] > f.sma200[i]
  );
  const stop = f.c.map((c, i) => c - 2.5 * f.atr[i]);
  return { signal: sig, stop };
}

// 10. Golden Cross (50 SMA crosses above 200 SMA)
export function swingGoldenCross(f: FeatureFrame): StrategyResult {
  const sig = f.sma50.map(
    (s, i) => i > 0 && s > f.sma200[i] && f.sma50[i - 1] <= f.sma200[i - 1]
  );
  const stop = f.c.map((c, i) => c - 3 * f.atr[i]);
  return { signal: sig, stop };
}

// 11. Pocket Pivot (Up day with volume higher than max down-day volume of last 10 days, near MA)
export function swingPocketPivot(f: FeatureFrame): StrategyResult {
  const pc = shiftArr(f.c, 1);
  const downVol = f.v.map((v, i) => (f.c[i] < pc[i] ? v : 0));
  const maxDownVol = shiftArr(rollingMax(downVol, 10), 1);

  const sig = f.c.map((c, i) => {
    const near50 = f.sign > 0 ? f.l[i] <= f.sma50[i] * 1.05 : f.l[i] <= f.sma50[i] * 0.95;
    return (
      c > pc[i] &&
      f.v[i] > maxDownVol[i] &&
      c > f.ema10[i] &&
      f.uptrend[i] &&
      near50
    );
  });
  const stop = f.c.map((c, i) => c - 2 * f.atr[i]);
  return { signal: sig, stop };
}

// 12. Earnings-Style Gap & Go (Gap > 3%, Volume > 2.5x avg, closes green above 50 SMA)
export function swingGapGo(f: FeatureFrame): StrategyResult {
  const sig = f.c.map(
    (c, i) =>
      f.gap[i] > 3 &&
      (f.vavg[i] > 0 ? f.v[i] > 2.5 * f.vavg[i] : true) &&
      c > f.o[i] &&
      c > f.sma50[i]
  );
  const stop = f.l.map((l, i) => l - 0.3 * f.atr[i]);
  return { signal: sig, stop };
}

export const SWING_BREAKOUT_STRATEGIES: Record<string, StrategyFn> = {
  'VCP tightening break': swingVcp,
  '20-day breakout': swingBreakout20,
  '55-day breakout (Turtle)': swingBreakout55,
  '52-week high + volume': swing52Wk,
  'Volatility squeeze break': swingSqueeze,
  'NR7 breakout': swingNr7,
  'Inside-day breakout': swingInside,
  'Swing bull flag': swingFlag,
  'EMA20/SMA50 cross': swingEmaCross,
  'Golden cross': swingGoldenCross,
  'Pocket pivot': swingPocketPivot,
  'Earnings-style gap & go': swingGapGo,
};