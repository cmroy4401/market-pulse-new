import protobuf from 'protobufjs';
import { useMarketStore, Quote } from '../store/useMarketStore';
import { TRACKED_INDICES, TRACKED_STOCKS } from '../data/instruments';

if (typeof window !== 'undefined') {
  (window as any).useMarketStore = useMarketStore;
}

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
  map<string, Feed> liveFeeds = 4;
}
`;

const root = protobuf.parse(UPSTOX_PROTO_SCHEMA).root;
const FeedResponse = root.lookupType('com.upstox.marketdatafeeder.rpc.proto.FeedResponse');

// instruments.ts se direct mapping: instrumentKey -> [symbol]
const KEY_TO_SYMBOLS_MAP = new Map<string, string[]>();
[...TRACKED_INDICES, ...TRACKED_STOCKS].forEach((item) => {
  const existing = KEY_TO_SYMBOLS_MAP.get(item.instrumentKey) || [];
  existing.push(item.symbol);
  KEY_TO_SYMBOLS_MAP.set(item.instrumentKey, existing);
});

// Multi-Alias Resolver: Har tick ko UI ke expected symbol se match karta hai
const resolveAliases = (instrumentKey: string): string[] => {
  const aliases = new Set<string>();
  aliases.add(instrumentKey);

  // instruments.ts se exact match (e.g. NSE_EQ|INE769A01020 -> AARTIIND)
  const mapped = KEY_TO_SYMBOLS_MAP.get(instrumentKey);
  if (mapped) {
    mapped.forEach((s) => aliases.add(s));
  }

  // Indices mapping
  const upper = instrumentKey.toUpperCase();
  if (upper.includes('NIFTY 50') || upper.includes('NIFTY_50')) {
    ['NIFTY', 'NIFTY 50', 'Nifty 50', 'NSE_INDEX|Nifty 50'].forEach((s) => aliases.add(s));
  } else if (upper.includes('BANK')) {
    ['BANKNIFTY', 'Bank Nifty', 'BANK NIFTY', 'NSE_INDEX|Nifty Bank'].forEach((s) => aliases.add(s));
  } else if (upper.includes('SENSEX') || upper.includes('BSE_INDEX')) {
    ['SENSEX', 'Sensex', 'BSE_INDEX|SENSEX'].forEach((s) => aliases.add(s));
  } else if (upper.includes('FIN')) {
    ['FINNIFTY', 'FinNifty', 'NSE_INDEX|Nifty Fin Service'].forEach((s) => aliases.add(s));
  } else if (upper.includes('MIDCAP') || upper.includes('MIDCPNIFTY')) {
    ['MIDCPNIFTY', 'Nifty Midcap Select', 'NSE_INDEX|Nifty Midcap Select'].forEach((s) => aliases.add(s));
  }

  if (instrumentKey.startsWith('NSE_EQ|')) {
    aliases.add(instrumentKey.replace('NSE_EQ|', ''));
  }

  return Array.from(aliases);
};

class UpstoxLiveFeedEngine {
  private ws: WebSocket | null = null;
  private buffer: Record<string, Quote> = {};
  private flushTimer: number | null = null;
  private reconnectTimeout: number | null = null;
  private subTimers: number[] = [];
  private isDestroyed: boolean = false;

  private async getAuthorizedWebSocketUrl(accessToken: string): Promise<string> {
    const response = await fetch('https://api.upstox.com/v3/feed/market-data-feed/authorize', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`Auth failed HTTP ${response.status}`);
    }

    const json = await response.json();
    const wsUrl = json?.data?.authorizedRedirectUri;
    if (!wsUrl) {
      throw new Error('No authorizedRedirectUri in response');
    }
    return wsUrl;
  }

  public async connect() {
    this.isDestroyed = false;
    const settings = useMarketStore.getState().settings;
    const accessToken = settings.accessToken;

    if (!accessToken) {
      console.warn('[UpstoxFeed] Access token missing. Feed paused.');
      return;
    }

    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    try {
      const authorizedWsUrl = await this.getAuthorizedWebSocketUrl(accessToken);
      if (this.isDestroyed) return;

      this.ws = new WebSocket(authorizedWsUrl);
      this.ws.binaryType = 'arraybuffer';

      this.ws.onopen = () => {
        console.log('[UpstoxFeed] WebSocket connected successfully');
        this.subscribeAll();
      };

      this.ws.onmessage = (event: MessageEvent) => {
        this.handleMessage(event.data);
      };

      this.ws.onerror = (err) => {
        console.error('[UpstoxFeed] WebSocket Error:', err);
      };

      this.ws.onclose = (event) => {
        console.warn(`[UpstoxFeed] WebSocket closed (code: ${event.code}). Scheduling reconnect...`);
        this.clearSubTimers();
        if (!this.isDestroyed) {
          this.scheduleReconnect();
        }
      };
    } catch (err: any) {
      console.error('[UpstoxFeed] Connection setup failed:', err?.message || err);
      if (!this.isDestroyed) {
        this.scheduleReconnect();
      }
    }
  }

  private subscribeAll() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    // 1. Subscribe Indices
    const indexKeys = TRACKED_INDICES.map((i) => i.instrumentKey);
    this.sendBinarySubscription(indexKeys, 'full');

    // 2. Subscribe 232 Stocks (100 per chunk, 100ms interval)
    const stockKeys = TRACKED_STOCKS.map((s) => s.instrumentKey);
    const CHUNK_SIZE = 100;

    for (let i = 0; i < stockKeys.length; i += CHUNK_SIZE) {
      const chunk = stockKeys.slice(i, i + CHUNK_SIZE);
      const timer = window.setTimeout(() => {
        this.sendBinarySubscription(chunk, 'full');
      }, (i / CHUNK_SIZE) * 100);
      this.subTimers.push(timer);
    }
  }

  private sendBinarySubscription(instrumentKeys: string[], mode: 'ltpc' | 'full' = 'full') {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    const subPayload = {
      guid: 'guid_' + Math.random().toString(36).substring(2, 9),
      method: 'sub',
      data: {
        mode,
        instrumentKeys,
      },
    };

    const binaryData = new TextEncoder().encode(JSON.stringify(subPayload));
    this.ws.send(binaryData);
  }

  private handleMessage(data: any) {
    try {
      if (!(data instanceof ArrayBuffer)) return;

      const buffer = new Uint8Array(data);
      const decoded: any = FeedResponse.decode(buffer);
      const incomingFeeds = decoded.feeds || decoded.liveFeeds;

      if (!incomingFeeds) return;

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
          ltp = mff.ltpc?.ltp || 0;
          prevClose = mff.ltpc?.cp || 0;
          const ohlcList = mff.marketOHLC?.ohlc || [];
          const latestOhlc = ohlcList[ohlcList.length - 1];
          if (latestOhlc) {
            open = latestOhlc.open || 0;
            high = latestOhlc.high || 0;
            low = latestOhlc.low || 0;
            volume = latestOhlc.volume || 0;
            if (latestOhlc.close && prevClose === 0) prevClose = latestOhlc.close;
          }
        } else if (iff) {
          ltp = iff.ltpc?.ltp || 0;
          prevClose = iff.ltpc?.cp || 0;
          const ohlcList = iff.marketOHLC?.ohlc || [];
          const latestOhlc = ohlcList[ohlcList.length - 1];
          if (latestOhlc) {
            open = latestOhlc.open || 0;
            high = latestOhlc.high || 0;
            low = latestOhlc.low || 0;
            volume = latestOhlc.volume || 0;
            if (latestOhlc.close && prevClose === 0) prevClose = latestOhlc.close;
          }
        } else if (directLtpc) {
          ltp = directLtpc.ltp || 0;
          prevClose = directLtpc.cp || 0;
        }

        if (ltp === 0) continue;

        const primaryAlias = targetAliases[0];
        const oldQuote = currentQuotes[primaryAlias];
        const effectivePrevClose = prevClose || oldQuote?.prevClose || ltp;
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
    }, 3000);
  }

  public disconnect() {
    this.isDestroyed = true;
    this.clearSubTimers();
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.buffer = {};
  }
}

export const upstoxFeed = new UpstoxLiveFeedEngine();
