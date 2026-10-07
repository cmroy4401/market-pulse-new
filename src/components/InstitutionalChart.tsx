import { useMarketStore } from '../store/useMarketStore';
import React, { useEffect, useRef, useState, useMemo } from "react";

export type Timeframe = "1m" | "3m" | "5m" | "15m" | "1h" | "D";

export interface Candle {
  t: number;          // Index / sequence
  o: number;          // Open
  h: number;          // High
  l: number;          // Low
  c: number;          // Close
  v: number;          // Total Volume
  bv?: number;        // Buyer Volume
  timeLabel?: string;  // Formatted date or time label
}

export type DrawTool = "none" | "h" | "t";
export type DrawItem =
  | { kind: "h"; p: number }
  | { kind: "t"; a: [number, number]; b: [number, number] };

export function ema(values: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out: number[] = [];
  let prev = values[0] ?? 0;
  for (let i = 0; i < values.length; i++) {
    prev = i === 0 ? values[0] : values[i] * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

export function vwapSeries(candles: Candle[]) {
  let pv = 0, vv = 0, pv2 = 0;
  return candles.map((k) => {
    const tp = (k.h + k.l + k.c) / 3;
    pv += tp * k.v;
    vv += k.v;
    pv2 += tp * tp * k.v;
    const vw = vv ? pv / vv : tp;
    const sd = vv ? Math.sqrt(Math.max(0, pv2 / vv - vw * vw)) : 0;
    return { vwap: vw, sd };
  });
}

export function findOrderBlocks(c: Candle[]) {
  const obs: { i: number; lo: number; hi: number; dir: 1 | -1 }[] = [];
  for (let i = 1; i < c.length - 3; i++) {
    const move = c[i + 3].c - c[i].c;
    const range = Math.abs(c[i].h - c[i].l) || 1e-9;
    if (c[i].c < c[i].o && move > range * 2.0) obs.push({ i, lo: c[i].l, hi: c[i].h, dir: 1 });
    if (c[i].c > c[i].o && -move > range * 2.0) obs.push({ i, lo: c[i].l, hi: c[i].h, dir: -1 });
  }
  return obs.slice(-6);
}

export function findFVGs(c: Candle[]) {
  const out: { i: number; lo: number; hi: number; dir: 1 | -1 }[] = [];
  for (let i = 2; i < c.length; i++) {
    if (c[i - 2].h < c[i].l) out.push({ i, lo: c[i - 2].h, hi: c[i].l, dir: 1 });
    if (c[i - 2].l > c[i].h) out.push({ i, lo: c[i].h, hi: c[i - 2].l, dir: -1 });
  }
  return out.slice(-6);
}

export function aggregate(c: Candle[], n: number): Candle[] {
  if (n <= 1) return c;
  const out: Candle[] = [];
  for (let i = 0; i < c.length; i += n) {
    const g = c.slice(i, i + n);
    out.push({
      t: g[0].t,
      o: g[0].o,
      c: g[g.length - 1].c,
      h: Math.max(...g.map((k) => k.h)),
      l: Math.min(...g.map((k) => k.l)),
      v: g.reduce((a, k) => a + k.v, 0),
      bv: g.reduce((a, k) => a + (k.bv || 0), 0),
      timeLabel: g[0].timeLabel,
    });
  }
  return out;
}

export function minuteLabel(t: number): string {
  const m = 555 + t; // 9:15 AM offset
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

const THEME = {
  bg: "#07090e",
  axisBg: "#0a0e17",
  grid: "#161c28",
  text: "#94a3b8",
  bull: "#00f0a8",
  bear: "#ff2e63",
  ema9: "#f59e0b",
  ema21: "#0ea5e9",
  ema50: "#a855f7",
  ema200: "#475569",
  vwap: "#ffffff",
  orb: "#eab308",
};

export interface InstitutionalChartProps {
  symbol?: string;
  name?: string;
  ltp?: number;
  prevClose?: number;
  candles?: Candle[];
  onClose?: () => void;
}

export function InstitutionalChart({
  symbol = "NIFTY 50",
  name,
  ltp: propLtp,
  prevClose: propPrevClose,
  candles: inputCandles,
  onClose,
}: InstitutionalChartProps) {
  const quotes = useMarketStore((s) => s.quotes);

  const cleanSymbol = useMemo(() => {
    return (symbol || "").toUpperCase().trim().replace(/^(NSE|BSE):/, "");
  }, [symbol]);

  const liveQuote = quotes[cleanSymbol] || quotes[symbol || ""] || null;

  const urlParams = useMemo(() => {
    if (typeof window === "undefined") return { ltp: null, prevClose: null, chg: null };
    const p = new URLSearchParams(window.location.search);
    const l = p.get("ltp");
    const pc = p.get("prevClose");
    const c = p.get("chg");
    return {
      ltp: l ? parseFloat(l) : null,
      prevClose: pc ? parseFloat(pc) : null,
      chg: c ? parseFloat(c) : null,
    };
  }, []);

  const ltp = liveQuote?.ltp ?? urlParams.ltp ?? propLtp ?? 25120.45;
  const prevClose = liveQuote?.prevClose ?? urlParams.prevClose ?? propPrevClose ?? ltp;
  const chg = liveQuote?.changePct ?? urlParams.chg ?? (prevClose > 0 ? ((ltp - prevClose) / prevClose) * 100 : 0);

  const [tf, setTf] = useState<Timeframe>("1m");
  const [indicators, setIndicators] = useState({ ema: true, vwap: true, ob: true, fvg: true });
  const [tool, setTool] = useState<DrawTool>("none");
  const [draws, setDraws] = useState<DrawItem[]>([]);
  const [pendingPoint, setPendingPoint] = useState<[number, number] | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const geo = useRef({ min: 0, max: 1, n: 1, w: 1, h: 1 });

  useEffect(() => setDraws([]), [symbol]);

  // Deterministic, realistic candlestick generator tailored to each timeframe
  const activeCandles: Candle[] = useMemo(() => {
    if (inputCandles && inputCandles.length > 0) return inputCandles;

    // Timeframe configurations with realistic volatility and bar counts
    // 1m: 0.04% volatility per bar (realistic 1-min move), 80 bars
    // 3m: 0.07% volatility per bar, 70 bars
    // 5m: 0.10% volatility per bar, 65 bars
    // 15m: 0.20% volatility per bar, 60 bars
    // 1h: 0.45% volatility per bar, 55 bars
    // D: 0.90% volatility per bar, 50 bars
    const tfConfigs: Record<Timeframe, { count: number; barVolPct: number; stepMinutes?: number }> = {
      "1m": { count: 85, barVolPct: 0.00045, stepMinutes: 1 },
      "3m": { count: 75, barVolPct: 0.00080, stepMinutes: 3 },
      "5m": { count: 68, barVolPct: 0.00110, stepMinutes: 5 },
      "15m": { count: 60, barVolPct: 0.00220, stepMinutes: 15 },
      "1h": { count: 55, barVolPct: 0.00450, stepMinutes: 60 },
      "D":  { count: 50, barVolPct: 0.00900 },
    };

    const cfg = tfConfigs[tf] || tfConfigs["1m"];
    const count = cfg.count;
    const barVol = Math.max(ltp * cfg.barVolPct, 0.15);

    // Seeded pseudo-random generator so candle patterns remain stable across price ticks
    let seed = 0;
    for (let c = 0; c < cleanSymbol.length; c++) {
      seed = (seed * 31 + cleanSymbol.charCodeAt(c)) & 0xffffffff;
    }
    const tfCode = tf.charCodeAt(0) + (tf.charCodeAt(1) || 0) * 13;
    seed = (seed ^ (tfCode * 1009)) >>> 0;

    const pseudoRandom = () => {
      seed = (seed * 1664525 + 1013904223) & 0xffffffff;
      return (seed >>> 0) / 4294967296;
    };

    // Construct smooth trend and realistic intraday price action ending at ltp
    let sessionDelta: number;
    if (tf === "1m" || tf === "3m" || tf === "5m") {
      // Intraday moves from opening range to current LTP
      const rawChg = (ltp - prevClose);
      sessionDelta = Math.abs(rawChg) > 0.01 ? rawChg * 0.75 : ltp * 0.004;
    } else if (tf === "15m") {
      sessionDelta = (ltp - prevClose) * 1.5 || ltp * 0.01;
    } else if (tf === "1h") {
      sessionDelta = (ltp - prevClose) * 2.5 || ltp * 0.025;
    } else {
      sessionDelta = (ltp - prevClose) * 4.0 || ltp * 0.05;
    }

    const startPrice = ltp - sessionDelta;

    // Generate closes with harmonic price waves
    const rawCloses: number[] = [];
    for (let i = 0; i < count; i++) {
      if (i === count - 1) {
        rawCloses.push(ltp);
        continue;
      }
      const progress = i / (count - 1);
      const baseTrend = startPrice + sessionDelta * progress;
      const wave1 = Math.sin(progress * Math.PI * 3.5) * (barVol * 2.5);
      const wave2 = Math.cos(progress * Math.PI * 7.0) * (barVol * 1.2);
      // Damping smoothly merges price action into exact LTP at the right edge
      const damping = 1 - Math.pow(progress, 3);
      const noise = (pseudoRandom() - 0.5) * barVol * 1.5 * damping;
      rawCloses.push(baseTrend + (wave1 + wave2) * damping + noise);
    }

    const now = new Date();
    const candlesList: Candle[] = [];

    for (let i = 0; i < count; i++) {
      const o = i === 0 ? startPrice : candlesList[i - 1].c;
      const c = rawCloses[i];
      const r1 = pseudoRandom();
      const r2 = pseudoRandom();
      const wickHigh = (r1 * 0.5 + 0.1) * barVol;
      const wickLow = (r2 * 0.5 + 0.1) * barVol;
      let h = Math.max(o, c) + wickHigh;
      let l = Math.min(o, c) - wickLow;

      if (i === count - 1) {
        h = Math.max(h, ltp);
        l = Math.min(l, ltp);
      }

      // Format realistic readable time label
      let timeLabel = "";
      if (tf === "1m" || tf === "3m" || tf === "5m") {
        const step = cfg.stepMinutes || 1;
        const totalMinutes = 555 + i * step; // 555 = 09:15 AM
        const hrs = Math.floor(totalMinutes / 60) % 24;
        const mins = totalMinutes % 60;
        timeLabel = `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
      } else if (tf === "15m") {
        const barDate = new Date(now.getTime() - (count - 1 - i) * 15 * 60 * 1000 * 2.5);
        timeLabel = `${barDate.getDate()} ${barDate.toLocaleString("en-US", { month: "short" })} ${String(barDate.getHours()).padStart(2, "0")}:${String(barDate.getMinutes()).padStart(2, "0")}`;
      } else if (tf === "1h") {
        const barDate = new Date(now.getTime() - (count - 1 - i) * 60 * 60 * 1000 * 3.5);
        timeLabel = `${barDate.getDate()} ${barDate.toLocaleString("en-US", { month: "short" })}`;
      } else {
        const barDate = new Date(now.getTime() - (count - 1 - i) * 24 * 60 * 60 * 1000);
        timeLabel = `${barDate.getDate()} ${barDate.toLocaleString("en-US", { month: "short" })}`;
      }

      candlesList.push({
        t: i,
        o: Math.round(o * 100) / 100,
        h: Math.round(h * 100) / 100,
        l: Math.round(l * 100) / 100,
        c: Math.round(c * 100) / 100,
        v: Math.floor(30000 + pseudoRandom() * 70000),
        timeLabel,
      });
    }

    return candlesList;
  }, [inputCandles, tf, cleanSymbol, prevClose, ltp]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    cv.width = W * dpr;
    cv.height = H * dpr;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    // 1. Clear background
    ctx.fillStyle = THEME.bg;
    ctx.fillRect(0, 0, W, H);

    const rightGutter = W < 500 ? 75 : 85;
    const pw = W - rightGutter;

    const maxBars = Math.floor(pw / 7.5);
    const visible = activeCandles.slice(-maxBars);
    if (!visible.length) return;

    const volH = Math.min(90, H * 0.15);
    const ph = H - volH - 26;

    const currentPrice = ltp || visible[visible.length - 1].c;
    let minPrice = Math.min(...visible.map((k) => k.l), currentPrice);
    let maxPrice = Math.max(...visible.map((k) => k.h), currentPrice);
    const pad = (maxPrice - minPrice) * 0.08 || 1;
    minPrice -= pad;
    maxPrice += pad;

    geo.current = { min: minPrice, max: maxPrice, n: visible.length, w: pw, h: ph };

    const X = (i: number) => (i + 0.5) * (pw / visible.length);
    const Y = (p: number) => ph - ((p - minPrice) / (maxPrice - minPrice)) * ph;
    const barW = Math.max(2, (pw / visible.length) * 0.68);

    // 2. Grid lines
    ctx.strokeStyle = THEME.grid;
    ctx.lineWidth = 1;
    for (let i = 1; i <= 6; i++) {
      const y = (ph / 6) * i;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(pw, y);
      ctx.stroke();
    }
    for (let i = 1; i <= 6; i++) {
      const x = (pw / 6) * i;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H - 24);
      ctx.stroke();
    }

    const offset = activeCandles.length - visible.length;

    // 3. SMC Order Blocks
    if (indicators.ob) {
      for (const ob of findOrderBlocks(activeCandles)) {
        const vi = ob.i - offset;
        if (vi < -20 || vi >= visible.length) continue;
        const x = Math.max(0, X(vi));
        const yTop = Y(ob.hi);
        const yBot = Y(ob.lo);
        ctx.fillStyle = ob.dir > 0 ? "rgba(0, 240, 168, 0.08)" : "rgba(255, 46, 99, 0.08)";
        ctx.fillRect(x, yTop, pw - x, yBot - yTop);
        ctx.strokeStyle = ob.dir > 0 ? "rgba(0, 240, 168, 0.4)" : "rgba(255, 46, 99, 0.4)";
        ctx.lineWidth = 1;
        ctx.strokeRect(x, yTop, pw - x, yBot - yTop);
        ctx.fillStyle = ob.dir > 0 ? THEME.bull : THEME.bear;
        ctx.font = "9px monospace";
        ctx.fillText(ob.dir > 0 ? "OB+ (Bull)" : "OB- (Bear)", Math.max(4, X(vi)), Y(ob.hi) - 3);
      }
    }

    // 4. SMC Fair Value Gaps
    if (indicators.fvg) {
      for (const f of findFVGs(activeCandles)) {
        const vi = f.i - offset;
        if (vi < -20 || vi >= visible.length) continue;
        const x = Math.max(0, X(vi));
        const yTop = Y(f.hi);
        const yBot = Y(f.lo);
        ctx.fillStyle = f.dir > 0 ? "rgba(14, 165, 233, 0.1)" : "rgba(234, 179, 8, 0.1)";
        ctx.fillRect(x, yTop, pw - x, yBot - yTop);
      }
    }

    // 5. Candlesticks & Volume Histogram
    const maxVol = Math.max(...visible.map((k) => k.v), 1);
    visible.forEach((k, i) => {
      const isUp = k.c >= k.o;
      const x = X(i);
      const color = isUp ? THEME.bull : THEME.bear;

      // Candle wick
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x, Y(k.h));
      ctx.lineTo(x, Y(k.l));
      ctx.stroke();

      // Candle body
      const yO = Y(k.o);
      const yC = Y(k.c);
      const top = Math.min(yO, yC);
      const height = Math.max(1.5, Math.abs(yC - yO));
      ctx.fillStyle = color;
      ctx.fillRect(x - barW / 2, top, barW, height);

      // Volume bar
      const vh = (k.v / maxVol) * (volH - 12);
      ctx.fillStyle = isUp ? "rgba(0, 240, 168, 0.22)" : "rgba(255, 46, 99, 0.22)";
      ctx.fillRect(x - barW / 2, H - 24 - vh, barW, vh);
    });

    // 6. Indicators: EMA Ribbon (9, 21, 50, 200)
    const closes = activeCandles.map((k) => k.c);
    const drawEmaLine = (period: number, col: string) => {
      const vals = ema(closes, period).slice(-visible.length);
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      vals.forEach((val, i) => {
        const x = X(i);
        const y = Y(val);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    };

    if (indicators.ema) {
      drawEmaLine(9, THEME.ema9);
      drawEmaLine(21, THEME.ema21);
      drawEmaLine(50, THEME.ema50);
      drawEmaLine(200, THEME.ema200);
    }

    // 7. Indicators: VWAP + Bands (Intraday only)
    if (indicators.vwap && (tf === "1m" || tf === "3m" || tf === "5m" || tf === "15m")) {
      const v = vwapSeries(activeCandles).slice(-visible.length);
      ctx.strokeStyle = THEME.vwap;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      v.forEach((val, i) => {
        const x = X(i);
        const y = Y(val.vwap);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      // +/- 2 StdDev VWAP Bands
      ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
      ctx.lineWidth = 0.8;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      v.forEach((val, i) => {
        const x = X(i);
        const y = Y(val.vwap + 2 * val.sd);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.beginPath();
      v.forEach((val, i) => {
        const x = X(i);
        const y = Y(val.vwap - 2 * val.sd);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 8. Opening Range Breakout (ORB 15m) on intraday charts
    if ((tf === "1m" || tf === "3m" || tf === "5m") && activeCandles.length >= 15) {
      const or = activeCandles.slice(0, 15);
      const orH = Y(Math.max(...or.map((k) => k.h)));
      const orL = Y(Math.min(...or.map((k) => k.l)));
      ctx.strokeStyle = THEME.orb;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(0, orH);
      ctx.lineTo(pw, orH);
      ctx.moveTo(0, orL);
      ctx.lineTo(pw, orL);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = THEME.orb;
      ctx.font = "9px sans-serif";
      ctx.fillText("ORB H", 6, orH - 3);
      ctx.fillText("ORB L", 6, orL + 11);
    }

    // 9. User Drawings (Horizontal lines and Trend lines)
    for (const d of draws) {
      ctx.strokeStyle = "#e2e8f0";
      ctx.lineWidth = 1.2;
      if (d.kind === "h") {
        const y = Y(d.p);
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(pw, y);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (d.kind === "t") {
        ctx.beginPath();
        ctx.moveTo(d.a[0], d.a[1]);
        ctx.lineTo(d.b[0], d.b[1]);
        ctx.stroke();
      }
    }

    // 10. Live LTP dashed tracking line
    const ltpY = Y(currentPrice);
    ctx.strokeStyle = chg >= 0 ? THEME.bull : THEME.bear;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, ltpY);
    ctx.lineTo(pw, ltpY);
    ctx.stroke();
    ctx.setLineDash([]);

    // 11. Right-side Price Axis & Scales
    ctx.fillStyle = THEME.axisBg;
    ctx.fillRect(pw, 0, rightGutter, H);
    ctx.strokeStyle = THEME.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pw, 0);
    ctx.lineTo(pw, H);
    ctx.stroke();

    ctx.fillStyle = THEME.text;
    ctx.font = "10px monospace";
    ctx.textAlign = "left";

    // Dynamic price scale labels
    const priceSteps = 6;
    for (let i = 0; i <= priceSteps; i++) {
      const p = minPrice + ((maxPrice - minPrice) / priceSteps) * i;
      const y = Y(p);
      if (y >= 10 && y <= ph + 10) {
        ctx.fillText(p.toFixed(2), pw + 8, y + 3);
      }
    }

    // Prominent live LTP badge on the right price scale
    const badgeH = 20;
    const badgeW = rightGutter - 8;
    const badgeY = Math.max(12, Math.min(ph - 10, ltpY));

    ctx.fillStyle = chg >= 0 ? THEME.bull : THEME.bear;
    ctx.beginPath();
    ctx.roundRect(pw + 4, badgeY - badgeH / 2, badgeW, badgeH, 3);
    ctx.fill();

    ctx.fillStyle = "#000000";
    ctx.font = "bold 11px monospace";
    ctx.fillText(currentPrice.toFixed(2), pw + 7, badgeY + 4);

    // 12. Bottom Time / Date Axis
    ctx.fillStyle = THEME.axisBg;
    ctx.fillRect(0, H - 24, W, 24);
    ctx.strokeStyle = THEME.grid;
    ctx.beginPath();
    ctx.moveTo(0, H - 24);
    ctx.lineTo(W, H - 24);
    ctx.stroke();

    ctx.fillStyle = THEME.text;
    ctx.font = "10px sans-serif";
    ctx.textAlign = "center";

    const labelInterval = Math.max(1, Math.floor(visible.length / 5));
    for (let i = 0; i < visible.length; i += labelInterval) {
      const label = visible[i].timeLabel || minuteLabel(visible[i].t);
      ctx.fillText(label, X(i), H - 8);
    }

    // 13. Interactive Crosshair & Cursor HUD
    if (hover && hover.x < pw && hover.y < ph) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.4)";
      ctx.lineWidth = 0.8;
      ctx.setLineDash([3, 3]);

      // Vertical line
      ctx.beginPath();
      ctx.moveTo(hover.x, 0);
      ctx.lineTo(hover.x, ph);
      ctx.stroke();

      // Horizontal line
      ctx.beginPath();
      ctx.moveTo(0, hover.y);
      ctx.lineTo(pw, hover.y);
      ctx.stroke();
      ctx.setLineDash([]);

      const idx = Math.min(
        visible.length - 1,
        Math.max(0, Math.floor((hover.x / pw) * visible.length))
      );
      const k = visible[idx];
      const hoverPrice = maxPrice - (hover.y / ph) * (maxPrice - minPrice);

      // Hover Price badge on right axis
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(pw + 2, hover.y - 9, rightGutter - 4, 18);
      ctx.fillStyle = "#ffffff";
      ctx.font = "10px monospace";
      ctx.textAlign = "left";
      ctx.fillText(hoverPrice.toFixed(2), pw + 6, hover.y + 4);

      // OHLCV inspection text on top-left of canvas
      ctx.fillStyle = "rgba(7, 9, 14, 0.85)";
      ctx.fillRect(8, 8, 330, 20);
      ctx.fillStyle = THEME.text;
      ctx.font = "10px monospace";
      ctx.textAlign = "left";
      const ohlcText = `O:${k.o.toFixed(2)} H:${k.h.toFixed(2)} L:${k.l.toFixed(2)} C:${k.c.toFixed(2)} V:${(k.v / 1000).toFixed(0)}k`;
      ctx.fillText(ohlcText, 12, 22);
    }
  }, [activeCandles, indicators, draws, hover, ltp, chg, tf]);

  const handlePointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cv = canvasRef.current;
    if (!cv) return;
    const r = cv.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    setHover({ x, y });
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const cv = canvasRef.current;
    if (!cv) return;
    const r = cv.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;

    const { min, max, h } = geo.current;
    const p = max - (y / h) * (max - min);

    if (tool === "h") {
      setDraws((d) => [...d, { kind: "h", p }]);
      setTool("none");
    } else if (tool === "t") {
      if (!pendingPoint) {
        setPendingPoint([x, y]);
      } else {
        setDraws((d) => [...d, { kind: "t", a: pendingPoint, b: [x, y] }]);
        setPendingPoint(null);
        setTool("none");
      }
    }
  };

  return (
    <div
      ref={containerRef}
      className="flex flex-col w-full h-full bg-[#07090e] text-slate-100 p-2 sm:p-4 select-none font-sans overflow-hidden"
    >
      {/* Top Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#161c28] pb-2 mb-2 shrink-0">
        <div className="flex items-center gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-base sm:text-xl font-bold tracking-tight text-white">{symbol}</span>
              <span className="text-[10px] sm:text-xs px-2 py-0.5 rounded bg-[#161c28] text-emerald-400 font-semibold border border-emerald-500/20">
                NSE · SMC Institutional
              </span>
            </div>
            {name && name !== symbol && (
              <span className="text-[11px] text-slate-400 block">{name}</span>
            )}
          </div>
          <div className="flex items-baseline gap-2 pl-3 border-l border-[#161c28]">
            <span className="text-base sm:text-2xl font-bold font-mono">₹{ltp.toFixed(2)}</span>
            <span
              className="text-xs sm:text-sm font-semibold"
              style={{ color: chg >= 0 ? THEME.bull : THEME.bear }}
            >
              {chg >= 0 ? "+" : ""}{chg.toFixed(2)}%
            </span>
          </div>
        </div>

        {onClose && (
          <button
            onClick={onClose}
            className="px-3 py-1 rounded bg-[#161c28] hover:bg-[#1e293b] text-slate-300 hover:text-white text-xs transition-colors border border-[#1e293b]"
          >
            ✕ Close Tab
          </button>
        )}
      </div>

      {/* Toolbar Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs shrink-0">
        {/* Timeframes */}
        <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0">
          {(["1m", "3m", "5m", "15m", "1h", "D"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTf(t)}
              className={`px-2.5 py-1 rounded border text-[11px] font-semibold transition-colors ${
                tf === t
                  ? "bg-[#1e293b] border-emerald-500 text-[#00f0a8]"
                  : "border-[#1e293b] text-slate-400 hover:text-white hover:bg-[#161c28]"
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        {/* Indicators & Tools */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {(["ema", "vwap", "ob", "fvg"] as const).map((k) => (
            <button
              key={k}
              onClick={() => setIndicators((s) => ({ ...s, [k]: !s[k] }))}
              className={`px-2 py-1 rounded border text-[11px] font-semibold transition-colors ${
                indicators[k]
                  ? "bg-[#1e293b] border-sky-500 text-sky-400"
                  : "border-[#1e293b] text-slate-500 hover:text-slate-300"
              }`}
            >
              {k.toUpperCase()}
            </button>
          ))}

          <span className="text-slate-700">|</span>

          <button
            onClick={() => setTool((t) => (t === "h" ? "none" : "h"))}
            className={`px-2 py-1 rounded border text-[11px] font-semibold transition-colors ${
              tool === "h"
                ? "bg-[#1e293b] border-emerald-500 text-[#00f0a8]"
                : "border-[#1e293b] text-slate-400 hover:text-slate-200"
            }`}
          >
            H-Line
          </button>

          <button
            onClick={() => setTool((t) => (t === "t" ? "none" : "t"))}
            className={`px-2 py-1 rounded border text-[11px] font-semibold transition-colors ${
              tool === "t"
                ? "bg-[#1e293b] border-emerald-500 text-[#00f0a8]"
                : "border-[#1e293b] text-slate-400 hover:text-slate-200"
            }`}
          >
            Trend
          </button>

          {draws.length > 0 && (
            <button
              onClick={() => setDraws([])}
              className="px-2 py-1 rounded border border-rose-950 text-rose-400 hover:bg-rose-950/40 text-[11px] font-semibold transition-colors"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Main Responsive Canvas View */}
      <div className="relative flex-1 w-full min-h-0 bg-[#07090e] rounded border border-[#161c28] overflow-hidden">
        <canvas
          ref={canvasRef}
          onPointerMove={handlePointer}
          onPointerLeave={() => setHover(null)}
          onClick={handleClick}
          className="absolute inset-0 w-full h-full cursor-crosshair touch-none"
        />
      </div>
    </div>
  );
}

export default InstitutionalChart;
