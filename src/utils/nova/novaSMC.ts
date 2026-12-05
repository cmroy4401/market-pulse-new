// src/utils/nova/novaSMC.ts
import { Candle, Side } from '../../types/nova.types';
import { toMs } from './novaMath';

export function computeStepTrail(candles: Candle[]) {
  if (candles.length < 5) return { vals: [] as number[], dir: [] as ("bull" | "bear")[] };
  const atrPeriod = 10;
  const mult = 1.8;
  const vals: number[] = [];
  const dir: ("bull" | "bear")[] = [];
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
  let trend: "bull" | "bear" = "bull";

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (i > 0) {
      const tr = Math.max(c.h - c.l, Math.abs(c.h - candles[i - 1].c), Math.abs(c.l - candles[i - 1].c));
      atr = atr * 0.9 + tr * 0.1;
    }
    const nu = c.h + mult * atr;
    const nl = c.l - mult * atr;
    if (trend === "bull") {
      lower = Math.max(lower, nl);
      if (c.c < lower) {
        trend = "bear";
        upper = nu;
      }
    } else {
      upper = Math.min(upper, nu);
      if (c.c > upper) {
        trend = "bull";
        lower = nl;
      }
    }
    vals.push(trend === "bull" ? lower : upper);
    dir.push(trend);
  }
  return { vals, dir };
}

export function detectStructure(candles: Candle[]) {
  type L = { idx: number; kind: string; price: number; bull: boolean };
  const labels: L[] = [];
  if (candles.length < 15) return labels;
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
    labels.push({
      idx: highs[s].i,
      kind: highs[s].p > highs[s - 1].p ? "HH" : "LH",
      price: highs[s].p,
      bull: highs[s].p > highs[s - 1].p,
    });
  }
  for (let s = 1; s < lows.length; s++) {
    labels.push({
      idx: lows[s].i,
      kind: lows[s].p > lows[s - 1].p ? "HL" : "LL",
      price: lows[s].p,
      bull: lows[s].p > lows[s - 1].p,
    });
  }
  let lastHigh = highs[0]?.p;
  let lastLow = lows[0]?.p;
  let bias: "bull" | "bear" | null = null;
  for (let i = 10; i < candles.length; i++) {
    const c = candles[i];
    if (lastHigh != null && c.c > lastHigh && bias !== "bull") {
      labels.push({ idx: i, kind: bias === "bear" ? "CHoCH" : "BOS", price: c.h, bull: true });
      bias = "bull";
    }
    if (lastLow != null && c.c < lastLow && bias !== "bear") {
      labels.push({ idx: i, kind: bias === "bull" ? "CHoCH" : "BOS", price: c.l, bull: false });
      bias = "bear";
    }
    for (const h of highs) if (h.i === i) lastHigh = h.p;
    for (const l of lows) if (l.i === i) lastLow = l.p;
  }
  return labels.slice(-40);
}

export function detectOBFVG(candles: Candle[]) {
  type Z = { top: number; bot: number; start: number; end: number; kind: "OB" | "FVG"; bull: boolean };
  const obs: Z[] = [];
  const fvgs: Z[] = [];
  if (candles.length < 10) return { obs, fvgs };
  const n = candles.length;
  const ranges = candles.map((c) => c.h - c.l).filter((r) => r > 0);
  const avg = ranges.reduce((a, b) => a + b, 0) / (ranges.length || 1) || candles[0].c * 0.001;

  for (let i = 2; i < n - 1; i++) {
    const b = candles[i];
    const c = candles[i + 1];
    const bodyC = Math.abs(c.c - c.o);
    if (b.c < b.o && c.c > c.o && c.c >= b.h - avg * 0.1 && bodyC > avg * 0.2) {
      obs.push({
        top: Math.max(b.o, b.c),
        bot: Math.min(b.l, b.o, b.c),
        start: i,
        end: Math.min(n - 1, i + 18),
        kind: "OB",
        bull: true,
      });
    }
    if (b.c > b.o && c.c < c.o && c.c <= b.l + avg * 0.1 && bodyC > avg * 0.2) {
      obs.push({
        top: Math.max(b.h, b.o, b.c),
        bot: Math.min(b.o, b.c),
        start: i,
        end: Math.min(n - 1, i + 18),
        kind: "OB",
        bull: false,
      });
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
        end: Math.min(n - 1, i + 14),
        kind: "FVG",
        bull: true,
      });
    }
    if (left.l > right.h && left.l - right.h >= avg * 0.08) {
      fvgs.push({
        top: left.l,
        bot: right.h,
        start: i - 1,
        end: Math.min(n - 1, i + 14),
        kind: "FVG",
        bull: false,
      });
    }
  }
  return { obs: obs.slice(-5), fvgs: fvgs.slice(-6) };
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
    { price: H + 2 * (PP - L), color: "#b91c1c", label: "R3" },
    { price: PP + (H - L), color: "#dc2626", label: "R2" },
    { price: 2 * PP - L, color: "#f87171", label: "R1" },
    { price: PP, color: "#6366f1", label: "PP" },
    { price: 2 * PP - H, color: "#4ade80", label: "S1" },
    { price: PP - (H - L), color: "#16a34a", label: "S2" },
    { price: L - 2 * (H - PP), color: "#15803d", label: "S3" },
  ];
}

export function liquidityZones(candles: Candle[]) {
  const sells: { top: number; bot: number; start: number }[] = [];
  const buys: { top: number; bot: number; start: number }[] = [];
  if (candles.length < 15) return { sells, buys };
  const n = candles.length;
  const rng = Math.max(...candles.map((c) => c.h)) - Math.min(...candles.map((c) => c.l)) || 1;
  let hi = 0, hiI = 0, lo = Infinity, loI = 0;
  for (let i = Math.floor(n * 0.2); i < n - 2; i++) {
    if (candles[i].h > hi) { hi = candles[i].h; hiI = i; }
    if (candles[i].l < lo) { lo = candles[i].l; loI = i; }
  }
  sells.push({ top: hi, bot: hi - rng * 0.01, start: Math.max(0, hiI - 4) });
  buys.push({ bot: lo, top: lo + rng * 0.01, start: Math.max(0, loI - 4) });
  return { sells, buys };
}

export function detectTradeSignals(
  candles: Candle[],
  structs: { idx: number; kind: string; price: number; bull: boolean }[],
  trail: { dir: ("bull" | "bear")[] }
) {
  type Sig = { idx: number; price: number; side: Side; reason: string };
  const out: Sig[] = [];
  for (const s of structs) {
    if (s.kind === "CHoCH" || s.kind === "BOS") {
      out.push({
        idx: s.idx,
        price: s.bull ? candles[s.idx]?.l ?? s.price : candles[s.idx]?.h ?? s.price,
        side: s.bull ? "BUY" : "SELL",
        reason: s.kind,
      });
    }
  }
  for (let i = 5; i < trail.dir.length; i++) {
    if (trail.dir[i] !== trail.dir[i - 1]) {
      out.push({
        idx: i,
        price: trail.dir[i] === "bull" ? candles[i].l : candles[i].h,
        side: trail.dir[i] === "bull" ? "BUY" : "SELL",
        reason: "Trail",
      });
    }
  }
  out.sort((a, b) => a.idx - b.idx);
  const cleaned: Sig[] = [];
  for (const s of out) {
    const p = cleaned[cleaned.length - 1];
    if (p && p.side === s.side && s.idx - p.idx < 5) continue;
    cleaned.push(s);
  }
  return cleaned.slice(-10);
}