import React, { useEffect, useRef } from 'react';
import { X, ExternalLink, Maximize2 } from 'lucide-react';

interface StockChartDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  symbol: string;
  title?: string;
  price?: string | number | null;
  change?: string | number | null;
  changePercent?: string | number | null;
}

// Convert app symbols to TradingView Indian market symbols
export const getTradingViewSymbol = (rawSymbol: string): string => {
  if (!rawSymbol) return 'NSE:NIFTY';
  const clean = rawSymbol.trim().toUpperCase().replace(/\s+/g, '');
  
  if (clean === 'SENSEX' || clean === 'BSESENSEX') return 'BSE:SENSEX';
  if (clean === 'NIFTY' || clean === 'NIFTY50') return 'NSE:NIFTY';
  if (clean === 'BANKNIFTY' || clean === 'NIFTYBANK') return 'NSE:BANKNIFTY';
  if (clean === 'FINNIFTY') return 'NSE:FINNIFTY';
  if (clean === 'MIDCPNIFTY' || clean === 'MIDCAPNIFTY') return 'NSE:MIDCPNIFTY';
  if (clean === 'INDIAVIX' || clean === 'VIX') return 'NSE:INDIAVIX';
  
  // Sector indices
  if (clean.startsWith('NIFTY_') || clean.startsWith('NIFTY')) {
    return `NSE:${clean}`;
  }
  
  // Standard Indian Equity (NSE default)
  return `NSE:${clean}`;
};

export const StockChartDrawer: React.FC<StockChartDrawerProps> = ({
  isOpen,
  onClose,
  symbol,
  title,
  price,
  change,
  changePercent,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);

  const tvSymbol = getTradingViewSymbol(symbol);
  const tradingViewUrl = `https://in.tradingview.com/chart/?symbol=${encodeURIComponent(tvSymbol)}`;

  useEffect(() => {
    if (!isOpen || !containerRef.current) return;

    // Clear previous widget
    containerRef.current.innerHTML = '';

    const widgetContainer = document.createElement('div');
    widgetContainer.className = 'tradingview-widget-container__widget';
    widgetContainer.style.height = '100%';
    widgetContainer.style.width = '100%';
    containerRef.current.appendChild(widgetContainer);

    const script = document.createElement('script');
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    script.type = 'text/javascript';
    script.async = true;
    script.innerHTML = JSON.stringify({
      autosize: true,
      symbol: tvSymbol,
      interval: '5',
      timezone: 'Asia/Kolkata',
      theme: 'dark',
      style: '1',
      locale: 'in',
      enable_publishing: false,
      allow_symbol_change: true,
      hide_side_toolbar: false,
      save_image: false,
      calendar: false,
      support_host: 'https://www.tradingview.com'
    });

    containerRef.current.appendChild(script);

    return () => {
      if (containerRef.current) {
        containerRef.current.innerHTML = '';
      }
    };
  }, [isOpen, tvSymbol]);

  if (!isOpen) return null;

  const isPositive = typeof changePercent === 'number' 
    ? changePercent >= 0 
    : typeof changePercent === 'string' 
      ? !changePercent.trim().startsWith('-')
      : true;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/70 backdrop-blur-sm transition-opacity animate-in fade-in duration-200">
      {/* Click outside to close */}
      <div className="flex-1" onClick={onClose} />

      {/* Bottom Sheet Modal */}
      <div 
        className="w-full bg-[#0b0f19] border-t border-slate-800 rounded-t-2xl shadow-2xl flex flex-col overflow-hidden max-h-[85vh] sm:max-h-[80vh] transition-transform"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header Bar */}
        <div className="flex items-center justify-between px-4 py-3 bg-[#111827] border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="flex flex-col">
              <div className="flex items-center gap-2">
                <span className="text-white font-bold text-base sm:text-lg tracking-wide">
                  {title || symbol}
                </span>
                <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-blue-950/70 text-blue-400 border border-blue-800/40">
                  {tvSymbol}
                </span>
              </div>
              
              {(price !== undefined && price !== null) && (
                <div className="flex items-center gap-2 text-xs font-mono mt-0.5">
                  <span className="text-slate-200 font-semibold">₹{price}</span>
                  {changePercent !== undefined && changePercent !== null && (
                    <span className={isPositive ? 'text-emerald-400' : 'text-rose-400'}>
                      {isPositive ? '+' : ''}{changePercent}% {change ? `(${isPositive ? '+' : ''}${change})` : ''}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-2">
            <a
              href={tradingViewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600/20 text-blue-400 hover:bg-blue-600/30 border border-blue-500/30 transition-colors"
              title="Open full screen in TradingView (New Tab)"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">TradingView</span>
              <ExternalLink className="w-3 h-3" />
            </a>

            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              aria-label="Close chart"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* TradingView Widget Frame */}
        <div className="relative w-full h-[62vh] sm:h-[68vh] bg-[#0b0f19]">
          <div 
            ref={containerRef} 
            className="tradingview-widget-container w-full h-full"
            style={{ width: '100%', height: '100%' }}
          />
        </div>
      </div>
    </div>
  );
};
