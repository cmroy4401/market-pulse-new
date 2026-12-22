// server/MARKET_FILE.mjs
/**
 * ============================================================================
 * FILE: server/MARKET_FILE.mjs — STEP 00 (FILE 03/16)
 * SPOT QUOTE & REAL OPTION-PREMIUM CACHE WITH COALESCED ATOMIC DISK SNAPSHOTS
 * ============================================================================
 *
 * Single Responsibility:
 *   Normalize and store live spot quotes (zero futures OI, zero fabricated
 *   prevClose/OHLC) and real ATM / 1-step ITM option premiums in memory with
 *   IST session rollover, revision-based dirty skipping, coalesced non-blocking
 *   atomic disk writes, and transactional same-day snapshot restore.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (CONFIG, getIstDateKey)
 *              server/INSTRUMENTS_DATA.mjs (resolveInstrumentSymbol)
 *   - Exports: istDateKey, normalizeQuote, normalizeAtmPremium,
 *              marketSnapshot, createMarketCache
 *   - State:   Per-instance Maps (quotes, atmPremiums), allowedSymbols Set,
 *              IST sessionDate, revision / lastSavedRevision counters, lazy
 *              serialized JSON cache, and async disk-write coalescing queue.
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs, server/INSTRUMENTS_DATA.mjs
 *   - Used by: server/ROUTES/QUOTES.mjs, server/ROUTES/STREAM.mjs,
 *              server/ROUTES/OPTIONS_ATM.mjs, server/ROUTES/STATUS.mjs,
 *              server/INDEX.mjs
 * ============================================================================
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { CONFIG, getIstDateKey } from './CONFIG.mjs';
import { resolveInstrumentSymbol } from './INSTRUMENTS_DATA.mjs';

const CACHE_FORMAT_VERSION = 'market-file-v2';
const DEFAULT_MAX_SNAPSHOT_BYTES = 5 * 1024 * 1024; // 5 MB safety cap
const DEFAULT_STALE_QUOTE_MS = 60_000;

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
 * Runtime guard for non-null plain object records.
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
 * Converts an unknown value into a finite number or null.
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
 * Converts an unknown value into a strictly positive finite number or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toPositive(value) {
  const n = toFiniteNumber(value);
  return n !== null && n > 0 ? n : null;
}

/**
 * Converts an unknown value into a non-negative finite number or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toNonNegative(value) {
  const n = toFiniteNumber(value);
  return n !== null && n >= 0 ? n : null;
}

/**
 * Converts an unknown value into a rounded non-negative integer or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toNonNegativeInt(value) {
  const n = toNonNegative(value);
  return n === null ? null : Math.round(n);
}

/**
 * Rounds a nullable numeric value to 2 decimal places while preserving null.
 *
 * @param {number | null} value
 * @returns {number | null}
 */
function roundNullable(value) {
  return value === null ? null : round2(value);
}

/**
 * Sanitizes a bid/ask quote pair; drops both if the book is inverted (bid > ask).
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
 * Returns the IST calendar date (YYYY-MM-DD) using CONFIG's single UTC+05:30 helper.
 *
 * @param {number} [ms]
 * @returns {string}
 */
export function istDateKey(ms = Date.now()) {
  return getIstDateKey(ms);
}

/**
 * Normalizes a single spot quote without fabricating prevClose or OHLC.
 * Strictly ignores futures OI fields; keeps intraday high/low aligned with live LTP.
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

  // Keep existing real intraday bounds envelope-consistent with live spot LTP.
  if (high !== null && ltp > high) {
    high = ltp;
  }
  if (low !== null && ltp < low) {
    low = ltp;
  }
  if (high !== null && low !== null && low > high) {
    const temp = high;
    high = low;
    low = temp;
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
 * never fabricates updatedAt timestamps.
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
 * Constructs the Schema-1 wire snapshot payload.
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
 * Creates one isolated in-memory spot & option-premium cache with
 * IST day rollover, dirty-revision tracking, and atomic disk persistence.
 *
 * @param {{ dataDir?: string, maxSnapshotBytes?: number }} [options]
 */
export function createMarketCache({
  dataDir = CONFIG.PATHS.CACHE_DIR,
  maxSnapshotBytes = DEFAULT_MAX_SNAPSHOT_BYTES,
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

  let dirty = true;
  /** @type {ReturnType<typeof marketSnapshot> | null} */
  let cachedPayload = null;
  let cachedJson = '';

  // Async write coalescing state (prevents concurrent temp-file races).
  /** @type {Promise<boolean> | null} */
  let activeAsyncWrite = null;
  let queuedAsyncWrite = false;
  let queuedAsyncForce = false;

  /**
   * Clears previous-session records immediately when the IST calendar date changes.
   *
   * @param {number} at
   */
  function rollSession(at) {
    const day = istDateKey(at);
    if (day !== sessionDate) {
      quotes.clear();
      atmPremiums.clear();
      sessionDate = day;
      updatedAt = 0;
      revision += 1;
      dirty = true;
      cachedPayload = null;
      cachedJson = '';
    }
  }

  /**
   * Marks the cache dirty and advances mutation revision.
   *
   * @param {number} at
   */
  function markMutated(at) {
    updatedAt = at;
    revision += 1;
    dirty = true;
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
    if (!isPlainObject(batch) || !Number.isFinite(at) || at <= 0) {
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
      markMutated(at);
    }

    return changed;
  }

  /**
   * Merges available real ATM / 1-step ITM option premiums into the cache.
   * Partial batches never erase valid records for symbols not present in the batch.
   *
   * @param {unknown} batch
   * @param {number} [at]
   * @returns {number}
   */
  function setAtmPremiums(batch, at = Date.now()) {
    if (!isPlainObject(batch) || !Number.isFinite(at) || at <= 0) {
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
      markMutated(at);
    }

    return changed;
  }

  /**
   * Atomically replaces all cached ATM premiums after a complete provider sweep,
   * pruning symbols that no longer have active quotes without wiping state on empty input.
   *
   * @param {unknown} batch
   * @param {number} [at]
   * @returns {number}
   */
  function replaceAtmPremiums(batch, at = Date.now()) {
    if (!isPlainObject(batch) || !Number.isFinite(at) || at <= 0) {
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

    markMutated(at);
    return nextMap.size;
  }

  /**
   * Installs the current validated spot universe and prunes removed symbols
   * without advancing market data timestamps for surviving instruments.
   *
   * @param {Array<{ symbol: string }>} items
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
      revision += 1;
      dirty = true;
    }

    return { removedQuotes, removedPremiums };
  }

  /**
   * Lazily rebuilds the cached Schema-1 payload and JSON string when dirty.
   */
  function rebuild() {
    rollSession(Date.now());
    if (!dirty && cachedPayload) {
      return;
    }

    cachedPayload = marketSnapshot({
      at: updatedAt,
      date: sessionDate,
      quotes: Object.fromEntries(quotes),
      atmPremiums: Object.fromEntries(atmPremiums),
    });
    cachedJson = JSON.stringify(cachedPayload);
    dirty = false;
  }

  function getSnapshot() {
    rebuild();
    return cachedPayload;
  }

  function getSnapshotJson() {
    rebuild();
    return cachedJson;
  }

  /**
   * Returns a single cached spot quote by symbol or alias.
   *
   * @param {string} symbol
   * @returns {SpotQuote | null}
   */
  function getQuote(symbol) {
    rollSession(Date.now());
    return quotes.get(toCanonicalSymbol(symbol)) ?? null;
  }

  /**
   * Returns a single cached ATM/ITM option premium record by symbol or alias.
   *
   * @param {string} symbol
   * @returns {AtmOptionPremium | null}
   */
  function getAtmPremium(symbol) {
    rollSession(Date.now());
    return atmPremiums.get(toCanonicalSymbol(symbol)) ?? null;
  }

  /**
   * Read-only Map access for route handlers (existing route contract).
   */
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
   * Builds a unique temporary path in the same directory for atomic rename.
   *
   * @returns {string}
   */
  function makeTempPath() {
    const nonce = crypto.randomBytes(6).toString('hex');
    return `${latestPath}.${process.pid}.${Date.now()}.${nonce}.tmp`;
  }

  /**
   * Prepares the versioned disk snapshot string and captures its revision.
   *
   * @returns {{ serialized: string, snapRevision: number } | null}
   */
  function buildDiskPayload() {
    const snapshot = getSnapshot();
    if (!snapshot) {
      return null;
    }
    const payload = {
      ...snapshot,
      cacheFormat: CACHE_FORMAT_VERSION,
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
    if (!prepared) {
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
          // Ignore handle close cleanup error.
        }
      }
      if (tmpPath) {
        try {
          await fsp.unlink(tmpPath);
        } catch {
          // Ignore temp file cleanup error.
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
   * Coalesced non-blocking disk persistence for periodic background saves.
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
   * Skips redundant writes when no mutations occurred unless force=true.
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
    if (!prepared) {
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
          // Ignore descriptor cleanup error.
        }
      }
      if (tmpPath) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // Ignore temp file cleanup error.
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
   * Transactionally restores a validated same-day market-file-v2 disk snapshot.
   * Rejects oversized, corrupt, outdated, or legacy fabricated snapshots without
   * altering existing in-memory state.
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

      if (
        !isPlainObject(parsed) ||
        parsed.schema !== 1 ||
        parsed.cacheFormat !== CACHE_FORMAT_VERSION ||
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
      revision += 1;
      lastSavedRevision = revision;
      dirty = true;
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

  return {
    mergeQuotes,
    setAtmPremiums,
    replaceAtmPremiums,
    setUniverse,
    getSnapshot,
    getSnapshotJson,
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
  };
}
