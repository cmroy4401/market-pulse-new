import { useMarketStore } from '../store/useMarketStore';

if (typeof window !== 'undefined') {
  (window as any).useMarketStore = useMarketStore;
}

// Backend Server URL (Vite env / fallback to localhost:8787 in local dev)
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

class UpstoxLiveFeedEngine {
  private sse: EventSource | null = null;
  private reconnectTimeout: number | null = null;
  private isDestroyed: boolean = false;
  private isBackendMode: boolean = false;
  private backendFailReason: string = '';

  private atmPremiumBySymbol: Map<string, AtmOptionPremium> = new Map();
  private atmPollTimer: number | null = null;

  public getAtmPremium(symbol: string): AtmOptionPremium | null {
    return this.atmPremiumBySymbol.get(symbol.toUpperCase()) || null;
  }

  // ------------------------------------------------------------------------
  // 1. PRIMARY: BACKEND SERVER CONNECTION (SSE + REST)
  // ------------------------------------------------------------------------
  private async connectToBackend(): Promise<boolean> {
    if (!BACKEND_URL) return false;

    try {
      useMarketStore.getState().setConnectionStatus('connecting', null);

      // A. Verify backend is reachable
      // Render free plan sleep se jaagne me 30-60s leta hai, isliye lamba timeout
      const statusRes = await fetch(`${BACKEND_URL}/api/status`, { signal: AbortSignal.timeout(60_000) });
      if (!statusRes.ok) {
        this.backendFailReason = `Backend status HTTP ${statusRes.status}`;
        return false;
      }

      // B. Fetch initial quotes snapshot
      const quotesRes = await fetch(`${BACKEND_URL}/api/quotes`, { signal: AbortSignal.timeout(6000) });
      if (quotesRes.ok) {
        const json = await quotesRes.json();
        if (json?.quotes && Object.keys(json.quotes).length > 0) {
          useMarketStore.getState().updateBatchQuotes(json.quotes);
        }
      }

      // C. Fetch initial ATM premiums
      await this.fetchBackendAtmPremiums();

      // D. Connect to Real-time Server-Sent Events (SSE) stream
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
            useMarketStore.getState().updateBatchQuotes(data);
          }
        } catch {}
      };

      this.sse.onerror = () => {
        console.warn('[UpstoxFeed] Backend SSE stream disconnected. Reconnecting...');
        if (!this.isDestroyed) {
          useMarketStore.getState().setConnectionStatus('disconnected', 'Backend stream reconnecting');
        }
      };

      // Periodic ATM premiums poll from backend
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
    } catch {}
  }

  // ------------------------------------------------------------------------
  // 2. RECONNECT (backend na mile to 5 sec baad dobara)
  // ------------------------------------------------------------------------
  private scheduleReconnect() {
    if (this.reconnectTimeout !== null || this.isDestroyed) return;
    this.reconnectTimeout = window.setTimeout(() => {
      this.reconnectTimeout = null;
      void this.connect();
    }, 5000);
  }

  // ------------------------------------------------------------------------
  // 3. LIFECYCLE
  // ------------------------------------------------------------------------
  public async connect() {
    this.isDestroyed = false;

    if (!BACKEND_URL) {
      useMarketStore
        .getState()
        .setConnectionStatus('error', 'Backend URL set nahi hai. Cloudflare me VITE_API_BASE (Render URL) daalein.');
      return;
    }

    // Data sirf backend (Render) se aata hai; browser se Upstox ko koi seedha connection nahi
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
