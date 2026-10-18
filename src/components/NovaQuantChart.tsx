/**
 * NovaQuant V6.9 — Price Pilot (clean rewrite)
 * Upstox candles · structure · OB/FVG · pivots · trail · Buy/Sell · time footer
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMarketStore } from "../store/useMarketStore";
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

function aggregateCandles(raw: Candle[], factor: number): Candle[] {
  if (factor <= 1) return raw;
  const out: Candle[] = [];
  for (let i = 0; i < raw.length; i += factor) {
    const slice = raw.slice(i, i + factor);
    if (!slice.length) continue;
    out.push({
      t: slice[0].t,
      o: slice[0].o,
      h: Math.max(...slice.map((c) => c.h)),
      l: Math.min(...slice.map((c) => c.l)),
      c: slice[slice.length - 1].c,
      v: slice.reduce((a, c) => a + c.v, 0),
    });
  }
  return out;
}

function toMs(t: number): number {
  if (t > 1e12) return t;
  if (t > 1e9) return t * 1000;
  return t;
}

function fmtHM(ts: number): string {
  const d = new Date(toMs(ts));
  if (Number.isNaN(d.getTime()) || d.getFullYear() < 2000) return "";
  return d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  });
}

function fmtDay(ts: number): string {
  const d = new Date(toMs(ts));
  if (Number.isNaN(d.getTime()) || d.getFullYear() < 2000) return "";
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    timeZone: "Asia/Kolkata",
  });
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

function fmtPrice(p: number, step: number): string {
  const abs = Math.abs(p);
  let dec = 2;
  if (step >= 10) dec = 1;
  if (step >= 50) dec = 0;
  if (abs >= 1000) {
    return p.toLocaleString("en-IN", {
      minimumFractionDigits: abs >= 10000 ? 1 : 2,
      maximumFractionDigits: abs >= 10000 ? 1 : 2,
    });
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
    const key = new Date(toMs(c.t)).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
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
  const dragRef = useRef<{ x: number; end: number; active: boolean } | null>(null);

  const [candles, setCandles] = useState<Candle[]>([]);
  const [timeframe, setTimeframe] = useState("5m");
  const [showNova, setShowNova] = useState(true);
  const [showPOI, setShowPOI] = useState(true);
  const [showTrail, setShowTrail] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewCount, setViewCount] = useState(80);
  const [viewEnd, setViewEnd] = useState(-1);

  const quote = useMarketStore((s) => {
    const raw = (symbol || "").toUpperCase().trim();
    return s.quotes[raw] || s.quotes[symbol || ""] || null;
  });
  const instrumentKey = useMemo(() => resolveInstrumentKey(symbol || "NIFTY", name), [symbol, name]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const token =
          useMarketStore.getState().settings?.accessToken ||
          (import.meta as any).env?.VITE_UPSTOX_ACCESS_TOKEN ||
          "";
        const headers: Record<string, string> = {
          Accept: "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        };
        const istYmd = (d = new Date()) =>
          new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Kolkata",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(d);

        let interval = "1minute";
        let agg = 1;
        if (timeframe === "3m") agg = 3;
        else if (timeframe === "5m") agg = 5;
        else if (timeframe === "15m") agg = 15;
        else if (timeframe === "1h") {
          interval = "30minute";
          agg = 2;
        } else if (timeframe === "D") interval = "day";

        const mapRaw = (raw: any[]): Candle[] =>
          (raw || [])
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

        const encodedKey = encodeURIComponent(instrumentKey);
        let raw: Candle[] = [];
        const days =
          timeframe === "D" ? 250 : timeframe === "1h" ? 30 : timeframe === "15m" ? 12 : timeframe === "5m" ? 8 : 4;
        const past = new Date();
        past.setDate(past.getDate() - days);
        const histInterval = timeframe === "D" ? "day" : interval;
        const histUrl = `https://api.upstox.com/v2/historical-candle/${encodedKey}/${histInterval}/${istYmd()}/${istYmd(past)}`;
        const histRes = await fetch(histUrl, { headers });
        if (histRes.ok) {
          const j = await histRes.json();
          raw = mapRaw(j?.data?.candles || []);
        }
        if (timeframe !== "D") {
          const intraUrl = `https://api.upstox.com/v2/historical-candle/intraday/${encodedKey}/${interval}`;
          const intraRes = await fetch(intraUrl, { headers });
          if (intraRes.ok) {
            const j = await intraRes.json();
            const intra = mapRaw(j?.data?.candles || []);
            const byT = new Map<number, Candle>();
            for (const c of raw) byT.set(c.t, c);
            for (const c of intra) byT.set(c.t, c);
            raw = Array.from(byT.values()).sort((a, b) => a.t - b.t);
          }
        }

        let series = aggregateCandles(raw, agg);
        if (series.length > 250) series = series.slice(-250);
        const q = useMarketStore.getState().quotes[(symbol || "").toUpperCase()] || quote;
        if (q?.ltp && series.length) {
          const last = series[series.length - 1];
          series = [
            ...series.slice(0, -1),
            { ...last, c: q.ltp, h: Math.max(last.h, q.ltp), l: Math.min(last.l, q.ltp) },
          ];
        }
        if (!cancelled) {
          if (!series.length) setError(`No candles (key=${instrumentKey})`);
          setCandles(series);
          setViewEnd(-1);
        }
      } catch (e: any) {
        if (!cancelled) setError(e?.message || "Fetch failed");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [instrumentKey, timeframe, symbol]);

  useEffect(() => {
    if (!quote?.ltp || !candles.length) return;
    setCandles((prev) => {
      if (!prev.length) return prev;
      const last = prev[prev.length - 1];
      if (Math.abs(last.c - quote.ltp) < 0.001) return prev;
      return [
        ...prev.slice(0, -1),
        { ...last, c: quote.ltp, h: Math.max(last.h, quote.ltp), l: Math.min(last.l, quote.ltp) },
      ];
    });
  }, [quote?.ltp]);

  const ltp = quote?.ltp || candles[candles.length - 1]?.c || 0;
  const trail = useMemo(() => computeStepTrail(candles), [candles]);
  const structs = useMemo(() => detectStructure(candles), [candles]);
  const obfvg = useMemo(() => detectOBFVG(candles), [candles]);
  const pivots = useMemo(() => computeStandardPivots(candles), [candles]);
  const zones = useMemo(() => liquidityZones(candles), [candles]);
  const signals = useMemo(() => detectTradeSignals(candles, structs, trail), [candles, structs, trail]);

  const timeLabels = useMemo(() => {
    if (!candles.length) return [] as { text: string; sub?: string }[];
    const n = candles.length;
    const count = Math.max(20, Math.min(viewCount, n));
    const end = viewEnd < 0 ? n - 1 : Math.min(n - 1, Math.max(count - 1, viewEnd));
    const start = Math.max(0, end - count + 1);
    const vis = candles.slice(start, end + 1);
    const slots = Math.min(8, Math.max(4, vis.length));
    const labs: { text: string; sub?: string }[] = [];
    let prevDay = "";
    for (let s = 0; s < slots; s++) {
      const vi = Math.min(vis.length - 1, Math.round((s / Math.max(1, slots - 1)) * (vis.length - 1)));
      const c = vis[vi];
      if (!c) continue;
      let main = c.t ? fmtHM(c.t) : "";
      if (!main) main = `#${start + vi + 1}`;
      const day = c.t ? fmtDay(c.t) : "";
      const sub = day && day !== prevDay ? day : undefined;
      if (day) prevDay = day;
      labs.push({ text: main, sub });
    }
    return labs;
  }, [candles, viewCount, viewEnd]);

  const hud = useMemo(() => {
    const closes = candles.map((c) => c.c);
    const up = trail.dir[trail.dir.length - 1] === "bull";
    return {
      rsi: rsiWilder(closes),
      up,
      vol: candles.reduce((a, c) => a + (c.v || 0), 0),
    };
  }, [candles, trail]);

  const getWindow = useCallback(() => {
    const n = candles.length;
    const count = Math.max(20, Math.min(viewCount, n || 20));
    const end = viewEnd < 0 ? n - 1 : Math.min(n - 1, Math.max(count - 1, viewEnd));
    const start = Math.max(0, end - count + 1);
    return { start, end, count, n };
  }, [candles.length, viewCount, viewEnd]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    if (W < 10 || H < 10) return;
    cv.width = Math.floor(W * dpr);
    cv.height = Math.floor(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);

    const priceW = Math.max(68, Math.min(90, Math.floor(W * 0.11)));
    const chartW = W - priceW;
    const chartH = H;

    const { start, end } = getWindow();
    const vis = candles.slice(start, end + 1);
    if (!vis.length) {
      ctx.fillStyle = "#94a3b8";
      ctx.font = "14px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(loading ? "Loading candles…" : error || "No data", W / 2, H / 2);
      return;
    }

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

    const Y = (p: number) => ((maxP - p) / (maxP - minP)) * chartH;
    const barW = chartW / vis.length;
    const X = (i: number) => (i - start) * barW + barW / 2;

    const pStep = niceStep(maxP - minP, Math.max(8, Math.floor(chartH / 32)));
    const pFirst = Math.ceil(minP / pStep) * pStep;
    for (let p = pFirst; p <= maxP + pStep * 0.01; p += pStep) {
      const y = Y(p);
      if (y < 2 || y > chartH - 2) continue;
      ctx.strokeStyle = "#eef2f7";
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(chartW, y);
      ctx.stroke();
      ctx.fillStyle = "#64748b";
      ctx.font = "11px ui-monospace, monospace";
      ctx.textAlign = "left";
      ctx.fillText(fmtPrice(p, pStep), chartW + 8, y + 4);
      ctx.strokeStyle = "#cbd5e1";
      ctx.beginPath();
      ctx.moveTo(chartW, y);
      ctx.lineTo(chartW + 5, y);
      ctx.stroke();
    }
    ctx.strokeStyle = "#d0d7e2";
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

    for (let i = start; i <= end; i++) {
      const k = candles[i];
      if (!k) continue;
      const x = X(i);
      const isUp = k.c >= k.o;
      ctx.strokeStyle = isUp ? "#16a34a" : "#ef4444";
      ctx.fillStyle = isUp ? "#22c55e" : "#f87171";
      ctx.beginPath();
      ctx.moveTo(x, Y(k.h));
      ctx.lineTo(x, Y(k.l));
      ctx.stroke();
      const bodyTop = Y(Math.max(k.o, k.c));
      const bodyBot = Y(Math.min(k.o, k.c));
      ctx.fillRect(x - barW * 0.35, bodyTop, barW * 0.7, Math.max(1, bodyBot - bodyTop));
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
      }
    }
  }, [
    candles,
    loading,
    error,
    showNova,
    showPOI,
    showTrail,
    trail,
    structs,
    obfvg,
    pivots,
    zones,
    signals,
    ltp,
    viewCount,
    viewEnd,
    getWindow,
  ]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ro = new ResizeObserver(() => {
      setViewCount((v) => v);
    });
    ro.observe(cv.parentElement || cv);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setViewCount((v) => Math.max(20, Math.min(200, v + (e.deltaY > 0 ? 8 : -8))));
    };
    cv.addEventListener("wheel", onWheel, { passive: false });
    return () => cv.removeEventListener("wheel", onWheel);
  }, []);

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-white text-slate-800">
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
          {error && <span className="text-[10px] text-rose-500">{error}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {["1m", "3m", "5m", "15m", "1h", "D"].map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => setTimeframe(tf)}
              className={`rounded px-2 py-0.5 text-xs font-semibold ${
                timeframe === tf ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600"
              }`}
            >
              {tf}
            </button>
          ))}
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
          className="block h-full w-full cursor-grab touch-none active:cursor-grabbing"
          onPointerDown={(e) => {
            const cv = canvasRef.current;
            if (!cv || !candles.length) return;
            cv.setPointerCapture(e.pointerId);
            const { end, count } = getWindow();
            dragRef.current = { x: e.clientX, end, active: true };
          }}
          onPointerMove={(e) => {
            const d = dragRef.current;
            if (!d?.active || !candles.length) return;
            const cv = canvasRef.current;
            if (!cv) return;
            const chartW = cv.clientWidth - 78;
            const { count } = getWindow();
            const barW = chartW / count;
            if (barW < 0.5) return;
            const shift = Math.round(-(e.clientX - d.x) / barW);
            const n = candles.length;
            let next = d.end + shift;
            next = Math.max(count - 1, Math.min(n - 1, next));
            setViewEnd(next >= n - 1 ? -1 : next);
          }}
          onPointerUp={(e) => {
            if (dragRef.current) dragRef.current.active = false;
            try {
              canvasRef.current?.releasePointerCapture(e.pointerId);
            } catch {}
          }}
          onPointerCancel={() => {
            if (dragRef.current) dragRef.current.active = false;
          }}
        />
        {showNova && (
          <div className="pointer-events-none absolute bottom-2 left-1/2 z-10 flex -translate-x-1/2 gap-2 rounded bg-[#0d1424]/90 px-2 py-1 text-[10px] text-white">
            <span>RSI {hud.rsi}</span>
            <span className={hud.up ? "text-emerald-400" : "text-rose-400"}>{hud.up ? "BULL" : "BEAR"}</span>
            <span className="text-amber-400">VOL {hud.vol.toLocaleString()}</span>
          </div>
        )}
      </div>

      <footer
        className="flex shrink-0 items-center border-t-2 border-slate-700 bg-slate-200 px-2"
        style={{ height: 56, minHeight: 56 }}
      >
        <div className="flex h-full min-w-0 flex-1">
          {(timeLabels.length ? timeLabels : [{ text: candles.length ? "…" : "no data" }]).map((lab, i) => (
            <div
              key={`tl-${i}-${lab.text}`}
              className="flex min-w-0 flex-1 flex-col items-center justify-center border-l border-slate-400 first:border-l-0 px-1"
            >
              <span className="truncate font-mono text-sm font-bold text-black">{lab.text}</span>
              {"sub" in lab && (lab as any).sub ? (
                <span className="truncate font-mono text-[11px] text-slate-700">{(lab as any).sub}</span>
              ) : null}
            </div>
          ))}
        </div>
        <div className="ml-2 flex h-9 w-14 shrink-0 items-center justify-center rounded bg-slate-800 font-mono text-xs font-bold text-white">
          IST
        </div>
      </footer>
    </div>
  );
}

export default NovaQuantChart;
