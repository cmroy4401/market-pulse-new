// src/DATA_HUB/OPTION_CHAIN_PARSER.ts

import type {
  ContractSide,
  RawContractTuple,
  RawMarketFilePayload,
  RawMarketSeriesPayload,
  ParsedContractQuote,
  ParsedContractSeries,
  ParsedMarketFile,
} from './OPTION_CHAIN_TYPES';

/**
 * ============================================================================
 * OPTION CHAIN SCHEMA-1 PURE PARSER & TUPLE DECOMPRESSOR
 * Single Responsibility: Raw Backend JSON -> Clean Sanitized Model.
 * Zero UI, Zero Network Calls, Zero Fake Fallbacks.
 * ============================================================================
 */

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const EXPIRY_CUTOFF_MINUTES_IST = 15 * 60 + 30; // 15:30 IST Market Close

/**
 * Robust numeric parser that handles both direct numbers and vendor string numbers ("150.5").
 */
function parseFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  if (typeof val === 'string' && val.trim().length > 0) {
    const num = Number(val);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

/**
 * Calculates current minute of day in Indian Standard Time (UTC+05:30).
 */
export function getIstMinuteOfDay(epochMs: number): number {
  const istOffsetMs = 330 * 60_000;
  const istDate = new Date(epochMs + istOffsetMs);
  return istDate.getUTCHours() * 60 + istDate.getUTCMinutes();
}

/**
 * Expiry Settlement Guard: Checks if contract expired today and has already settled past 15:30 IST.
 */
export function isLiveExpiry(marketDate: string, expiry: string, atMs: number): boolean {
  if (expiry < marketDate) return false;
  if (expiry > marketDate) return true;
  return getIstMinuteOfDay(atMs) < EXPIRY_CUTOFF_MINUTES_IST;
}

/**
 * Bid-Ask Spread Sanitizer:
 * Discards inverted books (ask < bid) and avoids division by zero.
 */
export function computeSpreadPct(bid: number, ask: number): number | null {
  if (bid <= 0 || ask <= 0 || ask < bid) {
    return null;
  }
  const mid = (bid + ask) / 2;
  return mid > 0 ? Number((((ask - bid) / mid) * 100).toFixed(2)) : null;
}

/**
 * Schema-1 Raw Tuple Decompressor:
 * Handles 17-element or 18-element compact arrays:
 * [0] strike, [1] side (0=CE, 1=PE), [2] ltp, [3] prevClose, [4] oi, [5] prevOi,
 * [6] volume, [7] prevVolumeLots, [8] avgPrice, [9] iv, [10] bid, [11] ask,
 * [12] bidQty, [13] askQty, [14] dayHigh, [15] dayLow, [16] lastTradeAt, [17] delta (optional)
 */
export function parseContractTuple(row: unknown): ParsedContractQuote | null {
  if (!Array.isArray(row) || row.length < 17) {
    return null;
  }

  const strike = parseFiniteNumber(row[0]);
  const sideFlag = parseFiniteNumber(row[1]);
  const ltp = parseFiniteNumber(row[2]);
  const oi = parseFiniteNumber(row[4]);
  const volume = parseFiniteNumber(row[6]);

  // Essential fields must be valid numbers (Zero fake assumptions)
  if (strike === null || strike <= 0) return null;
  if (sideFlag !== 0 && sideFlag !== 1) return null;
  if (ltp === null || oi === null || volume === null) return null;

  const prevClose = parseFiniteNumber(row[3]);
  const prevOi = parseFiniteNumber(row[5]);
  const prevVolumeLots = parseFiniteNumber(row[7]);
  const avgPrice = parseFiniteNumber(row[8]) ?? 0;
  const iv = parseFiniteNumber(row[9]);

  const rawBid = parseFiniteNumber(row[10]) ?? 0;
  const rawAsk = parseFiniteNumber(row[11]) ?? 0;
  const validBid = rawBid >= 0 ? rawBid : 0;
  const validAsk = rawAsk >= 0 ? rawAsk : 0;

  const validBidQty = Math.max(0, parseFiniteNumber(row[12]) ?? 0);
  const validAskQty = Math.max(0, parseFiniteNumber(row[13]) ?? 0);

  const dayHigh = parseFiniteNumber(row[14]);
  const dayLow = parseFiniteNumber(row[15]);
  const lastTradeAt = parseFiniteNumber(row[16]);
  const rawDelta = row.length > 17 ? parseFiniteNumber(row[17]) : null;

  const side: ContractSide = sideFlag === 0 ? 'CE' : 'PE';

  // Normalize Delta to positive magnitude (0.0 to 1.05)
  const realDelta =
    rawDelta !== null && Math.abs(rawDelta) <= 1.05
      ? Number(Math.abs(rawDelta).toFixed(3))
      : null;

  // Real Implied Volatility
  const realIv = iv !== null && iv > 0 ? Number(iv.toFixed(2)) : null;

  return {
    strike,
    side,
    ltp: Math.max(0, ltp),
    prevClose: prevClose !== null && prevClose > 0 ? prevClose : null,
    oi: Math.max(0, oi),
    prevOi: prevOi !== null && prevOi >= 0 ? prevOi : null,
    volume: Math.max(0, volume),
    prevVolumeLots: prevVolumeLots !== null && prevVolumeLots >= 0 ? prevVolumeLots : null,
    avgPrice: Math.max(0, avgPrice),
    iv: realIv,
    bid: validBid,
    ask: validAsk,
    bidQty: validBidQty,
    askQty: validAskQty,
    spreadPct: computeSpreadPct(validBid, validAsk),
    dayHigh: dayHigh !== null && dayHigh > 0 ? dayHigh : null,
    dayLow: dayLow !== null && dayLow > 0 ? dayLow : null,
    lastTradeAt: lastTradeAt !== null && lastTradeAt > 0 ? lastTradeAt : null,
    delta: realDelta,
    isTradeable: volume > 0 && ltp > 0,
  };
}

/**
 * Parses a single contract series payload for one underlying and expiry date.
 */
export function parseContractSeries(
  seriesPayload: RawMarketSeriesPayload,
  marketDate: string
): ParsedContractSeries | null {
  if (!seriesPayload || typeof seriesPayload !== 'object') return null;

  const symbol = String(seriesPayload.s || '').toUpperCase().trim();
  const kind = seriesPayload.k;
  const expiry = String(seriesPayload.e || '').trim();

  if (!symbol || (kind !== 'index' && kind !== 'stock')) return null;
  if (!DATE_REGEX.test(expiry)) return null;

  const lot = parseFiniteNumber(seriesPayload.lot);
  const at = parseFiniteNumber(seriesPayload.t);
  const spot = parseFiniteNumber(seriesPayload.sp);

  if (lot === null || at === null || spot === null || spot <= 0) return null;
  if (!Array.isArray(seriesPayload.r)) return null;

  const activeQuotes: ParsedContractQuote[] = [];
  const strikeSet = new Set<number>();

  for (let i = 0; i < seriesPayload.r.length; i++) {
    const quote = parseContractTuple(seriesPayload.r[i]);
    if (quote) {
      activeQuotes.push(quote);
      strikeSet.add(quote.strike);
    }
  }

  const idleQuotes: ParsedContractQuote[] = [];
  if (Array.isArray(seriesPayload.z)) {
    for (let i = 0; i < seriesPayload.z.length; i++) {
      const quote = parseContractTuple(seriesPayload.z[i]);
      if (quote) {
        idleQuotes.push(quote);
        strikeSet.add(quote.strike);
      }
    }
  }

  const sortedStrikes = Array.from(strikeSet).sort((a, b) => a - b);
  const isLive = isLiveExpiry(marketDate, expiry, at);
  const prevClose = parseFiniteNumber(seriesPayload.pc);
  const atm = parseFiniteNumber(seriesPayload.atm);
  const tapeTime = parseFiniteNumber(seriesPayload.tp);

  return {
    symbol,
    kind,
    expiry,
    lot: Math.max(1, Math.round(lot)),
    lotSource: seriesPayload.ls === 'api' ? 'api' : 'catalogue',
    at,
    spot,
    spotPrevClose: prevClose !== null && prevClose > 0 ? prevClose : null,
    atm: atm !== null && atm > 0 ? atm : null,
    isLive,
    quotes: activeQuotes,
    idleQuotes,
    strikeMap: new Map(), // Handled strictly in STRIKE_MATRIX_INDEXER (File 12)
    strikes: sortedStrikes,
    tapeTime: tapeTime !== null && tapeTime > 0 ? tapeTime : null,
  };
}

/**
 * Main Root Parser: Parses full `/api/market` response into clean memory model.
 */
export function parseMarketFile(rawBody: unknown): ParsedMarketFile | null {
  if (!rawBody || typeof rawBody !== 'object') return null;
  const payload = rawBody as RawMarketFilePayload;

  const at = parseFiniteNumber(payload.t);
  if (payload.schema !== 1 || at === null || typeof payload.date !== 'string') {
    return null;
  }
  if (!DATE_REGEX.test(payload.date) || !Array.isArray(payload.series)) {
    return null;
  }

  const parsedSeriesList: ParsedContractSeries[] = [];
  for (let i = 0; i < payload.series.length; i++) {
    const series = parseContractSeries(payload.series[i], payload.date);
    if (series) {
      parsedSeriesList.push(series);
    }
  }

  // Parse baseline snapshot timestamps (5m, 15m, 30m, 1h lookbacks)
  const minutesList: Array<[string, number]> = [];
  if (Array.isArray(payload.minutes)) {
    for (let i = 0; i < payload.minutes.length; i++) {
      const entry = payload.minutes[i];
      if (Array.isArray(entry) && typeof entry[0] === 'string') {
        const timeMs = parseFiniteNumber(entry[1]);
        if (timeMs !== null) {
          minutesList.push([entry[0], timeMs]);
        }
      }
    }
    minutesList.sort((a, b) => a[1] - b[1]);
  }

  // Parse Symbol Expiry Ladders
  const ladders: Record<string, string[]> = {};
  if (payload.ladders && typeof payload.ladders === 'object') {
    for (const [sym, dates] of Object.entries(payload.ladders)) {
      if (Array.isArray(dates) && dates.length > 0) {
        ladders[sym.toUpperCase().trim()] = dates
          .filter((d) => typeof d === 'string' && DATE_REGEX.test(d))
          .sort();
      }
    }
  }

  return {
    at,
    date: payload.date,
    series: parsedSeriesList,
    minutes: minutesList,
    ...(Object.keys(ladders).length > 0 ? { ladders } : {}),
  };
}

/**
 * Baseline Time Matcher:
 * Finds the closest snapshot within safety tolerance for lookback comparisons.
 */
export function pickBaselineMinute(
  market: ParsedMarketFile,
  minutesAgo: number,
  toleranceMs = 150_000
): { minute: string; at: number } | null {
  const targetMs = market.at - minutesAgo * 60_000;
  let best: [string, number] | null = null;

  for (let i = 0; i < market.minutes.length; i++) {
    const entry = market.minutes[i];
    if (entry[1] >= market.at) continue;
    if (!best || Math.abs(entry[1] - targetMs) < Math.abs(best[1] - targetMs)) {
      best = entry;
    }
  }

  if (!best || Math.abs(best[1] - targetMs) > toleranceMs) return null;
  return { minute: best[0], at: best[1] };
}