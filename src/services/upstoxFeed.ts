import protobuf from 'protobufjs';
import { useMarketStore, Quote } from '../store/useMarketStore';
import { TRACKED_INDICES, TRACKED_SECTOR_INDICES, TRACKED_STOCKS } from '../data/instruments';

if (typeof window !== 'undefined') {
  (window as any).useMarketStore = useMarketStore;
}

// Backend Server URL (Vite env / fallback to localhost:8787 in local dev)
const BACKEND_URL = (
  import.meta.env.VITE_API_BASE ||
  import.meta.env.VITE_BACKEND_URL ||
  (typeof window !== 'undefined' && window.location.hostname === 'localhost' ? 'http://localhost:8787' : '')
).replace(/\/+$/, '');

/**
 * Proto schema for direct Upstox V3 fallback mode.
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

const root = protobuf.parse(UPSTOX_PROTO_SCHEMA).root;
const FeedResponse = root.lookupType('com.upstox.marketdatafeeder.rpc.proto.FeedResponse');

const KEY_TO_SYMBOL_MAP = new Map<string, string>();
[...TRACKED_INDICES, ...TRACKED_SECTOR_INDICES, ...TRACKED_STOCKS].forEach((item) => {
  if (item.instrumentKey && item.symbol) {
    KEY_TO_SYMBOL_MAP.set(item.instrumentKey, item.symbol);
    KEY_TO_SYMBOL_MAP.set(item.instrumentKey.toUpperCase(), item.symbol);
    KEY_TO_SYMBOL_MAP.set(item.instrumentKey.toLowerCase(), item.symbol);
  }
});

const resolveAliases = (instrumentKey: string): string[] => {
  const upper = instrumentKey.toUpperCase();
  const exactSymbol = KEY_TO_SYMBOL_MAP.get(instrumentKey) || KEY_TO_SYMBOL_MAP.get(upper);
  if (exactSymbol) return [exactSymbol, instrumentKey];

  if (upper.includes('NIFTY 50') || upper.includes('NIFTY_50')) return ['NIFTY', 'NIFTY 50', 'Nifty 50', 'NSE_INDEX|Nifty 50'];
  if (upper.includes('BANK')) return ['BANKNIFTY', 'Bank Nifty', 'BANK NIFTY', 'NSE_INDEX|Nifty Bank'];
  if (upper.includes('SENSEX') || upper.includes('BSE_INDEX')) return ['SENSEX', 'Sensex', 'BSE_INDEX|SENSEX'];
  if (upper.includes('FIN')) return ['FINNIFTY', 'FinNifty', 'NSE_INDEX|Nifty Fin Service'];
  if (upper.includes('MIDCAP') || upper.includes('MIDCPNIFTY') || upper.includes('MID SELECT')) return ['MIDCPNIFTY', 'Nifty Midcap Select', 'NSE_INDEX|NIFTY MID SELECT'];
  if (upper.includes('VIX') || upper.includes('INDIA VIX')) return ['INDIAVIX', 'India VIX', 'NSE_INDEX|India VIX'];

  if (instrumentKey.startsWith('NSE_EQ|')) {
    return [instrumentKey.replace('NSE_EQ|', ''), instrumentKey];
  }
  return [instrumentKey];
};

export interface AtmOptionPremium {
  strike: number;
  expiry: number;
  ceKey: string;
  peKey: string;
  ceLtp: number;
  peLtp: number;
  updatedAt: number;
}

class UpstoxLiveFeedEngine {
  private ws: WebSocket | null = null;
  private sse: EventSource | null = null;
  private buffer: Record<string, Quote> = {};
  private flushTimer: number | null = null;
  private reconnectTimeout: number | null = null;
  private subTimers: number[] = [];
  private isDestroyed: boolean = false;
  private isBackendMode: boolean = false;
  private backendFailReason: string = '';

  private atmPremiumBySymbol: Map<string, AtmOptionPremium> = new Map();
  private atmPollTimer: number | null = null;

  public getAtmPremium(symbol: string): AtmOptionPremium | null {
    return this.atmPremiumBySymbol.get(symbol.toUpperCase()) || null;
  }

  // ------------------------------------------------------------------------
  // 1. PRIMARY: BACKEND SERVER CONNECTION (SSE + REST)
  // ------------------------------------------------------------------------
  private async connectToBackend(): Promise<boolean> {
    if (!BACKEND_URL) return false;

    try {
      useMarketStore.getState().setConnectionStatus('connecting', null);

      // A. Verify backend is reachable
      // Render free plan sleep se jaagne me 30-60s leta hai, isliye lamba timeout
      const statusRes = await fetch(`${BACKEND_URL}/api/status`, { signal: AbortSignal.timeout(60_000) });
      if (!statusRes.ok) {
        this.backendFailReason = `Backend status HTTP ${statusRes.status}`;
        return false;
      }

      // B. Fetch initial quotes snapshot
      const quotesRes = await fetch(`${BACKEND_URL}/api/quotes`, { signal: AbortSignal.timeout(6000) });
      if (quotesRes.ok) {
        const json = await quotesRes.json();
        if (json?.quotes && Object.keys(json.quotes).length > 0) {
          useMarketStore.getState().updateBatchQuotes(json.quotes);
        }
      }

      // C. Fetch initial ATM premiums
      await this.fetchBackendAtmPremiums();

      // D. Connect to Real-time Server-Sent Events (SSE) stream
      if (this.sse) {
        this.sse.close();
        this.sse = null;
      }

      this.sse = new EventSource(`${BACKEND_URL}/api/stream`);

      this.sse.onopen = () => {
        console.log('[UpstoxFeed] Connected to Market Pulse Backend at', BACKEND_URL);
        this.isBackendMode = true;
        useMarketStore.getState().setConnectionStatus('connected', null);
      };

      this.sse.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data?.type === 'connected') return;
          if (data && typeof data === 'object') {
            useMarketStore.getState().updateBatchQuotes(data);
          }
        } catch {}
      };

      this.sse.onerror = () => {
        console.warn('[UpstoxFeed] Backend SSE stream disconnected. Reconnecting...');
        if (!this.isDestroyed) {
          useMarketStore.getState().setConnectionStatus('disconnected', 'Backend stream reconnecting');
        }
      };

      // Periodic ATM premiums poll from backend
      if (this.atmPollTimer) clearInterval(this.atmPollTimer);
      this.atmPollTimer = window.setInterval(() => {
        if (!this.isDestroyed && this.isBackendMode) {
          void this.fetchBackendAtmPremiums();
        }
      }, 30_000);

      return true;
    } catch (err: any) {
      this.backendFailReason = err?.message || String(err);
      console.warn('[UpstoxFeed] Backend server unavailable:', this.backendFailReason);
      return false;
    }
  }

  private async fetchBackendAtmPremiums() {
    try {
      const res = await fetch(`${BACKEND_URL}/api/options/atm`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return;
      const json = await res.json();
      if (json?.premiums) {
        for (const [sym, prem] of Object.entries(json.premiums)) {
          this.atmPremiumBySymbol.set(sym.toUpperCase(), prem as AtmOptionPremium);
        }
      }
    } catch {}
  }

  // ------------------------------------------------------------------------
  // 2. FALLBACK: DIRECT UPSTOX WEBSOCKET (Active if backend is not set)
  // ------------------------------------------------------------------------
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
    return resJson.data?.authorized_redirect_uri || resJson.data?.authorizedRedirectUri;
  }

  private async connectDirectUpstox() {
    const token =
      useMarketStore.getState().settings?.accessToken ||
      import.meta.env.VITE_UPSTOX_ACCESS_TOKEN;

    if (!token) {
      useMarketStore.getState().setConnectionStatus('no-token', 'Access token missing in .env or settings');
      return;
    }

    useMarketStore.getState().setConnectionStatus('connecting', null);

    try {
      const wsUrl = await this.getAuthorizedWebSocketUrl(token);
      this.initDirectWebSocket(wsUrl);
    } catch (err: any) {
      const msg = err?.message || String(err);
      useMarketStore.getState().setConnectionStatus('error', msg);
      this.scheduleReconnect();
    }
  }

  private initDirectWebSocket(wsUrl: string) {
    this.clearSubTimers();
    if (this.ws) {
      try { this.ws.close(); } catch {}
    }

    this.ws = new WebSocket(wsUrl);
    this.ws.binaryType = 'arraybuffer';

    this.ws.onopen = () => {
      console.log('[UpstoxFeed] Connected directly to Upstox WebSocket V3.');
      useMarketStore.getState().setConnectionStatus('connected', null);

      const indicesKeys = [...TRACKED_INDICES, ...TRACKED_SECTOR_INDICES].map((i) => i.instrumentKey).filter(Boolean);
      if (indicesKeys.length > 0) {
        this.sendBinarySubscription({
          guid: 'stockpulse_indices',
          method: 'sub',
          data: { mode: 'full', instrumentKeys: indicesKeys },
        });
      }

      const stockKeys = TRACKED_STOCKS.filter((s) => s.instrumentKey?.includes('|')).map((s) => s.instrumentKey);
      const CHUNK_SIZE = 50;
      for (let i = 0; i < stockKeys.length; i += CHUNK_SIZE) {
        const chunk = stockKeys.slice(i, i + CHUNK_SIZE);
        const chunkIndex = i / CHUNK_SIZE;
        const timerId = window.setTimeout(() => {
          this.sendBinarySubscription({
            guid: `stockpulse_stocks_${chunkIndex}`,
            method: 'sub',
            data: { mode: 'full', instrumentKeys: chunk },
          });
        }, (chunkIndex + 1) * 400);
        this.subTimers.push(timerId);
      }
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
      } catch {}
    };

    this.ws.onerror = () => {
      useMarketStore.getState().setConnectionStatus('error', 'WebSocket error occurred');
    };

    this.ws.onclose = (event: CloseEvent) => {
      this.clearSubTimers();
      if (!this.isDestroyed && !this.isBackendMode) {
        useMarketStore.getState().setConnectionStatus('disconnected', event.reason || 'Connection closed');
        this.scheduleReconnect();
      }
    };
  }

  private sendBinarySubscription(payload: object) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      const jsonStr = JSON.stringify(payload);
      const binaryData = new TextEncoder().encode(jsonStr);
      this.ws.send(binaryData);
    } catch {}
  }

  private processBinaryTick(arrayBuffer: ArrayBuffer) {
    try {
      const decoded: any = FeedResponse.decode(new Uint8Array(arrayBuffer));
      if (!decoded) return;

      const incomingFeeds = { ...(decoded.feeds || {}), ...(decoded.liveFeeds || {}) };
      const currentQuotes = useMarketStore.getState().quotes || {};

      for (const [instrumentKey, feedData] of Object.entries<any>(incomingFeeds)) {
        if (!feedData) continue;
        const targetAliases = resolveAliases(instrumentKey);
        if (!targetAliases.length) continue;

        let ltp = 0;
        let prevClose = 0;
        let open = 0;
        let high = 0;
        let low = 0;
        let volume = 0;
        let oi = 0;
        let atp = 0;

        const mff = feedData.fullFeed?.marketFF || feedData.ff?.marketFF;
        const iff = feedData.fullFeed?.indexFF || feedData.ff?.indexFF;
        const directLtpc = feedData.ltpc;

        if (mff) {
          ltp = Number(mff.ltpc?.ltp) || 0;
          prevClose = Number(mff.ltpc?.cp) || 0;
          oi = Number(mff.oi) || 0;
          atp = Number(mff.atp) || 0;
          volume = Number(mff.vtt) || 0;
          const ohlc = mff.marketOHLC?.ohlc?.[0];
          if (ohlc) {
            open = Number(ohlc.open) || 0;
            high = Number(ohlc.high) || 0;
            low = Number(ohlc.low) || 0;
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

        if (ltp <= 0) continue;

        const primaryKey = targetAliases[0];
        const oldQuote = currentQuotes[primaryKey];
        const effectivePrevClose = prevClose > 0 ? prevClose : oldQuote?.prevClose || ltp;
        const changePct = effectivePrevClose > 0 ? Number((((ltp - effectivePrevClose) / effectivePrevClose) * 100).toFixed(2)) : 0;

        for (const alias of targetAliases) {
          this.buffer[alias] = {
            symbol: primaryKey,
            ltp,
            open: open || oldQuote?.open || ltp,
            high: high || oldQuote?.high || ltp,
            low: low || oldQuote?.low || ltp,
            prevClose: effectivePrevClose,
            changePct,
            volume: volume || oldQuote?.volume || 0,
            oi: oi > 0 ? oi : oldQuote?.oi,
            vwap: atp > 0 ? atp : oldQuote?.vwap,
          };
        }
      }

      this.scheduleBufferFlush();
    } catch {}
  }

  private scheduleBufferFlush() {
    if (this.flushTimer !== null) return;
    this.flushTimer = window.setTimeout(() => {
      const count = Object.keys(this.buffer).length;
      if (count > 0) {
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
      void this.connect();
    }, 5000);
  }

  private clearSubTimers() {
    this.subTimers.forEach((t) => clearTimeout(t));
    this.subTimers = [];
  }

  // ------------------------------------------------------------------------
  // 3. LIFECYCLE
  // ------------------------------------------------------------------------
  public async connect() {
    this.isDestroyed = false;

    // A. Try Backend Server First
    const backendConnected = await this.connectToBackend();
    if (backendConnected) return;

    this.isBackendMode = false;

    // B. Backend URL set hai par juda nahi: browser token nahi hai to retry karte raho
    const browserToken =
      useMarketStore.getState().settings?.accessToken || import.meta.env.VITE_UPSTOX_ACCESS_TOKEN;
    if (BACKEND_URL && !browserToken) {
      useMarketStore
        .getState()
        .setConnectionStatus('connecting', `Backend se connect nahi ho paya (${this.backendFailReason || 'unknown'}). Dobara try ho raha hai...`);
      this.scheduleReconnect();
      return;
    }

    // C. Fallback to Direct Upstox (sirf jab backend URL na ho ya browser token ho)
    console.log('[UpstoxFeed] Backend not active. Falling back to direct Upstox connection.');
    await this.connectDirectUpstox();
  }

  public start() {
    void this.connect();
  }

  public disconnect() {
    this.isDestroyed = true;
    this.clearSubTimers();

    if (this.reconnectTimeout !== null) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    if (this.atmPollTimer !== null) {
      clearInterval(this.atmPollTimer);
      this.atmPollTimer = null;
    }

    if (this.sse) {
      this.sse.close();
      this.sse = null;
    }

    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
  }
}

export const upstoxFeed = new UpstoxLiveFeedEngine();
