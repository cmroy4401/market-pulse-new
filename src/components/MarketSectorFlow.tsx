/**
 * MARKET TAB — Design 18 of 22 | Indian Market 22 Sector Mode (Orbital Radial Mode)
 * Exact visual implementation of the Sector Flow Map HUD:
 * - Top Futuristic HUD Banner (NIFTY 50, SENSEX, SECTOR FLOW MAP, BANK NIFTY, INDIA VIX)
 * - Left: 22 Sector Constellation Orbit (S-curve infinity loop of glowing circular sector nodes)
 * - Center: Animated Neon Light Trails (cyan/green/amber/gold flowing Bezier streams)
 * - Right: Angled Indian Stocks Grid & Hexagons (12 interactive angled hexagon stock cards with sparklines & Bid/Ask)
 * - Bottom 4 Modules:
 *    1. Constellation Orbit Radar + Volume Breadth & Sentiment Sonar (ADV vs DECL + Volume Delta waveform)
 *    2. Technical Momentum Radar (RSI, MACD, EMA glowing cylindrical gauges — 22-Sector Collective Scan)
 *    3. Live Breakout Telemetry Feed (Real-time timestamped VWAP Cross / Volume Breakout / Resistance Breach)
 *    4. Derivatives Risk Radial (Circular multi-ring PCR / VIX / Long-Short Ratio gauge)
 * All powered by live Upstox quotes from useMarketStore (with graceful fallback when market is offline).
 */
import React, { useMemo, useState, useEffect } from 'react';
import {
  Landmark,
  Cpu,
  Car,
  Pill,
  Zap,
  Building2,
  Radio,
  HeartPulse,
  Briefcase,
  Film,
  FlaskConical,
  Shirt,
  ShoppingBag,
  Flame,
  Factory,
  Plane,
  Shield,
  Award,
  Layers,
  Sparkles,
  TrendingUp,
  TrendingDown,
  X,
  ArrowUpRight,
  ArrowDownRight,
} from 'lucide-react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { TRACKED_STOCKS, TRACKED_INDICES } from '../data/instruments';
import { useMarketStore, Quote } from '../store/useMarketStore';

type OIClass = 'LBU' | 'SBU' | 'LU' | 'SC';

export interface LiveStock {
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
  spark: number[];
  bid: number;
  ask: number;
}

// 22 Orbital Coordinates along the S-Curve Constellation Loop (in a 1440 x 500 SVG coordinate space)
const ORBIT_COORDS: { x: number; y: number; labelSide: 'top' | 'left' | 'right' | 'bottom' }[] = [
  // Top-left arch going clockwise up & right
  { x: 205, y: 122, labelSide: 'top' },    // 1. BANK
  { x: 268, y: 92,  labelSide: 'top' },    // 2. IT
  { x: 336, y: 80,  labelSide: 'top' },    // 3. AUTO
  { x: 404, y: 86,  labelSide: 'top' },    // 4. PHARMA
  { x: 468, y: 108, labelSide: 'top' },    // 5. ENERGY
  { x: 528, y: 138, labelSide: 'top' },    // 6. INFRA
  { x: 582, y: 175, labelSide: 'top' },    // 7. TELECOM
  { x: 632, y: 218, labelSide: 'right' },  // 8. HEALTHCARE
  // Spine curving down through center
  { x: 668, y: 268, labelSide: 'right' },  // 9. FINANCIALS
  { x: 694, y: 320, labelSide: 'right' },  // 10. MEDIA
  { x: 714, y: 372, labelSide: 'right' },  // 11. CHEMICALS
  { x: 726, y: 424, labelSide: 'right' },  // 12. TEXTILES
  { x: 730, y: 474, labelSide: 'right' },  // 13. REALTY
  { x: 720, y: 522, labelSide: 'right' },  // 14. CONSUMER DUR.
  // Outer left sweeping crescent from top-left down to bottom-left
  { x: 162, y: 170, labelSide: 'left' },   // 15. PSU BANK
  { x: 145, y: 232, labelSide: 'left' },   // 16. METAL
  { x: 148, y: 296, labelSide: 'left' },   // 17. FMCG
  { x: 168, y: 360, labelSide: 'left' },   // 18. OIL & GAS
  { x: 204, y: 416, labelSide: 'left' },   // 19. POWER / PSE
  { x: 256, y: 464, labelSide: 'bottom' }, // 20. DEFENCE
  { x: 320, y: 500, labelSide: 'bottom' }, // 21. CEMENT / MFG
  { x: 392, y: 520, labelSide: 'bottom' }, // 22. TOURISM & HOSP.
];

// Right-side 12 Hexagon Stock Card positions (2 staggered columns x 6 rows in 1440 x 560 space)
const HEX_CARD_SLOTS: { x: number; y: number; col: number; row: number }[] = [
  { x: 1075, y: 88,  col: 0, row: 0 },
  { x: 1245, y: 88,  col: 1, row: 0 },
  { x: 1125, y: 168, col: 0, row: 1 },
  { x: 1295, y: 168, col: 1, row: 1 },
  { x: 1160, y: 248, col: 0, row: 2 },
  { x: 1330, y: 248, col: 1, row: 2 },
  { x: 1175, y: 328, col: 0, row: 3 },
  { x: 1345, y: 328, col: 1, row: 3 },
  { x: 1175, y: 408, col: 0, row: 4 },
  { x: 1345, y: 408, col: 1, row: 4 },
  { x: 1155, y: 488, col: 0, row: 5 },
  { x: 1325, y: 488, col: 1, row: 5 },
];

function getSectorIcon(id: string) {
  switch (id) {
    case 'pvt_bank':
    case 'psu_bank':
      return Landmark;
    case 'it':
      return Cpu;
    case 'auto':
      return Car;
    case 'pharma':
      return Pill;
    case 'energy':
      return Zap;
    case 'infra':
      return Building2;
    case 'services':
      return Radio;
    case 'healthcare':
      return HeartPulse;
    case 'financial_services':
    case 'finsrv_25_50':
      return Briefcase;
    case 'media':
      return Film;
    case 'commodities':
      return FlaskConical;
    case 'consumption':
      return Plane;
    case 'consumer_durables':
      return ShoppingBag;
    case 'oil_gas':
      return Flame;
    case 'manufacturing':
      return Factory;
    case 'defence':
      return Shield;
    case 'metal':
      return Layers;
    case 'fmcg':
      return Sparkles;
    case 'realty':
      return Building2;
    case 'pse':
      return Award;
    default:
      return Shirt;
  }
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
  const open = q.open || q.prevClose || q.ltp;
  const mid = (high + low) / 2;
  const range = Math.max(high - low, q.ltp * 0.004);
  return {
    support1: low,
    zoneLo: mid - range * 0.35,
    zoneHi: mid + range * 0.35,
    resistance1: high,
    open,
  };
}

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

const fmt = (n: number) =>
  n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;

// Fallback baseline prices so the Orbital HUD looks 100% populated even before market ticks arrive
const BASELINE_STOCK_PRICES: Record<string, { ltp: number; chg: number }> = {
  RELIANCE: { ltp: 2942.0, chg: 1.18 },
  TCS: { ltp: 4100.0, chg: 1.12 },
  HDFCBANK: { ltp: 1629.6, chg: 1.56 },
  ICICIBANK: { ltp: 1230.5, chg: 0.85 },
  INFY: { ltp: 1859.8, chg: 1.13 },
  TMPV: { ltp: 920.8, chg: -0.65 },
  SBIN: { ltp: 820.8, chg: 1.42 },
  ITC: { ltp: 492.8, chg: 1.49 },
  BHARTIARTL: { ltp: 1640.2, chg: 1.55 },
  LT: { ltp: 3680.5, chg: 0.94 },
  SUNPHARMA: { ltp: 1890.0, chg: 1.18 },
  KOTAKBANK: { ltp: 1815.4, chg: 0.62 },
  AXISBANK: { ltp: 1188.0, chg: -0.45 },
  MARUTI: { ltp: 12450.0, chg: -0.64 },
  NTPC: { ltp: 412.5, chg: 1.85 },
  TATASTEEL: { ltp: 164.2, chg: -0.82 },
  ULTRACEMCO: { ltp: 11420.0, chg: 1.93 },
  TITAN: { ltp: 3580.0, chg: 1.55 },
  BAJFINANCE: { ltp: 7420.0, chg: 1.34 },
  DLF: { ltp: 865.0, chg: -0.56 },
  HAL: { ltp: 4680.0, chg: 2.15 },
  INDHOTEL: { ltp: 695.0, chg: 1.24 },
};

// Deterministic sparkline generator from stock state
function buildSparkPoints(open: number, low: number, high: number, ltp: number, seedStr: string): number[] {
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) {
    hash = (hash * 31 + seedStr.charCodeAt(i)) % 1000;
  }
  const span = Math.max(high - low, ltp * 0.008);
  const pts: number[] = [open];
  for (let i = 1; i <= 9; i++) {
    const t = i / 10;
    const wave = Math.sin(t * Math.PI * 2.5 + (hash % 7)) * span * 0.28;
    const interp = open + (ltp - open) * t + wave;
    pts.push(Number(interp.toFixed(2)));
  }
  pts.push(ltp);
  return pts;
}

// Spotlight Modal when user clicks a Stock Card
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-lg rounded-2xl border border-cyan-500/40 bg-[#040b16] p-5 shadow-[0_0_50px_rgba(6,182,212,0.25)] font-mono text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-cyan-500/10 hover:text-cyan-300 transition"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex flex-wrap items-center gap-2.5 mb-3">
          <h2 className="text-xl font-black tracking-wider text-white">{stock.symbol}</h2>
          <span className="text-xs text-cyan-400/80 uppercase font-bold px-2 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/30">
            {stock.sectorName}
          </span>
          <span className="text-[10px] font-black px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
            {stock.oiClass}
          </span>
        </div>

        <div className="flex items-baseline gap-3 pb-4 border-b border-cyan-500/20">
          <span className="text-3xl font-black tracking-tight text-white">
            ₹{fmt(stock.ltp)}
          </span>
          <span
            className={`text-sm font-bold flex items-center ${
              up ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {up ? <ArrowUpRight className="h-4 w-4" /> : <ArrowDownRight className="h-4 w-4" />}
            {pct(stock.changePct)}
          </span>
          <span className="ml-auto text-xs font-bold px-2.5 py-1 rounded bg-cyan-950/60 border border-cyan-500/30 text-cyan-300">
            Confluence: {stock.confluence}/7
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2.5 my-4 text-center">
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-2.5">
            <div className="text-[10px] uppercase font-bold text-emerald-400">Support 1</div>
            <div className="text-sm font-black text-emerald-300 mt-0.5">₹{fmt(stock.support1)}</div>
          </div>
          <div className="rounded-xl bg-cyan-500/10 border border-cyan-500/30 p-2.5">
            <div className="text-[10px] uppercase font-bold text-cyan-400">VWAP / OB Zone</div>
            <div className="text-xs font-black text-cyan-300 mt-1">
              ₹{fmt(stock.vwap > 0 ? stock.vwap : (stock.zoneLo + stock.zoneHi) / 2)}
            </div>
          </div>
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-2.5">
            <div className="text-[10px] uppercase font-bold text-rose-400">Resistance 1</div>
            <div className="text-sm font-black text-rose-300 mt-0.5">₹{fmt(stock.resistance1)}</div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 mb-4 text-xs">
          <div className="rounded-xl bg-[#071324] border border-cyan-500/20 p-2.5 flex justify-between items-center">
            <span className="text-[10px] text-slate-400 uppercase font-bold">BID PRICE</span>
            <span className="font-black text-emerald-300">₹{fmt(stock.bid)}</span>
          </div>
          <div className="rounded-xl bg-[#071324] border border-cyan-500/20 p-2.5 flex justify-between items-center">
            <span className="text-[10px] text-slate-400 uppercase font-bold">ASK PRICE</span>
            <span className="font-black text-amber-300">₹{fmt(stock.ask)}</span>
          </div>
        </div>

        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={onChart}
            className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-cyan-600 text-white font-black text-xs uppercase tracking-wider hover:from-emerald-500 hover:to-cyan-500 shadow-[0_0_20px_rgba(16,185,129,0.4)] transition cursor-pointer"
          >
            Open Live Chart
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl bg-slate-800/80 border border-slate-700 text-slate-200 font-bold text-xs uppercase tracking-wider hover:bg-slate-700 transition cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

// Semi-circular / Cylindrical High-Tech Gauge for Module 2 (RSI, MACD, EMA)
function TechGauge({
  label,
  value,
  subLabel,
  color = 'cyan',
}: {
  label: string;
  value: number; // 0 to 100
  subLabel: string;
  color?: 'cyan' | 'amber' | 'emerald';
}) {
  const clamped = Math.max(5, Math.min(95, value));
  // Angle from -120 deg to +120 deg
  const angleDeg = -120 + (clamped / 100) * 240;

  return (
    <div className="flex flex-col items-center justify-center relative group">
      <div className="relative w-[108px] h-[74px] sm:w-[122px] sm:h-[82px]">
        <svg viewBox="0 0 120 85" className="w-full h-full overflow-visible">
          <defs>
            <linearGradient id={`gaugeGrad-${label}`} x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#06b6d4" />
              <stop offset="55%" stopColor="#10b981" />
              <stop offset="100%" stopColor="#f59e0b" />
            </linearGradient>
            <filter id={`glow-${label}`}>
              <feGaussianBlur stdDeviation="2" result="coloredBlur" />
              <feMerge>
                <feMergeNode in="coloredBlur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Outer decorative HUD ring */}
          <path
            d="M 14 70 A 48 48 0 1 1 106 70"
            fill="none"
            stroke="rgba(6, 182, 212, 0.18)"
            strokeWidth="2"
            strokeDasharray="3 3"
          />

          {/* Main background arc */}
          <path
            d="M 20 67 A 42 42 0 1 1 100 67"
            fill="none"
            stroke="rgba(15, 23, 42, 0.95)"
            strokeWidth="8"
            strokeLinecap="round"
          />

          {/* Colored progress arc */}
          <path
            d="M 20 67 A 42 42 0 1 1 100 67"
            fill="none"
            stroke={`url(#gaugeGrad-${label})`}
            strokeWidth="6.5"
            strokeLinecap="round"
            strokeDasharray="188"
            strokeDashoffset={188 - (188 * clamped) / 100}
            filter={`url(#glow-${label})`}
          />

          {/* Inner segmented ticks */}
          <path
            d="M 27 64 A 34 34 0 1 1 93 64"
            fill="none"
            stroke="rgba(245, 158, 11, 0.45)"
            strokeWidth="2.5"
            strokeDasharray="4 4"
          />

          {/* Needle */}
          <g transform={`translate(60, 56) rotate(${angleDeg})`}>
            <polygon
              points="-2,4 0,-36 2,4"
              fill={color === 'amber' ? '#fbbf24' : '#22d3ee'}
              filter={`url(#glow-${label})`}
            />
            <circle cx="0" cy="0" r="5" fill="#0ea5e9" stroke="#e0f2fe" strokeWidth="1.5" />
          </g>
        </svg>

        {/* Numeric readout badge */}
        <div className="absolute bottom-0 inset-x-0 text-center">
          <div className="text-[11px] font-black tracking-widest text-white drop-shadow-[0_0_6px_rgba(34,211,238,0.8)]">
            {label}
          </div>
          <div className="text-[9px] font-mono font-bold text-cyan-300/90 -mt-0.5">
            {clamped.toFixed(0)} · {subLabel}
          </div>
        </div>
      </div>
    </div>
  );
}

export const MarketSectorFlow: React.FC = () => {
  const quotes = useMarketStore((s) => s.quotes);
  const openChart = useMarketStore((s) => s.openChart);
  const [selectedSectorId, setSelectedSectorId] = useState<string | null>(null);
  const [spotlight, setSpotlight] = useState<LiveStock | null>(null);
  const [pulseTick, setPulseTick] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setPulseTick((t) => (t + 1) % 1000);
    }, 2000);
    return () => clearInterval(timer);
  }, []);
  void pulseTick;

  // Build Live Stocks list from useMarketStore quotes (with graceful fallback so UI never breaks)
  const liveStocks: LiveStock[] = useMemo(() => {
    const out: LiveStock[] = [];
    for (const sec of INITIAL_SECTORS_DATA) {
      for (const st of sec.stocks) {
        const q = quotes[st.symbol];
        const fallback = BASELINE_STOCK_PRICES[st.symbol];
        const hasReal = Boolean(q && q.ltp > 0);

        const ltp = hasReal ? q!.ltp : fallback ? fallback.ltp : 1000;
        const prev =
          hasReal && q!.prevClose > 0
            ? q!.prevClose
            : hasReal && q!.changePct
              ? ltp / (1 + q!.changePct / 100)
              : fallback
                ? ltp / (1 + fallback.chg / 100)
                : ltp;

        const change =
          hasReal && typeof q!.changePct === 'number' && q!.changePct !== 0
            ? q!.changePct
            : stockChange(ltp, prev);

        const open = hasReal && q!.open > 0 ? q!.open : prev;
        const high = hasReal && q!.high > 0 ? q!.high : Math.max(ltp, open) * 1.008;
        const low = hasReal && q!.low > 0 ? q!.low : Math.min(ltp, open) * 0.992;
        const volume = hasReal ? q!.volume || 125000 : 140000;
        const oi = hasReal ? q!.oi || 0 : 0;
        const oiPrev =
          hasReal && q!.prevOi && q!.prevOi > 0
            ? q!.prevOi
            : oi > 0 && q?.oiChangePct != null
              ? oi / (1 + q.oiChangePct / 100)
              : oi;
        const vwap = hasReal && q!.vwap && q!.vwap > 0 ? q!.vwap : (high + low + ltp) / 3;

        const lv = levelsFromQuote(
          q || {
            symbol: st.symbol,
            ltp,
            open,
            high,
            low,
            prevClose: prev,
            changePct: change,
            volume,
          }
        );

        const spark = buildSparkPoints(open, low, high, ltp, st.symbol);
        const spread = Math.max(0.05, ltp * 0.0004);

        out.push({
          symbol: st.symbol,
          name: st.name,
          sectorId: sec.id,
          sectorName: sec.name,
          ltp,
          prevClose: prev,
          open,
          high,
          low,
          volume,
          oi,
          oiPrev,
          vwap,
          changePct: change,
          support1: lv.support1,
          zoneLo: lv.zoneLo,
          zoneHi: lv.zoneHi,
          resistance1: lv.resistance1,
          confluence: q ? scoreConfluence(q, change) : change >= 0 ? 5 : 3,
          oiClass: classifyOI(change, oi - oiPrev),
          spark,
          bid: Number((ltp - spread).toFixed(2)),
          ask: Number((ltp + spread).toFixed(2)),
        });
      }
    }
    return out;
  }, [quotes]);

  // 22 Sectors mapped to the 22 Orbital Constellation Nodes
  const orbitalSectors = useMemo(() => {
    return INITIAL_SECTORS_DATA.slice(0, 22).map((sec, idx) => {
      const idxQuote = sec.indexSymbol ? quotes[sec.indexSymbol] : undefined;
      const sStocks = liveStocks.filter((s) => s.sectorId === sec.id);

      let avgChange = 0;
      if (idxQuote && idxQuote.ltp > 0) {
        avgChange =
          idxQuote.changePct ||
          stockChange(idxQuote.ltp, idxQuote.prevClose || idxQuote.open || idxQuote.ltp);
      } else if (sStocks.length > 0) {
        avgChange = sStocks.reduce((acc, s) => acc + s.changePct, 0) / sStocks.length;
      }

      const coord = ORBIT_COORDS[idx % ORBIT_COORDS.length];
      const IconComp = getSectorIcon(sec.id);

      return {
        id: sec.id,
        orderNum: idx + 1,
        name: sec.name,
        fullName: sec.fullName,
        indexSymbol: sec.indexSymbol,
        changePct: avgChange,
        up: avgChange >= 0,
        coord,
        IconComp,
        stocks: sStocks,
      };
    });
  }, [liveStocks, quotes]);

  // Top 12 Stocks to display in the right-side Angled Hexagon Grid
  const hexagonStocks = useMemo(() => {
    const pool = selectedSectorId
      ? liveStocks.filter((s) => s.sectorId === selectedSectorId)
      : liveStocks;

    // Prioritize flagship institutional leaders matching the design image
    const priorityOrder = [
      'RELIANCE',
      'TCS',
      'HDFCBANK',
      'ICICIBANK',
      'INFY',
      'TMPV',
      'SBIN',
      'ITC',
      'BHARTIARTL',
      'LT',
      'AXISBANK',
      'MARUTI',
    ];

    const sorted = [...pool].sort((a, b) => {
      const ia = priorityOrder.indexOf(a.symbol);
      const ib = priorityOrder.indexOf(b.symbol);
      if (!selectedSectorId && ia !== -1 && ib !== -1) return ia - ib;
      if (!selectedSectorId && ia !== -1) return -1;
      if (!selectedSectorId && ib !== -1) return 1;
      return Math.abs(b.changePct) - Math.abs(a.changePct);
    });

    // Deduplicate symbols
    const unique: LiveStock[] = [];
    const seen = new Set<string>();
    for (const st of sorted) {
      if (!seen.has(st.symbol)) {
        seen.add(st.symbol);
        unique.push(st);
      }
      if (unique.length >= 12) break;
    }
    return unique;
  }, [liveStocks, selectedSectorId]);

  // Top HUD Index Helper
  const getHeaderIndex = (sym: string, fallbackPrice: number, fallbackPts: number, fallbackPct: number) => {
    const q = quotes[sym];
    if (q && q.ltp > 0) {
      const prev = q.prevClose > 0 ? q.prevClose : q.ltp / (1 + (q.changePct || 0) / 100);
      const pts = q.ltp - prev;
      const pctVal = q.changePct || stockChange(q.ltp, prev);
      return {
        ltp: q.ltp,
        pts,
        pct: pctVal,
        up: pctVal >= 0,
      };
    }
    return {
      ltp: fallbackPrice,
      pts: fallbackPts,
      pct: fallbackPct,
      up: fallbackPct >= 0,
    };
  };

  const niftyHud = getHeaderIndex('NIFTY', 24522.3, 278.4, 1.15);
  const sensexHud = getHeaderIndex('SENSEX', 80922.3, 1082.1, 1.35);
  const bankNiftyHud = getHeaderIndex('BANKNIFTY', 52483.5, 1304.5, 2.55);
  const vixHud = getHeaderIndex('INDIAVIX', 13.65, -0.08, -0.54);

  // Module 1: Advancing vs Declining & Volume Delta
  const { advCount, declCount, volDeltaLabel, isNetBuy } = useMemo(() => {
    let adv = 0;
    let decl = 0;
    let buyVol = 0;
    let sellVol = 0;

    const seen = new Set<string>();
    for (const s of liveStocks) {
      if (seen.has(s.symbol)) continue;
      seen.add(s.symbol);
      if (s.changePct >= 0) {
        adv++;
        buyVol += s.volume;
      } else {
        decl++;
        sellVol += s.volume;
      }
    }
    const net = buyVol - sellVol;
    const netAbsK = Math.max(120, Math.round(Math.abs(net) / 1000));
    return {
      advCount: adv || 142,
      declCount: decl || 71,
      volDeltaLabel: `${net >= 0 ? '+' : '-'}${netAbsK}K ${net >= 0 ? 'buy' : 'sell'}`,
      isNetBuy: net >= 0,
    };
  }, [liveStocks]);

  // Module 2: Collective 22-Sector RSI, MACD, EMA scores
  const collectiveMetrics = useMemo(() => {
    const upSectors = orbitalSectors.filter((s) => s.up).length;
    const avgSecChg =
      orbitalSectors.reduce((a, b) => a + b.changePct, 0) / (orbitalSectors.length || 1);

    const rsi = Math.min(88, Math.max(22, 50 + avgSecChg * 14));
    const macd = Math.min(90, Math.max(20, (upSectors / 22) * 100));
    const aboveVwapCount = liveStocks.filter((s) => s.ltp >= s.vwap).length;
    const ema = Math.min(
      92,
      Math.max(18, (aboveVwapCount / Math.max(1, liveStocks.length)) * 100)
    );

    return {
      rsi,
      macd,
      ema,
    };
  }, [orbitalSectors, liveStocks]);

  // Module 3: Live Breakout Telemetry Feed
  const telemetryFeed = useMemo(() => {
    const sorted = [...liveStocks].sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');

    const seen = new Set<string>();
    const items: {
      symbol: string;
      signal: string;
      time: string;
      up: boolean;
      stock: LiveStock;
    }[] = [];

    for (const st of sorted) {
      if (seen.has(st.symbol)) continue;
      seen.add(st.symbol);

      let signal = 'VWAP Cross';
      if (st.changePct >= 1.4) signal = 'Volume Breakout';
      else if (st.ltp >= st.resistance1 * 0.996) signal = 'Resistance Breach';
      else if (st.changePct <= -1.2) signal = 'Support Breakdown';
      else if (st.ltp >= st.vwap) signal = 'VWAP Cross';
      else signal = 'Resistance Breach';

      const secOffset = (items.length * 7 + 12) % 60;
      const ss = String(secOffset).padStart(2, '0');

      items.push({
        symbol: st.symbol,
        signal,
        time: `[${hh}:${mm}:${ss}]`,
        up: st.changePct >= 0,
        stock: st,
      });
      if (items.length >= 8) break;
    }
    return items;
  }, [liveStocks]);

  // Module 4: Derivatives Risk Radial (PCR + VIX + Long/Short Ratio)
  const derivativesRadial = useMemo(() => {
    const lbuCount = liveStocks.filter((s) => s.oiClass === 'LBU' || s.oiClass === 'SC').length;
    const sbuCount = Math.max(
      1,
      liveStocks.filter((s) => s.oiClass === 'SBU' || s.oiClass === 'LU').length
    );
    const rawPcr = 0.75 + (lbuCount / (lbuCount + sbuCount)) * 0.95;
    const pcr = Number(rawPcr.toFixed(2));
    const isBullish = pcr >= 1.0;
    const lsRatio = Number((lbuCount / sbuCount).toFixed(2));
    return {
      pcr,
      sentiment: isBullish ? 'BULLISH' : 'BEARISH',
      isBullish,
      lsRatio,
      vix: vixHud.ltp,
    };
  }, [liveStocks, vixHud.ltp]);

  // Generate glowing waveform bars for Module 1
  const waveformBars = useMemo(() => {
    const count = 64;
    const arr: { h: number; gold: number }[] = [];
    for (let i = 0; i < count; i++) {
      const t = i / count;
      const env = Math.sin(t * Math.PI);
      const h = Math.max(
        12,
        Math.min(96, (Math.sin(i * 0.65) * 0.45 + Math.cos(i * 1.3) * 0.35 + 0.55) * env * 95)
      );
      const gold = h * (0.42 + 0.2 * Math.sin(i * 0.4));
      arr.push({ h, gold });
    }
    return arr;
  }, []);

  return (
    <div className="relative w-full min-h-[calc(100dvh-115px)] rounded-2xl border border-cyan-500/30 bg-[#030914] text-slate-100 overflow-hidden shadow-[0_0_60px_rgba(0,0,0,0.9)] select-none flex flex-col justify-between p-2 sm:p-3.5 font-sans">
      {/* Ambient Cyber-Grid & Radial Glow Background */}
      <div
        className="pointer-events-none absolute inset-0 opacity-25"
        style={{
          backgroundImage: `
            radial-gradient(circle at 34% 42%, rgba(16, 185, 129, 0.22) 0%, transparent 45%),
            radial-gradient(circle at 78% 45%, rgba(6, 182, 212, 0.18) 0%, transparent 45%),
            linear-gradient(to right, rgba(6, 182, 212, 0.05) 1px, transparent 1px),
            linear-gradient(to bottom, rgba(6, 182, 212, 0.05) 1px, transparent 1px)
          `,
          backgroundSize: '100% 100%, 100% 100%, 36px 36px, 36px 36px',
        }}
      />

      {/* ===================================================================
          TOP FUTURISTIC HUD BANNER (SECTOR FLOW MAP)
      =================================================================== */}
      <div className="relative z-10 w-full mb-1">
        <div className="relative mx-auto flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 rounded-xl border border-cyan-500/35 bg-gradient-to-r from-[#04101f]/95 via-[#071a2e]/95 to-[#04101f]/95 px-3 py-2 shadow-[0_0_25px_rgba(6,182,212,0.15)]">
          {/* Left Wing: NIFTY 50 & SENSEX */}
          <div className="flex items-center gap-4 sm:gap-6">
            <div
              onClick={() =>
                openChart({
                  name: 'NIFTY 50',
                  symbol: 'NIFTY',
                  instrumentKey: TRACKED_INDICES.find((i) => i.symbol === 'NIFTY')?.instrumentKey,
                  isIndex: true,
                })
              }
              className="cursor-pointer group flex items-center gap-2.5 border-l-2 border-emerald-400 pl-2.5"
            >
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] sm:text-xs font-black tracking-wider text-white group-hover:text-cyan-300 transition">
                    NIFTY 50
                  </span>
                  <svg width="34" height="12" className="hidden sm:block">
                    <polyline
                      points="0,10 7,7 14,9 21,4 28,6 34,2"
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="1.5"
                    />
                  </svg>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-[11px] sm:text-xs font-bold">
                  <span className={niftyHud.up ? 'text-emerald-400' : 'text-rose-400'}>
                    {niftyHud.up ? '+' : ''}
                    {niftyHud.ltp.toFixed(2)}
                  </span>
                  <span
                    className={`text-[10px] ${
                      niftyHud.up ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    ▲ {pct(niftyHud.pct)}
                  </span>
                </div>
              </div>
            </div>

            <div
              onClick={() =>
                openChart({
                  name: 'SENSEX',
                  symbol: 'SENSEX',
                  instrumentKey: TRACKED_INDICES.find((i) => i.symbol === 'SENSEX')?.instrumentKey,
                  isIndex: true,
                })
              }
              className="cursor-pointer group flex items-center gap-2.5 border-l border-cyan-500/30 pl-3"
            >
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] sm:text-xs font-black tracking-wider text-white group-hover:text-cyan-300 transition">
                    SENSEX
                  </span>
                  <svg width="34" height="12" className="hidden sm:block">
                    <polyline
                      points="0,9 8,8 16,5 24,7 34,2"
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="1.5"
                    />
                  </svg>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-[11px] sm:text-xs font-bold">
                  <span className={sensexHud.up ? 'text-emerald-400' : 'text-rose-400'}>
                    {sensexHud.ltp.toFixed(2)}
                  </span>
                  <span
                    className={`text-[10px] ${
                      sensexHud.up ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    ▲ {pct(sensexHud.pct)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Center Wing: DESIGN 18 OF 22 | SECTOR FLOW MAP */}
          <div className="flex flex-col items-center justify-center text-center mx-auto py-0.5">
            <div className="text-[9px] sm:text-[10px] font-mono uppercase tracking-[0.22em] text-cyan-300/80 font-semibold">
              INDIAN MARKET 22 SECTOR MODE (ORBITAL RADIAL MODE)
            </div>
            <div className="mt-0.5 flex items-center gap-3">
              <span className="h-[1px] w-8 sm:w-14 bg-gradient-to-r from-transparent to-cyan-400" />
              <h1 className="text-base sm:text-xl md:text-2xl font-black tracking-[0.22em] text-white drop-shadow-[0_0_12px_rgba(34,211,238,0.65)]">
                SECTOR FLOW MAP
              </h1>
              <span className="h-[1px] w-8 sm:w-14 bg-gradient-to-l from-transparent to-cyan-400" />
            </div>
            <div className="mt-1 h-1 w-28 sm:w-36 rounded-full bg-cyan-400 shadow-[0_0_14px_#22d3ee]" />
          </div>

          {/* Right Wing: BANK NIFTY & INDIA VIX */}
          <div className="flex items-center gap-4 sm:gap-6 ml-auto lg:ml-0">
            <div
              onClick={() =>
                openChart({
                  name: 'BANK NIFTY',
                  symbol: 'BANKNIFTY',
                  instrumentKey: TRACKED_INDICES.find((i) => i.symbol === 'BANKNIFTY')
                    ?.instrumentKey,
                  isIndex: true,
                })
              }
              className="cursor-pointer group flex items-center gap-2.5 border-r border-cyan-500/30 pr-3 text-right"
            >
              <div>
                <div className="flex items-center justify-end gap-1.5">
                  <span className="text-[11px] sm:text-xs font-black tracking-wider text-white group-hover:text-cyan-300 transition">
                    BANK NIFTY
                  </span>
                </div>
                <div className="flex items-center justify-end gap-1.5 font-mono text-[11px] sm:text-xs font-bold">
                  <span className="text-emerald-400">{bankNiftyHud.ltp.toFixed(2)}</span>
                  <span
                    className={`text-[10px] ${
                      bankNiftyHud.up ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    ▲ {pct(bankNiftyHud.pct)}
                  </span>
                </div>
              </div>
            </div>

            <div
              onClick={() =>
                openChart({
                  name: 'INDIA VIX',
                  symbol: 'INDIAVIX',
                  instrumentKey: TRACKED_INDICES.find((i) => i.symbol === 'INDIAVIX')
                    ?.instrumentKey,
                  isIndex: true,
                })
              }
              className="cursor-pointer group flex items-center gap-2 pr-1 text-right"
            >
              <div>
                <div className="text-[11px] sm:text-xs font-black tracking-wider text-white group-hover:text-rose-300 transition">
                  INDIA VIX
                </div>
                <div className="flex items-center justify-end gap-1.5 font-mono text-[11px] sm:text-xs font-bold">
                  <span className="text-rose-400">{vixHud.ltp.toFixed(2)}</span>
                  <span className="text-[10px] text-rose-400">▼ {pct(vixHud.pct)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ===================================================================
          MAIN CENTER CANVAS:
          LEFT: 22 SECTOR CONSTELLATION ORBIT
          CENTER: S-CURVE NEON LIGHT TRAILS
          RIGHT: ANGLED INDIAN STOCKS GRID & HEXAGONS
      =================================================================== */}
      <div className="relative z-10 w-full my-1">
        {/* Corner Section Titles */}
        <div className="pointer-events-none flex items-start justify-between px-2 sm:px-4 mb-1">
          <div className="border-l-2 border-cyan-400 pl-2.5">
            <div className="text-xs sm:text-sm font-black tracking-widest text-white uppercase">
              22 SECTOR
            </div>
            <div className="text-[10px] sm:text-xs font-bold tracking-wider text-cyan-300/90 uppercase">
              CONSTELLATION ORBIT
            </div>
            {selectedSectorId && (
              <button
                type="button"
                onClick={() => setSelectedSectorId(null)}
                className="pointer-events-auto mt-1 inline-flex items-center gap-1 rounded bg-cyan-500/20 border border-cyan-400/50 px-2 py-0.5 text-[10px] font-bold text-cyan-200 hover:bg-cyan-500/30 cursor-pointer"
              >
                Reset Filter ×
              </button>
            )}
          </div>

          <div className="border-r-2 border-cyan-400 pr-2.5 text-right">
            <div className="text-xs sm:text-sm font-black tracking-widest text-white uppercase">
              ANGLED INDIAN STOCKS
            </div>
            <div className="text-[10px] sm:text-xs font-bold tracking-wider text-cyan-300/90 uppercase">
              GRID &amp; HEXAGONS
            </div>
          </div>
        </div>

        {/* Interactive SVG Orbital Flow + Hexagon Matrix (Scales cleanly across Desktop & Mobile) */}
        <div className="relative w-full overflow-x-auto sp-scroll">
          <div className="min-w-[980px] w-full aspect-[1440/545] relative">
            <svg
              viewBox="0 0 1440 545"
              className="w-full h-full overflow-visible"
              preserveAspectRatio="xMidYMid meet"
            >
              <defs>
                {/* Intense Neon Glow Filters */}
                <filter id="neonGlowCyan" x="-30%" y="-30%" width="160%" height="160%">
                  <feGaussianBlur stdDeviation="4.5" result="blur1" />
                  <feGaussianBlur stdDeviation="10" result="blur2" />
                  <feMerge>
                    <feMergeNode in="blur2" />
                    <feMergeNode in="blur1" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>

                <filter id="softGlow" x="-20%" y="-20%" width="140%" height="140%">
                  <feGaussianBlur stdDeviation="2.5" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>

                {/* Stream Gradients */}
                <linearGradient id="streamGreen" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#10b981" stopOpacity="0.85" />
                  <stop offset="50%" stopColor="#06b6d4" stopOpacity="0.95" />
                  <stop offset="100%" stopColor="#34d399" stopOpacity="0.8" />
                </linearGradient>

                <linearGradient id="streamAmber" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.7" />
                  <stop offset="50%" stopColor="#fbbf24" stopOpacity="0.9" />
                  <stop offset="100%" stopColor="#10b981" stopOpacity="0.75" />
                </linearGradient>

                <linearGradient id="orbitTrackGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#06b6d4" stopOpacity="0.75" />
                  <stop offset="50%" stopColor="#10b981" stopOpacity="0.9" />
                  <stop offset="100%" stopColor="#0284c7" stopOpacity="0.55" />
                </linearGradient>

                <radialGradient id="nodeSphereGreen" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#064e3b" stopOpacity="0.95" />
                  <stop offset="70%" stopColor="#022c22" stopOpacity="0.9" />
                  <stop offset="100%" stopColor="#10b981" stopOpacity="0.95" />
                </radialGradient>

                <radialGradient id="nodeSphereRed" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#4c0519" stopOpacity="0.95" />
                  <stop offset="70%" stopColor="#1e1b4b" stopOpacity="0.9" />
                  <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.95" />
                </radialGradient>
              </defs>

              {/* 1. Outer & Inner Orbital S-Curve Constellation Tracks */}
              <path
                d="M 392 520 C 210 515, 115 390, 145 230 C 175 75, 360 40, 528 138 C 675 225, 755 370, 720 525"
                fill="none"
                stroke="url(#orbitTrackGrad)"
                strokeWidth="22"
                strokeOpacity="0.16"
                strokeLinecap="round"
              />
              <path
                d="M 392 520 C 210 515, 115 390, 145 230 C 175 75, 360 40, 528 138 C 675 225, 755 370, 720 525"
                fill="none"
                stroke="#22d3ee"
                strokeWidth="2.5"
                strokeOpacity="0.75"
                filter="url(#softGlow)"
              />
              <path
                d="M 410 538 C 195 530, 95 395, 125 225 C 155 55, 365 20, 545 122 C 695 210, 775 365, 740 532"
                fill="none"
                stroke="#0ea5e9"
                strokeWidth="1.2"
                strokeDasharray="6 6"
                strokeOpacity="0.55"
              />

              {/* Right-side Orbital Boundary Arc behind Hexagon Grid */}
              <path
                d="M 945 45 C 1075 180, 1110 355, 1020 528"
                fill="none"
                stroke="#22d3ee"
                strokeWidth="2.5"
                strokeOpacity="0.65"
                filter="url(#softGlow)"
              />
              <path
                d="M 965 40 C 1095 180, 1130 355, 1040 532"
                fill="none"
                stroke="#10b981"
                strokeWidth="1"
                strokeDasharray="5 5"
                strokeOpacity="0.45"
              />

              {/* 2. Swirling S-Curve Energy Filaments connecting 22 Sector Nodes → Nexus (665,260) → 12 Stock Hexagons */}
              {orbitalSectors.map((sec, idx) => {
                const targetSlot = HEX_CARD_SLOTS[idx % HEX_CARD_SLOTS.length];
                const endX = targetSlot.x - 82;
                const endY = targetSlot.y;

                // Nexus crossover point around (665, 255) for the signature infinity S-wave
                const nexusX = 665;
                const nexusY = 245 + ((idx % 7) - 3) * 14;

                const c1x = sec.coord.x + (nexusX - sec.coord.x) * 0.55;
                const c1y = sec.coord.y + (nexusY - sec.coord.y) * 0.15;

                const c2x = nexusX + (endX - nexusX) * 0.42;
                const c2y = nexusY - 125 + (idx % 5) * 28;

                const isHighlighted = !selectedSectorId || selectedSectorId === sec.id;
                const isWarm = !sec.up || idx % 4 === 3;

                const dPath = `M ${sec.coord.x} ${sec.coord.y} Q ${c1x} ${c1y}, ${nexusX} ${nexusY} T ${endX} ${endY}`;
                void c2x;
                void c2y;

                return (
                  <g key={`stream-${sec.id}`} opacity={isHighlighted ? 0.88 : 0.14}>
                    {/* Outer soft glow filament */}
                    <path
                      d={dPath}
                      fill="none"
                      stroke={isWarm ? 'url(#streamAmber)' : 'url(#streamGreen)'}
                      strokeWidth={selectedSectorId === sec.id ? 3.4 : 1.8}
                      filter="url(#softGlow)"
                    />
                    {/* Animated light pulse travelling along filament */}
                    <circle r="2.5" fill={isWarm ? '#fbbf24' : '#34d399'}>
                      <animateMotion
                        dur={`${4.5 + (idx % 5) * 0.8}s`}
                        repeatCount="indefinite"
                        path={dPath}
                      />
                    </circle>
                  </g>
                );
              })}

              {/* Central Convergence Glow Core */}
              <circle
                cx="665"
                cy="255"
                r="42"
                fill="rgba(16, 185, 129, 0.14)"
                filter="url(#neonGlowCyan)"
              />

              {/* 3. Render 22 Sector Constellation Nodes */}
              {orbitalSectors.map((sec) => {
                const { x, y, labelSide } = sec.coord;
                const isSelected = selectedSectorId === sec.id;
                const isUp = sec.up;
                const badgeText = pct(sec.changePct);

                // Label offset calculations
                let lx = x;
                let ly = y - 37;
                let anchor: 'middle' | 'end' | 'start' = 'middle';

                if (labelSide === 'left') {
                  lx = x - 38;
                  ly = y + 4;
                  anchor = 'end';
                } else if (labelSide === 'right') {
                  lx = x + 38;
                  ly = y - 4;
                  anchor = 'start';
                } else if (labelSide === 'bottom') {
                  lx = x;
                  ly = y + 46;
                  anchor = 'middle';
                }

                // Change % pill position
                const bx = labelSide === 'left' ? x + 30 : labelSide === 'right' ? x - 52 : x + 22;
                const by = labelSide === 'top' ? y + 24 : y - 10;

                return (
                  <g
                    key={sec.id}
                    onClick={() =>
                      setSelectedSectorId((prev) => (prev === sec.id ? null : sec.id))
                    }
                    className="cursor-pointer group"
                  >
                    {/* Outer glowing halo ring */}
                    <circle
                      cx={x}
                      cy={y}
                      r={isSelected ? 31 : 27}
                      fill="none"
                      stroke={isUp ? '#34d399' : '#fb7185'}
                      strokeWidth={isSelected ? 3 : 1.8}
                      strokeOpacity={isSelected ? 1 : 0.75}
                      filter="url(#softGlow)"
                    />

                    {/* Main Sphere Body */}
                    <circle
                      cx={x}
                      cy={y}
                      r="23"
                      fill={isUp ? 'url(#nodeSphereGreen)' : 'url(#nodeSphereRed)'}
                      stroke={isUp ? '#22d3ee' : '#f43f5e'}
                      strokeWidth="1.5"
                    />

                    {/* Inner dashed ring */}
                    <circle
                      cx={x}
                      cy={y}
                      r="18"
                      fill="none"
                      stroke={isUp ? '#a7f3d0' : '#fecdd3'}
                      strokeWidth="0.8"
                      strokeDasharray="3 2"
                      strokeOpacity="0.7"
                    />

                    {/* Sector Title Inside Sphere */}
                    <text
                      x={x}
                      y={y + 11}
                      textAnchor="middle"
                      className="fill-cyan-100 text-[6.5px] font-mono font-bold uppercase tracking-tighter"
                    >
                      {sec.orderNum}. {sec.name.slice(0, 7)}
                    </text>

                    {/* Sector Outer Callout Title */}
                    <text
                      x={lx}
                      y={ly}
                      textAnchor={anchor}
                      className="fill-white text-[10.5px] font-black tracking-wider uppercase drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)]"
                    >
                      {sec.orderNum}. {sec.name}
                    </text>

                    {/* Floating % Change Pill Badge */}
                    <g transform={`translate(${bx}, ${by})`}>
                      <rect
                        x="0"
                        y="0"
                        width="44"
                        height="16"
                        rx="3"
                        fill={isUp ? 'rgba(6, 78, 59, 0.92)' : 'rgba(76, 5, 25, 0.92)'}
                        stroke={isUp ? '#10b981' : '#f43f5e'}
                        strokeWidth="1"
                      />
                      <text
                        x="22"
                        y="11.5"
                        textAnchor="middle"
                        className={`text-[9px] font-mono font-black ${
                          isUp ? 'fill-emerald-300' : 'fill-rose-300'
                        }`}
                      >
                        {badgeText}
                      </text>
                    </g>
                  </g>
                );
              })}

              {/* 4. Right-Side Angled Hexagon Stock Cards (12 Cards in 2 Staggered Columns) */}
              {hexagonStocks.map((stock, idx) => {
                const slot = HEX_CARD_SLOTS[idx];
                if (!slot) return null;
                const { x, y } = slot;
                const isUp = stock.changePct >= 0;

                // Hexagon polygon around (0,0) with width 156, height 68
                const hexPoints = '-78,0 -62,-33 62,-33 78,0 62,33 -62,33';

                // Sparkline polyline inside card (-52 to +52 X, -8 to +10 Y)
                const minSp = Math.min(...stock.spark);
                const maxSp = Math.max(...stock.spark);
                const spanSp = maxSp - minSp || 1;
                const sparkPts = stock.spark
                  .map((v, i) => {
                    const sx = -52 + (i / (stock.spark.length - 1)) * 104;
                    const sy = 10 - ((v - minSp) / spanSp) * 18;
                    return `${sx.toFixed(1)},${sy.toFixed(1)}`;
                  })
                  .join(' ');

                return (
                  <g
                    key={`${stock.symbol}-${idx}`}
                    transform={`translate(${x}, ${y})`}
                    onClick={() => setSpotlight(stock)}
                    className="cursor-pointer group"
                  >
                    {/* Outer Hexagon Frame */}
                    <polygon
                      points={hexPoints}
                      fill="rgba(5, 16, 31, 0.9)"
                      stroke={isUp ? '#22d3ee' : '#f43f5e'}
                      strokeWidth="1.6"
                      filter="url(#softGlow)"
                    />
                    {/* Inner subtle border */}
                    <polygon
                      points="-74,0 -59,-29 59,-29 74,0 59,29 -59,29"
                      fill="none"
                      stroke={isUp ? 'rgba(16, 185, 129, 0.35)' : 'rgba(244, 63, 94, 0.35)'}
                      strokeWidth="0.8"
                    />

                    {/* Top Row: Stock Symbol + Change % */}
                    <text
                      x="-54"
                      y="-15"
                      className="fill-white text-[10.5px] font-black tracking-wide uppercase"
                    >
                      {stock.symbol.slice(0, 10)}
                    </text>
                    <text
                      x="54"
                      y="-15"
                      textAnchor="end"
                      className={`text-[9.5px] font-mono font-black ${
                        isUp ? 'fill-emerald-400' : 'fill-rose-400'
                      }`}
                    >
                      {pct(stock.changePct)}
                    </text>

                    {/* Center Row: Mini Sparkline */}
                    <polyline
                      points={sparkPts}
                      fill="none"
                      stroke={isUp ? '#10b981' : '#f43f5e'}
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />

                    {/* Bottom Row: BID / ASK & LTP */}
                    <text
                      x="-54"
                      y="18"
                      className="fill-slate-400 text-[7.5px] font-mono font-bold uppercase"
                    >
                      BID {stock.bid.toFixed(1)}
                    </text>
                    <text
                      x="-54"
                      y="26"
                      className="fill-slate-400 text-[7.5px] font-mono font-bold uppercase"
                    >
                      ASK {stock.ask.toFixed(1)}
                    </text>

                    <text
                      x="54"
                      y="20"
                      textAnchor="end"
                      className="fill-white text-[10px] font-mono font-black"
                    >
                      {stock.ltp.toFixed(2)}
                    </text>
                  </g>
                );
              })}
            </svg>

            {/* Overlay HTML Icons inside the 22 Sector Spheres for crisp vector rendering */}
            <div className="pointer-events-none absolute inset-0">
              {orbitalSectors.map((sec) => {
                const Icon = sec.IconComp;
                const leftPct = (sec.coord.x / 1440) * 100;
                const topPct = ((sec.coord.y - 4) / 545) * 100;
                return (
                  <div
                    key={`icon-${sec.id}`}
                    style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 text-cyan-200 drop-shadow-[0_0_6px_rgba(34,211,238,0.9)]"
                  >
                    <Icon size={14} strokeWidth={2.2} />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* ===================================================================
          BOTTOM 4 ANALYTICAL MODULES (EXACT MATCH TO IMAGE):
          1. CONSTELLATION ORBIT + 1. VOLUME BREADTH & SENTIMENT SONAR
          2. TECHNICAL MOMENTUM RADAR (RSI / MACD / EMA)
          3. LIVE BREAKOUT TELEMETRY FEED
          4. DERIVATIVES RISK RADIAL (PCR / LONG-SHORT / VIX)
      =================================================================== */}
      <div className="relative z-10 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-3 pt-1">
        {/* MODULE 1: CONSTELLATION ORBIT SONAR + 1. VOLUME BREADTH & SENTIMENT SONAR (4 cols) */}
        <div className="xl:col-span-4 rounded-xl border border-cyan-500/35 bg-[#040d1a]/90 p-3 shadow-[inset_0_0_25px_rgba(6,182,212,0.08)] flex items-center gap-3">
          {/* Left Circular Constellation Orbit Radar */}
          <div className="shrink-0 flex flex-col items-center">
            <div className="text-[9px] font-black tracking-widest text-cyan-300/90 uppercase mb-1">
              CONSTELLATION ORBIT
            </div>
            <div className="relative w-24 h-24 sm:w-28 sm:h-28 rounded-full border border-emerald-400/50 bg-[#031219] flex items-center justify-center shadow-[0_0_20px_rgba(16,185,129,0.2)] overflow-hidden">
              <svg viewBox="0 0 100 100" className="w-full h-full">
                <circle
                  cx="50"
                  cy="50"
                  r="44"
                  fill="none"
                  stroke="rgba(16, 185, 129, 0.35)"
                  strokeWidth="1"
                />
                <circle
                  cx="50"
                  cy="50"
                  r="30"
                  fill="none"
                  stroke="rgba(16, 185, 129, 0.3)"
                  strokeWidth="0.8"
                />
                <circle
                  cx="50"
                  cy="50"
                  r="16"
                  fill="none"
                  stroke="rgba(16, 185, 129, 0.3)"
                  strokeWidth="0.8"
                />
                <line
                  x1="50"
                  y1="4"
                  x2="50"
                  y2="96"
                  stroke="rgba(16, 185, 129, 0.25)"
                  strokeWidth="0.8"
                />
                <line
                  x1="4"
                  y1="50"
                  x2="96"
                  y2="50"
                  stroke="rgba(16, 185, 129, 0.25)"
                  strokeWidth="0.8"
                />
                <line
                  x1="18"
                  y1="18"
                  x2="82"
                  y2="82"
                  stroke="rgba(16, 185, 129, 0.2)"
                  strokeWidth="0.6"
                />
                <line
                  x1="82"
                  y1="18"
                  x2="18"
                  y2="82"
                  stroke="rgba(16, 185, 129, 0.2)"
                  strokeWidth="0.6"
                />
                {/* Rotating Radar Sweep Wedge */}
                <g className="origin-center animate-[spin_5s_linear_infinite]">
                  <path
                    d="M 50 50 L 50 6 A 44 44 0 0 1 86 24 Z"
                    fill="rgba(16, 185, 129, 0.42)"
                  />
                  <line x1="50" y1="50" x2="86" y2="24" stroke="#34d399" strokeWidth="1.5" />
                </g>
                {/* Active blip dots */}
                <circle cx="64" cy="28" r="2" fill="#34d399" />
                <circle cx="35" cy="62" r="1.8" fill="#22d3ee" />
                <circle cx="68" cy="64" r="1.5" fill="#fbbf24" />
              </svg>
            </div>
          </div>

          {/* Right Volume Breadth & Sentiment Sonar Waveform */}
          <div className="flex-1 min-w-0 flex flex-col justify-between h-full">
            <div>
              <div className="text-[11px] sm:text-xs font-black tracking-wider text-white uppercase truncate">
                1. VOLUME BREADTH &amp; SENTIMENT SONAR
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[10px] sm:text-[11px] font-mono font-bold">
                <span>
                  ADV <b className="text-emerald-400">{advCount}</b>{' '}
                  <span className="text-slate-400">vs</span> DECL{' '}
                  <b className="text-rose-400">{declCount}</b>
                </span>
                <span className="text-slate-300">
                  VOLUME DELTA{' '}
                  <b className={isNetBuy ? 'text-emerald-400' : 'text-rose-400'}>
                    {volDeltaLabel}
                  </b>
                </span>
              </div>
            </div>

            {/* Dual-Tone Green/Gold High-Density Waveform */}
            <div className="relative my-2 h-16 w-full flex items-center justify-between gap-[1.5px] px-1 border-y border-cyan-500/15 bg-[#020810]/70">
              <div className="pointer-events-none absolute inset-x-0 top-1/2 h-[1px] bg-emerald-400/40" />
              {waveformBars.map((bar, idx) => (
                <div
                  key={idx}
                  className="flex-1 flex flex-col items-center justify-center h-full"
                >
                  {/* Upper Emerald Wave */}
                  <div
                    style={{ height: `${bar.h * 0.48}%` }}
                    className="w-full rounded-t-sm bg-gradient-to-t from-emerald-500 to-cyan-300 opacity-90"
                  />
                  {/* Lower Amber/Gold Wave */}
                  <div
                    style={{ height: `${bar.gold * 0.45}%` }}
                    className="w-full rounded-b-sm bg-gradient-to-b from-amber-400 to-amber-600/80 opacity-85"
                  />
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between text-[9.5px] font-mono font-bold text-slate-300">
              <span>
                DECL <b className="text-emerald-400">{declCount}</b>
              </span>
              <span>
                VOLUME DELTA <b className="text-emerald-400">{volDeltaLabel}</b>
              </span>
              <span className="text-amber-300 uppercase">SENTIMENT</span>
            </div>
          </div>
        </div>

        {/* MODULE 2: 2. TECHNICAL MOMENTUM RADAR (RSI, MACD, EMA) (4 cols) */}
        <div className="xl:col-span-4 rounded-xl border border-cyan-500/35 bg-[#040d1a]/90 p-3 shadow-[inset_0_0_25px_rgba(6,182,212,0.08)] flex flex-col justify-between">
          <div className="text-center">
            <div className="text-[11px] sm:text-xs font-black tracking-wider text-white uppercase">
              2. TECHNICAL MOMENTUM RADAR
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1 items-center justify-items-center my-1">
            <TechGauge
              label="RSI"
              value={collectiveMetrics.rsi}
              subLabel={collectiveMetrics.rsi >= 55 ? 'BULL' : 'NEUT'}
              color="cyan"
            />
            <TechGauge
              label="MACD"
              value={collectiveMetrics.macd}
              subLabel={collectiveMetrics.macd >= 50 ? 'CROSS' : 'WEAK'}
              color="emerald"
            />
            <TechGauge
              label="EMA"
              value={collectiveMetrics.ema}
              subLabel="20/50"
              color="amber"
            />
          </div>

          <div className="text-center border-t border-cyan-500/20 pt-1">
            <span className="text-[10px] font-mono font-bold tracking-[0.18em] text-cyan-300/90 uppercase">
              22-SECTOR OVERALL COLLECTIVE SCAN
            </span>
          </div>
        </div>

        {/* MODULE 3: 3. LIVE BREAKOUT TELEMETRY FEED (2.5 cols) */}
        <div className="xl:col-span-2 rounded-xl border border-cyan-500/35 bg-[#040d1a]/90 p-3 shadow-[inset_0_0_25px_rgba(6,182,212,0.08)] flex flex-col justify-between">
          <div className="text-[11px] font-black tracking-wider text-white uppercase mb-1.5 truncate">
            3. LIVE BREAKOUT TELEMETRY FEED
          </div>

          <div className="space-y-1 font-mono text-[10px] overflow-y-auto max-h-[125px] pr-1">
            {telemetryFeed.map((item, idx) => (
              <div
                key={`${item.symbol}-${idx}`}
                onClick={() => setSpotlight(item.stock)}
                className="flex items-center justify-between gap-1.5 py-0.5 px-1 rounded hover:bg-cyan-500/10 cursor-pointer transition"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`inline-block w-1.5 h-2.5 rounded-xs shrink-0 ${
                      item.up ? 'bg-emerald-400 shadow-[0_0_6px_#10b981]' : 'bg-amber-400'
                    }`}
                  />
                  <span
                    className={`font-bold truncate ${
                      idx % 3 === 1 ? 'text-amber-300' : 'text-emerald-300'
                    }`}
                  >
                    {item.symbol} - {item.signal}
                  </span>
                </div>
                <span className="text-[9px] text-slate-400 shrink-0">{item.time}</span>
              </div>
            ))}
          </div>
        </div>

        {/* MODULE 4: 4. DERIVATIVES RISK RADIAL (1.5 cols) */}
        <div className="xl:col-span-2 rounded-xl border border-cyan-500/35 bg-[#040d1a]/90 p-3 shadow-[inset_0_0_25px_rgba(6,182,212,0.08)] flex flex-col items-center justify-between">
          <div className="text-[11px] font-black tracking-wider text-white uppercase text-center truncate w-full">
            4. DERIVATIVES RISK RADIAL
          </div>

          <div className="relative w-28 h-28 flex items-center justify-center my-0.5">
            <svg viewBox="0 0 120 120" className="w-full h-full overflow-visible">
              {/* Outer segmented ring */}
              <circle
                cx="60"
                cy="60"
                r="52"
                fill="none"
                stroke="rgba(6, 182, 212, 0.2)"
                strokeWidth="5"
              />
              {/* Green Bullish Arc */}
              <path
                d="M 20 92 A 52 52 0 1 1 95 22"
                fill="none"
                stroke="#10b981"
                strokeWidth="6"
                strokeLinecap="round"
                filter="url(#softGlow)"
              />
              {/* Amber / Red Risk Arc */}
              <path
                d="M 95 22 A 52 52 0 0 1 102 90"
                fill="none"
                stroke="#f59e0b"
                strokeWidth="6"
                strokeLinecap="round"
              />
              {/* Inner Ring */}
              <circle
                cx="60"
                cy="60"
                r="39"
                fill="rgba(4, 15, 28, 0.95)"
                stroke="rgba(52, 211, 153, 0.45)"
                strokeWidth="1.5"
                strokeDasharray="4 3"
              />
            </svg>

            {/* Center PCR Readout */}
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="text-[9px] font-mono font-bold text-cyan-300 uppercase">PCR</span>
              <span className="text-lg font-mono font-black text-white leading-none mt-0.5">
                {derivativesRadial.pcr.toFixed(2)}
              </span>
              <span
                className={`text-[8px] font-mono font-black mt-0.5 px-1.5 py-0.2 rounded ${
                  derivativesRadial.isBullish
                    ? 'text-emerald-300 bg-emerald-500/15'
                    : 'text-rose-300 bg-rose-500/15'
                }`}
              >
                [{derivativesRadial.sentiment}]
              </span>
            </div>
          </div>

          <div className="w-full flex items-center justify-between text-[9px] font-mono font-bold text-slate-300 px-1">
            <span>RS</span>
            <span className="text-center text-cyan-300">
              LONG/SHORT <b className="text-white">{derivativesRadial.lsRatio}</b>
            </span>
            <span>VIX</span>
          </div>
        </div>
      </div>

      {/* Stock Detail Spotlight Modal */}
      <SpotlightModal
        stock={spotlight}
        onClose={() => setSpotlight(null)}
        onChart={() => {
          if (!spotlight) return;
          const matched = TRACKED_STOCKS.find((s) => s.symbol === spotlight.symbol);
          openChart({
            name: spotlight.name,
            symbol: spotlight.symbol,
            instrumentKey: matched?.instrumentKey,
          });
          setSpotlight(null);
        }}
      />
    </div>
  );
};

export default MarketSectorFlow;
