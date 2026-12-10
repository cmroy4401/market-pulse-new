// src/DATA_HUB/QUOTES_API.ts
import type { Quote, BuildupType, ConnectionStatus } from './MARKET_TYPES';
import { getBackendUrl } from './API_CONFIG';
import { sharedFetch } from './REQUEST_CACHE';
import { INDEX_BY_SYMBOL, INDEX_BY_KEY } from './MASTER_INDICES';
import { STOCK_BY_SYMBOL, STOCK_BY_KEY } from './MASTER_STOCKS';

export interface BackendStatusResult {
  ok: boolean;
  status: ConnectionStatus;
  latencyMs: number;
  hasToken: boolean;
  streamReady: boolean;
  timestamp: number;
  message: string | null;
}

export interface QuotesApiResponse {
  success: boolean;
  quotes: Record<string, Quote>;
  count?: number;
  timestamp?: number;
  error?: string;
}

/**
 * Resolves broker-specific prefixes ('NSE_EQ|...', 'NSE_INDEX|...', 'NSE:...')
 * to standard application symbol keys (e.g. 'NIFTY', 'RELIANCE').
 */
export function resolveStandardSymbol(rawKeyOrSym: string): string {
  if (!rawKeyOrSym) return '';
  const trimmed = rawKeyOrSym.trim();
  const upper = trimmed.toUpperCase();

  // 1. Direct master index lookup
  const idx = INDEX_BY_SYMBOL.get(upper) || INDEX_BY_KEY.get(trimmed);
  if (idx) return idx.symbol;

  // 2. Direct master stock lookup
  const stock = STOCK_BY_SYMBOL.get(upper) || STOCK_BY_KEY.get(trimmed);
  if (stock) return stock.symbol;

  // 3. Clean common broker prefixes
  return upper
    .replace(/^(NSE|BSE):/, '')
    .replace(/^NSE_EQ\|/, '')
    .replace(/^NSE_INDEX\|/, '')
    .replace(/^BSE_INDEX\|/, '')
    .trim();
}

/**
 * Institutional Smart Money Buildup Classifier (Price + OI Delta)
 */
export function classifyBuildup(
  priceDelta: number,
  oiDelta: number,
  isGreen: boolean
): BuildupType {
  const pUp = priceDelta > 0.0001;
  const pDn = priceDelta < -0.0001;
  const oiUp = oiDelta > 0.0001;
  const oiDn = oiDelta < -0.0001;

  if (pUp && oiUp) return 'Long Buildup';
  if (pDn && oiUp) return 'Short Buildup';
  if (pUp && oiDn) return 'Short Covering';
  if (pDn && oiDn) return 'Long Unwinding';

  // Fallback to intraday candle flow if price is moving on flat OI
  if (pUp && isGreen) return 'Long Buildup';
  if (pDn && !isGreen) return 'Short Buildup';
  return 'Neutral';
}

/**
 * OpenAlgo-style Quote Preservation & Sanitizer:
 * Never drops open/high/low to zero; computes missing changePct or prevClose accurately.
 */
export function sanitizeQuote(raw: any, fallbackSymbol = ''): Quote | null {
  if (!raw || typeof raw !== 'object') return null;

  const rawSym = String(raw.symbol || fallbackSymbol || '');
  const standardSymbol = resolveStandardSymbol(rawSym);
  if (!standardSymbol) return null;

  const rawLtp = Number(raw.ltp);
  const ltp = Number.isFinite(rawLtp) && rawLtp > 0 ? rawLtp : 0;
  if (ltp <= 0) return null;

  let rawPrevClose = Number(raw.prevClose);
  let prevClose = Number.isFinite(rawPrevClose) && rawPrevClose > 0 ? rawPrevClose : 0;

  let rawChangePct = Number(raw.changePct);
  let changePct = Number.isFinite(rawChangePct) ? rawChangePct : 0;

  // Cross-derive missing prevClose or changePct
  if (prevClose > 0 && !Number.isFinite(rawChangePct)) {
    changePct = Number((((ltp - prevClose) / prevClose) * 100).toFixed(2));
  } else if (prevClose <= 0 && Number.isFinite(rawChangePct) && changePct !== 0) {
    prevClose = Number((ltp / (1 + changePct / 100)).toFixed(2));
  } else if (prevClose <= 0) {
    prevClose = ltp;
  }

  const rawOpen = Number(raw.open);
  const open = Number.isFinite(rawOpen) && rawOpen > 0 ? rawOpen : ltp;

  const rawHigh = Number(raw.high);
  const high = Number.isFinite(rawHigh) && rawHigh > 0 ? Math.max(rawHigh, ltp) : ltp;

  const rawLow = Number(raw.low);
  const low = Number.isFinite(rawLow) && rawLow > 0 ? Math.min(rawLow, ltp) : ltp;

  const rawVol = Number(raw.volume);
  const volume = Number.isFinite(rawVol) && rawVol >= 0 ? rawVol : 0;

  const rawVwap = Number(raw.vwap);
  const vwap = Number.isFinite(rawVwap) && rawVwap > 0 ? rawVwap : undefined;

  const rawOi = Number(raw.oi);
  const oi = Number.isFinite(rawOi) && rawOi >= 0 ? rawOi : undefined;

  const rawPrevOi = Number(raw.prevOi);
  const prevOi = Number.isFinite(rawPrevOi) && rawPrevOi >= 0 ? rawPrevOi : undefined;

  let oiChangePct: number | undefined;
  if (typeof raw.oiChangePct === 'number' && Number.isFinite(raw.oiChangePct)) {
    oiChangePct = Number(raw.oiChangePct.toFixed(2));
  } else if (oi !== undefined && prevOi !== undefined && prevOi > 0) {
    oiChangePct = Number((((oi - prevOi) / prevOi) * 100).toFixed(2));
  }

  const priceDelta = prevClose > 0 ? ltp - prevClose : changePct;
  const oiDelta = oiChangePct ?? (oi !== undefined && prevOi !== undefined ? oi - prevOi : 0);
  const isGreen = ltp >= open;

  const buildup: BuildupType =
    raw.buildup && typeof raw.buildup === 'string'
      ? (raw.buildup as BuildupType)
      : classifyBuildup(priceDelta, oiDelta, isGreen);

  const rawAvgVol = Number(raw.avgVolume);
  const avgVolume = Number.isFinite(rawAvgVol) && rawAvgVol > 0 ? rawAvgVol : undefined;

  const rawSurge = Number(raw.volumeSurgeRatio);
  const volumeSurgeRatio = Number.isFinite(rawSurge) && rawSurge > 0 ? rawSurge : undefined;

  return {
    symbol: standardSymbol,
    ltp,
    open,
    high,
    low,
    prevClose,
    changePct,
    volume,
    vwap,
    oi,
    prevOi,
    oiChangePct,
    avgVolume,
    volumeSurgeRatio,
    buildup,
  };
}

/**
 * Fetches whole-market live quotes via REST (/api/quotes)
 * Deduplicated with a 1500ms cache window so concurrent UI hooks share a single HTTP flight.
 */
export async function fetchLiveQuotes(
  signal?: AbortSignal,
  force = false
): Promise<Record<string, Quote>> {
  const backendUrl = getBackendUrl();
  const url = `${backendUrl}/api/quotes`;

  try {
    const res = await sharedFetch(
      url,
      { cache: 'no-store', signal },
      { ttlMs: force ? 0 : 1_500, timeoutMs: 8_000 }
    );

    if (!res.ok) {
      throw new Error(`REST /api/quotes HTTP ${res.status}`);
    }

    const body: QuotesApiResponse = await res.json();
    if (!body || typeof body.quotes !== 'object') {
      return {};
    }

    const normalizedMap: Record<string, Quote> = {};
    for (const [key, raw] of Object.entries(body.quotes)) {
      const q = sanitizeQuote(raw, key);
      if (q) {
        normalizedMap[q.symbol] = q;
      }
    }

    return normalizedMap;
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
    return {};
  }
}

/**
 * Checks backend health, Upstox access token status, and measures network latency (/api/status)
 */
export async function fetchBackendStatus(signal?: AbortSignal): Promise<BackendStatusResult> {
  const backendUrl = getBackendUrl();
  const url = `${backendUrl}/api/status`;
  const t0 = Date.now();

  try {
    const res = await sharedFetch(
      url,
      { cache: 'no-store', signal },
      { ttlMs: 4_000, timeoutMs: 10_000 }
    );
    const latencyMs = Math.max(1, Date.now() - t0);

    if (!res.ok) {
      return {
        ok: false,
        status: 'error',
        latencyMs,
        hasToken: false,
        streamReady: false,
        timestamp: Date.now(),
        message: `Backend returned HTTP ${res.status}`,
      };
    }

    const json = await res.json().catch(() => null);
    const hasToken = Boolean(json?.hasToken ?? json?.token ?? (json?.status !== 'no-token'));
    const streamReady = Boolean(json?.ready ?? json?.stream ?? true);

    const status: ConnectionStatus = !hasToken
      ? 'no-token'
      : json?.status === 'connected' || json?.connected
        ? 'connected'
        : 'connecting';

    return {
      ok: true,
      status,
      latencyMs,
      hasToken,
      streamReady,
      timestamp: Number(json?.timestamp || Date.now()),
      message: json?.lastError?.message || json?.error || null,
    };
  } catch (err: any) {
    const latencyMs = Math.max(1, Date.now() - t0);
    if (err?.name === 'AbortError') throw err;

    return {
      ok: false,
      status: 'disconnected',
      latencyMs,
      hasToken: false,
      streamReady: false,
      timestamp: Date.now(),
      message: err?.message || 'Backend unreachable',
    };
  }
}