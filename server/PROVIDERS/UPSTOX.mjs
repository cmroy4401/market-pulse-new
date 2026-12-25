// server/PROVIDERS/UPSTOX.mjs
/**
 * ============================================================================
 * FILE: server/PROVIDERS/UPSTOX.mjs — STEP 00 (FILE 05/18)
 * UPSTOX V2/V3 SPOT + REAL OPTION-CHAIN ADAPTER & V3 PROTOBUF WEBSOCKET FEED
 * ============================================================================
 *
 * Single Responsibility:
 *   Implement the official Upstox v2/v3 market-data provider strictly for
 *   spot instruments (indices + F&O equities) and real CE/PE option contracts
 *   (zero futures, zero fabricated prices/OHLC):
 *     - Upstox V3 WebSocket binary Protobuf live spot feed with staggered
 *       subscriptions, generation guards, exponential backoff + full jitter,
 *       and 401/403 auth fail-fast.
 *     - Structural-diff universe swaps (metadata-only rotations preserve live
 *       WebSocket, quotes, premiums, and optionMaster without reset).
 *     - Non-blocking async gzip decompression for NSE/BSE instrument masters.
 *     - Batched REST spot snapshots (/v2/market-quote/quotes).
 *     - Sub-second batched ATM + 1-Step ITM option premium sweeps via binary-
 *       searched strike ladders, bounded 4-worker pool & missing-symbol stats.
 *     - On-demand real option-chain fetching (/v2/option/chain).
 *     - Official Upstox V3 historical & intraday spot candles.
 *     - Cached OAuth token verification via direct lightweight market-quote
 *       probe (eliminates 401 noise on market-data-scoped tokens).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs, server/INSTRUMENTS_DATA.mjs,
 *              server/UTILS/HTTP_CLIENT.mjs, protobufjs, node:zlib, node:util
 *   - Exports: upstoxThrottle, isDomesticMarketOpen, mapIntervalToV3,
 *              createUpstoxProvider
 *   - State:   Per-provider spot universe maps (bySymbol, byKey), option
 *              contract strike-ladder master (optionMaster), same-day spot
 *              quotes & ATM/ITM premiums Maps, bounded atmMissingSymbols list,
 *              WebSocket connection state, tick micro-batch buffer, and cached
 *              token probe state.
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs, server/INSTRUMENTS_DATA.mjs,
 *              server/UTILS/HTTP_CLIENT.mjs
 *   - Used by: server/PROVIDERS/INDEX.mjs, server/ROUTES/CANDLES.mjs,
 *              server/ROUTES/OPTIONS_ATM.mjs, server/ROUTES/STATUS.mjs,
 *              server/INDEX.mjs
 * ============================================================================
 */

import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import protobuf from 'protobufjs';
import {
  CONFIG,
  getIstDateKey,
  hasUpstoxToken,
  isIstMarketSession,
} from '../CONFIG.mjs';
import {
  isSpotInstrumentKey,
  resolveInstrumentSymbol as resolveMasterSymbol,
} from '../INSTRUMENTS_DATA.mjs';
import {
  HttpClientError,
  computeBackoffDelayMs,
  fetchBoundedBuffer,
  runBoundedPool,
  upstoxHttpClient,
  upstoxThrottle,
} from '../UTILS/HTTP_CLIENT.mjs';

export { upstoxThrottle };

const gunzipAsync = promisify(gunzip);

const MASTER_MAX_GZIP_BYTES = 24 * 1024 * 1024; // 24 MB cap for gzipped exchange archives
const QUOTE_CHUNK_SIZE = 300;
const OPTION_QUOTE_CHUNK_SIZE = 80;
const TOKEN_VERIFY_TTL_MS = 60_000;
const MAX_ATM_MISSING_REPORT = 10;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const INDEX_OPTIONS = new Set([
  'NIFTY',
  'BANKNIFTY',
  'FINNIFTY',
  'MIDCPNIFTY',
  'SENSEX',
  'BANKEX',
]);

/**
 * Canonical Upstox v3 candle unit + interval mapping table.
 *
 * @type {Readonly<Record<string, { readonly unit: string, readonly interval: string, readonly intradayAllowed: boolean }>>}
 */
const V3_INTERVAL_MAP = Object.freeze({
  '1minute': Object.freeze({ unit: 'minutes', interval: '1', intradayAllowed: true }),
  '1m': Object.freeze({ unit: 'minutes', interval: '1', intradayAllowed: true }),
  '3minute': Object.freeze({ unit: 'minutes', interval: '3', intradayAllowed: true }),
  '3m': Object.freeze({ unit: 'minutes', interval: '3', intradayAllowed: true }),
  '5minute': Object.freeze({ unit: 'minutes', interval: '5', intradayAllowed: true }),
  '5m': Object.freeze({ unit: 'minutes', interval: '5', intradayAllowed: true }),
  '15minute': Object.freeze({ unit: 'minutes', interval: '15', intradayAllowed: true }),
  '15m': Object.freeze({ unit: 'minutes', interval: '15', intradayAllowed: true }),
  '30minute': Object.freeze({ unit: 'minutes', interval: '30', intradayAllowed: true }),
  '30m': Object.freeze({ unit: 'minutes', interval: '30', intradayAllowed: true }),
  '60minute': Object.freeze({ unit: 'hours', interval: '1', intradayAllowed: true }),
  '1hour': Object.freeze({ unit: 'hours', interval: '1', intradayAllowed: true }),
  '1h': Object.freeze({ unit: 'hours', interval: '1', intradayAllowed: true }),
  day: Object.freeze({ unit: 'days', interval: '1', intradayAllowed: false }),
  '1day': Object.freeze({ unit: 'days', interval: '1', intradayAllowed: false }),
  '1d': Object.freeze({ unit: 'days', interval: '1', intradayAllowed: false }),
  week: Object.freeze({ unit: 'weeks', interval: '1', intradayAllowed: false }),
  '1week': Object.freeze({ unit: 'weeks', interval: '1', intradayAllowed: false }),
  '1w': Object.freeze({ unit: 'weeks', interval: '1', intradayAllowed: false }),
  month: Object.freeze({ unit: 'months', interval: '1', intradayAllowed: false }),
  '1month': Object.freeze({ unit: 'months', interval: '1', intradayAllowed: false }),
  '1mo': Object.freeze({ unit: 'months', interval: '1', intradayAllowed: false }),
});

/**
 * Upstox Market Data Feed V3 Protobuf schema (spot full-feed subset supporting
 * both initial `feeds` and incremental `liveFeeds` maps).
 */
const UPSTOX_V3_PROTO = `
syntax = "proto3";
package mp.upstox.v3;

message LTPC {
  double ltp = 1;
  int64 ltt = 2;
  int64 ltq = 3;
  double cp = 4;
}

message OHLC {
  string interval = 1;
  double open = 2;
  double high = 3;
  double low = 4;
  double close = 5;
  int64 vol = 6;
  int64 ts = 7;
  int32 volume = 8;
}

message MarketOHLC {
  repeated OHLC ohlc = 1;
}

message ExtendedFeedDetails {
  double atp = 1;
  double cp = 2;
  int64 vtt = 3;
}

message MarketFullFeed {
  LTPC ltpc = 1;
  MarketOHLC marketOHLC = 4;
  double atp = 5;
  int64 vtt = 6;
  ExtendedFeedDetails eFeedDetails = 20;
}

message IndexFullFeed {
  LTPC ltpc = 1;
  MarketOHLC marketOHLC = 2;
}

message FullFeed {
  oneof FullFeedUnion {
    MarketFullFeed marketFF = 1;
    IndexFullFeed indexFF = 2;
  }
}

message Feed {
  oneof FeedUnion {
    LTPC ltpc = 1;
    FullFeed fullFeed = 2;
  }
}

message FeedResponse {
  int32 type = 1;
  map<string, Feed> feeds = 2;
  int64 currentTs = 3;
}
`;

const FeedResponseType = protobuf
  .parse(UPSTOX_V3_PROTO)
  .root.lookupType('mp.upstox.v3.FeedResponse');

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
 * Converts unknown input to finite number or null (never invents zero).
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toNum(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Converts unknown input to strictly positive finite number or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toPos(value) {
  const n = toNum(value);
  return n !== null && n > 0 ? n : null;
}

/**
 * Converts unknown input to non-negative finite number or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toNonNeg(value) {
  const n = toNum(value);
  return n !== null && n >= 0 ? n : null;
}

/**
 * Converts unknown input to rounded non-negative integer or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toNonNegInt(value) {
  const n = toNonNeg(value);
  return n === null ? null : Math.round(n);
}

/**
 * Rounds nullable numbers to 2 decimals while preserving null.
 *
 * @param {number | null} value
 * @returns {number | null}
 */
function round2(value) {
  return value === null ? null : Math.round(value * 100) / 100;
}

/**
 * Normalizes Unix epoch seconds or milliseconds into integer milliseconds.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toEpochMs(value) {
  const n = toPos(value);
  return n === null ? null : Math.round(n < 1e12 ? n * 1000 : n);
}

/**
 * Sanitizes bid/ask pair; returns nulls if book is inverted (bid > ask).
 *
 * @param {unknown} rawBid
 * @param {unknown} rawAsk
 * @returns {{ bid: number | null, ask: number | null }}
 */
function sanitizeBidAsk(rawBid, rawAsk) {
  const bid = round2(toNonNeg(rawBid));
  const ask = round2(toNonNeg(rawAsk));
  if (bid !== null && ask !== null && bid > 0 && ask > 0 && bid > ask) {
    return { bid: null, ask: null };
  }
  return { bid, ask };
}

/**
 * Validates a real calendar YYYY-MM-DD date string.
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
 * Maps frontend/API interval names to Upstox V3 path segments `{ unit, interval }`.
 *
 * @param {string} interval
 * @param {boolean} [intradayOnly]
 * @returns {{ readonly unit: string, readonly interval: string, readonly intradayAllowed: boolean } | null}
 */
export function mapIntervalToV3(interval, intradayOnly = false) {
  const key = typeof interval === 'string' ? interval.trim().toLowerCase() : '';
  if (!Object.hasOwn(V3_INTERVAL_MAP, key)) {
    return null;
  }
  const spec = V3_INTERVAL_MAP[key];
  if (intradayOnly && !spec.intradayAllowed) {
    return null;
  }
  return spec;
}

/**
 * Backward-compatible alias delegating to CONFIG's holiday & special-session
 * aware IST market session resolver.
 *
 * @param {number} [nowMs]
 * @returns {boolean}
 */
export function isDomesticMarketOpen(nowMs = Date.now()) {
  return isIstMarketSession(nowMs);
}

/**
 * O(log K) binary search locating the index of the strike nearest to spot.
 *
 * @param {readonly number[]} sortedStrikes
 * @param {number} spot
 * @returns {number}
 */
function findNearestStrikeIndex(sortedStrikes, spot) {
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
    return lo - 1;
  }
  return lo;
}
/**
 * Creates one isolated Upstox v2/v3 spot + real option-chain provider.
 *
 * @param {Array<{
 *   symbol: string,
 *   name?: string,
 *   instrumentKey: string,
 *   isIndex?: boolean
 * }>} [initialUniverse]
 * @param {{ httpClient?: typeof upstoxHttpClient }} [deps]
 */
export function createUpstoxProvider(initialUniverse = [], { httpClient = upstoxHttpClient } = {}) {
  /** @type {Array<{ symbol: string, name?: string, instrumentKey: string, isIndex?: boolean }>} */
  let universe = [];
  /** @type {Map<string, { symbol: string, name?: string, instrumentKey: string, isIndex?: boolean }>} */
  let bySymbol = new Map();
  /** @type {Map<string, string>} */
  let byKey = new Map();

  // symbol -> Map<expiryYYYYMMDD, { sortedStrikes: number[], strikes: Map<number, { ceKey?: string, peKey?: string }> }>
  /** @type {Map<string, Map<string, { sortedStrikes: number[], strikes: Map<number, { ceKey?: string, peKey?: string }> }>>} */
  let optionMaster = new Map();
  let masterAt = 0;
  let masterDay = '';
  /** @type {Promise<void> | null} */
  let masterLoading = null;

  /** @type {Map<string, Record<string, unknown>>} */
  const quotes = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  const premiums = new Map();
  /** @type {string[]} */
  let atmMissingSymbols = [];

  /** @type {WebSocket | null} */
  let ws = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let reconnectTimer = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let flushTimer = null;
  /** @type {Array<ReturnType<typeof setTimeout>>} */
  let subscriptionTimers = [];

  let stopped = true;
  let wsConnecting = false;
  let generation = 0;
  let universeRevision = 0;
  let reconnectAttempts = 0;

  /** @type {((batch: Record<string, Record<string, unknown>>) => void) | null} */
  let onQuotesCallback = null;
  /** @type {Record<string, Record<string, unknown>>} */
  let tickBuffer = {};

  /** @type {'disconnected' | 'connecting' | 'connected' | 'error' | 'no-token' | 'token-expired'} */
  let connectionStatus = hasUpstoxToken() ? 'disconnected' : 'no-token';
  /** @type {string | null} */
  let connectionError = hasUpstoxToken()
    ? null
    : 'Set UPSTOX_ACCESS_TOKEN in server environment.';

  /** @type {number | null} */
  let wsConnectedAt = null;
  /** @type {number | null} */
  let lastTickAt = null;
  /** @type {number | null} */
  let lastFrameAt = null;
  let quoteDay = getIstDateKey();

  // Cached lightweight spot-quote token probe state.
  let tokenProbe = {
    checkedAt: /** @type {number | null} */ (null),
    valid: /** @type {boolean | null} */ (null),
    status: /** @type {'valid' | 'expired' | 'no-token' | 'unknown'} */ (
      hasUpstoxToken() ? 'unknown' : 'no-token'
    ),
    errorCode: /** @type {string | null} */ (null),
    scope: /** @type {'full' | 'market-data' | null} */ (null),
  };

  /**
   * Clears all active WebSocket reconnect, flush, and chunk-subscription timers.
   */
  function clearTimers() {
    for (const timer of subscriptionTimers) {
      clearTimeout(timer);
    }
    subscriptionTimers = [];

    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  }

  /**
   * Resets in-memory quotes and option premiums when the IST calendar date changes.
   */
  function rollDay() {
    const today = getIstDateKey();
    if (today !== quoteDay) {
      quotes.clear();
      premiums.clear();
      atmMissingSymbols = [];
      tickBuffer = {};
      quoteDay = today;
    }
  }

  /**
   * Installs or atomically swaps the tracked spot universe (zero futures allowed).
   * Metadata-only updates (same symbols & spot instrumentKeys) refresh descriptors
   * in-place without wiping optionMaster/quotes/premiums or bouncing WebSocket.
   *
   * @param {Array<{ symbol: string, name?: string, instrumentKey: string, isIndex?: boolean }>} items
   * @returns {boolean} True when symbols/keys structurally changed; false for metadata-only no-op.
   */
  function setUniverse(items) {
    if (!Array.isArray(items)) {
      throw new Error('[UpstoxProvider] Instrument universe must be an array.');
    }

    /** @type {Map<string, { symbol: string, name?: string, instrumentKey: string, isIndex?: boolean }>} */
    const syms = new Map();
    /** @type {Map<string, string>} */
    const keys = new Map();
    /** @type {Array<{ symbol: string, name?: string, instrumentKey: string, isIndex?: boolean }>} */
    const next = [];

    for (const item of items) {
      if (!item || typeof item.symbol !== 'string' || !isSpotInstrumentKey(item.instrumentKey)) {
        continue;
      }

      const resolved = resolveMasterSymbol(item.symbol);
      const sym = String(resolved || item.symbol).trim().toUpperCase();
      const keyUpper = item.instrumentKey.trim().toUpperCase();

      // Display aliases sharing the same official spot key subscribe once.
      if (keys.has(keyUpper)) {
        continue;
      }
      if (syms.has(sym)) {
        throw new Error(`[UpstoxProvider] Duplicate spot symbol: ${sym}`);
      }

      const record = {
        ...item,
        symbol: sym,
        instrumentKey: item.instrumentKey.trim(),
      };
      syms.set(sym, record);
      keys.set(keyUpper, sym);
      keys.set(keyUpper.replace('|', ':'), sym);
      next.push(record);
    }

    if (next.length === 0) {
      throw new Error('[UpstoxProvider] No valid spot instruments in universe.');
    }

    const structurallyUnchanged =
      universe.length > 0 &&
      next.length === universe.length &&
      next.every((rec) => {
        const prev = bySymbol.get(rec.symbol);
        return Boolean(
          prev && prev.instrumentKey.toUpperCase() === rec.instrumentKey.toUpperCase()
        );
      });

    if (structurallyUnchanged) {
      universe = next;
      bySymbol = syms;
      return false;
    }

    generation += 1;
    universeRevision += 1;

    universe = next;
    bySymbol = syms;
    byKey = keys;

    optionMaster = new Map();
    masterAt = 0;
    masterDay = '';

    quotes.clear();
    premiums.clear();
    atmMissingSymbols = [];
    tickBuffer = {};
    quoteDay = getIstDateKey();

    if (!stopped) {
      clearTimers();
      if (ws) {
        try {
          ws.close();
        } catch {
          // Ignore socket close error during universe replacement.
        }
        ws = null;
      }
      reconnectAttempts = 0;
      void connectWebSocket();
    }

    return true;
  }

  if (Array.isArray(initialUniverse) && initialUniverse.length > 0) {
    setUniverse(initialUniverse);
  }

  /**
   * Resolves a canonical tracked spot symbol from a symbol, alias, or key (| or :).
   *
   * @param {unknown} input
   * @returns {string | null}
   */
  function resolveSymbol(input) {
    if (typeof input !== 'string' || !input.trim()) {
      return null;
    }

    const trimmed = input.trim();
    const upper = trimmed.toUpperCase();

    const directKey = byKey.get(upper) || byKey.get(upper.replace(':', '|'));
    if (directKey) {
      return directKey;
    }

    const directSym = bySymbol.get(upper)?.symbol;
    if (directSym) {
      return directSym;
    }

    const masterSym = resolveMasterSymbol(trimmed);
    return masterSym && bySymbol.has(masterSym) ? masterSym : null;
  }

  /**
   * Resolves a canonical Upstox spot instrumentKey for any tracked symbol or alias.
   *
   * @param {unknown} input
   * @returns {string | null}
   */
  function resolveInstrumentKey(input) {
    const sym = resolveSymbol(input);
    return sym ? bySymbol.get(sym)?.instrumentKey || null : null;
  }

  /**
   * Downloads official NSE/BSE gzip instrument masters (public URLs, streaming
   * byte-capped, decompressed asynchronously off the main thread) and indexes
   * active CE/PE option contract keys per expiry & strike.
   *
   * @param {boolean} [force]
   * @returns {Promise<void>}
   */
  async function ensureInstrumentMaps(force = false) {
    if (masterLoading) {
      return masterLoading;
    }

    const today = getIstDateKey();
    const fresh =
      masterDay === today &&
      optionMaster.size > 0 &&
      Date.now() - masterAt < CONFIG.TIMERS.INSTRUMENT_MASTER_TTL_MS;

    if (!force && fresh) {
      return;
    }

    const startRevision = universeRevision;

    masterLoading = (async () => {
      /** @type {Map<string, Map<string, Map<number, { ceKey?: string, peKey?: string }>>>} */
      const rawMap = new Map();
      const urls = CONFIG.UPSTOX.INSTRUMENTS_URLS;

      if (!Array.isArray(urls) || urls.length === 0) {
        throw new Error('[UpstoxProvider] Instrument master URLs are not configured.');
      }

      for (const url of urls) {
        const { buffer } = await fetchBoundedBuffer(url, {
          timeoutMs: CONFIG.UPSTOX.INSTRUMENTS_DOWNLOAD_TIMEOUT_MS,
          maxBytes: MASTER_MAX_GZIP_BYTES,
        });

        const decompressed = await gunzipAsync(buffer);
        const rows = JSON.parse(decompressed.toString('utf8'));
        if (!Array.isArray(rows) || rows.length === 0) {
          throw new Error('[UpstoxProvider] Downloaded instrument master is empty.');
        }

        for (const raw of rows) {
          if (!isPlainObject(raw)) {
            continue;
          }

          if (raw.segment !== 'NSE_FO' && raw.segment !== 'BSE_FO') {
            continue;
          }

          const itype =
            typeof raw.instrument_type === 'string'
              ? raw.instrument_type.trim().toUpperCase()
              : '';
          if (itype !== 'CE' && itype !== 'PE') {
            continue;
          }

          const underlyingKey =
            typeof raw.underlying_key === 'string'
              ? raw.underlying_key.trim().toUpperCase()
              : '';
          const sym = byKey.get(underlyingKey);
          const expiryMs = toPos(raw.expiry);
          const strike = toPos(raw.strike_price);
          const contractKey =
            typeof raw.instrument_key === 'string' ? raw.instrument_key.trim() : '';

          if (!sym || expiryMs === null || strike === null || !contractKey) {
            continue;
          }

          const expiryDate = getIstDateKey(expiryMs);
          if (expiryDate < today) {
            continue;
          }

          let byExpiry = rawMap.get(sym);
          if (!byExpiry) {
            byExpiry = new Map();
            rawMap.set(sym, byExpiry);
          }

          let byStrike = byExpiry.get(expiryDate);
          if (!byStrike) {
            byStrike = new Map();
            byExpiry.set(expiryDate, byStrike);
          }

          let cell = byStrike.get(strike);
          if (!cell) {
            cell = {};
            byStrike.set(strike, cell);
          }

          if (itype === 'CE') {
            cell.ceKey = contractKey;
          } else {
            cell.peKey = contractKey;
          }
        }
      }

      if (rawMap.size === 0) {
        throw new Error('[UpstoxProvider] No current CE/PE contracts matched spot universe.');
      }

      if (startRevision !== universeRevision) {
        throw new Error('[UpstoxProvider] Universe changed during option master refresh.');
      }

      // Finalize sorted strike ladders for O(log K) ATM/ITM lookups.
      /** @type {Map<string, Map<string, { sortedStrikes: number[], strikes: Map<number, { ceKey?: string, peKey?: string }> }>>} */
      const finalized = new Map();
      for (const [sym, byExpiry] of rawMap.entries()) {
        /** @type {Map<string, { sortedStrikes: number[], strikes: Map<number, { ceKey?: string, peKey?: string }> }>} */
        const expiryMap = new Map();
        const sortedExpiries = [...byExpiry.keys()].sort();
        for (const exp of sortedExpiries) {
          const strikes = byExpiry.get(exp);
          if (strikes && strikes.size > 0) {
            const sortedStrikes = [...strikes.keys()].sort((a, b) => a - b);
            expiryMap.set(exp, { sortedStrikes, strikes });
          }
        }
        if (expiryMap.size > 0) {
          finalized.set(sym, expiryMap);
        }
      }

      optionMaster = finalized;
      masterDay = today;
      masterAt = Date.now();
    })().finally(() => {
      masterLoading = null;
    });

    return masterLoading;
  }

  /**
   * Normalizes and stores one same-day spot quote without fabricating missing fields.
   *
   * @param {string} sym
   * @param {Record<string, unknown>} raw
   * @returns {Record<string, unknown> | null}
   */
  function storeQuote(sym, raw) {
    rollDay();

    const prev = quotes.get(sym) || {};
    const ltp = toPos(raw.ltp) ?? toPos(prev.ltp);
    if (ltp === null) {
      return null;
    }

    const prevClose = toPos(raw.prevClose) ?? toPos(prev.prevClose);
    const open = toPos(raw.open) ?? toPos(prev.open);
    let high = toPos(raw.high) ?? toPos(prev.high);
    let low = toPos(raw.low) ?? toPos(prev.low);

    if (high !== null && ltp > high) {
      high = ltp;
    }
    if (low !== null && ltp < low) {
      low = ltp;
    }

    const volume = toNonNegInt(raw.volume) ?? toNonNegInt(prev.volume);
    const vwap = toPos(raw.vwap) ?? toPos(prev.vwap);
    const lastTradeAt = toEpochMs(raw.lastTradeAt) ?? toPos(prev.lastTradeAt);

    /** @type {Record<string, unknown>} */
    const next = {
      symbol: sym,
      ltp: round2(ltp),
      prevClose: round2(prevClose),
      changePct:
        prevClose === null ? null : round2(((ltp - prevClose) / prevClose) * 100),
      changePts: prevClose === null ? null : round2(ltp - prevClose),
      open: round2(open),
      high: round2(high),
      low: round2(low),
      volume,
      updatedAt: Date.now(),
    };

    if (vwap !== null) {
      next.vwap = round2(vwap);
    }
    if (lastTradeAt !== null) {
      next.lastTradeAt = Math.round(lastTradeAt);
    }

    quotes.set(sym, next);
    return next;
  }

  /**
   * Flushes micro-batched live spot ticks to the server orchestrator every 50ms.
   */
  function scheduleTickFlush() {
    if (flushTimer !== null) {
      return;
    }

    flushTimer = setTimeout(() => {
      flushTimer = null;
      const batch = tickBuffer;
      tickBuffer = {};
      if (Object.keys(batch).length > 0) {
        lastTickAt = Date.now();
        onQuotesCallback?.(batch);
      }
    }, CONFIG.STREAM.TICK_BATCH_FLUSH_MS);
  }

  /**
   * Decodes one Upstox V3 binary Protobuf frame across both `feeds` and `liveFeeds`.
   * Strictly processes tracked spot instruments and 1d daily OHLC buckets.
   *
   * @param {Uint8Array} bytes
   */
  function decodeBinaryFrame(bytes) {
    /** @type {Record<string, unknown>} */
    const decoded = /** @type {Record<string, unknown>} */ (
      /** @type {unknown} */ (FeedResponseType.decode(bytes))
    );
    const combined = isPlainObject(decoded.feeds) ? decoded.feeds : {};

    const entries = Object.entries(combined);
    if (entries.length === 0) {
      return;
    }

    lastFrameAt = Date.now();
    let updatedCount = 0;

    for (const [instrumentKey, rawFeed] of entries) {
      if (!isPlainObject(rawFeed)) {
        continue;
      }

      const sym = resolveSymbol(instrumentKey);
      if (!sym) {
        continue;
      }

      const fullFeed = isPlainObject(rawFeed.fullFeed) ? rawFeed.fullFeed : null;
      const marketFF = fullFeed && isPlainObject(fullFeed.marketFF) ? fullFeed.marketFF : null;
      const indexFF = fullFeed && isPlainObject(fullFeed.indexFF) ? fullFeed.indexFF : null;
      const activeFF = marketFF || indexFF;
      const ltpc =
        (activeFF && isPlainObject(activeFF.ltpc) ? activeFF.ltpc : null) ||
        (isPlainObject(rawFeed.ltpc) ? rawFeed.ltpc : null);

      if (!ltpc || toPos(ltpc.ltp) === null) {
        continue;
      }

      const ohlcWrap = activeFF && isPlainObject(activeFF.marketOHLC) ? activeFF.marketOHLC : null;
      const ohlcList = ohlcWrap && Array.isArray(ohlcWrap.ohlc) ? ohlcWrap.ohlc : [];
      const daily = ohlcList.find(
        (bar) => isPlainObject(bar) && String(bar.interval || '').toLowerCase() === '1d'
      );
      const dailyObj = isPlainObject(daily) ? daily : null;

      const ext =
        marketFF && isPlainObject(marketFF.eFeedDetails) ? marketFF.eFeedDetails : null;

      const quote = storeQuote(sym, {
        ltp: ltpc.ltp,
        prevClose: ltpc.cp ?? ext?.cp,
        lastTradeAt: ltpc.ltt,
        open: dailyObj?.open,
        high: dailyObj?.high,
        low: dailyObj?.low,
        volume:
          toPos(marketFF?.vtt) ??
          toPos(ext?.vtt) ??
          toPos(dailyObj?.vol) ??
          toPos(dailyObj?.volume),
        vwap: marketFF?.atp ?? ext?.atp,
      });

      if (quote) {
        tickBuffer[sym] = quote;
        updatedCount += 1;
      }
    }

    if (updatedCount > 0) {
      scheduleTickFlush();
    }
  }

  /**
   * Schedules an exponential backoff + full jitter WebSocket reconnect.
   * Never reconnects automatically if the token has expired (401/403).
   */
  function scheduleReconnect() {
    if (stopped || reconnectTimer !== null || connectionStatus === 'token-expired') {
      return;
    }

    const delayMs = computeBackoffDelayMs(
      reconnectAttempts,
      CONFIG.UPSTOX.WS_RECONNECT_BASE_MS,
      CONFIG.UPSTOX.WS_RECONNECT_MAX_MS
    );
    reconnectAttempts += 1;

    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connectWebSocket();
    }, delayMs);
  }

  /**
   * Authorizes and connects to the Upstox V3 WebSocket feed with staggered
   * 50-instrument subscription chunks and generation isolation.
   */
  async function connectWebSocket() {
    if (stopped || ws || wsConnecting) {
      return;
    }

    const activeGen = generation;

    if (!hasUpstoxToken()) {
      connectionStatus = 'no-token';
      connectionError = 'Set UPSTOX_ACCESS_TOKEN in server environment.';
      return;
    }

    wsConnecting = true;
    connectionStatus = 'connecting';
    connectionError = null;

    try {
      const authData = await httpClient.get(CONFIG.UPSTOX.ENDPOINTS.WS_AUTHORIZE_V3, {
        apiVersion: '3.0',
        maxAttempts: 2,
      });

      const authObj = isPlainObject(authData) ? authData : {};
      const wsUrl =
        typeof authObj.authorized_redirect_uri === 'string'
          ? authObj.authorized_redirect_uri
          : typeof authObj.authorizedRedirectUri === 'string'
            ? authObj.authorizedRedirectUri
            : '';

      if (!wsUrl || !/^wss:\/\//i.test(wsUrl)) {
        throw new Error('Authorized WebSocket URL missing or invalid.');
      }

      if (stopped || activeGen !== generation) {
        return;
      }

      const socket = new WebSocket(wsUrl);
      ws = socket;
      socket.binaryType = 'arraybuffer';

      socket.onopen = () => {
        if (stopped || activeGen !== generation) {
          try {
            socket.close();
          } catch {
            // Ignore close failure.
          }
          return;
        }

        connectionStatus = 'connected';
        connectionError = null;
        wsConnectedAt = Date.now();
        reconnectAttempts = 0;

        // Subscribe Core + Sector Indices immediately, followed by staggered equity chunks.
        const indexKeys = universe
          .filter((item) => item.isIndex)
          .map((item) => item.instrumentKey);
        const stockKeys = universe
          .filter((item) => !item.isIndex)
          .map((item) => item.instrumentKey);
        const orderedKeys = [...indexKeys, ...stockKeys];

        const chunkSize = Math.max(10, CONFIG.UPSTOX.WS_SUB_CHUNK_SIZE || 50);
        const staggerMs = Math.max(100, CONFIG.UPSTOX.WS_SUB_STAGGER_MS || 350);

        for (let i = 0; i < orderedKeys.length; i += chunkSize) {
          const chunk = orderedKeys.slice(i, i + chunkSize);
          const batchIndex = Math.floor(i / chunkSize);

          const timer = setTimeout(() => {
            if (
              !stopped &&
              activeGen === generation &&
              socket.readyState === WebSocket.OPEN
            ) {
              const payload = {
                guid: `spot_${activeGen}_${batchIndex}`,
                method: 'sub',
                data: {
                  mode: 'full',
                  instrumentKeys: chunk,
                },
              };
              socket.send(new TextEncoder().encode(JSON.stringify(payload)));
            }
          }, batchIndex * staggerMs);

          subscriptionTimers.push(timer);
        }
      };

      socket.onmessage = async (event) => {
        try {
          /** @type {Uint8Array | null} */
          let bytes = null;
          if (event.data instanceof ArrayBuffer) {
            bytes = new Uint8Array(event.data);
          } else if (ArrayBuffer.isView(event.data)) {
            bytes = new Uint8Array(
              event.data.buffer,
              event.data.byteOffset,
              event.data.byteLength
            );
          } else if (typeof Blob !== 'undefined' && event.data instanceof Blob) {
            bytes = new Uint8Array(await event.data.arrayBuffer());
          }

          if (bytes && activeGen === generation && !stopped) {
            decodeBinaryFrame(bytes);
          }
        } catch (err) {
          console.warn(
            '[UpstoxProvider] Protobuf frame decode failed:',
            err instanceof Error ? err.message : String(err)
          );
        }
      };

      socket.onerror = () => {
        if (activeGen !== generation || stopped) {
          return;
        }
        connectionStatus = 'error';
        connectionError = 'Upstox WebSocket connection error.';
      };

      socket.onclose = (event) => {
        if (ws === socket) {
          ws = null;
        }
        if (activeGen !== generation || stopped) {
          return;
        }
        const pendingBatch = tickBuffer;
        tickBuffer = {};
        clearTimers();
        if (Object.keys(pendingBatch).length > 0) {
          lastTickAt = Date.now();
          onQuotesCallback?.(pendingBatch);
        }
        connectionStatus = 'disconnected';
        connectionError = event.reason || `WebSocket closed (${event.code})`;
        scheduleReconnect();
      };
    } catch (err) {
      if (activeGen !== generation || stopped) {
        return;
      }

      if (err instanceof HttpClientError && err.isAuthError) {
        connectionStatus = 'token-expired';
        connectionError = 'Upstox access token expired or rejected (401/403).';
        tokenProbe = {
          checkedAt: Date.now(),
          valid: false,
          status: 'expired',
          errorCode: err.code,
          scope: null,
        };
        return;
      }

      connectionStatus = 'error';
      connectionError = err instanceof Error ? err.message : String(err);
      scheduleReconnect();
    } finally {
      wsConnecting = false;
    }
  }
  /**
   * Fetches batched REST spot quotes across the entire spot universe (chunks of 300).
   * Never mixes futures OI or fabricates missing prevClose/OHLC fields.
   *
   * @returns {Promise<Record<string, Record<string, unknown>>>}
   */
  async function fetchSnapshotQuotes() {
    rollDay();

    const revision = universeRevision;
    const snapshot = universe;
    /** @type {string[][]} */
    const chunks = [];
    for (let i = 0; i < snapshot.length; i += QUOTE_CHUNK_SIZE) {
      chunks.push(snapshot.slice(i, i + QUOTE_CHUNK_SIZE).map((item) => item.instrumentKey));
    }

    /** @type {Record<string, Record<string, unknown>>} */
    const output = {};

    const results = await runBoundedPool(
      chunks,
      async (keys) => {
        const qs = keys.map(encodeURIComponent).join(',');
        return httpClient.get(`${CONFIG.UPSTOX.ENDPOINTS.MARKET_QUOTES}?instrument_key=${qs}`);
      },
      { concurrency: CONFIG.UPSTOX.MAX_WORKERS, stopOnAuthError: true }
    );

    if (revision !== universeRevision) {
      throw new Error('[UpstoxProvider] Universe changed during spot snapshot.');
    }

    for (const outcome of results) {
      if (!outcome.ok) {
        console.warn('[UpstoxProvider] Spot snapshot chunk failed:', outcome.error.message);
        continue;
      }
      if (!isPlainObject(outcome.value)) {
        continue;
      }

      for (const [dataKey, rawRow] of Object.entries(outcome.value)) {
        if (!isPlainObject(rawRow)) {
          continue;
        }

        const sym =
          resolveSymbol(rawRow.instrument_token) ||
          resolveSymbol(rawRow.instrument_key) ||
          resolveSymbol(dataKey);
        const ltp = toPos(rawRow.last_price);
        if (!sym || ltp === null) {
          continue;
        }

        const ohlc = isPlainObject(rawRow.ohlc) ? rawRow.ohlc : {};
        const netChange = toNum(rawRow.net_change);
        const prevClose =
          toPos(rawRow.prev_close_price) ??
          (netChange !== null ? toPos(ltp - netChange) : null) ??
          toPos(ohlc.close);

        const quote = storeQuote(sym, {
          ltp,
          prevClose,
          open: ohlc.open,
          high: ohlc.high,
          low: ohlc.low,
          volume: rawRow.volume,
          vwap: rawRow.average_price,
          lastTradeAt: rawRow.last_trade_time,
        });

        if (quote) {
          output[sym] = quote;
        }
      }
    }

    if (Object.keys(output).length > 0) {
      lastTickAt = Date.now();
      onQuotesCallback?.(output);
    }

    return output;
  }

  /**
   * Refreshes real ATM (stocks + indices) and 1-Step ITM (core indices) option
   * premiums in ~6 batched /v2/market-quote/quotes calls (<1s) using O(log K)
   * binary strike lookup and bounded 4-worker concurrency.
   *
   * @returns {Promise<Record<string, Record<string, unknown>>>}
   */
  async function refreshAtmOptionPremiums() {
    rollDay();

    const revision = universeRevision;
    await ensureInstrumentMaps();

    if (revision !== universeRevision) {
      throw new Error('[UpstoxProvider] Universe changed during option premium sweep.');
    }

    const today = getIstDateKey();

    /** @type {Array<{ symbol: string, role: 'ATM_CE' | 'ATM_PE' | 'ITM_CE' | 'ITM_PE', key: string, strike: number, expiryMs: number }>} */
    const requests = [];
    /** @type {Map<string, { strike: number, expiryMs: number, ceKey: string, peKey: string }>} */
    const baseMetaBySymbol = new Map();
    /** @type {string[]} */
    const eligibleSymbols = [];

    for (const [symbol, byExpiry] of optionMaster.entries()) {
      let nearestDate = '';
      for (const exp of byExpiry.keys()) {
        if (exp >= today) {
          nearestDate = exp;
          break;
        }
      }
      if (!nearestDate) {
        continue;
      }

      const ladder = byExpiry.get(nearestDate);
      if (!ladder || ladder.sortedStrikes.length === 0) {
        continue;
      }

      eligibleSymbols.push(symbol);

      const spot = toPos(quotes.get(symbol)?.ltp);
      if (spot === null) {
        continue;
      }

      const atmIndex = findNearestStrikeIndex(ladder.sortedStrikes, spot);
      const atmStrike = ladder.sortedStrikes[atmIndex];
      const atmCell = ladder.strikes.get(atmStrike);
      const expiryMs = Date.parse(`${nearestDate}T00:00:00+05:30`);

      baseMetaBySymbol.set(symbol, {
        strike: atmStrike,
        expiryMs,
        ceKey: atmCell?.ceKey || '',
        peKey: atmCell?.peKey || '',
      });

      if (atmCell?.ceKey) {
        requests.push({ symbol, role: 'ATM_CE', key: atmCell.ceKey, strike: atmStrike, expiryMs });
      }
      if (atmCell?.peKey) {
        requests.push({ symbol, role: 'ATM_PE', key: atmCell.peKey, strike: atmStrike, expiryMs });
      }

      // Core benchmark indices also fetch real 1-Step ITM CE & PE legs.
      if (INDEX_OPTIONS.has(symbol)) {
        for (let idx = atmIndex; idx >= 0; idx -= 1) {
          const candidateStrike = ladder.sortedStrikes[idx];
          if (candidateStrike < spot) {
            const cell = ladder.strikes.get(candidateStrike);
            if (cell?.ceKey) {
              requests.push({
                symbol,
                role: 'ITM_CE',
                key: cell.ceKey,
                strike: candidateStrike,
                expiryMs,
              });
              break;
            }
          }
        }

        for (let idx = atmIndex; idx < ladder.sortedStrikes.length; idx += 1) {
          const candidateStrike = ladder.sortedStrikes[idx];
          if (candidateStrike > spot) {
            const cell = ladder.strikes.get(candidateStrike);
            if (cell?.peKey) {
              requests.push({
                symbol,
                role: 'ITM_PE',
                key: cell.peKey,
                strike: candidateStrike,
                expiryMs,
              });
              break;
            }
          }
        }
      }
    }

    if (requests.length === 0) {
      atmMissingSymbols = eligibleSymbols
        .filter((sym) => !premiums.has(sym))
        .sort()
        .slice(0, MAX_ATM_MISSING_REPORT);
      return Object.fromEntries(premiums);
    }

    /** @type {Map<string, typeof requests>} */
    const keyToRoles = new Map();
    const bindKey = (/** @type {string} */ k, /** @type {(typeof requests)[number]} */ entry) => {
      if (!k) {
        return;
      }
      const list = keyToRoles.get(k) || [];
      list.push(entry);
      keyToRoles.set(k, list);
    };

    for (const reqItem of requests) {
      const upper = reqItem.key.toUpperCase();
      bindKey(reqItem.key, reqItem);
      bindKey(upper, reqItem);
      bindKey(upper.replace('|', ':'), reqItem);
    }

    const uniqueKeys = [...new Set(requests.map((r) => r.key))];
    /** @type {string[][]} */
    const chunks = [];
    for (let i = 0; i < uniqueKeys.length; i += OPTION_QUOTE_CHUNK_SIZE) {
      chunks.push(uniqueKeys.slice(i, i + OPTION_QUOTE_CHUNK_SIZE));
    }

    const results = await runBoundedPool(
      chunks,
      async (chunkKeys) => {
        const qs = chunkKeys.map(encodeURIComponent).join(',');
        return httpClient.get(`${CONFIG.UPSTOX.ENDPOINTS.MARKET_QUOTES}?instrument_key=${qs}`);
      },
      { concurrency: CONFIG.UPSTOX.MAX_WORKERS, stopOnAuthError: true }
    );

    if (revision !== universeRevision) {
      throw new Error('[UpstoxProvider] Universe changed during option premium sweep.');
    }

    /** @type {Map<string, Record<string, unknown>>} */
    const accMap = new Map();
    const now = Date.now();

    for (const outcome of results) {
      if (!outcome.ok) {
        console.warn('[UpstoxProvider] ATM/ITM option chunk failed:', outcome.error.message);
        continue;
      }
      if (!isPlainObject(outcome.value)) {
        continue;
      }

      for (const [dataKey, rawRow] of Object.entries(outcome.value)) {
        if (!isPlainObject(rawRow)) {
          continue;
        }

        const ltp = toNonNeg(rawRow.last_price);
        if (ltp === null) {
          continue;
        }

        const tokenKey =
          typeof rawRow.instrument_token === 'string'
            ? rawRow.instrument_token
            : typeof rawRow.instrument_key === 'string'
              ? rawRow.instrument_key
              : '';

        const matchedRoles =
          (tokenKey && (keyToRoles.get(tokenKey) || keyToRoles.get(tokenKey.toUpperCase()))) ||
          keyToRoles.get(dataKey.toUpperCase());

        if (!matchedRoles || matchedRoles.length === 0) {
          continue;
        }

        const depth = isPlainObject(rawRow.depth) ? rawRow.depth : null;
        const buyTop = depth && Array.isArray(depth.buy) && isPlainObject(depth.buy[0]) ? depth.buy[0] : null;
        const sellTop = depth && Array.isArray(depth.sell) && isPlainObject(depth.sell[0]) ? depth.sell[0] : null;
        const book = sanitizeBidAsk(buyTop?.price, sellTop?.price);
        const oi = toNonNegInt(rawRow.oi);

        for (const roleItem of matchedRoles) {
          const baseMeta = baseMetaBySymbol.get(roleItem.symbol);
          let acc = accMap.get(roleItem.symbol);
          if (!acc) {
            acc = {
              strike: baseMeta?.strike ?? roleItem.strike,
              expiry: baseMeta?.expiryMs ?? roleItem.expiryMs,
              ceKey: baseMeta?.ceKey || '',
              peKey: baseMeta?.peKey || '',
              ceLtp: null,
              peLtp: null,
              ceBid: null,
              ceAsk: null,
              ceOi: null,
              peBid: null,
              peAsk: null,
              peOi: null,
              itmCeStrike: null,
              itmCeKey: '',
              itmCeLtp: null,
              itmCeBid: null,
              itmCeAsk: null,
              itmCeOi: null,
              itmPeStrike: null,
              itmPeKey: '',
              itmPeLtp: null,
              itmPeBid: null,
              itmPeAsk: null,
              itmPeOi: null,
              updatedAt: now,
            };
            accMap.set(roleItem.symbol, acc);
          }

          if (roleItem.role === 'ATM_CE') {
            acc.strike = roleItem.strike;
            acc.ceKey = roleItem.key;
            acc.ceLtp = round2(ltp);
            acc.ceBid = book.bid;
            acc.ceAsk = book.ask;
            acc.ceOi = oi;
          } else if (roleItem.role === 'ATM_PE') {
            acc.strike = roleItem.strike;
            acc.peKey = roleItem.key;
            acc.peLtp = round2(ltp);
            acc.peBid = book.bid;
            acc.peAsk = book.ask;
            acc.peOi = oi;
          } else if (roleItem.role === 'ITM_CE') {
            acc.itmCeStrike = roleItem.strike;
            acc.itmCeKey = roleItem.key;
            acc.itmCeLtp = round2(ltp);
            acc.itmCeBid = book.bid;
            acc.itmCeAsk = book.ask;
            acc.itmCeOi = oi;
          } else if (roleItem.role === 'ITM_PE') {
            acc.itmPeStrike = roleItem.strike;
            acc.itmPeKey = roleItem.key;
            acc.itmPeLtp = round2(ltp);
            acc.itmPeBid = book.bid;
            acc.itmPeAsk = book.ask;
            acc.itmPeOi = oi;
          }
        }
      }
    }

    /** @type {Map<string, Record<string, unknown>>} */
    const validNext = new Map();
    for (const [sym, rec] of accMap.entries()) {
      const hasQuotedLeg = [rec.ceLtp, rec.peLtp, rec.itmCeLtp, rec.itmPeLtp].some(
        (v) => typeof v === 'number' && v > 0
      );
      if (hasQuotedLeg) {
        validNext.set(sym, rec);
      }
    }

    if (validNext.size > 0) {
      for (const [sym, rec] of validNext.entries()) {
        premiums.set(sym, rec);
      }
    }

    atmMissingSymbols = eligibleSymbols
      .filter((sym) => !premiums.has(sym))
      .sort()
      .slice(0, MAX_ATM_MISSING_REPORT);

    return Object.fromEntries(premiums);
  }

  /**
   * Lists sorted active option expiry dates (>= today IST) for a tracked underlying.
   *
   * @param {string} symbolOrKey
   * @returns {string[]}
   */
  function getOptionExpiries(symbolOrKey) {
    const sym = resolveSymbol(symbolOrKey);
    if (!sym) {
      return [];
    }
    const byExpiry = optionMaster.get(sym);
    if (!byExpiry) {
      return [];
    }
    const today = getIstDateKey();
    return [...byExpiry.keys()].filter((exp) => exp >= today).sort();
  }

  /**
   * Fetches one real option chain directly from Upstox v2 (/v2/option/chain)
   * for on-demand /api/options/chain queries.
   *
   * @param {string} symbolOrKey
   * @param {string} [expiryDate]
   * @param {AbortSignal} [signal]
   * @returns {Promise<{ symbol: string, instrumentKey: string, expiry: string, rows: unknown[] }>}
   */
  async function fetchOptionChain(symbolOrKey, expiryDate, signal) {
    const sym = resolveSymbol(symbolOrKey);
    const key = sym ? bySymbol.get(sym)?.instrumentKey || null : null;
    if (!sym || !key || !isSpotInstrumentKey(key)) {
      throw new HttpClientError('Unknown or non-spot instrument.', {
        status: 400,
        code: 'INVALID_INSTRUMENT',
      });
    }

    let targetExpiry = typeof expiryDate === 'string' ? expiryDate.trim() : '';
    if (!targetExpiry) {
      await ensureInstrumentMaps();
      const expiries = getOptionExpiries(sym);
      if (expiries.length === 0) {
        throw new HttpClientError(`No active option expiries for ${sym}.`, {
          status: 404,
          code: 'NO_ACTIVE_EXPIRY',
        });
      }
      targetExpiry = expiries[0];
    } else if (!isValidCalendarDate(targetExpiry)) {
      throw new HttpClientError('Invalid option expiry date (expected YYYY-MM-DD).', {
        status: 400,
        code: 'INVALID_EXPIRY',
      });
    }

    const reqPath =
      `${CONFIG.UPSTOX.ENDPOINTS.OPTION_CHAIN}` +
      `?instrument_key=${encodeURIComponent(key)}` +
      `&expiry_date=${encodeURIComponent(targetExpiry)}`;

    const data = await httpClient.get(reqPath, { signal });
    if (!Array.isArray(data) || data.length === 0) {
      throw new HttpClientError('Option chain response is empty.', {
        status: 503,
        code: 'EMPTY_OPTION_CHAIN',
      });
    }

    return {
      symbol: sym,
      instrumentKey: key,
      expiry: targetExpiry,
      rows: data,
    };
  }

  /**
   * Fetches official Upstox V3 historical candles for a verified spot instrument.
   *
   * @param {string} symbolOrKey
   * @param {string} interval
   * @param {string} toDate
   * @param {string} fromDate
   * @param {AbortSignal} [signal]
   * @returns {Promise<unknown[]>}
   */
  async function historicalCandles(symbolOrKey, interval, toDate, fromDate, signal) {
    const spec = mapIntervalToV3(interval, false);
    if (!spec) {
      throw new HttpClientError('Invalid historical candle interval.', {
        status: 400,
        code: 'INVALID_INTERVAL',
      });
    }

    const key = resolveInstrumentKey(symbolOrKey);
    if (!key || !isSpotInstrumentKey(key)) {
      throw new HttpClientError('Unknown or non-spot instrument.', {
        status: 400,
        code: 'INVALID_INSTRUMENT',
      });
    }

    if (!isValidCalendarDate(toDate) || !isValidCalendarDate(fromDate) || fromDate > toDate) {
      throw new HttpClientError('Invalid historical candle date range.', {
        status: 400,
        code: 'INVALID_DATE_RANGE',
      });
    }

    const reqPath =
      `${CONFIG.UPSTOX.ENDPOINTS.HISTORICAL_CANDLE_V3}/` +
      `${encodeURIComponent(key)}/${spec.unit}/${spec.interval}/${toDate}/${fromDate}`;

    const data = await httpClient.get(reqPath, { apiVersion: '3.0', signal });

    const candles = isPlainObject(data) && Array.isArray(data.candles) ? data.candles : [];
    return candles;
  }

  /**
   * Fetches official Upstox V3 intraday candles for a verified spot instrument.
   *
   * @param {string} symbolOrKey
   * @param {string} interval
   * @param {AbortSignal} [signal]
   * @returns {Promise<unknown[]>}
   */
  async function intradayCandles(symbolOrKey, interval, signal) {
    const spec = mapIntervalToV3(interval, true);
    if (!spec) {
      throw new HttpClientError('Invalid intraday candle interval.', {
        status: 400,
        code: 'INVALID_INTERVAL',
      });
    }

    const key = resolveInstrumentKey(symbolOrKey);
    if (!key || !isSpotInstrumentKey(key)) {
      throw new HttpClientError('Unknown or non-spot instrument.', {
        status: 400,
        code: 'INVALID_INSTRUMENT',
      });
    }

    const reqPath =
      `${CONFIG.UPSTOX.ENDPOINTS.INTRADAY_CANDLE_V3}/` +
      `${encodeURIComponent(key)}/${spec.unit}/${spec.interval}`;

    const data = await httpClient.get(reqPath, { apiVersion: '3.0', signal });

    const candles = isPlainObject(data) && Array.isArray(data.candles) ? data.candles : [];
    return candles;
  }

  /**
   * Probes Upstox OAuth token validity via a single lightweight market-quote
   * call (cached 60s). Works uniformly for both full-scope and market-data-only
   * tokens with zero 401 noise and zero user PII exposure.
   *
   * @param {{ force?: boolean }} [options]
   */
  async function verifyToken({ force = false } = {}) {
    if (!hasUpstoxToken()) {
      tokenProbe = {
        checkedAt: Date.now(),
        valid: false,
        status: 'no-token',
        errorCode: 'NO_TOKEN',
        scope: null,
      };
      return { ...tokenProbe };
    }

    if (
      !force &&
      tokenProbe.checkedAt !== null &&
      Date.now() - tokenProbe.checkedAt < TOKEN_VERIFY_TTL_MS
    ) {
      return { ...tokenProbe };
    }

    const probeKey =
      resolveInstrumentKey('NIFTY') ||
      universe[0]?.instrumentKey ||
      'NSE_INDEX|Nifty 50';

    try {
      const quoteData = await httpClient.get(
        `${CONFIG.UPSTOX.ENDPOINTS.MARKET_QUOTES}?instrument_key=${encodeURIComponent(probeKey)}`,
        { maxAttempts: 1 }
      );

      const hasValidQuote =
        isPlainObject(quoteData) &&
        Object.values(quoteData).some(
          (row) => isPlainObject(row) && toPos(row.last_price) !== null
        );

      if (hasValidQuote) {
        tokenProbe = {
          checkedAt: Date.now(),
          valid: true,
          status: 'valid',
          errorCode: null,
          scope: 'market-data',
        };
      } else {
        tokenProbe = {
          checkedAt: Date.now(),
          valid: null,
          status: 'unknown',
          errorCode: 'EMPTY_PROBE_QUOTE',
          scope: null,
        };
      }
    } catch (err) {
      if (err instanceof HttpClientError && err.isAuthError) {
        tokenProbe = {
          checkedAt: Date.now(),
          valid: false,
          status: 'expired',
          errorCode: err.code,
          scope: null,
        };
      } else {
        tokenProbe = {
          checkedAt: Date.now(),
          valid: null,
          status: 'unknown',
          errorCode: err instanceof HttpClientError ? err.code : 'PROBE_FAILED',
          scope: null,
        };
      }
    }

    return { ...tokenProbe };
  }

  /**
   * Stops any active WebSocket cleanly and initiates a fresh connection attempt.
   */
  function reconnectFeed() {
    clearTimers();
    generation += 1;
    reconnectAttempts = 0;

    if (ws) {
      try {
        ws.close();
      } catch {
        // Ignore close failure.
      }
      ws = null;
    }

    stopped = false;
    connectionStatus = hasUpstoxToken() ? 'disconnected' : 'no-token';
    connectionError = null;
    void connectWebSocket();
  }

  return {
    id: 'upstox',
    label: 'Upstox',

    async init() {
      if (!hasUpstoxToken()) {
        throw new HttpClientError('Set UPSTOX_ACCESS_TOKEN in server environment.', {
          status: 401,
          code: 'NO_TOKEN',
          isAuthError: true,
        });
      }
      await ensureInstrumentMaps(true);
    },

    startFeed(onQuotes) {
      onQuotesCallback = typeof onQuotes === 'function' ? onQuotes : null;
      if (!stopped && ws) {
        return;
      }
      stopped = false;
      generation += 1;
      reconnectAttempts = 0;
      void connectWebSocket();
    },

    stopFeed() {
      stopped = true;
      generation += 1;
      clearTimers();
      tickBuffer = {};

      if (ws) {
        try {
          ws.close();
        } catch {
          // Ignore shutdown close error.
        }
        ws = null;
      }

      connectionStatus = 'disconnected';
    },

    reconnectFeed,
    setUniverse,
    ensureInstrumentMaps,
    fetchSnapshotQuotes,
    refreshAtmOptionPremiums,
    fetchOptionChain,
    getOptionExpiries,
    historicalCandles,
    intradayCandles,
    verifyToken,
    resolveInstrumentKey,

    getQuotes() {
      rollDay();
      return Object.fromEntries(quotes);
    },

    getAtmPremiums() {
      rollDay();
      return Object.fromEntries(premiums);
    },

    getStatus() {
      return {
        id: 'upstox',
        label: 'Upstox',
        connectionStatus,
        connectionError,
        wsConnectedAt,
        lastTickAt,
        lastFrameAt,
        reconnectAttempts,
        quotesCount: quotes.size,
        optionChainsMapped: optionMaster.size,
        atmPremiumsCount: premiums.size,
        atmMissingSymbols: [...atmMissingSymbols],
        instrumentsLoadedAt: masterAt || null,
        tokenHealth: { ...tokenProbe },
      };
    },
  };
}
