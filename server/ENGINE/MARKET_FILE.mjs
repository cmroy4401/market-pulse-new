// server/ENGINE/MARKET_FILE.mjs
/**
 * ============================================================================
 * FILE: server/ENGINE/MARKET_FILE.mjs — STEP 00 (FILE 07/18)
 * SPOT QUOTE CACHE, REAL ATM/ITM STORE, SCHEMA-1 ENCODER & SHA-256 SNAPSHOTS
 * ============================================================================
 *
 * Single Responsibility:
 *   Serve as the unified market-data normalization, Schema-1 wire encoding,
 *   and in-memory / disk snapshot engine:
 *     - Normalize spot quotes (100% spot-only, zero futures OI, zero fabricated
 *       prevClose/OHLC) and real ATM / 1-step ITM option premiums.
 *     - Provide the single source of truth for Schema-1 18-column option-chain
 *       tuple compression, O(log K) ATM strike detection, and snapshot validation.
 *     - Maintain dirty-cached wire JSON strings (getSnapshotJson, getQuotesJson,
 *       getAtmPremiumsJson) to eliminate repeated serialization CPU overhead.
 *     - Persist session snapshots via coalesced non-blocking atomic disk writes
 *       (fsync + rename) protected by SHA-256 content checksums and IST rollover.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (CONFIG, getIstDateKey)
 *              server/INSTRUMENTS_DATA.mjs (ALL_INSTRUMENTS,
 *                resolveInstrumentSymbol, subscribeCatalogue)
 *   - Exports: SCHEMA1_TUPLE_FIELDS, istDateKey, normalizeQuote,
 *              normalizeAtmPremium, marketSnapshot, encodeOptionTuple,
 *              encodeOptionSeries, validateSchema1Snapshot, createMarketCache
 *   - State:   Per-instance Maps (quotes, atmPremiums), allowedSymbols Set,
 *              IST sessionDate, revision/dirty flags, cached JSON strings,
 *              async disk-write coalescing queue, and optional catalogue
 *              auto-sync subscription.
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs, server/INSTRUMENTS_DATA.mjs
 *   - Used by: server/ENGINE/FLOW_ENGINE.mjs, server/ROUTES/QUOTES.mjs,
 *              server/ROUTES/STREAM.mjs, server/ROUTES/OPTIONS_ATM.mjs,
 *              server/ROUTES/MARKET.mjs, server/ROUTES/STATUS.mjs,
 *              server/INDEX.mjs
 * ============================================================================
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { CONFIG, getIstDateKey } from '../CONFIG.mjs';
import {
  ALL_INSTRUMENTS,
  resolveInstrumentSymbol,
  subscribeCatalogue,
} from '../INSTRUMENTS_DATA.mjs';

const CACHE_FORMAT_V3 = 'market-file-v3';
const CACHE_FORMAT_V2 = 'market-file-v2';
const DEFAULT_MAX_SNAPSHOT_BYTES = 5 * 1024 * 1024; // 5 MB safety cap
const DEFAULT_STALE_QUOTE_MS = 60_000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

/**
 * Exact 18-column index map for compressed Schema-1 option-chain tuples.
 * Matches frontend src/DATA_HUB/OPTION_CHAIN_TYPES.ts column-for-column.
 */
export const SCHEMA1_TUPLE_FIELDS = Object.freeze({
  STRIKE: 0,
  SIDE: 1,          // 0 = CE, 1 = PE
  LTP: 2,
  PREV_CLOSE: 3,
  OI: 4,
  PREV_OI: 5,
  VOLUME: 6,
  PREV_VOLUME: 7,
  AVG_PRICE: 8,
  IV: 9,
  BID: 10,
  ASK: 11,
  BID_QTY: 12,
  ASK_QTY: 13,
  DAY_HIGH: 14,
  DAY_LOW: 15,
  LAST_TRADE_AT: 16,
  DELTA: 17,
});

/**
 * @typedef {Object} SpotQuote
 * @property {string} symbol
 * @property {number} ltp
 * @property {number | null} open
 * @property {number | null} high
 * @property {number | null} low
 * @property {number | null} prevClose
 * @property {number | null} changePct
 * @property {number | null} changePts
 * @property {number | null} volume
 * @property {number} updatedAt
 * @property {number} [vwap]
 * @property {number} [avgVolume]
 * @property {number} [lastTradeAt]
 */

/**
 * @typedef {Object} AtmOptionPremium
 * @property {number} strike
 * @property {number | null} expiry
 * @property {string} ceKey
 * @property {string} peKey
 * @property {number | null} ceLtp
 * @property {number | null} peLtp
 * @property {number | null} ceBid
 * @property {number | null} ceAsk
 * @property {number | null} ceOi
 * @property {number | null} peBid
 * @property {number | null} peAsk
 * @property {number | null} peOi
 * @property {number | null} itmCeStrike
 * @property {string} itmCeKey
 * @property {number | null} itmCeLtp
 * @property {number | null} itmCeBid
 * @property {number | null} itmCeAsk
 * @property {number | null} itmCeOi
 * @property {number | null} itmPeStrike
 * @property {string} itmPeKey
 * @property {number | null} itmPeLtp
 * @property {number | null} itmPeBid
 * @property {number | null} itmPeAsk
 * @property {number | null} itmPeOi
 * @property {number | null} updatedAt
 */

/**
 * Runtime guard for plain non-array objects.
 *
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Rounds a finite number to 2 decimal places.
 *
 * @param {number} n
 * @returns {number}
 */
function round2(n) {
  return Math.round(n * 100) / 100;
}

/**
 * Converts unknown input into a finite number or null (never invents zero).
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Converts unknown input into a strictly positive finite number or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toPositive(value) {
  const n = toFiniteNumber(value);
  return n !== null && n > 0 ? n : null;
}

/**
 * Converts unknown input into a non-negative finite number or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toNonNegative(value) {
  const n = toFiniteNumber(value);
  return n !== null && n >= 0 ? n : null;
}

/**
 * Converts unknown input into a rounded non-negative integer or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toNonNegativeInt(value) {
  const n = toNonNegative(value);
  return n === null ? null : Math.round(n);
}

/**
 * Rounds nullable numbers to 2 decimal places while preserving null.
 *
 * @param {number | null} value
 * @returns {number | null}
 */
function roundNullable(value) {
  return value === null ? null : round2(value);
}

/**
 * Sanitizes option delta bounded within [-1.05, 1.05] to 4 decimals or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function sanitizeDelta(value) {
  const n = toFiniteNumber(value);
  if (n === null || Math.abs(n) > 1.05) {
    return null;
  }
  return Math.round(n * 10_000) / 10_000;
}

/**
 * Sanitizes a bid/ask pair; drops both if the book is inverted (bid > ask).
 *
 * @param {unknown} rawBid
 * @param {unknown} rawAsk
 * @returns {{ bid: number | null, ask: number | null }}
 */
function sanitizeBidAsk(rawBid, rawAsk) {
  const bid = roundNullable(toNonNegative(rawBid));
  const ask = roundNullable(toNonNegative(rawAsk));
  if (bid !== null && ask !== null && bid > 0 && ask > 0 && bid > ask) {
    return { bid: null, ask: null };
  }
  return { bid, ask };
}

/**
 * Validates a real calendar date string (YYYY-MM-DD).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
function isValidCalendarDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Computes a SHA-256 hex digest for disk-snapshot integrity verification.
 *
 * @param {string} serialized
 * @returns {string}
 */
function sha256Hex(serialized) {
  return crypto.createHash('sha256').update(serialized, 'utf8').digest('hex');
}

/**
 * Constant-time comparison of two 64-char SHA-256 hex digests.
 *
 * @param {unknown} expectedHex
 * @param {string} actualHex
 * @returns {boolean}
 */
function verifySha256Hex(expectedHex, actualHex) {
  if (typeof expectedHex !== 'string' || !SHA256_HEX_RE.test(expectedHex)) {
    return false;
  }
  const a = Buffer.from(expectedHex.toLowerCase(), 'hex');
  const b = Buffer.from(actualHex.toLowerCase(), 'hex');
  return a.byteLength === b.byteLength && crypto.timingSafeEqual(a, b);
}

/**
 * Resolves a canonical uppercase spot symbol through INSTRUMENTS_DATA.
 *
 * @param {unknown} symbol
 * @returns {string}
 */
function toCanonicalSymbol(symbol) {
  const resolved = resolveInstrumentSymbol(symbol);
  if (resolved) {
    return resolved;
  }
  return typeof symbol === 'string' ? symbol.trim().toUpperCase() : '';
}

/**
 * Returns the IST calendar date (YYYY-MM-DD) via CONFIG's single UTC+05:30 helper.
 *
 * @param {number} [ms]
 * @returns {string}
 */
export function istDateKey(ms = Date.now()) {
  return getIstDateKey(ms);
}

/**
 * Normalizes a single spot quote without fabricating prevClose or OHLC.
 * Strictly ignores futures OI fields and keeps live intraday high/low aligned.
 *
 * @param {string} symbol
 * @param {unknown} raw
 * @param {SpotQuote | null} [prev]
 * @param {number} [receivedAt]
 * @returns {SpotQuote | null}
 */
export function normalizeQuote(symbol, raw, prev = null, receivedAt = Date.now()) {
  if (!isPlainObject(raw)) {
    return null;
  }

  const sym = toCanonicalSymbol(symbol || raw.symbol);
  if (!sym) {
    return null;
  }

  const ltp = toPositive(raw.ltp ?? raw.last_price) ?? toPositive(prev?.ltp);
  if (ltp === null) {
    return null;
  }

  const ohlc = isPlainObject(raw.ohlc) ? raw.ohlc : null;
  const prevClose =
    toPositive(raw.prevClose ?? raw.prev_close_price ?? raw.cp) ??
    toPositive(prev?.prevClose);
  const open = toPositive(raw.open ?? ohlc?.open) ?? toPositive(prev?.open);

  let high = toPositive(raw.high ?? ohlc?.high) ?? toPositive(prev?.high);
  let low = toPositive(raw.low ?? ohlc?.low) ?? toPositive(prev?.low);

  if (high !== null && ltp > high) {
    high = ltp;
  }
  if (low !== null && ltp < low) {
    low = ltp;
  }
  if (high !== null && low !== null && low > high) {
    const swap = high;
    high = low;
    low = swap;
  }

  const volume =
    toNonNegative(raw.volume ?? ohlc?.volume) ??
    toNonNegative(prev?.volume);
  const vwap =
    toPositive(raw.vwap ?? raw.average_price) ??
    toPositive(prev?.vwap);
  const avgVolume =
    toPositive(raw.avgVolume ?? raw.average_volume) ??
    toPositive(prev?.avgVolume);
  const tradeAt =
    toPositive(raw.lastTradeAt ?? raw.last_trade_time) ??
    toPositive(prev?.lastTradeAt);

  const safeReceivedAt =
    toPositive(raw.updatedAt) ??
    (Number.isFinite(receivedAt) && receivedAt > 0 ? Math.round(receivedAt) : null) ??
    toPositive(prev?.updatedAt) ??
    Date.now();

  /** @type {SpotQuote} */
  const result = {
    symbol: sym,
    ltp: round2(ltp),
    open: roundNullable(open),
    high: roundNullable(high),
    low: roundNullable(low),
    prevClose: roundNullable(prevClose),
    changePct: prevClose === null ? null : round2(((ltp - prevClose) / prevClose) * 100),
    changePts: prevClose === null ? null : round2(ltp - prevClose),
    volume: volume === null ? null : Math.round(volume),
    updatedAt: Math.round(safeReceivedAt),
  };

  if (vwap !== null) {
    result.vwap = round2(vwap);
  }
  if (avgVolume !== null) {
    result.avgVolume = Math.round(avgVolume);
  }
  if (tradeAt !== null) {
    result.lastTradeAt = Math.round(tradeAt);
  }

  return result;
}

/**
 * Normalizes a real ATM / 1-step ITM option-premium record without inventing legs.
 * Preserves decimal strikes (e.g. 152.5), guards inverted bid/ask books, and
 * preserves null for missing timestamps.
 *
 * @param {unknown} raw
 * @returns {AtmOptionPremium | null}
 */
export function normalizeAtmPremium(raw) {
  if (!isPlainObject(raw)) {
    return null;
  }

  const strike = toPositive(raw.strike);
  if (strike === null) {
    return null;
  }

  const ceLtp = toNonNegative(raw.ceLtp);
  const peLtp = toNonNegative(raw.peLtp);
  const itmCeLtp = toNonNegative(raw.itmCeLtp);
  const itmPeLtp = toNonNegative(raw.itmPeLtp);

  const hasQuotedLeg = [ceLtp, peLtp, itmCeLtp, itmPeLtp].some(
    (price) => price !== null && price > 0
  );
  if (!hasQuotedLeg) {
    return null;
  }

  const ceBook = sanitizeBidAsk(raw.ceBid, raw.ceAsk);
  const peBook = sanitizeBidAsk(raw.peBid, raw.peAsk);
  const itmCeBook = sanitizeBidAsk(raw.itmCeBid, raw.itmCeAsk);
  const itmPeBook = sanitizeBidAsk(raw.itmPeBid, raw.itmPeAsk);

  const expiry = toPositive(raw.expiry);
  const updatedAt = toPositive(raw.updatedAt);

  return {
    strike,
    expiry: expiry === null ? null : Math.round(expiry),
    ceKey: typeof raw.ceKey === 'string' ? raw.ceKey.trim() : '',
    peKey: typeof raw.peKey === 'string' ? raw.peKey.trim() : '',
    ceLtp: roundNullable(ceLtp),
    peLtp: roundNullable(peLtp),
    ceBid: ceBook.bid,
    ceAsk: ceBook.ask,
    ceOi: toNonNegativeInt(raw.ceOi),
    peBid: peBook.bid,
    peAsk: peBook.ask,
    peOi: toNonNegativeInt(raw.peOi),
    itmCeStrike: toPositive(raw.itmCeStrike),
    itmCeKey: typeof raw.itmCeKey === 'string' ? raw.itmCeKey.trim() : '',
    itmCeLtp: roundNullable(itmCeLtp),
    itmCeBid: itmCeBook.bid,
    itmCeAsk: itmCeBook.ask,
    itmCeOi: toNonNegativeInt(raw.itmCeOi),
    itmPeStrike: toPositive(raw.itmPeStrike),
    itmPeKey: typeof raw.itmPeKey === 'string' ? raw.itmPeKey.trim() : '',
    itmPeLtp: roundNullable(itmPeLtp),
    itmPeBid: itmPeBook.bid,
    itmPeAsk: itmPeBook.ask,
    itmPeOi: toNonNegativeInt(raw.itmPeOi),
    updatedAt: updatedAt === null ? null : Math.round(updatedAt),
  };
}
/**
 * Builds the canonical Schema-1 market-cache envelope.
 *
 * @param {{
 *   at: number,
 *   date: string,
 *   quotes: Record<string, SpotQuote>,
 *   atmPremiums: Record<string, AtmOptionPremium>
 * }} params
 */
export function marketSnapshot({ at, date, quotes, atmPremiums }) {
  return {
    schema: 1,
    at: Math.round(at || 0),
    date,
    quotes,
    atmPremiums,
  };
}

/**
 * Deterministic comparator sorting Schema-1 tuples by strike ascending, then CE (0) -> PE (1).
 *
 * @param {readonly (number | null)[]} a
 * @param {readonly (number | null)[]} b
 * @returns {number}
 */
function compareOptionTuples(a, b) {
  const strikeDiff = (a[0] ?? 0) - (b[0] ?? 0);
  return strikeDiff !== 0 ? strikeDiff : (a[1] ?? 0) - (b[1] ?? 0);
}

/**
 * O(log K) binary search locating the strike closest to the real spot price.
 *
 * @param {readonly number[]} sortedStrikes
 * @param {number} spot
 * @returns {number}
 */
function findNearestStrike(sortedStrikes, spot) {
  let lo = 0;
  let hi = sortedStrikes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sortedStrikes[mid] < spot) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (
    lo > 0 &&
    Math.abs(sortedStrikes[lo - 1] - spot) <= Math.abs(sortedStrikes[lo] - spot)
  ) {
    return sortedStrikes[lo - 1];
  }
  return sortedStrikes[lo];
}

/**
 * Encodes one real Upstox option leg into the exact 18-column Schema-1 tuple.
 * Never fabricates missing prices, OI, volume, IV, or Greeks.
 *
 * @param {number} strike
 * @param {0 | 1} side
 * @param {unknown} leg
 * @returns {Array<number | null> | null}
 */
export function encodeOptionTuple(strike, side, leg) {
  if (!Number.isFinite(strike) || strike <= 0 || (side !== 0 && side !== 1)) {
    return null;
  }
  if (!isPlainObject(leg) || !isPlainObject(leg.market_data)) {
    return null;
  }

  const md = leg.market_data;
  const greeks = isPlainObject(leg.option_greeks) ? leg.option_greeks : {};
  const book = sanitizeBidAsk(md.bid_price, md.ask_price);

  return [
    strike,
    side,
    roundNullable(toNonNegative(md.ltp)),
    roundNullable(toPositive(md.close_price)),
    toNonNegativeInt(md.oi),
    toNonNegativeInt(md.prev_oi),
    toNonNegativeInt(md.volume),
    null,
    roundNullable(toPositive(md.average_price)),
    roundNullable(toNonNegative(greeks.iv)),
    book.bid,
    book.ask,
    toNonNegativeInt(md.bid_qty),
    toNonNegativeInt(md.ask_qty),
    null,
    null,
    null,
    sanitizeDelta(greeks.delta),
  ];
}

/**
 * Encodes one underlying's real option chain into Schema-1 series format.
 * Returns null rather than fabricating a series when spot, lot, or strikes are absent.
 *
 * @param {{ symbol: string, kind: 'index' | 'stock' }} underlying
 * @param {string} expiry
 * @param {number} lot
 * @param {unknown[]} rows
 * @param {unknown} quote
 * @param {number} [now]
 */
export function encodeOptionSeries(underlying, expiry, lot, rows, quote, now = Date.now()) {
  if (
    !underlying ||
    typeof underlying.symbol !== 'string' ||
    !isValidCalendarDate(expiry) ||
    !Number.isInteger(lot) ||
    lot <= 0 ||
    !Array.isArray(rows) ||
    rows.length === 0
  ) {
    return null;
  }

  let chainSpot = /** @type {number | null} */ (null);
  for (const row of rows) {
    if (isPlainObject(row)) {
      const candidate = toPositive(row.underlying_spot_price);
      if (candidate !== null) {
        chainSpot = candidate;
        break;
      }
    }
  }

  const quoteObj = isPlainObject(quote) ? quote : null;
  const spot = chainSpot ?? toPositive(quoteObj?.ltp);
  if (spot === null) {
    return null;
  }

  /** @type {Array<Array<number | null>>} */
  const active = [];
  /** @type {Array<Array<number | null>>} */
  const idle = [];
  /** @type {Set<number>} */
  const strikes = new Set();

  for (const row of rows) {
    if (!isPlainObject(row)) {
      continue;
    }

    const strike = toPositive(row.strike_price);
    if (strike === null) {
      continue;
    }

    /** @type {Array<[0 | 1, unknown]>} */
    const legs = [
      [0, row.call_options],
      [1, row.put_options],
    ];

    for (const [side, leg] of legs) {
      const encoded = encodeOptionTuple(strike, side, leg);
      if (!encoded) {
        continue;
      }

      strikes.add(strike);
      const oi = encoded[SCHEMA1_TUPLE_FIELDS.OI] ?? 0;
      const volume = encoded[SCHEMA1_TUPLE_FIELDS.VOLUME] ?? 0;
      if (oi > 0 || volume > 0) {
        active.push(encoded);
      } else {
        idle.push(encoded);
      }
    }
  }

  if (strikes.size === 0) {
    return null;
  }

  const ladder = [...strikes].sort((a, b) => a - b);
  const atm = findNearestStrike(ladder, spot);

  return {
    s: underlying.symbol,
    k: underlying.kind === 'index' ? 'index' : 'stock',
    e: expiry,
    lot,
    ls: 'api',
    t: Math.round(now),
    tp: null,
    sp: round2(spot),
    pc: roundNullable(toPositive(quoteObj?.prevClose)),
    atm,
    r: active.sort(compareOptionTuples),
    ks: ladder,
    z: idle.sort(compareOptionTuples),
  };
}

/**
 * Validates the structural envelope and leading series entries of a Schema-1
 * /api/market snapshot payload before serving it to DATA_HUB clients.
 *
 * @param {unknown} payload
 * @returns {boolean}
 */
export function validateSchema1Snapshot(payload) {
  if (!isPlainObject(payload)) {
    return false;
  }

  if (
    payload.schema !== 1 ||
    typeof payload.t !== 'number' ||
    !Number.isFinite(payload.t) ||
    payload.t <= 0 ||
    !isValidCalendarDate(payload.date) ||
    !Array.isArray(payload.series) ||
    payload.series.length === 0
  ) {
    return false;
  }

  const sampleCount = Math.min(payload.series.length, 5);
  for (let i = 0; i < sampleCount; i += 1) {
    const item = payload.series[i];
    if (
      !isPlainObject(item) ||
      typeof item.s !== 'string' ||
      !item.s.trim() ||
      !isValidCalendarDate(item.e) ||
      typeof item.lot !== 'number' ||
      !Number.isInteger(item.lot) ||
      item.lot <= 0 ||
      typeof item.sp !== 'number' ||
      !Number.isFinite(item.sp) ||
      item.sp <= 0 ||
      !Array.isArray(item.r)
    ) {
      return false;
    }
  }

  return true;
}
/**
 * Creates one isolated in-memory spot & real option-premium cache with:
 *   - IST day rollover (prevents stale previous-day data leaking into today)
 *   - Dirty-cached JSON strings for /api/quotes, /api/stream, /api/options/atm
 *   - Optional auto-sync with INSTRUMENTS_DATA daily 06:00/08:00 IST rotations
 *   - Coalesced non-blocking atomic disk writes with SHA-256 verification
 *
 * @param {{
 *   dataDir?: string,
 *   maxSnapshotBytes?: number,
 *   autoSyncUniverse?: boolean
 * }} [options]
 */
export function createMarketCache({
  dataDir = CONFIG.PATHS.CACHE_DIR,
  maxSnapshotBytes = DEFAULT_MAX_SNAPSHOT_BYTES,
  autoSyncUniverse = false,
} = {}) {
  /** @type {Map<string, SpotQuote>} */
  const quotes = new Map();
  /** @type {Map<string, AtmOptionPremium>} */
  const atmPremiums = new Map();

  /** @type {Set<string> | null} */
  let allowedSymbols = null;

  const latestPath = dataDir ? path.join(dataDir, 'latest.json') : '';
  const safeMaxBytes =
    Number.isFinite(maxSnapshotBytes) && maxSnapshotBytes > 0
      ? Math.floor(maxSnapshotBytes)
      : DEFAULT_MAX_SNAPSHOT_BYTES;

  let updatedAt = 0;
  let sessionDate = istDateKey();
  let revision = 0;
  let lastSavedRevision = 0;
  let destroyed = false;

  let snapshotDirty = true;
  let quotesDirty = true;
  let premiumsDirty = true;

  /** @type {ReturnType<typeof marketSnapshot> | null} */
  let cachedPayload = null;
  let cachedSnapshotJson = '';
  let cachedQuotesJson = '{}';
  let cachedPremiumsJson = '{}';

  /** @type {Promise<boolean> | null} */
  let activeAsyncWrite = null;
  let queuedAsyncWrite = false;
  let queuedAsyncForce = false;

  /**
   * Marks specific serialization caches dirty and increments mutation revision.
   *
   * @param {{ quotes?: boolean, premiums?: boolean, at?: number }} flags
   */
  function markDirty(flags) {
    if (typeof flags.at === 'number' && Number.isFinite(flags.at) && flags.at > 0) {
      updatedAt = flags.at;
    }
    if (flags.quotes) {
      quotesDirty = true;
    }
    if (flags.premiums) {
      premiumsDirty = true;
    }
    snapshotDirty = true;
    revision += 1;
  }

  /**
   * Clears previous-session records immediately when the IST calendar date changes.
   *
   * @param {number} at
   */
  function rollSession(at) {
    const day = istDateKey(at);
    if (day > sessionDate) {
      quotes.clear();
      atmPremiums.clear();
      sessionDate = day;
      updatedAt = 0;
      cachedPayload = null;
      cachedSnapshotJson = '';
      cachedQuotesJson = '{}';
      cachedPremiumsJson = '{}';
      markDirty({ quotes: true, premiums: true });
    }
  }

  /**
   * Checks whether a canonical symbol is permitted by the active universe.
   *
   * @param {string} sym
   * @returns {boolean}
   */
  function isAllowedSymbol(sym) {
    return Boolean(sym) && (allowedSymbols === null || allowedSymbols.has(sym));
  }

  /**
   * Merges a batch of spot quotes into the current IST session cache.
   *
   * @param {unknown} batch
   * @param {number} [at]
   * @returns {number}
   */
  function mergeQuotes(batch, at = Date.now()) {
    if (destroyed || !isPlainObject(batch) || !Number.isFinite(at) || at <= 0) {
      return 0;
    }

    if (istDateKey(at) < sessionDate) {
      return 0;
    }
    rollSession(at);

    let changed = 0;
    for (const [symbol, raw] of Object.entries(batch)) {
      const sym = toCanonicalSymbol(symbol);
      if (!isAllowedSymbol(sym)) {
        continue;
      }

      const next = normalizeQuote(sym, raw, quotes.get(sym) ?? null, at);
      if (next) {
        quotes.set(sym, next);
        changed += 1;
      }
    }

    if (changed > 0) {
      markDirty({ quotes: true, at });
    }

    return changed;
  }

  /**
   * Merges available real ATM / 1-step ITM option premiums into the cache.
   *
   * @param {unknown} batch
   * @param {number} [at]
   * @returns {number}
   */
  function setAtmPremiums(batch, at = Date.now()) {
    if (destroyed || !isPlainObject(batch) || !Number.isFinite(at) || at <= 0) {
      return 0;
    }

    if (istDateKey(at) < sessionDate) {
      return 0;
    }
    rollSession(at);

    let changed = 0;
    for (const [symbol, raw] of Object.entries(batch)) {
      const sym = toCanonicalSymbol(symbol);
      if (!isAllowedSymbol(sym)) {
        continue;
      }

      const next = normalizeAtmPremium(raw);
      if (next) {
        atmPremiums.set(sym, next);
        changed += 1;
      }
    }

    if (changed > 0) {
      markDirty({ premiums: true, at });
    }

    return changed;
  }

  /**
   * Atomically replaces cached ATM premiums after a complete provider sweep,
   * pruning symbols that no longer have active quotes without wiping on empty input.
   *
   * @param {unknown} batch
   * @param {number} [at]
   * @returns {number}
   */
  function replaceAtmPremiums(batch, at = Date.now()) {
    if (destroyed || !isPlainObject(batch) || !Number.isFinite(at) || at <= 0) {
      return 0;
    }

    if (istDateKey(at) < sessionDate) {
      return 0;
    }
    rollSession(at);

    /** @type {Map<string, AtmOptionPremium>} */
    const nextMap = new Map();
    for (const [symbol, raw] of Object.entries(batch)) {
      const sym = toCanonicalSymbol(symbol);
      if (!isAllowedSymbol(sym)) {
        continue;
      }
      const next = normalizeAtmPremium(raw);
      if (next) {
        nextMap.set(sym, next);
      }
    }

    if (nextMap.size === 0) {
      return 0;
    }

    atmPremiums.clear();
    for (const [sym, record] of nextMap.entries()) {
      atmPremiums.set(sym, record);
    }

    markDirty({ premiums: true, at });
    return nextMap.size;
  }

  /**
   * Installs a validated active universe and prunes excluded symbols without
   * altering timestamps of surviving market records.
   *
   * @param {readonly { symbol: string }[]} items
   * @returns {{ removedQuotes: number, removedPremiums: number }}
   */
  function setUniverse(items) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('[MarketFile] A non-empty universe is required.');
    }

    /** @type {Set<string>} */
    const nextAllowed = new Set();
    for (const item of items) {
      if (!isPlainObject(item) || typeof item.symbol !== 'string' || !item.symbol.trim()) {
        throw new Error('[MarketFile] Invalid universe symbol.');
      }
      const sym = toCanonicalSymbol(item.symbol);
      if (!sym) {
        throw new Error('[MarketFile] Invalid universe symbol.');
      }
      nextAllowed.add(sym);
    }

    rollSession(Date.now());
    allowedSymbols = nextAllowed;

    let removedQuotes = 0;
    let removedPremiums = 0;

    for (const sym of quotes.keys()) {
      if (!nextAllowed.has(sym)) {
        quotes.delete(sym);
        removedQuotes += 1;
      }
    }

    for (const sym of atmPremiums.keys()) {
      if (!nextAllowed.has(sym)) {
        atmPremiums.delete(sym);
        removedPremiums += 1;
      }
    }

    if (removedQuotes > 0 || removedPremiums > 0) {
      markDirty({
        quotes: removedQuotes > 0,
        premiums: removedPremiums > 0,
      });
    }

    return { removedQuotes, removedPremiums };
  }

  /** @type {(() => void) | null} */
  let unsubscribeCatalogue = null;
  if (autoSyncUniverse) {
    if (ALL_INSTRUMENTS.length > 0) {
      setUniverse(ALL_INSTRUMENTS);
    }
    unsubscribeCatalogue = subscribeCatalogue(() => {
      if (!destroyed && ALL_INSTRUMENTS.length > 0) {
        setUniverse(ALL_INSTRUMENTS);
      }
    });
  }

  /**
   * Rebuilds the full Schema-1 snapshot payload & JSON string only when dirty.
   */
  function rebuildSnapshot() {
    rollSession(Date.now());
    if (!snapshotDirty && cachedPayload) {
      return;
    }

    cachedPayload = marketSnapshot({
      at: updatedAt,
      date: sessionDate,
      quotes: Object.fromEntries(quotes),
      atmPremiums: Object.fromEntries(atmPremiums),
    });
    cachedSnapshotJson = JSON.stringify(cachedPayload);
    snapshotDirty = false;
  }

  function getSnapshot() {
    rebuildSnapshot();
    return cachedPayload;
  }

  function getSnapshotJson() {
    rebuildSnapshot();
    return cachedSnapshotJson;
  }

  /**
   * Returns a dirty-cached JSON string of the quotes object (`{"NIFTY":{...}}`).
   * Used by /api/quotes and /api/stream initial handshake to avoid repeated
   * JSON.stringify overhead across concurrent Render/Cloudflare clients.
   *
   * @returns {string}
   */
  function getQuotesJson() {
    rollSession(Date.now());
    if (quotesDirty) {
      cachedQuotesJson = JSON.stringify(Object.fromEntries(quotes));
      quotesDirty = false;
    }
    return cachedQuotesJson;
  }

  /**
   * Returns a dirty-cached JSON string of the ATM/ITM premiums map (`{"NIFTY":{...}}`).
   *
   * @returns {string}
   */
  function getAtmPremiumsJson() {
    rollSession(Date.now());
    if (premiumsDirty) {
      cachedPremiumsJson = JSON.stringify(Object.fromEntries(atmPremiums));
      premiumsDirty = false;
    }
    return cachedPremiumsJson;
  }

  /**
   * Returns one cached spot quote by symbol or alias.
   *
   * @param {string} symbol
   * @returns {SpotQuote | null}
   */
  function getQuote(symbol) {
    rollSession(Date.now());
    return quotes.get(toCanonicalSymbol(symbol)) ?? null;
  }

  /**
   * Returns one cached ATM/ITM option premium record by symbol or alias.
   *
   * @param {string} symbol
   * @returns {AtmOptionPremium | null}
   */
  function getAtmPremium(symbol) {
    rollSession(Date.now());
    return atmPremiums.get(toCanonicalSymbol(symbol)) ?? null;
  }

  function getQuotesMap() {
    rollSession(Date.now());
    return quotes;
  }

  function getAtmPremiumsMap() {
    rollSession(Date.now());
    return atmPremiums;
  }

  function hasUnsavedChanges() {
    return revision !== lastSavedRevision;
  }

  function getSummary() {
    rollSession(Date.now());
    return {
      at: updatedAt || null,
      date: sessionDate,
      quotesCount: quotes.size,
      atmPremiumsCount: atmPremiums.size,
      revision,
      unsavedChanges: hasUnsavedChanges(),
    };
  }

  /**
   * Computes factual freshness telemetry across cached quotes and option premiums.
   *
   * @param {number} [now]
   * @param {number} [staleThresholdMs]
   */
  function getFreshnessStats(now = Date.now(), staleThresholdMs = DEFAULT_STALE_QUOTE_MS) {
    rollSession(now);

    let oldestQuoteUpdatedAt = /** @type {number | null} */ (null);
    let newestQuoteUpdatedAt = /** @type {number | null} */ (null);
    let staleQuotesCount = 0;

    for (const quote of quotes.values()) {
      const ts = quote.updatedAt;
      if (Number.isFinite(ts) && ts > 0) {
        if (oldestQuoteUpdatedAt === null || ts < oldestQuoteUpdatedAt) {
          oldestQuoteUpdatedAt = ts;
        }
        if (newestQuoteUpdatedAt === null || ts > newestQuoteUpdatedAt) {
          newestQuoteUpdatedAt = ts;
        }
        if (now - ts > staleThresholdMs) {
          staleQuotesCount += 1;
        }
      }
    }

    let oldestPremiumUpdatedAt = /** @type {number | null} */ (null);
    let newestPremiumUpdatedAt = /** @type {number | null} */ (null);

    for (const prem of atmPremiums.values()) {
      const ts = prem.updatedAt;
      if (ts !== null && Number.isFinite(ts) && ts > 0) {
        if (oldestPremiumUpdatedAt === null || ts < oldestPremiumUpdatedAt) {
          oldestPremiumUpdatedAt = ts;
        }
        if (newestPremiumUpdatedAt === null || ts > newestPremiumUpdatedAt) {
          newestPremiumUpdatedAt = ts;
        }
      }
    }

    return {
      measuredAt: now,
      date: sessionDate,
      quotesCount: quotes.size,
      staleQuotesCount,
      oldestQuoteUpdatedAt,
      newestQuoteUpdatedAt,
      atmPremiumsCount: atmPremiums.size,
      oldestPremiumUpdatedAt,
      newestPremiumUpdatedAt,
    };
  }
  /**
   * Generates a collision-free temporary filename in the target directory.
   *
   * @returns {string}
   */
  function makeTempPath() {
    const nonce = crypto.randomBytes(6).toString('hex');
    return `${latestPath}.${process.pid}.${Date.now()}.${nonce}.tmp`;
  }

  /**
   * Prepares the SHA-256 signed v3 disk snapshot string and records its revision.
   *
   * @returns {{ serialized: string, snapRevision: number } | null}
   */
  function buildDiskPayload() {
    const snapshot = getSnapshot();
    const canonicalJson = getSnapshotJson();
    if (!snapshot || !canonicalJson) {
      return null;
    }

    const checksum = sha256Hex(canonicalJson);
    const payload = {
      ...snapshot,
      cacheFormat: CACHE_FORMAT_V3,
      checksum,
    };

    return {
      serialized: JSON.stringify(payload),
      snapRevision: revision,
    };
  }

  /**
   * Executes one non-blocking atomic disk write (write -> fsync -> rename).
   *
   * @param {boolean} force
   * @returns {Promise<boolean>}
   */
  async function writeSnapshotOnceAsync(force) {
    rollSession(Date.now());

    if (!latestPath || (quotes.size === 0 && atmPremiums.size === 0)) {
      return false;
    }
    if (!force && !hasUnsavedChanges()) {
      return false;
    }

    const prepared = buildDiskPayload();
    if (!prepared || (quotes.size === 0 && atmPremiums.size === 0)) {
      return false;
    }

    let tmpPath = '';
    /** @type {import('node:fs/promises').FileHandle | null} */
    let handle = null;

    try {
      await fsp.mkdir(dataDir, { recursive: true });
      tmpPath = makeTempPath();
      handle = await fsp.open(tmpPath, 'wx');
      await handle.writeFile(prepared.serialized, 'utf8');
      await handle.sync();
      await handle.close();
      handle = null;

      await fsp.rename(tmpPath, latestPath);
      tmpPath = '';
      lastSavedRevision = prepared.snapRevision;
      return true;
    } catch (err) {
      if (handle) {
        try {
          await handle.close();
        } catch {
          // Ignore close cleanup failure.
        }
      }
      if (tmpPath) {
        try {
          await fsp.unlink(tmpPath);
        } catch {
          // Ignore temp file cleanup failure.
        }
      }
      console.warn(
        '[MarketFile] saveToDiskAsync failed:',
        err instanceof Error ? err.message : String(err)
      );
      return false;
    }
  }

  /**
   * Coalesced non-blocking disk persistence for periodic background timers.
   * Prevents event-loop stalls on Render and collapses concurrent write calls.
   *
   * @param {{ force?: boolean }} [options]
   * @returns {Promise<boolean>}
   */
  function saveToDiskAsync({ force = false } = {}) {
    if (activeAsyncWrite) {
      queuedAsyncWrite = true;
      queuedAsyncForce = queuedAsyncForce || force;
      return activeAsyncWrite;
    }

    activeAsyncWrite = (async () => {
      let wrote = await writeSnapshotOnceAsync(force);
      while (queuedAsyncWrite) {
        const nextForce = queuedAsyncForce;
        queuedAsyncWrite = false;
        queuedAsyncForce = false;
        const followUp = await writeSnapshotOnceAsync(nextForce);
        wrote = wrote || followUp;
      }
      return wrote;
    })().finally(() => {
      activeAsyncWrite = null;
    });

    return activeAsyncWrite;
  }

  /**
   * Synchronous atomic disk flush intended for graceful SIGINT/SIGTERM shutdown.
   *
   * @param {{ force?: boolean }} [options]
   * @returns {boolean}
   */
  function saveToDisk({ force = false } = {}) {
    rollSession(Date.now());

    if (!latestPath || (quotes.size === 0 && atmPremiums.size === 0)) {
      return false;
    }
    if (!force && !hasUnsavedChanges()) {
      return false;
    }

    const prepared = buildDiskPayload();
    if (!prepared || (quotes.size === 0 && atmPremiums.size === 0)) {
      return false;
    }

    let tmpPath = '';
    /** @type {number | null} */
    let fd = null;

    try {
      fs.mkdirSync(dataDir, { recursive: true });
      tmpPath = makeTempPath();
      fd = fs.openSync(tmpPath, 'wx');
      fs.writeFileSync(fd, prepared.serialized, 'utf8');
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = null;

      fs.renameSync(tmpPath, latestPath);
      tmpPath = '';
      lastSavedRevision = prepared.snapRevision;
      return true;
    } catch (err) {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // Ignore descriptor cleanup failure.
        }
      }
      if (tmpPath) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // Ignore temp cleanup failure.
        }
      }
      console.warn(
        '[MarketFile] saveToDisk failed:',
        err instanceof Error ? err.message : String(err)
      );
      return false;
    }
  }

  /**
   * Transactionally restores a validated same-day disk snapshot.
   * Strictly enforces SHA-256 content verification on v3 snapshots; rejects
   * corrupted, oversized, tampered, or previous-day files without mutating state.
   *
   * @returns {boolean}
   */
  function loadFromDisk() {
    if (!latestPath) {
      return false;
    }

    try {
      const stat = fs.statSync(latestPath);
      if (!stat.isFile() || stat.size === 0 || stat.size > safeMaxBytes) {
        return false;
      }

      const content = fs.readFileSync(latestPath, 'utf8');
      const parsed = JSON.parse(content);

      const validFormat =
        isPlainObject(parsed) &&
        (parsed.cacheFormat === CACHE_FORMAT_V3 || parsed.cacheFormat === CACHE_FORMAT_V2);

      if (
        !validFormat ||
        parsed.schema !== 1 ||
        typeof parsed.date !== 'string' ||
        parsed.date !== istDateKey() ||
        typeof parsed.at !== 'number' ||
        !Number.isFinite(parsed.at) ||
        parsed.at <= 0 ||
        istDateKey(parsed.at) !== parsed.date ||
        !isPlainObject(parsed.quotes)
      ) {
        return false;
      }

      if (parsed.cacheFormat === CACHE_FORMAT_V3) {
        const canonical = JSON.stringify({
          schema: parsed.schema,
          at: parsed.at,
          date: parsed.date,
          quotes: parsed.quotes,
          atmPremiums: isPlainObject(parsed.atmPremiums) ? parsed.atmPremiums : {},
        });
        const actualHash = sha256Hex(canonical);
        if (!verifySha256Hex(parsed.checksum, actualHash)) {
          console.warn('[MarketFile] Disk snapshot checksum mismatch; skipping restore.');
          return false;
        }
      }

      /** @type {Map<string, SpotQuote>} */
      const nextQuotes = new Map();
      /** @type {Map<string, AtmOptionPremium>} */
      const nextPremiums = new Map();

      for (const [symbol, raw] of Object.entries(parsed.quotes)) {
        const sym = toCanonicalSymbol(symbol);
        if (!isAllowedSymbol(sym)) {
          continue;
        }
        const next = normalizeQuote(sym, raw, null, parsed.at);
        if (next) {
          nextQuotes.set(sym, next);
        }
      }

      if (nextQuotes.size === 0) {
        return false;
      }

      if (isPlainObject(parsed.atmPremiums)) {
        for (const [symbol, raw] of Object.entries(parsed.atmPremiums)) {
          const sym = toCanonicalSymbol(symbol);
          if (!isAllowedSymbol(sym)) {
            continue;
          }
          const next = normalizeAtmPremium(raw);
          if (next) {
            nextPremiums.set(sym, next);
          }
        }
      }

      quotes.clear();
      atmPremiums.clear();

      for (const [sym, q] of nextQuotes.entries()) {
        quotes.set(sym, q);
      }
      for (const [sym, p] of nextPremiums.entries()) {
        atmPremiums.set(sym, p);
      }

      sessionDate = parsed.date;
      updatedAt = parsed.at;
      markDirty({ quotes: true, premiums: true });
      lastSavedRevision = revision;
      return true;
    } catch (err) {
      /** @type {{ code?: string }} */
      const fsErr = err && typeof err === 'object' ? err : {};
      if (fsErr.code !== 'ENOENT') {
        console.warn(
          '[MarketFile] loadFromDisk skipped:',
          err instanceof Error ? err.message : String(err)
        );
      }
      return false;
    }
  }

  /**
   * Releases catalogue subscription and marks cache torn down on shutdown.
   */
  function destroy() {
    destroyed = true;
    if (unsubscribeCatalogue) {
      unsubscribeCatalogue();
      unsubscribeCatalogue = null;
    }
  }

  return {
    mergeQuotes,
    setAtmPremiums,
    replaceAtmPremiums,
    setUniverse,
    getSnapshot,
    getSnapshotJson,
    getQuotesJson,
    getAtmPremiumsJson,
    getQuote,
    getAtmPremium,
    getQuotesMap,
    getAtmPremiumsMap,
    getSummary,
    getFreshnessStats,
    hasUnsavedChanges,
    saveToDisk,
    saveToDiskAsync,
    loadFromDisk,
    destroy,
  };
}
