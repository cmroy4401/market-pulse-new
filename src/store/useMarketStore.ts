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

export interface ActiveChart {
  symbol: string;
  title?: string;
  price?: string | number | null;
  change?: string | number | null;
  changePercent?: string | number | null;
}

export type MarketSource = 'real' | 'disconnected';
export type ConnectionStatus = 'connected' | 'connecting' | 'disconnected' | 'error' | 'no-token';

interface MarketState {
  // State
  settings: UpstoxSettings;
  quotes: Record<string, Quote>;
  focus: string;
  source: MarketSource;

  // Diagnostics & Status
  connectionStatus: ConnectionStatus;
  connectionError: string | null;
  lastTickAt: number | null;

  // Global Active TradingView Chart
  activeChart: ActiveChart | null;

  // Actions
  setSettings: (newSettings: Partial<UpstoxSettings>) => void;
  clearSettings: () => void;
  setFocus: (symbol: string) => void;
  updateQuote: (symbol: string, quote: Quote) => void;
  updateBatchQuotes: (quotes: Record<string, Quote>) => void;
  setConnectionStatus: (status: ConnectionStatus, error?: string | null) => void;
  setLastTickAt: (time: number) => void;

  // Chart Actions
  openChart: (chart: ActiveChart) => void;
  closeChart: () => void;
}

// .env se token check
const envToken = import.meta.env.VITE_UPSTOX_ACCESS_TOKEN || null;

// Dynamic domain auto-detect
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
      quotes: {},
      focus: 'NIFTY',
      source: envToken ? 'real' : 'disconnected',

      connectionStatus: envToken ? 'connecting' : 'no-token',
      connectionError: envToken ? null : 'Access token missing in .env or settings',
      lastTickAt: null,
      activeChart: null,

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
          connectionStatus: 'no-token',
          connectionError: 'Settings cleared',
        })),

      setFocus: (symbol) =>
        set(() => ({
          focus: symbol.toUpperCase(),
        })),

      updateQuote: (symbol, quote) =>
        set((state) => ({
          quotes: {
            ...state.quotes,
            [symbol]: quote,
          },
          lastTickAt: Date.now(),
        })),

      updateBatchQuotes: (newQuotes) =>
        set((state) => ({
          quotes: {
            ...state.quotes,
            ...newQuotes,
          },
          lastTickAt: Date.now(),
        })),

      setConnectionStatus: (status, error = null) =>
        set(() => ({
          connectionStatus: status,
          connectionError: error,
          source: status === 'connected' ? 'real' : 'disconnected',
        })),

      setLastTickAt: (time) =>
        set(() => ({
          lastTickAt: time,
        })),

      openChart: (chart) =>
        set(() => ({
          activeChart: chart,
        })),

      closeChart: () =>
        set(() => ({
          activeChart: null,
        })),
    }),
    {
      name: 'stockpulse-market-settings',
      // Settings + last known quotes persist (market close ke baad bhi last price dikhe)
      partialize: (state) => ({
        settings: state.settings,
        quotes: state.quotes,
        lastTickAt: state.lastTickAt,
      }),
    }
  )
);

export const useQuote = (symbol: string) =>
  useMarketStore((state) => state.quotes[symbol]);
