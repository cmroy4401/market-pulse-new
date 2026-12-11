// src/DATA_HUB/SSE_STREAM.ts
import type { Quote, ConnectionStatus } from './MARKET_TYPES';
import { getBackendUrl } from './API_CONFIG';
import { sanitizeQuote } from './QUOTES_API';
import { isMarketSessionTime } from '../lib/marketSession';

export type QuoteBatchHandler = (batch: Record<string, Quote>) => void;
export type StatusChangeHandler = (status: ConnectionStatus, error: string | null) => void;
export type TickTimestampHandler = (timestamp: number) => void;

const TICK_FLUSH_MS = 300;
const STALE_AFTER_MS = 60_000;
const RECONNECT_BASE_MS = 2_000;
const RECONNECT_MAX_MS = 30_000;

class SseStreamService {
  private sse: EventSource | null = null;
  private isDestroyed = false;
  private isConnecting = false;
  private reconnectTimeout: number | null = null;
  private reconnectAttempts = 0;

  private pendingTicks: Record<string, Quote> = {};
  private flushTimer: number | null = null;
  private lastMessageAt = 0;
  private staleWatchdogTimer: number | null = null;

  private currentStatus: ConnectionStatus = 'disconnected';
  private currentError: string | null = null;

  private quoteListeners = new Set<QuoteBatchHandler>();
  private statusListeners = new Set<StatusChangeHandler>();
  private tickListeners = new Set<TickTimestampHandler>();
  private visibilityListenerAttached = false;

  constructor() {
    this.attachVisibilityListener();
  }

  public getStatus(): ConnectionStatus {
    return this.currentStatus;
  }

  public getLastError(): string | null {
    return this.currentError;
  }

  public getLastMessageAt(): number {
    return this.lastMessageAt;
  }

  public onQuotes(fn: QuoteBatchHandler): () => void {
    this.quoteListeners.add(fn);
    return () => {
      this.quoteListeners.delete(fn);
    };
  }

  public onStatusChange(fn: StatusChangeHandler): () => void {
    this.statusListeners.add(fn);
    fn(this.currentStatus, this.currentError);
    return () => {
      this.statusListeners.delete(fn);
    };
  }

  public onTick(fn: TickTimestampHandler): () => void {
    this.tickListeners.add(fn);
    if (this.lastMessageAt > 0) fn(this.lastMessageAt);
    return () => {
      this.tickListeners.delete(fn);
    };
  }

  private setStatus(status: ConnectionStatus, error: string | null = null) {
    if (this.currentStatus === status && this.currentError === error) return;
    this.currentStatus = status;
    this.currentError = error;
    this.statusListeners.forEach((fn) => {
      try {
        fn(status, error);
      } catch {
        // ignore subscriber error
      }
    });
  }

  public queueTicks(batch: Record<string, Quote>, immediate = false) {
    if (!batch || Object.keys(batch).length === 0) return;
    Object.assign(this.pendingTicks, batch);

    if (immediate) {
      this.flushTicks();
      return;
    }

    if (this.flushTimer === null) {
      this.flushTimer = window.setTimeout(() => this.flushTicks(), TICK_FLUSH_MS);
    }
  }

  private flushTicks() {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    const batch = this.pendingTicks;
    if (Object.keys(batch).length === 0) return;
    this.pendingTicks = {};

    this.quoteListeners.forEach((fn) => {
      try {
        fn(batch);
      } catch {
        // ignore subscriber error
      }
    });
  }

  private notifyTick(ts: number) {
    this.lastMessageAt = ts;
    this.tickListeners.forEach((fn) => {
      try {
        fn(ts);
      } catch {
        // ignore subscriber error
      }
    });
  }

  private startStaleWatchdog() {
    this.stopStaleWatchdog();
    this.lastMessageAt = Date.now();

    this.staleWatchdogTimer = window.setInterval(() => {
      if (this.isDestroyed || !this.sse) return;

      const now = Date.now();
      const inSession = isMarketSessionTime(now);
      const isTabVisible =
        typeof document === 'undefined' || document.visibilityState === 'visible';

      // 60-second silence watchdog triggers only during active domestic trading hours
      if (inSession && isTabVisible && now - this.lastMessageAt > STALE_AFTER_MS) {
        this.closeEventSource();
        this.setStatus('disconnected', 'Live feed stalled (>60s without ticks). Auto-reconnecting...');
        this.scheduleReconnect();
      }
    }, 15_000);
  }

  private stopStaleWatchdog() {
    if (this.staleWatchdogTimer !== null) {
      clearInterval(this.staleWatchdogTimer);
      this.staleWatchdogTimer = null;
    }
  }

  private attachVisibilityListener() {
    if (typeof window === 'undefined' || this.visibilityListenerAttached) return;
    this.visibilityListenerAttached = true;

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && !this.isDestroyed) {
        const inSession = isMarketSessionTime(Date.now());
        const isStale = inSession && Date.now() - this.lastMessageAt > STALE_AFTER_MS;

        if (this.currentStatus !== 'connected' || isStale) {
          this.closeEventSource();
          void this.connect();
        }
      }
    });
  }

  private closeEventSource() {
    this.stopStaleWatchdog();
    if (this.sse) {
      this.sse.onopen = null;
      this.sse.onmessage = null;
      this.sse.onerror = null;
      this.sse.close();
      this.sse = null;
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimeout !== null || this.isDestroyed) return;

    // Exponential backoff with random jitter to avoid server stampedes
    const jitter = Math.floor(Math.random() * 600);
    const delay = Math.min(
      RECONNECT_MAX_MS,
      RECONNECT_BASE_MS * Math.pow(1.5, this.reconnectAttempts) + jitter
    );
    this.reconnectAttempts += 1;

    this.reconnectTimeout = window.setTimeout(() => {
      this.reconnectTimeout = null;
      void this.connect();
    }, delay);
  }

  public async connect(): Promise<boolean> {
    if (this.isConnecting || this.isDestroyed) return false;
    this.isConnecting = true;

    if (this.reconnectTimeout !== null) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    this.closeEventSource();
    this.setStatus('connecting', null);

    try {
      const backendUrl = getBackendUrl();
      const streamUrl = `${backendUrl}/api/stream`;
      const stream = new EventSource(streamUrl);
      this.sse = stream;

      stream.onopen = () => {
        this.reconnectAttempts = 0;
        this.setStatus('connected', null);
        this.startStaleWatchdog();
      };

      stream.onmessage = (event: MessageEvent) => {
        const now = Date.now();
        this.notifyTick(now);

        try {
          const data = JSON.parse(event.data);
          if (!data || typeof data !== 'object') return;
          if (data.type === 'connected' || data.type === 'ping') return;

          const batch: Record<string, Quote> = {};
          if (typeof data.symbol === 'string' && typeof data.ltp === 'number') {
            const q = sanitizeQuote(data, data.symbol);
            if (q) batch[q.symbol] = q;
          } else {
            for (const [k, raw] of Object.entries(data)) {
              if (raw && typeof raw === 'object') {
                const q = sanitizeQuote(raw, k);
                if (q) batch[q.symbol] = q;
              }
            }
          }

          if (Object.keys(batch).length > 0) {
            this.queueTicks(batch);
          }
        } catch {
          // ignore malformed frame
        }
      };

      stream.onerror = () => {
        if (this.isDestroyed) return;
        const closed = stream.readyState === EventSource.CLOSED;
        this.closeEventSource();
        this.setStatus('disconnected', 'Live feed reconnecting...');
        this.scheduleReconnect();
      };

      return true;
    } catch (err: any) {
      this.closeEventSource();
      this.setStatus('disconnected', err?.message || 'Failed to initialize EventSource');
      this.scheduleReconnect();
      return false;
    } finally {
      this.isConnecting = false;
    }
  }

  public start() {
    this.isDestroyed = false;
    void this.connect();
  }

  public disconnect() {
    this.isDestroyed = true;
    if (this.reconnectTimeout !== null) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.stopStaleWatchdog();
    this.closeEventSource();
    this.pendingTicks = {};
    this.reconnectAttempts = 0;
    this.setStatus('disconnected', 'Stream closed by client');
  }
}

export const sseStream = new SseStreamService();