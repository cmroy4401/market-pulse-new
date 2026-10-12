/**
 * MARKET TAB — Sector Flow (live Upstox)
 * Design: left sector rail + driver stock cards + spotlight
 * No demo data — quotes from useMarketStore
 */
import React, { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Network,
  X,
  ChevronRight,
} from 'lucide-react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { useMarketStore, Quote } from '../store/useMarketStore';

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
};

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

/** Simple confluence 0–7 from available live fields */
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
  n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;

function Sparkline({
  data,
  up,
  w = 110,
  h = 34,
}: {
  data: number[];
  up: boolean;
  w?: number;
  h?: number;
}) {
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
  const color = up ? '#10b981' : '#f43f5e';
  return (
    <svg width={w} height={h} className="overflow-visible">
      <polyline
        points={pts}
        fill="none"
        stroke={color}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function OIBadge({ oiClass }: { oiClass: OIClass }) {
  const styles: Record<
    OIClass,
    { bg: string; label: string }
  > = {
    LBU: {
      bg: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
      label: 'LBU',
    },
    SBU: {
      bg: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
      label: 'SBU',
    },
    LU: {
      bg: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
      label: 'LU',
    },
    SC: {
      bg: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
      label: 'SC',
    },
  };
  const c = styles[oiClass] || styles.LBU;
  return (
    <span
      className={`px-1.5 py-0.5 text-[10px] font-bold rounded border uppercase ${c.bg}`}
      title={
        oiClass === 'LBU'
          ? 'Long Build-Up'
          : oiClass === 'SBU'
            ? 'Short Build-Up'
            : oiClass === 'LU'
              ? 'Long Unwinding'
              : 'Short Covering'
      }
    >
      {c.label}
    </span>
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="relative w-full max-w-lg rounded-xl border border-slate-700 bg-[#0c121c] p-5 shadow-2xl font-mono text-slate-100">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 rounded p-1 hover:bg-slate-800"
        >
          <X className="h-5 w-5 text-slate-400" />
        </button>

        <div className="flex flex-wrap items-center gap-2 mb-3">
          <h2 className="text-xl font-bold text-white">{stock.symbol}</h2>
          <span className="text-xs text-slate-500">{stock.name}</span>
          <OIBadge oiClass={stock.oiClass} />
        </div>

        <div className="flex items-baseline gap-3 pb-4 border-b border-slate-800">
          <span className="text-3xl font-extrabold tracking-tight text-white">
            ₹{fmt(stock.ltp)}
          </span>
          <span
            className={`text-sm font-bold flex items-center ${
              up ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {up ? (
              <ArrowUpRight className="h-4 w-4" />
            ) : (
              <ArrowDownRight className="h-4 w-4" />
            )}
            {pct(stock.changePct)}
          </span>
          <span className="ml-auto text-xs font-semibold px-2 py-0.5 rounded bg-slate-800 text-slate-300">
            Confluence: {stock.confluence}/7
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 my-4 text-center">
          <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/25 p-2.5">
            <div className="text-[10px] uppercase font-bold text-emerald-400">
              Support 1
            </div>
            <div className="text-sm font-bold text-emerald-300 mt-0.5">
              ₹{fmt(stock.support1)}
            </div>
          </div>
          <div className="rounded-lg bg-sky-500/10 border border-sky-500/25 p-2.5">
            <div className="text-[10px] uppercase font-bold text-sky-400">
              OB Zone
            </div>
            <div className="text-xs font-bold text-sky-300 mt-1">
              ₹{fmt(stock.zoneLo)} – {fmt(stock.zoneHi)}
            </div>
          </div>
          <div className="rounded-lg bg-rose-500/10 border border-rose-500/25 p-2.5">
            <div className="text-[10px] uppercase font-bold text-rose-400">
              Resistance 1
            </div>
            <div className="text-sm font-bold text-rose-300 mt-0.5">
              ₹{fmt(stock.resistance1)}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 mb-4 text-xs">
          <div className="rounded-lg bg-slate-900/80 border border-slate-800 p-2">
            <div className="text-[9px] text-slate-500 uppercase">VWAP</div>
            <div className="font-bold text-cyan-300">
              {stock.vwap > 0 ? `₹${fmt(stock.vwap)}` : '—'}
            </div>
          </div>
          <div className="rounded-lg bg-slate-900/80 border border-slate-800 p-2">
            <div className="text-[9px] text-slate-500 uppercase">OI</div>
            <div className="font-bold text-violet-300">
              {stock.oi > 0 ? `${(stock.oi / 1000).toFixed(1)}k` : '—'}
            </div>
          </div>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onChart}
            className="flex-1 py-2.5 rounded-lg bg-emerald-600 text-white font-bold text-xs uppercase tracking-wider hover:bg-emerald-500 transition"
          >
            Open Chart
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-lg bg-slate-800 text-slate-200 font-bold text-xs uppercase tracking-wider hover:bg-slate-700 transition"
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
  const [selectedSector, setSelectedSector] = useState<string | null>(null);
  const [spotlight, setSpotlight] = useState<LiveStock | null>(null);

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
        const oiChg = oi - oiPrev;
        const lv = levelsFromQuote(q);
        // spark from open → mid proxies → ltp (no fake candle feed)
        const o = q.open > 0 ? q.open : prev;
        const spark = [
          o,
          (o + (q.low || o)) / 2,
          q.low || o,
          (q.high || o + q.ltp) / 2,
          q.high || q.ltp,
          q.ltp,
        ];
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
          oi,
          oiPrev,
          vwap: q.vwap || 0,
          changePct: change,
          support1: lv.support1,
          zoneLo: lv.zoneLo,
          zoneHi: lv.zoneHi,
          resistance1: lv.resistance1,
          confluence: scoreConfluence(q, change),
          oiClass: classifyOI(change, oiChg),
          spark,
        });
      }
    }
    return out;
  }, [quotes]);

  const advancing = liveStocks.filter((s) => s.changePct > 0).length;
  const declining = liveStocks.filter((s) => s.changePct < 0).length;

  const sectorStats = useMemo(() => {
    return INITIAL_SECTORS_DATA.map((sec) => {
      const sStocks = liveStocks.filter((s) => s.sectorId === sec.id);
      const avgChg = sStocks.length
        ? sStocks.reduce((a, s) => a + s.changePct, 0) / sStocks.length
        : 0;
      const upCount = sStocks.filter((s) => s.changePct >= 0).length;
      return {
        id: sec.id,
        name: sec.name,
        avgChange: avgChg,
        stocks: sStocks,
        count: sStocks.length,
        upCount,
        up: avgChg >= 0,
      };
    })
      .filter((s) => s.count > 0)
      .sort((a, b) => b.avgChange - a.avgChange);
  }, [liveStocks]);

  const leading = sectorStats[0]?.name ?? '—';
  const lagging = sectorStats[sectorStats.length - 1]?.name ?? '—';

  const selectedStocks = useMemo(() => {
    if (!selectedSector) return [];
    return liveStocks
      .filter((s) => s.sectorId === selectedSector)
      .sort((a, b) => b.changePct - a.changePct);
  }, [liveStocks, selectedSector]);

  const rowHeight = 156;
  const connectorHeight = Math.max(rowHeight, selectedStocks.length * rowHeight);

  return (
    <div className="w-full text-slate-200 font-mono flex flex-col gap-3">
      {/* Header */}
      <header className="rounded-xl border border-slate-800 bg-[#0c121c] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
          <div className="flex items-center gap-2">
            <span className="flex h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-xs font-bold tracking-wider text-slate-400">
              NSE F&amp;O · MARKET BREADTH · LIVE UPSTOX
            </span>
          </div>
          <span className="rounded bg-slate-900 px-2 py-0.5 text-[11px] font-bold text-slate-400 border border-slate-700">
            {liveStocks.length} STOCKS LIVE
          </span>
        </div>

        <div className="mt-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          <div className="rounded border border-slate-800 bg-slate-900/50 p-2">
            <span className="text-[10px] text-slate-500 block font-bold">
              ADVANCING
            </span>
            <span className="text-base font-extrabold text-emerald-400">
              {advancing}
            </span>
          </div>
          <div className="rounded border border-slate-800 bg-slate-900/50 p-2">
            <span className="text-[10px] text-slate-500 block font-bold">
              DECLINING
            </span>
            <span className="text-base font-extrabold text-rose-400">
              {declining}
            </span>
          </div>
          <div className="rounded border border-slate-800 bg-slate-900/50 p-2">
            <span className="text-[10px] text-slate-500 block font-bold">
              LEADING
            </span>
            <span className="text-sm font-bold text-emerald-400 truncate block">
              {leading}
            </span>
          </div>
          <div className="rounded border border-slate-800 bg-slate-900/50 p-2">
            <span className="text-[10px] text-slate-500 block font-bold">
              LAGGING
            </span>
            <span className="text-sm font-bold text-rose-400 truncate block">
              {lagging}
            </span>
          </div>
        </div>
      </header>

      <div className="flex flex-1 gap-3 min-h-[420px]">
        {/* Left sector rail */}
        <aside className="w-24 sm:w-48 shrink-0 flex flex-col gap-1.5 overflow-y-auto sp-scroll pr-1 max-h-[70vh]">
          <button
            type="button"
            onClick={() => setSelectedSector(null)}
            className={`w-full rounded-lg border px-2 py-2 text-left text-xs font-bold transition flex items-center justify-between ${
              !selectedSector
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : 'bg-[#0c121c] text-slate-300 border-slate-800 hover:border-slate-600'
            }`}
          >
            <span className="truncate">ALL SECTORS</span>
            <Network className="h-3.5 w-3.5 shrink-0 opacity-70" />
          </button>

          {sectorStats.map((sec, idx) => {
            const isSel = selectedSector === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => setSelectedSector(sec.id)}
                className={`group w-full rounded-lg border p-2 text-left transition flex flex-col gap-1 ${
                  isSel
                    ? 'bg-emerald-500/10 border-emerald-500/40 ring-1 ring-emerald-500/30'
                    : 'bg-[#0c121c] border-slate-800 hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-bold gap-1">
                  <span className="text-slate-600 font-mono text-[9px]">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <span
                    className={`text-[11px] truncate flex-1 ${
                      isSel ? 'text-emerald-300' : 'text-slate-200'
                    }`}
                  >
                    {sec.name}
                  </span>
                  <ChevronRight
                    className={`h-3 w-3 shrink-0 ${
                      isSel
                        ? 'text-emerald-400'
                        : 'text-slate-600 opacity-0 group-hover:opacity-100'
                    }`}
                  />
                </div>
                <div className="flex items-center justify-between text-[10px]">
                  <span
                    className={`font-bold ${
                      sec.up ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {pct(sec.avgChange)}
                  </span>
                  <span className="text-slate-500 text-[9px]">
                    {sec.count} stocks
                  </span>
                </div>
                <div className="h-1 w-full bg-slate-800 rounded-full overflow-hidden flex">
                  <div
                    style={{
                      width: `${(sec.upCount / (sec.count || 1)) * 100}%`,
                    }}
                    className="bg-emerald-500 h-full"
                  />
                  <div
                    style={{
                      width: `${100 - (sec.upCount / (sec.count || 1)) * 100}%`,
                    }}
                    className="bg-rose-500/80 h-full"
                  />
                </div>
              </button>
            );
          })}
        </aside>

        {/* Right workspace */}
        <main className="flex-1 overflow-y-auto sp-scroll rounded-xl border border-slate-800 bg-[#0c121c] p-3 max-h-[70vh]">
          {selectedSector ? (
            <div>
              <div className="flex items-center justify-between border-b border-slate-800 pb-2 mb-3">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold text-white">
                    {sectorStats.find((s) => s.id === selectedSector)?.name ||
                      'Sector'}{' '}
                    DRIVER STOCKS
                  </h3>
                  <span className="text-xs text-slate-500">
                    ({selectedStocks.length})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedSector(null)}
                  className="flex items-center gap-1 text-xs text-slate-400 hover:text-white px-2 py-1 rounded border border-slate-700"
                >
                  <X className="h-3 w-3" /> Close
                </button>
              </div>

              <div className="grid grid-cols-[24px_minmax(0,1fr)] sm:grid-cols-[48px_minmax(0,1fr)]">
                <svg
                  viewBox={`0 0 48 ${connectorHeight}`}
                  preserveAspectRatio="none"
                  className="h-full w-full"
                >
                  {selectedStocks.map((stock, i) => {
                    const endY = i * rowHeight + rowHeight / 2;
                    const isUp = stock.changePct >= 0;
                    return (
                      <path
                        key={stock.symbol}
                        d={`M0,24 C20,24 24,${endY} 48,${endY}`}
                        fill="none"
                        stroke={isUp ? '#10b981' : '#f43f5e'}
                        strokeWidth="1.5"
                        strokeOpacity="0.45"
                      />
                    );
                  })}
                  <circle cx="3" cy="24" r="3.5" fill="#34d399" />
                </svg>

                <div className="flex flex-col">
                  {selectedStocks.map((stock) => {
                    const isUp = stock.changePct >= 0;
                    return (
                      <div
                        key={stock.symbol}
                        className="h-[156px] flex items-center py-1.5"
                      >
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => setSpotlight(stock)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') setSpotlight(stock);
                          }}
                          className="w-full h-full rounded-lg border border-slate-800 bg-[#0a1018] p-3 hover:border-emerald-500/40 hover:shadow-md transition cursor-pointer flex flex-col justify-between"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-sm text-white">
                                  {stock.symbol}
                                </span>
                                <OIBadge oiClass={stock.oiClass} />
                                <span className="text-[10px] text-slate-500 font-semibold">
                                  {stock.confluence}/7
                                </span>
                              </div>
                              <span className="text-[10px] text-slate-500 block truncate">
                                {stock.name}
                              </span>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="font-extrabold text-sm text-white">
                                ₹{fmt(stock.ltp)}
                              </div>
                              <div
                                className={`text-xs font-bold ${
                                  isUp ? 'text-emerald-400' : 'text-rose-400'
                                }`}
                              >
                                {pct(stock.changePct)}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-4 py-1">
                            <Sparkline data={stock.spark} up={isUp} w={120} h={30} />
                            <div className="text-[9px] text-slate-500 hidden sm:block text-right">
                              {stock.oi > 0 ? (
                                <span>
                                  OI {(stock.oi / 1000).toFixed(0)}k
                                  {stock.vwap > 0
                                    ? ` · VWAP ${fmt(stock.vwap)}`
                                    : ''}
                                </span>
                              ) : stock.vwap > 0 ? (
                                <span>VWAP {fmt(stock.vwap)}</span>
                              ) : (
                                <span>Live LTP</span>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-3 gap-1.5 text-[10px] border-t border-slate-800 pt-1.5">
                            <div>
                              <span className="text-slate-500 block text-[8px] font-bold">
                                SUPPORT
                              </span>
                              <span className="font-bold text-emerald-400">
                                ₹{fmt(stock.support1)}
                              </span>
                            </div>
                            <div className="text-center">
                              <span className="text-slate-500 block text-[8px] font-bold">
                                OB ZONE
                              </span>
                              <span className="font-bold text-sky-400">
                                ₹{fmt(stock.zoneLo)}
                              </span>
                            </div>
                            <div className="text-right">
                              <span className="text-slate-500 block text-[8px] font-bold">
                                RESISTANCE
                              </span>
                              <span className="font-bold text-rose-400">
                                ₹{fmt(stock.resistance1)}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {selectedStocks.length === 0 && (
                    <div className="text-center text-slate-500 text-xs py-12">
                      Waiting for live quotes in this sector…
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="h-full flex flex-col gap-3">
              <div className="border-b border-slate-800 pb-2 flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-bold text-white">
                    SECTOR RELATIVE STRENGTH (LIVE)
                  </h3>
                  <span className="text-[10px] text-slate-500">
                    Click a sector (left) for driver stocks
                  </span>
                </div>
                <span className="text-[10px] text-emerald-400 font-bold bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/25">
                  UPSTOX LIVE
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                {sectorStats.map((sec) => (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => setSelectedSector(sec.id)}
                    className="p-2.5 rounded-lg border border-slate-800 bg-slate-900/40 hover:border-emerald-500/40 transition text-left"
                  >
                    <div className="text-[10px] font-bold text-slate-500">
                      {sec.name}
                    </div>
                    <div
                      className={`text-sm font-extrabold ${
                        sec.up ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {pct(sec.avgChange)}
                    </div>
                    <div className="text-[9px] text-slate-500 mt-1">
                      {sec.count} live · {sec.upCount} up
                    </div>
                    <div className="mt-1.5 h-1 w-full bg-slate-800 rounded-full overflow-hidden flex">
                      <div
                        style={{
                          width: `${(sec.upCount / (sec.count || 1)) * 100}%`,
                        }}
                        className="bg-emerald-500 h-full"
                      />
                      <div
                        style={{
                          width: `${
                            100 - (sec.upCount / (sec.count || 1)) * 100
                          }%`,
                        }}
                        className="bg-rose-500/70 h-full"
                      />
                    </div>
                  </button>
                ))}
              </div>

              {sectorStats.length === 0 && (
                <div className="text-center text-slate-500 text-sm py-16">
                  Waiting for Upstox live quotes…
                </div>
              )}
            </div>
          )}
        </main>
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
