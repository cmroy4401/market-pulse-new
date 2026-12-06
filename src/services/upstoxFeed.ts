// src/services/upstoxFeed.ts
import { useMarketStore } from '../store/useMarketStore';
import type { Quote } from '../types/market.types';

if (typeof window !== 'undefined') {
  (window as any).useMarketStore = useMarketStore;
}

const BACKEND_URL = (
  import.meta.env.VITE_API_BASE ||
  import.meta.env.VITE_BACKEND_URL ||
  (typeof window !== 'undefined' && window.location.hostname === 'localhost' ? 'http://localhost:8787' : '')
).replace(/\/+$/, '');

const apiUrl = (path: string) => `${BACKEND_URL}${path}`;

export interface AtmOptionPremium {
  strike: number;
  expiry: number;
  ceKey: string;
  peKey: string;
  ceLtp: number;
  peLtp: number;
  updatedAt: number;
}

type QuoteBatchListener = (batch: Record<string, Quote>) => void;

class UpstoxLiveFeedEngine {
  private sse: EventSource | null = null;
  private reconnectTimeout: number | null = null;
  private isDestroyed: boolean = false;
  private isBackendMode: boolean = false;
  private isConnecting: boolean = false;
  private backendFailReason: string = '';

  private atmPremiumBySymbol: Map<string, AtmOptionPremium> = new Map();
  private atmPollTimer: number | null = null;
  private quoteListeners: Set<QuoteBatchListener> = new Set();

  public getAtmPremium(symbol: string): AtmOptionPremium | null {
    return this.atmPremiumBySymbol.get(symbol.toUpperCase()) || null;
  }

  /** Background services (jaise signalEngine) yahan subscribe kar sakti hain — bina circular import ke */
  public onQuotes(listener: QuoteBatchListener): () => void {
    this.quoteListeners.add(listener);
    return () => {
      this.quoteListeners.delete(listener);
    };
  }

  private emitQuotes(batch: Record<string, Quote>) {
    if (!batch || Object.keys(batch).length === 0) return;
    useMarketStore.getState().updateBatchQuotes(batch);
    this.quoteListeners.forEach((fn) => {
      try {
        fn(batch);
      } catch (e) {
        console.warn('[UpstoxFeed] quote listener error:', e);
      }
    });
  }

  private async connectToBackend(): Promise<boolean> {
    try {
      useMarketStore.getState().setConnectionStatus('connecting', null);

      const statusRes = await fetch(apiUrl('/api/status'), { signal: AbortSignal.timeout(60_000) });
      if (!statusRes.ok) {
        this.backendFailReason = `Backend status HTTP ${statusRes.status}`;
        return false;
      }
      if (this.isDestroyed) return false;

      const quotesRes = await fetch(apiUrl('/api/quotes'), { signal: AbortSignal.timeout(6000) });
      if (quotesRes.ok) {
        const json = await quotesRes.json();
        if (json?.quotes && Object.keys(json.quotes).length > 0) {
          this.emitQuotes(json.quotes);
        }
      }
      if (this.isDestroyed) return false;

      await this.fetchBackendAtmPremiums();
      if (this.isDestroyed) return false;

      if (this.sse) {
        this.sse.close();
        this.sse = null;
      }

      const stream = new EventSource(apiUrl('/api/stream'));
      this.sse = stream;

      stream.onopen = () => {
        console.log('[UpstoxFeed] Connected to Market Pulse Backend at', BACKEND_URL || window.location.origin);
        this.isBackendMode = true;
        useMarketStore.getState().setConnectionStatus('connected', null);
      };

      stream.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data?.type === 'connected') return;
          if (data && typeof data === 'object') {
            this.emitQuotes(data);
          }
        } catch {
          // ignore malformed tick
        }
      };

      stream.onerror = () => {
        if (this.isDestroyed) return;
        const closed = stream.readyState === EventSource.CLOSED;
        console.warn(
          closed
            ? '[UpstoxFeed] Backend SSE stream closed. Scheduling reconnect...'
            : '[UpstoxFeed] Backend SSE stream disconnected. Reconnecting...'
        );
        useMarketStore.getState().setConnectionStatus('disconnected', 'Backend stream reconnecting');
        if (closed) {
          stream.close();
          if (this.sse === stream) this.sse = null;
          this.isBackendMode = false;
          this.scheduleReconnect();
        }
      };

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
      const res = await fetch(apiUrl('/api/options/atm'), { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return;
      const json = await res.json();
      if (json?.premiums) {
        for (const [sym, prem] of Object.entries(json.premiums)) {
          this.atmPremiumBySymbol.set(sym.toUpperCase(), prem as AtmOptionPremium);
        }
      }
    } catch {
      // ignore
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimeout !== null || this.isDestroyed) return;
    this.reconnectTimeout = window.setTimeout(() => {
      this.reconnectTimeout = null;
      void this.connect();
    }, 5000);
  }

  public async connect() {
    if (this.isConnecting) return;
    this.isDestroyed = false;
    this.isConnecting = true;
    if (this.reconnectTimeout !== null) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    try {
      const ok = await this.connectToBackend();
      if (ok || this.isDestroyed) return;

      this.isBackendMode = false;
      useMarketStore
        .getState()
        .setConnectionStatus(
          'connecting',
          `Backend se connect nahi ho paya (${this.backendFailReason || 'unknown'}). Dobara try ho raha hai...`
        );
      this.scheduleReconnect();
    } finally {
      this.isConnecting = false;
    }
  }

  public start() {
    void this.connect();
  }

  public disconnect() {
    this.isDestroyed = true;
    if (this.reconnectTimeout !== null) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    if (this.atmPollTimer !== null) {
      clearInterval(this.atmPollTimer);
      this.atmPollTimer = null;
    }
    if (this.sse) {
      this.sse.close();
      this.sse = null;
    }
    this.isBackendMode = false;
  }
}

export const upstoxFeed = new UpstoxLiveFeedEngine();