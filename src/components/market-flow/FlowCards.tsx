import React from 'react';
import type { FlowStock, FlowSide } from './flowModel';
import { fmtPct, fmtPrice } from './flowModel';

export function LargeCard({ item, side }: { item: FlowStock; side: FlowSide }) {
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
            <span
              className="text-[9px] font-bold px-1.5 py-0.5 rounded"
              style={{ background: `${accent}22`, color: accent }}
            >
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
        <span className="text-[10px] font-medium" style={{ color: accent }}>
          {bu}
        </span>
      </div>
      <div className="mt-2 h-7 flex items-end gap-px">
        {Array.from({ length: 12 }).map((_, i) => {
          const h = 14 + Math.sin(i * 0.9 + item.changePct) * 8 + (i > 5 && up ? 6 : 0);
          const mid = i >= 4 && i <= 7;
          return (
            <div
              key={i}
              className="flex-1 rounded-sm"
              style={{
                height: `${Math.max(6, Math.min(28, h))}px`,
                background: mid ? accent : `${accent}44`,
              }}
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
          <div className="text-slate-200 font-semibold tabular-nums text-[8px]">
            {fmtPrice(zLo)}–{fmtPrice(zHi)}
          </div>
        </div>
        <div className="text-right">
          <div className="text-slate-500 uppercase">Resist</div>
          <div className="text-slate-200 font-semibold tabular-nums">{fmtPrice(r1)}</div>
        </div>
      </div>
    </div>
  );
}

export function CardStack({
  items,
  side,
}: {
  items: FlowStock[];
  side: FlowSide;
}) {
  return (
    <div className="w-[140px] shrink-0 border-l border-slate-800/60 overflow-y-auto p-1.5 space-y-1.5">
      {items.map((it) => (
        <LargeCard key={it.symbol} item={it} side={side} />
      ))}
    </div>
  );
}
