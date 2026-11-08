/**
 * MARKET TAB: "Cap Mkts" style (video-inspired)
 * TOP: bullish/bearish counters + breadth bar + search
 * LEFT: sector heat tiles | CENTER: intraday % spaghetti + ranking strip | RIGHT: bullish / bearish signal cards
 * Same data flow as before (useMarketStore quotes, INITIAL_SECTORS_DATA, StockDetail modal).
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

/* ------------------------------------------------------------------ */
/* Small presentational pieces                                         */
/* ------------------------------------------------------------------ */

function heatStyle(value: number, maxAbs: number): React.CSSProperties {
  const k = Math.min(1, Math.abs(value) / Math.max(maxAbs, 0.01));
  const rgb = value >= 0 ? '34,197,94' : '244,63,94';
  const a = 0.1 + k * 0.4;
  return {
    background: `linear-gradient(135deg, rgba(${rgb},${a.toFixed(3)}) 0%, rgba(${rgb},${(a * 0.3).toFixed(3)}) 100%)`,
    borderColor: `rgba(${rgb},${(0.2 + k * 0.5).toFixed(3)})`,
  };
}

function SectorTile({
  name,
  value,
  up,
  maxAbs,
  active,
  onClick,
}: {
  name: string;
  value: number;
  up: boolean;
  maxAbs: number;
  active: boolean;
  onClick: () => void;
}) {
  const k = Math.min(1, Math.abs(value) / Math.max(maxAbs, 0.01));
  return (
    <button
      type="button"
      onClick={onClick}
      style={heatStyle(value, maxAbs)}
      className={`relative flex h-[50px] flex-col justify-between overflow-hidden rounded-md border px-1.5 pb-2 pt-1 text-left transition-all hover:brightness-125 ${
        active ? 'ring-2 ring-cyan-400/70' : ''
      }`}
    >
      <span className="truncate text-[9px] font-black uppercase tracking-wide text-white/90">{name}</span>
      <span className={`font-mono text-[12px] font-black leading-none ${up ? 'text-emerald-300' : 'text-rose-300'}`}>
        {pct(value)}
      </span>
      <span
        className="absolute bottom-0 left-0 h-[3px] rounded-r-full"
        style={{ width: `${Math.max(8, k * 100)}%`, background: up ? BULL : BEAR }}
      />
    </button>
  );
}

function Spark({ data, up }: { data: number[]; up: boolean }) {
  const pts = data.slice(-48);
  if (pts.length < 2) return <div className="h-7" />;
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const H = 28;
  const coords = pts.map((v, i) => [(i / (pts.length - 1)) * 100, H - 2 - ((v - min) / span) * (H - 4)] as const);
  const d = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`).join(' ');
  const color = up ? BULL : BEAR;
  return (
    <svg viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" className="h-7 w-full">
      <path d={`${d} L100 ${H} L0 ${H} Z`} fill={color} fillOpacity={0.12} />
      <path d={d} fill="none" stroke={color} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function ScoreRing({ value, up }: { value: number; up: boolean }) {
  const c = up ? BULL : BEAR;
  return (
    <div
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 font-mono"
      style={{ borderColor: c, color: c, boxShadow: `0 0 10px ${c}55` }}
    >
      <span className="text-[10px] font-black leading-none">{value}</span>
    </div>
  );
}

function Level({ label, value, tone }: { label: string; value: string; tone: 'emerald' | 'rose' | 'cyan' }) {
  const cls =
    tone === 'emerald'
      ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
      : tone === 'rose'
      ? 'border-rose-500/25 bg-rose-500/10 text-rose-300'
      : 'border-cyan-500/25 bg-cyan-500/10 text-cyan-300';
  return (
    <div className={`rounded border px-1 py-0.5 text-center ${cls}`}>
      <div className="text-[7.5px] font-black uppercase opacity-80">{label}</div>
      <div className="font-mono text-[9.5px] font-bold text-white">{value}</div>
    </div>
  );
}

function SignalCard({
  stock,
  bullish,
  pick,
  data,
  onOpen,
}: {
  stock: LiveStock;
  bullish: boolean;
  pick: boolean;
  data: number[];
  onOpen: () => void;
}) {
  const badge = buildupBadge(stock.buildup);
  const textCls = bullish ? 'text-emerald-400' : 'text-rose-400';
  const badgeCls = badge.tone === 'bull' ? 'text-emerald-300' : badge.tone === 'bear' ? 'text-rose-300' : 'text-slate-400';
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`mb-1.5 w-full rounded-lg border p-2 text-left transition-all hover:brightness-125 ${
        bullish
          ? 'border-emerald-500/30 bg-gradient-to-b from-emerald-500/15 to-[#070d17]'
          : 'border-rose-500/30 bg-gradient-to-b from-rose-500/15 to-[#070d17]'
      } ${pick ? (bullish ? 'shadow-[0_0_18px_rgba(34,197,94,0.25)]' : 'shadow-[0_0_18px_rgba(244,63,94,0.25)]') : ''}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-black tracking-tight text-white">{stock.symbol}</span>
            {pick && (
              <span className="shrink-0 rounded bg-amber-400/20 px-1 text-[8px] font-black tracking-wide text-amber-300">
                PICK #1
              </span>
            )}
          </div>
          <div className={`mt-0.5 truncate text-[8.5px] font-black uppercase tracking-wider ${badgeCls}`}>
            {badge.label}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className={`font-mono text-base font-black leading-none ${textCls}`}>{pct(stock.changePct)}</div>
          <div className="mt-0.5 font-mono text-[9px] text-slate-400">₹{fmt(stock.ltp)}</div>
        </div>
      </div>

      <div className="mt-1.5 flex items-center gap-2">
        <ScoreRing value={stock.confluence} up={bullish} />
        <div className="min-w-0 flex-1">
          <Spark data={data} up={bullish} />
        </div>
      </div>

      <div className="mt-1.5 grid grid-cols-3 gap-1">
        <Level label="S1" value={fmt(stock.support1)} tone="emerald" />
        <Level label="VWAP" value={fmt(stock.vwap || stock.ltp)} tone="cyan" />
        <Level label="R1" value={fmt(stock.resist1)} tone="rose" />
      </div>
    </button>
  );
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
/* Main tab                                                            */
/* ------------------------------------------------------------------ */

export const MarketSectorFlow: React.FC = () => {
  const quotes = useMarketStore((s) => s.quotes);
  const openChart = useMarketStore((s) => s.openChart);
  const [query, setQuery] = useState('');
  const [selectedSector, setSelectedSector] = useState<string | null>(null);
  const [detail, setDetail] = useState<LiveStock | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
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

  // Keep a rolling intraday % history per stock (feeds the chart and card sparklines)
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

  // Highest-confluence name in each column gets the "PICK #1" tag
  const pickBull = useMemo(
    () => bullCards.reduce<LiveStock | null>((best, s) => (!best || s.confluence > best.confluence ? s : best), null),
    [bullCards]
  );
  const pickBear = useMemo(
    () => bearCards.reduce<LiveStock | null>((best, s) => (!best || s.confluence > best.confluence ? s : best), null),
    [bearCards]
  );

  const bullCount = liveStocks.filter((s) => s.changePct >= 0).length;
  const bearCount = liveStocks.filter((s) => s.changePct < 0).length;
  const breadthTotal = bullCount + bearCount || 1;

  const chartLines = useMemo(
    () =>
      (selectedSector ? liveStocks.filter((s) => s.sectorId === selectedSector) : liveStocks)
        .slice()
        .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
        .slice(0, 100),
    [liveStocks, selectedSector]
  );

  const chartExtremes = useMemo(
    () => ({
      hi: chartLines.length ? Math.max(...chartLines.map((s) => s.changePct)) : 0,
      lo: chartLines.length ? Math.min(...chartLines.map((s) => s.changePct)) : 0,
    }),
    [chartLines]
  );

  const drawChart = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const rw = wrap.clientWidth;
    const rh = wrap.clientHeight;
    if (rw < 20 || rh < 20) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(rw * dpr);
    canvas.height = Math.floor(rh * dpr);
    canvas.style.width = `${rw}px`;
    canvas.style.height = `${rh}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // background: deep navy vignette
    const bg = ctx.createLinearGradient(0, 0, 0, rh);
    bg.addColorStop(0, '#07101b');
    bg.addColorStop(1, '#03070c');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, rw, rh);

    const pad = 14;
    const barW = Math.min(70, rw * 0.14);
    const plotR = rw - barW;

    // grid
    ctx.strokeStyle = 'rgba(51,65,85,0.22)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 6; i++) {
      const y = (rh * i) / 6;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(plotR, y);
      ctx.stroke();
    }
    for (let i = 1; i < 8; i++) {
      const x = (plotR * i) / 8;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, rh);
      ctx.stroke();
    }

    let min = -0.5;
    let max = 0.5;
    for (const s of chartLines) {
      const path = historyRef.current[s.symbol] || seedPath(s.changePct, s.symbol);
      for (const v of path) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    const span = max - min || 1;
    const yOf = (v: number) => pad + ((max - v) / span) * (rh - pad * 2);
    const y0 = yOf(0);

    // zero line
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(148,163,184,0.45)';
    ctx.beginPath();
    ctx.moveTo(0, y0);
    ctx.lineTo(plotR, y0);
    ctx.stroke();
    ctx.setLineDash([]);

    // ranking strip on the right
    ctx.fillStyle = 'rgba(15,23,42,0.5)';
    ctx.fillRect(plotR, 0, barW, rh);
    ctx.strokeStyle = 'rgba(51,65,85,0.6)';
    ctx.beginPath();
    ctx.moveTo(plotR + 0.5, 0);
    ctx.lineTo(plotR + 0.5, rh);
    ctx.stroke();

    // spaghetti lines: faint tail, glowing top movers
    chartLines.forEach((s, idx) => {
      const path = historyRef.current[s.symbol] || seedPath(s.changePct, s.symbol);
      const up = s.changePct >= 0;
      const top = idx < 12;
      const alpha = top ? 0.92 : Math.min(0.45, 0.12 + Math.abs(s.changePct) * 0.07);
      const color = up ? `rgba(34,197,94,${alpha})` : `rgba(244,63,94,${alpha})`;
      ctx.save();
      if (top) {
        ctx.shadowColor = up ? 'rgba(34,197,94,0.8)' : 'rgba(244,63,94,0.8)';
        ctx.shadowBlur = 8;
      }
      ctx.beginPath();
      path.forEach((v, i) => {
        const x = (i / (path.length - 1)) * plotR;
        const y = yOf(v);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = color;
      ctx.lineWidth = top ? 1.6 : 0.8;
      ctx.stroke();
      ctx.restore();
    });

    // ranking bars + end dots in the strip
    chartLines.forEach((s, idx) => {
      const up = s.changePct >= 0;
      const endY = yOf(s.changePct);
      const len = Math.min(barW - 12, 6 + Math.abs(s.changePct) * 8);
      ctx.fillStyle = up ? 'rgba(34,197,94,0.85)' : 'rgba(244,63,94,0.85)';
      ctx.fillRect(plotR + 6, endY - 1.5, len, 3);
      if (idx < 12) {
        ctx.beginPath();
        ctx.arc(plotR, endY, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = up ? BULL : BEAR;
        ctx.shadowColor = up ? BULL : BEAR;
        ctx.shadowBlur = 10;
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    });

    // axis labels
    ctx.fillStyle = '#64748b';
    ctx.font = '10px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(`${max.toFixed(1)}%`, 6, 14);
    ctx.fillText('0%', 6, y0 - 4);
    ctx.fillText(`${min.toFixed(1)}%`, 6, rh - 6);
  }, [chartLines]);

  // Redraw when data/scope changes (history effect above runs first) and on resize
  useEffect(() => {
    drawChart();
    const wrap = wrapRef.current;
    if (!wrap || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => drawChart());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [drawChart]);

  const selectedName = selectedSector ? sectors.find((s) => s.id === selectedSector)?.name : null;

  return (
    <div className="flex w-full flex-col gap-1.5 rounded-xl border border-slate-800 bg-[#03070c] p-1.5 text-slate-100 lg:h-[calc(100dvh-96px)] lg:min-h-[560px] lg:overflow-hidden">
      {/* TOP BAR */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#070d17] px-3 py-2">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <div className="flex items-center gap-2">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
            </span>
            <span className="text-xs font-black tracking-[0.18em] text-white sm:text-sm">MARKET</span>
            <span className="rounded border border-slate-700 px-1.5 py-0.5 font-mono text-[9px] font-bold text-slate-400">
              CAP MKTS
            </span>
          </div>
          <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-black text-emerald-400 shadow-[0_0_12px_rgba(34,197,94,0.25)] sm:text-xs">
            BULLISH {bullCount}
          </span>
          <span className="rounded-md bg-rose-500/15 px-2 py-0.5 font-mono text-[10px] font-black text-rose-400 shadow-[0_0_12px_rgba(244,63,94,0.25)] sm:text-xs">
            BEARISH {bearCount}
          </span>
          <div className="flex h-1.5 w-24 overflow-hidden rounded-full bg-slate-800" title="Breadth">
            <div className="h-full bg-emerald-500" style={{ width: `${(bullCount / breadthTotal) * 100}%` }} />
            <div className="h-full bg-rose-500" style={{ width: `${(bearCount / breadthTotal) * 100}%` }} />
          </div>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search stocks…"
            className="w-36 rounded-md border border-slate-700 bg-black/40 py-1 pl-7 pr-2 text-[11px] text-white placeholder:text-slate-500 focus:border-emerald-500/50 focus:outline-none sm:w-52"
          />
        </div>
      </div>

      {/* BODY: stacks on mobile, 3 columns on desktop */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-1.5 lg:grid-cols-[210px_minmax(0,1fr)_280px]">
        {/* LEFT: sector heat tiles */}
        <div className="flex max-h-[320px] min-h-0 flex-col overflow-hidden rounded-lg border border-slate-800 bg-[#070d17] lg:max-h-none">
          <div className="flex shrink-0 items-center justify-between border-b border-slate-800 px-2.5 py-1.5">
            <span className="text-[9px] font-black uppercase tracking-wider text-slate-500">Sectors</span>
            <span className="font-mono text-[9px] text-slate-600">{sectors.length}</span>
          </div>
          <div className="grid min-h-0 flex-1 grid-cols-2 content-start gap-1.5 overflow-y-auto p-1.5">
            <button
              type="button"
              onClick={() => setSelectedSector(null)}
              className={`col-span-2 rounded-md border px-2 py-1.5 text-left text-[10px] font-black uppercase tracking-wider ${
                !selectedSector
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-700 text-slate-400 hover:bg-white/5'
              }`}
            >
              All sectors · {liveStocks.length} stocks
            </button>
            {sectors.map((sec) => (
              <SectorTile
                key={sec.id}
                name={sec.name}
                value={sec.changePct}
                up={sec.up}
                maxAbs={maxSectorAbs}
                active={selectedSector === sec.id}
                onClick={() => setSelectedSector((p) => (p === sec.id ? null : sec.id))}
              />
            ))}
          </div>
        </div>

        {/* CENTER: intraday % chart */}
        <div className="flex h-[320px] min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-slate-800 bg-[#03070c] lg:h-auto">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 px-2.5 py-1.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-[9px] font-black uppercase tracking-wider text-slate-400">
                Intraday % · {selectedName ?? 'All'}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2 font-mono text-[9px] font-bold">
              <span className="text-emerald-400">HI {pct(chartExtremes.hi)}</span>
              <span className="text-rose-400">LO {pct(chartExtremes.lo)}</span>
            </div>
          </div>
          <div ref={wrapRef} className="relative min-h-0 flex-1">
            <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
          </div>
          <div className="flex shrink-0 items-center justify-between border-t border-slate-800 px-2.5 py-1 font-mono text-[9px] text-slate-600">
            <span>OPEN</span>
            <span>NOW</span>
          </div>
        </div>

        {/* RIGHT: bullish / bearish signal cards */}
        <div className="grid min-h-0 grid-rows-2 gap-1.5 lg:grid-rows-2">
          <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-emerald-500/25 bg-[#070d17]">
            <div className="flex shrink-0 items-center justify-between border-b border-emerald-500/20 bg-[#070d17]/95 px-2.5 py-1.5">
              <span className="text-[9px] font-black uppercase tracking-wider text-emerald-400">Bullish</span>
              <span className="font-mono text-[9px] font-bold text-emerald-500/70">{bullCount}</span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {bullCards.map((s) => (
                <SignalCard
                  key={s.symbol}
                  stock={s}
                  bullish
                  pick={pickBull?.symbol === s.symbol}
                  data={historyRef.current[s.symbol] ?? seedPath(s.changePct, s.symbol)}
                  onOpen={() => setDetail(s)}
                />
              ))}
              {bullCards.length === 0 && <div className="py-6 text-center text-[10px] text-slate-600">No bullish stocks</div>}
            </div>
          </div>

          <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-rose-500/25 bg-[#070d17]">
            <div className="flex shrink-0 items-center justify-between border-b border-rose-500/20 bg-[#070d17]/95 px-2.5 py-1.5">
              <span className="text-[9px] font-black uppercase tracking-wider text-rose-400">Bearish</span>
              <span className="font-mono text-[9px] font-bold text-rose-500/70">{bearCount}</span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {bearCards.map((s) => (
                <SignalCard
                  key={s.symbol}
                  stock={s}
                  bullish={false}
                  pick={pickBear?.symbol === s.symbol}
                  data={historyRef.current[s.symbol] ?? seedPath(s.changePct, s.symbol)}
                  onOpen={() => setDetail(s)}
                />
              ))}
              {bearCards.length === 0 && <div className="py-6 text-center text-[10px] text-slate-600">No bearish stocks</div>}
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
