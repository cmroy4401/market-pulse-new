/**
 * MARKET TAB: Order-Block style "CAP MKTS" intraday spaghetti
 * TOP: search + breadth histogram + market avg / bullish / bearish
 * MAIN: sector labels with mini bars | all stock % lines fanning out | +/- scale | session time axis
 * Uses the same store, sector data and detail modal as before.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Search, TrendingUp, TrendingDown } from 'lucide-react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { TRACKED_STOCKS } from '../data/instruments';
import { useMarketStore, Quote, BuildupType } from '../store/useMarketStore';

type LiveStock = {
  symbol: string;
  name: string;
  sectorId: string;
  sectorName: string;
  ltp: number;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  changePct: number;
  volume: number;
  vwap: number;
  oi: number;
  oiChgPct: number;
  buildup: BuildupType;
  support1: number;
  support2: number;
  resist1: number;
  resist2: number;
  confluence: number;
};

type SectorRow = {
  id: string;
  name: string;
  changePct: number;
  up: boolean;
};

const HISTORY_MAX = 64;
const BULL = '#22c55e';
const BEAR = '#f43f5e';

function stockChange(ltp: number, prev: number) {
  if (!prev) return 0;
  return ((ltp - prev) / prev) * 100;
}

function classifyBuildup(priceChg: number, oiChg: number): BuildupType {
  if (priceChg >= 0.25 && oiChg >= 0.3) return 'Long Buildup';
  if (priceChg <= -0.25 && oiChg >= 0.3) return 'Short Buildup';
  if (priceChg >= 0.25 && oiChg <= -0.3) return 'Short Covering';
  if (priceChg <= -0.25 && oiChg <= -0.3) return 'Long Unwinding';
  if (priceChg >= 0.8) return 'Long Buildup';
  if (priceChg <= -0.8) return 'Short Buildup';
  return 'Neutral';
}

function scoreConfluence(q: Quote, change: number) {
  let s = 40;
  if (Math.abs(change) >= 0.5) s += 10;
  if (Math.abs(change) >= 1.5) s += 10;
  if (q.vwap && q.vwap > 0) {
    if (change >= 0 && q.ltp >= q.vwap) s += 12;
    if (change < 0 && q.ltp <= q.vwap) s += 12;
  }
  if ((q.volume || 0) > 0) s += 8;
  if (Math.abs(q.oiChangePct || 0) >= 0.5) s += 10;
  if (q.buildup && q.buildup !== 'Neutral') s += 10;
  return Math.min(99, s);
}

const pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
const fmt = (n: number) =>
  n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function buildupBadge(b: BuildupType) {
  if (b === 'Long Buildup') return { label: 'LONG BUILD-UP', tone: 'bull' as const };
  if (b === 'Short Buildup') return { label: 'SHORT BUILD-UP', tone: 'bear' as const };
  if (b === 'Short Covering') return { label: 'SHORT COVERING', tone: 'bull' as const };
  if (b === 'Long Unwinding') return { label: 'LONG UNWINDING', tone: 'bear' as const };
  return { label: 'NEUTRAL', tone: 'neu' as const };
}

/** More chaotic path like Order-Block (not smooth fan) */
function seedPath(currentPct: number, seed: string, n = HISTORY_MAX): number[] {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 33 + seed.charCodeAt(i)) % 1009;
  const pts: number[] = [0];
  let v = 0;
  for (let i = 1; i < n - 1; i++) {
    const t = i / (n - 1);
    const target = currentPct * t;
    const noise =
      Math.sin(t * 9 + h * 0.07) * Math.abs(currentPct) * 0.35 +
      Math.sin(t * 17 + h * 0.13) * Math.abs(currentPct) * 0.18 +
      ((h % 7) - 3) * 0.08;
    v = target * 0.7 + v * 0.3 + noise * (0.4 + t * 0.3);
    pts.push(v);
  }
  pts.push(currentPct);
  return pts;
}

function StockDetail({
  stock,
  onClose,
  onChart,
}: {
  stock: LiveStock;
  onClose: () => void;
  onChart: () => void;
}) {
  const up = stock.changePct >= 0;
  const badge = buildupBadge(stock.buildup);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = c.clientWidth;
    const h = c.clientHeight;
    c.width = w * dpr;
    c.height = h * dpr;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0a0f14';
    ctx.fillRect(0, 0, w, h);
    const path = seedPath(stock.changePct, stock.symbol, 48);
    const min = Math.min(...path, 0);
    const max = Math.max(...path, 0);
    const span = max - min || 1;
    const pad = 8;
    const y0 = pad + ((max - 0) / span) * (h - pad * 2);
    ctx.strokeStyle = 'rgba(148,163,184,0.25)';
    ctx.beginPath();
    ctx.moveTo(0, y0);
    ctx.lineTo(w, y0);
    ctx.stroke();
    ctx.beginPath();
    path.forEach((v, i) => {
      const x = (i / (path.length - 1)) * w;
      const y = pad + ((max - v) / span) * (h - pad * 2);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = up ? BULL : BEAR;
    ctx.lineWidth = 2;
    ctx.stroke();
  }, [stock, up]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center" onClick={onClose}>
      <div
        className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-emerald-500/30 bg-[#0a1018] shadow-[0_0_40px_rgba(16,185,129,0.2)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`flex items-start justify-between gap-3 border-b px-4 py-3 ${up ? 'border-emerald-500/30 bg-emerald-500/10' : 'border-rose-500/30 bg-rose-500/10'}`}>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-black tracking-wide text-white">{stock.symbol}</h2>
              <span className={`rounded px-2 py-0.5 text-[10px] font-black ${badge.tone === 'bull' ? 'bg-emerald-500/20 text-emerald-300' : badge.tone === 'bear' ? 'bg-rose-500/20 text-rose-300' : 'bg-slate-500/20 text-slate-300'}`}>
                {badge.label}
              </span>
              <span className={`rounded px-2 py-0.5 text-[10px] font-black ${up ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'}`}>
                {up ? 'BULLISH' : 'BEARISH'} {stock.confluence}
              </span>
            </div>
            <div className="mt-0.5 text-xs text-slate-400">{stock.name} · {stock.sectorName}</div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-white/5 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3 px-4 py-3">
          <div>
            <div className="text-2xl font-black text-white">₹{fmt(stock.ltp)}</div>
            <div className={`mt-0.5 flex items-center gap-1 text-sm font-bold ${up ? 'text-emerald-400' : 'text-rose-400'}`}>
              {up ? <TrendingUp className="h-4 w-4" /> : <TrendingDown className="h-4 w-4" />}
              {pct(stock.changePct)}
            </div>
          </div>
          <div className="text-right font-mono text-[11px] text-slate-300">
            <div>VWAP <b className="text-cyan-300">{fmt(stock.vwap || stock.ltp)}</b></div>
            <div>
              OI {stock.oi ? stock.oi.toLocaleString('en-IN') : '—'}{' '}
              <span className={stock.oiChgPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>({pct(stock.oiChgPct)})</span>
            </div>
          </div>
        </div>
        <div className="px-4">
          <canvas ref={canvasRef} className="h-36 w-full rounded-lg border border-white/10" />
        </div>
        <div className="mt-3 grid grid-cols-4 gap-2 px-4 text-center font-mono text-[10px]">
          {[
            ['S1', stock.support1, 'emerald'],
            ['S2', stock.support2, 'emerald'],
            ['R1', stock.resist1, 'rose'],
            ['R2', stock.resist2, 'rose'],
          ].map(([lab, val, tone]) => (
            <div key={String(lab)} className={`rounded-lg border p-2 ${tone === 'emerald' ? 'border-emerald-500/25 bg-emerald-500/10' : 'border-rose-500/25 bg-rose-500/10'}`}>
              <div className={tone === 'emerald' ? 'text-emerald-400' : 'text-rose-400'}>{lab as string}</div>
              <div className="font-bold text-white">{fmt(val as number)}</div>
            </div>
          ))}
        </div>
        <div className="flex gap-2 p-4">
          <button type="button" onClick={onChart} className="flex-1 rounded-xl bg-gradient-to-r from-emerald-600 to-cyan-600 py-2.5 text-xs font-black uppercase tracking-wider text-white">
            Open Live Chart
          </button>
          <button type="button" onClick={onClose} className="flex-1 rounded-xl border border-slate-600 bg-slate-800/80 py-2.5 text-xs font-bold uppercase text-slate-200">
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Main tab: CAP MKTS intraday spaghetti                               */
/* ------------------------------------------------------------------ */

type HitMap = {
  rows: { id: string; y0: number; y1: number }[];
  ends: { symbol: string; y: number }[];
  labelRight: number;
  plotRight: number;
};

/** Session axis labels in IST: 09:15 at the left, current time (capped at 15:30) at the right. */
function sessionTimeLabels(): string[] {
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const open = 9 * 60 + 15;
  const close = 15 * 60 + 30;
  const end = Math.min(Math.max(nowMin, open + 1), close);
  const fmtT = (m: number) => {
    const t = Math.round(m);
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  };
  return [0, 0.25, 0.5, 0.75, 1].map((f) => fmtT(open + (end - open) * f));
}

export const MarketSectorFlow: React.FC = () => {
  const quotes = useMarketStore((s) => s.quotes);
  const openChart = useMarketStore((s) => s.openChart);
  const [query, setQuery] = useState('');
  const [selectedSector, setSelectedSector] = useState<string | null>(null);
  const [detail, setDetail] = useState<LiveStock | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const histRef = useRef<HTMLCanvasElement>(null);
  const histWrapRef = useRef<HTMLDivElement>(null);
  const hitRef = useRef<HitMap>({ rows: [], ends: [], labelRight: 0, plotRight: 0 });
  const historyRef = useRef<Record<string, number[]>>({});

  const liveStocks: LiveStock[] = useMemo(() => {
    const out: LiveStock[] = [];
    for (const sec of INITIAL_SECTORS_DATA) {
      for (const st of sec.stocks) {
        const q = quotes[st.symbol];
        if (!q || !(q.ltp > 0)) continue;
        const prev = q.prevClose > 0 ? q.prevClose : q.ltp;
        const open = q.open > 0 ? q.open : prev;
        const change =
          typeof q.changePct === 'number' && q.changePct !== 0
            ? q.changePct
            : stockChange(q.ltp, prev);
        const oi = q.oi || 0;
        const oiPrev =
          q.prevOi && q.prevOi > 0
            ? q.prevOi
            : oi > 0 && q.oiChangePct != null
              ? oi / (1 + q.oiChangePct / 100)
              : oi;
        const oiChg = oiPrev > 0 ? ((oi - oiPrev) / oiPrev) * 100 : q.oiChangePct || 0;
        const buildup = q.buildup && q.buildup !== 'Neutral' ? q.buildup : classifyBuildup(change, oiChg);
        const high = q.high > 0 ? q.high : Math.max(q.ltp, open);
        const low = q.low > 0 ? q.low : Math.min(q.ltp, open);
        const span = Math.max(high - low, q.ltp * 0.004);
        out.push({
          symbol: st.symbol,
          name: st.name,
          sectorId: sec.id,
          sectorName: sec.name,
          ltp: q.ltp,
          open,
          high,
          low,
          prevClose: prev,
          changePct: change,
          volume: q.volume || 0,
          vwap: q.vwap && q.vwap > 0 ? q.vwap : (high + low + q.ltp) / 3,
          oi,
          oiChgPct: oiChg,
          buildup,
          support1: low,
          support2: low - span * 0.35,
          resist1: high,
          resist2: high + span * 0.35,
          confluence: scoreConfluence(q, change),
        });
      }
    }
    return out;
  }, [quotes]);

  // Rolling intraday % history per stock (feeds every line on the chart)
  useEffect(() => {
    const hist = historyRef.current;
    for (const s of liveStocks) {
      if (!hist[s.symbol]) hist[s.symbol] = seedPath(s.changePct, s.symbol);
      const arr = hist[s.symbol];
      const last = arr[arr.length - 1];
      if (Math.abs(last - s.changePct) > 0.015) {
        arr.push(s.changePct);
        if (arr.length > HISTORY_MAX) arr.shift();
      } else {
        arr[arr.length - 1] = s.changePct;
      }
    }
  }, [liveStocks]);

  const sectors: SectorRow[] = useMemo(() => {
    return INITIAL_SECTORS_DATA.map((sec) => {
      const stocks = liveStocks.filter((s) => s.sectorId === sec.id);
      const idxQ = sec.indexSymbol ? quotes[sec.indexSymbol] : undefined;
      let avg = 0;
      if (idxQ && idxQ.ltp > 0) {
        avg = idxQ.changePct || stockChange(idxQ.ltp, idxQ.prevClose || idxQ.ltp);
      } else if (stocks.length) {
        avg = stocks.reduce((a, s) => a + s.changePct, 0) / stocks.length;
      }
      return { id: sec.id, name: sec.name, changePct: avg, up: avg >= 0 };
    }).sort((a, b) => b.changePct - a.changePct);
  }, [liveStocks, quotes]);

  const maxSectorAbs = useMemo(
    () => Math.max(0.01, ...sectors.map((s) => Math.abs(s.changePct))),
    [sectors]
  );

  const bullCount = liveStocks.filter((s) => s.changePct >= 0).length;
  const bearCount = liveStocks.length - bullCount;
  const avgPct = liveStocks.length
    ? liveStocks.reduce((a, s) => a + s.changePct, 0) / liveStocks.length
    : 0;

  // Every tracked stock is a line; biggest movers are drawn brightest
  const chartLines = useMemo(
    () =>
      liveStocks
        .slice()
        .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
        .slice(0, 250),
    [liveStocks]
  );

  const selectedName = selectedSector ? sectors.find((s) => s.id === selectedSector)?.name ?? null : null;

  const drawChart = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const W = wrap.clientWidth;
    const H = wrap.clientHeight;
    if (W < 80 || H < 80) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(W * dpr);
    canvas.height = Math.floor(H * dpr);
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#05080d';
    ctx.fillRect(0, 0, W, H);

    const histOf = (s: LiveStock) => historyRef.current[s.symbol] || seedPath(s.changePct, s.symbol);
    const q = query.trim().toUpperCase();
    const isFocus = (s: LiveStock) =>
      (!selectedSector || s.sectorId === selectedSector) &&
      (!q || s.symbol.includes(q) || s.name.toUpperCase().includes(q));

    // Layout: sector labels | +/- scale | plot | right ranking strip
    const LBL_L = 12;
    const LBL_R = Math.min(140, W * 0.2);
    const AX_X = LBL_R + 34;
    const PL = AX_X + 8;
    const PR = Math.max(PL + 80, W - 66);
    const TOPY = 8;
    const BOTY = H - 24;
    const zeroY = (TOPY + BOTY) / 2;

    let m = 0.5;
    for (const s of chartLines) for (const v of histOf(s)) m = Math.max(m, Math.abs(v));
    m *= 1.08;
    const half = (BOTY - TOPY) / 2;
    const yOf = (v: number) => zeroY - (v / m) * half;
    const xOf = (i: number, n: number) => PL + (i / Math.max(1, n - 1)) * (PR - PL);

    // vertical time grid
    ctx.strokeStyle = 'rgba(51,65,85,0.18)';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 4; i++) {
      const x = PL + ((PR - PL) * i) / 5;
      ctx.beginPath();
      ctx.moveTo(x, TOPY);
      ctx.lineTo(x, BOTY);
      ctx.stroke();
    }

    // +/- % scale, green above zero, red below
    const step = m > 2.5 ? 1 : m > 1.2 ? 0.5 : 0.25;
    for (let v = step; v <= m; v += step) {
      for (const sg of [1, -1]) {
        const y = yOf(sg * v);
        ctx.strokeStyle = 'rgba(51,65,85,0.14)';
        ctx.beginPath();
        ctx.moveTo(PL, y);
        ctx.lineTo(PR, y);
        ctx.stroke();
      }
    }
    ctx.fillStyle = BULL;
    ctx.fillRect(AX_X, TOPY, 2, zeroY - TOPY);
    ctx.fillStyle = BEAR;
    ctx.fillRect(AX_X, zeroY, 2, BOTY - zeroY);
    ctx.font = '9px ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let v = step; v <= m; v += step) {
      for (const sg of [1, -1]) {
        const y = yOf(sg * v);
        ctx.fillStyle = sg > 0 ? BULL : BEAR;
        ctx.fillRect(AX_X - 4, y, 4, 1);
        ctx.fillText(`${sg > 0 ? '+' : '-'}${v.toFixed(step < 1 ? 2 : 0)}%`, AX_X - 7, y);
      }
    }
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('0', AX_X - 7, zeroY);

    // zero line
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = 'rgba(203,213,225,0.5)';
    ctx.beginPath();
    ctx.moveTo(PL, zeroY);
    ctx.lineTo(PR, zeroY);
    ctx.stroke();
    ctx.setLineDash([]);

    // blue reference levels: selected sector, otherwise top 3 and bottom 3
    const refSectors = selectedSector
      ? sectors.filter((s) => s.id === selectedSector)
      : [...sectors.slice(0, 3), ...sectors.slice(-3)];
    ctx.strokeStyle = 'rgba(59,130,246,0.75)';
    ctx.lineWidth = 1;
    for (const sec of refSectors) {
      const y = yOf(sec.changePct);
      ctx.beginPath();
      ctx.moveTo(PL, y);
      ctx.lineTo(PR, y);
      ctx.stroke();
    }

    // all stock lines: faint tail, brighter glowing top movers
    chartLines.forEach((s, idx) => {
      const p = histOf(s);
      const up = s.changePct >= 0;
      const focus = isFocus(s);
      const base = Math.min(0.42, 0.14 + Math.abs(s.changePct) * 0.08);
      const alpha = !focus ? 0.04 : idx < 15 ? 0.95 : base;
      ctx.save();
      if (focus && idx < 15) {
        ctx.shadowColor = up ? 'rgba(34,197,94,0.9)' : 'rgba(244,63,94,0.9)';
        ctx.shadowBlur = 6;
      }
      ctx.beginPath();
      p.forEach((v, i) => {
        const x = xOf(i, p.length);
        const y = yOf(v);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = up ? `rgba(34,197,94,${alpha})` : `rgba(244,63,94,${alpha})`;
      ctx.lineWidth = idx < 15 ? 1.5 : 0.8;
      ctx.stroke();
      ctx.restore();
    });

    // right ranking strip: each stock's current value as a tick
    ctx.fillStyle = 'rgba(15,23,42,0.45)';
    ctx.fillRect(PR, TOPY, W - PR, BOTY - TOPY);
    chartLines.forEach((s, idx) => {
      const up = s.changePct >= 0;
      const focus = isFocus(s);
      const y = yOf(s.changePct);
      const len = Math.min(W - PR - 12, 3 + Math.abs(s.changePct) * 12);
      ctx.fillStyle = up
        ? focus ? 'rgba(34,197,94,0.85)' : 'rgba(34,197,94,0.12)'
        : focus ? 'rgba(244,63,94,0.85)' : 'rgba(244,63,94,0.12)';
      ctx.fillRect(PR + 5, y - 0.75, len, 1.5);
      if (idx < 12 && focus) {
        ctx.beginPath();
        ctx.arc(PR, y, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = up ? BULL : BEAR;
        ctx.shadowColor = up ? BULL : BEAR;
        ctx.shadowBlur = 10;
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    });

    // sector labels: name, value and a mini bar per row (click to focus)
    const rowH = Math.min(24, (BOTY - TOPY) / Math.max(1, sectors.length));
    const rows: HitMap['rows'] = [];
    sectors.forEach((sec, i) => {
      const y0 = TOPY + i * rowH;
      const cy = y0 + rowH / 2;
      const up = sec.changePct >= 0;
      const color = up ? BULL : BEAR;
      const active = selectedSector === sec.id;
      if (active) {
        ctx.fillStyle = 'rgba(56,189,248,0.12)';
        ctx.fillRect(LBL_L - 6, y0, LBL_R - LBL_L + 10, rowH);
      }
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      const valTxt = pct(sec.changePct);
      ctx.font = 'bold 9.5px ui-monospace, monospace';
      const valW = ctx.measureText(valTxt).width;
      ctx.font = 'bold 9.5px ui-sans-serif, system-ui, sans-serif';
      const avail = LBL_R - LBL_L - valW - 8;
      let name = sec.name;
      if (ctx.measureText(name).width > avail) {
        while (name.length > 3 && ctx.measureText(name + '…').width > avail) name = name.slice(0, -1);
        name = name.trimEnd() + '…';
      }
      ctx.textAlign = 'left';
      ctx.fillStyle = active ? '#7dd3fc' : '#e2e8f0';
      ctx.fillText(name, LBL_L, cy - 2);
      ctx.font = 'bold 9.5px ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.fillStyle = color;
      ctx.fillText(valTxt, LBL_R, cy - 2);
      const bw = (Math.abs(sec.changePct) / maxSectorAbs) * (LBL_R - LBL_L);
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = color;
      ctx.fillRect(LBL_L, cy + 2, Math.max(2, bw), 2);
      ctx.globalAlpha = 1;
      rows.push({ id: sec.id, y0, y1: y0 + rowH });
    });

    // session time axis
    const tl = sessionTimeLabels();
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillStyle = '#64748b';
    ctx.textBaseline = 'top';
    tl.forEach((t, i) => {
      ctx.textAlign = i === 0 ? 'left' : i === tl.length - 1 ? 'right' : 'center';
      ctx.fillText(t, PL + (i / (tl.length - 1)) * (PR - PL), BOTY + 7);
    });
    ctx.strokeStyle = 'rgba(51,65,85,0.6)';
    ctx.beginPath();
    ctx.moveTo(PL, BOTY);
    ctx.lineTo(PR, BOTY);
    ctx.stroke();

    hitRef.current = {
      rows,
      ends: chartLines.map((s) => ({ symbol: s.symbol, y: yOf(s.changePct) })),
      labelRight: LBL_R,
      plotRight: PR,
    };
  }, [chartLines, sectors, selectedSector, query, maxSectorAbs]);

  const drawHist = useCallback(() => {
    const canvas = histRef.current;
    const wrap = histWrapRef.current;
    if (!canvas || !wrap) return;
    const W = wrap.clientWidth;
    const H = wrap.clientHeight;
    if (W < 60 || H < 20) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(W * dpr);
    canvas.height = Math.floor(H * dpr);
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // distribution of every stock's current % change
    const RANGE = 5;
    const BIN = 0.25;
    const nb = Math.round((RANGE * 2) / BIN);
    const counts = new Array<number>(nb).fill(0);
    for (const s of liveStocks) {
      const v = Math.min(RANGE - 0.001, Math.max(-RANGE, s.changePct));
      counts[Math.min(nb - 1, Math.floor((v + RANGE) / BIN))]++;
    }
    const mx = Math.max(1, ...counts);
    const labelH = 12;
    const plotH = H - labelH;
    const bw = W / nb;
    counts.forEach((cnt, k) => {
      const center = -RANGE + (k + 0.5) * BIN;
      const h = (cnt / mx) * (plotH - 2);
      ctx.fillStyle = center >= 0 ? 'rgba(34,197,94,0.85)' : 'rgba(244,63,94,0.85)';
      ctx.fillRect(k * bw + 1, plotH - h, Math.max(1, bw - 2), h);
    });
    ctx.setLineDash([2, 3]);
    ctx.strokeStyle = 'rgba(203,213,225,0.5)';
    ctx.beginPath();
    ctx.moveTo(W / 2, 0);
    ctx.lineTo(W / 2, plotH);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = '9px ui-monospace, monospace';
    ctx.fillStyle = '#64748b';
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    ctx.fillText(`-${RANGE}%`, 2, H);
    ctx.textAlign = 'center';
    ctx.fillText('0', W / 2, H);
    ctx.textAlign = 'right';
    ctx.fillText(`+${RANGE}%`, W - 2, H);
  }, [liveStocks]);

  const redraw = useCallback(() => {
    drawChart();
    drawHist();
  }, [drawChart, drawHist]);

  useEffect(() => {
    redraw();
    const targets = [wrapRef.current, histWrapRef.current].filter(Boolean) as HTMLElement[];
    if (typeof ResizeObserver === 'undefined' || targets.length === 0) return;
    const ro = new ResizeObserver(() => redraw());
    targets.forEach((t) => ro.observe(t));
    return () => ro.disconnect();
  }, [redraw]);

  const onCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const hit = hitRef.current;
    if (x <= hit.labelRight + 6) {
      const row = hit.rows.find((rw) => y >= rw.y0 && y < rw.y1);
      if (row) setSelectedSector((p) => (p === row.id ? null : row.id));
      return;
    }
    if (x >= hit.plotRight) {
      let nearest: { symbol: string; d: number } | null = null;
      for (const en of hit.ends) {
        const d = Math.abs(en.y - y);
        if (d <= 6 && (!nearest || d < nearest.d)) nearest = { symbol: en.symbol, d };
      }
      if (nearest) {
        const sym = nearest.symbol;
        const st = liveStocks.find((s) => s.symbol === sym);
        if (st) setDetail(st);
      }
    }
  };

  return (
    <div className="flex w-full flex-col gap-1.5 rounded-xl border border-slate-800 bg-[#05080d] p-1.5 text-slate-100 lg:h-[calc(100dvh-96px)] lg:min-h-[560px]">
      {/* TOP BAR */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-[#070c14] px-2.5 py-1.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${liveStocks.length} stocks…`}
            className="w-44 rounded-md border border-slate-700 bg-black/40 py-1.5 pl-7 pr-2 text-[11px] text-white placeholder:text-slate-500 focus:border-emerald-500/50 focus:outline-none"
          />
        </div>

        <div ref={histWrapRef} className="relative h-10 min-w-[160px] flex-1">
          <canvas ref={histRef} className="absolute inset-0 h-full w-full" />
        </div>

        <div className="flex items-center gap-2 font-mono">
          <div className="px-2 text-right">
            <div className="text-[8px] font-black uppercase tracking-wider text-slate-500">Market avg</div>
            <div className={`text-[12px] font-black ${avgPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {pct(avgPct)}
            </div>
          </div>
          <div className="rounded-md bg-emerald-500/10 px-2.5 py-1 text-right">
            <div className="text-[8px] font-black uppercase tracking-wider text-emerald-400/80">▲ Bullish</div>
            <div className="text-lg font-black leading-none text-emerald-400">{bullCount}</div>
          </div>
          <div className="rounded-md bg-rose-500/10 px-2.5 py-1 text-right">
            <div className="text-[8px] font-black uppercase tracking-wider text-rose-400/80">▼ Bearish</div>
            <div className="text-lg font-black leading-none text-rose-400">{bearCount}</div>
          </div>
        </div>
      </div>

      {/* MAIN CHART */}
      <div className="flex min-h-[460px] min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-800 bg-[#05080d] lg:min-h-0">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/80 px-2.5 py-1">
          <span className="truncate text-[9px] font-black uppercase tracking-wider text-slate-400">
            Intraday % · {selectedName ?? 'All sectors'}
          </span>
          <span className="hidden font-mono text-[9px] text-slate-600 sm:inline">
            Click a sector to focus · click a line end for details
          </span>
        </div>
        <div ref={wrapRef} className="relative min-h-0 flex-1">
          <canvas ref={canvasRef} onClick={onCanvasClick} className="absolute inset-0 h-full w-full cursor-pointer" />
        </div>
      </div>

      {detail && (
        <StockDetail
          stock={detail}
          onClose={() => setDetail(null)}
          onChart={() => {
            const matched = TRACKED_STOCKS.find((t) => t.symbol === detail.symbol);
            openChart({
              name: detail.name,
              symbol: detail.symbol,
              instrumentKey: matched?.instrumentKey,
            });
            setDetail(null);
          }}
        />
      )}
    </div>
  );
};

export default MarketSectorFlow;
