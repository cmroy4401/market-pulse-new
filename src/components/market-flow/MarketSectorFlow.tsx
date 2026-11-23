/**
 * MarketSectorFlow — P5 intraday paths + P6 mobile/performance
 */
import React, { useMemo, useState, useCallback, useRef, useEffect } from 'react';
import { useMarketStore } from '../../store/useMarketStore';
import { TRACKED_STOCKS } from '../../data/instruments';
import { INITIAL_SECTORS_DATA } from '../../data/sectorsData';
import { buildFlowModel, fmtPct } from './flowModel';
import { FlowCanvas } from './FlowCanvas';
import { TileGrid } from './FlowTiles';
import { CardStack } from './FlowCards';
import { loadIntradayPaths, type PathPoint } from './flowPaths';
import { FlowMobile } from './FlowMobile';

export function MarketSectorFlow() {
  const quotes = useMarketStore((s) => s.quotes);
  const openChart = useMarketStore((s) => s.openChart);
  const connectionStatus = useMarketStore((s) => s.connectionStatus);
  const lastTickAt = useMarketStore((s) => s.lastTickAt);

  const [highlight, setHighlight] = useState<string | null>(null);
  const [pathMap, setPathMap] = useState<Record<string, PathPoint[]>>({});
  const [pathsStatus, setPathsStatus] = useState<'idle' | 'loading' | 'ok' | 'skip'>('idle');
  const chartRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 560, h: 440 });
  const [boardW, setBoardW] = useState(1200);

  useEffect(() => {
    const el = chartRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize({ w: Math.max(260, r.width), h: Math.max(220, r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setBoardW(el.getBoundingClientRect().width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isMobile = boardW < 720;
  const isNarrow = boardW < 980;
  const maxLines = isMobile ? 60 : isNarrow ? 120 : 180;

  const model = useMemo(
    () => buildFlowModel(TRACKED_STOCKS, quotes, INITIAL_SECTORS_DATA),
    [quotes]
  );

  // P5: load intraday for top movers (once quotes exist)
  useEffect(() => {
    if (model.stocks.length < 5) return;
    const ac = new AbortController();
    const keyBySymbol: Record<string, string> = {};
    for (const t of TRACKED_STOCKS) keyBySymbol[t.symbol] = t.instrumentKey;

    const ranked = [...model.stocks].sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
    setPathsStatus('loading');
    loadIntradayPaths(ranked, keyBySymbol, isMobile ? 12 : 28, ac.signal)
      .then((map) => {
        if (ac.signal.aborted) return;
        const n = Object.keys(map).length;
        setPathMap(map);
        setPathsStatus(n > 0 ? 'ok' : 'skip');
      })
      .catch(() => {
        if (!ac.signal.aborted) setPathsStatus('skip');
      });

    return () => ac.abort();
  }, [model.stocks.length > 10 ? model.stocks[0]?.symbol : '', isMobile]); // reload lightly when data appears

  const onTileClick = useCallback(
    (sym: string) => {
      const inst = TRACKED_STOCKS.find((t) => t.symbol === sym);
      openChart({ name: inst?.name ?? sym, symbol: sym, instrumentKey: inst?.instrumentKey });
    },
    [openChart]
  );

  const lastAge = lastTickAt ? Math.round((Date.now() - lastTickAt) / 1000) : null;
  const live = connectionStatus === 'connected';


  // P6 mobile: Order Block style TOP / setups (separate design)
  if (isMobile) {
    const flowSlot = (
      <div className="h-full flex flex-col min-h-0">
        <div ref={chartRef} className="flex-1 min-h-[240px] relative">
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
              pathMap={pathMap}
              maxLines={maxLines}
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center text-slate-500 text-sm">Waiting…</div>
          )}
        </div>
      </div>
    );
    return (
      <div className="h-full min-h-[calc(100vh-130px)] -mx-1">
        <FlowMobile
          bullish={model.bullish}
          bearish={model.bearish}
          sectors={model.sectors}
          onOpenChart={onTileClick}
          flowSlot={flowSlot}
        />
      </div>
    );
  }

  const desktopBoard = (
    <div className="flex flex-col h-full min-h-[calc(100vh-130px)] text-slate-200 -mx-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pb-2 border-b border-slate-800/70 mb-2 shrink-0">
        <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
        <span className="text-[13px] font-bold text-white">
          Order <span className="text-emerald-400">Flow</span>
        </span>
        <span className="text-[10px] text-slate-500">P5+P6</span>
        <span className="text-[11px] text-emerald-400 font-semibold tabular-nums">▲ {model.bullish.length}</span>
        <span className="text-[11px] text-rose-400 font-semibold tabular-nums">▼ {model.bearish.length}</span>
        {pathsStatus === 'ok' && <span className="text-[10px] text-sky-400/90">paths live</span>}
        {pathsStatus === 'loading' && <span className="text-[10px] text-slate-500">paths…</span>}
        <span className="ml-auto text-[11px] text-slate-400">
          {live ? (
            <span className="text-emerald-400/90">Live{lastAge != null && lastAge < 90 ? ` · ${lastAge}s` : ''}</span>
          ) : (
            <span className="text-amber-400/80">Offline</span>
          )}
        </span>
      </div>

      <div
        ref={boardRef}
        className={`flex-1 min-h-0 border border-slate-800/80 rounded-xl bg-[#070c14] overflow-hidden ${
          isMobile ? 'flex flex-col' : 'flex'
        }`}
      >
        {/* sectors — horizontal scroll on mobile */}
        <aside
          className={
            isMobile
              ? 'shrink-0 border-b border-slate-800/80 max-h-[88px] overflow-x-auto overflow-y-hidden'
              : 'w-[118px] shrink-0 flex flex-col border-r border-slate-800/80 overflow-hidden'
          }
        >
          {!isMobile && (
            <div className="px-2 py-1.5 border-b border-slate-800/80 text-[10px] font-bold text-slate-400 uppercase">
              Sectors
            </div>
          )}
          <div className={isMobile ? 'flex flex-row gap-2 px-2 py-1.5' : 'flex-1 overflow-y-auto py-1'}>
            {model.sectors.map((s) => {
              const pct = s.pct ?? 0;
              const color = pct >= 0 ? '#22c55e' : '#f43f5e';
              return (
                <div key={s.id} className={isMobile ? 'shrink-0 w-[72px]' : 'px-1.5 py-1'}>
                  <div className="flex justify-between gap-1">
                    <span className="text-[10px] font-semibold text-slate-300 truncate">
                      {s.name.length > 10 ? s.name.slice(0, 9) + '…' : s.name}
                    </span>
                    {!isMobile && (
                      <span className="text-[10px] font-bold tabular-nums" style={{ color }}>
                        {s.pct == null ? '—' : fmtPct(pct)}
                      </span>
                    )}
                  </div>
                  <div className="h-[3px] rounded-full bg-slate-800 mt-0.5 overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.min(100, Math.abs(pct) * 18)}%`, background: color, opacity: 0.75 }}
                    />
                  </div>
                  {isMobile && (
                    <div className="text-[9px] font-bold tabular-nums mt-0.5" style={{ color }}>
                      {s.pct == null ? '—' : fmtPct(pct)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>

        {/* chart */}
        <div
          className={
            isMobile
              ? 'h-[42vh] min-h-[220px] shrink-0 flex flex-col border-b border-slate-800/80'
              : 'flex-1 min-w-0 flex flex-col border-r border-slate-800/80'
          }
        >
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
                pathMap={pathMap}
                maxLines={maxLines}
              />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center text-slate-500 text-sm">
                Waiting for quotes…
              </div>
            )}
          </div>
        </div>

        {/* tiles + cards */}
        <div
          className={
            isMobile
              ? 'flex-1 min-h-0 flex flex-col'
              : 'w-[min(400px,36%)] min-w-[250px] flex flex-col min-h-0'
          }
        >
          <div className={`flex-1 min-h-0 flex border-b border-slate-800/80 ${isMobile ? 'min-h-[140px]' : ''}`}>
            <TileGrid
              title="Bullish"
              count={model.bullish.length}
              items={model.bullTiles}
              tone="bull"
              highlight={highlight}
              onHover={setHighlight}
              onClick={onTileClick}
            />
            {!isMobile && <CardStack items={model.featuredBull} side="bullish" />}
          </div>
          <div className={`flex-1 min-h-0 flex ${isMobile ? 'min-h-[140px]' : ''}`}>
            <TileGrid
              title="Bearish"
              count={model.bearish.length}
              items={model.bearTiles}
              tone="bear"
              highlight={highlight}
              onHover={setHighlight}
              onClick={onTileClick}
            />
            {!isMobile && <CardStack items={model.featuredBear} side="bearish" />}
          </div>
          {/* mobile: featured cards row */}
          {isMobile && (
            <div className="shrink-0 flex gap-2 overflow-x-auto p-1.5 border-t border-slate-800/80">
              {model.featuredBull.map((it) => (
                <div key={it.symbol} className="w-[140px] shrink-0">
                  <CardStack items={[it]} side="bullish" />
                </div>
              ))}
              {model.featuredBear.map((it) => (
                <div key={it.symbol} className="w-[140px] shrink-0">
                  <CardStack items={[it]} side="bearish" />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
  return desktopBoard;
}

export default MarketSectorFlow;
