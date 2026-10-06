import React, { useEffect, useRef, useState, useMemo } from "react";

// ==========================================
// 1. DATA TYPES
// ==========================================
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

// ==========================================
// 2. MATH & TECHNICAL INDICATOR ALGORITHMS
// ==========================================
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
    });
  }
  return out;
}

export function minuteLabel(t: number): string {
  const m = 555 + t; // 9:15 AM offset
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

// ==========================================
// 3. COLOR PALETTE DEFINITION
// ==========================================
const THEME = {
  bg: "#07090e",
  grid: "#161c28",
  text: "#64748b",
  bull: "#00f0a8",       // Cyber neon mint green
  bear: "#ff2e63",       // Cyber neon crimson
  ema9: "#f59e0b",       // Orange
  ema21: "#0ea5e9",      // Blue
  ema50: "#a855f7",      // Purple
  ema200: "#475569",     // Slate
  vwap: "#ffffff",
  orb: "#eab308",
};

// ==========================================
// 4. MAIN STANDALONE CHART COMPONENT
// ==========================================
export interface InstitutionalChartProps {
  symbol?: string;
  ltp?: number;
  prevClose?: number;
  candles?: Candle[];
  onClose?: () => void;
}

export function InstitutionalChart({
  symbol = "NIFTY 50",
  ltp = 25120.45,
  prevClose = 25010.00,
  candles: inputCandles,
  onClose,
}: InstitutionalChartProps) {
  // Generate sample candles if none provided
  const baseCandles: Candle[] = useMemo(() => {
    if (inputCandles && inputCandles.length > 0) return inputCandles;
    let p = prevClose;
    const res: Candle[] = [];
    for (let i = 0; i < 90; i++) {
      const delta = (Math.random() - 0.48) * 15;
      const o = p;
      const c = p + delta;
      const h = Math.max(o, c) + Math.random() * 8;
      const l = Math.min(o, c) - Math.random() * 8;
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
    return res;
  }, [inputCandles, prevClose]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [tf, setTf] = useState<number>(1);
  const [indicators, setIndicators] = useState({ ema: true, vwap: true, ob: true, fvg: true });
  const [tool, setTool] = useState<DrawTool>("none");
  const [draws, setDraws] = useState<DrawItem[]>([]);
  const [pendingPoint, setPendingPoint] = useState<[number, number] | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const geo = useRef({ min: 0, max: 1, n: 1, w: 1, h: 1 });

  // Clear drawings on symbol change
  useEffect(() => setDraws([]), [symbol]);

  // Main Canvas Render Loop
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

    // 1. Clear Canvas
    ctx.fillStyle = THEME.bg;
    ctx.fillRect(0, 0, W, H);

    // 2. Aggregate timeframe & calculate geometry
    const aggregated = tf === 0 ? baseCandles : aggregate(baseCandles, tf);
    const maxBars = Math.floor((W - 65) / 6.5);
    const visible = aggregated.slice(-maxBars);
    if (!visible.length) return;

    const volH = H * 0.16;
    const ph = H - volH - 24;
    let minPrice = Math.min(...visible.map((k) => k.l));
    let maxPrice = Math.max(...visible.map((k) => k.h));
    const pad = (maxPrice - minPrice) * 0.08 || 1;
    minPrice -= pad;
    maxPrice += pad;
    const pw = W - 65;
    const bw = pw / visible.length;

    geo.current = { min: minPrice, max: maxPrice, n: visible.length, w: pw, h: ph };

    const Y = (p: number) => ((maxPrice - p) / (maxPrice - minPrice)) * ph;
    const X = (i: number) => i * bw + bw / 2;

    // 3. Grid Lines & Price Labels
    ctx.strokeStyle = THEME.grid;
    ctx.lineWidth = 1;
    ctx.font = "10px monospace";
    ctx.fillStyle = THEME.text;
    for (let i = 0; i <= 6; i++) {
      const p = minPrice + ((maxPrice - minPrice) * i) / 6;
      const y = Y(p);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(pw, y);
      ctx.stroke();
      ctx.fillText(p.toFixed(2), pw + 6, y + 3);
    }

    const offset = aggregated.length - visible.length;

    // 4. Order Blocks (OB)
    if (indicators.ob) {
      for (const ob of findOrderBlocks(aggregated)) {
        const i = ob.i - offset;
        if (i < -20) continue;
        ctx.fillStyle = ob.dir > 0 ? THEME.bull : THEME.bear;
        ctx.globalAlpha = 0.15;
        const startX = Math.max(0, X(i) - bw / 2);
        ctx.fillRect(startX, Y(ob.hi), pw - startX, Y(ob.lo) - Y(ob.hi));
        ctx.globalAlpha = 0.8;
        ctx.fillText(ob.dir > 0 ? "OB+ (Bull)" : "OB- (Bear)", Math.max(4, X(i)), Y(ob.hi) - 3);
      }
    }

    // 5. Fair Value Gaps (FVG)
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

    // 6. Candlesticks & Volume Histogram
    const vmax = Math.max(...visible.map((k) => k.v)) || 1;
    visible.forEach((k, i) => {
      const up = k.c >= k.o;
      ctx.strokeStyle = ctx.fillStyle = up ? THEME.bull : THEME.bear;

      // Wick
      ctx.beginPath();
      ctx.moveTo(X(i), Y(k.h));
      ctx.lineTo(X(i), Y(k.l));
      ctx.stroke();

      // Body
      const top = Y(Math.max(k.o, k.c));
      const hh = Math.max(1, Math.abs(Y(k.o) - Y(k.c)));
      ctx.fillRect(X(i) - bw * 0.35, top, bw * 0.7, hh);

      // Volume bar
      ctx.globalAlpha = 0.35;
      const vHeight = (k.v / vmax) * volH;
      ctx.fillRect(X(i) - bw * 0.35, H - 22 - vHeight, bw * 0.7, vHeight);
      ctx.globalAlpha = 1;
    });

    // 7. Indicators Lines (EMA / VWAP)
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

    // 8. Opening Range Breakout (ORB 15m)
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
      ctx.fillText("ORB", 4, Y(Math.max(...or.map((k) => k.h))) - 3);
    }

    // 9. User Freehand Drawings (H-Line & Trendline)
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

    // 10. Live LTP Right-Side Badge
    const currentPrice = ltp || visible[visible.length - 1].c;
    const ly = Y(currentPrice);
    ctx.fillStyle = currentPrice >= prevClose ? THEME.bull : THEME.bear;
    ctx.fillRect(pw, ly - 8, 65, 16);
    ctx.fillStyle = "#000000";
    ctx.font = "bold 10px monospace";
    ctx.fillText(currentPrice.toFixed(2), pw + 5, ly + 4);

    // 11. Time Scale (Bottom X-Axis)
    ctx.fillStyle = THEME.text;
    if (tf !== 0 && visible.length > 0) {
      [0, Math.floor(visible.length / 2), visible.length - 1].forEach((i) => {
        ctx.fillText(minuteLabel(visible[i].t), Math.min(pw - 35, X(i) - 14), H - 6);
      });
    }

    // 12. Interactive Crosshair
    if (hover) {
      ctx.strokeStyle = "#94a3b8";
      ctx.lineWidth = 0.8;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hover.x, 0);
      ctx.lineTo(hover.x, H - 20);
      ctx.moveTo(0, hover.y);
      ctx.lineTo(pw, hover.y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Crosshair price tag
      const hp = maxPrice - (hover.y / ph) * (maxPrice - minPrice);
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(pw, hover.y - 7, 65, 14);
      ctx.fillStyle = "#f8fafc";
      ctx.fillText(hp.toFixed(2), pw + 6, hover.y + 4);
    }
  }, [baseCandles, tf, indicators, draws, hover, ltp, prevClose]);

  // Click handler for drawing tools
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

  const chg = prevClose ? ((ltp - prevClose) / prevClose) * 100 : 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", width: "100%", background: THEME.bg, color: "#fff", fontFamily: "monospace", padding: "12px", boxSizing: "border-box" }}>
      {/* Top Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 18, fontWeight: "bold" }}>{symbol}</span>
          <span style={{ fontSize: 16 }}>₹{ltp.toFixed(2)}</span>
          <span style={{ color: chg >= 0 ? THEME.bull : THEME.bear }}>
            {chg >= 0 ? "+" : ""}{chg.toFixed(2)}%
          </span>
        </div>
        {onClose && (
          <button onClick={onClose} style={{ background: "transparent", border: "none", color: "#64748b", cursor: "pointer", fontSize: 18 }}>
            ✕
          </button>
        )}
      </div>

      {/* Toolbar Controls */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8, fontSize: 11 }}>
        {/* Timeframes */}
        {(["1m", "3m", "5m", "15m", "1h", "D"] as const).map((t, idx) => {
          const val = [1, 3, 5, 15, 60, 0][idx];
          return (
            <button
              key={t}
              onClick={() => setTf(val)}
              style={{
                background: tf === val ? "#1e293b" : "transparent",
                color: tf === val ? THEME.bull : "#64748b",
                border: "1px solid #1e293b",
                padding: "2px 8px",
                borderRadius: 4,
                cursor: "pointer",
              }}
            >
              {t}
            </button>
          );
        })}

        <div style={{ width: 1, height: 16, background: "#1e293b", margin: "2px 4px" }} />

        {/* Indicators */}
        {(["ema", "vwap", "ob", "fvg"] as const).map((k) => (
          <button
            key={k}
            onClick={() => setIndicators((s) => ({ ...s, [k]: !s[k] }))}
            style={{
              background: indicators[k] ? "#1e293b" : "transparent",
              color: indicators[k] ? "#38bdf8" : "#64748b",
              border: "1px solid #1e293b",
              padding: "2px 8px",
              borderRadius: 4,
              cursor: "pointer",
            }}
          >
            {k.toUpperCase()}
          </button>
        ))}

        <div style={{ width: 1, height: 16, background: "#1e293b", margin: "2px 4px" }} />

        {/* Drawing Tools */}
        <button
          onClick={() => setTool(tool === "h" ? "none" : "h")}
          style={{
            background: tool === "h" ? "#1e293b" : "transparent",
            color: tool === "h" ? "#f59e0b" : "#64748b",
            border: "1px solid #1e293b",
            padding: "2px 8px",
            borderRadius: 4,
            cursor: "pointer",
          }}
        >
          H-LINE
        </button>
        <button
          onClick={() => { setTool(tool === "t" ? "none" : "t"); setPendingPoint(null); }}
          style={{
            background: tool === "t" ? "#1e293b" : "transparent",
            color: tool === "t" ? "#f59e0b" : "#64748b",
            border: "1px solid #1e293b",
            padding: "2px 8px",
            borderRadius: 4,
            cursor: "pointer",
          }}
        >
          TREND
        </button>
        <button
          onClick={() => setDraws([])}
          style={{
            background: "transparent",
            color: "#ef4444",
            border: "1px solid #1e293b",
            padding: "2px 8px",
            borderRadius: 4,
            cursor: "pointer",
          }}
        >
          CLEAR
        </button>
      </div>

      {/* Main HTML5 Canvas */}
      <canvas
        ref={canvasRef}
        onClick={handleCanvasClick}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHover({ x: e.clientX - r.left, y: e.clientY - r.top });
        }}
        onMouseLeave={() => setHover(null)}
        style={{
          flex: 1,
          width: "100%",
          minHeight: 380,
          borderRadius: 6,
          background: THEME.bg,
          border: "1px solid #161c28",
          cursor: tool !== "none" ? "crosshair" : "default",
        }}
      />
    </div>
  );
}

export default InstitutionalChart;
