import React, { useState } from 'react';
import { ChevronDown, BarChart2 } from 'lucide-react';
import { INITIAL_SECTORS_DATA, SectorItem, StockItem } from '../data/sectorsData';

type StockSubTab = 'SECTOR' | 'INDICES';

// Har sector ke badge ka unique visual color scheme (Screenshot ke reference ke mutabiq)
const getSectorBadgeStyle = (id: string): { bg: string; text: string; border: string; abbr: string } => {
  switch (id) {
    case 'auto':
      return { bg: 'bg-[#b45309]/20', text: 'text-amber-400', border: 'border-amber-500/30', abbr: 'AU' };
    case 'it':
      return { bg: 'bg-[#991b1b]/20', text: 'text-red-400', border: 'border-red-600/30', abbr: 'IT' };
    case 'metal':
      return { bg: 'bg-[#0e7490]/20', text: 'text-cyan-400', border: 'border-cyan-500/30', abbr: 'ME' };
    case 'oil_gas':
      return { bg: 'bg-[#c2410c]/20', text: 'text-orange-400', border: 'border-orange-600/30', abbr: 'OI' };
    case 'pharma':
      return { bg: 'bg-[#0f766e]/20', text: 'text-teal-400', border: 'border-teal-500/30', abbr: 'PH' };
    case 'psu_bank':
      return { bg: 'bg-[#047857]/20', text: 'text-emerald-400', border: 'border-emerald-600/30', abbr: 'PS' };
    case 'pvt_bank':
      return { bg: 'bg-[#6b21a8]/20', text: 'text-purple-300', border: 'border-purple-600/30', abbr: 'PV' };
    case 'realty':
      return { bg: 'bg-[#86198f]/20', text: 'text-fuchsia-300', border: 'border-fuchsia-600/30', abbr: 'RE' };
    case 'fmcg':
      return { bg: 'bg-[#4338ca]/20', text: 'text-indigo-300', border: 'border-indigo-600/30', abbr: 'FM' };
    case 'financials':
      return { bg: 'bg-[#365314]/30', text: 'text-lime-400', border: 'border-lime-600/30', abbr: 'FI' };
    case 'energy':
      return { bg: 'bg-[#881337]/25', text: 'text-rose-300', border: 'border-rose-600/30', abbr: 'EN' };
    case 'consumer':
      return { bg: 'bg-[#1d4ed8]/20', text: 'text-blue-400', border: 'border-blue-600/30', abbr: 'CO' };
    case 'chemicals':
      return { bg: 'bg-[#3730a3]/20', text: 'text-indigo-400', border: 'border-indigo-600/30', abbr: 'CH' };
    case 'infra':
      return { bg: 'bg-[#065f46]/25', text: 'text-emerald-300', border: 'border-emerald-600/30', abbr: 'IN' };
    case 'defence':
      return { bg: 'bg-[#115e59]/25', text: 'text-teal-300', border: 'border-teal-600/30', abbr: 'DE' };
    case 'auto_ancillary':
      return { bg: 'bg-[#78350f]/25', text: 'text-amber-300', border: 'border-amber-600/30', abbr: 'AA' };
    case 'cement':
      return { bg: 'bg-[#334155]/30', text: 'text-slate-300', border: 'border-slate-600/30', abbr: 'CE' };
    case 'breweries':
      return { bg: 'bg-[#713f12]/30', text: 'text-yellow-400', border: 'border-yellow-600/30', abbr: 'BR' };
    case 'telecom':
      return { bg: 'bg-[#155e75]/25', text: 'text-cyan-300', border: 'border-cyan-600/30', abbr: 'TE' };
    case 'retail':
      return { bg: 'bg-[#9d174d]/20', text: 'text-pink-300', border: 'border-pink-600/30', abbr: 'RT' };
    case 'insurance':
      return { bg: 'bg-[#1e3a8a]/25', text: 'text-blue-300', border: 'border-blue-600/30', abbr: 'IS' };
    case 'new_age':
      return { bg: 'bg-[#581c87]/25', text: 'text-purple-400', border: 'border-purple-600/30', abbr: 'NA' };
    default:
      return { bg: 'bg-gray-800', text: 'text-gray-300', border: 'border-gray-700', abbr: id.slice(0, 2).toUpperCase() };
  }
};

// Stock 2-Letter Circular Abbreviation Badge
const StockBadge = ({ symbol }: { symbol: string }) => {
  const abbr = symbol.slice(0, 2).toUpperCase();
  return (
    <span className="w-5 h-5 md:w-6 md:h-6 rounded-full bg-[#1e293b] border border-gray-700 text-[9px] md:text-[10px] font-bold text-gray-300 flex items-center justify-center shrink-0">
      {abbr}
    </span>
  );
};

export const StocksTab: React.FC = () => {
  const [activeSubTab, setActiveSubTab] = useState<StockSubTab>('SECTOR');
  
  // Independent Accordion State: ek sath multiple sectors khol ya band kar sakte hain
  const [expandedSectors, setExpandedSectors] = useState<Record<string, boolean>>({
    auto: true, // AUTO sector default open rahega preview ke liye
  });

  const toggleSector = (sectorId: string) => {
    setExpandedSectors((prev) => ({
      ...prev,
      [sectorId]: !prev[sectorId],
    }));
  };

  return (
    <div className="space-y-3 md:space-y-4">
      {/* 1. Sub-Tabs Toggle Strip: Mobile 50/50 Full Width | PC Sleek Compact */}
      <div className="w-full md:max-w-md bg-[#131b2e] p-1 rounded-2xl border border-emerald-500/20 grid grid-cols-2 gap-1 select-none">
        <button
          onClick={() => setActiveSubTab('SECTOR')}
          className={`py-2 text-center text-xs font-bold uppercase tracking-wider rounded-xl transition-all duration-200 ${
            activeSubTab === 'SECTOR'
              ? 'bg-[#1e293b] text-emerald-400 shadow-md border border-emerald-500/30'
              : 'text-gray-400 hover:text-white'
          }`}
        >
          SECTOR
        </button>

        <button
          onClick={() => setActiveSubTab('INDICES')}
          className={`py-2 text-center text-xs font-bold uppercase tracking-wider rounded-xl transition-all duration-200 ${
            activeSubTab === 'INDICES'
              ? 'bg-[#1e293b] text-emerald-400 shadow-md border border-emerald-500/30'
              : 'text-gray-400 hover:text-white'
          }`}
        >
          INDICES
        </button>
      </div>

      {/* 2. SECTOR VIEW: Accordion List of 22 Sectors */}
      {activeSubTab === 'SECTOR' && (
        <div className="space-y-2 select-none">
          {INITIAL_SECTORS_DATA.map((sector: SectorItem) => {
            const isExpanded = !!expandedSectors[sector.id];
            const badge = getSectorBadgeStyle(sector.id);

            // Symmetrical Waterfall Mirror Division
            // Live aane par positive gainers left me aur negative losers right me sort honge
            const mid = Math.ceil(sector.stocks.length / 2);
            const leftStocks = sector.stocks.slice(0, mid);
            const rightStocks = sector.stocks.slice(mid);

            return (
              <div
                key={sector.id}
                className="bg-[#0e1626] rounded-2xl border border-gray-800/80 overflow-hidden shadow-sm transition-colors duration-150"
              >
                {/* Sector Collapsed Header Row */}
                <div
                  onClick={() => toggleSector(sector.id)}
                  className="flex items-center justify-between px-3.5 py-3 md:px-5 md:py-3.5 cursor-pointer hover:bg-[#131c31]/50 transition-colors"
                >
                  {/* Left: 2-Letter Badge + Sector Name + Stocks Count */}
                  <div className="flex items-center gap-2.5 overflow-hidden">
                    <span
                      className={`w-6 h-6 md:w-7 md:h-7 rounded-full flex items-center justify-center text-[10px] md:text-xs font-extrabold shrink-0 border ${badge.bg} ${badge.text} ${badge.border}`}
                    >
                      {badge.abbr}
                    </span>
                    <span className="text-xs md:text-sm font-bold uppercase tracking-wide text-white whitespace-nowrap">
                      {sector.name}
                    </span>
                    <span className="text-[10px] md:text-xs text-gray-500 font-medium whitespace-nowrap">
                      {sector.stocks.length} stocks
                    </span>
                  </div>

                  {/* Right: Advance/Decline (0↑ 0↓ Baseline) + Chevron */}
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

                {/* Sector Expanded State: Symmetrical Waterfall Grid */}
                {isExpanded && (
                  <div className="border-t border-gray-800/70 bg-[#090f1d] p-2.5 md:p-4">
                    <div className="grid grid-cols-2 gap-2 md:gap-3">
                      {/* Left Column (Gainers Stream) */}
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

                      {/* Right Column (Losers Stream - Mirror Symmetry) */}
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
      )}

      {/* 3. INDICES VIEW (Standby - Jab bolenge tab banega) */}
      {activeSubTab === 'INDICES' && <div></div>}
    </div>
  );
};
