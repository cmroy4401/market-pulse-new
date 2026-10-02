import React, { useMemo } from 'react';
import { INITIAL_SECTORS_DATA, SectorItem } from '../data/sectorsData';
import { useMarketStore } from '../store/useMarketStore';

interface SectorHeatmapProps {
  sectors?: SectorItem[];
}

export const SectorHeatmap: React.FC<SectorHeatmapProps> = ({ sectors = INITIAL_SECTORS_DATA }) => {
  // Central store se real quotes subscribe
  const quotes = useMarketStore((state) => state.quotes);
  const openIndexModal = useMarketStore((state) => state.openIndexModal);

  // Har sector ka % directly uske OFFICIAL NSE index quote se — koi stock-average fallback NAHI
  const liveSectors = useMemo(() => {
    return sectors.map((sector) => {
      const indexQuote = sector.indexSymbol ? quotes[sector.indexSymbol] : undefined;
      if (indexQuote && indexQuote.ltp > 0) {
        return {
          ...sector,
          changePercent: Number(indexQuote.changePct.toFixed(2)),
          pointChange: null,
        };
      }

      // Index ka data nahi aaya — tile blank (--) dikhega, AlertNotificationCenter me warning jayegi
      return {
        ...sector,
        changePercent: null,
        pointChange: null,
      };
    });
  }, [sectors, quotes]);

  // Check if live data is actively feeding
  const hasLiveData = useMemo(() => {
    return liveSectors.some((s) => s.changePercent !== null && s.changePercent !== undefined);
  }, [liveSectors]);

  // Overall Market Sorted List
  const displaySectors = useMemo(() => {
    if (!hasLiveData) return liveSectors;
    return [...liveSectors].sort((a, b) => (b.changePercent ?? 0) - (a.changePercent ?? 0));
  }, [liveSectors, hasLiveData]);

  // Live Gainers & Losers
  const gainersList = useMemo(() => {
    if (!hasLiveData) return [];
    return displaySectors.filter((s) => (s.changePercent ?? 0) >= 0);
  }, [displaySectors, hasLiveData]);

  const losersList = useMemo(() => {
    if (!hasLiveData) return [];
    return displaySectors.filter((s) => (s.changePercent ?? 0) < 0);
  }, [displaySectors, hasLiveData]);

  // Dynamic Up / Down Counts
  const upCount = useMemo(() => {
    if (!hasLiveData) return null;
    return gainersList.length;
  }, [gainersList, hasLiveData]);

  const downCount = useMemo(() => {
    if (!hasLiveData || upCount === null) return null;
    return losersList.length;
  }, [losersList, hasLiveData, upCount]);

  const greenRatio = useMemo(() => {
    if (!hasLiveData || upCount === null) return null;
    const totalWithData = displaySectors.filter((s) => s.changePercent !== null).length;
    return totalWithData > 0 ? Math.round((upCount / totalWithData) * 100) : null;
  }, [displaySectors, hasLiveData, upCount]);

  const redRatio = greenRatio !== null ? 100 - greenRatio : null;

  // Bar height scaling (Max 58px)
  const maxAbsChange = useMemo(() => {
    if (!hasLiveData) return 1;
    const maxVal = Math.max(
      ...displaySectors.map((s) => (s.changePercent !== null ? Math.abs(s.changePercent) : 0))
    );
    return maxVal > 0 ? maxVal : 1;
  }, [displaySectors, hasLiveData]);

  // Reusable Sector Column Bar
  const renderSectorBar = (sector: SectorItem, rankNumber?: number) => {
    const hasVal = sector.changePercent !== null && sector.changePercent !== undefined;
    const isPositive = hasVal && (sector.changePercent ?? 0) >= 0;

    const barHeight = hasVal
      ? Math.max(
          8,
          Math.min(58, Math.round((Math.abs(sector.changePercent ?? 0) / maxAbsChange) * 58))
        )
      : 0;

    return (
      <div key={sector.id} onClick={() => openIndexModal({ name: sector.name, symbol: sector.indexSymbol || sector.name, url: `https://in.tradingview.com/chart/?symbol=NSE:${encodeURIComponent((sector.indexSymbol || sector.name).replace(/[^a-zA-Z0-9]/g, ""))}` })} className="flex flex-col items-center w-[66px] md:w-[72px] shrink-0 cursor-pointer hover:scale-[1.02] active:scale-[0.98] transition-transform"
      >
        {/* Upper Zone */}
        <div className="h-[75px] w-full flex flex-col justify-end items-center">
          {hasVal && isPositive ? (
            <>
              <span className="text-[10px] md:text-[11px] font-mono font-bold text-emerald-400 mb-1 leading-none">
                +{(sector.changePercent ?? 0).toFixed(2)}%
              </span>
              <div
                className="w-11 md:w-12 bg-emerald-500 rounded-t-md shadow-sm transition-all duration-300"
                style={{ height: `${barHeight}px` }}
              />
            </>
          ) : !hasVal ? (
            <span className="text-[10px] font-mono text-gray-600 mb-1">--</span>
          ) : null}
        </div>

        {/* Zero Baseline Neutral Axis */}
        <div className="w-full border-t border-gray-700/80 my-0" />

        {/* Lower Zone */}
        <div className="h-[75px] w-full flex flex-col justify-start items-center">
          {hasVal && !isPositive ? (
            <>
              <div
                className="w-11 md:w-12 bg-rose-500 rounded-b-md shadow-sm transition-all duration-300"
                style={{ height: `${barHeight}px` }}
              />
              <span className="text-[10px] md:text-[11px] font-mono font-bold text-rose-400 mt-1 leading-none">
                {(sector.changePercent ?? 0).toFixed(2)}%
              </span>
            </>
          ) : !hasVal ? (
            <span className="text-[10px] font-mono text-gray-600 mt-1">--</span>
          ) : null}
        </div>

        {/* Bottom Details */}
        <div className="flex flex-col items-center text-center mt-1 w-full">
          <span className="text-[9px] font-mono text-gray-500">
            {sector.pointChange !== null && sector.pointChange !== undefined
              ? sector.pointChange > 0
                ? `+₹${sector.pointChange.toFixed(2)}`
                : `-₹${Math.abs(sector.pointChange).toFixed(2)}`
              : '--'}
          </span>

          <span className="text-[9px] md:text-[10px] font-bold text-gray-300 uppercase truncate w-full tracking-tighter mt-0.5">
            {rankNumber ? `${rankNumber}. ${sector.name}` : sector.name}
          </span>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* 1. MOBILE VIEW: 1 Single Waterfall Track */}
      <div className="block md:hidden bg-[#0f172a] rounded-xl border border-emerald-500 p-3.5 text-white shadow-lg space-y-3">
        <div className="flex items-center justify-between pb-2 border-b border-gray-800/80">
          <div>
            <h2 className="text-sm font-bold text-white uppercase tracking-wider">
              SECTOR HEATMAP
            </h2>
            <p className="text-[10px] text-gray-400">
              Strongest (left) to weakest (right) · scroll sideways
            </p>
          </div>

          <div className="flex items-center gap-1.5 text-xs font-semibold">
            {hasLiveData ? (
              <>
                <span className="text-emerald-400">{upCount} up</span>
                <span className="text-gray-500">·</span>
                <span className="text-rose-400">{downCount} down</span>
              </>
            ) : (
              <span className="text-gray-500 font-mono">-- up · -- down</span>
            )}
          </div>
        </div>

        {/* Sentiment Bar */}
        <div>
          <div className="flex items-center justify-between text-[10px] font-semibold text-gray-400 mb-1">
            <span>Market sentiment</span>
            <span className="font-mono text-gray-400">
              {hasLiveData ? (
                <>
                  <span className="text-emerald-400">{greenRatio}%</span> vs{' '}
                  <span className="text-rose-400">{redRatio}%</span>
                </>
              ) : (
                '-- vs --'
              )}
            </span>
          </div>

          <div className="w-full h-1.5 bg-gray-800 rounded-full overflow-hidden flex">
            {hasLiveData ? (
              <>
                <div
                  className="h-full bg-emerald-500 transition-all duration-500"
                  style={{ width: `${greenRatio}%` }}
                />
                <div
                  className="h-full bg-rose-500 transition-all duration-500"
                  style={{ width: `${redRatio}%` }}
                />
              </>
            ) : (
              <div className="h-full w-full bg-gray-800/80" />
            )}
          </div>
        </div>

        {/* Sideways Scroll Track */}
        <div className="overflow-x-auto pb-2 scrollbar-thin select-none">
          <div className="flex items-center gap-1.5 min-w-max px-1">
            {displaySectors.map((sector, index) => renderSectorBar(sector, index + 1))}
          </div>
        </div>
      </div>

      {/* 2. PC / DESKTOP VIEW: 2 Separate Boxes */}
      <div className="hidden md:flex flex-col space-y-4">
        {/* PC Box 1: GAINERS */}
        <div className="bg-[#0f172a] rounded-xl border border-emerald-500 p-4 text-white shadow-lg space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-gray-800/80">
            <div className="flex items-center gap-2">
              <span className="text-base">🟢</span>
              <div>
                <h2 className="text-sm md:text-base font-bold text-white uppercase tracking-wider">
                  SECTOR HEATMAP — STRONGEST (GAINERS)
                </h2>
                <p className="text-[11px] text-gray-400">
                  Institutional accumulation & positive momentum sectors
                </p>
              </div>
            </div>

            <div className="text-xs font-bold font-mono text-emerald-400">
              {hasLiveData ? `${gainersList.length} ACTIVE GAINERS` : '-- UP'}
            </div>
          </div>

          <div className="overflow-x-auto pb-2 scrollbar-thin select-none">
            <div className="flex items-center gap-1.5 min-w-max px-1">
              {hasLiveData ? (
                gainersList.length > 0 ? (
                  gainersList.map((sector) => {
                    const rank = displaySectors.findIndex((s) => s.id === sector.id) + 1;
                    return renderSectorBar(sector, rank);
                  })
                ) : (
                  <div className="py-6 text-center w-full text-xs font-mono text-gray-500">
                    NO ACTIVE GAINERS
                  </div>
                )
              ) : (
                displaySectors.map((sector) => renderSectorBar(sector))
              )}
            </div>
          </div>
        </div>

        {/* PC Box 2: LOSERS */}
        <div className="bg-[#0f172a] rounded-xl border border-emerald-500 p-4 text-white shadow-lg space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-gray-800/80">
            <div className="flex items-center gap-2">
              <span className="text-base">🔴</span>
              <div>
                <h2 className="text-sm md:text-base font-bold text-white uppercase tracking-wider">
                  SECTOR HEATMAP — WEAKEST (LOSERS)
                </h2>
                <p className="text-[11px] text-gray-400">
                  Institutional distribution & selling pressure sectors
                </p>
              </div>
            </div>

            <div className="text-xs font-bold font-mono text-rose-400">
              {hasLiveData ? `${losersList.length} ACTIVE DRAGGERS` : '-- DOWN'}
            </div>
          </div>

          <div className="overflow-x-auto pb-2 scrollbar-thin select-none">
            <div className="flex items-center gap-1.5 min-w-max px-1">
              {hasLiveData ? (
                losersList.length > 0 ? (
                  losersList.map((sector) => {
                    const rank = displaySectors.findIndex((s) => s.id === sector.id) + 1;
                    return renderSectorBar(sector, rank);
                  })
                ) : (
                  <div className="py-6 text-center w-full text-xs font-mono text-gray-500">
                    NO ACTIVE DRAGGERS
                  </div>
                )
              ) : (
                displaySectors.map((sector) => renderSectorBar(sector))
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
};
                   
