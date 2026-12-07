// src/strategies/intraday/candleStrategies.ts
import { FeatureFrame, shiftArr } from '../featureBuilder';
import { StrategyFn, StrategyResult } from './breakoutStrategies';

// 28. Engulfing @EMA (Bullish Engulfing touching EMA20 or VWAP)
export function engulfEma(f: FeatureFrame): StrategyResult {
  const pl = shiftArr(f.l, 1);
  const sig = f.bullEngulf.map((be, i) => {
    const ref = Math.max(f.ema20[i], f.vwap[i]);
    const near = f.sign > 0 ? f.l[i] <= ref * 1.002 : f.l[i] <= ref * 0.998;
    return be && near;
  });
  const stop = f.l.map((l, i) => Math.min(l, pl[i]) - 0.1 * f.atr[i]);
  return { signal: sig, stop };
}

// 29. Hammer @VWAP (Hammer candle testing VWAP and closing above VWAP)
export function hammerVwap(f: FeatureFrame): StrategyResult {
  const sig = f.hammer.map((hm, i) => {
    const touch = f.sign > 0 ? f.l[i] <= f.vwap[i] * 1.001 : f.l[i] <= f.vwap[i] * 0.999;
    return hm && touch && f.c[i] > f.vwap[i];
  });
  const stop = f.l.map((l, i) => l - 0.1 * f.atr[i]);
  return { signal: sig, stop };
}

// 30. 3 Soldiers (Three White Soldiers / Three Black Crows aligned with VWAP)
export function threeSoldiers(f: FeatureFrame): StrategyResult {
  const sig = f.soldiers.map((s, i) => s && f.c[i] > f.vwap[i]);
  const stop = f.low3.map((l3, i) => l3 - 0.1 * f.atr[i]);
  return { signal: sig, stop };
}

// 31. Morning Star (3-bar Morning Star / Evening Star reversal)
export function morningStarStrat(f: FeatureFrame): StrategyResult {
  const sig = [...f.morningStar];
  const stop = f.low3.map((l3, i) => l3 - 0.1 * f.atr[i]);
  return { signal: sig, stop };
}

// 32. Marubozu HOD (Strong Marubozu candle breaking High of Day)
export function marubozuHod(f: FeatureFrame): StrategyResult {
  const sig = f.marubozuBull.map(
    (mb, i) => mb && Number.isFinite(f.hodPrev[i]) && f.c[i] > f.hodPrev[i]
  );
  return { signal: sig, stop: [...f.l] };
}

export const CANDLE_STRATEGIES: Record<string, StrategyFn> = {
  'Engulfing @EMA': engulfEma,
  'Hammer @VWAP': hammerVwap,
  '3 soldiers': threeSoldiers,
  'Morning star': morningStarStrat,
  'Marubozu HOD': marubozuHod,
};