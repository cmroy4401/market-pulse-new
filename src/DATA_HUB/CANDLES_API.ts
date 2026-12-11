// src/DATA_HUB/CANDLES_API.ts

import { getApiBaseUrl } from './API_CONFIG';
import { sharedFetch } from './REQUEST_CACHE';

/**
 * ============================================================================
 * CANDLES REST API FETCHER
 * Single Responsibility: /api/candles/history & /api/candles/intraday network fetchers.
 * Pure network boundary. Zero state storage, zero UI, zero buffer manipulation.
 * ============================================================================
 */

export type CandleInterval =
  | '1minute'
  | '30minute'
  | 'day'
  | 'week'
  | 'month';

/**
 * Raw Tuple Format returned by Backend/Upstox:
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

/**
 * Formats user-friendly error messages based on HTTP status codes.
 */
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
 * Generic internal requester using sharedFetch (eliminates duplicate calls across tabs).
 */
async function fetchCandleEndpoint(
  path: string,
  params: Record<string, string>,
  cacheTtlMs: number,
  signal?: AbortSignal
): Promise<CandleFetchResult> {
  const baseUrl = getApiBaseUrl();
  const qs = new URLSearchParams(params).toString();
  const url = `${baseUrl}${path}?${qs}`;

  try {
    const res = await sharedFetch(
      url,
      { cache: 'no-store' },
      { ttlMs: cacheTtlMs, timeoutMs: 25_000, ignoreParams: ['_', 't'] }
    );

    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const json = await res.json().catch(() => null);

    if (!res.ok || !json?.success) {
      const errMsg = getErrorMessage(res.status, json?.error);
      return {
        ok: false,
        status: res.status,
        candles: [],
        error: errMsg,
      };
    }

    const rawCandles = Array.isArray(json.candles) ? json.candles : [];
    return {
      ok: true,
      status: res.status,
      candles: rawCandles as RawCandleTuple[],
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw err;
    }
    const message = err instanceof Error ? err.message : 'Backend unreachable';
    return {
      ok: false,
      status: 0,
      candles: [],
      error: message,
    };
  }
}

/**
 * Fetches Historical Candles across dates (e.g. past 15–90 days).
 * Cached with 60s shared TTL because historical bars do not change.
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

  return fetchCandleEndpoint(
    '/api/candles/history',
    {
      instrumentKey: cleanKey,
      interval: cleanInterval,
      toDate: toDate.trim(),
      fromDate: fromDate.trim(),
    },
    60_000, // 60s shared cache TTL
    signal
  );
}

/**
 * Fetches Intraday Today's Candles (from market open to current minute).
 * Cached with 5s shared TTL to eliminate redundant in-flight burst calls while keeping data live.
 */
export async function fetchIntradayCandles(
  instrumentKey: string,
  interval: CandleInterval | string,
  signal?: AbortSignal
): Promise<CandleFetchResult> {
  const cleanKey = instrumentKey.trim();
  const cleanInterval = interval.trim();

  return fetchCandleEndpoint(
    '/api/candles/intraday',
    {
      instrumentKey: cleanKey,
      interval: cleanInterval,
    },
    5_000, // 5s shared micro-cache TTL
    signal
  );
}