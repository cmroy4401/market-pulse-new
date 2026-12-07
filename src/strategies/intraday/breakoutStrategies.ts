// src/strategies/intraday/breakoutStrategies.ts
import {
  FeatureFrame,
  crossUp,
  rollingMax,
  rollingMin,
  shiftArr,
} from '../featureBuilder';

export type StrategyResult = {
  signal: boolean[];
  stop: number[];
};

export type StrategyFn = (f: FeatureFrame) => StrategyResult;

function firstOfDayVal(f: FeatureFrame, arr: number[]): number[] {
  const out = new Array<number>(f.n).fill(NaN);
  let cur = NaN;
  for (let i = 0; i < f.n; i++) {
    if (f.first[i]) cur = arr[i];
    out[i] = cur;
  }
  return out;
}

// 1. ORB 15m (09:15-09:30 Opening Range Breakout; Stop = Midpoint of OR15)
export function orb15(f: FeatureFrame): StrategyResult {
  const sig = crossUp(f.c, f.or15h);
  const stop = f.or15h.map((h, i) => (h + f.or15l[i]) / 2);
  return { signal: sig, stop };
}

// 2. ORB 30m (09:15-09:45 Opening Range Breakout; Stop = Midpoint of OR30)
export function orb30(f: FeatureFrame): StrategyResult {
  const sig = crossUp(f.c, f.or30h);
  const stop = f.or30h.map((h, i) => (h + f.or30l[i]) / 2);
  return { signal: sig, stop };
}

// 3. Gap & Go (Gap > 0.4%, 1st bar green, breaks 1st bar high within first 6 bars)
export function gapAndGo(f: FeatureFrame): StrategyResult {
  const firstH = firstOfDayVal(f, f.h).map((v, i) => (f.k[i] >= 1 ? v : NaN));
  const firstL = firstOfDayVal(f, f.l);
  const firstO = firstOfDayVal(f, f.o);
  const firstC = firstOfDayVal(f, f.c);
  const cross = crossUp(f.c, firstH);
  const sig = cross.map(
    (cx, i) => cx && f.gap[i] > 0.4 && firstC[i] > firstO[i] && f.k[i] <= 6
  );
  return { signal: sig, stop: firstL };
}

// 4. Opening Drive (1st candle of the day is a strong one-way bar in gap direction)
export function openDrive(f: FeatureFrame): StrategyResult {
  const sig = f.c.map(
    (c, i) =>
      f.k[i] === 0 &&
      c > f.o[i] &&
      f.body[i] > 0.7 * f.rng[i] &&
      f.gap[i] > -0.2 &&
      f.rng[i] > f.atr[i]
  );
  return { signal: sig, stop: [...f.l] };
}

// 5. PDH Breakout (Previous Day High / Low breakout)
export function pdhBreak(f: FeatureFrame): StrategyResult {
  const cross = crossUp(f.c, f.pdh);
  const sig = cross.map((cx, i) => cx && f.k[i] > 0);
  const stop = f.low3.map((l3, i) => l3 - 0.2 * f.atr[i]);
  return { signal: sig, stop };
}

// 6. CPR Breakout (Narrow Central Pivot Range < 0.4% width breakout)
export function cprBreak(f: FeatureFrame): StrategyResult {
  const cross = crossUp(f.c, f.cprTop);
  const sig = cross.map((cx, i) => {
    const width = Math.abs(f.cprTop[i] - f.cprBot[i]) / Math.max(Math.abs(f.c[i]), 1e-9);
    return cx && width < 0.004 && f.k[i] > 0;
  });
  const stop = f.cprBot.map((cb, i) => Math.min(cb, f.low3[i]) - 0.1 * f.atr[i]);
  return { signal: sig, stop };
}

// 7. Pivot R1 Break (Standard Pivot R1 / S1 breakout)
export function pivotR1(f: FeatureFrame): StrategyResult {
  const cross = crossUp(f.c, f.r1);
  const sig = cross.map((cx, i) => cx && f.k[i] > 0);
  const stop = f.low3.map((l3, i) => l3 - 0.2 * f.atr[i]);
  return { signal: sig, stop };
}

// 8. Donchian 20 (20-bar channel breakout)
export function donchian20(f: FeatureFrame): StrategyResult {
  const sig = crossUp(f.c, f.dch);
  const stop = f.low6.map((l6, i) => l6 - 0.1 * f.atr[i]);
  return { signal: sig, stop };
}

// 9. Keltner Break (Keltner Channel upper band breakout; Stop = EMA20)
export function keltnerBreak(f: FeatureFrame): StrategyResult {
  const sig = crossUp(f.c, f.kcu);
  return { signal: sig, stop: [...f.ema20] };
}

// 10. BB Squeeze (Bollinger Band inside Keltner on prior bar, then breaks BB Upper)
export function bbSqueeze(f: FeatureFrame): StrategyResult {
  const sig = f.c.map((c, i) => i > 0 && f.squeeze[i - 1] && c > f.bbu[i]);
  return { signal: sig, stop: [...f.bbm] };
}

// 11. NR7 + ORB (Narrowest range of 7 bars + 15m ORB breakout)
export function nr7Orb(f: FeatureFrame): StrategyResult {
  const { signal: orbSig, stop } = orb15(f);
  const sig = orbSig.map((s, i) => s && f.nr7[i]);
  return { signal: sig, stop };
}

// 12. Bull Flag (Pole > 2 ATR in 6 bars, tight 4-bar flag in top half of pole, then breakout)
export function bullFlag(f: FeatureFrame): StrategyResult {
  const fh = shiftArr(rollingMax(f.h, 4), 1);
  const fl = shiftArr(rollingMin(f.l, 4), 1);
  const poleTop = shiftArr(f.c, 5);
  const poleBot = shiftArr(f.c, 11);

  const sig = new Array<boolean>(f.n).fill(false);
  const stop = new Array<number>(f.n).fill(NaN);

  for (let i = 12; i < f.n; i++) {
    const pole = poleTop[i] - poleBot[i];
    const ok =
      pole > 2 * f.atr[i] &&
      fh[i] - fl[i] < 0.8 * f.atr[i] &&
      fl[i] > poleBot[i] + 0.5 * pole;
    sig[i] = ok && f.c[i] > fh[i];
    stop[i] = fl[i] - 0.1 * f.atr[i];
  }
  return { signal: sig, stop };
}

// 13. Inside Bar Break (Previous bar was an Inside Bar, current bar breaks mother bar high)
export function insideBreak(f: FeatureFrame): StrategyResult {
  const ph = shiftArr(f.h, 1);
  const pl = shiftArr(f.l, 1);
  const h2 = shiftArr(f.h, 2);

  const sig = f.c.map(
    (c, i) => f.insidePrev[i] && Number.isFinite(h2[i]) && c > h2[i] && c > ph[i]
  );
  const stop = f.l.map((l, i) => Math.min(pl[i], l) - 0.1 * f.atr[i]);
  return { signal: sig, stop };
}

// 14. Afternoon HOD (After 13:30 IST / 810 mins, breaks High of Day)
export function afternoonHod(f: FeatureFrame): StrategyResult {
  const cross = crossUp(f.c, f.hodPrev);
  const sig = cross.map((cx, i) => f.mins[i] >= 810 && cx);
  const stop = f.low6.map((l6, i) => l6 - 0.1 * f.atr[i]);
  return { signal: sig, stop };
}

export const BREAKOUT_STRATEGIES: Record<string, StrategyFn> = {
  'ORB 15m': orb15,
  'ORB 30m': orb30,
  'Gap & go': gapAndGo,
  'Opening drive': openDrive,
  'PDH breakout': pdhBreak,
  'CPR breakout': cprBreak,
  'Pivot R1 break': pivotR1,
  'Donchian 20': donchian20,
  'Keltner break': keltnerBreak,
  'BB squeeze': bbSqueeze,
  'NR7 + ORB': nr7Orb,
  'Bull flag': bullFlag,
  'Inside bar break': insideBreak,
  'Afternoon HOD': afternoonHod,
};