import { TRACKED_INDICES, TRACKED_STOCKS } from '@/data/instruments';
import { marketParts } from '@/lib/marketSession';
import { fetchHistoryCandles, fetchIntradayCandles } from '@/services/candleApi';
import type { FuturesSeries } from '../options-scanner/futuresModel';
import { sessionEndOf } from './marketFlowModel';

const MINUTE = 60_000;
const DAY_MS = 86_400_000;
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

function shiftYmd(ymd: string, deltaDays: number): string {
  const ms = Date.parse(`${ymd}T12:00:00+05:30`);
  if (!Number.isFinite(ms)) return ymd;
  return marketParts(ms + deltaDays * DAY_MS).dateKey;
}

function mapSpotCandles(
  raw: unknown[],
  sessionDate: string,
): Array<{ at: number; close: number; oi: number }> {
  if (!Array.isArray(raw) || raw.length === 0) return [];

  // Group valid candles by IST dateKey
  const byDay = new Map<string, Map<number, { at: number; close: number; vol: number }>>();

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
    const parts = marketParts(at);
    if (parts.minuteOfDay < OPEN_MINUTE || parts.minuteOfDay > 15 * 60 + 30) continue;

    let dayMap = byDay.get(parts.dateKey);
    if (!dayMap) {
      dayMap = new Map();
      byDay.set(parts.dateKey, dayMap);
    }
    dayMap.set(at, {
      at,
      close,
      vol: Number.isFinite(volume) && volume > 0 ? volume : 0,
    });
  }

  if (byDay.size === 0) return [];

  // Prefer exact sessionDate; otherwise take the latest trading day present
  let pickedDate = sessionDate;
  let picked = byDay.get(sessionDate);
  if (!picked || picked.size < 2) {
    const dates = Array.from(byDay.keys()).sort();
    for (let i = dates.length - 1; i >= 0; i--) {
      const candidate = byDay.get(dates[i]);
      if (candidate && candidate.size >= 2) {
        pickedDate = dates[i];
        picked = candidate;
        break;
      }
    }
  }
  if (!picked || picked.size < 2) return [];

  const pickedMidnight = Date.parse(`${pickedDate}T00:00:00+05:30`);
  const sessionMidnight = Date.parse(`${sessionDate}T00:00:00+05:30`);
  const shiftMs =
    pickedDate !== sessionDate && Number.isFinite(pickedMidnight) && Number.isFinite(sessionMidnight)
      ? sessionMidnight - pickedMidnight
      : 0;

  const end = sessionEndOf(sessionDate);
  const sorted = Array.from(picked.values()).sort((a, b) => a.at - b.at);
  let cumVol = 0;
  const out: Array<{ at: number; close: number; oi: number }> = [];

  for (const c of sorted) {
    const at = c.at + shiftMs;
    if (at + MINUTE > end) continue;
    cumVol += c.vol;
    out.push({ at, close: c.close, oi: cumVol });
  }
  return out;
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

  // Weekend / off-market fallback: fetch 7-day range like NovaQuantChart
  if (candles.length < 2) {
    const fromDate = shiftYmd(sessionDate, -7);
    res = await fetchHistoryCandles(key, '1minute', sessionDate, fromDate, signal);
    if (res.ok) candles = mapSpotCandles(res.candles, sessionDate);
  }

  // Fallback against real IST today if market.date differs from broker calendar
  if (candles.length < 2) {
    const todayIst = marketParts(Date.now()).dateKey;
    if (todayIst !== sessionDate) {
      res = await fetchHistoryCandles(key, '1minute', todayIst, shiftYmd(todayIst, -7), signal);
      if (res.ok) candles = mapSpotCandles(res.candles, sessionDate);
    }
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