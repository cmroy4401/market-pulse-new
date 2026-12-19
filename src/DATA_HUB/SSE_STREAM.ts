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
import { isMarketSessionTime } from '../SHARED_LIB/SESSION';

export type QuoteBatchHandler = (
  batch: Record<string, Quote>
) => void;

export type StatusChangeHandler = (
  status: ConnectionStatus,
  error: string | null
) => void;

export type TickTimestampHandler = (
  timestamp: number
) => void;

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
const BACKGROUND_PAUSE_MS = 180_000;

class SseStreamService {
  private sse: EventSource | null = null;

  private destroyed = true;
  private connecting = false;

  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  private backgroundTimer: ReturnType<typeof setTimeout> | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  private paused = false;
  private attempts = 0;
  private reconnects = 0;
  private ticks = 0;

  private connectedSince = 0;
  private lastMessageAt = 0;
  private lastQuoteTickAt = 0;

  private status: ConnectionStatus = 'disconnected';
  private error: string | null = null;

  private pending = new Map<string, Quote>();

  private quoteListeners = new Set<QuoteBatchHandler>();
  private statusListeners = new Set<StatusChangeHandler>();
  private tickListeners = new Set<TickTimestampHandler>();

  private sessionPredicate: SessionActivePredicate =
    isMarketSessionTime;

  constructor() {
    this.attachEnvironmentListeners();
  }

  public setSessionActivePredicate(
    predicate: SessionActivePredicate
  ): void {
    this.sessionPredicate = predicate;
  }

  public getStatus(): ConnectionStatus {
    return this.status;
  }

  public getLastError(): string | null {
    return this.error;
  }

  public getLastMessageAt(): number {
    return this.lastMessageAt;
  }

  public getReconnectAttempts(): number {
    return this.attempts;
  }

  public isConnected(): boolean {
    return (
      typeof EventSource !== 'undefined' &&
      this.status === 'connected' &&
      this.sse !== null &&
      this.sse.readyState === EventSource.OPEN
    );
  }

  public getConnectionStats(): SseConnectionStats {
    return {
      status: this.status,
      lastError: this.error,
      isConnected: this.isConnected(),
      isPausedForBackground: this.paused,
      reconnectAttempts: this.attempts,
      totalReconnects: this.reconnects,
      totalTicksReceived: this.ticks,
      connectedSince: this.connectedSince,
      lastMessageAt: this.lastMessageAt,
      lastQuoteTickAt: this.lastQuoteTickAt,
      pendingTickCount: this.pending.size,
    };
  }

  public onQuotes(fn: QuoteBatchHandler): () => void {
    this.quoteListeners.add(fn);

    return () => {
      this.quoteListeners.delete(fn);
    };
  }

  public onStatusChange(
    fn: StatusChangeHandler
  ): () => void {
    this.statusListeners.add(fn);

    try {
      fn(this.status, this.error);
    } catch {
      // Isolate subscriber errors.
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
        // Isolate subscriber errors.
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
    if (
      this.status === status &&
      this.error === error
    ) {
      return;
    }

    this.status = status;
    this.error = error;

    for (const fn of this.statusListeners) {
      try {
        fn(status, error);
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  public queueTicks(
    batch: Record<string, Quote>,
    immediate = false
  ): void {
    if (!batch) return;

    for (const [symbol, quote] of Object.entries(batch)) {
      if (
        !quote ||
        !Number.isFinite(quote.ltp) ||
        quote.ltp <= 0
      ) {
        continue;
      }

      this.pending.set(symbol, quote);

      // Update both display roles on every incoming update.
      if (symbol === 'FINNIFTY') {
        this.pending.set('NIFTY_FIN_SERVICE', {
          ...quote,
          symbol: 'NIFTY_FIN_SERVICE',
        });
      }

      if (symbol === 'NIFTY_FIN_SERVICE') {
        this.pending.set('FINNIFTY', {
          ...quote,
          symbol: 'FINNIFTY',
        });
      }
    }

    if (!this.pending.size) {
      return;
    }

    if (
      immediate ||
      this.pending.size >= BURST_FLUSH_THRESHOLD
    ) {
      this.flushTicks();
      return;
    }

    if (this.flushTimer === null) {
      this.flushTimer = setTimeout(
        () => this.flushTicks(),
        TICK_FLUSH_MS
      );
    }
  }

  private flushTicks(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    if (!this.pending.size) {
      return;
    }

    const batch: Record<string, Quote> =
      Object.fromEntries(this.pending);

    this.pending.clear();

    for (const fn of this.quoteListeners) {
      try {
        fn(batch);
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  private notifyTick(
    timestamp: number,
    count: number
  ): void {
    this.lastQuoteTickAt = timestamp;
    this.ticks += count;

    for (const fn of this.tickListeners) {
      try {
        fn(timestamp);
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  private clearReconnect(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearBackground(): void {
    if (this.backgroundTimer !== null) {
      clearTimeout(this.backgroundTimer);
      this.backgroundTimer = null;
    }
  }

  private stopWatchdog(): void {
    if (this.watchdog !== null) {
      clearInterval(this.watchdog);
      this.watchdog = null;
    }
  }

  private closeSource(): void {
    this.stopWatchdog();
    this.connectedSince = 0;

    if (this.sse) {
      const old = this.sse;
      this.sse = null;

      old.onopen = null;
      old.onmessage = null;
      old.onerror = null;
      old.close();
    }
  }

  private startWatchdog(): void {
    this.stopWatchdog();
    this.lastMessageAt = Date.now();

    this.watchdog = setInterval(() => {
      if (
        this.destroyed ||
        !this.sse ||
        !isTabVisible() ||
        !isBrowserOnline()
      ) {
        return;
      }

      const now = Date.now();

      let active = false;

      try {
        active = this.sessionPredicate(now);
      } catch {
        return;
      }

      if (!active) {
        return;
      }

      const silent =
        now - this.lastMessageAt >
        SOCKET_STALE_AFTER_MS;

      const lastQuote =
        this.lastQuoteTickAt >= this.connectedSince
          ? this.lastQuoteTickAt
          : this.connectedSince;

      const quoteStale =
        lastQuote > 0 &&
        now - lastQuote > QUOTE_STALE_AFTER_MS;

      if (silent || quoteStale) {
        this.closeSource();

        this.setStatus(
          'disconnected',
          quoteStale && !silent
            ? 'Live market ticks stalled; reconnecting'
            : 'Live feed stalled; reconnecting'
        );

        this.scheduleReconnect();
      }
    }, WATCHDOG_POLL_MS);
  }

  private scheduleReconnect(): void {
    if (
      this.reconnectTimer !== null ||
      this.destroyed ||
      this.paused ||
      !isBrowserOnline() ||
      this.status === 'no-token'
    ) {
      return;
    }

    if (!isTabVisible()) {
      this.clearBackground();
      this.paused = true;

      this.setStatus(
        'disconnected',
        'Stream paused while tab is inactive'
      );

      return;
    }

    const delay = Math.min(
      RECONNECT_MAX_MS,
      Math.round(
        RECONNECT_BASE_MS *
          Math.pow(1.5, Math.min(this.attempts, 32))
      ) + Math.floor(Math.random() * 600)
    );

    this.attempts += 1;
    this.reconnects += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;

      if (this.destroyed || !isBrowserOnline()) {
        return;
      }

      if (!isTabVisible()) {
        this.paused = true;

        this.setStatus(
          'disconnected',
          'Stream paused while tab is inactive'
        );

        return;
      }

      void this.connect();
    }, delay);
  }

  private attachEnvironmentListeners(): void {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          this.flushTicks();

          if (
            !this.destroyed &&
            this.isConnected() &&
            this.backgroundTimer === null
          ) {
            this.backgroundTimer = setTimeout(() => {
              this.backgroundTimer = null;

              if (
                !this.destroyed &&
                document.visibilityState === 'hidden' &&
                this.isConnected()
              ) {
                this.paused = true;
                this.clearReconnect();
                this.closeSource();

                this.setStatus(
                  'disconnected',
                  'Stream paused while tab is inactive'
                );
              }
            }, BACKGROUND_PAUSE_MS);
          }

          return;
        }

        this.clearBackground();

        if (
          this.destroyed ||
          this.status === 'no-token' ||
          !isBrowserOnline()
        ) {
          return;
        }

        const now = Date.now();

        let active = false;

        try {
          active = this.sessionPredicate(now);
        } catch {
          // Do not make a stale decision on predicate failure.
        }

        const stale =
          active &&
          this.lastMessageAt > 0 &&
          now - this.lastMessageAt > SOCKET_STALE_AFTER_MS;

        if (
          this.paused ||
          !this.isConnected() ||
          stale
        ) {
          this.paused = false;
          this.clearReconnect();
          this.closeSource();
          void this.connect();
        }
      });
    }

    if (typeof window === 'undefined') {
      return;
    }

    window.addEventListener('offline', () => {
      this.flushTicks();
      this.clearReconnect();
      this.clearBackground();

      if (!this.destroyed) {
        this.closeSource();

        this.setStatus(
          'disconnected',
          'Network offline — stream paused'
        );
      }
    });

    window.addEventListener('online', () => {
      if (
        this.destroyed ||
        this.status === 'no-token' ||
        this.isConnected()
      ) {
        return;
      }

      if (!isTabVisible()) {
        this.paused = true;

        this.setStatus(
          'disconnected',
          'Stream paused while tab is inactive'
        );

        return;
      }

      this.paused = false;
      this.clearReconnect();
      void this.connect();
    });

    window.addEventListener('pagehide', () => {
      this.flushTicks();
      this.clearReconnect();
      this.clearBackground();

      if (!this.destroyed) {
        this.closeSource();
      }
    });

    window.addEventListener(
      'pageshow',
      (event: PageTransitionEvent) => {
        if (
          event.persisted &&
          !this.destroyed &&
          this.status !== 'no-token' &&
          isBrowserOnline() &&
          isTabVisible() &&
          !this.isConnected()
        ) {
          this.paused = false;
          this.clearReconnect();
          void this.connect();
        }
      }
    );
  }

  public async connect(): Promise<boolean> {
    if (this.connecting || this.destroyed) {
      return false;
    }

    if (!isBrowserOnline()) {
      this.setStatus(
        'disconnected',
        'Network offline — waiting to reconnect'
      );

      return false;
    }

    if (typeof EventSource === 'undefined') {
      this.setStatus(
        'error',
        'EventSource unavailable in this environment'
      );

      return false;
    }

    if (
      this.sse &&
      (
        this.sse.readyState === EventSource.OPEN ||
        this.sse.readyState === EventSource.CONNECTING
      )
    ) {
      return true;
    }

    this.connecting = true;
    this.paused = false;

    this.clearBackground();
    this.clearReconnect();
    this.closeSource();
    this.setStatus('connecting');

    try {
      const stream = new EventSource(
        buildApiUrl(API_ENDPOINTS.STREAM)
      );

      this.sse = stream;

      stream.onopen = () => {
        if (
          this.destroyed ||
          this.sse !== stream
        ) {
          return;
        }

        this.connectedSince = Date.now();
        this.setStatus('connected');
        this.startWatchdog();
      };

      stream.onmessage = (event: MessageEvent<string>) => {
        if (
          this.destroyed ||
          this.sse !== stream
        ) {
          return;
        }

        const now = Date.now();
        this.lastMessageAt = now;

        if (
          this.connectedSince &&
          now - this.connectedSince >= 30_000
        ) {
          this.attempts = 0;
        }

        try {
          const parsed: unknown = JSON.parse(event.data);

          if (
            !parsed ||
            typeof parsed !== 'object' ||
            Array.isArray(parsed)
          ) {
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

          if (
            data.type === 'no-token' ||
            data.error === 'no-token'
          ) {
            this.closeSource();

            this.setStatus(
              'no-token',
              typeof data.message === 'string'
                ? data.message
                : 'Upstox access token missing on backend'
            );

            return;
          }

          if (
            data.type === 'error' ||
            typeof data.error === 'string'
          ) {
            const message =
              typeof data.message === 'string' &&
              data.message.trim()
                ? data.message
                : typeof data.error === 'string' &&
                    data.error.trim()
                  ? data.error
                  : 'Stream error reported by server';

            this.setStatus('error', message);
            return;
          }

          const batch: Record<string, Quote> = {};
          let count = 0;

          if (
            typeof data.symbol === 'string' &&
            (
              typeof data.ltp === 'number' ||
              typeof data.last_price === 'number'
            )
          ) {
            const quote = sanitizeQuote(data, data.symbol);

            if (quote) {
              batch[quote.symbol] = quote;
              count += 1;
            }
          } else {
            for (const [key, raw] of Object.entries(data)) {
              if (raw && typeof raw === 'object') {
                const quote = sanitizeQuote(raw, key);

                if (quote) {
                  batch[quote.symbol] = quote;
                  count += 1;
                }
              }
            }
          }

          if (count) {
            this.setStatus('connected');
            this.notifyTick(now, count);
            this.queueTicks(batch);
          }
        } catch {
          // Invalid JSON frame: retain the connection.
        }
      };

      stream.onerror = () => {
        if (
          this.destroyed ||
          this.sse !== stream
        ) {
          return;
        }

        if (
          this.connectedSince &&
          Date.now() - this.connectedSince >= 30_000
        ) {
          this.attempts = 0;
        }

        this.closeSource();

        this.setStatus(
          'disconnected',
          isBrowserOnline()
            ? 'Live feed reconnecting...'
            : 'Network offline — waiting to reconnect'
        );

        this.scheduleReconnect();
      };

      return true;
    } catch (error) {
      this.closeSource();

      this.setStatus(
        'disconnected',
        error instanceof Error
          ? error.message
          : 'Failed to initialize EventSource'
      );

      this.scheduleReconnect();
      return false;
    } finally {
      this.connecting = false;
    }
  }

  public start(): void {
    this.destroyed = false;
    this.attempts = 0;
    this.paused = false;

    this.clearBackground();
    void this.connect();
  }

  public disconnect(): void {
    this.destroyed = true;
    this.paused = false;

    this.clearBackground();
    this.clearReconnect();

    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    this.closeSource();
    this.pending.clear();
    this.attempts = 0;

    this.setStatus(
      'disconnected',
      'Stream closed by client'
    );
  }
}

export const sseStream = new SseStreamService();