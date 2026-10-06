import { useMarketStore } from '../store/useMarketStore';
import React, { useEffect, useRef, useState, useMemo } from "react";

export interface Candle {
  t: number;      // Minute offset or timestamp
  o: number;      // Open
  h: number;      // High
  l: number;      // Low
  c: number;      // Close
  v: number;      // Total Volume
  bv?: number;    // Buyer Volume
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
    if (c[i].c < c[i].o && move > range * 2.2) obs.push({ i, lo: c[i].l, hi: c[i].h, dir: 1 });
    if (c[i].c > c[i].o && -move > range * 2.2) obs.push({ i, lo: c[i].l, hi: c[i].h, dir: -1 });
  }
  return obs.slice(-6);
}

export function findFVGs(c: Candle[]) {
  const out: { i: number; lo: number; hi: number; dir: 1 | -1 }[] = [];
  for (let i = 2; i < c.length; i++) {
    if (c[i - 2].h < c[i].l) out.push({ i, lo: c[i - 2].h, hi: c[i].l, dir: 1 });
    if (c[i - 2].l > c[i].h) out.push({ i, lo: c[i - 2].l, hi: c[i].h, dir: -1 });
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

  const baseCandles: Candle[] = useMemo(() => {
    if (inputCandles && inputCandles.length > 0) return inputCandles;
    let p = prevClose > 0 ? prevClose : ltp;
    const res: Candle[] = [];
    const count = 139;
    const stepVolatility = Math.max(p * 0.0018, 0.05);
    for (let i = 0; i < count; i++) {
      const delta = (Math.random() - 0.48) * stepVolatility;
      const o = p;
      const c = p + delta;
      const h = Math.max(o, c) + Math.random() * (stepVolatility * 0.6);
      const l = Math.min(o, c) - Math.random() * (stepVolatility * 0.6);
      p = c;
      res.push({
        t: i,
        o: Math.round(o * 100) / 100,
        h: Math.round(h * 100) / 100,
        l: Math.round(l * 100) / 100,
        c: Math.round(c * 100) / 100,
        v: Math.floor(25000 + Math.random() * 80000),
      });
    }
    // Final candle connected to live LTP
    const lastOpen = p;
    res.push({
      t: count,
      o: Math.round(lastOpen * 100) / 100,
      h: Math.round(Math.max(lastOpen, ltp, lastOpen + stepVolatility * 0.4) * 100) / 100,
      l: Math.round(Math.min(lastOpen, ltp, lastOpen - stepVolatility * 0.4) * 100) / 100,
      c: Math.round(ltp * 100) / 100,
      v: Math.floor(45000 + Math.random() * 50000),
    });
    return res;
  }, [inputCandles, prevClose, ltp]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [tf, setTf] = useState<number>(1);
  const [indicators, setIndicators] = useState({ ema: true, vwap: true, ob: true, fvg: true });
  const [tool, setTool] = useState<DrawTool>("none");
  const [draws, setDraws] = useState<DrawItem[]>([]);
  const [pendingPoint, setPendingPoint] = useState<[number, number] | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const geo = useRef({ min: 0, max: 1, n: 1, w: 1, h: 1 });

  useEffect(() => setDraws([]), [symbol]);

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

    const aggregated = tf === 0 ? baseCandles : aggregate(baseCandles, tf);
    const maxBars = Math.floor(pw / 6.5);
    const visible = aggregated.slice(-maxBars);
    if (!visible.length) return;

    const volH = Math.min(90, H * 0.15);
    const ph = H - volH - 26;

    const currentPrice = ltp || visible[visible.length - 1].c;
    let minPrice = Math.min(...visible.map((k) => k.l), currentPrice);
    let maxPrice = Math.max(...visible.map((k) => k.h), currentPrice);
    const pad = (maxPrice - minPrice) * 0.08 || 1;
    minPrice -= pad;
    maxPrice += pad;

    const bw = pw / visible.length;
    geo.current = { min: minPrice, max: maxPrice, n: visible.length, w: pw, h: ph };
    const Y = (p: number) => ((maxPrice - p) / (maxPrice - minPrice)) * ph;
    const X = (i: number) => i * bw + bw / 2;

    // 2. Horizontal Grid lines
    ctx.strokeStyle = THEME.grid;
    ctx.lineWidth = 1;
    for (let i = 0; i <= 6; i++) {
      const p = minPrice + ((maxPrice - minPrice) * i) / 6;
      const y = Y(p);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(pw, y);
      ctx.stroke();
    }
    const offset = aggregated.length - visible.length;

    // 3. Order Blocks (OB)
    if (indicators.ob) {
      for (const ob of findOrderBlocks(aggregated)) {
        const i = ob.i - offset;
        if (i < -20) continue;
        ctx.fillStyle = ob.dir > 0 ? THEME.bull : THEME.bear;
        ctx.globalAlpha = 0.15;
        const startX = Math.max(0, X(i) - bw / 2);
        ctx.fillRect(startX, Y(ob.hi), pw - startX, Y(ob.lo) - Y(ob.hi));
        ctx.globalAlpha = 0.8;
        ctx.font = "10px monospace";
        ctx.fillText(ob.dir > 0 ? "OB+ (Bull)" : "OB- (Bear)", Math.max(4, X(i)), Y(ob.hi) - 3);
      }
    }

    // 4. Fair Value Gaps (FVG)
    if (indicators.fvg) {
      for (const f of findFVGs(aggregated)) {
        const i = f.i - offset;
        if (i < 0) continue;
        ctx.strokeStyle = f.dir > 0 ? THEME.bull : THEME.bear;
        ctx.globalAlpha = 0.5;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(X(i - 2), Y(f.hi), pw - X(i - 2), Y(f.lo) - Y(f.hi));
        ctx.setLineDash([]);
      }
    }
    ctx.globalAlpha = 1;

    // 5. Candlesticks & Volume Histogram
    const vmax = Math.max(...visible.map((k) => k.v)) || 1;
    visible.forEach((k, i) => {
      const up = k.c >= k.o;
      ctx.strokeStyle = ctx.fillStyle = up ? THEME.bull : THEME.bear;
      ctx.beginPath();
      ctx.moveTo(X(i), Y(k.h));
      ctx.lineTo(X(i), Y(k.l));
      ctx.stroke();

      const top = Y(Math.max(k.o, k.c));
      const hh = Math.max(1, Math.abs(Y(k.o) - Y(k.c)));
      ctx.fillRect(X(i) - bw * 0.35, top, bw * 0.7, hh);

      ctx.globalAlpha = 0.35;
      const vHeight = (k.v / vmax) * volH;
      ctx.fillRect(X(i) - bw * 0.35, H - 24 - vHeight, bw * 0.7, vHeight);
      ctx.globalAlpha = 1;
    });

    // 6. Indicators Lines (EMA / VWAP)
    const drawLine = (vals: number[], color: string, w = 1, dash: number[] = []) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.setLineDash(dash);
      ctx.beginPath();
      vals.slice(offset).forEach((v, i) => {
        if (i === 0) ctx.moveTo(X(i), Y(v));
        else ctx.lineTo(X(i), Y(v));
      });
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
    };

    const closes = aggregated.map((k) => k.c);
    if (indicators.ema) {
      drawLine(ema(closes, 9), THEME.ema9);
      drawLine(ema(closes, 21), THEME.ema21);
      drawLine(ema(closes, 50), THEME.ema50);
      drawLine(ema(closes, 200), THEME.ema200, 1.5);
    }
    if (indicators.vwap && tf !== 0) {
      const v = vwapSeries(aggregated);
      drawLine(v.map((x) => x.vwap), THEME.vwap, 1.5);
      for (const k of [1, 2, 3]) {
        drawLine(v.map((x) => x.vwap + k * x.sd), THEME.bear, 0.7, [2, 3]);
        drawLine(v.map((x) => x.vwap - k * x.sd), THEME.bull, 0.7, [2, 3]);
      }
    }

    // 7. Opening Range Breakout (ORB 15m)
    if (tf !== 0 && baseCandles.length >= 15) {
      const or = baseCandles.slice(0, 15);
      ctx.strokeStyle = THEME.orb;
      ctx.setLineDash([5, 4]);
      for (const p of [Math.max(...or.map((k) => k.h)), Math.min(...or.map((k) => k.l))]) {
        ctx.beginPath();
        ctx.moveTo(0, Y(p));
        ctx.lineTo(pw, Y(p));
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.fillStyle = THEME.orb;
      ctx.font = "10px monospace";
      ctx.textAlign = "left";
      ctx.fillText("ORB", 4, Y(Math.max(...or.map((k) => k.h))) - 3);
    }

    // 8. User Freehand Drawings
    ctx.strokeStyle = THEME.ema21;
    ctx.lineWidth = 1.2;
    for (const d of draws) {
      ctx.beginPath();
      if (d.kind === "h") {
        ctx.moveTo(0, Y(d.p));
        ctx.lineTo(pw, Y(d.p));
      } else {
        ctx.moveTo(d.a[0] * pw, Y(d.a[1]));
        ctx.lineTo(d.b[0] * pw, Y(d.b[1]));
      }
      ctx.stroke();
    }

    // 9. Right-Side Dedicated Price Scale Axis (TradingView style background)
    ctx.fillStyle = THEME.axisBg;
    ctx.fillRect(pw, 0, rightGutter, H);
    ctx.strokeStyle = THEME.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pw, 0);
    ctx.lineTo(pw, H);
    ctx.stroke();

    // 10. Right-Side Price Axis Labels (Right-aligned, never cut off)
    ctx.font = "11px monospace";
    ctx.fillStyle = THEME.text;
    ctx.textAlign = "right";
    for (let i = 0; i <= 6; i++) {
      const p = minPrice + ((maxPrice - minPrice) * i) / 6;
      const y = Y(p);
      ctx.fillText(p.toFixed(2), W - 6, y + 3);
    }

    // 11. Live LTP Dashed Trackline Across Chart
    const ly = Math.max(10, Math.min(ph, Y(currentPrice)));
    const isBull = currentPrice >= prevClose;
    ctx.strokeStyle = isBull ? THEME.bull : THEME.bear;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, ly);
    ctx.lineTo(pw, ly);
    ctx.stroke();
    ctx.setLineDash([]);

    // 12. Live LTP Badge on the Right Axis (Bold, High-Contrast Pill)
    const badgeH = 20;
    const badgeW = rightGutter - 6;
    ctx.fillStyle = isBull ? THEME.bull : THEME.bear;
    ctx.fillRect(pw + 3, ly - badgeH / 2, badgeW, badgeH);
    ctx.fillStyle = "#000000";
    ctx.font = "bold 11px monospace";
    ctx.textAlign = "center";
    ctx.fillText(currentPrice.toFixed(2), pw + 3 + badgeW / 2, ly + 4);

    // 13. Time Scale (Bottom X-Axis)
    ctx.fillStyle = THEME.text;
    ctx.textAlign = "center";
    ctx.font = "10px monospace";
    if (tf !== 0 && visible.length > 0) {
      [0, Math.floor(visible.length / 2), visible.length - 1].forEach((i) => {
        ctx.fillText(minuteLabel(visible[i].t), Math.min(pw - 30, Math.max(30, X(i))), H - 8);
      });
    }

    // 14. Interactive Crosshair & Cursor Tag
    if (hover && hover.x < pw) {
      ctx.strokeStyle = "#94a3b8";
      ctx.lineWidth = 0.8;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hover.x, 0);
      ctx.lineTo(hover.x, H - 24);
      ctx.moveTo(0, hover.y);
      ctx.lineTo(pw, hover.y);
      ctx.stroke();
      ctx.setLineDash([]);

      const hp = maxPrice - (hover.y / ph) * (maxPrice - minPrice);
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(pw + 3, hover.y - 8, badgeW, 16);
      ctx.fillStyle = "#f8fafc";
      ctx.font = "bold 10px monospace";
      ctx.textAlign = "center";
      ctx.fillText(hp.toFixed(2), pw + 3 + badgeW / 2, hover.y + 3);
    }
  }, [baseCandles, tf, indicators, draws, hover, ltp, prevClose]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const price = geo.current.max - (y / geo.current.h) * (geo.current.max - geo.current.min);
    if (tool === "h") {
      setDraws((d) => [...d, { kind: "h", p: price }]);
    } else if (tool === "t") {
      const pt: [number, number] = [x / geo.current.w, price];
      if (!pendingPoint) {
        setPendingPoint(pt);
      } else {
        setDraws((d) => [...d, { kind: "t", a: pendingPoint, b: pt }]);
        setPendingPoint(null);
      }
    }
  };


  return (
    <div
      ref={containerRef}
      className="flex flex-col h-screen w-screen bg-[#07090e] text-white font-mono p-2 sm:p-4 select-none box-border overflow-hidden"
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
          {(["1m", "3m", "5m", "15m", "1h", "D"] as const).map((t, idx) => {
            const val = [1, 3, 5, 15, 60, 0][idx];
            return (
              <button
                key={t}
                onClick={() => setTf(val)}
                className={`px-2.5 py-1 rounded border text-[11px] font-semibold transition-colors ${
                  tf === val
                    ? "bg-[#1e293b] border-emerald-500 text-[#00f0a8]"
                    : "border-[#1e293b] text-slate-400 hover:text-white hover:bg-[#161c28]"
                }`}
              >
                {t}
              </button>
            );
          })}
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

          <div className="h-4 w-[1px] bg-[#1e293b] mx-1 hidden sm:block" />

          <button
            onClick={() => setTool(tool === "h" ? "none" : "h")}
            className={`px-2 py-1 rounded border text-[11px] font-semibold transition-colors ${
              tool === "h"
                ? "bg-amber-500/20 border-amber-500 text-amber-400"
                : "border-[#1e293b] text-slate-400 hover:text-white"
            }`}
          >
            H-Line
          </button>

          <button
            onClick={() => {
              setTool(tool === "t" ? "none" : "t");
              setPendingPoint(null);
            }}
            className={`px-2 py-1 rounded border text-[11px] font-semibold transition-colors ${
              tool === "t"
                ? "bg-amber-500/20 border-amber-500 text-amber-400"
                : "border-[#1e293b] text-slate-400 hover:text-white"
            }`}
          >
            Trend
          </button>

          <button
            onClick={() => setDraws([])}
            className="px-2 py-1 rounded border border-rose-900/50 text-rose-400 hover:bg-rose-950/30 text-[11px]"
          >
            Clear
          </button>
        </div>
      </div>

      {/* Main Canvas Area */}
      <div className="flex-1 w-full min-h-0 rounded border border-[#161c28] overflow-hidden relative">
        <canvas
          ref={canvasRef}
          onClick={handleCanvasClick}
          onMouseMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setHover({ x: e.clientX - r.left, y: e.clientY - r.top });
          }}
          onMouseLeave={() => setHover(null)}
          className="w-full h-full block"
          style={{ cursor: tool !== "none" ? "crosshair" : "default" }}
        />
      </div>
    </div>
  );
}

export default InstitutionalChart;
