/**
 * ORDER FLOW — sector liquidity flow (order-block style SVG)
 * Port of smooth sector/stock paths + left ranks + fan-out stock list.
 * Data: Upstox quotes + intraday 30m candle bootstrap for wavy session paths.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, ArrowUpRight } from 'lucide-react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { useMarketStore, Quote } from '../store/useMarketStore';

type Snap = { t: number; pct: number };

const stockHistory = new Map<string, Snap[]>();
const bootstrapped = new Set<string>();
const MAX_POINTS = 120;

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
  if (last && now - last.t < 2500 && Math.abs(last.pct - pct) < 0.03) {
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

function equityKey(symbol: string) {
  return `NSE_EQ|${symbol}`;
}

async function fetchIntradayPath(symbol: string, token: string): Promise<Snap[]> {
  const encodedKey = encodeURIComponent(equityKey(symbol));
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
  const sorted = [...raw].sort(
    (a, b) => new Date(a[0]).getTime() - new Date(b[0]).getTime()
  );
  const dayOpen = Number(sorted[0][1]) || Number(sorted[0][4]);
  if (!(dayOpen > 0)) return [];
  return sorted
    .map((c) => {
      const close = Number(c[4]);
      const t = new Date(c[0]).getTime();
      return { t, pct: ((close - dayOpen) / dayOpen) * 100 };
    })
    .filter((p) => Number.isFinite(p.pct));
}

/** Smooth cubic path like order-block SectorFlow */
function smooth(pts: [number, number][]) {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const mx = (x0 + x1) / 2;
    d += ` C${mx},${y0} ${mx},${y1} ${x1},${y1}`;
  }
  return d;
}

function minuteLabel(t: number) {
  return new Date(t).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  });
}

function StockLogo({ symbol, size = 22 }: { symbol: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span
        style={{ width: size, height: size, fontSize: size * 0.42 }}
        className="rounded bg-slate-800 text-emerald-300 font-black flex items-center justify-center shrink-0 border border-slate-700"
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
      className="rounded bg-slate-900 object-contain border border-slate-700 shrink-0"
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
  quote: Quote;
};

export const OrderFlowTab: React.FC = () => {
  const quotes = useMarketStore((s) => s.quotes);
  const settings = useMarketStore((s) => s.settings);
  const openChart = useMarketStore((s) => s.openChart);

  const [selectedSector, setSelectedSector] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [bootStatus, setBootStatus] = useState('Loading session paths…');
  const detailRef = useRef<HTMLDivElement>(null);
  const bootOnce = useRef(false);

  useEffect(() => {
    if (selectedSector) {
      detailRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
    }
  }, [selectedSector]);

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
          quote: q,
        });
      }
    }
    return out;
  }, [quotes, tick]);

  // Bootstrap session paths
  useEffect(() => {
    if (bootOnce.current) return;
    if (allStocks.length < 5) return;
    const token =
      settings?.accessToken ||
      (import.meta as any).env?.VITE_UPSTOX_ACCESS_TOKEN ||
      '';
    if (!token) {
      setBootStatus('Token missing — paths from live only');
      return;
    }
    bootOnce.current = true;
    const top = [...allStocks]
      .sort((a, b) => Math.abs(b.cum) - Math.abs(a.cum))
      .slice(0, 64);
    let cancelled = false;
    (async () => {
      setBootStatus(`Paths 0/${top.length}`);
      let done = 0;
      const queue = [...top];
      const worker = async () => {
        while (queue.length && !cancelled) {
          const st = queue.shift();
          if (!st || bootstrapped.has(st.symbol)) {
            done++;
            continue;
          }
          try {
            const pts = await fetchIntradayPath(st.symbol, token);
            if (pts.length >= 2) {
              pts.push({ t: Date.now(), pct: st.cum });
              setHistory(st.symbol, pts);
            } else {
              setHistory(st.symbol, [
                { t: Date.now() - 6 * 3600 * 1000, pct: 0 },
                { t: Date.now(), pct: st.cum },
              ]);
            }
          } catch {
            /* ignore */
          }
          done++;
          if (done % 5 === 0 || done === top.length) {
            setBootStatus(`Paths ${done}/${top.length}`);
            setTick((x) => x + 1);
          }
          await new Promise((r) => setTimeout(r, 100));
        }
      };
      await Promise.all([worker(), worker(), worker(), worker(), worker()]);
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

  useEffect(() => {
    const id = window.setInterval(() => {
      for (const s of allStocks) appendSnap(s.symbol, s.cum);
      setTick((x) => x + 1);
    }, 3000);
    return () => clearInterval(id);
  }, [allStocks]);

  /** Align all histories to common sample count (like candle idx step) */
  const chartData = useMemo(() => {
    const N = 48; // sample slots across session
    let tMin = Infinity;
    let tMax = -Infinity;
    stockHistory.forEach((arr) => {
      for (const p of arr) {
        tMin = Math.min(tMin, p.t);
        tMax = Math.max(tMax, p.t);
      }
    });
    if (!Number.isFinite(tMin) || tMax <= tMin) {
      tMin = Date.now() - 6 * 3600 * 1000;
      tMax = Date.now();
    }

    const sampleAt = (arr: Snap[], j: number): number => {
      if (!arr.length) return 0;
      const target = tMin + (j / Math.max(1, N - 1)) * (tMax - tMin);
      // nearest
      let best = arr[0];
      let bestD = Math.abs(arr[0].t - target);
      for (const p of arr) {
        const d = Math.abs(p.t - target);
        if (d < bestD) {
          bestD = d;
          best = p;
        }
      }
      return best.pct;
    };

    const stockLines = allStocks.map((s) => {
      const hist = stockHistory.get(s.symbol) || [
        { t: tMin, pct: 0 },
        { t: tMax, pct: s.cum },
      ];
      const pts = Array.from({ length: N }, (_, j) => sampleAt(hist, j));
      // force last = live
      pts[pts.length - 1] = s.cum;
      return { symbol: s.symbol, sectorId: s.sectorId, up: s.cum >= 0, pts };
    });

    const sectors = INITIAL_SECTORS_DATA.map((sec) => {
      const members = stockLines.filter((l) => l.sectorId === sec.id);
      const pts = Array.from({ length: N }, (_, j) => {
        if (!members.length) return 0;
        return members.reduce((a, m) => a + m.pts[j], 0) / members.length;
      });
      const last = pts[pts.length - 1] ?? 0;
      return {
        id: sec.id,
        sec: sec.name,
        pts,
        last,
        count: members.length,
      };
    }).sort((a, b) => b.last - a.last);

    return { N, stockLines, sectors, tMin, tMax };
  }, [allStocks, tick]);

  const W = 1000;
  const H = 560;
  const maxAbs =
    Math.max(
      0.5,
      ...chartData.sectors.map((s) => Math.abs(s.last)),
      ...chartData.stockLines.map((l) => Math.abs(l.pts.at(-1) ?? 0))
    ) * 1.05;

  const y = (v: number) =>
    H / 2 - Math.max(-1, Math.min(1, v / maxAbs)) * (H / 2 - 12);
  const x = (j: number) => (j / Math.max(1, chartData.N - 1)) * W;

  const lead = chartData.sectors[0];
  const lag = chartData.sectors.at(-1);

  const selectedStocks = useMemo(() => {
    if (!selectedSector) return [];
    return allStocks
      .filter((s) => s.sectorId === selectedSector)
      .sort((a, b) => b.cum - a.cum);
  }, [allStocks, selectedSector]);

  const bullCount = allStocks.filter((s) => s.cum >= 0).length;
  const bearCount = allStocks.length - bullCount;

  return (
    <div className="font-mono text-slate-200">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 px-0.5">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          <span className="text-sm font-black uppercase tracking-[0.14em] text-white">
            Order Flow
          </span>
          <span className="text-[10px] text-slate-500">
            {bootStatus || 'SECTOR LIQUIDITY · 09:15 BASELINE'}
          </span>
        </div>
        <div className="flex items-center gap-3 text-[11px] font-bold">
          <span className="text-emerald-400">▲ BULL {bullCount}</span>
          <span className="text-rose-400">▼ BEAR {bearCount}</span>
        </div>
      </div>

      {/* Main chart card */}
      <div className="flex h-[min(600px,70vh)] flex-col rounded-xl border border-slate-700/80 bg-[#0a0f18]/90 p-2 shadow-[inset_0_0_40px_rgba(16,185,129,0.04)]">
        <div className="flex items-center justify-between text-[10px] text-slate-500 px-1">
          <span>
            LAGGING{' '}
            <b className="text-rose-400">
              {lag?.sec} {lag ? `${lag.last.toFixed(2)}%` : ''}
            </b>
          </span>
          <span className="hidden text-slate-400 sm:inline">
            SECTOR LIQUIDITY FLOW · OPEN BASELINE
          </span>
          <span>
            LEADING{' '}
            <b className="text-emerald-400">
              {lead?.sec}{' '}
              {lead ? `${lead.last >= 0 ? '+' : ''}${lead.last.toFixed(2)}%` : ''}
            </b>
          </span>
        </div>

        <div className="relative mt-2 flex min-h-0 flex-1 gap-2">
          {/* Left sector ranks */}
          <div className="z-10 flex w-[7.5rem] sm:w-36 shrink-0 flex-col justify-between gap-0.5 overflow-y-auto sp-scroll">
            {chartData.sectors.map((s) => {
              const active = selectedSector === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    setSelectedSector(active ? null : s.id)
                  }
                  className={`block h-auto w-full rounded-md border px-1.5 py-1 text-left transition-colors ${
                    active
                      ? 'border-emerald-500/50 bg-emerald-500/15'
                      : 'border-slate-700/60 bg-[#0c121c]/80 hover:border-slate-500'
                  }`}
                >
                  <div className="flex justify-between gap-1 text-[9px]">
                    <span className="truncate text-slate-300">
                      {s.sec}{' '}
                      <span className="text-slate-600">({s.count})</span>
                    </span>
                    <span
                      className={
                        s.last >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }
                    >
                      {s.last >= 0 ? '+' : ''}
                      {s.last.toFixed(2)}%
                    </span>
                  </div>
                  <div className="mt-0.5 h-[2px] bg-slate-800">
                    <div
                      className={
                        s.last >= 0 ? 'h-full bg-emerald-500' : 'h-full bg-rose-500'
                      }
                      style={{
                        width: `${Math.min(100, (Math.abs(s.last) / maxAbs) * 70)}%`,
                      }}
                    />
                  </div>
                </button>
              );
            })}
          </div>

          {/* SVG paths */}
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            className="min-w-0 flex-1 rounded-md bg-[#070b12]"
          >
            {/* zero line */}
            <line
              x1={0}
              x2={W}
              y1={H / 2}
              y2={H / 2}
              stroke="#64748b"
              strokeOpacity={0.45}
              strokeWidth={1}
              strokeDasharray="4 4"
              vectorEffect="non-scaling-stroke"
            />
            {/* faint stock spaghetti */}
            {chartData.stockLines.map((l) => (
              <path
                key={l.symbol}
                d={smooth(l.pts.map((v, j) => [x(j), y(v)] as [number, number]))}
                fill="none"
                stroke={l.up ? '#34d399' : '#fb7185'}
                strokeOpacity={
                  selectedSector && l.sectorId !== selectedSector ? 0.06 : 0.14
                }
                strokeWidth={0.7}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {/* bold sector lines */}
            {chartData.sectors.map((s) => (
              <path
                key={s.id}
                d={smooth(s.pts.map((v, j) => [x(j), y(v)] as [number, number]))}
                fill="none"
                stroke={s.last >= 0 ? '#10b981' : '#f43f5e'}
                strokeOpacity={
                  selectedSector && selectedSector !== s.id ? 0.12 : 1
                }
                strokeWidth={selectedSector === s.id ? 3.2 : 1.9}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {/* end dots */}
            {chartData.sectors.map((s) => (
              <circle
                key={`d-${s.id}`}
                cx={x(chartData.N - 1)}
                cy={y(s.last)}
                r={selectedSector === s.id ? 5 : 3.5}
                fill={s.last >= 0 ? '#10b981' : '#f43f5e'}
                opacity={selectedSector && selectedSector !== s.id ? 0.25 : 1}
              />
            ))}
          </svg>
        </div>

        <div className="ml-[7.5rem] sm:ml-36 flex justify-between pl-2 pt-1 text-[9px] text-slate-500">
          <span>{minuteLabel(chartData.tMin)}</span>
          <span>{minuteLabel((chartData.tMin + chartData.tMax) / 2)}</span>
          <span>{minuteLabel(chartData.tMax)}</span>
        </div>
      </div>

      {/* Fan + stocks when sector selected */}
      {selectedSector && (
        <div ref={detailRef} className="mt-3 border-t border-slate-800 pt-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold text-white">
              {chartData.sectors.find((s) => s.id === selectedSector)?.sec ||
                'Sector'}{' '}
              · {selectedStocks.length} stocks
            </h2>
            <div className="flex items-center gap-3">
              <span className="text-[10px] text-emerald-400">
                {selectedStocks.filter((s) => s.cum >= 0).length} bullish
              </span>
              <span className="text-[10px] text-rose-400">
                {selectedStocks.filter((s) => s.cum < 0).length} bearish
              </span>
              <button
                type="button"
                aria-label="Close sector stocks"
                onClick={() => setSelectedSector(null)}
                className="p-1.5 rounded-md border border-slate-700 text-slate-400 hover:text-white"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-[52px_minmax(0,1fr)] sm:grid-cols-[100px_minmax(0,1fr)]">
            {/* Fan lines */}
            <svg
              viewBox={`0 0 100 ${Math.max(54, selectedStocks.length * 54)}`}
              preserveAspectRatio="none"
              className="h-full w-full"
              aria-hidden
            >
              {selectedStocks.map((stock, index) => {
                const end = index * 54 + 27;
                const h = Math.max(54, selectedStocks.length * 54);
                return (
                  <path
                    key={stock.symbol}
                    d={`M0,${h / 2} C45,${h / 2} 55,${end} 100,${end}`}
                    fill="none"
                    stroke={stock.cum >= 0 ? '#10b981' : '#f43f5e'}
                    strokeWidth={1.5}
                    strokeOpacity={0.65}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
              <circle
                cx={2}
                cy={Math.max(54, selectedStocks.length * 54) / 2}
                r={3}
                className="fill-emerald-400"
              />
            </svg>

            <div>
              {selectedStocks.map((stock) => {
                const up = stock.cum >= 0;
                return (
                  <div key={stock.symbol} className="flex h-[54px] items-center">
                    <button
                      type="button"
                      onClick={() =>
                        openChart({ name: stock.name, symbol: stock.symbol })
                      }
                      className={`h-12 w-full flex items-center justify-between gap-2 rounded-md px-2 text-left border transition-colors ${
                        up
                          ? 'border-emerald-500/30 bg-emerald-500/10 hover:border-emerald-400'
                          : 'border-rose-500/30 bg-rose-500/10 hover:border-rose-400'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <StockLogo symbol={stock.symbol} size={22} />
                        <span className="truncate text-[11px] font-bold text-white">
                          {stock.symbol}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <span className="text-right">
                          <span className="block text-[10px] text-slate-200">
                            ₹{stock.ltp.toFixed(1)}
                          </span>
                          <span
                            className={`block text-[10px] font-bold ${
                              up ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {up ? '+' : ''}
                            {stock.cum.toFixed(2)}%
                          </span>
                        </span>
                        <ArrowUpRight size={14} className="text-slate-500" />
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default OrderFlowTab;
