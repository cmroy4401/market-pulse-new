// src/DATA_HUB/QUOTES_API.ts

import {
  API_ENDPOINTS,
  API_TIMEOUTS,
  buildApiUrl,
  isAbortError,
  isRetryableHttpStatus,
} from './API_CONFIG';

import { sharedFetchJson } from './REQUEST_CACHE';
import { universeStore } from './UNIVERSE_STORE';

import type {
  Quote,
  BuildupType,
  ConnectionStatus,
} from './MARKET_TYPES';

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

function readFinite(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }

  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  return undefined;
}

function readTimestampMs(value: unknown): number | undefined {
  const num = readFinite(value);

  if (num !== undefined && num > 0) {
    return num > 1e12
      ? Math.round(num)
      : Math.round(num * 1000);
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();

    if (trimmed.length > 0) {
      const parsed = Date.parse(trimmed);

      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.round(parsed);
      }
    }
  }

  return undefined;
}

function readRecord(
  value: unknown
): Record<string, unknown> | null {
  return value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Resolve active server-universe identities first, then bundled aliases.
 */
export function resolveStandardSymbol(
  rawKeyOrSym: string
): string {
  if (!rawKeyOrSym) return '';

  const trimmed = rawKeyOrSym.trim();
  if (!trimmed) return '';

  const upper = trimmed.toUpperCase();

  const active = universeStore.getInstrument(trimmed);
  if (active) return active.symbol;

  const pipeVariant =
    trimmed.includes(':') && !trimmed.includes('|')
      ? trimmed.replace(':', '|')
      : trimmed;

  const byIndex =
    INDEX_BY_SYMBOL.get(upper) ||
    INDEX_BY_KEY.get(trimmed) ||
    INDEX_BY_KEY.get(pipeVariant);

  if (byIndex) return byIndex.symbol;

  const resolvedIndex =
    resolveIndexSymbol(trimmed) ||
    resolveIndexSymbol(pipeVariant);

  if (resolvedIndex) return resolvedIndex;

  const byStock =
    STOCK_BY_SYMBOL.get(upper) ||
    STOCK_BY_KEY.get(trimmed) ||
    STOCK_BY_KEY.get(pipeVariant);

  if (byStock) return byStock.symbol;

  const resolvedStock =
    resolveStockSymbol(trimmed) ||
    resolveStockSymbol(pipeVariant);

  if (resolvedStock) return resolvedStock;

  return upper
    .replace(/^(NSE|BSE):/, '')
    .replace(/^(NSE_EQ|BSE_EQ|NSE_INDEX|BSE_INDEX)[|:]/, '')
    .replace(/\.(NS|BO)$/, '')
    .replace(/-(EQ|BE|BL|SM)$/, '')
    .trim();
}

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
 * Normalize server and supported Upstox-style quote fields.
 *
 * Quote currently requires numeric fields. Until consumers migrate to
 * nullable values, `changePctAvailable` and `prevCloseAvailable` indicate
 * whether those values were available. Missing required numeric fields
 * retain their legacy zero fallback.
 */
export function sanitizeQuote(
  rawInput: unknown,
  fallbackSymbol = ''
): Quote | null {
  const raw = readRecord(rawInput);
  if (!raw) return null;

  const rawSymbol = String(
    (
      typeof raw.symbol === 'string' && raw.symbol.trim()
        ? raw.symbol
        : undefined
    ) ??
    (
      typeof raw.instrument_token === 'string' &&
      raw.instrument_token.trim()
        ? raw.instrument_token
        : undefined
    ) ??
    fallbackSymbol ??
    ''
  ).trim();

  const standardSymbol = resolveStandardSymbol(rawSymbol);
  if (!standardSymbol) return null;

  const ltp =
    readFinite(raw.ltp) ??
    readFinite(raw.last_price) ??
    0;

  if (!(ltp > 0)) return null;

  const ohlc = readRecord(raw.ohlc);

  const rawOpen =
    readFinite(raw.open) ??
    readFinite(ohlc?.open);

  const open =
    rawOpen !== undefined && rawOpen > 0
      ? rawOpen
      : 0;

  const rawHigh =
    readFinite(raw.high) ??
    readFinite(ohlc?.high);

  const high =
    rawHigh !== undefined && rawHigh > 0
      ? rawHigh
      : 0;

  const rawLow =
    readFinite(raw.low) ??
    readFinite(ohlc?.low);

  const low =
    rawLow !== undefined && rawLow > 0
      ? rawLow
      : 0;

  const netChange = readFinite(raw.net_change);
  const ohlcClose = readFinite(ohlc?.close);
  const rawChangePct = readFinite(raw.changePct);

  let prevClose =
    readFinite(raw.prevClose) ??
    readFinite(raw.prev_close_price) ??
    readFinite(raw.cp) ??
    0;

  if (!(prevClose > 0)) {
    prevClose = 0;
  }

  if (
    prevClose === 0 &&
    netChange !== undefined &&
    ltp - netChange > 0
  ) {
    prevClose = Number((ltp - netChange).toFixed(2));
  }

  if (
    prevClose === 0 &&
    ohlcClose !== undefined &&
    ohlcClose > 0
  ) {
    prevClose = ohlcClose;
  }

  const changePctAvailable =
    prevClose > 0 || rawChangePct !== undefined;

  const changePct =
    prevClose > 0
      ? Number((((ltp - prevClose) / prevClose) * 100).toFixed(2))
      : rawChangePct ?? 0;

  const changePts =
    prevClose > 0
      ? Number((ltp - prevClose).toFixed(2))
      : undefined;

  const rawVolume =
    readFinite(raw.volume) ??
    readFinite(ohlc?.volume);

  const volume =
    rawVolume !== undefined && rawVolume >= 0
      ? rawVolume
      : 0;

  const rawVwap =
    readFinite(raw.vwap) ??
    readFinite(raw.average_price);

  const vwap =
    rawVwap !== undefined && rawVwap > 0
      ? rawVwap
      : undefined;

  const rawOi = readFinite(raw.oi);

  const oi =
    rawOi !== undefined && rawOi >= 0
      ? rawOi
      : undefined;

  const rawPrevOi =
    readFinite(raw.prevOi) ??
    readFinite(raw.previous_oi);

  const prevOi =
    rawPrevOi !== undefined && rawPrevOi >= 0
      ? rawPrevOi
      : undefined;

  const rawOiChangePct = readFinite(raw.oiChangePct);

  let oiChangePct: number | undefined;

  if (rawOiChangePct !== undefined) {
    oiChangePct = Number(rawOiChangePct.toFixed(2));
  } else if (
    oi !== undefined &&
    prevOi !== undefined &&
    prevOi > 0
  ) {
    oiChangePct = Number(
      (((oi - prevOi) / prevOi) * 100).toFixed(2)
    );
  }

  const rawBuildup =
    typeof raw.buildup === 'string' && raw.buildup.trim()
      ? raw.buildup.trim()
      : undefined;

  let buildup: BuildupType | undefined;

  if (rawBuildup) {
    buildup = toBuildUpDisplayLabel(
      normalizeBuildUpCode(rawBuildup)
    );
  } else if (
    changePctAvailable &&
    (
      oiChangePct !== undefined ||
      (oi !== undefined && prevOi !== undefined)
    )
  ) {
    const priceDelta =
      prevClose > 0
        ? ltp - prevClose
        : changePct;

    const oiDelta =
      oi !== undefined && prevOi !== undefined
        ? oi - prevOi
        : oiChangePct ?? 0;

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

  const rawAvgVolume =
    readFinite(raw.avgVolume) ??
    readFinite(raw.average_volume) ??
    readFinite(raw.avg_volume);

  const avgVolume =
    rawAvgVolume !== undefined && rawAvgVolume > 0
      ? rawAvgVolume
      : undefined;

  const rawSurge = readFinite(raw.volumeSurgeRatio);

  const volumeSurgeRatio =
    rawSurge !== undefined && rawSurge > 0
      ? rawSurge
      : undefined;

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

    ...{
      changePctAvailable,
      prevCloseAvailable: prevClose > 0,
    },

    ...(changePts !== undefined ? { changePts } : {}),
    volume,
    ...(vwap !== undefined ? { vwap } : {}),
    ...(oi !== undefined ? { oi } : {}),
    ...(prevOi !== undefined ? { prevOi } : {}),
    ...(oiChangePct !== undefined ? { oiChangePct } : {}),
    ...(avgVolume !== undefined ? { avgVolume } : {}),
    ...(volumeSurgeRatio !== undefined
      ? { volumeSurgeRatio }
      : {}),
    ...(buildup !== undefined ? { buildup } : {}),
    ...(lastTradeAt !== undefined ? { lastTradeAt } : {}),
  };
}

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

    if (res.data?.success !== true || !rawMap) {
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
      const quote = sanitizeQuote(rawQuote, key);

      if (quote) {
        normalizedMap[quote.symbol] = quote;
      }
    }

    if (
      normalizedMap.NIFTY_FIN_SERVICE &&
      !normalizedMap.FINNIFTY
    ) {
      normalizedMap.FINNIFTY = {
        ...normalizedMap.NIFTY_FIN_SERVICE,
        symbol: 'FINNIFTY',
      };
    } else if (
      normalizedMap.FINNIFTY &&
      !normalizedMap.NIFTY_FIN_SERVICE
    ) {
      normalizedMap.NIFTY_FIN_SERVICE = {
        ...normalizedMap.FINNIFTY,
        symbol: 'NIFTY_FIN_SERVICE',
      };
    }

    const serverTimestamp =
      readTimestampMs(res.data?.timestamp) ??
      Date.now();

    return {
      ok: true,
      httpStatus: res.status,
      retryable: false,
      quotes: normalizedMap,
      count: Object.keys(normalizedMap).length,
      timestamp: serverTimestamp,
      error: null,
    };
  } catch (error: unknown) {
    if (isAbortError(error)) throw error;

    return {
      ok: false,
      httpStatus: 0,
      retryable: true,
      quotes: {},
      count: 0,
      timestamp: Date.now(),
      error:
        error instanceof Error
          ? error.message
          : 'Backend unreachable',
    };
  }
}

export async function fetchLiveQuotes(
  signal?: AbortSignal,
  force = false
): Promise<Record<string, Quote>> {
  const result = await fetchLiveQuotesWithMeta(signal, force);
  return result.quotes;
}

export async function fetchQuoteBySymbol(
  symbol: string,
  signal?: AbortSignal,
  force = false
): Promise<SingleQuoteFetchResult> {
  const cleanSymbol = resolveStandardSymbol(symbol);

  if (!cleanSymbol) {
    return {
      ok: false,
      httpStatus: 400,
      retryable: false,
      quote: null,
      error: 'Invalid symbol',
    };
  }

  const url = buildApiUrl(
    `${API_ENDPOINTS.QUOTES}/${encodeURIComponent(cleanSymbol)}`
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
          (
            typeof res.data?.error === 'string' &&
            res.data.error
          ) ||
          res.error ||
          `HTTP ${res.status}`,
      };
    }

    const quote = sanitizeQuote(res.data.quote, cleanSymbol);

    return {
      ok: quote !== null,
      httpStatus: res.status,
      retryable: false,
      quote,
      error: quote ? null : 'Empty quote payload',
    };
  } catch (error: unknown) {
    if (isAbortError(error)) throw error;

    return {
      ok: false,
      httpStatus: 0,
      retryable: true,
      quote: null,
      error:
        error instanceof Error
          ? error.message
          : 'Backend unreachable',
    };
  }
}

export async function fetchBackendStatus(
  signal?: AbortSignal,
  force = false
): Promise<BackendStatusResult> {
  const url = buildApiUrl(API_ENDPOINTS.STATUS);
  const startedAt = Date.now();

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

    const latencyMs = Math.max(1, Date.now() - startedAt);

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
        message:
          res.error || `Backend returned HTTP ${res.status}`,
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

    const hasToken = json.hasToken === true;
    const streamReady = json.ready === true;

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
      (
        typeof lastError?.message === 'string' &&
        lastError.message
      ) ||
      (
        typeof provider?.connectionError === 'string' &&
        provider.connectionError
      ) ||
      (
        typeof json.error === 'string' &&
        json.error
      ) ||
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
  } catch (error: unknown) {
    const latencyMs = Math.max(1, Date.now() - startedAt);

    if (isAbortError(error)) throw error;

    return {
      ok: false,
      httpStatus: 0,
      retryable: true,
      status: 'disconnected',
      latencyMs,
      hasToken: false,
      streamReady: false,
      timestamp: Date.now(),
      message:
        error instanceof Error
          ? error.message
          : 'Backend unreachable',
    };
  }
}