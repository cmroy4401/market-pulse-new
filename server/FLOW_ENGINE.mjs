// server/FLOW_ENGINE.mjs
/**
 * ============================================================================
 * FILE: server/FLOW_ENGINE.mjs — STEP 00 (FILE 04/16)
 * SPOT + REAL OPTION-CHAIN SCHEMA-1 ENGINE (BOUNDED 4-WORKER, RETRY, SWR)
 * ============================================================================
 *
 * Single Responsibility:
 *   Download official Upstox NSE/BSE gzip option metadata, fetch real Upstox
 *   v2 option chains for tracked spot indices and F&O equities (zero futures,
 *   zero fabricated prices/Greeks), encode them into compressed Schema-1
 *   snapshots with bounded concurrency (<= 4 workers), auth fail-fast,
 *   exponential backoff + circuit breaker, and Render-safe same-day SWR.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (CONFIG, getUpstoxToken, hasUpstoxToken, getIstDateKey)
 *              server/INSTRUMENTS_DATA.mjs (TRACKED_INDICES, TRACKED_STOCKS,
 *                isSpotInstrumentKey, resolveInstrumentSymbol,
 *                getInstrumentCatalogueStatus, subscribeCatalogue)
 *              server/PROVIDERS/INDEX.mjs (upstoxThrottle)
 *              getQuoteCache callback (injected from server/INDEX.mjs)
 *   - Exports: createFlowEngine
 *   - State:   Per-instance option master Map (symbol -> Map<expiry, lot|null>),
 *              revision-locked Schema-1 snapshot + series index Map, bounded
 *              IST minutes ring buffer (max 390), circuit-breaker counters,
 *              in-flight deduplication promises, and catalogue subscriber.
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs, server/INSTRUMENTS_DATA.mjs,
 *              server/PROVIDERS/INDEX.mjs
 *   - Used by: server/ROUTES/MARKET.mjs, server/INDEX.mjs
 * ============================================================================
 */

import { gunzipSync } from 'node:zlib';
import {
  CONFIG,
  getIstDateKey,
  getUpstoxToken,
  hasUpstoxToken,
} from './CONFIG.mjs';
import {
  TRACKED_INDICES,
  TRACKED_STOCKS,
  getInstrumentCatalogueStatus,
  isSpotInstrumentKey,
  resolveInstrumentSymbol,
  subscribeCatalogue,
} from './INSTRUMENTS_DATA.mjs';
import { upstoxThrottle } from './PROVIDERS/INDEX.mjs';

const IST_OFFSET_MS = CONFIG.MARKET_SESSION.IST_OFFSET_MINUTES * 60_000;
const SWR_MAX_STALE_MS = 5 * 60_000;
const MAX_MINUTES_HISTORY = 390;

/** @type {ReadonlySet<string>} */
const RETRYABLE_HTTP_SET = new Set(CONFIG.UPSTOX.RETRY.RETRYABLE_STATUSES);

/**
 * Priority order for core option indices so benchmark indices always lead sweeps.
 *
 * @type {Readonly<Record<string, number>>}
 */
const INDEX_PRIORITY = Object.freeze({
  NIFTY: 0,
  BANKNIFTY: 1,
  FINNIFTY: 2,
  MIDCPNIFTY: 3,
  SENSEX: 4,
});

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
 * Returns IST HHMM string (e.g. "0915") using CONFIG's UTC+05:30 offset.
 *
 * @param {number} [ms]
 * @returns {string}
 */
function hhmmIST(ms = Date.now()) {
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  return new Date(safeMs + IST_OFFSET_MS).toISOString().slice(11, 16).replace(':', '');
}

/**
 * Converts unknown input into a finite number or null (never fabricates zero).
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
 * Converts unknown input into a strictly positive finite number or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toPositive(value) {
  const n = toNum(value);
  return n !== null && n > 0 ? n : null;
}

/**
 * Converts unknown input into a non-negative finite number or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toNonNegative(value) {
  const n = toNum(value);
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
 * Rounds a nullable number to 2 decimal places while preserving null.
 *
 * @param {number | null} value
 * @returns {number | null}
 */
function round2(value) {
  return value === null ? null : Math.round(value * 100) / 100;
}

/**
 * Sanitizes option delta (bounded within [-1.05, 1.05]) to 4 decimals or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function sanitizeDelta(value) {
  const n = toNum(value);
  if (n === null || Math.abs(n) > 1.05) {
    return null;
  }
  return Math.round(n * 10_000) / 10_000;
}

/**
 * Sanitizes a bid/ask pair; drops both if the order book is inverted (bid > ask).
 *
 * @param {unknown} rawBid
 * @param {unknown} rawAsk
 * @returns {{ bid: number | null, ask: number | null }}
 */
function sanitizeBidAsk(rawBid, rawAsk) {
  const bid = round2(toNonNegative(rawBid));
  const ask = round2(toNonNegative(rawAsk));
  if (bid !== null && ask !== null && bid > 0 && ask > 0 && bid > ask) {
    return { bid: null, ask: null };
  }
  return { bid, ask };
}

/**
 * Deterministic comparator sorting Schema-1 tuples by strike ascending, then CE (0) -> PE (1).
 *
 * @param {readonly (number | null)[]} a
 * @param {readonly (number | null)[]} b
 * @returns {number}
 */
function compareRows(a, b) {
  const strikeDiff = (a[0] ?? 0) - (b[0] ?? 0);
  return strikeDiff !== 0 ? strikeDiff : (a[1] ?? 0) - (b[1] ?? 0);
}

/**
 * Creates an annotated Error carrying optional HTTP status & auth-failure flag.
 *
 * @param {string} message
 * @param {number} [status]
 * @returns {Error & { status?: number, isAuthError?: boolean }}
 */
function createHttpError(message, status) {
  /** @type {Error & { status?: number, isAuthError?: boolean }} */
  const err = new Error(message);
  if (typeof status === 'number') {
    err.status = status;
    err.isAuthError = status === 401 || status === 403;
  }
  return err;
}

/**
 * Delays execution with full jitter for exponential backoff retries.
 *
 * @param {number} attempt
 * @returns {Promise<void>}
 */
function sleepWithJitter(attempt) {
  const base = CONFIG.UPSTOX.RETRY.BASE_DELAY_MS;
  const cap = CONFIG.UPSTOX.RETRY.MAX_DELAY_MS;
  const maxWait = Math.min(cap, base * 2 ** attempt);
  const delay = Math.max(50, Math.floor(Math.random() * maxWait));
  return new Promise((resolve) => setTimeout(resolve, delay));
}

/**
 * Builds the active optionable spot universe with Core Indices prioritized first,
 * followed by F&O equities. Strictly excludes India VIX and non-spot keys.
 *
 * @returns {Array<{ symbol: string, name: string, instrumentKey: string, kind: 'index' | 'stock' }>}
 */
function currentUniverse() {
  const indices = TRACKED_INDICES
    .filter((item) => item.symbol !== 'INDIAVIX' && isSpotInstrumentKey(item.instrumentKey))
    .map((item) => ({
      symbol: item.symbol,
      name: item.name,
      instrumentKey: item.instrumentKey,
      kind: /** @type {'index'} */ ('index'),
    }))
    .sort((a, b) => {
      const pa = Object.hasOwn(INDEX_PRIORITY, a.symbol) ? INDEX_PRIORITY[a.symbol] : 99;
      const pb = Object.hasOwn(INDEX_PRIORITY, b.symbol) ? INDEX_PRIORITY[b.symbol] : 99;
      return pa - pb || a.symbol.localeCompare(b.symbol);
    });

  const stocks = TRACKED_STOCKS
    .filter((item) => isSpotInstrumentKey(item.instrumentKey))
    .map((item) => ({
      symbol: item.symbol,
      name: item.name,
      instrumentKey: item.instrumentKey,
      kind: /** @type {'stock'} */ ('stock'),
    }));

  return [...indices, ...stocks];
}

/**
 * Encodes one real Upstox option leg into the exact 18-column Schema-1 tuple.
 *
 * Tuple layout:
 *   0 strike | 1 side (0=CE, 1=PE) | 2 LTP | 3 prevClose | 4 OI | 5 prevOI |
 *   6 volume | 7 prevVolume | 8 avgPrice | 9 IV | 10 bid | 11 ask |
 *   12 bidQty | 13 askQty | 14 dayHigh | 15 dayLow | 16 lastTradeAt | 17 delta
 *
 * @param {number} strike
 * @param {0 | 1} side
 * @param {unknown} leg
 * @returns {Array<number | null> | null}
 */
function encodeTuple(strike, side, leg) {
  if (!isPlainObject(leg) || !isPlainObject(leg.market_data)) {
    return null;
  }

  const md = leg.market_data;
  const greeks = isPlainObject(leg.option_greeks) ? leg.option_greeks : {};
  const book = sanitizeBidAsk(md.bid_price, md.ask_price);

  return [
    strike,
    side,
    round2(toNonNegative(md.ltp)),
    round2(toPositive(md.close_price)),
    toNonNegativeInt(md.oi),
    toNonNegativeInt(md.prev_oi),
    toNonNegativeInt(md.volume),
    null,
    round2(toPositive(md.average_price)),
    round2(toNonNegative(greeks.iv)),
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
 * @param {number} now
 */
function encodeSeries(underlying, expiry, lot, rows, quote, now) {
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
  if (spot === null || !Number.isInteger(lot) || lot <= 0) {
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
      const encoded = encodeTuple(strike, side, leg);
      if (!encoded) {
        continue;
      }

      strikes.add(strike);
      const oi = encoded[4] ?? 0;
      const volume = encoded[6] ?? 0;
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
  const atm = ladder.reduce((best, strike) =>
    Math.abs(strike - spot) < Math.abs(best - spot) ? strike : best
  );

  return {
    s: underlying.symbol,
    k: underlying.kind,
    e: expiry,
    lot,
    ls: 'api',
    t: now,
    tp: null,
    sp: round2(spot),
    pc: round2(toPositive(quoteObj?.prevClose)),
    atm,
    r: active.sort(compareRows),
    ks: ladder,
    z: idle.sort(compareRows),
  };
}
/**
 * Creates one isolated Flow Engine instance per server process.
 *
 * @param {{ getQuoteCache?: () => Map<string, unknown> }} [options]
 */
export function createFlowEngine({ getQuoteCache } = {}) {
  /** @type {Map<string, Map<string, number | null>>} */
  let master = new Map();
  let masterRevision = -1;
  let marketRevision = -1;
  let masterDay = '';
  let masterAt = 0;

  /** @type {Promise<void> | null} */
  let refreshPromise = null;

  /** @type {Record<string, unknown> | null} */
  let cachedMarket = null;
  /** @type {Map<string, Record<string, unknown>>} */
  let cachedSeriesBySymbol = new Map();
  let marketAt = 0;
  /** @type {Promise<Record<string, unknown>> | null} */
  let marketBuilding = null;

  // Bounded intraday minutes ring buffer (resets on IST calendar rollover).
  let minutesDate = '';
  /** @type {Array<[string, number]>} */
  let minutesHistory = [];

  // Lightweight circuit breaker for upstream Upstox option-chain outages.
  let consecutiveFailures = 0;
  let circuitOpenUntil = 0;

  let destroyed = false;

  let lastStatus = {
    ready: false,
    error: /** @type {string | null} */ (null),
    refreshedAt: /** @type {number | null} */ (null),
    mapped: 0,
    lastMarketAt: /** @type {number | null} */ (null),
    lastSeriesCount: 0,
    lastMissingCount: 0,
    circuitOpenUntil: /** @type {number | null} */ (null),
  };

  /**
   * Invalidates cached market snapshot whenever the daily F&O catalogue rotates.
   */
  function invalidateSnapshot() {
    cachedMarket = null;
    cachedSeriesBySymbol = new Map();
    marketAt = 0;
    marketRevision = -1;
  }

  const unsubscribeCatalogue = subscribeCatalogue(() => {
    if (destroyed) {
      return;
    }
    invalidateSnapshot();
    masterRevision = -1;
  });

  /**
   * Records a successful upstream request and resets the circuit breaker.
   */
  function recordUpstreamSuccess() {
    consecutiveFailures = 0;
    circuitOpenUntil = 0;
  }

  /**
   * Records a retryable upstream failure and opens the circuit on threshold breach.
   */
  function recordUpstreamFailure() {
    consecutiveFailures += 1;
    if (consecutiveFailures >= CONFIG.UPSTOX.RETRY.CIRCUIT_FAILURE_THRESHOLD) {
      circuitOpenUntil = Date.now() + CONFIG.UPSTOX.RETRY.CIRCUIT_COOLDOWN_MS;
      consecutiveFailures = 0;
    }
  }

  /**
   * Executes one throttled Upstox GET call with exponential backoff + jitter
   * for transient statuses and immediate fail-fast on 401/403 auth errors.
   *
   * @param {string} reqPath
   * @returns {Promise<unknown>}
   */
  async function apiGet(reqPath) {
    if (!hasUpstoxToken()) {
      throw createHttpError('UPSTOX_ACCESS_TOKEN is not set.', 401);
    }

    if (circuitOpenUntil > Date.now()) {
      throw createHttpError('Upstox option-chain circuit breaker is cooling down.', 503);
    }

    const maxAttempts = Math.max(1, CONFIG.UPSTOX.RETRY.MAX_ATTEMPTS);

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const token = getUpstoxToken();
      if (!token) {
        throw createHttpError('UPSTOX_ACCESS_TOKEN is not set.', 401);
      }

      await upstoxThrottle();

      try {
        const response = await fetch(`${CONFIG.UPSTOX.API_BASE}${reqPath}`, {
          headers: {
            Accept: 'application/json',
            'Api-Version': '2.0',
            Authorization: `Bearer ${token}`,
          },
          signal: AbortSignal.timeout(CONFIG.UPSTOX.REQUEST_TIMEOUT_MS),
        });

        if (response.status === 401 || response.status === 403) {
          throw createHttpError(`Upstox authentication rejected (HTTP ${response.status}).`, response.status);
        }

        if (!response.ok) {
          const retryable = RETRYABLE_HTTP_SET.has(response.status);
          if (retryable && attempt + 1 < maxAttempts) {
            await sleepWithJitter(attempt);
            continue;
          }
          if (retryable) {
            recordUpstreamFailure();
          }
          throw createHttpError(`Upstox HTTP ${response.status}`, response.status);
        }

        const body = await response.json();
        if (isPlainObject(body) && body.status && body.status !== 'success') {
          throw createHttpError('Upstox option-chain request failed', 502);
        }

        recordUpstreamSuccess();
        return isPlainObject(body) ? body.data : null;
      } catch (err) {
        /** @type {{ isAuthError?: boolean, status?: number }} */
        const meta = err && typeof err === 'object' ? err : {};
        if (meta.isAuthError) {
          throw err;
        }

        const isNetworkOrTimeout = typeof meta.status !== 'number';
        if (isNetworkOrTimeout && attempt + 1 < maxAttempts) {
          await sleepWithJitter(attempt);
          continue;
        }

        if (isNetworkOrTimeout) {
          recordUpstreamFailure();
        }
        throw err;
      }
    }

    throw createHttpError('Upstox option-chain request exhausted retries.', 503);
  }

  /**
   * Downloads official NSE/BSE instrument master archives and atomically builds
   * CE/PE expiry & lot-size metadata for the current spot universe.
   * Conflicting lot sizes for the same expiry are marked unavailable (never guessed).
   *
   * @param {boolean} [force]
   * @returns {Promise<void>}
   */
  async function refreshMaster(force = false) {
    const today = getIstDateKey();
    const revision = getInstrumentCatalogueStatus().revision;
    const ttlMs = CONFIG.TIMERS.INSTRUMENT_MASTER_TTL_MS;

    const masterIsFresh =
      masterRevision === revision &&
      masterDay === today &&
      master.size > 0 &&
      Date.now() - masterAt < ttlMs;

    if (!force && masterIsFresh) {
      return;
    }

    if (refreshPromise) {
      return refreshPromise;
    }

    refreshPromise = (async () => {
      const universe = currentUniverse();
      const wanted = new Map(
        universe.map((item) => [item.instrumentKey.toUpperCase(), item.symbol])
      );
      /** @type {Map<string, Map<string, number | null>>} */
      const next = new Map();

      try {
        const urls = CONFIG.UPSTOX.INSTRUMENTS_URLS;
        if (!Array.isArray(urls) || urls.length === 0) {
          throw new Error('Instrument master URLs missing');
        }

        for (const url of urls) {
          const response = await fetch(url, {
            signal: AbortSignal.timeout(CONFIG.UPSTOX.INSTRUMENTS_DOWNLOAD_TIMEOUT_MS),
          });
          if (!response.ok) {
            throw new Error(`Instrument master HTTP ${response.status}`);
          }

          const compressed = Buffer.from(await response.arrayBuffer());
          const rows = JSON.parse(gunzipSync(compressed).toString('utf8'));
          if (!Array.isArray(rows) || rows.length === 0) {
            throw new Error('Instrument master archive is empty or invalid');
          }

          for (const raw of rows) {
            if (!isPlainObject(raw)) {
              continue;
            }

            if (raw.segment !== 'NSE_FO' && raw.segment !== 'BSE_FO') {
              continue;
            }

            const instrumentType = typeof raw.instrument_type === 'string'
              ? raw.instrument_type.trim().toUpperCase()
              : '';
            if (instrumentType !== 'CE' && instrumentType !== 'PE') {
              continue;
            }

            const key = typeof raw.underlying_key === 'string'
              ? raw.underlying_key.trim().toUpperCase()
              : '';
            const symbol = wanted.get(key);
            const expiryMs = toPositive(raw.expiry);
            const lot = toPositive(raw.lot_size);

            if (!symbol || expiryMs === null || lot === null || !Number.isInteger(lot)) {
              continue;
            }

            const expiry = getIstDateKey(expiryMs);
            if (expiry < today) {
              continue;
            }

            let held = next.get(symbol);
            if (!held) {
              held = new Map();
              next.set(symbol, held);
            }

            const prior = held.get(expiry);
            if (prior === undefined) {
              held.set(expiry, lot);
            } else if (prior !== lot) {
              // Conflicting lot sizes for the same expiry: mark unavailable instead of guessing.
              held.set(expiry, null);
            }
          }
        }

        if (next.size === 0) {
          throw new Error('No matching current option contracts found');
        }

        if (getInstrumentCatalogueStatus().revision !== revision) {
          throw new Error('Catalogue changed during master refresh');
        }

        master = next;
        masterRevision = revision;
        masterDay = today;
        masterAt = Date.now();
        invalidateSnapshot();

        lastStatus = {
          ...lastStatus,
          ready: true,
          error: null,
          refreshedAt: masterAt,
          mapped: master.size,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        lastStatus = {
          ...lastStatus,
          ready: false,
          error: message,
          refreshedAt: masterAt || null,
          mapped: master.size,
        };
        throw new Error(`Option instrument master unavailable: ${message}`);
      }
    })().finally(() => {
      refreshPromise = null;
    });

    return refreshPromise;
  }

  /**
   * Fetches one real option chain from Upstox v2 for an underlying and expiry.
   *
   * @param {{ instrumentKey: string }} underlying
   * @param {string} expiry
   * @returns {Promise<unknown[]>}
   */
  async function fetchChain(underlying, expiry) {
    const query =
      `${CONFIG.UPSTOX.ENDPOINTS.OPTION_CHAIN}` +
      `?instrument_key=${encodeURIComponent(underlying.instrumentKey)}` +
      `&expiry_date=${encodeURIComponent(expiry)}`;
    const data = await apiGet(query);
    if (!Array.isArray(data) || data.length === 0) {
      throw new Error('Empty option chain');
    }
    return data;
  }

  /**
   * Appends or updates the bounded IST minute bucket ring buffer.
   *
   * @param {string} date
   * @param {number} now
   * @returns {Array<[string, number]>}
   */
  function recordMinuteStamp(date, now) {
    if (date !== minutesDate) {
      minutesDate = date;
      minutesHistory = [];
    }

    const hhmm = hhmmIST(now);
    const last = minutesHistory[minutesHistory.length - 1];
    if (last && last[0] === hhmm) {
      last[1] = now;
    } else {
      minutesHistory.push([hhmm, now]);
      if (minutesHistory.length > MAX_MINUTES_HISTORY) {
        minutesHistory.shift();
      }
    }

    return minutesHistory.map((pair) => [pair[0], pair[1]]);
  }
  /**
   * Builds one full Schema-1 option-chain snapshot using at most MAX_WORKERS (<= 4).
   * Aborts remaining workers immediately on 401/403 authentication errors or
   * catalogue revision changes; never publishes an empty snapshot.
   *
   * @returns {Promise<Record<string, unknown>>}
   */
  async function buildMarket() {
    if (marketBuilding) {
      return marketBuilding;
    }

    marketBuilding = (async () => {
      const revision = getInstrumentCatalogueStatus().revision;
      await refreshMaster();

      if (getInstrumentCatalogueStatus().revision !== revision) {
        throw new Error('Catalogue changed during market build');
      }

      const now = Date.now();
      const date = getIstDateKey(now);
      const universe = currentUniverse();
      /** @type {Array<Record<string, unknown>>} */
      const series = [];
      /** @type {Record<string, string[]>} */
      const ladders = {};
      /** @type {string[]} */
      const failures = [];
      const quotes = typeof getQuoteCache === 'function' ? getQuoteCache() : new Map();

      let cursor = 0;
      let abortSweep = false;
      /** @type {Error | null} */
      let authAbortError = null;

      const workerCount = Math.min(4, Math.max(1, CONFIG.UPSTOX.MAX_WORKERS || 4));

      async function worker() {
        while (!abortSweep && !destroyed && cursor < universe.length) {
          const underlying = universe[cursor];
          cursor += 1;

          const held = master.get(underlying.symbol);
          /** @type {string[]} */
          const expiries = [];
          if (held) {
            for (const [exp, lotVal] of held.entries()) {
              if (exp >= date && typeof lotVal === 'number' && lotVal > 0) {
                expiries.push(exp);
              }
            }
            expiries.sort();
          }

          if (expiries.length === 0) {
            failures.push(underlying.symbol);
            continue;
          }

          ladders[underlying.symbol] = expiries;
          const nearestExpiry = expiries[0];
          const lot = held ? held.get(nearestExpiry) : null;
          if (typeof lot !== 'number' || lot <= 0) {
            failures.push(underlying.symbol);
            continue;
          }

          try {
            const rows = await fetchChain(underlying, nearestExpiry);
            const quote = quotes instanceof Map ? quotes.get(underlying.symbol) : undefined;
            const encoded = encodeSeries(underlying, nearestExpiry, lot, rows, quote, Date.now());
            if (encoded) {
              series.push(encoded);
            } else {
              failures.push(underlying.symbol);
            }
          } catch (err) {
            /** @type {{ isAuthError?: boolean }} */
            const meta = err && typeof err === 'object' ? err : {};
            if (meta.isAuthError) {
              abortSweep = true;
              authAbortError = err instanceof Error ? err : new Error('Upstox authentication failed');
              return;
            }
            failures.push(underlying.symbol);
          }
        }
      }

      await Promise.all(Array.from({ length: workerCount }, () => worker()));

      if (authAbortError) {
        lastStatus = {
          ...lastStatus,
          error: authAbortError.message,
          circuitOpenUntil: circuitOpenUntil > Date.now() ? circuitOpenUntil : null,
        };
        throw authAbortError;
      }

      if (getInstrumentCatalogueStatus().revision !== revision) {
        throw new Error('Catalogue changed during market build');
      }

      if (series.length === 0) {
        const errMsg = 'No real option-chain data available';
        lastStatus = {
          ...lastStatus,
          error: errMsg,
          lastMissingCount: failures.length,
          circuitOpenUntil: circuitOpenUntil > Date.now() ? circuitOpenUntil : null,
        };
        throw new Error(errMsg);
      }

      series.sort((a, b) => String(a.s).localeCompare(String(b.s)));

      /** @type {Map<string, Record<string, unknown>>} */
      const nextSeriesMap = new Map();
      for (const item of series) {
        if (typeof item.s === 'string') {
          nextSeriesMap.set(item.s, item);
        }
      }

      const minutes = recordMinuteStamp(date, now);
      const snapshot = {
        schema: 1,
        t: now,
        date,
        series,
        minutes,
        ladders,
        status: failures.length > 0 ? 'partial' : 'complete',
        missingCount: failures.length,
      };

      cachedMarket = snapshot;
      cachedSeriesBySymbol = nextSeriesMap;
      marketAt = Date.now();
      marketRevision = revision;

      lastStatus = {
        ...lastStatus,
        ready: true,
        error: null,
        lastMarketAt: marketAt,
        lastSeriesCount: series.length,
        lastMissingCount: failures.length,
        circuitOpenUntil: circuitOpenUntil > Date.now() ? circuitOpenUntil : null,
      };

      return snapshot;
    })().finally(() => {
      marketBuilding = null;
    });

    return marketBuilding;
  }

  /**
   * Initializes the option-contract master archive.
   */
  async function init() {
    return refreshMaster();
  }

  /**
   * Returns a fresh same-day Schema-1 snapshot, serves bounded same-day SWR
   * while refreshing in the background (prevents Render 30s request timeouts),
   * or awaits a full build when cold.
   *
   * @param {{ force?: boolean }} [options]
   * @returns {Promise<Record<string, unknown>>}
   */
  async function getMarket({ force = false } = {}) {
    const today = getIstDateKey();
    const currentRevision = getInstrumentCatalogueStatus().revision;
    const freshTtlMs = CONFIG.CACHE.MARKET_CHAIN_TTL_MS;

    const sameDayValid =
      cachedMarket !== null &&
      cachedMarket.date === today &&
      marketRevision === currentRevision;

    if (!force && sameDayValid) {
      const ageMs = Date.now() - marketAt;
      if (ageMs < freshTtlMs) {
        return cachedMarket;
      }

      // Same-day SWR window: return last valid snapshot immediately and refresh in background.
      if (ageMs < SWR_MAX_STALE_MS) {
        if (!marketBuilding && circuitOpenUntil <= Date.now()) {
          void buildMarket().catch(() => {
            // Background SWR failure is captured in lastStatus; keep serving valid same-day cache.
          });
        }
        return cachedMarket;
      }
    }

    return buildMarket();
  }

  /**
   * O(1) lookup for a single underlying's latest same-day Schema-1 series.
   *
   * @param {string} symbol
   * @returns {Record<string, unknown> | null}
   */
  function getSeries(symbol) {
    if (!cachedMarket || cachedMarket.date !== getIstDateKey()) {
      return null;
    }
    const resolved = resolveInstrumentSymbol(symbol) || String(symbol || '').trim().toUpperCase();
    return cachedSeriesBySymbol.get(resolved) ?? null;
  }

  /**
   * Returns a shallow copy of the current same-day expiry ladders map.
   *
   * @returns {Record<string, string[]>}
   */
  function getLadders() {
    if (!cachedMarket || cachedMarket.date !== getIstDateKey()) {
      return {};
    }
    const raw = cachedMarket.ladders;
    return isPlainObject(raw) ? /** @type {Record<string, string[]>} */ ({ ...raw }) : {};
  }

  /**
   * Returns factual Flow Engine telemetry for status/diagnostics integration.
   */
  function getStatus() {
    return {
      ...lastStatus,
      circuitOpenUntil: circuitOpenUntil > Date.now() ? circuitOpenUntil : null,
      building: marketBuilding !== null,
    };
  }

  /**
   * Releases catalogue subscriptions and in-memory references on server shutdown.
   */
  function destroy() {
    destroyed = true;
    unsubscribeCatalogue();
    invalidateSnapshot();
    master.clear();
    minutesHistory = [];
  }

  return {
    init,
    getMarket,
    refreshMaster,
    getSeries,
    getLadders,
    getStatus,
    invalidateSnapshot,
    destroy,
  };
}
