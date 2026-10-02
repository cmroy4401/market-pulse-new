import React, { useMemo } from 'react';
import { INITIAL_SECTORS_DATA, SectorItem } from '../data/sectorsData';
import { useMarketStore } from '../store/useMarketStore';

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
  // Central Zustand Store se real quotes subscribe
  const quotes = useMarketStore((state) => state.quotes);
  const openChart = useMarketStore((state) => state.openChart);

  // Check if live data is actively feeding
  const hasLiveData = useMemo(() => {
    return Object.values(quotes).some((q) => q && q.ltp > 0);
  }, [quotes]);

  const evaluatedSectors: EvaluatedSector[] = useMemo(() => {
    if (!hasLiveData) return [];

    return sectors.map((sector) => {
      // Sector ke valid live stocks filter karo
      const validStocks = sector.stocks
        .map((st) => {
          const q = quotes[st.symbol];
          return q && q.ltp > 0
            ? { symbol: st.symbol, changePct: q.changePct, ltp: q.ltp }
            : null;
        })
        .filter((st): st is { symbol: string; changePct: number; ltp: number } => Boolean(st));

      const adv = validStocks.filter((st) => st.changePct > 0).length;
      const dec = validStocks.filter((st) => st.changePct < 0).length;

      let driver = '--';
      if (validStocks.length > 0) {
        const sortedByMove = [...validStocks].sort(
          (a, b) => Math.abs(b.changePct) - Math.abs(a.changePct)
        );
        const top = sortedByMove[0];
        driver = `${top.symbol} (${top.changePct > 0 ? '+' : ''}${top.changePct.toFixed(2)}%)`;
      }

      // Sector ka change % — pehle OFFICIAL NSE index quote, fallback stocks average
      const indexQuote = sector.indexSymbol ? quotes[sector.indexSymbol] : undefined;
      const totalChange = validStocks.reduce((acc, st) => acc + st.changePct, 0);
      const sectorChange =
        indexQuote && indexQuote.ltp > 0
          ? indexQuote.changePct
          : validStocks.length > 0
          ? totalChange / validStocks.length
          : 0;

      let tag: AITagType = 'RANGE BOUND';
      let isTrap = false;
      let trapMsg: string | null = null;

      const change = sectorChange;

      if (change > 0.3 && adv <= 2 && dec >= 4) {
        tag = 'BULL TRAP';
        isTrap = true;
        trapMsg = 'Low Breadth (Heavyweight Pulling Only)';
      } else if (change < -0.3 && dec <= 2 && adv >= 4) {
        tag = 'BEAR TRAP';
        isTrap = true;
        trapMsg = 'Fake Breakdown (Broad Stocks Stable)';
      } else if (change > 0.5 && adv >= validStocks.length * 0.65) {
        tag = 'STRONG INFLOW';
      } else if (change < -0.5 && dec >= validStocks.length * 0.65) {
        tag = 'BROAD SELLING';
      }

      return {
        ...sector,
        changePercent: Number(sectorChange.toFixed(2)),
        aiTag: tag,
        advCount: adv,
        decCount: dec,
        keyDriver: driver,
        isTrap,
        trapMessage: trapMsg,
      };
    });
  }, [sectors, quotes, hasLiveData]);

  const leaders = useMemo(() => {
    if (!hasLiveData) return [];
    return [...evaluatedSectors].sort((a, b) => (b.changePercent ?? 0) - (a.changePercent ?? 0)).slice(0, 4);
  }, [evaluatedSectors, hasLiveData]);

  const draggers = useMemo(() => {
    if (!hasLiveData) return [];
    return [...evaluatedSectors].sort((a, b) => (a.changePercent ?? 0) - (b.changePercent ?? 0)).slice(0, 4);
  }, [evaluatedSectors, hasLiveData]);

  const blankSlots = [0, 1, 2, 3];

  const renderCard = (
    sector: EvaluatedSector | null,
    isLeaderZone: boolean,
    slotIndex: number
  ) => {
    const responsiveClass = slotIndex >= 2 ? 'hidden md:flex' : 'flex';

    if (!hasLiveData || !sector) {
      return (
        <div
          key={slotIndex}
          className={`${responsiveClass} flex-col justify-between bg-[#0b1222] border border-gray-800 rounded-lg p-3 text-white transition-all`}
        >
          <div className="flex items-center justify-between pb-1.5 border-b border-gray-800/80">
            <span className="text-xs font-bold text-gray-500 font-mono">--</span>
            <span className="text-xs font-bold font-mono text-gray-500">--</span>
          </div>

          <div className="my-2">
            <span className="inline-block px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-gray-800/60 text-gray-500 border border-gray-700/60">
              --
            </span>
          </div>

          <div className="space-y-1 text-[10px] font-mono text-gray-500 pt-1 border-t border-gray-800/60">
            <div className="flex justify-between">
              <span>ADV: --</span>
              <span>DEC: --</span>
            </div>
            <div className="truncate">DRIVER: --</div>
          </div>

          <div className="mt-2 pt-1.5 border-t border-gray-800/60 text-[9px] font-mono text-gray-600">
            TRAP: --
          </div>
        </div>
      );
    }

    const borderClass = sector.isTrap
      ? 'border-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.25)]'
      : isLeaderZone
      ? 'border-emerald-500/80'
      : 'border-rose-500/80';

    const driverSymbol = sector.keyDriver ? sector.keyDriver.split(' ')[0] : null;

    return (
      <div
        key={sector.id}
        onClick={() => {
          if (sector.indexSymbol || sector.name) {
            openChart({
              name: sector.name,
              symbol: sector.indexSymbol || sector.name,
              isIndex: true,
            });
          }
        }}
        className={`${responsiveClass} flex-col justify-between bg-[#0b1222] border ${borderClass} rounded-lg p-3 text-white transition-all cursor-pointer hover:brightness-110 active:scale-[0.99]`}
      >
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

        <div className="space-y-1 text-[10px] font-mono text-gray-300 pt-1 border-t border-gray-800/80">
          <div className="flex justify-between">
            <span className="text-emerald-400">ADV: {sector.advCount}</span>
            <span className="text-rose-400">DEC: {sector.decCount}</span>
          </div>
          <div
            className="truncate text-gray-200 hover:text-emerald-300 transition-colors cursor-pointer"
            title={sector.keyDriver ?? '--'}
            onClick={(e) => {
              if (driverSymbol && driverSymbol !== '--') {
                e.stopPropagation();
                openChart({ name: driverSymbol, symbol: driverSymbol });
              }
            }}
          >
            DRIVER: <span className="underline decoration-dotted underline-offset-2">{sector.keyDriver}</span>
          </div>
        </div>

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
      <div className="pb-2 border-b border-gray-800">
        <h2 className="text-sm md:text-base font-bold text-white uppercase tracking-wider">
          SECTOR A.I. INTELLIGENCE HUB
        </h2>
        <p className="text-[10px] md:text-[11px] text-gray-400">
          Real-time Breadth · Smart Money Inflow · Trap Alert Radar
        </p>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-400 uppercase tracking-wider">
          <span>🟢</span>
          <span>TOP MOMENTUM LEADERS</span>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
          {hasLiveData
            ? leaders.map((sector, idx) => renderCard(sector, true, idx))
            : blankSlots.map((idx) => renderCard(null, true, idx))}
        </div>
      </div>

      <div className="space-y-1.5 pt-1">
        <div className="flex items-center gap-1.5 text-xs font-bold text-rose-400 uppercase tracking-wider">
          <span>🔴</span>
          <span>TOP MOMENTUM DRAGGERS</span>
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

export default SectorAIHub;
