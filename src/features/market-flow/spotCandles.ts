// Wired to SHARED_LIB and marketTabBridge (Step 10 Market Tab bridge).
import { isTradingDay, marketParts } from '@/SHARED_LIB';
import type { FuturesSeries } from '../options-scanner/futuresModel';
import { sessionEndOf } from './marketFlowModel';
import {
  MARKET_OPEN_MINUTE,
  fetchTabHistoryCandles,
  fetchTabIntradayCandles,
  isMarketSessionTime,
  marketCloseMinuteFor,
  resolveMarketTabInstrumentKey,
} from './marketTabBridge';

const MINUTE = 60_000;
const DAY_MS = 86_400_000;

export function spotInstrumentKey(symbol: string): string | null {
  return resolveMarketTabInstrumentKey(symbol);
}

function shiftYmd(ymd: string, deltaDays: number): string {
  const ms = Date.parse(`${ymd}T12:00:00+05:30`);
  if (!Number.isFinite(ms)) return ymd;
  return marketParts(ms + deltaDays * DAY_MS).dateKey;
}

function mapSpotCandles(
  raw: unknown[],
  sessionDate: string,
  allowShiftFallback: boolean,
): Array<{ at: number; close: number; oi: number }> {
  if (!Array.isArray(raw) || raw.length === 0) return [];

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
    const closeMinute = marketCloseMinuteFor(at);
    if (parts.minuteOfDay < MARKET_OPEN_MINUTE || parts.minuteOfDay > closeMinute) continue;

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

  let pickedDate = sessionDate;
  let picked = byDay.get(sessionDate);
  if ((!picked || picked.size < 2) && allowShiftFallback) {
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

  const now = Date.now();
  const nowParts = marketParts(now);
  const todayIst = nowParts.dateKey;
  const isTodayActiveOrEnded =
    sessionDate === todayIst && isTradingDay(todayIst) && nowParts.minuteOfDay >= MARKET_OPEN_MINUTE;
  const allowShiftFallback = !isTodayActiveOrEnded;

  let candles: Array<{ at: number; close: number; oi: number }> = [];

  if (isMarketSessionTime(now) || isTodayActiveOrEnded) {
    const res = await fetchTabIntradayCandles(symbol, signal);
    if (res.ok) candles = mapSpotCandles(res.candles, sessionDate, false);
  }

  if (candles.length < 2) {
    const fromDate = shiftYmd(sessionDate, -7);
    const res = await fetchTabHistoryCandles(symbol, sessionDate, fromDate, signal);
    if (res.ok) candles = mapSpotCandles(res.candles, sessionDate, allowShiftFallback);
  }

  if (candles.length < 2 && todayIst !== sessionDate) {
    const res = await fetchTabHistoryCandles(symbol, todayIst, shiftYmd(todayIst, -7), signal);
    if (res.ok) candles = mapSpotCandles(res.candles, sessionDate, allowShiftFallback);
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