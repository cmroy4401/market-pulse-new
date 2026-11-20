/**
 * Order Flow style Market Board for Market Pulse
 * Desktop layout: left = sectors rail + multi-line chart from 0%
 * Right = Bullish (top) / Bearish (bottom) ranked tiles + featured cards
 * Uses live quotes from useMarketStore + sector data.
 */
import React, { useMemo, useState, useCallback, useRef, useEffect } from 'react';
import { useMarketStore } from '../store/useMarketStore';
import { TRACKED_STOCKS } from '../data/instruments';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { TrendingUp, TrendingDown, RefreshCw, Activity } from 'lucide-react';

const FLOOR_PCT = 0.5; // day floor — below this is rangebound
const FEATURED_COUNT = 2;

type Side = 'bullish' | 'bearish' | 'rangebound';

interface FlowItem {
  symbol: string;
  name: string;
  changePct: number;
  ltp: number;
  buildup?: string;
  oiChangePct?: number;
  volume?: number;
  side: Side;
  sector?: string;
}

function tone(side: Side) {
  if (side === 'bullish') return 'text-emerald-400';
  if (side === 'bearish') return 'text-rose-400';
  return 'text-slate-400';
}

function bgTone(side: Side) {
  if (side === 'bullish') return 'bg-emerald-500/10 border-emerald-500/25';
  if (side === 'bearish') return 'bg-rose-500/10 border-rose-500/25';
  return 'bg-slate-500/10 border-slate-600/30';
}

function sideOf(pct: number): Side {
  if (pct >= FLOOR_PCT) return 'bullish';
  if (pct <= -FLOOR_PCT) return 'bearish';
  return 'rangebound';
}

function fmtPct(n: number) {
  const s = n >= 0 ? '+' : '';
  return `${s}${n.toFixed(2)}%`;
}

function buildupLabel(b?: string) {
  if (!b || b === 'Neutral') return null;
  return b;
}

/* ── Mini spark path for tiles ── */
function MiniSpark({ pct, side }: { pct: number; side: Side }) {
  const color = side === 'bullish' ? '#34d399' : side === 'bearish' ? '#fb7185' : '#94a3b8';
  // simple deterministic zig from 0 to pct
  const pts: string[] = [];
  const n = 12;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const noise = Math.sin(i * 2.1 + pct) * 0.15 * Math.abs(pct);
    const v = pct * t + noise * (1 - t);
    const x = (i / (n - 1)) * 48;
    const y = 14 - (v / Math.max(Math.abs(pct), 1)) * 11;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return (
    <svg width="48" height="16" className="shrink-0 opacity-80">
      <polyline fill="none" stroke={color} strokeWidth="1.4" points={pts.join(' ')} />
    </svg>
  );
}

/* ── Chart: many lines from zero ── */
function FlowChart({
  items,
  width,
  height,
  highlight,
  onHover,
}: {
  items: FlowItem[];
  width: number;
  height: number;
  highlight: string | null;
  onHover: (sym: string | null) => void;
}) {
  const padL = 8;
  const padR = 8;
  const padT = 28;
  const padB = 22;
  const cw = width - padL - padR;
  const ch = height - padT - padB;
  const zeroY = padT + ch * 0.52;

  const maxUp = Math.max(2.5, ...items.filter((i) => i.changePct > 0).map((i) => i.changePct), 1);
  const maxDn = Math.max(2.0, ...items.filter((i) => i.changePct < 0).map((i) => -i.changePct), 1);

  const yOf = (v: number) => {
    if (v >= 0) return zeroY - (Math.min(v, maxUp) / maxUp) * (zeroY - padT);
    return zeroY + (Math.min(-v, maxDn) / maxDn) * (padT + ch - zeroY);
  };

  // named lines (biggest movers)
  const named = useMemo(() => {
    const sorted = [...items].sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
    return sorted.slice(0, 8);
  }, [items]);

  const namedSet = useMemo(() => new Set(named.map((n) => n.symbol)), [named]);

  return (
    <svg width={width} height={height} className="block select-none">
      {/* zero rule */}
      <line x1={padL} y1={zeroY} x2={width - padR} y2={zeroY} stroke="#334155" strokeWidth="1" strokeDasharray="4 3" />
      <text x={padL + 4} y={zeroY - 5} fill="#64748b" fontSize="10" fontWeight="600">
        0%
      </text>

      {/* faint grid */}
      {[0.25, 0.5, 0.75].map((t) => (
        <line
          key={`g${t}`}
          x1={padL}
          y1={padT + ch * t}
          x2={width - padR}
          y2={padT + ch * t}
          stroke="#1e293b"
          strokeWidth="0.5"
        />
      ))}

      {/* all lines */}
      {items.map((it) => {
        const isNamed = namedSet.has(it.symbol);
        const isHi = highlight === it.symbol;
        const endY = yOf(it.changePct);
        const color =
          it.side === 'bullish' ? '#34d399' : it.side === 'bearish' ? '#fb7185' : '#64748b';
        // simple curve from open (0) to end
        const midX = padL + cw * 0.55;
        const path = `M ${padL} ${zeroY} Q ${midX} ${zeroY * 0.7 + endY * 0.3} ${padL + cw} ${endY}`;
        return (
          <g
            key={it.symbol}
            onMouseEnter={() => onHover(it.symbol)}
            onMouseLeave={() => onHover(null)}
            className="cursor-pointer"
          >
            <path
              d={path}
              fill="none"
              stroke={color}
              strokeWidth={isHi ? 2.4 : isNamed ? 1.4 : 0.7}
              opacity={isHi ? 1 : isNamed ? 0.85 : highlight ? 0.12 : 0.35}
              strokeLinecap="round"
            />
            {isNamed && (
              <>
                <circle cx={padL + cw} cy={endY} r={isHi ? 3.5 : 2.2} fill={color} opacity={isHi ? 1 : 0.9} />
                <text
                  x={padL + cw - 6}
                  y={endY - 6}
                  fill={color}
                  fontSize="10"
                  fontWeight="700"
                  textAnchor="end"
                  opacity={isHi ? 1 : 0.9}
                >
                  {it.symbol}
                </text>
              </>
            )}
          </g>
        );
      })}

      {/* axis labels */}
      <text x={width - padR} y={padT + 10} fill="#64748b" fontSize="9" textAnchor="end">
        +{maxUp.toFixed(1)}%
      </text>
      <text x={width - padR} y={height - 8} fill="#64748b" fontSize="9" textAnchor="end">
        -{maxDn.toFixed(1)}%
      </text>
      <text x={padL + 4} y={height - 6} fill="#475569" fontSize="9">
        Open → Now
      </text>
    </svg>
  );
}

/* ── Tile ── */
function FlowTile({
  item,
  rank,
  total,
  active,
  onHover,
  onClick,
}: {
  item: FlowItem;
  rank: number;
  total: number;
  active: boolean;
  onHover: (s: string | null) => void;
  onClick: (s: string) => void;
}) {
  const bu = buildupLabel(item.buildup);
  return (
    <button
      type="button"
      data-sym={item.symbol}
      onMouseEnter={() => onHover(item.symbol)}
      onMouseLeave={() => onHover(null)}
      onClick={() => onClick(item.symbol)}
      className={`
        group relative flex flex-col gap-0.5 rounded-lg border px-2 py-1.5 text-left transition-all
        ${active ? 'ring-2 ring-emerald-400/60 border-emerald-400/50 bg-[#0c1524]' : 'border-slate-800/80 bg-[#0a101c] hover:border-slate-600 hover:bg-[#0c1524]'}
      `}
    >
      <div className="flex items-center justify-between gap-1 min-w-0">
        <span className="text-[11px] font-bold text-slate-100 truncate tracking-tight">{item.symbol}</span>
        <span className={`text-[11px] font-semibold tabular-nums ${tone(item.side)}`}>{fmtPct(item.changePct)}</span>
      </div>
      <div className="flex items-center justify-between gap-1">
        <span className="text-[10px] text-slate-500 tabular-nums">#{rank}/{total}</span>
        <MiniSpark pct={item.changePct} side={item.side} />
      </div>
      {bu && (
        <span className="text-[9px] text-slate-400 truncate leading-tight">{bu}</span>
      )}
    </button>
  );
}

/* ── Featured card ── */
function FlowCard({ item, side }: { item: FlowItem; side: Side }) {
  const bu = buildupLabel(item.buildup);
  return (
    <div className={`rounded-xl border p-3 ${bgTone(side)}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-bold text-white truncate">{item.symbol}</div>
          <div className="text-[11px] text-slate-400 truncate">{item.name}</div>
        </div>
        <div className={`text-lg font-black tabular-nums ${tone(side)}`}>{fmtPct(item.changePct)}</div>
      </div>
      <div className="mt-2 flex items-center gap-3 text-[11px] text-slate-400">
        <span className="tabular-nums">₹{item.ltp.toFixed(2)}</span>
        {bu && <span className={`font-medium ${tone(side)}`}>{bu}</span>}
        {item.oiChangePct != null && (
          <span className="tabular-nums">OI {item.oiChangePct >= 0 ? '+' : ''}{item.oiChangePct.toFixed(1)}%</span>
        )}
      </div>
    </div>
  );
}

/* ── Sector rail item ── */
function SectorChip({
  name,
  pct,
  active,
  onClick,
}: {
  name: string;
  pct: number | null;
  active: boolean;
  onClick: () => void;
}) {
  const side = pct == null ? 'rangebound' : sideOf(pct);
  return (
    <button
      type="button"
      onClick={onClick}
      className={`
        w-full flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left transition-colors
        ${active ? 'bg-emerald-500/15 border border-emerald-500/40' : 'hover:bg-slate-800/60 border border-transparent'}
      `}
    >
      <span className="text-[11px] font-semibold text-slate-200 truncate">{name}</span>
      <span className={`text-[11px] font-bold tabular-nums shrink-0 ${pct == null ? 'text-slate-500' : tone(side)}`}>
        {pct == null ? '—' : fmtPct(pct)}
      </span>
    </button>
  );
}

/* ═══════════════════════════════════════════════════════════════
   MAIN BOARD
═══════════════════════════════════════════════════════════════ */
export function MarketSectorFlow() {
  const quotes = useMarketStore((s) => s.quotes);
  const openChart = useMarketStore((s) => s.openChart);
  const connectionStatus = useMarketStore((s) => s.connectionStatus);
  const lastTickAt = useMarketStore((s) => s.lastTickAt);

  const [highlight, setHighlight] = useState<string | null>(null);
  const [scope, setScope] = useState<'all' | 'nifty50'>('all');
  const chartWrapRef = useRef<HTMLDivElement>(null);
  const [chartSize, setChartSize] = useState({ w: 420, h: 380 });

  useEffect(() => {
    const el = chartWrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setChartSize({ w: Math.max(280, r.width), h: Math.max(260, r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Build flow items from tracked stocks + live quotes
  const flowItems: FlowItem[] = useMemo(() => {
    const sectorOf: Record<string, string> = {};
    for (const sec of INITIAL_SECTORS_DATA) {
      for (const st of sec.stocks) sectorOf[st.symbol] = sec.name;
    }

    return TRACKED_STOCKS.map((inst) => {
      const q = quotes[inst.symbol];
      const changePct = q?.changePct ?? 0;
      const ltp = q?.ltp ?? 0;
      return {
        symbol: inst.symbol,
        name: inst.name,
        changePct,
        ltp,
        buildup: q?.buildup,
        oiChangePct: q?.oiChangePct,
        volume: q?.volume,
        side: sideOf(changePct),
        sector: sectorOf[inst.symbol],
      };
    }).filter((it) => it.ltp > 0 || it.changePct !== 0); // prefer those with data
  }, [quotes]);

  const bullish = useMemo(
    () => flowItems.filter((i) => i.side === 'bullish').sort((a, b) => b.changePct - a.changePct),
    [flowItems]
  );
  const bearish = useMemo(
    () => flowItems.filter((i) => i.side === 'bearish').sort((a, b) => a.changePct - b.changePct),
    [flowItems]
  );

  const featuredBull = bullish.slice(0, FEATURED_COUNT);
  const featuredBear = bearish.slice(0, FEATURED_COUNT);

  // Sector % from index symbols or average of members
  const sectorRows = useMemo(() => {
    return INITIAL_SECTORS_DATA.map((sec) => {
      let pct: number | null = sec.changePercent;
      if (pct == null && sec.indexSymbol) {
        const q = quotes[sec.indexSymbol] || quotes[sec.indexSymbol.replace('NIFTY_', 'NIFTY')];
        if (q) pct = q.changePct;
      }
      if (pct == null) {
        const members = sec.stocks
          .map((s) => quotes[s.symbol]?.changePct)
          .filter((v): v is number => typeof v === 'number');
        if (members.length) pct = members.reduce((a, b) => a + b, 0) / members.length;
      }
      return { id: sec.id, name: sec.name, pct };
    }).sort((a, b) => (b.pct ?? -999) - (a.pct ?? -999));
  }, [quotes]);

  const upSectors = sectorRows.filter((s) => (s.pct ?? 0) >= 0);
  const dnSectors = sectorRows.filter((s) => (s.pct ?? 0) < 0);

  const onTileClick = useCallback(
    (sym: string) => {
      const inst = TRACKED_STOCKS.find((t) => t.symbol === sym);
      openChart({
        name: inst?.name ?? sym,
        symbol: sym,
        instrumentKey: inst?.instrumentKey,
      });
    },
    [openChart]
  );

  const lastAge = lastTickAt ? Math.round((Date.now() - lastTickAt) / 1000) : null;
  const live = connectionStatus === 'connected';

  return (
    <div className="flex flex-col h-full min-h-[calc(100vh-140px)] text-slate-200 -mx-1 md:-mx-2">
      {/* Header bar */}
      <div className="flex flex-wrap items-center gap-3 px-1 pb-3 border-b border-slate-800/80 mb-3">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
          <h1 className="text-base font-bold tracking-tight text-white">
            Order <em className="not-italic text-emerald-400">Flow</em>
          </h1>
          <span className="text-[11px] text-slate-500 font-medium hidden sm:inline">Market Board</span>
        </div>

        <div className="flex items-center gap-1.5 ml-auto text-[11px] text-slate-400">
          <span className="tabular-nums">
            <b className="text-emerald-400">{bullish.length}</b> up
            <span className="mx-1.5 text-slate-600">·</span>
            <b className="text-rose-400">{bearish.length}</b> down
          </span>
          {live ? (
            <span className="inline-flex items-center gap-1 text-emerald-400/90">
              <Activity className="w-3 h-3" /> Live
              {lastAge != null && lastAge < 120 && <span className="text-slate-500">· {lastAge}s</span>}
            </span>
          ) : (
            <span className="text-amber-400/90">Offline / demo</span>
          )}
        </div>
      </div>

      {/* Board grid */}
      <div className="flex-1 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(320px,42%)] gap-3 min-h-0">
        {/* LEFT: sectors + chart */}
        <div className="flex flex-col sm:flex-row gap-3 min-h-0 min-w-0">
          {/* Sectors rail */}
          <aside className="w-full sm:w-[168px] shrink-0 flex flex-col border border-slate-800/80 rounded-xl bg-[#080d16] overflow-hidden">
            <div className="px-2.5 py-2 border-b border-slate-800/80">
              <div className="text-[11px] font-bold text-slate-300">Sectors</div>
              <div className="text-[10px] text-slate-500">by day move</div>
            </div>
            <div className="flex-1 overflow-y-auto overscroll-contain max-h-[220px] sm:max-h-none">
              <div className="px-1.5 pt-1.5">
                <div className="text-[10px] font-bold text-emerald-400/90 px-1 mb-0.5 sticky top-0 bg-[#080d16] py-1">
                  Bullish <span className="text-slate-500 font-medium">{upSectors.length}</span>
                </div>
                {upSectors.map((s) => (
                  <SectorChip key={s.id} name={s.name} pct={s.pct} active={false} onClick={() => {}} />
                ))}
              </div>
              <div className="px-1.5 pb-2 mt-1 border-t border-slate-800/60 pt-1">
                <div className="text-[10px] font-bold text-rose-400/90 px-1 mb-0.5 sticky top-0 bg-[#080d16] py-1">
                  Bearish <span className="text-slate-500 font-medium">{dnSectors.length}</span>
                </div>
                {dnSectors.map((s) => (
                  <SectorChip key={s.id} name={s.name} pct={s.pct} active={false} onClick={() => {}} />
                ))}
              </div>
            </div>
          </aside>

          {/* Chart cell */}
          <div className="flex-1 min-w-0 min-h-[280px] sm:min-h-0 border border-slate-800/80 rounded-xl bg-[#080d16] flex flex-col overflow-hidden">
            <div className="flex items-center gap-2 px-3 py-2 border-b border-slate-800/80 shrink-0">
              <span className="text-[12px] font-bold text-slate-200">Through the day</span>
              <span className="text-[10px] text-slate-500">lines from open · zero rule</span>
              <span className="ml-auto text-[10px] text-slate-500 tabular-nums">{flowItems.length} names</span>
            </div>
            <div ref={chartWrapRef} className="flex-1 min-h-0 relative">
              {flowItems.length > 0 ? (
                <FlowChart
                  items={flowItems}
                  width={chartSize.w}
                  height={chartSize.h}
                  highlight={highlight}
                  onHover={setHighlight}
                />
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-500 text-sm">
                  <RefreshCw className="w-5 h-5 animate-spin opacity-50" />
                  Waiting for quotes…
                </div>
              )}
            </div>
          </div>
        </div>

        {/* RIGHT: Bullish / Bearish halves */}
        <div className="grid grid-rows-2 gap-3 min-h-0 min-w-0">
          {/* Bullish */}
          <section className="border border-slate-800/80 rounded-xl bg-[#080d16] flex flex-col min-h-0 overflow-hidden">
            <header className="flex items-center gap-3 px-3 py-2 border-b border-slate-800/80 shrink-0">
              <h2 className="text-[13px] font-bold">
                <span className="text-emerald-400">Bullish</span>{' '}
                <b className="text-white tabular-nums">{bullish.length}</b>
              </h2>
              <span className="text-[10px] text-slate-500">Ranked by move</span>
              <div className="ml-auto hidden sm:flex items-center gap-3 text-[10px] text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <i className="w-2 h-2 rounded-full bg-emerald-500/80 inline-block" /> Long build-up
                </span>
                <span className="inline-flex items-center gap-1">
                  <i className="w-2 h-2 rounded-full bg-emerald-500/40 inline-block" /> Short covering
                </span>
              </div>
            </header>
            <div className="flex-1 overflow-y-auto overscroll-contain p-2">
              {bullish.length === 0 ? (
                <p className="text-[12px] text-slate-500 px-1 py-3">None up more than {FLOOR_PCT}%</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4 gap-1.5">
                  {bullish.map((it, i) => (
                    <FlowTile
                      key={it.symbol}
                      item={it}
                      rank={i + 1}
                      total={bullish.length}
                      active={highlight === it.symbol}
                      onHover={setHighlight}
                      onClick={onTileClick}
                    />
                  ))}
                </div>
              )}
              {featuredBull.length > 0 && (
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {featuredBull.map((it) => (
                    <FlowCard key={it.symbol} item={it} side="bullish" />
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Bearish */}
          <section className="border border-slate-800/80 rounded-xl bg-[#080d16] flex flex-col min-h-0 overflow-hidden">
            <header className="flex items-center gap-3 px-3 py-2 border-b border-slate-800/80 shrink-0">
              <h2 className="text-[13px] font-bold">
                <span className="text-rose-400">Bearish</span>{' '}
                <b className="text-white tabular-nums">{bearish.length}</b>
              </h2>
              <span className="text-[10px] text-slate-500">Ranked by move</span>
              <div className="ml-auto hidden sm:flex items-center gap-3 text-[10px] text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <i className="w-2 h-2 rounded-full bg-rose-500/80 inline-block" /> Short build-up
                </span>
                <span className="inline-flex items-center gap-1">
                  <i className="w-2 h-2 rounded-full bg-rose-500/40 inline-block" /> Long unwinding
                </span>
              </div>
            </header>
            <div className="flex-1 overflow-y-auto overscroll-contain p-2">
              {bearish.length === 0 ? (
                <p className="text-[12px] text-slate-500 px-1 py-3">None down more than {FLOOR_PCT}%</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4 gap-1.5">
                  {bearish.map((it, i) => (
                    <FlowTile
                      key={it.symbol}
                      item={it}
                      rank={i + 1}
                      total={bearish.length}
                      active={highlight === it.symbol}
                      onHover={setHighlight}
                      onClick={onTileClick}
                    />
                  ))}
                </div>
              )}
              {featuredBear.length > 0 && (
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {featuredBear.map((it) => (
                    <FlowCard key={it.symbol} item={it} side="bearish" />
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

export default MarketSectorFlow;
