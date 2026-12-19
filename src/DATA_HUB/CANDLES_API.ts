// src/DATA_HUB/CANDLES_API.ts
import { API_ENDPOINTS, API_TIMEOUTS, buildApiUrl, isAbortError, isRetryableHttpStatus } from './API_CONFIG';
import { sharedFetchJson } from './REQUEST_CACHE';

export type CandleInterval = '1minute' | '30minute' | 'day' | 'week' | 'month';
export type RawCandleTuple = [string | number, number, number, number, number, number, number?];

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

const DAY_MS = 86_400_000;
const HISTORY_TTL = 60_000;
const INTRADAY_TTL = 5_000;
const MAX_WORKERS = 4;
const MAX_CHUNKS = 512;

const CHUNK_DAYS: Record<CandleInterval, number> = {
  '1minute': 30,
  '30minute': 90,
  day: 365,
  week: 3650,
  month: 3650,
};

const INTRADAY = new Set<string>(['1minute', '30minute']);

function bad(error: string): CandleFetchResult {
  return {
    ok: false,
    status: 400,
    retryable: false,
    candles: [],
    error,
  };
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  const d = new Date(`${value}T00:00:00Z`);

  return (
    Number.isFinite(d.getTime()) &&
    d.toISOString().slice(0, 10) === value
  );
}

function timestamp(value: unknown): number {
  if (
    typeof value === 'number' ||
    (
      typeof value === 'string' &&
      value.trim() !== '' &&
      Number.isFinite(Number(value))
    )
  ) {
    const n = Number(value);

    return Number.isFinite(n) && n > 0
      ? Math.round(n > 1e12 ? n : n * 1000)
      : NaN;
  }

  if (
    typeof value !== 'string' ||
    !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)
  ) {
    return NaN;
  }

  const n = Date.parse(value);

  return Number.isFinite(n) && n > 0 ? n : NaN;
}

function numeric(value: unknown): number {
  if (
    typeof value !== 'number' &&
    (
      typeof value !== 'string' ||
      value.trim() === ''
    )
  ) {
    return NaN;
  }

  return Number(value);
}

function sanitize(
  rows: readonly unknown[]
): { candles: RawCandleTuple[]; rejected: number } {
  const unique = new Map<number, RawCandleTuple>();
  let rejected = 0;

  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 6) {
      rejected++;
      continue;
    }

    const t = timestamp(row[0]);
    const o = numeric(row[1]);
    const h = numeric(row[2]);
    const l = numeric(row[3]);
    const c = numeric(row[4]);
    const v = numeric(row[5]);

    if (
      !Number.isFinite(t) ||
      ![o, h, l, c, v].every(Number.isFinite) ||
      l <= 0 ||
      o <= 0 ||
      c <= 0 ||
      h < Math.max(o, c) ||
      l > Math.min(o, c) ||
      h < l ||
      v < 0
    ) {
      rejected++;
      continue;
    }

    const oi =
      row.length > 6 &&
      row[6] !== null &&
      row[6] !== undefined
        ? numeric(row[6])
        : undefined;

    if (
      oi !== undefined &&
      (!Number.isFinite(oi) || oi < 0)
    ) {
      rejected++;
      continue;
    }

    unique.set(
      t,
      oi === undefined
        ? [row[0], o, h, l, c, v]
        : [row[0], o, h, l, c, v, oi]
    );
  }

  return {
    candles: [...unique.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, row]) => row),
    rejected,
  };
}

function message(status: number, text?: string): string {
  if (text?.trim()) return text;

  if (status === 401 || status === 403) {
    return 'Market data credentials invalid or expired';
  }

  if (status === 429) {
    return 'Market data rate limit reached';
  }

  return `Candle request failed (HTTP ${status})`;
}

async function fetchEndpoint(
  path: string,
  params: Record<string, string>,
  ttl: number,
  tags: readonly string[],
  signal?: AbortSignal
): Promise<CandleFetchResult> {
  try {
    const res = await sharedFetchJson<BackendCandleResponse>(
      buildApiUrl(path, params),
      { cache: 'no-store', signal },
      {
        ttlMs: ttl,
        swrMs: 0,
        timeoutMs: API_TIMEOUTS.CANDLES,
        ignoreParams: ['_', 't'],
        clonePayload: false,
        tags,
      }
    );

    if (signal?.aborted) {
      throw signal.reason ?? new DOMException('Aborted', 'AbortError');
    }

    if (!res.ok || res.data?.success !== true) {
      return {
        ok: false,
        status: res.status,
        retryable: isRetryableHttpStatus(res.status),
        rateLimited: res.status === 429,
        candles: [],
        error: message(
          res.status,
          res.data?.error || res.error
        ),
      };
    }

    if (!Array.isArray(res.data.candles)) {
      return {
        ok: false,
        status: res.status,
        retryable: false,
        candles: [],
        error: 'Invalid candle response: candles must be an array',
      };
    }

    const result = sanitize(res.data.candles);

    if (result.rejected) {
      return {
        ok: false,
        status: res.status,
        retryable: false,
        partial: result.candles.length > 0,
        candles: result.candles,
        error: `Rejected ${result.rejected} invalid candle row(s)`,
      };
    }

    return {
      ok: true,
      status: res.status,
      retryable: false,
      rateLimited: false,
      candles: result.candles,
    };
  } catch (err: unknown) {
    if (signal?.aborted) throw signal.reason ?? err;
    if (isAbortError(err)) throw err;

    return {
      ok: false,
      status: 0,
      retryable: true,
      rateLimited: false,
      candles: [],
      error:
        err instanceof Error
          ? err.message
          : 'Backend unreachable',
    };
  }
}

function abortError(signal?: AbortSignal): unknown {
  return (
    signal?.reason ??
    new DOMException('The operation was aborted.', 'AbortError')
  );
}

export async function fetchHistoryCandles(
  instrumentKey: string,
  interval: CandleInterval | string,
  toDate: string,
  fromDate: string,
  signal?: AbortSignal
): Promise<CandleFetchResult> {
  if (signal?.aborted) throw abortError(signal);

  const key = instrumentKey.trim();
  const int = interval.trim();
  const to = toDate.trim();
  const from = fromDate.trim();

  if (!key || !int) {
    return bad('Missing instrumentKey or interval');
  }

  if (!Object.prototype.hasOwnProperty.call(CHUNK_DAYS, int)) {
    return bad(`Unsupported historical interval "${int}"`);
  }

  if (!validDate(to) || !validDate(from)) {
    return bad('Invalid YYYY-MM-DD date range');
  }

  if (from > to) {
    return bad('fromDate must not be after toDate');
  }

  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);

  const chunkDays = CHUNK_DAYS[int as CandleInterval];

  const count =
    Math.floor((end - start) / DAY_MS / chunkDays) + 1;

  if (count > MAX_CHUNKS) {
    return bad('Date range exceeds maximum number of chunks');
  }

  const chunks: {
    fromDate: string;
    toDate: string;
  }[] = [];

  for (
    let cursor = start;
    cursor <= end;
    cursor += chunkDays * DAY_MS
  ) {
    const last = Math.min(
      end,
      cursor + (chunkDays - 1) * DAY_MS
    );

    chunks.push({
      fromDate: new Date(cursor).toISOString().slice(0, 10),
      toDate: new Date(last).toISOString().slice(0, 10),
    });
  }

  if (chunks.length === 1) {
    return fetchEndpoint(
      API_ENDPOINTS.CANDLES_HISTORY,
      {
        instrumentKey: key,
        interval: int,
        ...chunks[0],
      },
      HISTORY_TTL,
      ['candles', 'history'],
      signal
    );
  }

  const controller = new AbortController();

  const onAbort = () => {
    controller.abort(abortError(signal));
  };

  signal?.addEventListener('abort', onAbort, { once: true });

  if (signal?.aborted) {
    controller.abort(abortError(signal));
  }

  const results: (CandleFetchResult | undefined)[] =
    new Array(chunks.length);

  let next = 0;
  let firstFailure: CandleFetchResult | undefined;

  async function worker(): Promise<void> {
    while (!controller.signal.aborted && next < chunks.length) {
      const index = next++;

      try {
        const res = await fetchEndpoint(
          API_ENDPOINTS.CANDLES_HISTORY,
          {
            instrumentKey: key,
            interval: int,
            ...chunks[index],
          },
          HISTORY_TTL,
          ['candles', 'history'],
          controller.signal
        );

        results[index] = res;

        if (!res.ok && !firstFailure) {
          firstFailure = res;
          controller.abort();
        }
      } catch (err) {
        if (signal?.aborted || firstFailure) return;

        firstFailure = {
          ok: false,
          status: 0,
          retryable: true,
          candles: [],
          error:
            err instanceof Error
              ? err.message
              : 'Candle request failed',
        };

        controller.abort();
      }
    }
  }

  try {
    await Promise.all(
      Array.from(
        { length: Math.min(MAX_WORKERS, chunks.length) },
        () => worker()
      )
    );

    if (signal?.aborted) throw abortError(signal);

    const rows: RawCandleTuple[] = [];

    for (const result of results) {
      if (result) rows.push(...result.candles);
    }

    const candles = sanitize(rows).candles;

    if (firstFailure) {
      return {
        ...firstFailure,
        partial: candles.length > 0,
        candles,
      };
    }

    return {
      ok: true,
      status: 200,
      retryable: false,
      rateLimited: false,
      partial: false,
      candles,
    };
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function fetchIntradayCandles(
  instrumentKey: string,
  interval: CandleInterval | string,
  signal?: AbortSignal
): Promise<CandleFetchResult> {
  if (signal?.aborted) throw abortError(signal);

  const key = instrumentKey.trim();
  const int = interval.trim();

  if (!key || !int) {
    return bad('Missing instrumentKey or interval');
  }

  if (!INTRADAY.has(int)) {
    return bad(`Unsupported intraday interval "${int}"`);
  }

  return fetchEndpoint(
    API_ENDPOINTS.CANDLES_INTRADAY,
    {
      instrumentKey: key,
      interval: int,
    },
    INTRADAY_TTL,
    ['candles', 'intraday'],
    signal
  );
}