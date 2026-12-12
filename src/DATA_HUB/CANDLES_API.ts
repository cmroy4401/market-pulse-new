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
 * Pure network boundary, Chunked Concurrent Fetching (Timeout Guard), and Date Parsing.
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
 * Raw Candle Tuple Format (Upstox V3 via Backend Proxy):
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

/** 
 * Safe chunk sizes (in days) to prevent 504 Gateway Timeouts from the exchange API.
 */
const MAX_DAYS_PER_CHUNK: Record<string, number> = {
  '1minute': 30,
  '30minute': 90,
  'day': 365,
  'week': 3650,
  'month': 3650,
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

/**
 * Parses timestamp to ms for robust sorting & deduping.
 */
function getTimestampMs(ts: string | number): number {
  if (typeof ts === 'number') {
    return ts > 1e12 ? ts : ts * 1000;
  }
  return Date.parse(ts);
}

/**
 * Converts epoch ms to YYYY-MM-DD (UTC aligned for simple date math).
 */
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
 * Fetches Historical Candles across dates (e.g. past 15–360 days).
 * - Slices large date ranges into safe concurrent chunks (Chunked Fetching Pattern).
 * - Cached with 60s shared TTL; aborts cleanly when caller signal aborts.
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

  // Safely parse as UTC at midnight to perform strict math chunking
  const fromMs = Date.parse(`${effectiveFrom}T00:00:00Z`);
  const toMs = Date.parse(`${effectiveTo}T00:00:00Z`);
  
  if (Number.isNaN(fromMs) || Number.isNaN(toMs)) {
    return { ok: false, status: 400, candles: [], error: 'Date parse failed' };
  }

  const diffDays = (toMs - fromMs) / DAY_MS;
  const maxChunkDays = MAX_DAYS_PER_CHUNK[cleanInterval] || 30;

  // Single standard fetch if range is within limits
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

  // --- Chunked Concurrent Fetching (Prevents 504 Timeout on Large Datasets) ---
  const chunks: Array<{ fromStr: string; toStr: string }> = [];
  let cursorMs = fromMs;
  
  while (cursorMs < toMs) {
    let chunkEndMs = cursorMs + maxChunkDays * DAY_MS;
    if (chunkEndMs > toMs) chunkEndMs = toMs;
    
    chunks.push({
      fromStr: toYmdString(cursorMs),
      toStr: toYmdString(chunkEndMs)
    });
    
    // Upstox dates are inclusive, but overlap deduping handles boundary safety.
    cursorMs = chunkEndMs; 
  }

  // Fire requests concurrently
  const promises = chunks.map(chunk => 
    fetchCandleEndpoint(
      API_ENDPOINTS.CANDLES_HISTORY,
      {
        instrumentKey: cleanKey,
        interval: cleanInterval,
        toDate: chunk.toStr,
        fromDate: chunk.fromStr,
      },
      HISTORY_CACHE_TTL_MS,
      signal
    )
  );

  const results = await Promise.all(promises);

  // If ANY chunk aborted or failed heavily, safely bail out
  const firstError = results.find(r => !r.ok);
  if (firstError) {
    return firstError; // Forward the exact HTTP error / Abort
  }

  // Merge and Deduplicate by exact timestamp
  const mergedMap = new Map<number, RawCandleTuple>();
  for (let i = 0; i < results.length; i++) {
    const rCandles = results[i].candles;
    for (let j = 0; j < rCandles.length; j++) {
      const c = rCandles[j];
      const tMs = getTimestampMs(c[0]);
      if (Number.isFinite(tMs)) {
        mergedMap.set(tMs, c);
      }
    }
  }

  // O(N log N) Sort ascending
  const finalCandles = Array.from(mergedMap.values()).sort((a, b) => {
    return getTimestampMs(a[0]) - getTimestampMs(b[0]);
  });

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