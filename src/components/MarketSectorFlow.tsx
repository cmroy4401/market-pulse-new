/**
 * MARKET TAB — Order-Block style (dense 3-pane)
 * LEFT: 22 sectors | CENTER: spaghetti % chart | RIGHT: bull/bear stock cards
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
    ctx.strokeStyle = up ? '#22c55e' : '#f43f5e';
    ctx.lineWidth = 2;
    ctx.stroke();
  }, [stock]);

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
        <div className="mt-3 grid grid-cols-4 gap-2 px-4 font-mono text-center text-[10px]">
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

export const MarketSectorFlow: React.FC = () => {
  const quotes = useMarketStore((s) => s.quotes);
  const openChart = useMarketStore((s) => s.openChart);
  const [query, setQuery] = useState('');
  const [selectedSector, setSelectedSector] = useState<string | null>(null);
  const [detail, setDetail] = useState<LiveStock | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<Record<string, number[]>>({});
  const animRef = useRef(0);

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

  const filteredStocks = useMemo(() => {
    let list = liveStocks;
    if (selectedSector) list = list.filter((s) => s.sectorId === selectedSector);
    if (query.trim()) {
      const q = query.trim().toUpperCase();
      list = list.filter((s) => s.symbol.includes(q) || s.name.toUpperCase().includes(q));
    }
    return [...list].sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  }, [liveStocks, selectedSector, query]);

  const bullCards = useMemo(
    () => filteredStocks.filter((s) => s.changePct >= 0).sort((a, b) => b.changePct - a.changePct).slice(0, 30),
    [filteredStocks]
  );
  const bearCards = useMemo(
    () => filteredStocks.filter((s) => s.changePct < 0).sort((a, b) => a.changePct - b.changePct).slice(0, 30),
    [filteredStocks]
  );

  const bullCount = liveStocks.filter((s) => s.changePct >= 0).length;
  const bearCount = liveStocks.filter((s) => s.changePct < 0).length;

  const drawChart = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rw = wrap.clientWidth;
    const rh = wrap.clientHeight;
    if (rw < 20 || rh < 20) return;
    canvas.width = rw * dpr;
    canvas.height = rh * dpr;
    canvas.style.width = `${rw}px`;
    canvas.style.height = `${rh}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#050a10';
    ctx.fillRect(0, 0, rw, rh);

    // horizontal grid
    ctx.strokeStyle = 'rgba(51,65,85,0.3)';
    for (let i = 1; i < 6; i++) {
      const y = (rh * i) / 6;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(rw, y);
      ctx.stroke();
    }

    const lines = (selectedSector
      ? liveStocks.filter((s) => s.sectorId === selectedSector)
      : liveStocks
    )
      .slice()
      .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
      .slice(0, 100);

    let min = -0.5;
    let max = 0.5;
    for (const s of lines) {
      const path = historyRef.current[s.symbol] || seedPath(s.changePct, s.symbol);
      for (const v of path) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    const pad = 10;
    const span = max - min || 1;
    const y0 = pad + ((max - 0) / span) * (rh - pad * 2);

    // zero line
    ctx.strokeStyle = 'rgba(148,163,184,0.45)';
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(0, y0);
    ctx.lineTo(rw, y0);
    ctx.stroke();
    ctx.setLineDash([]);

    // right ranking bars zone (Order-Block style strip)
    const barX = rw * 0.78;
    ctx.fillStyle = 'rgba(15,23,42,0.35)';
    ctx.fillRect(barX, 0, rw - barX, rh);

    for (const s of lines) {
      const path = historyRef.current[s.symbol] || seedPath(s.changePct, s.symbol);
      const up = s.changePct >= 0;
      ctx.beginPath();
      path.forEach((v, i) => {
        const x = (i / (path.length - 1)) * barX;
        const y = pad + ((max - v) / span) * (rh - pad * 2);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      const alpha = Math.min(0.85, 0.25 + Math.abs(s.changePct) * 0.12);
      ctx.strokeStyle = up ? `rgba(34,197,94,${alpha})` : `rgba(244,63,94,${alpha})`;
      ctx.lineWidth = Math.abs(s.changePct) > 2 ? 1.8 : Math.abs(s.changePct) > 1 ? 1.3 : 0.9;
      ctx.stroke();

      // end tick into bar zone
      const endY = pad + ((max - s.changePct) / span) * (rh - pad * 2);
      ctx.fillStyle = up ? 'rgba(34,197,94,0.7)' : 'rgba(244,63,94,0.7)';
      ctx.fillRect(barX, endY - 1, Math.min(rw - barX - 4, 8 + Math.abs(s.changePct) * 6), 2);
    }

    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText(`${max.toFixed(1)}%`, 4, 12);
    ctx.fillText('0%', 4, y0 - 3);
    ctx.fillText(`${min.toFixed(1)}%`, 4, rh - 4);
  }, [liveStocks, selectedSector]);

  useEffect(() => {
    const loop = () => {
      drawChart();
      animRef.current = requestAnimationFrame(loop);
    };
    animRef.current = requestAnimationFrame(loop);
    window.addEventListener('resize', drawChart);
    return () => {
      cancelAnimationFrame(animRef.current);
      window.removeEventListener('resize', drawChart);
    };
  }, [drawChart]);

  return (
    <div className="flex h-[calc(100dvh-96px)] min-h-[520px] w-full flex-col gap-1.5 overflow-hidden rounded-xl border border-slate-700/60 bg-[#050a10] p-1.5 text-slate-100">
      {/* Top */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-700/50 bg-[#0a1018] px-2.5 py-1.5">
        <div className="flex items-center gap-2 sm:gap-3">
          <span className="text-xs font-black tracking-wide text-white sm:text-sm">SECTOR FLOW</span>
          <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-400 sm:text-xs">
            BULLISH {bullCount}
          </span>
          <span className="rounded bg-rose-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-rose-400 sm:text-xs">
            BEARISH {bearCount}
          </span>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search stocks…"
            className="w-36 rounded-md border border-slate-700 bg-black/40 py-1 pl-7 pr-2 text-[11px] text-white placeholder:text-slate-500 focus:border-emerald-500/50 focus:outline-none sm:w-48"
          />
        </div>
      </div>

      {/*
        ALWAYS horizontal 3-pane on sm+ ; on mobile horizontal scroll so
        left | chart | right stay side-by-side like Order-Block
      */}
      <div className="flex min-h-0 flex-1 gap-1.5 overflow-x-auto">
        {/* LEFT — sectors (fixed width) */}
        <div className="flex w-[140px] shrink-0 flex-col overflow-hidden rounded-lg border border-slate-700/50 bg-[#0a1018] sm:w-[160px]">
          <div className="shrink-0 border-b border-slate-700/50 px-2 py-1 text-[9px] font-black uppercase tracking-wider text-slate-500">
            22 Sectors
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <button
              type="button"
              onClick={() => setSelectedSector(null)}
              className={`flex w-full items-center justify-between px-2 py-1 text-left text-[10px] font-bold ${
                !selectedSector ? 'bg-emerald-500/15 text-emerald-300' : 'text-slate-400 hover:bg-white/5'
              }`}
            >
              ALL
            </button>
            {sectors.map((sec) => (
              <button
                key={sec.id}
                type="button"
                onClick={() => setSelectedSector((p) => (p === sec.id ? null : sec.id))}
                className={`flex w-full items-center justify-between gap-1 border-b border-slate-800/80 px-2 py-1 text-left text-[10px] ${
                  selectedSector === sec.id ? 'bg-cyan-500/10' : 'hover:bg-white/5'
                }`}
              >
                <span className="truncate font-semibold text-slate-200">{sec.name}</span>
                <span className={`shrink-0 font-mono text-[10px] font-bold ${sec.up ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {pct(sec.changePct)}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* CENTER — chart (flex grow, min width) */}
        <div className="flex min-h-0 min-w-[280px] flex-1 flex-col overflow-hidden rounded-lg border border-slate-700/50 bg-[#050a10]">
          <div className="flex shrink-0 items-center justify-between border-b border-slate-700/50 px-2 py-1">
            <span className="text-[9px] font-black uppercase tracking-wider text-slate-500">
              Intraday % {selectedSector ? `· ${sectors.find((s) => s.id === selectedSector)?.name}` : '· ALL'}
            </span>
            <span className="font-mono text-[9px] text-slate-600">open → now</span>
          </div>
          <div ref={wrapRef} className="relative min-h-0 flex-1">
            <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
          </div>
        </div>

        {/* RIGHT — stocks (fixed width, two stacks) */}
        <div className="flex w-[200px] shrink-0 flex-col gap-1 overflow-hidden sm:w-[240px] md:w-[280px]">
          <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-emerald-500/25 bg-[#0a1018]">
            <div className="sticky top-0 z-10 border-b border-emerald-500/20 bg-[#0a1018]/95 px-2 py-1 text-[9px] font-black uppercase tracking-wider text-emerald-400">
              Long / Bullish
            </div>
            <div className="p-1">
              {bullCards.map((s) => {
                const b = buildupBadge(s.buildup);
                return (
                  <button
                    key={s.symbol}
                    type="button"
                    onClick={() => setDetail(s)}
                    className="mb-1 flex w-full items-center justify-between gap-1 rounded border border-emerald-500/20 bg-emerald-500/5 px-1.5 py-1 text-left hover:border-emerald-400/50"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[10px] font-black text-white">{s.symbol}</div>
                      <div className="truncate text-[8px] font-bold text-emerald-500/70">{b.label}</div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-mono text-[10px] font-bold text-emerald-400">{pct(s.changePct)}</div>
                      <div className="font-mono text-[8px] text-slate-500">₹{fmt(s.ltp)}</div>
                    </div>
                  </button>
                );
              })}
              {bullCards.length === 0 && <div className="py-4 text-center text-[10px] text-slate-600">—</div>}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-rose-500/25 bg-[#0a1018]">
            <div className="sticky top-0 z-10 border-b border-rose-500/20 bg-[#0a1018]/95 px-2 py-1 text-[9px] font-black uppercase tracking-wider text-rose-400">
              Short / Bearish
            </div>
            <div className="p-1">
              {bearCards.map((s) => {
                const b = buildupBadge(s.buildup);
                return (
                  <button
                    key={s.symbol}
                    type="button"
                    onClick={() => setDetail(s)}
                    className="mb-1 flex w-full items-center justify-between gap-1 rounded border border-rose-500/20 bg-rose-500/5 px-1.5 py-1 text-left hover:border-rose-400/50"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[10px] font-black text-white">{s.symbol}</div>
                      <div className="truncate text-[8px] font-bold text-rose-500/70">{b.label}</div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-mono text-[10px] font-bold text-rose-400">{pct(s.changePct)}</div>
                      <div className="font-mono text-[8px] text-slate-500">₹{fmt(s.ltp)}</div>
                    </div>
                  </button>
                );
              })}
              {bearCards.length === 0 && <div className="py-4 text-center text-[10px] text-slate-600">—</div>}
            </div>
          </div>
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
