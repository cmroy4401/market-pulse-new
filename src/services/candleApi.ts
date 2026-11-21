/**
 * Candle data — sirf Render backend se (token browser me nahi jata).
 * Backend response: { success, candles: [[ts, o, h, l, c, vol, oi], ...] }
 */
const BACKEND_URL = (
  import.meta.env.VITE_API_BASE ||
  import.meta.env.VITE_BACKEND_URL ||
  (typeof window !== 'undefined' && window.location.hostname === 'localhost' ? 'http://localhost:8787' : '')
).replace(/\/+$/, '');

export interface CandleResult {
  ok: boolean;
  status: number;
  candles: any[];
  error?: string;
}

async function getCandles(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<CandleResult> {
  if (!BACKEND_URL) {
    return { ok: false, status: 0, candles: [], error: 'VITE_API_BASE set nahi hai (Cloudflare env me Render URL dalo)' };
  }
  const qs = new URLSearchParams(params).toString();
  try {
    const res = await fetch(`${BACKEND_URL}${path}?${qs}`, { signal });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success) {
      return { ok: false, status: res.status, candles: [], error: json?.error || `HTTP ${res.status}` };
    }
    return { ok: true, status: res.status, candles: json.candles || [] };
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e;
    return { ok: false, status: 0, candles: [], error: e?.message || 'Backend unreachable' };
  }
}

export const fetchHistoryCandles = (
  instrumentKey: string,
  interval: string,
  toDate: string,
  fromDate: string,
  signal?: AbortSignal
) => getCandles('/api/candles/history', { instrumentKey, interval, toDate, fromDate }, signal);

export const fetchIntradayCandles = (instrumentKey: string, interval: string, signal?: AbortSignal) =>
  getCandles('/api/candles/intraday', { instrumentKey, interval }, signal);
