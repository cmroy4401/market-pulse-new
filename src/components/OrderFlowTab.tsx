/**
 * ORDER FLOW — dense sector/stock path map (order-block style layout, green theme)
 * Spaghetti lines = individual stock % paths · cards show OI / VWAP / buildup from Upstox quotes.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { useMarketStore, Quote } from '../store/useMarketStore';

type Snap = { t: number; pct: number };
const stockHistory = new Map<string, Snap[]>();
const sectorHistory = new Map<string, Snap[]>();
const MAX_POINTS = 100;

function pushSnap(map: Map<string, Snap[]>, key: string, pct: number) {
  const arr = map.get(key) || [];
  arr.push({ t: Date.now(), pct });
  while (arr.length > MAX_POINTS) arr.shift();
  map.set(key, arr);
}

function buildupLabel(q: Quote | undefined): string {
  if (!q || !(q.ltp > 0)) return '—';
  const oi = q.oi || 0;
  const oiCh = q.oiChangePct || 0;
  const px = q.changePct || 0;
  if (oi > 0 && Math.abs(oiCh) >= 0.5) {
    if (px > 0 && oiCh > 0) return 'LONG BUILD-UP';
    if (px < 0 && oiCh > 0) return 'SHORT BUILD-UP';
    if (px > 0 && oiCh < 0) return 'SHORT COVERING';
    if (px < 0 && oiCh < 0) return 'LONG UNWINDING';
  }
  if (px > 1) return 'BUYING';
  if (px < -1) return 'SELLING';
  return 'NEUTRAL';
}

function StockLogo({ symbol }: { symbol: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span className="w-7 h-7 rounded-lg bg-emerald-950 border border-emerald-500/30 text-[11px] font-black text-emerald-300 flex items-center justify-center shrink-0">
        {(symbol || '?')[0]}
      </span>
    );
  }
  return (
    <img
      src={`https://images.financialmodelingprep.com/symbol/${symbol}.png`}
      alt=""
      className="w-7 h-7 rounded-lg bg-slate-900 object-contain p-0.5 shrink-0 border border-slate-700/50"
      onError={() => setFailed(true)}
    />
  );
}

export const OrderFlowTab: React.FC = () => {
  const quotes = useMarketStore((s) => s.quotes);
  const openChart = useMarketStore((s) => s.openChart);

  const [selectedSectorId, setSelectedSectorId] = useState(
    INITIAL_SECTORS_DATA[0]?.id || ''
  );
  const [expandedSymbol, setExpandedSymbol] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const liveSectors = useMemo(() => {
    return INITIAL_SECTORS_DATA.map((sec) => {
      const idxQ = sec.indexSymbol ? quotes[sec.indexSymbol] : undefined;
      let pct: number | null = null;
      if (idxQ && idxQ.ltp > 0 && Number.isFinite(idxQ.changePct)) {
        pct = idxQ.changePct;
      } else {
        const vals: number[] = [];
        for (const st of sec.stocks) {
          const q = quotes[st.symbol];
          if (q && q.ltp > 0 && Number.isFinite(q.changePct)) vals.push(q.changePct);
        }
        if (vals.length) pct = vals.reduce((a, b) => a + b, 0) / vals.length;
      }
      return { ...sec, changePercent: pct };
    });
  }, [quotes, tick]);

  const sortedSectors = useMemo(
    () =>
      [...liveSectors].sort(
        (a, b) => (b.changePercent ?? -999) - (a.changePercent ?? -999)
      ),
    [liveSectors]
  );

  const bullCount = sortedSectors.filter((s) => (s.changePercent ?? 0) > 0).length;
  const bearCount = sortedSectors.filter((s) => (s.changePercent ?? 0) < 0).length;

  useEffect(() => {
    const sample = () => {
      for (const sec of INITIAL_SECTORS_DATA) {
        const vals: number[] = [];
        for (const st of sec.stocks) {
          const q = quotes[st.symbol];
          if (q && q.ltp > 0 && Number.isFinite(q.changePct)) {
            pushSnap(stockHistory, st.symbol, q.changePct);
            vals.push(q.changePct);
          }
        }
        if (vals.length) {
          pushSnap(
            sectorHistory,
            sec.id,
            vals.reduce((a, b) => a + b, 0) / vals.length
          );
        }
      }
      setTick((x) => x + 1);
    };
    sample();
    const id = window.setInterval(sample, 4000);
    return () => clearInterval(id);
  }, [quotes]);

  const selectedSector =
    liveSectors.find((s) => s.id === selectedSectorId) || liveSectors[0];

  const sectorStocks = useMemo(() => {
    if (!selectedSector) return [];
    return selectedSector.stocks
      .map((st) => {
        const q = quotes[st.symbol];
        if (!q || !(q.ltp > 0)) return null;
        return {
          symbol: st.symbol,
          name: st.name,
          ltp: q.ltp,
          changePct: q.changePct ?? 0,
          vwap: q.vwap || 0,
          oi: q.oi || 0,
          oiChangePct: q.oiChangePct || 0,
          buildup: buildupLabel(q),
          belowVwap: q.vwap && q.vwap > 0 ? q.ltp < q.vwap : null,
        };
      })
      .filter(Boolean)
      .sort((a, b) => (b!.changePct) - (a!.changePct)) as Array<{
      symbol: string;
      name: string;
      ltp: number;
      changePct: number;
      vwap: number;
      oi: number;
      oiChangePct: number;
      buildup: string;
      belowVwap: boolean | null;
    }>;
  }, [selectedSector, quotes]);

  const expanded = expandedSymbol
    ? sectorStocks.find((s) => s.symbol === expandedSymbol) || null
    : null;

  const drawChart = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    if (w < 40 || h < 40) return;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#050a12';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(16,185,129,0.05)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 6; i++) {
      const y = (h / 6) * i;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    const zeroY = h * 0.5;
    ctx.strokeStyle = 'rgba(100,116,139,0.35)';
    ctx.setLineDash([3, 5]);
    ctx.beginPath();
    ctx.moveTo(0, zeroY);
    ctx.lineTo(w, zeroY);
    ctx.stroke();
    ctx.setLineDash([]);

    let maxAbs = 0.8;
    stockHistory.forEach((arr) => {
      for (const p of arr) maxAbs = Math.max(maxAbs, Math.abs(p.pct));
    });
    maxAbs = Math.max(maxAbs * 1.1, 0.8);

    const padL = 4;
    const padR = 4;
    const selectedSyms = new Set(
      (selectedSector?.stocks || []).map((s) => s.symbol)
    );

    const drawPath = (
      hist: Snap[],
      color: string,
      lineW: number
    ) => {
      if (hist.length < 2) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = lineW;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      hist.forEach((p, i) => {
        const x = padL + (i / Math.max(1, hist.length - 1)) * (w - padL - padR);
        const y = zeroY - (p.pct / maxAbs) * (h * 0.44);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    };

    stockHistory.forEach((hist, sym) => {
      if (hist.length < 2) return;
      if (selectedSyms.has(sym)) return;
      const last = hist[hist.length - 1].pct;
      drawPath(
        hist,
        last >= 0 ? 'rgba(16,185,129,0.22)' : 'rgba(244,63,94,0.2)',
        0.9
      );
    });

    selectedSyms.forEach((sym) => {
      const hist = stockHistory.get(sym);
      if (!hist || hist.length < 2) return;
      const last = hist[hist.length - 1].pct;
      drawPath(
        hist,
        last >= 0 ? 'rgba(16,185,129,0.85)' : 'rgba(244,63,94,0.85)',
        1.8
      );
    });

    const secHist = sectorHistory.get(selectedSectorId);
    if (secHist && secHist.length >= 2) {
      const last = secHist[secHist.length - 1].pct;
      drawPath(secHist, last >= 0 ? '#34d399' : '#fb7185', 2.6);
    }

    ctx.fillStyle = 'rgba(148,163,184,0.65)';
    ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(`+${maxAbs.toFixed(1)}%`, 6, 12);
    ctx.fillText('0', 6, zeroY - 3);
    ctx.fillText(`-${maxAbs.toFixed(1)}%`, 6, h - 6);
  }, [selectedSector, selectedSectorId, tick]);

  useEffect(() => {
    drawChart();
    const onResize = () => drawChart();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [drawChart]);

  return (
    <div className="flex flex-col gap-3 pb-8">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_#10b981]" />
            <h2 className="text-sm md:text-base font-black uppercase tracking-[0.12em] text-white">
              Order Flow
            </h2>
          </div>
          <p className="text-[10px] text-slate-500 mt-0.5">
            Dense stock paths · OI · VWAP · buildup — green theme
          </p>
        </div>
        <div className="flex items-center gap-2 text-[10px] font-mono font-bold">
          <span className="px-2 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
            BULL {bullCount}
          </span>
          <span className="px-2 py-1 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30">
            BEAR {bearCount}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 min-h-[440px]">
        <div className="lg:col-span-3 rounded-2xl border border-emerald-500/25 bg-[#070c14] overflow-hidden flex flex-col max-h-[560px]">
          <div className="px-3 py-2 border-b border-slate-800/80 text-[10px] font-black uppercase tracking-wider text-emerald-400/90">
            Sectors
          </div>
          <div className="overflow-y-auto sp-scroll flex-1 p-1.5 space-y-0.5">
            {sortedSectors.map((sec) => {
              const pct = sec.changePercent;
              const has = pct != null;
              const up = has && pct! >= 0;
              const active = sec.id === selectedSectorId;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => {
                    setSelectedSectorId(sec.id);
                    setExpandedSymbol(null);
                  }}
                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-left transition-all ${
                    active
                      ? 'bg-emerald-500/15 border border-emerald-500/40'
                      : 'border border-transparent hover:bg-slate-900/80'
                  }`}
                >
                  <span className={`text-[11px] font-bold truncate ${active ? 'text-white' : 'text-slate-300'}`}>
                    {sec.name}
                  </span>
                  <span
                    className={`text-[11px] font-mono font-bold tabular-nums ${
                      !has ? 'text-slate-600' : up ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {has ? `${up ? '+' : ''}${pct!.toFixed(2)}%` : '--'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-2xl border border-emerald-500/20 bg-[#050a12] overflow-hidden flex flex-col min-h-[300px]">
          <div className="px-3 py-2 border-b border-slate-800/80 flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
              Path map · all stocks faint · sector bold
            </span>
            <span className="text-[10px] font-mono text-emerald-400/80">
              {selectedSector?.name || '—'}
            </span>
          </div>
          <div className="flex-1 relative min-h-[280px]">
            <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />
          </div>
        </div>

        <div className="lg:col-span-4 rounded-2xl border border-emerald-500/25 bg-[#070c14] overflow-hidden flex flex-col max-h-[560px]">
          <div className="px-3 py-2 border-b border-slate-800/80 flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-400/90">
              {selectedSector?.name || 'Stocks'}
            </span>
            <span className="text-[10px] font-mono text-slate-500">
              {sectorStocks.length} live
            </span>
          </div>
          <div className="overflow-y-auto sp-scroll flex-1 p-1.5 space-y-1">
            {sectorStocks.length === 0 && (
              <div className="text-center text-slate-600 text-xs py-10">
                Waiting for live quotes…
              </div>
            )}
            {sectorStocks.map((st, i) => {
              const up = st.changePct >= 0;
              const open = expandedSymbol === st.symbol;
              return (
                <button
                  key={st.symbol}
                  type="button"
                  onClick={() => setExpandedSymbol(open ? null : st.symbol)}
                  className={`w-full rounded-xl border px-2.5 py-2 text-left transition-all ${
                    open
                      ? 'bg-emerald-500/10 border-emerald-500/45'
                      : 'bg-[#0a101c] border-slate-800/80 hover:border-emerald-500/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[10px] font-mono text-slate-600 w-4">{i + 1}</span>
                      <StockLogo symbol={st.symbol} />
                      <div className="min-w-0">
                        <div className="text-[12px] font-bold text-white truncate">{st.symbol}</div>
                        <div className="text-[9px] text-slate-500 truncate">
                          {st.buildup}
                          {st.oi > 0
                            ? ` · OI ${st.oiChangePct >= 0 ? '+' : ''}${st.oiChangePct.toFixed(1)}%`
                            : ''}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[12px] font-mono font-bold text-white">{st.ltp.toFixed(1)}</div>
                      <div className={`text-[10px] font-mono font-bold ${up ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {up ? '+' : ''}{st.changePct.toFixed(2)}%
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {expanded && (
        <div className="rounded-2xl border border-emerald-500/40 bg-gradient-to-br from-emerald-950/50 to-[#070c14] p-4 shadow-[0_0_40px_-12px_rgba(16,185,129,0.4)]">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <StockLogo symbol={expanded.symbol} />
              <div>
                <div className="text-lg font-black text-white tracking-wide">{expanded.symbol}</div>
                <div className="text-xs text-slate-400">{expanded.name}</div>
                <div className="text-[10px] text-emerald-400 mt-0.5 font-bold uppercase tracking-wider">
                  {expanded.buildup}
                </div>
              </div>
            </div>
            <div className="text-right">
              <div className="text-2xl font-mono font-black text-white">₹{expanded.ltp.toFixed(2)}</div>
              <div className={`text-sm font-mono font-bold ${expanded.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {expanded.changePct >= 0 ? '+' : ''}{expanded.changePct.toFixed(2)}%
              </div>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="rounded-xl bg-black/35 border border-slate-800 p-2.5">
              <div className="text-[9px] text-slate-500 uppercase">VWAP</div>
              <div className="text-sm font-mono font-bold text-cyan-300">
                {expanded.vwap > 0 ? expanded.vwap.toFixed(2) : '—'}
              </div>
              {expanded.belowVwap != null && (
                <div className="text-[9px] text-slate-500 mt-0.5">
                  {expanded.belowVwap ? 'below VWAP' : 'above VWAP'}
                </div>
              )}
            </div>
            <div className="rounded-xl bg-black/35 border border-slate-800 p-2.5">
              <div className="text-[9px] text-slate-500 uppercase">OI</div>
              <div className="text-sm font-mono font-bold text-white">
                {expanded.oi > 0 ? `${(expanded.oi / 1000).toFixed(1)}k` : '—'}
              </div>
              {expanded.oi > 0 && (
                <div className={`text-[9px] font-mono mt-0.5 ${expanded.oiChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {expanded.oiChangePct >= 0 ? '+' : ''}{expanded.oiChangePct.toFixed(1)}%
                </div>
              )}
            </div>
            <div className="rounded-xl bg-black/35 border border-slate-800 p-2.5">
              <div className="text-[9px] text-slate-500 uppercase">Buildup</div>
              <div className="text-xs font-bold text-emerald-300 leading-tight">{expanded.buildup}</div>
            </div>
            <div className="rounded-xl bg-black/35 border border-slate-800 p-2.5">
              <div className="text-[9px] text-slate-500 uppercase">Sector</div>
              <div className="text-sm font-bold text-slate-200">{selectedSector?.name}</div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => openChart({ name: expanded.name, symbol: expanded.symbol })}
              className="px-4 py-2 rounded-xl bg-emerald-500/20 border border-emerald-500/45 text-emerald-300 text-xs font-bold uppercase tracking-wide hover:bg-emerald-500/30"
            >
              Open Chart (OB / FVG)
            </button>
            <button
              type="button"
              onClick={() => setExpandedSymbol(null)}
              className="px-4 py-2 rounded-xl bg-slate-800/80 border border-slate-700 text-slate-300 text-xs font-bold uppercase tracking-wide"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default OrderFlowTab;
