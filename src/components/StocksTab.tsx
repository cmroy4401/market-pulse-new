import React, { useState } from 'react';

type StockSubTab = 'SECTOR' | 'INDICES';

export const StocksTab: React.FC = () => {
  const [activeSubTab, setActiveSubTab] = useState<StockSubTab>('SECTOR');

  return (
    <div className="space-y-4">
      {/* 2 Sub-Tabs: SECTOR aur INDICES */}
      <div className="flex items-center gap-2 bg-[#0c1322] p-1.5 rounded-lg border border-emerald-500/30 w-fit">
        <button
          onClick={() => setActiveSubTab('SECTOR')}
          className={`px-4 py-1.5 rounded-md text-xs font-bold uppercase tracking-wider transition-all duration-200 ${
            activeSubTab === 'SECTOR'
              ? 'bg-[#1e293b] text-emerald-400 border border-emerald-500/50 shadow-sm'
              : 'text-white hover:text-emerald-400 hover:bg-[#1e293b]/40'
          }`}
        >
          SECTOR
        </button>

        <button
          onClick={() => setActiveSubTab('INDICES')}
          className={`px-4 py-1.5 rounded-md text-xs font-bold uppercase tracking-wider transition-all duration-200 ${
            activeSubTab === 'INDICES'
              ? 'bg-[#1e293b] text-emerald-400 border border-emerald-500/50 shadow-sm'
              : 'text-white hover:text-emerald-400 hover:bg-[#1e293b]/40'
          }`}
        >
          INDICES
        </button>
      </div>

      {/* Neeche ka area 100% BLANK hai - yahan agla content aayega */}
      <div>
        {activeSubTab === 'SECTOR' && (
          <div>
            {/* SECTOR view content */}
          </div>
        )}

        {activeSubTab === 'INDICES' && (
          <div>
            {/* INDICES view content */}
          </div>
        )}
      </div>
    </div>
  );
};
