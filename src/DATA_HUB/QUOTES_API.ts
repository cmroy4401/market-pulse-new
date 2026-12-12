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

/**
 * ============================================================================
 * LIVE QUOTES & BACKEND HEALTH REST API
 * Single Responsibility: /api/quotes, /api/quotes/:symbol & /api/status
 * fetchers + Upstox v2/v3 Quote Sanitizer + Canonical Symbol Resolution.
 * 100% Spot & Real OI only. Precomputed `changePts` alongside `changePct`.
 * Zero UI, Zero Fake Data, Zero Synthetic Buildup.
 * ============================================================================
 */

export interface BackendStatusResult {
  readonly ok: boolean;
  readonly httpStatus: number;
  readonly retryable: boolean;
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
  readonly quotes: Record<string, Quote>;
  readonly count: number;
  readonly timestamp: number;
  readonly error: string | null;
}

export interface SingleQuoteFetchResult {
  readonly ok: boolean;
  readonly httpStatus: number;
  readonly retryable: boolean;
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

  // Upstox Market Quote v3 keys sometimes use ':' instead of '|' (e.g. 'NSE_INDEX:Nifty 50')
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
 * Institutional Smart Money Buildup Classifier (Price + Real OI Delta only).
 * Zero Fake Data Rule: When real OI delta is zero or unavailable (e.g. Spot-only
 * equities/indices), honestly returns 'Neutral' instead of fabricating a buildup.
 */
export function classifyBuildup(
  priceDelta: number,
  oiDelta: number
): BuildupType {
  const pUp = priceDelta > 0.0001;
  const pDn = priceDelta < -0.0001;
  const oiUp = oiDelta > 0.0001;
  const oiDn = oiDelta < -0.0001;

  if (pUp && oiUp) return 'Long Buildup';
  if (pDn && oiUp) return 'Short Buildup';
  if (pUp && oiDn) return 'Short Covering';
  if (pDn && oiDn) return 'Long Unwinding';
  return 'Neutral';
}

const VALID_BUILDUP_SET = new Set<BuildupType>([
  'Long Buildup',
  'Short Buildup',
  'Short Covering',
  'Long Unwinding',
  'Neutral',
]);

/**
 * Normalizes backend REST/SSE quote objects AND raw Upstox v2/v3 Full Market
 * Quote / LTP payloads (`last_price`, `prev_close_price`, `cp`, `previous_oi`,
 * `average_price`, `ohlc`, `last_trade_time`) without fabricating missing fields.
 * Precomputes `changePts` (rupees difference) alongside `changePct`.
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

  // Previous Close resolution:
  // 1. Explicit prevClose / Upstox v2 `prev_close_price` / Upstox v3 `cp`
  // 2. Derived from `ltp - net_change`
  // 3. Derived from `ohlc.close` (works even when raw.changePct === 0)
  // 4. Derived from non-zero `rawChangePct`
  // Never fabricates prevClose = ltp when unavailable.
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

  // Precompute clean rupees delta (changePts) when prevClose > 0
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

  const priceDelta = changePts !== undefined ? changePts : changePct;
  const oiDelta =
    oiChangePct ??
    (oi !== undefined && prevOi !== undefined ? oi - prevOi : 0);

  const rawBuildup =
    typeof raw.buildup === 'string'
      ? (raw.buildup as BuildupType)
      : undefined;
  const buildup: BuildupType =
    rawBuildup && VALID_BUILDUP_SET.has(rawBuildup)
      ? rawBuildup
      : classifyBuildup(priceDelta, oiDelta);

  const rawAvgVol =
    readFinite(raw.avgVolume) ??
    readFinite(raw.average_volume) ??
    readFinite(raw.avg_volume);
  const avgVolume =
    rawAvgVol !== undefined && rawAvgVol > 0 ? rawAvgVol : undefined;

  const rawSurge = readFinite(raw.volumeSurgeRatio);
  const volumeSurgeRatio =
    rawSurge !== undefined && rawSurge > 0 ? rawSurge : undefined;

  const rawLastTrade =
    readFinite(raw.lastTradeAt) ??
    readFinite(raw.last_trade_time) ??
    readFinite(ohlc?.ts);
  const lastTradeAt =
    rawLastTrade !== undefined && rawLastTrade > 0
      ? rawLastTrade > 1e12
        ? rawLastTrade
        : rawLastTrade * 1000
      : undefined;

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
 * Uses single-pass sharedFetchJson (1500ms cache TTL unless force=true).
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
        timeoutMs: API_TIMEOUTS.QUOTES,
        bypassCache: force,
      }
    );

    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.status,
        retryable: isRetryableHttpStatus(res.status),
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
    let count = 0;

    for (const [key, rawQuote] of Object.entries(rawMap)) {
      const q = sanitizeQuote(rawQuote, key);
      if (q) {
        normalizedMap[q.symbol] = q;
        count += 1;
      }
    }

    // FINNIFTY and NIFTY_FIN_SERVICE share the exact same Upstox key (NSE_INDEX|Nifty Fin Service).
    // Mirror across both canonical keys when only one is present so neither Header nor Sectoral views go blank.
    if (
      normalizedMap['NIFTY_FIN_SERVICE'] &&
      !normalizedMap['FINNIFTY']
    ) {
      normalizedMap['FINNIFTY'] = {
        ...normalizedMap['NIFTY_FIN_SERVICE'],
        symbol: 'FINNIFTY',
      };
      count += 1;
    } else if (
      normalizedMap['FINNIFTY'] &&
      !normalizedMap['NIFTY_FIN_SERVICE']
    ) {
      normalizedMap['NIFTY_FIN_SERVICE'] = {
        ...normalizedMap['FINNIFTY'],
        symbol: 'NIFTY_FIN_SERVICE',
      };
      count += 1;
    }

    const serverTs = readFinite(res.data?.timestamp) ?? Date.now();
    return {
      ok: true,
      httpStatus: res.status,
      retryable: false,
      quotes: normalizedMap,
      count,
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
        timeoutMs: API_TIMEOUTS.QUOTES,
        bypassCache: force,
      }
    );

    if (!res.ok || !res.data?.success) {
      return {
        ok: false,
        httpStatus: res.status,
        retryable: isRetryableHttpStatus(res.status),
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
        timeoutMs: API_TIMEOUTS.STATUS,
        bypassCache: force,
      }
    );
    const latencyMs = Math.max(1, Date.now() - t0);

    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.status,
        retryable: isRetryableHttpStatus(res.status),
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
      timestamp: readFinite(json.timestamp) ?? Date.now(),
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