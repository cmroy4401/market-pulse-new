// src/DATA_HUB/SSE_STREAM.ts

import { API_ENDPOINTS, buildApiUrl, isTabVisible } from './API_CONFIG';
import type { Quote, ConnectionStatus } from './MARKET_TYPES';
import { sanitizeQuote } from './QUOTES_API';

/**
 * ============================================================================
 * LIVE SSE STREAM SERVICE (/api/stream)
 * Single Responsibility: EventSource connection lifecycle, 300ms tick batching,
 * 60s active-session stale watchdog, safe 3-minute background tab pause/resume,
 * and jittered exponential backoff reconnect.
 * Zero store coupling, zero UI, zero legacy imports, zero fake data.
 * ============================================================================
 */

export type QuoteBatchHandler = (batch: Record<string, Quote>) => void;
export type StatusChangeHandler = (
  status: ConnectionStatus,
  error: string | null
) => void;
export type TickTimestampHandler = (timestamp: number) => void;

export interface SseConnectionStats {
  status: ConnectionStatus;
  lastError: string | null;
  isConnected: boolean;
  isPausedForBackground: boolean;
  reconnectAttempts: number;
  lastMessageAt: number;
  lastQuoteTickAt: number;
  pendingTickCount: number;
}

const TICK_FLUSH_MS = 300;
const BURST_FLUSH_THRESHOLD = 80;
const STALE_AFTER_MS = 60_000;
const WATCHDOG_POLL_MS = 15_000;
const RECONNECT_BASE_MS = 2_000;
const RECONNECT_MAX_MS = 30_000;
const BACKGROUND_PAUSE_MS = 180_000; // 3 min: avoids reconnect churn on quick tab switches

const IST_OFFSET_MS = 330 * 60_000;
const SESSION_OPEN_MIN = 9 * 60 + 15;   // 09:15 IST
const SESSION_CLOSE_MIN = 15 * 60 + 40; // 15:40 IST (CAS close)

function isSessionActiveIst(nowMs = Date.now()): boolean {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  const day = ist.getUTCDay();
  if (day === 0 || day === 6) return false;
  const min = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return min >= SESSION_OPEN_MIN && min <= SESSION_CLOSE_MIN;
}

class SseStreamService {
  private sse: EventSource | null = null;
  private isDestroyed = true;
  private isConnecting = false;
  private reconnectTimeout: ReturnType<typeof globalThis.setTimeout> | null = null;
  private reconnectAttempts = 0;

  private pendingTicks: Record<string, Quote> = {};
  private pendingTickCount = 0;
  private flushTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

  private lastMessageAt = 0;
  private lastQuoteTickAt = 0;
  private staleWatchdogTimer: ReturnType<typeof globalThis.setInterval> | null = null;

  private backgroundPauseTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  private isPausedForBackground = false;

  private currentStatus: ConnectionStatus = 'disconnected';
  private currentError: string | null = null;

  private quoteListeners = new Set<QuoteBatchHandler>();
  private statusListeners = new Set<StatusChangeHandler>();
  private tickListeners = new Set<TickTimestampHandler>();
  private environmentListenersAttached = false;

  constructor() {
    this.attachEnvironmentListeners();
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

  public getReconnectAttempts(): number {
    return this.reconnectAttempts;
  }

  public isConnected(): boolean {
    return (
      this.currentStatus === 'connected' &&
      this.sse !== null &&
      this.sse.readyState === EventSource.OPEN
    );
  }

  public getConnectionStats(): SseConnectionStats {
    return {
      status: this.currentStatus,
      lastError: this.currentError,
      isConnected: this.isConnected(),
      isPausedForBackground: this.isPausedForBackground,
      reconnectAttempts: this.reconnectAttempts,
      lastMessageAt: this.lastMessageAt,
      lastQuoteTickAt: this.lastQuoteTickAt,
      pendingTickCount: this.pendingTickCount,
    };
  }

  public onQuotes(fn: QuoteBatchHandler): () => void {
    this.quoteListeners.add(fn);
    return () => {
      this.quoteListeners.delete(fn);
    };
  }

  public onStatusChange(fn: StatusChangeHandler): () => void {
    this.statusListeners.add(fn);
    try {
      fn(this.currentStatus, this.currentError);
    } catch {
      // isolate subscriber error
    }
    return () => {
      this.statusListeners.delete(fn);
    };
  }

  public onTick(fn: TickTimestampHandler): () => void {
    this.tickListeners.add(fn);
    if (this.lastQuoteTickAt > 0) {
      try {
        fn(this.lastQuoteTickAt);
      } catch {
        // isolate subscriber error
      }
    }
    return () => {
      this.tickListeners.delete(fn);
    };
  }

  private setStatus(
    status: ConnectionStatus,
    error: string | null = null
  ): void {
    if (this.currentStatus === status && this.currentError === error) return;
    this.currentStatus = status;
    this.currentError = error;

    this.statusListeners.forEach((fn) => {
      try {
        fn(status, error);
      } catch {
        // isolate subscriber error
      }
    });
  }

  public queueTicks(batch: Record<string, Quote>, immediate = false): void {
    if (!batch) return;
    const entries = Object.entries(batch);
    if (entries.length === 0) return;

    for (let i = 0; i < entries.length; i++) {
      const [sym, q] = entries[i];
      if (q && q.ltp > 0) {
        if (!this.pendingTicks[sym]) {
          this.pendingTickCount += 1;
        }
        this.pendingTicks[sym] = q;
      }
    }

    if (immediate || this.pendingTickCount >= BURST_FLUSH_THRESHOLD) {
      this.flushTicks();
      return;
    }

    if (this.flushTimer === null) {
      this.flushTimer = globalThis.setTimeout(
        () => this.flushTicks(),
        TICK_FLUSH_MS
      );
    }
  }

  private flushTicks(): void {
    if (this.flushTimer !== null) {
      globalThis.clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    if (this.pendingTickCount === 0) return;
    const batch = this.pendingTicks;
    this.pendingTicks = {};
    this.pendingTickCount = 0;

    this.quoteListeners.forEach((fn) => {
      try {
        fn(batch);
      } catch {
        // isolate subscriber error
      }
    });
  }

  private notifyTick(ts: number): void {
    this.lastQuoteTickAt = ts;
    this.tickListeners.forEach((fn) => {
      try {
        fn(ts);
      } catch {
        // isolate subscriber error
      }
    });
  }

  private startStaleWatchdog(): void {
    this.stopStaleWatchdog();
    this.lastMessageAt = Date.now();

    this.staleWatchdogTimer = globalThis.setInterval(() => {
      if (this.isDestroyed || !this.sse) return;

      const now = Date.now();
      if (
        isSessionActiveIst(now) &&
        isTabVisible() &&
        now - this.lastMessageAt > STALE_AFTER_MS
      ) {
        this.closeEventSource();
        this.setStatus(
          'disconnected',
          'Live feed stalled (>60s without ticks). Reconnecting...'
        );
        this.scheduleReconnect();
      }
    }, WATCHDOG_POLL_MS);
  }

  private stopStaleWatchdog(): void {
    if (this.staleWatchdogTimer !== null) {
      globalThis.clearInterval(this.staleWatchdogTimer);
      this.staleWatchdogTimer = null;
    }
  }

  private clearBackgroundPauseTimer(): void {
    if (this.backgroundPauseTimer !== null) {
      globalThis.clearTimeout(this.backgroundPauseTimer);
      this.backgroundPauseTimer = null;
    }
  }

  private attachEnvironmentListeners(): void {
    if (this.environmentListenersAttached) return;
    this.environmentListenersAttached = true;

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          this.flushTicks();

          if (
            !this.isDestroyed &&
            this.isConnected() &&
            this.backgroundPauseTimer === null
          ) {
            this.backgroundPauseTimer = globalThis.setTimeout(() => {
              this.backgroundPauseTimer = null;
              if (
                !this.isDestroyed &&
                document.visibilityState === 'hidden' &&
                this.isConnected()
              ) {
                this.isPausedForBackground = true;
                this.closeEventSource();
                this.setStatus(
                  'disconnected',
                  'Stream paused while tab is inactive'
                );
              }
            }, BACKGROUND_PAUSE_MS);
          }
        } else {
          this.clearBackgroundPauseTimer();
          if (this.isDestroyed || this.currentStatus === 'no-token') return;

          const now = Date.now();
          const isStale =
            isSessionActiveIst(now) &&
            this.lastMessageAt > 0 &&
            now - this.lastMessageAt > STALE_AFTER_MS;

          if (this.isPausedForBackground || !this.isConnected() || isStale) {
            this.isPausedForBackground = false;
            this.reconnectAttempts = 0;
            this.closeEventSource();
            void this.connect();
          }
        }
      });
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => {
        this.flushTicks();
      });

      window.addEventListener('online', () => {
        if (this.isDestroyed || this.currentStatus === 'no-token') return;
        if (!this.isConnected()) {
          this.isPausedForBackground = false;
          this.reconnectAttempts = 0;
          this.closeEventSource();
          void this.connect();
        }
      });
    }
  }

  private closeEventSource(): void {
    this.stopStaleWatchdog();
    if (this.sse) {
      this.sse.onopen = null;
      this.sse.onmessage = null;
      this.sse.onerror = null;
      this.sse.close();
      this.sse = null;
    }
  }

  private scheduleReconnect(): void {
    if (
      this.reconnectTimeout !== null ||
      this.isDestroyed ||
      this.isPausedForBackground
    ) {
      return;
    }
    if (this.currentStatus === 'no-token') return;

    const jitter = Math.floor(Math.random() * 600);
    const delay = Math.min(
      RECONNECT_MAX_MS,
      Math.round(RECONNECT_BASE_MS * Math.pow(1.5, this.reconnectAttempts)) +
        jitter
    );
    this.reconnectAttempts += 1;

    this.reconnectTimeout = globalThis.setTimeout(() => {
      this.reconnectTimeout = null;
      if (!this.isDestroyed) {
        void this.connect();
      }
    }, delay);
  }

  public async connect(): Promise<boolean> {
    if (this.isConnecting || this.isDestroyed) return false;
    if (
      this.sse &&
      (this.sse.readyState === EventSource.OPEN ||
        this.sse.readyState === EventSource.CONNECTING)
    ) {
      return true;
    }
    if (typeof EventSource === 'undefined') {
      this.setStatus('error', 'EventSource unavailable in this environment');
      return false;
    }

    this.isConnecting = true;
    this.isPausedForBackground = false;
    this.clearBackgroundPauseTimer();

    if (this.reconnectTimeout !== null) {
      globalThis.clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    this.closeEventSource();
    this.setStatus('connecting', null);

    try {
      const streamUrl = buildApiUrl(API_ENDPOINTS.STREAM);
      const stream = new EventSource(streamUrl);
      this.sse = stream;

      stream.onopen = () => {
        if (this.isDestroyed || this.sse !== stream) return;
        this.reconnectAttempts = 0;
        this.setStatus('connected', null);
        this.startStaleWatchdog();
      };

      stream.onmessage = (event: MessageEvent<string>) => {
        if (this.isDestroyed || this.sse !== stream) return;

        const now = Date.now();
        this.lastMessageAt = now;

        try {
          const parsed: unknown = JSON.parse(event.data);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return;
          }
          const data = parsed as Record<string, unknown>;

          if (
            data.type === 'connected' ||
            data.type === 'ping' ||
            data.type === 'heartbeat'
          ) {
            return;
          }

          if (data.type === 'no-token' || data.error === 'no-token') {
            this.closeEventSource();
            this.setStatus(
              'no-token',
              typeof data.message === 'string'
                ? data.message
                : 'Upstox access token missing on backend'
            );
            return;
          }

          if (data.type === 'error' || typeof data.error === 'string') {
            const errMsg =
              typeof data.message === 'string' && data.message.trim()
                ? data.message
                : typeof data.error === 'string' && data.error.trim()
                  ? data.error
                  : 'Stream error reported by server';
            this.setStatus('error', errMsg);
            return;
          }

          const batch: Record<string, Quote> = {};
          let validQuoteCount = 0;
          const singleQuoteHint =
            typeof data.symbol === 'string' &&
            (typeof data.ltp === 'number' ||
              typeof data.last_price === 'number');

          if (singleQuoteHint) {
            const q = sanitizeQuote(data, String(data.symbol));
            if (q) {
              batch[q.symbol] = q;
              validQuoteCount += 1;
            }
          } else {
            for (const [key, rawQuote] of Object.entries(data)) {
              if (rawQuote && typeof rawQuote === 'object') {
                const q = sanitizeQuote(rawQuote, key);
                if (q) {
                  batch[q.symbol] = q;
                  validQuoteCount += 1;
                }
              }
            }
          }

          if (validQuoteCount > 0) {
            this.notifyTick(now);
            this.queueTicks(batch);
          }
        } catch {
          // Ignore malformed JSON frame cleanly without dropping the live stream
        }
      };

      stream.onerror = () => {
        if (this.isDestroyed || this.sse !== stream) return;
        this.closeEventSource();
        this.setStatus('disconnected', 'Live feed reconnecting...');
        this.scheduleReconnect();
      };

      return true;
    } catch (err: unknown) {
      this.closeEventSource();
      this.setStatus(
        'disconnected',
        err instanceof Error
          ? err.message
          : 'Failed to initialize EventSource'
      );
      this.scheduleReconnect();
      return false;
    } finally {
      this.isConnecting = false;
    }
  }

  public start(): void {
    this.isDestroyed = false;
    this.reconnectAttempts = 0;
    this.isPausedForBackground = false;
    this.clearBackgroundPauseTimer();
    void this.connect();
  }

  public disconnect(): void {
    this.isDestroyed = true;
    this.isPausedForBackground = false;
    this.clearBackgroundPauseTimer();

    if (this.reconnectTimeout !== null) {
      globalThis.clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    if (this.flushTimer !== null) {
      globalThis.clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    this.stopStaleWatchdog();
    this.closeEventSource();
    this.pendingTicks = {};
    this.pendingTickCount = 0;
    this.reconnectAttempts = 0;
    this.setStatus('disconnected', 'Stream closed by client');
  }
}

export const sseStream = new SseStreamService();