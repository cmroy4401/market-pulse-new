import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { sectorWatchlist } from '../data/sectorsData';

// Types definition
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

export type MarketSource = 'demo' | 'upstox';

interface MarketState {
  // State
  settings: UpstoxSettings;
  quotes: Record<string, Quote>;
  focus: string;
  source: MarketSource;

  // Actions
  setSettings: (newSettings: Partial<UpstoxSettings>) => void;
  clearSettings: () => void;
  setFocus: (symbol: string) => void;
  setSource: (source: MarketSource) => void;
  updateQuotes: (quotes: Record<string, Quote>) => void;
}

// 1-Year token check (.env se)
const envToken = import.meta.env.VITE_UPSTOX_ACCESS_TOKEN || null;

// Live Cloudflare / Production domain auto-detect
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

// 232 stocks ke liye realistic demo quotes
const generateInitialQuotes = (): Record<string, Quote> => {
  const initialQuotes: Record<string, Quote> = {};
  
  sectorWatchlist.forEach((sector) => {
    sector.stocks.forEach((stock) => {
      const base = 250 + Math.abs(stock.symbol.charCodeAt(0) * 25);
      const changePct = Number(((Math.sin(stock.symbol.length * 7) * 2.4)).toFixed(2));
      const ltp = Number((base * (1 + changePct / 100)).toFixed(2));
      
      initialQuotes[stock.symbol] = {
        symbol: stock.symbol,
        ltp,
        open: Number((base * 0.998).toFixed(2)),
        high: Number((Math.max(base, ltp) * 1.012).toFixed(2)),
        low: Number((Math.min(base, ltp) * 0.988).toFixed(2)),
        prevClose: base,
        changePct,
        volume: 350000 + Math.floor(Math.abs(Math.sin(stock.symbol.length) * 500000)),
      };
    });
  });

  return initialQuotes;
};

export const useMarketStore = create<MarketState>()(
  persist(
    (set) => ({
      settings: DEFAULT_SETTINGS,
      quotes: generateInitialQuotes(),
      focus: 'NIFTY',
      source: envToken ? 'upstox' : 'demo',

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

      setSource: (source) =>
        set(() => ({
          source,
        })),

      updateQuotes: (newQuotes) =>
        set((state) => ({
          quotes: { ...state.quotes, ...newQuotes },
        })),
    }),
    {
      name: 'stockpulse-market-settings',
      // Sirf Upstox settings persist hongi (Zero lag & Fast reload)
      partialize: (state) => ({
        settings: state.settings,
      }),
    }
  )
);

// High-speed micro-selector hook: Sirf required single stock re-render hoga
export const useQuote = (symbol: string) =>
  useMarketStore((state) => state.quotes[symbol]);
