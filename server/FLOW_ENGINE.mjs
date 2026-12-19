/**
 * FILE: server/FLOW_ENGINE.mjs — Step 05/16
 *
 * Real Upstox option chains encoded in the existing Schema-1 format.
 * Only spot underlying keys and CE/PE contract metadata are used.
 *
 * A missing expiry, lot, spot, or chain never becomes fabricated data.
 *
 * Universe refresh must be invoked by the server coordinator; this file
 * does not download or replace the F&O stock catalogue by itself.
 */

import { gunzipSync } from 'node:zlib';

import { CONFIG } from './CONFIG.mjs';

import {
  TRACKED_INDICES,
  TRACKED_STOCKS,
} from './INSTRUMENTS_DATA.mjs';

import {
  upstoxThrottle,
} from './PROVIDERS/INDEX.mjs';

/**
 * Indian calendar date in YYYY-MM-DD format.
 */
const dateIST = (ms = Date.now()) => {
  return new Date(ms + 330 * 60_000)
    .toISOString()
    .slice(0, 10);
};

/**
 * Convert a supplied value to a finite number.
 * Missing values stay null.
 */
const num = (value) => {
  if (
    value === null ||
    value === undefined ||
    value === ''
  ) {
    return null;
  }

  const n = Number(value);

  return Number.isFinite(n)
    ? n
    : null;
};

const positive = (value) => {
  const n = num(value);

  return n !== null && n > 0
    ? n
    : null;
};

const round2 = (value) => {
  return value === null
    ? null
    : Math.round(value * 100) / 100;
};

const compareRows = (a, b) => {
  return (
    a[0] - b[0] ||
    a[1] - b[1]
  );
};

/**
 * Read the current catalogue when building a market snapshot.
 *
 * India VIX is an indicator, not an option-chain underlying here.
 * Futures keys are not accepted as underlying keys.
 */
function currentUniverse() {
  return [
    ...TRACKED_INDICES
      .filter(
        (item) => item.symbol !== 'INDIAVIX'
      )
      .map(
        (item) => ({
          ...item,
          kind: 'index',
        })
      ),

    ...TRACKED_STOCKS.map(
      (item) => ({
        ...item,
        kind: 'stock',
      })
    ),
  ].filter(
    (item) =>
      typeof item.instrumentKey === 'string' &&
      /^(NSE_EQ|NSE_INDEX|BSE_INDEX)\|/.test(
        item.instrumentKey
      )
  );
}

/**
 * Encode one real option leg.
 *
 * Schema-1 tuple order:
 *
 *  0 strike
 *  1 side: 0 = CE, 1 = PE
 *  2 LTP
 *  3 previous close
 *  4 open interest
 *  5 previous open interest
 *  6 volume
 *  7 previous volume
 *  8 average price
 *  9 implied volatility
 * 10 bid price
 * 11 ask price
 * 12 bid quantity
 * 13 ask quantity
 * 14 day high
 * 15 day low
 * 16 last trade time
 * 17 delta
 *
 * Fields not supplied by the option-chain response remain null.
 */
function tuple(
  strike,
  side,
  leg
) {
  const md = leg?.market_data;

  if (
    !md ||
    typeof md !== 'object'
  ) {
    return null;
  }

  const greeks =
    leg.option_greeks || {};

  return [
    strike,
    side,

    round2(num(md.ltp)),
    positive(md.close_price),

    num(md.oi),
    num(md.prev_oi),

    num(md.volume),
    null,

    num(md.average_price),
    round2(num(greeks.iv)),

    num(md.bid_price),
    num(md.ask_price),

    num(md.bid_qty),
    num(md.ask_qty),

    null,
    null,
    null,

    num(greeks.delta),
  ];
}

/**
 * Encode one underlying's real chain.
 *
 * If spot, lot, or valid option legs are missing, do not create
 * a fake substitute series.
 */
function encodeSeries(
  underlying,
  expiry,
  lot,
  rows,
  quote,
  now
) {
  const chainSpot = rows
    .map(
      (row) =>
        positive(row?.underlying_spot_price)
    )
    .find(
      (value) => value !== null
    );

  const spot =
    chainSpot ??
    positive(quote?.ltp);

  if (spot === null || !lot) {
    return null;
  }

  const active = [];
  const idle = [];
  const strikes = new Set();

  for (const row of rows) {
    const strike = positive(
      row?.strike_price
    );

    if (strike === null) {
      continue;
    }

    const legs = [
      [0, row.call_options],
      [1, row.put_options],
    ];

    for (const [side, leg] of legs) {
      const encoded = tuple(
        strike,
        side,
        leg
      );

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

  if (!strikes.size) {
    return null;
  }

  const ladder = [...strikes].sort(
    (a, b) => a - b
  );

  const atm = ladder.reduce(
    (best, strike) =>
      Math.abs(strike - spot) <
      Math.abs(best - spot)
        ? strike
        : best
  );

  return {
    s: underlying.symbol,
    k: underlying.kind,

    e: expiry,

    lot,
    ls: 'api',

    t: now,

    // The response does not supply a verified tape timestamp here.
    tp: null,

    sp: round2(spot),
    pc: positive(quote?.prevClose),

    atm,

    r: active.sort(compareRows),
    ks: ladder,
    z: idle.sort(compareRows),
  };
}

/**
 * Create one Flow Engine instance.
 *
 * Master and chain caches are local to this server process.
 */
export function createFlowEngine({
  getQuoteCache,
} = {}) {
  let master = new Map();

  let masterDay = '';
  let masterAt = 0;
  let refreshPromise = null;

  let cachedMarket = null;
  let marketAt = 0;
  let marketBuilding = null;

  let lastStatus = {
    ready: false,
    error: null,
    refreshedAt: null,
    mapped: 0,
  };

  /**
   * Make an authenticated Upstox request using the shared throttle.
   *
   * The access token stays on the backend.
   */
  async function apiGet(reqPath) {
    const token =
      CONFIG.UPSTOX.ACCESS_TOKEN;

    if (!token) {
      throw new Error(
        'UPSTOX_ACCESS_TOKEN is not set.'
      );
    }

    await upstoxThrottle();

    const response = await fetch(
      `${CONFIG.UPSTOX.API_BASE}${reqPath}`,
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

    if (!response.ok) {
      throw new Error(
        `Upstox HTTP ${response.status}`
      );
    }

    const body = await response.json();

    if (
      body.status &&
      body.status !== 'success'
    ) {
      throw new Error(
        'Upstox option-chain request failed'
      );
    }

    return body.data;
  }

  /**
   * Download configured instrument masters and build option metadata.
   *
   * Only CE/PE rows are considered. Metadata is first built in a new
   * map and published only after all configured downloads succeed.
   *
   * A failed refresh leaves the previous map in memory, but reports
   * failure instead of presenting the failed refresh as successful.
   */
  async function refreshMaster(force = false) {
    const today = dateIST();

    const masterIsFresh =
      masterDay === today &&
      master.size > 0 &&
      Date.now() - masterAt < 6 * 60 * 60_000;

    if (!force && masterIsFresh) {
      return;
    }

    if (refreshPromise) {
      return refreshPromise;
    }

    refreshPromise = (async () => {
      const universe = currentUniverse();

      const wanted = new Map(
        universe.map((item) => [
          item.instrumentKey.toUpperCase(),
          item.symbol,
        ])
      );

      const next = new Map();

      try {
        const urls =
          CONFIG.UPSTOX.INSTRUMENTS_URLS;

        if (
          !Array.isArray(urls) ||
          urls.length === 0
        ) {
          throw new Error(
            'Instrument master URLs missing'
          );
        }

        for (const url of urls) {
          const response = await fetch(url, {
            signal: AbortSignal.timeout(
              CONFIG.UPSTOX
                .INSTRUMENTS_DOWNLOAD_TIMEOUT_MS
            ),
          });

          if (!response.ok) {
            throw new Error(
              `Instrument master HTTP ${response.status}`
            );
          }

          const buffer = Buffer.from(
            await response.arrayBuffer()
          );

          const rows = JSON.parse(
            gunzipSync(buffer).toString('utf8')
          );

          if (
            !Array.isArray(rows) ||
            rows.length === 0
          ) {
            throw new Error(
              'Instrument master is empty or invalid'
            );
          }

          for (const row of rows) {
            const allowedSegment =
              row.segment === 'NSE_FO' ||
              row.segment === 'BSE_FO';

            if (!allowedSegment) {
              continue;
            }

            const instrumentType = String(
              row.instrument_type || ''
            ).toUpperCase();

            // No futures contracts.
            if (
              instrumentType !== 'CE' &&
              instrumentType !== 'PE'
            ) {
              continue;
            }

            const key = String(
              row.underlying_key || ''
            ).toUpperCase();

            const symbol = wanted.get(key);

            const expiryMs = positive(
              row.expiry
            );

            const lot = positive(
              row.lot_size
            );

            if (
              !symbol ||
              !expiryMs ||
              !lot ||
              !Number.isInteger(lot)
            ) {
              continue;
            }

            const expiry = dateIST(expiryMs);

            if (expiry < today) {
              continue;
            }

            let held = next.get(symbol);

            if (!held) {
              held = new Map();
              next.set(symbol, held);
            }

            const prior = held.get(expiry);

            /*
             * Conflicting lots for the same expiry are unsafe.
             * Keep that expiry unavailable instead of guessing.
             */
            if (prior === undefined) {
              held.set(expiry, lot);
            } else if (prior !== lot) {
              held.set(expiry, null);
            }
          }
        }

        if (!next.size) {
          throw new Error(
            'No matching current option contracts found'
          );
        }

        // Atomic in-memory swap after validation.
        master = next;
        masterDay = today;
        masterAt = Date.now();

        // A fresh master invalidates the old market snapshot.
        cachedMarket = null;
        marketAt = 0;

        lastStatus = {
          ready: true,
          error: null,
          refreshedAt: masterAt,
          mapped: master.size,
        };
      } catch (err) {
        lastStatus = {
          ready: false,

          error: String(
            err?.message || err
          ),

          refreshedAt: masterAt || null,
          mapped: master.size,
        };

        throw new Error(
          `Option instrument master unavailable: ${lastStatus.error}`
        );
      }
    })().finally(() => {
      refreshPromise = null;
    });

    return refreshPromise;
  }

  /**
   * Fetch an actual option chain for one underlying and expiry.
   */
  async function fetchChain(
    underlying,
    expiry
  ) {
    const query =
      '/v2/option/chain' +
      `?instrument_key=${encodeURIComponent(
        underlying.instrumentKey
      )}` +
      `&expiry_date=${encodeURIComponent(expiry)}`;

    const data = await apiGet(query);

    if (
      !Array.isArray(data) ||
      data.length === 0
    ) {
      throw new Error(
        'Empty option chain'
      );
    }

    return data;
  }

  /**
   * Build one Schema-1 market snapshot.
   *
   * Missing chains are omitted and counted.
   * If every chain fails, the request fails rather than returning
   * an empty snapshot as if it contained real chains.
   */
  async function buildMarket() {
    if (marketBuilding) {
      return marketBuilding;
    }

    marketBuilding = (async () => {
      await refreshMaster();

      const now = Date.now();
      const date = dateIST(now);

      const universe = currentUniverse();

      const series = [];
      const ladders = {};
      const failures = [];

      const quotes =
        getQuoteCache?.() ??
        new Map();

      let cursor = 0;

      async function worker() {
        while (cursor < universe.length) {
          const underlying =
            universe[cursor++];

          const held = master.get(
            underlying.symbol
          );

          const expiries = held
            ? [...held.keys()]
                .filter(
                  (expiry) =>
                    expiry >= date &&
                    held.get(expiry) > 0
                )
                .sort()
            : [];

          if (!expiries.length) {
            failures.push(
              underlying.symbol
            );

            continue;
          }

          ladders[underlying.symbol] =
            expiries;

          const expiry = expiries[0];

          const lot = held.get(expiry);

          try {
            const rows = await fetchChain(
              underlying,
              expiry
            );

            const quote = quotes.get(
              underlying.symbol
            );

            const encoded = encodeSeries(
              underlying,
              expiry,
              lot,
              rows,
              quote,
              Date.now()
            );

            if (encoded) {
              series.push(encoded);
            } else {
              failures.push(
                underlying.symbol
              );
            }
          } catch {
            failures.push(
              underlying.symbol
            );
          }
        }
      }

      /*
       * Six workers issue requests through the shared Upstox throttle.
       * End-to-end API rate-limit compliance still needs verification.
       */
      await Promise.all(
        Array.from(
          { length: 6 },
          worker
        )
      );

      if (!series.length) {
        throw new Error(
          'No real option-chain data available'
        );
      }

      series.sort(
        (a, b) =>
          a.s.localeCompare(b.s)
      );

      const hhmm = new Date(
        now + 330 * 60_000
      )
        .toISOString()
        .slice(11, 16)
        .replace(':', '');

      cachedMarket = {
        schema: 1,

        t: now,
        date,

        series,

        minutes: [
          [hhmm, now],
        ],

        ladders,

        // Additional information for consumers that support it.
        status: failures.length
          ? 'partial'
          : 'complete',

        missingCount: failures.length,
      };

      marketAt = Date.now();

      return cachedMarket;
    })().finally(() => {
      marketBuilding = null;
    });

    return marketBuilding;
  }

  /**
   * Initialize the option metadata master.
   */
  async function init() {
    return refreshMaster();
  }

  /**
   * Return a recent same-day snapshot or build a new one.
   */
  async function getMarket() {
    const sameDay =
      cachedMarket &&
      dateIST() === cachedMarket.date;

    const recent =
      Date.now() - marketAt < 55_000;

    if (sameDay && recent) {
      return cachedMarket;
    }

    return buildMarket();
  }

  /**
   * Metadata refresh status for future status-route integration.
   */
  function getStatus() {
    return {
      ...lastStatus,
    };
  }

  return {
    init,
    getMarket,
    refreshMaster,
    getStatus,
  };
}