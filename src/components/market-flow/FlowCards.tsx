import React from 'react';
import type { FlowStock, FlowSide } from './flowModel';
import { fmtPct, fmtPrice } from './flowModel';

export function LargeCard({ item, side }: { item: FlowStock; side: FlowSide }) {
  const up = side === 'bullish';
  const accent = up ? '#22c55e' : '#f43f5e';
  const bg = up ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-rose-500/10 border-rose-500/30';
  const bu =
    item.buildup && item.buildup !== 'Neutral'
      ? item.buildup
      : up
        ? 'Long build-up'
        : 'Short build-up';
  const s1 = item.low > 0 ? item.low : item.ltp * 0.985;
  const r1 = item.high > 0 ? item.high : item.ltp * 1.015;
  const zLo = Math.min(item.ltp, item.open || item.ltp) * 0.997;
  const zHi = Math.max(item.ltp, item.open || item.ltp) * 1.003;
  const oi = item.oiChangePct;

  return (
    <div className={`rounded-xl border p-2.5 ${bg} min-w-0 shadow-lg shadow-black/20`}>
      <div className="flex items-start justify-between gap-1">
        <div className="min-w-0">
          <div className="flex items-center gap-1 flex-wrap">
            <span className="text-[12px] font-bold text-white truncate">{item.symbol}</span>
            <span
              className="text-[8px] font-extrabold px-1.5 py-0.5 rounded"
              style={{ background: `${accent}28`, color: accent }}
            >
              {up ? 'BULLISH' : 'BEARISH'}
            </span>
          </div>
          <div className="text-[9px] text-slate-400 truncate mt-0.5">{item.name}</div>
        </div>
        <div className="text-[17px] font-black tabular-nums leading-none shrink-0" style={{ color: accent }}>
          {fmtPct(item.changePct)}
        </div>
      </div>

      <div className="mt-1.5 flex items-center gap-2 text-[11px]">
        <span className="text-slate-200 font-semibold tabular-nums">₹{fmtPrice(item.ltp)}</span>
        <span className="text-[10px] font-semibold" style={{ color: accent }}>
          {bu}
        </span>
      </div>
      {oi != null && Number.isFinite(oi) && (
        <div className="text-[9px] text-slate-500 mt-0.5">
          OI {oi >= 0 ? '+' : ''}
          {oi.toFixed(1)}%
        </div>
      )}

      {/* mini volume / profile bars */}
      <div className="mt-2 h-8 flex items-end gap-px">
        {Array.from({ length: 14 }).map((_, i) => {
          const h =
            12 +
            Math.sin(i * 0.85 + item.changePct * 0.4) * 9 +
            (i > 7 && up ? 7 : 0) +
            (i < 5 && !up ? 8 : 0);
          const mid = i >= 5 && i <= 9;
          return (
            <div
              key={i}
              className="flex-1 rounded-[1px]"
              style={{
                height: `${Math.max(5, Math.min(30, h))}px`,
                background: mid ? accent : `${accent}55`,
              }}
            />
          );
        })}
      </div>

      <div className="mt-2 grid grid-cols-3 gap-1 text-[8px] border-t border-white/5 pt-1.5">
        <div>
          <div className="text-slate-500 uppercase tracking-wide">Support</div>
          <div className="text-slate-100 font-semibold tabular-nums text-[9px]">{fmtPrice(s1)}</div>
        </div>
        <div className="text-center">
          <div className="text-slate-500 uppercase tracking-wide">Zone</div>
          <div className="text-slate-100 font-semibold tabular-nums text-[8px]">
            {fmtPrice(zLo)}–{fmtPrice(zHi)}
          </div>
        </div>
        <div className="text-right">
          <div className="text-slate-500 uppercase tracking-wide">Resist</div>
          <div className="text-slate-100 font-semibold tabular-nums text-[9px]">{fmtPrice(r1)}</div>
        </div>
      </div>
    </div>
  );
}

export function CardStack({ items, side }: { items: FlowStock[]; side: FlowSide }) {
  return (
    <div className="w-[148px] shrink-0 border-l border-slate-800/60 overflow-y-auto p-1.5 space-y-1.5">
      {items.map((it) => (
        <LargeCard key={it.symbol} item={it} side={side} />
      ))}
    </div>
  );
}
