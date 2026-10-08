import React, { useMemo } from 'react';
import { useMarketStore } from '../store/useMarketStore';
import { TRACKED_INDICES, TRACKED_SECTOR_INDICES, TRACKED_STOCKS } from '../data/instruments';
import { InstitutionalChart } from './InstitutionalChart';

export const StockChartDrawer: React.FC = () => {
  const activeChart = useMarketStore((s) => s.activeChart);
  const closeChart = useMarketStore((s) => s.closeChart);
  const quotes = useMarketStore((s) => s.quotes);

  const resolved = useMemo(() => {
    if (!activeChart) return { symbol: '', name: '', instrumentKey: '' };

    const raw = (activeChart.symbol || '').toUpperCase().trim();
    const clean = raw.replace(/^(NSE|BSE):/, '');
    const anyItem = activeChart as any;

    const all = [...TRACKED_INDICES, ...TRACKED_SECTOR_INDICES, ...TRACKED_STOCKS];
    const found = all.find(
      (item) =>
        item.symbol.toUpperCase() === clean ||
        item.instrumentKey === anyItem.instrumentKey ||
        item.name.toUpperCase() === (activeChart.name || '').toUpperCase()
    );

    return {
      symbol: found?.symbol || clean,
      name: activeChart.name || found?.name || clean,
      instrumentKey: found?.instrumentKey || '',
    };
  }, [activeChart]);

  if (!activeChart) return null;

  const liveQuote =
    quotes[resolved.symbol] ||
    quotes[activeChart.symbol] ||
    null;
  const ltp = liveQuote?.ltp ?? 0;
  const prevClose = liveQuote?.prevClose ?? ltp;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-2 sm:p-4 backdrop-blur-sm"
      onClick={closeChart}
    >
      <div
        className="relative flex h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-800 bg-[#07090e] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <InstitutionalChart
          symbol={resolved.symbol}
          name={resolved.name}
          ltp={ltp > 0 ? ltp : undefined}
          prevClose={prevClose > 0 ? prevClose : undefined}
          onClose={closeChart}
        />
      </div>
    </div>
  );
};

export default StockChartDrawer;
