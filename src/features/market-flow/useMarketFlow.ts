import { useEffect, useMemo, useRef, useState } from 'react';
import { getThemeDirectory, type Underlying } from '../../lib/underlyings';
import { useFuturesFeed, useMarketFeed } from './feed';
import { buildMarketFlow, nearSeries, type FlowSettings, type MarketFlow } from './marketFlowModel';

export const COMMIT_MS = 750;

export function useMarketFlow(universe: readonly Underlying[], settings: FlowSettings) {
  const data = useMarketFeed();
  const market = data.market;
  const sectorLabels = useMemo(() => {
    const labels = getThemeDirectory()?.sectors ?? {};
    return Object.fromEntries(Object.entries(labels).map(([id, entry]) => [id, entry.label])) as Record<string, string>;
  }, []);

  const symbols = useMemo(() => {
    if (!market) return [] as string[];
    const rows: Array<{ symbol: string; move: number }> = [];
    for (const item of universe) {
      if (settings.scope === 'stocks' && item.kind !== 'stock') continue;
      if (settings.scope === 'indices' && item.kind !== 'index') continue;
      const series = nearSeries(market, item.symbol);
      if (!series) continue;
      const move = item.symbol === 'NIFTY' ? Infinity : series.spotPrevClose ? Math.abs(series.spot / series.spotPrevClose - 1) : 0;
      rows.push({ symbol: item.symbol, move });
    }
    return rows.sort((a, b) => b.move - a.move || a.symbol.localeCompare(b.symbol)).map(row => row.symbol);
  }, [market, universe, settings.scope]);

  const futures = useFuturesFeed(symbols, Boolean(market), data.status);
  const live = useMemo(() => ({ series: futures.series, failed: futures.failed }), [futures.series, futures.failed]);
  const committed = useThrottled(live, COMMIT_MS, futures.read >= futures.total);

  const { window: win, scope, floorPct } = settings;
  const flow: MarketFlow | null = useMemo(
    () => (market ? buildMarketFlow(market, committed.series, universe, sectorLabels, { window: win, scope, floorPct, named: null, lines: 'all' }, { failed: committed.failed }) : null),
    [market, committed, universe, sectorLabels, win, scope, floorPct],
  );

  return {
    flow,
    market,
    loading: data.loading,
    error: data.error,
    provider: data.status?.provider ?? null,
    futuresRead: futures.read,
    futuresTotal: futures.total,
    session: futures.session,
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
