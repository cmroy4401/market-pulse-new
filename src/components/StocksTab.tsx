import React, { useState } from 'react';

type StockSubTab = 'SECTOR' | 'INDICES';

export const StocksTab: React.FC = () => {
  const [activeSubTab, setActiveSubTab] = useState<StockSubTab>('SECTOR');

  return (
    <div className="space-y-4">
      {/* Sub-Tabs: Mobile me Full-Width 50-50 Split (Left se Center & Center se Right) | PC me Sleek Compact Width */}
      <div className="w-full md:max-w-md bg-[#131b2e] p-1 rounded-2xl border border-emerald-500/20 grid grid-cols-2 gap-1 select-none">
        {/* Tab 1: SECTOR (Left to Center) */}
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

        {/* Tab 2: INDICES (Center to Right) */}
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

      {/* Neeche ka poora area 100% BLANK hai */}
      <div>
        {activeSubTab === 'SECTOR' && (
          <div>
            {/* SECTOR view content yahan aayega */}
          </div>
        )}

        {activeSubTab === 'INDICES' && (
          <div>
            {/* INDICES view content yahan aayega */}
          </div>
        )}
      </div>
    </div>
  );
};
