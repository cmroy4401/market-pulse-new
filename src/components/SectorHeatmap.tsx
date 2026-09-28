import React, { useMemo } from 'react';
import { INITIAL_SECTORS_DATA, SectorItem } from '../data/sectorsData';

interface SectorHeatmapProps {
  sectors?: SectorItem[];
}

export const SectorHeatmap: React.FC<SectorHeatmapProps> = ({ sectors = INITIAL_SECTORS_DATA }) => {
  // Check: Live data sach me aaya hai ya nahi
  const hasLiveData = useMemo(() => {
    return sectors.some((s) => s.changePercent !== null && s.changePercent !== undefined);
  }, [sectors]);

  // Dynamic Sorting:
  // Live feed me % ke hisaab se sort hoga, offline me 1 se 22 ka fixed sequence rahega
  const displaySectors = useMemo(() => {
    if (!hasLiveData) return sectors;
    return [...sectors].sort((a, b) => (b.changePercent ?? 0) - (a.changePercent ?? 0));
  }, [sectors, hasLiveData]);

  // Dynamic Up / Down Counts (Sirf live market me calculate hoga)
  const upCount = useMemo(() => {
    if (!hasLiveData) return null;
    return displaySectors.filter((s) => s.changePercent !== null && (s.changePercent ?? 0) >= 0).length;
  }, [displaySectors, hasLiveData]);

  const downCount = useMemo(() => {
    if (!hasLiveData || upCount === null) return null;
    return displaySectors.filter((s) => s.changePercent !== null && (s.changePercent ?? 0) < 0).length;
  }, [displaySectors, hasLiveData, upCount]);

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

  return (
    <div className="bg-[#0f172a] rounded-xl border border-gray-800 p-3.5 md:p-4 text-white shadow-lg">
      {/* 1. Header Bar: Title, Subtitle aur Dynamic Up/Down Summary */}
      <div className="flex items-center justify-between pb-2 mb-2 border-b border-gray-800/80">
        <div>
          <h2 className="text-sm md:text-base font-bold text-white tracking-wide">
            Sector heatmap
          </h2>
          <p className="text-[10px] md:text-[11px] text-gray-400">
            Strongest (left) to weakest (right) · scroll sideways
          </p>
        </div>

        {/* Counter: Offline me strictly '--', live aane par exact numbers */}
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

      {/* 2. Sentiment Progress Strip */}
      <div className="mb-4">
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

      {/* 3. Horizontal Scrollable Waterfall Bar Track */}
      <div className="overflow-x-auto pb-2 scrollbar-thin select-none">
        <div className="flex items-center gap-1.5 min-w-max px-1">
          {displaySectors.map((sector, index) => {
            const hasVal = sector.changePercent !== null && sector.changePercent !== undefined;
            const isPositive = hasVal && (sector.changePercent ?? 0) >= 0;

            const barHeight = hasVal
              ? Math.max(
                  8,
                  Math.min(58, Math.round((Math.abs(sector.changePercent ?? 0) / maxAbsChange) * 58))
                )
              : 0;

            return (
              <div
                key={sector.id || index}
                className="flex flex-col items-center w-[66px] md:w-[72px] shrink-0"
              >
                {/* Upper Zone: % Label + Positive Bar (Data na hone par sirf --) */}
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

                {/* Lower Zone: Negative Bar + % Label (Data na hone par sirf --) */}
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

                {/* Bottom Details: Point Change + Rank Numbering */}
                <div className="flex flex-col items-center text-center mt-1 w-full">
                  <span className="text-[9px] font-mono text-gray-500">
                    {sector.pointChange !== null && sector.pointChange !== undefined
                      ? sector.pointChange > 0
                        ? `+₹${sector.pointChange.toFixed(2)}`
                        : `-₹${Math.abs(sector.pointChange).toFixed(2)}`
                      : '--'}
                  </span>

                  {/* Offline me sirf '1.', '2.', '3.'... 
                      Live aane par auto-sort hokar '1. AUTO', '2. REALTY'... */}
                  <span className="text-[9px] md:text-[10px] font-bold text-gray-300 uppercase truncate w-full tracking-tighter mt-0.5">
                    {hasLiveData ? `${index + 1}. ${sector.name}` : `${index + 1}.`}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
