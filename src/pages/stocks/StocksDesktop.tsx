// src/pages/stocks/StocksDesktop.tsx
import React from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import type { SectorItem, StockItem } from '../../data/sectorsData';
import { IndicesView } from '../../components/IndicesView';
import { LeftStockCard, RightStockCard, SectorIcon, getSectorBadgeStyle } from './StockMicroCards';
import type { StocksViewProps } from './StocksTab';

export const StocksDesktop: React.FC<StocksViewProps> = ({
  activeSubTab,
  onSubTabChange,
  searchQuery,
  onSearchChange,
  isSearching,
  filteredSectors,
  expandedSectors,
  onToggleSector,
  quotes,
  focus,
  onSelectFocus,
}) => {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div className="w-[480px] bg-[#131b2e] p-1.5 rounded-2xl border border-emerald-500/25 grid grid-cols-2 gap-1.5 select-none shrink-0 shadow-lg">
          <button
            type="button"
            onClick={() => onSubTabChange('SECTOR')}
            className={`py-3 text-center text-sm font-black uppercase tracking-wider rounded-xl transition-all ${
              activeSubTab === 'SECTOR'
                ? 'bg-[#1e293b] text-emerald-400 shadow-md border border-emerald-500/40'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            SECTOR
          </button>
          <button
            type="button"
            onClick={() => onSubTabChange('INDICES')}
            className={`py-3 text-center text-sm font-black uppercase tracking-wider rounded-xl transition-all ${
              activeSubTab === 'INDICES'
                ? 'bg-[#1e293b] text-emerald-400 shadow-md border border-emerald-500/40'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            INDICES
          </button>
        </div>

        <div className="relative flex-1 max-w-lg">
          <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-500">
            <Search size={16} />
          </div>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search stock symbol (e.g. TATA, HDFC)..."
            className="w-full pl-10 pr-9 py-3 bg-[#0e1626] border border-gray-800 rounded-2xl text-sm text-white placeholder-gray-500 focus:outline-none focus:border-emerald-500/50 transition-colors shadow-inner"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-gray-400 hover:text-white"
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {activeSubTab === 'SECTOR' ? (
        <div className="space-y-2 select-none">
          {filteredSectors.length === 0 ? (
            <div className="p-8 text-center bg-[#0e1626] rounded-2xl border border-gray-800/80">
              <p className="text-sm font-semibold text-gray-400">
                No stocks found matching "<span className="text-emerald-400">{searchQuery}</span>"
              </p>
            </div>
          ) : (
            filteredSectors.map((sector: SectorItem) => {
              const isExpanded = isSearching ? true : !!expandedSectors[sector.id];
              const badge = getSectorBadgeStyle(sector.id);
              let advCount = 0;
              let decCount = 0;
              let activeTickCount = 0;
              const gainers: StockItem[] = [];
              const losers: StockItem[] = [];
              const flatStocks: StockItem[] = [];

              sector.stocks.forEach((s) => {
                const q = quotes[s.symbol];
                if (q && q.ltp > 0) {
                  activeTickCount++;
                  if (q.changePct > 0) { advCount++; gainers.push(s); }
                  else if (q.changePct < 0) { decCount++; losers.push(s); }
                  else flatStocks.push(s);
                } else {
                  flatStocks.push(s);
                }
              });

              gainers.sort((a, b) => (quotes[b.symbol]?.changePct ?? 0) - (quotes[a.symbol]?.changePct ?? 0));
              losers.sort((a, b) => (quotes[a.symbol]?.changePct ?? 0) - (quotes[b.symbol]?.changePct ?? 0));
              const leftStocks = [...gainers, ...flatStocks];
              const maxGPct = gainers.length ? Math.max(...gainers.map((st) => quotes[st.symbol]?.changePct ?? 0), 0.01) : 1;
              const maxLPct = losers.length ? Math.max(...losers.map((st) => Math.abs(quotes[st.symbol]?.changePct ?? 0)), 0.01) : 1;

              return (
                <div key={sector.id} className="bg-[#0e1626] rounded-2xl border border-gray-800/80 overflow-hidden shadow-sm">
                  <div
                    onClick={() => onToggleSector(sector.id)}
                    className="flex items-center justify-between px-5 py-3.5 cursor-pointer hover:bg-[#131c31]/50 transition-colors"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 border ${badge.bg} ${badge.text} ${badge.border}`}>
                        <SectorIcon id={sector.id} />
                      </span>
                      <span className="text-sm font-bold uppercase tracking-wide text-white">{sector.name}</span>
                      <span className="text-xs text-gray-500 font-medium">{sector.stocks.length} stocks</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="flex items-center gap-2 text-xs font-mono font-bold">
                        {activeTickCount > 0 ? (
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
                      <ChevronDown size={16} className={`text-gray-400 transition-transform duration-200 ${isExpanded ? 'rotate-180 text-emerald-400' : ''}`} />
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-gray-800/70 bg-[#090f1d] p-4">
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-2">
                          {leftStocks.map((stock) => (
                            <LeftStockCard key={stock.symbol} stock={stock} isFocused={focus === stock.symbol} onSelect={onSelectFocus} maxPct={maxGPct} />
                          ))}
                        </div>
                        <div className="space-y-2">
                          {losers.map((stock) => (
                            <RightStockCard key={stock.symbol} stock={stock} isFocused={focus === stock.symbol} onSelect={onSelectFocus} maxPct={maxLPct} />
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      ) : (
        <IndicesView searchQuery={searchQuery} />
      )}
    </div>
  );
};