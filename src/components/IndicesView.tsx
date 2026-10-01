import React, { useState, useMemo } from 'react';
import { ChevronDown, TrendingUp, Landmark, Activity, Coins, PieChart, Forward } from 'lucide-react';
import { INITIAL_INDICES_DATA, IndexItem } from '../data/indicesData';
import { StockItem } from '../data/sectorsData';
import { useMarketStore } from '../store/useMarketStore';
import { LeftStockCard, RightStockCard } from './StocksTab';

interface IndicesViewProps {
  searchQuery?: string;
}

// Index visual icon component
export const IndexIcon: React.FC<{ id: string; className?: string }> = ({ id, className = "w-4 h-4" }) => {
  switch (id) {
    case 'nifty_50': return <TrendingUp className={className} />;
    case 'banknifty': return <Landmark className={className} />;
    case 'sensex': return <Activity className={className} />;
    case 'finnifty': return <Coins className={className} />;
    case 'midcap_nifty': return <PieChart className={className} />;
    default: return <Forward className={className} />;
  }
};

const getIndexBadgeStyle = (id: string): { bg: string; text: string; border: string } => {
  switch (id) {
    case 'nifty_50': return { bg: 'bg-[#1e3a8a]/25', text: 'text-blue-400', border: 'border-blue-500/40' };
    case 'banknifty': return { bg: 'bg-[#065f46]/25', text: 'text-emerald-400', border: 'border-emerald-500/40' };
    case 'sensex': return { bg: 'bg-[#b45309]/20', text: 'text-amber-400', border: 'border-amber-500/40' };
    case 'finnifty': return { bg: 'bg-[#0e7490]/20', text: 'text-cyan-400', border: 'border-cyan-500/40' };
    case 'midcap_nifty': return { bg: 'bg-[#581c87]/25', text: 'text-purple-400', border: 'border-purple-500/40' };
    default: return { bg: 'bg-gray-800', text: 'text-gray-300', border: 'border-gray-700' };
  }
};

export const IndicesView: React.FC<IndicesViewProps> = ({ searchQuery = '' }) => {
  const [expandedIndices, setExpandedIndices] = useState<Record<string, boolean>>({});

  const quotes = useMarketStore((s) => s.quotes);

  const toggleIndex = (id: string) => {
    setExpandedIndices((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const filteredIndices = useMemo(() => {
    if (!searchQuery.trim()) return INITIAL_INDICES_DATA;
    const q = searchQuery.toLowerCase().trim();

    return INITIAL_INDICES_DATA.filter((idx) => {
      const matchIdx = idx.name.toLowerCase().includes(q);
      const matchStock = idx.stocks.some((st) => st.symbol.toLowerCase().includes(q) || st.name.toLowerCase().includes(q));
      return matchIdx || matchStock;
    });
  }, [searchQuery]);

  return (
    <div className="space-y-3 select-none">
      {filteredIndices.map((indexItem: IndexItem) => {
        const isExpanded = expandedIndices[indexItem.id] ?? false;
        const style = getIndexBadgeStyle(indexItem.id);

        // Separate into Gainers (>0), Losers (<0), and Flat (===0)
        const gainers: StockItem[] = [];
        const losers: StockItem[] = [];
        const flatStocks: StockItem[] = [];

        indexItem.stocks.forEach((st) => {
          const q = quotes[st.symbol];
          const pct = q?.changePct ?? 0;
          if (pct > 0) gainers.push(st);
          else if (pct < 0) losers.push(st);
          else flatStocks.push(st);
        });

        // Left side displays Gainers first, followed by Flat 0.00% stocks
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
            key={indexItem.id}
            className="bg-[#0e1626] rounded-2xl border border-gray-800/80 overflow-hidden shadow-lg transition-all"
          >
            {/* Header */}
            <div
              onClick={() => toggleIndex(indexItem.id)}
              className="flex items-center justify-between p-3.5 cursor-pointer hover:bg-slate-800/20 transition-all select-none"
            >
              <div className="flex items-center gap-2.5">
                {/* Visual Index Icon Badge */}
                <div className={`w-7 h-7 rounded-full flex items-center justify-center ${style.bg} ${style.text} border ${style.border}`}>
                  <IndexIcon id={indexItem.id} className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs sm:text-sm font-black uppercase tracking-wider text-white">
                      {indexItem.name}
                    </span>
                    <span className="text-[10px] sm:text-xs font-mono font-bold text-gray-500">
                      ({indexItem.stocks.length})
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-[10px] font-mono mt-0.5">
                    <span className="text-emerald-400 font-bold">▲ {gainers.length}</span>
                    <span className="text-red-400 font-bold">▼ {losers.length}</span>
                    {flatStocks.length > 0 && (
                      <span className="text-gray-400 font-semibold">• {flatStocks.length} flat</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <ChevronDown
                  className={`w-4 h-4 text-gray-400 transition-transform duration-200 ${
                    isExpanded ? 'rotate-180' : ''
                  }`}
                />
              </div>
            </div>

            {/* Expanded Stock Lists */}
            {isExpanded && (
              <div className="p-3 border-t border-gray-800/60 bg-[#090d16]">
                <div className="grid grid-cols-2 gap-2">
                  {/* Left: Gainers + Flat Stocks */}
                  <div className="space-y-1.5">
                    {leftStocks.map((st) => (
                      <LeftStockCard key={st.symbol} stock={st} maxPct={maxGPct} />
                    ))}
                  </div>

                  {/* Right: Losers */}
                  <div className="space-y-1.5">
                    {rightStocks.map((st) => (
                      <RightStockCard key={st.symbol} stock={st} maxPct={maxLPct} />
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
