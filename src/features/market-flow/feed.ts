import { useEffect, useMemo, useRef, useState } from 'react';
import { TRACKED_INDICES, TRACKED_STOCKS } from '../../data/instruments';
import { getLatestTradingSessionDate, isMarketSessionTime } from '../../lib/marketSession';
import { loadUnderlyings, type Underlying } from '../../lib/underlyings';
import { useMarketStore } from '../../store/useMarketStore';
import { combineMonths, type FuturesMonth, type FuturesSeries } from '../options-scanner/futuresModel';
import { parseMarketFile, type ContractMarket } from '../options-scanner/contractScanModel';

const API = (
  import.meta.env.VITE_API_BASE ||
  import.meta.env.VITE_BACKEND_URL ||
  (typeof window !== 'undefined' && window.location.hostname === 'localhost' ? 'http://localhost:8787' : '')
).replace(/\/+$/, '');

export interface FeedStatus {
  provider: { id: string; label: string; alwaysLive: boolean };
  ready: boolean;
  session?: string;
  lastError: { message: string } | null;
}

let statusPromise: Promise<FeedStatus | null> | null = null;
export function feedStatus(): Promise<FeedStatus | null> {
  if (!API) return Promise.resolve(null);
  statusPromise ??= fetch(API + '/api/status', { cache: 'no-store', signal: AbortSignal.timeout(45_000) })
    .then(r => (r.ok ? r.json() : null))
    .catch(() => null);
  return statusPromise;
}

export function useFeedStatus(): FeedStatus | null {
  const [status, setStatus] = useState<FeedStatus | null>(null);
  useEffect(() => {
    let live = true;
    void feedStatus().then(s => { if (live) setStatus(s); });
    return () => { live = false; };
  }, []);
  return status;
}

const moving = (status: FeedStatus | null) => Boolean(status?.provider?.alwaysLive) || isMarketSessionTime(Date.now());
const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';

export async function fetchMarket(signal?: AbortSignal): Promise<ContractMarket | null> {
  if (!API) throw new Error('Backend URL not configured');
  const res = await fetch(API + '/api/market', { cache: 'no-store', signal });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(res.status === 503 ? (body?.error ?? 'Market loading...') : 'Market ' + res.status);
  }
  return parseMarketFile(await res.json());
}

export async function fetchFutures(symbol: string, session: string): Promise<FuturesSeries | null> {
  if (!API) return null;
  const res = await fetch(API + '/api/futures/' + encodeURIComponent(symbol) + '?session=' + session, {
    cache: 'no-store',
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) throw new Error('Futures ' + symbol + ': ' + res.status);
  const body = (await res.json()) as { months: FuturesMonth[] };
  return combineMonths(symbol, body.months ?? []);
}
export function useMarketFeed() {
  const status = useFeedStatus();
  const quotes = useMarketStore(state => state.quotes);
  const [universe, setUniverse] = useState<Underlying[]>([]);
  const [remoteMarket, setRemoteMarket] = useState<ContractMarket | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => {
    void loadUnderlyings().then(setUniverse);
  }, []);

  useEffect(() => {
    if (!API) return undefined;
    const controller = new AbortController();
    fetchMarket(controller.signal)
      .then(next => {
        if (!next) return;
        setError(null);
        setRemoteMarket(current => (current && next.at <= current.at ? current : next));
      })
      .catch(err => {
        if (!controller.signal.aborted) setError(String(err?.message ?? err));
      });
    return () => controller.abort();
  }, [tick]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!visible()) return;
      if (!remoteMarket || moving(statusRef.current)) setTick(value => value + 1);
    }, remoteMarket ? 60_000 : 12_000);
    return () => window.clearInterval(timer);
  }, [remoteMarket]);

  const fallbackMarket = useMemo<ContractMarket | null>(() => {
    const allQuotes = Object.values(quotes || {});
    if (allQuotes.length === 0) return null;

    const indexSet = new Set(TRACKED_INDICES.map(i => i.symbol.toUpperCase()));
    const lotMap = new Map(universe.map(u => [u.symbol.toUpperCase(), u.lot]));
    const date = status?.session ?? getLatestTradingSessionDate(new Date());
    const now = Date.now();
    const seriesList: any[] = [];

    for (const q of allQuotes) {
      if (!q || !q.symbol || !(q.ltp > 0)) continue;
      const sym = q.symbol.toUpperCase().trim();
      const prevClose = q.prevClose > 0 ? q.prevClose : q.changePct !== 0 ? q.ltp / (1 + q.changePct / 100) : q.ltp;
      seriesList.push({
        symbol: sym,
        kind: indexSet.has(sym) ? 'index' : 'stock',
        expiry: '2099-12-31',
        lot: lotMap.get(sym) || 1,
        lotSource: 'catalogue',
        readAt: now,
        spot: q.ltp,
        spotPrevClose: prevClose,
        atm: null,
        quotes: [],
        ladder: [],
        idle: [],
      });
    }

    if (seriesList.length === 0) return null;
    return {
      schema: 1,
      at: now,
      date,
      series: seriesList,
      minutes: [],
      ladders: {},
    } as unknown as ContractMarket;
  }, [universe, quotes, status?.session]);

  const market = remoteMarket ?? fallbackMarket;
  return { market, loading: !market, error: remoteMarket ? null : error, status, rescan: () => setTick(value => value + 1) };
}

const WORKERS = 6;

export function useFuturesFeed(symbols: readonly string[], enabled: boolean, status: FeedStatus | null) {
  const [series, setSeries] = useState<ReadonlyMap<string, FuturesSeries | null>>(new Map());
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [done, setDone] = useState(0);
  const [tick, setTick] = useState(0);
  const session = status?.session ?? getLatestTradingSessionDate(new Date());
  const key = symbols.join(',');
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => {
    if (!enabled) return undefined;
    const every = statusRef.current?.provider?.alwaysLive ? 60_000 : 120_000;
    const timer = window.setInterval(() => { if (visible() && moving(statusRef.current)) setTick(value => value + 1); }, every);
    return () => window.clearInterval(timer);
  }, [enabled, status]);

  useEffect(() => {
    if (!enabled || !symbols.length) return undefined;
    let cancelled = false;
    let cursor = 0;
    if (tick === 0) setDone(0);
    const read = async (symbol: string) => {
      let result: FuturesSeries | null = null;
      let ok = true;
      try { result = await fetchFutures(symbol, session); } catch { ok = false; }
      if (cancelled) return;
      if (ok || tick === 0) setSeries(current => new Map(current).set(symbol, result));
      setFailed(current => {
        if (ok ? !current.has(symbol) : current.has(symbol)) return current;
        const next = new Set(current);
        if (ok) next.delete(symbol); else next.add(symbol);
        return next;
      });
      if (tick === 0) setDone(value => value + 1);
    };
    const worker = async () => { while (cursor < symbols.length && !cancelled) await read(symbols[cursor++]); };
    void Promise.all(Array.from({ length: Math.min(WORKERS, symbols.length) }, worker));
    return () => { cancelled = true; };
  }, [key, enabled, session, tick]);

  return { series, failed, read: tick === 0 ? Math.min(done, symbols.length) : symbols.length, total: symbols.length, session };
}

export type { Underlying };
