// src/DATA_HUB/CANDLES_API.ts

import {
  API_ENDPOINTS,
  API_TIMEOUTS,
  buildApiUrl,
  isAbortError,
} from './API_CONFIG';
import { sharedFetchJson } from './REQUEST_CACHE';

/**
 * ============================================================================
 * CANDLES REST API FETCHER
 * Single Responsibility: /api/candles/history & /api/candles/intraday fetchers.
 * Pure network boundary, bounded 4-worker chunk concurrency pool, early-abort
 * on failure, and timestamp deduplication.
 * Zero state storage, zero UI, zero fake candles.
 * ============================================================================
 */

export type CandleInterval =
  | '1minute'
  | '30minute'
  | 'day'
  | 'week'
  | 'month';

/**
 * Raw Candle Tuple Format (Upstox v2/v3 via Backend Proxy):
 * [0] timestamp: string (ISO) or number (epoch ms/s)
 * [1] open: number
 * [2] high: number
 * [3] low: number
 * [4] close: number
 * [5] volume: number
 * [6] open_interest?: number
 */
export type RawCandleTuple = [
  string | number, // 0: ts
  number,          // 1: open
  number,          // 2: high
  number,          // 3: low
  number,          // 4: close
  number,          // 5: volume
  number?          // 6: oi (optional)
];

export interface CandleFetchResult {
  ok: boolean;
  status: number;
  candles: RawCandleTuple[];
  error?: string;
}

interface BackendCandleResponse {
  success?: boolean;
  candles?: unknown[];
  error?: string;
}

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const HISTORY_CACHE_TTL_MS = 60_000;
const INTRADAY_CACHE_TTL_MS = 5_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CHUNK_CONCURRENCY = 4;

/**
 * Safe chunk sizes (in days) aligned with official Upstox v2/v3 historical limits
 * to prevent 504 Gateway Timeouts on multi-month / multi-year requests.
 */
const MAX_DAYS_PER_CHUNK: Readonly<Record<string, number>> = {
  '1minute': 30,
  '30minute': 90,
  day: 365,
  week: 3650,
  month: 3650,
};

function getErrorMessage(status: number, serverMsg?: string): string {
  if (serverMsg && serverMsg.trim().length > 0) return serverMsg;
  switch (status) {
    case 401:
    case 403:
      return 'Upstox session expired or invalid credentials';
    case 429:
      return 'Upstox rate limit hit — waiting for cooldown';
    case 503:
      return 'Market data service is warming up';
    case 504:
      return 'Market data gateway timeout';
    default:
      return `Candle request failed (HTTP ${status})`;
  }
}

function getTimestampMs(ts: string | number): number {
  if (typeof ts === 'number') {
    return ts > 1e12 ? ts : ts * 1000;
  }
  return Date.parse(ts);
}

function toYmdString(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

async function fetchCandleEndpoint(
  path: string,
  params: Record<string, string>,
  cacheTtlMs: number,
  signal?: AbortSignal
): Promise<CandleFetchResult> {
  const url = buildApiUrl(path, params);

  try {
    const res = await sharedFetchJson<BackendCandleResponse>(
      url,
      { cache: 'no-store', signal },
      {
        ttlMs: cacheTtlMs,
        timeoutMs: API_TIMEOUTS.CANDLES,
        ignoreParams: ['_', 't'],
      }
    );

    if (!res.ok || !res.data?.success) {
      return {
        ok: false,
        status: res.status,
        candles: [],
        error: getErrorMessage(res.status, res.data?.error || res.error),
      };
    }

    const rawCandles = Array.isArray(res.data.candles) ? res.data.candles : [];
    return {
      ok: true,
      status: res.status,
      candles: rawCandles as RawCandleTuple[],
    };
  } catch (err: unknown) {
    if (isAbortError(err)) {
      throw err;
    }
    return {
      ok: false,
      status: 0,
      candles: [],
      error: err instanceof Error ? err.message : 'Backend unreachable',
    };
  }
}

/**
 * Fetches Historical Candles across dates (e.g. past 15-1830 days).
 * - Slices large date ranges into safe chunks and runs a bounded 4-worker pool
 *   to respect backend/exchange rate limits while still loading fast.
 * - Cancels remaining chunks immediately if caller aborts or any chunk fails.
 * - Automatically normalizes date order if caller passes fromDate > toDate.
 */
export async function fetchHistoryCandles(
  instrumentKey: string,
  interval: CandleInterval | string,
  toDate: string,
  fromDate: string,
  signal?: AbortSignal
): Promise<CandleFetchResult> {
  const cleanKey = instrumentKey.trim();
  const cleanInterval = interval.trim();
  const cleanTo = toDate.trim();
  const cleanFrom = fromDate.trim();

  if (!cleanKey || !cleanInterval) {
    return {
      ok: false,
      status: 400,
      candles: [],
      error: 'Missing instrumentKey or interval',
    };
  }
  if (!YMD_RE.test(cleanTo) || !YMD_RE.test(cleanFrom)) {
    return {
      ok: false,
      status: 400,
      candles: [],
      error: 'Invalid YYYY-MM-DD date range',
    };
  }

  const [effectiveFrom, effectiveTo] =
    cleanFrom <= cleanTo ? [cleanFrom, cleanTo] : [cleanTo, cleanFrom];

  const fromMs = Date.parse(`${effectiveFrom}T00:00:00Z`);
  const toMs = Date.parse(`${effectiveTo}T00:00:00Z`);

  if (Number.isNaN(fromMs) || Number.isNaN(toMs)) {
    return { ok: false, status: 400, candles: [], error: 'Date parse failed' };
  }

  const diffDays = (toMs - fromMs) / DAY_MS;
  const maxChunkDays = MAX_DAYS_PER_CHUNK[cleanInterval] || 30;

  if (diffDays <= maxChunkDays) {
    return fetchCandleEndpoint(
      API_ENDPOINTS.CANDLES_HISTORY,
      {
        instrumentKey: cleanKey,
        interval: cleanInterval,
        toDate: effectiveTo,
        fromDate: effectiveFrom,
      },
      HISTORY_CACHE_TTL_MS,
      signal
    );
  }

  const chunks: Array<{ fromStr: string; toStr: string }> = [];
  let cursorMs = fromMs;

  while (cursorMs < toMs) {
    let chunkEndMs = cursorMs + maxChunkDays * DAY_MS;
    if (chunkEndMs > toMs) chunkEndMs = toMs;

    chunks.push({
      fromStr: toYmdString(cursorMs),
      toStr: toYmdString(chunkEndMs),
    });
    cursorMs = chunkEndMs;
  }

  // Bounded 4-worker concurrency pool with linked abort controller
  const poolController = new AbortController();
  const onCallerAbort = () => {
    if (!poolController.signal.aborted) {
      poolController.abort(
        signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError')
      );
    }
  };

  if (signal) {
    if (signal.aborted) {
      throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
    }
    signal.addEventListener('abort', onCallerAbort, { once: true });
  }

  const results: Array<CandleFetchResult | undefined> = new Array(chunks.length);
  let nextIndex = 0;
  let firstFailure: CandleFetchResult | null = null;

  const workerCount = Math.min(MAX_CHUNK_CONCURRENCY, chunks.length);

  try {
    const runWorker = async (): Promise<void> => {
      while (nextIndex < chunks.length && !poolController.signal.aborted && !firstFailure) {
        const idx = nextIndex;
        nextIndex += 1;
        const chunk = chunks[idx];

        const res = await fetchCandleEndpoint(
          API_ENDPOINTS.CANDLES_HISTORY,
          {
            instrumentKey: cleanKey,
            interval: cleanInterval,
            toDate: chunk.toStr,
            fromDate: chunk.fromStr,
          },
          HISTORY_CACHE_TTL_MS,
          poolController.signal
        );

        results[idx] = res;
        if (!res.ok && !firstFailure) {
          firstFailure = res;
          poolController.abort(new DOMException('Chunk request failed.', 'AbortError'));
        }
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  } catch (err: unknown) {
    // Re-throw genuine caller aborts; suppress internal sibling aborts caused by firstFailure
    if (signal?.aborted) {
      throw err;
    }
    if (firstFailure) {
      return firstFailure;
    }
    if (isAbortError(err)) {
      throw err;
    }
    return {
      ok: false,
      status: 0,
      candles: [],
      error: err instanceof Error ? err.message : 'Backend unreachable',
    };
  } finally {
    if (signal) {
      signal.removeEventListener('abort', onCallerAbort);
    }
  }

  if (firstFailure) {
    return firstFailure;
  }

  // Merge and deduplicate across chunk boundaries by exact epoch timestamp
  const mergedMap = new Map<number, RawCandleTuple>();
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (!r || !r.ok) continue;
    const rCandles = r.candles;
    for (let j = 0; j < rCandles.length; j++) {
      const c = rCandles[j];
      const tMs = getTimestampMs(c[0]);
      if (Number.isFinite(tMs)) {
        mergedMap.set(tMs, c);
      }
    }
  }

  const finalCandles = Array.from(mergedMap.values()).sort(
    (a, b) => getTimestampMs(a[0]) - getTimestampMs(b[0])
  );

  return {
    ok: true,
    status: 200,
    candles: finalCandles,
  };
}

/**
 * Fetches Intraday Today's Candles (from market open to current bar).
 * Cached with 5s shared micro-TTL to deduplicate concurrent tab/strategy calls.
 */
export async function fetchIntradayCandles(
  instrumentKey: string,
  interval: CandleInterval | string,
  signal?: AbortSignal
): Promise<CandleFetchResult> {
  const cleanKey = instrumentKey.trim();
  const cleanInterval = interval.trim();

  if (!cleanKey || !cleanInterval) {
    return {
      ok: false,
      status: 400,
      candles: [],
      error: 'Missing instrumentKey or interval',
    };
  }

  return fetchCandleEndpoint(
    API_ENDPOINTS.CANDLES_INTRADAY,
    {
      instrumentKey: cleanKey,
      interval: cleanInterval,
    },
    INTRADAY_CACHE_TTL_MS,
    signal
  );
}