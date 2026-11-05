/**
 * MARKET TAB — SECTOR FLOW MAP (Design 19 · Tactical command deck, live Upstox)
 * Drop-in replacement for src/components/MarketSectorFlow.tsx (ek hi file — Sector Flow + Order-Block Matrix)
 * Same export names (MarketSectorFlow + default) — App.tsx me kuch nahi badalna.
 *
 * Sab kuch live quotes se; koi demo data nahi. Jo Upstox feed me nahi aata
 * (PCR / option chain, RSI-MACD-EMA candles) uski jagah live proxies hain — notes neeche panels me.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Briefcase,
  Building2,
  Car,
  CheckCircle2,
  Cpu,
  Download,
  Factory,
  Fuel,
  Gem,
  Hammer,
  HeartPulse,
  Landmark,
  Layers,
  Network,
  Pill,
  Shield,
  ShoppingBasket,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Truck,
  Tv,
  Wallet,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { useMarketStore, Quote } from '../store/useMarketStore';

/* ───────────────────────── types ───────────────────────── */

type OIClass = 'LBU' | 'SBU' | 'LU' | 'SC';

type LiveStock = {
  symbol: string;
  name: string;
  sectorId: string;
  sectorName: string;
  ltp: number;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  volume: number;
  turnover: number; // rupees (ltp * volume)
  oi: number;
  oiPrev: number;
  vwap: number;
  changePct: number;
  support1: number;
  zoneLo: number;
  zoneHi: number;
  resistance1: number;
  confluence: number;
  oiClass: OIClass;
  hasOI: boolean;
  spark: number[];
};

type SectorStat = {
  id: string;
  name: string;
  idx: number;
  avgChange: number;
  turnover: number;
  stocks: LiveStock[]; // sorted by turnover desc
  up: boolean;
};

type Tag = { full: string; short: string; cls: string };

/* ───────────────────────── helpers ───────────────────────── */

const ICONS: Record<string, React.ComponentType<{ size?: number; strokeWidth?: number }>> = {
  pvt_bank: Landmark,
  psu_bank: Landmark,
  auto: Car,
  it: Cpu,
  pharma: Pill,
  healthcare: HeartPulse,
  metal: Hammer,
  fmcg: ShoppingBasket,
  oil_gas: Fuel,
  energy: Zap,
  financial_services: Wallet,
  finsrv_25_50: Wallet,
  realty: Building2,
  consumer_durables: Tv,
  consumption: ShoppingBasket,
  defence: Shield,
  media: Tv,
  pse: Factory,
  manufacturing: Factory,
  commodities: Gem,
  infra: Truck,
  services: Briefcase,
};

const fmt = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
const safeDiv = (a: number, b: number) => (b > 0 ? a / b : 0);

/** rupees -> "1.82K Cr" / "245.3 Cr" */
function fmtCr(rupees: number) {
  const sign = rupees < 0 ? '-' : '';
  const cr = Math.abs(rupees) / 1e7;
  if (cr >= 1000) return `${sign}₹${(cr / 1000).toFixed(2)}K Cr`;
  return `${sign}₹${cr.toFixed(cr >= 100 ? 0 : 1)} Cr`;
}

function stockChange(ltp: number, prevClose: number) {
  if (!prevClose) return 0;
  return ((ltp - prevClose) / prevClose) * 100;
}

function classifyOI(priceChg: number, oiChg: number): OIClass {
  if (priceChg >= 0 && oiChg >= 0) return 'LBU';
  if (priceChg < 0 && oiChg >= 0) return 'SBU';
  if (priceChg < 0 && oiChg < 0) return 'LU';
  return 'SC';
}

function levelsFromQuote(q: Quote) {
  const high = q.high || q.ltp;
  const low = q.low || q.ltp;
  const mid = (high + low) / 2;
  const range = Math.max(high - low, q.ltp * 0.004);
  return {
    support1: low,
    zoneLo: mid - range * 0.35,
    zoneHi: mid + range * 0.35,
    resistance1: high,
  };
}

/** confluence 0–7 from available live fields */
function scoreConfluence(q: Quote, change: number): number {
  let s = 0;
  if (Math.abs(change) >= 0.5) s++;
  if (Math.abs(change) >= 1.5) s++;
  if (q.vwap && q.vwap > 0) {
    if (change >= 0 && q.ltp >= q.vwap) s++;
    if (change < 0 && q.ltp <= q.vwap) s++;
  }
  if ((q.volume || 0) > 0) s++;
  if ((q.oi || 0) > 0) s++;
  if (Math.abs(q.oiChangePct || 0) >= 0.5) s++;
  if (q.high && q.low && q.high > q.low) s++;
  return Math.min(7, s);
}

const TAGS = {
  strong: { full: 'STRONG BUILD-UP', short: 'STRONG', cls: 'text-emerald-300 border-emerald-400/50 bg-emerald-500/15' },
  building: { full: 'BUILDING UP', short: 'BUILDING', cls: 'text-sky-300 border-sky-400/50 bg-sky-500/15' },
  moderate: { full: 'MODERATE', short: 'MODERATE', cls: 'text-indigo-200 border-indigo-400/40 bg-indigo-500/15' },
  cover: { full: 'SHORT COVERING', short: 'COVERING', cls: 'text-cyan-300 border-cyan-400/50 bg-cyan-500/15' },
  weak: { full: 'WEAK BUILD-UP', short: 'WEAK', cls: 'text-amber-300 border-amber-400/50 bg-amber-500/10' },
  unwind: { full: 'LONG UNWINDING', short: 'UNWIND', cls: 'text-amber-300 border-amber-400/50 bg-amber-500/10' },
  distrib: { full: 'DISTRIBUTION', short: 'DISTRIB.', cls: 'text-rose-300 border-rose-400/50 bg-rose-500/15' },
} satisfies Record<string, Tag>;

/** Build-up label: OI mile to OI se, nahi to price-move se */
function flowTag(s: LiveStock): Tag {
  const c = s.changePct;
  if (Math.abs(c) < 0.2) return TAGS.moderate;
  if (s.hasOI) {
    if (s.oiClass === 'LBU') return c >= 1 ? TAGS.strong : TAGS.building;
    if (s.oiClass === 'SC') return TAGS.cover;
    if (s.oiClass === 'SBU') return c <= -0.8 ? TAGS.distrib : TAGS.weak;
    return TAGS.unwind;
  }
  if (c >= 1) return TAGS.strong;
  if (c >= 0.4) return TAGS.building;
  if (c > -0.4) return TAGS.moderate;
  if (c > -1) return TAGS.weak;
  return TAGS.distrib;
}

function useIST() {
  const [t, setT] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setT(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  const time = t
    .toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    })
    .toUpperCase();
  const date = t
    .toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' })
    .toUpperCase();
  const ist = new Date(t.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  const day = ist.getDay();
  const mins = ist.getHours() * 60 + ist.getMinutes();
  const open = day >= 1 && day <= 5 && mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30;
  return { time, date, open };
}

/* ───────────────────────── pieces ───────────────────────── */

function Sparkline({ data, up, w = 64, h = 22 }: { data: number[]; up: boolean; w?: number; h?: number }) {
  if (!data || data.length < 2) return <div style={{ width: w, height: h }} />;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const pts = data
    .map((v, i) => {
      const x = (i / (data.length - 1)) * (w - 4) + 2;
      const y = h - 3 - ((v - min) / span) * (h - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} className="overflow-visible shrink-0" aria-hidden="true">
      <polyline
        points={pts}
        fill="none"
        stroke={up ? '#34d399' : '#fb7185'}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SpotlightModal({
  stock,
  onClose,
  onChart,
}: {
  stock: LiveStock | null;
  onClose: () => void;
  onChart: () => void;
}) {
  if (!stock) return null;
  const up = stock.changePct >= 0;
  const tag = flowTag(stock);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-lg rounded-xl border border-[#1b2742] bg-[#0a101c] p-5 shadow-2xl text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" onClick={onClose} className="absolute right-4 top-4 rounded p-1 hover:bg-slate-800" aria-label="Close">
          <X className="h-5 w-5 text-slate-400" />
        </button>

        <div className="flex flex-wrap items-center gap-2 mb-3 pr-8">
          <h2 className="text-xl font-bold text-white">{stock.symbol}</h2>
          <span className="text-xs text-slate-400">{stock.name}</span>
          <span className={`text-[9px] font-bold tracking-wide px-1.5 py-0.5 rounded-sm border ${tag.cls}`}>{tag.full}</span>
        </div>

        <div className="flex items-baseline gap-3 pb-4 border-b border-[#1b2742]">
          <span className="text-3xl font-extrabold tracking-tight text-white tabular-nums">₹{fmt(stock.ltp)}</span>
          <span className={`text-sm font-bold flex items-center tabular-nums ${up ? 'text-emerald-400' : 'text-rose-400'}`}>
            {up ? <ArrowUpRight className="h-4 w-4" /> : <ArrowDownRight className="h-4 w-4" />}
            {pct(stock.changePct)}
          </span>
          <span className="ml-auto text-xs font-semibold px-2 py-0.5 rounded bg-slate-800 text-slate-300">
            Confluence {stock.confluence}/7
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 my-4 text-center">
          <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/25 p-2.5">
            <div className="text-[10px] font-bold text-emerald-400">Support 1</div>
            <div className="text-sm font-bold text-emerald-300 mt-0.5 tabular-nums">₹{fmt(stock.support1)}</div>
          </div>
          <div className="rounded-lg bg-sky-500/10 border border-sky-500/25 p-2.5">
            <div className="text-[10px] font-bold text-sky-400">OB Zone</div>
            <div className="text-xs font-bold text-sky-300 mt-1 tabular-nums">
              ₹{fmt(stock.zoneLo)} – {fmt(stock.zoneHi)}
            </div>
          </div>
          <div className="rounded-lg bg-rose-500/10 border border-rose-500/25 p-2.5">
            <div className="text-[10px] font-bold text-rose-400">Resistance 1</div>
            <div className="text-sm font-bold text-rose-300 mt-0.5 tabular-nums">₹{fmt(stock.resistance1)}</div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 mb-4 text-xs">
          <div className="rounded-lg bg-slate-900/80 border border-slate-800 p-2">
            <div className="text-[9px] text-slate-500">VWAP</div>
            <div className="font-bold text-cyan-300 tabular-nums">{stock.vwap > 0 ? `₹${fmt(stock.vwap)}` : '—'}</div>
          </div>
          <div className="rounded-lg bg-slate-900/80 border border-slate-800 p-2">
            <div className="text-[9px] text-slate-500">OI</div>
            <div className="font-bold text-violet-300 tabular-nums">
              {stock.oi > 0 ? `${(stock.oi / 1000).toFixed(1)}k` : '—'}
            </div>
          </div>
          <div className="rounded-lg bg-slate-900/80 border border-slate-800 p-2">
            <div className="text-[9px] text-slate-500">Turnover</div>
            <div className="font-bold text-slate-200 tabular-nums">{stock.turnover > 0 ? fmtCr(stock.turnover) : '—'}</div>
          </div>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onChart}
            className="flex-1 py-2.5 rounded-lg bg-emerald-600 text-white font-bold text-xs hover:bg-emerald-500 transition"
          >
            Open Chart
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-lg bg-slate-800 text-slate-200 font-bold text-xs hover:bg-slate-700 transition"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

/* ───────────────────────── Design 19 · command deck ───────────────────────── */

const PAD = 10;
const TILE_MAX = 22;

type Orbit = SectorStat & { has: boolean };
type Ev = { id: number; t: string; sym: string; txt: string; up: boolean };
type TileItem = { stock: LiveStock; secId: string };

/** chhote naam (phone par) */
const SHORT: Record<string, string> = {
  pvt_bank: 'PVT BANK', psu_bank: 'PSU BANK', auto: 'AUTO', it: 'IT', pharma: 'PHARMA', healthcare: 'HEALTH',
  metal: 'METAL', fmcg: 'FMCG', oil_gas: 'OIL & GAS', energy: 'ENERGY', financial_services: 'FIN SERV',
  finsrv_25_50: 'FIN 25/50', realty: 'REALTY', consumer_durables: 'CONS DUR', consumption: 'CONSUMP',
  defence: 'DEFENCE', media: 'MEDIA', pse: 'PSE', manufacturing: 'MANUF', commodities: 'COMMOD',
  infra: 'INFRA', services: 'SERVICES',
};

/** move ke hisaab se rang: cyan / green / blue / orange / red-orange */
const colorFor = (p: number) =>
  p >= 1 ? '#22d3ee' : p >= 0.2 ? '#34d399' : p > -0.2 ? '#60a5fa' : p > -1 ? '#fb923c' : '#f97316';

const qSpark = (q?: Quote) => {
  if (!q || !(q.ltp > 0)) return [] as number[];
  const o = q.open > 0 ? q.open : q.prevClose || q.ltp;
  const lo = q.low || o;
  const hi = q.high || q.ltp;
  return [o, (o + lo) / 2, lo, (lo + hi) / 2, hi, q.ltp];
};

const PLATE = 'polygon(0 0, calc(100% - 9px) 0, 100% 50%, calc(100% - 9px) 100%, 0 100%)';
const TILE_CLIP = 'polygon(0 0, calc(100% - 12px) 0, 100% 12px, 100% 100%, 0 100%)';

function AreaSpark({ data, color, w, h }: { data: number[]; color: string; w: number; h: number }) {
  if (!data || data.length < 2 || w < 8) return <span style={{ width: w, height: h }} />;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const pts = data.map((v, i) => `${((i / (data.length - 1)) * (w - 2) + 1).toFixed(1)},${(h - 2 - ((v - min) / span) * (h - 4)).toFixed(1)}`);
  const gid = `as${color.slice(1)}`;
  return (
    <svg width={w} height={h} className="shrink-0 overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.45" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`1,${h} ${pts.join(' ')} ${w - 1},${h}`} fill={`url(#${gid})`} />
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** semi-circle dial with ticks + needle (0..100) */
function Dial({ value, label, na, size = 86 }: { value: number; label: string; na?: boolean; size?: number }) {
  const v = Math.max(0, Math.min(100, na || !Number.isFinite(value) ? 0 : value));
  const col = v >= 60 ? '#2dd4bf' : v >= 40 ? '#60a5fa' : '#fb923c';
  const ang = Math.PI + (v / 100) * Math.PI;
  const nx = 50 + 31 * Math.cos(ang);
  const ny = 52 + 31 * Math.sin(ang);
  const ticks = Array.from({ length: 11 }, (_, i) => {
    const a = Math.PI + (i / 10) * Math.PI;
    return { x1: 50 + 37 * Math.cos(a), y1: 52 + 37 * Math.sin(a), x2: 50 + 42 * Math.cos(a), y2: 52 + 42 * Math.sin(a) };
  });
  return (
    <div className="flex flex-col items-center">
      <svg viewBox="0 0 100 72" width={size} role="img" aria-label={`${label} ${na ? 'no data' : Math.round(v) + '%'}`}>
        <path d="M10,52 A40,40 0 0 1 90,52" pathLength={100} fill="none" stroke="#0f2a3d" strokeWidth="7" strokeLinecap="round" />
        {!na && v >= 1 && (
          <path
            d="M10,52 A40,40 0 0 1 90,52"
            pathLength={100}
            fill="none"
            stroke={col}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={`${v} 100`}
            style={{ filter: `drop-shadow(0 0 3px ${col})` }}
          />
        )}
        {ticks.map((t, i) => (
          <line key={i} {...t} stroke="#3b5f78" strokeWidth="1" />
        ))}
        {!na && <line x1="50" y1="52" x2={nx} y2={ny} stroke="#e6fbfa" strokeWidth="2" strokeLinecap="round" />}
        <circle cx="50" cy="52" r="3.2" fill="#e6fbfa" />
        <text x="50" y="69" textAnchor="middle" fill="#cfe8ee" fontSize="11" fontWeight="800">
          {na ? '--' : Math.round(v)}
        </text>
      </svg>
      <span className="text-[8px] font-bold tracking-wide text-slate-300 leading-tight text-center">{label}</span>
    </div>
  );
}

function Panel({ n, title, children }: { n: string; title: string; children: React.ReactNode }) {
  return (
    <section className="relative rounded-md border border-[#0f3b52] bg-[#06121f] p-3" style={{ boxShadow: 'inset 0 0 22px rgba(34,211,238,.05)' }}>
      <h3 className="mb-2 text-[10px] font-bold tracking-[0.08em] text-slate-200">
        <span className="text-cyan-300">{n}.</span> {title}
      </h3>
      {children}
    </section>
  );
}

const metricsOf = (list: LiveStock[]) => {
  const wv = list.filter((s) => s.vwap > 0);
  const rg = list.filter((s) => s.high > s.low);
  const up = list.filter((s) => s.changePct > 0).length;
  const dn = list.filter((s) => s.changePct < 0).length;
  return {
    vw: wv.length ? (wv.filter((s) => s.ltp > s.vwap).length / wv.length) * 100 : NaN,
    rp: rg.length ? (rg.reduce((a, s) => a + (s.ltp - s.low) / (s.high - s.low), 0) / rg.length) * 100 : NaN,
    ad: up + dn ? (up / (up + dn)) * 100 : NaN,
  };
};

function Bar3D({ x, h, color, base }: { x: number; h: number; color: string; base: number }) {
  if (h <= 0) return null;
  const y = base - h;
  return (
    <g>
      <rect x={x} y={y} width="8" height={h} fill={color} opacity="0.92" />
      <polygon points={`${x},${y} ${x + 4},${y - 2.5} ${x + 12},${y - 2.5} ${x + 8},${y}`} fill="#fff" opacity="0.38" />
      <polygon points={`${x + 8},${y} ${x + 12},${y - 2.5} ${x + 12},${base - 2.5} ${x + 8},${base}`} fill="#000" opacity="0.35" />
    </g>
  );
}

/* ───────────────────────── Order-Block Matrix (live, koi demo data nahi) ───────────────────────── */
/* Upstox feed me depth nahi hai: depth bars ki jagah live pressure bars (MOVE/VWAP/RANGE/OI/VOLUME/GAP/FROM OPEN) */

type MatrixInput = {
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  vwap: number;
  volume: number;
  turnover: number;
  oi: number;
  oiPrev: number;
  hasOI: boolean;
  changePct: number;
};

type Rule = { label: string; ok: boolean; note: string };
type Row = { label: string; bull: number; bear: number };

type Scored = MatrixInput & {
  bullish: boolean;
  rules: Rule[];
  passed: number;
  score: number;
  rows: Row[];
  oiClass: OIClass | null;
  oiChg: number;
  s1: number;
  obLo: number;
  obHi: number;
  r1: number;
};

const UP = '#2dd4bf';
const DN = '#fb923c';
const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const pctTxt = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;

/* ───────────────────────── scoring (sab live fields se) ───────────────────────── */

function scoreStock(s: MatrixInput, maxTurn: number, medVol: number): Scored {
  const bullish = s.changePct >= 0;
  const chg = s.changePct;
  const range = s.high - s.low;
  const pos = range > 0 ? clamp01((s.ltp - s.low) / range) : 0.5;
  const vdist = s.vwap > 0 ? ((s.ltp - s.vwap) / s.vwap) * 100 : 0;
  const oiChg = s.hasOI && s.oiPrev > 0 ? ((s.oi - s.oiPrev) / s.oiPrev) * 100 : 0;
  const oiClass: OIClass | null = s.hasOI
    ? chg >= 0
      ? oiChg >= 0
        ? 'LBU'
        : 'SC'
      : oiChg >= 0
        ? 'SBU'
        : 'LU'
    : null;
  const oiAligned = oiClass != null && (bullish ? oiClass === 'LBU' || oiClass === 'SC' : oiClass === 'SBU' || oiClass === 'LU');
  const gap = s.prevClose > 0 && s.open > 0 ? ((s.open - s.prevClose) / s.prevClose) * 100 : 0;
  const fromOpen = s.open > 0 ? ((s.ltp - s.open) / s.open) * 100 : 0;
  const volK = maxTurn > 0 ? clamp01(Math.sqrt(s.turnover / maxTurn)) : 0;

  const rules: Rule[] = [
    { label: 'Price move ≥ 0.5% (direction me)', ok: Math.abs(chg) >= 0.5, note: pctTxt(chg) },
    { label: 'Price move ≥ 1.5% (strong)', ok: Math.abs(chg) >= 1.5, note: pctTxt(chg) },
    {
      label: bullish ? 'Price VWAP ke upar' : 'Price VWAP ke neeche',
      ok: s.vwap > 0 && (bullish ? s.ltp >= s.vwap : s.ltp <= s.vwap),
      note: s.vwap > 0 ? `${vdist >= 0 ? '+' : ''}${vdist.toFixed(2)}% vs VWAP` : 'VWAP nahi',
    },
    { label: 'Volume universe ke median se zyada', ok: medVol > 0 && s.volume >= medVol, note: s.volume > 0 ? `${(s.volume / 1e5).toFixed(1)}L shares` : '—' },
    { label: bullish ? 'OI build-up long side (LBU/SC)' : 'OI build-up short side (SBU/LU)', ok: oiAligned, note: oiClass ?? 'OI nahi' },
    { label: 'OI change ≥ 0.5%', ok: s.hasOI && Math.abs(oiChg) >= 0.5, note: s.hasOI ? pctTxt(oiChg) : 'OI nahi' },
    {
      label: bullish ? 'Day high ke paas (range ka upar 30%)' : 'Day low ke paas (range ka neeche 30%)',
      ok: range > 0 && (bullish ? pos >= 0.7 : pos <= 0.3),
      note: range > 0 ? `range me ${(pos * 100).toFixed(0)}%` : '—',
    },
  ];
  const passed = rules.filter((r) => r.ok).length;

  const score = Math.round(
    Math.min(
      100,
      30 * clamp01(Math.abs(chg) / 3) +
        (passed / 7) * 30 +
        (rules[2].ok ? 15 : 0) +
        15 * (bullish ? pos : 1 - pos) +
        (oiAligned ? 10 : 0),
    ),
  );

  const oiMag = clamp01(Math.max(0.25, Math.abs(oiChg) / 3));
  const rows: Row[] = [
    { label: 'MOVE', bull: clamp01(chg / 3), bear: clamp01(-chg / 3) },
    { label: 'VWAP', bull: s.vwap > 0 ? clamp01(vdist / 1.5) : 0, bear: s.vwap > 0 ? clamp01(-vdist / 1.5) : 0 },
    { label: 'RANGE', bull: pos, bear: 1 - pos },
    { label: 'OI', bull: oiClass === 'LBU' || oiClass === 'SC' ? oiMag : 0, bear: oiClass === 'SBU' || oiClass === 'LU' ? oiMag : 0 },
    { label: 'VOLUME', bull: chg >= 0 ? volK : 0, bear: chg < 0 ? volK : 0 },
    { label: 'GAP', bull: clamp01(gap / 1.5), bear: clamp01(-gap / 1.5) },
    { label: 'FROM OPEN', bull: clamp01(fromOpen / 1.5), bear: clamp01(-fromOpen / 1.5) },
  ];

  const mid = (s.high + s.low) / 2;
  const half = Math.max(range, s.ltp * 0.004) * 0.35;
  return { ...s, bullish, rules, passed, score, rows, oiClass, oiChg, s1: s.low, obLo: mid - half, obHi: mid + half, r1: s.high };
}

/* ───────────────────────── pieces ───────────────────────── */

const OI_STYLE: Record<OIClass, string> = {
  LBU: 'border-teal-400/40 bg-teal-500/10 text-teal-300',
  SBU: 'border-orange-400/40 bg-orange-500/10 text-orange-300',
  SC: 'border-sky-400/40 bg-sky-500/10 text-sky-300',
  LU: 'border-amber-400/40 bg-amber-500/10 text-amber-300',
};

function OIBadge({ kind }: { kind: OIClass | null }) {
  if (!kind) return <span className="rounded border border-slate-600/50 px-1 text-[8px] font-mono font-bold text-slate-500">NO OI</span>;
  return <span className={`rounded border px-1 text-[8px] font-mono font-bold tracking-wider ${OI_STYLE[kind]}`}>{kind}</span>;
}

/** live pressure bars: left (teal) = bullish evidence, right (orange) = bearish evidence */
function PressureBars({ rows, only, h = 3, labels }: { rows: Row[]; only?: number[]; h?: number; labels?: boolean }) {
  const list = only ? only.map((i) => rows[i]) : rows;
  return (
    <div className="flex flex-col gap-[2px]">
      {list.map((r) => (
        <div key={r.label} className="flex items-center gap-1">
          <div className="flex flex-1 items-center gap-[1px]" style={{ height: h }}>
            <div className="flex h-full flex-1 justify-end">
              <div className="h-full rounded-sm" style={{ width: `${r.bull * 100}%`, background: UP, opacity: 0.9 }} />
            </div>
            <div className="flex h-full flex-1">
              <div className="h-full rounded-sm" style={{ width: `${r.bear * 100}%`, background: DN, opacity: 0.9 }} />
            </div>
          </div>
          {labels && <span className="w-[52px] shrink-0 text-right font-mono text-[8px] font-bold tracking-wide text-slate-400">{r.label}</span>}
        </div>
      ))}
    </div>
  );
}

const CELL_CLIP = 'polygon(0 0, calc(100% - 9px) 0, 100% 9px, 100% 100%, 0 100%)';

function MatrixCell({ s, big, onClick }: { s: Scored; big?: boolean; onClick: () => void }) {
  const col = s.bullish ? UP : DN;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${s.symbol} ${pctTxt(s.changePct)}`}
      className="group relative block w-full min-w-0 text-left focus-visible:outline-2 focus-visible:outline-cyan-300"
      style={{ clipPath: CELL_CLIP, background: `linear-gradient(135deg,${col},${col}33)` }}
    >
      <span
        className={`block ${big ? 'p-2' : 'p-1.5'}`}
        style={{ margin: 1, clipPath: CELL_CLIP, background: 'linear-gradient(180deg,#08202f,#050f1b)' }}
      >
        <span className="flex items-start justify-between gap-1">
          <span className="min-w-0">
            <span className={`block truncate font-mono font-extrabold leading-tight text-white ${big ? 'text-[11px]' : 'text-[9.5px]'}`}>{s.symbol}</span>
            <span className={`block font-mono font-bold leading-tight tabular-nums ${big ? 'text-[10px]' : 'text-[9px]'}`} style={{ color: col }}>
              {pctTxt(s.changePct)}
            </span>
          </span>
          <span className="shrink-0 pr-2 font-mono text-[8px] font-bold text-slate-400">{s.passed}/7</span>
        </span>
        <span className="mt-1 block">
          <PressureBars rows={s.rows} only={big ? [0, 1, 2, 3, 4, 5, 6] : [0, 1, 2, 4]} h={big ? 3 : 2.5} />
        </span>
        {big && (
          <span className="mt-1.5 flex items-center justify-between border-t border-[#12344a] pt-1">
            <OIBadge kind={s.oiClass} />
            <span className="font-mono text-[9px] font-bold tabular-nums text-slate-200">₹{s.ltp.toFixed(2)}</span>
          </span>
        )}
      </span>
    </button>
  );
}

function MatrixHalf({ list, up, onSelect }: { list: Scored[]; up: boolean; onSelect: (s: Scored) => void }) {
  const featured = list.slice(0, 3);
  const rest = list.slice(3);
  return (
    <div className="rounded-md border p-2" style={{ borderColor: up ? 'rgba(45,212,191,.3)' : 'rgba(251,146,60,.3)', background: '#06121f', boxShadow: 'inset 0 0 22px rgba(34,211,238,.04)' }}>
      {list.length === 0 ? (
        <div className="py-6 text-center font-mono text-[10px] text-slate-500">Is side me abhi koi stock nahi</div>
      ) : (
        <div className="flex flex-col-reverse gap-1.5 md:flex-row">
          <div className="grid flex-1 grid-cols-3 content-start gap-1.5 md:grid-cols-5">
            {rest.map((s) => (
              <MatrixCell key={s.symbol} s={s} onClick={() => onSelect(s)} />
            ))}
          </div>
          <div className="flex w-full shrink-0 flex-row gap-1.5 md:w-[26%] md:flex-col">
            {featured.map((s) => (
              <div key={s.symbol} className="min-w-0 flex-1">
                <MatrixCell s={s} big onClick={() => onSelect(s)} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function MatrixConnectors({ nBull, nBear }: { nBull: number; nBear: number }) {
  const lines = (n: number, top: boolean) =>
    Array.from({ length: Math.min(24, n) }).map((_, i, arr) => {
      const y = top ? 6 + (i / arr.length) * 42 : 52 + (i / arr.length) * 42;
      return (
        <path
          key={`${top}-${i}`}
          d={`M 4,50 C 42,50 54,${y} 100,${y}`}
          fill="none"
          stroke={top ? UP : DN}
          strokeOpacity={0.5}
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
      );
    });
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full select-none" aria-hidden="true">
      {lines(nBull, true)}
      {lines(nBear, false)}
      <circle cx="4" cy="50" r="2.4" fill="#22d3ee" />
    </svg>
  );
}

function MatrixModal({ s, onClose, onOpenChart }: { s: Scored; onClose: () => void; onOpenChart: () => void }) {
  const col = s.bullish ? UP : DN;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        className="relative max-h-[92vh] w-full max-w-md overflow-y-auto rounded-xl border border-[#0f3b52] bg-[#06121f] p-5 text-slate-100 shadow-2xl"
        style={{ boxShadow: '0 0 40px rgba(34,211,238,.12)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-[#12344a] pb-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-mono text-lg font-extrabold">{s.symbol}</h3>
              <OIBadge kind={s.oiClass} />
              <span className="rounded bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-cyan-300">{s.sector}</span>
            </div>
            <p className="text-xs text-slate-400">{s.name}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-slate-400 hover:bg-slate-800">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="my-4 flex items-end justify-between">
          <div>
            <div className="font-mono text-[10px] uppercase text-slate-400">LAST TRADED PRICE</div>
            <div className="font-mono text-2xl font-extrabold tabular-nums">₹{fmt(s.ltp)}</div>
          </div>
          <div className="text-right">
            <div className="font-mono text-base font-extrabold tabular-nums" style={{ color: col }}>
              {pctTxt(s.changePct)}
            </div>
            <div className="font-mono text-[10px] text-slate-400">SCORE {s.score}/100</div>
          </div>
        </div>

        <div className="rounded-lg border border-[#12344a] bg-[#050f1b] p-3">
          <div className="mb-2 flex items-center justify-between text-xs font-bold">
            <span>LIVE CONFLUENCE RULES</span>
            <span className="font-mono text-cyan-300">{s.passed}/7 PASSED</span>
          </div>
          <ul className="space-y-1.5 font-mono text-[10px]">
            {s.rules.map((r) => (
              <li key={r.label} className="flex items-start justify-between gap-2" style={{ color: r.ok ? UP : '#64748b' }}>
                <span className="flex items-start gap-1">
                  {r.ok ? <CheckCircle2 className="mt-px h-3 w-3 shrink-0" /> : <XCircle className="mt-px h-3 w-3 shrink-0" />}
                  {r.label}
                </span>
                <span className="shrink-0 tabular-nums">{r.note}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2 text-center font-mono text-xs">
          <div className="rounded border border-[#12344a] bg-[#050f1b] p-2">
            <div className="text-[9px] text-slate-400">SUPPORT 1</div>
            <div className="font-bold tabular-nums" style={{ color: UP }}>₹{fmt(s.s1)}</div>
          </div>
          <div className="rounded border border-cyan-400/40 bg-cyan-500/5 p-2">
            <div className="text-[9px] text-cyan-300">OB ZONE</div>
            <div className="font-bold tabular-nums text-cyan-300">
              ₹{fmt(s.obLo)}–{fmt(s.obHi)}
            </div>
          </div>
          <div className="rounded border border-[#12344a] bg-[#050f1b] p-2">
            <div className="text-[9px] text-slate-400">RESISTANCE 1</div>
            <div className="font-bold tabular-nums" style={{ color: DN }}>₹{fmt(s.r1)}</div>
          </div>
        </div>
        <p className="mt-1 text-center font-mono text-[8px] text-slate-500">levels aaj ke day low / mid / high se</p>

        <div className="mt-4 rounded border border-[#12344a] p-2">
          <div className="mb-1.5 flex justify-between font-mono text-[9px] font-bold">
            <span style={{ color: UP }}>BULLISH EVIDENCE</span>
            <span style={{ color: DN }}>BEARISH EVIDENCE</span>
          </div>
          <PressureBars rows={s.rows} h={5} labels />
        </div>

        <button
          type="button"
          onClick={onOpenChart}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-cyan-400"
        >
          <Zap className="h-4 w-4" />
          Open Chart
        </button>
      </div>
    </div>
  );
}

/* ───────────────────────── main ───────────────────────── */

function OrderBlockMatrix({
  stocks,
  onOpenChart,
}: {
  stocks: MatrixInput[];
  onOpenChart: (s: { name: string; symbol: string }) => void;
}) {
  const [limit, setLimit] = useState(15);
  const [sel, setSel] = useState<Scored | null>(null);

  const scored = useMemo(() => {
    const maxTurn = Math.max(0, ...stocks.map((s) => s.turnover));
    const vols = stocks.map((s) => s.volume).filter((v) => v > 0).sort((a, b) => a - b);
    const medVol = vols.length ? vols[Math.floor(vols.length / 2)] : 0;
    return stocks.map((s) => scoreStock(s, maxTurn, medVol));
  }, [stocks]);

  const bull = useMemo(() => scored.filter((s) => s.bullish).sort((a, b) => b.score - a.score || b.changePct - a.changePct), [scored]);
  const bear = useMemo(() => scored.filter((s) => !s.bullish).sort((a, b) => b.score - a.score || a.changePct - b.changePct), [scored]);

  const total = bull.length + bear.length;
  const bullPct = total ? Math.round((bull.length / total) * 100) : 50;
  const bullT = bull.reduce((a, s) => a + s.turnover, 0);
  const bearT = bear.reduce((a, s) => a + s.turnover, 0);
  const flowPct = bullT + bearT > 0 ? Math.round((bullT / (bullT + bearT)) * 100) : 50;
  const live = total > 0;
  const selLive = sel ? scored.find((s) => s.symbol === sel.symbol) ?? sel : null; // modal bhi live update hota rahe

  const limits = [15, 30, 60, 9999];
  const nextLimit = limits[(limits.indexOf(limit) + 1) % limits.length];

  return (
    <div className="flex flex-col gap-2.5">
      <style>{`@keyframes obm-ping { 0% { transform: scale(1); opacity: .8; } 100% { transform: scale(2.6); opacity: 0; } } .obm-ping { animation: obm-ping 1.8s ease-out infinite; will-change: transform, opacity; } @media (prefers-reduced-motion: reduce) { .obm-ping { animation: none; } }`}</style>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#0f3b52] bg-[#06121f] px-3 py-2" style={{ boxShadow: 'inset 0 0 26px rgba(34,211,238,.06)' }}>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-wider text-slate-400">
            <Layers className="h-3 w-3 text-cyan-300" />
            OrderBlock Terminal / Matrix Engine
          </div>
          <h3 className="text-[15px] font-extrabold tracking-tight text-cyan-300 sm:text-xl" style={{ textShadow: '0 0 12px rgba(34,211,238,.45)' }}>
            ORDER-BLOCK SPLIT MATRIX
          </h3>
        </div>
        <div className="flex items-center gap-2 font-mono text-[10px]">
          <span className="flex items-center gap-1.5 rounded-full px-2 py-0.5 font-bold" style={{ background: live ? 'rgba(45,212,191,.12)' : 'rgba(100,116,139,.15)', color: live ? UP : '#94a3b8' }}>
            <span className="relative flex h-1.5 w-1.5">
              {live && <span className="obm-ping absolute inset-0 rounded-full" style={{ background: UP }} />}
              <span className="relative h-1.5 w-1.5 rounded-full" style={{ background: live ? UP : '#64748b' }} />
            </span>
            {live ? 'LIVE SCANNER' : 'WAITING'}
          </span>
          <span className="border-l border-[#12344a] pl-2 text-slate-400">{total} F&amp;O LIVE</span>
        </div>
      </div>

      <div className="flex flex-col items-stretch md:flex-row">
        <div className="flex w-full shrink-0 flex-col gap-2.5 pb-2.5 md:w-56 md:pb-0">
          <div className="rounded-md border border-[#0f3b52] bg-[#06121f] p-3.5">
            <div className="flex items-baseline justify-between font-mono">
              <div>
                <div className="text-[9px] font-bold tracking-widest" style={{ color: UP }}>● BULLISH</div>
                <div className="text-3xl font-extrabold tabular-nums" style={{ color: UP }}>{bull.length}</div>
              </div>
              <div className="text-right">
                <div className="text-[9px] font-bold tracking-widest" style={{ color: DN }}>BEARISH ●</div>
                <div className="text-3xl font-extrabold tabular-nums" style={{ color: DN }}>{bear.length}</div>
              </div>
            </div>
            <div className="mt-2.5 flex h-2 overflow-hidden rounded-full bg-slate-800">
              <div className="h-full transition-all duration-300" style={{ width: `${bullPct}%`, background: UP }} />
              <div className="h-full flex-1" style={{ background: DN }} />
            </div>
            <div className="mt-1.5 flex justify-between font-mono text-[9px] text-slate-400">
              <span>{bullPct}% by count</span>
              <span>{100 - bullPct}%</span>
            </div>
            <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-slate-800">
              <div className="h-full transition-all duration-300" style={{ width: `${flowPct}%`, background: '#22d3ee' }} />
              <div className="h-full flex-1" style={{ background: '#f59e0b' }} />
            </div>
            <div className="mt-1.5 flex justify-between font-mono text-[9px] text-slate-400">
              <span>{flowPct}% turnover bullish</span>
              <span>{100 - flowPct}%</span>
            </div>
          </div>

          <div className="rounded-md border border-[#0f3b52] bg-[#06121f] p-3 font-mono text-[10px] leading-relaxed text-slate-400">
            <div className="mb-1 flex items-center gap-1 font-bold text-slate-200">
              <Sparkles className="h-3 w-3 text-cyan-300" /> Matrix Architecture
            </div>
            <p>
              • <b className="text-slate-200">Pressure bars</b> = live evidence: <span style={{ color: UP }}>teal</span> bullish, <span style={{ color: DN }}>orange</span> bearish (MOVE, VWAP, RANGE, OI, VOLUME).
            </p>
            <p className="mt-1">
              • <b className="text-slate-200">Bade cards</b> = sabse zyada live score wale 3 stocks.
            </p>
            <p className="mt-1">
              • <b className="text-slate-200">Card par tap</b> = rules, levels aur chart.
            </p>
          </div>
        </div>

        <div className="hidden w-14 shrink-0 md:block">
          <MatrixConnectors nBull={bull.length} nBear={bear.length} />
        </div>

        <div className="min-w-0 flex-1 space-y-2.5">
          {!live ? (
            <div className="rounded-md border border-[#0f3b52] bg-[#06121f] py-12 text-center text-sm text-slate-500">Upstox live quotes ka wait…</div>
          ) : (
            <>
              <div>
                <div className="mb-1 flex items-center justify-between font-mono text-[10px] font-bold" style={{ color: UP }}>
                  <span className="flex items-center gap-1">
                    <TrendingUp className="h-3.5 w-3.5" /> BULLISH ORDER BLOCKS ({bull.length})
                  </span>
                  <span className="text-[9px] font-normal text-slate-500">Order flow accumulation</span>
                </div>
                <MatrixHalf list={bull.slice(0, limit)} up onSelect={setSel} />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between font-mono text-[10px] font-bold" style={{ color: DN }}>
                  <span className="flex items-center gap-1">
                    <TrendingDown className="h-3.5 w-3.5" /> BEARISH ORDER BLOCKS ({bear.length})
                  </span>
                  <span className="text-[9px] font-normal text-slate-500">Order flow distribution</span>
                </div>
                <MatrixHalf list={bear.slice(0, limit)} up={false} onSelect={setSel} />
              </div>
              {total > 30 && (
                <button
                  type="button"
                  onClick={() => setLimit(nextLimit)}
                  className="w-full rounded-md border border-cyan-400/40 bg-cyan-500/5 py-1.5 font-mono text-[10px] font-bold text-cyan-300 hover:bg-cyan-500/10"
                >
                  {nextLimit === 9999 ? 'SHOW ALL' : `SHOW ${nextLimit} PER SIDE`} ▾ (abhi {limit >= 9999 ? 'ALL' : limit})
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {selLive && (
        <MatrixModal
          s={selLive}
          onClose={() => setSel(null)}
          onOpenChart={() => {
            onOpenChart({ name: selLive.name, symbol: selLive.symbol });
            setSel(null);
          }}
        />
      )}
    </div>
  );
}

export const MarketSectorFlow: React.FC = () => {
  /* live quotes: store har tick par badalta hai, UI ko max ~1 baar/sec render karte hain (phone par smooth) */
  const [quotes, setQuotes] = useState(() => useMarketStore.getState().quotes);
  useEffect(() => {
    let latest = useMarketStore.getState().quotes;
    let dirty = false;
    const unsub = useMarketStore.subscribe((st) => {
      if (st.quotes !== latest) {
        latest = st.quotes;
        dirty = true;
      }
    });
    const id = setInterval(() => {
      if (dirty) {
        dirty = false;
        setQuotes(latest);
      }
    }, 1000);
    return () => {
      unsub();
      clearInterval(id);
    };
  }, []);
  const openChart = useMarketStore((s) => s.openChart);
  const [view, setView] = useState<'flow' | 'matrix'>('flow');
  const [focus, setFocus] = useState<string | null>(null);
  const [spotlight, setSpotlight] = useState<LiveStock | null>(null);
  const clock = useIST();

  /* stage width (px) — geometry isi se nikalti hai */
  const stageRef = useRef<HTMLDivElement>(null);
  const [cw, setCw] = useState(360);
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const upd = () => setCw(Math.max(300, el.clientWidth));
    upd();
    const ro = new ResizeObserver(upd);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* every live stock, per sector (same stock can sit in more than one sector) */
  const liveStocks: LiveStock[] = useMemo(() => {
    const out: LiveStock[] = [];
    for (const sec of INITIAL_SECTORS_DATA) {
      for (const st of sec.stocks) {
        const q = quotes[st.symbol];
        if (!q || !(q.ltp > 0)) continue;
        const prev = q.prevClose > 0 ? q.prevClose : q.open || q.ltp;
        const change = stockChange(q.ltp, prev);
        const oi = q.oi || 0;
        const oiPrev =
          q.prevOi && q.prevOi > 0
            ? q.prevOi
            : oi > 0 && q.oiChangePct != null
              ? oi / (1 + q.oiChangePct / 100)
              : oi;
        const lv = levelsFromQuote(q);
        const o = q.open > 0 ? q.open : prev;
        out.push({
          symbol: st.symbol,
          name: st.name,
          sectorId: sec.id,
          sectorName: sec.name,
          ltp: q.ltp,
          prevClose: prev,
          open: o,
          high: q.high || q.ltp,
          low: q.low || q.ltp,
          volume: q.volume || 0,
          turnover: q.ltp * (q.volume || 0),
          oi,
          oiPrev,
          vwap: q.vwap || 0,
          changePct: change,
          support1: lv.support1,
          zoneLo: lv.zoneLo,
          zoneHi: lv.zoneHi,
          resistance1: lv.resistance1,
          confluence: scoreConfluence(q, change),
          oiClass: classifyOI(change, oi - oiPrev),
          hasOI: oi > 0 && oiPrev > 0,
          spark: [o, (o + (q.low || o)) / 2, q.low || o, (q.high || o + q.ltp) / 2, q.high || q.ltp, q.ltp],
        });
      }
    }
    return out;
  }, [quotes]);

  /* market-wide numbers: har symbol sirf ek baar */
  const unique: LiveStock[] = useMemo(() => {
    const seen = new Set<string>();
    return liveStocks.filter((s) => (seen.has(s.symbol) ? false : (seen.add(s.symbol), true)));
  }, [liveStocks]);

  /* Order-Block Matrix ke liye live input (koi demo data nahi) */
  const matrixStocks = useMemo(
    () =>
      unique.map((s) => ({
        symbol: s.symbol,
        name: s.name,
        sector: SHORT[s.sectorId] || s.sectorName,
        ltp: s.ltp,
        prevClose: s.prevClose,
        open: s.open,
        high: s.high,
        low: s.low,
        vwap: s.vwap,
        volume: s.volume,
        turnover: s.turnover,
        oi: s.oi,
        oiPrev: s.oiPrev,
        hasOI: s.hasOI,
        changePct: s.changePct,
      })),
    [unique],
  );

  const sectorStats: SectorStat[] = useMemo(() => {
    return INITIAL_SECTORS_DATA.map((sec, idx) => {
      const stocks = liveStocks
        .filter((s) => s.sectorId === sec.id)
        .sort((a, b) => b.turnover - a.turnover || Math.abs(b.changePct) - Math.abs(a.changePct));
      const avg = stocks.length ? stocks.reduce((a, s) => a + s.changePct, 0) / stocks.length : 0;
      return {
        id: sec.id,
        name: sec.name,
        idx,
        avgChange: avg,
        turnover: stocks.reduce((a, s) => a + s.turnover, 0),
        stocks,
        up: avg >= 0,
      };
    }).filter((s) => s.stocks.length > 0);
  }, [liveStocks]);


  /* 22 sectors: gainers upar -> losers neeche, bina data wale last me */
  const orbit: Orbit[] = useMemo(() => {
    const withData: Orbit[] = [...sectorStats].sort((a, b) => b.avgChange - a.avgChange).map((s) => ({ ...s, has: true }));
    const have = new Set(withData.map((s) => s.id));
    const rest: Orbit[] = INITIAL_SECTORS_DATA.map((sec, idx) => ({
      id: sec.id,
      name: sec.name,
      idx,
      avgChange: 0,
      turnover: 0,
      stocks: [],
      up: true,
      has: false,
    })).filter((s) => !have.has(s.id));
    return [...withData, ...rest];
  }, [sectorStats]);


  /* har sector ka top stock (turnover se), duplicate nahi */
  const picks = useMemo(() => {
    const used = new Set<string>();
    const map = new Map<string, LiveStock>();
    for (const sec of orbit) {
      if (!sec.has) continue;
      const cand = [...sec.stocks].sort((a, b) => b.turnover - a.turnover);
      const pick = cand.find((c) => !used.has(c.symbol)) || cand[0];
      if (pick) {
        used.add(pick.symbol);
        map.set(sec.id, pick);
      }
    }
    return map;
  }, [orbit]);

  /* right side tiles: default = har sector ka top stock; sector chuna ho to uske saare stocks. Hamesha gainers -> losers */
  const items: TileItem[] = useMemo(() => {
    if (focus) {
      const sec = orbit.find((s) => s.id === focus);
      return sec ? [...sec.stocks].sort((a, b) => b.changePct - a.changePct).slice(0, TILE_MAX).map((stock) => ({ stock, secId: sec.id })) : [];
    }
    const out: TileItem[] = [];
    for (const sec of orbit) {
      const p = picks.get(sec.id);
      if (p) out.push({ stock: p, secId: sec.id });
    }
    return out.sort((a, b) => b.stock.changePct - a.stock.changePct);
  }, [focus, orbit, picks]);

  /* ───────── market numbers ───────── */
  const advancing = unique.filter((s) => s.changePct > 0).length;
  const declining = unique.filter((s) => s.changePct < 0).length;
  const upT = unique.filter((s) => s.changePct > 0).reduce((a, s) => a + s.turnover, 0);
  const dnT = unique.filter((s) => s.changePct < 0).reduce((a, s) => a + s.turnover, 0);
  const totalT = upT + dnT;
  const buyPct = totalT > 0 ? (upT / totalT) * 100 : 50;
  const breadthPct = advancing + declining > 0 ? (advancing / (advancing + declining)) * 100 : 50;
  const bias = (buyPct + breadthPct) / 2;
  const biasLabel = bias >= 55 ? 'BULLISH' : bias <= 45 ? 'BEARISH' : 'NEUTRAL';
  const hasData = unique.length > 0;

  const withVwap = unique.filter((s) => s.vwap > 0);
  const vwapPct = withVwap.length ? (withVwap.filter((s) => s.ltp > s.vwap).length / withVwap.length) * 100 : 0;
  const ranged = unique.filter((s) => s.high > s.low);
  const rangePos = ranged.length ? (ranged.reduce((a, s) => a + (s.ltp - s.low) / (s.high - s.low), 0) / ranged.length) * 100 : 0;

  const oiStocks = unique.filter((s) => s.hasOI);
  const longN = oiStocks.filter((s) => s.oiClass === 'LBU' || s.oiClass === 'SC').length;
  const shortN = oiStocks.filter((s) => s.oiClass === 'SBU' || s.oiClass === 'LU').length;
  const lsShare = longN + shortN > 0 ? (longN / (longN + shortN)) * 100 : 0;
  const lsRatio = shortN > 0 ? longN / shortN : longN > 0 ? longN : 0;

  /* sonar waveform: net flow (-1..1) ka history, har 3 sec */
  const flowRef = useRef(0);
  flowRef.current = totalT > 0 ? (upT - dnT) / totalT : 0;
  const hasRef = useRef(false);
  hasRef.current = hasData;
  const [wave, setWave] = useState<number[]>([]);
  useEffect(() => {
    const push = () => {
      if (!hasRef.current) return;
      setWave((w) => [...w, flowRef.current].slice(-60));
    };
    const first = setTimeout(push, 800);
    const id = setInterval(push, 3000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);

  /* live breakout telemetry: ticks ke beech ke events */
  const snap = useRef<Record<string, { ltp: number; high: number; low: number; vwap: number }>>({});
  const lastEv = useRef<Record<string, number>>({});
  const evId = useRef(0);
  const [events, setEvents] = useState<Ev[]>([]);
  useEffect(() => {
    const now = Date.now();
    const stamp = new Date(now + 19800000).toISOString().slice(11, 19);
    const fresh: Ev[] = [];
    for (const s of unique) {
      const p = snap.current[s.symbol];
      if (p) {
        const add = (kind: string, txt: string, up: boolean) => {
          const key = s.symbol + kind;
          if (now - (lastEv.current[key] || 0) < 45000) return;
          lastEv.current[key] = now;
          fresh.push({ id: ++evId.current, t: stamp, sym: s.symbol, txt, up });
        };
        if (p.high > 0 && s.high > p.high && s.ltp >= s.high * 0.9995) add('H', 'Day High Breakout', true);
        else if (p.low > 0 && s.low < p.low && s.ltp <= s.low * 1.0005) add('L', 'Day Low Breakdown', false);
        if (s.vwap > 0 && p.vwap > 0) {
          const a = p.ltp - p.vwap;
          const b = s.ltp - s.vwap;
          if (a <= 0 && b > 0) add('V', 'VWAP Cross ↑', true);
          else if (a >= 0 && b < 0) add('V', 'VWAP Cross ↓', false);
        }
      }
      snap.current[s.symbol] = { ltp: s.ltp, high: s.high, low: s.low, vwap: s.vwap };
    }
    if (fresh.length) setEvents((prev) => [...fresh.reverse(), ...prev].slice(0, 40));
  }, [unique]);

  const exportCsv = () => {
    const header = ['Symbol', 'Name', 'Sector', 'LTP', 'Change %', 'Volume', 'Turnover (Rs)', 'OI', 'Signal'];
    const lines = unique.map((s) =>
      [s.symbol, s.name, s.sectorName, s.ltp, s.changePct.toFixed(2), s.volume, Math.round(s.turnover), s.oi, flowTag(s).full]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(','),
    );
    const blob = new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sector-flow-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };


  const vix = quotes['INDIAVIX'];
  const ribbon = [
    { label: 'NIFTY 50', q: quotes['NIFTY'] },
    { label: 'SENSEX', q: quotes['SENSEX'] },
    { label: 'BANK NIFTY', q: quotes['BANKNIFTY'] },
    { label: 'INDIA VIX', q: vix },
  ];

  /* ───────── stage geometry (px) ───────── */
  const wide = cw >= 720;
  const n = orbit.length;
  const m = items.length;
  const rowH = wide ? 54 : 44;
  const H = n * rowH + PAD * 2;
  const LZ = wide ? Math.round(Math.min(300, cw * 0.3)) : Math.round(Math.min(140, cw * 0.38));
  const RZ = wide ? Math.round(Math.min(380, cw * 0.36)) : Math.round(Math.max(142, Math.min(160, cw * 0.41)));
  const bd = wide ? 40 : 30; // hex badge
  const ch = rowH - 6; // card height
  const th = wide ? rowH - 8 : rowH - 6; // tile height
  const portL = LZ + 6;
  const portR = cw - RZ - 6;
  const yRow = (i: number) => PAD + rowH * (i + 0.5);
  const yTile = (j: number) => PAD + ((H - PAD * 2) * (j + 0.5)) / Math.max(1, m);
  const maxT = Math.max(1, ...orbit.map((s) => s.turnover));

  /* strands: sector port -> stock port, braided, gradient by move */
  const lineKey =
    orbit.map((s) => `${s.id}:${s.has ? colorFor(s.avgChange) : 'x'}:${Math.round((s.turnover / maxT) * 6)}`).join('|') +
    '#' +
    items.map((t) => t.secId + t.stock.symbol + colorFor(t.stock.changePct)).join(',');

  const flow = useMemo(() => {
    const paths: { d: string; stroke: string; w: number; o: number; glow?: boolean; c?: string }[] = [];
    const grads: { id: string; a: string; b: string }[] = [];
    const dust: { x: number; y: number; c: string; r: number }[] = [];
    const rowOf = new Map(orbit.map((s, i) => [s.id, i]));
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    items.forEach((it, j) => {
      const i = rowOf.get(it.secId);
      const sec = i != null ? orbit[i] : undefined;
      if (i == null || !sec || !sec.has) return;
      const yl = yRow(i);
      const yr = yTile(j);
      const ca = colorFor(sec.avgChange);
      const cb = colorFor(it.stock.changePct);
      const gid = `fg${j}`;
      grads.push({ id: gid, a: ca, b: cb });
      const k = focus ? 3 : 4 + Math.round((sec.turnover / maxT) * 4);
      const dx = portR - portL;
      for (let s = 0; s < k; s++) {
        const off = (s - (k - 1) / 2) * 1.7;
        const c1 = 0.36 + 0.13 * Math.sin(s * 1.7 + i);
        const c2 = 0.36 + 0.13 * Math.cos(s * 1.3 + j);
        const d = `M${portL},${yl + off} C${portL + dx * c1},${yl + off} ${portR - dx * c2},${yr + off * 0.6} ${portR},${yr + off * 0.6}`;
        const mid = s === Math.floor(k / 2);
        paths.push({ d, stroke: `url(#${gid})`, w: mid ? 1.5 : 0.9, o: mid ? 0.95 : 0.55, c: cb });
        if (mid) paths.push({ d, stroke: `url(#${gid})`, w: 5, o: 0.12, glow: true });
      }
      for (let q = 0; q < 5; q++) {
        dust.push({ x: portL - 6 - rnd() * 14, y: yl + (rnd() - 0.5) * 12, c: ca, r: 0.5 + rnd() * 0.8 });
        dust.push({ x: portR + 6 + rnd() * 14, y: yr + (rnd() - 0.5) * 12, c: cb, r: 0.5 + rnd() * 0.8 });
      }
    });
    return { paths, grads, dust };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineKey, focus, cw, H, LZ, RZ]);

  /* pulse: har connecting line par chamakta dot (head + comet tail), alag-alag speed */
  const dots = useMemo(() => {
    const mids = flow.paths.filter((p) => !p.glow && p.w > 1.2);
    return mids.flatMap((p, i) => {
      const dur = 1.9 + ((i * 37) % 17) / 10; // 1.9s .. 3.5s
      const dl = -(((i * 53) % 29) / 10); // negative delay = pehle se chalta hua
      const c = p.c || '#22d3ee';
      const vars = { ['--d' as string]: `${dur.toFixed(2)}s` };
      return [
        <span
          key={`h${i}`}
          className="sfo-dot"
          style={{ ...vars, offsetPath: `path('${p.d}')`, animationDelay: `${dl.toFixed(2)}s`, background: '#fff', boxShadow: `0 0 8px 3px ${c}` } as React.CSSProperties}
        />,
        <span
          key={`t${i}`}
          className="sfo-dot sfo-tail"
          style={{ ...vars, offsetPath: `path('${p.d}')`, animationDelay: `${(dl + 0.16).toFixed(2)}s`, background: c, boxShadow: `0 0 6px 2px ${c}` } as React.CSSProperties}
        />,
      ];
    });
  }, [flow]);

  /* ports par ping rings (sector side + stock side) */
  const pings = useMemo(() => {
    const out: React.ReactNode[] = [];
    orbit.forEach((sec, i) => {
      if (!sec.has) return;
      out.push(
        <span
          key={`pl${sec.id}`}
          className="sfo-ping"
          style={{ left: portL - 3, top: yRow(i) - 3, borderColor: colorFor(sec.avgChange), animationDelay: `${(-((i * 0.31) % 2.4)).toFixed(2)}s` }}
        />,
      );
    });
    items.forEach((it, j) => {
      out.push(
        <span
          key={`pr${j}`}
          className="sfo-ping"
          style={{ left: portR - 3, top: yTile(j) - 3, borderColor: colorFor(it.stock.changePct), animationDelay: `${(-((j * 0.37) % 2.4)).toFixed(2)}s` }}
        />,
      );
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineKey, cw, H, portL, portR]);

  const stageSvg = useMemo(
    () => (
      <svg width={cw} height={H} className="absolute inset-0" style={{ willChange: 'transform' }} aria-hidden="true">
        <defs>
          {flow.grads.map((g) => (
            <linearGradient key={g.id} id={g.id} gradientUnits="userSpaceOnUse" x1={portL} y1="0" x2={portR} y2="0">
              <stop offset="0" stopColor={g.a} />
              <stop offset="1" stopColor={g.b} />
            </linearGradient>
          ))}
        </defs>
        <line x1={portL} x2={portL} y1={PAD} y2={H - PAD} stroke="#22d3ee" strokeOpacity="0.35" strokeDasharray="1 5" strokeWidth="2" />
        <line x1={portR} x2={portR} y1={PAD} y2={H - PAD} stroke="#fb923c" strokeOpacity="0.35" strokeDasharray="1 5" strokeWidth="2" />
        {flow.paths.map((p, i) => (
          <path key={i} d={p.d} fill="none" stroke={p.stroke} strokeWidth={p.w} strokeOpacity={p.o} strokeLinecap="round" />
        ))}
        {flow.dust.map((d, i) => (
          <circle key={i} cx={d.x} cy={d.y} r={d.r} fill={d.c} opacity="0.7" />
        ))}
      </svg>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [flow, cw, H, portL, portR],
  );

  /* bottom analytics */
  const top5 = useMemo(() => {
    const ids = new Set(orbit.filter((s) => s.has).slice(0, 5).map((s) => s.id));
    const seen = new Set<string>();
    return liveStocks.filter((s) => ids.has(s.sectorId) && !seen.has(s.symbol) && (seen.add(s.symbol), true));
  }, [orbit, liveStocks]);
  const mAll = metricsOf(unique);
  const mTop = metricsOf(top5);

  const bars = useMemo(
    () =>
      [...sectorStats]
        .sort((a, b) => b.turnover - a.turnover)
        .slice(0, 8)
        .map((s) => ({ id: s.id, adv: s.stocks.filter((x) => x.changePct > 0).length, dec: s.stocks.filter((x) => x.changePct < 0).length })),
    [sectorStats],
  );
  const maxBar = Math.max(1, ...bars.map((b) => Math.max(b.adv, b.dec)));

  const radarPts = orbit.map((s, k) => {
    const a = (k / Math.max(1, n)) * Math.PI * 2 - Math.PI / 2;
    const r = s.has ? 30 + Math.max(-1, Math.min(1, s.avgChange / 3)) * 22 : 30;
    return { x: 55 + r * Math.cos(a), y: 55 + r * Math.sin(a), ax: 55 + 50 * Math.cos(a), ay: 55 + 50 * Math.sin(a), has: s.has, up: s.avgChange >= 0 };
  });
  const lsAng = Math.PI + (Math.max(0, Math.min(100, lsShare)) / 100) * Math.PI;

  return (
    <div className="w-full text-slate-200 flex flex-col gap-2.5 pb-4">
      <style>{`
        .sfo-dot { will-change: transform; position: absolute; left: 0; top: 0; width: 4px; height: 4px; margin: -2px 0 0 -2px; border-radius: 9999px; offset-rotate: 0deg; pointer-events: none; animation: sfo-travel var(--d, 2.6s) linear infinite; }
        .sfo-tail { width: 3px; height: 3px; margin: -1.5px 0 0 -1.5px; opacity: .6; }
        .sfo-ping { position: absolute; width: 6px; height: 6px; border-radius: 9999px; border: 1.5px solid; will-change: transform, opacity; animation: sfo-ping 2.4s ease-out infinite; pointer-events: none; }
        @keyframes sfo-ping { 0% { transform: scale(1); opacity: .85; } 100% { transform: scale(3.8); opacity: 0; } }
        @keyframes sfo-travel { from { offset-distance: 0%; } to { offset-distance: 100%; } }
        .sfo-noscroll { scrollbar-width: none; }
        .sfo-noscroll::-webkit-scrollbar { display: none; }
        @media (prefers-reduced-motion: reduce) { .sfo-dot, .sfo-ping { animation: none; } }
      `}</style>

      {/* ─── header ─── */}
      <header className="relative rounded-md border border-[#0f3b52] bg-[#06121f] px-3 pt-2.5 pb-2" style={{ boxShadow: 'inset 0 0 26px rgba(34,211,238,.06)' }}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className={`text-[11px] font-extrabold ${clock.open ? 'text-teal-300' : 'text-rose-400'}`}>{clock.open ? '● OPEN' : '● CLOSED'}</div>
            <div className="text-[8.5px] text-slate-400 tabular-nums">{clock.time} IST</div>
          </div>
          <div className="text-center">
            <h2 className="text-[18px] sm:text-[26px] font-extrabold tracking-[0.04em] leading-none text-cyan-300" style={{ textShadow: '0 0 14px rgba(34,211,238,.55)' }}>
              SECTOR FLOW MAP
            </h2>
            <p className="mt-1 text-[8.5px] sm:text-[11px] font-semibold tracking-[0.12em] text-slate-400">INDIAN MARKET · 22 SECTOR MODE</p>
          </div>
          <button
            type="button"
            onClick={exportCsv}
            disabled={!hasData}
            aria-label="Export CSV"
            className="rounded-md border border-cyan-400/40 p-1.5 text-cyan-300 hover:bg-cyan-500/10 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-cyan-300"
          >
            <Download size={13} />
          </button>
        </div>
        <div className="mt-2 flex gap-1.5" role="tablist" aria-label="Market view">
          {([
            ['flow', 'SECTOR FLOW'],
            ['matrix', 'ORDER-BLOCK MATRIX'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={view === id}
              onClick={() => setView(id)}
              className={`flex-1 rounded-md border px-2 py-1.5 text-[10px] font-extrabold tracking-[0.06em] transition-colors focus-visible:outline-2 focus-visible:outline-cyan-300 ${
                view === id ? 'border-cyan-400/70 bg-cyan-500/15 text-cyan-200' : 'border-[#0f3b52] bg-[#050c18] text-slate-400 hover:border-cyan-400/40'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="sfo-noscroll mt-2 flex gap-2.5 overflow-x-auto border-t border-[#0f3b52] pt-2">
          {ribbon.map(({ label, q }) => {
            const ok = !!q && q.ltp > 0;
            const up = (q?.changePct ?? 0) >= 0;
            const col = up ? '#2dd4bf' : '#fb923c';
            return (
              <div key={label} className="flex shrink-0 items-center gap-2 border-r border-[#0f3b52] pr-2.5 last:border-r-0">
                <div>
                  <div className="text-[8.5px] font-bold tracking-wide text-slate-400">{label}</div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-[12.5px] font-extrabold text-white tabular-nums">{ok ? fmt(q!.ltp) : '--'}</span>
                    <span className="text-[9.5px] font-bold tabular-nums" style={{ color: ok ? col : '#64748b' }}>
                      {ok ? pct(q!.changePct) : '--'}
                    </span>
                  </div>
                </div>
                <AreaSpark data={qSpark(q)} color={col} w={44} h={20} />
              </div>
            );
          })}
        </div>
      </header>

      <div className={view === 'flow' ? 'contents' : 'hidden'}>
      {/* ─── command deck ─── */}
      <section className="rounded-md border border-[#0f3b52] bg-[#050c18] p-2" style={{ boxShadow: 'inset 0 0 30px rgba(34,211,238,.04)' }}>
        <div className="mb-1.5 flex items-end text-[9px] sm:text-[12px] font-extrabold tracking-[0.04em] text-slate-200" style={{ paddingLeft: 2 }}>
          <div style={{ width: LZ }} className="truncate">
            22 SECTOR NODES<span className="hidden sm:inline text-slate-400"> [NSE-BASED]</span>
          </div>
          <div className="min-w-0 flex-1 truncate text-center sm:text-left">{wide ? '22 HIGH-FREQUENCY DATA HIGHWAYS' : 'HIGHWAYS'}</div>
          <div style={{ width: RZ }} className="truncate text-right sm:text-left">
            {focus ? (
              <button type="button" onClick={() => setFocus(null)} className="inline-flex items-center gap-1 rounded-full border border-cyan-400/50 bg-cyan-500/10 px-1.5 py-0.5 text-[8.5px] text-cyan-200">
                {SHORT[focus] || focus} <X size={9} />
              </button>
            ) : wide ? (
              'TOP INDIAN STOCKS BY SECTOR'
            ) : (
              'TOP STOCKS'
            )}
          </div>
        </div>

        <div
          ref={stageRef}
          className="relative w-full overflow-hidden rounded"
          style={{
            height: H,
            backgroundColor: '#040a14',
            backgroundImage: 'linear-gradient(rgba(34,211,238,.035) 1px, transparent 1px), linear-gradient(90deg, rgba(34,211,238,.035) 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        >
          {stageSvg}
          {dots}
          {pings}

          {/* sector plates */}
          {orbit.map((s, i) => {
            const Icon = ICONS[s.id] || Activity;
            const col = s.has ? colorFor(s.avgChange) : '#475569';
            const active = focus === s.id;
            const adv = s.stocks.filter((x) => x.changePct > 0).length;
            const dec = s.stocks.filter((x) => x.changePct < 0).length;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setFocus(active ? null : s.id)}
                aria-pressed={active}
                aria-label={`${s.name} ${s.has ? pct(s.avgChange) : 'no data'}`}
                className="absolute block text-left focus-visible:outline-2 focus-visible:outline-cyan-300"
                style={{ left: 2, top: yRow(i) - ch / 2, width: LZ, height: ch, opacity: focus && !active ? 0.5 : 1 }}
              >
                <span className="absolute" style={{ left: bd / 2, right: 0, top: 3, bottom: 3, clipPath: PLATE, background: `linear-gradient(90deg,${col},${col}55)` }}>
                  <span
                    className="absolute flex flex-col justify-center"
                    style={{ inset: 1.2, clipPath: PLATE, background: 'linear-gradient(90deg,#0a2335,#06121f)', paddingLeft: bd / 2 + 5, paddingRight: 11 }}
                  >
                    <span className="block truncate font-extrabold uppercase leading-tight text-white" style={{ fontSize: wide ? 11.5 : 9.5 }}>
                      {i + 1}. {wide ? s.name : SHORT[s.id] || s.name}
                    </span>
                    <span className="flex items-baseline gap-1.5 leading-tight">
                      <b className="tabular-nums" style={{ color: col, fontSize: wide ? 11.5 : 10 }}>
                        {s.has ? pct(s.avgChange) : '--'}
                      </b>
                      {s.has && (
                        <span className="text-[8px] tabular-nums text-slate-400">
                          <span className="text-teal-300">↑{adv}</span> <span className="text-orange-400">↓{dec}</span>
                        </span>
                      )}
                    </span>
                  </span>
                </span>
                <svg style={{ position: 'absolute', left: 0, top: (ch - bd) / 2 }} width={bd} height={bd} viewBox="0 0 40 40" aria-hidden="true">
                  <polygon points="20,1.5 37,10.5 37,29.5 20,38.5 3,29.5 3,10.5" fill="#06141f" stroke={col} strokeWidth="2.2" style={{ filter: `drop-shadow(0 0 4px ${col})` }} />
                </svg>
                <span className="absolute flex items-center justify-center" style={{ left: 0, top: (ch - bd) / 2, width: bd, height: bd, color: col }}>
                  <Icon size={Math.round(bd * 0.46)} strokeWidth={2} />
                </span>
              </button>
            );
          })}

          {/* stock tiles */}
          {items.map((it, j) => {
            const s = it.stock;
            const up = s.changePct >= 0;
            const col = colorFor(s.changePct);
            const fs = s.symbol.length > 9 ? 9 : s.symbol.length > 7 ? 10 : wide ? 12 : 10.5;
            return (
              <button
                key={`${it.secId}-${s.symbol}`}
                type="button"
                onClick={() => setSpotlight(s)}
                aria-label={`${s.symbol} ${pct(s.changePct)}`}
                className="absolute block text-left focus-visible:outline-2 focus-visible:outline-cyan-300"
                style={{ left: cw - RZ, top: yTile(j) - th / 2, width: RZ - 2, height: th, clipPath: TILE_CLIP, background: `linear-gradient(135deg,${col},${col}33)` }}
              >
                <span
                  className="absolute flex flex-col justify-between"
                  style={{ inset: 1.2, clipPath: TILE_CLIP, background: 'linear-gradient(180deg,#08202f,#050f1b)', padding: wide ? '5px 10px 4px 9px' : '3px 8px 2px 7px' }}
                >
                  <span className="flex items-baseline justify-between gap-1">
                    <span className="truncate font-extrabold leading-none text-white" style={{ fontSize: fs }}>
                      {s.symbol}
                    </span>
                    <span className="shrink-0 font-extrabold leading-none tabular-nums" style={{ color: col, fontSize: wide ? 12 : 10 }}>
                      {pct(s.changePct)}
                    </span>
                  </span>
                  <span className="flex items-end justify-between gap-1">
                    <AreaSpark data={s.spark} color={up ? '#2dd4bf' : '#fb923c'} w={Math.max(30, RZ - (wide ? 150 : 66))} h={wide ? 18 : 15} />
                    <span className="shrink-0 text-right leading-none">
                      <span className="block tabular-nums text-slate-200" style={{ fontSize: wide ? 10 : 8.5 }}>
                        {fmt(s.ltp)}
                      </span>
                      {wide && RZ >= 300 && (
                        <span className="block text-[8px] tabular-nums text-slate-500">
                          H {fmt(s.high)} · L {fmt(s.low)}
                        </span>
                      )}
                    </span>
                  </span>
                </span>
              </button>
            );
          })}

          {!hasData && <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-500">Upstox live quotes ka wait…</div>}
        </div>
      </section>

      {/* ─── trading tools & active analytics ─── */}
      <h3 className="px-0.5 text-[11px] sm:text-[15px] font-extrabold tracking-[0.03em] text-slate-100">
        TRADING TOOLS &amp; ACTIVE ANALYTICS <span className="text-cyan-300">[ALL 22 SECTORS AGGREGATE]</span>
      </h3>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
        <Panel n="1" title="VOLUME BREADTH & MARKET DELTA">
          <div className="flex items-start gap-2">
            <svg viewBox="0 0 150 110" className="min-w-0 flex-1" role="img" aria-label="Sector advance decline bars">
              {[20, 45, 70].map((y) => (
                <line key={y} x1="6" x2="148" y1={y} y2={y} stroke="#12344a" strokeDasharray="2 3" />
              ))}
              <line x1="6" x2="148" y1="96" y2="96" stroke="#2a5470" />
              {bars.map((b, i) => {
                const x = 10 + i * 17.5;
                const hs = (v: number) => (v / maxBar) * 66;
                return (
                  <g key={b.id}>
                    <Bar3D x={x} h={hs(b.adv)} color="#2dd4bf" base={96} />
                    <Bar3D x={x + 6.5} h={hs(b.dec)} color="#fb923c" base={96} />
                    <text x={x + 8} y="106" fontSize="4.8" fill="#94a3b8" textAnchor="middle">
                      {(SHORT[b.id] || b.id).slice(0, 4)}
                    </text>
                  </g>
                );
              })}
            </svg>
            <div className="shrink-0 text-right">
              <div className="text-[15px] font-extrabold leading-none tabular-nums text-teal-300">ADV {advancing}</div>
              <div className="my-0.5 text-[8px] text-slate-500">VS</div>
              <div className="text-[15px] font-extrabold leading-none tabular-nums text-orange-400">DECL {declining}</div>
              <div className="mt-2 text-[8px] font-bold tracking-wide text-slate-400">VOLUME DELTA</div>
              <div className={`text-[11px] font-extrabold tabular-nums ${upT - dnT >= 0 ? 'text-teal-300' : 'text-orange-400'}`}>
                {hasData ? `${upT - dnT >= 0 ? '+' : ''}${fmtCr(upT - dnT)}` : '--'}
              </div>
              <div className="mt-1 text-[8.5px] font-bold text-slate-300">{hasData ? `${biasLabel} ${bias.toFixed(0)}%` : '--'}</div>
            </div>
          </div>
          <div className="mt-1 flex h-1.5 overflow-hidden rounded-full bg-slate-800">
            <div className="h-full bg-teal-400" style={{ width: `${breadthPct}%` }} />
            <div className="h-full bg-orange-500" style={{ width: `${100 - breadthPct}%` }} />
          </div>
          {wave.length > 1 && (
            <svg viewBox="0 0 240 18" className="mt-1 h-4 w-full" aria-hidden="true">
              <line x1="0" y1="9" x2="240" y2="9" stroke="#12344a" />
              {wave.map((v, k) => {
                const x = 240 - (wave.length - k) * 4 + 2;
                const h = Math.max(0.6, Math.abs(v) * 8);
                return <line key={k} x1={x} x2={x} y1={9 - h} y2={9 + h} stroke={v >= 0 ? '#2dd4bf' : '#fb923c'} strokeWidth="1.8" strokeLinecap="round" />;
              })}
            </svg>
          )}
        </Panel>

        <Panel n="2" title="TECHNICAL MOMENTUM SCAN">
          <div className="text-center text-[8px] font-bold tracking-wide text-cyan-300/80">ALL 22 SECTORS</div>
          <div className="flex items-start justify-around">
            <Dial value={mAll.vw} label="ABOVE VWAP %" na={!Number.isFinite(mAll.vw)} />
            <Dial value={mAll.rp} label="RANGE POS %" na={!Number.isFinite(mAll.rp)} />
            <Dial value={mAll.ad} label="ADVANCING %" na={!Number.isFinite(mAll.ad)} />
          </div>
          <div className="mt-1 text-center text-[8px] font-bold tracking-wide text-cyan-300/80">TOP 5 SECTORS</div>
          <div className="flex items-start justify-around">
            <Dial value={mTop.vw} label="ABOVE VWAP %" na={!Number.isFinite(mTop.vw)} />
            <Dial value={mTop.rp} label="RANGE POS %" na={!Number.isFinite(mTop.rp)} />
            <Dial value={mTop.ad} label="ADVANCING %" na={!Number.isFinite(mTop.ad)} />
          </div>
          <p className="mt-1 text-center text-[8px] tracking-wide text-slate-500">[AVERAGES OF ALL 22 SECTORS &amp; TOP STOCKS]</p>
        </Panel>

        <Panel n="3" title="BREAKOUT SCALPING ALERTS">
          <div className="overflow-hidden rounded border border-[#1d4d6b] bg-[#04101c]">
            <div className="flex items-center justify-between border-b border-[#1d4d6b] bg-[#0a2b42] px-2 py-1 text-[9px] font-bold text-cyan-200">
              <span>LIVE EVENT FEED</span>
              <span className="text-slate-400">● ● ✕</span>
            </div>
            <ul className="max-h-[150px] min-h-[104px] space-y-0.5 overflow-y-auto px-2 py-1.5 font-mono" aria-live="polite">
              {events.length === 0 && <li className="py-4 text-center text-[9px] text-slate-500">Live events ka wait… (day high/low, VWAP cross)</li>}
              {events.map((e) => (
                <li key={e.id} className="flex items-center gap-2 text-[9.5px]">
                  <span className="shrink-0 tabular-nums text-slate-500">{e.t.slice(0, 5)}</span>
                  <span className="font-bold text-white">{e.sym}</span>
                  <span className={`min-w-0 flex-1 truncate ${e.up ? 'text-teal-300' : 'text-orange-300'}`}>{e.txt}</span>
                </li>
              ))}
            </ul>
          </div>
        </Panel>

        <Panel n="4" title="DERIVATIVES & RISK MONITOR">
          <div className="flex items-center justify-around gap-1">
            <div className="flex flex-col items-center">
              <svg viewBox="0 0 100 78" className="w-[100px]" role="img" aria-label="Long short build-up ratio">
                <defs>
                  <linearGradient id="lsg" gradientUnits="userSpaceOnUse" x1="10" y1="0" x2="90" y2="0">
                    <stop offset="0" stopColor="#3b82f6" />
                    <stop offset="0.5" stopColor="#2dd4bf" />
                    <stop offset="1" stopColor="#fb923c" />
                  </linearGradient>
                </defs>
                <path d="M10,56 A40,40 0 0 1 90,56" fill="none" stroke="#0f2a3d" strokeWidth="9" strokeLinecap="round" />
                <path d="M10,56 A40,40 0 0 1 90,56" fill="none" stroke="url(#lsg)" strokeWidth="9" strokeLinecap="round" opacity="0.85" />
                {oiStocks.length > 0 && (
                  <line x1="50" y1="56" x2={50 + 33 * Math.cos(lsAng)} y2={56 + 33 * Math.sin(lsAng)} stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
                )}
                <circle cx="50" cy="56" r="9" fill="#06141f" stroke="#22d3ee" strokeWidth="1.5" />
                <text x="50" y="59.5" textAnchor="middle" fill="#e6fbfa" fontSize="9.5" fontWeight="800">
                  {oiStocks.length ? lsRatio.toFixed(2) : '--'}
                </text>
                <text x="50" y="74" textAnchor="middle" fill="#94a3b8" fontSize="7.5" fontWeight="700">
                  LONG / SHORT
                </text>
              </svg>
              <span className="text-[8px] font-bold text-slate-400">{oiStocks.length ? `${longN} LONG · ${shortN} SHORT` : 'OI DATA NAHI'}</span>
              {oiStocks.length > 0 && <span className={`text-[9px] font-extrabold ${lsShare >= 50 ? 'text-teal-300' : 'text-orange-400'}`}>[{lsShare >= 50 ? 'BULLISH' : 'BEARISH'}]</span>}
            </div>
            <div className="flex flex-col items-center">
              <svg viewBox="0 0 110 110" className="w-[104px]" role="img" aria-label="Sector radar">
                {[15, 30, 45].map((r) => (
                  <circle key={r} cx="55" cy="55" r={r} fill="none" stroke={r === 30 ? '#2a5470' : '#12344a'} strokeDasharray={r === 30 ? '3 3' : undefined} />
                ))}
                {radarPts.map((p, k) => (
                  <line key={k} x1="55" y1="55" x2={p.ax} y2={p.ay} stroke="#12344a" strokeWidth="0.6" />
                ))}
                <polygon points={radarPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')} fill="rgba(45,212,191,.2)" stroke="#2dd4bf" strokeWidth="1.2" strokeLinejoin="round" />
                {radarPts.map((p, k) => (p.has ? <circle key={k} cx={p.x} cy={p.y} r="1.6" fill={p.up ? '#2dd4bf' : '#fb923c'} /> : null))}
              </svg>
              <span className="text-[8px] font-bold tracking-wide text-slate-400">SECTOR RADAR (RING = 0%)</span>
            </div>
          </div>
          <div className="mt-2 flex items-center gap-3 border-t border-[#0f3b52] pt-2">
            <div>
              <div className="text-[8px] font-bold tracking-wide text-slate-400">INDIA VIX</div>
              <div className="text-[17px] font-extrabold leading-none tabular-nums text-white">{vix && vix.ltp > 0 ? fmt(vix.ltp) : '--'}</div>
            </div>
            <div className={`text-[10px] font-bold tabular-nums ${(vix?.changePct ?? 0) >= 0 ? 'text-orange-400' : 'text-teal-300'}`}>
              {vix && vix.ltp > 0 ? pct(vix.changePct) : '--'}
            </div>
            <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-slate-800">
              <div className="h-full rounded-full" style={{ width: `${vix && vix.ltp > 0 ? Math.min(100, (vix.ltp / 40) * 100) : 0}%`, background: 'linear-gradient(90deg,#2dd4bf,#facc15,#fb923c)' }} />
            </div>
          </div>
        </Panel>
      </div>
      </div>

      {view === 'matrix' && <OrderBlockMatrix stocks={matrixStocks} onOpenChart={openChart} />}

      <SpotlightModal
        stock={spotlight}
        onClose={() => setSpotlight(null)}
        onChart={() => {
          if (!spotlight) return;
          openChart({ name: spotlight.name, symbol: spotlight.symbol });
          setSpotlight(null);
        }}
      />
    </div>
  );
};

export default MarketSectorFlow;
