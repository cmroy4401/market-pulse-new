import protobuf from 'protobufjs';
import { useMarketStore, Quote } from '../store/useMarketStore';
import { TRACKED_INDICES, TRACKED_STOCKS } from '../data/instruments';

// Console debugging ke liye store ko window par bind kiya
if (typeof window !== 'undefined') {
  (window as any).useMarketStore = useMarketStore;
}

const UPSTOX_PROTO_SCHEMA = `
syntax = "proto3";
package com.upstox.marketdatafeederv3udapi.rpc.proto;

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
  MarketOHLC marketOHLC = 2;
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
  enum Type {
    initial_feed = 0;
    live_feed = 1;
    market_info = 2;
  }
  Type type = 1;
  map<string, Feed> feeds = 2;
  int64 currentTs = 3;
}
`;

const root = protobuf.parse(UPSTOX_PROTO_SCHEMA).root;
const FeedResponse = root.lookupType('com.upstox.marketdatafeederv3udapi.rpc.proto.FeedResponse');

// Multi-Alias Resolver: UI kisi bhi format me quote maange, data hamesha milega
const resolveAliases = (instrumentKey: string): string[] => {
  const upper = instrumentKey.toUpperCase();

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
  if (upper.includes('MIDCAP') || upper.includes('MIDCPNIFTY')) {
    return ['MIDCPNIFTY', 'Nifty Midcap Select', 'NSE_INDEX|Nifty Midcap Select'];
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
  private isConnecting: boolean = false;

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

  // Upstox V3 requires binary format frames over WebSocket
  private sendBinary(payload: object) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const jsonStr = JSON.stringify(payload);
    const binaryData = new TextEncoder().encode(jsonStr);
    this.ws.send(binaryData);
  }

  public async connect() {
    if (this.isConnecting) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.isDestroyed = false;
    const token =
      useMarketStore.getState().settings?.accessToken ||
      import.meta.env.VITE_UPSTOX_ACCESS_TOKEN;

    if (!token) {
      console.warn('[UpstoxFeed] Access token missing: VITE_UPSTOX_ACCESS_TOKEN');
      return;
    }

    this.isConnecting = true;
    try {
      const wsUrl = await this.getAuthorizedWebSocketUrl(token);
      this.initWebSocket(wsUrl);
    } catch (err) {
      console.error('[UpstoxFeed] Connection failure:', err);
      this.scheduleReconnect();
    } finally {
      this.isConnecting = false;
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
      console.log('[UpstoxFeed] WebSocket Connected. Subscribing Verified Instruments...');

      // Subscribing Indices in Binary Format
      const indicesKeys = TRACKED_INDICES.map((i) => i.instrumentKey).filter(Boolean);

      if (indicesKeys.length > 0) {
        this.sendBinary({
          guid: 'stockpulse_indices',
          method: 'sub',
          data: {
            mode: 'full',
            instrumentKeys: indicesKeys,
          },
        });
      }

      // Safe Stocks Subscription in Chunks (100 items per chunk, 100ms intervals)
      const stockKeys = TRACKED_STOCKS
        .filter((s) => s.instrumentKey && s.instrumentKey.includes('|'))
        .map((s) => s.instrumentKey);

      if (stockKeys.length > 0) {
        const CHUNK_SIZE = 100;
        for (let i = 0; i < stockKeys.length; i += CHUNK_SIZE) {
          const chunk = stockKeys.slice(i, i + CHUNK_SIZE);
          const timerId = window.setTimeout(() => {
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
              this.sendBinary({
                guid: `stockpulse_stocks_${i}`,
                method: 'sub',
                data: {
                  mode: 'full',
                  instrumentKeys: chunk,
                },
              });
            }
          }, ((i / CHUNK_SIZE) + 1) * 100);

          this.subTimers.push(timerId);
        }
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
      } catch (err: any) {
        console.error('[UpstoxFeed] Binary message extract failed:', err?.message || err);
      }
    };

    this.ws.onerror = (err) => {
      console.error('[UpstoxFeed] WebSocket Error:', err);
    };

    this.ws.onclose = (event: CloseEvent) => {
      console.warn(`[UpstoxFeed] WebSocket Closed (Code: ${event.code})`);
      this.clearSubTimers();
      if (!this.isDestroyed) {
        this.scheduleReconnect();
      }
    };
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

        const targetAliases = resolveAliases(instrumentKey);
        if (!targetAliases || targetAliases.length === 0) continue;

        let ltp = 0;
        let prevClose = 0;
        let open = 0;
        let high = 0;
        let low = 0;
        let volume = 0;

        const mff = feedData.fullFeed?.marketFF;
        const iff = feedData.fullFeed?.indexFF;
        const directLtpc = feedData.ltpc;

        if (mff) {
          ltp = Number(mff.ltpc?.ltp) || 0;
          prevClose = Number(mff.ltpc?.cp) || 0;
          const ohlc = mff.marketOHLC?.ohlc?.[0];
          if (ohlc) {
            open = Number(ohlc.open) || 0;
            high = Number(ohlc.high) || 0;
            low = Number(ohlc.low) || 0;
            volume = Number(ohlc.vol || ohlc.volume) || Number(mff.vtt) || 0;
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
        const effectivePrevClose = prevClose > 0 ? prevClose : (oldQuote?.prevClose || ltp);
        const changePct =
          effectivePrevClose > 0
            ? Number((((ltp - effectivePrevClose) / effectivePrevClose) * 100).toFixed(2))
            : 0;

        for (const alias of targetAliases) {
          this.buffer[alias] = {
            symbol: alias,
            ltp,
            open: open || oldQuote?.open || ltp,
            high: high || oldQuote?.high || ltp,
            low: low || oldQuote?.low || ltp,
            prevClose: effectivePrevClose,
            changePct,
            volume: volume || oldQuote?.volume || 0,
          };
        }
      }

      if (!this.flushTimer && Object.keys(this.buffer).length > 0) {
        this.flushTimer = window.setTimeout(() => {
          this.flushBuffer();
        }, 50);
      }
    } catch (err: any) {
      console.error('[UpstoxFeed] Protobuf decode failed:', err?.message || err);
    }
  }

  private flushBuffer() {
    if (Object.keys(this.buffer).length > 0) {
      useMarketStore.getState().updateBatchQuotes(this.buffer);
      this.buffer = {};
    }
    this.flushTimer = null;
  }

  private clearSubTimers() {
    this.subTimers.forEach((t) => clearTimeout(t));
    this.subTimers = [];
  }

  private scheduleReconnect() {
    if (this.reconnectTimeout) return;
    this.reconnectTimeout = window.setTimeout(() => {
      this.reconnectTimeout = null;
      this.connect();
    }, 5000);
  }

  public disconnect() {
    this.isDestroyed = true;
    this.isConnecting = false;
    this.clearSubTimers();
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch (e) {}
      this.ws = null;
    }
    this.buffer = {};
  }
}

export const upstoxFeed = new UpstoxLiveFeedEngine();
      
