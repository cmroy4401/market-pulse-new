/**
 * MARKET TAB — SECTOR FLOW MAP (live Upstox)
 * Drop-in replacement for src/components/MarketSectorFlow.tsx
 * Same export names (MarketSectorFlow + default) so App.tsx needs no change.
 *
 * Data: sirf useMarketStore ke live quotes. Koi demo data nahi.
 * Note: Upstox feed me bid/ask depth aur order-book nahi aata, isliye
 *  - "Order flow" = turnover (LTP x volume) ko price direction se split kiya hua proxy
 *  - "Market depth heatmap" ki jagah live "Breadth Heatmap" (har stock ka % change)
 */
import React, { useEffect, useMemo, useState } from 'react';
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

type Tag = { full: string; short: string; cls: string };

/* ───────────────────────── helpers ───────────────────────── */

const ROW_H = 96; // px, ek sector row ki height (SVG aur cards dono isi se align)

const HUES = ['#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#06b6d4', '#ec4899', '#eab308', '#14b8a6'];

// Overview me sirf "pure" sectors; broad/overlapping indices chips se select ho jaate hain
const BROAD = new Set([
  'financial_services',
  'finsrv_25_50',
  'consumption',
  'manufacturing',
  'commodities',
  'infra',
  'services',
  'pse',
  'energy',
  'healthcare',
]);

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

/* ───────────────────────── small pieces ───────────────────────── */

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

const PANEL = 'rounded-lg border border-[#1b2742] bg-[#070b14]';

function PanelTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 mb-2.5">
      <h3 className="text-[10.5px] font-bold tracking-[0.08em] text-slate-200 uppercase">{children}</h3>
      {right}
    </div>
  );
}

function StockCard({
  stock,
  hue,
  first,
  onOpen,
}: {
  stock: LiveStock;
  hue: string;
  first: boolean;
  onOpen: () => void;
}) {
  const up = stock.changePct >= 0;
  const tag = flowTag(stock);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="min-w-0 h-[84px] text-left rounded-md border border-[#1b2742] bg-[#0a101c] px-2 py-1.5 flex flex-col justify-between hover:border-sky-500/50 focus-visible:outline-2 focus-visible:outline-sky-400 transition-colors"
      style={first ? { borderLeft: `2px solid ${hue}`, boxShadow: `-8px 0 16px -10px ${hue}` } : undefined}
    >
      <div className="min-w-0">
        <div className="text-[11px] sm:text-[12.5px] font-bold text-white truncate leading-tight">{stock.symbol}</div>
        <div className="text-[8px] sm:text-[9.5px] text-slate-400 truncate leading-tight">{stock.name}</div>
      </div>
      <span
        className={`self-start max-w-full truncate text-[7px] sm:text-[8px] font-bold tracking-wide px-1 py-px rounded-sm border ${tag.cls}`}
      >
        <span className="sm:hidden">{tag.short}</span>
        <span className="hidden sm:inline">{tag.full}</span>
      </span>
      <div
        className={`flex items-center gap-0.5 text-[12px] sm:text-[14px] font-bold tabular-nums ${
          up ? 'text-emerald-400' : 'text-rose-400'
        }`}
      >
        {pct(stock.changePct)}
        {up ? <ArrowUpRight size={12} strokeWidth={3} /> : <ArrowDownRight size={12} strokeWidth={3} />}
      </div>
    </button>
  );
}

function SectorNode({
  sec,
  hue,
  top,
  active,
  onClick,
}: {
  sec: SectorStat;
  hue: string;
  top: number;
  active: boolean;
  onClick: () => void;
}) {
  const Icon = ICONS[sec.id] || Activity;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className="absolute left-0 right-0 flex flex-col items-center gap-0.5 focus-visible:outline-2 focus-visible:outline-sky-400 rounded-md"
      style={{ top }}
    >
      <span
        className="flex h-11 w-11 sm:h-12 sm:w-12 items-center justify-center rounded-full bg-[#060a12] transition-shadow"
        style={{
          border: `2px solid ${hue}`,
          color: hue,
          boxShadow: `0 0 ${active ? 22 : 14}px -2px ${hue}, inset 0 0 12px -4px ${hue}`,
        }}
      >
        <Icon size={19} strokeWidth={2} />
      </span>
      <span className="text-[8px] sm:text-[9px] font-bold text-slate-200 text-center leading-[9px] max-w-full px-0.5 break-words">
        {sec.name}
      </span>
      <span
        className={`text-[10px] sm:text-[11px] font-bold tabular-nums ${sec.up ? 'text-emerald-400' : 'text-rose-400'}`}
      >
        {pct(sec.avgChange)}
      </span>
    </button>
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

/* ───────────────────────── main ───────────────────────── */

export const MarketSectorFlow: React.FC = () => {
  const quotes = useMarketStore((s) => s.quotes);
  const openChart = useMarketStore((s) => s.openChart);
  const [focus, setFocus] = useState<string | null>(null);
  const [spotlight, setSpotlight] = useState<LiveStock | null>(null);
  const [allSignals, setAllSignals] = useState(false);
  const [mode, setMode] = useState<'all' | 'top'>('all'); // all = saare sectors, top = top 6 by turnover
  const clock = useIST();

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

  const hueOf = (sec: { idx: number }) => HUES[sec.idx % HUES.length];

  const eligible = useMemo(
    () =>
      sectorStats
        .filter((s) => !BROAD.has(s.id))
        .sort((a, b) => b.turnover - a.turnover || Math.abs(b.avgChange) - Math.abs(a.avgChange)),
    [sectorStats],
  );

  /* rows shown in the map */
  const { rows, nodes } = useMemo(() => {
    type Row = { sec: SectorStat; stocks: LiveStock[] };
    if (focus) {
      const sec = sectorStats.find((s) => s.id === focus);
      if (!sec) return { rows: [] as Row[], nodes: [] as SectorStat[] };
      const list = [...sec.stocks].sort((a, b) => b.changePct - a.changePct).slice(0, 24);
      const r: Row[] = [];
      for (let i = 0; i < list.length; i += 3) r.push({ sec, stocks: list.slice(i, i + 3) });
      return { rows: r, nodes: [sec] };
    }
    const used = new Set<string>();
    const r: Row[] = [];
    const list =
      mode === 'all'
        ? [...sectorStats].sort((a, b) => b.avgChange - a.avgChange)
        : [...eligible.slice(0, 6)].sort((a, b) => b.avgChange - a.avgChange);
    for (const sec of list) {
      // top mode me stocks repeat nahi; all mode me har sector ke apne top-3
      const picks = (mode === 'all' ? sec.stocks : sec.stocks.filter((s) => !used.has(s.symbol)))
        .slice(0, 3)
        .sort((a, b) => b.changePct - a.changePct);
      if (!picks.length) continue;
      picks.forEach((p) => used.add(p.symbol));
      r.push({ sec, stocks: picks });
    }
    return { rows: r, nodes: r.map((x) => x.sec) };
  }, [focus, sectorStats, eligible, mode]);

  const H = rows.length * ROW_H;

  /* market summary */
  const advancing = unique.filter((s) => s.changePct > 0).length;
  const declining = unique.filter((s) => s.changePct < 0).length;
  const upT = unique.filter((s) => s.changePct > 0).reduce((a, s) => a + s.turnover, 0);
  const dnT = unique.filter((s) => s.changePct < 0).reduce((a, s) => a + s.turnover, 0);
  const totalT = upT + dnT;
  const buyPct = totalT > 0 ? (upT / totalT) * 100 : advancing + declining > 0 ? safeDiv(advancing, advancing + declining) * 100 : 50;
  const sellPct = 100 - buyPct;
  const breadthPct = advancing + declining > 0 ? (advancing / (advancing + declining)) * 100 : 50;
  const bias = (buyPct + breadthPct) / 2;
  const biasLabel = bias >= 55 ? 'BULLISH' : bias <= 45 ? 'BEARISH' : 'NEUTRAL';
  const biasColor = bias >= 55 ? 'text-emerald-300' : bias <= 45 ? 'text-rose-300' : 'text-slate-200';
  const dist = Math.abs(bias - 50);
  const confidence = dist >= 15 ? 'HIGH' : dist >= 7 ? 'MEDIUM' : 'LOW';
  const hasData = unique.length > 0;

  /* donut: top-4 sector turnover share */
  const donut = useMemo(() => {
    const total = eligible.reduce((a, s) => a + s.turnover, 0);
    const top = eligible.slice(0, 4);
    const topSum = top.reduce((a, s) => a + s.turnover, 0);
    const slices = top.map((s) => ({
      key: s.id,
      label: s.name,
      color: hueOf(s),
      value: s.turnover,
      share: safeDiv(s.turnover, total) * 100,
    }));
    const rest = total - topSum;
    if (rest > 0) slices.push({ key: 'others', label: 'OTHERS', color: '#475569', value: rest, share: safeDiv(rest, total) * 100 });
    return { slices, total };
  }, [eligible]);

  /* signals */
  const signals = useMemo(
    () =>
      [...unique]
        .sort((a, b) => b.confluence + Math.abs(b.changePct) * 2 - (a.confluence + Math.abs(a.changePct) * 2))
        .slice(0, allSignals ? 8 : 3),
    [unique, allSignals],
  );

  /* heatmap cells ordered sector-wise */
  const heat = useMemo(() => {
    const order = new Map(INITIAL_SECTORS_DATA.map((s, i) => [s.id, i]));
    return [...unique].sort(
      (a, b) => (order.get(a.sectorId) ?? 0) - (order.get(b.sectorId) ?? 0) || b.changePct - a.changePct,
    );
  }, [unique]);

  const niftyQ = quotes['NIFTY'];
  const bankQ = quotes['BANKNIFTY'];
  const vixQ = quotes['INDIAVIX'];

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

  /* ───────── flow lines (SVG, viewBox width 100, height = px) ───────── */
  const flow = useMemo(() => {
    type L = { d: string; stroke: string; w: number; o: number; pulse?: boolean };
    const paths: L[] = [];
    const defs: { id: string; from: string; to: string }[] = [];
    const maxT = Math.max(1, ...nodes.map((n) => n.turnover));

    if (focus && nodes[0]) {
      const ny = H / 2;
      const hue = hueOf(nodes[0]);
      rows.forEach((_, j) => {
        const ty = j * ROW_H + ROW_H / 2;
        paths.push({ d: `M0,${ny} C55,${ny} 45,${ty} 100,${ty}`, stroke: hue, w: 1.8, o: 0.85, pulse: true });
        paths.push({ d: `M0,${ny} C60,${ny} 40,${ty + 12} 100,${ty + 12}`, stroke: hue, w: 1, o: 0.35 });
      });
    } else {
      nodes.forEach((n, i) => {
        const ny = i * ROW_H + ROW_H / 2;
        const w = 1.2 + safeDiv(n.turnover, maxT) * 1.6;
        [-14, 0, 14].forEach((off, k) => {
          paths.push({
            d: `M0,${ny} C55,${ny} 45,${ny + off} 100,${ny + off}`,
            stroke: `url(#sf-g-${i}-${i})`,
            w: k === 1 ? w : w * 0.6,
            o: k === 1 ? 0.95 : 0.5,
            pulse: k === 1,
          });
        });
        defs.push({ id: `sf-g-${i}-${i}`, from: hueOf(n), to: hueOf(n) });
        [i + 1, i - 2].forEach((j) => {
          if (j < 0 || j >= nodes.length) return;
          const ty = j * ROW_H + ROW_H / 2;
          const id = `sf-g-${i}-${j}`;
          defs.push({ id, from: hueOf(n), to: hueOf(nodes[j]) });
          paths.push({ d: `M0,${ny} C60,${ny} 40,${ty} 100,${ty}`, stroke: `url(#${id})`, w: 1.1, o: 0.3 });
        });
      });
    }
    return { paths, defs };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, rows, focus, H]);

  const donutR = 15.9155;
  let acc = 0;

  return (
    <div className="w-full text-slate-200 flex flex-col gap-2.5 pb-4">
      <style>{`
        @keyframes sf-dash { from { stroke-dashoffset: 24; } to { stroke-dashoffset: 0; } }
        .sf-pulse { stroke-dasharray: 2 22; animation: sf-dash 1.8s linear infinite; }
        @media (prefers-reduced-motion: reduce) { .sf-pulse { animation: none; } }
      `}</style>

      {/* ─── header ─── */}
      <header className={`${PANEL} p-2.5 sm:p-3`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-600/60 text-slate-200">
              <Network size={18} />
            </span>
            <div className="min-w-0">
              <h2 className="text-[15px] sm:text-lg font-extrabold tracking-wide text-white leading-tight">SECTOR FLOW MAP</h2>
              <p className="text-[9px] sm:text-[10px] font-semibold tracking-[0.1em] text-slate-400">
                LIVE PRICE &amp; TURNOVER FLOW · {unique.length} STOCKS
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={exportCsv}
            disabled={!hasData}
            className="flex items-center gap-1.5 shrink-0 rounded-md border border-slate-600/70 px-2.5 py-1.5 text-[10px] font-bold text-slate-200 hover:bg-slate-800 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-sky-400"
          >
            <Download size={12} /> EXPORT
          </button>
        </div>

        <div className="mt-2.5 grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-2 border-t border-[#1b2742] pt-2.5">
          <div>
            <div className="text-[9px] font-bold tracking-wide text-slate-400">MARKET STATUS</div>
            <div className={`text-[13px] font-extrabold ${clock.open ? 'text-emerald-400' : 'text-rose-400'}`}>
              {clock.open ? 'OPEN' : 'CLOSED'}
            </div>
            <div className="text-[9px] text-slate-400 tabular-nums">
              {clock.time} IST · {clock.date}
            </div>
          </div>
          {[
            { label: 'NIFTY 50', q: niftyQ },
            { label: 'NIFTY BANK', q: bankQ },
            { label: 'INDIA VIX', q: vixQ },
          ].map(({ label, q }) => {
            const ok = q && q.ltp > 0;
            const up = (q?.changePct ?? 0) >= 0;
            return (
              <div key={label}>
                <div className="text-[9px] font-bold tracking-wide text-slate-400">{label}</div>
                <div className="text-[14px] font-extrabold text-white tabular-nums">{ok ? fmt(q!.ltp) : '--'}</div>
                <div className={`text-[10px] font-bold tabular-nums ${ok ? (up ? 'text-emerald-400' : 'text-rose-400') : 'text-slate-500'}`}>
                  {ok ? pct(q!.changePct) : '--'}
                </div>
              </div>
            );
          })}
        </div>
      </header>

      {/* ─── sector chips (saare sectors) ─── */}
      <div className="flex gap-1.5 overflow-x-auto scrollbar-hide -mx-0.5 px-0.5 py-0.5" role="tablist" aria-label="Sectors">
        {(['all', 'top'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={!focus && mode === m}
            onClick={() => {
              setFocus(null);
              setMode(m);
            }}
            className={`shrink-0 rounded-full border px-3 py-1 text-[10px] font-bold transition-colors ${
              !focus && mode === m
                ? 'border-sky-400/60 bg-sky-500/15 text-sky-200'
                : 'border-[#1b2742] bg-[#070b14] text-slate-300 hover:border-slate-500'
            }`}
          >
            {m === 'all' ? `ALL SECTORS (${sectorStats.length})` : 'TOP FLOW'}
          </button>
        ))}
        {[...sectorStats]
          .sort((a, b) => b.avgChange - a.avgChange)
          .map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={focus === s.id}
              onClick={() => setFocus(s.id)}
              className={`shrink-0 flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold transition-colors ${
                focus === s.id
                  ? 'border-sky-400/60 bg-sky-500/15 text-sky-200'
                  : 'border-[#1b2742] bg-[#070b14] text-slate-300 hover:border-slate-500'
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: hueOf(s) }} />
              {s.name}
              <span className={`tabular-nums ${s.up ? 'text-emerald-400' : 'text-rose-400'}`}>{pct(s.avgChange)}</span>
            </button>
          ))}
      </div>

      {/* ─── flow map ─── */}
      <section className={`${PANEL} p-2.5 sm:p-3`}>
        <div className="flex items-center justify-between gap-2 mb-2">
          <h3 className="text-[10.5px] font-bold tracking-[0.08em] text-slate-200">
            {focus ? `${sectorStats.find((s) => s.id === focus)?.name ?? ''} · STOCKS` : (mode === 'all' ? 'ALL SECTORS · GAINERS ↑ LOSERS ↓' : 'TOP FLOW SECTORS · GAINERS ↑ LOSERS ↓')}
          </h3>
          {focus && (
            <button
              type="button"
              onClick={() => setFocus(null)}
              className="flex items-center gap-1 rounded border border-slate-600/70 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
            >
              <X size={11} /> Close
            </button>
          )}
        </div>

        {rows.length === 0 ? (
          <div className="py-16 text-center text-sm text-slate-500">Upstox live quotes ka wait…</div>
        ) : (
          <div className="grid grid-cols-[66px_30px_minmax(0,1fr)] sm:grid-cols-[88px_90px_minmax(0,1fr)] lg:grid-cols-[100px_220px_minmax(0,1fr)]">
            {/* nodes */}
            <div className="relative" style={{ height: H }}>
              {focus && nodes[0] ? (
                <SectorNode sec={nodes[0]} hue={hueOf(nodes[0])} top={H / 2 - 38} active onClick={() => setFocus(null)} />
              ) : (
                nodes.map((n, i) => (
                  <SectorNode
                    key={n.id}
                    sec={n}
                    hue={hueOf(n)}
                    top={i * ROW_H + ROW_H / 2 - 38}
                    active={false}
                    onClick={() => setFocus(n.id)}
                  />
                ))
              )}
            </div>

            {/* flow lines */}
            <div className="relative" style={{ height: H }} aria-hidden="true">
              <svg viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
                <defs>
                  {flow.defs.map((d) => (
                    <linearGradient key={d.id} id={d.id} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="100" y2="0">
                      <stop offset="0" stopColor={d.from} />
                      <stop offset="1" stopColor={d.to} />
                    </linearGradient>
                  ))}
                </defs>
                {flow.paths.map((p, i) => (
                  <path
                    key={i}
                    d={p.d}
                    fill="none"
                    stroke={p.stroke}
                    strokeWidth={p.w}
                    strokeOpacity={p.o}
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {flow.paths
                  .filter((p) => p.pulse)
                  .map((p, i) => (
                    <path
                      key={`pulse-${i}`}
                      d={p.d}
                      fill="none"
                      stroke="#fff"
                      strokeOpacity="0.7"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                      className="sf-pulse"
                    />
                  ))}
              </svg>
            </div>

            {/* stock cards */}
            <div>
              {rows.map((r, i) => (
                <div key={`${r.sec.id}-${i}`} className="grid grid-cols-3 gap-1.5 items-center" style={{ height: ROW_H }}>
                  {r.stocks.map((s, k) => (
                    <StockCard
                      key={s.symbol}
                      stock={s}
                      hue={hueOf(r.sec)}
                      first={k === 0}
                      onOpen={() => setSpotlight(s)}
                    />
                  ))}
                  {Array.from({ length: 3 - r.stocks.length }).map((_, k) => (
                    <div key={`e${k}`} />
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* ─── bottom panels ─── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {/* flow summary */}
        <section className={`${PANEL} p-3`}>
          <PanelTitle right={<span className="text-[9px] text-slate-500">turnover proxy</span>}>Order flow summary</PanelTitle>
          <div className={`text-[26px] font-extrabold leading-none tabular-nums ${upT - dnT >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {hasData ? `${upT - dnT >= 0 ? '+' : ''}${fmtCr(upT - dnT)}` : '--'}
          </div>
          <div className="text-[10px] font-semibold text-slate-400 mt-1">{upT - dnT >= 0 ? 'NET BUYING' : 'NET SELLING'}</div>

          <div className="grid grid-cols-3 gap-2 mt-3 text-center">
            <div>
              <div className="text-[8.5px] text-slate-400">BUY FLOW</div>
              <div className="text-[14px] font-bold text-emerald-400 tabular-nums">{buyPct.toFixed(1)}%</div>
              <div className="text-[9px] text-slate-500 tabular-nums">{fmtCr(upT)}</div>
            </div>
            <div>
              <div className="text-[8.5px] text-slate-400">SELL FLOW</div>
              <div className="text-[14px] font-bold text-rose-400 tabular-nums">{sellPct.toFixed(1)}%</div>
              <div className="text-[9px] text-slate-500 tabular-nums">{fmtCr(dnT)}</div>
            </div>
            <div>
              <div className="text-[8.5px] text-slate-400">ADV / DEC</div>
              <div className="text-[14px] font-bold text-slate-100 tabular-nums">
                {advancing}/{declining}
              </div>
              <div className="text-[9px] text-slate-500">stocks</div>
            </div>
          </div>

          <div className="mt-3 h-1.5 w-full rounded-full overflow-hidden flex bg-slate-800">
            <div className="h-full bg-emerald-500" style={{ width: `${buyPct}%` }} />
            <div className="h-full bg-rose-500" style={{ width: `${sellPct}%` }} />
          </div>
          <div className="flex justify-between text-[8.5px] text-slate-500 mt-1">
            <span>BUYING PRESSURE</span>
            <span>SELLING PRESSURE</span>
          </div>
        </section>

        {/* flow intensity */}
        <section className={`${PANEL} p-3`}>
          <PanelTitle right={<span className="text-[9px] text-slate-500">top sectors</span>}>Flow intensity</PanelTitle>
          <div className="flex items-center gap-3">
            <svg viewBox="0 0 36 36" className="h-[104px] w-[104px] shrink-0 -rotate-90" role="img" aria-label="Sector turnover share">
              <circle cx="18" cy="18" r={donutR} fill="none" stroke="#111a2e" strokeWidth="5" />
              {donut.slices.map((s) => {
                const dash = Math.max(0, s.share - 0.6);
                const el = (
                  <circle
                    key={s.key}
                    cx="18"
                    cy="18"
                    r={donutR}
                    fill="none"
                    stroke={s.color}
                    strokeWidth="5"
                    strokeDasharray={`${dash} ${100 - dash}`}
                    strokeDashoffset={-acc}
                  />
                );
                acc += s.share;
                return el;
              })}
            </svg>
            <ul className="flex-1 min-w-0 space-y-1.5">
              {donut.slices.length === 0 && <li className="text-[10px] text-slate-500">Data aa raha hai…</li>}
              {donut.slices.map((s) => (
                <li key={s.key} className="flex items-center gap-1.5 text-[10px]">
                  <span className="h-2 w-2 rounded-full shrink-0" style={{ background: s.color }} />
                  <span className="truncate text-slate-300 flex-1">{s.label}</span>
                  <span className="font-bold text-slate-100 tabular-nums">{s.share.toFixed(0)}%</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex justify-between border-t border-[#1b2742] mt-3 pt-2 text-[10px]">
            <span className="text-slate-400">TOTAL TURNOVER</span>
            <span className="font-bold text-slate-100 tabular-nums">{donut.total > 0 ? fmtCr(donut.total) : '--'}</span>
          </div>
        </section>

        {/* signals */}
        <section className={`${PANEL} p-3`}>
          <PanelTitle>Top flow signals</PanelTitle>
          <ul className="divide-y divide-[#14203a]">
            {signals.length === 0 && <li className="py-2 text-[10px] text-slate-500">Data aa raha hai…</li>}
            {signals.map((s) => {
              const up = s.changePct >= 0;
              const tag = flowTag(s);
              return (
                <li key={s.symbol}>
                  <button
                    type="button"
                    onClick={() => setSpotlight(s)}
                    className="flex w-full items-center gap-2 py-1.5 text-left hover:bg-white/[0.03] rounded"
                  >
                    <span className={`h-2 w-2 rounded-full shrink-0 ${up ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[11.5px] font-bold text-white truncate">{s.symbol}</span>
                      <span className="block text-[8.5px] text-slate-400 truncate">
                        {s.sectorName} · {tag.full}
                      </span>
                    </span>
                    <Sparkline data={s.spark} up={up} />
                    <span className={`w-14 text-right text-[11px] font-bold tabular-nums ${up ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {pct(s.changePct)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {unique.length > 3 && (
            <button
              type="button"
              onClick={() => setAllSignals((v) => !v)}
              className="mt-1.5 w-full border-t border-[#14203a] pt-2 text-center text-[10px] font-bold text-slate-300 hover:text-white"
            >
              {allSignals ? 'SHOW LESS' : 'VIEW ALL SIGNALS'}
            </button>
          )}
        </section>

        {/* breadth heatmap */}
        <section className={`${PANEL} p-3`}>
          <PanelTitle right={<span className="text-[9px] text-slate-500">{heat.length} stocks</span>}>Breadth heatmap</PanelTitle>
          <div className="flex flex-wrap gap-[3px] max-h-[132px] overflow-y-auto sp-scroll">
            {heat.map((s) => {
              const i = Math.min(Math.abs(s.changePct) / 2.5, 1);
              const rgb = s.changePct >= 0 ? '34,197,94' : '239,68,68';
              return (
                <button
                  key={s.symbol}
                  type="button"
                  title={`${s.symbol} ${pct(s.changePct)}`}
                  aria-label={`${s.symbol} ${pct(s.changePct)}`}
                  onClick={() => setSpotlight(s)}
                  className="h-[18px] w-[18px] rounded-[3px] border border-white/5 hover:scale-125 transition-transform"
                  style={{ background: `rgba(${rgb},${0.18 + i * 0.8})` }}
                />
              );
            })}
            {heat.length === 0 && <span className="text-[10px] text-slate-500">Data aa raha hai…</span>}
          </div>
          <div className="mt-3 flex items-center gap-2 text-[9px] text-slate-400">
            <span>-2.5%</span>
            <span
              className="h-1.5 flex-1 rounded-full"
              style={{ background: 'linear-gradient(90deg,#ef4444,#1a2236 50%,#22c55e)' }}
            />
            <span>+2.5%</span>
          </div>
        </section>
      </div>

      {/* ─── market bias ─── */}
      <div className={`${PANEL} px-3 py-2.5`}>
        <div className="flex items-center gap-3">
          <span className="text-[10px] font-bold tracking-wide text-slate-300 shrink-0">MARKET BIAS</span>
          <div className="relative h-6 flex-1 overflow-hidden rounded-sm bg-slate-800">
            <div
              className="absolute inset-y-0 left-0"
              style={{ width: `${bias}%`, background: 'linear-gradient(90deg,#15803d,#22c55e)' }}
            />
            <div
              className="absolute inset-y-0 right-0"
              style={{ width: `${100 - bias}%`, background: 'linear-gradient(90deg,#b91c1c,#ef4444)' }}
            />
            <div className="absolute inset-0 flex items-center justify-center text-[12px] font-extrabold tracking-wide">
              <span className={`${biasColor} drop-shadow`}>
                {hasData ? `${biasLabel} ${bias.toFixed(0)}%` : '--'}
              </span>
            </div>
          </div>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-4 text-[9px] text-slate-400">
          <span>Breadth + turnover flow ke basis par</span>
          <span className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            CONFIDENCE: <b className="text-slate-200">{hasData ? confidence : '--'}</b>
          </span>
        </div>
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
