// src/pages/signal/SignalMobile.tsx
import React, { useState } from 'react';
import { StockLogoBadge } from '../../components/common/StockLogoBadge';
import type { RankedStockEntry, SignalViewProps } from './SignalEngineTab';

type MobileTab = 'INFLOW' | 'OUTFLOW';
const SLOTS_10 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

export const SignalMobile: React.FC<SignalViewProps> = ({
  topInflow,
  topOutflow,
  maxInflowPct,
  maxOutflowPct,
  focus,
  searchQuery,
  filteredQuickStocks,
  onSearchChange,
  onInspect,
}) => {
  const [mobileTab, setMobileTab] = useState<MobileTab>('INFLOW');

  const renderRow = (entry: RankedStockEntry | undefined, index: number, isGain: boolean, maxPct: number) => {
    const hasData = Boolean(entry && entry.quote);
    const isFocused = hasData && focus === entry?.stock.symbol;
    const pct = hasData ? entry?.quote.changePct ?? 0 : 0;
    const ltp = hasData ? entry?.quote.ltp ?? 0 : 0;
    const prevClose = hasData ? entry?.quote.prevClose ?? 0 : 0;
    const chg = hasData ? (prevClose > 0 ? ltp - prevClose : (ltp * pct) / 100) : 0;
    const barWidth = hasData ? Math.min(100, Math.max(10, (Math.abs(pct) / maxPct) * 100)) : 0;
    const confirmedTime = hasData ? entry?.analysis.confirmedAt : undefined;

    return (
      <div
        key={`mob-${isGain ? 'in' : 'out'}-${index}`}
        onClick={() => hasData && entry && onInspect(entry.stock.symbol)}
        className={`relative overflow-hidden flex items-center justify-between px-3 py-2.5 rounded-xl border transition-all select-none ${
          isFocused ? 'bg-[#15233d] border-blue-500' : 'bg-[#0a141e] border-gray-800/80'
        } ${hasData ? 'cursor-pointer active:scale-[0.99]' : ''}`}
      >
        {hasData && (
          <div
            className={`absolute inset-y-0 ${
              isGain
                ? 'right-0 bg-[#064e3b]/60 border-l-2 border-emerald-400'
                : 'left-0 bg-[#4c0519]/60 border-r-2 border-rose-500'
            } pointer-events-none`}
            style={{ width: `${barWidth}%` }}
          />
        )}

        <div className="relative z-10 flex items-center gap-2">
          <span className="text-[11px] font-mono font-bold text-gray-400 w-5">{index + 1}.</span>
          {hasData && entry ? (
            <StockLogoBadge symbol={entry.stock.symbol} rounded="full" />
          ) : (
            <span className="w-5 h-5 rounded-full bg-slate-800 border border-slate-700 text-[9px] text-gray-500 flex items-center justify-center">
              --
            </span>
          )}
          <div className="flex flex-col">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-bold tracking-wide text-white">{hasData ? entry?.stock.symbol : '--'}</span>
              {confirmedTime && (
                <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold">
                  {confirmedTime}
                </span>
              )}
            </div>
            {hasData && entry && (
              <span className="text-[9px] text-gray-400 font-medium">
                {isGain ? `${entry.ceCount}/7 CE Confirmed` : `${entry.peCount}/7 PE Confirmed`}
              </span>
            )}
          </div>
        </div>

        <div className="relative z-10 text-right">
          <div className="text-xs font-mono font-bold text-white">{hasData ? ltp.toFixed(2) : '--'}</div>
          <div className={`text-[10px] font-mono font-bold ${isGain ? 'text-emerald-400' : 'text-rose-400'}`}>
            {hasData ? `${isGain ? '+' : ''}${chg.toFixed(2)} (${isGain ? '+' : ''}${pct.toFixed(2)}%)` : '--'}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="p-3 text-white space-y-3 select-none pb-24">
      <div className="bg-[#0e1626] border border-gray-800 rounded-2xl p-3 space-y-2.5">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          <h1 className="text-base font-black uppercase tracking-wider text-white">SIGNAL SCANNER</h1>
        </div>
        <input
          type="text"
          placeholder="Inspect any F&O Stock (e.g. RELIANCE)..."
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          className="w-full bg-[#080d17] border border-gray-800 rounded-xl px-3 py-1.5 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
        />
        {searchQuery.trim() && (
          <div className="flex flex-wrap gap-1">
            {filteredQuickStocks.slice(0, 6).map((s) => (
              <button
                type="button"
                key={s.symbol}
                onClick={() => onInspect(s.symbol)}
                className="px-2 py-0.5 rounded text-[10px] bg-blue-600/30 text-blue-300 border border-blue-500/40"
              >
                {s.symbol}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex bg-[#0a1220] p-1 rounded-xl border border-gray-800">
        <button
          type="button"
          onClick={() => setMobileTab('INFLOW')}
          className={`flex-1 py-2 text-xs font-black rounded-lg transition-all ${
            mobileTab === 'INFLOW' ? 'bg-emerald-600 text-white shadow' : 'text-gray-400'
          }`}
        >
          INFLOW (TOP 10 CE)
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('OUTFLOW')}
          className={`flex-1 py-2 text-xs font-black rounded-lg transition-all ${
            mobileTab === 'OUTFLOW' ? 'bg-rose-600 text-white shadow' : 'text-gray-400'
          }`}
        >
          OUTFLOW (TOP 10 PE)
        </button>
      </div>

      <div className="bg-[#0e1626] rounded-2xl border border-gray-800/80 p-3 space-y-2">
        {mobileTab === 'INFLOW'
          ? SLOTS_10.map((idx) => renderRow(topInflow[idx], idx, true, maxInflowPct))
          : SLOTS_10.map((idx) => renderRow(topOutflow[idx], idx, false, maxOutflowPct))}
      </div>
    </div>
  );
};