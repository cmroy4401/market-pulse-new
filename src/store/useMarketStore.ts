import { create } from 'zustand';
import { persist } from 'zustand/middleware';

// Types definition (Direct Upstox WebSocket Format)
export interface UpstoxSettings {
  clientId: string;
  clientSecret: string;
  accessToken: string | null;
  redirectUri: string;
  connectedAt: number | null;
}

export interface Quote {
  symbol: string;
  ltp: number;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  changePct: number;
  volume: number;
}

export type MarketSource = 'real' | 'disconnected';

interface MarketState {
  // State
  settings: UpstoxSettings;
  quotes: Record<string, Quote>; // Bilkul empty rahega jab tak real tick na aaye
  focus: string;
  source: MarketSource;

  // Actions
  setSettings: (newSettings: Partial<UpstoxSettings>) => void;
  clearSettings: () => void;
  setFocus: (symbol: string) => void;
  updateQuote: (symbol: string, quote: Quote) => void;
  updateBatchQuotes: (quotes: Record<string, Quote>) => void;
}

// .env se 1-Year analytical token check
const envToken = import.meta.env.VITE_UPSTOX_ACCESS_TOKEN || null;

// Dynamic Cloudflare domain auto-detect
const getRedirectUri = (): string => {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/callback`;
  }
  return '';
};

const DEFAULT_SETTINGS: UpstoxSettings = {
  clientId: '',
  clientSecret: '',
  accessToken: envToken,
  redirectUri: getRedirectUri(),
  connectedAt: envToken ? Date.now() : null,
};

export const useMarketStore = create<MarketState>()(
  persist(
    (set) => ({
      settings: DEFAULT_SETTINGS,
      quotes: {}, // ZERO FAKE DATA: Khali object, koi fake number nahi
      focus: 'NIFTY',
      source: envToken ? 'real' : 'disconnected',

      setSettings: (newSettings) =>
        set((state) => ({
          settings: { ...state.settings, ...newSettings },
        })),

      clearSettings: () =>
        set(() => ({
          settings: {
            ...DEFAULT_SETTINGS,
            redirectUri: getRedirectUri(),
          },
        })),

      setFocus: (symbol) =>
        set(() => ({
          focus: symbol.toUpperCase(),
        })),

      // Single real tick aane par update
      updateQuote: (symbol, quote) =>
        set((state) => ({
          quotes: {
            ...state.quotes,
            [symbol]: quote,
          },
        })),

      // Batch WebSocket ticks aane par bulk update
      updateBatchQuotes: (newQuotes) =>
        set((state) => ({
          quotes: {
            ...state.quotes,
            ...newQuotes,
          },
        })),
    }),
    {
      name: 'stockpulse-market-settings',
      // Sirf settings persist hongi
      partialize: (state) => ({
        settings: state.settings,
      }),
    }
  )
);

// High-speed micro-selector: Single stock read karne ke liye
export const useQuote = (symbol: string) =>
  useMarketStore((state) => state.quotes[symbol]);
