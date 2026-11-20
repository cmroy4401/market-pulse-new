/**
 * MarketSectorFlow — Order Flow style board (exact layout match)
 * Layout (desktop / diagram):
 *   [Sectors rail]  [Time fan chart 09:15→15:30]  [Small tiles 3-col]  [Tall + Large cards]
 * Bullish half on top, Bearish half on bottom, zero rule through the middle.
 * Uses live quotes from useMarketStore.
 */
import React, { useMemo, useState, useCallback, useRef, useEffect } from 'react';
import { useMarketStore } from '../store/useMarketStore';
import { TRACKED_STOCKS } from '../data/instruments';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';

const FLOOR = 0.5;
const FEATURED = 2;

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

function sideOf(pct: number): Side {
  if (pct >= FLOOR) return 'bullish';
  if (pct <= -FLOOR) return 'bearish';
  return 'rangebound';
}

function fmtPct(n: number) {
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
}

function fmtPrice(n: number) {
  if (n >= 1000) return n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return n.toFixed(2);
}

/* ═══════════════════════════════════════════════════════════════
   FAN CHART — time axis, compressed fan, named labels
═══════════════════════════════════════════════════════════════ */
function FanChart({
  items,
  named,
  width,
  height,
  highlight,
  onHover,
}: {
  items: FlowItem[];
  named: FlowItem[];
  width: number;
  height: number;
  highlight: string | null;
  onHover: (s: string | null) => void;
}) {
  const padL = 44;
  const padR = 8;
  const padT = 12;
  const padB = 28;
  const cw = Math.max(1, width - padL - padR);
  const ch = Math.max(1, height - padT - padB);
  const zeroY = padT + ch * 0.5;

  const maxAbs = Math.max(
    3,
    ...items.map((i) => Math.abs(i.changePct)),
    1
  );
  // compressed scale — crowd near zero spreads, extremes still fit
  const yOf = (v: number) => {
    const t = Math.sign(v) * Math.pow(Math.min(Math.abs(v) / maxAbs, 1), 0.72);
    return zeroY - t * (ch * 0.46);
  };

  const namedSet = useMemo(() => new Set(named.map((n) => n.symbol)), [named]);

  // time ticks 09:15 → 15:30
  const ticks = [
    { label: '09:15', t: 0 },
    { label: '11:00', t: 0.28 },
    { label: '12:00', t: 0.44 },
    { label: '13:00', t: 0.6 },
    { label: '14:00', t: 0.76 },
    { label: '15:30', t: 1 },
  ];

  return (
    <svg width={width} height={height} className="block select-none">
      {/* horizontal grid + zero */}
      {[-0.75, -0.5, -0.25, 0.25, 0.5, 0.75].map((f) => (
        <line
          key={f}
          x1={padL}
          y1={zeroY - f * ch * 0.46}
          x2={width - padR}
          y2={zeroY - f * ch * 0.46}
          stroke="#1e293b"
          strokeWidth="0.6"
        />
      ))}
      <line x1={padL} y1={zeroY} x2={width - padR} y2={zeroY} stroke="#475569" strokeWidth="1.1" strokeDasharray="5 3" />
      <text x={padL - 6} y={zeroY + 3.5} fill="#94a3b8" fontSize="10" fontWeight="600" textAnchor="end">0%</text>

      {/* % labels left */}
      {[maxAbs * 0.75, maxAbs * 0.4, -maxAbs * 0.4, -maxAbs * 0.75].map((v) => (
        <text key={v} x={padL - 6} y={yOf(v) + 3.5} fill="#64748b" fontSize="9" textAnchor="end">
          {v > 0 ? `+${v.toFixed(1)}` : v.toFixed(1)}%
        </text>
      ))}

      {/* time axis */}
      {ticks.map((tk) => (
        <g key={tk.label}>
          <line
            x1={padL + tk.t * cw}
            y1={padT}
            x2={padL + tk.t * cw}
            y2={height - padB}
            stroke="#1e293b"
            strokeWidth="0.5"
          />
          <text x={padL + tk.t * cw} y={height - 8} fill="#64748b" fontSize="9" textAnchor="middle">
            {tk.label}
          </text>
        </g>
      ))}

      {/* all lines — open (0) → now */}
      {items.map((it) => {
        const isNamed = namedSet.has(it.symbol);
        const isHi = highlight === it.symbol;
        const endY = yOf(it.changePct);
        const color =
          it.side === 'bullish' ? '#22c55e' : it.side === 'bearish' ? '#f43f5e' : '#64748b';
        // smooth fan curve: start at open on zero, end at right
        const x0 = padL;
        const x1 = padL + cw;
        // control points for gentle s-curve
        const c1x = padL + cw * 0.35;
        const c1y = zeroY;
        const c2x = padL + cw * 0.7;
        const c2y = endY;
        const d = `M ${x0} ${zeroY} C ${c1x} ${c1y} ${c2x} ${c2y} ${x1} ${endY}`;
        return (
          <g
            key={it.symbol}
            onMouseEnter={() => onHover(it.symbol)}
            onMouseLeave={() => onHover(null)}
            className="cursor-pointer"
          >
            <path
              d={d}
              fill="none"
              stroke={color}
              strokeWidth={isHi ? 2.6 : isNamed ? 1.5 : 0.65}
              opacity={isHi ? 1 : isNamed ? 0.9 : highlight ? 0.08 : 0.28}
              strokeLinecap="round"
            />
            {isNamed && (
              <>
                <circle cx={x1} cy={endY} r={isHi ? 3.8 : 2.4} fill={color} />
                <text
                  x={x1 - 8}
                  y={endY - 7}
                  fill={color}
                  fontSize="10"
                  fontWeight="700"
                  textAnchor="end"
                  opacity={isHi ? 1 : 0.95}
                >
                  {it.symbol}
                </text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/* ═══════════════════════════════════════════════════════════════
   SMALL TILE
═══════════════════════════════════════════════════════════════ */
function SmallTile({
  item,
  active,
  onHover,
  onClick,
}: {
  item: FlowItem;
  active: boolean;
  onHover: (s: string | null) => void;
  onClick: (s: string) => void;
}) {
  const up = item.side === 'bullish';
  const color = up ? '#22c55e' : '#f43f5e';
  // mini spark
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const t = i / 9;
    const n = Math.sin(i * 1.7 + item.changePct) * 0.12 * Math.abs(item.changePct);
    const v = item.changePct * t + n * (1 - t);
    pts.push(`${(i / 9) * 36},${12 - (v / Math.max(Math.abs(item.changePct), 0.5)) * 9}`);
  }
  return (
    <button
      type="button"
      onMouseEnter={() => onHover(item.symbol)}
      onMouseLeave={() => onHover(null)}
      onClick={() => onClick(item.symbol)}
      className={`
        flex flex-col gap-0.5 rounded-lg border px-1.5 py-1 text-left transition-all min-w-0
        ${active ? 'ring-2 ring-emerald-400/50 border-emerald-400/40 bg-[#0c1524]' : 'border-slate-700/70 bg-[#0a101c] hover:border-slate-500'}
      `}
    >
      <div className="flex items-center justify-between gap-1 min-w-0">
        <span className="text-[10px] font-bold text-slate-100 truncate">{item.symbol}</span>
        <span className="text-[10px] font-semibold tabular-nums shrink-0" style={{ color }}>
          {fmtPct(item.changePct)}
        </span>
      </div>
      <svg width="36" height="14" className="opacity-80">
        <polyline fill="none" stroke={color} strokeWidth="1.3" points={pts.join(' ')} />
      </svg>
    </button>
  );
}

/* ═══════════════════════════════════════════════════════════════
   LARGE FEATURED CARD (support / zone / resistance style)
═══════════════════════════════════════════════════════════════ */
function LargeCard({ item, side }: { item: FlowItem; side: Side }) {
  const up = side === 'bullish';
  const accent = up ? '#22c55e' : '#f43f5e';
  const bg = up ? 'bg-emerald-500/8 border-emerald-500/25' : 'bg-rose-500/8 border-rose-500/25';
  const bu = item.buildup && item.buildup !== 'Neutral' ? item.buildup : up ? 'Long build-up' : 'Short build-up';
  // approximate support/resistance around LTP for visual match
  const s1 = item.ltp * (up ? 0.985 : 0.97);
  const r1 = item.ltp * (up ? 1.015 : 1.03);
  const zoneLo = item.ltp * 0.995;
  const zoneHi = item.ltp * 1.005;

  return (
    <div className={`rounded-xl border p-2.5 ${bg} min-w-0`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[12px] font-bold text-white truncate">{item.symbol}</span>
            <span
              className="text-[9px] font-bold px-1.5 py-0.5 rounded"
              style={{ background: `${accent}22`, color: accent }}
            >
              {up ? 'BULLISH' : 'BEARISH'}
            </span>
          </div>
          <div className="text-[10px] text-slate-400 truncate mt-0.5">{item.name}</div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-[16px] font-black tabular-nums leading-none" style={{ color: accent }}>
            {fmtPct(item.changePct)}
          </div>
        </div>
      </div>

      <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-300">
        <span className="tabular-nums font-semibold">₹{fmtPrice(item.ltp)}</span>
        <span className="text-[10px] font-medium" style={{ color: accent }}>{bu}</span>
      </div>

      {/* mini bar (OI style) */}
      <div className="mt-2 h-8 flex items-end gap-px">
        {Array.from({ length: 14 }).map((_, i) => {
          const h = 20 + Math.sin(i * 0.9 + item.changePct) * 12 + (i > 6 && up ? 8 : 0) + (i < 5 && !up ? 10 : 0);
          const isMid = i >= 5 && i <= 8;
          return (
            <div
              key={i}
              className="flex-1 rounded-sm"
              style={{
                height: `${Math.max(8, Math.min(32, h))}px`,
                background: isMid ? accent : up ? '#22c55e44' : '#f43f5e44',
              }}
            />
          );
        })}
      </div>

      {/* support / zone / resistance */}
      <div className="mt-2 grid grid-cols-3 gap-1 text-[9px]">
        <div>
          <div className="text-slate-500 uppercase tracking-wide">Support</div>
          <div className="text-slate-200 font-semibold tabular-nums">{fmtPrice(s1)}</div>
        </div>
        <div className="text-center">
          <div className="text-slate-500 uppercase tracking-wide">Zone</div>
          <div className="text-slate-200 font-semibold tabular-nums text-[8px]">
            {fmtPrice(zoneLo)}–{fmtPrice(zoneHi)}
          </div>
        </div>
        <div className="text-right">
          <div className="text-slate-500 uppercase tracking-wide">Resistance</div>
          <div className="text-slate-200 font-semibold tabular-nums">{fmtPrice(r1)}</div>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   SECTOR RAIL (left pills with %)
═══════════════════════════════════════════════════════════════ */
function SectorRail({
  rows,
}: {
  rows: { id: string; name: string; pct: number | null }[];
}) {
  return (
    <aside className="w-[132px] shrink-0 flex flex-col border-r border-slate-800/80 overflow-hidden">
      <div className="px-2 py-1.5 border-b border-slate-800/80 shrink-0">
        <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">Sectors</div>
      </div>
      <div className="flex-1 overflow-y-auto overscroll-contain py-1 scrollbar-thin">
        {rows.map((s) => {
          const pct = s.pct ?? 0;
          const up = pct >= 0;
          const color = up ? '#22c55e' : '#f43f5e';
          const barW = Math.min(100, Math.abs(pct) * 18);
          return (
            <div key={s.id} className="px-1.5 py-1 flex flex-col gap-0.5">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-semibold text-slate-300 truncate leading-tight">
                  {s.name.length > 12 ? s.name.slice(0, 11) + '…' : s.name}
                </span>
                <span className="text-[10px] font-bold tabular-nums shrink-0" style={{ color }}>
                  {s.pct == null ? '—' : fmtPct(pct)}
                </span>
              </div>
              <div className="h-[3px] rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${barW}%`, background: color, opacity: 0.7 }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </aside>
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
  const chartRef = useRef<HTMLDivElement>(null);
  const [chartSize, setChartSize] = useState({ w: 520, h: 420 });

  useEffect(() => {
    const el = chartRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setChartSize({ w: Math.max(280, r.width), h: Math.max(240, r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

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
    }).filter((it) => it.ltp > 0 || Math.abs(it.changePct) > 0.01);
  }, [quotes]);

  const bullish = useMemo(
    () => flowItems.filter((i) => i.side === 'bullish').sort((a, b) => b.changePct - a.changePct),
    [flowItems]
  );
  const bearish = useMemo(
    () => flowItems.filter((i) => i.side === 'bearish').sort((a, b) => a.changePct - b.changePct),
    [flowItems]
  );

  const named = useMemo(() => {
    const top = [...bullish.slice(0, 5), ...bearish.slice(0, 5)];
    return top;
  }, [bullish, bearish]);

  const featuredBull = bullish.slice(0, FEATURED);
  const featuredBear = bearish.slice(0, FEATURED);
  // tiles exclude featured so they don't duplicate
  const bullTiles = bullish.slice(FEATURED, FEATURED + 24);
  const bearTiles = bearish.slice(FEATURED, FEATURED + 24);

  const sectorRows = useMemo(() => {
    return INITIAL_SECTORS_DATA.map((sec) => {
      let pct: number | null = sec.changePercent;
      if (pct == null && sec.indexSymbol) {
        const q = quotes[sec.indexSymbol];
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
      {/* ── Top status bar ── */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 pb-2 border-b border-slate-800/70 mb-2 shrink-0">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
          <span className="text-[13px] font-bold text-white tracking-tight">
            Order <span className="text-emerald-400">Flow</span>
          </span>
          <span className="text-[10px] text-slate-500">Market Board</span>
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          <span className="text-emerald-400 font-semibold tabular-nums">▲ Bullish {bullish.length}</span>
          <span className="text-rose-400 font-semibold tabular-nums">▼ Bearish {bearish.length}</span>
          <span className="text-slate-500 tabular-nums">{flowItems.length} names</span>
        </div>
        <div className="ml-auto flex items-center gap-2 text-[11px] text-slate-400">
          {live ? (
            <span className="text-emerald-400/90">Live{lastAge != null && lastAge < 90 ? ` · ${lastAge}s` : ''}</span>
          ) : (
            <span className="text-amber-400/80">Offline</span>
          )}
        </div>
      </div>

      {/* ── Diagram body ── */}
      <div className="flex-1 flex min-h-0 border border-slate-800/80 rounded-xl bg-[#070c14] overflow-hidden">
        {/* LEFT: sectors */}
        <SectorRail rows={sectorRows} />

        {/* CENTER: fan chart */}
        <div className="flex-1 min-w-0 flex flex-col border-r border-slate-800/80">
          <div className="px-2 py-1 border-b border-slate-800/60 shrink-0 flex items-center gap-2">
            <span className="text-[11px] font-bold text-slate-300">Through the day</span>
            <span className="text-[10px] text-slate-500">open → now · zero rule</span>
          </div>
          <div ref={chartRef} className="flex-1 min-h-0 relative">
            {flowItems.length > 0 ? (
              <FanChart
                items={flowItems}
                named={named}
                width={chartSize.w}
                height={chartSize.h}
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

        {/* RIGHT: tiles + cards — split bullish / bearish */}
        <div className="w-[min(420px,38%)] min-w-[280px] flex flex-col min-h-0">
          {/* BULLISH half */}
          <div className="flex-1 min-h-0 flex border-b border-slate-800/80">
            {/* small tiles */}
            <div className="flex-1 min-w-0 overflow-y-auto overscroll-contain p-1.5">
              <div className="text-[10px] font-bold text-emerald-400 px-0.5 mb-1">
                Bullish <span className="text-slate-500 font-medium">{bullish.length}</span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {bullTiles.map((it) => (
                  <SmallTile
                    key={it.symbol}
                    item={it}
                    active={highlight === it.symbol}
                    onHover={setHighlight}
                    onClick={onTileClick}
                  />
                ))}
              </div>
            </div>
            {/* large cards */}
            <div className="w-[148px] shrink-0 border-l border-slate-800/60 overflow-y-auto p-1.5 space-y-1.5">
              {featuredBull.map((it) => (
                <LargeCard key={it.symbol} item={it} side="bullish" />
              ))}
            </div>
          </div>

          {/* BEARISH half */}
          <div className="flex-1 min-h-0 flex">
            <div className="flex-1 min-w-0 overflow-y-auto overscroll-contain p-1.5">
              <div className="text-[10px] font-bold text-rose-400 px-0.5 mb-1">
                Bearish <span className="text-slate-500 font-medium">{bearish.length}</span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {bearTiles.map((it) => (
                  <SmallTile
                    key={it.symbol}
                    item={it}
                    active={highlight === it.symbol}
                    onHover={setHighlight}
                    onClick={onTileClick}
                  />
                ))}
              </div>
            </div>
            <div className="w-[148px] shrink-0 border-l border-slate-800/60 overflow-y-auto p-1.5 space-y-1.5">
              {featuredBear.map((it) => (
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
