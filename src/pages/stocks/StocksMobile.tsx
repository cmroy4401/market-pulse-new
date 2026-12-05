// src/pages/stocks/StocksMobile.tsx
import React from 'react';
import { ChevronDown } from 'lucide-react';
import type { SectorItem, StockItem } from '../../data/sectorsData';
import { IndicesView } from '../../components/IndicesView';
import { LeftStockCard, RightStockCard, SectorIcon, getSectorBadgeStyle } from './StockMicroCards';
import type { StocksViewProps } from './StocksTab';

export const StocksMobile: React.FC<StocksViewProps> = ({
  activeSubTab,
  onSubTabChange,
  searchQuery,
  isSearching,
  filteredSectors,
  expandedSectors,
  onToggleSector,
  quotes,
  focus,
  onSelectFocus,
}) => {
  return (
    <div className="space-y-3">
      <div className="w-full bg-[#131b2e] p-1.5 rounded-2xl border border-emerald-500/25 grid grid-cols-2 gap-1.5 select-none shadow-lg">
        <button
          type="button"
          onClick={() => onSubTabChange('SECTOR')}
          className={`py-2.5 text-center text-xs font-black uppercase tracking-wider rounded-xl transition-all ${
            activeSubTab === 'SECTOR'
              ? 'bg-[#1e293b] text-emerald-400 shadow-md border border-emerald-500/40'
              : 'text-gray-400'
          }`}
        >
          SECTOR
        </button>
        <button
          type="button"
          onClick={() => onSubTabChange('INDICES')}
          className={`py-2.5 text-center text-xs font-black uppercase tracking-wider rounded-xl transition-all ${
            activeSubTab === 'INDICES'
              ? 'bg-[#1e293b] text-emerald-400 shadow-md border border-emerald-500/40'
              : 'text-gray-400'
          }`}
        >
          INDICES
        </button>
      </div>

      {activeSubTab === 'SECTOR' ? (
        <div className="space-y-2 select-none">
          {filteredSectors.map((sector: SectorItem) => {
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
                  className="flex items-center justify-between px-3.5 py-3 cursor-pointer"
                >
                  <div className="flex items-center gap-2 overflow-hidden">
                    <span className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 border ${badge.bg} ${badge.text} ${badge.border}`}>
                      <SectorIcon id={sector.id} />
                    </span>
                    <span className="text-xs font-bold uppercase tracking-wide text-white truncate">{sector.name}</span>
                    <span className="text-[10px] text-gray-500 shrink-0">{sector.stocks.length}</span>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <div className="flex items-center gap-1.5 text-[11px] font-mono font-bold">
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
                    <ChevronDown size={15} className={`text-gray-400 transition-transform ${isExpanded ? 'rotate-180 text-emerald-400' : ''}`} />
                  </div>
                </div>

                {isExpanded && (
                  <div className="border-t border-gray-800/70 bg-[#090f1d] p-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1.5">
                        {leftStocks.map((stock) => (
                          <LeftStockCard key={stock.symbol} stock={stock} isFocused={focus === stock.symbol} onSelect={onSelectFocus} maxPct={maxGPct} />
                        ))}
                      </div>
                      <div className="space-y-1.5">
                        {losers.map((stock) => (
                          <RightStockCard key={stock.symbol} stock={stock} isFocused={focus === stock.symbol} onSelect={onSelectFocus} maxPct={maxLPct} />
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <IndicesView searchQuery={searchQuery} />
      )}
    </div>
  );
};