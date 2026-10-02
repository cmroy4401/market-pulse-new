import React from 'react';
import { X, ExternalLink } from 'lucide-react';
import { useMarketStore } from '../store/useMarketStore';

export const StockChartDrawer: React.FC = () => {
  const activeChart = useMarketStore((state) => state.activeChart);
  const closeChart = useMarketStore((state) => state.closeChart);
  const quotes = useMarketStore((state) => state.quotes);

  if (!activeChart) return null;

  const rawSymbol = (activeChart.symbol || '').toUpperCase().trim();
  const cleanSymbol = rawSymbol.replace(/^(NSE|BSE):/, '');
  const exchange = activeChart.exchange || 'NSE';
  const tvSymbol = `${exchange}:${cleanSymbol}`;
  const liveQuote = quotes[rawSymbol] || quotes[cleanSymbol];

  const embedUrl = `https://s.tradingview.com/widgetembed/?symbol=${encodeURIComponent(
    tvSymbol
  )}&interval=5&hide_side_toolbar=0&hide_top_toolbar=0&symboledit=1&saveimage=1&toolbarbg=131722&studies=[]&theme=dark&style=1&timezone=Asia%2FKolkata&withdateranges=1&showpopupbutton=1&allow_symbol_change=1&locale=en`;

  const officialTvUrl = `https://in.tradingview.com/chart/?symbol=${encodeURIComponent(tvSymbol)}`;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="flex-1" onClick={closeChart} />

      <div 
        className="w-full bg-[#131722] border-t border-gray-800 rounded-t-2xl shadow-2xl flex flex-col overflow-hidden max-h-[85vh] h-[550px] transition-transform duration-300"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 bg-[#1e222d] border-b border-gray-800 flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <h3 className="text-sm font-bold text-white truncate">{activeChart.name || cleanSymbol}</h3>
            <span className="text-xs px-2 py-0.5 rounded bg-blue-900/40 text-blue-300 border border-blue-500/30 font-mono">
              {tvSymbol}
            </span>
            {liveQuote && liveQuote.ltp > 0 && (
              <span className="text-xs font-semibold text-gray-200 hidden sm:inline ml-2">
                ₹{liveQuote.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                <span className={`ml-1.5 ${liveQuote.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {liveQuote.changePct >= 0 ? '+' : ''}{liveQuote.changePct.toFixed(2)}%
                </span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <a
              href={officialTvUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors"
            >
              <span>Full Tab</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <button
              onClick={closeChart}
              className="p-1 rounded-lg text-gray-400 hover:text-white hover:bg-gray-800 transition-colors"
              aria-label="Close chart"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 w-full relative bg-[#131722]">
          <iframe
            title={`${tvSymbol} Chart`}
            src={embedUrl}
            className="w-full h-full border-0"
            allowFullScreen
          />
        </div>
      </div>
    </div>
  );
};
