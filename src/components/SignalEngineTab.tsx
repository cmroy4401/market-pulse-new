import React, { useState, useMemo } from 'react';
import { signalEngine, SignalAction, StockDetailedAnalysis } from '../services/signalEngine';
import { useMarketStore, Quote } from '../store/useMarketStore';
import { TRACKED_STOCKS, InstrumentInfo } from '../data/instruments';

type MobileTab = 'INFLOW' | 'OUTFLOW';

const SLOTS_10 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

// Color palette for stock badge fallback
const STOCK_COLOR_PALETTES = [
  { bg: 'bg-purple-950/60', text: 'text-purple-300', border: 'border-purple-500/50' },
  { bg: 'bg-blue-950/60', text: 'text-blue-300', border: 'border-blue-500/50' },
  { bg: 'bg-cyan-950/60', text: 'text-cyan-300', border: 'border-cyan-500/50' },
  { bg: 'bg-orange-950/60', text: 'text-orange-300', border: 'border-orange-500/50' },
  { bg: 'bg-amber-950/60', text: 'text-amber-300', border: 'border-amber-500/50' },
  { bg: 'bg-fuchsia-950/60', text: 'text-fuchsia-300', border: 'border-fuchsia-500/50' },
  { bg: 'bg-teal-950/60', text: 'text-teal-300', border: 'border-teal-500/50' },
  { bg: 'bg-rose-950/60', text: 'text-rose-300', border: 'border-rose-500/50' },
  { bg: 'bg-indigo-950/60', text: 'text-indigo-300', border: 'border-indigo-500/50' },
  { bg: 'bg-emerald-950/60', text: 'text-emerald-300', border: 'border-emerald-500/50' },
  { bg: 'bg-pink-950/60', text: 'text-pink-300', border: 'border-pink-500/50' },
  { bg: 'bg-sky-950/60', text: 'text-sky-300', border: 'border-sky-500/50' },
];

const getStockPalette = (symbol: string) => {
  let hash = 0;
  for (let i = 0; i < symbol.length; i++) {
    hash = symbol.charCodeAt(i) + ((hash << 5) - hash);
  }
  return STOCK_COLOR_PALETTES[Math.abs(hash) % STOCK_COLOR_PALETTES.length];
};

const StockLogoBadge: React.FC<{ symbol: string }> = ({ symbol }) => {
  const [imgErr, setImgErr] = useState(false);
  const clean = symbol ? symbol.toUpperCase().trim() : '';
  const url = `https://assets.upstox.com/market-quote/images/one-symbol/${clean}.svg`;
  const palette = getStockPalette(clean);

  if (imgErr || !clean) {
    return (
      <span
        className={`w-6 h-6 rounded-full ${palette.bg} ${palette.border} ${palette.text} border text-[10px] font-extrabold flex items-center justify-center shrink-0 shadow-sm`}
      >
        {clean ? clean.slice(0, 2) : '--'}
      </span>
    );
  }

  return (
    <span className="w-6 h-6 rounded-full bg-slate-900 border border-slate-700/60 overflow-hidden flex items-center justify-center shrink-0 p-0.5">
      <img
        src={url}
        alt={clean}
        className="w-full h-full object-contain rounded-full"
        loading="lazy"
        onError={() => setImgErr(true)}
      />
    </span>
  );
};

interface RankedStockEntry {
  stock: InstrumentInfo;
  quote: Quote;
  analysis: StockDetailedAnalysis;
  score: number;
  ceCount: number;
  peCount: number;
}

export const SignalEngineTab: React.FC = () => {
  const quotes = useMarketStore((state) => state.quotes);
  const focus = useMarketStore((state) => state.focus);
  const setFocus = useMarketStore((state) => state.setFocus);
  const openChart = useMarketStore((state) => state.openChart);

  // Inspector modal state (null means overview ranking list, string means deep-dive is open)
  const [inspectedSymbol, setInspectedSymbol] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileTab, setMobileTab] = useState<MobileTab>('INFLOW');

  // Compute Top 10 Inflow (CE) and Top 10 Outflow (PE) across all tracked stocks
  const { topInflow, topOutflow, maxInflowPct, maxOutflowPct } = useMemo(() => {
    const list: RankedStockEntry[] = [];

    TRACKED_STOCKS.forEach((stock) => {
      const q = quotes[stock.symbol];
      if (q && q.ltp > 0) {
        const analysis = signalEngine.analyzeStock(q);
        const ceCount = analysis.rules.filter((r) => r.status === 'BUY CE').length;
        const peCount = analysis.rules.filter((r) => r.status === 'BUY PE').length;

        // Scoring: Confirmed timestamp gives priority, then matching rules count, then volume surge & price change
        const isBullish = (q.changePct ?? 0) >= 0;
        const score =
          (analysis.confirmedAt ? 100 : 0) +
          (isBullish ? ceCount * 12 : peCount * 12) +
          (analysis.volumeSurgeRatio >= 1.5 ? 20 : 0) +
          Math.min(25, Math.abs(q.changePct ?? 0) * 4);

        list.push({ stock, quote: q, analysis, score, ceCount, peCount });
      }
    });

    if (list.length === 0) {
      return { topInflow: [], topOutflow: [], maxInflowPct: 1, maxOutflowPct: 1 };
    }

    // Inflow: Positive change or bullish setup, sorted by score descending
    const inflow = [...list]
      .filter((x) => (x.quote.changePct ?? 0) >= 0 || x.ceCount >= 3)
      .sort((a, b) => b.score - a.score || (b.quote.changePct ?? 0) - (a.quote.changePct ?? 0))
      .slice(0, 10);

    // Outflow: Negative change or bearish setup, sorted by score descending
    const outflow = [...list]
      .filter((x) => (x.quote.changePct ?? 0) < 0 || x.peCount >= 3)
      .sort((a, b) => b.score - a.score || (a.quote.changePct ?? 0) - (b.quote.changePct ?? 0))
      .slice(0, 10);

    const maxIn = inflow.length > 0 ? Math.max(...inflow.map((x) => Math.abs(x.quote.changePct ?? 0)), 0.01) : 1;
    const maxOut = outflow.length > 0 ? Math.max(...outflow.map((x) => Math.abs(x.quote.changePct ?? 0)), 0.01) : 1;

    return { topInflow: inflow, topOutflow: outflow, maxInflowPct: maxIn, maxOutflowPct: maxOut };
  }, [quotes]);

  // When a stock is selected in the inspector
  const activeInspectorQuote = inspectedSymbol ? quotes[inspectedSymbol] : null;
  const activeInspectorAnalysis = useMemo(() => {
    if (!inspectedSymbol) return null;
    return signalEngine.analyzeStock(activeInspectorQuote || ({ symbol: inspectedSymbol, ltp: 0 } as any));
  }, [inspectedSymbol, activeInspectorQuote]);

  // Filtered stocks for quick search inside deep-dive inspector
  const filteredQuickStocks = useMemo(() => {
    if (!searchQuery.trim()) return TRACKED_STOCKS.slice(0, 15);
    const q = searchQuery.toLowerCase().trim();
    return TRACKED_STOCKS.filter((s) => s.symbol.toLowerCase().includes(q) || s.name.toLowerCase().includes(q)).slice(0, 20);
  }, [searchQuery]);

  const getPillBadge = (status: SignalAction) => {
    if (status === 'BUY CE') {
      return (
        <span className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 text-xs font-black px-3 py-1 rounded-full tracking-wider">
          BUY CE
        </span>
      );
    }
    if (status === 'BUY PE') {
      return (
        <span className="bg-rose-500/20 text-rose-400 border border-rose-500/40 text-xs font-black px-3 py-1 rounded-full tracking-wider">
          BUY PE
        </span>
      );
    }
    return (
      <span className="bg-[#172033] text-gray-400 border border-gray-700/50 text-xs font-bold px-3 py-1 rounded-full tracking-wider">
        WAIT
      </span>
    );
  };

  const getBuildupBadgeClass = (buildup: string) => {
    if (buildup === 'Long Buildup') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    if (buildup === 'Short Buildup') return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    if (buildup === 'Short Covering') return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30';
    if (buildup === 'Long Unwinding') return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    return 'bg-gray-800 text-gray-400 border-gray-700';
  };

  // Render Single Stock Row in the Top 10 list
  const renderListRow = (entry: RankedStockEntry | undefined, index: number, isGain: boolean, maxPct: number) => {
    const hasData = Boolean(entry && entry.quote);
    const isFocused = hasData && focus === entry?.stock.symbol;
    const pct = hasData ? (entry?.quote.changePct ?? 0) : 0;
    const ltp = hasData ? (entry?.quote.ltp ?? 0) : 0;
    const prevClose = hasData ? (entry?.quote.prevClose ?? 0) : 0;
    const chg = hasData ? (prevClose > 0 ? ltp - prevClose : (ltp * pct) / 100) : 0;
    const barWidth = hasData ? Math.min(100, Math.max(10, (Math.abs(pct) / maxPct) * 100)) : 0;
    const confirmedTime = hasData ? entry?.analysis.confirmedAt : undefined;
    const symbol = hasData ? entry?.stock.symbol : '--';

    return (
      <div
        key={`row-${isGain ? 'inflow' : 'outflow'}-${index}`}
        onClick={() => {
          if (hasData && entry) {
            setFocus(entry.stock.symbol);
            setInspectedSymbol(entry.stock.symbol);
          }
        }}
        className={`relative overflow-hidden flex items-center justify-between px-3 py-2.5 rounded-xl border transition-all select-none ${
          isFocused
            ? 'bg-[#15233d] border-blue-500'
            : 'bg-[#0a141e] border-gray-800/80 hover:border-blue-500/50 hover:bg-[#0f1b2d]'
        } ${hasData ? 'cursor-pointer active:scale-[0.99]' : ''}`}
      >
        {/* Visual Bar background */}
        {hasData && (
          <div
            className={`absolute inset-y-0 ${
              isGain ? 'right-0 bg-[#064e3b]/60 border-l-2 border-emerald-400' : 'left-0 bg-[#4c0519]/60 border-r-2 border-rose-500'
            } pointer-events-none transition-all duration-300`}
            style={{ width: `${barWidth}%` }}
          />
        )}

        {/* Left: Rank # + Logo + Symbol + Time tag */}
        <div className="relative z-10 flex items-center gap-2 md:gap-3">
          <span className="text-[11px] md:text-xs font-mono font-bold text-gray-400 w-5">
            {index + 1}.
          </span>
          {hasData && entry ? (
            <StockLogoBadge symbol={entry.stock.symbol} />
          ) : (
            <span className="w-6 h-6 rounded-full bg-slate-800 border border-slate-700 text-[10px] font-bold text-gray-500 flex items-center justify-center">
              --
            </span>
          )}

          <div className="flex flex-col">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs md:text-sm font-bold tracking-wide text-white">
                {symbol}
              </span>
              {confirmedTime && (
                <span className="text-[9px] md:text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold shadow-sm">
                  {confirmedTime}
                </span>
              )}
              {hasData && entry?.analysis.volumeSurgeRatio && entry.analysis.volumeSurgeRatio >= 1.5 && (
                <span className="text-[9px] md:text-[10px] font-mono px-1 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 font-bold hidden sm:inline-block">
                  {entry.analysis.volumeSurgeRatio}x
                </span>
              )}
            </div>
            {hasData && entry && (
              <span className="text-[9px] text-gray-400 font-medium">
                {isGain ? `${entry.ceCount}/7 CE Confirmed` : `${entry.peCount}/7 PE Confirmed`}
              </span>
            )}
          </div>
        </div>

        {/* Right: LTP & % */}
        <div className="relative z-10 text-right">
          <div className="text-xs md:text-sm font-mono font-bold text-white">
            {hasData ? `₹${ltp.toFixed(2)}` : '--'}
          </div>
          <div
            className={`text-[10px] md:text-xs font-mono font-bold ${
              isGain ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {hasData
              ? `${isGain ? '+' : ''}${chg.toFixed(2)} (${isGain ? '+' : ''}${pct.toFixed(2)}%)`
              : '--'}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="p-3 md:p-6 text-white max-w-6xl mx-auto space-y-4 select-none pb-24">
      {/* Top Banner / Global Search */}
      <div className="bg-[#0e1626] border border-gray-800 rounded-2xl p-4 shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
            <h1 className="text-lg md:text-xl font-black uppercase tracking-wider text-white">
              SIGNAL ENGINE SCANNER
            </h1>
          </div>
          <p className="text-xs text-gray-400 font-medium mt-1">
            Tracking institutional Inflow & Outflow setups across 213 F&O stocks with locked confirmation timestamps.
          </p>
        </div>

        {/* Quick Search to inspect any stock */}
        <div className="w-full sm:w-72">
          <input
            type="text"
            placeholder="Inspect any F&O Stock (e.g. RELIANCE)..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-[#080d17] border border-gray-800 rounded-xl px-3 py-1.5 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 shadow-inner"
          />
          {searchQuery.trim() && (
            <div className="mt-1 flex flex-wrap gap-1 max-h-24 overflow-y-auto">
              {filteredQuickStocks.slice(0, 6).map((s) => (
                <button
                  key={s.symbol}
                  onClick={() => {
                    setFocus(s.symbol);
                    setInspectedSymbol(s.symbol);
                    setSearchQuery('');
                  }}
                  className="px-2 py-0.5 rounded text-[10px] bg-blue-600/30 text-blue-300 border border-blue-500/40 hover:bg-blue-600 hover:text-white"
                >
                  {s.symbol}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Mobile Tab Switcher (< md) */}
      <div className="flex md:hidden bg-[#0a1220] p-1 rounded-xl border border-gray-800">
        <button
          onClick={() => setMobileTab('INFLOW')}
          className={`flex-1 py-2 text-xs font-black rounded-lg transition-all ${
            mobileTab === 'INFLOW'
              ? 'bg-emerald-600 text-white shadow'
              : 'text-gray-400 hover:text-white'
          }`}
        >
          INFLOW (TOP 10 CE)
        </button>
        <button
          onClick={() => setMobileTab('OUTFLOW')}
          className={`flex-1 py-2 text-xs font-black rounded-lg transition-all ${
            mobileTab === 'OUTFLOW'
              ? 'bg-rose-600 text-white shadow'
              : 'text-gray-400 hover:text-white'
          }`}
        >
          OUTFLOW (TOP 10 PE)
        </button>
      </div>

      {/* Main Ranking Grid (Mobile: Selected Tab, Desktop/PC: Side by Side) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Left Column: Top 10 Inflow (CE) */}
        <div
          className={`bg-[#0e1626] rounded-2xl border border-gray-800/80 overflow-hidden shadow-lg p-3 md:p-4 ${
            mobileTab === 'INFLOW' ? 'block' : 'hidden md:block'
          }`}
        >
          {/* Header */}
          <div className="flex items-center justify-between pb-3 border-b border-gray-800/70 mb-3">
            <div className="flex items-center gap-2.5">
              <span className="w-6 h-6 md:w-7 md:h-7 rounded-full flex items-center justify-center text-[10px] md:text-xs font-black bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                CE
              </span>
              <div>
                <h2 className="text-xs md:text-sm font-black uppercase tracking-wider text-white">
                  Top 10 Inflow (Buy CE)
                </h2>
                <p className="text-[10px] text-gray-400 font-medium">
                  SMC Breakouts, Volume Surge & Fresh Longs
                </p>
              </div>
            </div>
            <span className="text-[11px] md:text-xs font-mono font-bold text-emerald-400">
              {topInflow.length > 0 ? `${topInflow.length} active` : '10 slots'}
            </span>
          </div>

          {/* 10 Inflow Slots */}
          <div className="space-y-2">
            {SLOTS_10.map((idx) => renderListRow(topInflow[idx], idx, true, maxInflowPct))}
          </div>
        </div>

        {/* Right Column: Top 10 Outflow (PE) */}
        <div
          className={`bg-[#0e1626] rounded-2xl border border-gray-800/80 overflow-hidden shadow-lg p-3 md:p-4 ${
            mobileTab === 'OUTFLOW' ? 'block' : 'hidden md:block'
          }`}
        >
          {/* Header */}
          <div className="flex items-center justify-between pb-3 border-b border-gray-800/70 mb-3">
            <div className="flex items-center gap-2.5">
              <span className="w-6 h-6 md:w-7 md:h-7 rounded-full flex items-center justify-center text-[10px] md:text-xs font-black bg-rose-500/20 text-rose-400 border border-rose-500/30">
                PE
              </span>
              <div>
                <h2 className="text-xs md:text-sm font-black uppercase tracking-wider text-white">
                  Top 10 Outflow (Buy PE)
                </h2>
                <p className="text-[10px] text-gray-400 font-medium">
                  Liquidity Sweeps, Short Buildups & Breakdown
                </p>
              </div>
            </div>
            <span className="text-[11px] md:text-xs font-mono font-bold text-rose-400">
              {topOutflow.length > 0 ? `${topOutflow.length} active` : '10 slots'}
            </span>
          </div>

          {/* 10 Outflow Slots */}
          <div className="space-y-2">
            {SLOTS_10.map((idx) => renderListRow(topOutflow[idx], idx, false, maxOutflowPct))}
          </div>
        </div>
      </div>

      {/* Deep-Dive Inspector Modal / Drawer when any stock is clicked */}
      {inspectedSymbol && activeInspectorAnalysis && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-[#0b121e] border border-gray-800 rounded-3xl w-full max-w-2xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="p-4 sm:p-5 bg-[#0e1626] border-b border-gray-800/90 relative">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                    <h2 className="text-base sm:text-xl font-black uppercase tracking-wider text-white">
                      SIGNAL ENGINE · {inspectedSymbol}
                    </h2>
                  </div>

                  {/* LTP, Buildup, Volume Pace & Confirmation Time */}
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-gray-300">
                    <span className="font-bold">
                      LTP: ₹{activeInspectorQuote?.ltp ? activeInspectorQuote.ltp.toFixed(2) : '--'}
                    </span>
                    <span
                      className={`font-bold ${
                        (activeInspectorQuote?.changePct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      ({(activeInspectorQuote?.changePct ?? 0) >= 0 ? '+' : ''}
                      {(activeInspectorQuote?.changePct ?? 0).toFixed(2)}%)
                    </span>
                    <span
                      className={`border px-2 py-0.5 rounded-md text-[10px] font-bold ${getBuildupBadgeClass(
                        activeInspectorAnalysis.buildup
                      )}`}
                    >
                      {activeInspectorAnalysis.buildup}
                    </span>
                    <span className="bg-indigo-500/20 text-indigo-300 border border-indigo-500/40 px-2 py-0.5 rounded-md text-[10px] font-bold">
                      Vol Pace: {activeInspectorAnalysis.volumeSurgeRatio}x
                    </span>
                  </div>

                  {activeInspectorAnalysis.confirmedAt && (
                    <div className="inline-block mt-1">
                      <span className="bg-amber-500/20 text-amber-300 border border-amber-500/40 px-2.5 py-0.5 rounded-full text-[11px] font-bold shadow-sm">
                        Confirmed {activeInspectorAnalysis.confirmedAt}
                      </span>
                    </div>
                  )}
                </div>

                {/* Right controls: Open Chart & Close */}
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setFocus(inspectedSymbol);
                      openChart({
                        name: inspectedSymbol,
                        symbol: inspectedSymbol,
                        exchange: 'NSE',
                      });
                    }}
                    className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition-all shadow active:scale-95 whitespace-nowrap"
                  >
                    Open Chart →
                  </button>
                  <button
                    onClick={() => setInspectedSymbol(null)}
                    className="w-8 h-8 rounded-full bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white flex items-center justify-center font-bold text-sm transition-all"
                  >
                    ✕
                  </button>
                </div>
              </div>

              {/* Quick stock selector chips inside modal */}
              <div className="mt-3 pt-3 border-t border-gray-800/70 flex gap-1.5 overflow-x-auto scrollbar-thin pb-1">
                {TRACKED_STOCKS.slice(0, 10).map((s) => (
                  <button
                    key={`modal-chip-${s.symbol}`}
                    onClick={() => {
                      setFocus(s.symbol);
                      setInspectedSymbol(s.symbol);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold whitespace-nowrap transition-all border ${
                      inspectedSymbol === s.symbol
                        ? 'bg-blue-600 text-white border-blue-500 shadow'
                        : 'bg-[#09101d] text-gray-400 border-gray-800 hover:text-white hover:border-gray-700'
                    }`}
                  >
                    {s.symbol}
                  </button>
                ))}
              </div>
            </div>

            {/* Scrollable 7 Methodology Cards */}
            <div className="p-4 sm:p-5 overflow-y-auto space-y-3 flex-1 scrollbar-thin">
              {activeInspectorAnalysis.rules.map((rule) => (
                <div
                  key={rule.id}
                  className="bg-[#0e1626] border border-gray-800/90 rounded-2xl p-4 shadow-md hover:border-gray-700 transition-all"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm sm:text-base font-black tracking-wide text-white">
                        {rule.title}
                      </h3>
                      <p className="text-[11px] text-gray-400 font-medium mt-0.5">
                        {rule.subtitle}
                      </p>
                    </div>

                    {getPillBadge(rule.status)}
                  </div>

                  <div className="mt-3 text-xs sm:text-sm text-gray-300 font-medium leading-relaxed">
                    {rule.description}
                  </div>

                  {rule.strikeInfo && (
                    <div className="mt-2 text-xs font-mono text-gray-400 font-semibold">
                      {rule.strikeInfo}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
