// src/strategies/candlePatterns.ts

export interface PatternBar {
  o: number;
  h: number;
  l: number;
  c: number;
}

export type AnyCandleInput =
  | { o: number; h: number; l: number; c: number }
  | { open: number; high: number; low: number; close: number };

export type CandlePatternCode =
  | 'ENGULF_BULL'
  | 'ENGULF_BEAR'
  | 'HAMMER'
  | 'SHOOTING_STAR'
  | 'MARUBOZU_BULL'
  | 'MARUBOZU_BEAR'
  | 'MORNING_STAR'
  | 'EVENING_STAR'
  | 'THREE_SOLDIERS'
  | 'THREE_CROWS'
  | 'INSIDE_BAR'
  | 'DOJI';

export interface CandlePatternHit {
  idx: number;
  code: CandlePatternCode;
  label: string;
  shortLabel: string;
  bull: boolean;
  price: number;
  strength: number; // 1 (normal) to 3 (strong impulse)
}

function normBar(raw: AnyCandleInput): PatternBar {
  if ('o' in raw) {
    return { o: raw.o, h: raw.h, l: raw.l, c: raw.c };
  }
  return { o: raw.open, h: raw.high, l: raw.low, c: raw.close };
}

export function calcBodyStrength(raw: AnyCandleInput): number {
  const b = normBar(raw);
  const rng = Math.max(b.h - b.l, 1e-6);
  return Math.abs(b.c - b.o) / rng;
}

function estimateLocalAtr(bars: PatternBar[], endIdx: number, lookback = 14): number {
  const start = Math.max(1, endIdx - lookback + 1);
  let sum = 0;
  let count = 0;
  for (let i = start; i <= endIdx; i++) {
    const cur = bars[i];
    const prev = bars[i - 1];
    const tr = Math.max(
      cur.h - cur.l,
      Math.abs(cur.h - prev.c),
      Math.abs(cur.l - prev.c)
    );
    if (Number.isFinite(tr) && tr > 0) {
      sum += tr;
      count++;
    }
  }
  if (count > 0) return sum / count;
  const fallback = bars[endIdx];
  return Math.max(fallback.h - fallback.l, fallback.c * 0.002, 1e-6);
}

/**
 * Evaluates candlestick patterns at a single bar index `i` (O(1) time).
 */
export function detectPatternAt(
  bars: PatternBar[],
  i: number,
  atrValue?: number
): CandlePatternHit | null {
  if (i < 1 || i >= bars.length) return null;

  const cur = bars[i];
  const prev = bars[i - 1];
  const prev2 = i >= 2 ? bars[i - 2] : null;

  const rng = Math.max(cur.h - cur.l, 1e-6);
  const body = Math.abs(cur.c - cur.o);
  const uw = cur.h - Math.max(cur.o, cur.c);
  const lw = Math.min(cur.o, cur.c) - cur.l;
  const isGreen = cur.c > cur.o;
  const isRed = cur.c < cur.o;

  const pRng = Math.max(prev.h - prev.l, 1e-6);
  const pBody = Math.abs(prev.c - prev.o);
  const pGreen = prev.c > prev.o;
  const pRed = prev.c < prev.o;

  const atr =
    atrValue && Number.isFinite(atrValue) && atrValue > 0
      ? atrValue
      : estimateLocalAtr(bars, i);

  // 1. 3-bar Morning Star / Evening Star (highest reversal priority)
  if (prev2) {
    const p2Body = Math.abs(prev2.c - prev2.o);
    const p2Mid = (prev2.o + prev2.c) / 2;
    if (
      prev2.c < prev2.o &&
      p2Body > 0.55 * atr &&
      pBody < 0.4 * p2Body &&
      isGreen &&
      body > 0.45 * rng &&
      cur.c > p2Mid
    ) {
      return {
        idx: i,
        code: 'MORNING_STAR',
        label: 'Morning Star',
        shortLabel: 'M-STAR',
        bull: true,
        price: cur.l,
        strength: 3,
      };
    }

    if (
      prev2.c > prev2.o &&
      p2Body > 0.55 * atr &&
      pBody < 0.4 * p2Body &&
      isRed &&
      body > 0.45 * rng &&
      cur.c < p2Mid
    ) {
      return {
        idx: i,
        code: 'EVENING_STAR',
        label: 'Evening Star',
        shortLabel: 'E-STAR',
        bull: false,
        price: cur.h,
        strength: 3,
      };
    }

    // 2. Three White Soldiers / Three Black Crows
    if (
      isGreen &&
      pGreen &&
      prev2.c > prev2.o &&
      cur.c > prev.c &&
      prev.c > prev2.c &&
      body > 0.5 * rng &&
      pBody > 0.45 * pRng
    ) {
      return {
        idx: i,
        code: 'THREE_SOLDIERS',
        label: '3 White Soldiers',
        shortLabel: '3-SOL',
        bull: true,
        price: cur.l,
        strength: 3,
      };
    }

    if (
      isRed &&
      pRed &&
      prev2.c < prev2.o &&
      cur.c < prev.c &&
      prev.c < prev2.c &&
      body > 0.5 * rng &&
      pBody > 0.45 * pRng
    ) {
      return {
        idx: i,
        code: 'THREE_CROWS',
        label: '3 Black Crows',
        shortLabel: '3-CROW',
        bull: false,
        price: cur.h,
        strength: 3,
      };
    }
  }

  // 3. Bullish / Bearish Engulfing (significant body)
  if (
    isGreen &&
    pRed &&
    cur.c >= prev.o &&
    cur.o <= prev.c &&
    body > 0.52 * rng &&
    rng > 0.55 * atr
  ) {
    return {
      idx: i,
      code: 'ENGULF_BULL',
      label: 'Bullish Engulfing',
      shortLabel: 'ENGULF↑',
      bull: true,
      price: cur.l,
      strength: 2,
    };
  }

  if (
    isRed &&
    pGreen &&
    cur.c <= prev.o &&
    cur.o >= prev.c &&
    body > 0.52 * rng &&
    rng > 0.55 * atr
  ) {
    return {
      idx: i,
      code: 'ENGULF_BEAR',
      label: 'Bearish Engulfing',
      shortLabel: 'ENGULF↓',
      bull: false,
      price: cur.h,
      strength: 2,
    };
  }

  // 4. Hammer / Shooting Star (Pinbar rejection)
  if (lw >= 2.0 * Math.max(body, rng * 0.08) && uw <= 0.25 * rng && rng >= 0.55 * atr) {
    return {
      idx: i,
      code: 'HAMMER',
      label: 'Hammer',
      shortLabel: 'HAMMER',
      bull: true,
      price: cur.l,
      strength: 2,
    };
  }

  if (uw >= 2.0 * Math.max(body, rng * 0.08) && lw <= 0.25 * rng && rng >= 0.55 * atr) {
    return {
      idx: i,
      code: 'SHOOTING_STAR',
      label: 'Shooting Star',
      shortLabel: 'STAR↓',
      bull: false,
      price: cur.h,
      strength: 2,
    };
  }

  // 5. Marubozu (Strong institutional impulse candle)
  if (body >= 0.78 * rng && rng >= 1.1 * atr) {
    return {
      idx: i,
      code: isGreen ? 'MARUBOZU_BULL' : 'MARUBOZU_BEAR',
      label: isGreen ? 'Bull Marubozu' : 'Bear Marubozu',
      shortLabel: isGreen ? 'MARU↑' : 'MARU↓',
      bull: isGreen,
      price: isGreen ? cur.l : cur.h,
      strength: 2,
    };
  }

  // 6. Inside Bar (volatility compression before breakout)
  if (cur.h < prev.h && cur.l > prev.l && pRng >= 0.7 * atr) {
    return {
      idx: i,
      code: 'INSIDE_BAR',
      label: 'Inside Bar',
      shortLabel: 'INSIDE',
      bull: isGreen,
      price: isGreen ? cur.l : cur.h,
      strength: 1,
    };
  }

  // 7. Doji (only on visible range bars)
  if (body <= 0.1 * rng && rng >= 0.5 * atr) {
    return {
      idx: i,
      code: 'DOJI',
      label: 'Doji',
      shortLabel: 'DOJI',
      bull: cur.c >= prev.c,
      price: cur.h,
      strength: 1,
    };
  }

  return null;
}

/**
 * Scans recent bars for candlestick patterns (for chart tags & historical inspection).
 */
export function detectCandlePatterns(
  rawBars: AnyCandleInput[],
  maxLookback = 120,
  maxResults = 14
): CandlePatternHit[] {
  if (!rawBars || rawBars.length < 3) return [];
  const bars = rawBars.map(normBar);
  const start = Math.max(1, bars.length - maxLookback);
  const hits: CandlePatternHit[] = [];

  for (let i = start; i < bars.length; i++) {
    const hit = detectPatternAt(bars, i);
    if (hit) hits.push(hit);
  }

  return hits.slice(-maxResults);
}

/**
 * Fast O(1) check on the latest closed/forming candle.
 */
export function detectLatestCandlePattern(
  rawBars: AnyCandleInput[],
  atrValue?: number
): CandlePatternHit | null {
  if (!rawBars || rawBars.length < 3) return null;
  const tail = rawBars.slice(-16).map(normBar);
  return detectPatternAt(tail, tail.length - 1, atrValue);
}