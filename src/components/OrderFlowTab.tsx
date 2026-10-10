/**
 * ORDER FLOW — order-block style light liquidity map
 * Session paths from Upstox intraday candles (wavy) + live ticks
 * Right grid cards · detail modal (VWAP / OI / OB / S1-S2)
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { useMarketStore, Quote } from '../store/useMarketStore';

type Snap = { t: number; pct: number };

const stockHistory = new Map<string, Snap[]>();
const bootstrapped = new Set<string>();
const MAX_POINTS = 200;
const SAMPLE_MS = 3000;

function setHistory(key: string, points: Snap[]) {
  if (!points.length) return;
  const sorted = [...points].sort((a, b) => a.t - b.t);
  while (sorted.length > MAX_POINTS) sorted.shift();
  stockHistory.set(key, sorted);
  bootstrapped.add(key);
}

function appendSnap(key: string, pct: number) {
  const arr = stockHistory.get(key) || [];
  const now = Date.now();
  const last = arr[arr.length - 1];
  if (last && now - last.t < 2000 && Math.abs(last.pct - pct) < 0.02) {
    last.pct = pct;
    last.t = now;
    stockHistory.set(key, arr);
    return;
  }
  arr.push({ t: now, pct });
  while (arr.length > MAX_POINTS) arr.shift();
  stockHistory.set(key, arr);
}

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
    obHigh: mid + range * 0.35,
    obLow: mid - range * 0.35,
    vwap: q.vwap || mid,
  };
}

function equityKey(symbol: string) {
  return `NSE_EQ|${symbol}`;
}

async function fetchIntradayPath(
  symbol: string,
  token: string
): Promise<Snap[]> {
  const encodedKey = encodeURIComponent(equityKey(symbol));
  // 30minute = fewer points, full day shape, less API load
  const url = `https://api.upstox.com/v2/historical-candle/intraday/${encodedKey}/30minute`;
  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'Api-Version': '2.0',
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) return [];
  const json = await res.json();
  const raw: any[] = json?.data?.candles || [];
  if (!raw.length) return [];
  // candles: [ts, open, high, low, close, volume, oi?]
  const sorted = [...raw].sort(
    (a, b) => new Date(a[0]).getTime() - new Date(b[0]).getTime()
  );
  const dayOpen = Number(sorted[0][1]) || Number(sorted[0][4]);
  if (!(dayOpen > 0)) return [];
  const points: Snap[] = sorted.map((c) => {
    const close = Number(c[4]);
    const t = new Date(c[0]).getTime();
    const pct = ((close - dayOpen) / dayOpen) * 100;
    return { t, pct };
  });
  return points.filter((p) => Number.isFinite(p.pct));
}

function StockLogo({ symbol, size = 22 }: { symbol: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span
        style={{ width: size, height: size, fontSize: size * 0.42 }}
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
  const settings = useMarketStore((s) => s.settings);
  const openChart = useMarketStore((s) => s.openChart);

  const [selectedSectorId, setSelectedSectorId] = useState<string | null>(null);
  const [modalSym, setModalSym] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [hoverSym, setHoverSym] = useState<string | null>(null);
  const [bootStatus, setBootStatus] = useState('Loading session paths…');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const bootOnce = useRef(false);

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

  // Bootstrap wavy paths from Upstox intraday 30m candles
  useEffect(() => {
    if (bootOnce.current) return;
    if (allStocks.length < 5) return;
    const token =
      settings?.accessToken ||
      (import.meta as any).env?.VITE_UPSTOX_ACCESS_TOKEN ||
      '';
    if (!token) {
      setBootStatus('Token missing — live flat paths only');
      return;
    }
    bootOnce.current = true;

    const top = [...allStocks]
      .sort((a, b) => Math.abs(b.cum) - Math.abs(a.cum))
      .slice(0, 56);

    let cancelled = false;
    (async () => {
      setBootStatus(`Fetching paths 0/${top.length}…`);
      let done = 0;
      const queue = [...top];
      const workers = 5;
      const run = async () => {
        while (queue.length && !cancelled) {
          const st = queue.shift();
          if (!st) break;
          if (bootstrapped.has(st.symbol)) {
            done++;
            continue;
          }
          try {
            const pts = await fetchIntradayPath(st.symbol, token);
            if (pts.length >= 2) {
              // append current live point
              pts.push({ t: Date.now(), pct: st.cum });
              setHistory(st.symbol, pts);
            } else {
              // fallback: open→now 2-point (still better than nothing)
              const openPct = 0;
              setHistory(st.symbol, [
                { t: Date.now() - 6 * 3600 * 1000, pct: openPct },
                { t: Date.now(), pct: st.cum },
              ]);
            }
          } catch {
            /* ignore */
          }
          done++;
          if (done % 4 === 0 || done === top.length) {
            setBootStatus(`Fetching paths ${done}/${top.length}…`);
            setTick((x) => x + 1);
          }
          await new Promise((r) => setTimeout(r, 120));
        }
      };
      await Promise.all(Array.from({ length: workers }, () => run()));
      if (!cancelled) {
        setBootStatus('');
        setTick((x) => x + 1);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allStocks.length > 5, settings?.accessToken]);

  // Live append
  useEffect(() => {
    const sample = () => {
      for (const s of allStocks) {
        appendSnap(s.symbol, s.cum);
      }
      setTick((x) => x + 1);
    };
    const id = window.setInterval(sample, SAMPLE_MS);
    return () => clearInterval(id);
  }, [allStocks]);

  const focusStocks = useMemo(() => {
    let list = allStocks;
    if (selectedSectorId) list = list.filter((s) => s.sectorId === selectedSectorId);
    return [...list].sort((a, b) => b.cum - a.cum);
  }, [allStocks, selectedSectorId]);

  const gridCards = useMemo(() => {
    if (selectedSectorId) return focusStocks.slice(0, 40);
    const bulls = [...allStocks]
      .filter((s) => s.cum > 0)
      .sort((a, b) => b.cum - a.cum)
      .slice(0, 24);
    const bears = [...allStocks]
      .filter((s) => s.cum < 0)
      .sort((a, b) => a.cum - b.cum)
      .slice(0, 24);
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

    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, w, h);

    const leftPad = 78;
    const rightPad = 36;
    const topPad = 26;
    const botPad = 24;
    const plotW = w - leftPad - rightPad;
    const plotH = h - topPad - botPad;
    const zeroY = topPad + plotH * 0.5;

    let maxAbs = 1.5;
    let tMin = Infinity;
    let tMax = -Infinity;
    stockHistory.forEach((arr) => {
      for (const p of arr) {
        maxAbs = Math.max(maxAbs, Math.abs(p.pct));
        tMin = Math.min(tMin, p.t);
        tMax = Math.max(tMax, p.t);
      }
    });
    for (const s of allStocks) maxAbs = Math.max(maxAbs, Math.abs(s.cum));
    maxAbs = Math.max(maxAbs * 1.1, 1.5);
    if (!Number.isFinite(tMin) || tMax <= tMin) {
      tMin = Date.now() - 6 * 3600 * 1000;
      tMax = Date.now();
    }

    const yFor = (pct: number) => zeroY - (pct / maxAbs) * (plotH * 0.48);
    const xFor = (t: number) =>
      leftPad + ((t - tMin) / Math.max(1, tMax - tMin)) * plotW;

    // grid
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
      ctx.fillText(`${pct >= 0 ? '+' : ''}${pct.toFixed(1)}`, 4, y + 3);
    }

    ctx.strokeStyle = '#94a3b8';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(leftPad, zeroY);
    ctx.lineTo(w - rightPad, zeroY);
    ctx.stroke();
    ctx.setLineDash([]);

    // washes
    ctx.fillStyle = 'rgba(16,185,129,0.05)';
    ctx.fillRect(leftPad, topPad, plotW, zeroY - topPad);
    ctx.fillStyle = 'rgba(244,63,94,0.05)';
    ctx.fillRect(leftPad, zeroY, plotW, topPad + plotH - zeroY);

    // sector labels
    ctx.font = 'bold 9px system-ui, sans-serif';
    sectorRows.forEach((sec) => {
      if (sec.avg == null) return;
      const y = yFor(sec.avg);
      const active = selectedSectorId === sec.id;
      ctx.fillStyle = active ? '#0f172a' : '#64748b';
      ctx.fillText(sec.name.slice(0, 11), 2, y + 3);
    });

    const drawPath = (hist: Snap[], color: string, lw: number, alpha: number) => {
      if (hist.length < 2) return;
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      hist.forEach((p, i) => {
        const x = xFor(p.t);
        const y = yFor(p.pct);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.globalAlpha = 1;
    };

    // all paths
    stockHistory.forEach((hist, sym) => {
      if (hist.length < 2) return;
      const st = allStocks.find((s) => s.symbol === sym);
      if (selectedSectorId && st && st.sectorId !== selectedSectorId) {
        drawPath(
          hist,
          hist[hist.length - 1].pct >= 0 ? '#bbf7d0' : '#fecdd3',
          0.7,
          0.2
        );
        return;
      }
      const last = hist[hist.length - 1].pct;
      const isH = hoverSym === sym;
      drawPath(
        hist,
        last >= 0 ? '#059669' : '#e11d48',
        isH ? 2.6 : 1.15,
        isH ? 1 : selectedSectorId ? 0.9 : 0.45
      );
    });

    // fan to right
    const fanList = gridCards.slice(0, 32);
    fanList.forEach((st, idx) => {
      const hist = stockHistory.get(st.symbol);
      const lastPct = hist?.length ? hist[hist.length - 1].pct : st.cum;
      const y0 = yFor(lastPct);
      const y1 = topPad + ((idx + 0.5) / Math.max(fanList.length, 1)) * plotH;
      ctx.strokeStyle =
        lastPct >= 0 ? 'rgba(5,150,105,0.28)' : 'rgba(225,29,72,0.28)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(w - rightPad - 4, y0);
      ctx.bezierCurveTo(
        w - rightPad + 12,
        y0,
        w - 8,
        y1,
        w - 2,
        y1
      );
      ctx.stroke();
    });

    // time axis
    ctx.fillStyle = '#94a3b8';
    ctx.font = '9px ui-monospace, monospace';
    const midT = (tMin + tMax) / 2;
    const fmt = (t: number) =>
      new Date(t).toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: 'Asia/Kolkata',
      });
    ctx.fillText(fmt(tMin), leftPad, h - 8);
    ctx.fillText(fmt(midT), leftPad + plotW / 2 - 12, h - 8);
    ctx.fillText(fmt(tMax), w - rightPad - 28, h - 8);

    // header labels
    const topSec = sectorRows[0];
    const botSec = [...sectorRows].reverse().find((s) => s.avg != null);
    if (topSec?.avg != null) {
      ctx.fillStyle = topSec.avg >= 0 ? '#059669' : '#e11d48';
      ctx.font = 'bold 10px system-ui';
      ctx.fillText(
        `${topSec.name} ${topSec.avg >= 0 ? '+' : ''}${topSec.avg.toFixed(2)}%`,
        leftPad + 4,
        14
      );
    }
    if (botSec?.avg != null && botSec.id !== topSec?.id) {
      ctx.fillStyle = botSec.avg >= 0 ? '#059669' : '#e11d48';
      ctx.fillText(
        `${botSec.name} ${botSec.avg >= 0 ? '+' : ''}${botSec.avg.toFixed(2)}%`,
        leftPad + 140,
        14
      );
    }
  }, [allStocks, sectorRows, selectedSectorId, hoverSym, gridCards, tick]);

  useEffect(() => {
    draw();
    const ro = new ResizeObserver(() => draw());
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [draw]);

  return (
    <div className="rounded-xl bg-[#f1f5f9] text-slate-900 -mx-1 md:-mx-2 overflow-hidden border border-slate-200 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 bg-white border-b border-slate-200">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          <span className="text-sm font-black uppercase tracking-[0.14em] text-slate-800">
            Order Flow
          </span>
          {bootStatus ? (
            <span className="text-[10px] text-amber-600 font-medium">{bootStatus}</span>
          ) : (
            <span className="text-[10px] text-slate-400 font-medium hidden sm:inline">
              session paths · 30m candles
            </span>
          )}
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

      <div className="flex gap-1 overflow-x-auto px-2 py-1.5 bg-white border-b border-slate-100">
        {sectorRows.map((sec) => {
          const active = selectedSectorId === sec.id;
          const up = (sec.avg ?? 0) >= 0;
          return (
            <button
              key={sec.id}
              type="button"
              onClick={() => setSelectedSectorId(active ? null : sec.id)}
              className={`shrink-0 px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                active
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-600 border-slate-200'
              }`}
            >
              {sec.name}{' '}
              <span className={up ? 'text-emerald-500' : 'text-rose-500'}>
                {sec.avg != null ? `${up ? '+' : ''}${sec.avg.toFixed(2)}%` : '--'}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-col lg:flex-row min-h-[440px] lg:min-h-[540px]">
        <div
          ref={wrapRef}
          className="relative flex-1 min-h-[300px] lg:min-h-[540px] bg-[#f8fafc] border-b lg:border-b-0 lg:border-r border-slate-200"
        >
          <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />
        </div>

        <div className="lg:w-[360px] xl:w-[400px] bg-white overflow-y-auto max-h-[480px] lg:max-h-[540px] sp-scroll">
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
                    up
                      ? isH
                        ? 'bg-emerald-50 border-emerald-300'
                        : 'bg-emerald-50/40 border-emerald-100'
                      : isH
                        ? 'bg-rose-50 border-rose-300'
                        : 'bg-rose-50/40 border-rose-100'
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
                          className={`text-[8px] font-bold uppercase ${
                            up ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {st.buildup}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`text-[11px] font-mono font-bold ${
                          up ? 'text-emerald-700' : 'text-rose-700'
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
                  <div className="mt-1 h-1 rounded-full bg-white/80 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        up ? 'bg-emerald-500' : 'bg-rose-500'
                      }`}
                      style={{
                        width: `${Math.min(100, Math.abs(st.cum) * 10)}%`,
                      }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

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
                      <div className="text-slate-400 text-[9px] uppercase">VWAP</div>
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
                    </div>
                    <div className="rounded-xl bg-rose-50 border border-rose-100 p-2.5">
                      <div className="text-rose-400 text-[9px] uppercase">
                        OB zone
                      </div>
                      <div className="font-mono font-bold text-rose-700 text-[12px]">
                        {lv.obLow.toFixed(1)} – {lv.obHigh.toFixed(1)}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-100 p-2.5">
                      <div className="text-slate-400 text-[9px] uppercase">S1 / S2</div>
                      <div className="font-mono font-bold text-slate-700 text-[12px]">
                        {lv.s1.toFixed(1)} / {lv.s2.toFixed(1)}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-100 p-2.5">
                      <div className="text-slate-400 text-[9px] uppercase">R1 / R2</div>
                      <div className="font-mono font-bold text-slate-700 text-[12px]">
                        {lv.r1.toFixed(1)} / {lv.r2.toFixed(1)}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-100 p-2.5">
                      <div className="text-slate-400 text-[9px] uppercase">Open</div>
                      <div className="font-mono font-bold text-slate-700 text-[12px]">
                        {modalStock.open.toFixed(1)}
                      </div>
                      <div className="text-[9px] text-slate-400">
                        H {modalStock.high.toFixed(1)} · L {modalStock.low.toFixed(1)}
                      </div>
                    </div>
                  </div>
                  <div className="px-4 pb-4 flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        openChart({
                          name: modalStock.name,
                          symbol: modalStock.symbol,
                        });
                        setModalSym(null);
                      }}
                      className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold uppercase"
                    >
                      Open Chart
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalSym(null)}
                      className="px-4 py-2 rounded-xl bg-slate-100 text-slate-600 text-xs font-bold uppercase"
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
