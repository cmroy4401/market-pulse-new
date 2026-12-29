// Wired to SHARED_LIB and marketTabBridge (Step 10 Market Tab bridge).
import { useEffect, useRef, useState } from 'react';
import type { Underlying } from '@/SHARED_LIB';
import {
  getLatestTradingSessionDate,
  isMarketSessionTime,
} from './marketTabBridge';
import type { FuturesSeries } from '../options-scanner/futuresModel';
import { parseMarketFile, type ContractMarket } from '../options-scanner/contractScanModel';
import { fetchSpotSeries } from './spotCandles';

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
  if (!statusPromise) {
    statusPromise = fetch(`${API}/api/status`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((res) => {
        if (!res) statusPromise = null;
        return res;
      });
  }
  return statusPromise;
}

export function useFeedStatus(): FeedStatus | null {
  const [status, setStatus] = useState<FeedStatus | null>(null);
  useEffect(() => {
    let live = true;
    void feedStatus().then((s) => {
      if (live) setStatus(s);
    });
    return () => {
      live = false;
    };
  }, []);
  return status;
}

const moving = (status: FeedStatus | null) =>
  Boolean(status?.provider.alwaysLive) || isMarketSessionTime(Date.now());
const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';

export async function fetchMarket(signal?: AbortSignal): Promise<ContractMarket | null> {
  const res = await fetch(`${API}/api/market`, { cache: 'no-store', signal });
  if (!res.ok) {
    throw new Error(
      res.status === 503
        ? ((await res.json().catch(() => null))?.error ?? 'The market is still loading.')
        : `Market ${res.status}`,
    );
  }
  return parseMarketFile(await res.json());
}

export async function fetchMarketMinute(date: string, minute: string): Promise<ContractMarket | null> {
  const res = await fetch(`${API}/api/market/${date}/${minute}`);
  return res.ok ? parseMarketFile(await res.json()) : null;
}

export function useMarketFeed() {
  const status = useFeedStatus();
  const [market, setMarket] = useState<ContractMarket | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => {
    const controller = new AbortController();
    fetchMarket(controller.signal)
      .then((next) => {
        if (!next) {
          setError('Invalid market data received.');
          return;
        }
        setError(null);
        setMarket((current) => {
          if (current && (next.date < current.date || (next.date === current.date && next.at <= current.at))) {
            return current;
          }
          return next;
        });
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(String(err?.message ?? err));
      });
    return () => controller.abort();
  }, [tick]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!visible()) return;
      if (!market || moving(statusRef.current)) setTick((value) => value + 1);
    }, market ? 60_000 : 5_000);
    return () => window.clearInterval(timer);
  }, [market]);

  return {
    market,
    loading: !market,
    error,
    status,
    rescan: () => setTick((value) => value + 1),
  };
}

const WORKERS = 2;
const WORKER_DELAY_MS = 90;
const BATCH_FLUSH_MS = 900;
const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

export function useSpotCandlesFeed(
  items: ReadonlyArray<{ symbol: string; prevClose: number | null }>,
  sessionDate: string | null,
  enabled: boolean,
  status: FeedStatus | null,
) {
  const [series, setSeries] = useState<ReadonlyMap<string, FuturesSeries | null>>(new Map());
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [done, setDone] = useState(0);
  const [tick, setTick] = useState(0);
  const session = sessionDate ?? status?.session ?? getLatestTradingSessionDate(new Date());
  const key = items.map((i) => i.symbol).join(',');
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => {
    if (!enabled) return undefined;
    const timer = window.setInterval(() => {
      if (visible() && moving(statusRef.current)) setTick((v) => v + 1);
    }, 120_000);
    return () => window.clearInterval(timer);
  }, [enabled, status]);

  useEffect(() => {
    if (!enabled || !itemsRef.current.length) return undefined;
    const list = itemsRef.current;
    const controller = new AbortController();
    let cancelled = false;
    let cursor = 0;

    if (tick === 0) setDone(0);

    const pendingSeries = new Map<string, FuturesSeries | null>();
    const pendingFail = new Map<string, boolean>();
    let pendingDone = 0;

    const flush = () => {
      if (cancelled) return;
      if (pendingSeries.size) {
        const batch = new Map(pendingSeries);
        pendingSeries.clear();
        setSeries((prev) => {
          const next = new Map(prev);
          batch.forEach((v, k) => next.set(k, v));
          return next;
        });
      }
      if (pendingFail.size) {
        const fBatch = new Map(pendingFail);
        pendingFail.clear();
        setFailed((prev) => {
          const next = new Set(prev);
          fBatch.forEach((isFail, sym) => (isFail ? next.add(sym) : next.delete(sym)));
          return next;
        });
      }
      if (pendingDone > 0) {
        const inc = pendingDone;
        pendingDone = 0;
        if (tick === 0) setDone((v) => v + inc);
      }
    };

    const flushTimer = window.setInterval(flush, BATCH_FLUSH_MS);

    const worker = async () => {
      while (cursor < list.length && !cancelled) {
        const target = list[cursor++];
        let result: FuturesSeries | null = null;
        let ok = true;
        try {
          result = await fetchSpotSeries(target.symbol, session, target.prevClose, controller.signal);
        } catch (err: unknown) {
          if (err && typeof err === 'object' && 'name' in err && (err as { name: string }).name === 'AbortError') return;
          ok = false;
        }
        if (cancelled) return;
        if (ok || tick === 0) pendingSeries.set(target.symbol, result);
        pendingFail.set(target.symbol, !ok);
        pendingDone++;
        await sleep(WORKER_DELAY_MS);
      }
    };

    void Promise.all(Array.from({ length: Math.min(WORKERS, list.length) }, worker)).then(() => {
      if (!cancelled) flush();
    });

    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(flushTimer);
    };
  }, [key, enabled, session, tick]);

  return {
    series,
    failed,
    read: tick === 0 ? Math.min(done, items.length) : items.length,
    total: items.length,
    session,
  };
}

export type { Underlying };