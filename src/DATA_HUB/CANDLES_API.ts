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
 * Pure network boundary. Zero state storage, zero UI, zero fake candles.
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
 * Cached with 60s shared TTL; aborts cleanly when caller signal aborts.
 * Automatically normalizes date order if caller passes fromDate > toDate.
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