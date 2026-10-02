import React, { useState, useMemo } from 'react';
import { ChevronDown, BarChart2, TrendingUp, Landmark, Activity, Coins, PieChart, Forward } from 'lucide-react';
import { INITIAL_INDICES_DATA, IndexItem } from '../data/indicesData';
import { StockItem } from '../data/sectorsData';
import { useMarketStore, useQuote } from '../store/useMarketStore';

interface IndicesViewProps {
  searchQuery?: string;
}

const IndexIcon: React.FC<{ id: string; className?: string }> = ({ id, className = "w-3.5 h-3.5" }) => {
  switch (id) {
    case 'nifty_50': return <TrendingUp className={className} />;
    case 'banknifty': return <Landmark className={className} />;
    case 'sensex': return <Activity className={className} />;
    case 'finnifty': return <Coins className={className} />;
    case 'midcap_nifty': return <PieChart className={className} />;
    default: return <Forward className={className} />;
  }
};

const getIndexBadgeStyle = (id: string): { bg: string; text: string; border: string; abbr: string } => {
  switch (id) {
    case 'nifty_50':
      return { bg: 'bg-[#1e3a8a]/25', text: 'text-blue-400', border: 'border-blue-500/40', abbr: '50' };
    case 'banknifty':
      return { bg: 'bg-[#065f46]/25', text: 'text-emerald-400', border: 'border-emerald-500/40', abbr: 'BN' };
    case 'sensex':
      return { bg: 'bg-[#b45309]/20', text: 'text-amber-400', border: 'border-amber-500/40', abbr: 'SX' };
    case 'finnifty':
      return { bg: 'bg-[#0e7490]/20', text: 'text-cyan-400', border: 'border-cyan-500/40', abbr: 'FN' };
    case 'midcap_nifty':
      return { bg: 'bg-[#581c87]/25', text: 'text-purple-400', border: 'border-purple-500/40', abbr: 'MN' };
    default:
      return { bg: 'bg-gray-800', text: 'text-gray-300', border: 'border-gray-700', abbr: (id || '').slice(0, 2).toUpperCase() };
  }
};

const STOCK_COLOR_PALETTES = [
  { bg: 'bg-[#581c87]/35', text: 'text-purple-300', border: 'border-purple-500/40' },
  { bg: 'bg-[#065f46]/35', text: 'text-emerald-300', border: 'border-emerald-500/40' },
  { bg: 'bg-[#0e7490]/35', text: 'text-cyan-300', border: 'border-cyan-500/40' },
  { bg: 'bg-[#9a3412]/35', text: 'text-orange-300', border: 'border-orange-500/40' },
  { bg: 'bg-[#78350f]/35', text: 'text-amber-300', border: 'border-amber-500/40' },
  { bg: 'bg-[#1e40af]/35', text: 'text-blue-300', border: 'border-blue-500/40' },
  { bg: 'bg-[#701a75]/35', text: 'text-fuchsia-300', border: 'border-fuchsia-500/40' },
  { bg: 'bg-[#0f766e]/35', text: 'text-teal-300', border: 'border-teal-500/40' },
  { bg: 'bg-[#831843]/35', text: 'text-rose-300', border: 'border-rose-500/40' },
  { bg: 'bg-[#3f6212]/35', text: 'text-lime-300', border: 'border-lime-500/40' },
  { bg: 'bg-[#1e3a8a]/35', text: 'text-indigo-300', border: 'border-indigo-500/40' },
  { bg: 'bg-[#854d0e]/35', text: 'text-yellow-300', border: 'border-yellow-500/40' },
];

const getStockPalette = (symbol: string) => {
  let hash = 0;
  for (let i = 0; i < symbol.length; i++) {
    hash = symbol.charCodeAt(i) + ((hash << 5) - hash);
  }
  const index = Math.abs(hash) % STOCK_COLOR_PALETTES.length;
  return STOCK_COLOR_PALETTES[index];
};

const StockBadge = ({ symbol }: { symbol: string }) => {
  const [imgErr, setImgErr] = useState(false);
  const clean = symbol ? symbol.toUpperCase().trim() : '';
  const url = `https://assets.upstox.com/market-quote/images/one-symbol/${clean}.svg`;

  if (imgErr || !clean) {
    const abbr = clean.slice(0, 2);
    const palette = getStockPalette(clean);
    return (
      <span
        className={`w-5 h-5 md:w-6 md:h-6 rounded-full flex items-center justify-center text-[9px] md:text-[10px] font-extrabold shrink-0 border ${palette.bg} ${palette.text} ${palette.border}`}
      >
        {abbr}
      </span>
    );
  }

  return (
    <span className="w-5 h-5 md:w-6 md:h-6 rounded-full bg-slate-900 border border-slate-700/60 overflow-hidden flex items-center justify-center shrink-0 p-0.5">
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

// Self-contained LeftStockCard (No cross-file circular imports)
const LeftStockCard = React.memo(({
  stock,
  isFocused,
  onSelect,
  maxPct = 1,
}: {
  stock: StockItem;
  isFocused: boolean;
  onSelect: (sym: string) => void;
  maxPct?: number;
}) => {
  const quote = useQuote(stock.symbol);

  const chgDisplay =
    quote?.ltp !== undefined && quote.ltp > 0
      ? `${(quote.changePct ?? 0) > 0 ? '+' : ''}${(quote.changePct ?? 0).toFixed(2)}%`
      : '--';

  const chgColor =
    !quote || quote.ltp === 0 || (quote.changePct ?? 0) === 0
      ? 'text-gray-400'
      : (quote.changePct ?? 0) > 0
      ? 'text-emerald-400'
      : 'text-red-400';

  const pct = quote?.changePct ?? 0;
  const isGain = pct > 0;
  const barWidth = isGain && maxPct > 0 ? Math.min(100, Math.max(8, (Math.abs(pct) / maxPct) * 100)) : 0;

  return (
    <div
      onClick={() => { onSelect(stock.symbol); useMarketStore.getState().openChart({ name: stock.name, symbol: stock.symbol }); }}
      className={`relative overflow-hidden flex items-center justify-between px-2.5 py-1.5 md:px-3 md:py-2 rounded-xl border transition-all cursor-pointer select-none ${
        isFocused
          ? 'bg-[#15233d] border-blue-500 shadow-md shadow-blue-950/40'
          : 'bg-[#111c30] border-gray-800/90 hover:border-emerald-500/40'
      }`}
    >
      {isGain && barWidth > 0 && (
        <div
          className="absolute inset-y-0 left-0 bg-emerald-950/40 border-r-2 border-emerald-500/35 pointer-events-none transition-all duration-300"
          style={{ width: `${barWidth}%` }}
        />
      )}

      <div className="relative z-10 flex items-center gap-1.5 md:gap-2 overflow-hidden">
        <StockBadge symbol={stock.symbol} />
        <span className="text-[11px] md:text-xs font-bold text-gray-200 truncate uppercase">
          {stock.symbol}
        </span>
      </div>

      <div className="relative z-10 flex items-center gap-1.5 shrink-0">
        <span className={`text-[10px] md:text-xs font-mono font-medium ${chgColor}`}>
          {chgDisplay}
        </span>
      </div>
    </div>
  );
});
LeftStockCard.displayName = 'IndicesLeftStockCard';

// Self-contained RightStockCard (No cross-file circular imports)
const RightStockCard = React.memo(({
  stock,
  isFocused,
  onSelect,
  maxPct = 1,
}: {
  stock: StockItem;
  isFocused: boolean;
  onSelect: (sym: string) => void;
  maxPct?: number;
}) => {
  const quote = useQuote(stock.symbol);

  const chgDisplay =
    quote?.ltp !== undefined && quote.ltp > 0
      ? `${(quote.changePct ?? 0) > 0 ? '+' : ''}${(quote.changePct ?? 0).toFixed(2)}%`
      : '--';

  const chgColor =
    !quote || quote.ltp === 0 || (quote.changePct ?? 0) === 0
      ? 'text-gray-400'
      : (quote.changePct ?? 0) > 0
      ? 'text-emerald-400'
      : 'text-red-400';

  const pct = quote?.changePct ?? 0;
  const isLoss = pct < 0;
  const barWidth = isLoss && maxPct > 0 ? Math.min(100, Math.max(8, (Math.abs(pct) / maxPct) * 100)) : 0;

  return (
    <div
      onClick={() => { onSelect(stock.symbol); useMarketStore.getState().openChart({ name: stock.name, symbol: stock.symbol }); }}
      className={`relative overflow-hidden flex items-center justify-between px-2.5 py-1.5 md:px-3 md:py-2 rounded-xl border transition-all cursor-pointer select-none ${
        isFocused
          ? 'bg-[#15233d] border-blue-500 shadow-md shadow-blue-950/40'
          : 'bg-[#111c30] border-gray-800/90 hover:border-red-500/40'
      }`}
    >
      {isLoss && barWidth > 0 && (
        <div
          className="absolute inset-y-0 left-0 bg-red-950/40 border-r-2 border-red-500/35 pointer-events-none transition-all duration-300"
          style={{ width: `${barWidth}%` }}
        />
      )}

      <div className="relative z-10 flex items-center gap-1.5 shrink-0">
        <span className={`text-[10px] md:text-xs font-mono font-medium ${chgColor}`}>
          {chgDisplay}
        </span>
      </div>

      <div className="relative z-10 flex items-center gap-1.5 md:gap-2 overflow-hidden justify-end">
        <span className="text-[11px] md:text-xs font-bold text-gray-200 truncate uppercase">
          {stock.symbol}
        </span>
        <StockBadge symbol={stock.symbol} />
      </div>
    </div>
  );
});
RightStockCard.displayName = 'IndicesRightStockCard';

export const IndicesView: React.FC<IndicesViewProps> = ({ searchQuery = '' }) => {
  const [expandedIndices, setExpandedIndices] = useState<Record<string, boolean>>({});

  const quotes = useMarketStore((state) => state.quotes);
  const openChart = useMarketStore((state) => state.openChart);
  const focus = useMarketStore((state) => state.focus);
  const setFocus = useMarketStore((state) => state.setFocus);

  const isSearching = searchQuery.trim().length > 0;

  const filteredIndices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return INITIAL_INDICES_DATA;

    return INITIAL_INDICES_DATA.map((idx) => {
      const matchIndex =
        (idx.name || '').toLowerCase().includes(q) ||
        (idx.fullName || '').toLowerCase().includes(q);

      const matchStocks = (idx.stocks || []).filter(
        (s) =>
          (s.symbol || '').toLowerCase().includes(q) ||
          (s.name || '').toLowerCase().includes(q)
      );

      if (matchIndex || matchStocks.length > 0) {
        return {
          ...idx,
          stocks: matchStocks.length > 0 ? matchStocks : idx.stocks,
        };
      }
      return null;
    }).filter(Boolean) as IndexItem[];
  }, [searchQuery]);

  const toggleIndex = (indexId: string) => {
    setExpandedIndices((prev) => ({
      ...prev,
      [indexId]: !prev[indexId],
    }));
  };

  if (filteredIndices.length === 0) {
    return (
      <div className="p-8 text-center bg-[#0e1626] rounded-2xl border border-gray-800/80">
        <p className="text-sm font-semibold text-gray-400">
          No indices or stocks found matching "<span className="text-emerald-400">{searchQuery}</span>"
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2 select-none">
      {filteredIndices.map((idx: IndexItem) => {
        const isExpanded = isSearching ? true : !!expandedIndices[idx.id];
        const badge = getIndexBadgeStyle(idx.id);

        let advCount = 0;
        let decCount = 0;
        let activeTickCount = 0;

        const gainers: StockItem[] = [];
        const losers: StockItem[] = [];
        const flatStocks: StockItem[] = [];

        (idx.stocks || []).forEach((s) => {
          const q = quotes[s.symbol];
          if (q && q.ltp > 0) {
            activeTickCount++;
            const pct = q.changePct ?? 0;
            if (pct > 0) {
              advCount++;
              gainers.push(s);
            } else if (pct < 0) {
              decCount++;
              losers.push(s);
            } else {
              flatStocks.push(s);
            }
          } else {
            flatStocks.push(s);
          }
        });

        const hasIndexLiveTicks = activeTickCount > 0;

        const leftStocks = [...gainers, ...flatStocks];
        const rightStocks = losers;

        const maxGPct = gainers.length > 0
          ? Math.max(...gainers.map((st) => quotes[st.symbol]?.changePct ?? 0), 0.01)
          : 1;
        const maxLPct = losers.length > 0
          ? Math.max(...losers.map((st) => Math.abs(quotes[st.symbol]?.changePct ?? 0)), 0.01)
          : 1;

        return (
          <div
            key={idx.id}
            className="bg-[#0e1626] rounded-2xl border border-gray-800/80 overflow-hidden shadow-sm transition-colors duration-150"
          >
            {/* Index Header Row */}
            <div
              onClick={() => toggleIndex(idx.id)}
              className="flex items-center justify-between px-3.5 py-3 md:px-5 md:py-3.5 cursor-pointer hover:bg-[#131c31]/50 transition-colors"
            >
              <div className="flex items-center gap-2.5 overflow-hidden">
                <span
                  className={`w-6 h-6 md:w-7 md:h-7 rounded-full flex items-center justify-center text-[10px] md:text-xs font-extrabold shrink-0 border ${badge.bg} ${badge.text} ${badge.border}`}
                >
                  <IndexIcon id={idx.id} className="w-3.5 h-3.5" />
                </span>
                <span className="text-xs md:text-sm font-bold uppercase tracking-wide text-white whitespace-nowrap">
                  {idx.name}
                </span>
                <span className="text-[10px] md:text-xs text-gray-500 font-medium whitespace-nowrap">
                  {(idx.stocks || []).length} stocks
                </span>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <div className="flex items-center gap-2 text-[11px] md:text-xs font-mono font-bold">
                  {hasIndexLiveTicks ? (
                    <>
                      <span className="text-emerald-400">{advCount}↑</span>
                      <span className="text-red-400">{decCount}↓</span>
                    </>
                  ) : (
                    <>
                      <span className="text-gray-500">--↑</span>
                      <span className="text-gray-500">--↓</span>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  title={`Open ${idx.name} Chart`}
                  onClick={(e) => {
                    e.stopPropagation();
                    useMarketStore.getState().openChart({
                      name: idx.name,
                      symbol: idx.id,
                      isIndex: true,
                    });
                  }}
                  className="p-1 px-1.5 rounded bg-emerald-950/60 hover:bg-emerald-900/80 text-emerald-400 border border-emerald-600/50 flex items-center gap-1 text-[10px] font-bold transition-all cursor-pointer"
                >
                  <BarChart2 className="w-3 h-3" />
                  <span className="hidden sm:inline">Chart</span>
                </button>

                <ChevronDown
                  size={16}
                  className={`text-gray-400 transition-transform duration-200 ${
                    isExpanded ? 'rotate-180 text-emerald-400' : ''
                  }`}
                />
              </div>
            </div>

            {/* Symmetrical Waterfall Grid */}
            {isExpanded && (
              <div className="border-t border-gray-800/70 bg-[#090f1d] p-2.5 md:p-4">
                <div className="grid grid-cols-2 gap-2 md:gap-3">
                  <div className="space-y-1.5 md:space-y-2">
                    {leftStocks.map((stock: StockItem) => (
                      <LeftStockCard
                        key={stock.symbol}
                        stock={stock}
                        isFocused={focus === stock.symbol}
                        onSelect={setFocus}
                        maxPct={maxGPct}
                      />
                    ))}
                  </div>

                  <div className="space-y-1.5 md:space-y-2">
                    {rightStocks.map((stock: StockItem) => (
                      <RightStockCard
                        key={stock.symbol}
                        stock={stock}
                        isFocused={focus === stock.symbol}
                        onSelect={setFocus}
                        maxPct={maxLPct}
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

export default IndicesView;
