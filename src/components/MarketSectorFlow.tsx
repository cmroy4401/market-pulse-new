/**
 * MARKET TAB
 * LEFT : top bar (search, breadth, counters) · sector intraday lines · gainers grid · losers grid
 * RIGHT: top 4 gainers + top 4 losers with details
 * Hover any stock (chart line, tile or card) to see its details; click to open the live chart.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search, TrendingUp, TrendingDown } from 'lucide-react';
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

type Line = { stock: LiveStock; pts: number[]; focus: boolean };

type HitMap = {
  rows: { id: string; y0: number; y1: number }[];
  lines: Line[];
  yOf: ((v: number) => number) | null;
  labelRight: number;
  plotLeft: number;
  plotRight: number;
};

type HoverState = { stock: LiveStock; x: number; y: number };

const HISTORY_MAX = 64;
const BULL = '#19E58C';
const BEAR = '#FF4D67';
const LIST_CAP = 80;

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

const toneClass = (tone: 'bull' | 'bear' | 'neu') =>
  tone === 'bull' ? 'bg-emerald-500/20 text-emerald-300' : tone === 'bear' ? 'bg-rose-500/20 text-rose-300' : 'bg-slate-500/20 text-[#C5CEDB]';

/** Seeded intraday-looking path used until real history builds up */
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

/* ------------------------------------------------------------------ */
/* Small pieces                                                        */
/* ------------------------------------------------------------------ */

function Spark({ pts, up, className = '' }: { pts: number[]; up: boolean; className?: string }) {
  if (pts.length < 2) return null;
  const w = 100;
  const h = 40;
  const min = Math.min(...pts, 0);
  const max = Math.max(...pts, 0);
  const span = max - min || 1;
  const d = pts
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${((i / (pts.length - 1)) * w).toFixed(2)},${(h - ((v - min) / span) * h).toFixed(2)}`)
    .join(' ');
  const zeroY = h - ((0 - min) / span) * h;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className={`h-full w-full ${className}`}>
      <line x1={0} x2={w} y1={zeroY} y2={zeroY} stroke="rgba(148,163,184,0.3)" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
      <path d={d} fill="none" stroke={up ? BULL : BEAR} strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Level({ lab, v, tone }: { lab: string; v: number; tone: 'emerald' | 'rose' }) {
  return (
    <div
      className={`rounded-md px-1 py-1 text-center ring-1 ${
        tone === 'emerald' ? 'bg-[#19E58C]/10 ring-[#19E58C]/20' : 'bg-[#FF4D67]/10 ring-[#FF4D67]/20'
      }`}
    >
      <div className={`text-[8px] font-black ${tone === 'emerald' ? 'text-[#19E58C]' : 'text-[#FF4D67]'}`}>{lab}</div>
      <div className="font-mono text-[10px] font-bold text-white">{fmt(v)}</div>
    </div>
  );
}

const cardTone = (up: boolean) =>
  up
    ? 'border-[#19E58C]/25 bg-gradient-to-br from-[#0B2E22] via-[#0A1F19] to-[#0D1118] shadow-[0_0_28px_-10px_rgba(25,229,140,0.55)]'
    : 'border-[#FF4D67]/25 bg-gradient-to-br from-[#2E0F18] via-[#1E0C13] to-[#0D1118] shadow-[0_0_28px_-10px_rgba(255,77,103,0.55)]';

/** Floating details shown while the cursor is over a stock */
function HoverCard({ stock, pts, x, y }: { stock: LiveStock; pts: number[]; x: number; y: number }) {
  const up = stock.changePct >= 0;
  const badge = buildupBadge(stock.buildup);
  const W = 296;
  const H = 360;
  const left = Math.max(8, Math.min(x + 18, window.innerWidth - W - 8));
  const top = Math.max(8, Math.min(y + 18, window.innerHeight - H - 8));
  return (
    <div
      className={`pointer-events-none fixed z-[60] w-[296px] overflow-hidden rounded-2xl border p-3.5 font-mono backdrop-blur ${cardTone(up)}`}
      style={{ left, top }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/5 text-[11px] font-black text-white ring-1 ring-white/10">
            {stock.symbol.slice(0, 2)}
          </div>
          <div className="min-w-0">
            <div className="text-[14px] font-black text-white">{stock.symbol}</div>
            <div className="truncate font-sans text-[10px] text-[#8A96A8]">{stock.name} · {stock.sectorName}</div>
          </div>
        </div>
        <span className={`rounded-md px-2 py-1 text-[9px] font-black tracking-wider ${up ? 'bg-[#19E58C]/15 text-[#19E58C]' : 'bg-[#FF4D67]/15 text-[#FF4D67]'}`}>
          {up ? 'BULLISH' : 'BEARISH'} {stock.confluence}
        </span>
      </div>

      <div className="mt-3 flex items-end justify-between">
        <div className="text-[30px] font-black leading-none" style={{ color: up ? BULL : BEAR }}>{pct(stock.changePct)}</div>
        <div className="text-right text-[10px] text-[#A2AEC1]">
          <div>₹{fmt(stock.ltp)}</div>
          <div className="font-bold text-[#7B9CFF]">{badge.label}</div>
        </div>
      </div>

      <div className="mt-2 grid grid-cols-3 gap-1 text-[9px] text-[#8A96A8]">
        <div>VWAP <b className="block text-[11px] text-[#60A5FA]">{fmt(stock.vwap || stock.ltp)}</b></div>
        <div>OI <b className={`block text-[11px] ${stock.oiChgPct >= 0 ? 'text-[#19E58C]' : 'text-[#FF4D67]'}`}>{pct(stock.oiChgPct)}</b></div>
        <div>Vol <b className="block text-[11px] text-white">{stock.volume ? (stock.volume / 1e5).toFixed(1) + 'L' : '—'}</b></div>
      </div>

      <div className="mt-2 h-14 w-full overflow-hidden rounded-lg bg-black/30 p-1 ring-1 ring-white/5">
        <Spark pts={pts} up={up} />
      </div>

      <div className="mt-2 grid grid-cols-4 gap-1">
        <Level lab="S1" v={stock.support1} tone="emerald" />
        <Level lab="S2" v={stock.support2} tone="emerald" />
        <Level lab="R1" v={stock.resist1} tone="rose" />
        <Level lab="R2" v={stock.resist2} tone="rose" />
      </div>

      <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-white/5">
        <div className="h-1 rounded-full" style={{ width: `${stock.confluence}%`, background: up ? BULL : BEAR }} />
      </div>
      <div className="mt-2 text-center font-sans text-[9px] text-[#6A768A]">Click to open live chart</div>
    </div>
  );
}

/** Compact tile in the gainers / losers grids */
function StockTile({
  s,
  maxAbs,
  onHover,
  onLeave,
  onOpen,
}: {
  s: LiveStock;
  maxAbs: number;
  onHover: (s: LiveStock, e: React.MouseEvent) => void;
  onLeave: () => void;
  onOpen: (s: LiveStock) => void;
}) {
  const up = s.changePct >= 0;
  const color = up ? BULL : BEAR;
  const w = Math.max(4, (Math.abs(s.changePct) / maxAbs) * 100);
  return (
    <div
      role="button"
      tabIndex={0}
      onMouseMove={(e) => onHover(s, e)}
      onMouseLeave={onLeave}
      onClick={() => onOpen(s)}
      onKeyDown={(e) => e.key === 'Enter' && onOpen(s)}
      className={`cursor-pointer rounded-lg border px-2 py-1.5 transition duration-200 hover:-translate-y-px ${
        up
          ? 'border-[#19E58C]/15 bg-gradient-to-br from-[#0B2E22] to-[#0D1118] hover:border-[#19E58C]/60 hover:shadow-[0_0_18px_-6px_rgba(25,229,140,0.6)]'
          : 'border-[#FF4D67]/15 bg-gradient-to-br from-[#2E0F18] to-[#0D1118] hover:border-[#FF4D67]/60 hover:shadow-[0_0_18px_-6px_rgba(255,77,103,0.6)]'
      }`}
    >
      <div className="flex items-baseline justify-between gap-1">
        <span className="truncate text-[10px] font-black text-white">{s.symbol}</span>
        <span className="font-mono text-[10px] font-bold" style={{ color }}>{pct(s.changePct)}</span>
      </div>
      <div className="mt-1 h-1 w-full rounded-full bg-white/5">
        <div className="h-1 rounded-full" style={{ width: `${w}%`, background: color, opacity: 0.9 }} />
      </div>
    </div>
  );
}

/** Detailed card in the right column (top 4 gainers / losers), styled like the reference phone cards */
function TopCard({
  s,
  pts,
  onHover,
  onLeave,
  onOpen,
}: {
  s: LiveStock;
  pts: number[];
  onHover: (s: LiveStock, e: React.MouseEvent) => void;
  onLeave: () => void;
  onOpen: (s: LiveStock) => void;
}) {
  const up = s.changePct >= 0;
  const color = up ? BULL : BEAR;
  const badge = buildupBadge(s.buildup);
  return (
    <div
      role="button"
      tabIndex={0}
      onMouseMove={(e) => onHover(s, e)}
      onMouseLeave={onLeave}
      onClick={() => onOpen(s)}
      onKeyDown={(e) => e.key === 'Enter' && onOpen(s)}
      className={`flex w-full cursor-pointer flex-col rounded-2xl border p-3 transition duration-200 hover:-translate-y-0.5 ${cardTone(up)}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white/5 text-[10px] font-black text-white ring-1 ring-white/10">
            {s.symbol.slice(0, 2)}
          </div>
          <div className="min-w-0">
            <div className="truncate text-[13px] font-black text-white">{s.symbol}</div>
            <div className="truncate text-[9px] text-[#8A96A8]">{s.name}</div>
          </div>
        </div>
        <span className={`shrink-0 rounded-md px-2 py-1 font-mono text-[9px] font-black tracking-wider ${up ? 'bg-[#19E58C]/15 text-[#19E58C]' : 'bg-[#FF4D67]/15 text-[#FF4D67]'}`}>
          {up ? 'BULLISH' : 'BEARISH'} {s.confluence}
        </span>
      </div>

      <div className="mt-2 flex items-end justify-between gap-2">
        <div className="font-mono text-[26px] font-black leading-none" style={{ color }}>{pct(s.changePct)}</div>
        <div className="text-right font-mono text-[9px] text-[#A2AEC1]">
          <div>₹{fmt(s.ltp)}</div>
          <div className="font-bold text-[#7B9CFF]">{badge.label}</div>
        </div>
      </div>

      <div className="mt-2 h-11 w-full overflow-hidden rounded-lg bg-black/30 p-1 ring-1 ring-white/5">
        <Spark pts={pts} up={up} />
      </div>

      <div className="mt-2 grid grid-cols-4 gap-1">
        <Level lab="S1" v={s.support1} tone="emerald" />
        <Level lab="S2" v={s.support2} tone="emerald" />
        <Level lab="R1" v={s.resist1} tone="rose" />
        <Level lab="R2" v={s.resist2} tone="rose" />
      </div>

      <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/5">
        <div className="h-1 rounded-full" style={{ width: `${s.confluence}%`, background: color }} />
      </div>
    </div>
  );
}

function ListPanel({
  title,
  tone,
  count,
  children,
  className = '',
}: {
  title: string;
  tone: 'bull' | 'bear';
  count: number;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex min-h-0 flex-col overflow-hidden rounded-lg border border-[#1A212D] bg-[#0D1118] ${className}`}>
      <div className="flex shrink-0 items-center justify-between border-b border-[#1A212D] px-2.5 py-1">
        <span className={`text-[9px] font-black uppercase tracking-wider ${tone === 'bull' ? 'text-emerald-400' : 'text-rose-400'}`}>{title}</span>
        <span className="font-mono text-[9px] text-[#6A768A]">{count}</span>
      </div>
      {children}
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
  const [hover, setHover] = useState<HoverState | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const histRef = useRef<HTMLCanvasElement>(null);
  const histWrapRef = useRef<HTMLDivElement>(null);
  const hitRef = useRef<HitMap>({ rows: [], lines: [], yOf: null, labelRight: 0, plotLeft: 0, plotRight: 0 });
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

  // Rolling intraday % history per stock (feeds every line and sparkline)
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

  const histOf = useCallback(
    (s: LiveStock) => historyRef.current[s.symbol] || seedPath(s.changePct, s.symbol),
    []
  );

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

  const q = query.trim().toUpperCase();
  const filterOk = useCallback(
    (s: LiveStock) =>
      (!selectedSector || s.sectorId === selectedSector) &&
      (!q || s.symbol.includes(q) || s.name.toUpperCase().includes(q)),
    [selectedSector, q]
  );

  const gainers = useMemo(
    () => liveStocks.filter((s) => s.changePct >= 0 && filterOk(s)).sort((a, b) => b.changePct - a.changePct),
    [liveStocks, filterOk]
  );
  const losers = useMemo(
    () => liveStocks.filter((s) => s.changePct < 0 && filterOk(s)).sort((a, b) => a.changePct - b.changePct),
    [liveStocks, filterOk]
  );
  const topGainers = gainers.slice(0, 4);
  const topLosers = losers.slice(0, 4);
  const maxUpAbs = Math.max(0.01, ...gainers.map((s) => Math.abs(s.changePct)));
  const maxDownAbs = Math.max(0.01, ...losers.map((s) => Math.abs(s.changePct)));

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
  const hoverSym = hover?.stock.symbol ?? null;

  const drawChart = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const W = wrap.clientWidth;
    const H = wrap.clientHeight;
    if (W < 80 || H < 80) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bw = Math.floor(W * dpr);
    const bh = Math.floor(H * dpr);
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0D1118';
    ctx.fillRect(0, 0, W, H);

    // Layout: sector labels | +/- scale | plot | right ranking strip
    const LBL_L = 12;
    const LBL_R = Math.min(140, W * 0.2);
    const AX_X = LBL_R + 34;
    const PL = AX_X + 8;
    const PR = Math.max(PL + 80, W - 66);
    const TOPY = 8;
    const BOTY = H - 24;
    const zeroY = (TOPY + BOTY) / 2;

    const series: Line[] = chartLines.map((s) => ({ stock: s, pts: histOf(s), focus: filterOk(s) }));

    let m = 0.5;
    for (const ln of series) for (const v of ln.pts) m = Math.max(m, Math.abs(v));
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
    series.forEach((ln, idx) => {
      const s = ln.stock;
      const up = s.changePct >= 0;
      const base = Math.min(0.42, 0.14 + Math.abs(s.changePct) * 0.08);
      const alpha = !ln.focus ? 0.04 : idx < 15 ? 0.95 : base;
      ctx.save();
      if (ln.focus && idx < 15) {
        ctx.shadowColor = up ? 'rgba(34,197,94,0.9)' : 'rgba(244,63,94,0.9)';
        ctx.shadowBlur = 6;
      }
      ctx.beginPath();
      ln.pts.forEach((v, i) => {
        const x = xOf(i, ln.pts.length);
        const y = yOf(v);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = up ? `rgba(34,197,94,${alpha})` : `rgba(244,63,94,${alpha})`;
      ctx.lineWidth = idx < 15 ? 1.5 : 0.8;
      ctx.stroke();
      ctx.restore();
    });

    // hovered stock: bright highlighted line
    if (hoverSym) {
      const ln = series.find((l) => l.stock.symbol === hoverSym);
      if (ln) {
        const up = ln.stock.changePct >= 0;
        ctx.save();
        ctx.shadowColor = up ? BULL : BEAR;
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ln.pts.forEach((v, i) => {
          const x = xOf(i, ln.pts.length);
          const y = yOf(v);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = up ? '#bbf7d0' : '#fecdd3';
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.restore();
        ctx.beginPath();
        ctx.arc(PR, yOf(ln.stock.changePct), 3.5, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      }
    }

    // right ranking strip: each stock's current value as a tick
    ctx.fillStyle = 'rgba(15,23,42,0.45)';
    ctx.fillRect(PR, TOPY, W - PR, BOTY - TOPY);
    series.forEach((ln, idx) => {
      const s = ln.stock;
      const up = s.changePct >= 0;
      const y = yOf(s.changePct);
      const len = Math.min(W - PR - 12, 3 + Math.abs(s.changePct) * 12);
      ctx.fillStyle = up
        ? ln.focus ? 'rgba(34,197,94,0.85)' : 'rgba(34,197,94,0.12)'
        : ln.focus ? 'rgba(244,63,94,0.85)' : 'rgba(244,63,94,0.12)';
      ctx.fillRect(PR + 5, y - 0.75, len, 1.5);
      if (idx < 12 && ln.focus) {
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
      ctx.fillStyle = active ? '#7B7BFF' : '#e2e8f0';
      ctx.fillText(name, LBL_L, cy - 2);
      ctx.font = 'bold 9.5px ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.fillStyle = color;
      ctx.fillText(valTxt, LBL_R, cy - 2);
      const bwBar = (Math.abs(sec.changePct) / maxSectorAbs) * (LBL_R - LBL_L);
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = color;
      ctx.fillRect(LBL_L, cy + 2, Math.max(2, bwBar), 2);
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
      lines: series,
      yOf,
      labelRight: LBL_R,
      plotLeft: PL,
      plotRight: PR,
    };
  }, [chartLines, sectors, selectedSector, maxSectorAbs, filterOk, histOf, hoverSym]);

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

  const openStock = useCallback(
    (s: LiveStock) => {
      const matched = TRACKED_STOCKS.find((t) => t.symbol === s.symbol);
      openChart({ name: s.name, symbol: s.symbol, instrumentKey: matched?.instrumentKey });
    },
    [openChart]
  );

  const onHoverStock = useCallback((s: LiveStock, e: React.MouseEvent) => {
    setHover({ stock: s, x: e.clientX, y: e.clientY });
  }, []);
  const onLeaveStock = useCallback(() => setHover(null), []);

  /** Nearest visible stock line to the cursor, using the value of each line at the cursor's x */
  const findNearest = (x: number, y: number): LiveStock | null => {
    const hit = hitRef.current;
    if (!hit.yOf || x < hit.plotLeft - 4 || x < hit.labelRight) return null;
    const t = Math.min(1, Math.max(0, (x - hit.plotLeft) / (hit.plotRight - hit.plotLeft)));
    let best: LiveStock | null = null;
    let bestD = 7;
    for (const ln of hit.lines) {
      if (!ln.focus) continue;
      const pos = t * (ln.pts.length - 1);
      const i0 = Math.floor(pos);
      const i1 = Math.min(ln.pts.length - 1, i0 + 1);
      const v = ln.pts[i0] + (ln.pts[i1] - ln.pts[i0]) * (pos - i0);
      const d = Math.abs(hit.yOf(v) - y);
      if (d < bestD) {
        bestD = d;
        best = ln.stock;
      }
    }
    return best;
  };

  const onChartMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const s = findNearest(e.clientX - r.left, e.clientY - r.top);
    setHover(s ? { stock: s, x: e.clientX, y: e.clientY } : null);
  };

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
    const s = findNearest(x, y);
    if (s) openStock(s);
  };

  const hoverPts = hover ? histOf(hover.stock) : null;

  return (
    <div className="flex w-full flex-col gap-1.5 rounded-xl border border-[#1A212D] bg-[#0D1118] p-1.5 text-[#EDF2F9] lg:h-[calc(100dvh-96px)] lg:min-h-[640px]">
      {/* TOP BAR */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-[#1A212D] bg-[#11161F] px-2.5 py-1.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6A768A]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${liveStocks.length} stocks…`}
            className="w-44 rounded-md border border-slate-700 bg-black/40 py-1.5 pl-7 pr-2 text-[11px] text-white placeholder:text-[#6A768A] focus:border-emerald-500/50 focus:outline-none"
          />
        </div>

        <div ref={histWrapRef} className="relative h-10 min-w-[160px] flex-1">
          <canvas ref={histRef} className="absolute inset-0 h-full w-full" />
        </div>

        <div className="flex items-center gap-2 font-mono">
          <div className="px-2 text-right">
            <div className="text-[8px] font-black uppercase tracking-wider text-[#6A768A]">Market avg</div>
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

      <div className="grid min-h-0 flex-1 gap-1.5 lg:grid-cols-[minmax(0,1fr)_300px]">
        {/* LEFT: sector lines, then gainers, then losers */}
        <div className="flex min-h-0 min-w-0 flex-col gap-1.5">
          <div className="flex min-h-[320px] flex-[3] flex-col overflow-hidden rounded-lg border border-[#1A212D] bg-[#0D1118] lg:min-h-0">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#1A212D] px-2.5 py-1">
              <span className="truncate text-[9px] font-black uppercase tracking-wider text-[#A2AEC1]">
                Intraday % · {selectedName ?? 'All sectors'}
              </span>
              <span className="hidden font-mono text-[9px] text-[#434E61] sm:inline">
                Click a sector to focus · hover a line for details
              </span>
            </div>
            <div ref={wrapRef} className="relative min-h-0 flex-1">
              <canvas
                ref={canvasRef}
                onMouseMove={onChartMove}
                onMouseLeave={() => setHover(null)}
                onClick={onCanvasClick}
                className="absolute inset-0 h-full w-full cursor-crosshair"
              />
            </div>
          </div>

          <ListPanel title="▲ Gainers" tone="bull" count={gainers.length} className="flex-[1.3]">
            <div className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(112px,1fr))] content-start gap-1 overflow-y-auto p-1.5">
              {gainers.slice(0, LIST_CAP).map((s) => (
                <StockTile key={s.symbol} s={s} maxAbs={maxUpAbs} onHover={onHoverStock} onLeave={onLeaveStock} onOpen={openStock} />
              ))}
              {gainers.length === 0 && <div className="col-span-full p-2 text-[10px] text-[#6A768A]">No gainers right now</div>}
            </div>
          </ListPanel>

          <ListPanel title="▼ Losers" tone="bear" count={losers.length} className="flex-[1.3]">
            <div className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(112px,1fr))] content-start gap-1 overflow-y-auto p-1.5">
              {losers.slice(0, LIST_CAP).map((s) => (
                <StockTile key={s.symbol} s={s} maxAbs={maxDownAbs} onHover={onHoverStock} onLeave={onLeaveStock} onOpen={openStock} />
              ))}
              {losers.length === 0 && <div className="col-span-full p-2 text-[10px] text-[#6A768A]">No losers right now</div>}
            </div>
          </ListPanel>
        </div>

        {/* RIGHT: top 4 gainers and top 4 losers with details */}
        <div className="flex min-h-0 flex-col gap-1.5 overflow-y-auto">
          <div className="flex shrink-0 flex-col gap-1.5 rounded-lg border border-[#1A212D] bg-[#0D1118] p-1.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-[9px] font-black uppercase tracking-wider text-emerald-400">Top 4 gainers</span>
              <span className="font-mono text-[9px] text-[#6A768A]">{topGainers.length}/4</span>
            </div>
            {topGainers.map((s) => (
              <TopCard key={s.symbol} s={s} pts={histOf(s)} onHover={onHoverStock} onLeave={onLeaveStock} onOpen={openStock} />
            ))}
            {topGainers.length === 0 && <div className="p-2 text-[10px] text-[#6A768A]">Waiting for live quotes…</div>}
          </div>

          <div className="flex shrink-0 flex-col gap-1.5 rounded-lg border border-[#1A212D] bg-[#0D1118] p-1.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-[9px] font-black uppercase tracking-wider text-rose-400">Top 4 losers</span>
              <span className="font-mono text-[9px] text-[#6A768A]">{topLosers.length}/4</span>
            </div>
            {topLosers.map((s) => (
              <TopCard key={s.symbol} s={s} pts={histOf(s)} onHover={onHoverStock} onLeave={onLeaveStock} onOpen={openStock} />
            ))}
            {topLosers.length === 0 && <div className="p-2 text-[10px] text-[#6A768A]">Waiting for live quotes…</div>}
          </div>
        </div>
      </div>

      {hover && hoverPts &&
        createPortal(<HoverCard stock={hover.stock} pts={hoverPts} x={hover.x} y={hover.y} />, document.body)}
    </div>
  );
};

export default MarketSectorFlow;
