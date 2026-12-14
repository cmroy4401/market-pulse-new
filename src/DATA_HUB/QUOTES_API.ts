// src/DATA_HUB/QUOTES_API.ts

import {
  API_ENDPOINTS,
  API_TIMEOUTS,
  buildApiUrl,
  isAbortError,
  isRetryableHttpStatus,
} from './API_CONFIG';
import { sharedFetchJson } from './REQUEST_CACHE';
import type { Quote, BuildupType, ConnectionStatus } from './MARKET_TYPES';
import {
  INDEX_BY_SYMBOL,
  INDEX_BY_KEY,
  resolveIndexSymbol,
} from './MASTER_INDICES';
import {
  STOCK_BY_SYMBOL,
  STOCK_BY_KEY,
  resolveStockSymbol,
} from './MASTER_STOCKS';
import {
  classifyBuildUp,
  toBuildUpDisplayLabel,
  normalizeBuildUpCode,
} from '../SHARED_LIB/FORMAT';

/**
 * ============================================================================
 * LIVE QUOTES & BACKEND HEALTH REST API
 * Single Responsibility: /api/quotes, /api/quotes/:symbol & /api/status
 * fetchers + Upstox v2/v3 Quote Sanitizer + Canonical Symbol Resolution
 * + SHARED_LIB/FORMAT Buildup Engine integration.
 * Benchmarked Patterns:
 *   1. OpenBB / CCXT: Canonical symbol/ISIN normalization, ISO+Epoch
 *      timestamp parsing (`readTimestampMs`), & zero-copy parsing.
 *   2. Sensibull / Quantsapp: Unit-safe noise-floor buildup anti-chop filtering.
 * 100% Spot & Real OI only. Precomputed `changePts` alongside `changePct`.
 * Zero UI, Zero Fake Data, Zero Synthetic Buildup.
 * ============================================================================
 */

export interface BackendStatusResult {
  readonly ok: boolean;
  readonly httpStatus: number;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly status: ConnectionStatus;
  readonly latencyMs: number;
  readonly hasToken: boolean;
  readonly streamReady: boolean;
  readonly timestamp: number;
  readonly message: string | null;
}

export interface QuotesFetchResult {
  readonly ok: boolean;
  readonly httpStatus: number;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly quotes: Record<string, Quote>;
  readonly count: number;
  readonly timestamp: number;
  readonly error: string | null;
}

export interface SingleQuoteFetchResult {
  readonly ok: boolean;
  readonly httpStatus: number;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly quote: Quote | null;
  readonly error: string | null;
}

interface QuotesApiPayload {
  success?: boolean;
  quotes?: Record<string, unknown>;
  count?: unknown;
  timestamp?: unknown;
  error?: unknown;
}

interface SingleQuoteApiPayload {
  success?: boolean;
  quote?: unknown;
  error?: unknown;
}

function readFinite(val: unknown): number | undefined {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : undefined;
  }
  if (typeof val === 'string' && val.trim().length > 0) {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/**
 * CCXT `parseTicker` timestamp normalizer:
 * Accepts numeric Unix seconds, Unix milliseconds, numeric strings,
 * or ISO-8601 date-time strings and returns epoch milliseconds.
 */
function readTimestampMs(val: unknown): number | undefined {
  const num = readFinite(val);
  if (num !== undefined && num > 0) {
    return num > 1e12 ? Math.round(num) : Math.round(num * 1000);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed.length > 0) {
      const parsed = Date.parse(trimmed);
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.round(parsed);
      }
    }
  }
  return undefined;
}

function readRecord(val: unknown): Record<string, unknown> | null {
  return val !== null && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

/**
 * Resolves broker-specific prefixes ('NSE_EQ|...', 'NSE_INDEX:Nifty 50', 'NSE:...'),
 * exchange suffixes ('.NS', '-EQ'), and demerger/display aliases ('TATAMOTORS' -> 'TMPV',
 * 'ZOMATO' -> 'ETERNAL', 'NIFTY 50' -> 'NIFTY') into a single canonical symbol in O(1).
 */
export function resolveStandardSymbol(rawKeyOrSym: string): string {
  if (!rawKeyOrSym) return '';
  const trimmed = rawKeyOrSym.trim();
  if (!trimmed) return '';
  const upper = trimmed.toUpperCase();

  // Upstox Market Quote v3 keys sometimes use ':' instead of '|'
  const pipeVariant =
    trimmed.includes(':') && !trimmed.includes('|')
      ? trimmed.replace(':', '|')
      : trimmed;

  // 1. Canonical Master Index lookup & alias resolution
  const byIdx =
    INDEX_BY_SYMBOL.get(upper) ||
    INDEX_BY_KEY.get(trimmed) ||
    INDEX_BY_KEY.get(pipeVariant);
  if (byIdx) return byIdx.symbol;

  const resolvedIdx =
    resolveIndexSymbol(trimmed) || resolveIndexSymbol(pipeVariant);
  if (resolvedIdx) return resolvedIdx;

  // 2. Canonical Master Stock lookup & demerger/ISIN alias resolution
  const byStock =
    STOCK_BY_SYMBOL.get(upper) ||
    STOCK_BY_KEY.get(trimmed) ||
    STOCK_BY_KEY.get(pipeVariant);
  if (byStock) return byStock.symbol;

  const resolvedStock =
    resolveStockSymbol(trimmed) || resolveStockSymbol(pipeVariant);
  if (resolvedStock) return resolvedStock;

  // 3. Clean common broker prefixes/suffixes as final fallback
  return upper
    .replace(/^(NSE|BSE):/, '')
    .replace(/^(NSE_EQ|BSE_EQ|NSE_INDEX|BSE_INDEX)[|:]/, '')
    .replace(/\.(NS|BO)$/, '')
    .replace(/-(EQ|BE|BL|SM)$/, '')
    .trim();
}

/**
 * Institutional Smart Money Buildup Classifier delegated directly to SHARED_LIB/FORMAT.
 * Zero Fake Data Rule: Noise-floor filtered Price + Real OI Delta only.
 */
export function classifyBuildup(
  priceDeltaPct: number,
  oiDeltaPct: number
): BuildupType {
  const code = classifyBuildUp(
    priceDeltaPct,
    oiDeltaPct,
    oiDeltaPct,
    undefined,
    'live',
    priceDeltaPct
  );
  return toBuildUpDisplayLabel(code);
}

/**
 * Normalizes backend REST/SSE quote objects AND raw Upstox v2/v3 Full Market
 * Quote / LTP payloads (`last_price`, `prev_close_price`, `cp`, `previous_oi`,
 * `average_price`, `ohlc`, `last_trade_time`) without fabricating missing fields.
 * Precomputes `changePts` (rupees difference) alongside `changePct` and
 * evaluates buildup via SHARED_LIB's unit-safe noise floors.
 */
export function sanitizeQuote(
  rawInput: unknown,
  fallbackSymbol = ''
): Quote | null {
  const raw = readRecord(rawInput);
  if (!raw) return null;

  const rawSym = String(
    raw.symbol ?? raw.instrument_token ?? fallbackSymbol ?? ''
  ).trim();
  const standardSymbol = resolveStandardSymbol(rawSym);
  if (!standardSymbol) return null;

  const ltp = readFinite(raw.ltp) ?? readFinite(raw.last_price) ?? 0;
  if (!(ltp > 0)) return null;

  const ohlc = readRecord(raw.ohlc);

  const rawOpen = readFinite(raw.open) ?? readFinite(ohlc?.open);
  const open = rawOpen !== undefined && rawOpen > 0 ? rawOpen : 0;

  const rawHigh = readFinite(raw.high) ?? readFinite(ohlc?.high);
  const high =
    rawHigh !== undefined && rawHigh > 0 ? Math.max(rawHigh, ltp) : 0;

  const rawLow = readFinite(raw.low) ?? readFinite(ohlc?.low);
  const low = rawLow !== undefined && rawLow > 0 ? Math.min(rawLow, ltp) : 0;

  const netChange = readFinite(raw.net_change);
  const ohlcClose = readFinite(ohlc?.close);
  const rawChangePct = readFinite(raw.changePct);

  let prevClose =
    readFinite(raw.prevClose) ??
    readFinite(raw.prev_close_price) ??
    readFinite(raw.cp) ??
    0;
  if (!(prevClose > 0)) prevClose = 0;

  if (
    prevClose === 0 &&
    netChange !== undefined &&
    netChange !== 0 &&
    ltp - netChange > 0
  ) {
    prevClose = Number((ltp - netChange).toFixed(2));
  }

  if (prevClose === 0 && ohlcClose !== undefined && ohlcClose > 0) {
    prevClose = ohlcClose;
  }

  if (
    prevClose === 0 &&
    rawChangePct !== undefined &&
    rawChangePct !== 0 &&
    1 + rawChangePct / 100 > 0
  ) {
    prevClose = Number((ltp / (1 + rawChangePct / 100)).toFixed(2));
  }

  let changePct = rawChangePct ?? 0;
  if (
    prevClose > 0 &&
    (rawChangePct === undefined ||
      (rawChangePct === 0 && Math.abs(ltp - prevClose) > 1e-4))
  ) {
    changePct = Number((((ltp - prevClose) / prevClose) * 100).toFixed(2));
  }

  const changePts =
    prevClose > 0 ? Number((ltp - prevClose).toFixed(2)) : undefined;

  const rawVol = readFinite(raw.volume) ?? readFinite(ohlc?.volume);
  const volume = rawVol !== undefined && rawVol >= 0 ? rawVol : 0;

  const rawVwap = readFinite(raw.vwap) ?? readFinite(raw.average_price);
  const vwap = rawVwap !== undefined && rawVwap > 0 ? rawVwap : undefined;

  const rawOi = readFinite(raw.oi);
  const oi = rawOi !== undefined && rawOi >= 0 ? rawOi : undefined;

  const rawPrevOi = readFinite(raw.prevOi) ?? readFinite(raw.previous_oi);
  const prevOi =
    rawPrevOi !== undefined && rawPrevOi >= 0 ? rawPrevOi : undefined;

  const rawOiChangePct = readFinite(raw.oiChangePct);
  let oiChangePct: number | undefined;
  if (rawOiChangePct !== undefined) {
    oiChangePct = Number(rawOiChangePct.toFixed(2));
  } else if (oi !== undefined && prevOi !== undefined && prevOi > 0) {
    oiChangePct = Number((((oi - prevOi) / prevOi) * 100).toFixed(2));
  }

  // Delegate buildup evaluation directly to SHARED_LIB/FORMAT
  const rawBuildup =
    typeof raw.buildup === 'string' && raw.buildup.trim()
      ? raw.buildup.trim()
      : undefined;

  let buildup: BuildupType;
  if (rawBuildup) {
    buildup = toBuildUpDisplayLabel(normalizeBuildUpCode(rawBuildup));
  } else {
    const priceDelta = prevClose > 0 ? ltp - prevClose : changePct;
    const oiDelta =
      oi !== undefined && prevOi !== undefined ? oi - prevOi : (oiChangePct ?? 0);

    const code = classifyBuildUp(
      priceDelta,
      oiDelta,
      oiChangePct ?? 0,
      prevOi,
      'live',
      changePct,
      0,
      prevClose > 0 ? prevClose : undefined
    );
    buildup = toBuildUpDisplayLabel(code);
  }

  const rawAvgVol =
    readFinite(raw.avgVolume) ??
    readFinite(raw.average_volume) ??
    readFinite(raw.avg_volume);
  const avgVolume =
    rawAvgVol !== undefined && rawAvgVol > 0 ? rawAvgVol : undefined;

  const rawSurge = readFinite(raw.volumeSurgeRatio);
  const volumeSurgeRatio =
    rawSurge !== undefined && rawSurge > 0 ? rawSurge : undefined;

  const lastTradeAt =
    readTimestampMs(raw.lastTradeAt) ??
    readTimestampMs(raw.last_trade_time) ??
    readTimestampMs(ohlc?.ts);

  return {
    symbol: standardSymbol,
    ltp,
    open,
    high,
    low,
    prevClose,
    changePct,
    ...(changePts !== undefined ? { changePts } : {}),
    volume,
    ...(vwap !== undefined ? { vwap } : {}),
    ...(oi !== undefined ? { oi } : {}),
    ...(prevOi !== undefined ? { prevOi } : {}),
    ...(oiChangePct !== undefined ? { oiChangePct } : {}),
    ...(avgVolume !== undefined ? { avgVolume } : {}),
    ...(volumeSurgeRatio !== undefined ? { volumeSurgeRatio } : {}),
    buildup,
    ...(lastTradeAt !== undefined ? { lastTradeAt } : {}),
  };
}

/**
 * Fetches whole-market live quotes via REST (/api/quotes) with error transparency.
 * Uses strict `swrMs: 0` + zero-copy parsing (`clonePayload: false`).
 */
export async function fetchLiveQuotesWithMeta(
  signal?: AbortSignal,
  force = false
): Promise<QuotesFetchResult> {
  const url = buildApiUrl(API_ENDPOINTS.QUOTES);

  try {
    const res = await sharedFetchJson<QuotesApiPayload>(
      url,
      { cache: 'no-store', signal },
      {
        ttlMs: force ? 0 : 1_500,
        swrMs: 0,
        timeoutMs: API_TIMEOUTS.QUOTES,
        bypassCache: force,
        clonePayload: false,
        tags: ['quotes', 'realtime'],
      }
    );

    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.status,
        retryable: isRetryableHttpStatus(res.status),
        ...(res.retryAfterMs !== undefined
          ? { retryAfterMs: res.retryAfterMs }
          : {}),
        quotes: {},
        count: 0,
        timestamp: Date.now(),
        error: res.error || `REST /api/quotes HTTP ${res.status}`,
      };
    }

    const rawMap = readRecord(res.data?.quotes);
    if (!rawMap) {
      return {
        ok: false,
        httpStatus: res.status,
        retryable: false,
        quotes: {},
        count: 0,
        timestamp: Date.now(),
        error:
          typeof res.data?.error === 'string'
            ? res.data.error
            : 'Invalid /api/quotes payload',
      };
    }

    const normalizedMap: Record<string, Quote> = {};

    for (const [key, rawQuote] of Object.entries(rawMap)) {
      const q = sanitizeQuote(rawQuote, key);
      if (q) {
        normalizedMap[q.symbol] = q;
      }
    }

    if (normalizedMap['NIFTY_FIN_SERVICE'] && !normalizedMap['FINNIFTY']) {
      normalizedMap['FINNIFTY'] = {
        ...normalizedMap['NIFTY_FIN_SERVICE'],
        symbol: 'FINNIFTY',
      };
    } else if (
      normalizedMap['FINNIFTY'] &&
      !normalizedMap['NIFTY_FIN_SERVICE']
    ) {
      normalizedMap['NIFTY_FIN_SERVICE'] = {
        ...normalizedMap['FINNIFTY'],
        symbol: 'NIFTY_FIN_SERVICE',
      };
    }

    const serverTs = readTimestampMs(res.data?.timestamp) ?? Date.now();
    return {
      ok: true,
      httpStatus: res.status,
      retryable: false,
      quotes: normalizedMap,
      count: Object.keys(normalizedMap).length,
      timestamp: serverTs,
      error: null,
    };
  } catch (err: unknown) {
    if (isAbortError(err)) throw err;
    return {
      ok: false,
      httpStatus: 0,
      retryable: true,
      quotes: {},
      count: 0,
      timestamp: Date.now(),
      error: err instanceof Error ? err.message : 'Backend unreachable',
    };
  }
}

/**
 * Convenience wrapper returning normalized Quote dictionary.
 */
export async function fetchLiveQuotes(
  signal?: AbortSignal,
  force = false
): Promise<Record<string, Quote>> {
  const res = await fetchLiveQuotesWithMeta(signal, force);
  return res.quotes;
}

/**
 * Fetches a single instrument's live quote via REST (`GET /api/quotes/:symbol`).
 */
export async function fetchQuoteBySymbol(
  symbol: string,
  signal?: AbortSignal,
  force = false
): Promise<SingleQuoteFetchResult> {
  const cleanSym = resolveStandardSymbol(symbol);
  if (!cleanSym) {
    return {
      ok: false,
      httpStatus: 400,
      retryable: false,
      quote: null,
      error: 'Invalid symbol',
    };
  }

  const url = buildApiUrl(
    `${API_ENDPOINTS.QUOTES}/${encodeURIComponent(cleanSym)}`
  );

  try {
    const res = await sharedFetchJson<SingleQuoteApiPayload>(
      url,
      { cache: 'no-store', signal },
      {
        ttlMs: force ? 0 : 1_500,
        swrMs: 0,
        timeoutMs: API_TIMEOUTS.QUOTES,
        bypassCache: force,
        clonePayload: false,
        tags: ['quotes', 'realtime'],
      }
    );

    if (!res.ok || !res.data?.success) {
      return {
        ok: false,
        httpStatus: res.status,
        retryable: isRetryableHttpStatus(res.status),
        ...(res.retryAfterMs !== undefined
          ? { retryAfterMs: res.retryAfterMs }
          : {}),
        quote: null,
        error:
          (typeof res.data?.error === 'string' && res.data.error) ||
          res.error ||
          `HTTP ${res.status}`,
      };
    }

    const q = sanitizeQuote(res.data.quote, cleanSym);
    return {
      ok: q !== null,
      httpStatus: res.status,
      retryable: false,
      quote: q,
      error: q ? null : 'Empty quote payload',
    };
  } catch (err: unknown) {
    if (isAbortError(err)) throw err;
    return {
      ok: false,
      httpStatus: 0,
      retryable: true,
      quote: null,
      error: err instanceof Error ? err.message : 'Backend unreachable',
    };
  }
}

/**
 * Checks backend health, Upstox access token status, and network latency (/api/status).
 * Set `force = true` on explicit reconnect/boot so cached 'no-token' status never blocks recovery.
 */
export async function fetchBackendStatus(
  signal?: AbortSignal,
  force = false
): Promise<BackendStatusResult> {
  const url = buildApiUrl(API_ENDPOINTS.STATUS);
  const t0 = Date.now();

  try {
    const res = await sharedFetchJson<Record<string, unknown>>(
      url,
      { cache: 'no-store', signal },
      {
        ttlMs: force ? 0 : 4_000,
        swrMs: 0,
        timeoutMs: API_TIMEOUTS.STATUS,
        bypassCache: force,
        clonePayload: false,
        tags: ['status', 'health'],
      }
    );
    const latencyMs = Math.max(1, Date.now() - t0);

    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.status,
        retryable: isRetryableHttpStatus(res.status),
        ...(res.retryAfterMs !== undefined
          ? { retryAfterMs: res.retryAfterMs }
          : {}),
        status: 'error',
        latencyMs,
        hasToken: false,
        streamReady: false,
        timestamp: Date.now(),
        message: res.error || `Backend returned HTTP ${res.status}`,
      };
    }

    const json = readRecord(res.data);
    if (!json) {
      return {
        ok: false,
        httpStatus: res.status,
        retryable: false,
        status: 'error',
        latencyMs,
        hasToken: false,
        streamReady: false,
        timestamp: Date.now(),
        message: 'Invalid /api/status JSON payload',
      };
    }

    const provider = readRecord(json.provider);
    const lastError = readRecord(json.lastError);

    const providerStatus =
      typeof provider?.connectionStatus === 'string'
        ? provider.connectionStatus
        : typeof json.status === 'string'
          ? json.status
          : '';

    const hasToken = Boolean(
      json.hasToken ??
        json.token ??
        (providerStatus !== 'no-token' && json.status !== 'no-token')
    );
    const streamReady = Boolean(json.ready ?? json.stream ?? true);

    let status: ConnectionStatus;
    if (!hasToken || providerStatus === 'no-token') {
      status = 'no-token';
    } else if (
      providerStatus === 'connected' ||
      json.status === 'connected' ||
      Boolean(json.connected)
    ) {
      status = 'connected';
    } else if (providerStatus === 'error') {
      status = 'error';
    } else if (providerStatus === 'disconnected') {
      status = 'disconnected';
    } else {
      status = 'connecting';
    }

    const message =
      (typeof lastError?.message === 'string' && lastError.message) ||
      (typeof provider?.connectionError === 'string' &&
        provider.connectionError) ||
      (typeof json.error === 'string' && json.error) ||
      null;

    return {
      ok: true,
      httpStatus: res.status,
      retryable: false,
      status,
      latencyMs,
      hasToken,
      streamReady,
      timestamp: readTimestampMs(json.timestamp) ?? Date.now(),
      message,
    };
  } catch (err: unknown) {
    const latencyMs = Math.max(1, Date.now() - t0);
    if (isAbortError(err)) throw err;

    return {
      ok: false,
      httpStatus: 0,
      retryable: true,
      status: 'disconnected',
      latencyMs,
      hasToken: false,
      streamReady: false,
      timestamp: Date.now(),
      message: err instanceof Error ? err.message : 'Backend unreachable',
    };
  }
}