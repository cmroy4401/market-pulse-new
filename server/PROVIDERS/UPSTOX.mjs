/**
 * ============================================================================
 * FILE: server/PROVIDERS/UPSTOX.mjs
 * STEP 06/16 — UPSTOX V3 WEBSOCKET & REST DATA ENGINE (ZERO FUTURES)
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Upstox V3 Market Data Feed provider.
 *   - Shared token-bucket rate limiter (`upstoxThrottle`) for all REST callers.
 *   - Upstox V3 WebSocket binary Protobuf live feed (100% Spot keys only + ltt).
 *   - REST market snapshots for 220 Spot stocks + 28 Spot indices.
 *   - Real ATM & 1-Step ITM Option Chain premiums refresher (LTP, Bid, Ask, OI).
 *   - Spot historical and intraday candle fetchers for charts.
 *
 * Strict Rule #3 Compliance:
 *   - 100% SPOT PRICE + REAL OPTION CHAIN ONLY.
 *   - ZERO Futures data (No futures keys subscribed, no futures OI synthesis).
 * ============================================================================
 */

import { gunzipSync } from 'node:zlib';
import protobuf from 'protobufjs';
import { CONFIG } from '../CONFIG.mjs';
import {
  resolveInstrumentKey as resolveMasterInstrumentKey,
  resolveInstrumentSymbol as resolveMasterSymbol,
} from '../INSTRUMENTS_DATA.mjs';

const DAY_MS = 86_400_000;
const OPT_MAP_TTL_MS = 12 * 60 * 60 * 1000;
const INDEX_OPTION_UNDERLYINGS = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX']);
const VALID_HIST_INTERVALS = new Set(['1minute', '30minute', 'day', 'week', 'month']);
const VALID_INTRA_INTERVALS = new Set(['1minute', '30minute']);

/**
 * Shared Module-Level Token-Bucket Throttler across UPSTOX.mjs + FLOW_ENGINE.mjs
 * so concurrent workers never exceed Upstox REST rate limits.
 */
const sharedRateStamps = [];
let throttleQueue = Promise.resolve();

export function upstoxThrottle() {
  const maxPerSec = Math.max(1, CONFIG.UPSTOX.MAX_REQUESTS_PER_SECOND || 10);
  const next = throttleQueue.then(async () => {
    for (;;) {
      const now = Date.now();
      while (sharedRateStamps.length && now - sharedRateStamps[0] >= 1000) {
        sharedRateStamps.shift();
      }
      if (sharedRateStamps.length < maxPerSec) {
        sharedRateStamps.push(now);
        return;
      }
      const waitMs = Math.max(5, 1000 - (now - sharedRateStamps[0]) + 5);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  });
  throttleQueue = next.catch(() => {});
  return next;
}

/**
 * Official Upstox Market Data Feed V3 Protobuf Schema.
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

const round2 = (value) => Math.round(value * 100) / 100;

function toEpochMs(raw) {
  if (raw == null) return null;
  const val =
    typeof raw === 'object' && typeof raw.toNumber === 'function'
      ? raw.toNumber()
      : Number(raw);
  if (!Number.isFinite(val) || val <= 0) return null;
  return val < 1e12 ? Math.round(val * 1000) : Math.round(val);
}

export function isDomesticMarketOpen(nowMs = Date.now()) {
  const ist = new Date(nowMs + 330 * 60_000);
  const day = ist.getUTCDay();
  if (day < 1 || day > 5) return false;
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return mins >= 555 && mins <= 930;
}

/**
 * Creates the Upstox Provider instance for the given Spot instrument universe.
 * @param {Array<{ symbol: string, name: string, instrumentKey: string, isIndex?: boolean }>} universe
 */
export function createUpstoxProvider(universe = []) {
  const getToken = () => CONFIG.UPSTOX.ACCESS_TOKEN;

  const bySymbol = new Map();
  const keyToSymbol = new Map();

  for (const item of universe) {
    if (!item?.symbol || !item?.instrumentKey) continue;
    const sym = item.symbol.toUpperCase().trim();
    bySymbol.set(sym, item);
    keyToSymbol.set(item.instrumentKey, sym);
    keyToSymbol.set(item.instrumentKey.toUpperCase(), sym);
    keyToSymbol.set(item.instrumentKey.replace('|', ':').toUpperCase(), sym);
  }

  // Pure Option Chain mappings — ZERO futures keys
  const optionChainBySymbol = new Map();
  let instrumentsLoadedAt = 0;
  let instrumentsLoading = null;

  const quotes = new Map();
  const atmPremiums = new Map();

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

  async function apiGet(reqPath, extraHeaders = {}) {
    const token = getToken();
    if (!token) throw new Error('UPSTOX_ACCESS_TOKEN is not set.');
    await upstoxThrottle();

    const res = await fetch(`${CONFIG.UPSTOX.API_BASE}${reqPath}`, {
      headers: {
        Accept: 'application/json',
        'Api-Version': '2.0',
        Authorization: `Bearer ${token}`,
        ...extraHeaders,
      },
      signal: AbortSignal.timeout(CONFIG.UPSTOX.REQUEST_TIMEOUT_MS),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`Upstox HTTP ${res.status} on ${reqPath}: ${text.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }

    const body = await res.json();
    if (body.status && body.status !== 'success') {
      throw new Error(`Upstox API error on ${reqPath}: ${JSON.stringify(body.errors || body).slice(0, 200)}`);
    }
    return body.data;
  }

  function resolveSymbol(instrumentKey) {
    if (!instrumentKey) return null;
    const upper = String(instrumentKey).toUpperCase();

    const exact =
      keyToSymbol.get(instrumentKey) ||
      keyToSymbol.get(upper) ||
      keyToSymbol.get(upper.replace('|', ':'));
    if (exact) return exact;

    const canonical = resolveMasterSymbol(instrumentKey);
    if (canonical) return canonical;

    if (upper.includes('NIFTY 50') || upper.includes('NIFTY_50')) return 'NIFTY';
    if (upper === 'NSE_INDEX|NIFTY BANK' || upper === 'NSE_INDEX:NIFTY BANK') return 'BANKNIFTY';
    if (upper.includes('SENSEX')) return 'SENSEX';
    if (upper.includes('MID SELECT') || upper.includes('MIDCPNIFTY')) return 'MIDCPNIFTY';
    if (upper.includes('FIN SERVICE') || upper.includes('FINNIFTY')) return 'FINNIFTY';
    if (upper.includes('INDIA VIX')) return 'INDIAVIX';

    return null;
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
    return resolveMasterInstrumentKey(symbol);
  }

  /**
   * Downloads official NSE/BSE instrument masters and maps option strikes (CE / PE).
   * 100% Spot & Real Option Chain only: ZERO Futures mapping.
   */
  async function ensureInstrumentMaps(force = false) {
    if (instrumentsLoading) return instrumentsLoading;
    if (!force && optionChainBySymbol.size > 0 && Date.now() - instrumentsLoadedAt < OPT_MAP_TTL_MS) {
      return;
    }

    instrumentsLoading = (async () => {
      const trackedStocks = new Set(
        universe.filter((u) => !u.isIndex).map((u) => u.symbol.toUpperCase().trim())
      );
      const trackedOptions = new Set([...trackedStocks, ...INDEX_OPTION_UNDERLYINGS]);
      const now = Date.now();
      const optRaw = new Map();

      for (const url of CONFIG.UPSTOX.INSTRUMENTS_URLS) {
        const res = await fetch(url, {
          signal: AbortSignal.timeout(CONFIG.UPSTOX.INSTRUMENTS_DOWNLOAD_TIMEOUT_MS),
        });
        if (!res.ok) throw new Error(`Upstox instruments HTTP ${res.status}: ${url}`);

        const rows = JSON.parse(gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf8'));

        for (const row of rows) {
          // Strictly Option contracts (CE / PE) — ZERO Futures
          if (row.segment !== 'NSE_FO' && row.segment !== 'BSE_FO') continue;
          const sym = String(row.underlying_symbol || row.asset_symbol || '').toUpperCase().trim();
          if (!sym || !trackedOptions.has(sym)) continue;

          const expiry = Number(row.expiry) || 0;
          const ik = String(row.instrument_key || '');
          const itype = String(row.instrument_type || '').toUpperCase();
          if (!ik || !(expiry > 0)) continue;

          if (itype === 'CE' || itype === 'PE') {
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

      optionChainBySymbol.clear();
      for (const [sym, byExp] of optRaw.entries()) {
        const expiries = Array.from(byExp.keys()).sort((a, b) => a - b);
        const nearest = expiries.find((e) => e >= now - DAY_MS) || expiries[0];
        if (nearest != null) {
          optionChainBySymbol.set(sym, { expiry: nearest, strikes: byExp.get(nearest) });
        }
      }

      instrumentsLoadedAt = Date.now();
      console.log(`[UpstoxProvider] Mapped active option chains for ${optionChainBySymbol.size} underlyings.`);
    })().finally(() => {
      instrumentsLoading = null;
    });

    return instrumentsLoading;
  }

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
    }, CONFIG.STREAM.TICK_BATCH_FLUSH_MS);
  }

  /**
   * Decodes binary Protobuf V3 frames strictly for Spot instruments (100% Spot).
   */
  function decodeBinaryFrame(uint8) {
    const decoded = FeedResponse.decode(uint8);
    if (!decoded) return;

    const frameTs = toEpochMs(decoded.currentTs);
    const incoming = { ...(decoded.feeds || {}), ...(decoded.liveFeeds || {}) };
    if (Object.keys(incoming).length === 0) return;

    for (const [instrumentKey, feedData] of Object.entries(incoming)) {
      if (!feedData) continue;
      const symbol = resolveSymbol(instrumentKey);
      if (!symbol) continue;

      let ltp = 0;
      let prevClose = 0;
      let open = 0;
      let high = 0;
      let low = 0;
      let volume = 0;
      let atp = 0;
      let lastTradeAt = null;

      const mff = feedData.fullFeed?.marketFF || feedData.ff?.marketFF;
      const iff = feedData.fullFeed?.indexFF || feedData.ff?.indexFF;
      const directLtpc = feedData.ltpc;

      if (mff) {
        ltp = Number(mff.ltpc?.ltp) || 0;
        prevClose = Number(mff.ltpc?.cp) || 0;
        lastTradeAt = toEpochMs(mff.ltpc?.ltt) ?? frameTs;
        atp = Number(mff.atp) || 0;
        const vtt = Number(mff.vtt) || 0;
        if (vtt > 0) volume = vtt;

        const ext = mff.eFeedDetails;
        if (ext) {
          if (!atp) atp = Number(ext.atp) || 0;
          if (!volume && ext.vtt) volume = Number(ext.vtt) || 0;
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
        lastTradeAt = toEpochMs(iff.ltpc?.ltt) ?? frameTs;
        const ohlc = iff.marketOHLC?.ohlc?.[0];
        if (ohlc) {
          open = Number(ohlc.open) || 0;
          high = Number(ohlc.high) || 0;
          low = Number(ohlc.low) || 0;
        }
      } else if (directLtpc) {
        ltp = Number(directLtpc.ltp) || 0;
        prevClose = Number(directLtpc.cp) || 0;
        lastTradeAt = toEpochMs(directLtpc.ltt) ?? frameTs;
      }

      if (ltp <= 0) continue;

      const old = tickBuffer[symbol] || quotes.get(symbol);
      const effectivePrevClose = prevClose > 0 ? prevClose : old?.prevClose || ltp || old?.ltp || 0;
      const effectiveLtp = ltp > 0 ? ltp : old?.ltp || 0;
      const changePct =
        effectivePrevClose > 0 && effectiveLtp > 0
          ? round2(((effectiveLtp - effectivePrevClose) / effectivePrevClose) * 100)
          : old?.changePct || 0;

      const nextQuote = {
        symbol,
        ltp: effectiveLtp,
        open: open || old?.open || effectiveLtp,
        high: Math.max(high || old?.high || effectiveLtp, effectiveLtp),
        low: Math.min(low || old?.low || effectiveLtp, effectiveLtp),
        prevClose: effectivePrevClose,
        changePct,
        volume: volume || old?.volume || 0,
        vwap: atp > 0 ? atp : old?.vwap,
        avgVolume: old?.avgVolume,
        ...(lastTradeAt || old?.lastTradeAt ? { lastTradeAt: lastTradeAt ?? old?.lastTradeAt } : {}),
      };

      quotes.set(symbol, nextQuote);
      tickBuffer[symbol] = nextQuote;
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

  /**
   * Connects to Upstox V3 Market Data Feed WebSocket.
   * Subscribes strictly to SPOT instrument keys (220 stocks + 28 indices).
   */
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
      if (!wsUrl) throw new Error('Authorized WebSocket redirect URL missing from Upstox.');

      clearSubTimers();
      ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';

      ws.onopen = () => {
        connectionStatus = 'connected';
        connectionError = null;
        console.log('[UpstoxProvider] WebSocket connected. Subscribing to Spot instruments...');

        // 1. Subscribe to all 28 Spot Indices
        const indexKeys = universe.filter((u) => u.isIndex).map((u) => u.instrumentKey).filter(Boolean);
        if (indexKeys.length) {
          sendSub({ guid: 'mp_spot_indices', method: 'sub', data: { mode: 'full', instrumentKeys: indexKeys } });
        }

        // 2. Subscribe to all 220 Spot Stocks in chunks of 50
        const stockKeys = universe
          .filter((u) => !u.isIndex && u.instrumentKey?.includes('|'))
          .map((u) => u.instrumentKey);

        const CHUNK = 50;
        for (let i = 0; i < stockKeys.length; i += CHUNK) {
          const chunk = stockKeys.slice(i, i + CHUNK);
          const idx = i / CHUNK;
          subTimers.push(
            setTimeout(() => {
              sendSub({ guid: `mp_spot_chunk_${idx}`, method: 'sub', data: { mode: 'full', instrumentKeys: chunk } });
            }, (idx + 1) * 350)
          );
        }
      };

      ws.onmessage = async (event) => {
        try {
          let bytes;
          if (event.data instanceof ArrayBuffer) bytes = new Uint8Array(event.data);
          else if (ArrayBuffer.isView(event.data)) {
            bytes = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
          } else if (typeof Blob !== 'undefined' && event.data instanceof Blob) {
            bytes = new Uint8Array(await event.data.arrayBuffer());
          } else return;

          decodeBinaryFrame(bytes);
        } catch (err) {
          console.error('[UpstoxProvider] Protobuf frame decode failed:', err?.message || err);
        }
      };

      ws.onerror = () => {
        connectionStatus = 'error';
        connectionError = 'Upstox WebSocket error.';
      };

      ws.onclose = (event) => {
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

  /**
   * Refreshes real ATM Option Premiums (and 1-Step ITM for Core Indices).
   * 100% Real quotes only: zero synthetic math.
   */
  async function refreshAtmOptionPremiums() {
    await ensureInstrumentMaps();
    if (optionChainBySymbol.size === 0) return {};

    const keyToMeta = [];

    for (const [symbol, chain] of optionChainBySymbol.entries()) {
      const spot = quotes.get(symbol)?.ltp || 0;
      if (!(spot > 0)) continue;

      const strikes = Array.from(chain.strikes.keys()).sort((a, b) => a - b);
      if (!strikes.length) continue;

      // Find exact ATM strike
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
      if (cell) {
        if (cell.ceKey) keyToMeta.push({ symbol, role: 'ATM_CE', key: cell.ceKey, strike: atm, expiry: chain.expiry });
        if (cell.peKey) keyToMeta.push({ symbol, role: 'ATM_PE', key: cell.peKey, strike: atm, expiry: chain.expiry });
      }

      // For core Indices, also fetch 1-Step ITM CE & PE (higher Delta & lower Theta decay)
      if (INDEX_OPTION_UNDERLYINGS.has(symbol)) {
        const itmCeStrike = [...strikes].reverse().find((s) => s < spot && chain.strikes.get(s)?.ceKey) ?? atm;
        const itmPeStrike = strikes.find((s) => s > spot && chain.strikes.get(s)?.peKey) ?? atm;
        const itmCeCell = chain.strikes.get(itmCeStrike);
        const itmPeCell = chain.strikes.get(itmPeStrike);

        if (itmCeCell?.ceKey) {
          keyToMeta.push({ symbol, role: 'ITM_CE', key: itmCeCell.ceKey, strike: itmCeStrike, expiry: chain.expiry });
        }
        if (itmPeCell?.peKey) {
          keyToMeta.push({ symbol, role: 'ITM_PE', key: itmPeCell.peKey, strike: itmPeStrike, expiry: chain.expiry });
        }
      }
    }

    if (!keyToMeta.length) return Object.fromEntries(atmPremiums);

    const byKey = new Map();
    const addKeyMeta = (k, m) => {
      if (!k) return;
      const list = byKey.get(k) || [];
      list.push(m);
      byKey.set(k, list);
    };

    for (const m of keyToMeta) {
      addKeyMeta(m.key, m);
      addKeyMeta(m.key.toUpperCase(), m);
      addKeyMeta(m.key.replace('|', ':').toUpperCase(), m);
    }

    const uniqueKeys = Array.from(new Set(keyToMeta.map((m) => m.key)));
    const accMap = new Map();
    const CHUNK = 80;

    for (let i = 0; i < uniqueKeys.length; i += CHUNK) {
      const chunk = uniqueKeys.slice(i, i + CHUNK);
      const qs = chunk.map(encodeURIComponent).join(',');
      try {
        const data = await apiGet(`/v2/market-quote/quotes?instrument_key=${qs}`);
        for (const [dataKey, row] of Object.entries(data || {})) {
          if (!row) continue;
          const ltp = Number(row.last_price) || 0;
          if (!(ltp > 0)) continue;

          const ik = row.instrument_token || row.instrumentKey || row.instrument_key || '';
          const metas =
            (ik && (byKey.get(ik) || byKey.get(String(ik).toUpperCase()))) ||
            byKey.get(String(dataKey).toUpperCase());
          if (!metas || metas.length === 0) continue;

          const bid = Number(row.depth?.buy?.[0]?.price) || 0;
          const ask = Number(row.depth?.sell?.[0]?.price) || 0;
          const oi = Number(row.oi) || 0;

          for (const meta of metas) {
            const acc = accMap.get(meta.symbol) ?? {
              strike: meta.strike,
              expiry: meta.expiry,
              ceKey: '',
              peKey: '',
              ceLtp: 0,
              peLtp: 0,
              ceBid: 0,
              ceAsk: 0,
              peBid: 0,
              peAsk: 0,
              ceOi: 0,
              peOi: 0,
              itmCeStrike: 0,
              itmCeKey: '',
              itmCeLtp: 0,
              itmCeBid: 0,
              itmCeAsk: 0,
              itmCeOi: 0,
              itmPeStrike: 0,
              itmPeKey: '',
              itmPeLtp: 0,
              itmPeBid: 0,
              itmPeAsk: 0,
              itmPeOi: 0,
            };

            if (meta.role === 'ATM_CE') {
              acc.strike = meta.strike;
              acc.ceKey = meta.key;
              acc.ceLtp = round2(ltp);
              acc.ceBid = round2(bid);
              acc.ceAsk = round2(ask);
              acc.ceOi = Math.round(oi);
            } else if (meta.role === 'ATM_PE') {
              acc.strike = meta.strike;
              acc.peKey = meta.key;
              acc.peLtp = round2(ltp);
              acc.peBid = round2(bid);
              acc.peAsk = round2(ask);
              acc.peOi = Math.round(oi);
            } else if (meta.role === 'ITM_CE') {
              acc.itmCeStrike = meta.strike;
              acc.itmCeKey = meta.key;
              acc.itmCeLtp = round2(ltp);
              acc.itmCeBid = round2(bid);
              acc.itmCeAsk = round2(ask);
              acc.itmCeOi = Math.round(oi);
            } else if (meta.role === 'ITM_PE') {
              acc.itmPeStrike = meta.strike;
              acc.itmPeKey = meta.key;
              acc.itmPeLtp = round2(ltp);
              acc.itmPeBid = round2(bid);
              acc.itmPeAsk = round2(ask);
              acc.itmPeOi = Math.round(oi);
            }
            accMap.set(meta.symbol, acc);
          }
        }
      } catch (err) {
        console.warn('[UpstoxProvider] ATM/ITM premium chunk failed:', err?.message || err);
      }
    }

    const now = Date.now();
    for (const [symbol, acc] of accMap.entries()) {
      if (!(acc.ceLtp > 0) && !(acc.peLtp > 0) && !(acc.itmCeLtp > 0) && !(acc.itmPeLtp > 0)) continue;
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

  /**
   * Fetches initial full Spot quotes snapshot across all 248 instruments.
   */
  async function fetchSnapshotQuotes() {
    const allKeys = universe.map((u) => u.instrumentKey).filter(Boolean);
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

          const symbol = resolveSymbol(ik) || resolveSymbol(dataKey);
          if (!symbol) continue;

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
          const rawVwap = Number(row.average_price) || 0;
          const rawAvgVol = Number(row.average_volume) || Number(row.avg_volume) || 0;
          const lastTradeAt = toEpochMs(row.last_trade_time);

          const old = quotes.get(symbol);
          const next = {
            symbol,
            ltp,
            open: open || old?.open || ltp,
            high: Math.max(high || old?.high || ltp, ltp),
            low: Math.min(low || old?.low || ltp, ltp),
            prevClose,
            changePct,
            volume: volume || old?.volume || 0,
            vwap: rawVwap > 0 ? rawVwap : old?.vwap,
            avgVolume: rawAvgVol > 0 ? rawAvgVol : old?.avgVolume,
            ...(lastTradeAt || old?.lastTradeAt ? { lastTradeAt: lastTradeAt ?? old?.lastTradeAt } : {}),
          };
          quotes.set(symbol, next);
          merged[symbol] = next;
        }
      } catch (err) {
        console.warn('[UpstoxProvider] Spot equity snapshot chunk failed:', err?.message || err);
      }
    }

    if (Object.keys(merged).length > 0) {
      lastTickAt = Date.now();
      onQuotesHandler?.(merged);
    }

    return merged;
  }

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
        try {
          ws.close();
        } catch {}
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
        optionChainsMapped: optionChainBySymbol.size,
        atmPremiumsCount: atmPremiums.size,
      };
    },
  };
}