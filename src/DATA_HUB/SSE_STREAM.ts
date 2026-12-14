// src/DATA_HUB/SSE_STREAM.ts

import {
  API_ENDPOINTS,
  buildApiUrl,
  isBrowserOnline,
  isTabVisible,
} from './API_CONFIG';
import type {
  Quote,
  ConnectionStatus,
  SessionActivePredicate,
} from './MARKET_TYPES';
import { sanitizeQuote } from './QUOTES_API';

/**
 * ============================================================================
 * LIVE SSE STREAM SERVICE (/api/stream)
 * Single Responsibility: EventSource connection lifecycle, O(1) Map-backed
 * 300ms tick batching, dual socket + quote-staleness watchdog, mobile bfcache
 * (pageshow/pagehide) recovery, offline pause/resume, hidden-tab reconnect
 * deferral, 3-minute background tab pause/resume, and jittered backoff reconnect.
 * Benchmarked Patterns:
 *   1. CCXT Pro: Dual heartbeat + real quote-staleness watchdog.
 *   2. TanStack Query v5: Offline-aware pause, hidden-tab reconnect deferral &
 *      visibility/bfcache recovery.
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
  readonly status: ConnectionStatus;
  readonly lastError: string | null;
  readonly isConnected: boolean;
  readonly isPausedForBackground: boolean;
  readonly reconnectAttempts: number;
  readonly totalReconnects: number;
  readonly totalTicksReceived: number;
  readonly connectedSince: number;
  readonly lastMessageAt: number;
  readonly lastQuoteTickAt: number;
  readonly pendingTickCount: number;
}

const TICK_FLUSH_MS = 300;
const BURST_FLUSH_THRESHOLD = 80;
const SOCKET_STALE_AFTER_MS = 60_000;
const QUOTE_STALE_AFTER_MS = 75_000;
const WATCHDOG_POLL_MS = 15_000;
const RECONNECT_BASE_MS = 2_000;
const RECONNECT_MAX_MS = 30_000;
const BACKGROUND_PAUSE_MS = 180_000; // 3 min: avoids reconnect churn on quick tab switches

const IST_OFFSET_MS = 330 * 60_000;
const SESSION_OPEN_MIN = 9 * 60 + 15; // 09:15 IST
const SESSION_CLOSE_MIN = 15 * 60 + 40; // 15:40 IST (CAS close)

const NSE_HOLIDAY_INTS = new Set<number>([
  20250226, 20250314, 20250331, 20250410, 20250414, 20250418, 20250501,
  20250815, 20250827, 20251002, 20251021, 20251022, 20251105, 20251225,
  20260115, 20260126, 20260303, 20260326, 20260331, 20260403, 20260414,
  20260501, 20260528, 20260626, 20260914, 20261002, 20261020, 20261110,
  20261124, 20261225, 20270126, 20270308, 20270322, 20270414, 20270416,
  20270420, 20270815, 20270905, 20271002, 20271018, 20271029, 20271225,
]);

function defaultIsSessionActiveIst(nowMs = Date.now()): boolean {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  const day = ist.getUTCDay();
  if (day === 0 || day === 6) return false;

  const dateInt =
    ist.getUTCFullYear() * 10000 +
    (ist.getUTCMonth() + 1) * 100 +
    ist.getUTCDate();
  if (NSE_HOLIDAY_INTS.has(dateInt)) return false;

  const min = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return min >= SESSION_OPEN_MIN && min <= SESSION_CLOSE_MIN;
}

class SseStreamService {
  private sse: EventSource | null = null;
  private isDestroyed = true;
  private isConnecting = false;
  private reconnectTimeout: ReturnType<typeof globalThis.setTimeout> | null =
    null;
  private reconnectAttempts = 0;
  private totalReconnects = 0;
  private totalTicksReceived = 0;
  private connectedSince = 0;

  private pendingTicksMap = new Map<string, Quote>();
  private flushTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

  private lastMessageAt = 0;
  private lastQuoteTickAt = 0;
  private staleWatchdogTimer: ReturnType<typeof globalThis.setInterval> | null =
    null;

  private backgroundPauseTimer: ReturnType<
    typeof globalThis.setTimeout
  > | null = null;
  private isPausedForBackground = false;

  private currentStatus: ConnectionStatus = 'disconnected';
  private currentError: string | null = null;

  private sessionPredicate: SessionActivePredicate = defaultIsSessionActiveIst;

  private quoteListeners = new Set<QuoteBatchHandler>();
  private statusListeners = new Set<StatusChangeHandler>();
  private tickListeners = new Set<TickTimestampHandler>();
  private environmentListenersAttached = false;

  constructor() {
    this.attachEnvironmentListeners();
  }

  /**
   * Allows linking SHARED_LIB/SESSION/MARKET_SESSION (`isMarketSessionTime`)
   * without touching stream internals.
   */
  public setSessionActivePredicate(predicate: SessionActivePredicate): void {
    this.sessionPredicate = predicate;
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
      totalReconnects: this.totalReconnects,
      totalTicksReceived: this.totalTicksReceived,
      connectedSince: this.connectedSince,
      lastMessageAt: this.lastMessageAt,
      lastQuoteTickAt: this.lastQuoteTickAt,
      pendingTickCount: this.pendingTicksMap.size,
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
        this.pendingTicksMap.set(sym, q);
      }
    }

    // Mirror shared Upstox key NSE_INDEX|Nifty Fin Service across FINNIFTY & NIFTY_FIN_SERVICE
    const finService = this.pendingTicksMap.get('NIFTY_FIN_SERVICE');
    const finNifty = this.pendingTicksMap.get('FINNIFTY');
    if (finService && !finNifty) {
      this.pendingTicksMap.set('FINNIFTY', {
        ...finService,
        symbol: 'FINNIFTY',
      });
    } else if (finNifty && !finService) {
      this.pendingTicksMap.set('NIFTY_FIN_SERVICE', {
        ...finNifty,
        symbol: 'NIFTY_FIN_SERVICE',
      });
    }

    if (immediate || this.pendingTicksMap.size >= BURST_FLUSH_THRESHOLD) {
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

    if (this.pendingTicksMap.size === 0) return;

    const batch: Record<string, Quote> = {};
    this.pendingTicksMap.forEach((q, sym) => {
      batch[sym] = q;
    });
    this.pendingTicksMap.clear();

    this.quoteListeners.forEach((fn) => {
      try {
        fn(batch);
      } catch {
        // isolate subscriber error
      }
    });
  }

  private notifyTick(ts: number, count: number): void {
    this.lastQuoteTickAt = ts;
    this.totalTicksReceived += count;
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
      if (!isTabVisible() || !isBrowserOnline()) return;

      const now = Date.now();
      const inSession = this.sessionPredicate(now);
      if (!inSession) return;

      const socketSilent = now - this.lastMessageAt > SOCKET_STALE_AFTER_MS;
      const lastQuoteActivity =
        this.lastQuoteTickAt >= this.connectedSince
          ? this.lastQuoteTickAt
          : this.connectedSince;
      const quotesStalled =
        lastQuoteActivity > 0 &&
        now - lastQuoteActivity > QUOTE_STALE_AFTER_MS;

      if (socketSilent || quotesStalled) {
        this.closeEventSource();
        this.setStatus(
          'disconnected',
          quotesStalled && !socketSilent
            ? 'Live market ticks stalled (>75s). Reconnecting...'
            : 'Live feed stalled (>60s without frames). Reconnecting...'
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

  private clearReconnectTimer(): void {
    if (this.reconnectTimeout !== null) {
      globalThis.clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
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
          if (
            this.isDestroyed ||
            this.currentStatus === 'no-token' ||
            !isBrowserOnline()
          ) {
            return;
          }

          const now = Date.now();
          const isStale =
            this.sessionPredicate(now) &&
            this.lastMessageAt > 0 &&
            now - this.lastMessageAt > SOCKET_STALE_AFTER_MS;

          if (this.isPausedForBackground || !this.isConnected() || isStale) {
            this.isPausedForBackground = false;
            this.reconnectAttempts = 0;
            this.clearReconnectTimer();
            this.closeEventSource();
            void this.connect();
          }
        }
      });
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('offline', () => {
        this.flushTicks();
        this.clearReconnectTimer();
        if (!this.isDestroyed) {
          this.closeEventSource();
          this.setStatus('disconnected', 'Network offline — stream paused');
        }
      });

      window.addEventListener('online', () => {
        if (
          this.isDestroyed ||
          this.currentStatus === 'no-token' ||
          this.isConnected()
        ) {
          return;
        }
        this.reconnectAttempts = 0;
        if (!isTabVisible()) {
          this.isPausedForBackground = true;
          this.setStatus('disconnected', 'Stream paused while tab is inactive');
          return;
        }
        this.isPausedForBackground = false;
        void this.connect();
      });

      window.addEventListener('pagehide', (event: PageTransitionEvent) => {
        this.flushTicks();
        if (!event.persisted && !this.isDestroyed) {
          this.closeEventSource();
        }
      });

      window.addEventListener('pageshow', (event: PageTransitionEvent) => {
        if (
          event.persisted &&
          !this.isDestroyed &&
          this.currentStatus !== 'no-token' &&
          isBrowserOnline() &&
          isTabVisible() &&
          !this.isConnected()
        ) {
          this.isPausedForBackground = false;
          this.reconnectAttempts = 0;
          void this.connect();
        }
      });
    }
  }

  private closeEventSource(): void {
    this.stopStaleWatchdog();
    this.connectedSince = 0;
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
      this.isPausedForBackground ||
      !isBrowserOnline()
    ) {
      return;
    }
    if (this.currentStatus === 'no-token') return;

    // TanStack / CCXT Pro pattern: defer reconnect loops while tab is hidden
    if (!isTabVisible()) {
      this.clearBackgroundPauseTimer();
      this.isPausedForBackground = true;
      this.setStatus('disconnected', 'Stream paused while tab is inactive');
      return;
    }

    const jitter = Math.floor(Math.random() * 600);
    const delay = Math.min(
      RECONNECT_MAX_MS,
      Math.round(RECONNECT_BASE_MS * Math.pow(1.5, this.reconnectAttempts)) +
        jitter
    );
    this.reconnectAttempts += 1;
    this.totalReconnects += 1;

    this.reconnectTimeout = globalThis.setTimeout(() => {
      this.reconnectTimeout = null;
      if (!this.isDestroyed && isBrowserOnline()) {
        if (!isTabVisible()) {
          this.isPausedForBackground = true;
          this.setStatus('disconnected', 'Stream paused while tab is inactive');
          return;
        }
        void this.connect();
      }
    }, delay);
  }

  public async connect(): Promise<boolean> {
    if (this.isConnecting || this.isDestroyed) return false;
    if (!isBrowserOnline()) {
      this.setStatus('disconnected', 'Network offline — waiting to reconnect');
      return false;
    }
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
    this.clearReconnectTimer();

    this.closeEventSource();
    this.setStatus('connecting', null);

    try {
      const streamUrl = buildApiUrl(API_ENDPOINTS.STREAM);
      const stream = new EventSource(streamUrl);
      this.sse = stream;

      stream.onopen = () => {
        if (this.isDestroyed || this.sse !== stream) return;
        this.reconnectAttempts = 0;
        this.connectedSince = Date.now();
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
            this.notifyTick(now, validQuoteCount);
            this.queueTicks(batch);
          }
        } catch {
          // Ignore malformed JSON frame cleanly without dropping the live stream
        }
      };

      stream.onerror = () => {
        if (this.isDestroyed || this.sse !== stream) return;
        this.closeEventSource();
        this.setStatus(
          'disconnected',
          isBrowserOnline()
            ? 'Live feed reconnecting...'
            : 'Network offline — waiting to reconnect'
        );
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
    this.clearReconnectTimer();

    if (this.flushTimer !== null) {
      globalThis.clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    this.stopStaleWatchdog();
    this.closeEventSource();
    this.pendingTicksMap.clear();
    this.reconnectAttempts = 0;
    this.setStatus('disconnected', 'Stream closed by client');
  }
}

export const sseStream = new SseStreamService();