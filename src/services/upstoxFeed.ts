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
    if (!BACKEND_URL) return false;

    try {
      useMarketStore.getState().setConnectionStatus('connecting', null);

      const statusRes = await fetch(`${BACKEND_URL}/api/status`, { signal: AbortSignal.timeout(60_000) });
      if (!statusRes.ok) {
        this.backendFailReason = `Backend status HTTP ${statusRes.status}`;
        return false;
      }

      const quotesRes = await fetch(`${BACKEND_URL}/api/quotes`, { signal: AbortSignal.timeout(6000) });
      if (quotesRes.ok) {
        const json = await quotesRes.json();
        if (json?.quotes && Object.keys(json.quotes).length > 0) {
          this.emitQuotes(json.quotes);
        }
      }

      await this.fetchBackendAtmPremiums();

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
            this.emitQuotes(data);
          }
        } catch {
          // ignore malformed tick
        }
      };

      this.sse.onerror = () => {
        console.warn('[UpstoxFeed] Backend SSE stream disconnected. Reconnecting...');
        if (!this.isDestroyed) {
          useMarketStore.getState().setConnectionStatus('disconnected', 'Backend stream reconnecting');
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
      const res = await fetch(`${BACKEND_URL}/api/options/atm`, { signal: AbortSignal.timeout(5000) });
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
    this.isDestroyed = false;

    if (!BACKEND_URL) {
      useMarketStore
        .getState()
        .setConnectionStatus('error', 'Backend URL set nahi hai. .env me VITE_API_BASE daalein.');
      return;
    }

    const ok = await this.connectToBackend();
    if (ok) return;

    this.isBackendMode = false;
    if (this.isDestroyed) return;
    useMarketStore
      .getState()
      .setConnectionStatus(
        'connecting',
        `Backend se connect nahi ho paya (${this.backendFailReason || 'unknown'}). Dobara try ho raha hai...`
      );
    this.scheduleReconnect();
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
  }
}

export const upstoxFeed = new UpstoxLiveFeedEngine();