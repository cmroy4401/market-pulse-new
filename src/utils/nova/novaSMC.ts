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
 * Session-Aware Intraday + Swing Signal Engine:
 * - Intraday timeframes (1m..1h) par har naye trading day ki shuruat fresh hoti hai (pichle din ke signals aaj ke signal ko block nahi karte).
 * - Pichle din ka ENTRY / SL / T1 / T2 / T3 aaj ke session par carry-over nahi hota.
 * - Subah ke pehle 1–3 candles ke baad hi agar Top Rejection / Bottom Reversal ya Opening Impulse Breakout aaye, to aaj ka fresh BUY/SELL milta hai.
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
  if (n < 5) return { signals: raw, plan: null };

  const atr = atrS(candles, 14);
  const zonesList = obfvg ? [...obfvg.obs, ...obfvg.fvgs] : [];
  const dayKeys = candles.map((c) => istDayKey(c.t));

  // Find index where each session day starts
  const sessionStartFor = new Array<number>(n).fill(0);
  let curDayStart = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0 && dayKeys[i] !== dayKeys[i - 1]) {
      curDayStart = i;
    }
    sessionStartFor[i] = intraday ? curDayStart : 0;
  }

  for (let i = 2; i < n; i++) {
    const c = candles[i];
    const prev = candles[i - 1];
    const prev2 = candles[Math.max(0, i - 2)];
    const barRange = Math.max(c.h - c.l, 1e-6);
    const body = Math.abs(c.c - c.o);
    const curAtr = Number.isFinite(atr[i]) && atr[i] > 0 ? atr[i] : barRange;

    const sessStart = sessionStartFor[i];
    const barsInSession = i - sessStart + 1;

    // Intraday session ke pehle 3 bars me bhi kaam karega (window = same session if >= 2 bars, else fallback 6 bars)
    const winStart =
      intraday && barsInSession >= 2
        ? Math.max(sessStart, i - 10)
        : Math.max(0, i - 8);

    let priorHi = -Infinity;
    let priorLo = Infinity;
    for (let k = winStart; k < i; k++) {
      if (candles[k].h > priorHi) priorHi = candles[k].h;
      if (candles[k].l < priorLo) priorLo = candles[k].l;
    }
    if (!Number.isFinite(priorHi)) priorHi = prev.h;
    if (!Number.isFinite(priorLo)) priorLo = prev.l;

    const recentStart = intraday ? Math.max(sessStart, i - 3) : Math.max(0, i - 3);
    let recentHi4 = c.h;
    let recentLo4 = c.l;
    for (let k = recentStart; k <= i; k++) {
      if (candles[k].h > recentHi4) recentHi4 = candles[k].h;
      if (candles[k].l < recentLo4) recentLo4 = candles[k].l;
    }

    const waveSpan = Math.max(recentHi4, priorHi) - Math.min(recentLo4, priorLo);
    const minWaveReq = intraday && barsInSession <= 4 ? curAtr * 0.75 : curAtr * 1.15;
    if (waveSpan < minWaveReq) continue;

    const upperWick = c.h - Math.max(c.o, c.c);
    const lowerWick = Math.min(c.o, c.c) - c.l;

    const touchesBearZone = zonesList.some(
      (z) => !z.bull && i > z.start && i <= z.end && c.h >= z.bot && c.c <= z.top
    );
    const touchesBullZone = zonesList.some(
      (z) => z.bull && i > z.start && i <= z.end && c.l <= z.top && c.c >= z.bot
    );

    const trailFlipBull = i > 0 && trail.dir[i] === 'bull' && trail.dir[i - 1] === 'bear';
    const trailFlipBear = i > 0 && trail.dir[i] === 'bear' && trail.dir[i - 1] === 'bull';

    // ── 1. EARLY TOP SELL / OPENING REJECTION / TRAIL BREAKDOWN ──
    const nearWaveTop = recentHi4 >= priorHi - curAtr * 0.3 || touchesBearZone;
    const dropFromTop = recentHi4 - c.c;
    const notLateSell = dropFromTop <= curAtr * 1.65;

    if ((nearWaveTop && notLateSell) || (trailFlipBear && c.c < c.o && body >= curAtr * 0.35)) {
      const isTopPinBar =
        c.h >= priorHi - curAtr * 0.2 &&
        upperWick >= barRange * 0.38 &&
        upperWick >= curAtr * 0.3 &&
        c.c <= c.l + barRange * 0.58;

      const isTopBearTurn =
        (c.h >= priorHi - curAtr * 0.25 || prev.h >= priorHi - curAtr * 0.25 || touchesBearZone) &&
        c.c < c.o &&
        body >= barRange * 0.42 &&
        body >= curAtr * 0.28 &&
        (c.c < prev.l ||
          (prev.c > prev.o && c.c < prev.o) ||
          (prev.h - Math.max(prev.o, prev.c) >= (prev.h - prev.l) * 0.38 && c.c < prev.c));

      const isBearBreak =
        trailFlipBear && c.c < c.o && c.c < prev.l && body >= barRange * 0.45 && dropFromTop <= curAtr * 2.0;

      if (isTopPinBar || isTopBearTurn || isBearBreak) {
        const isAPlus = isTopPinBar || touchesBearZone || c.h >= priorHi;
        raw.push({
          idx: i,
          price: c.h,
          side: 'SELL',
          kind: isAPlus ? '★ SELL' : 'SELL',
          bull: false,
          grade: isAPlus ? 'A+' : 'STD',
          reason: isTopPinBar
            ? 'Top liquidity sweep / shooting star'
            : isBearBreak
              ? 'Trend breakdown'
              : 'Top bearish reversal',
        });
        continue;
      }
    }

    // ── 2. EARLY BOTTOM BUY / OPENING REVERSAL / TRAIL BREAKOUT ──
    const nearWaveBot = recentLo4 <= priorLo + curAtr * 0.3 || touchesBullZone;
    const riseFromBot = c.c - recentLo4;
    const notLateBuy = riseFromBot <= curAtr * 1.65;

    if ((nearWaveBot && notLateBuy) || (trailFlipBull && c.c > c.o && body >= curAtr * 0.35)) {
      const isBotHammer =
        c.l <= priorLo + curAtr * 0.2 &&
        lowerWick >= barRange * 0.38 &&
        lowerWick >= curAtr * 0.3 &&
        c.c >= c.l + barRange * 0.42;

      const isBotBullTurn =
        (c.l <= priorLo + curAtr * 0.25 ||
          prev.l <= priorLo + curAtr * 0.25 ||
          prev2.l <= priorLo + curAtr * 0.25 ||
          touchesBullZone) &&
        c.c > c.o &&
        body >= barRange * 0.42 &&
        body >= curAtr * 0.28 &&
        (c.c > prev.h ||
          (prev.c < prev.o && c.c > prev.o) ||
          (Math.min(prev.o, prev.c) - prev.l >= (prev.h - prev.l) * 0.38 && c.c > prev.c));

      const isBullBreak =
        trailFlipBull && c.c > c.o && c.c > prev.h && body >= barRange * 0.45 && riseFromBot <= curAtr * 2.0;

      if (isBotHammer || isBotBullTurn || isBullBreak) {
        const isAPlus = isBotHammer || touchesBullZone || c.l <= priorLo;
        raw.push({
          idx: i,
          price: c.l,
          side: 'BUY',
          kind: isAPlus ? '★ BUY' : 'BUY',
          bull: true,
          grade: isAPlus ? 'A+' : 'STD',
          reason: isBotHammer
            ? 'Bottom liquidity sweep / hammer'
            : isBullBreak
              ? 'Trend breakout'
              : 'Bottom bullish reversal',
        });
        continue;
      }
    }
  }

  // Deduplicate: Naye din (new session day) par pichle din ka signal cooldown reset ho jayega!
  raw.sort((a, b) => a.idx - b.idx);
  const cleaned: TradeSignalMark[] = [];
  for (const s of raw) {
    const prev = cleaned[cleaned.length - 1];
    if (prev) {
      const sameDay = dayKeys[s.idx] === dayKeys[prev.idx];
      if (sameDay) {
        if (prev.side === s.side && s.idx - prev.idx < 6) {
          if (s.grade === 'A+' && prev.grade !== 'A+') prev.grade = 'A+';
          continue;
        }
        if (prev.side !== s.side && s.idx - prev.idx < 3) continue;
      }
    }
    cleaned.push(s);
  }
  const finalSignals = cleaned.slice(-10);

  // Active ENTRY / SL / T1 / T2 / T3:
  // Intraday chart par SIRF AAJ KE DIN (latestDayKey) ke signal ka plan dikhao, pichle din ka nahi!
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
    const minDist = Math.max(curAtr * 0.6, base * 0.001);
    const maxDist = Math.max(curAtr * 2.0, base * 0.005);

    let swingRisk = latestSignal.side === 'BUY' ? c.l : c.h;
    const riskStart = intraday ? Math.max(sessionStartFor[idx], idx - 3) : Math.max(0, idx - 3);
    for (let k = riskStart; k <= idx; k++) {
      if (latestSignal.side === 'BUY') swingRisk = Math.min(swingRisk, candles[k].l);
      else swingRisk = Math.max(swingRisk, candles[k].h);
    }

    const trailVal = trail.vals[idx];
    const rawDist = Math.abs(base - swingRisk);
    const fallbackDist = Number.isFinite(trailVal) ? Math.abs(base - trailVal) : curAtr * 1.1;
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