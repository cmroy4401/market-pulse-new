// src/services/upstoxFeed.ts
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { useMarketStore } from '../store/useMarketStore';
import type { Quote } from '../types/market.types';

if (typeof window !== 'undefined' && import.meta.env.DEV) {
  (window as any).useMarketStore = useMarketStore;
}

const TICK_FLUSH_MS = 300;
const STALE_AFTER_MS = 60_000;
const RECONNECT_BASE_MS = 2_000;
const RECONNECT_MAX_MS = 30_000;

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

/**
 * Synthesizes live sector index quotes (NIFTY_PVT_BANK, NIFTY_AUTO, NIFTY_IT, etc.)
 * from their live constituent stocks whenever the backend does not send direct sector ticks.
 */
function synthesizeSectorIndexQuotes(allQuotes: Record<string, Quote>): Record<string, Quote> {
  const sectorQuotes: Record<string, Quote> = {};

  for (const sector of INITIAL_SECTORS_DATA) {
    if (!sector.indexSymbol) continue;

    let sumPct = 0;
    let sumLtp = 0;
    let sumPrev = 0;
    let sumOpen = 0;
    let sumHigh = 0;
    let sumLow = 0;
    let sumVol = 0;
    let liveCount = 0;

    for (const st of sector.stocks) {
      const q = allQuotes[st.symbol] || allQuotes[st.symbol.toUpperCase()];
      if (q && q.ltp > 0) {
        liveCount++;
        sumPct += q.changePct ?? 0;
        sumLtp += q.ltp;
        sumPrev += q.prevClose > 0 ? q.prevClose : q.ltp;
        sumOpen += q.open > 0 ? q.open : q.ltp;
        sumHigh += q.high > 0 ? q.high : q.ltp;
        sumLow += q.low > 0 ? q.low : q.ltp;
        sumVol += q.volume || 0;
      }
    }

    if (liveCount > 0) {
      const avgPct = Number((sumPct / liveCount).toFixed(2));
      const avgLtp = Number((sumLtp / liveCount).toFixed(2));
      const avgPrev = Number((sumPrev / liveCount).toFixed(2));
      sectorQuotes[sector.indexSymbol] = {
        symbol: sector.indexSymbol,
        ltp: avgLtp,
        prevClose: avgPrev,
        open: Number((sumOpen / liveCount).toFixed(2)),
        high: Number((sumHigh / liveCount).toFixed(2)),
        low: Number((sumLow / liveCount).toFixed(2)),
        changePct: avgPct,
        volume: sumVol,
        buildup: avgPct > 0.15 ? 'Long Buildup' : avgPct < -0.15 ? 'Short Buildup' : 'Neutral',
      };
    }
  }

  return sectorQuotes;
}

class UpstoxLiveFeedEngine {
  private sse: EventSource | null = null;
  private reconnectTimeout: number | null = null;
  private isDestroyed: boolean = false;
  private isBackendMode: boolean = false;
  private isConnecting: boolean = false;
  private backendFailReason: string = '';
  private reconnectAttempts: number = 0;

  private pendingTicks: Record<string, Quote> = {};
  private flushTimer: number | null = null;
  private lastMessageAt: number = 0;
  private staleTimer: number | null = null;

  private atmPremiumBySymbol: Map<string, AtmOptionPremium> = new Map();
  private atmPollTimer: number | null = null;
  private quoteListeners: Set<QuoteBatchListener> = new Set();

  public getAtmPremium(symbol: string): AtmOptionPremium | null {
    return this.atmPremiumBySymbol.get(symbol.toUpperCase()) || null;
  }

  public onQuotes(listener: QuoteBatchListener): () => void {
    this.quoteListeners.add(listener);
    return () => {
      this.quoteListeners.delete(listener);
    };
  }

  private emitQuotes(batch: Record<string, Quote>, immediate = false) {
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

    const currentQuotes = useMarketStore.getState().quotes;
    const combined = { ...currentQuotes, ...batch };
    const sectorBatch = synthesizeSectorIndexQuotes(combined);
    const fullBatch = { ...batch, ...sectorBatch };

    useMarketStore.getState().updateBatchQuotes(fullBatch);
    this.quoteListeners.forEach((fn) => {
      try {
        fn(fullBatch);
      } catch (e) {
        console.warn('[UpstoxFeed] quote listener error:', e);
      }
    });
  }

  private startStaleWatchdog() {
    this.stopStaleWatchdog();
    this.lastMessageAt = Date.now();
    this.staleTimer = window.setInterval(() => {
      if (this.isDestroyed || !this.sse) return;
      if (Date.now() - this.lastMessageAt > STALE_AFTER_MS) {
        console.warn('[UpstoxFeed] Stream stale (koi message nahi aaya). Reconnecting...');
        this.sse.close();
        this.sse = null;
        this.isBackendMode = false;
        useMarketStore.getState().setConnectionStatus('disconnected', 'Backend stream stale, reconnecting');
        this.stopStaleWatchdog();
        this.scheduleReconnect();
      }
    }, 10_000);
  }

  private stopStaleWatchdog() {
    if (this.staleTimer !== null) {
      clearInterval(this.staleTimer);
      this.staleTimer = null;
    }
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
          this.emitQuotes(json.quotes, true);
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
        this.reconnectAttempts = 0;
        this.startStaleWatchdog();
        useMarketStore.getState().setConnectionStatus('connected', null);
      };

      stream.onmessage = (event) => {
        this.lastMessageAt = Date.now();
        try {
          const data = JSON.parse(event.data);
          if (data?.type === 'connected' || data?.type === 'ping') return;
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
        useMarketStore.getState().setConnectionStatus('disconnected', 'Backend stream reconnecting');
        if (closed) {
          stream.close();
          if (this.sse === stream) this.sse = null;
          this.isBackendMode = false;
          this.stopStaleWatchdog();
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
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** this.reconnectAttempts);
    this.reconnectAttempts += 1;
    this.reconnectTimeout = window.setTimeout(() => {
      this.reconnectTimeout = null;
      void this.connect();
    }, delay);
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
    this.stopStaleWatchdog();
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.pendingTicks = {};
    this.reconnectAttempts = 0;
    if (this.sse) {
      this.sse.close();
      this.sse = null;
    }
    this.isBackendMode = false;
  }
}

export const upstoxFeed = new UpstoxLiveFeedEngine();