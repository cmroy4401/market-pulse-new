import protobuf from 'protobufjs';
import { useMarketStore, Quote } from '../store/useMarketStore';
import { TRACKED_STOCKS } from '../data/instruments';

// Upstox V2 Binary Protobuf Schema
const UPSTOX_PROTO_SCHEMA = `
syntax = "proto3";
package com.upstox.marketdatafeeder.rpc.proto;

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
  int32 volume = 6;
  int64 ts = 7;
}

message MarketOHLC {
  repeated OHLC ohlc = 1;
}

message MarketFullFeed {
  LTPC ltpc = 1;
  MarketOHLC marketOHLC = 2;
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
}
`;

const root = protobuf.parse(UPSTOX_PROTO_SCHEMA).root;
const FeedResponse = root.lookupType('com.upstox.marketdatafeeder.rpc.proto.FeedResponse');

// Instrument Key Map (5 Indices)
const INDEX_KEY_MAP: Record<string, string> = {
  'NSE_INDEX|Nifty 50': 'NIFTY',
  'NSE_INDEX|Nifty Bank': 'BANKNIFTY',
  'BSE_INDEX|SENSEX': 'SENSEX',
  'NSE_INDEX|Nifty Fin Service': 'FINNIFTY',
  'NSE_INDEX|NIFTY MIDCAP 100': 'MIDCPNIFTY',
};

const buildAllInstrumentKeys = (): string[] => {
  const indexKeys = Object.keys(INDEX_KEY_MAP);
  const stockKeys = TRACKED_STOCKS.map((s) => `NSE_EQ|${s.symbol}`);
  return [...indexKeys, ...stockKeys];
};

class UpstoxLiveFeedEngine {
  private ws: WebSocket | null = null;
  private buffer: Record<string, Quote> = {};
  private flushTimer: number | null = null;
  private reconnectTimeout: number | null = null;
  private retryCount: number = 0;
  private isDestroyed: boolean = false;

  private async getAuthorizedWebSocketUrl(accessToken: string): Promise<string> {
    const response = await fetch('https://api.upstox.com/v2/feed/market-data-feed/authorize', {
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
    // Support both snake_case and camelCase safely
    const wsUrl = resJson.data?.authorized_redirect_uri || resJson.data?.authorizedRedirectUri;
    if (!wsUrl) {
      throw new Error('Authorized WebSocket redirect URL missing in response');
    }
    return wsUrl;
  }

  public async connect() {
    this.isDestroyed = false;
    const token =
      useMarketStore.getState().settings?.accessToken ||
      import.meta.env.VITE_UPSTOX_ACCESS_TOKEN;

    if (!token) {
      console.warn('[UpstoxFeed] Access token missing. Please provide VITE_UPSTOX_ACCESS_TOKEN.');
      return;
    }

    try {
      const wsUrl = await this.getAuthorizedWebSocketUrl(token);
      this.initWebSocket(wsUrl);
    } catch (err) {
      console.error('[UpstoxFeed] Connection failure:', err);
      this.scheduleReconnect();
    }
  }

  private initWebSocket(wsUrl: string) {
    if (this.ws) {
      this.ws.close();
    }

    this.ws = new WebSocket(wsUrl);
    this.ws.binaryType = 'arraybuffer';

    this.ws.onopen = () => {
      console.log('[UpstoxFeed] WebSocket Connected Successfully');
      this.retryCount = 0;

      const allKeys = buildAllInstrumentKeys();
      const CHUNK_SIZE = 100;

      // Send subscription in batches of 100 instruments
      for (let i = 0; i < allKeys.length; i += CHUNK_SIZE) {
        const chunk = allKeys.slice(i, i + CHUNK_SIZE);
        const subPayload = {
          guid: `stockpulse_${i}`,
          method: 'sub',
          data: {
            mode: 'full',
            instrumentKeys: chunk,
          },
        };
        this.ws?.send(JSON.stringify(subPayload));
      }
    };

    this.ws.onmessage = (event: MessageEvent) => {
      if (!(event.data instanceof ArrayBuffer)) return;
      this.processBinaryTick(event.data);
    };

    this.ws.onerror = (err) => {
      console.error('[UpstoxFeed] WebSocket Error:', err);
    };

    this.ws.onclose = () => {
      if (!this.isDestroyed) {
        this.scheduleReconnect();
      }
    };
  }

  private processBinaryTick(arrayBuffer: ArrayBuffer) {
    try {
      const uint8 = new Uint8Array(arrayBuffer);
      const decoded: any = FeedResponse.decode(uint8);

      if (!decoded || !decoded.feeds) return;

      const currentQuotes = useMarketStore.getState().quotes;

      for (const [instrumentKey, feedData] of Object.entries<any>(decoded.feeds)) {
        let symbol = INDEX_KEY_MAP[instrumentKey];
        if (!symbol && instrumentKey.startsWith('NSE_EQ|')) {
          symbol = instrumentKey.replace('NSE_EQ|', '');
        }

        if (!symbol) continue;

        let ltp = 0;
        let prevClose = 0;
        let open = 0;
        let high = 0;
        let low = 0;
        let volume = 0;

        if (feedData.fullFeed?.marketFF) {
          const mff = feedData.fullFeed.marketFF;
          ltp = mff.ltpc?.ltp || 0;
          prevClose = mff.ltpc?.cp || 0;
          const ohlc = mff.marketOHLC?.ohlc?.[0];
          if (ohlc) {
            open = ohlc.open || 0;
            high = ohlc.high || 0;
            low = ohlc.low || 0;
            volume = ohlc.volume || 0;
          }
        } else if (feedData.fullFeed?.indexFF) {
          const iff = feedData.fullFeed.indexFF;
          ltp = iff.ltpc?.ltp || 0;
          prevClose = iff.ltpc?.cp || 0;
          const ohlc = iff.marketOHLC?.ohlc?.[0];
          if (ohlc) {
            open = ohlc.open || 0;
            high = ohlc.high || 0;
            low = ohlc.low || 0;
          }
        } else if (feedData.ltpc) {
          ltp = feedData.ltpc.ltp || 0;
          prevClose = feedData.ltpc.cp || 0;
        }

        if (ltp <= 0) continue;

        const oldQuote = currentQuotes[symbol];
        const effectivePrevClose = prevClose > 0 ? prevClose : (oldQuote?.prevClose || ltp);
        const changePct =
          effectivePrevClose > 0
            ? Number((((ltp - effectivePrevClose) / effectivePrevClose) * 100).toFixed(2))
            : 0;

        this.buffer[symbol] = {
          symbol,
          ltp,
          open: open || oldQuote?.open || ltp,
          high: high || oldQuote?.high || ltp,
          low: low || oldQuote?.low || ltp,
          prevClose: effectivePrevClose,
          changePct,
          volume: volume || oldQuote?.volume || 0,
        };
      }

      if (!this.flushTimer && Object.keys(this.buffer).length > 0) {
        this.flushTimer = window.setTimeout(() => {
          this.flushBuffer();
        }, 50);
      }
    } catch (err) {
      console.error('[UpstoxFeed] Protobuf decode failed:', err);
    }
  }

  private flushBuffer() {
    if (Object.keys(this.buffer).length > 0) {
      useMarketStore.getState().updateBatchQuotes(this.buffer);
      this.buffer = {};
    }
    this.flushTimer = null;
  }

  private scheduleReconnect() {
    if (this.reconnectTimeout) return;
    this.retryCount++;
    const delay = Math.min(1000 * 2 ** this.retryCount, 30000);
    this.reconnectTimeout = window.setTimeout(() => {
      this.reconnectTimeout = null;
      this.connect();
    }, delay);
  }

  public disconnect() {
    this.isDestroyed = true;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.buffer = {};
  }
}

export const upstoxFeed = new UpstoxLiveFeedEngine();
