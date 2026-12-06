import React, { useEffect, useState } from 'react';
import { TRACKED_INDICES } from '../../data/instruments';
import { isMarketSessionTime } from '../../lib/marketSession';
import { useMarketStore } from '../../store/useMarketStore';

export interface TickerConfigItem {
  id: string;
  name: string;
  symbolKey?: string;
}

export const GRID_INDICES: TickerConfigItem[] = [
  { id: 'nifty_50', name: 'NIFTY 50', symbolKey: 'NIFTY' },
  { id: 'sensex', name: 'SENSEX', symbolKey: 'SENSEX' },
  { id: 'bank_nifty', name: 'BANK NIFTY', symbolKey: 'BANKNIFTY' },
  { id: 'finnifty', name: 'FINNIFTY', symbolKey: 'FINNIFTY' },
  { id: 'midcap_nifty', name: 'MIDCAP NIFTY', symbolKey: 'MIDCPNIFTY' },
  { id: 'india_vix', name: 'INDIA VIX', symbolKey: 'INDIAVIX' },
];

const INDICES_CONFIG: TickerConfigItem[] = [
  { id: 'nifty_50', name: 'NIFTY 50', symbolKey: 'NIFTY' },
  { id: 'sensex', name: 'SENSEX', symbolKey: 'SENSEX' },
  { id: 'bank_nifty', name: 'BANK NIFTY', symbolKey: 'BANKNIFTY' },
  { id: 'midcap_nifty', name: 'MIDCAP NIFTY', symbolKey: 'MIDCPNIFTY' },
  { id: 'finnifty', name: 'FINNIFTY', symbolKey: 'FINNIFTY' },
  { id: 'india_vix', name: 'INDIA VIX', symbolKey: 'INDIAVIX' },
];

function useIndexQuote(symbolKey?: string) {
  return useMarketStore((state) => {
    if (!symbolKey) return null;
    return (
      state.quotes[symbolKey] ||
      state.quotes[symbolKey.toUpperCase()] ||
      (symbolKey === 'FINNIFTY'
        ? state.quotes['FinNifty'] || state.quotes['Nifty Fin Service']
        : undefined) ||
      null
    );
  });
}

function formatQuoteMetrics(quote: ReturnType<typeof useIndexQuote>) {
  const hasData = Boolean(quote && quote.ltp > 0);
  if (!hasData || !quote) {
    return {
      hasData: false,
      priceDisplay: '--',
      changePtsDisplay: '--',
      changePctDisplay: '--',
      isPositive: false,
      isNegative: false,
    };
  }

  const priceDisplay = quote.ltp.toFixed(2);
  const effectivePrevClose =
    quote.prevClose > 0
      ? quote.prevClose
      : quote.changePct !== 0
      ? quote.ltp / (1 + quote.changePct / 100)
      : quote.ltp;

  const pointsChange =
    quote.prevClose > 0 ? quote.ltp - quote.prevClose : quote.ltp - effectivePrevClose;

  const pctChange = quote.changePct;
  const isPositive = pointsChange > 0 || pctChange > 0;
  const isNegative = pointsChange < 0 || pctChange < 0;

  return {
    hasData: true,
    priceDisplay,
    changePtsDisplay: `${isPositive ? '+' : ''}${pointsChange.toFixed(2)}`,
    changePctDisplay: `${isPositive ? '+' : ''}${pctChange.toFixed(2)}%`,
    isPositive,
    isNegative,
  };
}

const IndexGridCard = React.memo(
  ({ item, isOpen }: { item: TickerConfigItem; isOpen: boolean }) => {
    const quote = useIndexQuote(item.symbolKey);
    const {
      hasData,
      priceDisplay,
      changePtsDisplay,
      changePctDisplay,
      isPositive,
      isNegative,
    } = formatQuoteMetrics(quote);

    const changeColor = !hasData
      ? 'text-slate-400'
      : isPositive
      ? 'text-emerald-400'
      : isNegative
      ? 'text-rose-400'
      : 'text-slate-300';

    return (
      <div
        onClick={(e) => {
          e.stopPropagation();
          const matched = TRACKED_INDICES.find(
            (idx) =>
              idx.symbol === item.symbolKey ||
              idx.name.toLowerCase() === item.name.toLowerCase(),
          );
          useMarketStore.getState().openChart({
            name: item.name,
            symbol: item.symbolKey || item.name,
            instrumentKey: matched?.instrumentKey,
            isIndex: true,
          });
        }}
        className="relative min-w-0 overflow-visible z-0 bg-[#080d16] border border-slate-800/90 hover:border-emerald-500/50 rounded-lg py-2 px-1.5 md:py-3 md:px-2 flex flex-col items-center justify-center transition-all shadow-sm text-center cursor-pointer active:scale-95"
      >
        <div className="flex items-center justify-center gap-1.5 w-full">
          <div className="relative flex items-center justify-center h-2.5 w-2.5 md:h-3 md:w-3 shrink-0">
            <span
              className={`animate-sonar absolute inline-flex h-full w-full rounded-full ${
                isOpen ? 'bg-emerald-500' : 'bg-red-500'
              }`}
            />
            <span
              className={`relative inline-flex rounded-full h-1.5 w-1.5 md:h-2 md:w-2 ${
                isOpen ? 'bg-emerald-400' : 'bg-red-400'
              }`}
            />
          </div>
          <span className="text-[10px] sm:text-[11px] md:text-xs font-bold uppercase text-slate-100 tracking-tight whitespace-nowrap">
            {item.name}
          </span>
        </div>
        <div className="font-mono text-xs sm:text-sm md:text-base font-bold text-white mt-1 leading-tight tracking-tight">
          {priceDisplay}
        </div>
        <div
          className={`flex items-center justify-center gap-1 text-[9px] sm:text-[10px] md:text-[11.5px] font-mono font-semibold mt-0.5 leading-tight ${changeColor}`}
        >
          <span>{changePtsDisplay}</span>
          <span className="opacity-90">({changePctDisplay})</span>
        </div>
      </div>
    );
  }
);
IndexGridCard.displayName = 'IndexGridCard';

const IndexTickerItem = React.memo(
  ({ item, isOpen }: { item: TickerConfigItem; isOpen: boolean }) => {
    const quote = useIndexQuote(item.symbolKey);
    const {
      hasData,
      priceDisplay,
      changePtsDisplay,
      changePctDisplay,
      isPositive,
      isNegative,
    } = formatQuoteMetrics(quote);

    const changeColor = !hasData
      ? 'text-slate-500'
      : isPositive
      ? 'text-emerald-400'
      : isNegative
      ? 'text-rose-400'
      : 'text-slate-400';

    return (
      <div className="flex items-center text-xs font-bold px-3.5 whitespace-nowrap">
        <span className="text-gray-600 mr-3">|</span>
        <div className="relative flex items-center justify-center h-2.5 w-2.5 mr-1.5">
          <span
            className={`animate-sonar absolute inline-flex h-full w-full rounded-full ${
              isOpen ? 'bg-emerald-500' : 'bg-red-500'
            }`}
          />
          <span
            className={`relative inline-flex rounded-full h-1.5 w-1.5 ${
              isOpen ? 'bg-emerald-400' : 'bg-red-400'
            }`}
          />
        </div>
        <span className="text-white font-bold uppercase mr-2 tracking-wider">{item.name}</span>
        <span className="text-slate-100 font-mono mr-2">{priceDisplay}</span>
        <span className={`font-mono mr-1.5 ${changeColor}`}>{changePtsDisplay}</span>
        <span className={`font-mono ${changeColor}`}>{changePctDisplay}</span>
      </div>
    );
  }
);
IndexTickerItem.displayName = 'IndexTickerItem';

export const IndicesGrid = () => {
  const [isOpen, setIsOpen] = useState(() => isMarketSessionTime(Date.now()));

  useEffect(() => {
    const timer = window.setInterval(() => setIsOpen(isMarketSessionTime(Date.now())), 15000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="bg-[#080d1a] border-b border-emerald-500/60 px-2 py-1.5 md:py-2.5 md:px-4 lg:px-6 shrink-0 select-none overflow-x-auto">
      <div className="max-w-7xl mx-auto">
        <div className="grid grid-cols-3 md:grid-cols-6 gap-1.5 sm:gap-2 md:gap-2 lg:gap-3 w-full">
          {GRID_INDICES.map((item) => (
            <IndexGridCard key={item.id} item={item} isOpen={isOpen} />
          ))}
        </div>
      </div>
    </div>
  );
};

export const IndicesTicker = () => {
  const [isOpen, setIsOpen] = useState(() => isMarketSessionTime(Date.now()));

  useEffect(() => {
    const timer = window.setInterval(() => setIsOpen(isMarketSessionTime(Date.now())), 15000);
    return () => window.clearInterval(timer);
  }, []);

  const displayList = [...INDICES_CONFIG, ...INDICES_CONFIG];

  return (
    <div className="bg-[#080d1a] border-b border-emerald-500 overflow-hidden py-1.5 select-none shrink-0">
      <div className="ticker-track flex items-center">
        {displayList.map((item, index) => (
          <IndexTickerItem key={`${item.id}-${index}`} item={item} isOpen={isOpen} />
        ))}
      </div>
    </div>
  );
};