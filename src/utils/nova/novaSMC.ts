// src/utils/nova/novaSMC.ts
import type { Candle, Side } from '../../types/nova.types';
import { atrS, emaS, istDayKey, toMs } from './novaMath';

export function computeStepTrail(candles: Candle[]) {
  if (candles.length < 5) {
    return { vals: [] as number[], baseVals: [] as number[], dir: [] as ('bull' | 'bear')[] };
  }
  const atrPeriod = 10;
  const mult = 1.25;
  const vals: number[] = [];
  const dir: ('bull' | 'bear')[] = [];
  const baseVals = emaS(candles.map((c) => c.c), 9);

  let atr = 0;
  for (let i = 1; i < Math.min(atrPeriod + 1, candles.length); i++) {
    atr += Math.max(
      candles[i].h - candles[i].l,
      Math.abs(candles[i].h - candles[i - 1].c),
      Math.abs(candles[i].l - candles[i - 1].c)
    );
  }
  atr = atr / atrPeriod || candles[0].c * 0.001;
  let upper = candles[0].h + mult * atr;
  let lower = candles[0].l - mult * atr;
  let trend: 'bull' | 'bear' = candles[candles.length > 1 ? 1 : 0].c >= candles[0].o ? 'bull' : 'bear';

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (i > 0) {
      const tr = Math.max(c.h - c.l, Math.abs(c.h - candles[i - 1].c), Math.abs(c.l - candles[i - 1].c));
      atr = atr * 0.88 + tr * 0.12;
    }
    const nu = c.h + mult * atr;
    const nl = c.l - mult * atr;
    if (trend === 'bull') {
      lower = Math.max(lower, nl);
      if (c.c < lower) {
        trend = 'bear';
        upper = nu;
      }
    } else {
      upper = Math.min(upper, nu);
      if (c.c > upper) {
        trend = 'bull';
        lower = nl;
      }
    }
    const trailVal = trend === 'bull' ? lower : upper;
    vals.push(trailVal);
    if (!Number.isFinite(baseVals[i])) {
      baseVals[i] = (c.c + trailVal) / 2;
    }
    dir.push(trend);
  }
  return { vals, baseVals, dir };
}

export interface StructureLabel {
  idx: number;
  kind: string;
  price: number;
  bull: boolean;
  level?: number;
  fromIdx?: number;
}

export interface PatternTag {
  idx: number;
  label: string;
  price: number;
  bull: boolean;
}

export function detectStructure(candles: Candle[]): {
  labels: StructureLabel[];
  patterns: PatternTag[];
} {
  const labels: StructureLabel[] = [];
  const patterns: PatternTag[] = [];
  if (candles.length < 12) return { labels, patterns };

  const w = 2;
  const swingH: { i: number; p: number }[] = [];
  const swingL: { i: number; p: number }[] = [];
  for (let i = w; i < candles.length - w; i++) {
    let isH = true;
    let isL = true;
    for (let j = 1; j <= w; j++) {
      if (candles[i].h <= candles[i - j].h || candles[i].h <= candles[i + j].h) isH = false;
      if (candles[i].l >= candles[i - j].l || candles[i].l >= candles[i + j].l) isL = false;
    }
    if (isH) swingH.push({ i, p: candles[i].h });
    if (isL) swingL.push({ i, p: candles[i].l });
  }

  const avg =
    candles.slice(-30).reduce((a, c) => a + (c.h - c.l), 0) / Math.min(30, candles.length) || 1;
  const clean = (arr: { i: number; p: number }[], isHigh: boolean) => {
    const out: { i: number; p: number }[] = [];
    for (const s of arr) {
      const prev = out[out.length - 1];
      if (!prev || s.i - prev.i >= 4) out.push(s);
      else if (isHigh ? s.p > prev.p : s.p < prev.p) out[out.length - 1] = s;
    }
    return out;
  };
  const highs = clean(swingH, true);
  const lows = clean(swingL, false);

  for (let s = 1; s < highs.length; s++) {
    const bull = highs[s].p > highs[s - 1].p;
    labels.push({ idx: highs[s].i, kind: bull ? 'HH' : 'LH', price: highs[s].p, bull });
    if (Math.abs(highs[s].p - highs[s - 1].p) <= avg * 0.3 && highs[s].i - highs[s - 1].i >= 5) {
      patterns.push({ idx: highs[s].i, label: 'DBL TOP', price: highs[s].p, bull: false });
    }
  }
  for (let s = 1; s < lows.length; s++) {
    const bull = lows[s].p > lows[s - 1].p;
    labels.push({ idx: lows[s].i, kind: bull ? 'HL' : 'LL', price: lows[s].p, bull });
    if (Math.abs(lows[s].p - lows[s - 1].p) <= avg * 0.3 && lows[s].i - lows[s - 1].i >= 5) {
      patterns.push({ idx: lows[s].i, label: 'DBL BOT', price: lows[s].p, bull: true });
    }
  }

  let lastHigh: { i: number; p: number } | undefined;
  let lastLow: { i: number; p: number } | undefined;
  let bias: 'bull' | 'bear' | null = null;
  let hPtr = 0;
  let lPtr = 0;

  for (let i = 4; i < candles.length; i++) {
    while (hPtr < highs.length && highs[hPtr].i + w <= i) {
      lastHigh = highs[hPtr++];
    }
    while (lPtr < lows.length && lows[lPtr].i + w <= i) {
      lastLow = lows[lPtr++];
    }

    const c = candles[i];
    if (lastHigh && c.c > lastHigh.p && bias !== 'bull') {
      labels.push({
        idx: i,
        kind: bias === 'bear' ? 'CHoCH' : 'BOS',
        price: c.h,
        level: lastHigh.p,
        fromIdx: lastHigh.i,
        bull: true,
      });
      bias = 'bull';
      lastHigh = undefined;
    } else if (lastLow && c.c < lastLow.p && bias !== 'bear') {
      labels.push({
        idx: i,
        kind: bias === 'bull' ? 'CHoCH' : 'BOS',
        price: c.l,
        level: lastLow.p,
        fromIdx: lastLow.i,
        bull: false,
      });
      bias = 'bear';
      lastLow = undefined;
    }
  }

  return { labels: labels.slice(-34), patterns: patterns.slice(-4) };
}

export function detectOBFVG(candles: Candle[]) {
  type Z = { top: number; bot: number; start: number; end: number; kind: 'OB' | 'FVG'; bull: boolean };
  const obs: Z[] = [];
  const fvgs: Z[] = [];
  const pois: Array<{ idx: number; price: number; bull: boolean }> = [];
  if (candles.length < 10) return { obs, fvgs, pois };
  const n = candles.length;
  const ranges = candles.map((c) => c.h - c.l).filter((r) => r > 0);
  const avg = ranges.reduce((a, b) => a + b, 0) / (ranges.length || 1) || candles[0].c * 0.001;

  const capEnd = (startIdx: number, maxSpan: number, top: number, bot: number, bull: boolean): number => {
    const limit = Math.min(n - 1, startIdx + maxSpan);
    for (let k = startIdx + 3; k <= limit; k++) {
      if (bull && candles[k].c < bot - avg * 0.15) return k;
      if (!bull && candles[k].c > top + avg * 0.15) return k;
    }
    return limit;
  };

  for (let i = 2; i < n - 1; i++) {
    const b = candles[i];
    const c = candles[i + 1];
    const bodyC = Math.abs(c.c - c.o);
    if (b.c < b.o && c.c > c.o && c.c >= b.h - avg * 0.12 && bodyC > avg * 0.16) {
      const top = Math.max(b.o, b.c);
      const bot = Math.min(b.l, b.o, b.c);
      obs.push({ top, bot, start: i, end: capEnd(i, 15, top, bot, true), kind: 'OB', bull: true });
      pois.push({ idx: i, price: (top + bot) / 2, bull: true });
    }
    if (b.c > b.o && c.c < c.o && c.c <= b.l + avg * 0.12 && bodyC > avg * 0.16) {
      const top = Math.max(b.h, b.o, b.c);
      const bot = Math.min(b.o, b.c);
      obs.push({ top, bot, start: i, end: capEnd(i, 15, top, bot, false), kind: 'OB', bull: false });
      pois.push({ idx: i, price: (top + bot) / 2, bull: false });
    }
  }
  for (let i = 1; i < n - 1; i++) {
    const left = candles[i - 1];
    const right = candles[i + 1];
    if (left.h < right.l && right.l - left.h >= avg * 0.06) {
      const top = right.l;
      const bot = left.h;
      fvgs.push({
        top,
        bot,
        start: i - 1,
        end: capEnd(i, 14, top, bot, true),
        kind: 'FVG',
        bull: true,
      });
    }
    if (left.l > right.h && left.l - right.h >= avg * 0.06) {
      const top = left.l;
      const bot = right.h;
      fvgs.push({
        top,
        bot,
        start: i - 1,
        end: capEnd(i, 14, top, bot, false),
        kind: 'FVG',
        bull: false,
      });
    }
  }
  return { obs: obs.slice(-10), fvgs: fvgs.slice(-12), pois: pois.slice(-8) };
}

export function computeStandardPivots(candles: Candle[]) {
  if (candles.length < 3) return [] as { price: number; color: string; label: string }[];
  const byDay = new Map<string, Candle[]>();
  for (const c of candles) {
    const key = String(Math.floor((toMs(c.t) + 19800000) / 86400000));
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key)!.push(c);
  }
  const days = [...byDay.keys()].sort();
  let prior =
    days.length >= 2
      ? byDay.get(days[days.length - 2])!
      : candles.slice(0, Math.max(3, Math.floor(candles.length * 0.6)));
  if (!prior?.length) prior = candles.slice(0, Math.floor(candles.length / 2) || 1);
  const H = Math.max(...prior.map((c) => c.h));
  const L = Math.min(...prior.map((c) => c.l));
  const C = prior[prior.length - 1].c;
  const PP = (H + L + C) / 3;
  return [
    { price: H + 2 * (PP - L), color: '#b91c1c', label: 'R3' },
    { price: PP + (H - L), color: '#dc2626', label: 'R2' },
    { price: 2 * PP - L, color: '#f87171', label: 'R1' },
    { price: PP, color: '#6366f1', label: 'PP' },
    { price: 2 * PP - H, color: '#4ade80', label: 'S1' },
    { price: PP - (H - L), color: '#16a34a', label: 'S2' },
    { price: L - 2 * (H - PP), color: '#15803d', label: 'S3' },
  ];
}

export function liquidityZones(candles: Candle[]) {
  const sells: { top: number; bot: number; start: number }[] = [];
  const buys: { top: number; bot: number; start: number }[] = [];
  const zones: { top: number; bot: number; start: number; label: string; bull: boolean }[] = [];
  if (candles.length < 15) return { sells, buys, zones };
  const n = candles.length;
  const rng = Math.max(...candles.map((c) => c.h)) - Math.min(...candles.map((c) => c.l)) || 1;
  let hi = 0;
  let hiI = 0;
  let lo = Infinity;
  let loI = 0;
  for (let i = Math.floor(n * 0.2); i < n - 2; i++) {
    if (candles[i].h > hi) {
      hi = candles[i].h;
      hiI = i;
    }
    if (candles[i].l < lo) {
      lo = candles[i].l;
      loI = i;
    }
  }
  sells.push({ top: hi, bot: hi - rng * 0.012, start: Math.max(0, hiI - 4) });
  buys.push({ bot: lo, top: lo + rng * 0.012, start: Math.max(0, loI - 4) });
  return { sells, buys, zones };
}

export interface TradeSignalMark {
  idx: number;
  price: number;
  side: Side;
  kind: string;
  bull: boolean;
  grade: 'A+' | 'STD';
  reason: string;
}

export interface TradePlanOverlay {
  startIdx: number;
  side: Side;
  base: number;
  risk: number;
  z1: number;
  z2: number;
  z3: number;
}

/**
 * STRICT ICT / SMC Liquidity Sweep + Market Structure Shift (EMA9 Reclaim/Breakdown):
 * 1. Never fades a runaway green rally on a tiny pause candle (blocks bogus ★ SELL in uptrend).
 * 2. Never tries to catch a falling knife mid-downtrend (blocks bogus ★ BUY in downtrend).
 * 3. Fires ★ SELL only on a real BSL Sweep + Bearish close BELOW EMA9 (and for counter-trend tops:
 *    must sweep the 20-bar high + break below prev low with real bearish displacement).
 * 4. Fires ★ BUY only on a real SSL Sweep + Bullish close ABOVE EMA9 (and for counter-trend bottoms:
 *    must sweep the 20-bar low + break above prev high with real bullish displacement).
 */
export function detectTradeSignals(
  candles: Candle[],
  _structs: StructureLabel[],
  trail: { vals: number[]; dir: ('bull' | 'bear')[] },
  obfvg?: ReturnType<typeof detectOBFVG>,
  intraday = true
): { signals: TradeSignalMark[]; plan: TradePlanOverlay | null } {
  const raw: TradeSignalMark[] = [];
  const n = candles.length;
  if (n < 20) return { signals: raw, plan: null };

  const closes = candles.map((c) => c.c);
  const ema9 = emaS(closes, 9);
  const ema21 = emaS(closes, 21);
  const atr = atrS(candles, 14);
  const zonesList = obfvg ? [...obfvg.obs, ...obfvg.fvgs] : [];
  const dayKeys = candles.map((c) => istDayKey(c.t));

  // Track previous day High / Low (PDH / PDL) & session start index
  const pdh = new Array<number>(n).fill(NaN);
  const pdl = new Array<number>(n).fill(NaN);
  const sessionStartFor = new Array<number>(n).fill(0);

  let curDayStart = 0;
  let curDayHi = candles[0].h;
  let curDayLo = candles[0].l;
  let prevDayHi = NaN;
  let prevDayLo = NaN;

  for (let i = 0; i < n; i++) {
    if (i > 0 && dayKeys[i] !== dayKeys[i - 1]) {
      prevDayHi = curDayHi;
      prevDayLo = curDayLo;
      curDayStart = i;
      curDayHi = candles[i].h;
      curDayLo = candles[i].l;
    } else {
      if (candles[i].h > curDayHi) curDayHi = candles[i].h;
      if (candles[i].l < curDayLo) curDayLo = candles[i].l;
    }
    sessionStartFor[i] = intraday ? curDayStart : 0;
    pdh[i] = prevDayHi;
    pdl[i] = prevDayLo;
  }

  // Confirmed 3-bar structural Swing Highs (BSL) & Swing Lows (SSL)
  const w = 3;
  const bslPool: Array<{ idx: number; price: number; used: boolean }> = [];
  const sslPool: Array<{ idx: number; price: number; used: boolean }> = [];

  for (let i = w; i < n - w; i++) {
    let isH = true;
    let isL = true;
    for (let j = 1; j <= w; j++) {
      if (candles[i].h <= candles[i - j].h || candles[i].h < candles[i + j].h) isH = false;
      if (candles[i].l >= candles[i - j].l || candles[i].l > candles[i + j].l) isL = false;
    }
    if (isH) bslPool.push({ idx: i, price: candles[i].h, used: false });
    if (isL) sslPool.push({ idx: i, price: candles[i].l, used: false });
  }

  for (let i = 10; i < n; i++) {
    const c = candles[i];
    const prev = candles[i - 1];
    const prev2 = candles[i - 2];
    const barRange = Math.max(c.h - c.l, 1e-6);
    const body = Math.abs(c.c - c.o);
    const curAtr = Number.isFinite(atr[i]) && atr[i] > 0 ? atr[i] : barRange;
    const e9 = Number.isFinite(ema9[i]) ? ema9[i] : c.c;
    const e21 = Number.isFinite(ema21[i]) ? ema21[i] : c.c;
    const upperWick = c.h - Math.max(c.o, c.c);
    const lowerWick = Math.min(c.o, c.c) - c.l;

    // 20-bar High & Low (to identify true major tops/bottoms)
    let high20 = -Infinity;
    let low20 = Infinity;
    for (let m = Math.max(0, i - 20); m <= i; m++) {
      if (candles[m].h > high20) high20 = candles[m].h;
      if (candles[m].l < low20) low20 = candles[m].l;
    }

    const maxH3 = Math.max(c.h, prev.h, prev2.h);
    const minL3 = Math.min(c.l, prev.l, prev2.l);
    const isBullTrend = e9 > e21 && trail.dir[i] === 'bull';
    const isBearTrend = e9 < e21 && trail.dir[i] === 'bear';

    // ── 1. BSL LIQUIDITY SWEEP + MSS → ★ SELL ──
    let sweptHigh: { price: number; poolRef?: (typeof bslPool)[0] } | null = null;

    // Check untouched BSL swing highs OR 20-bar top sweep OR PDH sweep
    for (let k = bslPool.length - 1; k >= 0; k--) {
      const s = bslPool[k];
      if (s.used || s.idx + w > i - 2) continue;
      if (i - s.idx > 75) break;
      if (i - s.idx < 5) continue;
      let brokenBefore = false;
      for (let m = s.idx + 1; m < i - 2; m++) {
        if (candles[m].c > s.price) {
          brokenBefore = true;
          break;
        }
      }
      if (brokenBefore) {
        s.used = true;
        continue;
      }
      if (maxH3 > s.price && c.c < s.price) {
        sweptHigh = { price: s.price, poolRef: s };
        break;
      }
    }

    if (!sweptHigh && Number.isFinite(pdh[i]) && maxH3 > pdh[i] && c.c < pdh[i]) {
      sweptHigh = { price: pdh[i] };
    }

    // Also detect clean 20-bar climax top sweep (e.g. 08 Dec 11:30 Sell Liquidity top)
    if (!sweptHigh && maxH3 >= high20 - curAtr * 0.05 && c.c < prev.l && c.c < e9) {
      sweptHigh = { price: high20 };
    }

    if (sweptHigh) {
      const bearishClose = c.c < c.o && body >= barRange * 0.38 && body >= curAtr * 0.3;
      const belowFastEma = c.c < e9; // Mandatory: momentum MUST shift below EMA9!
      const notExtended = maxH3 - c.c <= curAtr * 2.2;

      // Counter-trend top sell (during bull rally) needs STRICT major extreme + break below prev.l
      const counterTrendOk =
        !isBullTrend ||
        (maxH3 >= high20 - curAtr * 0.15 &&
          c.c < prev.l &&
          (body >= curAtr * 0.45 || upperWick >= barRange * 0.4));

      if (bearishClose && belowFastEma && notExtended && counterTrendOk) {
        if (sweptHigh.poolRef) sweptHigh.poolRef.used = true;
        const inBearZone = zonesList.some(
          (z) => !z.bull && i > z.start && i <= z.end && maxH3 >= z.bot && c.c <= z.top
        );
        raw.push({
          idx: i,
          price: maxH3,
          side: 'SELL',
          kind: '★ SELL',
          bull: false,
          grade: inBearZone || maxH3 >= high20 - curAtr * 0.1 ? 'A+' : 'STD',
          reason: `BSL Sweep + MSS below EMA9 @ ${sweptHigh.price.toFixed(1)}`,
        });
        continue;
      }
    }

    // ── 2. SSL LIQUIDITY SWEEP + MSS → ★ BUY ──
    let sweptLow: { price: number; poolRef?: (typeof sslPool)[0] } | null = null;

    for (let k = sslPool.length - 1; k >= 0; k--) {
      const s = sslPool[k];
      if (s.used || s.idx + w > i - 2) continue;
      if (i - s.idx > 75) break;
      if (i - s.idx < 5) continue;
      let brokenBefore = false;
      for (let m = s.idx + 1; m < i - 2; m++) {
        if (candles[m].c < s.price) {
          brokenBefore = true;
          break;
        }
      }
      if (brokenBefore) {
        s.used = true;
        continue;
      }
      if (minL3 < s.price && c.c > s.price) {
        sweptLow = { price: s.price, poolRef: s };
        break;
      }
    }

    if (!sweptLow && Number.isFinite(pdl[i]) && minL3 < pdl[i] && c.c > pdl[i]) {
      sweptLow = { price: pdl[i] };
    }

    // Also detect clean 20-bar climax bottom sweep (e.g. 07 Dec 12:15 Buy Liquidity bottom)
    if (!sweptLow && minL3 <= low20 + curAtr * 0.05 && c.c > prev.h && c.c > e9) {
      sweptLow = { price: low20 };
    }

    if (sweptLow) {
      const bullishClose = c.c > c.o && body >= barRange * 0.38 && body >= curAtr * 0.3;
      const aboveFastEma = c.c > e9; // Mandatory: momentum MUST reclaim above EMA9!
      const notExtended = c.c - minL3 <= curAtr * 2.2;

      // Counter-trend bottom buy (during bear crash) needs STRICT major extreme + break above prev.h
      const counterTrendOk =
        !isBearTrend ||
        (minL3 <= low20 + curAtr * 0.15 &&
          c.c > prev.h &&
          (body >= curAtr * 0.45 || lowerWick >= barRange * 0.4));

      if (bullishClose && aboveFastEma && notExtended && counterTrendOk) {
        if (sweptLow.poolRef) sweptLow.poolRef.used = true;
        const inBullZone = zonesList.some(
          (z) => z.bull && i > z.start && i <= z.end && minL3 <= z.top && c.c >= z.bot
        );
        raw.push({
          idx: i,
          price: minL3,
          side: 'BUY',
          kind: '★ BUY',
          bull: true,
          grade: inBullZone || minL3 <= low20 + curAtr * 0.1 ? 'A+' : 'STD',
          reason: `SSL Sweep + MSS above EMA9 @ ${sweptLow.price.toFixed(1)}`,
        });
        continue;
      }
    }
  }

  // Strict Anti-Spam Deduplication
  raw.sort((a, b) => a.idx - b.idx);
  const cleaned: TradeSignalMark[] = [];
  for (const s of raw) {
    const prev = cleaned[cleaned.length - 1];
    if (prev && dayKeys[s.idx] === dayKeys[prev.idx]) {
      const gap = s.idx - prev.idx;
      if (prev.side === s.side && gap < 22) continue;
      if (prev.side !== s.side && gap < 12) continue;
    }
    cleaned.push(s);
  }
  const finalSignals = cleaned.slice(-8);

  // Active Trade Plan (ENTRY / SL / T1 / T2 / T3) anchored to today's latest verified sweep signal
  const latestDay = dayKeys[n - 1];
  const latestSignal = [...finalSignals]
    .reverse()
    .find((s) => !intraday || dayKeys[s.idx] === latestDay);

  let plan: TradePlanOverlay | null = null;
  if (latestSignal && candles[latestSignal.idx]) {
    const idx = latestSignal.idx;
    const c = candles[idx];
    const base = c.c;
    const curAtr = Number.isFinite(atr[idx]) && atr[idx] > 0 ? atr[idx] : base * 0.002;
    const minDist = Math.max(curAtr * 0.8, base * 0.0012);
    const maxDist = Math.max(curAtr * 2.5, base * 0.0055);

    let swingRisk = latestSignal.price;
    const riskStart = intraday ? Math.max(sessionStartFor[idx], idx - 2) : Math.max(0, idx - 2);
    for (let k = riskStart; k <= idx; k++) {
      if (latestSignal.side === 'BUY') swingRisk = Math.min(swingRisk, candles[k].l);
      else swingRisk = Math.max(swingRisk, candles[k].h);
    }

    const trailVal = trail.vals[idx];
    const rawDist = Math.abs(base - swingRisk) + curAtr * 0.15;
    const fallbackDist = Number.isFinite(trailVal) ? Math.abs(base - trailVal) : curAtr * 1.2;
    const dist = Math.max(minDist, Math.min(maxDist, rawDist > 0 ? rawDist : fallbackDist));
    const dirSign = latestSignal.side === 'BUY' ? 1 : -1;

    plan = {
      startIdx: idx,
      side: latestSignal.side,
      base,
      risk: base - dirSign * dist,
      z1: base + dirSign * dist * 1.2,
      z2: base + dirSign * dist * 2.2,
      z3: base + dirSign * dist * 3.2,
    };
  }

  return { signals: finalSignals, plan };
}