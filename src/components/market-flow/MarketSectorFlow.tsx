/**
 * MarketSectorFlow — modular Order Block style board
 * sectors | fan → gate → curves | tiles | cards
 */
import React, { useMemo, useState, useCallback, useRef, useEffect } from 'react';
import { useMarketStore } from '../../store/useMarketStore';
import { TRACKED_STOCKS } from '../../data/instruments';
import { INITIAL_SECTORS_DATA } from '../../data/sectorsData';
import { buildFlowModel, fmtPct } from './flowModel';
import { FlowCanvas } from './FlowCanvas';
import { TileGrid } from './FlowTiles';
import { CardStack } from './FlowCards';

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
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pb-2 border-b border-slate-800/70 mb-2 shrink-0">
        <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
        <span className="text-[13px] font-bold text-white">
          Order <span className="text-emerald-400">Flow</span>
        </span>
        <span className="text-[10px] text-slate-500">P4 hover + click</span>
        <span className="text-[11px] text-emerald-400 font-semibold tabular-nums">▲ {model.bullish.length}</span>
        <span className="text-[11px] text-rose-400 font-semibold tabular-nums">▼ {model.bearish.length}</span>
        <span className="text-[11px] text-slate-500 tabular-nums">{model.stocks.length} names</span>
        <span className="ml-auto text-[11px] text-slate-400">
          {live ? (
            <span className="text-emerald-400/90">Live{lastAge != null && lastAge < 90 ? ` · ${lastAge}s` : ''}</span>
          ) : (
            <span className="text-amber-400/80">Offline</span>
          )}
        </span>
      </div>

      <div className="flex-1 flex min-h-0 border border-slate-800/80 rounded-xl bg-[#070c14] overflow-hidden">
        <aside className="w-[118px] shrink-0 flex flex-col border-r border-slate-800/80 overflow-hidden">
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

        <div className="flex-1 min-w-0 flex flex-col border-r border-slate-800/80">
          <div className="px-2 py-1 border-b border-slate-800/60 text-[11px] flex gap-2">
            <span className="font-bold text-slate-300">Through the day</span>
            <span className="text-[10px] text-slate-500">fan → gate → curves</span>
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
                onSelect={onTileClick}
              />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center text-slate-500 text-sm">
                Waiting for quotes…
              </div>
            )}
          </div>
        </div>

        <div className="w-[min(400px,36%)] min-w-[250px] flex flex-col min-h-0">
          <div className="flex-1 min-h-0 flex border-b border-slate-800/80">
            <TileGrid
              title="Bullish"
              count={model.bullish.length}
              items={model.bullTiles}
              tone="bull"
              highlight={highlight}
              onHover={setHighlight}
              onClick={onTileClick}
            />
            <CardStack items={model.featuredBull} side="bullish" />
          </div>
          <div className="flex-1 min-h-0 flex">
            <TileGrid
              title="Bearish"
              count={model.bearish.length}
              items={model.bearTiles}
              tone="bear"
              highlight={highlight}
              onHover={setHighlight}
              onClick={onTileClick}
            />
            <CardStack items={model.featuredBear} side="bearish" />
          </div>
        </div>
      </div>
    </div>
  );
}

export default MarketSectorFlow;
