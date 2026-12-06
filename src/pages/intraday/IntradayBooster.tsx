// src/pages/intraday/IntradayBooster.tsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { TRACKED_STOCKS, InstrumentInfo } from '../../data/instruments';
import { useMarketStore } from '../../store/useMarketStore';
import type { Quote, ConnectionStatus } from '../../types/market.types';
import { isMarketSessionTime } from '../../lib/marketSession';
import type { ActionableTradeSetup } from '../../types/signal.types';
import {
  computeActionableSetups,
  computeIndexOptionSetups,
} from '../../services/signalEngine';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { IntradayDesktop } from './IntradayDesktop';
import { IntradayMobile } from './IntradayMobile';

export interface MoverEntry {
  item: InstrumentInfo;
  quote: Quote;
}

export interface IntradayViewProps {
  totalTracked: number;
  topGainers: MoverEntry[];
  topLosers: MoverEntry[];
  maxGainerPct: number;
  maxLoserPct: number;
  institutionalSetups: { inflow: ActionableTradeSetup[]; outflow: ActionableTradeSetup[] };
  indexOptionSetups: { inflow: ActionableTradeSetup[]; outflow: ActionableTradeSetup[] };
  focus: string;
  /** Neeche ke 4 optional hain: naya UI (status header) inhe use karta hai, purana UI ignore karta hai. */
  isMarketOpen?: boolean;
  connectionStatus?: ConnectionStatus;
  lastTickAt?: number | null;
  loading?: boolean;
  onOpenStock: (symbol: string, name?: string) => void;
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

export const IntradayBooster: React.FC = () => {
  const isMobile = useMediaQuery('(max-width: 768px)');
  const rawQuotes = useMarketStore((s) => s.quotes);
  const quotes = useThrottledQuotes(rawQuotes, 1000);
  const focus = useMarketStore((s) => s.focus);
  const setFocus = useMarketStore((s) => s.setFocus);
  const openChart = useMarketStore((s) => s.openChart);
  const connectionStatus = useMarketStore((s) => s.connectionStatus);
  const lastTickAt = useMarketStore((s) => s.lastTickAt);

  const institutionalSetups = useMemo(
    () => computeActionableSetups(quotes, TRACKED_STOCKS),
    [quotes]
  );

  const indexOptionSetups = useMemo(
    () => computeIndexOptionSetups(quotes),
    [quotes]
  );

  const { topGainers, topLosers, maxGainerPct, maxLoserPct } = useMemo(() => {
    const activeList: MoverEntry[] = [];

    TRACKED_STOCKS.forEach((stock) => {
      const q = quotes[stock.symbol];
      if (q && q.ltp > 0) {
        activeList.push({ item: stock, quote: q });
      }
    });

    if (activeList.length === 0) {
      return { topGainers: [], topLosers: [], maxGainerPct: 1, maxLoserPct: 1 };
    }

    const gainers = [...activeList]
      .filter((x) => (x.quote.changePct ?? 0) >= 0)
      .sort((a, b) => (b.quote.changePct ?? 0) - (a.quote.changePct ?? 0))
      .slice(0, 5);

    const losers = [...activeList]
      .filter((x) => (x.quote.changePct ?? 0) < 0)
      .sort((a, b) => (a.quote.changePct ?? 0) - (b.quote.changePct ?? 0))
      .slice(0, 5);

    const maxG =
      gainers.length > 0
        ? Math.max(...gainers.map((g) => Math.abs(g.quote.changePct ?? 0)), 0.01)
        : 1;
    const maxL =
      losers.length > 0
        ? Math.max(...losers.map((l) => Math.abs(l.quote.changePct ?? 0)), 0.01)
        : 1;

    return {
      topGainers: gainers,
      topLosers: losers,
      maxGainerPct: maxG,
      maxLoserPct: maxL,
    };
  }, [quotes]);

  const onOpenStock = (symbol: string, name?: string) => {
    setFocus(symbol);
    openChart({ name: name || symbol, symbol, exchange: 'NSE' });
  };

  const viewProps: IntradayViewProps = {
    totalTracked: TRACKED_STOCKS.length,
    topGainers,
    topLosers,
    maxGainerPct,
    maxLoserPct,
    institutionalSetups,
    indexOptionSetups,
    focus,
    isMarketOpen: isMarketSessionTime(Date.now()),
    connectionStatus,
    lastTickAt,
    loading: Object.keys(quotes).length === 0,
    onOpenStock,
  };

  return isMobile ? <IntradayMobile {...viewProps} /> : <IntradayDesktop {...viewProps} />;
};

export default IntradayBooster;