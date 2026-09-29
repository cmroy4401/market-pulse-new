import React, { useState, useMemo } from 'react';
import { TRACKED_STOCKS, InstrumentInfo } from '../data/instruments';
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
    const activeList: { item: InstrumentInfo; quote: Quote }[] = [];

    TRACKED_STOCKS.forEach((stock) => {
      const q = quotes[stock.symbol];
      if (q && q.ltp > 0) {
        activeList.push({ item: stock, quote: q });
      }
    });

    const gainers = [...activeList]
      .filter((a) => a.quote.changePct > 0)
      .sort((a, b) => b.quote.changePct - a.quote.changePct)
      .slice(0, 5);

    const losers = [...activeList]
      .filter((a) => a.quote.changePct < 0)
      .sort((a, b) => a.quote.changePct - b.quote.changePct)
      .slice(0, 5);

    return { topGainers: gainers, topLosers: losers };
  }, [quotes]);

  const displayedMovers = activeMoverTab === 'GAINERS' ? topGainers : topLosers;

  return (
    <div className="bg-[#111827] border border-gray-800 rounded-xl p-4 flex flex-col gap-4">
      {/* Header with Switch */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold tracking-wide text-gray-300">
            MOMENTUM RADAR
          </span>
          <span className="text-[10px] bg-blue-500/10 text-blue-400 border border-blue-500/20 px-2 py-0.5 rounded-full font-mono">
            LIVE 5
          </span>
        </div>

        {/* Gainers / Losers Segmented Toggle */}
        <div className="flex bg-[#0b0f19] p-0.5 rounded-lg border border-gray-800">
          <button
            onClick={() => setActiveMoverTab('GAINERS')}
            className={`px-3 py-1 text-xs font-medium rounded-md transition-all ${
              activeMoverTab === 'GAINERS'
                ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                : 'text-gray-400 hover:text-gray-200'
            }`}
          >
            Gainers
          </button>
          <button
            onClick={() => setActiveMoverTab('LOSERS')}
            className={`px-3 py-1 text-xs font-medium rounded-md transition-all ${
              activeMoverTab === 'LOSERS'
                ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                : 'text-gray-400 hover:text-gray-200'
            }`}
          >
            Losers
          </button>
        </div>
      </div>

      {/* Grid of 5 Cards */}
      <div className="grid grid-cols-5 gap-2">
        {SLOTS.map((idx) => {
          const entry = displayedMovers[idx];

          if (!entry) {
            return (
              <div
                key={idx}
                className="bg-[#0b0f19]/40 border border-dashed border-gray-800/80 rounded-lg p-2.5 flex flex-col justify-center items-center h-20 text-center"
              >
                <span className="text-[11px] text-gray-600 font-mono">-- Waiting --</span>
              </div>
            );
          }

          const { item, quote } = entry;
          const isSelected = focus?.symbol === item.symbol;
          const isPos = quote.changePct >= 0;

          return (
            <div
              key={item.symbol}
              onClick={() => setFocus(item.symbol)}
              className={`cursor-pointer transition-all bg-[#0b0f19] border rounded-lg p-2.5 flex flex-col justify-between h-20 hover:border-gray-600 ${
                isSelected
                  ? 'border-blue-500 shadow-sm shadow-blue-500/20'
                  : 'border-gray-800/80'
              }`}
            >
              <div className="flex justify-between items-start gap-1">
                <span className="font-bold text-xs tracking-tight text-gray-200 truncate">
                  {item.symbol}
                </span>
                <span
                  className={`text-[10px] font-mono px-1 py-0.5 rounded font-semibold ${
                    isPos
                      ? 'text-emerald-400 bg-emerald-500/10'
                      : 'text-rose-400 bg-rose-500/10'
                  }`}
                >
                  {isPos ? '+' : ''}
                  {quote.changePct.toFixed(2)}%
                </span>
              </div>

              <div className="flex justify-between items-end">
                <span className="text-xs font-mono font-medium text-gray-300">
                  ₹{quote.ltp.toFixed(2)}
                </span>
                <span className="text-[9px] text-gray-500 font-mono">
                  {quote.volume ? `${(quote.volume / 1000).toFixed(1)}k` : ''}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
