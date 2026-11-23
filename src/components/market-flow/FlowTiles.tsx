import React from 'react';
import type { FlowStock } from './flowModel';
import { fmtPct } from './flowModel';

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

export function SmallTile({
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
  const ring =
    item.side === 'bullish'
      ? 'ring-2 ring-emerald-400/60 border-emerald-400/50'
      : 'ring-2 ring-rose-400/60 border-rose-400/50';
  return (
    <button
      type="button"
      onMouseEnter={() => onHover(item.symbol)}
      onMouseLeave={() => onHover(null)}
      onClick={() => onClick(item.symbol)}
      className={`
        flex flex-col gap-0.5 rounded-md border px-1.5 py-1 text-left transition-all min-w-0
        ${active ? `${ring} bg-[#0c1524] scale-[1.02]` : 'border-slate-700/70 bg-[#0a101c] hover:border-slate-500'}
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

export function TileGrid({
  title,
  count,
  items,
  tone,
  highlight,
  onHover,
  onClick,
}: {
  title: string;
  count: number;
  items: FlowStock[];
  tone: 'bull' | 'bear';
  highlight: string | null;
  onHover: (s: string | null) => void;
  onClick: (s: string) => void;
}) {
  const titleColor = tone === 'bull' ? 'text-emerald-400' : 'text-rose-400';
  return (
    <div className="flex-1 min-w-0 overflow-y-auto overscroll-contain p-1.5">
      <div className={`text-[10px] font-bold ${titleColor} mb-1`}>
        {title} <span className="text-slate-500 font-medium">{count}</span>
      </div>
      <div className="grid grid-cols-3 gap-1">
        {items.map((it) => (
          <SmallTile
            key={it.symbol}
            item={it}
            active={highlight === it.symbol}
            onHover={onHover}
            onClick={onClick}
          />
        ))}
      </div>
    </div>
  );
}
