/**
 * FILE: server/PROVIDERS/UPSTOX.mjs — Step 06/16
 *
 * Upstox V3 spot stream and REST spot/options provider.
 *
 * Credentials remain on the server.
 * No futures feed or synthetic prices.
 *
 * Upstox API availability, permissions and final integration
 * need live tests.
 */

import { gunzipSync } from 'node:zlib';
import protobuf from 'protobufjs';

import { CONFIG } from '../CONFIG.mjs';

import {
  resolveInstrumentSymbol as resolveMasterSymbol,
} from '../INSTRUMENTS_DATA.mjs';

const INDEX_OPTIONS = new Set([
  'NIFTY',
  'BANKNIFTY',
  'FINNIFTY',
  'MIDCPNIFTY',
  'SENSEX',
  'BANKEX',
]);

const HIST_INTERVALS = new Set([
  '1minute',
  '30minute',
  'day',
  'week',
  'month',
]);

const INTRA_INTERVALS = new Set([
  '1minute',
  '30minute',
]);

const MASTER_TTL = 6 * 60 * 60_000;

const ymd = (ms = Date.now()) =>
  new Date(ms + 330 * 60_000)
    .toISOString()
    .slice(0, 10);

const numeric = (value) => {
  if (value == null || value === '') {
    return null;
  }

  const n = Number(value);

  return Number.isFinite(n) ? n : null;
};

const pos = (value) => {
  const n = numeric(value);

  return n !== null && n > 0
    ? n
    : null;
};

const nn = (value) => {
  const n = numeric(value);

  return n !== null && n >= 0
    ? n
    : null;
};

const r2 = (n) =>
  n === null
    ? null
    : Math.round(n * 100) / 100;

const epoch = (value) => {
  const n = pos(value);

  return n === null
    ? null
    : Math.round(
        n < 1e12 ? n * 1000 : n
      );
};

const spotKey = (key) =>
  /^(NSE_EQ|BSE_EQ|NSE_INDEX|BSE_INDEX)\|[^|]+$/i.test(
    String(key || '')
  );

/**
 * Shared per-second limiter.
 *
 * Other Upstox rate-limit windows still require verification.
 */
const stamps = [];

let queue = Promise.resolve();

export function upstoxThrottle() {
  const max = Math.max(
    1,
    CONFIG.UPSTOX.MAX_REQUESTS_PER_SECOND || 10
  );

  const next = queue.then(async () => {
    for (;;) {
      const now = Date.now();

      while (
        stamps.length &&
        now - stamps[0] >= 1000
      ) {
        stamps.shift();
      }

      if (stamps.length < max) {
        stamps.push(now);
        return;
      }

      await new Promise((resolve) =>
        setTimeout(
          resolve,
          Math.max(
            5,
            1005 - (now - stamps[0])
          )
        )
      );
    }
  });

  queue = next.catch(() => {});

  return next;
}

/**
 * Minimal field-compatible subset of the official Upstox V3 schema.
 *
 * Unknown protobuf fields are skipped. In particular,
 * FeedResponse field 4 is marketInfo in the official schema;
 * it is not interpreted here as a quote map.
 *
 * The fields used below retain the official V3 field numbers.
 */
const PROTO = `
syntax = "proto3";

package mp;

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
}

message MarketOHLC {
  repeated OHLC ohlc = 1;
}

message MarketFullFeed {
  LTPC ltpc = 1;
  MarketOHLC marketOHLC = 4;
  double atp = 5;
  int64 vtt = 6;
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

const FeedResponse = protobuf
  .parse(PROTO)
  .root.lookupType('mp.FeedResponse');

/**
 * Weekday clock approximation only.
 *
 * This is not an exchange-holiday calendar.
 */
export function isDomesticMarketOpen(
  nowMs = Date.now()
) {
  const ist = new Date(
    nowMs + 330 * 60_000
  );

  const day = ist.getUTCDay();

  const minutes =
    ist.getUTCHours() * 60 +
    ist.getUTCMinutes();

  return (
    day >= 1 &&
    day <= 5 &&
    minutes >= 555 &&
    minutes <= 930
  );
}

/**
 * Create one Upstox provider.
 *
 * @param {Array} initialUniverse
 */
export function createUpstoxProvider(
  initialUniverse = []
) {
  let universe = [];

  let bySymbol = new Map();
  let byKey = new Map();

  let optionMap = new Map();
  let masterAt = 0;
  let masterDay = '';
  let loading = null;

  const quotes = new Map();
  const premiums = new Map();

  let ws = null;

  let reconnectTimer = null;
  let flushTimer = null;
  let subscriptionTimers = [];

  let stopped = true;
  let generation = 0;

  let callback = null;
  let buffer = {};

  let connectionStatus =
    CONFIG.UPSTOX.ACCESS_TOKEN
      ? 'disconnected'
      : 'no-token';

  let connectionError =
    CONFIG.UPSTOX.ACCESS_TOKEN
      ? null
      : 'Set UPSTOX_ACCESS_TOKEN in server environment.';

  let lastTickAt = null;
  let quoteDay = ymd();

  /**
   * Replace the provider's spot universe.
   *
   * This method is available for the future refresh coordinator.
   * The coordinator must call it after validating a new universe.
   */
  function setUniverse(items) {
    if (!Array.isArray(items)) {
      throw new Error(
        'Instrument universe must be an array'
      );
    }

    const syms = new Map();
    const keys = new Map();
    const next = [];

    for (const item of items) {
      if (
        !item?.symbol ||
        !spotKey(item.instrumentKey)
      ) {
        continue;
      }

      const resolved = resolveMasterSymbol(
        item.symbol
      );

      const sym = String(
        resolved || item.symbol
      )
        .trim()
        .toUpperCase();

      const key =
        item.instrumentKey.toUpperCase();

      // Shared index roles use one actual subscription.
      if (keys.has(key)) {
        continue;
      }

      if (syms.has(sym)) {
        throw new Error(
          `Duplicate spot symbol: ${sym}`
        );
      }

      const record = {
        ...item,
        symbol: sym,
      };

      syms.set(sym, record);
      keys.set(key, sym);
      next.push(record);
    }

    if (!next.length) {
      throw new Error(
        'No valid spot instruments in universe'
      );
    }

    generation++;

    universe = next;
    bySymbol = syms;
    byKey = keys;

    optionMap = new Map();
    masterAt = 0;
    masterDay = '';

    quotes.clear();
    premiums.clear();

    buffer = {};
    quoteDay = ymd();

    /*
     * A new subscription set needs a clean reconnect.
     */
    if (!stopped) {
      clearTimers();

      if (ws) {
        try {
          ws.close();
        } catch {
          // Ignore close errors during replacement.
        }

        ws = null;
      }

      void connect();
    }
  }

  setUniverse(initialUniverse);

  /**
   * Clear reconnect, subscription and flush timers.
   */
  function clearTimers() {
    for (const timer of subscriptionTimers) {
      clearTimeout(timer);
    }

    subscriptionTimers = [];

    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
    }

    if (flushTimer) {
      clearTimeout(flushTimer);
    }

    reconnectTimer = null;
    flushTimer = null;
  }

  /**
   * Clear prior calendar-day values before accepting a new day.
   */
  function rollDay() {
    const day = ymd();

    if (day !== quoteDay) {
      quotes.clear();
      premiums.clear();

      buffer = {};
      quoteDay = day;
    }
  }

  /**
   * Resolve only symbols and keys present in this provider universe.
   */
  function resolveSymbol(input) {
    const s = String(input || '').trim();
    const upper = s.toUpperCase();

    const directKey = byKey.get(
      upper.replace(':', '|')
    );

    if (directKey) {
      return directKey;
    }

    const directSymbol =
      bySymbol.get(upper)?.symbol;

    if (directSymbol) {
      return directSymbol;
    }

    const master = resolveMasterSymbol(s);

    return master && bySymbol.has(master)
      ? master
      : null;
  }

  function resolveInstrumentKey(input) {
    const sym = resolveSymbol(input);

    return sym
      ? bySymbol.get(sym)?.instrumentKey || null
      : null;
  }

  /**
   * Server-side authenticated Upstox GET.
   */
  async function apiGet(path) {
    const token =
      CONFIG.UPSTOX.ACCESS_TOKEN;

    if (!token) {
      throw new Error(
        'UPSTOX_ACCESS_TOKEN is not set'
      );
    }

    await upstoxThrottle();

    const res = await fetch(
      `${CONFIG.UPSTOX.API_BASE}${path}`,
      {
        headers: {
          Accept: 'application/json',
          'Api-Version': '2.0',
          Authorization: `Bearer ${token}`,
        },

        signal: AbortSignal.timeout(
          CONFIG.UPSTOX.REQUEST_TIMEOUT_MS
        ),
      }
    );

    if (!res.ok) {
      const err = new Error(
        `Upstox HTTP ${res.status}`
      );

      err.status = res.status;

      throw err;
    }

    const body = await res.json();

    if (
      body.status &&
      body.status !== 'success'
    ) {
      throw new Error(
        'Upstox API response failed'
      );
    }

    return body.data;
  }

  /**
   * Map current CE/PE expiry dates from official instrument masters.
   *
   * Build in a temporary map first and replace only after the
   * configured master downloads succeed.
   */
  async function ensureInstrumentMaps(
    force = false
  ) {
    if (loading) {
      return loading;
    }

    const fresh =
      masterDay === ymd() &&
      optionMap.size > 0 &&
      Date.now() - masterAt < MASTER_TTL;

    if (!force && fresh) {
      return;
    }

    const startGeneration = generation;

    loading = (async () => {
      const next = new Map();
      const today = ymd();

      const urls =
        CONFIG.UPSTOX.INSTRUMENTS_URLS;

      if (
        !Array.isArray(urls) ||
        !urls.length
      ) {
        throw new Error(
          'No instrument master URLs'
        );
      }

      for (const url of urls) {
        const res = await fetch(url, {
          signal: AbortSignal.timeout(
            CONFIG.UPSTOX
              .INSTRUMENTS_DOWNLOAD_TIMEOUT_MS
          ),
        });

        if (!res.ok) {
          throw new Error(
            `Instrument master HTTP ${res.status}`
          );
        }

        const compressed = Buffer.from(
          await res.arrayBuffer()
        );

        const rows = JSON.parse(
          gunzipSync(compressed).toString('utf8')
        );

        if (
          !Array.isArray(rows) ||
          !rows.length
        ) {
          throw new Error(
            'Invalid instrument master'
          );
        }

        for (const row of rows) {
          const segmentAllowed =
            ['NSE_FO', 'BSE_FO'].includes(
              row.segment
            );

          const instrumentType = String(
            row.instrument_type
          ).toUpperCase();

          const typeAllowed =
            ['CE', 'PE'].includes(
              instrumentType
            );

          if (!segmentAllowed || !typeAllowed) {
            continue;
          }

          const key = String(
            row.underlying_key || ''
          ).toUpperCase();

          const sym = byKey.get(key);
          const ms = pos(row.expiry);

          if (
            !sym ||
            !ms ||
            ymd(ms) < today
          ) {
            continue;
          }

          let dates = next.get(sym);

          if (!dates) {
            dates = new Set();
            next.set(sym, dates);
          }

          dates.add(ymd(ms));
        }
      }

      if (!next.size) {
        throw new Error(
          'No current option contracts matched the spot universe'
        );
      }

      if (startGeneration !== generation) {
        throw new Error(
          'Universe changed during master refresh'
        );
      }

      optionMap = next;
      masterDay = today;
      masterAt = Date.now();
    })().finally(() => {
      loading = null;
    });

    return loading;
  }

  /**
   * Store a quote without inventing missing previous-close or OHLC.
   */
  function storeQuote(sym, raw) {
    rollDay();

    const previous =
      quotes.get(sym) || {};

    const ltp =
      pos(raw.ltp) ??
      pos(previous.ltp);

    if (ltp === null) {
      return null;
    }

    const prevClose =
      pos(raw.prevClose) ??
      pos(previous.prevClose);

    const next = {
      symbol: sym,

      ltp: r2(ltp),

      prevClose: r2(prevClose),

      changePct:
        prevClose === null
          ? null
          : r2(
              ((ltp - prevClose) / prevClose) *
                100
            ),

      open: r2(
        pos(raw.open) ??
        pos(previous.open)
      ),

      high: r2(
        pos(raw.high) ??
        pos(previous.high)
      ),

      low: r2(
        pos(raw.low) ??
        pos(previous.low)
      ),

      volume:
        nn(raw.volume) ??
        nn(previous.volume),

      vwap:
        pos(raw.vwap) ??
        pos(previous.vwap),

      lastTradeAt:
        epoch(raw.lastTradeAt) ??
        previous.lastTradeAt ??
        null,
    };

    quotes.set(sym, next);

    return next;
  }

  /**
   * Batch quote callbacks instead of sending one callback per frame.
   */
  function scheduleFlush() {
    if (flushTimer) {
      return;
    }

    flushTimer = setTimeout(() => {
      flushTimer = null;

      const batch = buffer;
      buffer = {};

      if (Object.keys(batch).length) {
        lastTickAt = Date.now();
        callback?.(batch);
      }
    }, CONFIG.STREAM.TICK_BATCH_FLUSH_MS);
  }

  /**
   * Decode supported V3 spot-feed fields.
   */
  function decodeFrame(bytes) {
    const frame = FeedResponse.decode(bytes);

    for (
      const [key, feed] of
      Object.entries(frame.feeds || {})
    ) {
      const sym = resolveSymbol(key);

      if (!sym) {
        continue;
      }

      const full =
        feed.fullFeed?.marketFF ||
        feed.fullFeed?.indexFF;

      const ltpc =
        full?.ltpc ||
        feed.ltpc;

      if (
        !ltpc ||
        !pos(ltpc.ltp)
      ) {
        continue;
      }

      /*
       * Use only daily OHLC for daily open/high/low.
       */
      const daily =
        full?.marketOHLC?.ohlc?.find(
          (item) => item.interval === '1d'
        );

      const quote = storeQuote(sym, {
        ltp: ltpc.ltp,
        prevClose: ltpc.cp,
        lastTradeAt: ltpc.ltt,

        open: daily?.open,
        high: daily?.high,
        low: daily?.low,

        volume: full?.vtt,
        vwap: full?.atp,
      });

      if (quote) {
        buffer[sym] = quote;
      }
    }

    if (Object.keys(buffer).length) {
      scheduleFlush();
    }
  }

  /**
   * Schedule a reconnect after a connection failure.
   */
  function reconnect() {
    if (
      stopped ||
      reconnectTimer
    ) {
      return;
    }

    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connect();
    }, 5000);
  }

  /**
   * Authorize and connect to the Upstox V3 WebSocket.
   */
  async function connect() {
    if (stopped || ws) {
      return;
    }

    const id = generation;

    if (!CONFIG.UPSTOX.ACCESS_TOKEN) {
      connectionStatus = 'no-token';
      return;
    }

    connectionStatus = 'connecting';
    connectionError = null;

    try {
      const auth = await apiGet(
        '/v3/feed/market-data-feed/authorize'
      );

      const url =
        auth?.authorized_redirect_uri ||
        auth?.authorizedRedirectUri;

      if (
        !url ||
        !/^wss:\/\//i.test(url)
      ) {
        throw new Error(
          'Invalid authorized WebSocket URL'
        );
      }

      if (
        stopped ||
        id !== generation
      ) {
        return;
      }

      const socket = new WebSocket(url);

      ws = socket;
      socket.binaryType = 'arraybuffer';

      socket.onopen = () => {
        if (
          stopped ||
          id !== generation
        ) {
          socket.close();
          return;
        }

        connectionStatus = 'connected';
        connectionError = null;

        const keys = universe.map(
          (item) => item.instrumentKey
        );

        for (
          let i = 0;
          i < keys.length;
          i += 50
        ) {
          const chunk = keys.slice(
            i,
            i + 50
          );

          subscriptionTimers.push(
            setTimeout(() => {
              if (
                socket.readyState ===
                WebSocket.OPEN
              ) {
                const payload = {
                  guid: `spot_${id}_${i}`,
                  method: 'sub',

                  data: {
                    mode: 'full',
                    instrumentKeys: chunk,
                  },
                };

                /*
                 * Upstox V3 expects binary subscription messages.
                 */
                socket.send(
                  new TextEncoder().encode(
                    JSON.stringify(payload)
                  )
                );
              }
            }, Math.floor(i / 50) * 350)
          );
        }
      };

      socket.onmessage = async (event) => {
        try {
          let bytes;

          if (
            event.data instanceof ArrayBuffer
          ) {
            bytes = new Uint8Array(
              event.data
            );
          } else if (
            ArrayBuffer.isView(event.data)
          ) {
            bytes = new Uint8Array(
              event.data.buffer,
              event.data.byteOffset,
              event.data.byteLength
            );
          } else if (
            typeof Blob !== 'undefined' &&
            event.data instanceof Blob
          ) {
            bytes = new Uint8Array(
              await event.data.arrayBuffer()
            );
          }

          if (
            bytes &&
            id === generation &&
            !stopped
          ) {
            decodeFrame(bytes);
          }
        } catch (err) {
          console.warn(
            '[UpstoxProvider] Frame decode failed:',
            err?.message || err
          );
        }
      };

      socket.onerror = () => {
        connectionStatus = 'error';
        connectionError =
          'Upstox WebSocket error';
      };

      socket.onclose = (event) => {
        if (ws === socket) {
          ws = null;
        }

        if (
          id !== generation ||
          stopped
        ) {
          return;
        }

        connectionStatus = 'disconnected';

        connectionError =
          event.reason ||
          `WebSocket closed (${event.code})`;

        reconnect();
      };
    } catch (err) {
      if (
        id === generation &&
        !stopped
      ) {
        connectionStatus = 'error';

        connectionError = String(
          err?.message || err
        );

        reconnect();
      }
    }
  }

  /**
   * Fetch spot quote snapshots for the current universe.
   */
  async function fetchSnapshotQuotes() {
    const output = {};

    for (
      let i = 0;
      i < universe.length;
      i += 300
    ) {
      const keys = universe
        .slice(i, i + 300)
        .map(
          (item) =>
            encodeURIComponent(
              item.instrumentKey
            )
        )
        .join(',');

      try {
        const data = await apiGet(
          `/v2/market-quote/quotes?instrument_key=${keys}`
        );

        for (
          const [key, row] of
          Object.entries(data || {})
        ) {
          const sym =
            resolveSymbol(
              row?.instrument_token ||
              row?.instrument_key ||
              key
            ) ||
            resolveSymbol(key);

          if (
            !sym ||
            !pos(row?.last_price)
          ) {
            continue;
          }

          const ltp = pos(row.last_price);
          const net = numeric(row.net_change);

          const prev =
            pos(row.prev_close_price) ??
            (
              net !== null
                ? pos(ltp - net)
                : null
            ) ??
            pos(row.ohlc?.close);

          const quote = storeQuote(sym, {
            ltp,
            prevClose: prev,

            open: row.ohlc?.open,
            high: row.ohlc?.high,
            low: row.ohlc?.low,

            volume: row.volume,
            vwap: row.average_price,

            lastTradeAt:
              row.last_trade_time,
          });

          if (quote) {
            output[sym] = quote;
          }
        }
      } catch (err) {
        console.warn(
          '[UpstoxProvider] Spot snapshot chunk failed:',
          err?.message || err
        );
      }
    }

    if (Object.keys(output).length) {
      lastTickAt = Date.now();
      callback?.(output);
    }

    return output;
  }

  /**
   * Refresh real ATM CE/PE and index ITM CE/PE from option chains.
   *
   * No ATM leg is substituted when a suitable ITM leg is missing.
   */
  async function refreshAtmOptionPremiums() {
    rollDay();

    await ensureInstrumentMaps();

    const next = new Map();
    const today = ymd();

    let cursor = 0;
    let success = 0;

    const items = universe.filter(
      (item) => optionMap.has(item.symbol)
    );

    async function worker() {
      while (cursor < items.length) {
        const underlying =
          items[cursor++];

        const spot = pos(
          quotes.get(
            underlying.symbol
          )?.ltp
        );

        const expiry = [
          ...optionMap.get(
            underlying.symbol
          ),
        ]
          .filter(
            (date) => date >= today
          )
          .sort()[0];

        if (!spot || !expiry) {
          continue;
        }

        try {
          const path =
            '/v2/option/chain' +
            `?instrument_key=${encodeURIComponent(
              underlying.instrumentKey
            )}` +
            `&expiry_date=${encodeURIComponent(expiry)}`;

          const rows = await apiGet(path);

          if (
            !Array.isArray(rows) ||
            !rows.length
          ) {
            continue;
          }

          const sorted = rows
            .filter(
              (row) =>
                pos(row.strike_price)
            )
            .sort(
              (a, b) =>
                a.strike_price -
                b.strike_price
            );

          if (!sorted.length) {
            continue;
          }

          const atm = sorted.reduce(
            (best, item) =>
              Math.abs(
                item.strike_price - spot
              ) <
              Math.abs(
                best.strike_price - spot
              )
                ? item
                : best
          );

          const ce = atm.call_options;
          const pe = atm.put_options;

          const itmCe =
            INDEX_OPTIONS.has(
              underlying.symbol
            )
              ? [...sorted]
                  .reverse()
                  .find(
                    (item) =>
                      item.strike_price < spot &&
                      item.call_options
                        ?.instrument_key
                  )
              : null;

          const itmPe =
            INDEX_OPTIONS.has(
              underlying.symbol
            )
              ? sorted.find(
                  (item) =>
                    item.strike_price > spot &&
                    item.put_options
                      ?.instrument_key
                )
              : null;

          const c =
            ce?.market_data || {};

          const p =
            pe?.market_data || {};

          const ic =
            itmCe?.call_options
              ?.market_data || {};

          const ip =
            itmPe?.put_options
              ?.market_data || {};

          const hasPremium = [
            c.ltp,
            p.ltp,
            ic.ltp,
            ip.ltp,
          ].some(
            (value) => pos(value)
          );

          if (!hasPremium) {
            continue;
          }

          next.set(
            underlying.symbol,
            {
              strike: Number(
                atm.strike_price
              ),

              expiry: Date.parse(
                `${expiry}T00:00:00+05:30`
              ),

              ceKey:
                ce?.instrument_key || '',

              peKey:
                pe?.instrument_key || '',

              ceLtp: nn(c.ltp),
              peLtp: nn(p.ltp),

              ceBid: nn(c.bid_price),
              ceAsk: nn(c.ask_price),
              ceOi: nn(c.oi),

              peBid: nn(p.bid_price),
              peAsk: nn(p.ask_price),
              peOi: nn(p.oi),

              itmCeStrike: itmCe
                ? Number(itmCe.strike_price)
                : null,

              itmCeKey:
                itmCe?.call_options
                  ?.instrument_key || '',

              itmCeLtp: nn(ic.ltp),
              itmCeBid: nn(ic.bid_price),
              itmCeAsk: nn(ic.ask_price),
              itmCeOi: nn(ic.oi),

              itmPeStrike: itmPe
                ? Number(itmPe.strike_price)
                : null,

              itmPeKey:
                itmPe?.put_options
                  ?.instrument_key || '',

              itmPeLtp: nn(ip.ltp),
              itmPeBid: nn(ip.bid_price),
              itmPeAsk: nn(ip.ask_price),
              itmPeOi: nn(ip.oi),

              updatedAt: Date.now(),
            }
          );

          success++;
        } catch (err) {
          console.warn(
            `[UpstoxProvider] Option chain failed for ${underlying.symbol}:`,
            err?.message || err
          );
        }
      }
    }

    await Promise.all(
      Array.from(
        { length: 6 },
        worker
      )
    );

    /*
     * Replace the current premium map.
     * Do not silently retain symbols absent from this refresh.
     */
    premiums.clear();

    for (const entry of next) {
      premiums.set(...entry);
    }

    if (!success && items.length) {
      console.warn(
        '[UpstoxProvider] No current option premiums were returned.'
      );
    }

    return Object.fromEntries(premiums);
  }

  /**
   * Historical spot candles only.
   */
  async function historicalCandles(
    symbolOrKey,
    interval,
    toDate,
    fromDate
  ) {
    if (!HIST_INTERVALS.has(interval)) {
      throw new Error(
        'Invalid historical interval'
      );
    }

    const key = resolveInstrumentKey(
      symbolOrKey
    );

    if (!key || !spotKey(key)) {
      throw new Error(
        'Unknown or non-spot instrument'
      );
    }

    const datePattern =
      /^\d{4}-\d{2}-\d{2}$/;

    if (
      !datePattern.test(String(toDate)) ||
      !datePattern.test(String(fromDate))
    ) {
      throw new Error(
        'Invalid candle dates'
      );
    }

    const data = await apiGet(
      `/v2/historical-candle/${encodeURIComponent(key)}/${interval}/${toDate}/${fromDate}`
    );

    return data?.candles ?? [];
  }

  /**
   * Intraday spot candles only.
   */
  async function intradayCandles(
    symbolOrKey,
    interval
  ) {
    if (!INTRA_INTERVALS.has(interval)) {
      throw new Error(
        'Invalid intraday interval'
      );
    }

    const key = resolveInstrumentKey(
      symbolOrKey
    );

    if (!key || !spotKey(key)) {
      throw new Error(
        'Unknown or non-spot instrument'
      );
    }

    const data = await apiGet(
      `/v2/historical-candle/intraday/${encodeURIComponent(key)}/${interval}`
    );

    return data?.candles ?? [];
  }

  return {
    id: 'upstox',
    label: 'Upstox',

    async init() {
      if (!CONFIG.UPSTOX.ACCESS_TOKEN) {
        throw new Error(
          'Set UPSTOX_ACCESS_TOKEN in your environment'
        );
      }

      await ensureInstrumentMaps(true);
    },

    startFeed(onQuotes) {
      callback = onQuotes || null;

      if (!stopped) {
        return;
      }

      stopped = false;
      generation++;

      void connect();
    },

    stopFeed() {
      stopped = true;
      generation++;

      clearTimers();
      buffer = {};

      if (ws) {
        try {
          ws.close();
        } catch {
          // Ignore shutdown close errors.
        }

        ws = null;
      }

      connectionStatus = 'disconnected';
    },

    setUniverse,

    fetchSnapshotQuotes,
    refreshAtmOptionPremiums,

    historicalCandles,
    intradayCandles,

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
        lastTickAt,

        quotesCount: quotes.size,

        optionChainsMapped:
          optionMap.size,

        atmPremiumsCount:
          premiums.size,

        instrumentsLoadedAt:
          masterAt || null,
      };
    },
  };
}