// src/pages/signal/SignalInspectorModal.tsx
import React from 'react';
import type { Quote } from '../../types/market.types';
import type { SignalAction, StockDetailedAnalysis } from '../../types/signal.types';
import { TRACKED_STOCKS } from '../../data/instruments';

interface SignalInspectorModalProps {
  symbol: string;
  quote: Quote | null;
  analysis: StockDetailedAnalysis;
  onSelectSymbol: (symbol: string) => void;
  onOpenChart: (symbol: string) => void;
  onClose: () => void;
}

const getPillBadge = (status: SignalAction) => {
  if (status === 'BUY CE') {
    return (
      <span className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 text-xs font-black px-3 py-1 rounded-full tracking-wider">
        BUY CE
      </span>
    );
  }
  if (status === 'BUY PE') {
    return (
      <span className="bg-rose-500/20 text-rose-400 border border-rose-500/40 text-xs font-black px-3 py-1 rounded-full tracking-wider">
        BUY PE
      </span>
    );
  }
  return (
    <span className="bg-[#172033] text-gray-400 border border-gray-700/50 text-xs font-bold px-3 py-1 rounded-full tracking-wider">
      WAIT
    </span>
  );
};

const getBuildupBadgeClass = (buildup: string) => {
  if (buildup === 'Long Buildup') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
  if (buildup === 'Short Buildup') return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
  if (buildup === 'Short Covering') return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30';
  if (buildup === 'Long Unwinding') return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  return 'bg-gray-800 text-gray-400 border-gray-700';
};

export const SignalInspectorModal: React.FC<SignalInspectorModalProps> = ({
  symbol,
  quote,
  analysis,
  onSelectSymbol,
  onOpenChart,
  onClose,
}) => {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="bg-[#0b121e] border border-gray-800 rounded-3xl w-full max-w-2xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 sm:p-5 bg-[#0e1626] border-b border-gray-800/90">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                <h2 className="text-base sm:text-xl font-black uppercase tracking-wider text-white">
                  SIGNAL ENGINE · {symbol}
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-gray-300">
                <span className="font-bold">LTP: {quote?.ltp ? quote.ltp.toFixed(2) : '--'}</span>
                <span className={`font-bold ${(quote?.changePct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  ({(quote?.changePct ?? 0) >= 0 ? '+' : ''}
                  {(quote?.changePct ?? 0).toFixed(2)}%)
                </span>
                <span className={`border px-2 py-0.5 rounded-md text-[10px] font-bold ${getBuildupBadgeClass(analysis.buildup)}`}>
                  {analysis.buildup}
                </span>
                <span className="bg-indigo-500/20 text-indigo-300 border border-indigo-500/40 px-2 py-0.5 rounded-md text-[10px] font-bold">
                  Vol Pace: {analysis.volumeSurgeRatio}x
                </span>
              </div>

              {analysis.confirmedAt && (
                <div className="inline-block mt-1">
                  <span className="bg-amber-500/20 text-amber-300 border border-amber-500/40 px-2.5 py-0.5 rounded-full text-[11px] font-bold shadow-sm">
                    Confirmed {analysis.confirmedAt}
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenChart(symbol)}
                className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition-all shadow active:scale-95 whitespace-nowrap"
              >
                Open Chart →
              </button>
              <button
                type="button"
                onClick={onClose}
                className="w-8 h-8 rounded-full bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white flex items-center justify-center font-bold text-sm transition-all"
              >
                ✕
              </button>
            </div>
          </div>

          <div className="mt-3 pt-3 border-t border-gray-800/70 flex gap-1.5 overflow-x-auto pb-1">
            {TRACKED_STOCKS.slice(0, 10).map((s) => (
              <button
                type="button"
                key={`modal-chip-${s.symbol}`}
                onClick={() => onSelectSymbol(s.symbol)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold whitespace-nowrap transition-all border ${
                  symbol === s.symbol
                    ? 'bg-blue-600 text-white border-blue-500 shadow'
                    : 'bg-[#09101d] text-gray-400 border-gray-800 hover:text-white hover:border-gray-700'
                }`}
              >
                {s.symbol}
              </button>
            ))}
          </div>
        </div>

        {/* 7 Rule Cards */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-3 flex-1">
          {analysis.rules.map((rule) => (
            <div
              key={rule.id}
              className="bg-[#0e1626] border border-gray-800/90 rounded-2xl p-4 shadow-md hover:border-gray-700 transition-all"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm sm:text-base font-black tracking-wide text-white">{rule.title}</h3>
                  <p className="text-[11px] text-gray-400 font-medium mt-0.5">{rule.subtitle}</p>
                </div>
                {getPillBadge(rule.status)}
              </div>
              <div className="mt-3 text-xs sm:text-sm text-gray-300 font-medium leading-relaxed">
                {rule.description}
              </div>
              {rule.strikeInfo && (
                <div className="mt-2 text-xs font-mono text-gray-400 font-semibold">{rule.strikeInfo}</div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};