/**
 * MARKET TAB — Sector Flow Map (cyber HUD)
 * Live Upstox quotes only — no demo depth heatmap
 * Market Depth block replaced with OI / Build-up leaders
 */
import React, { useMemo, useState } from 'react';
import { X } from 'lucide-react';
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
  changePct: number;
  oi: number;
  oiChgPct: number;
  oiClass: OIClass;
  volume: number;
  confluence: number;
};

const SECTOR_COLORS: Record<string, { stroke: string; glow: string; soft: string }> = {
  it: { stroke: '#22d3ee', glow: 'rgba(34,211,238,0.45)', soft: 'rgba(34,211,238,0.12)' },
  bank: { stroke: '#4ade80', glow: 'rgba(74,222,128,0.45)', soft: 'rgba(74,222,128,0.12)' },
  private_bank: { stroke: '#4ade80', glow: 'rgba(74,222,128,0.45)', soft: 'rgba(74,222,128,0.12)' },
  psu_bank: { stroke: '#34d399', glow: 'rgba(52,211,153,0.4)', soft: 'rgba(52,211,153,0.12)' },
  auto: { stroke: '#fbbf24', glow: 'rgba(251,191,36,0.45)', soft: 'rgba(251,191,36,0.12)' },
  pharma: { stroke: '#c084fc', glow: 'rgba(192,132,252,0.45)', soft: 'rgba(192,132,252,0.12)' },
  metal: { stroke: '#fb7185', glow: 'rgba(251,113,133,0.4)', soft: 'rgba(251,113,133,0.12)' },
  energy: { stroke: '#f97316', glow: 'rgba(249,115,22,0.4)', soft: 'rgba(249,115,22,0.12)' },
  fmcg: { stroke: '#2dd4bf', glow: 'rgba(45,212,191,0.4)', soft: 'rgba(45,212,191,0.12)' },
  default: { stroke: '#94a3b8', glow: 'rgba(148,163,184,0.35)', soft: 'rgba(148,163,184,0.1)' },
};

function sectorColor(id: string) {
  const key = Object.keys(SECTOR_COLORS).find((k) => id.toLowerCase().includes(k));
  return SECTOR_COLORS[key || 'default'] || SECTOR_COLORS.default;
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

const pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;

function oiLabel(c: OIClass) {
  if (c === 'LBU') return 'STRONG BUILD-UP';
  if (c === 'SBU') return 'SHORT BUILD-UP';
  if (c === 'LU') return 'LONG UNWIND';
  return 'SHORT COVER';
}

function oiTone(c: OIClass) {
  if (c === 'LBU') return 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30';
  if (c === 'SBU') return 'text-rose-300 bg-rose-500/15 border-rose-500/30';
  if (c === 'LU') return 'text-amber-300 bg-amber-500/15 border-amber-500/30';
  return 'text-sky-300 bg-sky-500/15 border-sky-500/30';
}

function isMarketOpenIST() {
  const now = new Date();
  const ist = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  const day = ist.getDay();
  if (day === 0 || day === 6) return false;
  const m = ist.getHours() * 60 + ist.getMinutes();
  return m >= 9 * 60 + 15 && m <= 15 * 60 + 30;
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
        const oiChgPct = q.oiChangePct ?? 0;
        out.push({
          symbol: st.symbol,
          name: st.name,
          sectorId: sec.id,
          sectorName: sec.name,
          ltp: q.ltp,
          prevClose: prev,
          changePct: change,
          oi: q.oi || 0,
          oiChgPct,
          oiClass: classifyOI(change, oiChgPct),
          volume: q.volume || 0,
          confluence: scoreConfluence(q, change),
        });
      }
    }
    return out;
  }, [quotes]);

  const sectorStats = useMemo(() => {
    return INITIAL_SECTORS_DATA.map((sec) => {
      const stocks = liveStocks.filter((s) => s.sectorId === sec.id);
      const avg =
        stocks.length > 0
          ? stocks.reduce((a, s) => a + s.changePct, 0) / stocks.length
          : 0;
      const color = sectorColor(sec.id);
      return {
        id: sec.id,
        name: sec.name,
        avg,
        count: stocks.length,
        color,
      };
    });
  }, [liveStocks]);

  const visibleSectors = useMemo(() => {
    const withLive = sectorStats.filter((s) => s.count > 0);
    const list = withLive.length ? withLive : sectorStats;
    return list.slice(0, 8);
  }, [sectorStats]);

  const displayStocks = useMemo(() => {
    const pool = selectedSector
      ? liveStocks.filter((s) => s.sectorId === selectedSector)
      : liveStocks;
    return [...pool]
      .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
      .slice(0, 12);
  }, [liveStocks, selectedSector]);

  const advancing = liveStocks.filter((s) => s.changePct > 0).length;
  const declining = liveStocks.filter((s) => s.changePct < 0).length;
  const total = liveStocks.length || 1;
  const bullPct = Math.round((advancing / total) * 100);
  const bearPct = Math.round((declining / total) * 100);

  const topFlow = useMemo(
    () =>
      [...liveStocks]
        .filter((s) => s.oiClass === 'LBU' || s.changePct >= 0.5)
        .sort((a, b) => b.confluence - a.confluence || Math.abs(b.changePct) - Math.abs(a.changePct))
        .slice(0, 5),
    [liveStocks]
  );

  const oiBuckets = useMemo(() => {
    const sortFn = (a: LiveStock, b: LiveStock) =>
      Math.abs(b.changePct) - Math.abs(a.changePct) || b.confluence - a.confluence;
    const LBU = [...liveStocks].filter((s) => s.oiClass === 'LBU').sort(sortFn);
    const SBU = [...liveStocks].filter((s) => s.oiClass === 'SBU').sort(sortFn);
    const LU = [...liveStocks].filter((s) => s.oiClass === 'LU').sort(sortFn);
    const SC = [...liveStocks].filter((s) => s.oiClass === 'SC').sort(sortFn);
    const sectorCount = (list: LiveStock[]) => {
      const m = new Map<string, number>();
      for (const s of list) m.set(s.sectorName, (m.get(s.sectorName) || 0) + 1);
      return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
    };
    return {
      LBU,
      SBU,
      LU,
      SC,
      sectorLBU: sectorCount(LBU),
      sectorSBU: sectorCount(SBU),
    };
  }, [liveStocks]);

  const indexChip = (keys: string[]) => {
    for (const k of keys) {
      const q = quotes[k];
      if (q?.ltp > 0) {
        const prev = q.prevClose > 0 ? q.prevClose : q.ltp;
        const ch = stockChange(q.ltp, prev);
        return { ltp: q.ltp, ch };
      }
    }
    return null;
  };

  const nifty = indexChip(['NIFTY 50', 'NIFTY50', 'NIFTY', 'NSE_INDEX|Nifty 50']);
  const bank = indexChip(['NIFTY BANK', 'BANKNIFTY', 'NSE_INDEX|Nifty Bank']);
  const sensex = indexChip(['SENSEX', 'BSE SENSEX', 'BSE_INDEX|SENSEX', 'BSE:SENSEX']);
  const open = isMarketOpenIST();

  const flowPaths = useMemo(() => {
    return visibleSectors.slice(0, 4).map((sec, i) => {
      const y1 = 40 + i * 72;
      const y2 = 50 + i * 55;
      return {
        id: sec.id,
        color: sec.color.stroke,
        d: `M 8 ${y1} C 80 ${y1}, 100 ${y2}, 180 ${y2}`,
      };
    });
  }, [visibleSectors]);

  return (
    <div className="relative text-slate-100 space-y-3 pb-8">
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage:
            'linear-gradient(rgba(34,211,238,0.5) 1px, transparent 1px), linear-gradient(90deg, rgba(34,211,238,0.5) 1px, transparent 1px)',
          backgroundSize: '28px 28px',
        }}
      />

      <div className="relative flex flex-wrap items-center justify-between gap-2 border border-cyan-500/20 bg-[#070b14]/95 rounded-xl px-3 py-2.5 shadow-[0_0_30px_-12px_rgba(34,211,238,0.35)]">
        <div className="flex items-center gap-2">
          <div className="h-7 w-7 rounded-lg border border-cyan-400/40 bg-cyan-500/10 flex items-center justify-center text-[10px] font-black text-cyan-300">
            SF
          </div>
          <div>
            <div className="text-[11px] font-black tracking-[0.18em] text-cyan-200">
              SECTOR FLOW MAP
            </div>
            <div className="text-[9px] text-slate-500 uppercase tracking-wider">
              Real-time order flow analytics · live Upstox
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[10px]">
          <span
            className={`px-2 py-0.5 rounded-full border font-bold ${
              open
                ? 'border-emerald-500/40 text-emerald-300 bg-emerald-500/10'
                : 'border-amber-500/40 text-amber-300 bg-amber-500/10'
            }`}
          >
            {open ? 'OPEN' : 'CLOSED'}
          </span>
          {nifty && (
            <span className="px-2 py-0.5 rounded border border-slate-700 bg-slate-900/80">
              NIFTY{' '}
              <b className={nifty.ch >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                {nifty.ltp.toFixed(2)} {pct(nifty.ch)}
              </b>
            </span>
          )}
          {bank && (
            <span className="px-2 py-0.5 rounded border border-slate-700 bg-slate-900/80">
              BANK{' '}
              <b className={bank.ch >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                {bank.ltp.toFixed(2)} {pct(bank.ch)}
              </b>
            </span>
          )}
          {sensex && (
            <span className="px-2 py-0.5 rounded border border-slate-700 bg-slate-900/80">
              SENSEX{' '}
              <b className={sensex.ch >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                {sensex.ltp.toFixed(2)} {pct(sensex.ch)}
              </b>
            </span>
          )}
        </div>
      </div>

      <div className="relative grid grid-cols-1 lg:grid-cols-[140px_1fr] gap-3 min-h-[320px]">
        <aside className="relative z-10 flex lg:flex-col flex-row flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSelectedSector(null)}
            className={`rounded-xl border px-3 py-2 text-[10px] font-bold uppercase tracking-wide ${
              !selectedSector
                ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-700 bg-slate-900/60 text-slate-400'
            }`}
          >
            All sectors
          </button>
          {visibleSectors.map((sec) => {
            const sel = selectedSector === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => setSelectedSector(sel ? null : sec.id)}
                className="w-full min-w-[120px] rounded-xl border px-2.5 py-2.5 text-left transition"
                style={{
                  borderColor: sel ? sec.color.stroke : 'rgba(51,65,85,0.9)',
                  background: sel ? sec.color.soft : 'rgba(15,23,42,0.85)',
                  boxShadow: sel ? `0 0 18px -4px ${sec.color.glow}` : undefined,
                }}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="h-8 w-8 rounded-full border flex items-center justify-center text-[9px] font-black"
                    style={{ borderColor: sec.color.stroke, color: sec.color.stroke }}
                  >
                    {sec.name.slice(0, 2)}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold truncate" style={{ color: sec.color.stroke }}>
                      {sec.name}
                    </div>
                    <div
                      className={`text-[10px] font-semibold ${
                        sec.avg >= 0 ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      {pct(sec.avg)} · {sec.count}
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </aside>

        <div className="relative rounded-xl border border-slate-800/90 bg-[#070b14]/80 overflow-hidden">
          <svg
            className="pointer-events-none absolute left-0 top-0 h-full w-[45%] opacity-70 hidden md:block"
            viewBox="0 0 200 320"
            preserveAspectRatio="none"
          >
            {flowPaths.map((p) => (
              <path
                key={p.id}
                d={p.d}
                fill="none"
                stroke={p.color}
                strokeWidth="1.6"
                opacity="0.75"
              />
            ))}
          </svg>

          <div className="relative z-10 p-3">
            <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500 mb-2">
              Stocks by sector {selectedSector ? '· filtered' : '· top movers'}
            </div>
            {displayStocks.length === 0 ? (
              <div className="text-sm text-slate-500 py-10 text-center">
                Waiting for live Upstox quotes…
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {displayStocks.map((st) => {
                  const col = sectorColor(st.sectorId);
                  const up = st.changePct >= 0;
                  return (
                    <button
                      key={st.symbol}
                      type="button"
                      onClick={() => setSpotlight(st)}
                      className="rounded-lg border bg-slate-950/80 p-2.5 text-left hover:border-cyan-500/40 transition"
                      style={{ borderColor: `${col.stroke}33` }}
                    >
                      <div className="flex items-start justify-between gap-1">
                        <div className="min-w-0">
                          <div className="text-[12px] font-bold text-slate-100 truncate">
                            {st.symbol}
                          </div>
                          <div className="text-[9px] text-slate-500 truncate">{st.name}</div>
                        </div>
                        <span
                          className={`text-[9px] font-bold px-1 py-0.5 rounded border ${oiTone(st.oiClass)}`}
                        >
                          {st.oiClass}
                        </span>
                      </div>
                      <div
                        className={`mt-1.5 text-[13px] font-extrabold ${
                          up ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {pct(st.changePct)} {up ? '↑' : '↓'}
                      </div>
                      <div className="text-[9px] text-slate-500 mt-0.5">
                        {oiLabel(st.oiClass)} · conf {st.confluence}/7
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="relative grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-800 bg-[#070b14]/90 p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
            Order flow summary
          </div>
          <div className="text-2xl font-black text-emerald-300">
            {bullPct >= bearPct ? 'BULL' : 'BEAR'} {Math.max(bullPct, bearPct)}%
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
            <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/20 p-2">
              <div className="text-slate-500 text-[9px]">ADVANCING</div>
              <div className="font-bold text-emerald-300">{advancing}</div>
            </div>
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/20 p-2">
              <div className="text-slate-500 text-[9px]">DECLINING</div>
              <div className="font-bold text-rose-300">{declining}</div>
            </div>
          </div>
          <div className="mt-3 h-2 rounded-full bg-slate-800 overflow-hidden flex">
            <div className="h-full bg-emerald-500" style={{ width: `${bullPct}%` }} />
            <div className="h-full bg-rose-500" style={{ width: `${bearPct}%` }} />
          </div>
          <div className="mt-1 text-[9px] text-slate-500">Market bias from live breadth</div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#070b14]/90 p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
            Flow intensity · sectors
          </div>
          <div className="space-y-2">
            {visibleSectors.slice(0, 5).map((sec) => {
              const w = Math.min(100, Math.abs(sec.avg) * 40 + 12);
              return (
                <div key={sec.id} className="flex items-center gap-2 text-[11px]">
                  <span className="w-14 truncate font-bold" style={{ color: sec.color.stroke }}>
                    {sec.name}
                  </span>
                  <div className="flex-1 h-2 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${w}%`, background: sec.color.stroke, opacity: 0.85 }}
                    />
                  </div>
                  <span
                    className={`w-12 text-right font-semibold ${
                      sec.avg >= 0 ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {pct(sec.avg)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Replaces Market Depth — OI class legend + live stocks */}
        <div className="rounded-xl border border-violet-500/25 bg-[#070b14]/90 p-3 shadow-[0_0_24px_-10px_rgba(167,139,250,0.35)]">
          <div className="text-[10px] font-bold uppercase tracking-wider text-violet-300/90 mb-2">
            OI setup map · live
          </div>

          <div className="grid grid-cols-2 gap-1.5 mb-3 text-[9px]">
            <div className="rounded-md border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-1">
              <b className="text-emerald-300">LBU</b>
              <span className="text-slate-400"> Long build · price↑ OI↑</span>
            </div>
            <div className="rounded-md border border-rose-500/25 bg-rose-500/10 px-1.5 py-1">
              <b className="text-rose-300">SBU</b>
              <span className="text-slate-400"> Short build · price↓ OI↑</span>
            </div>
            <div className="rounded-md border border-amber-500/25 bg-amber-500/10 px-1.5 py-1">
              <b className="text-amber-300">LU</b>
              <span className="text-slate-400"> Long unwind · price↓ OI↓</span>
            </div>
            <div className="rounded-md border border-sky-500/25 bg-sky-500/10 px-1.5 py-1">
              <b className="text-sky-300">SC</b>
              <span className="text-slate-400"> Short cover · price↑ OI↓</span>
            </div>
          </div>

          <div className="space-y-2 max-h-[220px] overflow-y-auto sp-scroll">
            {(
              [
                ['LBU', oiBuckets.LBU, 'text-emerald-300', 'border-emerald-500/30'],
                ['SBU', oiBuckets.SBU, 'text-rose-300', 'border-rose-500/30'],
                ['LU', oiBuckets.LU, 'text-amber-300', 'border-amber-500/30'],
                ['SC', oiBuckets.SC, 'text-sky-300', 'border-sky-500/30'],
              ] as const
            ).map(([code, list, tone, border]) => (
              <div key={code} className={`rounded-lg border ${border} bg-slate-950/50 p-1.5`}>
                <div className="flex items-center justify-between mb-1">
                  <span className={`text-[10px] font-black ${tone}`}>
                    {code} · {list.length}
                  </span>
                  <span className="text-[9px] text-slate-500 truncate max-w-[55%]">
                    {code === 'LBU' && oiBuckets.sectorLBU[0]
                      ? `Top sec: ${oiBuckets.sectorLBU[0][0]} (${oiBuckets.sectorLBU[0][1]})`
                      : code === 'SBU' && oiBuckets.sectorSBU[0]
                        ? `Top sec: ${oiBuckets.sectorSBU[0][0]} (${oiBuckets.sectorSBU[0][1]})`
                        : list[0]?.sectorName || '—'}
                  </span>
                </div>
                {list.length === 0 ? (
                  <div className="text-[9px] text-slate-600 px-1">None live</div>
                ) : (
                  <div className="flex flex-wrap gap-1">
                    {list.slice(0, 6).map((s) => (
                      <button
                        key={s.symbol}
                        type="button"
                        onClick={() => setSpotlight(s)}
                        className="text-[10px] font-bold px-1.5 py-0.5 rounded border border-slate-700 bg-slate-900/80 hover:border-cyan-500/40"
                      >
                        {s.symbol}{' '}
                        <span className={s.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          {pct(s.changePct)}
                        </span>
                      </button>
                    ))}
                    {list.length > 6 && (
                      <span className="text-[9px] text-slate-500 self-center">+{list.length - 6}</span>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="relative rounded-xl border border-slate-800 bg-[#070b14]/90 p-3">
        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
          Top flow signals
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {topFlow.length === 0 ? (
            <span className="text-xs text-slate-500">No strong flow yet — wait for live moves</span>
          ) : (
            topFlow.map((s) => (
              <button
                key={s.symbol}
                type="button"
                onClick={() => setSpotlight(s)}
                className="shrink-0 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2 text-left min-w-[120px]"
              >
                <div className="text-[11px] font-bold text-emerald-200">{s.symbol}</div>
                <div className="text-[10px] text-emerald-400">
                  {pct(s.changePct)} · conf {s.confluence}
                </div>
              </button>
            ))
          )}
        </div>
      </div>

      {spotlight && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
          <div className="relative w-full max-w-md rounded-xl border border-cyan-500/30 bg-[#0a0f1a] p-4 shadow-2xl">
            <button
              type="button"
              onClick={() => setSpotlight(null)}
              className="absolute right-3 top-3 text-slate-400 hover:text-white"
            >
              <X size={18} />
            </button>
            <div className="text-lg font-black text-white">{spotlight.symbol}</div>
            <div className="text-xs text-slate-400">{spotlight.name}</div>
            <div
              className={`mt-2 text-2xl font-black ${
                spotlight.changePct >= 0 ? 'text-emerald-300' : 'text-rose-300'
              }`}
            >
              {spotlight.ltp.toFixed(2)}{' '}
              <span className="text-base">{pct(spotlight.changePct)}</span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg bg-slate-900 border border-slate-800 p-2">
                <div className="text-slate-500 text-[9px]">OI CLASS</div>
                <div className="font-bold text-violet-300">{oiLabel(spotlight.oiClass)}</div>
              </div>
              <div className="rounded-lg bg-slate-900 border border-slate-800 p-2">
                <div className="text-slate-500 text-[9px]">CONFLUENCE</div>
                <div className="font-bold text-cyan-300">{spotlight.confluence}/7</div>
              </div>
              <div className="rounded-lg bg-slate-900 border border-slate-800 p-2">
                <div className="text-slate-500 text-[9px]">OI CHG</div>
                <div className="font-bold">
                  {spotlight.oiChgPct >= 0 ? '+' : ''}
                  {spotlight.oiChgPct.toFixed(2)}%
                </div>
              </div>
              <div className="rounded-lg bg-slate-900 border border-slate-800 p-2">
                <div className="text-slate-500 text-[9px]">SECTOR</div>
                <div className="font-bold">{spotlight.sectorName}</div>
              </div>
            </div>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  openChart?.({ name: spotlight.name, symbol: spotlight.symbol });
                  setSpotlight(null);
                }}
                className="flex-1 py-2.5 rounded-lg bg-emerald-600 text-white font-bold text-xs uppercase tracking-wider"
              >
                Open chart
              </button>
              <button
                type="button"
                onClick={() => setSpotlight(null)}
                className="flex-1 py-2.5 rounded-lg bg-slate-800 text-slate-200 font-bold text-xs uppercase"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default MarketSectorFlow;
