import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import { X, RefreshCw } from 'lucide-react';
import { useMarketStore } from '../store/useMarketStore';
import { TRACKED_INDICES, TRACKED_SECTOR_INDICES, TRACKED_STOCKS } from '../data/instruments';

// ─── Types ───────────────────────────────────────────────────────────────────

type Candle = {
  t: number; // unix seconds
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
};

type Resolution = '1m' | '3m' | '5m' | '15m' | '1h' | 'D';
type Draw = { kind: 'h'; p: number } | { kind: 't'; a: [number, number]; b: [number, number] };

// ─── Colors (emerald / rose theme) ───────────────────────────────────────────

const BULL = '#10b981';
const BEAR = '#f43f5e';
const WARN = '#f59e0b';
const INFO = '#38bdf8';
const GRID = 'rgba(51, 65, 85, 0.55)';
const MUTED = '#94a3b8';
const FG = '#e2e8f0';
const BG = '#0a0f1a';
const CHART5 = '#a78bfa';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function aggregate(src: Candle[], tfMinutes: number): Candle[] {
  if (tfMinutes <= 1 || src.length === 0) return src;
  const bucketSec = tfMinutes * 60;
  const out: Candle[] = [];
  let cur: Candle | null = null;
  for (const k of src) {
    const bt = Math.floor(k.t / bucketSec) * bucketSec;
    if (!cur || cur.t !== bt) {
      if (cur) out.push(cur);
      cur = { t: bt, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v };
    } else {
      cur.h = Math.max(cur.h, k.h);
      cur.l = Math.min(cur.l, k.l);
      cur.c = k.c;
      cur.v += k.v;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function ema(closes: number[], period: number): number[] {
  const out = new Array(closes.length).fill(NaN);
  if (closes.length < period) return out;
  const k = 2 / (period + 1);
  let prev = 0;
  for (let i = 0; i < period; i++) prev += closes[i];
  prev /= period;
  out[period - 1] = prev;
  for (let i = period; i < closes.length; i++) {
    prev = closes[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function findFVGs(candles: Candle[]): Array<{ i: number; hi: number; lo: number; dir: number }> {
  const res: Array<{ i: number; hi: number; lo: number; dir: number }> = [];
  for (let i = 2; i < candles.length; i++) {
    const a = candles[i - 2];
    const c = candles[i];
    if (c.l > a.h) res.push({ i, hi: c.l, lo: a.h, dir: 1 });
    if (c.h < a.l) res.push({ i, hi: a.l, lo: c.h, dir: -1 });
  }
  return res;
}

function findOrderBlocks(candles: Candle[]): Array<{ i: number; hi: number; lo: number; dir: number }> {
  const res: Array<{ i: number; hi: number; lo: number; dir: number }> = [];
  if (candles.length < 8) return res;
  for (let i = 3; i < candles.length - 2; i++) {
    const c = candles[i];
    const body = Math.abs(c.c - c.o);
    if (body <= 0) continue;
    const next1 = candles[i + 1];
    const next2 = candles[i + 2];
    const range = Math.max(c.h - c.l, 0.01);
    const isRed = c.c < c.o;
    const isGreen = c.c > c.o;
    if (isRed && next2.h - c.l > range * 2.2 && next1.c > c.o) {
      res.push({ i, hi: Math.max(c.o, c.c), lo: Math.min(c.o, c.c), dir: 1 });
    }
    if (isGreen && c.h - next2.l > range * 2.2 && next1.c < c.o) {
      res.push({ i, hi: Math.max(c.o, c.c), lo: Math.min(c.o, c.c), dir: -1 });
    }
  }
  return res;
}

function vwapSeries(candles: Candle[]): Array<{ vwap: number; sd: number }> {
  const out: Array<{ vwap: number; sd: number }> = [];
  let cumPV = 0;
  let cumV = 0;
  let cumPV2 = 0;
  for (const k of candles) {
    const typical = (k.h + k.l + k.c) / 3;
    const vol = k.v || 1;
    cumPV += typical * vol;
    cumV += vol;
    cumPV2 += typical * typical * vol;
    const vwap = cumV > 0 ? cumPV / cumV : typical;
    const variance = cumV > 0 ? cumPV2 / cumV - vwap * vwap : 0;
    const sd = Math.sqrt(Math.max(0, variance));
    out.push({ vwap, sd });
  }
  return out;
}

function minuteLabel(t: number): string {
  const d = new Date(t * 1000);
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function fmt(n: number): string {
  if (n >= 1000) return n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return n.toFixed(2);
}

function pct(n: number): string {
  return `\( {n >= 0 ? '+' : ''} \){n.toFixed(2)}%`;
}

// ─── Component ───────────────────────────────────────────────────────────────

const TFS: Array<[string, Resolution]> = [
  ['1m', '1m'],
  ['3m', '3m'],
  ['5m', '5m'],
  ['15m', '15m'],
  ['1h', '1h'],
  ['D', 'D'],
];

export const StockChartDrawer: React.FC = () => {
  const activeChart = useMarketStore((s) => s.activeChart);
  const closeChart = useMarketStore((s) => s.closeChart);
  const quotes = useMarketStore((s) => s.quotes);

  const [tf, setTf] = useState<Resolution>('5m');
  const [ind, setInd] = useState({ ema: true, vwap: true, ob: true, fvg: true, orb: true });
  const [tool, setTool] = useState<'none' | 'h' | 't'>('none');
  const [draws, setDraws] = useState<Draw[]>([]);
  const [pending, setPending] = useState<[number, number] | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const geo = useRef({ min: 0, max: 1, n: 1, w: 1, h: 1, left: 0 });

  const { instrumentKey, displayName, quoteKey } = useMemo(() => {
    if (!activeChart) return { instrumentKey: '', displayName: '', quoteKey: '' };

    const raw = (activeChart.symbol || '').toUpperCase().trim();
    const clean = raw.replace(/^(NSE|BSE):/, '');
    const anyItem = activeChart as any;

    const all = [...TRACKED_INDICES, ...TRACKED_SECTOR_INDICES, ...TRACKED_STOCKS];
    const found = all.find(
      (item) =>
        item.symbol.toUpperCase() === clean ||
        item.instrumentKey === anyItem.instrumentKey ||
        item.name.toUpperCase() === (activeChart.name || '').toUpperCase()
    );

    const key =
      anyItem.instrumentKey ||
      found?.instrumentKey ||
      (anyItem.isIndex ? `NSE_INDEX|\( {clean}` : `NSE_EQ| \){clean}`);

    return {
      instrumentKey: key,
      displayName: activeChart.name || found?.name || clean,
      quoteKey: found?.symbol || clean,
    };
  }, [activeChart]);

  const liveQuote = quotes[quoteKey] || quotes[activeChart?.symbol || ''] || null;
  const ltp = liveQuote?.ltp ?? (candles.length ? candles[candles.length - 1].c : 0);
  const prevClose = liveQuote?.prevClose ?? (candles.length ? candles[0].o : ltp);
  const chg = prevClose > 0 ? ((ltp - prevClose) / prevClose) * 100 : 0;

  useEffect(() => {
    if (!activeChart || !instrumentKey) return;

    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    setDraws([]);
    setPending(null);

    const fetchCandles = async () => {
      try {
        const today = new Date();
        const toDate = today.toISOString().split('T')[0];
        const past = new Date();
        past.setDate(past.getDate() - (tf === 'D' ? 250 : 10));
        const fromDate = past.toISOString().split('T')[0];

        const encodedKey = encodeURIComponent(instrumentKey);
        let apiInterval = '1minute';
        if (tf === 'D') apiInterval = 'day';
        else if (tf === '1h') apiInterval = '30minute';

        const url = `https://api.upstox.com/v2/historical-candle/\( {encodedKey}/ \){apiInterval}/\( {toDate}/ \){fromDate}`;
        const res = await fetch(url, { headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        const raw = json?.data?.candles || [];

        if (cancelled) return;

        if (!raw.length) {
          setErrorMsg('No historical data for this timeframe.');
          setCandles([]);
          setLoading(false);
          return;
        }

        let formatted: Candle[] = raw
          .slice()
          .reverse()
          .map((c: any) => ({
            t: Math.floor(new Date(c[0]).getTime() / 1000),
            o: Number(c[1]),
            h: Number(c[2]),
            l: Number(c[3]),
            c: Number(c[4]),
            v: Number(c[5] || 0),
          }));

        if (tf === '3m') formatted = aggregate(formatted, 3);
        else if (tf === '5m') formatted = aggregate(formatted, 5);
        else if (tf === '15m') formatted = aggregate(formatted, 15);
        else if (tf === '1h') formatted = aggregate(formatted, 60);

        setCandles(formatted);
        setLoading(false);
      } catch (err: any) {
        if (cancelled) return;
        console.warn('[StockChartDrawer] fetch error', err);
        setErrorMsg('Unable to load chart data. Check network / instrument key.');
        setCandles([]);
        setLoading(false);
      }
    };

    fetchCandles();
    return () => {
      cancelled = true;
    };
  }, [activeChart, instrumentKey, tf, refreshKey]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !candles.length) return;

    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    if (W <= 0 || H <= 0) return;

    cv.width = W * dpr;
    cv.height = H * dpr;
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const maxBars = Math.floor((W - 64) / 5);
    const c = candles.slice(-maxBars);
    if (!c.length) return;

    const volH = H * 0.15;
    const ph = H - volH - 22;
    let min = Math.min(...c.map((k) => k.l));
    let max = Math.max(...c.map((k) => k.h));
    const pad = (max - min) * 0.08 || 1;
    min -= pad;
    max += pad;

    const pw = W - 64;
    const bw = pw / c.length;
    geo.current = { min, max, n: c.length, w: pw, h: ph, left: 0 };

    const Y = (p: number) => ((max - p) / (max - min)) * ph;
    const X = (i: number) => i * bw + bw / 2;
    const offset = candles.length - c.length;

    // Grid
    ctx.strokeStyle = GRID;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1;
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = MUTED;
    for (let i = 0; i <= 6; i++) {
      const p = min + ((max - min) * i) / 6;
      const y = Y(p);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(pw, y);
      ctx.stroke();
      ctx.fillText(p.toFixed(2), pw + 4, y + 3);
    }
    ctx.globalAlpha = 1;

    // Order Blocks
    if (ind.ob) {
      for (const ob of findOrderBlocks(candles)) {
        const i = ob.i - offset;
        if (i < -20) continue;
        ctx.fillStyle = ob.dir > 0 ? BULL : BEAR;
        ctx.globalAlpha = 0.12;
        const x0 = Math.max(0, X(i) - bw / 2);
        ctx.fillRect(x0, Y(ob.hi), pw - x0, Y(ob.lo) - Y(ob.hi));
        ctx.globalAlpha = 0.85;
        ctx.fillText(ob.dir > 0 ? 'OB+' : 'OB−', Math.max(2, X(i)), Y(ob.hi) - 2);
      }
    }

    // FVGs
    if (ind.fvg) {
      for (const f of findFVGs(candles)) {
        const i = f.i - offset;
        if (i < 0) continue;
        ctx.strokeStyle = f.dir > 0 ? BULL : BEAR;
        ctx.globalAlpha = 0.5;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(X(Math.max(0, i - 2)), Y(f.hi), pw - X(Math.max(0, i - 2)), Y(f.lo) - Y(f.hi));
        ctx.setLineDash([]);
      }
    }
    ctx.globalAlpha = 1;

    // Candles + Volume
    const vmax = Math.max(...c.map((k) => k.v)) || 1;
    c.forEach((k, i) => {
      const up = k.c >= k.o;
      ctx.strokeStyle = ctx.fillStyle = up ? BULL : BEAR;
      ctx.beginPath();
      ctx.moveTo(X(i), Y(k.h));
      ctx.lineTo(X(i), Y(k.l));
      ctx.stroke();
      const top = Y(Math.max(k.o, k.c));
      const hh = Math.max(1, Math.abs(Y(k.o) - Y(k.c)));
      ctx.fillRect(X(i) - bw * 0.35, top, bw * 0.7, hh);
      ctx.globalAlpha = 0.35;
      ctx.fillRect(X(i) - bw * 0.35, H - 20 - (k.v / vmax) * volH, bw * 0.7, (k.v / vmax) * volH);
      ctx.globalAlpha = 1;
    });

    const line = (vals: number[], color: string, w = 1, dash: number[] = []) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.setLineDash(dash);
      ctx.beginPath();
      let started = false;
      vals.slice(offset).forEach((v, i) => {
        if (v == null || Number.isNaN(v)) return;
        if (!started) {
          ctx.moveTo(X(i), Y(v));
          started = true;
        } else {
          ctx.lineTo(X(i), Y(v));
        }
      });
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
    };

    const closes = candles.map((k) => k.c);

    if (ind.ema) {
      line(ema(closes, 9), WARN);
      line(ema(closes, 21), INFO);
      line(ema(closes, 50), CHART5);
      line(ema(closes, 200), MUTED, 1.4);
    }

    if (ind.vwap && tf !== 'D') {
      const v = vwapSeries(candles);
      line(v.map((x) => x.vwap), FG, 1.4);
      for (const k of [1, 2, 3]) {
        line(v.map((x) => x.vwap + k * x.sd), BEAR, 0.7, [2, 3]);
        line(v.map((x) => x.vwap - k * x.sd), BULL, 0.7, [2, 3]);
      }
    }

    if (ind.orb && tf !== 'D' && candles.length > 15) {
      const orBars = candles.slice(0, Math.min(15, candles.length));
      const orHigh = Math.max(...orBars.map((k) => k.h));
      const orLow = Math.min(...orBars.map((k) => k.l));
      ctx.strokeStyle = WARN;
      ctx.setLineDash([6, 4]);
      for (const p of [orHigh, orLow]) {
        ctx.beginPath();
        ctx.moveTo(0, Y(p));
        ctx.lineTo(pw, Y(p));
      }
      ctx.setLineDash([]);
      ctx.fillStyle = WARN;
      ctx.fillText('ORB', 2, Y(orHigh) - 2);
    }

    // Drawings
    ctx.strokeStyle = INFO;
    ctx.lineWidth = 1.2;
    for (const d of draws) {
      ctx.beginPath();
      if (d.kind === 'h') {
        ctx.moveTo(0, Y(d.p));
        ctx.lineTo(pw, Y(d.p));
      } else {
        ctx.moveTo(d.a[0] * pw, Y(d.a[1]));
        ctx.lineTo(d.b[0] * pw, Y(d.b[1]));
      }
      ctx.stroke();
    }

    // LTP tag
    if (ltp > 0) {
      const ly = Y(ltp);
      ctx.fillStyle = ltp >= prevClose ? BULL : BEAR;
      ctx.fillRect(pw, ly - 7, 60, 14);
      ctx.fillStyle = BG;
      ctx.fillText(ltp.toFixed(2), pw + 4, ly + 3);
    }

    // Time axis
    ctx.fillStyle = MUTED;
    if (tf !== 'D') {
      [0, Math.floor(c.length / 2), c.length - 1].forEach((i) => {
        ctx.fillText(minuteLabel(c[i].t), Math.min(pw - 40, X(i) - 12), H - 6);
      });
    } else {
      [0, Math.floor(c.length / 2), c.length - 1].forEach((i) => {
        const d = new Date(c[i].t * 1000);
        ctx.fillText(`\( {d.getDate()}/ \){d.getMonth() + 1}`, Math.min(pw - 30, X(i) - 10), H - 6);
      });
    }

    // Crosshair
    if (hover) {
      ctx.strokeStyle = MUTED;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(hover.x, 0);
      ctx.lineTo(hover.x, H);
      ctx.moveTo(0, hover.y);
      ctx.lineTo(pw, hover.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [candles, tf, ind, draws, hover, ltp, prevClose]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ro = new ResizeObserver(() => {
      setHover((h) => (h ? { ...h } : null));
    });
    ro.observe(cv);
    return () => ro.disconnect();
  }, []);

  const priceAt = useCallback((y: number) => {
    const g = geo.current;
    return g.max - (y / g.h) * (g.max - g.min);
  }, []);

  const onClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (tool === 'none') return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const p = priceAt(y);
    if (tool === 'h') {
      setDraws((d) => [...d, { kind: 'h', p }]);
    } else if (tool === 't') {
      const pt: [number, number] = [x / geo.current.w, p];
      if (!pending) setPending(pt);
      else {
        setDraws((d) => [...d, { kind: 't', a: pending, b: pt }]);
        setPending(null);
      }
    }
  };

  const btn = (on: boolean) =>
    `rounded-sm border px-2 py-0.5 font-mono text-[10px] transition-colors ${
      on
        ? 'border-emerald-500 text-emerald-400 bg-emerald-500/10'
        : 'border-slate-700 text-slate-400 hover:border-slate-500'
    }`;

  if (!activeChart) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm"
      onClick={() => closeChart()}
    >
      <div
        className="flex h-full w-full max-w-4xl flex-col border-l border-slate-800 bg-[#0a0f1a] p-3 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="mb-2 flex flex-wrap items-center gap-2 font-mono">
          <span className="font-sans text-lg font-bold text-white">{displayName}</span>
          <span className="text-sm text-slate-200">₹{fmt(ltp)}</span>
          <span className={`text-sm ${chg >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {pct(chg)}
          </span>
          <button
            onClick={() => setRefreshKey((k) => k + 1)}
            className="ml-1 rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-emerald-400"
            title="Refresh"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            aria-label="Close chart"
            onClick={() => closeChart()}
            className="ml-auto rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="mb-2 flex flex-wrap items-center gap-1">
          {TFS.map(([label, v]) => (
            <button key={label} onClick={() => setTf(v)} className={btn(tf === v)}>
              {label}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-slate-700" />
          {(['ema', 'vwap', 'ob', 'fvg', 'orb'] as const).map((k) => (
            <button
              key={k}
              onClick={() => setInd((s) => ({ ...s, [k]: !s[k] }))}
              className={btn(ind[k])}
            >
              {k.toUpperCase()}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-slate-700" />
          <button
            onClick={() => setTool(tool === 'h' ? 'none' : 'h')}
            className={btn(tool === 'h')}
          >
            H-LINE
          </button>
          <button
            onClick={() => {
              setTool(tool === 't' ? 'none' : 't');
              setPending(null);
            }}
            className={btn(tool === 't')}
          >
            TREND
          </button>
          <button onClick={() => setDraws([])} className={btn(false)}>
            CLEAR
          </button>
        </div>

        {/* Canvas */}
        <div className="relative min-h-0 flex-1 rounded border border-slate-800 bg-[#03060c]">
          {loading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#03060c]/80 text-sm text-slate-400">
              Loading {tf} candles…
            </div>
          )}
          {errorMsg && !loading && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[#03060c]/90 p-4 text-center text-sm text-rose-400">
              <p>{errorMsg}</p>
              <button
                onClick={() => setRefreshKey((k) => k + 1)}
                className="rounded border border-slate-600 px-3 py-1 text-slate-300 hover:border-emerald-500 hover:text-emerald-400"
              >
                Retry
              </button>
            </div>
          )}
          <canvas
            ref={canvasRef}
            onClick={onClick}
            onMouseMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setHover({ x: e.clientX - r.left, y: e.clientY - r.top });
            }}
            onMouseLeave={() => setHover(null)}
            className={`h-full w-full min-h-[360px] ${tool !== 'none' ? 'cursor-crosshair' : ''}`}
          />
        </div>

        {/* Legend */}
        <div className="mt-2 flex flex-wrap gap-3 font-mono text-[10px] text-slate-500">
          <span className="flex items-center gap-1">
            <span className="inline-block h-1.5 w-3 rounded-sm bg-amber-500" /> EMA9
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-1.5 w-3 rounded-sm bg-sky-400" /> EMA21
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-1.5 w-3 rounded-sm bg-violet-400" /> EMA50
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-1.5 w-3 rounded-sm bg-slate-400" /> EMA200
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-1.5 w-3 rounded-sm bg-white" /> VWAP
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-1.5 w-3 rounded-sm bg-amber-500/80" /> ORB
          </span>
          <span className="ml-auto text-slate-600">
            Canvas chart · no TradingView / lightweight-charts
          </span>
        </div>
      </div>
    </div>
  );
};

export default StockChartDrawer;
