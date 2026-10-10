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

const envToken = import.meta.env.VITE_UPSTOX_ACCESS_TOKEN || null;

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

      connectionStatus: envToken ? 'connecting' : 'no-token',
      connectionError: envToken ? null : 'Access token missing in .env or settings',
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
        // Official TradingView (India) chart — new browser tab only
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

        // Map indices / special symbols to TradingView format
        const TV_MAP: Record<string, string> = {
          NIFTY: 'NSE:NIFTY',
          NIFTY50: 'NSE:NIFTY',
          'NIFTY 50': 'NSE:NIFTY',
          BANKNIFTY: 'NSE:BANKNIFTY',
          'BANK NIFTY': 'NSE:BANKNIFTY',
          FINNIFTY: 'NSE:CNXFINANCE',
          MIDCPNIFTY: 'NSE:NIFTY_MID_SELECT',
          MIDCAPNIFTY: 'NSE:NIFTY_MID_SELECT',
          SENSEX: 'BSE:SENSEX',
          INDIAVIX: 'NSE:INDIAVIX',
          'INDIA VIX': 'NSE:INDIAVIX',
          NIFTY_IT: 'NSE:NIFTYIT',
          NIFTY_BANK: 'NSE:NIFTYBANK',
          NIFTY_PHARMA: 'NSE:NIFTYPHARMA',
          NIFTY_AUTO: 'NSE:NIFTYAUTO',
          NIFTY_METAL: 'NSE:NIFTYMETAL',
          NIFTY_FMCG: 'NSE:NIFTYFMCG',
          NIFTY_REALTY: 'NSE:NIFTYREALTY',
          NIFTY_ENERGY: 'NSE:NIFTYENERGY',
          NIFTY_MEDIA: 'NSE:NIFTYMEDIA',
          NIFTY_PSU_BANK: 'NSE:NIFTYPSUBANK',
          NIFTY_PVT_BANK: 'NSE:NIFTYPVTBANK',
          NIFTY_FIN_SERVICE: 'NSE:CNXFINANCE',
          NIFTY_HEALTHCARE: 'NSE:NIFTYHEALTH',
        };

        let tvSymbol: string;
        if (item.isIndex || TV_MAP[clean] || TV_MAP[raw]) {
          tvSymbol = TV_MAP[clean] || TV_MAP[raw] || `NSE:${clean.replace(/\s+/g, '')}`;
        } else if (item.exchange?.toUpperCase() === 'BSE') {
          tvSymbol = `BSE:${clean}`;
        } else {
          // Equity default NSE
          tvSymbol = `NSE:${clean}`;
        }

        const url = `https://in.tradingview.com/chart/?symbol=${encodeURIComponent(tvSymbol)}`;
        window.open(url, '_blank', 'noopener,noreferrer');
        // activeChart stays null → in-app chart drawer will not open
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
