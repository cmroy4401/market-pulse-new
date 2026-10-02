import { useMarketStore } from "../store/useMarketStore";
import React, { useState, useMemo } from 'react';
import { 
  ChevronDown, BarChart2, Search, X,
  Car, Layers, Tv, ShoppingBag, Shield, Zap, PieChart, Landmark,
  Package, HeartPulse, Building2, Cpu, Factory, Film, Flame, Fuel,
  Pill, Building, Home, Truck, TrendingUp
} from 'lucide-react';
import { INITIAL_SECTORS_DATA, SectorItem, StockItem } from '../data/sectorsData';
import { IndicesView } from './IndicesView';

type StockSubTab = 'SECTOR' | 'INDICES';

// Distinct Sector Icons
const SectorIcon: React.FC<{ id: string; className?: string }> = ({ id, className = "w-3.5 h-3.5" }) => {
  switch (id) {
    case 'auto': return <Car className={className} />;
    case 'commodities': return <Layers className={className} />;
    case 'consumer_durables': return <Tv className={className} />;
    case 'consumption': return <ShoppingBag className={className} />;
    case 'defence': return <Shield className={className} />;
    case 'energy': return <Zap className={className} />;
    case 'fin_srv_25_50': return <PieChart className={className} />;
    case 'financial_services': return <Landmark className={className} />;
    case 'fmcg': return <Package className={className} />;
    case 'healthcare': return <HeartPulse className={className} />;
    case 'infrastructure': return <Building2 className={className} />;
    case 'it': return <Cpu className={className} />;
    case 'manufacturing': return <Factory className={className} />;
    case 'media': return <Film className={className} />;
    case 'metal': return <Flame className={className} />;
    case 'oil_gas': return <Fuel className={className} />;
    case 'pharma': return <Pill className={className} />;
    case 'private_bank': return <Building className={className} />;
    case 'pse': return <Landmark className={className} />;
    case 'psu_bank': return <Landmark className={className} />;
    case 'realty': return <Home className={className} />;
    case 'services': return <Truck className={className} />;
    default: return <TrendingUp className={className} />;
  }
};

const getSectorBadgeStyle = (id: string): { bg: string; text: string; border: string; abbr: string } => {
  switch (id) {
    case 'auto':
      return { bg: 'bg-[#b45309]/20', text: 'text-amber-400', border: 'border-amber-500/30', abbr: 'AU' };
    case 'commodities':
      return { bg: 'bg-[#c2410c]/25', text: 'text-orange-400', border: 'border-orange-500/35', abbr: 'CM' };
    case 'consumer_durables':
      return { bg: 'bg-[#1d4ed8]/25', text: 'text-blue-400', border: 'border-blue-500/35', abbr: 'CD' };
    case 'consumption':
      return { bg: 'bg-[#047857]/25', text: 'text-emerald-400', border: 'border-emerald-500/35', abbr: 'CN' };
    case 'defence':
      return { bg: 'bg-[#115e59]/25', text: 'text-teal-300', border: 'border-teal-600/30', abbr: 'DE' };
    case 'energy':
      return { bg: 'bg-[#881337]/25', text: 'text-rose-300', border: 'border-rose-600/30', abbr: 'EN' };
    case 'fin_srv_25_50':
      return { bg: 'bg-[#7c3aed]/25', text: 'text-purple-400', border: 'border-purple-500/35', abbr: 'FS' };
    case 'financial_services':
      return { bg: 'bg-[#365314]/30', text: 'text-lime-400', border: 'border-lime-600/30', abbr: 'FI' };
    case 'fmcg':
      return { bg: 'bg-[#4338ca]/20', text: 'text-indigo-300', border: 'border-indigo-600/30', abbr: 'FM' };
    case 'healthcare':
      return { bg: 'bg-[#be123c]/25', text: 'text-rose-400', border: 'border-rose-500/35', abbr: 'HC' };
    case 'infrastructure':
      return { bg: 'bg-[#065f46]/25', text: 'text-emerald-300', border: 'border-emerald-600/30', abbr: 'IN' };
    case 'it':
      return { bg: 'bg-[#991b1b]/20', text: 'text-red-400', border: 'border-red-600/30', abbr: 'IT' };
    case 'manufacturing':
      return { bg: 'bg-[#b91c1c]/25', text: 'text-red-400', border: 'border-red-500/35', abbr: 'MF' };
    case 'media':
      return { bg: 'bg-[#a21caf]/25', text: 'text-fuchsia-400', border: 'border-fuchsia-500/35', abbr: 'MD' };
    case 'metal':
      return { bg: 'bg-[#0e7490]/20', text: 'text-cyan-400', border: 'border-cyan-500/30', abbr: 'ME' };
    case 'oil_gas':
      return { bg: 'bg-[#c2410c]/20', text: 'text-orange-400', border: 'border-orange-600/30', abbr: 'OI' };
    case 'pharma':
      return { bg: 'bg-[#0f766e]/20', text: 'text-teal-400', border: 'border-teal-500/30', abbr: 'PH' };
    case 'private_bank':
      return { bg: 'bg-[#6b21a8]/20', text: 'text-purple-300', border: 'border-purple-600/30', abbr: 'PV' };
    case 'pse':
      return { bg: 'bg-[#581c87]/25', text: 'text-purple-400', border: 'border-purple-600/30', abbr: 'PS' };
    case 'psu_bank':
      return { bg: 'bg-[#047857]/20', text: 'text-emerald-400', border: 'border-emerald-600/30', abbr: 'PB' };
    case 'realty':
      return { bg: 'bg-[#86198f]/20', text: 'text-fuchsia-300', border: 'border-fuchsia-600/30', abbr: 'RE' };
    case 'services':
      return { bg: 'bg-[#155e75]/25', text: 'text-cyan-300', border: 'border-cyan-600/30', abbr: 'SE' };
    default:
      return { bg: 'bg-gray-800', text: 'text-gray-300', border: 'border-gray-700', abbr: id.slice(0, 2).toUpperCase() };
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

export const StockBadge = ({ symbol }: { symbol: string }) => {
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

// Zero-Lag Micro Card (Left Side) - Original Layout Preserved (Symbol + %)
export const LeftStockCard = React.memo(({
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
      ? `${quote.changePct > 0 ? '+' : ''}${quote.changePct.toFixed(2)}%`
      : '--';

  const chgColor =
    !quote || quote.ltp === 0 || quote.changePct === 0
      ? 'text-gray-400'
      : quote.changePct > 0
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
      {/* Relative Green Bar for Gainers only (Flat stocks have no bar) */}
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
LeftStockCard.displayName = 'LeftStockCard';

// Zero-Lag Micro Card (Right Side) - Original Layout Preserved (% + Symbol)
export const RightStockCard = React.memo(({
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
      ? `${quote.changePct > 0 ? '+' : ''}${quote.changePct.toFixed(2)}%`
      : '--';

  const chgColor =
    !quote || quote.ltp === 0 || quote.changePct === 0
      ? 'text-gray-400'
      : quote.changePct > 0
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
      {/* Relative Red Bar for Losers */}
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
RightStockCard.displayName = 'RightStockCard';

export const StocksTab: React.FC = () => {
  const [activeSubTab, setActiveSubTab] = useState<StockSubTab>('SECTOR');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedSectors, setExpandedSectors] = useState<Record<string, boolean>>({});

  const quotes = useMarketStore((state) => state.quotes);
  const focus = useMarketStore((state) => state.focus);
  const setFocus = useMarketStore((state) => state.setFocus);

  const isSearching = searchQuery.trim().length > 0;

  const sortedSectors = useMemo(() => {
    return [...INITIAL_SECTORS_DATA].sort((a, b) => a.name.localeCompare(b.name));
  }, []);

  // Real-time Search Filter (100% Crash-Proof with Fallback String)
  const filteredSectors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sortedSectors;

    return sortedSectors
      .map((sector) => {
        const matchesSector =
          (sector.name || '').toLowerCase().includes(q) ||
          (sector.fullName || '').toLowerCase().includes(q);

        const matchingStocks = sector.stocks.filter(
          (stock) =>
            (stock.symbol || '').toLowerCase().includes(q) ||
            (stock.name || '').toLowerCase().includes(q)
        );

        if (matchesSector || matchingStocks.length > 0) {
          return {
            ...sector,
            stocks: matchingStocks.length > 0 ? matchingStocks : sector.stocks,
          };
        }
        return null;
      })
      .filter(Boolean) as SectorItem[];
  }, [sortedSectors, searchQuery]);

  const toggleSector = (sectorId: string) => {
    setExpandedSectors((prev) => ({
      ...prev,
      [sectorId]: !prev[sectorId],
    }));
  };

  return (
    <div className="space-y-3 md:space-y-4">
      {/* 1. Control Header: SECTOR & INDICES Switcher */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 md:gap-4">
        <div className="w-full md:w-[480px] bg-[#131b2e] p-1.5 rounded-2xl border border-emerald-500/25 grid grid-cols-2 gap-1.5 select-none shrink-0 shadow-lg">
          <button
            onClick={() => setActiveSubTab('SECTOR')}
            className={`py-2.5 md:py-3 text-center text-xs md:text-sm font-black uppercase tracking-wider rounded-xl transition-all duration-200 ${
              activeSubTab === 'SECTOR'
                ? 'bg-[#1e293b] text-emerald-400 shadow-md border border-emerald-500/40'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            SECTOR
          </button>

          <button
            onClick={() => setActiveSubTab('INDICES')}
            className={`py-2.5 md:py-3 text-center text-xs md:text-sm font-black uppercase tracking-wider rounded-xl transition-all duration-200 ${
              activeSubTab === 'INDICES'
                ? 'bg-[#1e293b] text-emerald-400 shadow-md border border-emerald-500/40'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            INDICES
          </button>
        </div>

        {/* Real-time Search: HIDDEN ON MOBILE (hidden md:block), EXACT AS ORIGINAL */}
        <div className="hidden md:block relative flex-1 max-w-md lg:max-w-lg">
          <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-500">
            <Search size={16} />
          </div>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search stock symbol (e.g. TATA, HDFC)..."
            className="w-full pl-10 pr-9 py-2.5 md:py-3 bg-[#0e1626] border border-gray-800 rounded-2xl text-xs md:text-sm text-white placeholder-gray-500 focus:outline-none focus:border-emerald-500/50 transition-colors shadow-inner"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-gray-400 hover:text-white"
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {/* 2. SECTOR VIEW */}
      {activeSubTab === 'SECTOR' && (
        <div className="space-y-2 select-none">
          {filteredSectors.length === 0 ? (
            <div className="p-8 text-center bg-[#0e1626] rounded-2xl border border-gray-800/80">
              <p className="text-sm font-semibold text-gray-400">
                No stocks found matching "<span className="text-emerald-400">{searchQuery}</span>"
              </p>
            </div>
          ) : (
            filteredSectors.map((sector: SectorItem) => {
              const isExpanded = isSearching ? true : !!expandedSectors[sector.id];
              const badge = getSectorBadgeStyle(sector.id);

              let advCount = 0;
              let decCount = 0;
              let activeTickCount = 0;

              const gainers: StockItem[] = [];
              const losers: StockItem[] = [];
              const flatStocks: StockItem[] = [];

              sector.stocks.forEach((s) => {
                const q = quotes[s.symbol];
                if (q && q.ltp > 0) {
                  activeTickCount++;
                  if (q.changePct > 0) {
                    advCount++;
                    gainers.push(s);
                  } else if (q.changePct < 0) {
                    decCount++;
                    losers.push(s);
                  } else {
                    flatStocks.push(s);
                  }
                } else {
                  flatStocks.push(s);
                }
              });

              const hasSectorLiveTicks = activeTickCount > 0;

              // Left side gets Gainers then Flat stocks, Right side gets Losers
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
                  key={sector.id}
                  className="bg-[#0e1626] rounded-2xl border border-gray-800/80 overflow-hidden shadow-sm transition-colors duration-150"
                >
                  <div
                    onClick={() => toggleSector(sector.id)}
                    className="flex items-center justify-between px-3.5 py-3 md:px-5 md:py-3.5 cursor-pointer hover:bg-[#131c31]/50 transition-colors"
                  >
                    <div className="flex items-center gap-2.5 overflow-hidden">
                      {/* Sector Visual Icon Badge */}
                      <span
                        className={`w-6 h-6 md:w-7 md:h-7 rounded-full flex items-center justify-center text-[10px] md:text-xs font-extrabold shrink-0 border ${badge.bg} ${badge.text} ${badge.border}`}
                      >
                        <SectorIcon id={sector.id} className="w-3.5 h-3.5" />
                      </span>
                      <span className="text-xs md:text-sm font-bold uppercase tracking-wide text-white whitespace-nowrap">
                        {sector.name}
                      </span>
                      <span className="text-[10px] md:text-xs text-gray-500 font-medium whitespace-nowrap">
                        {sector.stocks.length} stocks
                      </span>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="flex items-center gap-2 text-[11px] md:text-xs font-mono font-bold">
                        {hasSectorLiveTicks ? (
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

                      {sector.indexSymbol && (
                        <button
                          type="button"
                          title={`Open ${sector.name} Chart`}
                          onClick={(e) => {
                            e.stopPropagation();
                            useMarketStore.getState().openChart({
                              name: sector.name,
                              symbol: sector.indexSymbol || sector.name,
                              isIndex: true,
                            });
                          }}
                          className="p-1 px-1.5 rounded bg-emerald-950/60 hover:bg-emerald-900/80 text-emerald-400 border border-emerald-600/50 flex items-center gap-1 text-[10px] font-bold transition-all cursor-pointer"
                        >
                          <BarChart2 className="w-3 h-3" />
                          <span className="hidden sm:inline">Chart</span>
                        </button>
                      )}

                      <ChevronDown
                        size={16}
                        className={`text-gray-400 transition-transform duration-200 ${
                          isExpanded ? 'rotate-180 text-emerald-400' : ''
                        }`}
                      />
                    </div>
                  </div>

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
            })
          )}
        </div>
      )}

      {/* 3. INDICES VIEW */}
      {activeSubTab === 'INDICES' && <IndicesView searchQuery={searchQuery} />}
    </div>
  );
};

export default StocksTab;
