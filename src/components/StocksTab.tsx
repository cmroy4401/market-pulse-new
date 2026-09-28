import React, { useState } from 'react';

type StockSubTab = 'SECTOR' | 'INDICES';

export const StocksTab: React.FC = () => {
  const [activeSubTab, setActiveSubTab] = useState<StockSubTab>('SECTOR');

  return (
    <div className="space-y-4">
      {/* Sirf 2 Sub-Tabs: SECTOR aur INDICES */}
      <div className="flex items-center gap-2 bg-[#0b1329] p-1 rounded-lg border border-gray-800 w-fit">
        <button
          onClick={() => setActiveSubTab('SECTOR')}
          className={`px-4 py-1.5 rounded-md text-xs font-bold uppercase tracking-wider transition-all duration-200 ${
            activeSubTab === 'SECTOR'
              ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/50 shadow-sm'
              : 'text-gray-400 hover:text-gray-200'
          }`}
        >
          SECTOR
        </button>

        <button
          onClick={() => setActiveSubTab('INDICES')}
          className={`px-4 py-1.5 rounded-md text-xs font-bold uppercase tracking-wider transition-all duration-200 ${
            activeSubTab === 'INDICES'
              ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/50 shadow-sm'
              : 'text-gray-400 hover:text-gray-200'
          }`}
        >
          INDICES
        </button>
      </div>

      {/* Neeche ka poora area 100% BLANK hai */}
      <div>
        {activeSubTab === 'SECTOR' && (
          <div>
            {/* Sector content yahan aayega jab aap bolenge */}
          </div>
        )}

        {activeSubTab === 'INDICES' && (
          <div>
            {/* Indices content yahan aayega jab aap bolenge */}
          </div>
        )}
      </div>
    </div>
  );
};
