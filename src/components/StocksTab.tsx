import React, { useState, useMemo } from 'react';
import { 
  ChevronDown, Search, X, 
  Car, Layers, Tv, ShoppingBag, Shield, Zap, PieChart, Landmark, 
  Package, HeartPulse, Building2, Cpu, Factory, Film, Flame, Fuel, 
  Pill, Building, Home, Truck, TrendingUp, BarChart3, Activity, Coins, Forward
} from 'lucide-react';
import { INITIAL_SECTORS_DATA, SectorItem, StockItem } from '../data/sectorsData';
import { IndicesView } from './IndicesView';
import { useMarketStore, useQuote } from '../store/useMarketStore';

type StockSubTab = 'SECTOR' | 'INDICES';

// Sector-specific visual icon component
export const SectorIcon: React.FC<{ id: string; className?: string }> = ({ id, className = "w-4 h-4" }) => {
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

// Reusable Company Logo with graceful fallback
export const CompanyLogo: React.FC<{ symbol: string; size?: string }> = ({ symbol, size = 'w-5 h-5' }) => {
  const [imgError, setImgError] = useState(false);
  const cleanSymbol = symbol ? symbol.toUpperCase().trim() : '';
  const logoUrl = `https://assets.upstox.com/market-quote/images/one-symbol/${cleanSymbol}.svg`;

  if (imgError || !cleanSymbol) {
    return (
      <div className={`${size} rounded-full bg-slate-800 border border-slate-700 text-[9px] font-bold text-slate-300 flex items-center justify-center shrink-0`}>
        {cleanSymbol.slice(0, 2)}
      </div>
    );
  }

  return (
    <div className={`${size} rounded-full bg-slate-900 border border-slate-800 overflow-hidden flex items-center justify-center shrink-0 p-0.5`}>
      <img
        src={logoUrl}
        alt={cleanSymbol}
        className="w-full h-full object-contain rounded-full"
        loading="lazy"
        onError={() => setImgError(true)}
      />
    </div>
  );
};

export const getSectorBadgeStyle = (id: string): { bg: string; text: string; border: string } => {
  switch (id) {
    case 'auto': return { bg: 'bg-[#b45309]/20', text: 'text-amber-400', border: 'border-amber-500/30' };
    case 'commodities': return { bg: 'bg-[#c2410c]/25', text: 'text-orange-400', border: 'border-orange-500/35' };
    case 'consumer_durables': return { bg: 'bg-[#1d4ed8]/25', text: 'text-blue-400', border: 'border-blue-500/35' };
    case 'consumption': return { bg: 'bg-[#047857]/25', text: 'text-emerald-400', border: 'border-emerald-500/35' };
    case 'defence': return { bg: 'bg-[#4338ca]/25', text: 'text-indigo-400', border: 'border-indigo-500/35' };
    case 'energy': return { bg: 'bg-[#eab308]/20', text: 'text-yellow-400', border: 'border-yellow-500/35' };
    case 'fin_srv_25_50': return { bg: 'bg-[#7c3aed]/25', text: 'text-purple-400', border: 'border-purple-500/35' };
    case 'financial_services': return { bg: 'bg-[#0f766e]/25', text: 'text-teal-400', border: 'border-teal-500/35' };
    case 'fmcg': return { bg: 'bg-[#15803d]/25', text: 'text-green-400', border: 'border-green-500/35' };
    case 'healthcare': return { bg: 'bg-[#be123c]/25', text: 'text-rose-400', border: 'border-rose-500/35' };
    case 'infrastructure': return { bg: 'bg-[#d97706]/20', text: 'text-amber-500', border: 'border-amber-500/35' };
    case 'it': return { bg: 'bg-[#0284c7]/25', text: 'text-sky-400', border: 'border-sky-500/35' };
    case 'manufacturing': return { bg: 'bg-[#b91c1c]/25', text: 'text-red-400', border: 'border-red-500/35' };
    case 'media': return { bg: 'bg-[#a21caf]/25', text: 'text-fuchsia-400', border: 'border-fuchsia-500/35' };
    case 'metal': return { bg: 'bg-[#475569]/30', text: 'text-slate-300', border: 'border-slate-500/35' };
    case 'oil_gas': return { bg: 'bg-[#b45309]/25', text: 'text-amber-300', border: 'border-amber-400/35' };
    case 'pharma': return { bg: 'bg-[#059669]/25', text: 'text-emerald-300', border: 'border-emerald-400/35' };
    case 'private_bank': return { bg: 'bg-[#1e40af]/25', text: 'text-blue-300', border: 'border-blue-400/35' };
    case 'pse': return { bg: 'bg-[#6b21a8]/25', text: 'text-purple-300', border: 'border-purple-400/35' };
    case 'psu_bank': return { bg: 'bg-[#0369a1]/25', text: 'text-cyan-300', border: 'border-cyan-400/35' };
    case 'realty': return { bg: 'bg-[#9a3412]/25', text: 'text-orange-300', border: 'border-orange-400/35' };
    case 'services': return { bg: 'bg-[#0e7490]/25', text: 'text-cyan-400', border: 'border-cyan-500/35' };
    default: return { bg: 'bg-[#1e293b]', text: 'text-gray-300', border: 'border-gray-700' };
  }
};

export const LeftStockCard: React.FC<{ stock: StockItem; maxPct: number }> = ({ stock, maxPct }) => {
  const quote = useQuote(stock.symbol);
  const focus = useMarketStore((s) => s.focus);
  const setFocus = useMarketStore((s) => s.setFocus);
  const isFocused = focus === stock.symbol;

  const pct = quote?.changePct ?? 0;
  const isGain = pct > 0;
  const isFlat = pct === 0;
  const ltp = quote?.ltp ?? 0;

  // Proportional bar width (Gainers only; flat stocks have no colored bar)
  const barWidth = isGain && maxPct > 0 ? Math.min(100, Math.max(8, (Math.abs(pct) / maxPct) * 100)) : 0;

  return (
    <div
      onClick={() => setFocus(stock.symbol)}
      className={`relative overflow-hidden flex items-center justify-between p-2 rounded-lg border transition-all cursor-pointer select-none ${
        isFocused
          ? 'bg-[#1e293b] border-blue-500 ring-1 ring-blue-500'
          : 'bg-[#0d1620] border-gray-800/80 hover:border-gray-700'
      }`}
    >
      {/* Dynamic Relative Green Background Bar (Gainers only) */}
      {isGain && barWidth > 0 && (
        <div
          className="absolute inset-y-0 left-0 bg-emerald-950/50 border-r-2 border-emerald-500/40 pointer-events-none transition-all duration-300"
          style={{ width: `${barWidth}%` }}
        />
      )}

      {/* Left: Company Logo + Symbol */}
      <div className="relative z-10 flex items-center gap-2">
        <CompanyLogo symbol={stock.symbol} size="w-5 h-5" />
        <span className="text-xs font-bold text-gray-200 tracking-wide uppercase">
          {stock.symbol}
        </span>
      </div>

      {/* Right: LTP & % */}
      <div className="relative z-10 text-right">
        <div className="text-xs font-mono font-bold text-gray-200">
          {ltp > 0 ? `₹${ltp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '--'}
        </div>
        <div className={`text-[10px] font-mono font-semibold ${isGain ? 'text-emerald-400' : 'text-gray-400'}`}>
          {isGain ? `+${pct.toFixed(2)}%` : `${pct.toFixed(2)}%`}
        </div>
      </div>
    </div>
  );
};

export const RightStockCard: React.FC<{ stock: StockItem; maxPct: number }> = ({ stock, maxPct }) => {
  const quote = useQuote(stock.symbol);
  const focus = useMarketStore((s) => s.focus);
  const setFocus = useMarketStore((s) => s.setFocus);
  const isFocused = focus === stock.symbol;

  const pct = quote?.changePct ?? 0;
  const ltp = quote?.ltp ?? 0;

  // Proportional red bar width
  const barWidth = maxPct > 0 ? Math.min(100, Math.max(8, (Math.abs(pct) / maxPct) * 100)) : 0;

  return (
    <div
      onClick={() => setFocus(stock.symbol)}
      className={`relative overflow-hidden flex items-center justify-between p-2 rounded-lg border transition-all cursor-pointer select-none ${
        isFocused
          ? 'bg-[#1e293b] border-blue-500 ring-1 ring-blue-500'
          : 'bg-[#170a0e] border-gray-800/80 hover:border-gray-700'
      }`}
    >
      {/* Dynamic Relative Red Background Bar */}
      {barWidth > 0 && (
        <div
          className="absolute inset-y-0 left-0 bg-red-950/50 border-r-2 border-red-500/40 pointer-events-none transition-all duration-300"
          style={{ width: `${barWidth}%` }}
        />
      )}

      {/* Left: Company Logo + Symbol */}
      <div className="relative z-10 flex items-center gap-2">
        <CompanyLogo symbol={stock.symbol} size="w-5 h-5" />
        <span className="text-xs font-bold text-gray-200 tracking-wide uppercase">
          {stock.symbol}
        </span>
      </div>

      {/* Right: LTP & % */}
      <div className="relative z-10 text-right">
        <div className="text-xs font-mono font-bold text-gray-200">
          {ltp > 0 ? `₹${ltp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '--'}
        </div>
        <div className="text-[10px] font-mono font-semibold text-red-400">
          {pct.toFixed(2)}%
        </div>
      </div>
    </div>
  );
};

export const StocksTab: React.FC = () => {
  const [subTab, setSubTab] = useState<StockSubTab>('SECTOR');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedSectors, setExpandedSectors] = useState<Record<string, boolean>>({});

  const quotes = useMarketStore((s) => s.quotes);

  const toggleSector = (id: string) => {
    setExpandedSectors((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const filteredSectors = useMemo(() => {
    if (!searchQuery.trim()) return INITIAL_SECTORS_DATA;
    const q = searchQuery.toLowerCase().trim();

    return INITIAL_SECTORS_DATA.filter((sec) => {
      const matchSec = sec.name.toLowerCase().includes(q);
      const matchStock = sec.stocks.some((st) => st.symbol.toLowerCase().includes(q) || st.name.toLowerCase().includes(q));
      return matchSec || matchStock;
    });
  }, [searchQuery]);

  return (
    <div className="space-y-4 select-none">
      {/* 1. Sub Tabs & Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="flex bg-[#131b2e] p-1 rounded-xl border border-gray-800">
          <button
            onClick={() => setSubTab('SECTOR')}
            className={`px-4 py-1.5 text-xs font-black uppercase tracking-wider rounded-lg transition-all ${
              subTab === 'SECTOR'
                ? 'bg-blue-600 text-white shadow'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            Sector
          </button>
          <button
            onClick={() => setSubTab('INDICES')}
            className={`px-4 py-1.5 text-xs font-black uppercase tracking-wider rounded-lg transition-all ${
              subTab === 'INDICES'
                ? 'bg-blue-600 text-white shadow'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            Indices
          </button>
        </div>

        {/* Search */}
        <div className="relative flex-1 max-w-xs">
          <Search className="w-4 h-4 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search stock or sector..."
            className="w-full bg-[#131b2e] border border-gray-800 rounded-xl pl-9 pr-8 py-1.5 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-500 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 2. Sub Tab Content */}
      {subTab === 'INDICES' ? (
        <IndicesView searchQuery={searchQuery} />
      ) : (
        <div className="space-y-3">
          {filteredSectors.map((sector) => {
            const isExpanded = expandedSectors[sector.id] ?? false;
            const style = getSectorBadgeStyle(sector.id);

            // Separate into Gainers (>0), Losers (<0), and Flat (===0)
            const gainers: StockItem[] = [];
            const losers: StockItem[] = [];
            const flatStocks: StockItem[] = [];

            sector.stocks.forEach((st) => {
              const q = quotes[st.symbol];
              const pct = q?.changePct ?? 0;
              if (pct > 0) gainers.push(st);
              else if (pct < 0) losers.push(st);
              else flatStocks.push(st);
            });

            // Left side displays Gainers first, followed by Flat 0.00% stocks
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
                className="bg-[#0e1626] rounded-2xl border border-gray-800/80 overflow-hidden shadow-lg transition-all"
              >
                {/* Sector Card Header */}
                <div
                  onClick={() => toggleSector(sector.id)}
                  className="flex items-center justify-between p-3.5 cursor-pointer hover:bg-slate-800/20 transition-all select-none"
                >
                  <div className="flex items-center gap-2.5">
                    {/* Visual Sector Icon Badge */}
                    <div className={`w-7 h-7 rounded-full flex items-center justify-center ${style.bg} ${style.text} border ${style.border}`}>
                      <SectorIcon id={sector.id} className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs sm:text-sm font-black uppercase tracking-wider text-white">
                          {sector.name}
                        </span>
                        <span className="text-[10px] sm:text-xs font-mono font-bold text-gray-500">
                          ({sector.stocks.length})
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[10px] font-mono mt-0.5">
                        <span className="text-emerald-400 font-bold">▲ {gainers.length}</span>
                        <span className="text-red-400 font-bold">▼ {losers.length}</span>
                        {flatStocks.length > 0 && (
                          <span className="text-gray-400 font-semibold">• {flatStocks.length} flat</span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <ChevronDown
                      className={`w-4 h-4 text-gray-400 transition-transform duration-200 ${
                        isExpanded ? 'rotate-180' : ''
                      }`}
                    />
                  </div>
                </div>

                {/* Expanded Stock Lists */}
                {isExpanded && (
                  <div className="p-3 border-t border-gray-800/60 bg-[#090d16]">
                    <div className="grid grid-cols-2 gap-2">
                      {/* Left: Gainers + Flat Stocks */}
                      <div className="space-y-1.5">
                        {leftStocks.map((st) => (
                          <LeftStockCard key={st.symbol} stock={st} maxPct={maxGPct} />
                        ))}
                      </div>

                      {/* Right: Losers */}
                      <div className="space-y-1.5">
                        {rightStocks.map((st) => (
                          <RightStockCard key={st.symbol} stock={st} maxPct={maxLPct} />
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default StocksTab;
