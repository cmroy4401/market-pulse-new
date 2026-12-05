import { TRACKED_INDICES, TRACKED_STOCKS } from '@/data/instruments';
import { fetchHistoryCandles, fetchIntradayCandles } from '@/services/candleApi';
import type { FuturesSeries } from '../options-scanner/futuresModel';
import { sessionEndOf } from './marketFlowModel';

const MINUTE = 60_000;
const OPEN_MINUTE = 9 * 60 + 15;

const KEY_BY_SYMBOL = new Map<string, string>();
for (const item of [...TRACKED_INDICES, ...TRACKED_STOCKS]) {
  KEY_BY_SYMBOL.set(item.symbol.toUpperCase(), item.instrumentKey);
}

export function spotInstrumentKey(symbol: string): string | null {
  const clean = symbol.trim().toUpperCase();
  if (clean === 'NIFTY') return 'NSE_INDEX|Nifty 50';
  if (clean === 'BANKNIFTY') return 'NSE_INDEX|Nifty Bank';
  if (clean === 'FINNIFTY') return 'NSE_INDEX|Nifty Fin Service';
  if (clean === 'MIDCPNIFTY') return 'NSE_INDEX|NIFTY MID SELECT';
  if (clean === 'SENSEX') return 'BSE_INDEX|SENSEX';
  return KEY_BY_SYMBOL.get(clean) ?? null;
}

function mapSpotCandles(
  raw: unknown[],
  sessionDate: string,
): Array<{ at: number; close: number; oi: number }> {
  const start = Date.parse(`${sessionDate}T00:00:00+05:30`) + OPEN_MINUTE * MINUTE;
  const end = sessionEndOf(sessionDate);
  const byMinute = new Map<number, { at: number; close: number; vol: number }>();

  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const ms =
      typeof row[0] === 'number'
        ? row[0] > 1e12
          ? row[0]
          : row[0] * 1000
        : Date.parse(String(row[0]));
    const close = Number(row[4]);
    const volume = Number(row[5] ?? 0);
    if (!Number.isFinite(ms) || !(close > 0)) continue;
    const at = Math.floor(ms / MINUTE) * MINUTE;
    if (at < start || at + MINUTE > end) continue;
    byMinute.set(at, {
      at,
      close,
      vol: Number.isFinite(volume) && volume > 0 ? volume : 0,
    });
  }

  const sorted = Array.from(byMinute.values()).sort((a, b) => a.at - b.at);
  let cumVol = 0;
  return sorted.map((c) => {
    cumVol += c.vol;
    return { at: c.at, close: c.close, oi: cumVol };
  });
}

export async function fetchSpotSeries(
  symbol: string,
  sessionDate: string,
  prevClose: number | null,
  signal?: AbortSignal,
): Promise<FuturesSeries | null> {
  const key = spotInstrumentKey(symbol);
  if (!key) return null;

  let res = await fetchIntradayCandles(key, '1minute', signal);
  let candles = res.ok ? mapSpotCandles(res.candles, sessionDate) : [];

  // Weekend / closed market fallback
  if (candles.length < 2) {
    res = await fetchHistoryCandles(key, '1minute', sessionDate, sessionDate, signal);
    if (res.ok) candles = mapSpotCandles(res.candles, sessionDate);
  }

  if (!candles.length) return null;

  const basePrice = prevClose && prevClose > 0 ? prevClose : candles[0].close;
  return {
    symbol,
    contractDate: sessionDate,
    months: [sessionDate],
    prevClose: basePrice,
    prevOi: 0,
    candles,
  };
}