import React, { useState, useMemo } from 'react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';

type MoversTab = 'GAINERS' | 'LOSERS';

// 5 Slots ka neutral baseline (Jab tak live feed activate na ho)
const PLACEHOLDER_SLOTS = [1, 2, 3, 4, 5];

export const IntradayBooster: React.FC = () => {
  const [activeMoverTab, setActiveMoverTab] = useState<MoversTab>('GAINERS');

  // Sectors data se sabhi 232 F&O stocks ki unique list extract karna (Live calculation ke liye ready)
  const allFnoStocks = useMemo(() => {
    const symbolMap = new Map();
    INITIAL_SECTORS_DATA.forEach((sector) => {
      sector.stocks.forEach((stock) => {
        if (!symbolMap.has(stock.symbol)) {
          symbolMap.set(stock.symbol, stock);
        }
      });
    });
    return Array.from(symbolMap.values());
  }, []);

  // Top Gainers Card Render Helper
  const renderGainersCard = () => (
    <div className="bg-[#0e1626] rounded-2xl border border-gray-800/80 overflow-hidden shadow-lg p-3 md:p-4">
      {/* Header: GA Badge + Title + Count */}
      <div className="flex items-center justify-between pb-3 border-b border-gray-800/70 mb-3">
        <div className="flex items-center gap-2.5">
          <span className="w-6 h-6 md:w-7 md:h-7 rounded-full flex items-center justify-center text-[10px] md:text-xs font-black bg-amber-500/20 text-amber-400 border border-amber-500/30">
            GA
          </span>
          <span className="text-xs md:text-sm font-black uppercase tracking-wider text-white">
            Top Gainers
          </span>
        </div>
        <span className="text-[11px] md:text-xs font-mono font-bold text-emerald-400">
          5 stocks
        </span>
      </div>

      {/* 5 Slots: Baseline neutral state */}
      <div className="space-y-2">
        {PLACEHOLDER_SLOTS.map((num) => (
          <div
            key={`gainer-${num}`}
            className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-[#091515] border border-emerald-950 hover:border-emerald-800/50 transition-colors"
          >
            {/* Left: Number + Badge + Symbol */}
            <div className="flex items-center gap-2 md:gap-3">
              <span className="text-[11px] md:text-xs font-mono font-bold text-gray-400 w-4">
                {num}.
              </span>
              <span className="w-5 h-5 rounded-full bg-emerald-950 border border-emerald-800/60 text-[9px] font-bold text-emerald-300 flex items-center justify-center">
                --
              </span>
              <span className="text-xs md:text-sm font-bold tracking-wide text-gray-200">
                --
              </span>
            </div>

            {/* Right: Price & % Change */}
            <div className="text-right">
              <div className="text-xs md:text-sm font-mono font-bold text-gray-300">
                --
              </div>
              <div className="text-[10px] md:text-xs font-mono font-semibold text-emerald-400">
                --
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  // Top Losers Card Render Helper
  const renderLosersCard = () => (
    <div className="bg-[#0e1626] rounded-2xl border border-gray-800/80 overflow-hidden shadow-lg p-3 md:p-4">
      {/* Header: LO Badge + Title + Count */}
      <div className="flex items-center justify-between pb-3 border-b border-gray-800/70 mb-3">
        <div className="flex items-center gap-2.5">
          <span className="w-6 h-6 md:w-7 md:h-7 rounded-full flex items-center justify-center text-[10px] md:text-xs font-black bg-teal-500/20 text-teal-400 border border-teal-500/30">
            LO
          </span>
          <span className="text-xs md:text-sm font-black uppercase tracking-wider text-white">
            Top Losers
          </span>
        </div>
        <span className="text-[11px] md:text-xs font-mono font-bold text-red-400">
          5 stocks
        </span>
      </div>

      {/* 5 Slots: Baseline neutral state */}
      <div className="space-y-2">
        {PLACEHOLDER_SLOTS.map((num) => (
          <div
            key={`loser-${num}`}
            className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-[#170a0e] border border-red-950 hover:border-red-800/50 transition-colors"
          >
            {/* Left: Number + Badge + Symbol */}
            <div className="flex items-center gap-2 md:gap-3">
              <span className="text-[11px] md:text-xs font-mono font-bold text-gray-400 w-4">
                {num}.
              </span>
              <span className="w-5 h-5 rounded-full bg-red-950 border border-red-800/60 text-[9px] font-bold text-red-300 flex items-center justify-center">
                --
              </span>
              <span className="text-xs md:text-sm font-bold tracking-wide text-gray-200">
                --
              </span>
            </div>

            {/* Right: Price & % Change */}
            <div className="text-right">
              <div className="text-xs md:text-sm font-mono font-bold text-gray-300">
                --
              </div>
              <div className="text-[10px] md:text-xs font-mono font-semibold text-red-400">
                --
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div className="space-y-4 md:space-y-6 select-none">
      {/* 1. Main Header: Full Capital & Bold */}
      <div className="flex items-center justify-between">
        <h1 className="text-xl md:text-2xl font-black uppercase tracking-wider text-white">
          MARKET MOVERS
        </h1>
        <span className="text-[10px] md:text-xs font-mono text-gray-500 font-semibold">
          F&O Basket ({allFnoStocks.length} Stocks)
        </span>
      </div>

      {/* 2. MOBILE VIEW (md:hidden): 50-50 Pill Switcher + Single Active Card */}
      <div className="block md:hidden space-y-3">
        {/* Toggle Pills: Top Gainers (50%) | Top Losers (50%) */}
        <div className="w-full bg-[#131b2e] p-1 rounded-2xl border border-gray-800 grid grid-cols-2 gap-1">
          <button
            onClick={() => setActiveMoverTab('GAINERS')}
            className={`py-2 text-center text-xs font-bold uppercase tracking-wider rounded-xl transition-all duration-200 ${
              activeMoverTab === 'GAINERS'
                ? 'bg-[#1e293b] text-emerald-400 shadow-md border border-emerald-500/30'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            Top Gainers
          </button>

          <button
            onClick={() => setActiveMoverTab('LOSERS')}
            className={`py-2 text-center text-xs font-bold uppercase tracking-wider rounded-xl transition-all duration-200 ${
              activeMoverTab === 'LOSERS'
                ? 'bg-[#1e293b] text-red-400 shadow-md border border-red-500/30'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            Top Losers
          </button>
        </div>

        {/* Selected Card Mobile */}
        {activeMoverTab === 'GAINERS' ? renderGainersCard() : renderLosersCard()}
      </div>

      {/* 3. PC VIEW (hidden md:grid): Side-by-Side Symmetrical Grid */}
      <div className="hidden md:grid md:grid-cols-2 gap-4">
        {renderGainersCard()}
        {renderLosersCard()}
      </div>
    </div>
  );
};
