// src/DATA_HUB/CANDLES_API.ts

import {
  API_ENDPOINTS,
  API_TIMEOUTS,
  buildApiUrl,
  isAbortError,
  isRetryableHttpStatus,
} from './API_CONFIG';
import { sharedFetchJson } from './REQUEST_CACHE';

/**
 * ============================================================================
 * CANDLES REST API FETCHER
 * Single Responsibility: /api/candles/history & /api/candles/intraday fetchers.
 * Pure network boundary, strict interval validation, non-overlapping chunk
 * pagination, bounded 4-worker concurrency pool, early-abort on failure,
 * tuple sanitization, and guaranteed ascending chronological sort order.
 * Benchmarked Patterns:
 *   1. CCXT: Non-overlapping date pagination, 4-worker pool & ascending dedupe.
 *   2. TanStack Query v5: Tagged zero-copy micro-cache (`swrMs: 0`).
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
  readonly ok: boolean;
  readonly status: number;
  readonly retryable?: boolean;
  readonly rateLimited?: boolean;
  readonly partial?: boolean;
  readonly candles: RawCandleTuple[];
  readonly error?: string;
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

const VALID_HIST_INTERVALS = new Set<string>([
  '1minute',
  '30minute',
  'day',
  'week',
  'month',
]);

const VALID_INTRA_INTERVALS = new Set<string>(['1minute', '30minute']);

/**
 * Safe chunk sizes (in days) aligned with Upstox v2/v3 historical candle limits
 * to prevent 504 Gateway Timeouts on multi-month / multi-year requests.
 */
const MAX_DAYS_PER_CHUNK: Readonly<Record<string, number>> = Object.freeze({
  '1minute': 30,
  '30minute': 90,
  day: 365,
  week: 3650,
  month: 3650,
});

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

function getTimestampMs(ts: unknown): number {
  if (typeof ts === 'number') {
    if (!Number.isFinite(ts) || !(ts > 0)) return Number.NaN;
    return ts > 1e12 ? Math.round(ts) : Math.round(ts * 1000);
  }
  if (typeof ts === 'string' && ts.trim().length > 0) {
    const asNum = Number(ts);
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum > 1e12 ? Math.round(asNum) : Math.round(asNum * 1000);
    }
    const parsed = Date.parse(ts);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  }
  return Number.NaN;
}

function toYmdString(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(
    2,
    '0'
  )}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/**
 * Sanitizes, deduplicates by epoch timestamp, and sorts raw candle tuples
 * into strict ascending chronological order (oldest -> newest).
 */
function sanitizeAndSortCandles(rawRows: readonly unknown[]): RawCandleTuple[] {
  if (!Array.isArray(rawRows) || rawRows.length === 0) return [];

  const deduped = new Map<number, RawCandleTuple>();

  for (let i = 0; i < rawRows.length; i++) {
    const row = rawRows[i];
    if (!Array.isArray(row) || row.length < 5) continue;

    const tsMs = getTimestampMs(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const rawVol = Number(row[5] ?? 0);
    const rawOi = row.length > 6 ? Number(row[6]) : undefined;

    if (
      !Number.isFinite(tsMs) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      !(open > 0) ||
      !(close > 0) ||
      !(low > 0) ||
      high < low
    ) {
      continue;
    }

    const volume = Number.isFinite(rawVol) && rawVol >= 0 ? rawVol : 0;
    const tuple: RawCandleTuple =
      rawOi !== undefined && Number.isFinite(rawOi) && rawOi >= 0
        ? [row[0] as string | number, open, high, low, close, volume, rawOi]
        : [row[0] as string | number, open, high, low, close, volume];

    deduped.set(tsMs, tuple);
  }

  if (deduped.size === 0) return [];

  const sortedEntries = Array.from(deduped.entries()).sort(
    (a, b) => a[0] - b[0]
  );
  const out: RawCandleTuple[] = new Array(sortedEntries.length);
  for (let i = 0; i < sortedEntries.length; i++) {
    out[i] = sortedEntries[i][1];
  }
  return out;
}

async function fetchCandleEndpoint(
  path: string,
  params: Record<string, string>,
  cacheTtlMs: number,
  tags: readonly string[],
  signal?: AbortSignal,
  sortAndDedupe = true
): Promise<CandleFetchResult> {
  const url = buildApiUrl(path, params);

  try {
    const res = await sharedFetchJson<BackendCandleResponse>(
      url,
      { cache: 'no-store', signal },
      {
        ttlMs: cacheTtlMs,
        swrMs: 0,
        timeoutMs: API_TIMEOUTS.CANDLES,
        ignoreParams: ['_', 't'],
        clonePayload: false,
        tags,
      }
    );

    if (!res.ok || !res.data?.success) {
      return {
        ok: false,
        status: res.status,
        retryable: isRetryableHttpStatus(res.status),
        rateLimited: res.status === 429,
        candles: [],
        error: getErrorMessage(res.status, res.data?.error || res.error),
      };
    }

    const rawCandles = Array.isArray(res.data.candles) ? res.data.candles : [];
    const candles = sortAndDedupe
      ? sanitizeAndSortCandles(rawCandles)
      : (rawCandles as RawCandleTuple[]);

    return {
      ok: true,
      status: res.status,
      retryable: false,
      rateLimited: false,
      candles,
    };
  } catch (err: unknown) {
    if (isAbortError(err)) {
      throw err;
    }
    return {
      ok: false,
      status: 0,
      retryable: true,
      rateLimited: false,
      candles: [],
      error: err instanceof Error ? err.message : 'Backend unreachable',
    };
  }
}

/**
 * Fetches Historical Candles across dates (e.g. past 15-1830 days).
 * - Validates supported historical intervals upfront (fail-fast without network waste).
 * - Slices large date ranges into non-overlapping chunks (`cursorMs = chunkEndMs + DAY_MS`)
 *   and runs a bounded 4-worker pool.
 * - Cancels remaining chunks immediately if caller aborts or any chunk fails.
 * - Always returns deduplicated, ascending chronological candles (oldest -> newest).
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
      retryable: false,
      candles: [],
      error: 'Missing instrumentKey or interval',
    };
  }

  if (!VALID_HIST_INTERVALS.has(cleanInterval)) {
    return {
      ok: false,
      status: 400,
      retryable: false,
      candles: [],
      error: `Unsupported historical interval "${cleanInterval}"`,
    };
  }

  if (!YMD_RE.test(cleanTo) || !YMD_RE.test(cleanFrom)) {
    return {
      ok: false,
      status: 400,
      retryable: false,
      candles: [],
      error: 'Invalid YYYY-MM-DD date range',
    };
  }

  const [effectiveFrom, effectiveTo] =
    cleanFrom <= cleanTo ? [cleanFrom, cleanTo] : [cleanTo, cleanFrom];

  const fromMs = Date.parse(`${effectiveFrom}T00:00:00Z`);
  const toMs = Date.parse(`${effectiveTo}T00:00:00Z`);

  if (Number.isNaN(fromMs) || Number.isNaN(toMs)) {
    return {
      ok: false,
      status: 400,
      retryable: false,
      candles: [],
      error: 'Date parse failed',
    };
  }

  const diffDays = Math.round((toMs - fromMs) / DAY_MS);
  const maxChunkDays = MAX_DAYS_PER_CHUNK[cleanInterval] || 30;
  const histTags = ['candles', 'history'] as const;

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
      histTags,
      signal,
      true
    );
  }

  // Non-overlapping inclusive day chunks (`chunkEndMs + DAY_MS` advances to next calendar day)
  const chunks: Array<{ fromStr: string; toStr: string }> = [];
  let cursorMs = fromMs;

  while (cursorMs <= toMs) {
    let chunkEndMs = cursorMs + maxChunkDays * DAY_MS;
    if (chunkEndMs > toMs) chunkEndMs = toMs;

    chunks.push({
      fromStr: toYmdString(cursorMs),
      toStr: toYmdString(chunkEndMs),
    });
    cursorMs = chunkEndMs + DAY_MS;
  }

  const poolController = new AbortController();
  const onCallerAbort = (): void => {
    if (!poolController.signal.aborted) {
      poolController.abort(
        signal?.reason ??
          new DOMException('The operation was aborted.', 'AbortError')
      );
    }
  };

  if (signal) {
    if (signal.aborted) {
      throw (
        signal.reason ??
        new DOMException('The operation was aborted.', 'AbortError')
      );
    }
    signal.addEventListener('abort', onCallerAbort, { once: true });
  }

  const results: Array<CandleFetchResult | undefined> = new Array(
    chunks.length
  );
  let nextIndex = 0;
  let firstFailure: CandleFetchResult | null = null;

  const workerCount = Math.min(MAX_CHUNK_CONCURRENCY, chunks.length);

  try {
    const runWorker = async (): Promise<void> => {
      while (
        nextIndex < chunks.length &&
        !poolController.signal.aborted &&
        !firstFailure
      ) {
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
          histTags,
          poolController.signal,
          false
        );

        results[idx] = res;
        if (!res.ok && !firstFailure) {
          firstFailure = res;
          poolController.abort(
            new DOMException('Chunk request failed.', 'AbortError')
          );
        }
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  } catch (err: unknown) {
    if (signal?.aborted) {
      throw err;
    }
    if (firstFailure) {
      const partialRaw: unknown[] = [];
      for (let i = 0; i < results.length; i++) {
        const r = results[i];
        if (r?.ok) {
          for (let j = 0; j < r.candles.length; j++) {
            partialRaw.push(r.candles[j]);
          }
        }
      }
      const partialCandles = sanitizeAndSortCandles(partialRaw);
      const failure: CandleFetchResult = firstFailure;
      return {
        ...failure,
        partial: partialCandles.length > 0,
        candles: partialCandles,
      };
    }
    if (isAbortError(err)) {
      throw err;
    }
    return {
      ok: false,
      status: 0,
      retryable: true,
      rateLimited: false,
      candles: [],
      error: err instanceof Error ? err.message : 'Backend unreachable',
    };
  } finally {
    if (signal) {
      signal.removeEventListener('abort', onCallerAbort);
    }
  }

  const combinedRaw: unknown[] = [];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (!r || !r.ok) continue;
    for (let j = 0; j < r.candles.length; j++) {
      combinedRaw.push(r.candles[j]);
    }
  }
  const sanitized = sanitizeAndSortCandles(combinedRaw);

  if (firstFailure) {
    const failure: CandleFetchResult = firstFailure;
    return {
      ...failure,
      partial: sanitized.length > 0,
      candles: sanitized,
    };
  }

  return {
    ok: true,
    status: 200,
    retryable: false,
    rateLimited: false,
    partial: false,
    candles: sanitized,
  };
}

/**
 * Fetches Intraday Today's Candles (from market open to current bar).
 * Cached with 5s shared micro-TTL (`swrMs: 0`) to deduplicate concurrent tab/strategy calls.
 * Always returns sanitized, ascending chronological candles (oldest -> newest).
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
      retryable: false,
      candles: [],
      error: 'Missing instrumentKey or interval',
    };
  }

  if (!VALID_INTRA_INTERVALS.has(cleanInterval)) {
    return {
      ok: false,
      status: 400,
      retryable: false,
      candles: [],
      error: `Unsupported intraday interval "${cleanInterval}"`,
    };
  }

  return fetchCandleEndpoint(
    API_ENDPOINTS.CANDLES_INTRADAY,
    {
      instrumentKey: cleanKey,
      interval: cleanInterval,
    },
    INTRADAY_CACHE_TTL_MS,
    ['candles', 'intraday'],
    signal,
    true
  );
}