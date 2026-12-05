// src/pages/signal/SignalDesktop.tsx
import React from 'react';
import { StockLogoBadge } from '../../components/common/StockLogoBadge';
import type { RankedStockEntry, SignalViewProps } from './SignalEngineTab';

const SLOTS_10 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

export const SignalDesktop: React.FC<SignalViewProps> = ({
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
        key={`desk-${isGain ? 'in' : 'out'}-${index}`}
        onClick={() => hasData && entry && onInspect(entry.stock.symbol)}
        className={`relative overflow-hidden flex items-center justify-between px-3 py-2.5 rounded-xl border transition-all select-none ${
          isFocused
            ? 'bg-[#15233d] border-blue-500'
            : 'bg-[#0a141e] border-gray-800/80 hover:border-blue-500/50 hover:bg-[#0f1b2d]'
        } ${hasData ? 'cursor-pointer active:scale-[0.99]' : ''}`}
      >
        {hasData && (
          <div
            className={`absolute inset-y-0 ${
              isGain
                ? 'right-0 bg-[#064e3b]/60 border-l-2 border-emerald-400'
                : 'left-0 bg-[#4c0519]/60 border-r-2 border-rose-500'
            } pointer-events-none transition-all duration-300`}
            style={{ width: `${barWidth}%` }}
          />
        )}

        <div className="relative z-10 flex items-center gap-3">
          <span className="text-xs font-mono font-bold text-gray-400 w-5">{index + 1}.</span>
          {hasData && entry ? (
            <StockLogoBadge symbol={entry.stock.symbol} rounded="full" />
          ) : (
            <span className="w-5 h-5 rounded-full bg-slate-800 border border-slate-700 text-[9px] text-gray-500 flex items-center justify-center">
              --
            </span>
          )}
          <div className="flex flex-col">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-sm font-bold tracking-wide text-white">{hasData ? entry?.stock.symbol : '--'}</span>
              {confirmedTime && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold">
                  {confirmedTime}
                </span>
              )}
              {hasData && entry && entry.analysis.volumeSurgeRatio >= 1.5 && (
                <span className="text-[10px] font-mono px-1 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 font-bold">
                  {entry.analysis.volumeSurgeRatio}x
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
          <div className="text-sm font-mono font-bold text-white">{hasData ? ltp.toFixed(2) : '--'}</div>
          <div className={`text-xs font-mono font-bold ${isGain ? 'text-emerald-400' : 'text-rose-400'}`}>
            {hasData ? `${isGain ? '+' : ''}${chg.toFixed(2)} (${isGain ? '+' : ''}${pct.toFixed(2)}%)` : '--'}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="p-6 text-white max-w-6xl mx-auto space-y-4 select-none pb-24">
      <div className="bg-[#0e1626] border border-gray-800 rounded-2xl p-4 shadow-lg flex items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
            <h1 className="text-xl font-black uppercase tracking-wider text-white">SIGNAL ENGINE SCANNER</h1>
          </div>
          <p className="text-xs text-gray-400 font-medium mt-1">
            Tracking institutional Inflow &amp; Outflow setups across 213 F&amp;O stocks with locked confirmation timestamps.
          </p>
        </div>

        <div className="w-72">
          <input
            type="text"
            placeholder="Inspect any F&O Stock (e.g. RELIANCE)..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            className="w-full bg-[#080d17] border border-gray-800 rounded-xl px-3 py-1.5 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 shadow-inner"
          />
          {searchQuery.trim() && (
            <div className="mt-1 flex flex-wrap gap-1 max-h-24 overflow-y-auto">
              {filteredQuickStocks.slice(0, 6).map((s) => (
                <button
                  type="button"
                  key={s.symbol}
                  onClick={() => onInspect(s.symbol)}
                  className="px-2 py-0.5 rounded text-[10px] bg-blue-600/30 text-blue-300 border border-blue-500/40 hover:bg-blue-600 hover:text-white"
                >
                  {s.symbol}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="bg-[#0e1626] rounded-2xl border border-gray-800/80 overflow-hidden shadow-lg p-4">
          <div className="flex items-center justify-between pb-3 border-b border-gray-800/70 mb-3">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-black bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                CE
              </span>
              <div>
                <h2 className="text-sm font-black uppercase tracking-wider text-white">Top 10 Inflow (Buy CE)</h2>
                <p className="text-[10px] text-gray-400 font-medium">SMC Breakouts, Volume Surge &amp; Fresh Longs</p>
              </div>
            </div>
            <span className="text-xs font-mono font-bold text-emerald-400">
              {topInflow.length > 0 ? `${topInflow.length} active` : '10 slots'}
            </span>
          </div>
          <div className="space-y-2">{SLOTS_10.map((idx) => renderRow(topInflow[idx], idx, true, maxInflowPct))}</div>
        </div>

        <div className="bg-[#0e1626] rounded-2xl border border-gray-800/80 overflow-hidden shadow-lg p-4">
          <div className="flex items-center justify-between pb-3 border-b border-gray-800/70 mb-3">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-black bg-rose-500/20 text-rose-400 border border-rose-500/30">
                PE
              </span>
              <div>
                <h2 className="text-sm font-black uppercase tracking-wider text-white">Top 10 Outflow (Buy PE)</h2>
                <p className="text-[10px] text-gray-400 font-medium">Liquidity Sweeps, Short Buildups &amp; Breakdown</p>
              </div>
            </div>
            <span className="text-xs font-mono font-bold text-rose-400">
              {topOutflow.length > 0 ? `${topOutflow.length} active` : '10 slots'}
            </span>
          </div>
          <div className="space-y-2">{SLOTS_10.map((idx) => renderRow(topOutflow[idx], idx, false, maxOutflowPct))}</div>
        </div>
      </div>
    </div>
  );
};