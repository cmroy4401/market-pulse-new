// src/pages/chart/useChartData.ts
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { fetchHistoryCandles, fetchIntradayCandles } from '../../services/candleApi';
import { useMarketStore } from '../../store/useMarketStore';
import type { Candle } from '../../types/nova.types';
import {
  applyTick,
  CHUNK_DAYS,
  defaultBarW,
  failMsg,
  HIST_DAYS,
  IST_S,
  istYmdOf,
  mapRawCandles,
  mergeHistoryAndIntraday,
  mergeRaw,
  prependOlder,
  priceWOf,
  type RawEntry,
  type Series,
  srcOf,
  type View,
  windowOf,
} from '../../utils/nova/novaChartHelpers';

interface UseChartDataArgs {
  symbol: string;
  instrumentKey: string;
  timeframe: string;
  sizeW: number;
  view: View;
  viewRef: React.MutableRefObject<View>;
  viewInitRef: React.MutableRefObject<boolean>;
  chartWOf: () => number;
  commitView: (v: View) => void;
  clearCross: () => void;
  resetManualY: () => void;
}

export function useChartData({
  symbol,
  instrumentKey,
  timeframe,
  sizeW,
  view,
  viewRef,
  viewInitRef,
  chartWOf,
  commitView,
  clearCross,
  resetManualY,
}: UseChartDataArgs) {
  const [series, setSeries] = useState<Series>({ tf: timeframe, list: [] });
  const seriesRef = useRef<Series>(series);
  seriesRef.current = series;

  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const rawCache = useRef(new Map<string, RawEntry>());
  const rangeReq = useRef<{ k: string; span: number } | null>(null);
  const depthOverride = useRef(0);
  const olderBusy = useRef(false);
  const olderAcRef = useRef<AbortController | null>(null);
  const noMore = useRef(false);

  const quote = useMarketStore(
    (s) => s.quotes[(symbol || '').toUpperCase().trim()] || s.quotes[symbol || ''] || null
  );

  const fetchSpan = useCallback(
    async (src: string, toMsVal: number, fromMsVal: number, signal: AbortSignal) => {
      const chunk = (CHUNK_DAYS[src] || 28) * 864e5;
      const wins: [number, number][] = [];
      for (let to = toMsVal; to > fromMsVal; to -= chunk) {
        wins.push([to, Math.max(fromMsVal, to - chunk)]);
      }
      let status = 0;
      const parts = await Promise.all(
        wins.map(async ([to, from]) => {
          try {
            const r = await fetchHistoryCandles(
              instrumentKey,
              src,
              istYmdOf(to),
              istYmdOf(from),
              signal
            );
            if (!r.ok) {
              if (!status) status = r.status || 500;
              return [] as Candle[];
            }
            return mapRawCandles(r.candles);
          } catch (e: any) {
            if (e?.name === 'AbortError') throw e;
            return [] as Candle[];
          }
        })
      );
      let list: Candle[] = [];
      for (const p of parts) list = mergeRaw(list, p);
      return { list, status };
    },
    [instrumentKey]
  );

  const ensureDepth = useCallback(
    async (src: string, needDays: number, signal: AbortSignal) => {
      const ck = `${instrumentKey}|${src}`;
      const now = Date.now();
      const wantFrom = now - needDays * 864e5;
      let h = rawCache.current.get(ck);
      let fail = '';
      let added: Candle[] = [];
      if (!h) {
        const r = await fetchSpan(src, now, wantFrom, signal);
        if (r.status && !r.list.length) fail = failMsg(r.status);
        if (r.list.length) {
          h = { list: r.list, oldest: wantFrom, exhausted: false };
          rawCache.current.set(ck, h);
          added = r.list;
        }
      } else if (h.oldest > wantFrom && !h.exhausted) {
        const r = await fetchSpan(src, h.oldest, wantFrom, signal);
        if (r.list.length) {
          added = r.list;
          h.list = mergeRaw(r.list, h.list);
        } else {
          h.exhausted = true;
        }
        h.oldest = wantFrom;
      }
      return { fail, added, entry: h };
    },
    [instrumentKey, fetchSpan]
  );

  useEffect(() => {
    const ac = new AbortController();
    olderAcRef.current?.abort();
    olderAcRef.current = null;
    olderBusy.current = false;
    setLoadingOlder(false);

    (async () => {
      setLoading(true);
      setError(null);
      noMore.current = false;
      resetManualY();
      try {
        const src = srcOf(timeframe);
        const need = Math.max(HIST_DAYS[timeframe] || 6, depthOverride.current || 0);
        depthOverride.current = 0;
        const { fail, entry } = await ensureDepth(src, need, ac.signal);
        let intra: Candle[] = [];
        let failI = '';
        try {
          const r = await fetchIntradayCandles(
            instrumentKey,
            src === 'day' ? '1minute' : src,
            ac.signal
          );
          if (r.ok) intra = mapRawCandles(r.candles);
          else failI = failMsg(r.status || 500);
        } catch (e: any) {
          if (e?.name === 'AbortError') return;
        }
        if (ac.signal.aborted) return;

        let list = mergeHistoryAndIntraday(entry?.list || [], intra, timeframe);
        if (list.length > 20000) list = list.slice(-20000);
        const q = useMarketStore.getState().quotes[(symbol || '').toUpperCase()];
        if (q?.ltp && list.length) {
          const r = applyTick(list, timeframe, q.ltp);
          if (r) list = r.next;
        }

        const ns: Series = { tf: timeframe, list };
        seriesRef.current = ns;
        setSeries(ns);
        if (!list.length) setError(fail || failI || `No candles (key=${instrumentKey})`);
        else if (fail) setError(fail);

        const rr = rangeReq.current;
        rangeReq.current = null;
        const chartW = chartWOf();
        if (rr && list.length) {
          let startIdx = 0;
          const lastT = list[list.length - 1].t;
          if (rr.k === '1D') {
            const dk = Math.floor((lastT + IST_S) / 86400);
            startIdx = Math.max(
              0,
              list.findIndex((c) => Math.floor((c.t + IST_S) / 86400) === dk)
            );
          } else if (rr.span > 0) {
            const idx = list.findIndex((c) => c.t >= lastT - rr.span);
            startIdx = idx < 0 ? 0 : idx;
          }
          viewInitRef.current = true;
          commitView({ barW: chartW / (Math.max(10, list.length - startIdx) + 6), off: 4 });
        } else if (!viewInitRef.current && list.length) {
          viewInitRef.current = true;
          commitView({ barW: defaultBarW(chartW), off: 4 });
        } else {
          commitView({ ...viewRef.current, off: 4 });
        }
        clearCross();
      } catch (e: any) {
        if (e?.name !== 'AbortError') setError(e?.message || 'Fetch failed');
      } finally {
        if (!ac.signal.aborted) setLoading(false);
      }
    })();

    return () => {
      ac.abort();
      olderAcRef.current?.abort();
      olderAcRef.current = null;
      olderBusy.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instrumentKey, timeframe, symbol, nonce]);

  const loadOlder = useCallback(async () => {
    if (olderBusy.current || noMore.current) return;
    const s = seriesRef.current;
    if (!s.list.length) return;
    const src = srcOf(s.tf);
    const h = rawCache.current.get(`${instrumentKey}|${src}`);
    if (!h || h.exhausted) {
      noMore.current = true;
      return;
    }
    olderBusy.current = true;
    setLoadingOlder(true);
    const ac = new AbortController();
    olderAcRef.current = ac;
    try {
      const depth = Math.ceil((Date.now() - h.oldest) / 864e5);
      const { added, entry } = await ensureDepth(src, depth + (CHUNK_DAYS[src] || 28), ac.signal);
      if (ac.signal.aborted || seriesRef.current.tf !== s.tf) return;
      if (!added.length || entry?.exhausted) noMore.current = true;
      if (added.length) {
        const cur = seriesRef.current;
        const ns: Series = { tf: cur.tf, list: prependOlder(cur.list, added, cur.tf) };
        seriesRef.current = ns;
        setSeries(ns);
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') noMore.current = true;
    } finally {
      if (olderAcRef.current === ac) olderAcRef.current = null;
      olderBusy.current = false;
      setLoadingOlder(false);
    }
  }, [instrumentKey, ensureDepth]);

  useEffect(() => {
    const n = series.list.length;
    if (!n || loading) return;
    const chartW = sizeW - priceWOf(sizeW);
    if (chartW > 0 && windowOf(view, n, chartW).leftIdx < 25) {
      void loadOlder();
    }
  }, [view, series.list.length, sizeW, loading, loadOlder]);

  const tickPrice = useRef(0);
  const tickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushTick = useCallback(() => {
    tickTimer.current = null;
    const s = seriesRef.current;
    if (!tickPrice.current || !s.list.length) return;
    const r = applyTick(s.list, s.tf, tickPrice.current);
    if (!r) return;
    const ns: Series = { tf: s.tf, list: r.next };
    seriesRef.current = ns;
    setSeries(ns);
    if (r.appended && viewRef.current.off < -0.5) {
      commitView({ ...viewRef.current, off: viewRef.current.off - 1 });
    }
  }, [commitView, viewRef]);

  const pushTick = useCallback(
    (price: number) => {
      tickPrice.current = price;
      if (!tickTimer.current) tickTimer.current = setTimeout(flushTick, 200);
    },
    [flushTick]
  );

  useEffect(() => {
    if (quote?.ltp) pushTick(quote.ltp);
  }, [quote?.ltp, pushTick]);

  useEffect(() => {
    const id = setInterval(() => {
      const q = useMarketStore.getState().quotes[(symbol || '').toUpperCase()];
      if (q?.ltp) pushTick(q.ltp);
    }, 5000);
    return () => {
      clearInterval(id);
      if (tickTimer.current) clearTimeout(tickTimer.current);
    };
  }, [symbol, pushTick]);

  const requestRange = useCallback(
    (
      r: { k: string; span: number; days: number; tf: string },
      onSwitchTf: (tf: string) => void
    ) => {
      rangeReq.current = { k: r.k, span: r.span };
      depthOverride.current = r.days;
      resetManualY();
      if (r.tf === timeframe) setNonce((x) => x + 1);
      else onSwitchTf(r.tf);
    },
    [timeframe, resetManualY]
  );

  const reloadChart = useCallback(() => {
    const src = srcOf(timeframe);
    rawCache.current.delete(`${instrumentKey}|${src}`);
    viewInitRef.current = false;
    resetManualY();
    setNonce((x) => x + 1);
  }, [instrumentKey, timeframe, resetManualY, viewInitRef]);

  return {
    series,
    seriesRef,
    candles: series.list,
    loading,
    loadingOlder,
    error,
    quote,
    requestRange,
    reloadChart,
  };
}