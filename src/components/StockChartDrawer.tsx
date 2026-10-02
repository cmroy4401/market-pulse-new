import React from 'react';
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
  if (clean === 'NIFTY' || clean === 'NIFTY50' || clean === 'NIFTY_50') return 'NSE:NIFTY';
  if (clean === 'BANKNIFTY' || clean === 'NIFTYBANK' || clean === 'BANK_NIFTY') return 'NSE:BANKNIFTY';
  if (clean === 'FINNIFTY') return 'NSE:FINNIFTY';
  if (clean === 'MIDCPNIFTY' || clean === 'MIDCAPNIFTY' || clean === 'MIDCAP_NIFTY') return 'NSE:MIDCPNIFTY';
  if (clean === 'INDIAVIX' || clean === 'VIX' || clean === 'INDIA_VIX') return 'NSE:INDIAVIX';

  if (clean.startsWith('NIFTY_') || clean.startsWith('NIFTY')) {
    return `NSE:${clean}`;
  }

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
  if (!isOpen) return null;

  const tvSymbol = getTradingViewSymbol(symbol);
  const tradingViewUrl = `https://in.tradingview.com/chart/?symbol=${encodeURIComponent(tvSymbol)}`;
  const iframeSrc = `https://s.tradingview.com/widgetembed/?symbol=${encodeURIComponent(
    tvSymbol
  )}&interval=5&theme=dark&style=1&timezone=Asia%2FKolkata&locale=in&withdateranges=1&hideideas=1`;

  const isPositive =
    typeof changePercent === 'number'
      ? changePercent >= 0
      : typeof changePercent === 'string'
      ? !changePercent.trim().startsWith('-')
      : true;

  return (
    <div className="fixed inset-0 z-[100] flex flex-col justify-end bg-black/80 backdrop-blur-sm transition-opacity">
      {/* Click outside backdrop to close */}
      <div className="flex-1" onClick={onClose} />

      {/* Bottom Sheet Modal */}
      <div
        className="w-full bg-[#0b0f19] border-t border-slate-700/80 rounded-t-2xl shadow-2xl flex flex-col overflow-hidden max-h-[90vh] sm:max-h-[85vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header Bar */}
        <div className="flex items-center justify-between px-4 py-2.5 bg-[#111827] border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-3">
            <div className="flex flex-col">
              <div className="flex items-center gap-2">
                <span className="text-white font-bold text-sm sm:text-base tracking-wide">
                  {title || symbol}
                </span>
                <span className="text-[10px] sm:text-xs font-mono px-1.5 py-0.5 rounded bg-blue-950/80 text-blue-400 border border-blue-800/50">
                  {tvSymbol}
                </span>
              </div>

              {price !== undefined && price !== null && (
                <div className="flex items-center gap-2 text-xs font-mono mt-0.5">
                  <span className="text-slate-200 font-semibold">₹{price}</span>
                  {changePercent !== undefined && changePercent !== null && (
                    <span className={isPositive ? 'text-emerald-400' : 'text-rose-400'}>
                      {isPositive ? '+' : ''}
                      {changePercent}% {change ? `(${isPositive ? '+' : ''}${change})` : ''}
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
              className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600/20 text-blue-400 hover:bg-blue-600/30 border border-blue-500/30 transition-colors"
              title="Open in official TradingView (New Tab)"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Full Tab</span>
              <ExternalLink className="w-3 h-3" />
            </a>

            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Embedded Live Chart */}
        <div className="relative w-full h-[65vh] sm:h-[72vh] bg-[#0b0f19]">
          <iframe
            title={`TradingView Chart - ${tvSymbol}`}
            src={iframeSrc}
            className="w-full h-full border-0"
            allowFullScreen
          />
        </div>
      </div>
    </div>
  );
};
