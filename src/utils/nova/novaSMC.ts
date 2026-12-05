*(Trail Ribbon, `BULLs`/`BEARs`/`Phase End`, `BASE`/`RISK`/`Z1`/`Z2`/`Z3`, `BOS`/`CHoCH` dashed lines, `DBL BOT`/`DBL TOP`/`Protected High`/`Fragile High`, `+ POI`, `SUPPORT ZONE`)*

```ts
// src/utils/nova/novaSMC.ts
import { Candle, Side } from '../../types/nova.types';
import { toMs } from './novaMath';

export interface StepTrailResult {
  vals: number[];
  baseVals: number[];
  dir: ('bull' | 'bear')[];
}
export function computeStepTrail(candles: Candle[]): StepTrailResult {
  if (candles.length < 5) return { vals: [], baseVals: [], dir: [] };
  const atrPeriod = 10;
  const mult = 1.8;
  const vals: number[] = [];
  const baseVals: number[] = [];
  const dir: ('bull' | 'bear')[] = [];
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
  let trend: 'bull' | 'bear' = 'bull';
  let smooth = candles[0].c;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (i > 0) {
      const tr = Math.max(c.h - c.l, Math.abs(c.h - candles[i - 1].c), Math.abs(c.l - candles[i - 1].c));
      atr = atr * 0.9 + tr * 0.1;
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
    smooth = smooth * 0.8 + ((c.h + c.l) / 2) * 0.2;
    vals.push(trailVal);
    // Secondary ribbon boundary sits cleanly between price/smooth & trail
    baseVals.push(trend === 'bull' ? Math.max(trailVal, smooth - atr * 0.25) : Math.min(trailVal, smooth + atr * 0.25));
    dir.push(trend);
  }
  return { vals, baseVals, dir };
}
export interface StructureLabel {
  idx: number;
  kind: 'HH' | 'LH' | 'HL' | 'LL' | 'BOS' | 'CHoCH';
  price: number;
  bull: boolean;
  fromIdx?: number;
  level?: number;
}

export interface PatternTag {
  idx: number;
  label: 'DBL BOT' | 'DBL TOP' | 'Protected High' | 'Fragile High';
  price: number;
  bull: boolean;
}
export function detectStructure(candles: Candle[]): {
  labels: StructureLabel[];
  patterns: PatternTag[];
} {
  const labels: StructureLabel[] = [];
  const patterns: PatternTag[] = [];
  if (candles.length < 15) return { labels, patterns };

  const w = 3;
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
  const clean = (arr: { i: number; p: number }[]) => {
    const out: { i: number; p: number }[] = [];
    for (const s of arr) {
      const prev = out[out.length - 1];
      if (!prev || s.i - prev.i >= 4) out.push(s);
      else if (Math.abs(s.p - prev.p) > avg * 0.3) out[out.length - 1] = s;
    }
    return out;
  };
const highs = clean(swingH);
  const lows = clean(swingL);

  for (let s = 1; s < highs.length; s++) {
    const isHH = highs[s].p > highs[s - 1].p;
    labels.push({
      idx: highs[s].i,
      kind: isHH ? 'HH' : 'LH',
      price: highs[s].p,
      bull: isHH,
    });
if (Math.abs(highs[s].p - highs[s - 1].p) <= avg * 0.55) {
      patterns.push({ idx: highs[s].i, label: 'DBL TOP', price: highs[s].p, bull: false });
    }
  }

  for (let s = 1; s < lows.length; s++) {
    const isHL = lows[s].p > lows[s - 1].p;
    labels.push({
      idx: lows[s].i,
      kind: isHL ? 'HL' : 'LL',
      price: lows[s].p,
      bull: isHL,
    });
if (Math.abs(lows[s].p - lows[s - 1].p) <= avg * 0.55) {
      patterns.push({ idx: lows[s].i, label: 'DBL BOT', price: lows[s].p, bull: true });
    }
  }

  // Protected High vs Fragile High on latest swing high
  if (highs.length >= 2) {
    const latestH = highs[highs.length - 1];
    const prevH = highs[highs.length - 2];
    patterns.push({
      idx: latestH.i,
      label: latestH.p < prevH.p ? 'Protected High' : 'Fragile High',
      price: latestH.p,
      bull: false,
});
  }

  let lastHigh: { i: number; p: number } | undefined = highs[0];
  let lastLow: { i: number; p: number } | undefined = lows[0];
  let bias: 'bull' | 'bear' | null = null;
  for (let i = 10; i < candles.length; i++) {
    const c = candles[i];
    if (lastHigh && c.c > lastHigh.p && bias !== 'bull') {
      labels.push({
        idx: i,
kind: bias === 'bear' ? 'CHoCH' : 'BOS',
        price: c.h,
        bull: true,
        fromIdx: lastHigh.i,
        level: lastHigh.p,
      });
      bias = 'bull';
    }
    if (lastLow && c.c < lastLow.p && bias !== 'bear') {
      labels.push({
idx: i,
        kind: bias === 'bull' ? 'CHoCH' : 'BOS',
        price: c.l,
        bull: false,
        fromIdx: lastLow.i,
        level: lastLow.p,
      });
      bias = 'bear';
    }
    for (const h of highs) if (h.i === i) lastHigh = h;
    for (const l of lows) if (l.i === i) lastLow = l;
  }
return { labels: labels.slice(-40), patterns: patterns.slice(-6) };
}

export function detectOBFVG(candles: Candle[]) {
  type Z = { top: number; bot: number; start: number; end: number; kind: 'OB' | 'FVG'; bull: boolean };
  const obs: Z[] = [];
  const fvgs: Z[] = [];
  const pois: { idx: number; price: number; bull: boolean }[] = [];
  if (candles.length < 10) return { obs, fvgs, pois };
const n = candles.length;
  const ranges = candles.map((c) => c.h - c.l).filter((r) => r > 0);
  const avg = ranges.reduce((a, b) => a + b, 0) / (ranges.length || 1) || candles[0].c * 0.001;

  for (let i = 2; i < n - 1; i++) {
    const b = candles[i];
    const c = candles[i + 1];
    const bodyC = Math.abs(c.c - c.o);
if (b.c < b.o && c.c > c.o && c.c >= b.h - avg * 0.1 && bodyC > avg * 0.2) {
      const top = Math.max(b.o, b.c);
      const bot = Math.min(b.l, b.o, b.c);
      obs.push({ top, bot, start: i, end: Math.min(n - 1, i + 22), kind: 'OB', bull: true });
      pois.push({ idx: i, price: (top + bot) / 2, bull: true });
    }
if (b.c > b.o && c.c < c.o && c.c <= b.l + avg * 0.1 && bodyC > avg * 0.2) {
      const top = Math.max(b.h, b.o, b.c);
      const bot = Math.min(b.o, b.c);
      obs.push({ top, bot, start: i, end: Math.min(n - 1, i + 22), kind: 'OB', bull: false });
      pois.push({ idx: i, price: (top + bot) / 2, bull: false });
    }
  }
for (let i = 1; i < n - 1; i++) {
    const left = candles[i - 1];
    const right = candles[i + 1];
    if (left.h < right.l && right.l - left.h >= avg * 0.08) {
      fvgs.push({
        top: right.l,
        bot: left.h,
        start: i - 1,
        end: Math.min(n - 1, i + 16),
        kind: 'FVG',
        bull: true,
      });
    }
if (left.l > right.h && left.l - right.h >= avg * 0.08) {
      fvgs.push({
        top: left.l,
        bot: right.h,
        start: i - 1,
        end: Math.min(n - 1, i + 16),
        kind: 'FVG',
        bull: false,
      });
    }
  }
  return { obs: obs.slice(-5), fvgs: fvgs.slice(-6), pois: pois.slice(-5) };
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
  const zones: { top: number; bot: number; start: number; label: 'SUPPORT ZONE' | 'RESISTANCE'; bull: boolean }[] = [];
  if (candles.length < 15) return { sells, buys, zones };
  const n = candles.length;
  const rng = Math.max(...candles.map((c) => c.h)) - Math.min(...candles.map((c) => c.l)) || 1;
let hi = 0, hiI = 0, lo = Infinity, loI = 0;
  for (let i = Math.floor(n * 0.15); i < n - 2; i++) {
    if (candles[i].h > hi) { hi = candles[i].h; hiI = i; }
    if (candles[i].l < lo) { lo = candles[i].l; loI = i; }
  }
sells.push({ top: hi, bot: hi - rng * 0.015, start: Math.max(0, hiI - 4) });
  buys.push({ bot: lo, top: lo + rng * 0.015, start: Math.max(0, loI - 4) });
  zones.push({ top: hi, bot: hi - rng * 0.025, start: Math.max(0, hiI - 6), label: 'RESISTANCE', bull: false });
  zones.push({ bot: lo, top: lo + rng * 0.025, start: Math.max(0, loI - 6), label: 'SUPPORT ZONE', bull: true });
  return { sells, buys, zones };
}
export interface TradeSignal {
  idx: number;
  price: number;
  side: Side;
  kind: 'BULLs' | 'BEARs' | 'Phase End';
  bull: boolean;
}

export interface ActiveTradePlan {
  side: Side;
  startIdx: number;
  base: number;
  risk: number;
z1: number;
  z2: number;
  z3: number;
}

export function detectTradeSignals(
  candles: Candle[],
  structs: StructureLabel[],
  trail: StepTrailResult
): { signals: TradeSignal[]; plan: ActiveTradePlan | null } {
  const out: TradeSignal[] = [];
  if (candles.length < 10) return { signals: out, plan: null };
const avg =
    candles.slice(-30).reduce((a, c) => a + (c.h - c.l), 0) / Math.min(30, candles.length) || 1;

  for (let i = 5; i < trail.dir.length; i++) {
    if (trail.dir[i] !== trail.dir[i - 1]) {
      const bull = trail.dir[i] === 'bull';
      out.push({
        idx: i,
        price: bull ? candles[i].l : candles[i].h,
        side: bull ? 'BUY' : 'SELL',
        kind: bull ? 'BULLs' : 'BEARs',
        bull,
      });
    }
}
for (const s of structs) {
    if (s.kind === 'CHoCH') {
      out.push({
        idx: s.idx,
        price: s.bull ? candles[s.idx]?.l ?? s.price : candles[s.idx]?.h ?? s.price,
        side: s.bull ? 'BUY' : 'SELL',
        kind: s.bull ? 'BULLs' : 'BEARs',
        bull: s.bull,
      });
    }
  }
out.sort((a, b) => a.idx - b.idx);
  const cleaned: TradeSignal[] = [];
  for (const s of out) {
    const p = cleaned[cleaned.length - 1];
    if (p && p.side === s.side && s.idx - p.idx < 6) continue;
    cleaned.push(s);
  }

  // Detect Phase End where a strong move exhausts and reverses body against trend
  const withPhaseEnd: TradeSignal[] = [...cleaned];
  for (const sig of cleaned) {
const entryC = candles[sig.idx];
    if (!entryC) continue;
    for (let j = sig.idx + 4; j < Math.min(candles.length, sig.idx + 36); j++) {
      const c = candles[j];
      if (sig.bull && c.h - entryC.l >= avg * 3.5 && c.c < c.o && c.o - c.c >= avg * 0.6) {
        withPhaseEnd.push({ idx: j, price: c.h, side: 'SELL', kind: 'Phase End', bull: false });
        break;
      }
if (!sig.bull && entryC.h - c.l >= avg * 3.5 && c.c > c.o && c.c - c.o >= avg * 0.6) {
        withPhaseEnd.push({ idx: j, price: c.l, side: 'BUY', kind: 'Phase End', bull: true });
        break;
      }
    }
  }

  const finalSignals = withPhaseEnd.sort((a, b) => a.idx - b.idx).slice(-14);
  const lastTrade = [...cleaned].pop();
  if (!lastTrade) return { signals: finalSignals, plan: null };
const base = candles[lastTrade.idx].c;
  const trailStop = trail.vals[lastTrade.idx];
  const minRisk = Math.max(avg * 1.4, base * 0.0025);
  let risk = Number.isFinite(trailStop) ? trailStop : lastTrade.bull ? base - minRisk : base + minRisk;

  if (lastTrade.bull && base - risk < minRisk) risk = base - minRisk;
  if (!lastTrade.bull && risk - base < minRisk) risk = base + minRisk;
const r = Math.abs(base - risk);
  const dir = lastTrade.bull ? 1 : -1;

  return {
    signals: finalSignals,
    plan: {
      side: lastTrade.side,
      startIdx: lastTrade.idx,
      base,
      risk,
      z1: base + dir * r * 1.0,
      z2: base + dir * r * 2.0,
      z3: base + dir * r * 3.0,
    },
  };
}