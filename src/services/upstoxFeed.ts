import protobuf from 'protobufjs';
import { useMarketStore, Quote } from '../store/useMarketStore';
import { TRACKED_INDICES, TRACKED_SECTOR_INDICES, TRACKED_STOCKS } from '../data/instruments';

if (typeof window !== 'undefined') {
  (window as any).useMarketStore = useMarketStore;
}

/**
 * Proto aligned with Upstox Market Data Feed V3 full mode.
 * OI / ATP / VTT live on WebSocket — field numbers from official MarketDataFeedV3.proto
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

// Legacy extended block (older feed builds)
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

const root = protobuf.parse(UPSTOX_PROTO_SCHEMA).root;
const FeedResponse = root.lookupType('com.upstox.marketdatafeeder.rpc.proto.FeedResponse');

// ------------------------------------------------------------------
// DIRECT LOOKUP MAP: instrumentKey ('NSE_EQ|INE...') -> symbol ('AARTIIND')
// ------------------------------------------------------------------
const KEY_TO_SYMBOL_MAP = new Map<string, string>();
[...TRACKED_INDICES, ...TRACKED_SECTOR_INDICES, ...TRACKED_STOCKS].forEach((item) => {
  if (item.instrumentKey && item.symbol) {
    KEY_TO_SYMBOL_MAP.set(item.instrumentKey, item.symbol);
    KEY_TO_SYMBOL_MAP.set(item.instrumentKey.toUpperCase(), item.symbol);
    KEY_TO_SYMBOL_MAP.set(item.instrumentKey.toLowerCase(), item.symbol);
  }
});

// Multi-Alias Resolver
const resolveAliases = (instrumentKey: string): string[] => {
  const upper = instrumentKey.toUpperCase();

  // Pehle EXACT map match — taaki 'Nifty Pvt Bank'/'Nifty PSU Bank' galati se
  // BANKNIFTY me na chale jayein (substring 'BANK' match se pehle exact check)
  const exactSymbol =
    KEY_TO_SYMBOL_MAP.get(instrumentKey) || KEY_TO_SYMBOL_MAP.get(upper);
  if (exactSymbol) {
    return [exactSymbol, instrumentKey];
  }

  if (upper.includes('NIFTY 50') || upper.includes('NIFTY_50')) {
    return ['NIFTY', 'NIFTY 50', 'Nifty 50', 'NSE_INDEX|Nifty 50'];
  }
  if (upper.includes('BANK')) {
    return ['BANKNIFTY', 'Bank Nifty', 'BANK NIFTY', 'NSE_INDEX|Nifty Bank'];
  }
  if (upper.includes('SENSEX') || upper.includes('BSE_INDEX')) {
    return ['SENSEX', 'Sensex', 'BSE_INDEX|SENSEX'];
  }
  if (upper.includes('FIN')) {
    return ['FINNIFTY', 'FinNifty', 'NSE_INDEX|Nifty Fin Service'];
  }
  if (upper.includes('MIDCAP') || upper.includes('MIDCPNIFTY') || upper.includes('MID SELECT') || upper.includes('NIFTY MID')) {
    return ['MIDCPNIFTY', 'Nifty Midcap Select', 'NSE_INDEX|NIFTY MID SELECT'];
  }
  if (upper.includes('VIX') || upper.includes('INDIA VIX')) {
    return ['INDIAVIX', 'India VIX', 'NSE_INDEX|India VIX'];
  }

  const mappedSymbol =
    KEY_TO_SYMBOL_MAP.get(instrumentKey) || KEY_TO_SYMBOL_MAP.get(upper);

  if (mappedSymbol) {
    return [mappedSymbol, instrumentKey];
  }

  if (instrumentKey.startsWith('NSE_EQ|')) {
    const sym = instrumentKey.replace('NSE_EQ|', '');
    return [sym, instrumentKey];
  }

  return [instrumentKey];
};

class UpstoxLiveFeedEngine {
  private ws: WebSocket | null = null;
  private buffer: Record<string, Quote> = {};
  private flushTimer: number | null = null;
  private reconnectTimeout: number | null = null;
  private subTimers: number[] = [];
  private isDestroyed: boolean = false;
  /** Periodic REST refresh for OI / VWAP / volume during market hours */
  private oiRefreshTimer: number | null = null;

  /**
   * Equity symbol -> nearest stock futures instrument_key (NSE_FO|...)
   * Built once/day from Upstox NSE instruments JSON.
   */
  private futKeyBySymbol: Map<string, string> = new Map();
  private futMapLoadedAt = 0;
  private futMapLoading: Promise<void> | null = null;
  private static readonly FUT_MAP_TTL_MS = 12 * 60 * 60 * 1000; // 12h
  private static readonly FUT_CACHE_KEY = 'stockpulse_fut_keys_v1';
  private static readonly NSE_INSTRUMENTS_URL =
    'https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz';

  /**
   * Nearest-expiry option chain per equity symbol (strikes → CE/PE keys).
   * Built with futures map from same NSE.json.gz.
   */
  private optionChainBySymbol: Map<
    string,
    { expiry: number; strikes: Map<number, { ceKey?: string; peKey?: string }> }
  > = new Map();

  /** Live ATM CE/PE premium per equity symbol (for institutional cards) */
  private atmPremiumBySymbol: Map<
    string,
    {
      strike: number;
      expiry: number;
      ceKey: string;
      peKey: string;
      ceLtp: number;
      peLtp: number;
      updatedAt: number;
    }
  > = new Map();

  /** Public: ATM option premium for a stock (used by signalEngine SL/targets) */
  public getAtmPremium(symbol: string) {
    return this.atmPremiumBySymbol.get(symbol.toUpperCase()) || null;
  }

  private async getAuthorizedWebSocketUrl(accessToken: string): Promise<string> {
    const response = await fetch('https://api.upstox.com/v3/feed/market-data-feed/authorize', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`Upstox Feed Authorize Error: ${response.status} ${response.statusText}`);
    }

    const resJson = await response.json();
    const wsUrl = resJson.data?.authorized_redirect_uri || resJson.data?.authorizedRedirectUri;
    if (!wsUrl) {
      throw new Error('Authorized WebSocket redirect URL missing in response');
    }
    return wsUrl;
  }

  public async connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.isDestroyed = false;
    const token =
      useMarketStore.getState().settings?.accessToken ||
      import.meta.env.VITE_UPSTOX_ACCESS_TOKEN;

    if (!token) {
      console.warn('[UpstoxFeed] Access token missing: VITE_UPSTOX_ACCESS_TOKEN');
      useMarketStore.getState().setConnectionStatus('no-token', 'Access token missing in .env or settings');
      return;
    }

    useMarketStore.getState().setConnectionStatus('connecting', null);

    try {
      const wsUrl = await this.getAuthorizedWebSocketUrl(token);
      this.initWebSocket(wsUrl);
    } catch (err: any) {
      const msg = err?.message || String(err);
      console.error('[UpstoxFeed] Connection failure:', msg);
      useMarketStore.getState().setConnectionStatus('error', msg);
      this.scheduleReconnect();
    }
  }

  private sendBinarySubscription(payload: object) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      const jsonStr = JSON.stringify(payload);
      const encoder = new TextEncoder();
      const binaryData = encoder.encode(jsonStr);
      this.ws.send(binaryData);
    } catch (e) {
      console.error('[UpstoxFeed] Subscription send failed:', e);
    }
  }

  private initWebSocket(wsUrl: string) {
    this.clearSubTimers();
    if (this.ws) {
      try {
        this.ws.close();
      } catch (e) {}
    }

    this.ws = new WebSocket(wsUrl);
    this.ws.binaryType = 'arraybuffer';

    this.ws.onopen = () => {
      console.log('[UpstoxFeed] WebSocket Connected. Subscribing all instruments...');
      useMarketStore.getState().setConnectionStatus('connected', null);

      const indicesKeys = [...TRACKED_INDICES, ...TRACKED_SECTOR_INDICES]
        .map((i) => i.instrumentKey)
        .filter(Boolean);
      if (indicesKeys.length > 0) {
        this.sendBinarySubscription({
          guid: 'stockpulse_indices',
          method: 'sub',
          data: {
            mode: 'full',
            instrumentKeys: indicesKeys,
          },
        });
      }

      // Stocks: use full mode for better OHLC/volume (OI still mainly from REST)
      const stockKeys = TRACKED_STOCKS
        .filter((s) => s.instrumentKey && s.instrumentKey.includes('|'))
        .map((s) => s.instrumentKey);

      if (stockKeys.length > 0) {
        const CHUNK_SIZE = 50;
        for (let i = 0; i < stockKeys.length; i += CHUNK_SIZE) {
          const chunk = stockKeys.slice(i, i + CHUNK_SIZE);
          const chunkIndex = i / CHUNK_SIZE;

          const timerId = window.setTimeout(() => {
            this.sendBinarySubscription({
              guid: `stockpulse_stocks_${chunkIndex}`,
              method: 'sub',
              data: {
                mode: 'full',
                instrumentKeys: chunk,
              },
            });
          }, (chunkIndex + 1) * 400);

          this.subTimers.push(timerId);
        }
      }

      // Live FUT OI via WebSocket + REST backup
      void this.subscribeStockFutures();
      this.startOiRefreshLoop();
    };

    this.ws.onmessage = async (event: MessageEvent) => {
      try {
        let arrayBuffer: ArrayBuffer;
        if (event.data instanceof Blob) {
          arrayBuffer = await event.data.arrayBuffer();
        } else if (event.data instanceof ArrayBuffer) {
          arrayBuffer = event.data;
        } else {
          return;
        }
        this.processBinaryTick(arrayBuffer);
      } catch (err: any) {
        console.error('[UpstoxFeed] Binary message extract failed:', err?.message || err);
      }
    };

    this.ws.onerror = (err) => {
      console.error('[UpstoxFeed] WebSocket Error:', err);
      useMarketStore.getState().setConnectionStatus('error', 'WebSocket error occurred');
    };

    this.ws.onclose = (event: CloseEvent) => {
      console.warn(`[UpstoxFeed] WebSocket Closed (Code: ${event.code}, Reason: ${event.reason || 'None'})`);
      this.clearSubTimers();
      this.stopOiRefreshLoop();
      if (!this.isDestroyed) {
        useMarketStore.getState().setConnectionStatus('disconnected', event.reason || 'Connection closed');
        this.scheduleReconnect();
      }
    };
  }

  /** Resolve equity symbol for a feed key (EQ key or FUT key mapped via futKeyBySymbol) */
  private resolveFeedSymbols(instrumentKey: string): string[] {
    // Direct FO key → equity symbol (from futures map)
    for (const [sym, futKey] of this.futKeyBySymbol.entries()) {
      if (
        futKey === instrumentKey ||
        futKey.toUpperCase() === instrumentKey.toUpperCase()
      ) {
        return [sym];
      }
    }
    return resolveAliases(instrumentKey);
  }

  private processBinaryTick(arrayBuffer: ArrayBuffer) {
    try {
      const uint8 = new Uint8Array(arrayBuffer);
      const decoded: any = FeedResponse.decode(uint8);

      if (!decoded) return;

      const incomingFeeds = {
        ...(decoded.feeds || {}),
        ...(decoded.liveFeeds || {}),
      };

      const feedKeys = Object.keys(incomingFeeds);
      if (feedKeys.length === 0) return;

      const currentQuotes = useMarketStore.getState().quotes || {};

      for (const [instrumentKey, feedData] of Object.entries<any>(incomingFeeds)) {
        if (!feedData) continue;

        const targetAliases = this.resolveFeedSymbols(instrumentKey);
        if (!targetAliases || targetAliases.length === 0) continue;

        const isFutTick = instrumentKey.includes('NSE_FO') || instrumentKey.includes('BSE_FO');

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

          // V3 flat fields
          oi = Number(mff.oi) || 0;
          atp = Number(mff.atp) || 0;
          const vtt = Number(mff.vtt) || 0;
          if (vtt > 0) volume = vtt;

          // Legacy eFeedDetails fallback
          const ext = mff.eFeedDetails;
          if (ext) {
            if (!oi) oi = Number(ext.oi) || 0;
            if (!atp) atp = Number(ext.atp) || 0;
            if (!volume && ext.vtt) volume = Number(ext.vtt) || 0;
            prevOiFromFeed = Number(ext.poi) || Number(ext.changeOi) || 0;
          }

          const ohlcList = mff.marketOHLC?.ohlc;
          const ohlc = Array.isArray(ohlcList) ? ohlcList[0] : null;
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

        // FUT ticks: even without ltp we may get OI-only updates — still apply OI
        if (ltp <= 0 && !(isFutTick && oi > 0)) continue;

        const primaryKey = targetAliases[0];
        const oldQuote = currentQuotes[primaryKey];
        const effectivePrevClose =
          prevClose > 0 ? prevClose : oldQuote?.prevClose || ltp || oldQuote?.ltp || 0;
        const effectiveLtp = ltp > 0 ? ltp : oldQuote?.ltp || 0;
        const changePct =
          effectivePrevClose > 0 && effectiveLtp > 0
            ? Number((((effectiveLtp - effectivePrevClose) / effectivePrevClose) * 100).toFixed(2))
            : oldQuote?.changePct || 0;

        // Live OI from FUT (or equity if present)
        let nextOi = oldQuote?.oi;
        let nextPrevOi = oldQuote?.prevOi;
        let nextOiChangePct = oldQuote?.oiChangePct;

        if (oi > 0) {
          nextPrevOi =
            oldQuote?.oi && oldQuote.oi > 0
              ? oldQuote.oi
              : prevOiFromFeed > 0
              ? prevOiFromFeed
              : oi;
          nextOi = oi;
          if (nextPrevOi && nextPrevOi > 0) {
            nextOiChangePct = Number((((oi - nextPrevOi) / nextPrevOi) * 100).toFixed(2));
          }
        }

        for (const alias of targetAliases) {
          // FUT tick: only overlay OI/VWAP on equity quote — don't overwrite equity LTP with FUT price
          if (isFutTick) {
            const base = this.buffer[alias] || oldQuote;
            if (!base && effectiveLtp <= 0) continue;
            this.buffer[alias] = {
              symbol: primaryKey,
              ltp: base?.ltp || effectiveLtp,
              open: base?.open || open || effectiveLtp,
              high: base?.high || high || effectiveLtp,
              low: base?.low || low || effectiveLtp,
              prevClose: base?.prevClose || effectivePrevClose,
              changePct: base?.changePct ?? changePct,
              volume: base?.volume || volume || 0,
              oi: nextOi,
              prevOi: nextPrevOi,
              oiChangePct: nextOiChangePct,
              vwap: atp > 0 ? atp : base?.vwap || oldQuote?.vwap,
              avgVolume: base?.avgVolume || oldQuote?.avgVolume,
            };
          } else {
            this.buffer[alias] = {
              symbol: primaryKey,
              ltp: effectiveLtp,
              open: open || oldQuote?.open || effectiveLtp,
              high: high || oldQuote?.high || effectiveLtp,
              low: low || oldQuote?.low || effectiveLtp,
              prevClose: effectivePrevClose,
              changePct,
              volume: volume || oldQuote?.volume || 0,
              oi: nextOi,
              prevOi: nextPrevOi,
              oiChangePct: nextOiChangePct,
              vwap: atp > 0 ? atp : oldQuote?.vwap,
              avgVolume: oldQuote?.avgVolume,
            };
          }
        }
      }

      this.scheduleBufferFlush();
    } catch (err: any) {
      console.error('[UpstoxFeed] Protobuf decode failed:', err?.message || err);
    }
  }

  private scheduleBufferFlush() {
    if (this.flushTimer !== null) return;

    this.flushTimer = window.setTimeout(() => {
      const bufferedCount = Object.keys(this.buffer).length;
      if (bufferedCount > 0) {
        useMarketStore.getState().updateBatchQuotes(this.buffer);
        this.buffer = {};
      }
      this.flushTimer = null;
    }, 50);
  }

  private scheduleReconnect() {
    if (this.reconnectTimeout !== null || this.isDestroyed) return;
    this.reconnectTimeout = window.setTimeout(() => {
      this.reconnectTimeout = null;
      this.connect();
    }, 5000);
  }

  private clearSubTimers() {
    this.subTimers.forEach((t) => clearTimeout(t));
    this.subTimers = [];
  }

  /** IST domestic cash session ~ 9:15–15:30 Mon–Fri */
  private isDomesticMarketOpen(): boolean {
    const now = new Date();
    const utc = now.getTime() + now.getTimezoneOffset() * 60000;
    const ist = new Date(utc + 3600000 * 5.5);
    const day = ist.getDay();
    if (day < 1 || day > 5) return false;
    const totalMinutes = ist.getHours() * 60 + ist.getMinutes();
    return totalMinutes >= 555 && totalMinutes <= 930; // 9:15–15:30
  }

  /**
   * Subscribe stock futures keys in full mode so live OI streams on WebSocket.
   */
  private async subscribeStockFutures() {
    await this.ensureFutKeyMap();
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (this.futKeyBySymbol.size === 0) return;

    const futKeys = Array.from(this.futKeyBySymbol.values()).filter(Boolean);
    const CHUNK = 50;
    for (let i = 0; i < futKeys.length; i += CHUNK) {
      const chunk = futKeys.slice(i, i + CHUNK);
      const idx = i / CHUNK;
      const timerId = window.setTimeout(() => {
        this.sendBinarySubscription({
          guid: `stockpulse_fut_${idx}`,
          method: 'sub',
          data: {
            mode: 'full',
            instrumentKeys: chunk,
          },
        });
        console.log('[UpstoxFeed] Subscribed FUT keys chunk', idx, 'size', chunk.length);
      }, (idx + 1) * 500);
      this.subTimers.push(timerId);
    }
  }

  /**
   * REST backup only (VWAP seed + OI if WS miss). Live OI comes from FUT WebSocket.
   */
  private startOiRefreshLoop() {
    this.stopOiRefreshLoop();
    if (!this.isDomesticMarketOpen()) return;

    const firstId = window.setTimeout(() => {
      void this.fetchSnapshotQuotes();
    }, 10000);
    this.subTimers.push(firstId);

    // Backup every 90s — primary OI is now WebSocket full feed on FUT keys
    this.oiRefreshTimer = window.setInterval(() => {
      if (this.isDestroyed || !this.isDomesticMarketOpen()) {
        this.stopOiRefreshLoop();
        return;
      }
      void this.fetchSnapshotQuotes();
    }, 90000);
  }

  private stopOiRefreshLoop() {
    if (this.oiRefreshTimer !== null) {
      clearInterval(this.oiRefreshTimer);
      this.oiRefreshTimer = null;
    }
  }

  /**
   * Load equity symbol -> nearest NSE stock futures instrument_key.
   * Source: public BOD NSE.json.gz (no auth). Cached 12h in memory + localStorage.
   */
  private async ensureFutKeyMap(): Promise<void> {
    if (this.futMapLoading) return this.futMapLoading;
    if (
      this.futKeyBySymbol.size > 0 &&
      Date.now() - this.futMapLoadedAt < UpstoxLiveFeedEngine.FUT_MAP_TTL_MS
    ) {
      return;
    }

    this.futMapLoading = (async () => {
      try {
        // Try localStorage first
        if (typeof window !== 'undefined') {
          try {
            const raw = localStorage.getItem(UpstoxLiveFeedEngine.FUT_CACHE_KEY);
            if (raw) {
              const parsed = JSON.parse(raw) as { at: number; map: Record<string, string> };
              if (
                parsed?.at &&
                Date.now() - parsed.at < UpstoxLiveFeedEngine.FUT_MAP_TTL_MS &&
                parsed.map &&
                Object.keys(parsed.map).length > 0
              ) {
                this.futKeyBySymbol = new Map(Object.entries(parsed.map));
                this.futMapLoadedAt = parsed.at;
                console.log(
                  '[UpstoxFeed] Futures key map from cache:',
                  this.futKeyBySymbol.size,
                  'symbols'
                );
                return;
              }
            }
          } catch {
            // ignore cache errors
          }
        }

        const res = await fetch(UpstoxLiveFeedEngine.NSE_INSTRUMENTS_URL);
        if (!res.ok) throw new Error(`Instruments HTTP ${res.status}`);
        const buf = await res.arrayBuffer();

        // Decompress gzip in browser
        let jsonText: string;
        if (typeof DecompressionStream !== 'undefined') {
          const ds = new DecompressionStream('gzip');
          const stream = new Response(buf).body!.pipeThrough(ds);
          jsonText = await new Response(stream).text();
        } else {
          // Fallback: assume some environments serve plain JSON (unlikely)
          jsonText = new TextDecoder().decode(buf);
        }

        const data = JSON.parse(jsonText) as Array<Record<string, any>>;
        const trackedSet = new Set(TRACKED_STOCKS.map((s) => s.symbol.toUpperCase()));
        // Index option underlyings (ATM CE/PE premium for Nifty family)
        const INDEX_OPTION_UNDERLYINGS = [
          'NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX',
        ];
        INDEX_OPTION_UNDERLYINGS.forEach((s) => trackedSet.add(s));
        const now = Date.now();

        // Group FUT by underlying symbol, pick nearest future expiry >= today
        const byUnderlying = new Map<string, Array<{ key: string; expiry: number }>>();
        // Options: collect CE/PE by symbol → expiry → strike
        const optRaw = new Map<
          string,
          Map<number, Map<number, { ceKey?: string; peKey?: string }>>
        >();

        for (const row of data) {
          if (row.segment !== 'NSE_FO') continue;
          if (row.asset_type && row.asset_type !== 'EQUITY') continue;

          const sym = String(row.underlying_symbol || row.asset_symbol || '')
            .toUpperCase()
            .trim();
          if (!sym || !trackedSet.has(sym)) continue;

          const expiry = Number(row.expiry) || 0;
          const ik = String(row.instrument_key || '');
          if (!ik || expiry <= 0) continue;

          const itype = String(row.instrument_type || '').toUpperCase();

          if (itype === 'FUT' || itype === 'FUTSTK') {
            if (!byUnderlying.has(sym)) byUnderlying.set(sym, []);
            byUnderlying.get(sym)!.push({ key: ik, expiry });
            continue;
          }

          if (itype === 'CE' || itype === 'PE') {
            const strike = Number(row.strike_price) || 0;
            if (strike <= 0) continue;
            if (!optRaw.has(sym)) optRaw.set(sym, new Map());
            const byExp = optRaw.get(sym)!;
            if (!byExp.has(expiry)) byExp.set(expiry, new Map());
            const byStrike = byExp.get(expiry)!;
            if (!byStrike.has(strike)) byStrike.set(strike, {});
            const cell = byStrike.get(strike)!;
            if (itype === 'CE') cell.ceKey = ik;
            else cell.peKey = ik;
          }
        }

        const map = new Map<string, string>();
        byUnderlying.forEach((contracts, sym) => {
          const sorted = contracts.sort((a, b) => a.expiry - b.expiry);
          const active = sorted.find((c) => c.expiry >= now - 24 * 60 * 60 * 1000) || sorted[0];
          if (active) map.set(sym, active.key);
        });

        // Nearest option expiry chain per symbol
        const optChain = new Map<
          string,
          { expiry: number; strikes: Map<number, { ceKey?: string; peKey?: string }> }
        >();
        optRaw.forEach((byExp, sym) => {
          const expiries = Array.from(byExp.keys()).sort((a, b) => a - b);
          const nearest =
            expiries.find((e) => e >= now - 24 * 60 * 60 * 1000) || expiries[0];
          if (nearest == null) return;
          optChain.set(sym, { expiry: nearest, strikes: byExp.get(nearest)! });
        });

        this.futKeyBySymbol = map;
        this.optionChainBySymbol = optChain;
        this.futMapLoadedAt = Date.now();

        if (typeof window !== 'undefined') {
          try {
            const obj: Record<string, string> = {};
            map.forEach((v, k) => (obj[k] = v));
            localStorage.setItem(
              UpstoxLiveFeedEngine.FUT_CACHE_KEY,
              JSON.stringify({ at: this.futMapLoadedAt, map: obj })
            );
          } catch {
            // ignore
          }
        }

        console.log(
          '[UpstoxFeed] Futures key map built:',
          map.size,
          '/',
          trackedSet.size,
          'tracked | option chains:',
          optChain.size
        );
      } catch (e) {
        console.warn('[UpstoxFeed] Futures instrument map failed:', e);
      } finally {
        this.futMapLoading = null;
      }
    })();

    return this.futMapLoading;
  }

  /**
   * Fetch OI from stock futures contracts and return map equitySymbol -> { oi, prevOi, oiChangePct }
   */
  private async fetchFuturesOi(token: string): Promise<
    Record<string, { oi: number; prevOi: number; oiChangePct?: number }>
  > {
    await this.ensureFutKeyMap();
    const result: Record<string, { oi: number; prevOi: number; oiChangePct?: number }> = {};
    if (this.futKeyBySymbol.size === 0) return result;

    const pairs: Array<{ symbol: string; futKey: string }> = [];
    this.futKeyBySymbol.forEach((futKey, symbol) => {
      pairs.push({ symbol, futKey });
    });

    const CHUNK = 80;
    for (let i = 0; i < pairs.length; i += CHUNK) {
      const chunk = pairs.slice(i, i + CHUNK);
      const qs = chunk.map((p) => encodeURIComponent(p.futKey)).join(',');
      const keyByFut = new Map(chunk.map((p) => [p.futKey, p.symbol]));
      // Also index without encoding variants
      chunk.forEach((p) => keyByFut.set(p.futKey, p.symbol));

      try {
        const res = await fetch(
          `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${qs}`,
          {
            headers: {
              Accept: 'application/json',
              Authorization: `Bearer ${token}`,
            },
          }
        );
        if (!res.ok) {
          console.warn('[UpstoxFeed] FUT OI quote status:', res.status);
          continue;
        }
        const json = await res.json();
        const data = json?.data || {};

        for (const [dataKey, row] of Object.entries<any>(data)) {
          if (!row) continue;
          const rawOi = Number(row.oi) || 0;
          if (rawOi <= 0) continue;

          const ik =
            row.instrument_token ||
            row.instrumentKey ||
            row.instrument_key ||
            '';
          // Match by instrument key or by trading symbol in dataKey
          let symbol =
            (ik && keyByFut.get(ik)) ||
            chunk.find((p) => dataKey.includes(p.symbol) || dataKey.includes(p.futKey.replace('|', ':')))
              ?.symbol;

          if (!symbol && ik) {
            // Reverse lookup from map
            this.futKeyBySymbol.forEach((fk, sym) => {
              if (fk === ik || fk.replace('|', ':') === String(ik).replace('|', ':')) {
                symbol = sym;
              }
            });
          }

          if (!symbol) {
            // Last resort: match dataKey like NSE_FO:RELIANCE...
            const upper = String(dataKey).toUpperCase();
            for (const p of chunk) {
              if (upper.includes(p.symbol)) {
                symbol = p.symbol;
                break;
              }
            }
          }

          if (!symbol) continue;

          const oldQuote = useMarketStore.getState().quotes?.[symbol];
          const prevOi =
            oldQuote?.oi && oldQuote.oi > 0
              ? oldQuote.oi
              : Number(row.prev_oi) || Number(row.previous_oi) || rawOi;
          const oiChangePct =
            prevOi > 0 && rawOi > 0
              ? Number((((rawOi - prevOi) / prevOi) * 100).toFixed(2))
              : undefined;

          result[symbol] = {
            oi: rawOi,
            prevOi: prevOi > 0 ? prevOi : rawOi,
            oiChangePct,
          };
        }
      } catch (e) {
        console.warn('[UpstoxFeed] FUT OI fetch failed:', e);
      }
    }

    console.log('[UpstoxFeed] Futures OI merged for', Object.keys(result).length, 'stocks');
    return result;
  }

  /**
   * REST snapshot — equity OHLC/volume/VWAP + stock futures OI.
   * Does NOT block WebSocket. Safe to call in parallel.
   */
  public async fetchSnapshotQuotes(): Promise<number> {
    const token =
      useMarketStore.getState().settings?.accessToken ||
      import.meta.env.VITE_UPSTOX_ACCESS_TOKEN;
    if (!token) return 0;

    // Resolve futures keys in parallel with equity snapshot prep
    const futOiPromise = this.fetchFuturesOi(token);

    const allKeys = [
      ...TRACKED_INDICES.map((i) => i.instrumentKey),
      ...TRACKED_SECTOR_INDICES.map((i) => i.instrumentKey),
      ...TRACKED_STOCKS.map((s) => s.instrumentKey),
    ].filter(Boolean);

    const CHUNK = 400;
    const merged: Record<string, Quote> = {};

    for (let i = 0; i < allKeys.length; i += CHUNK) {
      const chunk = allKeys.slice(i, i + CHUNK);
      const qs = chunk.map(encodeURIComponent).join(',');
      try {
        const res = await fetch(
          `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${qs}`,
          {
            headers: {
              Accept: 'application/json',
              Authorization: `Bearer ${token}`,
            },
          }
        );
        if (!res.ok) {
          console.warn('[UpstoxFeed] Snapshot API status:', res.status);
          continue;
        }
        const json = await res.json();
        const data = json?.data || {};

        for (const row of Object.values<any>(data)) {
          if (!row) continue;
          const instrumentKey =
            row.instrument_token || row.instrumentKey || '';
          const ltp = Number(row.last_price) || 0;
          if (ltp <= 0 || !instrumentKey) continue;

          const ohlc = row.ohlc || {};
          const open = Number(ohlc.open) || 0;
          const high = Number(ohlc.high) || 0;
          const low = Number(ohlc.low) || 0;
          const close = Number(ohlc.close) || 0;
          const netChange = Number(row.net_change);
          const prevClose =
            Number.isFinite(netChange) && netChange !== 0
              ? ltp - netChange
              : close > 0
              ? close
              : ltp;
          const changePct =
            prevClose > 0
              ? Number((((ltp - prevClose) / prevClose) * 100).toFixed(2))
              : 0;
          const volume = Number(row.volume) || 0;

          // Equity cash OI is usually 0 / meaningless — prefer FUT OI below
          const rawOi = Number(row.oi) || 0;
          const rawVwap = Number(row.average_price) || 0;
          const rawAvgVol = Number(row.average_volume) || Number(row.avg_volume) || 0;

          const aliases = resolveAliases(instrumentKey);
          const primary = aliases[0] || instrumentKey;
          const oldQuote = useMarketStore.getState().quotes?.[primary];

          for (const alias of aliases) {
            merged[alias] = {
              symbol: primary,
              ltp,
              open: open || oldQuote?.open || ltp,
              high: high || oldQuote?.high || ltp,
              low: low || oldQuote?.low || ltp,
              prevClose,
              changePct,
              volume: volume || oldQuote?.volume || 0,
              oi: rawOi > 0 ? rawOi : oldQuote?.oi,
              prevOi: oldQuote?.prevOi,
              oiChangePct: oldQuote?.oiChangePct,
              vwap: rawVwap > 0 ? rawVwap : oldQuote?.vwap,
              avgVolume: rawAvgVol > 0 ? rawAvgVol : oldQuote?.avgVolume,
            };
          }
        }
      } catch (e) {
        console.warn('[UpstoxFeed] Snapshot fetch failed:', e);
      }
    }

    // Overlay real stock futures OI onto equity symbols
    try {
      const futOi = await futOiPromise;
      for (const [symbol, oiData] of Object.entries(futOi)) {
        const aliases = [symbol, ...Object.keys(merged).filter((k) => merged[k]?.symbol === symbol)];
        const uniq = Array.from(new Set(aliases));
        for (const alias of uniq) {
          if (merged[alias]) {
            merged[alias] = {
              ...merged[alias],
              oi: oiData.oi,
              prevOi: oiData.prevOi,
              oiChangePct: oiData.oiChangePct,
            };
          } else {
            const oldQuote = useMarketStore.getState().quotes?.[symbol];
            if (oldQuote) {
              merged[alias] = {
                ...oldQuote,
                oi: oiData.oi,
                prevOi: oiData.prevOi,
                oiChangePct: oiData.oiChangePct,
              };
            }
          }
        }
      }
    } catch (e) {
      console.warn('[UpstoxFeed] FUT OI overlay failed:', e);
    }

    const count = Object.keys(merged).length;
    if (count > 0) {
      useMarketStore.getState().updateBatchQuotes(merged);
      console.log('[UpstoxFeed] REST snapshot loaded:', count, 'symbols (equity + FUT OI)');
    }

    // ATM CE/PE premiums for premium-based SL/targets on institutional cards
    void this.refreshAtmOptionPremiums(token);

    return count;
  }

  /**
   * Resolve ATM CE + PE for F&O stocks (nearest strike to spot) and fetch live premiums.
   * Used by signalEngine for option Entry / SL / Targets (not stock price).
   */
  public async refreshAtmOptionPremiums(token?: string): Promise<number> {
    const access =
      token ||
      useMarketStore.getState().settings?.accessToken ||
      import.meta.env.VITE_UPSTOX_ACCESS_TOKEN;
    if (!access) return 0;

    await this.ensureFutKeyMap();
    if (this.optionChainBySymbol.size === 0) return 0;

    const quotes = useMarketStore.getState().quotes || {};
    const keyToMeta: Array<{
      symbol: string;
      side: 'CE' | 'PE';
      key: string;
      strike: number;
      expiry: number;
    }> = [];

    this.optionChainBySymbol.forEach((chain, symbol) => {
      const spot = quotes[symbol]?.ltp || 0;
      if (spot <= 0) return;

      const strikes = Array.from(chain.strikes.keys()).sort((a, b) => a - b);
      if (strikes.length === 0) return;

      // Nearest strike to spot (ATM)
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
      if (!cell) return;
      if (cell.ceKey) {
        keyToMeta.push({
          symbol,
          side: 'CE',
          key: cell.ceKey,
          strike: atm,
          expiry: chain.expiry,
        });
      }
      if (cell.peKey) {
        keyToMeta.push({
          symbol,
          side: 'PE',
          key: cell.peKey,
          strike: atm,
          expiry: chain.expiry,
        });
      }
    });

    if (keyToMeta.length === 0) return 0;

    const byKey = new Map(keyToMeta.map((m) => [m.key, m]));
    const allKeys = keyToMeta.map((m) => m.key);
    const premiumAcc = new Map<
      string,
      {
        strike: number;
        expiry: number;
        ceKey: string;
        peKey: string;
        ceLtp: number;
        peLtp: number;
      }
    >();

    const CHUNK = 80;
    for (let i = 0; i < allKeys.length; i += CHUNK) {
      const chunk = allKeys.slice(i, i + CHUNK);
      const qs = chunk.map(encodeURIComponent).join(',');
      try {
        const res = await fetch(
          `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${qs}`,
          {
            headers: {
              Accept: 'application/json',
              Authorization: `Bearer ${access}`,
            },
          }
        );
        if (!res.ok) continue;
        const json = await res.json();
        const data = json?.data || {};

        for (const [dataKey, row] of Object.entries<any>(data)) {
          if (!row) continue;
          const ltp = Number(row.last_price) || 0;
          if (ltp <= 0) continue;

          const ik =
            row.instrument_token ||
            row.instrumentKey ||
            row.instrument_key ||
            '';

          let meta = ik ? byKey.get(ik) : undefined;
          if (!meta) {
            for (const m of keyToMeta) {
              if (
                dataKey.includes(m.key.replace('|', ':')) ||
                dataKey.toUpperCase().includes(m.symbol)
              ) {
                // disambiguate CE vs PE via trading symbol if present
                const ts = String(row.instrument_token || dataKey || '').toUpperCase();
                if (m.side === 'CE' && (ts.includes('CE') || String(row.option_type || '').toUpperCase() === 'CE')) {
                  meta = m;
                  break;
                }
                if (m.side === 'PE' && (ts.includes('PE') || String(row.option_type || '').toUpperCase() === 'PE')) {
                  meta = m;
                  break;
                }
              }
            }
          }
          // Fallback: match by key list order in chunk response is unreliable — try exact key map by iterating
          if (!meta) {
            for (const m of keyToMeta) {
              if (m.key === ik || m.key.replace('|', ':') === String(ik).replace('|', ':')) {
                meta = m;
                break;
              }
            }
          }
          if (!meta) continue;

          let acc = premiumAcc.get(meta.symbol);
          if (!acc) {
            acc = {
              strike: meta.strike,
              expiry: meta.expiry,
              ceKey: '',
              peKey: '',
              ceLtp: 0,
              peLtp: 0,
            };
            premiumAcc.set(meta.symbol, acc);
          }
          acc.strike = meta.strike;
          acc.expiry = meta.expiry;
          if (meta.side === 'CE') {
            acc.ceKey = meta.key;
            acc.ceLtp = ltp;
          } else {
            acc.peKey = meta.key;
            acc.peLtp = ltp;
          }
        }
      } catch (e) {
        console.warn('[UpstoxFeed] ATM option premium fetch failed:', e);
      }
    }

    // Second pass: direct key match if response keys differ — fetch already done; map from byKey using instrument in row
    // Rebuild by querying each meta if still missing - skip for speed

    const now = Date.now();
    let filled = 0;
    premiumAcc.forEach((acc, symbol) => {
      if (acc.ceLtp > 0 || acc.peLtp > 0) {
        this.atmPremiumBySymbol.set(symbol, {
          ...acc,
          ceKey: acc.ceKey,
          peKey: acc.peKey,
          updatedAt: now,
        });
        filled++;
      }
    });

    // Fill keys from chain even if only one side quoted
    this.optionChainBySymbol.forEach((chain, symbol) => {
      const existing = this.atmPremiumBySymbol.get(symbol);
      if (!existing) return;
      const cell = chain.strikes.get(existing.strike);
      if (cell?.ceKey && !existing.ceKey) existing.ceKey = cell.ceKey;
      if (cell?.peKey && !existing.peKey) existing.peKey = cell.peKey;
    });

    console.log('[UpstoxFeed] ATM option premiums ready:', filled, 'symbols');
    return filled;
  }

  /**
   * Smart start:
   * 1) WebSocket turant connect
   * 2) REST snapshot parallel (OI + VWAP)
   */
  public start() {
    void this.connect();

    // Preload futures map, then subscribe FUT on WS for live OI
    void this.ensureFutKeyMap().then(() => {
      void this.subscribeStockFutures();
    });

    // REST seed (equity + FUT OI backup)
    void this.fetchSnapshotQuotes();
  }

  public disconnect() {
    this.isDestroyed = true;
    this.clearSubTimers();
    this.stopOiRefreshLoop();

    if (this.reconnectTimeout !== null) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    if (this.ws) {
      try {
        this.ws.close();
      } catch (e) {}
      this.ws = null;
    }
  }
}

export const upstoxFeed = new UpstoxLiveFeedEngine();
