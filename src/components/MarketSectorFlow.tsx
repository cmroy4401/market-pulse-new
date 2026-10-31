/**
 * MARKET TAB — SECTOR FLOW MAP (Orbital Radial design, live Upstox)
 * Drop-in replacement for src/components/MarketSectorFlow.tsx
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
  Cpu,
  Download,
  Factory,
  Fuel,
  Gem,
  Hammer,
  HeartPulse,
  Landmark,
  Network,
  Pill,
  Shield,
  ShoppingBasket,
  Truck,
  Tv,
  Wallet,
  X,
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

/* ───────────────────────── orbital theme ───────────────────────── */

const UP = '#2dd4bf'; // teal  (gainer)
const DN = '#fb923c'; // orange (loser)
const CARD = 'rounded-xl border border-[#123043] bg-[#06101c]';
const NODE_D = 30; // sector node circle
const LABEL_W = 70; // sector label width
const TH = 50; // tile height
const TG = 6; // tile gap
const PAD = 14;
const TILE_MAX = 24;

type Orbit = SectorStat & { has: boolean };
type Ev = { id: number; t: string; sym: string; txt: string; up: boolean };

const hex = (w: number, h: number) =>
  `polygon(9px 0, ${w - 9}px 0, ${w}px ${h / 2}px, ${w - 9}px ${h}px, 9px ${h}px, 0 ${h / 2}px)`;

function Gauge({ value, label, color, na }: { value: number; label: string; color: string; na?: boolean }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className="flex flex-col items-center">
      <svg viewBox="0 0 100 58" className="w-[88px]" role="img" aria-label={`${label} ${na ? 'no data' : Math.round(v) + '%'}`}>
        <path d="M10,50 A40,40 0 0 1 90,50" pathLength={100} fill="none" stroke="#10263a" strokeWidth="9" strokeLinecap="round" />
        {!na && v >= 1 && (
          <path
            d="M10,50 A40,40 0 0 1 90,50"
            pathLength={100}
            fill="none"
            stroke={color}
            strokeWidth="9"
            strokeLinecap="round"
            strokeDasharray={`${v} 100`}
            style={{ filter: `drop-shadow(0 0 4px ${color})` }}
          />
        )}
        <text x="50" y="46" textAnchor="middle" fill="#e6fbfa" fontSize="17" fontWeight="700">
          {na ? '--' : Math.round(v)}
        </text>
      </svg>
      <span className="text-[8.5px] font-bold tracking-wide text-slate-400 text-center leading-tight">{label}</span>
    </div>
  );
}

export const MarketSectorFlow: React.FC = () => {
  const quotes = useMarketStore((s) => s.quotes);
  const openChart = useMarketStore((s) => s.openChart);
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

  /* tiles: sector chuna ho to uske saare stocks, nahi to market ke top gainers + top losers */
  const tiles: LiveStock[] = useMemo(() => {
    if (focus) {
      const sec = sectorStats.find((s) => s.id === focus);
      return sec ? [...sec.stocks].sort((a, b) => b.changePct - a.changePct).slice(0, TILE_MAX) : [];
    }
    const byChg = [...unique].sort((a, b) => b.changePct - a.changePct);
    const g = byChg.filter((s) => s.changePct > 0).slice(0, 8);
    const l = byChg.filter((s) => s.changePct < 0).slice(-8);
    return [...g, ...l];
  }, [focus, sectorStats, unique]);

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

  /* ───────── stage geometry (px) ───────── */
  const n = orbit.length;
  const m = tiles.length;
  const tilesH = m > 0 ? m * (TH + TG) - TG : 0;
  const H = Math.max(n * 34 + PAD * 2, tilesH + PAD * 2, 420);
  const TILE_W = Math.round(Math.max(156, Math.min(280, cw * 0.46)));
  const tx = cw - TILE_W;
  const hy = H / 2;
  const nodeY = (i: number) => PAD + ((H - PAD * 2) * (i + 0.5)) / Math.max(1, n);
  const nodeX = (i: number) => {
    const t = n > 1 ? (i / (n - 1)) * 2 - 1 : 0;
    return 4 + 20 * t * t; // beech wale left me, kinare right me = arc
  };
  const nodeEnd = (i: number) => nodeX(i) + NODE_D + 4 + LABEL_W;
  const hx = Math.round((NODE_D + 4 + LABEL_W + 28 + tx) / 2);
  const tileY = (j: number) => (m > 0 ? PAD + (H - PAD * 2 - tilesH) / 2 + j * (TH + TG) : 0);

  const lines = useMemo(() => {
    const out: { d: string; c: string; w: number; o: number; glow?: boolean; pulse?: boolean }[] = [];
    const maxT = Math.max(1, ...orbit.map((s) => s.turnover));
    orbit.forEach((s, i) => {
      if (!s.has) return;
      const xs = nodeEnd(i);
      const ys = nodeY(i);
      const yh = hy + (n > 1 ? (i / (n - 1) - 0.5) * 16 : 0);
      const dim = focus && focus !== s.id ? 0.18 : 1;
      const o = (0.3 + Math.min(Math.abs(s.avgChange) / 2, 1) * 0.55) * dim;
      const w = 1 + (s.turnover / maxT) * 1.4;
      const c = s.up ? UP : DN;
      const d = `M${xs},${ys} C${xs + (hx - xs) * 0.55},${ys} ${hx - (hx - xs) * 0.45},${yh} ${hx},${yh}`;
      out.push({ d, c, w: w + 3, o: o * 0.18, glow: true });
      out.push({ d, c, w, o });
    });
    tiles.forEach((t, j) => {
      const ty = tileY(j) + TH / 2;
      const yh = hy + (m > 1 ? (j / (m - 1) - 0.5) * 16 : 0);
      const c = t.changePct >= 0 ? UP : DN;
      const d = `M${hx},${yh} C${hx + (tx - hx) * 0.55},${yh} ${tx - (tx - hx) * 0.45},${ty} ${tx},${ty}`;
      out.push({ d, c, w: 4.5, o: 0.12, glow: true });
      out.push({ d, c, w: 1.3, o: 0.75, pulse: true });
      const d2 = `M${hx},${yh} C${hx + (tx - hx) * 0.5},${yh + 3} ${tx - (tx - hx) * 0.5},${ty - 4} ${tx},${ty - 3}`;
      out.push({ d: d2, c, w: 0.8, o: 0.35 });
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orbit, tiles, focus, cw, H]);

  const idx = (sym: string) => quotes[sym];
  const focusName = focus ? orbit.find((s) => s.id === focus)?.name : null;

  const ribbon = [
    { label: 'NIFTY 50', q: idx('NIFTY') },
    { label: 'SENSEX', q: idx('SENSEX') },
    { label: 'BANK NIFTY', q: idx('BANKNIFTY') },
    { label: 'INDIA VIX', q: idx('INDIAVIX') },
  ];
  const vix = idx('INDIAVIX');

  return (
    <div className="w-full text-slate-200 flex flex-col gap-2.5 pb-4">
      <style>{`
        @keyframes sfo-dash { from { stroke-dashoffset: 22; } to { stroke-dashoffset: 0; } }
        @keyframes sfo-hub { 0%,100% { box-shadow: 0 0 14px 2px rgba(45,212,191,.45), inset 0 0 10px rgba(45,212,191,.35); } 50% { box-shadow: 0 0 24px 6px rgba(45,212,191,.6), inset 0 0 14px rgba(45,212,191,.5); } }
        .sfo-pulse { stroke-dasharray: 2 20; animation: sfo-dash 1.7s linear infinite; }
        .sfo-hub { animation: sfo-hub 2.4s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) { .sfo-pulse, .sfo-hub { animation: none; } }
      `}</style>

      {/* ─── header ─── */}
      <header className={`${CARD} p-3`} style={{ background: 'linear-gradient(180deg,#071826,#06101c)' }}>
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-[16px] sm:text-xl font-extrabold tracking-[0.12em] text-white leading-tight">SECTOR FLOW MAP</h2>
            <p className="text-[8.5px] sm:text-[10px] font-semibold tracking-[0.1em] text-teal-300/80">
              INDIAN MARKET · 22 SECTOR MODE · ORBITAL RADIAL
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div className="text-right">
              <div className={`text-[11px] font-extrabold ${clock.open ? 'text-teal-300' : 'text-rose-400'}`}>
                {clock.open ? '● OPEN' : '● CLOSED'}
              </div>
              <div className="text-[8.5px] text-slate-400 tabular-nums">{clock.time} IST</div>
            </div>
            <button
              type="button"
              onClick={exportCsv}
              disabled={!hasData}
              aria-label="Export CSV"
              className="rounded-md border border-teal-500/40 p-1.5 text-teal-300 hover:bg-teal-500/10 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-teal-300"
            >
              <Download size={13} />
            </button>
          </div>
        </div>
        <div className="mt-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2">
          {ribbon.map(({ label, q }) => {
            const ok = !!q && q.ltp > 0;
            const up = (q?.changePct ?? 0) >= 0;
            return (
              <div key={label} className="rounded-lg border border-[#123043] bg-[#050d18] px-2.5 py-1.5">
                <div className="text-[8.5px] font-bold tracking-wide text-slate-400">{label}</div>
                <div className="flex items-baseline justify-between gap-1">
                  <span className="text-[13px] font-extrabold text-white tabular-nums">{ok ? fmt(q!.ltp) : '--'}</span>
                  <span className={`text-[10px] font-bold tabular-nums ${ok ? (up ? 'text-teal-300' : 'text-orange-400') : 'text-slate-500'}`}>
                    {ok ? pct(q!.changePct) : '--'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </header>

      {/* ─── constellation stage ─── */}
      <section className={`${CARD} p-2.5`}>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <div className="min-w-0 truncate text-[9px] font-bold tracking-[0.06em] text-teal-300/90">22 SECTOR CONSTELLATION ORBIT</div>
          {focus ? (
            <button
              type="button"
              onClick={() => setFocus(null)}
              className="flex items-center gap-1 rounded-full border border-teal-400/50 bg-teal-500/10 px-2 py-0.5 text-[9px] font-bold text-teal-200"
            >
              {focusName} <X size={10} />
            </button>
          ) : (
            <div className="shrink-0 whitespace-nowrap text-[9px] font-bold tracking-[0.06em] text-slate-400">GAINERS ↑ LOSERS ↓</div>
          )}
        </div>

        <div
          ref={stageRef}
          className="relative w-full overflow-hidden rounded-lg"
          style={{
            height: H,
            background: `radial-gradient(circle at ${(hx / cw) * 100}% 50%, rgba(20,184,166,0.13), transparent 55%), #050b16`,
          }}
        >
          <svg width={cw} height={H} className="absolute inset-0" aria-hidden="true">
            <path
              d={orbit.map((_, i) => `${i ? 'L' : 'M'}${nodeX(i) + NODE_D / 2},${nodeY(i)}`).join(' ')}
              fill="none"
              stroke={UP}
              strokeOpacity="0.2"
              strokeDasharray="3 5"
            />
            {lines.map((l, i) => (
              <path
                key={i}
                d={l.d}
                fill="none"
                stroke={l.c}
                strokeWidth={l.w}
                strokeOpacity={l.o}
                strokeLinecap="round"
                className={l.pulse ? 'sfo-pulse' : undefined}
              />
            ))}
          </svg>

          {/* sector nodes */}
          {orbit.map((s, i) => {
            const Icon = ICONS[s.id] || Activity;
            const col = !s.has ? '#475569' : s.up ? UP : DN;
            const active = focus === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setFocus(active ? null : s.id)}
                aria-pressed={active}
                aria-label={`${s.name} ${s.has ? pct(s.avgChange) : 'no data'}`}
                className="absolute flex items-center gap-1 text-left focus-visible:outline-2 focus-visible:outline-teal-300 rounded-full"
                style={{ left: nodeX(i), top: nodeY(i) - NODE_D / 2, height: NODE_D, opacity: focus && !active ? 0.55 : 1 }}
              >
                <span
                  className="flex shrink-0 items-center justify-center rounded-full bg-[#04101a]"
                  style={{
                    width: NODE_D,
                    height: NODE_D,
                    border: `${active ? 2.5 : 1.5}px solid ${col}`,
                    color: col,
                    boxShadow: s.has ? `0 0 ${active ? 16 : 9}px -1px ${col}, inset 0 0 8px -3px ${col}` : 'none',
                  }}
                >
                  <Icon size={14} strokeWidth={2} />
                </span>
                <span className="block min-w-0" style={{ width: LABEL_W }}>
                  <span className="block truncate text-[8px] font-bold leading-[10px] text-slate-200">{s.name}</span>
                  <span className="block text-[10px] font-extrabold leading-[11px] tabular-nums" style={{ color: col }}>
                    {s.has ? pct(s.avgChange) : '--'}
                  </span>
                </span>
              </button>
            );
          })}

          {/* hub */}
          <div
            className="sfo-hub absolute rounded-full border border-teal-300/70"
            style={{
              left: hx - 15,
              top: hy - 15,
              width: 30,
              height: 30,
              background: 'radial-gradient(circle,#0f766e 0%,#042f2e 70%)',
            }}
            aria-hidden="true"
          />

          {/* tiles */}
          {tiles.map((s, j) => {
            const up = s.changePct >= 0;
            const col = up ? UP : DN;
            const tag = flowTag(s);
            return (
              <button
                key={s.symbol}
                type="button"
                onClick={() => setSpotlight(s)}
                className="absolute block focus-visible:outline-2 focus-visible:outline-teal-300"
                style={{ left: tx, top: tileY(j), width: TILE_W, height: TH, clipPath: hex(TILE_W, TH), background: `linear-gradient(90deg,${col},${col}55)` }}
                aria-label={`${s.symbol} ${pct(s.changePct)}`}
              >
                <span
                  className="absolute flex items-center gap-1.5 pl-3.5 pr-2.5"
                  style={{ inset: 1.2, clipPath: hex(TILE_W - 2.4, TH - 2.4), background: 'linear-gradient(180deg,#071a29,#050e19)' }}
                >
                  <span className="min-w-0 flex-1 text-left">
                    <span
                      className="block truncate font-extrabold leading-tight text-white"
                      style={{ fontSize: s.symbol.length > 9 ? 9 : s.symbol.length > 7 ? 10 : 11.5 }}
                    >
                      {s.symbol}
                    </span>
                    <span className={`block truncate text-[7.5px] font-bold leading-tight ${tag.cls.split(' ')[0]}`}>{tag.short}</span>
                  </span>
                  {TILE_W >= 210 && <Sparkline data={s.spark} up={up} w={36} h={18} />}
                  <span className="shrink-0 text-right">
                    <span className="block text-[9px] text-slate-300 tabular-nums leading-tight">{fmt(s.ltp)}</span>
                    <span className="block text-[11.5px] font-extrabold tabular-nums leading-tight" style={{ color: col }}>
                      {pct(s.changePct)}
                    </span>
                  </span>
                </span>
              </button>
            );
          })}

          {!hasData && (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-500">Upstox live quotes ka wait…</div>
          )}
        </div>
        <div className="mt-1.5 flex justify-between text-[8.5px] font-bold tracking-[0.08em] text-slate-500">
          <span>CONSTELLATION ORBIT</span>
          <span>{focus ? 'SECTOR STOCKS' : 'ANGLED INDIAN STOCKS'}</span>
        </div>
      </section>

      {/* ─── bottom panels ─── */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {/* 1. sonar */}
        <section className={`${CARD} p-3`}>
          <h3 className="mb-2 text-[10px] font-bold tracking-[0.08em] text-teal-200">1. VOLUME BREADTH &amp; SENTIMENT SONAR</h3>
          <div className="flex items-center justify-between text-[11px] font-bold tabular-nums">
            <span className="text-teal-300">ADV {advancing}</span>
            <span className="text-[9px] text-slate-500">vs</span>
            <span className="text-orange-400">DECL {declining}</span>
          </div>
          <div className="mt-1 flex h-1.5 overflow-hidden rounded-full bg-slate-800">
            <div className="h-full bg-teal-400" style={{ width: `${breadthPct}%` }} />
            <div className="h-full bg-orange-500" style={{ width: `${100 - breadthPct}%` }} />
          </div>
          <svg viewBox="0 0 240 64" className="mt-2 h-16 w-full" role="img" aria-label="Volume delta waveform">
            <line x1="0" y1="32" x2="240" y2="32" stroke="#123043" />
            {wave.map((v, k) => {
              const x = 240 - (wave.length - k) * 4 + 2;
              const h = Math.max(1, Math.abs(v) * 28);
              return <line key={k} x1={x} x2={x} y1={32 - h} y2={32 + h} stroke={v >= 0 ? UP : DN} strokeWidth="2" strokeLinecap="round" opacity={0.35 + (k / Math.max(1, wave.length)) * 0.65} />;
            })}
          </svg>
          <div className="mt-1 flex items-center justify-between text-[10px]">
            <span className="text-slate-400">
              VOLUME DELTA{' '}
              <b className={upT - dnT >= 0 ? 'text-teal-300' : 'text-orange-400'}>
                {hasData ? `${upT - dnT >= 0 ? '+' : ''}${fmtCr(upT - dnT)}` : '--'}
              </b>
            </span>
            <span className="text-slate-400">
              SENTIMENT <b className={bias >= 55 ? 'text-teal-300' : bias <= 45 ? 'text-orange-400' : 'text-slate-200'}>{hasData ? `${biasLabel} ${bias.toFixed(0)}%` : '--'}</b>
            </span>
          </div>
        </section>

        {/* 2. momentum gauges */}
        <section className={`${CARD} p-3`}>
          <h3 className="mb-2 text-[10px] font-bold tracking-[0.08em] text-teal-200">2. MOMENTUM RADAR</h3>
          <div className="flex items-start justify-around">
            <Gauge value={vwapPct} label="ABOVE VWAP %" color={UP} na={!withVwap.length} />
            <Gauge value={rangePos} label="DAY-RANGE POS %" color="#22d3ee" na={!ranged.length} />
            <Gauge value={breadthPct} label="ADVANCING %" color="#a3e635" na={!hasData} />
          </div>
          <p className="mt-2 text-center text-[8.5px] font-bold tracking-[0.08em] text-slate-500">22-SECTOR OVERALL COLLECTIVE SCAN</p>
        </section>

        {/* 3. telemetry */}
        <section className={`${CARD} p-3`}>
          <h3 className="mb-2 text-[10px] font-bold tracking-[0.08em] text-teal-200">3. LIVE BREAKOUT TELEMETRY FEED</h3>
          <ul className="max-h-[150px] space-y-1 overflow-y-auto pr-1" aria-live="polite">
            {events.length === 0 && <li className="py-3 text-center text-[10px] text-slate-500">Live events ka wait… (day high/low, VWAP cross)</li>}
            {events.map((e) => (
              <li key={e.id} className="flex items-center gap-2 text-[10px]">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${e.up ? 'bg-teal-300' : 'bg-orange-400'}`} />
                <span className="font-bold text-white">{e.sym}</span>
                <span className={`min-w-0 flex-1 truncate ${e.up ? 'text-teal-300/90' : 'text-orange-300/90'}`}>{e.txt}</span>
                <span className="shrink-0 tabular-nums text-slate-500">{e.t}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* 4. derivatives radial */}
        <section className={`${CARD} p-3`}>
          <h3 className="mb-2 text-[10px] font-bold tracking-[0.08em] text-teal-200">4. DERIVATIVES RISK RADIAL</h3>
          <div className="flex items-center justify-around gap-3">
            <div className="flex flex-col items-center">
              <svg viewBox="0 0 90 90" className="h-[92px] w-[92px]" role="img" aria-label="Long short build-up ratio">
                <circle cx="45" cy="45" r="34" fill="none" stroke="#10263a" strokeWidth="9" />
                {oiStocks.length > 0 && (
                  <circle
                    cx="45"
                    cy="45"
                    r="34"
                    fill="none"
                    stroke={lsShare >= 50 ? UP : DN}
                    strokeWidth="9"
                    strokeLinecap="round"
                    pathLength={100}
                    strokeDasharray={`${Math.max(1, lsShare)} 100`}
                    transform="rotate(-90 45 45)"
                    style={{ filter: `drop-shadow(0 0 4px ${lsShare >= 50 ? UP : DN})` }}
                  />
                )}
                <text x="45" y="44" textAnchor="middle" fill="#e6fbfa" fontSize="17" fontWeight="700">
                  {oiStocks.length ? lsRatio.toFixed(2) : '--'}
                </text>
                <text x="45" y="58" textAnchor="middle" fill="#94a3b8" fontSize="7.5" fontWeight="700">
                  LONG / SHORT
                </text>
              </svg>
              <span className="text-[8.5px] font-bold tracking-wide text-slate-400">
                {oiStocks.length ? `${longN} LONG · ${shortN} SHORT BUILD-UP` : 'OI DATA NAHI'}
              </span>
            </div>
            <div className="min-w-[88px]">
              <div className="text-[8.5px] font-bold tracking-wide text-slate-400">INDIA VIX</div>
              <div className="text-[22px] font-extrabold leading-none tabular-nums text-white">{vix && vix.ltp > 0 ? fmt(vix.ltp) : '--'}</div>
              <div className={`mt-0.5 text-[10px] font-bold tabular-nums ${(vix?.changePct ?? 0) >= 0 ? 'text-orange-400' : 'text-teal-300'}`}>
                {vix && vix.ltp > 0 ? pct(vix.changePct) : '--'}
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${vix && vix.ltp > 0 ? Math.min(100, (vix.ltp / 40) * 100) : 0}%`,
                    background: 'linear-gradient(90deg,#2dd4bf,#facc15,#fb923c)',
                  }}
                />
              </div>
              <div className="mt-0.5 flex justify-between text-[7.5px] text-slate-500">
                <span>CALM</span>
                <span>FEAR</span>
              </div>
            </div>
          </div>
        </section>
      </div>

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
