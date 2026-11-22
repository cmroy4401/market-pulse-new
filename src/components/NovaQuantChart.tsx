/**
 * NovaQuant V6.9 — Price Pilot (clean rewrite)
 * Upstox candles · structure · OB/FVG · pivots · trail · Buy/Sell · time footer
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMarketStore } from "../store/useMarketStore";
import { fetchHistoryCandles, fetchIntradayCandles } from "../services/candleApi";
import { TRACKED_INDICES, TRACKED_SECTOR_INDICES, TRACKED_STOCKS } from "../data/instruments";

export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

type Side = "BUY" | "SELL";

function resolveInstrumentKey(symbol: string, name?: string): string {
  const clean = (symbol || "")
    .toUpperCase()
    .trim()
    .replace(/^(NSE|BSE):/, "")
    .replace(/^NSE_EQ\|/, "")
    .replace(/^NSE_INDEX\|/, "")
    .replace(/^BSE_INDEX\|/, "")
    .replace(/\s+/g, " ")
    .trim();
  const compact = clean.replace(/\s+/g, "");

  const INDEX_KEYS: Record<string, string> = {
    NIFTY: "NSE_INDEX|Nifty 50",
    NIFTY50: "NSE_INDEX|Nifty 50",
    "NIFTY 50": "NSE_INDEX|Nifty 50",
    BANKNIFTY: "NSE_INDEX|Nifty Bank",
    "BANK NIFTY": "NSE_INDEX|Nifty Bank",
    FINNIFTY: "NSE_INDEX|Nifty Fin Service",
    MIDCPNIFTY: "NSE_INDEX|NIFTY MID SELECT",
    MIDCAPNIFTY: "NSE_INDEX|NIFTY MID SELECT",
    SENSEX: "BSE_INDEX|SENSEX",
    INDIAVIX: "NSE_INDEX|India VIX",
    "INDIA VIX": "NSE_INDEX|India VIX",
  };
  if (INDEX_KEYS[clean] || INDEX_KEYS[compact]) {
    return INDEX_KEYS[clean] || INDEX_KEYS[compact];
  }

  const all = [
    ...(TRACKED_INDICES || []),
    ...(TRACKED_SECTOR_INDICES || []),
    ...(TRACKED_STOCKS || []),
  ];
  const found = all.find((x: any) => {
    const sym = (x.symbol || "").toUpperCase();
    const nm = (x.name || "").toUpperCase();
    const symC = sym.replace(/[-\s]/g, "");
    return (
      sym === compact ||
      sym === clean ||
      symC === compact.replace(/[-\s]/g, "") ||
      nm === (name || "").toUpperCase() ||
      nm === clean
    );
  });
  if (found?.instrumentKey) return found.instrumentKey;
  return `NSE_EQ|${compact}`;
}

const IST_S = 19800;
const TF_SEC: Record<string, number> = { "1m": 60, "3m": 180, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600 };

/** timeframe -> Upstox source interval */
const srcOf = (tf: string) => (tf === "D" || tf === "W" || tf === "M" ? "day" : tf === "30m" || tf === "1h" ? "30minute" : "1minute");
/** ek request me Upstox kitne din deta hai (safe) */
const CHUNK_DAYS: Record<string, number> = { "1minute": 28, "30minute": 85, day: 360 };
/** timeframe kholte hi kitne din ki history laani hai */
const HIST_DAYS: Record<string, number> = { "1m": 6, "3m": 10, "5m": 15, "15m": 28, "30m": 60, "1h": 85, D: 360, W: 1100, M: 1830 };
const TF_LIST = ["1m", "3m", "5m", "15m", "30m", "1h", "D", "W", "M"];

/** candle ka bucket start (unix sec). Intraday: NSE 09:15 IST se aligned, D/W/M: IST calendar */
function bucketStart(t: number, tf: string): number {
  const ist = t + IST_S;
  const days = Math.floor(ist / 86400);
  const dayStart = days * 86400;
  if (tf === "D") return dayStart - IST_S;
  if (tf === "W") return (days - ((days + 3) % 7)) * 86400 - IST_S; // Monday
  if (tf === "M") {
    const d = new Date(ist * 1000);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000 - IST_S;
  }
  const sec = TF_SEC[tf] || 60;
  const open = dayStart + 9 * 3600 + 15 * 60;
  const off = ist - open;
  if (off < 0) return open - IST_S;
  return open + Math.floor(off / sec) * sec - IST_S;
}

/** raw (sorted) candles -> timeframe candles, time-aligned */
function aggregateByTf(raw: Candle[], tf: string): Candle[] {
  const out: Candle[] = [];
  for (const c of raw) {
    const k = tf === "1m" ? c.t : bucketStart(c.t, tf);
    const last = out[out.length - 1];
    if (last && last.t === k) {
      last.h = Math.max(last.h, c.h);
      last.l = Math.min(last.l, c.l);
      last.c = c.c;
      last.v += c.v;
    } else {
      out.push({ t: k, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v });
    }
  }
  return out;
}

function inSessionNow(nowS: number): boolean {
  const ist = new Date((nowS + IST_S) * 1000); // UTC getters = IST wall clock
  const day = ist.getUTCDay();
  if (day === 0 || day === 6) return false;
  const m = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return m >= 9 * 60 + 15 && m <= 15 * 60 + 30;
}

/** live price ko sahi candle me lagao; naya bucket shuru ho to naya candle banao */
function applyTick(list: Candle[], tf: string, price: number): { next: Candle[]; appended: boolean } | null {
  if (!list.length || !(price > 0)) return null;
  const nowS = Date.now() / 1000;
  const b = bucketStart(nowS, tf);
  const last = list[list.length - 1];
  if (b === last.t) {
    if (last.c === price && last.h >= price && last.l <= price) return null;
    const upd = { ...last, c: price, h: Math.max(last.h, price), l: Math.min(last.l, price) };
    return { next: [...list.slice(0, -1), upd], appended: false };
  }
  if (b > last.t && inSessionNow(nowS)) {
    return { next: [...list, { t: b, o: price, h: price, l: price, c: price, v: 0 }], appended: true };
  }
  return null;
}

function toMs(t: number): number {
  if (t > 1e12) return t;
  if (t > 1e9) return t * 1000;
  return t;
}

const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const p2 = (n: number) => (n < 10 ? "0" + n : String(n));
/** IST wall-clock Date (UTC getters se padho) — Intl se ~50x tez */
function istDate(ts: number): Date | null {
  const ms = toMs(ts);
  if (!(ms > 946684800000)) return null; // 2000 se pehle = invalid
  return new Date(ms + 19800000);
}

function fmtHM(ts: number): string {
  const d = istDate(ts);
  return d ? p2(d.getUTCHours()) + ":" + p2(d.getUTCMinutes()) : "";
}

function fmtDay(ts: number): string {
  const d = istDate(ts);
  return d ? p2(d.getUTCDate()) + " " + MON3[d.getUTCMonth()] : "";
}

function niceStep(range: number, target = 10): number {
  const raw = range / Math.max(1, target);
  const pow = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-12))));
  const n = raw / pow;
  if (n <= 1) return pow;
  if (n <= 2) return 2 * pow;
  if (n <= 5) return 5 * pow;
  return 10 * pow;
}

const NF_P1 = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const NF_P2 = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const NF_M1 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });

function fmtPrice(p: number, step: number): string {
  const abs = Math.abs(p);
  let dec = 2;
  if (step >= 10) dec = 1;
  if (step >= 50) dec = 0;
  if (abs >= 1000) {
    return (abs >= 10000 ? NF_P1 : NF_P2).format(p);
  }
  return p.toFixed(dec);
}

function computeStepTrail(candles: Candle[]) {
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

function detectStructure(candles: Candle[]) {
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

function detectOBFVG(candles: Candle[]) {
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

function computeStandardPivots(candles: Candle[]) {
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

function liquidityZones(candles: Candle[]) {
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

function detectTradeSignals(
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

function rsiWilder(closes: number[], period = 14): number {
  if (closes.length < period + 1) return 50;
  let gains = 0, losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gains += d;
    else losses -= d;
  }
  const al = losses / period;
  if (al === 0) return 100;
  return Math.round((100 - 100 / (1 + gains / period / al)) * 10) / 10;
}


/* ═════════════════ INDICATOR ENGINE ═════════════════ */

type ParamDef = { key: string; label: string; def: number; min?: number; max?: number };
type IndType = { id: string; name: string; pane: boolean; params: ParamDef[] };
type IndInst = {
  uid: string;
  type: string; // IND_TYPES id ya "CUSTOM"
  params: Record<string, number>;
  color: string;
  visible: boolean;
  title?: string;
  formula?: string;
  pane?: boolean; // sirf CUSTOM ke liye
};
type IndLine = { name: string; v: number[]; color: string; w?: number; dash?: boolean };
type IndOut = {
  lines: IndLine[];
  hist?: { v: number[]; mode: "candle" | "sign"; up: string; down: string };
  fill?: { a: number[]; b: number[]; color: string };
  levels?: number[];
  range?: [number, number];
  error?: string;
};

const PALETTE = ["#2563eb", "#f59e0b", "#10b981", "#8b5cf6", "#ef4444", "#06b6d4", "#ec4899", "#84cc16"];

const IND_TYPES: IndType[] = [
  { id: "SMA", name: "SMA", pane: false, params: [{ key: "period", label: "Period", def: 20, min: 1, max: 500 }] },
  { id: "EMA", name: "EMA", pane: false, params: [{ key: "period", label: "Period", def: 20, min: 1, max: 500 }] },
  { id: "WMA", name: "WMA", pane: false, params: [{ key: "period", label: "Period", def: 20, min: 1, max: 500 }] },
  { id: "VWAP", name: "VWAP", pane: false, params: [] },
  {
    id: "BB",
    name: "Bollinger Bands",
    pane: false,
    params: [
      { key: "period", label: "Period", def: 20, min: 2, max: 500 },
      { key: "mult", label: "Mult", def: 2, min: 0.1, max: 10 },
    ],
  },
  {
    id: "ST",
    name: "Supertrend",
    pane: false,
    params: [
      { key: "period", label: "ATR Period", def: 10, min: 1, max: 200 },
      { key: "mult", label: "Mult", def: 3, min: 0.1, max: 20 },
    ],
  },
  { id: "VOL", name: "Volume", pane: true, params: [{ key: "ma", label: "MA Period", def: 20, min: 1, max: 500 }] },
  { id: "RSI", name: "RSI", pane: true, params: [{ key: "period", label: "Period", def: 14, min: 2, max: 200 }] },
  {
    id: "MACD",
    name: "MACD",
    pane: true,
    params: [
      { key: "fast", label: "Fast", def: 12, min: 1, max: 200 },
      { key: "slow", label: "Slow", def: 26, min: 2, max: 400 },
      { key: "signal", label: "Signal", def: 9, min: 1, max: 200 },
    ],
  },
  {
    id: "STOCH",
    name: "Stochastic",
    pane: true,
    params: [
      { key: "k", label: "%K", def: 14, min: 1, max: 200 },
      { key: "smooth", label: "Smooth", def: 3, min: 1, max: 50 },
      { key: "d", label: "%D", def: 3, min: 1, max: 50 },
    ],
  },
  { id: "ATR", name: "ATR", pane: true, params: [{ key: "period", label: "Period", def: 14, min: 1, max: 200 }] },
];

const typeOf = (id: string) => IND_TYPES.find((t) => t.id === id);
const isPaneInd = (i: IndInst) => (i.type === "CUSTOM" ? !!i.pane : !!typeOf(i.type)?.pane);
const indTitle = (i: IndInst) => {
  if (i.type === "CUSTOM") return i.title || "Custom";
  const t = typeOf(i.type);
  const ps = (t?.params || []).map((p) => i.params[p.key] ?? p.def).join(", ");
  return `${t?.name || i.type}${ps ? ` ${ps}` : ""}`;
};
const newUid = () => `i${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;

/* ── series math (NaN-safe) ── */
const nanArr = (n: number): number[] => new Array<number>(n).fill(NaN);

function smaS(a: number[], n: number): number[] {
  const out = nanArr(a.length);
  let s = 0;
  let c = 0;
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    if (Number.isFinite(v)) {
      s += v;
      c++;
    }
    if (i >= n) {
      const o = a[i - n];
      if (Number.isFinite(o)) {
        s -= o;
        c--;
      }
    }
    if (c === n) out[i] = s / n;
  }
  return out;
}

function emaLike(a: number[], n: number, alpha: number): number[] {
  const out = nanArr(a.length);
  let prev = NaN;
  let cnt = 0;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    if (!Number.isFinite(v)) continue;
    if (!Number.isFinite(prev)) {
      sum += v;
      cnt++;
      if (cnt === n) {
        prev = sum / n;
        out[i] = prev;
      }
    } else {
      prev = v * alpha + prev * (1 - alpha);
      out[i] = prev;
    }
  }
  return out;
}
const emaS = (a: number[], n: number) => emaLike(a, n, 2 / (n + 1));
const rmaS = (a: number[], n: number) => emaLike(a, n, 1 / n);

function wmaS(a: number[], n: number): number[] {
  const out = nanArr(a.length);
  const den = (n * (n + 1)) / 2;
  for (let i = n - 1; i < a.length; i++) {
    let s = 0;
    let ok = true;
    for (let j = 0; j < n; j++) {
      const v = a[i - j];
      if (!Number.isFinite(v)) {
        ok = false;
        break;
      }
      s += v * (n - j);
    }
    if (ok) out[i] = s / den;
  }
  return out;
}

function stdevS(a: number[], n: number): number[] {
  const out = nanArr(a.length);
  for (let i = n - 1; i < a.length; i++) {
    let s = 0;
    let ok = true;
    for (let j = 0; j < n; j++) {
      const v = a[i - j];
      if (!Number.isFinite(v)) {
        ok = false;
        break;
      }
      s += v;
    }
    if (!ok) continue;
    const m = s / n;
    let q = 0;
    for (let j = 0; j < n; j++) q += (a[i - j] - m) ** 2;
    out[i] = Math.sqrt(q / n);
  }
  return out;
}

function extremeS(a: number[], n: number, hi: boolean): number[] {
  const out = nanArr(a.length);
  for (let i = n - 1; i < a.length; i++) {
    let r = hi ? -Infinity : Infinity;
    let ok = true;
    for (let j = 0; j < n; j++) {
      const v = a[i - j];
      if (!Number.isFinite(v)) {
        ok = false;
        break;
      }
      r = hi ? Math.max(r, v) : Math.min(r, v);
    }
    if (ok) out[i] = r;
  }
  return out;
}

function sumS(a: number[], n: number): number[] {
  const s = smaS(a, n);
  return s.map((v) => (Number.isFinite(v) ? v * n : NaN));
}

function rsiS(src: number[], n: number): number[] {
  const g = nanArr(src.length);
  const l = nanArr(src.length);
  for (let i = 1; i < src.length; i++) {
    const d = src[i] - src[i - 1];
    if (Number.isFinite(d)) {
      g[i] = Math.max(d, 0);
      l[i] = Math.max(-d, 0);
    }
  }
  const ag = rmaS(g, n);
  const al = rmaS(l, n);
  return ag.map((x, i) => (Number.isFinite(x) && Number.isFinite(al[i]) ? (al[i] === 0 ? 100 : 100 - 100 / (1 + x / al[i])) : NaN));
}

function trS(cs: Candle[]): number[] {
  return cs.map((c, i) =>
    i === 0 ? c.h - c.l : Math.max(c.h - c.l, Math.abs(c.h - cs[i - 1].c), Math.abs(c.l - cs[i - 1].c))
  );
}
const atrS = (cs: Candle[], n: number) => rmaS(trS(cs), n);

function istDayKey(t: number) {
  return Math.floor((toMs(t) + 19800000) / 86400000);
}

/* ── built-in indicators ── */
function computeBuiltin(inst: IndInst, cs: Candle[], intraday: boolean): IndOut {
  const n = cs.length;
  const close = cs.map((c) => c.c);
  const P = (k: string, d: number) => {
    const v = inst.params[k];
    return Number.isFinite(v) ? v : d;
  };
  const per = (k: string, d: number, lo = 1, hi = 1000) => Math.max(lo, Math.min(hi, Math.floor(P(k, d))));
  const col = inst.color;

  switch (inst.type) {
    case "SMA":
      return { lines: [{ name: "SMA", v: smaS(close, per("period", 20)), color: col, w: 1.6 }] };
    case "EMA":
      return { lines: [{ name: "EMA", v: emaS(close, per("period", 20)), color: col, w: 1.6 }] };
    case "WMA":
      return { lines: [{ name: "WMA", v: wmaS(close, per("period", 20)), color: col, w: 1.6 }] };
    case "VWAP": {
      const v = nanArr(n);
      if (!intraday) return { lines: [{ name: "VWAP", v, color: col }], error: "VWAP sirf intraday timeframe par" };
      let pv = 0;
      let vv = 0;
      let day = -1;
      for (let i = 0; i < n; i++) {
        const dk = istDayKey(cs[i].t);
        if (dk !== day) {
          day = dk;
          pv = 0;
          vv = 0;
        }
        const tp = (cs[i].h + cs[i].l + cs[i].c) / 3;
        pv += tp * cs[i].v;
        vv += cs[i].v;
        v[i] = vv > 0 ? pv / vv : NaN;
      }
      return { lines: [{ name: "VWAP", v, color: col, w: 1.8 }] };
    }
    case "BB": {
      const p = per("period", 20, 2);
      const m = P("mult", 2);
      const mid = smaS(close, p);
      const sd = stdevS(close, p);
      const up = mid.map((x, i) => x + m * sd[i]);
      const lo = mid.map((x, i) => x - m * sd[i]);
      return {
        lines: [
          { name: "Upper", v: up, color: col, w: 1.2 },
          { name: "Basis", v: mid, color: col, w: 1, dash: true },
          { name: "Lower", v: lo, color: col, w: 1.2 },
        ],
        fill: { a: up, b: lo, color: col + "1a" },
      };
    }
    case "ST": {
      const p = per("period", 10);
      const m = P("mult", 3);
      const atr = atrS(cs, p);
      const bull = nanArr(n);
      const bear = nanArr(n);
      let fu = NaN;
      let fl = NaN;
      let dir = 1;
      for (let i = 0; i < n; i++) {
        if (!Number.isFinite(atr[i])) continue;
        const hl2 = (cs[i].h + cs[i].l) / 2;
        const bu = hl2 + m * atr[i];
        const bl = hl2 - m * atr[i];
        const pc = i > 0 ? cs[i - 1].c : cs[i].c;
        fu = !Number.isFinite(fu) || bu < fu || pc > fu ? bu : fu;
        fl = !Number.isFinite(fl) || bl > fl || pc < fl ? bl : fl;
        if (dir === 1 && cs[i].c < fl) dir = -1;
        else if (dir === -1 && cs[i].c > fu) dir = 1;
        if (dir === 1) bull[i] = fl;
        else bear[i] = fu;
      }
      return {
        lines: [
          { name: "ST↑", v: bull, color: "#16a34a", w: 2 },
          { name: "ST↓", v: bear, color: "#dc2626", w: 2 },
        ],
      };
    }
    case "VOL": {
      const vol = cs.map((c) => c.v || 0);
      return {
        lines: [{ name: "MA", v: smaS(vol, per("ma", 20)), color: "#f59e0b", w: 1.2 }],
        hist: { v: vol, mode: "candle", up: "rgba(34,197,94,0.55)", down: "rgba(239,68,68,0.55)" },
      };
    }
    case "RSI":
      return {
        lines: [{ name: "RSI", v: rsiS(close, per("period", 14, 2)), color: col, w: 1.5 }],
        levels: [30, 50, 70],
        range: [0, 100],
      };
    case "MACD": {
      const f = emaS(close, per("fast", 12));
      const s = emaS(close, per("slow", 26, 2));
      const macd = f.map((x, i) => x - s[i]);
      const sig = emaS(macd, per("signal", 9));
      const hist = macd.map((x, i) => x - sig[i]);
      return {
        lines: [
          { name: "MACD", v: macd, color: "#2563eb", w: 1.4 },
          { name: "Signal", v: sig, color: "#f59e0b", w: 1.4 },
        ],
        hist: { v: hist, mode: "sign", up: "rgba(34,197,94,0.6)", down: "rgba(239,68,68,0.6)" },
        levels: [0],
      };
    }
    case "STOCH": {
      const kp = per("k", 14);
      const hh = extremeS(cs.map((c) => c.h), kp, true);
      const ll = extremeS(cs.map((c) => c.l), kp, false);
      const raw = close.map((c, i) => (hh[i] > ll[i] ? (100 * (c - ll[i])) / (hh[i] - ll[i]) : NaN));
      const k = smaS(raw, per("smooth", 3));
      const d = smaS(k, per("d", 3));
      return {
        lines: [
          { name: "%K", v: k, color: "#2563eb", w: 1.4 },
          { name: "%D", v: d, color: "#f59e0b", w: 1.4 },
        ],
        levels: [20, 50, 80],
        range: [0, 100],
      };
    }
    case "ATR":
      return { lines: [{ name: "ATR", v: atrS(cs, per("period", 14)), color: col, w: 1.5 }] };
    default:
      return { lines: [], error: "Unknown indicator" };
  }
}

/* ═════════════ CUSTOM FORMULA (safe mini-language, eval nahi) ═════════════
 * Example:
 *   fast = ema(close, 9)
 *   slow = ema(close, 21)
 *   fast - slow
 * Har bina-naam wali expression ek line plot hoti hai (max 6).
 * Series: open high low close volume hl2 hlc3 ohlc4 tr
 * Functions: sma ema wma rma rsi stdev highest lowest sum ref change abs sqrt log exp
 *            max min iff atr crossover crossunder     |  x[n] = n bar pehle ki value
 * Operators: + - * / % ^  > < >= <= == !=  and or not
 */
type Tok = { t: "num" | "id" | "op" | "sep" | "eof"; v: string; n?: number; p: number };
type FNode =
  | { k: "num"; v: number }
  | { k: "id"; name: string }
  | { k: "bin"; op: string; a: FNode; b: FNode }
  | { k: "un"; op: string; a: FNode }
  | { k: "call"; name: string; args: FNode[] }
  | { k: "idx"; a: FNode; i: FNode };
type FStmt = { assign?: string; expr: FNode };
type FVal = number | number[];

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\n" || ch === ";") {
      out.push({ t: "sep", v: ch, p: i });
      i++;
    } else if (/\s/.test(ch)) i++;
    else if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      const n = parseFloat(src.slice(i, j));
      if (!Number.isFinite(n)) throw new Error(`Galat number (pos ${i + 1})`);
      out.push({ t: "num", v: src.slice(i, j), n, p: i });
      i = j;
    } else if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      out.push({ t: "id", v: src.slice(i, j).toLowerCase(), p: i });
      i = j;
    } else {
      const two = src.slice(i, i + 2);
      if (["==", "!=", "<=", ">="].includes(two)) {
        out.push({ t: "op", v: two, p: i });
        i += 2;
      } else if ("+-*/%^()[],<>=".includes(ch)) {
        out.push({ t: "op", v: ch, p: i });
        i++;
      } else throw new Error(`Ye character allowed nahi: "${ch}" (pos ${i + 1})`);
    }
  }
  out.push({ t: "eof", v: "", p: src.length });
  return out;
}

function parseFormula(src: string): FStmt[] {
  const toks = tokenize(src);
  let pos = 0;
  const peek = () => toks[pos];
  const next = () => toks[pos++];
  const isOp = (v: string) => peek().t === "op" && peek().v === v;
  const isId = (v: string) => peek().t === "id" && peek().v === v;
  const expect = (v: string) => {
    if (!isOp(v)) throw new Error(`"${v}" chahiye (pos ${peek().p + 1})`);
    next();
  };

  const parseOr = (): FNode => {
    let a = parseAnd();
    while (isId("or")) {
      next();
      a = { k: "bin", op: "or", a, b: parseAnd() };
    }
    return a;
  };
  const parseAnd = (): FNode => {
    let a = parseNot();
    while (isId("and")) {
      next();
      a = { k: "bin", op: "and", a, b: parseNot() };
    }
    return a;
  };
  const parseNot = (): FNode => {
    if (isId("not")) {
      next();
      return { k: "un", op: "not", a: parseNot() };
    }
    return parseCmp();
  };
  const parseCmp = (): FNode => {
    let a = parseAdd();
    while (peek().t === "op" && ["<", ">", "<=", ">=", "==", "!="].includes(peek().v)) {
      const op = next().v;
      a = { k: "bin", op, a, b: parseAdd() };
    }
    return a;
  };
  const parseAdd = (): FNode => {
    let a = parseMul();
    while (isOp("+") || isOp("-")) {
      const op = next().v;
      a = { k: "bin", op, a, b: parseMul() };
    }
    return a;
  };
  const parseMul = (): FNode => {
    let a = parseUnary();
    while (isOp("*") || isOp("/") || isOp("%")) {
      const op = next().v;
      a = { k: "bin", op, a, b: parseUnary() };
    }
    return a;
  };
  const parseUnary = (): FNode => {
    if (isOp("-")) {
      next();
      return { k: "un", op: "-", a: parseUnary() };
    }
    if (isOp("+")) {
      next();
      return parseUnary();
    }
    return parsePow();
  };
  const parsePow = (): FNode => {
    const a = parsePostfix();
    if (isOp("^")) {
      next();
      return { k: "bin", op: "^", a, b: parseUnary() };
    }
    return a;
  };
  const parsePostfix = (): FNode => {
    let a = parsePrimary();
    while (isOp("[")) {
      next();
      const i = parseOr();
      expect("]");
      a = { k: "idx", a, i };
    }
    return a;
  };
  const parsePrimary = (): FNode => {
    const t = peek();
    if (t.t === "num") {
      next();
      return { k: "num", v: t.n as number };
    }
    if (t.t === "id") {
      next();
      if (isOp("(")) {
        next();
        const args: FNode[] = [];
        if (!isOp(")")) {
          args.push(parseOr());
          while (isOp(",")) {
            next();
            args.push(parseOr());
          }
        }
        expect(")");
        return { k: "call", name: t.v, args };
      }
      return { k: "id", name: t.v };
    }
    if (isOp("(")) {
      next();
      const e = parseOr();
      expect(")");
      return e;
    }
    throw new Error(`Yahan kuch aur chahiye (pos ${t.p + 1})`);
  };

  const stmts: FStmt[] = [];
  while (peek().t !== "eof") {
    if (peek().t === "sep") {
      next();
      continue;
    }
    if (peek().t === "id" && toks[pos + 1]?.t === "op" && toks[pos + 1].v === "=") {
      const name = next().v;
      next();
      stmts.push({ assign: name, expr: parseOr() });
    } else {
      stmts.push({ expr: parseOr() });
    }
    if (peek().t !== "sep" && peek().t !== "eof") throw new Error(`Extra text (pos ${peek().p + 1})`);
  }
  if (!stmts.length) throw new Error("Formula khali hai");
  return stmts;
}

function runFormula(src: string, cs: Candle[]): { lines: number[][]; error?: string } {
  try {
    if (src.length > 2000) throw new Error("Formula bahut lamba hai");
    const stmts = parseFormula(src);
    const n = cs.length;
    const env = new Map<string, FVal>();
    env.set("open", cs.map((c) => c.o));
    env.set("high", cs.map((c) => c.h));
    env.set("low", cs.map((c) => c.l));
    env.set("close", cs.map((c) => c.c));
    env.set("volume", cs.map((c) => c.v));
    env.set("hl2", cs.map((c) => (c.h + c.l) / 2));
    env.set("hlc3", cs.map((c) => (c.h + c.l + c.c) / 3));
    env.set("ohlc4", cs.map((c) => (c.o + c.h + c.l + c.c) / 4));
    env.set("tr", trS(cs));
    env.set("pi", Math.PI);

    const arr = (v: FVal): number[] => (typeof v === "number" ? new Array<number>(n).fill(v) : v);
    const map1 = (v: FVal, f: (x: number) => number): FVal => (typeof v === "number" ? f(v) : v.map(f));
    const map2 = (a: FVal, b: FVal, f: (x: number, y: number) => number): FVal => {
      if (typeof a === "number" && typeof b === "number") return f(a, b);
      const x = arr(a);
      const y = arr(b);
      const out = new Array<number>(n);
      for (let i = 0; i < n; i++) out[i] = f(x[i], y[i]);
      return out;
    };
    const per = (v: FVal): number => {
      if (typeof v !== "number" || !(v >= 1)) throw new Error("Period ek number hona chahiye (>=1)");
      return Math.min(1000, Math.floor(v));
    };
    const b2n = (b: boolean) => (b ? 1 : 0);
    const cmp = (f: (x: number, y: number) => boolean) => (x: number, y: number) =>
      Number.isFinite(x) && Number.isFinite(y) ? b2n(f(x, y)) : NaN;

    const BIN: Record<string, (x: number, y: number) => number> = {
      "+": (x, y) => x + y,
      "-": (x, y) => x - y,
      "*": (x, y) => x * y,
      "/": (x, y) => (y === 0 ? NaN : x / y),
      "%": (x, y) => (y === 0 ? NaN : x % y),
      "^": (x, y) => Math.pow(x, y),
      "<": cmp((x, y) => x < y),
      ">": cmp((x, y) => x > y),
      "<=": cmp((x, y) => x <= y),
      ">=": cmp((x, y) => x >= y),
      "==": cmp((x, y) => x === y),
      "!=": cmp((x, y) => x !== y),
      and: (x, y) => (Number.isFinite(x) && Number.isFinite(y) ? b2n(x !== 0 && y !== 0) : NaN),
      or: (x, y) => (Number.isFinite(x) && Number.isFinite(y) ? b2n(x !== 0 || y !== 0) : NaN),
    };

    const shift = (v: FVal, k: number): FVal => {
      const a = arr(v);
      const out = nanArr(n);
      for (let i = 0; i < n; i++) if (i - k >= 0 && i - k < n) out[i] = a[i - k];
      return out;
    };

    const FN: Record<string, (a: FVal[]) => FVal> = {
      sma: (a) => smaS(arr(a[0]), per(a[1])),
      ema: (a) => emaS(arr(a[0]), per(a[1])),
      wma: (a) => wmaS(arr(a[0]), per(a[1])),
      rma: (a) => rmaS(arr(a[0]), per(a[1])),
      rsi: (a) => rsiS(arr(a[0]), per(a[1] ?? 14)),
      stdev: (a) => stdevS(arr(a[0]), per(a[1])),
      highest: (a) => extremeS(arr(a[0]), per(a[1]), true),
      lowest: (a) => extremeS(arr(a[0]), per(a[1]), false),
      sum: (a) => sumS(arr(a[0]), per(a[1])),
      atr: (a) => atrS(cs, per(a[0] ?? 14)),
      ref: (a) => shift(a[0], Math.floor(Number(a[1]))),
      change: (a) => map2(a[0], shift(a[0], Math.floor(Number(a[1] ?? 1))), (x, y) => x - y),
      abs: (a) => map1(a[0], Math.abs),
      sqrt: (a) => map1(a[0], Math.sqrt),
      log: (a) => map1(a[0], Math.log),
      exp: (a) => map1(a[0], Math.exp),
      max: (a) => map2(a[0], a[1], Math.max),
      min: (a) => map2(a[0], a[1], Math.min),
      iff: (a) => {
        const c = arr(a[0]);
        const x = arr(a[1]);
        const y = arr(a[2]);
        return c.map((v, i) => (Number.isFinite(v) ? (v !== 0 ? x[i] : y[i]) : NaN));
      },
      crossover: (a) => {
        const x = arr(a[0]);
        const y = arr(a[1]);
        return x.map((v, i) => (i > 0 && Number.isFinite(v + y[i] + x[i - 1] + y[i - 1]) ? b2n(v > y[i] && x[i - 1] <= y[i - 1]) : NaN));
      },
      crossunder: (a) => {
        const x = arr(a[0]);
        const y = arr(a[1]);
        return x.map((v, i) => (i > 0 && Number.isFinite(v + y[i] + x[i - 1] + y[i - 1]) ? b2n(v < y[i] && x[i - 1] >= y[i - 1]) : NaN));
      },
    };

    const ev = (nd: FNode, depth = 0): FVal => {
      if (depth > 60) throw new Error("Formula bahut gehra hai");
      switch (nd.k) {
        case "num":
          return nd.v;
        case "id": {
          const v = env.get(nd.name);
          if (v === undefined) throw new Error(`Unknown naam: ${nd.name}`);
          return v;
        }
        case "un":
          return nd.op === "-"
            ? map1(ev(nd.a, depth + 1), (x) => -x)
            : map1(ev(nd.a, depth + 1), (x) => (Number.isFinite(x) ? b2n(x === 0) : NaN));
        case "bin":
          return map2(ev(nd.a, depth + 1), ev(nd.b, depth + 1), BIN[nd.op]);
        case "idx": {
          const k = ev(nd.i, depth + 1);
          if (typeof k !== "number") throw new Error("[ ] ke andar number chahiye");
          return shift(ev(nd.a, depth + 1), Math.floor(k));
        }
        case "call": {
          const f = FN[nd.name];
          if (!f) throw new Error(`Unknown function: ${nd.name}()`);
          return f(nd.args.map((x) => ev(x, depth + 1)));
        }
      }
    };

    const lines: number[][] = [];
    for (const st of stmts) {
      const v = ev(st.expr);
      if (st.assign) env.set(st.assign, v);
      else if (lines.length < 6) lines.push(arr(v));
    }
    if (!lines.length) throw new Error("Koi line plot nahi hui — last me ek expression likho");
    return { lines };
  } catch (e: any) {
    return { lines: [], error: e?.message || "Formula error" };
  }
}

function computeInd(inst: IndInst, cs: Candle[], intraday: boolean): IndOut {
  if (!cs.length) return { lines: [] };
  if (inst.type === "CUSTOM") {
    const r = runFormula(inst.formula || "", cs);
    if (r.error) return { lines: [], error: r.error };
    return {
      lines: r.lines.map((v, i) => ({
        name: r.lines.length > 1 ? `L${i + 1}` : inst.title || "Custom",
        v,
        color: i === 0 ? inst.color : PALETTE[(PALETTE.indexOf(inst.color) + i + 1) % PALETTE.length],
        w: 1.6,
      })),
    };
  }
  return computeBuiltin(inst, cs, intraday);
}

const fmtNum = (v: number) => {
  if (!Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  if (a >= 1e7) return (v / 1e7).toFixed(2) + "Cr";
  if (a >= 1e5) return (v / 1e5).toFixed(2) + "L";
  if (a >= 1e3) return NF_M1.format(v);
  return v.toFixed(2);
};

const IND_STORE_KEY = "nova_inds_v1";
function loadInds(): IndInst[] {
  try {
    const raw = localStorage.getItem(IND_STORE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter((x) => x && typeof x.uid === "string" && typeof x.type === "string").slice(0, 20);
  } catch {
    return [];
  }
}
function saveInds(v: IndInst[]) {
  try {
    localStorage.setItem(IND_STORE_KEY, JSON.stringify(v));
  } catch {}
}

type View = { barW: number; off: number }; // barW = px per candle, off = right-edge offset (bars) from last candle
type ChartType = "candle" | "line" | "area" | "ha";
type Series = { tf: string; list: Candle[] };
type RawEntry = { list: Candle[]; oldest: number; exhausted: boolean };

const priceWOf = (W: number) => Math.max(68, Math.min(90, Math.floor(W * 0.11)));
const MIN_BAR = 1.2;
const MAX_BAR = 40;

function clampView(v: View, n: number, chartW: number): View {
  const barW = Math.max(MIN_BAR, Math.min(MAX_BAR, v.barW));
  const vb = chartW / barW;
  const minOff = Math.min(0, vb * 0.3 - (n - 1));
  const maxOff = Math.max(4, vb * 0.4);
  return { barW, off: Math.max(minOff, Math.min(maxOff, v.off)) };
}

function windowOf(v: View, n: number, chartW: number) {
  const rightIdx = n - 1 + v.off;
  const leftIdx = rightIdx - chartW / v.barW;
  const start = Math.max(0, Math.floor(leftIdx));
  const end = Math.min(n - 1, Math.ceil(rightIdx));
  return { start, end, rightIdx, leftIdx };
}

const defaultBarW = (chartW: number) => (chartW > 0 ? Math.max(4, Math.min(12, chartW / 70)) : 7);

const AXIS_H = 22; // neeche time axis strip (canvas ke andar, candle se exact aligned)

/** override = user ne drag karke pane block ki total height set ki ho (px) */
function layoutOf(H: number, nPanes: number, override?: number | null) {
  if (!nPanes) return { mainH: H, paneH: 0 };
  let paneH = Math.max(64, Math.min(140, H * 0.17));
  let total = Math.min(nPanes * paneH, H * 0.55);
  if (override != null && override > 0) {
    total = Math.max(48 * nPanes, Math.min(H * 0.75, override));
  }
  paneH = total / nPanes;
  return { mainH: H - total, paneH };
}

type TimeTick = { i: number; text: string; day: boolean };

/** time axis ke ticks — hamesha asli candle ke upar (index i), isliye label aur candle exact match */
export function timeTicks(cs: Candle[], tf: string, start: number, end: number, barW: number): TimeTick[] {
  const out: TimeTick[] = [];
  if (!cs.length || end < start) return out;
  const minPx = 64;
  const minBars = Math.max(1, Math.ceil(minPx / barW));
  const push = (i: number, text: string, force: boolean) => {
    const last = out[out.length - 1];
    if (last && i - last.i < minBars) {
      if (!force || last.day) return;
      out.pop();
    }
    out.push({ i, text, day: force });
  };
  const tfSec = TF_SEC[tf];
  if (tfSec) {
    const STEPS = [60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 14400, 21600];
    const target = minBars * tfSec;
    const step = STEPS.find((x) => x >= target && x >= tfSec) ?? 21600;
    let prevDay = start > 0 && cs[start - 1] ? fmtDay(cs[start - 1].t) : "";
    for (let i = start; i <= end; i++) {
      const c = cs[i];
      if (!c) continue;
      const d = fmtDay(c.t);
      if (d && d !== prevDay) {
        push(i, d, true); // nayi trading day ki pehli candle
        prevDay = d;
        continue;
      }
      const ts = c.t > 1e12 ? Math.floor(c.t / 1000) : c.t;
      const sod = (((ts + IST_S) % 86400) + 86400) % 86400;
      if (sod % step === 0 || (sod - 33300 + 86400) % step === 0) push(i, fmtHM(c.t), false);
    }
  } else {
    let prevM = -1;
    if (start > 0 && cs[start - 1]) {
      const pd = istDate(cs[start - 1].t);
      if (pd) prevM = pd.getUTCFullYear() * 12 + pd.getUTCMonth();
    }
    for (let i = start; i <= end; i++) {
      const c = cs[i];
      const d = c ? istDate(c.t) : null;
      if (!c || !d) continue;
      const m = d.getUTCFullYear() * 12 + d.getUTCMonth();
      if (m !== prevM) {
        push(i, d.getUTCMonth() === 0 ? String(d.getUTCFullYear()) : MON3[d.getUTCMonth()], true);
        prevM = m;
      } else if (tf === "D" && i % minBars === 0) {
        push(i, fmtDay(c.t), false);
      }
    }
  }
  return out;
}

function toHA(cs: Candle[]): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < cs.length; i++) {
    const c = cs[i];
    const hc = (c.o + c.h + c.l + c.c) / 4;
    const ho = i === 0 ? (c.o + c.c) / 2 : (out[i - 1].o + out[i - 1].c) / 2;
    out.push({ t: c.t, o: ho, h: Math.max(c.h, ho, hc), l: Math.min(c.l, ho, hc), c: hc, v: c.v });
  }
  return out;
}

const RANGES: { k: string; tf: string; days: number; span: number }[] = [
  { k: "1D", tf: "1m", days: 6, span: 0 },
  { k: "5D", tf: "5m", days: 15, span: 5 * 86400 },
  { k: "1M", tf: "30m", days: 60, span: 30 * 86400 },
  { k: "3M", tf: "1h", days: 95, span: 91 * 86400 },
  { k: "6M", tf: "D", days: 200, span: 182 * 86400 },
  { k: "1Y", tf: "D", days: 370, span: 365 * 86400 },
  { k: "5Y", tf: "W", days: 1850, span: 1826 * 86400 },
  { k: "ALL", tf: "M", days: 3650, span: 0 },
];

const CALC_N = 400; // NOVA (structure/OB/FVG) sirf last 400 candles par
const istYmdOf = (ms: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));

function mapRawCandles(raw: any[]): Candle[] {
  return (raw || [])
    .map((c: any, idx: number) => ({
      t: Math.floor(new Date(c[0]).getTime() / 1000) || idx,
      o: Number(c[1]),
      h: Number(c[2]),
      l: Number(c[3]),
      c: Number(c[4]),
      v: Number(c[5] || 0),
    }))
    .filter((c) => c.o > 0 && c.c > 0)
    .sort((a, b) => a.t - b.t);
}

function mergeRaw(a: Candle[], b: Candle[]): Candle[] {
  const m = new Map<number, Candle>();
  for (const c of a) m.set(c.t, c);
  for (const c of b) m.set(c.t, c);
  return Array.from(m.values()).sort((x, y) => x.t - y.t);
}

/** purane aggregated candles ko list ke aage jodo (seam par adhoora bucket merge) */
function prependOlder(list: Candle[], olderRaw: Candle[], tf: string): Candle[] {
  if (!olderRaw.length) return list;
  const first = list.length ? list[0].t : Infinity;
  const older = aggregateByTf(olderRaw, tf).filter((c) => c.t <= first);
  if (!older.length) return list;
  if (list.length && older[older.length - 1].t === first) {
    const o = older.pop() as Candle;
    const f = list[0];
    const merged = { ...f, o: o.o, h: Math.max(f.h, o.h), l: Math.min(f.l, o.l), v: f.v + o.v };
    return [...older, merged, ...list.slice(1)];
  }
  return [...older, ...list];
}

const failMsg = (status: number) =>
  status === 401 || status === 403 ? "Upstox token expire / invalid" : status === 429 ? "Upstox rate limit — thoda ruko" : `History HTTP ${status}`;

const DARK_CSS = `
[data-nova="dark"]{color-scheme:dark;background:#0b1220;color:#e2e8f0}
[data-nova="dark"] .bg-white{background-color:#0b1220}
[data-nova="dark"] .bg-white\/85{background-color:rgba(11,18,32,.85)}
[data-nova="dark"] .bg-slate-50{background-color:#111a2c}
[data-nova="dark"] .bg-slate-100{background-color:#1a2438}
[data-nova="dark"] .bg-slate-200{background-color:#111a2c}
[data-nova="dark"] .hover\:bg-slate-100:hover{background-color:#1a2438}
[data-nova="dark"] .bg-teal-100{background-color:rgba(20,184,166,.2)}
[data-nova="dark"] .bg-rose-100{background-color:rgba(244,63,94,.2)}
[data-nova="dark"] .text-slate-900{color:#f1f5f9}
[data-nova="dark"] .text-slate-800{color:#e2e8f0}
[data-nova="dark"] .text-slate-700,[data-nova="dark"] .text-slate-600{color:#cbd5e1}
[data-nova="dark"] .text-slate-500{color:#94a3b8}
[data-nova="dark"] .text-black{color:#e5e7eb}
[data-nova="dark"] .text-teal-800{color:#5eead4}
[data-nova="dark"] .text-rose-800{color:#fda4af}
[data-nova="dark"] .text-rose-600{color:#fb7185}
[data-nova="dark"] .border-slate-200{border-color:#1f2a40}
[data-nova="dark"] .border-slate-300,[data-nova="dark"] .border-slate-400{border-color:#334155}
[data-nova="dark"] .border-slate-700{border-color:#475569}
[data-nova="dark"] input,[data-nova="dark"] textarea,[data-nova="dark"] select{background-color:#0f172a;color:#e2e8f0;border-color:#334155}
[data-nova="dark"] button{color-scheme:dark}
`;

export function NovaQuantChart({
  symbol = "NIFTY",
  name,
  onClose,
}: {
  symbol?: string;
  name?: string;
  onClose?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [series, setSeries] = useState<Series>({ tf: "5m", list: [] });
  const candles = series.list;
  const seriesRef = useRef<Series>(series);
  seriesRef.current = series;

  const [timeframe, setTimeframe] = useState("5m");
  const [chartType, setChartType] = useState<ChartType>("candle");
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      return localStorage.getItem("nova_theme") === "dark" ? "dark" : "light";
    } catch {
      return "light";
    }
  });
  const toggleTheme = () =>
    setTheme((t) => {
      const n = t === "dark" ? "light" : "dark";
      try {
        localStorage.setItem("nova_theme", n);
      } catch {}
      return n;
    });
  const [showNova, setShowNova] = useState(true);
  const [showPOI, setShowPOI] = useState(true);
  const [showTrail, setShowTrail] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [cross, setCross] = useState<{ x: number; y: number } | null>(null);
  const [yZoom, setYZoom] = useState(1);
  const yShiftRef = useRef(0); // price offset: chart ko upar/niche drag karne ke liye
  const [hasYShift, setHasYShift] = useState(false);
  const rangeRef = useRef({ span: 1, chartH: 1 }); // last draw ki price range (drag px -> price)
  const paneTotalRef = useRef<number | null>(null); // indicator panes ki total height (drag se)
  const [activeRange, setActiveRange] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  /* indicators */
  const [inds, setInds] = useState<IndInst[]>(() => loadInds());
  const [panelOpen, setPanelOpen] = useState(false);
  const [editUid, setEditUid] = useState<string | null>(null);
  const [cName, setCName] = useState("");
  const [cFormula, setCFormula] = useState("");
  const [cPane, setCPane] = useState(false);
  const [cErr, setCErr] = useState("");
  const [cEditUid, setCEditUid] = useState<string | null>(null);
  useEffect(() => saveInds(inds), [inds]);

  /* ── view (zoom / pan) — rAF se batch, isliye smooth ── */
  const [view, setView] = useState<View>({ barW: 7, off: 4 });
  const viewRef = useRef<View>(view);
  const rafRef = useRef(0); // draw rAF
  const syncTimer = useRef(0); // React state sync (footer labels etc) — throttled
  const drawRef = useRef<() => void>(() => {});
  const scheduleDraw = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      drawRef.current();
    });
  }, []);
  const viewInit = useRef(false);

  const chartWOf = useCallback(() => {
    const cv = canvasRef.current;
    const W = cv?.clientWidth || 360;
    return W - priceWOf(W);
  }, []);

  const commitView = useCallback(
    (v: View) => {
      const next = clampView(v, seriesRef.current.list.length, chartWOf());
      viewRef.current = next;
      scheduleDraw(); // canvas turant (React render ke bina)
      if (!syncTimer.current) {
        syncTimer.current = window.setTimeout(() => {
          syncTimer.current = 0;
          setView(viewRef.current); // footer / legend / history-load ke liye, ~6 Hz
        }, 160);
      }
    },
    [chartWOf, scheduleDraw]
  );

  const quote = useMarketStore((s) => {
    const raw = (symbol || "").toUpperCase().trim();
    return s.quotes[raw] || s.quotes[symbol || ""] || null;
  });
  const instrumentKey = useMemo(() => resolveInstrumentKey(symbol || "NIFTY", name), [symbol, name]);

  /* ── data: chunked history, cache, lazy older, abort ── */
  const rawCache = useRef(new Map<string, RawEntry>());
  const intraRef = useRef<Candle[]>([]);
  const rangeReq = useRef<{ k: string; span: number } | null>(null);
  const depthOverride = useRef(0);
  const olderBusy = useRef(false);
  const noMore = useRef(false);

  /** [fromMs, toMs] ko chunks me tod kar parallel fetch */
  const fetchSpan = async (src: string, toMs: number, fromMs: number, signal: AbortSignal) => {
    const chunk = (CHUNK_DAYS[src] || 28) * 864e5;
    const wins: [number, number][] = [];
    for (let to = toMs; to > fromMs; to -= chunk) wins.push([to, Math.max(fromMs, to - chunk)]);
    let status = 0;
    const parts = await Promise.all(
      wins.map(async ([to, from]) => {
        try {
          const r = await fetchHistoryCandles(instrumentKey, src, istYmdOf(to), istYmdOf(from), signal);
          if (!r.ok) {
            if (!status) status = r.status || 500;
            return [] as Candle[];
          }
          return mapRawCandles(r.candles);
        } catch (e: any) {
          if (e?.name === "AbortError") throw e;
          return [] as Candle[];
        }
      })
    );
    let list: Candle[] = [];
    for (const p of parts) list = mergeRaw(list, p);
    return { list, status };
  };

  /** cache me kam se kam needDays ki history rakho. return: error msg + naye (purane) raw candles */
  const ensureDepth = async (src: string, needDays: number, signal: AbortSignal) => {
    const ck = `${instrumentKey}|${src}`;
    const now = Date.now();
    const wantFrom = now - needDays * 864e5;
    let h = rawCache.current.get(ck);
    let fail = "";
    let added: Candle[] = [];
    if (!h) {
      const r = await fetchSpan(src, now, wantFrom, signal);
      if (r.status && !r.list.length) fail = failMsg(r.status);
      if (r.list.length) {
        h = { list: r.list, oldest: wantFrom, exhausted: false };
        rawCache.current.set(ck, h);
        added = r.list;
      }
    } else if (h.oldest > wantFrom && !h.exhausted) {
      const r = await fetchSpan(src, h.oldest, wantFrom, signal);
      if (r.list.length) {
        added = r.list;
        h.list = mergeRaw(r.list, h.list);
      } else {
        h.exhausted = true;
      }
      h.oldest = wantFrom;
    }
    return { fail, added, entry: h };
  };

  useEffect(() => {
    const ac = new AbortController();
    (async () => {
      setLoading(true);
      setError(null);
      noMore.current = false;
      try {
        const src = srcOf(timeframe);
        const need = Math.max(HIST_DAYS[timeframe] || 6, depthOverride.current || 0);
        depthOverride.current = 0;

        const { fail, entry } = await ensureDepth(src, need, ac.signal);

        // aaj ka intraday (har baar fresh)
        let intra: Candle[] = [];
        let failI = "";
        try {
          const iv = srcOf(timeframe) === "day" ? "1minute" : src;
          const r = await fetchIntradayCandles(instrumentKey, iv, ac.signal);
          if (r.ok) intra = mapRawCandles(r.candles);
          else failI = failMsg(r.status || 500);
        } catch (e: any) {
          if (e?.name === "AbortError") return;
        }
        if (ac.signal.aborted) return;
        intraRef.current = intra;

        let list = aggregateByTf(mergeRaw(entry?.list || [], intra), timeframe);
        if (list.length > 20000) list = list.slice(-20000);
        const q = useMarketStore.getState().quotes[(symbol || "").toUpperCase()];
        if (q?.ltp && list.length) {
          const r = applyTick(list, timeframe, q.ltp);
          if (r) list = r.next;
        }

        const ns: Series = { tf: timeframe, list };
        seriesRef.current = ns;
        setSeries(ns);
        if (!list.length) setError(fail || failI || `No candles (key=${instrumentKey})`);
        else if (fail) setError(fail);

        // view: range button se aaye to us range ke hisaab se, nahi to latest par
        const rr = rangeReq.current;
        rangeReq.current = null;
        const chartW = chartWOf();
        if (rr && list.length) {
          let startIdx = 0;
          const lastT = list[list.length - 1].t;
          if (rr.k === "1D") {
            const dk = Math.floor((lastT + IST_S) / 86400);
            startIdx = Math.max(0, list.findIndex((c) => Math.floor((c.t + IST_S) / 86400) === dk));
          } else if (rr.span > 0) {
            const idx = list.findIndex((c) => c.t >= lastT - rr.span);
            startIdx = idx < 0 ? 0 : idx;
          }
          const bars = Math.max(10, list.length - startIdx);
          viewInit.current = true;
          commitView({ barW: chartW / (bars + 6), off: 4 });
        } else if (!viewInit.current && list.length) {
          viewInit.current = true;
          commitView({ barW: defaultBarW(chartW), off: 4 });
        } else {
          commitView({ ...viewRef.current, off: 4 });
        }
        setCross(null);
      } catch (e: any) {
        if (e?.name !== "AbortError") setError(e?.message || "Fetch failed");
      } finally {
        if (!ac.signal.aborted) setLoading(false);
      }
    })();
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instrumentKey, timeframe, symbol, nonce]);

  /* ── peeche scroll karte hi aur purani history lao (infinite history) ── */
  const loadOlder = useCallback(async () => {
    if (olderBusy.current || noMore.current) return;
    const s = seriesRef.current;
    if (!s.list.length) return;
    const src = srcOf(s.tf);
    const h = rawCache.current.get(`${instrumentKey}|${src}`);
    if (!h || h.exhausted) {
      noMore.current = true;
      return;
    }
    olderBusy.current = true;
    setLoadingOlder(true);
    const ac = new AbortController();
    try {
      const depth = Math.ceil((Date.now() - h.oldest) / 864e5);
      const { added, entry } = await ensureDepth(src, depth + (CHUNK_DAYS[src] || 28), ac.signal);
      if (seriesRef.current.tf !== s.tf) return; // beech me timeframe badal gaya
      if (!added.length || entry?.exhausted) noMore.current = true;
      if (added.length) {
        const cur = seriesRef.current;
        const ns: Series = { tf: cur.tf, list: prependOlder(cur.list, added, cur.tf) };
        seriesRef.current = ns;
        setSeries(ns);
      }
    } catch {
      noMore.current = true;
    } finally {
      olderBusy.current = false;
      setLoadingOlder(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instrumentKey]);

  useEffect(() => {
    const n = candles.length;
    if (!n || loading) return;
    const chartW = size.w - priceWOf(size.w);
    if (chartW <= 0) return;
    const { leftIdx } = windowOf(view, n, chartW);
    if (leftIdx < 25) loadOlder();
  }, [view, candles.length, size.w, loading, loadOlder]);

  /* ── live tick: coalesce (≈5/sec), sahi bucket me update ya naya candle ── */
  const tickPrice = useRef(0);
  const tickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushTick = useCallback(() => {
    tickTimer.current = null;
    const price = tickPrice.current;
    const s = seriesRef.current;
    if (!price || !s.list.length) return;
    const r = applyTick(s.list, s.tf, price);
    if (!r) return;
    const ns: Series = { tf: s.tf, list: r.next };
    seriesRef.current = ns;
    setSeries(ns);
    if (r.appended && viewRef.current.off < -0.5) {
      commitView({ ...viewRef.current, off: viewRef.current.off - 1 }); // peeche dekh rahe ho to screen na hile
    }
  }, [commitView]);
  const pushTick = useCallback(
    (price: number) => {
      tickPrice.current = price;
      if (!tickTimer.current) tickTimer.current = setTimeout(flushTick, 200);
    },
    [flushTick]
  );
  useEffect(() => {
    if (quote?.ltp) pushTick(quote.ltp);
  }, [quote?.ltp, pushTick]);
  useEffect(() => {
    const id = setInterval(() => {
      const q = useMarketStore.getState().quotes[(symbol || "").toUpperCase()];
      if (q?.ltp) pushTick(q.ltp);
    }, 5000);
    return () => {
      clearInterval(id);
      if (tickTimer.current) clearTimeout(tickTimer.current);
    };
  }, [symbol, pushTick]);

  const ltp = quote?.ltp || candles[candles.length - 1]?.c || 0;

  /* ── NOVA indicators: last CALC_N candles par, index shift karke ── */
  const ind = useMemo(() => {
    const n = candles.length;
    const off = Math.max(0, n - CALC_N);
    const tail = off ? candles.slice(off) : candles;
    const t0 = computeStepTrail(tail);
    const s0 = detectStructure(tail);
    const o0 = detectOBFVG(tail);
    const z0 = liquidityZones(tail);
    const sg0 = detectTradeSignals(tail, s0, t0);
    const pad = <T,>(v: T) => Array.from({ length: off }, () => v);
    return {
      trail: {
        vals: [...pad(NaN as number), ...t0.vals],
        dir: [...pad("bull" as "bull" | "bear"), ...t0.dir],
      },
      structs: s0.map((s) => ({ ...s, idx: s.idx + off })),
      obfvg: {
        obs: o0.obs.map((z) => ({ ...z, start: z.start + off, end: z.end + off })),
        fvgs: o0.fvgs.map((z) => ({ ...z, start: z.start + off, end: z.end + off })),
      },
      zones: {
        sells: z0.sells.map((z) => ({ ...z, start: z.start + off })),
        buys: z0.buys.map((z) => ({ ...z, start: z.start + off })),
      },
      signals: sg0.map((s) => ({ ...s, idx: s.idx + off })),
    };
  }, [candles]);
  const { trail, structs, obfvg, zones, signals } = ind;
  const pivots = useMemo(() => computeStandardPivots(candles), [candles]);

  /* ── user indicators (add / remove / custom formula) ── */
  const intraday = series.tf !== "D" && series.tf !== "W" && series.tf !== "M";
  const indOuts = useMemo(
    () =>
      inds
        .filter((i) => i.visible)
        .map((inst) => ({ inst, pane: isPaneInd(inst), out: computeInd(inst, candles, intraday) })),
    [inds, candles, intraday]
  );
  const haCandles = useMemo(() => (chartType === "ha" ? toHA(candles) : candles), [candles, chartType]);

  const legIdx = useMemo(() => {
    const n = candles.length;
    if (!n) return -1;
    if (!cross) return n - 1;
    const chartW = size.w - priceWOf(size.w);
    if (cross.x >= chartW) return n - 1;
    const { rightIdx } = windowOf(view, n, chartW);
    return Math.max(0, Math.min(n - 1, Math.round(rightIdx + 0.5 - (chartW - cross.x) / view.barW)));
  }, [cross, view, candles.length, size.w]);


  const hud = useMemo(() => {
    const closes = candles.map((c) => c.c);
    const up = trail.dir[trail.dir.length - 1] === "bull";
    return {
      rsi: rsiWilder(closes),
      up,
      vol: candles.reduce((a, c) => a + (c.v || 0), 0),
    };
  }, [candles, trail]);

  /* ── canvas draw (rAF se, React render ke bina) ── */
  const drawNow = () => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const view = viewRef.current; // hamesha latest, state ka intezaar nahi
    const dk = theme === "dark";
    const TH = {
      bg: dk ? "#0b1220" : "#ffffff",
      grid: dk ? "#1a2438" : "#eef2f7",
      axisTxt: dk ? "#94a3b8" : "#64748b",
      axisLine: dk ? "#2b3750" : "#cbd5e1",
      paneSep: dk ? "#2b3750" : "#d0d7e2",
      subSep: dk ? "#1f2a40" : "#e2e8f0",
      msg: dk ? "#64748b" : "#94a3b8",
      crossLine: dk ? "rgba(148,163,184,0.6)" : "rgba(71,85,105,0.55)",
      tagBg: dk ? "#475569" : "#334155",
      stripBg: dk ? "rgba(11,18,32,0.92)" : "rgba(255,255,255,0.92)",
      stripUp: dk ? "#4ade80" : "#15803d",
      stripDn: dk ? "#f87171" : "#b91c1c",
    };

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    if (W < 10 || H < 10) return;
    const pw = Math.floor(W * dpr);
    const ph = Math.floor(H * dpr);
    if (cv.width !== pw || cv.height !== ph) {
      cv.width = pw;
      cv.height = ph;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.textAlign = "left";

    ctx.fillStyle = TH.bg;
    ctx.fillRect(0, 0, W, H);

    const priceW = priceWOf(W);
    const chartW = W - priceW;
    const panes = indOuts.filter((x) => x.pane);
    const plotH = H - AXIS_H;
    const { mainH, paneH } = layoutOf(plotH, panes.length, paneTotalRef.current);
    const chartH = mainH;

    const n = candles.length;
    const { start, end, rightIdx } = windowOf(view, n, chartW);
    const rc = haCandles;
    const vis = n ? rc.slice(start, end + 1) : [];
    if (!vis.length) {
      ctx.fillStyle = TH.msg;
      ctx.font = "14px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(loading ? "Loading candles…" : error || "No data", W / 2, H / 2);
      return;
    }
    const barW = view.barW;
    const X = (i: number) => chartW - (rightIdx - i + 0.5) * barW;
    const ticks = timeTicks(candles, series.tf, start, end, barW);

    /* shared line helpers */
    const strokeSeries = (v: number[], Yf: (p: number) => number, color: string, w: number, dash?: boolean) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.setLineDash(dash ? [4, 3] : []);
      ctx.beginPath();
      let pen = false;
      for (let i = Math.max(0, start - 1); i <= Math.min(n - 1, end + 1); i++) {
        const val = v[i];
        if (!Number.isFinite(val)) {
          pen = false;
          continue;
        }
        const x = X(i);
        const y = Yf(val);
        if (!pen) {
          ctx.moveTo(x, y);
          pen = true;
        } else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    };
    const fillBetween = (a: number[], b: number[], Yf: (p: number) => number, color: string) => {
      ctx.fillStyle = color;
      let i = Math.max(0, start - 1);
      const last = Math.min(n - 1, end + 1);
      while (i <= last) {
        if (!(Number.isFinite(a[i]) && Number.isFinite(b[i]))) {
          i++;
          continue;
        }
        let j = i;
        while (j + 1 <= last && Number.isFinite(a[j + 1]) && Number.isFinite(b[j + 1])) j++;
        ctx.beginPath();
        for (let k = i; k <= j; k++) (k === i ? ctx.moveTo : ctx.lineTo).call(ctx, X(k), Yf(a[k]));
        for (let k = j; k >= i; k--) ctx.lineTo(X(k), Yf(b[k]));
        ctx.closePath();
        ctx.fill();
        i = j + 1;
      }
    };

    /* ───────── main chart (clip) ───────── */
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, mainH);
    ctx.clip();

    let minP = Math.min(...vis.map((c) => c.l));
    let maxP = Math.max(...vis.map((c) => c.h));
    if (!(maxP > minP)) {
      minP *= 0.99;
      maxP *= 1.01;
    }
    const mid0 = (minP + maxP) / 2;
    const band = Math.max(maxP - minP, mid0 * 0.002) * 1.2;
    for (const pv of pivots) {
      if (Math.abs(pv.price - mid0) <= band * 1.1) {
        minP = Math.min(minP, pv.price);
        maxP = Math.max(maxP, pv.price);
      }
    }
    const pad = Math.max((maxP - minP) * 0.05, mid0 * 0.0003);
    minP -= pad;
    maxP += pad;
    if (yZoom !== 1) {
      const mm = (minP + maxP) / 2;
      const hh = ((maxP - minP) / 2) * yZoom;
      minP = mm - hh;
      maxP = mm + hh;
    }

    rangeRef.current = { span: maxP - minP, chartH };
    if (yShiftRef.current) {
      minP += yShiftRef.current;
      maxP += yShiftRef.current;
    }

    const Y = (p: number) => ((maxP - p) / (maxP - minP)) * chartH;

    const pStep = niceStep(maxP - minP, Math.max(8, Math.floor(chartH / 32)));
    const pFirst = Math.ceil(minP / pStep) * pStep;
    for (let p = pFirst; p <= maxP + pStep * 0.01; p += pStep) {
      const y = Y(p);
      if (y < 2 || y > chartH - 2) continue;
      ctx.strokeStyle = TH.grid;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(chartW, y);
      ctx.stroke();
      ctx.fillStyle = TH.axisTxt;
      ctx.font = "11px ui-monospace, monospace";
      ctx.textAlign = "left";
      ctx.fillText(fmtPrice(p, pStep), chartW + 8, y + 4);
      ctx.strokeStyle = TH.axisLine;
      ctx.beginPath();
      ctx.moveTo(chartW, y);
      ctx.lineTo(chartW + 5, y);
      ctx.stroke();
    }
    ctx.strokeStyle = TH.grid;
    for (const tk of ticks) {
      const gx = Math.round(X(tk.i)) + 0.5;
      if (gx < 0 || gx > chartW) continue;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, chartH);
      ctx.stroke();
    }
    ctx.strokeStyle = TH.paneSep;
    ctx.beginPath();
    ctx.moveTo(chartW + 0.5, 0);
    ctx.lineTo(chartW + 0.5, chartH);
    ctx.stroke();

    if (showNova) {
      for (const pv of pivots) {
        const y = Y(pv.price);
        if (y < 2 || y > chartH - 2) continue;
        ctx.strokeStyle = pv.color + "aa";
        ctx.setLineDash(pv.label === "PP" ? [6, 3] : [3, 4]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(chartW, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = pv.color;
        ctx.font = "bold 9px monospace";
        const tag = `${pv.label} ${fmtPrice(pv.price, pStep)}`;
        ctx.fillRect(4, y - 8, ctx.measureText(tag).width + 8, 15);
        ctx.fillStyle = "#fff";
        ctx.fillText(tag, 8, y + 3);
      }
    }

    if (showNova && showPOI) {
      for (const z of zones.sells) {
        const y1 = Y(z.top);
        const y2 = Y(z.bot);
        const x0 = Math.max(0, X(Math.max(z.start, start)));
        ctx.fillStyle = "rgba(239,68,68,0.1)";
        ctx.fillRect(x0, y1, chartW - x0, Math.max(3, y2 - y1));
        ctx.strokeStyle = "#f87171";
        ctx.strokeRect(x0, y1, chartW - x0, Math.max(3, y2 - y1));
        ctx.fillStyle = "#dc2626";
        ctx.font = "bold 9px sans-serif";
        ctx.fillText("Sell Liquidity", x0 + 6, y1 + 12);
      }
      for (const z of zones.buys) {
        const y1 = Y(z.top);
        const y2 = Y(z.bot);
        const x0 = Math.max(0, X(Math.max(z.start, start)));
        ctx.fillStyle = "rgba(34,197,94,0.1)";
        ctx.fillRect(x0, y1, chartW - x0, Math.max(3, y2 - y1));
        ctx.strokeStyle = "#4ade80";
        ctx.strokeRect(x0, y1, chartW - x0, Math.max(3, y2 - y1));
        ctx.fillStyle = "#16a34a";
        ctx.font = "bold 9px sans-serif";
        ctx.fillText("Buy Liquidity", x0 + 6, y2 - 4);
      }
    }

    if (showNova && showPOI) {
      const drawZ = (z: (typeof obfvg.obs)[0]) => {
        if (z.end < start || z.start > end) return;
        const zs = Math.max(z.start, start);
        const ze = Math.min(z.end, end);
        const x1 = Math.max(0, X(zs) - barW * 0.5);
        let w = Math.max(barW * 3, X(ze) - X(zs) + barW);
        w = Math.min(w, barW * 14, chartW - x1);
        let y1 = Y(z.top);
        let y2 = Y(z.bot);
        if (y2 < -10 || y1 > chartH + 10) return;
        y1 = Math.max(0, Math.min(chartH, y1));
        y2 = Math.max(0, Math.min(chartH, y2));
        const topY = Math.min(y1, y2);
        const h = Math.max(4, Math.abs(y2 - y1));
        ctx.fillStyle =
          z.kind === "OB"
            ? z.bull
              ? "rgba(34,197,94,0.35)"
              : "rgba(239,68,68,0.35)"
            : z.bull
              ? "rgba(14,165,233,0.3)"
              : "rgba(249,115,22,0.3)";
        ctx.strokeStyle =
          z.kind === "OB" ? (z.bull ? "#16a34a" : "#ef4444") : z.bull ? "#0284c7" : "#ea580c";
        ctx.lineWidth = 1.5;
        ctx.fillRect(x1, topY, w, h);
        ctx.strokeRect(x1, topY, w, h);
        ctx.font = "bold 9px sans-serif";
        ctx.fillStyle = ctx.strokeStyle as string;
        ctx.fillText(z.kind, x1 + 3, topY + 11);
      };
      obfvg.obs.forEach(drawZ);
      obfvg.fvgs.forEach(drawZ);
    }

    if (showNova && showTrail && trail.vals.length) {
      ctx.lineWidth = 2;
      ctx.beginPath();
      let started = false;
      for (let i = start; i <= end && i < trail.vals.length; i++) {
        if (!Number.isFinite(trail.vals[i])) continue;
        const x = X(i);
        const y = Y(trail.vals[i]);
        const col = trail.dir[i] === "bull" ? "#16a34a" : "#dc2626";
        if (!started) {
          ctx.strokeStyle = col;
          ctx.moveTo(x - barW / 2, y);
          ctx.lineTo(x + barW / 2, y);
          started = true;
        } else {
          if (trail.dir[i] !== trail.dir[i - 1]) {
            ctx.stroke();
            ctx.beginPath();
            ctx.strokeStyle = col;
            ctx.moveTo(x - barW / 2, Y(trail.vals[i - 1]));
            ctx.lineTo(x - barW / 2, y);
          }
          ctx.lineTo(x - barW / 2, y);
          ctx.lineTo(x + barW / 2, y);
        }
      }
      ctx.stroke();
    }

    /* user indicators (overlay) */
    for (const po of indOuts) {
      if (po.pane) continue;
      const o = po.out;
      if (o.fill) fillBetween(o.fill.a, o.fill.b, Y, o.fill.color);
      for (const l of o.lines) strokeSeries(l.v, Y, l.color, l.w || 1.5, l.dash);
    }

    if (chartType === "line" || chartType === "area") {
      const i0 = Math.max(0, start - 1);
      const i1 = Math.min(n - 1, end + 1);
      ctx.beginPath();
      for (let i = i0; i <= i1; i++) {
        const x = X(i);
        const y = Y(candles[i].c);
        if (i === i0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      if (chartType === "area") {
        ctx.save();
        ctx.lineTo(X(i1), chartH);
        ctx.lineTo(X(i0), chartH);
        ctx.closePath();
        const gr = ctx.createLinearGradient(0, 0, 0, chartH);
        gr.addColorStop(0, "rgba(37,99,235,0.28)");
        gr.addColorStop(1, "rgba(37,99,235,0.02)");
        ctx.fillStyle = gr;
        ctx.fill();
        ctx.restore();
        ctx.beginPath();
        for (let i = i0; i <= i1; i++) {
          const x = X(i);
          const y = Y(candles[i].c);
          if (i === i0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
      }
      ctx.strokeStyle = "#2563eb";
      ctx.lineWidth = 1.8;
      ctx.lineJoin = "round";
      ctx.stroke();
      ctx.lineWidth = 1;
    } else {
      const bodyW = Math.max(1, Math.round(barW * 0.72));
      ctx.lineWidth = 1;
      for (let i = start; i <= end; i++) {
        const k = rc[i];
        if (!k) continue;
        const xc = Math.round(X(i));
        const isUp = k.c >= k.o;
        ctx.strokeStyle = isUp ? "#16a34a" : "#ef4444";
        ctx.fillStyle = isUp ? "#22c55e" : "#f87171";
        ctx.beginPath();
        ctx.moveTo(xc + 0.5, Math.round(Y(k.h)));
        ctx.lineTo(xc + 0.5, Math.round(Y(k.l)));
        ctx.stroke();
        const bodyTop = Math.round(Y(Math.max(k.o, k.c)));
        const bodyBot = Math.round(Y(Math.min(k.o, k.c)));
        ctx.fillRect(xc - Math.floor(bodyW / 2), bodyTop, bodyW, Math.max(1, bodyBot - bodyTop));
      }
    }

    if (showNova) {
      for (const s of structs) {
        if (s.idx < start || s.idx > end) continue;
        const x = X(s.idx);
        const y = Y(s.price);
        ctx.font = "bold 9px sans-serif";
        ctx.fillStyle = s.bull ? "#16a34a" : "#dc2626";
        ctx.textAlign = "center";
        ctx.fillText(s.kind, x, s.bull ? y - 6 : y + 12);
        ctx.textAlign = "left";
      }
    }

    if (showNova) {
      for (const sig of signals) {
        if (sig.idx < start || sig.idx > end) continue;
        const x = X(sig.idx);
        const y = Y(sig.price);
        const isBuy = sig.side === "BUY";
        ctx.fillStyle = "#eab308";
        ctx.beginPath();
        if (isBuy) {
          const ay = Math.min(chartH - 8, y + 4);
          ctx.moveTo(x, ay);
          ctx.lineTo(x - 6, ay + 11);
          ctx.lineTo(x + 6, ay + 11);
        } else {
          const ay = Math.max(8, y - 4);
          ctx.moveTo(x, ay);
          ctx.lineTo(x - 6, ay - 11);
          ctx.lineTo(x + 6, ay - 11);
        }
        ctx.closePath();
        ctx.fill();
        const label = isBuy ? "Buy ▲" : "Sell ▼";
        ctx.font = "bold 10px sans-serif";
        const tw = ctx.measureText(label).width + 8;
        const ly = isBuy ? Math.min(chartH - 24, y + 18) : Math.max(4, y - 28);
        ctx.fillStyle = isBuy ? "#16a34a" : "#dc2626";
        ctx.fillRect(x - tw / 2, ly, tw, 15);
        ctx.fillStyle = "#fff";
        ctx.textAlign = "center";
        ctx.fillText(label, x, ly + 11);
        ctx.textAlign = "left";
      }
    }

    if (ltp > 0) {
      const y = Y(ltp);
      if (y > 4 && y < chartH - 4) {
        const up = trail.dir[trail.dir.length - 1] === "bull";
        ctx.strokeStyle = up ? "rgba(15,118,110,0.45)" : "rgba(185,28,28,0.45)";
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(chartW, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = up ? "#0f766e" : "#dc2626";
        ctx.fillRect(chartW + 1, y - 11, priceW - 2, 22);
        ctx.fillStyle = "#fff";
        ctx.font = "bold 11px monospace";
        ctx.textAlign = "right";
        ctx.fillText(fmtPrice(ltp, pStep), chartW + priceW - 8, y + 4);
        ctx.textAlign = "left";

        /* candle close countdown (price tag ke neeche) */
        const tfSecC = TF_SEC[series.tf];
        if (tfSecC && n) {
          const nowS = Date.now() / 1000;
          const bs = bucketStart(nowS, series.tf);
          const sessionClose = bucketStart(nowS, "D") + 15 * 3600 + 30 * 60;
          const lastT = candles[n - 1].t > 1e12 ? candles[n - 1].t / 1000 : candles[n - 1].t;
          const rem = Math.floor(Math.min(bs + tfSecC, sessionClose) - nowS);
          if (rem > 0 && nowS < sessionClose && bucketStart(lastT, series.tf) === bs) {
            const hh = Math.floor(rem / 3600);
            const mm = Math.floor((rem % 3600) / 60);
            const ss = rem % 60;
            const txt = hh > 0 ? `${hh}:${p2(mm)}:${p2(ss)}` : `${p2(mm)}:${p2(ss)}`;
            const by = y + 13 + 16 <= chartH ? y + 13 : y - 29;
            ctx.fillStyle = "#334155";
            ctx.fillRect(chartW + 1, by, priceW - 2, 16);
            ctx.fillStyle = "#fff";
            ctx.font = "bold 10px monospace";
            ctx.textAlign = "center";
            ctx.fillText(txt, chartW + priceW / 2, by + 12);
            ctx.textAlign = "left";
          }
        }
      }
    }

    ctx.restore();

    /* ───────── indicator panes ───────── */
    panes.forEach((po, idx) => {
      const y0 = mainH + idx * paneH;
      const out = po.out;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, y0, W, paneH);
      ctx.clip();
      ctx.fillStyle = TH.bg;
      ctx.fillRect(0, y0, W, paneH);
      ctx.strokeStyle = TH.axisLine;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, y0 + 0.5);
      ctx.lineTo(W, y0 + 0.5);
      ctx.stroke();
      ctx.strokeStyle = TH.paneSep;
      ctx.beginPath();
      ctx.moveTo(chartW + 0.5, y0);
      ctx.lineTo(chartW + 0.5, y0 + paneH);
      ctx.stroke();
      ctx.strokeStyle = TH.grid;
      for (const tk of ticks) {
        const gx = Math.round(X(tk.i)) + 0.5;
        if (gx < 0 || gx > chartW) continue;
        ctx.beginPath();
        ctx.moveTo(gx, y0);
        ctx.lineTo(gx, y0 + paneH);
        ctx.stroke();
      }

      let lo = Infinity;
      let hi = -Infinity;
      const consider = (v: number) => {
        if (Number.isFinite(v)) {
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      };
      for (let i = start; i <= end; i++) {
        for (const l of out.lines) consider(l.v[i]);
        if (out.hist) consider(out.hist.v[i]);
      }
      if (out.hist) {
        lo = Math.min(lo, 0);
        hi = Math.max(hi, 0);
      }
      if (out.range) {
        lo = out.range[0];
        hi = out.range[1];
      } else if (hi > lo) {
        const pd = (hi - lo) * 0.08;
        lo -= out.hist && out.hist.mode === "candle" ? 0 : pd;
        hi += pd;
      }
      if (!(hi > lo)) {
        lo = Number.isFinite(lo) ? lo - 1 : 0;
        hi = Number.isFinite(hi) ? hi + 1 : 1;
      }
      const top = y0 + 8;
      const bot = y0 + paneH - 5;
      const Yp = (v: number) => bot - ((v - lo) / (hi - lo)) * (bot - top);

      for (const lv of out.levels || []) {
        const y = Yp(lv);
        if (y < top - 2 || y > bot + 2) continue;
        ctx.strokeStyle = TH.subSep;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(chartW, y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (out.hist) {
        const h = out.hist;
        const base = Yp(0);
        const bw = Math.max(1, Math.round(barW * 0.7));
        for (let i = start; i <= end; i++) {
          const v = h.v[i];
          if (!Number.isFinite(v)) continue;
          const up = h.mode === "candle" ? candles[i].c >= candles[i].o : v >= 0;
          ctx.fillStyle = up ? h.up : h.down;
          const y = Yp(v);
          ctx.fillRect(Math.round(X(i)) - Math.floor(bw / 2), Math.min(y, base), bw, Math.max(1, Math.abs(base - y)));
        }
      }
      for (const l of out.lines) strokeSeries(l.v, Yp, l.color, l.w || 1.4, l.dash);

      ctx.fillStyle = TH.axisTxt;
      ctx.font = "10px ui-monospace, monospace";
      ctx.textAlign = "left";
      for (const v of [hi, (hi + lo) / 2, lo]) {
        const y = Yp(v);
        ctx.fillText(fmtNum(v), chartW + 6, Math.max(y0 + 11, Math.min(y0 + paneH - 3, y + 3)));
      }
      const lastLine = out.lines.find((l) => Number.isFinite(l.v[n - 1]));
      if (lastLine) {
        const y = Yp(lastLine.v[n - 1]);
        if (y > y0 && y < y0 + paneH) {
          ctx.fillStyle = lastLine.color;
          ctx.fillRect(chartW + 1, y - 8, priceW - 2, 16);
          ctx.fillStyle = "#fff";
          ctx.font = "bold 10px monospace";
          ctx.textAlign = "right";
          ctx.fillText(fmtNum(lastLine.v[n - 1]), chartW + priceW - 6, y + 3);
          ctx.textAlign = "left";
        }
      }
      ctx.restore();
    });

    /* pane resize grip (separator ke beech me) */
    if (panes.length) {
      ctx.fillStyle = TH.axisTxt;
      ctx.globalAlpha = 0.55;
      ctx.fillRect(Math.round(chartW / 2) - 18, Math.round(mainH) - 2, 36, 4);
      ctx.globalAlpha = 1;
    }

    /* time axis strip: label candle ke exact x par */
    {
      const ay = H - AXIS_H;
      ctx.fillStyle = TH.bg;
      ctx.fillRect(0, ay, W, AXIS_H);
      ctx.strokeStyle = TH.axisLine;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, ay + 0.5);
      ctx.lineTo(W, ay + 0.5);
      ctx.stroke();
      ctx.fillStyle = TH.axisTxt;
      ctx.textAlign = "center";
      for (const tk of ticks) {
        const tx = Math.round(X(tk.i)) + 0.5;
        if (tx < 16 || tx > chartW - 16) continue;
        ctx.strokeStyle = TH.axisLine;
        ctx.beginPath();
        ctx.moveTo(tx, ay);
        ctx.lineTo(tx, ay + 4);
        ctx.stroke();
        ctx.font = tk.day ? "bold 11px ui-monospace, monospace" : "11px ui-monospace, monospace";
        ctx.fillText(tk.text, tx, ay + 16);
      }
      ctx.font = "bold 10px ui-monospace, monospace";
      ctx.fillText("IST", chartW + priceW / 2, ay + 15);
      ctx.textAlign = "left";
    }

    /* crosshair + OHLC readout */
    if (cross) {
      const fi = Math.round(rightIdx + 0.5 - (chartW - cross.x) / barW);
      const idx = Math.max(0, Math.min(n - 1, fi));
      const k = candles[idx];
      if (k && cross.x < chartW) {
        const cx = Math.round(X(idx)) + 0.5;
        const cy = Math.max(0, Math.min(H, cross.y));
        ctx.strokeStyle = TH.crossLine;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, 0);
        ctx.lineTo(cx, H);
        ctx.moveTo(0, cy);
        ctx.lineTo(chartW, cy);
        ctx.stroke();
        ctx.setLineDash([]);
        if (cy <= chartH) {
          const pr = maxP - (cy / chartH) * (maxP - minP);
          ctx.fillStyle = TH.tagBg;
          ctx.fillRect(chartW + 1, cy - 11, priceW - 2, 22);
          ctx.fillStyle = "#fff";
          ctx.font = "bold 11px monospace";
          ctx.textAlign = "right";
          ctx.fillText(fmtPrice(pr, pStep), chartW + priceW - 8, cy + 4);
        }
        const tl = series.tf === "D" || series.tf === "W" || series.tf === "M" ? fmtDay(k.t) : `${fmtDay(k.t)} ${fmtHM(k.t)}`;
        ctx.font = "bold 10px monospace";
        const tw = ctx.measureText(tl).width + 10;
        const tx = Math.max(2, Math.min(chartW - tw - 2, cx - tw / 2));
        ctx.fillStyle = TH.tagBg;
        ctx.fillRect(tx, H - 20, tw, 17);
        ctx.fillStyle = "#fff";
        ctx.textAlign = "left";
        ctx.fillText(tl, tx + 5, H - 8);
      }
    }
    // OHLC strip (crosshair par ya last candle ka)
    {
      const k = candles[legIdx >= 0 ? legIdx : n - 1];
      if (k) {
        const up = k.c >= k.o;
        const chg = k.o ? ((k.c - k.o) / k.o) * 100 : 0;
        const txt = `O ${fmtPrice(k.o, pStep)}  H ${fmtPrice(k.h, pStep)}  L ${fmtPrice(k.l, pStep)}  C ${fmtPrice(k.c, pStep)}  ${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%`;
        ctx.font = "bold 10px monospace";
        ctx.textAlign = "left";
        const bw = ctx.measureText(txt).width + 12;
        ctx.fillStyle = TH.stripBg;
        ctx.fillRect(4, 4, Math.min(bw, chartW - 8), 18);
        ctx.fillStyle = up ? TH.stripUp : TH.stripDn;
        ctx.fillText(txt, 10, 16);
      }
    }
  };
  drawRef.current = drawNow;
  useEffect(() => {
    scheduleDraw(); // data / indicator / size badla to ek draw
  });
  useEffect(() => {
    if (!TF_SEC[series.tf]) return; // countdown sirf intraday me
    const id = window.setInterval(() => scheduleDraw(), 1000);
    return () => window.clearInterval(id);
  }, [series.tf, scheduleDraw]);

  /* ── resize ── */
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const upd = () => setSize({ w: cv.clientWidth, h: cv.clientHeight });
    upd();
    const ro = new ResizeObserver(upd);
    ro.observe(cv.parentElement || cv);
    return () => ro.disconnect();
  }, []);

  /* ── wheel: zoom (cursor par anchor) / horizontal pan ── */
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const n = seriesRef.current.list.length;
      if (!n) return;
      const v = viewRef.current;
      const chartW = chartWOf();
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.ctrlKey) {
        commitView({ ...v, off: v.off + e.deltaX / v.barW });
        return;
      }
      const rect = cv.getBoundingClientRect();
      const mx = Math.min(chartW, Math.max(0, e.clientX - rect.left));
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
      const barW = Math.max(MIN_BAR, Math.min(MAX_BAR, v.barW * factor));
      const rightIdx = n - 1 + v.off;
      const anchor = rightIdx + 0.5 - (chartW - mx) / v.barW;
      const newRight = anchor - 0.5 + (chartW - mx) / barW;
      commitView({ barW, off: newRight - (n - 1) });
    };
    cv.addEventListener("wheel", onWheel, { passive: false });
    return () => cv.removeEventListener("wheel", onWheel);
  }, [commitView, chartWOf]);

  /* ── touch / mouse: pan (inertia), pinch zoom, price-axis zoom, crosshair ── */
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const g = useRef({
    mode: "none" as "none" | "pan" | "pinch" | "yzoom" | "resize",
    startShift: 0,
    startInMain: true,
    startPane: 0,
    startX: 0,
    startY: 0,
    startOff: 0,
    startBarW: 7,
    startZoom: 1,
    d0: 1,
    anchor: 0,
    moved: false,
    lastX: 0,
    lastT: 0,
    vel: 0,
  });
  const inertia = useRef(0);
  const stopInertia = () => {
    if (inertia.current) cancelAnimationFrame(inertia.current);
    inertia.current = 0;
  };
  useEffect(
    () => () => {
      stopInertia();
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (syncTimer.current) clearTimeout(syncTimer.current);
    },
    []
  );

  const runInertia = (v0: number) => {
    let v = v0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(32, now - last);
      last = now;
      const cur = viewRef.current;
      const want = cur.off + v * dt;
      commitView({ ...cur, off: want });
      v *= Math.pow(0.94, dt / 16);
      if (Math.abs(v) > 0.0012 && Math.abs(viewRef.current.off - want) < 0.001) {
        inertia.current = requestAnimationFrame(step);
      } else {
        inertia.current = 0;
      }
    };
    inertia.current = requestAnimationFrame(step);
  };

  /** canvas ki current geometry (pane handle hit-test ke liye) */
  const geomOf = () => {
    const H = (canvasRef.current?.clientHeight || 0) - AXIS_H;
    const nP = indOuts.filter((x) => x.pane).length;
    return { H, nP, ...layoutOf(H, nP, paneTotalRef.current) };
  };

  const localPt = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!seriesRef.current.list.length) return;
    stopInertia();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    const p = localPt(e);
    ptrs.current.set(e.pointerId, p);
    const v = viewRef.current;
    const st = g.current;
    const chartW = chartWOf();
    if (ptrs.current.size === 1) {
      const gm = geomOf();
      st.startX = e.clientX;
      st.startY = p.y;
      if (gm.nP > 0 && Math.abs(p.y - gm.mainH) <= 14) {
        // indicator section ka upar wala border pakda: height badlo
        st.mode = "resize";
        st.startPane = gm.H - gm.mainH;
        st.moved = true;
        setCross(null);
        return;
      }
      st.startShift = yShiftRef.current;
      st.startInMain = p.y < gm.mainH;
      st.startOff = v.off;
      st.moved = false;
      st.lastX = e.clientX;
      st.lastT = performance.now();
      st.vel = 0;
      if (p.x > chartW) {
        st.mode = "yzoom";
        st.startZoom = yZoom;
        setCross(null);
      } else st.mode = "pan";
    } else if (ptrs.current.size === 2) {
      const [a, b] = Array.from(ptrs.current.values());
      const n = seriesRef.current.list.length;
      const mx = Math.min(chartW, (a.x + b.x) / 2);
      st.mode = "pinch";
      st.d0 = Math.max(10, Math.hypot(a.x - b.x, a.y - b.y));
      st.startBarW = v.barW;
      st.anchor = n - 1 + v.off + 0.5 - (chartW - mx) / v.barW;
      st.moved = true;
      setCross(null);
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = localPt(e);
    const st = g.current;
    if (!ptrs.current.has(e.pointerId)) {
      if (e.pointerType === "mouse" && ptrs.current.size === 0) {
        setCross(p); // hover crosshair
        const gm = geomOf();
        (e.currentTarget as HTMLCanvasElement).style.cursor = gm.nP > 0 && Math.abs(p.y - gm.mainH) <= 14 ? "row-resize" : "";
      }
      return;
    }
    ptrs.current.set(e.pointerId, p);
    const n = seriesRef.current.list.length;
    if (!n) return;
    const v = viewRef.current;
    if (st.mode === "resize") {
      const gm = geomOf();
      paneTotalRef.current = Math.max(48 * gm.nP, Math.min(gm.H * 0.75, st.startPane - (p.y - st.startY)));
      scheduleDraw();
    } else if (st.mode === "yzoom") {
      setYZoom(Math.max(0.15, Math.min(8, st.startZoom * Math.exp((p.y - st.startY) / 160))));
    } else if (st.mode === "pinch" && ptrs.current.size >= 2) {
      const [a, b] = Array.from(ptrs.current.values());
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const chartW = chartWOf();
      const mx = Math.min(chartW, (a.x + b.x) / 2);
      const barW = Math.max(MIN_BAR, Math.min(MAX_BAR, (st.startBarW * d) / st.d0));
      const newRight = st.anchor - 0.5 + (chartW - mx) / barW;
      commitView({ barW, off: newRight - (n - 1) });
    } else if (st.mode === "pan") {
      const dx = e.clientX - st.startX;
      const dy = p.y - st.startY;
      if (!st.moved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
        st.moved = true;
        setCross(null);
      }
      if (st.moved) {
        commitView({ ...v, off: st.startOff - dx / v.barW });
        if (st.startInMain) {
          // broker jaisa: khali jagah pakad ke chart upar/niche
          const rg = rangeRef.current;
          yShiftRef.current = st.startShift + (dy / Math.max(1, rg.chartH)) * rg.span;
          setHasYShift(true);
          scheduleDraw();
        }
        const now = performance.now();
        const dt = now - st.lastT;
        if (dt > 0) {
          const inst = -(e.clientX - st.lastX) / v.barW / dt;
          st.vel = st.vel * 0.7 + inst * 0.3;
        }
        st.lastX = e.clientX;
        st.lastT = now;
      }
    }
  };

  const endPointer = (e: React.PointerEvent<HTMLCanvasElement>, cancelled = false) => {
    const p = ptrs.current.get(e.pointerId);
    ptrs.current.delete(e.pointerId);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    const st = g.current;
    if (ptrs.current.size === 0) {
      if (st.mode === "pan" && !cancelled) {
        if (st.moved) {
          if (performance.now() - st.lastT < 90 && Math.abs(st.vel) > 0.003) runInertia(st.vel);
        } else if (e.pointerType !== "mouse" && p) {
          setCross(p); // tap = crosshair
        }
      }
      st.mode = "none";
    } else if (ptrs.current.size === 1) {
      st.mode = "none"; // pinch khatam, jump nahi
    }
  };

  const resetY = () => {
    yShiftRef.current = 0;
    setHasYShift(false);
    setYZoom(1);
    scheduleDraw();
  };

  const resetView = () => {
    yShiftRef.current = 0;
    setHasYShift(false);
    commitView({ barW: defaultBarW(chartWOf()), off: 4 });
    setCross(null);
  };

  const pickRange = (r: (typeof RANGES)[number]) => {
    setActiveRange(r.k);
    rangeReq.current = { k: r.k, span: r.span };
    depthOverride.current = r.days;
    resetY();
    if (r.tf === timeframe) setNonce((x) => x + 1);
    else setTimeframe(r.tf);
  };
  const pickTf = (tf: string) => {
    setActiveRange(null);
    resetY();
    setTimeframe(tf);
  };

  /* ── indicator actions ── */
  const addBuiltin = (t: IndType) => {
    const params: Record<string, number> = {};
    t.params.forEach((p) => (params[p.key] = p.def));
    const color = PALETTE[inds.length % PALETTE.length];
    setInds((p) => [...p, { uid: newUid(), type: t.id, params, color, visible: true }]);
  };
  const patchInd = (uid: string, patch: Partial<IndInst>) =>
    setInds((p) => p.map((x) => (x.uid === uid ? { ...x, ...patch } : x)));
  const removeInd = (uid: string) => {
    setInds((p) => p.filter((x) => x.uid !== uid));
    if (editUid === uid) setEditUid(null);
    if (cEditUid === uid) {
      setCEditUid(null);
      setCName("");
      setCFormula("");
    }
  };
  const saveCustom = () => {
    const f = cFormula.trim();
    if (!f) {
      setCErr("Formula likho");
      return;
    }
    const probe: Candle[] = candles.length
      ? candles.slice(-300)
      : Array.from({ length: 60 }, (_, i) => ({ t: i, o: 100 + i, h: 102 + i, l: 99 + i, c: 101 + i, v: 1000 }));
    const r = runFormula(f, probe);
    if (r.error) {
      setCErr(r.error);
      return;
    }
    setCErr("");
    if (cEditUid) {
      patchInd(cEditUid, { formula: f, title: cName.trim() || "Custom", pane: cPane });
    } else {
      setInds((p) => [
        ...p,
        {
          uid: newUid(),
          type: "CUSTOM",
          params: {},
          color: PALETTE[p.length % PALETTE.length],
          visible: true,
          title: cName.trim() || "Custom",
          formula: f,
          pane: cPane,
        },
      ]);
    }
    setCEditUid(null);
    setCName("");
    setCFormula("");
    setCPane(false);
  };

  const legendValue = (o: IndOut | undefined) => {
    if (!o || legIdx < 0) return [] as { text: string; color: string }[];
    const vals = o.lines.slice(0, 3).map((l) => ({ text: fmtNum(l.v[legIdx]), color: l.color }));
    if (o.hist && vals.length < 3 && Number.isFinite(o.hist.v[legIdx])) vals.push({ text: fmtNum(o.hist.v[legIdx]), color: "#64748b" });
    return vals;
  };

  const sinceLatest = view.off < -3;

  return (
    <div
      data-nova={theme}
      className="flex h-[100dvh] w-full flex-col overflow-hidden bg-white text-slate-800"
    >
      <style>{DARK_CSS}</style>
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-amber-500">⚡</span>
          <span className="text-sm font-bold text-slate-900">NovaQuant V6.9</span>
          <span
            className={`rounded px-1.5 py-0.5 font-mono text-xs font-semibold ${
              (quote?.changePct || 0) >= 0 ? "bg-teal-100 text-teal-800" : "bg-rose-100 text-rose-800"
            }`}
          >
            {name || symbol}: ₹{ltp ? ltp.toFixed(2) : "—"}
          </span>
          {loading && <span className="text-[10px] text-slate-400">Loading…</span>}
          {loadingOlder && <span className="text-[10px] text-slate-400">purani history…</span>}
          {error && <span className="text-[10px] text-rose-500">{error}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {TF_LIST.map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => pickTf(tf)}
              className={`rounded px-2 py-0.5 text-xs font-semibold ${
                timeframe === tf ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600"
              }`}
            >
              {tf}
            </button>
          ))}
          <select
            value={chartType}
            onChange={(e) => setChartType(e.target.value as ChartType)}
            className="rounded bg-slate-100 px-1 py-0.5 text-xs font-semibold text-slate-700"
            aria-label="Chart type"
          >
            <option value="candle">Candles</option>
            <option value="ha">Heikin Ashi</option>
            <option value="line">Line</option>
            <option value="area">Area</option>
          </select>
          <button
            type="button"
            onClick={() => setPanelOpen(true)}
            className="rounded bg-sky-600 px-2 py-0.5 text-xs font-bold text-white"
          >
            ƒx Indicators{inds.length ? ` (${inds.length})` : ""}
          </button>
          <button
            type="button"
            onClick={() => setShowNova((v) => !v)}
            className={`rounded px-2 py-0.5 text-xs font-bold ${showNova ? "bg-amber-500 text-white" : "bg-slate-100"}`}
          >
            NOVA
          </button>
          <button
            type="button"
            onClick={() => setShowPOI((v) => !v)}
            className={`rounded px-2 py-0.5 text-xs font-semibold ${showPOI ? "bg-indigo-600 text-white" : "bg-slate-100"}`}
          >
            POI
          </button>
          <button
            type="button"
            onClick={() => setShowTrail((v) => !v)}
            className={`rounded px-2 py-0.5 text-xs font-semibold ${showTrail ? "bg-red-600 text-white" : "bg-slate-100"}`}
          >
            TRAIL
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            title={theme === "dark" ? "Light theme" : "Dark theme"}
            aria-label={theme === "dark" ? "Light theme" : "Dark theme"}
            className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold"
          >
            {theme === "dark" ? "☀ Light" : "☾ Dark"}
          </button>
          {onClose && (
            <button type="button" onClick={onClose} className="ml-1 rounded p-1 text-slate-400 hover:bg-slate-100">
              ✕
            </button>
          )}
        </div>
      </header>

      <div className="relative min-h-0 flex-1 overflow-hidden bg-white">
        <canvas
          ref={canvasRef}
          className="block h-full w-full cursor-crosshair touch-none"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(e) => endPointer(e)}
          onPointerCancel={(e) => endPointer(e, true)}
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse" && ptrs.current.size === 0) setCross(null);
          }}
          onDoubleClick={(e) => {
            const r = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
            if (e.clientX - r.left > chartWOf()) resetY();
            else resetView();
          }}
        />

        {/* indicator legend (eye / settings / remove) */}
        {inds.length > 0 && (
          <div className="pointer-events-none absolute left-1 top-7 z-10 flex max-w-[78%] flex-col gap-0.5">
            {inds.map((i) => {
              const o = indOuts.find((x) => x.inst.uid === i.uid)?.out;
              const vals = i.visible ? legendValue(o) : [];
              return (
                <div
                  key={i.uid}
                  className="pointer-events-auto flex w-fit items-center gap-1 rounded bg-white/85 px-1 py-px text-[10px] font-semibold text-slate-700"
                >
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: i.color, opacity: i.visible ? 1 : 0.3 }} />
                  <span className={`truncate ${i.visible ? "" : "text-slate-400 line-through"}`}>{indTitle(i)}</span>
                  {vals.map((v, k) => (
                    <span key={k} className="font-mono" style={{ color: v.color }}>
                      {v.text}
                    </span>
                  ))}
                  {o?.error && <span className="text-rose-500">⚠ {o.error}</span>}
                  <button type="button" title="Hide / Show" className="px-0.5 text-slate-500" onClick={() => patchInd(i.uid, { visible: !i.visible })}>
                    {i.visible ? "👁" : "◌"}
                  </button>
                  <button
                    type="button"
                    title="Settings"
                    className="px-0.5 text-slate-500"
                    onClick={() => {
                      setPanelOpen(true);
                      setEditUid(i.uid);
                    }}
                  >
                    ⚙
                  </button>
                  <button type="button" title="Remove" className="px-0.5 text-rose-500" onClick={() => removeInd(i.uid)}>
                    ✕
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {loading && candles.length > 0 && (
          <div className="pointer-events-none absolute left-1/2 top-2 z-10 -translate-x-1/2 rounded-full bg-slate-900/80 px-3 py-1 text-[10px] font-semibold text-white">
            Loading {timeframe}…
          </div>
        )}
        {showNova && (
          <div className="pointer-events-none absolute bottom-7 left-1/2 z-10 flex -translate-x-1/2 gap-2 rounded bg-[#0d1424]/90 px-2 py-1 text-[10px] text-white">
            <span>RSI {hud.rsi}</span>
            <span className={hud.up ? "text-emerald-400" : "text-rose-400"}>{hud.up ? "BULL" : "BEAR"}</span>
            <span className="text-amber-400">VOL {hud.vol.toLocaleString()}</span>
          </div>
        )}
        <div className="absolute bottom-7 right-24 z-10 flex flex-col items-end gap-1">
          {(yZoom !== 1 || hasYShift) && (
            <button
              type="button"
              onClick={resetY}
              className="rounded bg-slate-800/90 px-2 py-0.5 text-[10px] font-bold text-white"
            >
              AUTO
            </button>
          )}
          {sinceLatest && (
            <button
              type="button"
              onClick={resetView}
              className="rounded-full bg-slate-800/90 px-2.5 py-1 text-[11px] font-bold text-white shadow"
              title="Latest candle par jao"
            >
              »
            </button>
          )}
        </div>
      </div>

      {/* range bar (1D 5D 1M ...) */}
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-t border-slate-200 bg-white px-2 py-1">
        {RANGES.map((r) => (
          <button
            key={r.k}
            type="button"
            onClick={() => pickRange(r)}
            className={`shrink-0 rounded px-2.5 py-0.5 text-[11px] font-bold ${
              activeRange === r.k ? "bg-sky-600 text-white" : "bg-slate-100 text-slate-600"
            }`}
          >
            {r.k}
          </button>
        ))}
        <span className="ml-auto shrink-0 pl-2 text-[10px] text-slate-400">{candles.length} bars</span>
      </div>

      {/* ───────── Indicators panel ───────── */}
      {panelOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={() => setPanelOpen(false)}>
          <div
            className="max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-4 shadow-2xl sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">ƒx Indicators</h2>
              <button type="button" onClick={() => setPanelOpen(false)} className="rounded p-1 text-slate-500 hover:bg-slate-100">
                ✕
              </button>
            </div>

            {inds.length > 0 && (
              <div className="mb-4">
                <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">Active</div>
                <ul className="space-y-1.5">
                  {inds.map((i) => {
                    const t = typeOf(i.type);
                    const open = editUid === i.uid;
                    return (
                      <li key={i.uid} className="rounded-lg border border-slate-200 p-2">
                        <div className="flex items-center gap-2">
                          <input
                            type="color"
                            value={i.color}
                            onChange={(e) => patchInd(i.uid, { color: e.target.value })}
                            className="h-6 w-6 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                            aria-label="Color"
                          />
                          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-800">{indTitle(i)}</span>
                          <span className="text-[10px] text-slate-400">{isPaneInd(i) ? "pane" : "overlay"}</span>
                          <button type="button" className="px-1 text-sm" onClick={() => patchInd(i.uid, { visible: !i.visible })}>
                            {i.visible ? "👁" : "◌"}
                          </button>
                          <button
                            type="button"
                            className="px-1 text-sm"
                            onClick={() => {
                              if (i.type === "CUSTOM") {
                                setCEditUid(i.uid);
                                setCName(i.title || "");
                                setCFormula(i.formula || "");
                                setCPane(!!i.pane);
                                setCErr("");
                              } else setEditUid(open ? null : i.uid);
                            }}
                          >
                            ⚙
                          </button>
                          <button type="button" className="px-1 text-sm text-rose-600" onClick={() => removeInd(i.uid)}>
                            🗑
                          </button>
                        </div>
                        {open && t && (
                          <div className="mt-2 grid grid-cols-3 gap-2">
                            {t.params.length === 0 && <span className="col-span-3 text-xs text-slate-400">Koi setting nahi</span>}
                            {t.params.map((p) => (
                              <label key={p.key} className="text-[11px] font-semibold text-slate-500">
                                {p.label}
                                <input
                                  type="number"
                                  value={i.params[p.key] ?? p.def}
                                  min={p.min}
                                  max={p.max}
                                  step="any"
                                  onChange={(e) => {
                                    const v = parseFloat(e.target.value);
                                    if (!Number.isFinite(v)) return;
                                    const lo = p.min ?? -Infinity;
                                    const hi = p.max ?? Infinity;
                                    patchInd(i.uid, { params: { ...i.params, [p.key]: Math.max(lo, Math.min(hi, v)) } });
                                  }}
                                  className="mt-0.5 w-full rounded border border-slate-300 px-1.5 py-1 text-sm text-slate-900"
                                />
                              </label>
                            ))}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            <div className="mb-4">
              <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">Add indicator</div>
              <div className="flex flex-wrap gap-1.5">
                {IND_TYPES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => addBuiltin(t)}
                    className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    + {t.name}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                {cEditUid ? "Custom indicator edit" : "Custom indicator (formula)"}
              </div>
              <input
                value={cName}
                onChange={(e) => setCName(e.target.value)}
                placeholder="Naam (jaise: EMA Cross)"
                className="mb-1.5 w-full rounded border border-slate-300 px-2 py-1.5 text-sm text-slate-900"
              />
              <textarea
                value={cFormula}
                onChange={(e) => setCFormula(e.target.value)}
                rows={4}
                spellCheck={false}
                placeholder={"fast = ema(close, 9)\nslow = ema(close, 21)\nfast - slow"}
                className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs text-slate-900"
              />
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                  <input type="checkbox" checked={cPane} onChange={(e) => setCPane(e.target.checked)} />
                  Alag pane me dikhao
                </label>
                <button type="button" onClick={saveCustom} className="ml-auto rounded bg-sky-600 px-3 py-1.5 text-xs font-bold text-white">
                  {cEditUid ? "Update" : "Add"}
                </button>
                {cEditUid && (
                  <button
                    type="button"
                    onClick={() => {
                      setCEditUid(null);
                      setCName("");
                      setCFormula("");
                      setCErr("");
                    }}
                    className="rounded bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-600"
                  >
                    Cancel
                  </button>
                )}
              </div>
              {cErr && <div className="mt-1.5 text-xs font-semibold text-rose-600">{cErr}</div>}
              <div className="mt-2 flex flex-wrap gap-1.5">
                {[
                  ["EMA diff", "ema(close, 9) - ema(close, 21)", true],
                  ["RSI smooth", "sma(rsi(close, 14), 5)", true],
                  ["Range %", "(high - low) / close * 100", true],
                  ["Hi/Lo 20", "highest(high, 20)\nlowest(low, 20)", false],
                ].map(([label, f, pane]) => (
                  <button
                    key={label as string}
                    type="button"
                    onClick={() => {
                      setCName(label as string);
                      setCFormula(f as string);
                      setCPane(pane as boolean);
                      setCErr("");
                    }}
                    className="rounded border border-dashed border-slate-300 px-2 py-0.5 text-[11px] text-slate-600"
                  >
                    {label as string}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[11px] leading-snug text-slate-500">
                Series: open high low close volume hl2 hlc3 ohlc4 tr · Functions: sma ema wma rma rsi stdev highest lowest sum atr ref change
                abs sqrt log exp max min iff crossover crossunder · x[1] = pichhli candle · Operators: + - * / % ^ &gt; &lt; == and or not.
                Har bina-naam wali line plot hoti hai.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default NovaQuantChart;
