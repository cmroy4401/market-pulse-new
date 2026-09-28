import React, { useMemo } from 'react';
import { INITIAL_SECTORS_DATA, SectorItem } from '../data/sectorsData';

interface SectorAIHubProps {
  sectors?: SectorItem[];
}

export type AITagType = 'STRONG INFLOW' | 'BULL TRAP' | 'BEAR TRAP' | 'BROAD SELLING' | 'RANGE BOUND';

interface EvaluatedSector extends SectorItem {
  aiTag: AITagType | null;
  advCount: number | null;
  decCount: number | null;
  keyDriver: string | null;
  isTrap: boolean;
  trapMessage: string | null;
}

export const SectorAIHub: React.FC<SectorAIHubProps> = ({ sectors = INITIAL_SECTORS_DATA }) => {
  // 1. Check if real live data is actively feeding
  const hasLiveData = useMemo(() => {
    return sectors.length > 0 && sectors.some((s) => s.changePercent !== null && s.changePercent !== undefined);
  }, [sectors]);

  // 2. Real-time Evaluation (Runs strictly when live feed arrives)
  const evaluatedSectors: EvaluatedSector[] = useMemo(() => {
    if (!hasLiveData) return [];

    return sectors.map((sector) => {
      const validStocks = sector.stocks.filter((st) => st.price !== '--');
      const adv = validStocks.filter((st) => parseFloat(st.changePercent) > 0).length;
      const dec = validStocks.filter((st) => parseFloat(st.changePercent) < 0).length;

      // Determine Key Driver Stock (highest absolute % move)
      let driver = '--';
      if (validStocks.length > 0) {
        const sortedByMove = [...validStocks].sort(
          (a, b) => Math.abs(parseFloat(b.changePercent) || 0) - Math.abs(parseFloat(a.changePercent) || 0)
        );
        driver = `${sortedByMove[0].symbol} (${sortedByMove[0].changePercent}%)`;
      }

      // Trap & Momentum Detection Logic
      let tag: AITagType = 'RANGE BOUND';
      let isTrap = false;
      let trapMsg: string | null = null;

      const change = sector.changePercent ?? 0;

      // Bull Trap: Sector positive hai lekin stocks gir rahe hain
      if (change > 0.3 && adv <= 2 && dec >= 4) {
        tag = 'BULL TRAP';
        isTrap = true;
        trapMsg = 'Low Breadth (Heavyweight Pulling Only)';
      } 
      // Bear Trap: Sector negative hai lekin stocks green hain
      else if (change < -0.3 && dec <= 2 && adv >= 4) {
        tag = 'BEAR TRAP';
        isTrap = true;
        trapMsg = 'Fake Breakdown (Broad Stocks Stable)';
      } 
      // Strong Momentum
      else if (change > 0.5 && adv >= validStocks.length * 0.65) {
        tag = 'STRONG INFLOW';
      } 
      else if (change < -0.5 && dec >= validStocks.length * 0.65) {
        tag = 'BROAD SELLING';
      }

      return {
        ...sector,
        aiTag: tag,
        advCount: adv,
        decCount: dec,
        keyDriver: driver,
        isTrap,
        trapMessage: trapMsg,
      };
    });
  }, [sectors, hasLiveData]);

  // 3. Top 4 Leaders & Top 4 Draggers (Sorted strictly on live % change)
  const leaders = useMemo(() => {
    if (!hasLiveData) return [];
    return [...evaluatedSectors].sort((a, b) => (b.changePercent ?? 0) - (a.changePercent ?? 0)).slice(0, 4);
  }, [evaluatedSectors, hasLiveData]);

  const draggers = useMemo(() => {
    if (!hasLiveData) return [];
    return [...evaluatedSectors].sort((a, b) => (a.changePercent ?? 0) - (b.changePercent ?? 0)).slice(0, 4);
  }, [evaluatedSectors, hasLiveData]);

  // Offline Blank Placeholders: 4 Slots (2 on mobile, 4 on PC)
  const blankSlots = [0, 1, 2, 3];

  // Helper: Render Card
  const renderCard = (
    sector: EvaluatedSector | null,
    isLeaderZone: boolean,
    slotIndex: number
  ) => {
    // Responsive Visibility: Slots 0 & 1 visible on mobile; Slots 2 & 3 hidden on mobile, visible on desktop (md:flex)
    const responsiveClass = slotIndex >= 2 ? 'hidden md:flex' : 'flex';

    // Offline / No Live Data State (Pure Blank Placeholders)
    if (!hasLiveData || !sector) {
      return (
        <div
          key={slotIndex}
          className={`${responsiveClass} flex-col justify-between bg-[#0b1222] border border-gray-800 rounded-lg p-3 text-white transition-all`}
        >
          {/* Top: Sector & % */}
          <div className="flex items-center justify-between pb-1.5 border-b border-gray-800/80">
            <span className="text-xs font-bold text-gray-500 font-mono">--</span>
            <span className="text-xs font-bold font-mono text-gray-500">--</span>
          </div>

          {/* Middle: Badge Placeholder */}
          <div className="my-2">
            <span className="inline-block px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-gray-800/60 text-gray-500 border border-gray-700/60">
              --
            </span>
          </div>

          {/* Bottom: Adv/Dec & Driver */}
          <div className="space-y-1 text-[10px] font-mono text-gray-500 pt-1 border-t border-gray-800/60">
            <div className="flex justify-between">
              <span>ADV: --</span>
              <span>DEC: --</span>
            </div>
            <div className="truncate">DRIVER: --</div>
          </div>

          {/* Trap Warning Line Placeholder */}
          <div className="mt-2 pt-1.5 border-t border-gray-800/60 text-[9px] font-mono text-gray-600">
            TRAP: --
          </div>
        </div>
      );
    }

    // Live Market Active State:
    // Dynamic Border: Amber/Orange override on Trap, else Green for Leader / Red for Dragger
    const borderClass = sector.isTrap
      ? 'border-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.25)]'
      : isLeaderZone
      ? 'border-emerald-500/80'
      : 'border-rose-500/80';

    return (
      <div
        key={sector.id}
        className={`${responsiveClass} flex-col justify-between bg-[#0b1222] border ${borderClass} rounded-lg p-3 text-white transition-all`}
      >
        {/* Top: Sector Name + Live % */}
        <div className="flex items-center justify-between pb-1.5 border-b border-gray-800/80">
          <span className="text-xs font-bold text-white uppercase tracking-wider truncate">
            {sector.name}
          </span>
          <span
            className={`text-xs font-mono font-bold ${
              (sector.changePercent ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {(sector.changePercent ?? 0) >= 0 ? '+' : ''}
            {(sector.changePercent ?? 0).toFixed(2)}%
          </span>
        </div>

        {/* Middle: Live Glowing AI Badge */}
        <div className="my-2">
          {sector.aiTag === 'STRONG INFLOW' && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-950/60 text-emerald-400 border border-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.3)]">
              🚀 STRONG INFLOW
            </span>
          )}
          {sector.aiTag === 'BULL TRAP' && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-950/60 text-amber-400 border border-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.3)]">
              ⚠️ BULL TRAP
            </span>
          )}
          {sector.aiTag === 'BEAR TRAP' && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-purple-950/60 text-purple-400 border border-purple-500 shadow-[0_0_8px_rgba(168,85,247,0.3)]">
              🪤 BEAR TRAP
            </span>
          )}
          {sector.aiTag === 'BROAD SELLING' && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-rose-950/60 text-rose-400 border border-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.3)]">
              🔻 BROAD SELLING
            </span>
          )}
          {sector.aiTag === 'RANGE BOUND' && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-blue-950/40 text-blue-400 border border-blue-500/50">
              ⚖️ RANGE BOUND
            </span>
          )}
        </div>

        {/* Bottom: Breadth & Key Driver */}
        <div className="space-y-1 text-[10px] font-mono text-gray-300 pt-1 border-t border-gray-800/80">
          <div className="flex justify-between">
            <span className="text-emerald-400">ADV: {sector.advCount}</span>
            <span className="text-rose-400">DEC: {sector.decCount}</span>
          </div>
          <div className="truncate text-gray-200" title={sector.keyDriver ?? '--'}>
            DRIVER: {sector.keyDriver}
          </div>
        </div>

        {/* Dynamic Trap Warning Strip (Directly below Driver) */}
        {sector.isTrap ? (
          <div className="mt-2 pt-1.5 border-t border-amber-500/40 text-[9px] font-bold text-amber-400 flex items-center gap-1 tracking-tight">
            <span>⚠️ TRAP ALERT:</span>
            <span className="truncate">{sector.trapMessage}</span>
          </div>
        ) : (
          <div className="mt-2 pt-1.5 border-t border-gray-800/80 text-[9px] font-mono text-gray-500">
            TRAP: NONE
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="bg-[#0f172a] rounded-xl border border-emerald-500 p-3.5 md:p-4 text-white shadow-lg space-y-4">
      {/* 1. Header Bar */}
      <div className="flex items-center justify-between pb-2 border-b border-gray-800">
        <div>
          <h2 className="text-sm md:text-base font-bold text-white uppercase tracking-wider">
            SECTOR A.I. INTELLIGENCE HUB
          </h2>
          <p className="text-[10px] md:text-[11px] text-gray-400">
            Real-time Breadth · Smart Money Inflow · Trap Alert Radar
          </p>
        </div>

        <div className="text-[10px] font-mono font-bold text-gray-400">
          {hasLiveData ? 'RADAR ACTIVE' : 'RADAR STANDBY'}
        </div>
      </div>

      {/* 2. Top Momentum Leaders Zone */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-400 uppercase tracking-wider">
          <span>🟢</span>
          <span>TOP MOMENTUM LEADERS</span>
          <span className="text-[10px] text-gray-500 font-normal">
            (Mobile: 2 · PC: 4)
          </span>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
          {hasLiveData
            ? leaders.map((sector, idx) => renderCard(sector, true, idx))
            : blankSlots.map((idx) => renderCard(null, true, idx))}
        </div>
      </div>

      {/* 3. Top Momentum Draggers Zone */}
      <div className="space-y-1.5 pt-1">
        <div className="flex items-center gap-1.5 text-xs font-bold text-rose-400 uppercase tracking-wider">
          <span>🔴</span>
          <span>TOP MOMENTUM DRAGGERS</span>
          <span className="text-[10px] text-gray-500 font-normal">
            (Mobile: 2 · PC: 4)
          </span>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
          {hasLiveData
            ? draggers.map((sector, idx) => renderCard(sector, false, idx))
            : blankSlots.map((idx) => renderCard(null, false, idx))}
        </div>
      </div>
    </div>
  );
};
        
