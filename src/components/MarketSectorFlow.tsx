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

/* ───────────────────────── orbital HUD theme ───────────────────────── */

const UP = '#2dd4bf'; // teal  (gainer)
const DN = '#fb923c'; // orange (loser)
const CARD = 'hud rounded-lg';
const TILE_MAX = 24;

type Orbit = SectorStat & { has: boolean };
type Ev = { id: number; t: string; sym: string; txt: string; up: boolean };

/** chhote naam — ring ke bahar label ke liye */
const SHORT: Record<string, string> = {
  pvt_bank: 'PVT BANK', psu_bank: 'PSU BANK', auto: 'AUTO', it: 'IT', pharma: 'PHARMA', healthcare: 'HEALTH',
  metal: 'METAL', fmcg: 'FMCG', oil_gas: 'OIL&GAS', energy: 'ENERGY', financial_services: 'FIN SRV',
  finsrv_25_50: 'FIN 25/50', realty: 'REALTY', consumer_durables: 'CONS DUR', consumption: 'CONSUMP',
  defence: 'DEFENCE', media: 'MEDIA', pse: 'PSE', manufacturing: 'MANUF', commodities: 'COMMOD',
  infra: 'INFRA', services: 'SERVICES',
};

const hex = (w: number, h: number, c = 9) =>
  `polygon(${c}px 0, ${w - c}px 0, ${w}px ${h / 2}px, ${w - c}px ${h}px, ${c}px ${h}px, 0 ${h / 2}px)`;

const qSpark = (q?: Quote) => {
  if (!q || !(q.ltp > 0)) return [] as number[];
  const o = q.open > 0 ? q.open : q.prevClose || q.ltp;
  const lo = q.low || o;
  const hi = q.high || q.ltp;
  return [o, (o + lo) / 2, lo, (lo + hi) / 2, hi, q.ltp];
};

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

/** sectors ka radar: angle = sector, doori = |avg change| */
function Radar({ items }: { items: { id: string; avg: number; up: boolean; has: boolean }[] }) {
  const n = Math.max(1, items.length);
  return (
    <div className="relative h-[78px] w-[78px] shrink-0" role="img" aria-label="Sector radar">
      <div
        className="sfo-sweep absolute inset-0 rounded-full"
        style={{ background: 'conic-gradient(from 0deg, rgba(34,211,238,0.5), rgba(34,211,238,0) 70deg)' }}
      />
      <svg viewBox="-40 -40 80 80" className="absolute inset-0 h-full w-full">
        {[38, 26, 14].map((r) => (
          <circle key={r} r={r} fill="none" stroke="#22d3ee" strokeOpacity="0.28" />
        ))}
        <line x1="-38" y1="0" x2="38" y2="0" stroke="#22d3ee" strokeOpacity="0.2" />
        <line x1="0" y1="-38" x2="0" y2="38" stroke="#22d3ee" strokeOpacity="0.2" />
        {items.map((s, i) => {
          if (!s.has) return null;
          const a = (-90 + (i * 360) / n) * (Math.PI / 180);
          const r = 8 + Math.min(Math.abs(s.avg) / 3, 1) * 28;
          return <circle key={s.id} cx={Math.cos(a) * r} cy={Math.sin(a) * r} r="2.1" fill={s.up ? UP : DN} />;
        })}
      </svg>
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

  /* ───────── stage geometry (px): ring -> hub -> honeycomb tiles ───────── */
  const wide = cw >= 760;
  const n = orbit.length;
  const m = tiles.length;
  const nodeD = wide ? 34 : 28;
  const GAP = 52; // ring me exit ka khula hissa (degrees)
  const rad = (d: number) => (d * Math.PI) / 180;
  const ang = (i: number) => (wide ? 0 : 90) + GAP / 2 + (i * (360 - GAP)) / Math.max(1, n - 1);

  const G = useMemo(() => {
    const tilePos: { x: number; y: number; w: number; h: number }[] = [];
    let H: number, ringCx: number, ringCy: number, R: number, hubX: number, hubY: number;
    if (wide) {
      const Wt = Math.max(120, Math.min(190, Math.floor((cw * 0.4 - 8) / 2)));
      const Ht = 52;
      const pitch = 58;
      const rows = Math.ceil(m / 2);
      H = Math.max(540, rows * pitch + pitch / 2 + 48);
      R = Math.min(H / 2 - 60, cw * 0.18);
      ringCx = 84 + R;
      ringCy = H / 2;
      const left = cw - (2 * Wt + 8) - 14;
      hubX = Math.round(Math.min(ringCx + R + 44, left - 72));
      hubY = H / 2;
      const top = (H - (rows * pitch + pitch / 2)) / 2;
      for (let j = 0; j < m; j++) {
        const col = j % 2;
        tilePos.push({ x: left + col * (Wt + 8), y: top + Math.floor(j / 2) * pitch + (col ? pitch / 2 : 0), w: Wt, h: Ht });
      }
    } else {
      const padX = 6;
      const gap = 6;
      const Wt = Math.floor((cw - padX * 2 - gap * 2) / 3);
      const Ht = 46;
      const pitch = 51;
      R = Math.max(92, Math.min(cw / 2 - 54, 150));
      ringCx = cw / 2;
      ringCy = 36 + R;
      hubX = cw / 2;
      hubY = ringCy + R + 34;
      const top = hubY + 52;
      let j = 0;
      let r = 0;
      while (j < m) {
        const cnt = r % 2 === 0 ? 3 : 2;
        const x0 = padX + (r % 2 === 0 ? 0 : (Wt + gap) / 2);
        for (let c = 0; c < cnt && j < m; c++, j++) tilePos.push({ x: x0 + c * (Wt + gap), y: top + r * pitch, w: Wt, h: Ht });
        r++;
      }
      H = top + Math.max(1, r) * pitch + 8;
    }
    return { tilePos, H, ringCx, ringCy, R, hubX, hubY };
  }, [wide, cw, m]);

  const { tilePos, H, ringCx, ringCy, R, hubX, hubY } = G;
  const nodeP = (i: number) => ({ x: ringCx + R * Math.cos(rad(ang(i))), y: ringCy + R * Math.sin(rad(ang(i))) });

  const maxTK = Math.max(1, ...orbit.map((s) => s.turnover));
  const lineKey =
    orbit
      .map((s) => `${s.id}:${s.has ? (s.up ? 1 : 0) : 2}:${Math.round(Math.min(Math.abs(s.avgChange) / 2, 1) * 8)}:${Math.round((s.turnover / maxTK) * 8)}`)
      .join('|') +
    '#' +
    tiles.map((t) => t.symbol + (t.changePct >= 0 ? '+' : '-')).join(',');

  const lines = useMemo(() => {
    const out: { d: string; c: string; w: number; o: number; pulse?: boolean }[] = [];
    const maxT = Math.max(1, ...orbit.map((s) => s.turnover));
    orbit.forEach((s, i) => {
      if (!s.has) return;
      const a = rad(ang(i));
      const px = ringCx + R * Math.cos(a);
      const py = ringCy + R * Math.sin(a);
      const dim = focus && focus !== s.id ? 0.16 : 1;
      const base = (0.32 + Math.min(Math.abs(s.avgChange) / 2, 1) * 0.5) * dim;
      const c = s.up ? UP : DN;
      const w = 0.9 + (s.turnover / maxT) * 1.2;
      for (const k of [-1, 0, 1]) {
        const c1x = px + (ringCx - px) * 0.6;
        const c1y = py + (ringCy - py) * 0.6;
        const c2x = wide ? hubX - 90 : hubX + k * 7;
        const c2y = wide ? hubY + k * 7 : hubY - 80;
        const ex = wide ? hubX : hubX + k * 2.5;
        const ey = wide ? hubY + k * 2.5 : hubY;
        const d = `M${px},${py} C${c1x},${c1y} ${c2x},${c2y} ${ex},${ey}`;
        out.push({ d, c, w: k === 0 ? w : w * 0.55, o: k === 0 ? base : base * 0.55 });
      }
    });
    tilePos.forEach((p, j) => {
      const t = tiles[j];
      if (!t) return;
      const c = t.changePct >= 0 ? UP : DN;
      for (const k of [-1, 0, 1]) {
        let d: string;
        if (wide) {
          const tx = p.x + 6;
          const ty = p.y + p.h / 2 + k * 2;
          d = `M${hubX},${hubY + k * 2.5} C${hubX + (tx - hubX) * 0.55},${hubY + k * 6} ${tx - (tx - hubX) * 0.5},${ty} ${tx},${ty}`;
        } else {
          const tx = p.x + p.w / 2 + k * 6;
          const ty = p.y + 4;
          d = `M${hubX + k * 2.5},${hubY} C${hubX + k * 6},${hubY + (ty - hubY) * 0.5} ${tx},${ty - (ty - hubY) * 0.5} ${tx},${ty}`;
        }
        out.push({ d, c, w: k === 0 ? 1.4 : 0.7, o: k === 0 ? 0.8 : 0.35, pulse: k === 0 });
      }
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineKey, focus, G, wide]);

  const idx = (sym: string) => quotes[sym];
  const focusName = focus ? orbit.find((s) => s.id === focus)?.name : null;

  const ribbon = [
    { label: 'NIFTY 50', q: idx('NIFTY') },
    { label: 'SENSEX', q: idx('SENSEX') },
    { label: 'BANK NIFTY', q: idx('BANKNIFTY') },
    { label: 'INDIA VIX', q: idx('INDIAVIX') },
  ];
  const vix = idx('INDIAVIX');

  const dots = useMemo(
    () =>
      lines
        .filter((l) => l.pulse)
        .filter((_, i) => i % 2 === 0)
        .slice(0, 12)
        .map((l, i) => (
          <span
            key={i}
            className="sfo-dot"
            style={
              {
                offsetPath: `path('${l.d}')`,
                animationDelay: `${((i * 0.43) % 2.6).toFixed(2)}s`,
                background: l.c,
                boxShadow: `0 0 7px 2px ${l.c}`,
              } as React.CSSProperties
            }
          />
        )),
    [lines],
  );

  const stageSvg = useMemo(
    () => (
              <svg width={cw} height={H} className="absolute inset-0" style={{ willChange: 'transform' }} aria-hidden="true">
                {/* orbit rings */}
                <circle cx={ringCx} cy={ringCy} r={R - 26} fill="none" stroke="#22d3ee" strokeOpacity="0.08" />
                <circle cx={ringCx} cy={ringCy} r={R} fill="none" stroke="#22d3ee" strokeOpacity="0.14" strokeDasharray="2 6" />
                {(() => {
                  const ro = R + nodeD / 2 + 9;
                  const a0 = rad(ang(0) - 5);
                  const a1 = rad(ang(n - 1) + 5);
                  return (
                    <path
                      d={`M${ringCx + ro * Math.cos(a0)},${ringCy + ro * Math.sin(a0)} A${ro},${ro} 0 1 1 ${ringCx + ro * Math.cos(a1)},${ringCy + ro * Math.sin(a1)}`}
                      fill="none"
                      stroke="#2563eb"
                      strokeOpacity="0.55"
                      strokeWidth="2"
                      style={{ filter: 'drop-shadow(0 0 4px #3b82f6)' }}
                    />
                  );
                })()}
                {/* glow strands */}
                {lines.map((l, i) => (
                  <path key={`g${i}`} d={l.d} fill="none" stroke={l.c} strokeWidth={l.w + 3} strokeOpacity={l.o * 0.12} strokeLinecap="round" />
                ))}
                {lines.map((l, i) => (
                  <path
                    key={i}
                    d={l.d}
                    fill="none"
                    stroke={l.c}
                    strokeWidth={l.w}
                    strokeOpacity={l.o}
                    strokeLinecap="round"
                      />
                ))}
              </svg>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lines, cw, H, ringCx, ringCy, R, nodeD, n, wide],
  );

  return (
    <div className="w-full text-slate-200 flex flex-col gap-2.5 pb-4">
      <style>{`
        @keyframes sfo-dash { from { stroke-dashoffset: 22; } to { stroke-dashoffset: 0; } }
        @keyframes sfo-spin { to { transform: rotate(360deg); } }
        @keyframes sfo-ring { 0% { transform: scale(1); opacity: .65; } 100% { transform: scale(2.6); opacity: 0; } }
        .sfo-dot { will-change: transform; position: absolute; left: 0; top: 0; width: 4px; height: 4px; margin: -2px 0 0 -2px; border-radius: 9999px; offset-rotate: 0deg; pointer-events: none; animation: sfo-travel 2.6s linear infinite; }
        @keyframes sfo-travel { from { offset-distance: 0%; } to { offset-distance: 100%; } }
        .sfo-sweep { animation: sfo-spin 4s linear infinite; }
        .sfo-ring { position: absolute; border-radius: 9999px; border: 1.5px solid rgba(103,232,249,.8); will-change: transform, opacity; animation: sfo-ring 2.4s ease-out infinite; pointer-events: none; }
        .hud { position: relative; border: 1px solid #0b4254; background: linear-gradient(180deg, rgba(6,26,40,.94), rgba(4,12,22,.97)); box-shadow: inset 0 0 26px rgba(20,184,166,.06), 0 0 16px rgba(20,184,166,.07); }
        .hud::before, .hud::after { content: ""; position: absolute; width: 14px; height: 14px; border: 2px solid #22d3ee; pointer-events: none; filter: drop-shadow(0 0 3px #22d3ee); }
        .hud::before { top: -1px; left: -1px; border-right: 0; border-bottom: 0; border-top-left-radius: 8px; }
        .hud::after { bottom: -1px; right: -1px; border-left: 0; border-top: 0; border-bottom-right-radius: 8px; }
        @media (prefers-reduced-motion: reduce) { .sfo-dot, .sfo-ring, .sfo-sweep { animation: none; } }
      `}</style>

      {/* ─── header ─── */}
      <header className={`${CARD} p-3`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2
              className="text-[17px] sm:text-2xl font-extrabold tracking-[0.14em] text-white leading-tight"
              style={{ textShadow: '0 0 14px rgba(34,211,238,.55)' }}
            >
              SECTOR FLOW MAP
            </h2>
            <p className="text-[8px] sm:text-[10px] font-semibold tracking-[0.08em] text-cyan-300/80">
              INDIAN MARKET 22 SECTOR MODE (ORBITAL RADIAL MODE)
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
              className="rounded-md border border-cyan-500/40 p-1.5 text-cyan-300 hover:bg-cyan-500/10 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-cyan-300"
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
              <div
                key={label}
                className="border border-[#0b4254] bg-[#04101b] px-2.5 py-1.5"
                style={{ clipPath: hex(400, 44, 8), borderRadius: 4 }}
              >
                <div className="text-[8.5px] font-bold tracking-wide text-slate-400">{label}</div>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[13px] font-extrabold text-white tabular-nums">{ok ? fmt(q!.ltp) : '--'}</span>
                  <Sparkline data={qSpark(q)} up={up} w={34} h={14} />
                </div>
                <div className={`text-[10px] font-bold tabular-nums ${ok ? (up ? 'text-teal-300' : 'text-orange-400') : 'text-slate-500'}`}>
                  {ok ? `${up ? '▲' : '▼'} ${pct(q!.changePct)}` : '--'}
                </div>
              </div>
            );
          })}
        </div>
      </header>

      {/* ─── constellation stage ─── */}
      <section className={`${CARD} p-2.5`}>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <div className="min-w-0 truncate text-[9px] font-bold tracking-[0.08em] text-cyan-300">{wide ? '22 SECTOR CONSTELLATION ORBIT' : '22 SECTOR ORBIT'}</div>
          {focus ? (
            <button
              type="button"
              onClick={() => setFocus(null)}
              className="flex items-center gap-1 rounded-full border border-teal-400/50 bg-teal-500/10 px-2 py-0.5 text-[9px] font-bold text-teal-200"
            >
              {focusName} <X size={10} />
            </button>
          ) : (
            <div className="shrink-0 whitespace-nowrap text-[9px] font-bold tracking-[0.06em] text-slate-300">{wide ? 'ANGLED INDIAN STOCKS · GRID & HEXAGONS' : 'GRID & HEXAGONS'}</div>
          )}
        </div>

        <div
          ref={stageRef}
          className="relative w-full overflow-hidden rounded-md"
          style={{
            height: H,
            background: `radial-gradient(circle at ${(hubX / cw) * 100}% ${(hubY / H) * 100}%, rgba(45,212,191,0.16), transparent 42%), radial-gradient(circle at ${(ringCx / cw) * 100}% ${(ringCy / H) * 100}%, rgba(37,99,235,0.12), transparent 60%), #040a14`,
          }}
        >
          {stageSvg}
          {dots}

          {/* sector nodes (ring par) */}
          {orbit.map((s, i) => {
            const Icon = ICONS[s.id] || Activity;
            const col = !s.has ? '#475569' : s.up ? UP : DN;
            const active = focus === s.id;
            const { x, y } = nodeP(i);
            const cs = Math.cos(rad(ang(i)));
            const sn = Math.sin(rad(ang(i)));
            const lx = x + cs * (nodeD / 2 + 4);
            const ly = y + sn * (nodeD / 2 + 4);
            const tx = cs < -0.35 ? '-100%' : cs > 0.35 ? '0%' : '-50%';
            const ty = sn < -0.35 ? '-100%' : sn > 0.35 ? '0%' : '-50%';
            const al = cs < -0.35 ? 'right' : cs > 0.35 ? 'left' : 'center';
            return (
              <React.Fragment key={s.id}>
                <button
                  type="button"
                  onClick={() => setFocus(active ? null : s.id)}
                  aria-pressed={active}
                  aria-label={`${s.name} ${s.has ? pct(s.avgChange) : 'no data'}`}
                  className="absolute flex items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-cyan-300"
                  style={{
                    left: x - nodeD / 2,
                    top: y - nodeD / 2,
                    width: nodeD,
                    height: nodeD,
                    background: 'radial-gradient(circle,#06222d 0%,#03101a 75%)',
                    border: `${active ? 2.5 : 1.6}px solid ${col}`,
                    color: col,
                    opacity: focus && !active ? 0.5 : 1,
                    boxShadow: s.has ? `0 0 ${active ? 18 : 10}px -1px ${col}, inset 0 0 8px -3px ${col}, 0 0 0 3px rgba(34,211,238,0.07)` : 'none',
                  }}
                >
                  <Icon size={wide ? 15 : 13} strokeWidth={2} />
                </button>
                <div
                  className="pointer-events-none absolute leading-none"
                  style={{ left: lx, top: ly, transform: `translate(${tx},${ty})`, textAlign: al, opacity: focus && !active ? 0.5 : 1, whiteSpace: 'nowrap' }}
                >
                  <div className="text-[7px] sm:text-[8px] font-bold text-slate-200">{SHORT[s.id] || s.name}</div>
                  <div className="mt-[1px] text-[8.5px] sm:text-[9.5px] font-extrabold tabular-nums" style={{ color: col }}>
                    {s.has ? pct(s.avgChange) : '--'}
                  </div>
                </div>
              </React.Fragment>
            );
          })}

          {/* hub / knot */}
          <div
            className="absolute rounded-full border border-cyan-200/70"
            style={{
              left: hubX - 15,
              top: hubY - 15,
              width: 30,
              height: 30,
              background: 'radial-gradient(circle,#67e8f9 0%,#0e7490 45%,#042f2e 80%)',
              boxShadow: '0 0 22px 5px rgba(103,232,249,.55), inset 0 0 12px rgba(103,232,249,.5)',
            }}
            aria-hidden="true"
          >
            <span className="sfo-ring" style={{ inset: -1 }} />
          </div>

          {/* honeycomb tiles */}
          {tiles.map((s, j) => {
            const p = tilePos[j];
            if (!p) return null;
            const up = s.changePct >= 0;
            const col = up ? UP : DN;
            const fs = s.symbol.length > 9 ? 8.5 : s.symbol.length > 7 ? 9.5 : 10.5;
            return (
              <button
                key={s.symbol}
                type="button"
                onClick={() => setSpotlight(s)}
                className="absolute block focus-visible:outline-2 focus-visible:outline-cyan-300"
                style={{ left: p.x, top: p.y, width: p.w, height: p.h, clipPath: hex(p.w, p.h), background: `linear-gradient(120deg,${col},${col}44 60%,${col}99)` }}
                aria-label={`${s.symbol} ${pct(s.changePct)}`}
              >
                <span
                  className="absolute flex flex-col justify-center"
                  style={{ inset: 1.3, padding: '0 12px', clipPath: hex(p.w - 2.6, p.h - 2.6), background: 'linear-gradient(180deg,#07202e,#040d17)' }}
                >
                  {p.w < 118 ? (
                    <>
                      <span className="block truncate font-extrabold leading-none text-white" style={{ fontSize: fs }}>
                        {s.symbol}
                      </span>
                      <span className="mt-1.5 flex items-baseline justify-between gap-1">
                        <span className="text-[10.5px] font-extrabold leading-none tabular-nums" style={{ color: col }}>
                          {pct(s.changePct)}
                        </span>
                        <span className="text-[8px] leading-none text-slate-300 tabular-nums">{fmt(s.ltp)}</span>
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="flex items-baseline justify-between gap-1">
                        <span className="truncate font-extrabold leading-none text-white" style={{ fontSize: fs }}>
                          {s.symbol}
                        </span>
                        <span className="shrink-0 text-[10.5px] font-extrabold leading-none tabular-nums" style={{ color: col }}>
                          {pct(s.changePct)}
                        </span>
                      </span>
                      <span className="mt-1 flex items-center justify-between gap-1">
                        <Sparkline data={s.spark} up={up} w={Math.max(34, p.w - 66)} h={14} />
                        <span className="shrink-0 text-[8.5px] leading-none text-slate-300 tabular-nums">{fmt(s.ltp)}</span>
                      </span>
                    </>
                  )}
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
          <span>{focus ? 'SECTOR STOCKS' : 'TOP GAINERS ↑ · LOSERS ↓'}</span>
        </div>
      </section>

      {/* ─── bottom panels ─── */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {/* 1. sonar */}
        <section className={`${CARD} p-3`}>
          <h3 className="mb-2 text-[10px] font-bold tracking-[0.08em] text-cyan-200">1. VOLUME BREADTH &amp; SENTIMENT SONAR</h3>
          <div className="mb-1 flex items-center gap-3">
            <Radar items={orbit.map((s) => ({ id: s.id, avg: s.avgChange, up: s.up, has: s.has }))} />
            <div className="min-w-0 flex-1 text-[8.5px] font-bold leading-snug tracking-wide text-slate-400">
              CONSTELLATION ORBIT
              <div className="text-[10px] text-slate-300">SECTOR BLIPS · DOORI = |CHANGE|</div>
            </div>
          </div>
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
          <h3 className="mb-2 text-[10px] font-bold tracking-[0.08em] text-cyan-200">2. MOMENTUM RADAR</h3>
          <div className="flex items-start justify-around">
            <Gauge value={vwapPct} label="ABOVE VWAP %" color={UP} na={!withVwap.length} />
            <Gauge value={rangePos} label="DAY-RANGE POS %" color="#22d3ee" na={!ranged.length} />
            <Gauge value={breadthPct} label="ADVANCING %" color="#a3e635" na={!hasData} />
          </div>
          <p className="mt-2 text-center text-[8.5px] font-bold tracking-[0.08em] text-slate-500">22-SECTOR OVERALL COLLECTIVE SCAN</p>
        </section>

        {/* 3. telemetry */}
        <section className={`${CARD} p-3`}>
          <h3 className="mb-2 text-[10px] font-bold tracking-[0.08em] text-cyan-200">3. LIVE BREAKOUT TELEMETRY FEED</h3>
          <ul className="max-h-[150px] space-y-1 overflow-y-auto pr-1" aria-live="polite">
            {events.length === 0 && <li className="py-3 text-center text-[10px] text-slate-500">Live events ka wait… (day high/low, VWAP cross)</li>}
            {events.map((e) => (
              <li key={e.id} className="flex items-center gap-2 text-[10px]">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${e.up ? 'bg-teal-300' : 'bg-orange-400'}`} />
                <span className="font-bold text-white">{e.sym}</span>
                <span className={`min-w-0 flex-1 truncate ${e.up ? 'text-teal-300/90' : 'text-orange-300/90'}`}>{e.txt}</span>
                <span className="shrink-0 tabular-nums text-slate-500">[{e.t}]</span>
              </li>
            ))}
          </ul>
        </section>

        {/* 4. derivatives radial */}
        <section className={`${CARD} p-3`}>
          <h3 className="mb-2 text-[10px] font-bold tracking-[0.08em] text-cyan-200">4. DERIVATIVES RISK RADIAL</h3>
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
