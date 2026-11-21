/**
 * MarketSectorFlow — P1: sectors + fan chart + GATE + tiles/cards shell
 * Order Block / Order Flow style board. Data: useMarketStore (Upstox).
 */
import React, { useMemo, useState, useCallback, useRef, useEffect } from 'react';
import { useMarketStore } from '../../store/useMarketStore';
import { TRACKED_STOCKS } from '../../data/instruments';
import { INITIAL_SECTORS_DATA } from '../../data/sectorsData';
import { buildFlowModel, fmtPct, fmtPrice, type FlowStock, type FlowSide } from './flowModel';
import { FlowCanvas } from './FlowCanvas';

function MiniSpark({ pct, color }: { pct: number; color: string }) {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const t = i / 9;
    const n = Math.sin(i * 1.7 + pct) * 0.12 * Math.abs(pct);
    const v = pct * t + n * (1 - t);
    pts.push(`${(i / 9) * 36},${12 - (v / Math.max(Math.abs(pct), 0.5)) * 9}`);
  }
  return (
    <svg width="36" height="14" className="opacity-80">
      <polyline fill="none" stroke={color} strokeWidth="1.3" points={pts.join(' ')} />
    </svg>
  );
}

function SmallTile({
  item,
  active,
  onHover,
  onClick,
}: {
  item: FlowStock;
  active: boolean;
  onHover: (s: string | null) => void;
  onClick: (s: string) => void;
}) {
  const color = item.side === 'bullish' ? '#22c55e' : '#f43f5e';
  return (
    <button
      type="button"
      onMouseEnter={() => onHover(item.symbol)}
      onMouseLeave={() => onHover(null)}
      onClick={() => onClick(item.symbol)}
      className={`
        flex flex-col gap-0.5 rounded-md border px-1.5 py-1 text-left transition-all min-w-0
        ${active ? 'ring-2 ring-emerald-400/50 border-emerald-400/40 bg-[#0c1524]' : 'border-slate-700/70 bg-[#0a101c] hover:border-slate-500'}
      `}
    >
      <div className="flex items-center justify-between gap-1 min-w-0">
        <span className="text-[10px] font-bold text-slate-100 truncate">{item.symbol}</span>
        <span className="text-[10px] font-semibold tabular-nums shrink-0" style={{ color }}>
          {fmtPct(item.changePct)}
        </span>
      </div>
      <MiniSpark pct={item.changePct} color={color} />
    </button>
  );
}

function LargeCard({ item, side }: { item: FlowStock; side: FlowSide }) {
  const up = side === 'bullish';
  const accent = up ? '#22c55e' : '#f43f5e';
  const bg = up ? 'bg-emerald-500/8 border-emerald-500/25' : 'bg-rose-500/8 border-rose-500/25';
  const bu =
    item.buildup && item.buildup !== 'Neutral'
      ? item.buildup
      : up
        ? 'Long build-up'
        : 'Short build-up';
  const s1 = item.low > 0 ? item.low : item.ltp * 0.98;
  const r1 = item.high > 0 ? item.high : item.ltp * 1.02;
  const zLo = Math.min(item.ltp, item.open || item.ltp) * 0.998;
  const zHi = Math.max(item.ltp, item.open || item.ltp) * 1.002;

  return (
    <div className={`rounded-xl border p-2.5 ${bg} min-w-0`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[12px] font-bold text-white truncate">{item.symbol}</span>
            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded" style={{ background: `${accent}22`, color: accent }}>
              {up ? 'BULLISH' : 'BEARISH'}
            </span>
          </div>
          <div className="text-[10px] text-slate-400 truncate mt-0.5">{item.name}</div>
        </div>
        <div className="text-[16px] font-black tabular-nums leading-none shrink-0" style={{ color: accent }}>
          {fmtPct(item.changePct)}
        </div>
      </div>
      <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-300">
        <span className="tabular-nums font-semibold">₹{fmtPrice(item.ltp)}</span>
        <span className="text-[10px] font-medium" style={{ color: accent }}>{bu}</span>
      </div>
      <div className="mt-2 h-7 flex items-end gap-px">
        {Array.from({ length: 12 }).map((_, i) => {
          const h = 14 + Math.sin(i * 0.9 + item.changePct) * 8 + (i > 5 && up ? 6 : 0);
          const mid = i >= 4 && i <= 7;
          return (
            <div
              key={i}
              className="flex-1 rounded-sm"
              style={{ height: `${Math.max(6, Math.min(28, h))}px`, background: mid ? accent : `${accent}44` }}
            />
          );
        })}
      </div>
      <div className="mt-2 grid grid-cols-3 gap-1 text-[9px]">
        <div>
          <div className="text-slate-500 uppercase">Support</div>
          <div className="text-slate-200 font-semibold tabular-nums">{fmtPrice(s1)}</div>
        </div>
        <div className="text-center">
          <div className="text-slate-500 uppercase">Zone</div>
          <div className="text-slate-200 font-semibold tabular-nums text-[8px]">{fmtPrice(zLo)}–{fmtPrice(zHi)}</div>
        </div>
        <div className="text-right">
          <div className="text-slate-500 uppercase">Resist</div>
          <div className="text-slate-200 font-semibold tabular-nums">{fmtPrice(r1)}</div>
        </div>
      </div>
    </div>
  );
}

export function MarketSectorFlow() {
  const quotes = useMarketStore((s) => s.quotes);
  const openChart = useMarketStore((s) => s.openChart);
  const connectionStatus = useMarketStore((s) => s.connectionStatus);
  const lastTickAt = useMarketStore((s) => s.lastTickAt);

  const [highlight, setHighlight] = useState<string | null>(null);
  const chartRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 560, h: 440 });

  useEffect(() => {
    const el = chartRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize({ w: Math.max(300, r.width), h: Math.max(280, r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const model = useMemo(
    () => buildFlowModel(TRACKED_STOCKS, quotes, INITIAL_SECTORS_DATA),
    [quotes]
  );

  const onTileClick = useCallback(
    (sym: string) => {
      const inst = TRACKED_STOCKS.find((t) => t.symbol === sym);
      openChart({ name: inst?.name ?? sym, symbol: sym, instrumentKey: inst?.instrumentKey });
    },
    [openChart]
  );

  const lastAge = lastTickAt ? Math.round((Date.now() - lastTickAt) / 1000) : null;
  const live = connectionStatus === 'connected';

  return (
    <div className="flex flex-col h-full min-h-[calc(100vh-130px)] text-slate-200 -mx-1">
      {/* status */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 pb-2 border-b border-slate-800/70 mb-2 shrink-0">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
          <span className="text-[13px] font-bold text-white">
            Order <span className="text-emerald-400">Flow</span>
          </span>
          <span className="text-[10px] text-slate-500">P1 · Gate board</span>
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          <span className="text-emerald-400 font-semibold tabular-nums">▲ {model.bullish.length}</span>
          <span className="text-rose-400 font-semibold tabular-nums">▼ {model.bearish.length}</span>
          <span className="text-slate-500 tabular-nums">{model.stocks.length} names</span>
        </div>
        <div className="ml-auto text-[11px] text-slate-400">
          {live ? (
            <span className="text-emerald-400/90">Live{lastAge != null && lastAge < 90 ? ` · ${lastAge}s` : ''}</span>
          ) : (
            <span className="text-amber-400/80">Offline / waiting quotes</span>
          )}
        </div>
      </div>

      {/* board */}
      <div className="flex-1 flex min-h-0 border border-slate-800/80 rounded-xl bg-[#070c14] overflow-hidden">
        {/* sectors */}
        <aside className="w-[120px] shrink-0 flex flex-col border-r border-slate-800/80 overflow-hidden">
          <div className="px-2 py-1.5 border-b border-slate-800/80 text-[10px] font-bold text-slate-400 uppercase">
            Sectors
          </div>
          <div className="flex-1 overflow-y-auto py-1">
            {model.sectors.map((s) => {
              const pct = s.pct ?? 0;
              const color = pct >= 0 ? '#22c55e' : '#f43f5e';
              return (
                <div key={s.id} className="px-1.5 py-1">
                  <div className="flex justify-between gap-1">
                    <span className="text-[10px] font-semibold text-slate-300 truncate">
                      {s.name.length > 10 ? s.name.slice(0, 9) + '…' : s.name}
                    </span>
                    <span className="text-[10px] font-bold tabular-nums" style={{ color }}>
                      {s.pct == null ? '—' : fmtPct(pct)}
                    </span>
                  </div>
                  <div className="h-[3px] rounded-full bg-slate-800 mt-0.5 overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.min(100, Math.abs(pct) * 18)}%`, background: color, opacity: 0.75 }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* chart + gate */}
        <div className="flex-1 min-w-0 flex flex-col border-r border-slate-800/80">
          <div className="px-2 py-1 border-b border-slate-800/60 text-[11px] flex gap-2">
            <span className="font-bold text-slate-300">Through the day</span>
            <span className="text-slate-500 text-[10px]">fan → gate</span>
          </div>
          <div ref={chartRef} className="flex-1 min-h-0 relative">
            {model.stocks.length > 0 ? (
              <FlowCanvas
                width={size.w}
                height={size.h}
                stocks={model.stocks}
                bullish={model.bullish}
                bearish={model.bearish}
                named={model.named}
                highlight={highlight}
                onHover={setHighlight}
              />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center text-slate-500 text-sm">
                Waiting for quotes…
              </div>
            )}
          </div>
        </div>

        {/* tiles + cards */}
        <div className="w-[min(400px,36%)] min-w-[260px] flex flex-col min-h-0">
          <div className="flex-1 min-h-0 flex border-b border-slate-800/80">
            <div className="flex-1 overflow-y-auto p-1.5">
              <div className="text-[10px] font-bold text-emerald-400 mb-1">Bullish {model.bullish.length}</div>
              <div className="grid grid-cols-3 gap-1">
                {model.bullTiles.map((it) => (
                  <SmallTile key={it.symbol} item={it} active={highlight === it.symbol} onHover={setHighlight} onClick={onTileClick} />
                ))}
              </div>
            </div>
            <div className="w-[140px] shrink-0 border-l border-slate-800/60 overflow-y-auto p-1.5 space-y-1.5">
              {model.featuredBull.map((it) => (
                <LargeCard key={it.symbol} item={it} side="bullish" />
              ))}
            </div>
          </div>
          <div className="flex-1 min-h-0 flex">
            <div className="flex-1 overflow-y-auto p-1.5">
              <div className="text-[10px] font-bold text-rose-400 mb-1">Bearish {model.bearish.length}</div>
              <div className="grid grid-cols-3 gap-1">
                {model.bearTiles.map((it) => (
                  <SmallTile key={it.symbol} item={it} active={highlight === it.symbol} onHover={setHighlight} onClick={onTileClick} />
                ))}
              </div>
            </div>
            <div className="w-[140px] shrink-0 border-l border-slate-800/60 overflow-y-auto p-1.5 space-y-1.5">
              {model.featuredBear.map((it) => (
                <LargeCard key={it.symbol} item={it} side="bearish" />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default MarketSectorFlow;
