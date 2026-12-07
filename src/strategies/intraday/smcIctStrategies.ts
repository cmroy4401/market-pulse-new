// src/strategies/intraday/smcIctStrategies.ts
import { FeatureFrame, crossUp } from '../featureBuilder';
import { StrategyFn, StrategyResult } from './breakoutStrategies';

// 33. PDL Sweep (Liquidity sweep below Previous Day Low & close back above PDL)
export function sweepPdl(f: FeatureFrame): StrategyResult {
  const sig = f.c.map(
    (c, i) =>
      Number.isFinite(f.pdl[i]) && f.l[i] < f.pdl[i] && c > f.pdl[i] && f.k[i] > 0
  );
  const stop = f.l.map((l, i) => l - 0.1 * f.atr[i]);
  return { signal: sig, stop };
}

// 34. OR-Low Sweep (Liquidity sweep below 15m Opening Range Low & close back inside)
export function sweepOrl(f: FeatureFrame): StrategyResult {
  const sig = f.c.map(
    (c, i) =>
      f.k[i] >= 3 &&
      Number.isFinite(f.or15l[i]) &&
      f.l[i] < f.or15l[i] &&
      c > f.or15l[i]
  );
  const stop = f.l.map((l, i) => l - 0.1 * f.atr[i]);
  return { signal: sig, stop };
}

// 35. BOS (Break of Structure — decisive close > 60% body through last confirmed swing high)
export function bosStrat(f: FeatureFrame): StrategyResult {
  const cross = crossUp(f.c, f.swh);
  const sig = cross.map((cx, i) => cx && f.body[i] > 0.6 * f.rng[i]);
  const stop = f.swl.map((sl, i) => sl - 0.1 * f.atr[i]);
  return { signal: sig, stop };
}

// 36. Order Block (After a BOS, wait for price to return into last opposing candle & close back above it)
export function orderBlockStrat(f: FeatureFrame): StrategyResult {
  const { signal: b } = bosStrat(f);
  const sig = new Array<boolean>(f.n).fill(false);
  const stop = new Array<number>(f.n).fill(NaN);

  let zone: { hi: number; lo: number } | null = null;
  let born = -1;
  let used = true;

  for (let i = 1; i < f.n; i++) {
    if (zone && (f.day[i] !== f.day[born] || i - born > 30 || f.c[i] < zone.lo)) {
      zone = null;
    }
    if (b[i]) {
      for (let j = i - 1; j >= Math.max(0, i - 12); j--) {
        if (f.c[j] < f.o[j] && f.day[j] === f.day[i]) {
          zone = { hi: f.h[j], lo: f.l[j] };
          born = i;
          used = false;
          break;
        }
      }
      continue;
    }
    if (zone && !used && f.l[i] <= zone.hi && f.c[i] > zone.hi) {
      sig[i] = true;
      stop[i] = zone.lo - 0.1 * f.atr[i];
      used = true;
    }
  }
  return { signal: sig, stop };
}

// 37. FVG Retest (Fair Value Gap formed by > 0.8 ATR candle; first dip into gap that closes back above it)
export function fvgRetestStrat(f: FeatureFrame): StrategyResult {
  const sig = new Array<boolean>(f.n).fill(false);
  const stop = new Array<number>(f.n).fill(NaN);

  let gap: { bot: number; top: number } | null = null;
  let born = -1;

  for (let i = 2; i < f.n; i++) {
    if (gap && (f.day[i] !== f.day[born] || i - born > 24 || f.c[i] < gap.bot)) {
      gap = null;
    }
    if (
      f.l[i] > f.h[i - 2] &&
      f.c[i - 1] - f.o[i - 1] > 0.8 * f.atr[i] &&
      f.day[i - 2] === f.day[i]
    ) {
      gap = { bot: f.h[i - 2], top: f.l[i] };
      born = i;
      continue;
    }
    if (
      gap &&
      i > born + 1 &&
      f.l[i] <= gap.top &&
      f.c[i] > gap.top &&
      f.c[i] > f.o[i]
    ) {
      sig[i] = true;
      stop[i] = gap.bot - 0.1 * f.atr[i];
      gap = null;
    }
  }
  return { signal: sig, stop };
}

// 38. BOS 50% Pullback / OTE (After BOS, pullback into 50%-62% Golden Pocket of impulse leg & green close)
export function bosFibStrat(f: FeatureFrame): StrategyResult {
  const { signal: b } = bosStrat(f);
  const sig = new Array<boolean>(f.n).fill(false);
  const stop = new Array<number>(f.n).fill(NaN);

  let leg: { lo: number; hi: number } | null = null;
  let born = -1;

  for (let i = 1; i < f.n; i++) {
    if (leg) {
      leg.hi = Math.max(leg.hi, f.h[i]);
      if (f.day[i] !== f.day[born] || i - born > 30 || f.l[i] < leg.lo) {
        leg = null;
      }
    }
    if (b[i] && Number.isFinite(f.swl[i])) {
      leg = { lo: f.swl[i], hi: f.h[i] };
      born = i;
      continue;
    }
    if (leg) {
      const span = leg.hi - leg.lo;
      const mid50 = leg.hi - 0.5 * span;
      const fib62 = leg.hi - 0.62 * span;
      if (f.l[i] <= mid50 && f.c[i] > f.o[i] && f.c[i] > fib62) {
        sig[i] = true;
        stop[i] = leg.lo - 0.1 * f.atr[i];
        leg = null;
      }
    }
  }
  return { signal: sig, stop };
}

// 39. Double Bottom (Two swing lows within 0.3 ATR same day, then close through neckline swing high)
export function doubleBottomStrat(f: FeatureFrame): StrategyResult {
  const sig = new Array<boolean>(f.n).fill(false);
  const stop = new Array<number>(f.n).fill(NaN);

  let lows: Array<{ price: number; idx: number }> = [];

  for (let i = 1; i < f.n; i++) {
    if (Number.isFinite(f.swl[i]) && f.swl[i] !== f.swl[i - 1]) {
      lows = lows.filter((x) => f.day[x.idx] === f.day[i]).slice(-1);
      lows.push({ price: f.swl[i], idx: i });
    }
    if (
      lows.length === 2 &&
      Math.abs(lows[0].price - lows[1].price) < 0.3 * f.atr[i] &&
      Number.isFinite(f.swh[i]) &&
      f.c[i] > f.swh[i] &&
      f.c[i - 1] <= f.swh[i] &&
      f.swh[i] > Math.max(lows[0].price, lows[1].price) + 0.5 * f.atr[i]
    ) {
      sig[i] = true;
      stop[i] = Math.min(lows[0].price, lows[1].price) - 0.1 * f.atr[i];
      lows = [];
    }
  }
  return { signal: sig, stop };
}

export const SMC_ICT_STRATEGIES: Record<string, StrategyFn> = {
  'PDL sweep': sweepPdl,
  'OR-low sweep': sweepOrl,
  BOS: bosStrat,
  'Order block': orderBlockStrat,
  'FVG retest': fvgRetestStrat,
  'BOS 50% pullback': bosFibStrat,
  'Double bottom': doubleBottomStrat,
};