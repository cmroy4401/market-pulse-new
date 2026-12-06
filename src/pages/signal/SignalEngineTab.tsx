// src/pages/signal/SignalEngineTab.tsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { signalEngine } from '../../services/signalEngine';
import { useMarketStore } from '../../store/useMarketStore';
import type { Quote } from '../../types/market.types';
import type { StockDetailedAnalysis } from '../../types/signal.types';
import { TRACKED_STOCKS, InstrumentInfo } from '../../data/instruments';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { SignalDesktop } from './SignalDesktop';
import { SignalMobile } from './SignalMobile';
import { SignalInspectorModal } from './SignalInspectorModal';

export interface RankedStockEntry {
  stock: InstrumentInfo;
  quote: Quote;
  analysis: StockDetailedAnalysis;
  score: number;
  ceCount: number;
  peCount: number;
}

export interface SignalViewProps {
  topInflow: RankedStockEntry[];
  topOutflow: RankedStockEntry[];
  maxInflowPct: number;
  maxOutflowPct: number;
  focus: string;
  searchQuery: string;
  filteredQuickStocks: InstrumentInfo[];
  onSearchChange: (q: string) => void;
  onInspect: (symbol: string) => void;
}

function useThrottledQuotes<T>(value: T, ms: number): T {
  const [held, setHeld] = useState(value);
  const last = useRef(0);
  const latest = useRef(value);
  latest.current = value;

  useEffect(() => {
    if (Object.is(value, held)) return undefined;
    const wait = Math.max(0, last.current + ms - Date.now());
    const timer = window.setTimeout(() => {
      last.current = Date.now();
      setHeld(latest.current);
    }, wait);
    return () => window.clearTimeout(timer);
  }, [value, held, ms]);

  return held;
}

export const SignalEngineTab: React.FC = () => {
  const isMobile = useMediaQuery('(max-width: 768px)');
  const rawQuotes = useMarketStore((state) => state.quotes);
  const quotes = useThrottledQuotes(rawQuotes, 1000);
  const focus = useMarketStore((state) => state.focus);
  const setFocus = useMarketStore((state) => state.setFocus);
  const openChart = useMarketStore((state) => state.openChart);

  const [inspectedSymbol, setInspectedSymbol] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const { topInflow, topOutflow, maxInflowPct, maxOutflowPct } = useMemo(() => {
    const list: RankedStockEntry[] = [];

    TRACKED_STOCKS.forEach((stock) => {
      const q = quotes[stock.symbol];
      if (q && q.ltp > 0) {
        const analysis = signalEngine.analyzeStock(q);
        const ceCount = analysis.rules.filter((r) => r.status === 'BUY CE').length;
        const peCount = analysis.rules.filter((r) => r.status === 'BUY PE').length;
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

    const inflow = [...list]
      .filter((x) => (x.quote.changePct ?? 0) >= 0 || x.ceCount >= 3)
      .sort((a, b) => b.score - a.score || (b.quote.changePct ?? 0) - (a.quote.changePct ?? 0))
      .slice(0, 10);

    const outflow = [...list]
      .filter((x) => (x.quote.changePct ?? 0) < 0 || x.peCount >= 3)
      .sort((a, b) => b.score - a.score || (a.quote.changePct ?? 0) - (b.quote.changePct ?? 0))
      .slice(0, 10);

    const maxIn = inflow.length > 0 ? Math.max(...inflow.map((x) => Math.abs(x.quote.changePct ?? 0)), 0.01) : 1;
    const maxOut = outflow.length > 0 ? Math.max(...outflow.map((x) => Math.abs(x.quote.changePct ?? 0)), 0.01) : 1;

    return { topInflow: inflow, topOutflow: outflow, maxInflowPct: maxIn, maxOutflowPct: maxOut };
  }, [quotes]);

  const filteredQuickStocks = useMemo(() => {
    if (!searchQuery.trim()) return TRACKED_STOCKS.slice(0, 15);
    const q = searchQuery.toLowerCase().trim();
    return TRACKED_STOCKS.filter(
      (s) => s.symbol.toLowerCase().includes(q) || s.name.toLowerCase().includes(q)
    ).slice(0, 20);
  }, [searchQuery]);

  const activeInspectorQuote = inspectedSymbol ? rawQuotes[inspectedSymbol] || null : null;
  const activeInspectorAnalysis = useMemo(() => {
    if (!inspectedSymbol) return null;
    return signalEngine.analyzeStock(activeInspectorQuote || ({ symbol: inspectedSymbol, ltp: 0 } as Quote));
  }, [inspectedSymbol, activeInspectorQuote]);

  const handleInspect = (symbol: string) => {
    setFocus(symbol);
    setInspectedSymbol(symbol);
    setSearchQuery('');
    void signalEngine.seedSymbol(symbol);
  };

  const viewProps: SignalViewProps = {
    topInflow,
    topOutflow,
    maxInflowPct,
    maxOutflowPct,
    focus,
    searchQuery,
    filteredQuickStocks,
    onSearchChange: setSearchQuery,
    onInspect: handleInspect,
  };

  return (
    <>
      {isMobile ? <SignalMobile {...viewProps} /> : <SignalDesktop {...viewProps} />}

      {inspectedSymbol && activeInspectorAnalysis && (
        <SignalInspectorModal
          symbol={inspectedSymbol}
          quote={activeInspectorQuote}
          analysis={activeInspectorAnalysis}
          onSelectSymbol={(sym) => {
            setFocus(sym);
            setInspectedSymbol(sym);
            void signalEngine.seedSymbol(sym);
          }}
          onOpenChart={(sym) => {
            setFocus(sym);
            openChart({ name: sym, symbol: sym, exchange: 'NSE' });
          }}
          onClose={() => setInspectedSymbol(null)}
        />
      )}
    </>
  );
};

export default SignalEngineTab;