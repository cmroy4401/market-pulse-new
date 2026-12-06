// src/utils/nova/novaSMC.ts
import type { Candle, Side } from '../../types/nova.types';
import { atrS, emaS, rsiS, smaS, toMs } from './novaMath';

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
  const swingL: { i: number; p: number } = [] as any;
  for (let i = w; i < candles.length - w; i++) {
    let isH = true;
    let isL = true;
    for (let j = 1; j <= w; j++) {
      if (candles[i].h <= candles[i - j].h || candles[i].h <= candles[i + j].h) isH = false;
      if (candles[i].l >= candles[i - j].l || candles[i].l >= candles[i + j].l) isL = false;
    }
    if (isH) swingH.push({ i, p: candles[i].h });
    if (isL) (swingL as unknown as { i: number; p: number }[]).push({ i, p: candles[i].l });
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
  const lows = clean(swingL as unknown as { i: number; p: number }[], false);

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

  return { labels: labels.slice(-30), patterns: patterns.slice(-4) };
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

  // Helper: stop extending OB/FVG box as soon as a candle body closes past it (mitigated)
  const capEnd = (startIdx: number, maxSpan: number, top: number, bot: number, bull: boolean): number => {
    const limit = Math.min(n - 1, startIdx + maxSpan);
    for (let k = startIdx + 2; k <= limit; k++) {
      if (bull && candles[k].c < bot) return k;
      if (!bull && candles[k].c > top) return k;
    }
    return limit;
  };

  for (let i = 2; i < n - 1; i++) {
    const b = candles[i];
    const c = candles[i + 1];
    const bodyC = Math.abs(c.c - c.o);
    if (b.c < b.o && c.c > c.o && c.c >= b.h - avg * 0.1 && bodyC > avg * 0.28) {
      const top = Math.max(b.o, b.c);
      const bot = Math.min(b.l, b.o, b.c);
      obs.push({ top, bot, start: i, end: capEnd(i, 10, top, bot, true), kind: 'OB', bull: true });
      pois.push({ idx: i, price: (top + bot) / 2, bull: true });
    }
    if (b.c > b.o && c.c < c.o && c.c <= b.l + avg * 0.1 && bodyC > avg * 0.28) {
      const top = Math.max(b.h, b.o, b.c);
      const bot = Math.min(b.o, b.c);
      obs.push({ top, bot, start: i, end: capEnd(i, 10, top, bot, false), kind: 'OB', bull: false });
      pois.push({ idx: i, price: (top + bot) / 2, bull: false });
    }
  }
  for (let i = 1; i < n - 1; i++) {
    const left = candles[i - 1];
    const right = candles[i + 1];
    if (left.h < right.l && right.l - left.h >= avg * 0.12) {
      const top = right.l;
      const bot = left.h;
      fvgs.push({
        top,
        bot,
        start: i - 1,
        end: capEnd(i, 9, top, bot, true),
        kind: 'FVG',
        bull: true,
      });
    }
    if (left.l > right.h && left.l - right.h >= avg * 0.12) {
      const top = left.l;
      const bot = right.h;
      fvgs.push({
        top,
        bot,
        start: i - 1,
        end: capEnd(i, 9, top, bot, false),
        kind: 'FVG',
        bull: false,
      });
    }
  }
  // Keep only the 3 most recent boxes so the chart stays razor-clean
  return { obs: obs.slice(-3), fvgs: fvgs.slice(-3), pois: pois.slice(-4) };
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

export function detectTradeSignals(
  candles: Candle[],
  structs: StructureLabel[],
  trail: { vals: number[]; dir: ('bull' | 'bear')[] },
  obfvg?: ReturnType<typeof detectOBFVG>
): { signals: TradeSignalMark[]; plan: TradePlanOverlay | null } {
  const raw: TradeSignalMark[] = [];
  const n = candles.length;
  if (n < 14) return { signals: raw, plan: null };

  const closes = candles.map((c) => c.c);
  const vols = candles.map((c) => c.v || 0);
  const ema9 = emaS(closes, 9);
  const ema21 = emaS(closes, 21);
  const ema50 = emaS(closes, 50);
  const rsi14 = rsiS(closes, 14);
  const volMa = smaS(vols, 20);
  const atr = atrS(candles, 14);

  const structByIdx = new Map<number, StructureLabel>();
  for (const s of structs) {
    if (s.kind === 'CHoCH' || s.kind === 'BOS') {
      structByIdx.set(s.idx, s);
    }
  }

  const zonesList = obfvg ? [...obfvg.obs, ...obfvg.fvgs] : [];

  for (let i = 10; i < n; i++) {
    const c = candles[i];
    const prev = candles[i - 1];
    const barRange = Math.max(c.h - c.l, 1e-6);
    const body = Math.abs(c.c - c.o);
    const curAtr = Number.isFinite(atr[i]) && atr[i] > 0 ? atr[i] : barRange;
    const e9 = Number.isFinite(ema9[i]) ? ema9[i] : c.c;
    const e21 = Number.isFinite(ema21[i]) ? ema21[i] : e9;
    const e50 = Number.isFinite(ema50[i]) ? ema50[i] : e21;
    const curRsi = Number.isFinite(rsi14[i]) ? rsi14[i] : 50;
    const vAvg = Number.isFinite(volMa[i]) && volMa[i] > 0 ? volMa[i] : 0;

    const strongDownTrend = e9 < e21 && e21 < e50 && c.c < e21;
    const strongUpTrend = e9 > e21 && e21 > e50 && c.c > e21;
    const bullBias = c.c >= e21 || e9 >= e21;
    const bearBias = c.c <= e21 || e9 <= e21;

    const volOrRsiOk = (side: Side) => {
      const volBoost = vAvg > 0 && c.v >= vAvg * 1.15;
      const rsiRoom = side === 'BUY' ? curRsi >= 38 && curRsi <= 70 : curRsi <= 62 && curRsi >= 30;
      return volBoost || rsiRoom;
    };

    const scoreAndPush = (side: Side, trigger: 'SWEEP' | 'CHoCH' | 'BOS' | 'OB' | 'FVG', reason: string) => {
      const isBuy = side === 'BUY';
      const aligned = isBuy ? bullBias : bearBias;
      const againstStrongTrend = isBuy ? strongDownTrend : strongUpTrend;

      if (againstStrongTrend && trigger !== 'SWEEP' && !(trigger === 'CHoCH' && body >= curAtr * 0.65)) {
        return;
      }

      let score = 1;
      if (aligned) score++;
      if (body >= barRange * 0.45 || trigger === 'SWEEP') score++;
      if (volOrRsiOk(side)) score++;
      if ((isBuy && trail.dir[i] === 'bull') || (!isBuy && trail.dir[i] === 'bear')) score++;

      if (score < 3) return;

      const isAPlus = score >= 4;
      // Pure unmistakable label: ★ BUY / ★ SELL (no confusing · OB / · CHoCH suffix on the pill)
      const tag = isAPlus ? (isBuy ? '★ BUY' : '★ SELL') : side;

      raw.push({
        idx: i,
        price: isBuy ? c.l : c.h,
        side,
        kind: tag,
        bull: isBuy,
        grade: isAPlus ? 'A+' : 'STD',
        reason,
      });
    };

    // 1) ICT Liquidity Sweep + Strong Rejection
    let lookHi = -Infinity;
    let lookLo = Infinity;
    for (let k = i - 10; k < i; k++) {
      if (candles[k].h > lookHi) lookHi = candles[k].h;
      if (candles[k].l < lookLo) lookLo = candles[k].l;
    }
    const lowerWick = Math.min(c.o, c.c) - c.l;
    const upperWick = c.h - Math.max(c.o, c.c);

    if (
      c.l < lookLo - curAtr * 0.05 &&
      c.c > lookLo &&
      (c.c > c.o || lowerWick >= barRange * 0.45) &&
      c.c >= c.l + barRange * 0.58
    ) {
      scoreAndPush('BUY', 'SWEEP', 'Sell-side liquidity sweep + bullish reclaim');
      continue;
    }
    if (
      c.h > lookHi + curAtr * 0.05 &&
      c.c < lookHi &&
      (c.c < c.o || upperWick >= barRange * 0.45) &&
      c.c <= c.h - barRange * 0.58
    ) {
      scoreAndPush('SELL', 'SWEEP', 'Buy-side liquidity sweep + bearish rejection');
      continue;
    }

    // 2) SMC CHoCH / BOS + EMA9 Momentum Break
    const st = structByIdx.get(i);
    if (st) {
      if (st.bull && c.c > c.o && c.c >= e9 && body >= barRange * 0.4) {
        scoreAndPush(
          'BUY',
          st.kind === 'CHoCH' ? 'CHoCH' : 'BOS',
          st.kind === 'CHoCH' ? 'Bullish CHoCH reversal + momentum' : 'Bullish BOS trend continuation'
        );
        continue;
      }
      if (!st.bull && c.c < c.o && c.c <= e9 && body >= barRange * 0.4) {
        scoreAndPush(
          'SELL',
          st.kind === 'CHoCH' ? 'CHoCH' : 'BOS',
          st.kind === 'CHoCH' ? 'Bearish CHoCH reversal + momentum' : 'Bearish BOS trend continuation'
        );
        continue;
      }
    }

    // 3) ICT Order Block / FVG Mitigation Entry
    for (const z of zonesList) {
      if (i <= z.start + 1 || i > z.end) continue;
      if (z.bull && bullBias && c.l <= z.top && c.c > z.bot && c.c > c.o && c.c > prev.h && c.c >= e9) {
        scoreAndPush('BUY', z.kind, `Bullish ${z.kind} retest + engulfing close`);
        break;
      }
      if (!z.bull && bearBias && c.h >= z.bot && c.c < z.top && c.c < c.o && c.c < prev.l && c.c <= e9) {
        scoreAndPush('SELL', z.kind, `Bearish ${z.kind} retest + breakdown close`);
        break;
      }
    }
  }

  raw.sort((a, b) => a.idx - b.idx);
  const cleaned: TradeSignalMark[] = [];
  for (const s of raw) {
    const prev = cleaned[cleaned.length - 1];
    if (prev) {
      if (prev.side === s.side && s.idx - prev.idx < 10) continue;
      if (prev.side !== s.side && s.idx - prev.idx < 6) continue;
    }
    cleaned.push(s);
  }
  const finalSignals = cleaned.slice(-8);

  const latestSignal = finalSignals[finalSignals.length - 1];
  let plan: TradePlanOverlay | null = null;
  if (latestSignal && candles[latestSignal.idx]) {
    const idx = latestSignal.idx;
    const c = candles[idx];
    const base = c.c;
    const curAtr = Number.isFinite(atr[idx]) && atr[idx] > 0 ? atr[idx] : base * 0.002;
    const minDist = Math.max(curAtr * 0.7, base * 0.0012);
    const maxDist = Math.max(curAtr * 2.4, base * 0.006);

    let swingRisk = latestSignal.side === 'BUY' ? c.l : c.h;
    for (let k = Math.max(0, idx - 5); k <= idx; k++) {
      if (latestSignal.side === 'BUY') swingRisk = Math.min(swingRisk, candles[k].l);
      else swingRisk = Math.max(swingRisk, candles[k].h);
    }

    const trailVal = trail.vals[idx];
    const rawDist = Math.abs(base - swingRisk);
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