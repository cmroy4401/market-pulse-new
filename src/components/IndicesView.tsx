import React, { useState, useMemo } from 'react';
import { ChevronDown, TrendingUp, Landmark, Activity, Coins, PieChart, Forward } from 'lucide-react';
import { INITIAL_INDICES_DATA, IndexItem } from '../data/indicesData';
import { StockItem } from '../data/sectorsData';
import { useMarketStore, useQuote } from '../store/useMarketStore';
import { LeftStockCard, RightStockCard } from './StocksTab';

interface IndicesViewProps {
  searchQuery?: string;
}

const IndexIcon: React.FC<{ id: string; className?: string }> = ({ id, className = "w-3.5 h-3.5" }) => {
  switch (id) {
    case 'nifty_50': return <TrendingUp className={className} />;
    case 'banknifty': return <Landmark className={className} />;
    case 'sensex': return <Activity className={className} />;
    case 'finnifty': return <Coins className={className} />;
    case 'midcap_nifty': return <PieChart className={className} />;
    default: return <Forward className={className} />;
  }
};

const getIndexBadgeStyle = (id: string): { bg: string; text: string; border: string; abbr: string } => {
  switch (id) {
    case 'nifty_50':
      return { bg: 'bg-[#1e3a8a]/25', text: 'text-blue-400', border: 'border-blue-500/40', abbr: '50' };
    case 'banknifty':
      return { bg: 'bg-[#065f46]/25', text: 'text-emerald-400', border: 'border-emerald-500/40', abbr: 'BN' };
    case 'sensex':
      return { bg: 'bg-[#b45309]/20', text: 'text-amber-400', border: 'border-amber-500/40', abbr: 'SX' };
    case 'finnifty':
      return { bg: 'bg-[#0e7490]/20', text: 'text-cyan-400', border: 'border-cyan-500/40', abbr: 'FN' };
    case 'midcap_nifty':
      return { bg: 'bg-[#581c87]/25', text: 'text-purple-400', border: 'border-purple-500/40', abbr: 'MN' };
    default:
      return { bg: 'bg-gray-800', text: 'text-gray-300', border: 'border-gray-700', abbr: id.slice(0, 2).toUpperCase() };
  }
};

export const IndicesView: React.FC<IndicesViewProps> = ({ searchQuery = '' }) => {
  const [expandedIndices, setExpandedIndices] = useState<Record<string, boolean>>({});

  const quotes = useMarketStore((state) => state.quotes);
  const focus = useMarketStore((state) => state.focus);
  const setFocus = useMarketStore((state) => state.setFocus);

  const isSearching = searchQuery.trim().length > 0;

  // Real-time Search Filter (100% Crash-Proof with Fallback String)
  const filteredIndices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return INITIAL_INDICES_DATA;

    return INITIAL_INDICES_DATA.map((idx) => {
      const matchIndex =
        (idx.name || '').toLowerCase().includes(q) ||
        (idx.fullName || '').toLowerCase().includes(q);

      const matchStocks = idx.stocks.filter(
        (s) =>
          (s.symbol || '').toLowerCase().includes(q) ||
          (s.name || '').toLowerCase().includes(q)
      );

      if (matchIndex || matchStocks.length > 0) {
        return {
          ...idx,
          stocks: matchStocks.length > 0 ? matchStocks : idx.stocks,
        };
      }
      return null;
    }).filter(Boolean) as IndexItem[];
  }, [searchQuery]);

  const toggleIndex = (indexId: string) => {
    setExpandedIndices((prev) => ({
      ...prev,
      [indexId]: !prev[indexId],
    }));
  };

  if (filteredIndices.length === 0) {
    return (
      <div className="p-8 text-center bg-[#0e1626] rounded-2xl border border-gray-800/80">
        <p className="text-sm font-semibold text-gray-400">
          No indices or stocks found matching "<span className="text-emerald-400">{searchQuery}</span>"
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2 select-none">
      {filteredIndices.map((idx: IndexItem) => {
        const isExpanded = isSearching ? true : !!expandedIndices[idx.id];
        const badge = getIndexBadgeStyle(idx.id);

        let advCount = 0;
        let decCount = 0;
        let activeTickCount = 0;

        const gainers: StockItem[] = [];
        const losers: StockItem[] = [];
        const flatStocks: StockItem[] = [];

        idx.stocks.forEach((s) => {
          const q = quotes[s.symbol];
          if (q && q.ltp > 0) {
            activeTickCount++;
            if (q.changePct > 0) {
              advCount++;
              gainers.push(s);
            } else if (q.changePct < 0) {
              decCount++;
              losers.push(s);
            } else {
              flatStocks.push(s);
            }
          } else {
            flatStocks.push(s);
          }
        });

        const hasIndexLiveTicks = activeTickCount > 0;

        // Left side gets Gainers then Flat stocks, Right side gets Losers
        const leftStocks = [...gainers, ...flatStocks];
        const rightStocks = losers;

        const maxGPct = gainers.length > 0
          ? Math.max(...gainers.map((st) => quotes[st.symbol]?.changePct ?? 0), 0.01)
          : 1;
        const maxLPct = losers.length > 0
          ? Math.max(...losers.map((st) => Math.abs(quotes[st.symbol]?.changePct ?? 0)), 0.01)
          : 1;

        return (
          <div
            key={idx.id}
            className="bg-[#0e1626] rounded-2xl border border-gray-800/80 overflow-hidden shadow-sm transition-colors duration-150"
          >
            {/* Index Header Row */}
            <div
              onClick={() => toggleIndex(idx.id)}
              className="flex items-center justify-between px-3.5 py-3 md:px-5 md:py-3.5 cursor-pointer hover:bg-[#131c31]/50 transition-colors"
            >
              <div className="flex items-center gap-2.5 overflow-hidden">
                <span
                  className={`w-6 h-6 md:w-7 md:h-7 rounded-full flex items-center justify-center text-[10px] md:text-xs font-extrabold shrink-0 border ${badge.bg} ${badge.text} ${badge.border}`}
                >
                  <IndexIcon id={idx.id} className="w-3.5 h-3.5" />
                </span>
                <span className="text-xs md:text-sm font-bold uppercase tracking-wide text-white whitespace-nowrap">
                  {idx.name}
                </span>
                <span className="text-[10px] md:text-xs text-gray-500 font-medium whitespace-nowrap">
                  {idx.stocks.length} stocks
                </span>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <div className="flex items-center gap-2 text-[11px] md:text-xs font-mono font-bold">
                  {hasIndexLiveTicks ? (
                    <>
                      <span className="text-emerald-400">{advCount}↑</span>
                      <span className="text-red-400">{decCount}↓</span>
                    </>
                  ) : (
                    <>
                      <span className="text-gray-500">--↑</span>
                      <span className="text-gray-500">--↓</span>
                    </>
                  )}
                </div>

                <ChevronDown
                  size={16}
                  className={`text-gray-400 transition-transform duration-200 ${
                    isExpanded ? 'rotate-180 text-emerald-400' : ''
                  }`}
                />
              </div>
            </div>

            {/* Symmetrical Waterfall Grid */}
            {isExpanded && (
              <div className="border-t border-gray-800/70 bg-[#090f1d] p-2.5 md:p-4">
                <div className="grid grid-cols-2 gap-2 md:gap-3">
                  <div className="space-y-1.5 md:space-y-2">
                    {leftStocks.map((stock: StockItem) => (
                      <LeftStockCard
                        key={stock.symbol}
                        stock={stock}
                        isFocused={focus === stock.symbol}
                        onSelect={setFocus}
                        maxPct={maxGPct}
                      />
                    ))}
                  </div>

                  <div className="space-y-1.5 md:space-y-2">
                    {rightStocks.map((stock: StockItem) => (
                      <RightStockCard
                        key={stock.symbol}
                        stock={stock}
                        isFocused={focus === stock.symbol}
                        onSelect={setFocus}
                        maxPct={maxLPct}
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

export default IndicesView;
