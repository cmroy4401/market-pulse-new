import React, { useState, useMemo } from 'react';
import { ChevronDown, BarChart2 } from 'lucide-react';
import { INITIAL_INDICES_DATA, IndexItem } from '../data/indicesData';
import { StockItem } from '../data/sectorsData';

interface IndicesViewProps {
  searchQuery?: string;
}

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

const STOCK_COLOR_PALETTES = [
  { bg: 'bg-[#581c87]/35', text: 'text-purple-300', border: 'border-purple-500/40' },
  { bg: 'bg-[#065f46]/35', text: 'text-emerald-300', border: 'border-emerald-500/40' },
  { bg: 'bg-[#0e7490]/35', text: 'text-cyan-300', border: 'border-cyan-500/40' },
  { bg: 'bg-[#9a3412]/35', text: 'text-orange-300', border: 'border-orange-500/40' },
  { bg: 'bg-[#78350f]/35', text: 'text-amber-300', border: 'border-amber-500/40' },
  { bg: 'bg-[#1e40af]/35', text: 'text-blue-300', border: 'border-blue-500/40' },
  { bg: 'bg-[#701a75]/35', text: 'text-fuchsia-300', border: 'border-fuchsia-500/40' },
  { bg: 'bg-[#0f766e]/35', text: 'text-teal-300', border: 'border-teal-500/40' },
  { bg: 'bg-[#831843]/35', text: 'text-rose-300', border: 'border-rose-500/40' },
  { bg: 'bg-[#3f6212]/35', text: 'text-lime-300', border: 'border-lime-500/40' },
  { bg: 'bg-[#1e3a8a]/35', text: 'text-indigo-300', border: 'border-indigo-500/40' },
  { bg: 'bg-[#854d0e]/35', text: 'text-yellow-300', border: 'border-yellow-500/40' },
];

const getStockPalette = (symbol: string) => {
  let hash = 0;
  for (let i = 0; i < symbol.length; i++) {
    hash = symbol.charCodeAt(i) + ((hash << 5) - hash);
  }
  const index = Math.abs(hash) % STOCK_COLOR_PALETTES.length;
  return STOCK_COLOR_PALETTES[index];
};

const StockBadge = ({ symbol }: { symbol: string }) => {
  const abbr = symbol.slice(0, 2).toUpperCase();
  const palette = getStockPalette(symbol);

  return (
    <span
      className={`w-5 h-5 md:w-6 md:h-6 rounded-full flex items-center justify-center text-[9px] md:text-[10px] font-extrabold shrink-0 border ${palette.bg} ${palette.text} ${palette.border}`}
    >
      {abbr}
    </span>
  );
};

export const IndicesView: React.FC<IndicesViewProps> = ({ searchQuery = '' }) => {
  const [expandedIndices, setExpandedIndices] = useState<Record<string, boolean>>({
    nifty_50: true,
  });

  const isSearching = searchQuery.trim().length > 0;

  // Real-time Search Filter for Indices & Constituent Stocks
  const filteredIndices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return INITIAL_INDICES_DATA;

    return INITIAL_INDICES_DATA.map((idx) => {
      const matchIndex = idx.name.toLowerCase().includes(q) || idx.fullName.toLowerCase().includes(q);
      const matchStocks = idx.stocks.filter(
        (s) => s.symbol.toLowerCase().includes(q) || s.name.toLowerCase().includes(q)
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

        const mid = Math.ceil(idx.stocks.length / 2);
        const leftStocks = idx.stocks.slice(0, mid);
        const rightStocks = idx.stocks.slice(mid);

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
                  {badge.abbr}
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
                  <span className="text-emerald-400">0↑</span>
                  <span className="text-red-400">0↓</span>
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
                  {/* Left Column (Gainers) */}
                  <div className="space-y-1.5 md:space-y-2">
                    {leftStocks.map((stock: StockItem) => (
                      <div
                        key={stock.symbol}
                        className="flex items-center justify-between px-2.5 py-1.5 md:px-3 md:py-2 rounded-xl bg-[#111c30] border border-gray-800/90 hover:border-emerald-500/40 transition-all overflow-hidden"
                      >
                        <div className="flex items-center gap-1.5 md:gap-2 overflow-hidden">
                          <StockBadge symbol={stock.symbol} />
                          <span className="text-[11px] md:text-xs font-bold text-gray-200 truncate uppercase">
                            {stock.symbol}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[10px] md:text-xs font-mono text-gray-400">
                            {stock.changePercent}
                          </span>
                          <BarChart2 size={12} className="text-gray-500 hidden sm:block" />
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Right Column (Losers - Mirror Symmetry) */}
                  <div className="space-y-1.5 md:space-y-2">
                    {rightStocks.map((stock: StockItem) => (
                      <div
                        key={stock.symbol}
                        className="flex items-center justify-between px-2.5 py-1.5 md:px-3 md:py-2 rounded-xl bg-[#111c30] border border-gray-800/90 hover:border-red-500/40 transition-all overflow-hidden"
                      >
                        <div className="flex items-center gap-1.5 shrink-0">
                          <BarChart2 size={12} className="text-gray-500 hidden sm:block" />
                          <span className="text-[10px] md:text-xs font-mono text-gray-400">
                            {stock.changePercent}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 md:gap-2 overflow-hidden justify-end">
                          <span className="text-[11px] md:text-xs font-bold text-gray-200 truncate uppercase">
                            {stock.symbol}
                          </span>
                          <StockBadge symbol={stock.symbol} />
                        </div>
                      </div>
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
