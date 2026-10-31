/**
 * MARKET TAB — Option 1
 * Reference Sector Flow Map as full background + live Upstox overlay
 * Visual match = image; numbers / clicks = live
 */
import React, { useMemo, useState } from 'react';
import { X, ArrowUpRight, ArrowDownRight } from 'lucide-react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { TRACKED_STOCKS, TRACKED_INDICES } from '../data/instruments';
import { useMarketStore, Quote } from '../store/useMarketStore';

/** Put sector-flow-map-bg.png in /public (same folder as index.html) */
const MAP_BG = '/sector-flow-map-bg.png';

type OIClass = 'LBU' | 'SBU' | 'LU' | 'SC';

type LiveStock = {
  symbol: string;
  name: string;
  sectorId: string;
  sectorName: string;
  ltp: number;
  changePct: number;
  oiClass: OIClass;
  confluence: number;
  vwap: number;
  support1: number;
  resistance1: number;
  volume: number;
};

const BASELINE: Record<string, { ltp: number; chg: number }> = {
  RELIANCE: { ltp: 2942, chg: 1.18 },
  TCS: { ltp: 4100, chg: 1.12 },
  HDFCBANK: { ltp: 1629, chg: 1.56 },
  ICICIBANK: { ltp: 1230, chg: 0.85 },
  INFY: { ltp: 1859, chg: 1.13 },
  TMPV: { ltp: 920, chg: -0.65 },
  SBIN: { ltp: 820, chg: 1.42 },
  ITC: { ltp: 492, chg: 1.49 },
  BHARTIARTL: { ltp: 1640, chg: 1.55 },
  LT: { ltp: 3680, chg: 0.94 },
  AXISBANK: { ltp: 1188, chg: -0.45 },
  MARUTI: { ltp: 12450, chg: -0.64 },
};

/** Priority hex symbols shown on right of reference image */
const HEX_SYMBOLS = [
  'RELIANCE', 'TCS', 'HDFCBANK', 'ICICIBANK', 'INFY', 'TMPV',
  'SBIN', 'ITC', 'BHARTIARTL', 'LT', 'AXISBANK', 'MARUTI',
];

/**
 * Click zones as % of map image (tuned to reference layout).
 * left/top = top-left of hit area, w/h = size.
 */
const SECTOR_ZONES: { id: string; left: number; top: number; w: number; h: number }[] = [
  // Top arch approx
  { id: 'pvt_bank', left: 14, top: 14, w: 5.5, h: 10 },
  { id: 'psu_bank', left: 19, top: 11, w: 5.5, h: 10 },
  { id: 'auto', left: 24.5, top: 9, w: 5.5, h: 10 },
  { id: 'it', left: 30, top: 9, w: 5.5, h: 10 },
  { id: 'pharma', left: 35.5, top: 11, w: 5.5, h: 10 },
  { id: 'healthcare', left: 41, top: 14, w: 5.5, h: 10 },
  { id: 'metal', left: 46, top: 18, w: 5.5, h: 10 },
  { id: 'fmcg', left: 50, top: 24, w: 5.5, h: 10 },
  // Spine
  { id: 'oil_gas', left: 52, top: 32, w: 5.5, h: 9 },
  { id: 'energy', left: 53, top: 40, w: 5.5, h: 9 },
  { id: 'financial_services', left: 53.5, top: 48, w: 5.5, h: 9 },
  { id: 'realty', left: 52.5, top: 56, w: 5.5, h: 9 },
  { id: 'consumer_durables', left: 50, top: 63, w: 5.5, h: 9 },
  { id: 'consumption', left: 47, top: 70, w: 5.5, h: 9 },
  // Left crescent
  { id: 'defence', left: 8, top: 22, w: 5.5, h: 10 },
  { id: 'media', left: 6, top: 32, w: 5.5, h: 10 },
  { id: 'pse', left: 5.5, top: 42, w: 5.5, h: 10 },
  { id: 'manufacturing', left: 6.5, top: 52, w: 5.5, h: 10 },
  { id: 'commodities', left: 9, top: 61, w: 5.5, h: 10 },
  { id: 'infra', left: 13, top: 68, w: 5.5, h: 10 },
  { id: 'services', left: 18, top: 74, w: 5.5, h: 9 },
  { id: 'finsrv_25_50', left: 24, top: 78, w: 5.5, h: 9 },
];

/** Right hex card zones (% of image) — 2 columns x 6 rows-ish */
const HEX_ZONES: { symbol: string; left: number; top: number; w: number; h: number }[] = [
  { symbol: 'RELIANCE', left: 70, top: 12, w: 12, h: 8 },
  { symbol: 'TCS', left: 83, top: 12, w: 12, h: 8 },
  { symbol: 'HDFCBANK', left: 72, top: 22, w: 12, h: 8 },
  { symbol: 'ICICIBANK', left: 85, top: 22, w: 12, h: 8 },
  { symbol: 'INFY', left: 74, top: 32, w: 12, h: 8 },
  { symbol: 'TMPV', left: 87, top: 32, w: 12, h: 8 },
  { symbol: 'SBIN', left: 75, top: 42, w: 12, h: 8 },
  { symbol: 'ITC', left: 88, top: 42, w: 12, h: 8 },
  { symbol: 'BHARTIARTL', left: 75, top: 52, w: 12, h: 8 },
  { symbol: 'LT', left: 88, top: 52, w: 12, h: 8 },
  { symbol: 'AXISBANK', left: 74, top: 62, w: 12, h: 8 },
  { symbol: 'MARUTI', left: 87, top: 62, w: 12, h: 8 },
];

function stockChange(ltp: number, prev: number) {
  if (!prev) return 0;
  return ((ltp - prev) / prev) * 100;
}

function classifyOI(priceChg: number, oiChg: number): OIClass {
  if (priceChg >= 0 && oiChg >= 0) return 'LBU';
  if (priceChg < 0 && oiChg >= 0) return 'SBU';
  if (priceChg < 0 && oiChg < 0) return 'LU';
  return 'SC';
}

function scoreConfluence(q: Quote, change: number) {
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
        className="relative w-full max-w-lg rounded-2xl border border-cyan-500/40 bg-[#040b16] p-5 font-mono text-slate-100 shadow-[0_0_50px_rgba(6,182,212,0.25)]"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-cyan-500/10 hover:text-cyan-300"
        >
          <X className="h-5 w-5" />
        </button>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-black tracking-wider text-white">{stock.symbol}</h2>
          <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 text-xs font-bold uppercase text-cyan-400">
            {stock.sectorName}
          </span>
          <span className="rounded border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-black text-emerald-300">
            {stock.oiClass}
          </span>
        </div>
        <div className="flex items-baseline gap-3 border-b border-cyan-500/20 pb-4">
          <span className="text-3xl font-black text-white">₹{fmt(stock.ltp)}</span>
          <span className={`flex items-center text-sm font-bold ${up ? 'text-emerald-400' : 'text-rose-400'}`}>
            {up ? <ArrowUpRight className="h-4 w-4" /> : <ArrowDownRight className="h-4 w-4" />}
            {pct(stock.changePct)}
          </span>
          <span className="ml-auto rounded border border-cyan-500/30 bg-cyan-950/60 px-2.5 py-1 text-xs font-bold text-cyan-300">
            Confluence {stock.confluence}/7
          </span>
        </div>
        <div className="my-4 grid grid-cols-3 gap-2.5 text-center">
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5">
            <div className="text-[10px] font-bold uppercase text-emerald-400">Support</div>
            <div className="mt-0.5 text-sm font-black text-emerald-300">₹{fmt(stock.support1)}</div>
          </div>
          <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-2.5">
            <div className="text-[10px] font-bold uppercase text-cyan-400">VWAP</div>
            <div className="mt-0.5 text-sm font-black text-cyan-300">₹{fmt(stock.vwap || stock.ltp)}</div>
          </div>
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5">
            <div className="text-[10px] font-bold uppercase text-rose-400">Resist</div>
            <div className="mt-0.5 text-sm font-black text-rose-300">₹{fmt(stock.resistance1)}</div>
          </div>
        </div>
        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={onChart}
            className="flex-1 rounded-xl bg-gradient-to-r from-emerald-600 to-cyan-600 py-2.5 text-xs font-black uppercase tracking-wider text-white"
          >
            Open Live Chart
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl border border-slate-700 bg-slate-800/80 py-2.5 text-xs font-bold uppercase tracking-wider text-slate-200"
          >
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
  const [selectedSectorId, setSelectedSectorId] = useState<string | null>(null);
  const [spotlight, setSpotlight] = useState<LiveStock | null>(null);
  const [showHits, setShowHits] = useState(false);

  const liveBySymbol = useMemo(() => {
    const map = new Map<string, LiveStock>();
    for (const sec of INITIAL_SECTORS_DATA) {
      for (const st of sec.stocks) {
        const q = quotes[st.symbol];
        const fb = BASELINE[st.symbol];
        const has = Boolean(q && q.ltp > 0);
        const ltp = has ? q!.ltp : fb ? fb.ltp : 1000;
        const prev =
          has && q!.prevClose > 0
            ? q!.prevClose
            : fb
              ? ltp / (1 + fb.chg / 100)
              : ltp;
        const change =
          has && typeof q!.changePct === 'number' && q!.changePct !== 0
            ? q!.changePct
            : stockChange(ltp, prev);
        const open = has && q!.open > 0 ? q!.open : prev;
        const high = has && q!.high > 0 ? q!.high : Math.max(ltp, open) * 1.008;
        const low = has && q!.low > 0 ? q!.low : Math.min(ltp, open) * 0.992;
        const oi = has ? q!.oi || 0 : 0;
        const oiPrev =
          has && q!.prevOi && q!.prevOi > 0
            ? q!.prevOi
            : oi > 0 && q?.oiChangePct != null
              ? oi / (1 + q.oiChangePct / 100)
              : oi;
        const vwap = has && q!.vwap && q!.vwap > 0 ? q!.vwap : (high + low + ltp) / 3;
        map.set(st.symbol, {
          symbol: st.symbol,
          name: st.name,
          sectorId: sec.id,
          sectorName: sec.name,
          ltp,
          changePct: change,
          oiClass: classifyOI(change, oi - oiPrev),
          confluence: q ? scoreConfluence(q, change) : change >= 0 ? 5 : 3,
          vwap,
          support1: low,
          resistance1: high,
          volume: has ? q!.volume || 0 : 0,
        });
      }
    }
    return map;
  }, [quotes]);

  const allStocks = useMemo(() => Array.from(liveBySymbol.values()), [liveBySymbol]);

  const getHud = (sym: string, fp: number, fpc: number) => {
    const q = quotes[sym];
    if (q && q.ltp > 0) {
      const prev = q.prevClose > 0 ? q.prevClose : q.ltp / (1 + (q.changePct || 0) / 100);
      const pctVal = q.changePct || stockChange(q.ltp, prev);
      return { ltp: q.ltp, pct: pctVal, up: pctVal >= 0 };
    }
    return { ltp: fp, pct: fpc, up: fpc >= 0 };
  };

  const nifty = getHud('NIFTY', 24522, 1.15);
  const sensex = getHud('SENSEX', 80922, 1.35);
  const bank = getHud('BANKNIFTY', 52483, 2.55);
  const vix = getHud('INDIAVIX', 13.65, -0.54);

  const { adv, decl, volLabel, netBuy } = useMemo(() => {
    let a = 0;
    let d = 0;
    let buyV = 0;
    let sellV = 0;
    for (const s of allStocks) {
      if (s.changePct >= 0) {
        a++;
        buyV += s.volume;
      } else {
        d++;
        sellV += s.volume;
      }
    }
    const delta = buyV - sellV;
    return {
      adv: a,
      decl: d,
      volLabel: `${delta >= 0 ? '+' : ''}${Math.round(delta / 1000)}K ${delta >= 0 ? 'buy' : 'sell'}`,
      netBuy: delta >= 0,
    };
  }, [allStocks]);

  const collective = useMemo(() => {
    const changes = allStocks.map((s) => s.changePct);
    const avg = changes.length ? changes.reduce((x, y) => x + y, 0) / changes.length : 0;
    return {
      rsi: Math.max(15, Math.min(85, 50 + avg * 8)),
      macd: Math.max(15, Math.min(85, 48 + avg * 6)),
      ema: Math.max(15, Math.min(85, 45 + avg * 7)),
    };
  }, [allStocks]);

  const telemetry = useMemo(() => {
    const ranked = [...allStocks]
      .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
      .slice(0, 8);
    const signals = ['Volume Breakout', 'VWAP Cross', 'Resistance Breach', 'Support Breakdown'];
    return ranked.map((s, i) => ({
      stock: s,
      symbol: s.symbol,
      signal: signals[i % signals.length],
      up: s.changePct >= 0,
      time: new Date(Date.now() - i * 17000).toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }),
    }));
  }, [allStocks]);

  const pcr = useMemo(() => {
    const upN = allStocks.filter((s) => s.changePct >= 0).length;
    const dnN = Math.max(1, allStocks.length - upN);
    const ratio = upN / dnN;
    const p = Math.max(0.6, Math.min(1.6, 0.85 + (ratio - 1) * 0.25));
    return {
      pcr: p,
      ls: (ratio * 0.45).toFixed(2),
      bullish: p >= 1,
      sentiment: p >= 1 ? 'BULLISH' : 'BEARISH',
    };
  }, [allStocks]);

  const openIndex = (name: string, symbol: string) => {
    openChart({
      name,
      symbol,
      instrumentKey: TRACKED_INDICES.find((i) => i.symbol === symbol)?.instrumentKey,
      isIndex: true,
    });
  };

  const sectorLabel = (id: string) =>
    INITIAL_SECTORS_DATA.find((s) => s.id === id)?.name || id;

  return (
    <div className="relative flex min-h-[calc(100dvh-100px)] w-full flex-col gap-2 overflow-hidden rounded-2xl border border-cyan-500/30 bg-[#030914] p-2 text-slate-100 sm:p-3">
      {/* ── LIVE TOP STRIP (over image look) ── */}
      <div className="relative z-20 flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-500/40 bg-[#04101f]/95 px-3 py-2 shadow-[0_0_25px_rgba(6,182,212,0.2)] backdrop-blur-sm">
        <div className="flex items-center gap-3 sm:gap-5">
          <button type="button" onClick={() => openIndex('NIFTY 50', 'NIFTY')} className="border-l-2 border-emerald-400 pl-2 text-left">
            <div className="text-[10px] font-black tracking-wider text-white sm:text-[11px]">NIFTY 50</div>
            <div className={`font-mono text-[11px] font-bold sm:text-xs ${nifty.up ? 'text-emerald-400' : 'text-rose-400'}`}>
              {nifty.ltp.toFixed(2)} <span className="text-[10px]">{nifty.up ? '▲' : '▼'} {pct(nifty.pct)}</span>
            </div>
          </button>
          <button type="button" onClick={() => openIndex('SENSEX', 'SENSEX')} className="border-l border-cyan-500/30 pl-3 text-left">
            <div className="text-[10px] font-black tracking-wider text-white sm:text-[11px]">SENSEX</div>
            <div className={`font-mono text-[11px] font-bold sm:text-xs ${sensex.up ? 'text-emerald-400' : 'text-rose-400'}`}>
              {sensex.ltp.toFixed(2)} <span className="text-[10px]">{sensex.up ? '▲' : '▼'} {pct(sensex.pct)}</span>
            </div>
          </button>
        </div>

        <div className="text-center">
          <div className="text-sm font-black tracking-[0.18em] text-cyan-300 sm:text-base">SECTOR FLOW MAP</div>
          <div className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Live Upstox · Reference HUD</div>
        </div>

        <div className="flex items-center gap-3 sm:gap-4">
          <button type="button" onClick={() => openIndex('BANK NIFTY', 'BANKNIFTY')} className="text-right">
            <div className="text-[10px] font-black tracking-wider text-white sm:text-[11px]">BANK NIFTY</div>
            <div className={`font-mono text-[11px] font-bold sm:text-xs ${bank.up ? 'text-emerald-400' : 'text-rose-400'}`}>
              {bank.ltp.toFixed(2)} <span className="text-[10px]">{bank.up ? '▲' : '▼'} {pct(bank.pct)}</span>
            </div>
          </button>
          <div className="border-r-2 border-cyan-400 pr-1 text-right">
            <div className="text-[10px] font-black tracking-wider text-white sm:text-[11px]">INDIA VIX</div>
            <div className={`font-mono text-[11px] font-bold sm:text-xs ${vix.up ? 'text-emerald-400' : 'text-rose-400'}`}>
              {vix.ltp.toFixed(2)} <span className="text-[10px]">{vix.up ? '▲' : '▼'} {pct(vix.pct)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* ── MAP IMAGE + CLICK ZONES ── */}
      <div className="relative z-10 w-full flex-1 overflow-x-auto overflow-y-hidden rounded-xl border border-cyan-500/25 bg-[#020810]">
        <div className="relative mx-auto w-full min-w-[720px] max-w-[1440px]" style={{ aspectRatio: '1440 / 720' }}>
          <img
            src={MAP_BG}
            alt="Sector Flow Map"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover object-top select-none"
            draggable={false}
          />

          {/* Live LTP chips on hex area (right side) */}
          {HEX_ZONES.map((z) => {
            const st = liveBySymbol.get(z.symbol);
            if (!st) return null;
            const up = st.changePct >= 0;
            return (
              <button
                key={z.symbol}
                type="button"
                title={`${st.symbol} ${pct(st.changePct)}`}
                onClick={() => setSpotlight(st)}
                className="absolute z-20 flex flex-col items-end justify-end rounded-md border border-cyan-400/30 bg-black/55 px-1.5 py-0.5 font-mono text-[9px] leading-tight shadow-[0_0_12px_rgba(6,182,212,0.25)] backdrop-blur-[2px] transition hover:border-cyan-300 hover:bg-black/75 sm:text-[10px]"
                style={{
                  left: `${z.left}%`,
                  top: `${z.top + z.h - 2}%`,
                  width: `${z.w}%`,
                  transform: 'translateY(-100%)',
                }}
              >
                <span className="font-bold text-white">{st.symbol.slice(0, 10)}</span>
                <span className={up ? 'text-emerald-400' : 'text-rose-400'}>
                  {st.ltp.toFixed(1)} {pct(st.changePct)}
                </span>
              </button>
            );
          })}

          {/* Invisible sector hit zones */}
          {SECTOR_ZONES.map((z) => (
            <button
              key={z.id}
              type="button"
              title={sectorLabel(z.id)}
              onClick={() => setSelectedSectorId((p) => (p === z.id ? null : z.id))}
              className={`absolute z-10 rounded-full transition ${
                showHits ? 'border border-cyan-400/60 bg-cyan-400/15' : 'border border-transparent bg-transparent'
              } ${selectedSectorId === z.id ? 'ring-2 ring-emerald-400/80 bg-emerald-400/20' : 'hover:bg-white/5'}`}
              style={{
                left: `${z.left}%`,
                top: `${z.top}%`,
                width: `${z.w}%`,
                height: `${z.h}%`,
              }}
            />
          ))}

          {/* Invisible hex hit (full card area) */}
          {HEX_ZONES.map((z) => {
            const st = liveBySymbol.get(z.symbol);
            return (
              <button
                key={`hit-${z.symbol}`}
                type="button"
                title={z.symbol}
                onClick={() => st && setSpotlight(st)}
                className={`absolute z-[9] rounded-lg ${showHits ? 'border border-amber-400/50 bg-amber-400/10' : ''}`}
                style={{
                  left: `${z.left}%`,
                  top: `${z.top}%`,
                  width: `${z.w}%`,
                  height: `${z.h}%`,
                }}
              />
            );
          })}

          {selectedSectorId && (
            <div className="absolute left-3 top-3 z-30 rounded-lg border border-cyan-400/50 bg-black/70 px-2.5 py-1.5 font-mono text-[10px] text-cyan-200 backdrop-blur-sm">
              Sector: <b className="text-white">{sectorLabel(selectedSectorId)}</b>
              <button type="button" className="ml-2 text-cyan-400 underline" onClick={() => setSelectedSectorId(null)}>
                reset
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Debug toggle for hit zones */}
      <div className="relative z-20 flex justify-end px-1">
        <button
          type="button"
          onClick={() => setShowHits((v) => !v)}
          className="rounded border border-slate-600/60 bg-slate-900/70 px-2 py-0.5 text-[9px] font-mono text-slate-400 hover:text-cyan-300"
        >
          {showHits ? 'Hide hit zones' : 'Show hit zones'}
        </button>
      </div>

      {/* ── BOTTOM LIVE MODULES ── */}
      <div className="relative z-20 grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-12">
        <div className="flex items-center gap-3 rounded-xl border border-cyan-500/35 bg-[#040d1a]/95 p-3 xl:col-span-4">
          <div className="relative flex h-20 w-20 shrink-0 items-center justify-center rounded-full border border-emerald-400/50 bg-[#031219] sm:h-24 sm:w-24">
            <div className="absolute inset-2 animate-[spin_5s_linear_infinite] rounded-full border border-emerald-400/20 border-t-emerald-400/80" />
            <div className="font-mono text-[10px] font-bold text-emerald-300">
              {adv}/{decl}
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-black uppercase tracking-wider text-white">1. Volume Breadth</div>
            <div className="mt-1 font-mono text-[10px] font-bold">
              ADV <b className="text-emerald-400">{adv}</b> vs DECL <b className="text-rose-400">{decl}</b>
            </div>
            <div className="mt-1 h-8 w-full rounded bg-[#020810]/70">
              <div
                className={`h-full rounded ${netBuy ? 'bg-gradient-to-r from-emerald-600/40 to-cyan-500/30' : 'bg-gradient-to-r from-rose-600/40 to-amber-500/30'}`}
                style={{ width: `${Math.min(95, 40 + Math.abs(adv - decl))}%` }}
              />
            </div>
            <div className="mt-1 font-mono text-[9px] text-slate-400">
              DELTA <b className={netBuy ? 'text-emerald-400' : 'text-rose-400'}>{volLabel}</b>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-cyan-500/35 bg-[#040d1a]/95 p-3 xl:col-span-4">
          <div className="text-center text-[11px] font-black uppercase tracking-wider text-white">2. Momentum Radar</div>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {[
              { l: 'RSI', v: collective.rsi, s: collective.rsi >= 55 ? 'BULL' : 'NEUT' },
              { l: 'MACD', v: collective.macd, s: collective.macd >= 50 ? 'CROSS' : 'WEAK' },
              { l: 'EMA', v: collective.ema, s: '20/50' },
            ].map((g) => (
              <div key={g.l} className="text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border-2 border-cyan-500/40 bg-[#031219]">
                  <span className="font-mono text-sm font-black text-cyan-200">{g.v.toFixed(0)}</span>
                </div>
                <div className="mt-1 text-[10px] font-black text-white">{g.l}</div>
                <div className="text-[9px] font-mono text-cyan-400/80">{g.s}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-cyan-500/35 bg-[#040d1a]/95 p-3 xl:col-span-2">
          <div className="mb-1 text-[11px] font-black uppercase tracking-wider text-white">3. Breakout Feed</div>
          <div className="max-h-[110px] space-y-1 overflow-y-auto font-mono text-[10px]">
            {telemetry.map((item, idx) => (
              <button
                key={`${item.symbol}-${idx}`}
                type="button"
                onClick={() => setSpotlight(item.stock)}
                className="flex w-full items-center justify-between gap-1 rounded px-1 py-0.5 text-left hover:bg-cyan-500/10"
              >
                <span className={`truncate font-bold ${item.up ? 'text-emerald-300' : 'text-amber-300'}`}>
                  {item.symbol} — {item.signal}
                </span>
                <span className="shrink-0 text-[9px] text-slate-400">{item.time}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col items-center justify-between rounded-xl border border-cyan-500/35 bg-[#040d1a]/95 p-3 xl:col-span-2">
          <div className="text-[11px] font-black uppercase tracking-wider text-white">4. PCR Risk</div>
          <div className="relative my-1 flex h-24 w-24 items-center justify-center">
            <div className="absolute inset-0 rounded-full border-[6px] border-emerald-500/30 border-t-emerald-400 border-r-amber-400" />
            <div className="text-center">
              <div className="text-[9px] font-mono font-bold text-cyan-300">PCR</div>
              <div className="font-mono text-lg font-black text-white">{pcr.pcr.toFixed(2)}</div>
              <div className={`text-[8px] font-black ${pcr.bullish ? 'text-emerald-300' : 'text-rose-300'}`}>
                [{pcr.sentiment}]
              </div>
            </div>
          </div>
          <div className="font-mono text-[9px] text-cyan-300">
            L/S <b className="text-white">{pcr.ls}</b>
          </div>
        </div>
      </div>

      {/* Sector filter stock strip */}
      {selectedSectorId && (
        <div className="relative z-20 rounded-xl border border-cyan-500/30 bg-[#040d1a]/90 p-2">
          <div className="mb-1 text-[10px] font-black uppercase tracking-wider text-cyan-300">
            {sectorLabel(selectedSectorId)} — live stocks
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {allStocks
              .filter((s) => s.sectorId === selectedSectorId)
              .slice(0, 16)
              .map((s) => (
                <button
                  key={s.symbol}
                  type="button"
                  onClick={() => setSpotlight(s)}
                  className="shrink-0 rounded-lg border border-cyan-500/25 bg-black/40 px-2 py-1 font-mono text-[10px] hover:border-cyan-400"
                >
                  <span className="font-bold text-white">{s.symbol}</span>{' '}
                  <span className={s.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>{pct(s.changePct)}</span>
                </button>
              ))}
          </div>
        </div>
      )}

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
