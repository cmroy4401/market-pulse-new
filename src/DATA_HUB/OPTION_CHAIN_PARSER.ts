// src/DATA_HUB/OPTION_CHAIN_PARSER.ts

import { resolveIndexSymbol } from './MASTER_INDICES';
import { resolveStockSymbol } from './MASTER_STOCKS';
import { universeStore } from './UNIVERSE_STORE';

import {
  getIstMinuteOfDay as getSessionIstMinuteOfDay,
  isExpirySettled,
  marketCloseMinuteFor,
} from '../SHARED_LIB/SESSION';

import {
  CONTRACT_TUPLE_INDEX,
  type ContractSide,
  type InstrumentKind,
  type RawMarketFilePayload,
  type RawMarketSeriesPayload,
  type ParsedContractQuote,
  type ParsedContractSeries,
  type ParsedMarketFile,
} from './OPTION_CHAIN_TYPES';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value: string): boolean {
  if (!DATE_REGEX.test(value)) {
    return false;
  }

  const parsed = new Date(`${value}T00:00:00.000Z`);

  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function parseFiniteNumber(
  value: unknown
): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  if (
    typeof value === 'string' &&
    value.trim().length > 0
  ) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function normalizeEpochMs(
  raw: number | null
): number | null {
  if (raw === null || !(raw > 0)) {
    return null;
  }

  return raw > 1e12
    ? Math.round(raw)
    : Math.round(raw * 1000);
}

function canonicalizeSymbol(raw: string): string {
  const trimmed = raw.trim();

  if (!trimmed) {
    return '';
  }

  return (
    universeStore.getInstrument(trimmed)?.symbol ??
    resolveIndexSymbol(trimmed) ??
    resolveStockSymbol(trimmed) ??
    trimmed.toUpperCase()
  );
}

function compareStrikeThenSide(
  a: ParsedContractQuote,
  b: ParsedContractQuote
): number {
  if (a.strike !== b.strike) {
    return a.strike - b.strike;
  }

  if (a.side === b.side) {
    return 0;
  }

  return a.side === 'CE' ? -1 : 1;
}

export function getIstMinuteOfDay(
  epochMs: number
): number {
  return getSessionIstMinuteOfDay(epochMs);
}

/**
 * Determine whether an expiry is live at the provided snapshot time.
 * Session and settlement rules are delegated to SHARED_LIB/SESSION.
 */
export function isLiveExpiry(
  marketDate: string,
  expiry: string,
  atMs: number,
  kind?: InstrumentKind
): boolean {
  if (
    !validDate(expiry) ||
    !validDate(marketDate) ||
    !Number.isFinite(atMs) ||
    atMs <= 0
  ) {
    return false;
  }

  if (expiry < marketDate) {
    return false;
  }

  const isIndex = kind === 'index';

  if (expiry > marketDate) {
    return !isExpirySettled(expiry, atMs, { isIndex });
  }

  const closeMinutes = marketCloseMinuteFor(
    atMs,
    { isIndex }
  );

  return getSessionIstMinuteOfDay(atMs) <= closeMinutes;
}

/**
 * Return spread as percentage of mid-price.
 * A missing, zero or inverted book has no valid spread.
 */
export function computeSpreadPct(
  bid: number,
  ask: number
): number | null {
  if (
    !(bid > 0) ||
    !(ask > 0) ||
    ask < bid
  ) {
    return null;
  }

  const mid = (bid + ask) / 2;

  return mid > 0
    ? Number((((ask - bid) / mid) * 100).toFixed(2))
    : null;
}

/**
 * Parse one schema-1 contract tuple.
 *
 * Preserve a valid strike and side even when LTP, OI or volume is missing.
 * Missing or invalid market values remain null; a genuine zero stays zero.
 * Consumers must handle the nullable contract before this parser is deployed.
 */
export function parseContractTuple(
  row: unknown
): ParsedContractQuote | null {
  if (
    !Array.isArray(row) ||
    row.length < CONTRACT_TUPLE_INDEX.MIN_LENGTH
  ) {
    return null;
  }

  const strike = parseFiniteNumber(
    row[CONTRACT_TUPLE_INDEX.STRIKE]
  );

  const sideFlag = parseFiniteNumber(
    row[CONTRACT_TUPLE_INDEX.SIDE]
  );

  const rawLtp = parseFiniteNumber(
    row[CONTRACT_TUPLE_INDEX.LTP]
  );

  const rawOi = parseFiniteNumber(
    row[CONTRACT_TUPLE_INDEX.OI]
  );

  const rawVolume = parseFiniteNumber(
    row[CONTRACT_TUPLE_INDEX.VOLUME]
  );

  // A negative or missing field is unavailable, not a fabricated zero.
  const ltp = rawLtp !== null && rawLtp >= 0 ? rawLtp : null;
  const oi = rawOi !== null && rawOi >= 0 ? rawOi : null;
  const volume = rawVolume !== null && rawVolume >= 0 ? rawVolume : null;

  if (strike === null || !(strike > 0)) {
    return null;
  }

  if (sideFlag !== 0 && sideFlag !== 1) {
    return null;
  }

  const prevClose = parseFiniteNumber(
    row[CONTRACT_TUPLE_INDEX.PREV_CLOSE]
  );

  const rawPrevOi = parseFiniteNumber(
    row[CONTRACT_TUPLE_INDEX.PREV_OI]
  );

  const prevOi =
    rawPrevOi !== null && rawPrevOi >= 0
      ? rawPrevOi
      : null;

  const oiChange =
    oi !== null && prevOi !== null
      ? oi - prevOi
      : null;

  const oiChangePct =
    prevOi !== null &&
    prevOi > 0 &&
    oiChange !== null
      ? Number(((oiChange / prevOi) * 100).toFixed(2))
      : null;

  const prevVolumeLots = parseFiniteNumber(
    row[CONTRACT_TUPLE_INDEX.PREV_VOLUME_LOTS]
  );

  const avgPrice =
    parseFiniteNumber(
      row[CONTRACT_TUPLE_INDEX.AVG_PRICE]
    ) ?? 0;

  const iv = parseFiniteNumber(
    row[CONTRACT_TUPLE_INDEX.IV]
  );

  const rawBid =
    parseFiniteNumber(
      row[CONTRACT_TUPLE_INDEX.BID]
    ) ?? 0;

  const rawAsk =
    parseFiniteNumber(
      row[CONTRACT_TUPLE_INDEX.ASK]
    ) ?? 0;

  const validBid = rawBid >= 0 ? rawBid : 0;
  const validAsk = rawAsk >= 0 ? rawAsk : 0;

  const validBidQty = Math.max(
    0,
    parseFiniteNumber(
      row[CONTRACT_TUPLE_INDEX.BID_QTY]
    ) ?? 0
  );

  const validAskQty = Math.max(
    0,
    parseFiniteNumber(
      row[CONTRACT_TUPLE_INDEX.ASK_QTY]
    ) ?? 0
  );

  const dayHigh = parseFiniteNumber(
    row[CONTRACT_TUPLE_INDEX.DAY_HIGH]
  );

  const dayLow = parseFiniteNumber(
    row[CONTRACT_TUPLE_INDEX.DAY_LOW]
  );

  const lastTradeAt = normalizeEpochMs(
    parseFiniteNumber(
      row[CONTRACT_TUPLE_INDEX.LAST_TRADE_AT]
    )
  );

  const rawDelta =
    row.length > CONTRACT_TUPLE_INDEX.DELTA
      ? parseFiniteNumber(
          row[CONTRACT_TUPLE_INDEX.DELTA]
        )
      : null;

  const side: ContractSide =
    sideFlag === 0 ? 'CE' : 'PE';

  let realDelta: number | null = null;

  if (
    rawDelta !== null &&
    Math.abs(rawDelta) <= 1
  ) {
    const rounded = Number(rawDelta.toFixed(3));
    realDelta = Object.is(rounded, -0) ? 0 : rounded;
  }

  const realIv =
    iv !== null && iv > 0
      ? Number(iv.toFixed(2))
      : null;

  return {
    strike,
    side,
    ltp,

    prevClose:
      prevClose !== null && prevClose > 0
        ? prevClose
        : null,

    oi,
    prevOi,
    oiChange,
    oiChangePct,
    volume,

    prevVolumeLots:
      prevVolumeLots !== null && prevVolumeLots >= 0
        ? prevVolumeLots
        : null,

    avgPrice: Math.max(0, avgPrice),
    iv: realIv,

    bid: validBid,
    ask: validAsk,
    bidQty: validBidQty,
    askQty: validAskQty,

    spreadPct: computeSpreadPct(
      validBid,
      validAsk
    ),

    dayHigh:
      dayHigh !== null && dayHigh > 0
        ? dayHigh
        : null,

    dayLow:
      dayLow !== null && dayLow > 0
        ? dayLow
        : null,

    lastTradeAt,
    delta: realDelta,
    isTradeable: volume !== null && volume > 0 && ltp !== null && ltp > 0,
  };
}

/**
 * Parse one underlying and expiry series.
 */
export function parseContractSeries(
  seriesPayload: RawMarketSeriesPayload,
  marketDate: string
): ParsedContractSeries | null {
  if (
    !seriesPayload ||
    typeof seriesPayload !== 'object'
  ) {
    return null;
  }

  const symbol = canonicalizeSymbol(
    String(seriesPayload.s || '')
  );

  const kind = seriesPayload.k;
  const expiry = String(seriesPayload.e || '').trim();

  if (
    !symbol ||
    (kind !== 'index' && kind !== 'stock')
  ) {
    return null;
  }

  if (
    !validDate(expiry) ||
    !validDate(marketDate)
  ) {
    return null;
  }

  const lot = parseFiniteNumber(seriesPayload.lot);

  const at = normalizeEpochMs(
    parseFiniteNumber(seriesPayload.t)
  );

  const spot = parseFiniteNumber(seriesPayload.sp);

  if (
    lot === null ||
    !Number.isSafeInteger(lot) ||
    lot <= 0 ||
    at === null ||
    spot === null ||
    !(spot > 0)
  ) {
    return null;
  }

  if (!Array.isArray(seriesPayload.r)) {
    return null;
  }

  const activeQuotes: ParsedContractQuote[] = [];
  const strikeSet = new Set<number>();

  for (const row of seriesPayload.r) {
    const quote = parseContractTuple(row);

    if (quote) {
      activeQuotes.push(quote);
      strikeSet.add(quote.strike);
    }
  }

  activeQuotes.sort(compareStrikeThenSide);

  const idleQuotes: ParsedContractQuote[] = [];

  if (Array.isArray(seriesPayload.z)) {
    for (const row of seriesPayload.z) {
      const quote = parseContractTuple(row);

      if (quote) {
        idleQuotes.push(quote);
        strikeSet.add(quote.strike);
      }
    }

    idleQuotes.sort(compareStrikeThenSide);
  }

  let listedStrikes: number[] | undefined;

  if (
    Array.isArray(seriesPayload.ks) &&
    seriesPayload.ks.length > 0
  ) {
    const listedSet = new Set<number>();

    for (const rawStrike of seriesPayload.ks) {
      const strike = parseFiniteNumber(rawStrike);

      if (strike !== null && strike > 0) {
        listedSet.add(strike);
        strikeSet.add(strike);
      }
    }

    if (listedSet.size > 0) {
      listedStrikes = Array.from(listedSet).sort(
        (a, b) => a - b
      );
    }
  }

  const sortedStrikes = Array.from(strikeSet).sort(
    (a, b) => a - b
  );

  const isLive = isLiveExpiry(
    marketDate,
    expiry,
    at,
    kind
  );

  const prevClose = parseFiniteNumber(seriesPayload.pc);
  const atm = parseFiniteNumber(seriesPayload.atm);

  const tapeTime = normalizeEpochMs(
    parseFiniteNumber(seriesPayload.tp)
  );

  return {
    symbol,
    kind,
    expiry,
    lot,

    lotSource:
      seriesPayload.ls === 'api'
        ? 'api'
        : 'catalogue',

    at,
    spot,

    spotPrevClose:
      prevClose !== null && prevClose > 0
        ? prevClose
        : null,

    atm:
      atm !== null && atm > 0
        ? atm
        : null,

    isLive,
    quotes: activeQuotes,
    idleQuotes,

    // Populated by STRIKE_MATRIX_INDEXER.
    strikeMap: new Map(),

    strikes: sortedStrikes,

    ...(listedStrikes
      ? { listedStrikes }
      : {}),

    tapeTime,
  };
}

/**
 * Parse the full /api/market schema-1 payload.
 */
export function parseMarketFile(
  rawBody: unknown
): ParsedMarketFile | null {
  if (
    !rawBody ||
    typeof rawBody !== 'object' ||
    Array.isArray(rawBody)
  ) {
    return null;
  }

  const payload =
    rawBody as Partial<RawMarketFilePayload>;

  const at = normalizeEpochMs(
    parseFiniteNumber(payload.t)
  );

  if (
    payload.schema !== 1 ||
    at === null ||
    typeof payload.date !== 'string'
  ) {
    return null;
  }

  if (
    !validDate(payload.date) ||
    !Array.isArray(payload.series)
  ) {
    return null;
  }

  const parsedSeriesList: ParsedContractSeries[] = [];

  for (const rawSeries of payload.series) {
    const series = parseContractSeries(
      rawSeries,
      payload.date
    );

    if (series) {
      parsedSeriesList.push(series);
    }
  }

  const minutesList: Array<[string, number]> = [];

  if (Array.isArray(payload.minutes)) {
    for (const entry of payload.minutes) {
      if (
        Array.isArray(entry) &&
        typeof entry[0] === 'string'
      ) {
        const timeMs = normalizeEpochMs(
          parseFiniteNumber(entry[1])
        );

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
    for (
      const [rawSymbol, dates] of
      Object.entries(payload.ladders)
    ) {
      const symbol = canonicalizeSymbol(rawSymbol);

      if (
        symbol &&
        Array.isArray(dates) &&
        dates.length > 0
      ) {
        const validDates = Array.from(
          new Set(
            dates.filter(
              (date): date is string =>
                typeof date === 'string' &&
                validDate(date)
            )
          )
        ).sort();

        if (validDates.length > 0) {
          ladders[symbol] = validDates;
        }
      }
    }
  }

  return {
    at,
    date: payload.date,
    series: parsedSeriesList,
    minutes: minutesList,

    ...(Object.keys(ladders).length > 0
      ? { ladders }
      : {}),
  };
}

/**
 * Find the closest earlier snapshot within a tolerance.
 */
export function pickBaselineMinute(
  market: ParsedMarketFile,
  minutesAgo: number,
  toleranceMs = 150_000
): { minute: string; at: number } | null {
  if (
    !Number.isFinite(minutesAgo) ||
    minutesAgo <= 0 ||
    !Number.isFinite(toleranceMs) ||
    toleranceMs < 0
  ) {
    return null;
  }

  const targetMs = market.at - minutesAgo * 60_000;
  let best: [string, number] | null = null;

  for (const entry of market.minutes) {
    if (entry[1] >= market.at) {
      continue;
    }

    if (
      !best ||
      Math.abs(entry[1] - targetMs) <
        Math.abs(best[1] - targetMs)
    ) {
      best = entry;
    }
  }

  if (
    !best ||
    Math.abs(best[1] - targetMs) > toleranceMs
  ) {
    return null;
  }

  return {
    minute: best[0],
    at: best[1],
  };
}