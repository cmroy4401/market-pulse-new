import protobuf from 'protobufjs';
import { useMarketStore, Quote } from '../store/useMarketStore';
import { TRACKED_INDICES, TRACKED_STOCKS } from '../data/instruments';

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
  MarketOHLC marketOHLC = 4;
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
const FeedResponse = root.lookupType('com.upstox.marketdatafeederv3udapi.rpc.proto.FeedResponse');

// Mapping instrumentKey -> symbols (e.g. NSE_EQ|INE... -> AARTIIND)
const KEY_TO_SYMBOLS_MAP = new Map<string, string[]>();
[...TRACKED_INDICES, ...TRACKED_STOCKS].forEach((item) => {
  const existing = KEY_TO_SYMBOLS_MAP.get(item.instrumentKey) || [];
  existing.push(item.symbol);
  KEY_TO_SYMBOLS_MAP.set(item.instrumentKey, existing);
});

const resolveAliases = (instrumentKey: string): string[] => {
  const aliases = new Set<string>();
  aliases.add(instrumentKey);

  const mapped = KEY_TO_SYMBOLS_MAP.get(instrumentKey);
  if (mapped) {
    mapped.forEach((s) => aliases.add(s));
  }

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
  private sockets: (WebSocket | null)[] = [];
  private buffer: Record<string, Quote> = {};
  private flushTimer: number | null = null;
  private isDestroyed: boolean = false;

  private async getAuthorizedWsUrl(accessToken: string): Promise<string> {
    const res = await fetch('https://api.upstox.com/v3/feed/market-data-feed/authorize', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });

    if (!res.ok) throw new Error(`Authorize failed: HTTP ${res.status}`);
    const json = await res.json();
    const wsUrl = json?.data?.authorized_redirect_uri || json?.data?.authorizedRedirectUri;
    if (!wsUrl) throw new Error('No authorized URL found');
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

    // Saare instruments ko 80-80 ke safe pools me baant rahe hain (Upstox limit is 100)
    const allKeys = [
      ...TRACKED_INDICES.map((i) => i.instrumentKey),
      ...TRACKED_STOCKS.map((s) => s.instrumentKey),
    ];

    const POOL_SIZE = 80;
    const groups: string[][] = [];
    for (let i = 0; i < allKeys.length; i += POOL_SIZE) {
      groups.push(allKeys.slice(i, i + POOL_SIZE));
    }

    // Purane sockets band karo
    this.disconnect();
    this.isDestroyed = false;

    // Har group ke liye ek dedicated connection
    groups.forEach((keys, idx) => {
      this.initConnection(accessToken, keys, idx);
    });
  }

  private async initConnection(token: string, keys: string[], index: number) {
    if (this.isDestroyed) return;

    try {
      const wsUrl = await this.getAuthorizedWsUrl(token);
      if (this.isDestroyed) return;

      const ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';
      this.sockets[index] = ws;

      ws.onopen = () => {
        console.log(`[UpstoxFeed] Socket #${index + 1} connected with ${keys.length} instruments`);
        const payload = {
          guid: `guid_${index}_${Math.random().toString(36).slice(2, 7)}`,
          method: 'sub',
          data: {
            mode: 'full',
            instrumentKeys: keys,
          },
        };
        ws.send(new TextEncoder().encode(JSON.stringify(payload)));
      };

      ws.onmessage = (event: MessageEvent) => {
        this.handleMessage(event.data);
      };

      ws.onerror = (err) => {
        console.error(`[UpstoxFeed] Socket #${index + 1} error:`, err);
      };

      ws.onclose = () => {
        this.sockets[index] = null;
        if (!this.isDestroyed) {
          setTimeout(() => {
            if (!this.isDestroyed) this.initConnection(token, keys, index);
          }, 3000);
        }
      };
    } catch (e: any) {
      console.error(`[UpstoxFeed] Socket #${index + 1} setup failed:`, e?.message || e);
      if (!this.isDestroyed) {
        setTimeout(() => {
          if (!this.isDestroyed) this.initConnection(token, keys, index);
        }, 4000);
      }
    }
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
            volume = latestOhlc.vol || latestOhlc.volume || 0;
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
            volume = latestOhlc.vol || latestOhlc.volume || 0;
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
      console.error('[UpstoxFeed] Decode error:', err?.message || err);
    }
  }

  private flushBuffer() {
    if (Object.keys(this.buffer).length > 0) {
      useMarketStore.getState().updateBatchQuotes(this.buffer);
      this.buffer = {};
    }
    this.flushTimer = null;
  }

  public disconnect() {
    this.isDestroyed = true;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.sockets.forEach((ws) => {
      if (ws) ws.close();
    });
    this.sockets = [];
    this.buffer = {};
  }
}

export const upstoxFeed = new UpstoxLiveFeedEngine();
