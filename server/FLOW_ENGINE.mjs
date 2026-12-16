/**
 * ============================================================================
 * FILE: server/FLOW_ENGINE.mjs
 * STEP 05/16 — OPTION CHAIN PROCESSOR & SCHEMA-1 ENCODER (ZERO FUTURES)
 * ============================================================================
 * Single Responsibility: Downloads and unzips official NSE/BSE instrument masters,
 * maps option expiry dates per underlying, polls real Upstox Option Chains,
 * and encodes Schema-1 compressed series for `/api/market`.
 *
 * Strict Rule #3 Compliance:
 *   - 100% SPOT PRICE + REAL OPTION CHAIN ONLY.
 *   - ZERO Futures data (No futures keys, no futures contracts, no futures candles).
 *
 * Benchmarked Patterns:
 *   1. Token-Bucket Rate Limiter (Max 10 req/s to prevent Upstox 429).
 *   2. Schema-1 Tuple Compression: Highly optimized bandwidth for mobile & desktop.
 *   3. LMAX Disruptor memory efficiency: Non-blocking parallel worker pool (6 lanes).
 * ============================================================================
 */

import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { CONFIG } from './CONFIG.mjs';

const INDEX_NAME = Object.freeze({
  NIFTY: 'NIFTY',
  BANKNIFTY: 'BANKNIFTY',
  FINNIFTY: 'FINNIFTY',
  MIDCPNIFTY: 'MIDCPNIFTY',
  NIFTYNXT50: 'NIFTYNXT50',
  SENSEX: 'SENSEX',
  BANKEX: 'BANKEX',
  SENSEX50: 'SENSEX50',
});

const ymdIst = (ms = Date.now()) =>
  new Date(ms + 330 * 60_000).toISOString().slice(0, 10);

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const num = (v) => (finite(v) ? v : 0);
const orNull = (v) => (finite(v) ? v : null);
const posOrNull = (v) => (finite(v) && v > 0 ? v : null);
const round2 = (v) => Math.round(v * 100) / 100;

/**
 * Encodes a single Option leg into the canonical Schema-1 tuple format:
 * [0] strike, [1] side (0 = CE | 1 = PE), [2] ltp, [3] prevClose,
 * [4] oi, [5] prevOi, [6] volume, [7] prevVolume, [8] avgPrice,
 * [9] iv, [10] bid, [11] ask, [12] bidQty, [13] askQty,
 * [14] dayHigh, [15] dayLow, [16] lastTradeAt, [17] delta
 */
function legRow(strike, side, leg, keepIdle = false) {
  const oi = num(leg.oi);
  const volume = num(leg.volume);
  if (!keepIdle && !(oi > 0) && !(volume > 0)) return null;

  return [
    strike,
    side,
    round2(num(leg.ltp)),
    posOrNull(leg.prevClose),
    oi,
    orNull(leg.prevOi),
    volume,
    orNull(leg.prevVolume),
    round2(num(leg.avgPrice) || num(leg.ltp)),
    finite(leg.iv) ? round2(leg.iv) : null,
    round2(num(leg.bid)),
    round2(num(leg.ask)),
    num(leg.bidQty),
    num(leg.askQty),
    posOrNull(leg.dayHigh),
    posOrNull(leg.dayLow),
    orNull(leg.lastTradeAt),
    orNull(leg.delta),
  ];
}

const byStrikeThenSide = (a, b) => a[0] - b[0] || a[1] - b[1];

/**
 * Encodes full Option Chain for an underlying into compressed Schema-1 wire payload.
 */
function encodeSeries(underlying, chain, readAt) {
  const spot = num(chain?.spot);
  if (!(spot > 0)) return null;

  const rows = [];
  const idle = [];
  const ladder = [];

  for (const row of chain.strikes ?? []) {
    const strike = num(row?.strike);
    if (!(strike > 0)) continue;

    let listed = false;
    for (const [side, leg] of [[0, row.call], [1, row.put]]) {
      if (!leg) continue;
      listed = true;
      const encoded = legRow(strike, side, leg);
      if (encoded) rows.push(encoded);
      else idle.push(legRow(strike, side, leg, true));
    }
    if (listed) ladder.push(strike);
  }

  ladder.sort((a, b) => a - b);
  const atm =
    posOrNull(chain.atm) ??
    (ladder.length
      ? ladder.reduce((best, k) => (Math.abs(k - spot) < Math.abs(best - spot) ? k : best))
      : null);

  return {
    s: underlying.symbol,
    k: underlying.kind === 'index' ? 'index' : 'stock',
    e: chain.expiry,
    lot: underlying.lot,
    ls: 'catalogue',
    t: Math.round(readAt),
    tp: posOrNull(chain.at),
    sp: round2(spot),
    pc: posOrNull(chain.prevClose),
    atm,
    r: rows.sort(byStrikeThenSide),
    ks: ladder,
    z: idle.sort(byStrikeThenSide),
  };
}

/**
 * Creates the Flow Engine instance for building real Option Chains.
 */
export function createFlowEngine({ getQuoteCache } = {}) {
  const map = new Map();
  let universe = [];
  let initialized = false;
  let initPromise = null;

  let cachedMarket = null;
  let marketAt = 0;
  let marketBuilding = null;
  let slots = [];

  /**
   * Token-Bucket throttled GET fetcher to respect Upstox API limits (max 10 req/s).
   */
  async function apiGet(reqPath) {
    const token = CONFIG.UPSTOX.ACCESS_TOKEN;
    if (!token) throw new Error('UPSTOX_ACCESS_TOKEN is not set.');

    for (;;) {
      const now = Date.now();
      slots = slots.filter((t) => now - t < 1000);
      if (slots.length < CONFIG.UPSTOX.MAX_REQUESTS_PER_SECOND) {
        slots.push(now);
        break;
      }
      await new Promise((r) => setTimeout(r, 1000 - (now - slots[0]) + 5));
    }

    const res = await fetch(`${CONFIG.UPSTOX.API_BASE}${reqPath}`, {
      headers: {
        Accept: 'application/json',
        'Api-Version': '2.0',
        Authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(CONFIG.UPSTOX.REQUEST_TIMEOUT_MS),
    });

    if (!res.ok) throw new Error(`Upstox HTTP ${res.status} on ${reqPath}`);
    const body = await res.json();
    if (body.status && body.status !== 'success') {
      throw new Error(`Upstox error on ${reqPath}: ${JSON.stringify(body.errors || body)}`);
    }
    return body.data;
  }

  /**
   * Initializes underlyings universe and maps official NSE/BSE option expiries.
   * 100% Spot & Option Chain only: No futures keys or futures contracts collected.
   */
  async function init() {
    if (initialized) return;
    if (initPromise) return initPromise;

    initPromise = (async () => {
      try {
        console.log('[FlowEngine] Reading underlyings catalogue...');
        const payload = JSON.parse(fs.readFileSync(CONFIG.PATHS.UNDERLYINGS_JSON, 'utf8'));
        universe = Array.isArray(payload.underlyings) ? payload.underlyings : [];
        const wanted = new Map(universe.map((u) => [INDEX_NAME[u.symbol] ?? u.symbol, u.symbol]));

        console.log('[FlowEngine] Downloading official NSE/BSE instrument masters...');
        for (const url of CONFIG.UPSTOX.INSTRUMENTS_URLS) {
          const res = await fetch(url, {
            signal: AbortSignal.timeout(CONFIG.UPSTOX.INSTRUMENTS_DOWNLOAD_TIMEOUT_MS),
          });
          if (!res.ok) continue;

          const rows = JSON.parse(gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf8'));
          for (const row of rows) {
            // Strictly real Option contracts (CE / PE) — ZERO Futures
            if (row.segment !== 'NSE_FO' && row.segment !== 'BSE_FO') continue;
            const symbol = wanted.get(row.underlying_symbol);
            if (!symbol) continue;

            const held = map.get(symbol) ?? { key: row.underlying_key, expiries: new Set() };
            const itype = String(row.instrument_type || '').toUpperCase();

            if (itype === 'CE' || itype === 'PE') {
              const expiry = ymdIst(Number(row.expiry));
              held.expiries.add(expiry);
            }
            map.set(symbol, held);
          }
        }

        initialized = true;
        console.log(`[FlowEngine] Initialized. Mapped option chains for ${map.size} underlyings.`);
      } catch (err) {
        console.warn('[FlowEngine] Init warning:', err?.message || err);
      }
    })().finally(() => {
      initPromise = null;
    });

    return initPromise;
  }

  /**
   * Fetches real Option Chain with Greeks (Delta, IV) from Upstox for an underlying & expiry.
   */
  async function fetchOptionChain(u, expiry) {
    const held = map.get(u.symbol);
    if (!held?.key) return null;

    const q = encodeURIComponent(held.key);
    const liveQ = getQuoteCache?.().get(u.symbol);
    const rows = await apiGet(`/v2/option/chain?instrument_key=${q}&expiry_date=${expiry}`).catch(() => null);

    if (!rows || !Array.isArray(rows) || rows.length === 0) {
      if (liveQ?.ltp > 0) {
        return {
          expiry,
          at: Date.now(),
          spot: liveQ.ltp,
          prevClose: liveQ.prevClose || null,
          atm: null,
          strikes: [],
        };
      }
      return null;
    }

    const spot = Number(rows[0]?.underlying_spot_price ?? liveQ?.ltp) || 0;
    const prevClose = liveQ?.prevClose > 0 ? liveQ.prevClose : null;

    const parseLeg = (side) => {
      if (!side?.market_data) return undefined;
      const m = side.market_data;
      const g = side.option_greeks ?? {};
      return {
        ltp: Number(m.ltp) || 0,
        prevClose: Number(m.close_price) || null,
        oi: Number(m.oi) || 0,
        prevOi: Number.isFinite(m.prev_oi) ? Number(m.prev_oi) : null,
        volume: Number(m.volume) || 0,
        prevVolume: null,
        avgPrice: Number(m.ltp) || 0,
        iv: Number.isFinite(g.iv) ? Number(g.iv) : null,
        bid: Number(m.bid_price) || 0,
        ask: Number(m.ask_price) || 0,
        bidQty: Number(m.bid_qty) || 0,
        askQty: Number(m.ask_qty) || 0,
        dayHigh: null,
        dayLow: null,
        lastTradeAt: null,
        delta: Number.isFinite(g.delta) ? Number(g.delta) : null,
      };
    };

    return {
      expiry,
      at: Date.now(),
      spot,
      prevClose,
      atm: null,
      strikes: rows.map((row) => ({
        strike: Number(row.strike_price),
        call: parseLeg(row.call_options),
        put: parseLeg(row.put_options),
      })),
    };
  }

  /**
   * Pre-warms and builds Schema-1 compressed market option chain across all underlyings.
   */
  async function buildMarket() {
    if (marketBuilding) return marketBuilding;

    marketBuilding = (async () => {
      await init();
      const now = Date.now();
      const date = ymdIst(now);
      const series = [];
      const ladders = {};
      const liveMap = getQuoteCache?.() ?? new Map();

      let cursor = 0;
      const worker = async () => {
        while (cursor < universe.length) {
          const u = universe[cursor++];
          const held = map.get(u.symbol);
          const allExp = [...(held?.expiries ?? [])].filter((e) => e >= date).sort();
          if (allExp.length) ladders[u.symbol] = allExp;

          const nearest = allExp.length > 0 ? allExp[0] : date;
          const chain = await fetchOptionChain(u, nearest);

          if (chain) {
            const encoded = encodeSeries(u, chain, Date.now());
            if (encoded) series.push(encoded);
          } else {
            const q = liveMap.get(u.symbol);
            if (q?.ltp > 0) {
              series.push({
                s: u.symbol,
                k: u.kind === 'index' ? 'index' : 'stock',
                e: nearest,
                lot: u.lot,
                ls: 'catalogue',
                t: now,
                sp: q.ltp,
                pc: q.prevClose || null,
                atm: null,
                r: [],
              });
            }
          }
        }
      };

      // 6 concurrent workers pipeline
      await Promise.all(Array.from({ length: 6 }, worker));

      const hhmm = new Date(now + 330 * 60_000)
        .toISOString()
        .slice(11, 16)
        .replace(':', '');

      cachedMarket = {
        schema: 1,
        t: now,
        date,
        series,
        minutes: [[hhmm, now]],
        ladders,
      };

      marketAt = now;
      return cachedMarket;
    })().finally(() => {
      marketBuilding = null;
    });

    return marketBuilding;
  }

  async function getMarket() {
    if (cachedMarket && Date.now() - marketAt < 55_000) return cachedMarket;
    return buildMarket();
  }

  return { init, getMarket };
}