/**
 * Upstox Provider for Market Pulse (Node 22+ ESM)
 *
 * Handles:
 *  - Upstox token & rate-limited REST calls (token bucket)
 *  - NSE + BSE instrument master (nearest stock futures + option chain + official index keys)
 *  - Upstox V3 WebSocket binary Protobuf live feed (global WebSocket)
 *  - REST market snapshots (equity + indices + sector indices + futures OI + ATM option premiums)
 *  - Historical & intraday candles for charts
 *
 * Env:
 *  UPSTOX_ACCESS_TOKEN=<daily OAuth access token>
 */
import { gunzipSync } from 'node:zlib';
import protobuf from 'protobufjs';

const API = 'https://api.upstox.com';
const INSTRUMENTS_URLS = [
  'https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz',
  'https://assets.upstox.com/market-quote/instruments/exchange/BSE.json.gz',
];

/** Stay comfortably below Upstox's per-second rate limit. */
const MAX_PER_SECOND = 10;
const DAY_MS = 86_400_000;
const FUT_MAP_TTL_MS = 12 * 60 * 60 * 1000;
const INDEX_OPTION_UNDERLYINGS = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX']);
const VALID_HIST_INTERVALS = new Set(['1minute', '30minute', 'day', 'week', 'month']);
const VALID_INTRA_INTERVALS = new Set(['1minute', '30minute']);

/**
 * Proto schema aligned with Upstox Market Data Feed V3 (full mode).
 * Matches market-pulse's existing frontend feed fields (LTPC, OI, ATP, VTT, OHLC).
 */
const UPSTOX_PROTO_SCHEMA = `
syntax = "proto3";
package com.upstox.marketdatafeeder.rpc.proto;

message LTPC {
  double ltp = 1;
  int64 ltt = 2;
  int64 ltq = 3;
  double cp = 4;
}

message Quote {
  int64 bidQ = 1;
  double bidP = 2;
  int64 askQ = 3;
  double askP = 4;
}

message MarketLevel {
  repeated Quote bidAskQuote = 1;
}

message OptionGreeks {
  double delta = 1;
  double theta = 2;
  double gamma = 3;
  double vega = 4;
  double rho = 5;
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
  double oi = 4;
  double changeOi = 5;
  double lastClose = 6;
  double tbq = 7;
  double tsq = 8;
  double poi = 22;
}

message MarketFullFeed {
  LTPC ltpc = 1;
  MarketLevel marketLevel = 2;
  OptionGreeks optionGreeks = 3;
  MarketOHLC marketOHLC = 4;
  double atp = 5;
  int64 vtt = 6;
  double oi = 7;
  double iv = 8;
  double tbq = 9;
  double tsq = 10;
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
  enum Type {
    initial_feed = 0;
    live_feed = 1;
  }
  Type type = 1;
  map<string, Feed> feeds = 2;
  int64 currentTs = 3;
  map<string, Feed> liveFeeds = 4;
}
`;

const protoRoot = protobuf.parse(UPSTOX_PROTO_SCHEMA).root;
const FeedResponse = protoRoot.lookupType('com.upstox.marketdatafeeder.rpc.proto.FeedResponse');

const round2 = value => Math.round(value * 100) / 100;
const normAlpha = value => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** IST domestic cash/F&O window: Mon-Fri, 09:15-15:30 IST. */
export function isDomesticMarketOpen(nowMs = Date.now()) {
  const ist = new Date(nowMs + 330 * 60_000);
  const day = ist.getUTCDay();
  if (day < 1 || day > 5) return false;
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return mins >= 555 && mins <= 930;
}

/**
 * Create the Upstox provider for a given instrument universe.
 * @param {Array<{ symbol: string, name: string, instrumentKey: string, isIndex?: boolean }>} universe
 */
export function createUpstoxProvider(universe = []) {
  const getToken = () => process.env.UPSTOX_ACCESS_TOKEN || process.env.VITE_UPSTOX_ACCESS_TOKEN || '';

  // Direct maps from src/data/instruments.ts (supports multiple symbols sharing one key, e.g. FINNIFTY & NIFTY_FIN_SERVICE)
  const bySymbol = new Map();
  const keyToSymbols = new Map();

  function addKeyMapping(instrumentKey, sym) {
    if (!instrumentKey || !sym) return;
    const raw = String(instrumentKey);
    const upper = raw.toUpperCase();
    const colon = upper.replace('|', ':');
    for (const k of [raw, upper, colon]) {
      if (!keyToSymbols.has(k)) keyToSymbols.set(k, new Set());
      keyToSymbols.get(k).add(sym);
    }
  }

  for (const item of universe) {
    if (!item?.symbol || !item?.instrumentKey) continue;
    const sym = item.symbol.toUpperCase().trim();
    bySymbol.set(sym, { ...item });
    addKeyMapping(item.instrumentKey, sym);
  }

  // F&O contract maps built from NSE.json.gz + BSE.json.gz
  const futKeyBySymbol = new Map();
  const futKeyToSymbol = new Map();
  const optionChainBySymbol = new Map();
  let instrumentsLoadedAt = 0;
  let instrumentsLoading = null;

  // Live state mirrored inside the provider for consistent OI/prevClose deltas
  const quotes = new Map();
  const atmPremiums = new Map();

  // WebSocket & timer handles
  let ws = null;
  let destroyed = false;
  let reconnectTimer = null;
  let subTimers = [];
  let flushTimer = null;
  let tickBuffer = {};
  let onQuotesHandler = null;
  let connectionStatus = getToken() ? 'disconnected' : 'no-token';
  let connectionError = getToken() ? null : 'Set UPSTOX_ACCESS_TOKEN in server environment.';
  let lastTickAt = null;

  // Token bucket for REST rate limiting
  const stamps = [];
  async function throttle() {
    for (;;) {
      const now = Date.now();
      while (stamps.length && now - stamps[0] >= 1000) stamps.shift();
      if (stamps.length < MAX_PER_SECOND) {
        stamps.push(now);
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 1000 - (now - stamps[0]) + 5));
    }
  }

  async function apiGet(reqPath, extraHeaders = {}) {
    const token = getToken();
    if (!token) throw new Error('UPSTOX_ACCESS_TOKEN is not set.');
    await throttle();
    const res = await fetch(`${API}${reqPath}`, {
      headers: {
        Accept: 'application/json',
        'Api-Version': '2.0',
        Authorization: `Bearer ${token}`,
        ...extraHeaders,
      },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`Upstox ${res.status} ${reqPath}: ${text.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    const body = await res.json();
    if (body.status && body.status !== 'success') {
      throw new Error(`Upstox ${reqPath}: ${JSON.stringify(body.errors ?? body).slice(0, 200)}`);
    }
    return body.data;
  }

  function resolveSymbols(instrumentKey) {
    if (!instrumentKey) return [];
    const upper = String(instrumentKey).toUpperCase();

    // 1. O(1) futures reverse map
    const futSym = futKeyToSymbol.get(instrumentKey) || futKeyToSymbol.get(upper);
    if (futSym) return [{ symbol: futSym, isFuture: true }];

    // 2. O(1) exact instrumentKey map (supports multiple aliases for the same index key)
    const exact =
      keyToSymbols.get(instrumentKey) ||
      keyToSymbols.get(upper) ||
      keyToSymbols.get(upper.replace('|', ':'));
    if (exact && exact.size > 0) {
      return Array.from(exact).map(symbol => ({ symbol, isFuture: false }));
    }

    // 3. Fallback index matching
    if (upper.includes('NIFTY 50') || upper.includes('NIFTY_50')) return [{ symbol: 'NIFTY', isFuture: false }];
    if (upper === 'NSE_INDEX|NIFTY BANK' || upper === 'NSE_INDEX:NIFTY BANK') return [{ symbol: 'BANKNIFTY', isFuture: false }];
    if (upper.includes('SENSEX')) return [{ symbol: 'SENSEX', isFuture: false }];
    if (upper.includes('MID SELECT') || upper.includes('MIDCPNIFTY')) return [{ symbol: 'MIDCPNIFTY', isFuture: false }];
    if (upper.includes('FIN SERVICE') || upper.includes('FINNIFTY')) {
      return [
        { symbol: 'FINNIFTY', isFuture: false },
        { symbol: 'NIFTY_FIN_SERVICE', isFuture: false },
      ];
    }
    if (upper.includes('INDIA VIX')) return [{ symbol: 'INDIAVIX', isFuture: false }];

    return [];
  }

  function resolveInstrumentKey(symbol) {
    const clean = String(symbol || '')
      .toUpperCase()
      .trim()
      .replace(/^(NSE|BSE):/, '')
      .replace(/^NSE_EQ\|/, '')
      .replace(/^NSE_INDEX\|/, '')
      .replace(/^BSE_INDEX\|/, '');

    const direct = bySymbol.get(clean);
    if (direct?.instrumentKey) return direct.instrumentKey;
    return null;
  }

  async function ensureInstrumentMaps(force = false) {
    if (instrumentsLoading) return instrumentsLoading;
    if (!force && futKeyBySymbol.size > 0 && Date.now() - instrumentsLoadedAt < FUT_MAP_TTL_MS) return;

    instrumentsLoading = (async () => {
      const trackedStocks = new Set(
        universe.filter(u => !u.isIndex).map(u => u.symbol.toUpperCase().trim()),
      );
      const trackedOptions = new Set([...trackedStocks, ...INDEX_OPTION_UNDERLYINGS]);
      const indexByAlpha = new Map();
      for (const [sym, item] of bySymbol.entries()) {
        if (!item.isIndex) continue;
        const keyPart = String(item.instrumentKey || '').split('|')[1] || item.name || sym;
        const alpha = normAlpha(keyPart);
        if (!indexByAlpha.has(alpha)) indexByAlpha.set(alpha, []);
        indexByAlpha.get(alpha).push(sym);
      }

      const now = Date.now();
      const futByUnderlying = new Map();
      const optRaw = new Map();

      for (const url of INSTRUMENTS_URLS) {
        const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
        if (!res.ok) throw new Error(`Upstox instruments ${res.status}: ${url}`);
        const rows = JSON.parse(gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf8'));

        for (const row of rows) {
          // Verify exact official Upstox instrument_key casing for tracked NSE/BSE indices & sector indices
          if ((row.segment === 'NSE_INDEX' || row.segment === 'BSE_INDEX') && row.instrument_key) {
            const officialKey = String(row.instrument_key);
            const matchedSet = keyToSymbols.get(officialKey.toUpperCase());
            const alphaTargets =
              matchedSet && matchedSet.size > 0
                ? Array.from(matchedSet)
                : indexByAlpha.get(normAlpha(row.trading_symbol || row.name || officialKey.split('|')[1] || '')) || [];

            for (const sym of alphaTargets) {
              const entry = bySymbol.get(sym);
              if (entry && entry.instrumentKey !== officialKey) {
                entry.instrumentKey = officialKey;
              }
              addKeyMapping(officialKey, sym);
            }
            continue;
          }

          if (row.segment !== 'NSE_FO' && row.segment !== 'BSE_FO') continue;
          const sym = String(row.underlying_symbol || row.asset_symbol || '').toUpperCase().trim();
          if (!sym || !trackedOptions.has(sym)) continue;

          const expiry = Number(row.expiry) || 0;
          const ik = String(row.instrument_key || '');
          const itype = String(row.instrument_type || '').toUpperCase();
          if (!ik || !(expiry > 0)) continue;

          if ((itype === 'FUT' || itype === 'FUTSTK') && trackedStocks.has(sym)) {
            if (!futByUnderlying.has(sym)) futByUnderlying.set(sym, []);
            futByUnderlying.get(sym).push({ key: ik, expiry });
          } else if (itype === 'CE' || itype === 'PE') {
            const strike = Number(row.strike_price) || 0;
            if (!(strike > 0)) continue;
            if (!optRaw.has(sym)) optRaw.set(sym, new Map());
            const byExp = optRaw.get(sym);
            if (!byExp.has(expiry)) byExp.set(expiry, new Map());
            const byStrike = byExp.get(expiry);
            if (!byStrike.has(strike)) byStrike.set(strike, {});
            const cell = byStrike.get(strike);
            if (itype === 'CE') cell.ceKey = ik;
            else cell.peKey = ik;
          }
        }
      }

      futKeyBySymbol.clear();
      futKeyToSymbol.clear();
      for (const [sym, contracts] of futByUnderlying.entries()) {
        contracts.sort((a, b) => a.expiry - b.expiry);
        const active = contracts.find(c => c.expiry >= now - DAY_MS) || contracts[0];
        if (!active) continue;
        futKeyBySymbol.set(sym, active.key);
        futKeyToSymbol.set(active.key, sym);
        futKeyToSymbol.set(active.key.toUpperCase(), sym);
        futKeyToSymbol.set(active.key.replace('|', ':').toUpperCase(), sym);
      }

      optionChainBySymbol.clear();
      for (const [sym, byExp] of optRaw.entries()) {
        const expiries = Array.from(byExp.keys()).sort((a, b) => a - b);
        const nearest = expiries.find(e => e >= now - DAY_MS) || expiries[0];
        if (nearest == null) continue;
        optionChainBySymbol.set(sym, { expiry: nearest, strikes: byExp.get(nearest) });
      }

      instrumentsLoadedAt = Date.now();
    })().finally(() => {
      instrumentsLoading = null;
    });

    return instrumentsLoading;
  }

  // ── WebSocket Live Feed (Upstox V3) ───────────────────────────────────────

  function clearSubTimers() {
    for (const id of subTimers) clearTimeout(id);
    subTimers = [];
  }

  function sendSub(payload) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(new TextEncoder().encode(JSON.stringify(payload)));
  }

  function scheduleFlush() {
    if (flushTimer !== null) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      const batch = tickBuffer;
      tickBuffer = {};
      if (Object.keys(batch).length > 0) {
        lastTickAt = Date.now();
        onQuotesHandler?.(batch);
      }
    }, 50);
  }

  function decodeBinaryFrame(uint8) {
    const decoded = FeedResponse.decode(uint8);
    if (!decoded) return;
    const incoming = { ...(decoded.feeds || {}), ...(decoded.liveFeeds || {}) };
    if (Object.keys(incoming).length === 0) return;

    for (const [instrumentKey, feedData] of Object.entries(incoming)) {
      if (!feedData) continue;
      const matches = resolveSymbols(instrumentKey);
      if (matches.length === 0) continue;

      let ltp = 0;
      let prevClose = 0;
      let open = 0;
      let high = 0;
      let low = 0;
      let volume = 0;
      let oi = 0;
      let atp = 0;
      let prevOiFromFeed = 0;

      const mff = feedData.fullFeed?.marketFF || feedData.ff?.marketFF;
      const iff = feedData.fullFeed?.indexFF || feedData.ff?.indexFF;
      const directLtpc = feedData.ltpc;

      if (mff) {
        ltp = Number(mff.ltpc?.ltp) || 0;
        prevClose = Number(mff.ltpc?.cp) || 0;
        oi = Number(mff.oi) || 0;
        atp = Number(mff.atp) || 0;
        const vtt = Number(mff.vtt) || 0;
        if (vtt > 0) volume = vtt;

        const ext = mff.eFeedDetails;
        if (ext) {
          if (!oi) oi = Number(ext.oi) || 0;
          if (!atp) atp = Number(ext.atp) || 0;
          if (!volume && ext.vtt) volume = Number(ext.vtt) || 0;
          prevOiFromFeed = Number(ext.poi) || Number(ext.changeOi) || 0;
        }

        const ohlc = Array.isArray(mff.marketOHLC?.ohlc) ? mff.marketOHLC.ohlc[0] : null;
        if (ohlc) {
          open = Number(ohlc.open) || 0;
          high = Number(ohlc.high) || 0;
          low = Number(ohlc.low) || 0;
          const ohlcVol = Number(ohlc.vol) || Number(ohlc.volume) || 0;
          if (ohlcVol > 0 && !volume) volume = ohlcVol;
        }
      } else if (iff) {
        ltp = Number(iff.ltpc?.ltp) || 0;
        prevClose = Number(iff.ltpc?.cp) || 0;
        const ohlc = iff.marketOHLC?.ohlc?.[0];
        if (ohlc) {
          open = Number(ohlc.open) || 0;
          high = Number(ohlc.high) || 0;
          low = Number(ohlc.low) || 0;
        }
      } else if (directLtpc) {
        ltp = Number(directLtpc.ltp) || 0;
        prevClose = Number(directLtpc.cp) || 0;
      }

      for (const { symbol, isFuture } of matches) {
        if (ltp <= 0 && !(isFuture && oi > 0)) continue;

        const old = tickBuffer[symbol] || quotes.get(symbol);
        const effectivePrevClose = prevClose > 0 ? prevClose : old?.prevClose || ltp || old?.ltp || 0;
        const effectiveLtp = ltp > 0 ? ltp : old?.ltp || 0;
        const changePct =
          effectivePrevClose > 0 && effectiveLtp > 0
            ? round2(((effectiveLtp - effectivePrevClose) / effectivePrevClose) * 100)
            : old?.changePct || 0;

        let nextOi = old?.oi;
        let nextPrevOi = old?.prevOi;
        let nextOiChangePct = old?.oiChangePct;

        if (oi > 0) {
          nextPrevOi = old?.prevOi > 0 ? old.prevOi : prevOiFromFeed > 0 ? prevOiFromFeed : old?.oi > 0 ? old.oi : oi;
          nextOi = oi;
          if (nextPrevOi > 0) nextOiChangePct = round2(((oi - nextPrevOi) / nextPrevOi) * 100);
        }

        const nextQuote = isFuture
          ? {
              symbol,
              ltp: old?.ltp || effectiveLtp,
              open: old?.open || open || effectiveLtp,
              high: old?.high || high || effectiveLtp,
              low: old?.low || low || effectiveLtp,
              prevClose: old?.prevClose || effectivePrevClose,
              changePct: old?.changePct ?? changePct,
              volume: old?.volume || volume || 0,
              oi: nextOi,
              prevOi: nextPrevOi,
              oiChangePct: nextOiChangePct,
              vwap: atp > 0 ? atp : old?.vwap,
              avgVolume: old?.avgVolume,
            }
          : {
              symbol,
              ltp: effectiveLtp,
              open: open || old?.open || effectiveLtp,
              high: high || old?.high || effectiveLtp,
              low: low || old?.low || effectiveLtp,
              prevClose: effectivePrevClose,
              changePct,
              volume: volume || old?.volume || 0,
              oi: nextOi,
              prevOi: nextPrevOi,
              oiChangePct: nextOiChangePct,
              vwap: atp > 0 ? atp : old?.vwap,
              avgVolume: old?.avgVolume,
            };

        quotes.set(symbol, nextQuote);
        tickBuffer[symbol] = nextQuote;
      }
    }

    scheduleFlush();
  }

  function scheduleReconnect() {
    if (destroyed || reconnectTimer !== null) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connectWebSocket();
    }, 5_000);
  }

  async function connectWebSocket() {
    if (destroyed) return;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

    const token = getToken();
    if (!token) {
      connectionStatus = 'no-token';
      connectionError = 'UPSTOX_ACCESS_TOKEN is not set.';
      return;
    }

    connectionStatus = 'connecting';
    connectionError = null;

    try {
      const authData = await apiGet('/v3/feed/market-data-feed/authorize');
      const wsUrl = authData?.authorized_redirect_uri || authData?.authorizedRedirectUri;
      if (!wsUrl) throw new Error('Authorized WebSocket URL missing from Upstox response.');

      clearSubTimers();
      ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';

      ws.onopen = () => {
        connectionStatus = 'connected';
        connectionError = null;

        const indexKeys = Array.from(
          new Set(
            Array.from(bySymbol.values())
              .filter(u => u.isIndex)
              .map(u => u.instrumentKey)
              .filter(Boolean),
          ),
        );
        if (indexKeys.length) {
          sendSub({ guid: 'mp_indices', method: 'sub', data: { mode: 'full', instrumentKeys: indexKeys } });
        }

        const stockKeys = Array.from(
          new Set(
            Array.from(bySymbol.values())
              .filter(u => !u.isIndex && u.instrumentKey?.includes('|'))
              .map(u => u.instrumentKey),
          ),
        );
        const futKeys = Array.from(new Set(futKeyBySymbol.values()));
        const allStreamKeys = [...stockKeys, ...futKeys];

        const CHUNK = 50;
        for (let i = 0; i < allStreamKeys.length; i += CHUNK) {
          const chunk = allStreamKeys.slice(i, i + CHUNK);
          const idx = i / CHUNK;
          subTimers.push(
            setTimeout(() => {
              sendSub({ guid: `mp_chunk_${idx}`, method: 'sub', data: { mode: 'full', instrumentKeys: chunk } });
            }, (idx + 1) * 350),
          );
        }
      };

      ws.onmessage = async event => {
        try {
          let bytes;
          if (event.data instanceof ArrayBuffer) bytes = new Uint8Array(event.data);
          else if (ArrayBuffer.isView(event.data)) bytes = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
          else if (typeof Blob !== 'undefined' && event.data instanceof Blob) bytes = new Uint8Array(await event.data.arrayBuffer());
          else return;
          decodeBinaryFrame(bytes);
        } catch (err) {
          console.error('[upstox] protobuf decode failed:', err?.message || err);
        }
      };

      ws.onerror = () => {
        connectionStatus = 'error';
        connectionError = 'WebSocket error occurred.';
      };

      ws.onclose = event => {
        clearSubTimers();
        if (!destroyed) {
          connectionStatus = 'disconnected';
          connectionError = event.reason || `WebSocket closed (${event.code})`;
          scheduleReconnect();
        }
      };
    } catch (err) {
      connectionStatus = 'error';
      connectionError = err?.message || String(err);
      scheduleReconnect();
    }
  }

  // ── REST Snapshots (Equity + Futures OI + ATM Option Premiums) ────────────

  async function fetchFuturesOi() {
    await ensureInstrumentMaps();
    const out = {};
    const pairs = Array.from(futKeyBySymbol.entries()).map(([symbol, futKey]) => ({ symbol, futKey }));
    if (!pairs.length) return out;

    const CHUNK = 80;
    for (let i = 0; i < pairs.length; i += CHUNK) {
      const chunk = pairs.slice(i, i + CHUNK);
      const qs = chunk.map(p => encodeURIComponent(p.futKey)).join(',');
      try {
        const data = await apiGet(`/v2/market-quote/quotes?instrument_key=${qs}`);
        for (const [dataKey, row] of Object.entries(data || {})) {
          if (!row) continue;
          const rawOi = Number(row.oi) || 0;
          if (!(rawOi > 0)) continue;

          const ik = row.instrument_token || row.instrumentKey || row.instrument_key || '';
          let symbol =
            (ik && (futKeyToSymbol.get(ik) || futKeyToSymbol.get(String(ik).toUpperCase()))) ||
            futKeyToSymbol.get(String(dataKey).toUpperCase());

          if (!symbol) {
            const upper = String(dataKey).toUpperCase();
            symbol = chunk.find(p => upper.includes(p.symbol))?.symbol;
          }
          if (!symbol) continue;

          const old = quotes.get(symbol);
          const prevOi =
            Number(row.prev_oi) || Number(row.previous_oi) || (old?.prevOi > 0 ? old.prevOi : old?.oi > 0 ? old.oi : rawOi);
          const oiChangePct = prevOi > 0 ? round2(((rawOi - prevOi) / prevOi) * 100) : undefined;
          out[symbol] = { oi: rawOi, prevOi, oiChangePct };
        }
      } catch (err) {
        console.warn('[upstox] futures OI chunk failed:', err?.message || err);
      }
    }
    return out;
  }

  async function refreshAtmOptionPremiums() {
    await ensureInstrumentMaps();
    if (optionChainBySymbol.size === 0) return {};

    const keyToMeta = [];
    for (const [symbol, chain] of optionChainBySymbol.entries()) {
      const spot = quotes.get(symbol)?.ltp || 0;
      if (!(spot > 0)) continue;

      const strikes = Array.from(chain.strikes.keys()).sort((a, b) => a - b);
      if (!strikes.length) continue;

      let atm = strikes[0];
      let best = Math.abs(strikes[0] - spot);
      for (const s of strikes) {
        const d = Math.abs(s - spot);
        if (d < best) {
          best = d;
          atm = s;
        }
      }

      const cell = chain.strikes.get(atm);
      if (!cell) continue;
      if (cell.ceKey) keyToMeta.push({ symbol, side: 'CE', key: cell.ceKey, strike: atm, expiry: chain.expiry });
      if (cell.peKey) keyToMeta.push({ symbol, side: 'PE', key: cell.peKey, strike: atm, expiry: chain.expiry });
    }

    if (!keyToMeta.length) return Object.fromEntries(atmPremiums);

    const byKey = new Map();
    for (const m of keyToMeta) {
      byKey.set(m.key, m);
      byKey.set(m.key.toUpperCase(), m);
      byKey.set(m.key.replace('|', ':').toUpperCase(), m);
    }

    const accMap = new Map();
    const CHUNK = 80;
    for (let i = 0; i < keyToMeta.length; i += CHUNK) {
      const chunk = keyToMeta.slice(i, i + CHUNK);
      const qs = chunk.map(m => encodeURIComponent(m.key)).join(',');
      try {
        const data = await apiGet(`/v2/market-quote/quotes?instrument_key=${qs}`);
        for (const [dataKey, row] of Object.entries(data || {})) {
          if (!row) continue;
          const ltp = Number(row.last_price) || 0;
          if (!(ltp > 0)) continue;

          const ik = row.instrument_token || row.instrumentKey || row.instrument_key || '';
          const meta =
            (ik && (byKey.get(ik) || byKey.get(String(ik).toUpperCase()))) ||
            byKey.get(String(dataKey).toUpperCase());
          if (!meta) continue;

          const acc = accMap.get(meta.symbol) ?? {
            strike: meta.strike,
            expiry: meta.expiry,
            ceKey: '',
            peKey: '',
            ceLtp: 0,
            peLtp: 0,
          };
          if (meta.side === 'CE') {
            acc.ceKey = meta.key;
            acc.ceLtp = ltp;
          } else {
            acc.peKey = meta.key;
            acc.peLtp = ltp;
          }
          accMap.set(meta.symbol, acc);
        }
      } catch (err) {
        console.warn('[upstox] ATM premium chunk failed:', err?.message || err);
      }
    }

    const now = Date.now();
    for (const [symbol, acc] of accMap.entries()) {
      if (!(acc.ceLtp > 0) && !(acc.peLtp > 0)) continue;
      const cell = optionChainBySymbol.get(symbol)?.strikes.get(acc.strike);
      atmPremiums.set(symbol, {
        ...acc,
        ceKey: acc.ceKey || cell?.ceKey || '',
        peKey: acc.peKey || cell?.peKey || '',
        updatedAt: now,
      });
    }

    return Object.fromEntries(atmPremiums);
  }

  async function fetchSnapshotQuotes() {
    const futOiPromise = fetchFuturesOi();
    const allKeys = Array.from(
      new Set(
        Array.from(bySymbol.values())
          .map(u => u.instrumentKey)
          .filter(Boolean),
      ),
    );
    const merged = {};
    const CHUNK = 300;

    for (let i = 0; i < allKeys.length; i += CHUNK) {
      const chunk = allKeys.slice(i, i + CHUNK);
      const qs = chunk.map(encodeURIComponent).join(',');
      try {
        const data = await apiGet(`/v2/market-quote/quotes?instrument_key=${qs}`);
        for (const [dataKey, row] of Object.entries(data || {})) {
          if (!row) continue;
          const ik = row.instrument_token || row.instrumentKey || dataKey;
          const ltp = Number(row.last_price) || 0;
          if (!(ltp > 0) || !ik) continue;

          let matches = resolveSymbols(ik);
          if (matches.length === 0) matches = resolveSymbols(dataKey);
          if (matches.length === 0) continue;

          const ohlc = row.ohlc || {};
          const open = Number(ohlc.open) || 0;
          const high = Number(ohlc.high) || 0;
          const low = Number(ohlc.low) || 0;
          const close = Number(ohlc.close) || 0;
          const netChange = Number(row.net_change);
          const prevClose =
            Number.isFinite(netChange) && netChange !== 0 ? ltp - netChange : close > 0 ? close : ltp;
          const changePct = prevClose > 0 ? round2(((ltp - prevClose) / prevClose) * 100) : 0;
          const volume = Number(row.volume) || 0;
          const rawOi = Number(row.oi) || 0;
          const rawVwap = Number(row.average_price) || 0;
          const rawAvgVol = Number(row.average_volume) || Number(row.avg_volume) || 0;

          for (const { symbol } of matches) {
            const old = quotes.get(symbol);
            const next = {
              symbol,
              ltp,
              open: open || old?.open || ltp,
              high: high || old?.high || ltp,
              low: low || old?.low || ltp,
              prevClose,
              changePct,
              volume: volume || old?.volume || 0,
              oi: rawOi > 0 ? rawOi : old?.oi,
              prevOi: old?.prevOi,
              oiChangePct: old?.oiChangePct,
              vwap: rawVwap > 0 ? rawVwap : old?.vwap,
              avgVolume: rawAvgVol > 0 ? rawAvgVol : old?.avgVolume,
            };
            quotes.set(symbol, next);
            merged[symbol] = next;
          }
        }
      } catch (err) {
        console.warn('[upstox] equity snapshot chunk failed:', err?.message || err);
      }
    }

    const futOi = await futOiPromise;
    for (const [symbol, oiData] of Object.entries(futOi)) {
      const base = merged[symbol] || quotes.get(symbol);
      if (!base) continue;
      const updated = { ...base, oi: oiData.oi, prevOi: oiData.prevOi, oiChangePct: oiData.oiChangePct };
      quotes.set(symbol, updated);
      merged[symbol] = updated;
    }

    if (Object.keys(merged).length > 0) {
      lastTickAt = Date.now();
      onQuotesHandler?.(merged);
    }

    return merged;
  }

  // ── Historical & Intraday Candles (for Charts) ────────────────────────────

  async function historicalCandles(symbolOrKey, interval, toDate, fromDate) {
    if (!VALID_HIST_INTERVALS.has(interval)) {
      throw new Error(`Invalid historical interval "${interval}".`);
    }
    const key = symbolOrKey.includes('|') ? symbolOrKey : resolveInstrumentKey(symbolOrKey);
    if (!key) throw new Error(`Unknown instrument "${symbolOrKey}".`);
    const q = encodeURIComponent(key);
    const data = await apiGet(`/v2/historical-candle/${q}/${interval}/${toDate}/${fromDate}`);
    return data?.candles ?? [];
  }

  async function intradayCandles(symbolOrKey, interval) {
    if (!VALID_INTRA_INTERVALS.has(interval)) {
      throw new Error(`Invalid intraday interval "${interval}".`);
    }
    const key = symbolOrKey.includes('|') ? symbolOrKey : resolveInstrumentKey(symbolOrKey);
    if (!key) throw new Error(`Unknown instrument "${symbolOrKey}".`);
    const q = encodeURIComponent(key);
    const data = await apiGet(`/v2/historical-candle/intraday/${q}/${interval}`);
    return data?.candles ?? [];
  }

  return {
    id: 'upstox',
    label: 'Upstox',

    async init() {
      if (!getToken()) throw new Error('Set UPSTOX_ACCESS_TOKEN in your environment.');
      await ensureInstrumentMaps(true);
    },

    startFeed(onQuotes) {
      onQuotesHandler = onQuotes || null;
      destroyed = false;
      void connectWebSocket();
    },

    stopFeed() {
      destroyed = true;
      clearSubTimers();
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (ws) {
        try { ws.close(); } catch { /* ignore */ }
        ws = null;
      }
      connectionStatus = 'disconnected';
    },

    fetchSnapshotQuotes,
    refreshAtmOptionPremiums,
    historicalCandles,
    intradayCandles,
    resolveInstrumentKey,

    getQuotes() {
      return Object.fromEntries(quotes);
    },

    getAtmPremiums() {
      return Object.fromEntries(atmPremiums);
    },

    getStatus() {
      return {
        id: 'upstox',
        label: 'Upstox',
        connectionStatus,
        connectionError,
        lastTickAt,
        quotesCount: quotes.size,
        futuresMapped: futKeyBySymbol.size,
        optionChainsMapped: optionChainBySymbol.size,
        atmPremiumsCount: atmPremiums.size,
      };
    },
  };
}