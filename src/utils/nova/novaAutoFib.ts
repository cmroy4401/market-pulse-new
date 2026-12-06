// src/utils/nova/novaAutoFib.ts
import type { Candle } from '../../types/nova.types';

export interface AutoFibLevel {
  ratio: number;
  label: string;
  price: number;
  color: string;
  isGolden?: boolean;
  isExt?: boolean;
}

export interface AutoFibResult {
  dir: 'up' | 'down'; // 'up' = Low->High impulse (retracing down), 'down' = High->Low impulse (retracing up)
  startIdx: number;
  startPrice: number;
  endIdx: number;
  endPrice: number;
  levels: AutoFibLevel[];
  goldenTop: number;
  goldenBot: number;
  inGoldenZone: boolean;
}

const FIB_RATIOS: Array<{ ratio: number; label: string; color: string; isGolden?: boolean; isExt?: boolean }> = [
  { ratio: -0.618, label: '1.618', color: '#a855f7', isExt: true },
  { ratio: -0.272, label: '1.272', color: '#8b5cf6', isExt: true },
  { ratio: 0, label: '0', color: '#64748b' },
  { ratio: 0.236, label: '0.236', color: '#f97316' },
  { ratio: 0.382, label: '0.382', color: '#84cc16' },
  { ratio: 0.5, label: '0.5', color: '#10b981' },
  { ratio: 0.618, label: '0.618', color: '#eab308', isGolden: true },
  { ratio: 0.786, label: '0.786', color: '#06b6d4', isGolden: true },
  { ratio: 1, label: '1', color: '#64748b' },
];

interface ZPivot {
  idx: number;
  price: number;
  type: 'H' | 'L';
}

function calcAtr(cs: Candle[]): number {
  if (cs.length < 2) return cs[0] ? Math.max(cs[0].h - cs[0].l, cs[0].c * 0.001) : 1;
  const start = Math.max(1, cs.length - 30);
  let sum = 0;
  let cnt = 0;
  for (let i = start; i < cs.length; i++) {
    const tr = Math.max(
      cs[i].h - cs[i].l,
      Math.abs(cs[i].h - cs[i - 1].c),
      Math.abs(cs[i].l - cs[i - 1].c)
    );
    if (Number.isFinite(tr) && tr > 0) {
      sum += tr;
      cnt++;
    }
  }
  const avg = cnt > 0 ? sum / cnt : cs[cs.length - 1].c * 0.002;
  return Math.max(avg, cs[cs.length - 1].c * 0.0005, 1e-6);
}

/**
 * Live Auto Fibonacci Retracement & Extension (TradingView Auto Fib style + Golden Pocket OTE).
 * Automatically updates on EVERY live candle and EVERY timeframe (1m -> M).
 * Uses an ATR-adaptive ZigZag over the recent window to lock onto the active dominant impulse leg.
 */
export function computeAutoFib(candles: Candle[], lookback = 140): AutoFibResult | null {
  const total = candles.length;
  if (total < 12) return null;

  const off = Math.max(0, total - lookback);
  const cs = off > 0 ? candles.slice(off) : candles;
  const n = cs.length;
  const atr = calcAtr(cs);
  const threshold = Math.max(atr * 2.4, cs[n - 1].c * 0.003);

  // Build ATR-based ZigZag pivots so tiny noise bars never hijack the Fib anchor
  const pivots: ZPivot[] = [];
  let dir: 'H' | 'L' | null = null;
  let extIdx = 0;
  let extHigh = cs[0].h;
  let extLow = cs[0].l;
  let hiIdx = 0;
  let loIdx = 0;

  for (let i = 1; i < n; i++) {
    const c = cs[i];
    if (dir === null) {
      if (c.h > extHigh) {
        extHigh = c.h;
        hiIdx = i;
      }
      if (c.l < extLow) {
        extLow = c.l;
        loIdx = i;
      }
      if (extHigh - extLow >= threshold) {
        if (hiIdx > loIdx) {
          pivots.push({ idx: loIdx, price: extLow, type: 'L' });
          dir = 'H';
          extIdx = hiIdx;
          extHigh = c.h > extHigh ? c.h : extHigh;
        } else {
          pivots.push({ idx: hiIdx, price: extHigh, type: 'H' });
          dir = 'L';
          extIdx = loIdx;
          extLow = c.l < extLow ? c.l : extLow;
        }
      }
    } else if (dir === 'H') {
      if (c.h >= extHigh) {
        extHigh = c.h;
        extIdx = i;
      } else if (extHigh - c.l >= threshold) {
        pivots.push({ idx: extIdx, price: extHigh, type: 'H' });
        dir = 'L';
        extLow = c.l;
        extIdx = i;
      }
    } else {
      if (c.l <= extLow) {
        extLow = c.l;
        extIdx = i;
      } else if (c.h - extLow >= threshold) {
        pivots.push({ idx: extIdx, price: extLow, type: 'L' });
        dir = 'H';
        extHigh = c.h;
        extIdx = i;
      }
    }
  }

  // Append the live developing extreme so Fib updates on EVERY new candle
  if (dir === 'H') {
    pivots.push({ idx: extIdx, price: extHigh, type: 'H' });
  } else if (dir === 'L') {
    pivots.push({ idx: extIdx, price: extLow, type: 'L' });
  }

  let pStart: ZPivot | null = null;
  let pEnd: ZPivot | null = null;

  if (pivots.length >= 2) {
    // Pick the active impulse leg:
    // If the very last developing leg is small (< 45% of previous leg), keep the previous major impulse leg
    // anchored so the trader can watch the retracement (0.382 / 0.5 / 0.618 / 0.786) in real time!
    const last = pivots[pivots.length - 1];
    const prev = pivots[pivots.length - 2];
    const prev2 = pivots.length >= 3 ? pivots[pivots.length - 3] : null;
    const lastLen = Math.abs(last.price - prev.price);
    const prevLen = prev2 ? Math.abs(prev.price - prev2.price) : 0;

    if (prev2 && prevLen > 0 && lastLen < prevLen * 0.78) {
      pStart = prev2;
      pEnd = prev;
    } else {
      pStart = prev;
      pEnd = last;
    }
  } else {
    // Fallback: absolute high/low of window
    let maxH = -Infinity;
    let maxI = 0;
    let minL = Infinity;
    let minI = 0;
    for (let i = 0; i < n; i++) {
      if (cs[i].h > maxH) {
        maxH = cs[i].h;
        maxI = i;
      }
      if (cs[i].l < minL) {
        minL = cs[i].l;
        minI = i;
      }
    }
    if (maxI === minI || !(maxH > minL)) return null;
    if (minI < maxI) {
      pStart = { idx: minI, price: minL, type: 'L' };
      pEnd = { idx: maxI, price: maxH, type: 'H' };
    } else {
      pStart = { idx: maxI, price: maxH, type: 'H' };
      pEnd = { idx: minI, price: minL, type: 'L' };
    }
  }

  if (!pStart || !pEnd || Math.abs(pEnd.price - pStart.price) < atr * 0.8) return null;

  const isUpImpulse = pEnd.price > pStart.price;
  const high = Math.max(pStart.price, pEnd.price);
  const low = Math.min(pStart.price, pEnd.price);
  const range = high - low;

  const levels: AutoFibLevel[] = FIB_RATIOS.map((f) => ({
    ratio: f.ratio,
    label: f.label,
    price: isUpImpulse ? high - range * f.ratio : low + range * f.ratio,
    color: f.color,
    isGolden: f.isGolden,
    isExt: f.isExt,
  }));

  const p618 = isUpImpulse ? high - range * 0.618 : low + range * 0.618;
  const p786 = isUpImpulse ? high - range * 0.786 : low + range * 0.786;
  const goldenTop = Math.max(p618, p786);
  const goldenBot = Math.min(p618, p786);
  const lastClose = cs[n - 1].c;
  const inGoldenZone = lastClose >= goldenBot && lastClose <= goldenTop;

  return {
    dir: isUpImpulse ? 'up' : 'down',
    startIdx: pStart.idx + off,
    startPrice: pStart.price,
    endIdx: pEnd.idx + off,
    endPrice: pEnd.price,
    levels,
    goldenTop,
    goldenBot,
    inGoldenZone,
  };
}