// src/DATA_HUB/OPTION_CHAIN_PARSER.ts

import { resolveIndexSymbol } from './MASTER_INDICES';
import { resolveStockSymbol } from './MASTER_STOCKS';
import type {
  ContractSide,
  RawMarketFilePayload,
  RawMarketSeriesPayload,
  ParsedContractQuote,
  ParsedContractSeries,
  ParsedMarketFile,
} from './OPTION_CHAIN_TYPES';

/**
 * ============================================================================
 * OPTION CHAIN SCHEMA-1 PURE PARSER & TUPLE DECOMPRESSOR
 * Single Responsibility: Raw /api/market Schema-1 JSON -> Clean Sanitized Model.
 * Zero UI, Zero Network Fetch, Zero Fake Fallbacks, Strict TypeScript.
 * ============================================================================
 */

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const IST_OFFSET_MS = 330 * 60_000;
const CAS_EFFECTIVE_DATE = '2026-08-03';
const LEGACY_CLOSE_MINUTES_IST = 15 * 60 + 30; // 15:30 IST
const CAS_CLOSE_MINUTES_IST = 15 * 60 + 40;    // 15:40 IST (NSE CAS derivatives close)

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

function canonicalizeSymbol(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return (
    resolveIndexSymbol(trimmed) ??
    resolveStockSymbol(trimmed) ??
    trimmed.toUpperCase()
  );
}

function compareStrikeThenSide(
  a: ParsedContractQuote,
  b: ParsedContractQuote
): number {
  if (a.strike !== b.strike) return a.strike - b.strike;
  if (a.side === b.side) return 0;
  return a.side === 'CE' ? -1 : 1;
}

/**
 * Calculates minute of day in Indian Standard Time (UTC+05:30).
 */
export function getIstMinuteOfDay(epochMs: number): number {
  const istDate = new Date(epochMs + IST_OFFSET_MS);
  return istDate.getUTCHours() * 60 + istDate.getUTCMinutes();
}

/**
 * CAS-Aware Expiry Settlement Guard:
 * Matches NSE's 15:40 IST derivatives close from 2026-08-03 onward (15:30 prior).
 */
export function isLiveExpiry(
  marketDate: string,
  expiry: string,
  atMs: number
): boolean {
  if (expiry < marketDate) return false;
  if (expiry > marketDate) return true;
  const closeMinutes =
    marketDate >= CAS_EFFECTIVE_DATE
      ? CAS_CLOSE_MINUTES_IST
      : LEGACY_CLOSE_MINUTES_IST;
  return getIstMinuteOfDay(atMs) <= closeMinutes;
}

/**
 * Bid-Ask Spread Sanitizer:
 * Discards inverted books (ask < bid) and prevents division by zero.
 */
export function computeSpreadPct(bid: number, ask: number): number | null {
  if (!(bid > 0) || !(ask > 0) || ask < bid) {
    return null;
  }
  const mid = (bid + ask) / 2;
  return mid > 0 ? Number((((ask - bid) / mid) * 100).toFixed(2)) : null;
}

/**
 * Schema-1 Raw Tuple Decompressor:
 * Handles 17-element and 18-element compact contract arrays.
 * Preserves signed Option Delta (+CE / -PE) for GEX & Delta-neutral analytics.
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

  if (strike === null || !(strike > 0)) return null;
  if (sideFlag !== 0 && sideFlag !== 1) return null;
  if (
    ltp === null ||
    ltp < 0 ||
    oi === null ||
    oi < 0 ||
    volume === null ||
    volume < 0
  ) {
    return null;
  }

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
  const rawLastTrade = parseFiniteNumber(row[16]);
  const rawDelta = row.length > 17 ? parseFiniteNumber(row[17]) : null;

  const side: ContractSide = sideFlag === 0 ? 'CE' : 'PE';

  let realDelta: number | null = null;
  if (rawDelta !== null && Math.abs(rawDelta) <= 1.05) {
    const rounded = Number(rawDelta.toFixed(3));
    realDelta = Object.is(rounded, -0) ? 0 : rounded;
  }

  const realIv = iv !== null && iv > 0 ? Number(iv.toFixed(2)) : null;

  const lastTradeAt =
    rawLastTrade !== null && rawLastTrade > 0
      ? rawLastTrade > 1e12
        ? rawLastTrade
        : rawLastTrade * 1000
      : null;

  return {
    strike,
    side,
    ltp,
    prevClose: prevClose !== null && prevClose > 0 ? prevClose : null,
    oi,
    prevOi: prevOi !== null && prevOi >= 0 ? prevOi : null,
    volume,
    prevVolumeLots:
      prevVolumeLots !== null && prevVolumeLots >= 0 ? prevVolumeLots : null,
    avgPrice: Math.max(0, avgPrice),
    iv: realIv,
    bid: validBid,
    ask: validAsk,
    bidQty: validBidQty,
    askQty: validAskQty,
    spreadPct: computeSpreadPct(validBid, validAsk),
    dayHigh: dayHigh !== null && dayHigh > 0 ? dayHigh : null,
    dayLow: dayLow !== null && dayLow > 0 ? dayLow : null,
    lastTradeAt,
    delta: realDelta,
    isTradeable: volume > 0 && ltp > 0,
  };
}

/**
 * Parses a single Schema-1 series payload for one underlying and expiry date.
 */
export function parseContractSeries(
  seriesPayload: RawMarketSeriesPayload,
  marketDate: string
): ParsedContractSeries | null {
  if (!seriesPayload || typeof seriesPayload !== 'object') return null;

  const symbol = canonicalizeSymbol(String(seriesPayload.s || ''));
  const kind = seriesPayload.k;
  const expiry = String(seriesPayload.e || '').trim();

  if (!symbol || (kind !== 'index' && kind !== 'stock')) return null;
  if (!DATE_REGEX.test(expiry)) return null;

  const lot = parseFiniteNumber(seriesPayload.lot);
  const at = parseFiniteNumber(seriesPayload.t);
  const spot = parseFiniteNumber(seriesPayload.sp);

  if (lot === null || at === null || spot === null || !(spot > 0)) return null;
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
  activeQuotes.sort(compareStrikeThenSide);

  const idleQuotes: ParsedContractQuote[] = [];
  if (Array.isArray(seriesPayload.z)) {
    for (let i = 0; i < seriesPayload.z.length; i++) {
      const quote = parseContractTuple(seriesPayload.z[i]);
      if (quote) {
        idleQuotes.push(quote);
        strikeSet.add(quote.strike);
      }
    }
    idleQuotes.sort(compareStrikeThenSide);
  }

  let listedStrikes: number[] | undefined;
  if (Array.isArray(seriesPayload.ks) && seriesPayload.ks.length > 0) {
    const listedSet = new Set<number>();
    for (let i = 0; i < seriesPayload.ks.length; i++) {
      const k = parseFiniteNumber(seriesPayload.ks[i]);
      if (k !== null && k > 0) {
        listedSet.add(k);
        strikeSet.add(k);
      }
    }
    if (listedSet.size > 0) {
      listedStrikes = Array.from(listedSet).sort((a, b) => a - b);
    }
  }

  const sortedStrikes = Array.from(strikeSet).sort((a, b) => a - b);
  const isLive = isLiveExpiry(marketDate, expiry, at);
  const prevClose = parseFiniteNumber(seriesPayload.pc);
  const atm = parseFiniteNumber(seriesPayload.atm);
  const rawTape = parseFiniteNumber(seriesPayload.tp);
  const tapeTime =
    rawTape !== null && rawTape > 0
      ? rawTape > 1e12
        ? rawTape
        : rawTape * 1000
      : null;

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
    strikeMap: new Map(), // Populated in O(1) by STRIKE_MATRIX_INDEXER
    strikes: sortedStrikes,
    ...(listedStrikes ? { listedStrikes } : {}),
    tapeTime,
  };
}

/**
 * Main Root Parser: Parses full `/api/market` Schema-1 payload into clean memory model.
 */
export function parseMarketFile(rawBody: unknown): ParsedMarketFile | null {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return null;
  }
  const payload = rawBody as Partial<RawMarketFilePayload>;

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

  const ladders: Record<string, string[]> = {};
  if (
    payload.ladders &&
    typeof payload.ladders === 'object' &&
    !Array.isArray(payload.ladders)
  ) {
    for (const [rawSym, dates] of Object.entries(payload.ladders)) {
      const sym = canonicalizeSymbol(rawSym);
      if (sym && Array.isArray(dates) && dates.length > 0) {
        const validDates = Array.from(
          new Set(
            dates.filter(
              (d): d is string => typeof d === 'string' && DATE_REGEX.test(d)
            )
          )
        ).sort();
        if (validDates.length > 0) {
          ladders[sym] = validDates;
        }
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
 * Finds the closest historical snapshot within safety tolerance for lookbacks.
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