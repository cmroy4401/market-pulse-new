import React, { useState, useMemo } from 'react';
import { TRACKED_STOCKS, InstrumentItem } from '../data/instruments';
import { useMarketStore, Quote } from '../store/useMarketStore';

type MoversTab = 'GAINERS' | 'LOSERS';

const SLOTS = [0, 1, 2, 3, 4];

export const IntradayBooster: React.FC = () => {
  const [activeMoverTab, setActiveMoverTab] = useState<MoversTab>('GAINERS');

  const quotes = useMarketStore((state) => state.quotes);
  const focus = useMarketStore((state) => state.focus);
  const setFocus = useMarketStore((state) => state.setFocus);

  // 1. Real quotes filter & sort (Zero fake numbers)
  const { topGainers, topLosers } = useMemo(() => {
    const activeList: { item: InstrumentItem; quote: Quote }[] = [];

    TRACKED_STOCKS.forEach((stock) => {
      const q = quotes[stock.symbol];
      if (q && q.ltp > 0) {
        activeList.push({ item: stock, quote: q });
      }
    });

    if (activeList.length === 0) {
      return { topGainers: [], topLosers: [] };
    }

    // Sort descending for Gainers
    const gainers = [...activeList]
      .filter((x) => x.quote.changePct >= 0)
      .sort((a, b) => b.quote.changePct - a.quote.changePct)
      .slice(0, 5);

    // Sort ascending for Losers
    const losers = [...activeList]
      .filter((x) => x.quote.changePct < 0)
      .sort((a, b) => a.quote.changePct - b.quote.changePct)
      .slice(0, 5);

    return { topGainers: gainers, topLosers: losers };
  }, [quotes]);

  // Top Gainers Card
  const renderGainersCard = () => (
    <div className="bg-[#0e1626] rounded-2xl border border-gray-800/80 overflow-hidden shadow-lg p-3 md:p-4">
      {/* Header */}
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
          {topGainers.length > 0 ? `${topGainers.length} active` : '5 slots'}
        </span>
      </div>

      {/* 5 Slots */}
      <div className="space-y-2">
        {SLOTS.map((index) => {
          const entry = topGainers[index];
          const hasData = Boolean(entry);
          const isFocused = hasData && focus === entry.item.symbol;

          return (
            <div
              key={`gainer-${index}`}
              onClick={() => hasData && setFocus(entry.item.symbol)}
              className={`flex items-center justify-between px-3 py-2.5 rounded-xl border transition-colors select-none ${
                isFocused
                  ? 'bg-[#15233d] border-blue-500'
                  : 'bg-[#091515] border-emerald-950 hover:border-emerald-800/50'
              } ${hasData ? 'cursor-pointer' : ''}`}
            >
              {/* Left */}
              <div className="flex items-center gap-2 md:gap-3">
                <span className="text-[11px] md:text-xs font-mono font-bold text-gray-400 w-4">
                  {index + 1}.
                </span>
                <span className="w-5 h-5 rounded-full bg-emerald-950 border border-emerald-800/60 text-[9px] font-bold text-emerald-300 flex items-center justify-center">
                  {hasData ? entry.item.symbol.slice(0, 2) : '--'}
                </span>
                <span className="text-xs md:text-sm font-bold tracking-wide text-gray-200">
                  {hasData ? entry.item.symbol : '--'}
                </span>
              </div>

              {/* Right */}
              <div className="text-right">
                <div className="text-xs md:text-sm font-mono font-bold text-gray-300">
                  {hasData ? `₹${entry.quote.ltp.toFixed(2)}` : '--'}
                </div>
                <div className="text-[10px] md:text-xs font-mono font-semibold text-emerald-400">
                  {hasData ? `+${entry.quote.changePct.toFixed(2)}%` : '--'}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  // Top Losers Card
  const renderLosersCard = () => (
    <div className="bg-[#0e1626] rounded-2xl border border-gray-800/80 overflow-hidden shadow-lg p-3 md:p-4">
      {/* Header */}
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
          {topLosers.length > 0 ? `${topLosers.length} active` : '5 slots'}
        </span>
      </div>

      {/* 5 Slots */}
      <div className="space-y-2">
        {SLOTS.map((index) => {
          const entry = topLosers[index];
          const hasData = Boolean(entry);
          const isFocused = hasData && focus === entry.item.symbol;

          return (
            <div
              key={`loser-${index}`}
              onClick={() => hasData && setFocus(entry.item.symbol)}
              className={`flex items-center justify-between px-3 py-2.5 rounded-xl border transition-colors select-none ${
                isFocused
                  ? 'bg-[#15233d] border-blue-500'
                  : 'bg-[#170a0e] border-red-950 hover:border-red-800/50'
              } ${hasData ? 'cursor-pointer' : ''}`}
            >
              {/* Left */}
              <div className="flex items-center gap-2 md:gap-3">
                <span className="text-[11px] md:text-xs font-mono font-bold text-gray-400 w-4">
                  {index + 1}.
                </span>
                <span className="w-5 h-5 rounded-full bg-red-950 border border-red-800/60 text-[9px] font-bold text-red-300 flex items-center justify-center">
                  {hasData ? entry.item.symbol.slice(0, 2) : '--'}
                </span>
                <span className="text-xs md:text-sm font-bold tracking-wide text-gray-200">
                  {hasData ? entry.item.symbol : '--'}
                </span>
              </div>

              {/* Right */}
              <div className="text-right">
                <div className="text-xs md:text-sm font-mono font-bold text-gray-300">
                  {hasData ? `₹${entry.quote.ltp.toFixed(2)}` : '--'}
                </div>
                <div className="text-[10px] md:text-xs font-mono font-semibold text-red-400">
                  {hasData ? `${entry.quote.changePct.toFixed(2)}%` : '--'}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="space-y-4 md:space-y-6 select-none">
      {/* 1. Main Header */}
      <div className="flex items-center justify-between">
        <h1 className="text-xl md:text-2xl font-black uppercase tracking-wider text-white">
          MARKET MOVERS
        </h1>
        <span className="text-[10px] md:text-xs font-mono text-gray-500 font-semibold">
          F&O Basket ({TRACKED_STOCKS.length} Stocks)
        </span>
      </div>

      {/* 2. MOBILE VIEW */}
      <div className="block md:hidden space-y-3">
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

        {activeMoverTab === 'GAINERS' ? renderGainersCard() : renderLosersCard()}
      </div>

      {/* 3. PC VIEW */}
      <div className="hidden md:grid md:grid-cols-2 gap-4">
        {renderGainersCard()}
        {renderLosersCard()}
      </div>
    </div>
  );
};

export default IntradayBooster;
            
