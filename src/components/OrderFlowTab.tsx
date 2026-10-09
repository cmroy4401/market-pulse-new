/**
 * ORDER FLOW — order-block style liquidity map (light theme)
 * Intraday cumulative % from day open · full-width paths · right stock grid · detail modal
 * Data: Upstox live quotes only
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { useMarketStore, Quote } from '../store/useMarketStore';

type Snap = { t: number; pct: number };

const stockHistory = new Map<string, Snap[]>();
const MAX_POINTS = 180;
const SAMPLE_MS = 2500;

function pushSnap(key: string, pct: number) {
  const arr = stockHistory.get(key) || [];
  const now = Date.now();
  const last = arr[arr.length - 1];
  if (last && now - last.t < 1500 && Math.abs(last.pct - pct) < 0.01) return;
  arr.push({ t: now, pct });
  while (arr.length > MAX_POINTS) arr.shift();
  stockHistory.set(key, arr);
}

/** Cumulative % from today's open (fallback prevClose) */
function cumPct(q: Quote): number | null {
  if (!q || !(q.ltp > 0)) return null;
  const base = q.open > 0 ? q.open : q.prevClose > 0 ? q.prevClose : 0;
  if (!(base > 0)) return q.changePct ?? null;
  return ((q.ltp - base) / base) * 100;
}

function buildupLabel(q: Quote | undefined): string {
  if (!q || !(q.ltp > 0)) return '—';
  const oi = q.oi || 0;
  const oiCh = q.oiChangePct || 0;
  const px = q.changePct || 0;
  if (oi > 0 && Math.abs(oiCh) >= 0.4) {
    if (px > 0 && oiCh > 0) return 'LONG BUILD-UP';
    if (px < 0 && oiCh > 0) return 'SHORT BUILD-UP';
    if (px > 0 && oiCh < 0) return 'SHORT COVERING';
    if (px < 0 && oiCh < 0) return 'LONG UNWINDING';
  }
  if (px > 1.5) return 'STRONG BUYING';
  if (px < -1.5) return 'STRONG SELLING';
  if (px > 0.4) return 'BUYING';
  if (px < -0.4) return 'SELLING';
  return 'NEUTRAL';
}

/** Pivot-style S/R from day range */
function levelsFromQuote(q: Quote) {
  const high = q.high || q.ltp;
  const low = q.low || q.ltp;
  const open = q.open || q.prevClose || q.ltp;
  const mid = (high + low) / 2;
  const range = Math.max(high - low, q.ltp * 0.004);
  return {
    r1: high,
    r2: high + range * 0.5,
    s1: low,
    s2: low - range * 0.5,
    z: open,
    obHigh: mid + range * 0.35,
    obLow: mid - range * 0.35,
    vwap: q.vwap || mid,
  };
}

function StockLogo({ symbol, size = 22 }: { symbol: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span
        style={{ width: size, height: size, fontSize: size * 0.45 }}
        className="rounded bg-slate-200 text-slate-600 font-black flex items-center justify-center shrink-0"
      >
        {(symbol || '?')[0]}
      </span>
    );
  }
  return (
    <img
      src={`https://images.financialmodelingprep.com/symbol/${symbol}.png`}
      alt=""
      style={{ width: size, height: size }}
      className="rounded bg-white object-contain border border-slate-200 shrink-0"
      onError={() => setFailed(true)}
    />
  );
}

type LiveStock = {
  symbol: string;
  name: string;
  sectorId: string;
  sectorName: string;
  ltp: number;
  cum: number;
  changePct: number;
  vwap: number;
  oi: number;
  oiChangePct: number;
  open: number;
  high: number;
  low: number;
  buildup: string;
  quote: Quote;
};

export const OrderFlowTab: React.FC = () => {
  const quotes = useMarketStore((s) => s.quotes);
  const openChart = useMarketStore((s) => s.openChart);

  const [selectedSectorId, setSelectedSectorId] = useState<string | null>(null);
  const [modalSym, setModalSym] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [hoverSym, setHoverSym] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  // All live stocks with cumulative %
  const allStocks: LiveStock[] = useMemo(() => {
    const out: LiveStock[] = [];
    for (const sec of INITIAL_SECTORS_DATA) {
      for (const st of sec.stocks) {
        const q = quotes[st.symbol];
        if (!q || !(q.ltp > 0)) continue;
        const cum = cumPct(q);
        if (cum == null || !Number.isFinite(cum)) continue;
        out.push({
          symbol: st.symbol,
          name: st.name,
          sectorId: sec.id,
          sectorName: sec.name,
          ltp: q.ltp,
          cum,
          changePct: q.changePct ?? cum,
          vwap: q.vwap || 0,
          oi: q.oi || 0,
          oiChangePct: q.oiChangePct || 0,
          open: q.open || q.prevClose || 0,
          high: q.high || q.ltp,
          low: q.low || q.ltp,
          buildup: buildupLabel(q),
          quote: q,
        });
      }
    }
    return out;
  }, [quotes, tick]);

  const sectorRows = useMemo(() => {
    return INITIAL_SECTORS_DATA.map((sec) => {
      const members = allStocks.filter((s) => s.sectorId === sec.id);
      const avg =
        members.length > 0
          ? members.reduce((a, b) => a + b.cum, 0) / members.length
          : null;
      return {
        id: sec.id,
        name: sec.name,
        avg,
        count: members.length,
        adv: members.filter((m) => m.cum > 0).length,
        dec: members.filter((m) => m.cum < 0).length,
      };
    }).sort((a, b) => (b.avg ?? -999) - (a.avg ?? -999));
  }, [allStocks]);

  const bullCount = allStocks.filter((s) => s.cum > 0).length;
  const bearCount = allStocks.filter((s) => s.cum < 0).length;

  // Sample history
  useEffect(() => {
    const sample = () => {
      for (const sec of INITIAL_SECTORS_DATA) {
        for (const st of sec.stocks) {
          const q = quotes[st.symbol];
          if (!q || !(q.ltp > 0)) continue;
          const c = cumPct(q);
          if (c != null && Number.isFinite(c)) pushSnap(st.symbol, c);
        }
      }
      setTick((x) => x + 1);
    };
    sample();
    const id = window.setInterval(sample, SAMPLE_MS);
    return () => clearInterval(id);
  }, [quotes]);

  const focusStocks = useMemo(() => {
    let list = allStocks;
    if (selectedSectorId) {
      list = list.filter((s) => s.sectorId === selectedSectorId);
    }
    return [...list].sort((a, b) => b.cum - a.cum);
  }, [allStocks, selectedSectorId]);

  // Right grid: top bulls + top bears (or sector members)
  const gridCards = useMemo(() => {
    if (selectedSectorId) {
      return focusStocks.slice(0, 40);
    }
    const bulls = [...allStocks].filter((s) => s.cum > 0).sort((a, b) => b.cum - a.cum).slice(0, 24);
    const bears = [...allStocks].filter((s) => s.cum < 0).sort((a, b) => a.cum - b.cum).slice(0, 24);
    // interleave visual: show bears+bulls mixed by |move|
    return [...bulls, ...bears].sort((a, b) => Math.abs(b.cum) - Math.abs(a.cum)).slice(0, 48);
  }, [allStocks, focusStocks, selectedSectorId]);

  const modalStock = modalSym
    ? allStocks.find((s) => s.symbol === modalSym) || null
    : null;

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (w < 50 || h < 50) return;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // LIGHT theme bg
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, w, h);

    const leftPad = 88;
    const rightPad = 28;
    const topPad = 28;
    const botPad = 28;
    const plotW = w - leftPad - rightPad;
    const plotH = h - topPad - botPad;
    const zeroY = topPad + plotH * 0.5;

    // scale
    let maxAbs = 1.2;
    stockHistory.forEach((arr) => {
      for (const p of arr) maxAbs = Math.max(maxAbs, Math.abs(p.pct));
    });
    for (const s of allStocks) maxAbs = Math.max(maxAbs, Math.abs(s.cum));
    maxAbs = Math.max(maxAbs * 1.12, 1.2);

    const yFor = (pct: number) => zeroY - (pct / maxAbs) * (plotH * 0.48);
    const xFor = (i: number, n: number) =>
      leftPad + (i / Math.max(1, n - 1)) * plotW;

    // horizontal grid
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    for (let g = -4; g <= 4; g++) {
      const pct = (g / 4) * maxAbs;
      const y = yFor(pct);
      ctx.beginPath();
      ctx.moveTo(leftPad, y);
      ctx.lineTo(w - rightPad, y);
      ctx.stroke();
      ctx.fillStyle = '#94a3b8';
      ctx.font = '9px ui-monospace, monospace';
      ctx.fillText(`${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`, 4, y + 3);
    }

    // zero line
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(leftPad, zeroY);
    ctx.lineTo(w - rightPad, zeroY);
    ctx.stroke();
    ctx.setLineDash([]);

    // green / red wash
    const gradUp = ctx.createLinearGradient(0, topPad, 0, zeroY);
    gradUp.addColorStop(0, 'rgba(16,185,129,0.06)');
    gradUp.addColorStop(1, 'rgba(16,185,129,0)');
    ctx.fillStyle = gradUp;
    ctx.fillRect(leftPad, topPad, plotW, zeroY - topPad);

    const gradDn = ctx.createLinearGradient(0, zeroY, 0, topPad + plotH);
    gradDn.addColorStop(0, 'rgba(244,63,94,0)');
    gradDn.addColorStop(1, 'rgba(244,63,94,0.07)');
    ctx.fillStyle = gradDn;
    ctx.fillRect(leftPad, zeroY, plotW, topPad + plotH - zeroY);

    // sector labels left
    ctx.font = 'bold 9px system-ui, sans-serif';
    sectorRows.forEach((sec) => {
      if (sec.avg == null) return;
      const y = yFor(sec.avg);
      const active = selectedSectorId === sec.id;
      ctx.fillStyle = active ? '#0f172a' : '#64748b';
      ctx.fillText(sec.name.slice(0, 12), 4, y + 3);
      // tick
      ctx.strokeStyle = sec.avg >= 0 ? '#10b981' : '#f43f5e';
      ctx.beginPath();
      ctx.moveTo(leftPad - 6, y);
      ctx.lineTo(leftPad, y);
      ctx.stroke();
    });

    // draw all stock paths (dense spaghetti)
    const drawPath = (
      hist: Snap[],
      color: string,
      lw: number,
      alpha: number
    ) => {
      if (hist.length < 2) return;
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      hist.forEach((p, i) => {
        const x = xFor(i, hist.length);
        const y = yFor(p.pct);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.globalAlpha = 1;
    };

    // faint all
    stockHistory.forEach((hist, sym) => {
      if (hist.length < 2) return;
      if (selectedSectorId) {
        const st = allStocks.find((s) => s.symbol === sym);
        if (!st || st.sectorId !== selectedSectorId) {
          drawPath(
            hist,
            hist[hist.length - 1].pct >= 0 ? '#86efac' : '#fda4af',
            0.7,
            0.15
          );
          return;
        }
      }
      const last = hist[hist.length - 1].pct;
      const isH = hoverSym === sym;
      drawPath(
        hist,
        last >= 0 ? '#059669' : '#e11d48',
        isH ? 2.4 : selectedSectorId ? 1.4 : 0.85,
        isH ? 1 : selectedSectorId ? 0.85 : 0.35
      );
    });

    // fan endpoints at right: top movers
    const fanList = gridCards.slice(0, 36);
    fanList.forEach((st, idx) => {
      const hist = stockHistory.get(st.symbol);
      const lastPct = hist && hist.length ? hist[hist.length - 1].pct : st.cum;
      const y0 = yFor(lastPct);
      const y1 = topPad + ((idx + 0.5) / Math.max(fanList.length, 1)) * plotH;
      const x0 = w - rightPad;
      const x1 = w - 4;
      ctx.strokeStyle =
        lastPct >= 0 ? 'rgba(5,150,105,0.35)' : 'rgba(225,29,72,0.35)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(x0 - 8, y0);
      ctx.bezierCurveTo(x0 + 10, y0, x1 - 10, y1, x1, y1);
      ctx.stroke();
    });

    // time labels
    ctx.fillStyle = '#94a3b8';
    ctx.font = '9px ui-monospace, monospace';
    ctx.fillText('session paths →', leftPad + 4, h - 10);
    ctx.fillText('now', w - rightPad - 20, h - 10);

    // top labels
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 10px system-ui';
    const topSec = sectorRows[0];
    const botSec = sectorRows[sectorRows.length - 1];
    if (topSec?.avg != null) {
      ctx.fillStyle = topSec.avg >= 0 ? '#059669' : '#e11d48';
      ctx.fillText(
        `${topSec.name} ${topSec.avg >= 0 ? '+' : ''}${topSec.avg.toFixed(2)}%`,
        leftPad + 8,
        16
      );
    }
    if (botSec?.avg != null && botSec.id !== topSec?.id) {
      ctx.fillStyle = botSec.avg >= 0 ? '#059669' : '#e11d48';
      ctx.fillText(
        `${botSec.name} ${botSec.avg >= 0 ? '+' : ''}${botSec.avg.toFixed(2)}%`,
        leftPad + 160,
        16
      );
    }
  }, [
    allStocks,
    sectorRows,
    selectedSectorId,
    hoverSym,
    gridCards,
    tick,
  ]);

  useEffect(() => {
    draw();
    const ro = new ResizeObserver(() => draw());
    if (wrapRef.current) ro.observe(wrapRef.current);
    window.addEventListener('resize', draw);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', draw);
    };
  }, [draw]);

  return (
    <div className="rounded-xl bg-[#f1f5f9] text-slate-900 -mx-1 md:-mx-2 overflow-hidden border border-slate-200 shadow-sm">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 bg-white border-b border-slate-200">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          <span className="text-sm font-black uppercase tracking-[0.14em] text-slate-800">
            Order Flow
          </span>
          <span className="text-[10px] text-slate-400 font-medium hidden sm:inline">
            cumulative from open · light map
          </span>
        </div>
        <div className="flex items-center gap-3 text-xs font-bold font-mono">
          <span className="text-emerald-600">
            ▲ BULLISH <span className="text-base">{bullCount}</span>
          </span>
          <span className="text-rose-600">
            ▼ BEARISH <span className="text-base">{bearCount}</span>
          </span>
          <button
            type="button"
            onClick={() => setSelectedSectorId(null)}
            className={`text-[10px] px-2 py-1 rounded-full border ${
              !selectedSectorId
                ? 'bg-slate-800 text-white border-slate-800'
                : 'bg-white text-slate-500 border-slate-200'
            }`}
          >
            ALL
          </button>
        </div>
      </div>

      {/* Sector chips */}
      <div className="flex gap-1 overflow-x-auto px-2 py-1.5 bg-white border-b border-slate-100 scrollbar-hide">
        {sectorRows.map((sec) => {
          const active = selectedSectorId === sec.id;
          const up = (sec.avg ?? 0) >= 0;
          return (
            <button
              key={sec.id}
              type="button"
              onClick={() =>
                setSelectedSectorId(active ? null : sec.id)
              }
              className={`shrink-0 px-2.5 py-1 rounded-full text-[10px] font-bold border transition-all ${
                active
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-400'
              }`}
            >
              {sec.name}{' '}
              <span className={up ? 'text-emerald-500' : 'text-rose-500'}>
                {sec.avg != null
                  ? `${up ? '+' : ''}${sec.avg.toFixed(2)}%`
                  : '--'}
              </span>
            </button>
          );
        })}
      </div>

      {/* Chart + cards */}
      <div className="flex flex-col lg:flex-row min-h-[420px] lg:min-h-[520px]">
        {/* Canvas */}
        <div
          ref={wrapRef}
          className="relative flex-1 min-h-[280px] lg:min-h-[520px] bg-[#f8fafc] border-b lg:border-b-0 lg:border-r border-slate-200"
        >
          <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />
          {stockHistory.size < 8 && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="bg-white/90 border border-slate-200 rounded-xl px-4 py-3 text-center shadow-sm">
                <div className="text-xs font-bold text-slate-600">
                  Building session paths…
                </div>
                <div className="text-[10px] text-slate-400 mt-1">
                  ~1–2 min live ticks → dense spaghetti
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right stock grid */}
        <div className="lg:w-[340px] xl:w-[380px] bg-white overflow-y-auto max-h-[420px] lg:max-h-[520px] sp-scroll">
          <div className="sticky top-0 z-10 px-2.5 py-1.5 bg-white border-b border-slate-100 flex justify-between text-[10px] font-bold uppercase tracking-wider text-slate-400">
            <span>{selectedSectorId ? 'Sector stocks' : 'Top movers'}</span>
            <span>{gridCards.length}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-1 p-1.5">
            {gridCards.map((st) => {
              const up = st.cum >= 0;
              const isH = hoverSym === st.symbol;
              return (
                <button
                  key={st.symbol}
                  type="button"
                  onMouseEnter={() => setHoverSym(st.symbol)}
                  onMouseLeave={() => setHoverSym(null)}
                  onClick={() => setModalSym(st.symbol)}
                  className={`text-left rounded-lg border px-2 py-1.5 transition-all ${
                    isH
                      ? 'border-slate-400 bg-slate-50 shadow-sm'
                      : 'border-slate-100 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <StockLogo symbol={st.symbol} size={20} />
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold text-slate-800 truncate">
                          {st.symbol}
                        </div>
                        <div
                          className={`text-[8px] font-bold uppercase tracking-wide ${
                            up ? 'text-emerald-600' : 'text-rose-600'
                          }`}
                        >
                          {st.buildup}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`text-[11px] font-mono font-bold ${
                          up ? 'text-emerald-600' : 'text-rose-600'
                        }`}
                      >
                        {up ? '+' : ''}
                        {st.cum.toFixed(2)}%
                      </div>
                      <div className="text-[9px] font-mono text-slate-400">
                        {st.ltp.toFixed(1)}
                      </div>
                    </div>
                  </div>
                  {/* mini strength bar */}
                  <div className="mt-1 h-1 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        up ? 'bg-emerald-400' : 'bg-rose-400'
                      }`}
                      style={{
                        width: `${Math.min(100, Math.abs(st.cum) * 12)}%`,
                      }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Detail modal */}
      {modalStock && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-3 bg-black/40"
          onClick={() => setModalSym(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {(() => {
              const lv = levelsFromQuote(modalStock.quote);
              const up = modalStock.cum >= 0;
              return (
                <>
                  <div className="px-4 py-3 border-b border-slate-100 flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <StockLogo symbol={modalStock.symbol} size={36} />
                      <div>
                        <div className="text-lg font-black text-slate-900">
                          {modalStock.symbol}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {modalStock.name} · {modalStock.sectorName}
                        </div>
                        <div
                          className={`text-[10px] font-bold uppercase mt-0.5 ${
                            up ? 'text-emerald-600' : 'text-rose-600'
                          }`}
                        >
                          {modalStock.buildup}
                        </div>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-xl font-mono font-black text-slate-900">
                        ₹{modalStock.ltp.toFixed(2)}
                      </div>
                      <div
                        className={`text-sm font-mono font-bold ${
                          up ? 'text-emerald-600' : 'text-rose-600'
                        }`}
                      >
                        {up ? '+' : ''}
                        {modalStock.cum.toFixed(2)}%
                      </div>
                    </div>
                  </div>

                  <div className="px-4 py-3 grid grid-cols-2 gap-2 text-[11px]">
                    <div className="rounded-xl bg-slate-50 border border-slate-100 p-2.5">
                      <div className="text-slate-400 text-[9px] uppercase">
                        VWAP
                      </div>
                      <div className="font-mono font-bold text-cyan-700">
                        {lv.vwap.toFixed(2)}
                      </div>
                      <div className="text-[9px] text-slate-400 mt-0.5">
                        {modalStock.ltp < lv.vwap ? '▼ below VWAP' : '▲ above VWAP'}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-100 p-2.5">
                      <div className="text-slate-400 text-[9px] uppercase">OI</div>
                      <div className="font-mono font-bold text-violet-700">
                        {modalStock.oi > 0
                          ? `${(modalStock.oi / 1000).toFixed(1)}k`
                          : '—'}
                      </div>
                      {modalStock.oi > 0 && (
                        <div
                          className={`text-[9px] font-mono mt-0.5 ${
                            modalStock.oiChangePct >= 0
                              ? 'text-emerald-600'
                              : 'text-rose-600'
                          }`}
                        >
                          {modalStock.oiChangePct >= 0 ? '+' : ''}
                          {modalStock.oiChangePct.toFixed(1)}%
                        </div>
                      )}
                    </div>
                    <div className="rounded-xl bg-rose-50 border border-rose-100 p-2.5">
                      <div className="text-rose-400 text-[9px] uppercase">
                        OB zone (day range)
                      </div>
                      <div className="font-mono font-bold text-rose-700 text-[12px]">
                        {lv.obLow.toFixed(1)} – {lv.obHigh.toFixed(1)}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-100 p-2.5">
                      <div className="text-slate-400 text-[9px] uppercase">
                        S1 / S2
                      </div>
                      <div className="font-mono font-bold text-slate-700 text-[12px]">
                        {lv.s1.toFixed(1)} / {lv.s2.toFixed(1)}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-100 p-2.5">
                      <div className="text-slate-400 text-[9px] uppercase">
                        R1 / R2
                      </div>
                      <div className="font-mono font-bold text-slate-700 text-[12px]">
                        {lv.r1.toFixed(1)} / {lv.r2.toFixed(1)}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-100 p-2.5">
                      <div className="text-slate-400 text-[9px] uppercase">
                        Open / Day
                      </div>
                      <div className="font-mono font-bold text-slate-700 text-[12px]">
                        {modalStock.open.toFixed(1)}
                      </div>
                      <div className="text-[9px] text-slate-400">
                        H {modalStock.high.toFixed(1)} · L {modalStock.low.toFixed(1)}
                      </div>
                    </div>
                  </div>

                  <div className="px-4 pb-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        openChart({
                          name: modalStock.name,
                          symbol: modalStock.symbol,
                        });
                        setModalSym(null);
                      }}
                      className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold uppercase tracking-wide"
                    >
                      Open Chart
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalSym(null)}
                      className="px-4 py-2 rounded-xl bg-slate-100 text-slate-600 text-xs font-bold uppercase tracking-wide"
                    >
                      Close
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
};

export default OrderFlowTab;
