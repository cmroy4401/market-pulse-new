// Wired to DATA_HUB and SHARED_LIB (Step 10 Market Tab bridge).
import { useEffect, useMemo, useRef, useState } from 'react';
import { marketStore, useMarketStore } from '@/DATA_HUB';
import { getThemeDirectory, type Underlying } from '@/SHARED_LIB';
import { useMarketFeed, useSpotCandlesFeed } from './feed';
import { buildMarketFlow, nearSeries, type FlowSettings, type MarketFlow } from './marketFlowModel';

const SMALL_SCREEN =
  typeof window !== 'undefined' && Boolean(window.matchMedia?.('(max-width: 1279px)').matches);
// Mobile/tablet par flow har 1.2s ki jagah 3s me rebuild hota hai (kam CPU, kam battery)
export const COMMIT_MS = SMALL_SCREEN ? 3000 : 1200;

export function useMarketFlow(universe: readonly Underlying[], settings: FlowSettings) {
  const data = useMarketFeed();
  const market = data.market;
  const rawQuotes = useMarketStore((s) => s.quotes);
  const liveQuotes = useThrottled(rawQuotes, COMMIT_MS);

  const sectorLabels = useMemo(() => {
    const labels = getThemeDirectory()?.sectors ?? {};
    return Object.fromEntries(Object.entries(labels).map(([id, entry]) => [id, entry.label])) as Record<string, string>;
  }, [universe]);

  const items = useMemo(() => {
    if (!market) return [] as Array<{ symbol: string; prevClose: number | null; move: number }>;
    const currentQuotes = marketStore.getState().quotes;
    const rows: Array<{ symbol: string; prevClose: number | null; move: number }> = [];
    for (const item of universe) {
      if (settings.scope === 'stocks' && item.kind !== 'stock') continue;
      if (settings.scope === 'indices' && item.kind !== 'index') continue;
      const series = nearSeries(market, item.symbol);
      if (!series) continue;
      const q = currentQuotes[item.symbol];
      const spot = q && q.ltp > 0 ? q.ltp : series.spot;
      const prevClose = q && q.prevClose !== null && q.prevClose > 0 ? q.prevClose : series.spotPrevClose;
      const move = item.symbol === 'NIFTY' ? Infinity : prevClose ? Math.abs(spot / prevClose - 1) : 0;
      rows.push({ symbol: item.symbol, prevClose, move });
    }
    return rows.sort((a, b) => b.move - a.move || a.symbol.localeCompare(b.symbol));
  }, [market, universe, settings.scope]);

  const spotCandles = useSpotCandlesFeed(items, market?.date ?? null, Boolean(market), data.status);
  const committed = useThrottled(
    useMemo(() => ({ series: spotCandles.series, failed: spotCandles.failed }), [spotCandles.series, spotCandles.failed]),
    COMMIT_MS,
    spotCandles.read >= spotCandles.total,
  );

  const { window: win, scope, floorPct } = settings;
  const flow: MarketFlow | null = useMemo(
    () =>
      market
        ? buildMarketFlow(
            market,
            committed.series,
            universe,
            sectorLabels,
            { window: win, scope, floorPct, named: null, lines: 'all' },
            { failed: committed.failed, liveQuotes },
          )
        : null,
    [market, committed, liveQuotes, universe, sectorLabels, win, scope, floorPct],
  );

  return {
    flow,
    market,
    loading: data.loading,
    error: data.error,
    provider: data.status?.provider ?? null,
    futuresRead: spotCandles.read,
    futuresTotal: spotCandles.total,
    session: spotCandles.session,
    rescan: data.rescan,
  };
}

export function useThrottled<T>(value: T, ms: number, flush = false): T {
  const [held, setHeld] = useState(value);
  const last = useRef(0);
  const latest = useRef(value);
  latest.current = value;
  useEffect(() => {
    if (Object.is(value, held)) return undefined;
    const wait = flush ? 0 : Math.max(0, last.current + ms - Date.now());
    const timer = window.setTimeout(() => { last.current = Date.now(); setHeld(latest.current); }, wait);
    return () => window.clearTimeout(timer);
  }, [value, held, ms, flush]);
  return held;
}