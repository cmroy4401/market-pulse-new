import React, { useMemo } from 'react';
import { Cpu, TrendingUp, TrendingDown, Activity, ShieldCheck, Zap } from 'lucide-react';
import { INITIAL_SECTORS_DATA, SectorItem } from '../data/sectorsData';
import { useMarketStore, Quote } from '../store/useMarketStore';

interface SectorAIHubProps {
  sectors?: SectorItem[];
}

export const SectorAIHub: React.FC<SectorAIHubProps> = ({ sectors = INITIAL_SECTORS_DATA }) => {
  const quotes = useMarketStore((state) => state.quotes);

  // 1. Har sector ke real constituents ka calculation
  const sectorMetrics = useMemo(() => {
    return sectors.map((sector) => {
      const activeQuotes = sector.stocks
        .map((s) => quotes[s.symbol])
        .filter((q): q is Quote => Boolean(q && q.ltp > 0));

      if (activeQuotes.length === 0) {
        return {
          ...sector,
          hasData: false,
          avgChange: null,
          advances: 0,
          declines: 0,
          unchanged: 0,
          breadthPct: null,
        };
      }

      let advances = 0;
      let declines = 0;
      let unchanged = 0;
      let totalChange = 0;

      activeQuotes.forEach((q) => {
        totalChange += q.changePct;
        if (q.changePct > 0) advances++;
        else if (q.changePct < 0) declines++;
        else unchanged++;
      });

      const avgChange = Number((totalChange / activeQuotes.length).toFixed(2));
      const breadthPct = Math.round((advances / activeQuotes.length) * 100);

      return {
        ...sector,
        hasData: true,
        avgChange,
        advances,
        declines,
        unchanged,
        breadthPct,
      };
    });
  }, [sectors, quotes]);

  const hasLiveData = useMemo(() => {
    return sectorMetrics.some((s) => s.hasData);
  }, [sectorMetrics]);

  // 2. Market-wide Cumulative Stats
  const marketStats = useMemo(() => {
    if (!hasLiveData) return null;

    let totalAdv = 0;
    let totalDec = 0;
    let totalTracked = 0;

    sectorMetrics.forEach((s) => {
      totalAdv += s.advances;
      totalDec += s.declines;
      totalTracked += s.advances + s.declines + s.unchanged;
    });

    const validSectors = sectorMetrics.filter((s) => s.avgChange !== null);
    const sorted = [...validSectors].sort((a, b) => (b.avgChange ?? 0) - (a.avgChange ?? 0));

    const leader = sorted[0];
    const laggard = sorted[sorted.length - 1];

    const netRatio = totalTracked > 0 ? (totalAdv - totalDec) / totalTracked : 0;

    let regime = 'Range-bound / Neutral';
    let regimeColor = 'text-amber-400 border-amber-500/40 bg-amber-500/10';

    if (netRatio >= 0.25) {
      regime = 'Broad Institutional Accumulation';
      regimeColor = 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10';
    } else if (netRatio > 0.05) {
      regime = 'Selective Sector Rotation (Bullish Bias)';
      regimeColor = 'text-emerald-300 border-emerald-600/30 bg-emerald-950/30';
    } else if (netRatio <= -0.25) {
      regime = 'Broad Institutional Distribution';
      regimeColor = 'text-rose-400 border-rose-500/40 bg-rose-500/10';
    } else if (netRatio < -0.05) {
      regime = 'Profit Booking / Risk-Off Bias';
      regimeColor = 'text-rose-300 border-rose-600/30 bg-rose-950/30';
    }

    return {
      totalAdv,
      totalDec,
      totalTracked,
      leader,
      laggard,
      regime,
      regimeColor,
    };
  }, [sectorMetrics, hasLiveData]);

  return (
    <div className="space-y-3 md:space-y-4 select-none">
      {/* 1. Quantitative AI Intelligence Header */}
      <div className="bg-[#0f172a] rounded-2xl border border-emerald-500/40 p-4 shadow-xl">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-gray-800">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-emerald-500/15 rounded-xl border border-emerald-500/30 text-emerald-400">
              <Cpu size={18} />
            </div>
            <div>
              <h2 className="text-sm md:text-base font-bold text-white uppercase tracking-wider flex items-center gap-2">
                Sector AI Hub
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-400 border border-blue-500/30">
                  REAL QUANT ENGINE
                </span>
              </h2>
              <p className="text-[11px] text-gray-400">
                Rule-based algorithmic sector breadth & momentum tracker
              </p>
            </div>
          </div>

          <div
            className={`px-3 py-1.5 rounded-xl text-xs font-mono font-bold border tracking-wide ${
              hasLiveData && marketStats
                ? marketStats.regimeColor
                : 'text-gray-500 border-gray-700 bg-gray-800/40'
            }`}
          >
            {hasLiveData && marketStats ? marketStats.regime : 'WAITING FOR LIVE TICKS'}
          </div>
        </div>

        {/* Real Breadth Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 mt-3">
          <div className="bg-[#111c30] p-3 rounded-xl border border-gray-800/90">
            <div className="flex items-center justify-between text-gray-400 text-[11px]">
              <span>Market Advance</span>
              <TrendingUp size={13} className="text-emerald-400" />
            </div>
            <div className="text-base md:text-lg font-mono font-bold text-emerald-400 mt-1">
              {hasLiveData && marketStats ? `${marketStats.totalAdv} Stocks` : '--'}
            </div>
          </div>

          <div className="bg-[#111c30] p-3 rounded-xl border border-gray-800/90">
            <div className="flex items-center justify-between text-gray-400 text-[11px]">
              <span>Market Decline</span>
              <TrendingDown size={13} className="text-rose-400" />
            </div>
            <div className="text-base md:text-lg font-mono font-bold text-rose-400 mt-1">
              {hasLiveData && marketStats ? `${marketStats.totalDec} Stocks` : '--'}
            </div>
          </div>

          <div className="bg-[#111c30] p-3 rounded-xl border border-gray-800/90">
            <div className="flex items-center justify-between text-gray-400 text-[11px]">
              <span>Top Outperformer</span>
              <Zap size={13} className="text-amber-400" />
            </div>
            <div className="text-xs md:text-sm font-bold text-gray-200 truncate mt-1">
              {hasLiveData && marketStats?.leader
                ? `${marketStats.leader.name} (+${marketStats.leader.avgChange}%)`
                : '--'}
            </div>
          </div>

          <div className="bg-[#111c30] p-3 rounded-xl border border-gray-800/90">
            <div className="flex items-center justify-between text-gray-400 text-[11px]">
              <span>Top Laggard</span>
              <ShieldCheck size={13} className="text-purple-400" />
            </div>
            <div className="text-xs md:text-sm font-bold text-gray-200 truncate mt-1">
              {hasLiveData && marketStats?.laggard
                ? `${marketStats.laggard.name} (${marketStats.laggard.avgChange}%)`
                : '--'}
            </div>
          </div>
        </div>
      </div>

      {/* 2. Institutional Sector Matrix */}
      <div className="bg-[#0e1626] rounded-2xl border border-gray-800/90 overflow-hidden shadow-lg">
        <div className="px-4 py-3 bg-[#111c30] border-b border-gray-800 flex items-center justify-between text-xs font-bold text-gray-400 uppercase tracking-wider">
          <span>Sector & Breadth Split</span>
          <span>Avg Change %</span>
        </div>

        <div className="divide-y divide-gray-800/70 max-h-[500px] overflow-y-auto">
          {sectorMetrics.map((sec) => {
            const hasVal = sec.hasData && sec.avgChange !== null;
            const isPos = hasVal && (sec.avgChange ?? 0) >= 0;

            return (
              <div
                key={sec.id}
                className="flex items-center justify-between px-4 py-3 hover:bg-[#131c31]/50 transition-colors"
              >
                <div className="flex flex-col gap-1 min-w-0 pr-3">
                  <div className="flex items-center gap-2">
                    <span className="text-xs md:text-sm font-bold text-gray-200 uppercase truncate">
                      {sec.name}
                    </span>
                    <span className="text-[10px] text-gray-500 font-mono">
                      ({sec.stocks.length})
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-[10px] font-mono">
                    {hasVal ? (
                      <>
                        <span className="text-emerald-400 font-bold">{sec.advances}↑</span>
                        <span className="text-rose-400 font-bold">{sec.declines}↓</span>
                        {sec.unchanged > 0 && (
                          <span className="text-gray-500">{sec.unchanged}=</span>
                        )}
                        <span className="text-gray-400 ml-1">({sec.breadthPct}% Bullish)</span>
                      </>
                    ) : (
                      <span className="text-gray-600">--↑ --↓ (--% Bullish)</span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <div className="text-right">
                    <div
                      className={`text-xs md:text-sm font-mono font-bold ${
                        !hasVal
                          ? 'text-gray-600'
                          : isPos
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {hasVal ? `${isPos ? '+' : ''}${sec.avgChange?.toFixed(2)}%` : '--'}
                    </div>

                    <div className="text-[9px] font-mono uppercase text-gray-500">
                      {hasVal
                        ? (sec.avgChange ?? 0) > 0.75
                          ? 'ACCUMULATION'
                          : (sec.avgChange ?? 0) < -0.75
                          ? 'DISTRIBUTION'
                          : 'NEUTRAL'
                        : '--'}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default SectorAIHub;
