// src/pages/intraday/MoverRowCard.tsx
import React from 'react';
import { Cpu } from 'lucide-react';
import type { InstrumentInfo } from '../../data/instruments';
import type { Quote } from '../../types/market.types';
import { StockLogoBadge } from '../../components/common/StockLogoBadge';

export interface MoverEntry {
  item: InstrumentInfo;
  quote: Quote;
}

interface MoverRowCardProps {
  index: number;
  entry?: MoverEntry;
  side: 'up' | 'down';
  isFocused: boolean;
  maxPct: number;
  compact?: boolean;
  onOpenChart: (symbol: string, name?: string) => void;
  onInspectAi?: (symbol: string, name?: string) => void;
}

export const MoverRowCard: React.FC<MoverRowCardProps> = React.memo(
  ({
    index,
    entry,
    side,
    isFocused,
    maxPct,
    compact = false,
    onOpenChart,
    onInspectAi,
  }) => {
    const hasData = Boolean(entry && entry.quote);
    const pct = hasData ? entry!.quote.changePct ?? 0 : 0;
    const ltp = hasData ? entry!.quote.ltp ?? 0 : 0;
    const prevClose = hasData ? entry!.quote.prevClose ?? 0 : 0;
    const chg = hasData
      ? prevClose > 0
        ? ltp - prevClose
        : (ltp * pct) / 100
      : 0;
    const barWidth =
      hasData && maxPct > 0
        ? Math.min(100, Math.max(8, (Math.abs(pct) / maxPct) * 100))
        : 0;

    return (
      <div
        onClick={() => hasData && onOpenChart(entry!.item.symbol, entry!.item.name)}
        className={`relative overflow-hidden flex items-center justify-between px-3 ${
          compact ? 'py-2' : 'py-2.5'
        } rounded-xl border select-none transition-all ${
          isFocused
            ? 'sp-row-active bg-emerald-950/30 border-emerald-500/45'
            : side === 'up'
              ? 'sp-row bg-[#0a0f1a] border-emerald-500/20'
              : 'sp-row bg-[#0a0f1a] border-rose-500/20'
        } ${hasData ? 'cursor-pointer' : 'opacity-50'}`}
      >
        {hasData && barWidth > 0 && (
          <div
            className={`absolute inset-y-0 ${
              side === 'up'
                ? 'right-0 bg-emerald-950/35 border-l-2 border-emerald-500/40'
                : 'left-0 bg-rose-950/35 border-r-2 border-rose-500/40'
            } pointer-events-none transition-all duration-300`}
            style={{ width: `${barWidth}%` }}
          />
        )}

        <div className="relative z-10 flex items-center gap-2.5 min-w-0">
          <span className="text-[11px] font-mono font-bold text-slate-500 w-4 shrink-0">
            {index + 1}.
          </span>
          {hasData ? (
            <StockLogoBadge symbol={entry!.item.symbol} />
          ) : (
            <span className="w-5 h-5 rounded-md bg-slate-800 border border-slate-700 text-[9px] text-slate-500 flex items-center justify-center shrink-0">
              --
            </span>
          )}
          <span
            className={`${
              compact ? 'text-xs' : 'text-sm'
            } font-bold tracking-wide text-slate-100 truncate`}
          >
            {hasData ? entry!.item.symbol : '--'}
          </span>
        </div>

        <div className="relative z-10 flex items-center gap-2 shrink-0">
          {hasData && onInspectAi && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onInspectAi(entry!.item.symbol, entry!.item.name);
              }}
              title="Inspect AI & 39 Strategies"
              className="px-1.5 py-0.5 rounded-md bg-cyan-500/10 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 text-[10px] font-bold flex items-center gap-1"
            >
              <Cpu size={10} />
              <span>AI</span>
            </button>
          )}
          <div className="text-right">
            <div
              className={`${
                compact ? 'text-xs' : 'text-sm'
              } font-mono font-bold text-white`}
            >
              {hasData ? ltp.toFixed(2) : '--'}
            </div>
            <div
              className={`${
                compact ? 'text-[10px]' : 'text-xs'
              } font-mono font-bold ${
                side === 'up' ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {hasData
                ? `${chg >= 0 ? '+' : ''}${chg.toFixed(2)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`
                : '--'}
            </div>
          </div>
        </div>
      </div>
    );
  }
);
MoverRowCard.displayName = 'MoverRowCard';