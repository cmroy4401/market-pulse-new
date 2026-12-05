// src/pages/stocks/StockMicroCards.tsx
import React from 'react';
import {
  Car, Layers, Tv, ShoppingBag, Shield, Zap, PieChart, Landmark,
  Package, HeartPulse, Building2, Cpu, Factory, Film, Flame, Fuel,
  Pill, Building, Home, Truck, TrendingUp,
} from 'lucide-react';
import { useMarketStore, useQuote } from '../../store/useMarketStore';
import type { StockItem } from '../../data/sectorsData';
import { StockLogoBadge } from '../../components/common/StockLogoBadge';

export const StockBadge = ({ symbol }: { symbol: string }) => (
  <StockLogoBadge symbol={symbol} rounded="full" />
);

export const SectorIcon: React.FC<{ id: string; className?: string }> = ({ id, className = 'w-3.5 h-3.5' }) => {
  switch (id) {
    case 'auto': return <Car className={className} />;
    case 'commodities': return <Layers className={className} />;
    case 'consumer_durables': return <Tv className={className} />;
    case 'consumption': return <ShoppingBag className={className} />;
    case 'defence': return <Shield className={className} />;
    case 'energy': return <Zap className={className} />;
    case 'finsrv_25_50': return <PieChart className={className} />;
    case 'financial_services': return <Landmark className={className} />;
    case 'fmcg': return <Package className={className} />;
    case 'healthcare': return <HeartPulse className={className} />;
    case 'infra': return <Building2 className={className} />;
    case 'it': return <Cpu className={className} />;
    case 'manufacturing': return <Factory className={className} />;
    case 'media': return <Film className={className} />;
    case 'metal': return <Flame className={className} />;
    case 'oil_gas': return <Fuel className={className} />;
    case 'pharma': return <Pill className={className} />;
    case 'pvt_bank': return <Building className={className} />;
    case 'pse': return <Landmark className={className} />;
    case 'psu_bank': return <Landmark className={className} />;
    case 'realty': return <Home className={className} />;
    case 'services': return <Truck className={className} />;
    default: return <TrendingUp className={className} />;
  }
};

export const getSectorBadgeStyle = (id: string) => {
  const map: Record<string, { bg: string; text: string; border: string }> = {
    auto: { bg: 'bg-[#b45309]/20', text: 'text-amber-400', border: 'border-amber-500/30' },
    commodities: { bg: 'bg-[#c2410c]/25', text: 'text-orange-400', border: 'border-orange-500/35' },
    consumer_durables: { bg: 'bg-[#1d4ed8]/25', text: 'text-blue-400', border: 'border-blue-500/35' },
    consumption: { bg: 'bg-[#047857]/25', text: 'text-emerald-400', border: 'border-emerald-500/35' },
    defence: { bg: 'bg-[#115e59]/25', text: 'text-teal-300', border: 'border-teal-600/30' },
    energy: { bg: 'bg-[#881337]/25', text: 'text-rose-300', border: 'border-rose-600/30' },
    finsrv_25_50: { bg: 'bg-[#7c3aed]/25', text: 'text-purple-400', border: 'border-purple-500/35' },
    financial_services: { bg: 'bg-[#365314]/30', text: 'text-lime-400', border: 'border-lime-600/30' },
    fmcg: { bg: 'bg-[#4338ca]/20', text: 'text-indigo-300', border: 'border-indigo-600/30' },
    healthcare: { bg: 'bg-[#be123c]/25', text: 'text-rose-400', border: 'border-rose-500/35' },
    infra: { bg: 'bg-[#065f46]/25', text: 'text-emerald-300', border: 'border-emerald-600/30' },
    it: { bg: 'bg-[#991b1b]/20', text: 'text-red-400', border: 'border-red-600/30' },
    manufacturing: { bg: 'bg-[#b91c1c]/25', text: 'text-red-400', border: 'border-red-500/35' },
    media: { bg: 'bg-[#a21caf]/25', text: 'text-fuchsia-400', border: 'border-fuchsia-500/35' },
    metal: { bg: 'bg-[#0e7490]/20', text: 'text-cyan-400', border: 'border-cyan-500/30' },
    oil_gas: { bg: 'bg-[#c2410c]/20', text: 'text-orange-400', border: 'border-orange-600/30' },
    pharma: { bg: 'bg-[#0f766e]/20', text: 'text-teal-400', border: 'border-teal-500/30' },
    pvt_bank: { bg: 'bg-[#6b21a8]/20', text: 'text-purple-300', border: 'border-purple-600/30' },
    pse: { bg: 'bg-[#581c87]/25', text: 'text-purple-400', border: 'border-purple-600/30' },
    psu_bank: { bg: 'bg-[#047857]/20', text: 'text-emerald-400', border: 'border-emerald-600/30' },
    realty: { bg: 'bg-[#86198f]/20', text: 'text-fuchsia-300', border: 'border-fuchsia-600/30' },
    services: { bg: 'bg-[#155e75]/25', text: 'text-cyan-300', border: 'border-cyan-600/30' },
  };
  return map[id] || { bg: 'bg-gray-800', text: 'text-gray-300', border: 'border-gray-700' };
};

export const LeftStockCard = React.memo(
  ({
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
    const barWidth = pct > 0 && maxPct > 0 ? Math.min(100, Math.max(8, (Math.abs(pct) / maxPct) * 100)) : 0;

    return (
      <div
        onClick={() => {
          onSelect(stock.symbol);
          useMarketStore.getState().openChart({ name: stock.name, symbol: stock.symbol });
        }}
        className={`relative overflow-hidden flex items-center justify-between px-2.5 py-1.5 md:px-3 md:py-2 rounded-xl border transition-all cursor-pointer select-none ${
          isFocused
            ? 'bg-[#15233d] border-blue-500 shadow-md shadow-blue-950/40'
            : 'bg-[#111c30] border-gray-800/90 hover:border-emerald-500/40'
        }`}
      >
        {barWidth > 0 && (
          <div
            className="absolute inset-y-0 right-0 bg-emerald-950/40 border-l-2 border-emerald-500/35 pointer-events-none transition-all duration-300"
            style={{ width: `${barWidth}%` }}
          />
        )}
        <div className="relative z-10 flex items-center gap-1.5 md:gap-2 overflow-hidden">
          <StockLogoBadge symbol={stock.symbol} rounded="full" />
          <span className="text-[11px] md:text-xs font-bold text-gray-200 truncate uppercase">{stock.symbol}</span>
        </div>
        <span className={`relative z-10 text-[10px] md:text-xs font-mono font-medium shrink-0 ${chgColor}`}>
          {chgDisplay}
        </span>
      </div>
    );
  }
);
LeftStockCard.displayName = 'LeftStockCard';

export const RightStockCard = React.memo(
  ({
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
    const barWidth = pct < 0 && maxPct > 0 ? Math.min(100, Math.max(8, (Math.abs(pct) / maxPct) * 100)) : 0;

    return (
      <div
        onClick={() => {
          onSelect(stock.symbol);
          useMarketStore.getState().openChart({ name: stock.name, symbol: stock.symbol });
        }}
        className={`relative overflow-hidden flex items-center justify-between px-2.5 py-1.5 md:px-3 md:py-2 rounded-xl border transition-all cursor-pointer select-none ${
          isFocused
            ? 'bg-[#15233d] border-blue-500 shadow-md shadow-blue-950/40'
            : 'bg-[#111c30] border-gray-800/90 hover:border-red-500/40'
        }`}
      >
        {barWidth > 0 && (
          <div
            className="absolute inset-y-0 left-0 bg-red-950/40 border-r-2 border-red-500/35 pointer-events-none transition-all duration-300"
            style={{ width: `${barWidth}%` }}
          />
        )}
        <span className={`relative z-10 text-[10px] md:text-xs font-mono font-medium shrink-0 ${chgColor}`}>
          {chgDisplay}
        </span>
        <div className="relative z-10 flex items-center gap-1.5 md:gap-2 overflow-hidden justify-end">
          <span className="text-[11px] md:text-xs font-bold text-gray-200 truncate uppercase">{stock.symbol}</span>
          <StockLogoBadge symbol={stock.symbol} rounded="full" />
        </div>
      </div>
    );
  }
);
RightStockCard.displayName = 'RightStockCard';