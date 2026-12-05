import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

const API = 'https://api.upstox.com';
const INSTRUMENTS_URLS = [
  'https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz',
  'https://assets.upstox.com/market-quote/instruments/exchange/BSE.json.gz',
];

const DAY_MS = 86_400_000;
const INDEX_NAME = {
  NIFTY: 'NIFTY',
  BANKNIFTY: 'BANKNIFTY',
  FINNIFTY: 'FINNIFTY',
  MIDCPNIFTY: 'MIDCPNIFTY',
  NIFTYNXT50: 'NIFTYNXT50',
  SENSEX: 'SENSEX',
  BANKEX: 'BANKEX',
  SENSEX50: 'SENSEX50',
};

const ymdIst = (ms = Date.now()) => new Date(ms + 330 * 60_000).toISOString().slice(0, 10);
const finite = v => typeof v === 'number' && Number.isFinite(v);
const num = v => (finite(v) ? v : 0);
const orNull = v => (finite(v) ? v : null);
const posOrNull = v => (finite(v) && v > 0 ? v : null);
const round2 = v => Math.round(v * 100) / 100;

function legRow(strike, side, leg, keepIdle = false) {
  const oi = num(leg.oi);
  const volume = num(leg.volume);
  if (!keepIdle && !(oi > 0) && !(volume > 0)) return null;
  return [
    strike, side, round2(num(leg.ltp)), posOrNull(leg.prevClose), oi, orNull(leg.prevOi), volume, orNull(leg.prevVolume),
    round2(num(leg.avgPrice) || num(leg.ltp)), finite(leg.iv) ? round2(leg.iv) : null, round2(num(leg.bid)), round2(num(leg.ask)),
    num(leg.bidQty), num(leg.askQty), posOrNull(leg.dayHigh), posOrNull(leg.dayLow), orNull(leg.lastTradeAt), orNull(leg.delta),
  ];
}

const byStrikeThenSide = (a, b) => a.at(0) - b.at(0) || a.at(1) - b.at(1);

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
  const atm = posOrNull(chain.atm) ?? (ladder.length ? ladder.reduce((best, k) => (Math.abs(k - spot) < Math.abs(best - spot) ? k : best)) : null);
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
export function createFlowEngine({ rootDir, getQuoteCache }) {
  const getToken = () => process.env.UPSTOX_ACCESS_TOKEN || process.env.VITE_UPSTOX_ACCESS_TOKEN || '';
  const map = new Map();
  let universe = [];
  let initialized = false;
  let initPromise = null;

  let cachedMarket = null;
  let marketAt = 0;
  let marketBuilding = null;
  const futuresCache = new Map();
  let slots = [];

  async function apiGet(reqPath) {
    const token = getToken();
    if (!token) throw new Error('UPSTOX_ACCESS_TOKEN is not set.');
    for (;;) {
      const now = Date.now();
      slots = slots.filter(t => now - t < 1000);
      if (slots.length < 10) {
        slots.push(now);
        break;
      }
      await new Promise(r => setTimeout(r, 1000 - (now - slots.at(0)) + 5));
    }
    const res = await fetch(API + reqPath, {
      headers: { Accept: 'application/json', 'Api-Version': '2.0', Authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error('Upstox ' + res.status + ' ' + reqPath);
    const body = await res.json();
    if (body.status && body.status !== 'success') throw new Error('Upstox ' + reqPath + ' error');
    return body.data;
  }

  async function init() {
    if (initialized) return;
    if (initPromise) return initPromise;
    initPromise = (async () => {
      try {
        const jsonPath = path.join(rootDir, 'public', 'underlyings.json');
        const payload = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
        universe = Array.isArray(payload.underlyings) ? payload.underlyings : [];
        const wanted = new Map(universe.map(u => [INDEX_NAME[u.symbol] ?? u.symbol, u.symbol]));

        for (const url of INSTRUMENTS_URLS) {
          const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
          if (!res.ok) continue;
          const rows = JSON.parse(gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf8'));
          for (const row of rows) {
            if (row.segment !== 'NSE_FO' && row.segment !== 'BSE_FO') continue;
            const symbol = wanted.get(row.underlying_symbol);
            if (!symbol) continue;
            const held = map.get(symbol) ?? { key: row.underlying_key, futures: [], expiries: new Set() };
            const expiry = ymdIst(Number(row.expiry));
            if (row.instrument_type === 'FUT' || row.instrument_type === 'FUTSTK') {
              held.futures.push({ key: row.instrument_key, expiry });
            } else if (row.instrument_type === 'CE' || row.instrument_type === 'PE') {
              held.expiries.add(expiry);
            }
            map.set(symbol, held);
          }
        }
        for (const held of map.values()) held.futures.sort((a, b) => a.expiry.localeCompare(b.expiry));
        initialized = true;
      } catch (err) {
        console.warn('[FlowEngine] init warning:', err?.message || err);
      }
    })().finally(() => { initPromise = null; });
    return initPromise;
  }

  async function fetchOptionChain(u, expiry) {
    const held = map.get(u.symbol);
    if (!held?.key) return null;
    const q = encodeURIComponent(held.key);
    const liveQ = getQuoteCache?.().get(u.symbol);
    const rows = await apiGet('/v2/option/chain?instrument_key=' + q + '&expiry_date=' + expiry).catch(() => null);
    if (!rows || !Array.isArray(rows) || rows.length === 0) {
      if (liveQ?.ltp > 0) {
        return { expiry, at: Date.now(), spot: liveQ.ltp, prevClose: liveQ.prevClose || null, atm: null, strikes: [] };
      }
      return null;
    }
    const spot = Number(rows.at(0)?.underlying_spot_price ?? liveQ?.ltp) || 0;
    const prevClose = liveQ?.prevClose > 0 ? liveQ.prevClose : null;
    const leg = side => {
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
      expiry, at: Date.now(), spot, prevClose, atm: null,
      strikes: rows.map(row => ({ strike: Number(row.strike_price), call: leg(row.call_options), put: leg(row.put_options) })),
    };
  }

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
          const allExp = [...(held?.expiries ?? [])].filter(e => e >= date).sort();
          if (allExp.length) ladders[u.symbol] = allExp;
          const nearest = allExp.length > 0 ? allExp.at(0) : date;
          const chain = await fetchOptionChain(u, nearest);
          if (chain) {
            const encoded = encodeSeries(u, chain, Date.now());
            if (encoded) series.push(encoded);
          } else {
            const q = liveMap.get(u.symbol);
            if (q?.ltp > 0) {
              series.push({
                s: u.symbol, k: u.kind === 'index' ? 'index' : 'stock', e: nearest,
                lot: u.lot, ls: 'catalogue', t: now, sp: q.ltp, pc: q.prevClose || null, atm: null, r: [],
              });
            }
          }
        }
      };
      await Promise.all(Array.from({ length: 6 }, worker));
      const hhmm = new Date(now + 330 * 60_000).toISOString().slice(11, 16).replace(':', '');
      cachedMarket = { schema: 1, t: now, date, series, minutes: [[hhmm, now]], ladders };
      marketAt = now;
      return cachedMarket;
    })().finally(() => { marketBuilding = null; });
    return marketBuilding;
  }

  async function getMarket() {
    if (cachedMarket && Date.now() - marketAt < 55_000) return cachedMarket;
    return buildMarket();
  }

  async function getFutures(symbol, session) {
    await init();
    const sym = symbol.toUpperCase().trim();
    const cacheKey = sym + '|' + session;
    const hit = futuresCache.get(cacheKey);
    if (hit && Date.now() - hit.at < 55_000) return hit.data;

    const held = map.get(sym);
    const months = (held?.futures ?? []).filter(f => f.expiry >= session).slice(0, 2);
    const today = ymdIst(Date.now());
    const result = await Promise.all(months.map(async ({ key, expiry }) => {
      const q = encodeURIComponent(key);
      const before = ymdIst(Date.parse(session + 'T00:00:00+05:30') - DAY_MS);
      const from = ymdIst(Date.parse(session + 'T00:00:00+05:30') - 15 * DAY_MS);
      const [daily, minute] = await Promise.all([
        apiGet('/v3/historical-candle/' + q + '/days/1/' + before + '/' + from).catch(() => ({ candles: [] })),
        session === today
          ? apiGet('/v3/historical-candle/intraday/' + q + '/minutes/1').catch(() => ({ candles: [] }))
          : apiGet('/v3/historical-candle/' + q + '/minutes/1/' + session + '/' + session).catch(() => ({ candles: [] })),
      ]);
      const last = Array.isArray(daily?.candles) ? daily.candles.at(0) : null;
      const candles = (Array.isArray(minute?.candles) ? minute.candles : [])
        .map(c => ({ at: Date.parse(c.at(0)), close: Number(c.at(4)), oi: Number(c.at(6)) }))
        .filter(c => Number.isFinite(c.at) && c.close > 0 && Number.isFinite(c.oi))
        .sort((a, b) => a.at - b.at);
      return { date: expiry, prevClose: last ? Number(last.at(4)) : null, prevOi: last ? Number(last.at(6)) : null, candles };
    }));
    const payload = { months: result };
    futuresCache.set(cacheKey, { at: Date.now(), data: payload });
    return payload;
  }

  return { init, getMarket, getFutures };
}
