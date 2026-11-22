import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface UpstoxSettings {
  clientId: string;
  clientSecret: string;
  accessToken: string | null;
  redirectUri: string;
  connectedAt: number | null;
}

export type BuildupType =
  | 'Long Buildup'
  | 'Short Buildup'
  | 'Short Covering'
  | 'Long Unwinding'
  | 'Neutral';

export interface Quote {
  symbol: string;
  ltp: number;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  changePct: number;
  volume: number;
  vwap?: number;
  oi?: number;
  prevOi?: number;
  oiChangePct?: number;
  avgVolume?: number;
  volumeSurgeRatio?: number;
  buildup?: BuildupType;
}

export type MarketSource = 'real' | 'disconnected';
export type ConnectionStatus =
  | 'connected'
  | 'connecting'
  | 'disconnected'
  | 'error'
  | 'no-token';

export interface ActiveChartItem {
  name: string;
  symbol: string;
  exchange?: string;
  instrumentKey?: string;
  isIndex?: boolean;

}

export interface IndexModalItem {
  name: string;
  symbol: string;
  url: string;
}

interface MarketState {
  settings: UpstoxSettings;
  quotes: Record<string, Quote>;
  focus: string;
  source: MarketSource;

  connectionStatus: ConnectionStatus;
  connectionError: string | null;
  lastTickAt: number | null;

  activeChart: ActiveChartItem | null;
  indexModal: IndexModalItem | null;

  setSettings: (newSettings: Partial<UpstoxSettings>) => void;
  clearSettings: () => void;
  setFocus: (symbol: string) => void;
  updateQuote: (symbol: string, quote: Quote) => void;
  updateBatchQuotes: (quotes: Record<string, Quote>) => void;
  setConnectionStatus: (status: ConnectionStatus, error?: string | null) => void;
  setLastTickAt: (time: number) => void;
  openChart: (item: ActiveChartItem) => void;
  closeChart: () => void;
  openIndexModal: (item: IndexModalItem) => void;
  closeIndexModal: () => void;
}

// Token ab sirf backend (Render) me hai; browser ko token nahi milta
const envToken: string | null = null;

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
    (set, get) => ({
      settings: DEFAULT_SETTINGS,
      quotes: {},
      focus: 'NIFTY',
      source: envToken ? 'real' : 'disconnected',

      connectionStatus: 'connecting',
      connectionError: null,
      lastTickAt: null,

      activeChart: null,
      indexModal: null,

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

      openChart: (item) => {
        // Own NovaQuant chart — new tab only (TradingView removed)
        if (typeof window === 'undefined') return;
        const now = Date.now();
        if ((window as any).__lastChartOpen && now - (window as any).__lastChartOpen < 400) return;
        (window as any).__lastChartOpen = now;

        const raw = (item.symbol || '').toUpperCase().trim();
        const clean = raw
          .replace(/^(NSE|BSE):/, '')
          .replace(/^NSE_EQ\|/, '')
          .replace(/^NSE_INDEX\|/, '')
          .replace(/^BSE_INDEX\|/, '')
          .trim();

        const sym = encodeURIComponent(clean || item.symbol);
        const nm = encodeURIComponent(item.name || clean || item.symbol);
        const quotes = get().quotes;
        const q = quotes[clean] || quotes[raw] || quotes[item.symbol];
        const ltpParam = q?.ltp ? `&ltp=${encodeURIComponent(String(q.ltp))}` : '';
        const pcParam = q?.prevClose ? `&prevClose=${encodeURIComponent(String(q.prevClose))}` : '';
        const chgParam =
          q?.changePct != null ? `&chg=${encodeURIComponent(String(q.changePct))}` : '';

        const ownUrl = `?chart=${sym}&name=${nm}${ltpParam}${pcParam}${chgParam}`;
        window.open(ownUrl, '_blank', 'noopener,noreferrer');
      },

      closeChart: () =>
        set(() => ({
          activeChart: null,
        })),

      openIndexModal: (item) =>
        set(() => ({
          indexModal: item,
        })),

      closeIndexModal: () =>
        set(() => ({
          indexModal: null,
        })),
    }),
    {
      name: 'stockpulse-market-settings',
      // clientSecret / accessToken browser (localStorage) me save nahi hote
      partialize: (state) => ({
        settings: { ...state.settings, clientSecret: '', accessToken: null },
        quotes: state.quotes,
        lastTickAt: state.lastTickAt,
      }),
      merge: (persisted, current) => {
        const p = (persisted || {}) as Partial<MarketState>;
        return {
          ...current,
          ...p,
          settings: {
            ...DEFAULT_SETTINGS,
            ...(p.settings || {}),
            clientSecret: '',
            accessToken: (p.settings && p.settings.accessToken) || envToken,
          },
        };
      },
    }
  )
);

export const useQuote = (symbol: string) =>
  useMarketStore((state) => state.quotes[symbol]);
