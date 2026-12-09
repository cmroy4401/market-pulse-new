// src/store/useMarketStore.ts
import { create } from 'zustand';
import { persist, createJSONStorage, type StateStorage } from 'zustand/middleware';
import type {
  Quote,
  BuildupType,
  ConnectionStatus,
  ActiveChartItem,
} from '../types/market.types';

// Re-export taaki purani files jo yahan se import karti hain, bina error chalti rahein
export type { Quote, BuildupType, ConnectionStatus, ActiveChartItem };

export interface UpstoxSettings {
  clientId: string;
  clientSecret: string;
  accessToken: string | null;
  redirectUri: string;
  connectedAt: number | null;
}

export type MarketSource = 'real' | 'disconnected';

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

/**
 * Settings jaise chhote data ke liye debounce enough hai.
 * Quotes yahan persist NAHI hote — live SSE se aate hain; unhe likhne se
 * localStorage bhar jata tha aur har few seconds JSON.stringify se UI lag hoti thi.
 */
const WRITE_DELAY_MS = 3000;
const pendingWrites = new Map<string, string>();
let writeTimer: ReturnType<typeof setTimeout> | null = null;

const flushWrites = () => {
  writeTimer = null;
  pendingWrites.forEach((value, key) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      // storage full / private mode: ignore
    }
  });
  pendingWrites.clear();
};

const debouncedStorage: StateStorage = {
  getItem: (name) => {
    try {
      return pendingWrites.get(name) ?? localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    pendingWrites.set(name, value);
    if (!writeTimer) writeTimer = setTimeout(flushWrites, WRITE_DELAY_MS);
  },
  removeItem: (name) => {
    pendingWrites.delete(name);
    try {
      localStorage.removeItem(name);
    } catch {
      // ignore
    }
  },
};

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushWrites);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushWrites();
  });

  // Ek baar purane bloated persist (jisme pure quotes the) ko chhota settings-only blob se replace karo
  try {
    const PERSIST_KEY = 'stockpulse-market-settings';
    const raw = localStorage.getItem(PERSIST_KEY);
    if (raw && raw.length > 8_000) {
      const parsed = JSON.parse(raw);
      const state = parsed?.state ?? parsed;
      const slim = {
        state: {
          settings: {
            ...(state?.settings || {}),
            clientSecret: '',
            accessToken: null,
          },
          focus: state?.focus || 'NIFTY',
        },
        version: parsed?.version ?? 0,
      };
      localStorage.setItem(PERSIST_KEY, JSON.stringify(slim));
    }
  } catch {
    // ignore
  }
}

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
        set((state) => {
          if (!newQuotes || Object.keys(newQuotes).length === 0) return state;
          return {
            quotes: {
              ...state.quotes,
              ...newQuotes,
            },
            lastTickAt: Date.now(),
          };
        }),

      setConnectionStatus: (status, error = null) =>
        set((state) => {
          if (state.connectionStatus === status && state.connectionError === error) {
            return state;
          }
          return {
            connectionStatus: status,
            connectionError: error,
            source: status === 'connected' ? 'real' : 'disconnected',
          };
        }),

      setLastTickAt: (time) => set(() => ({ lastTickAt: time })),

      openChart: (item) => {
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
        const win = window.open(ownUrl, '_blank');
        if (win) {
          win.opener = null;
        } else {
          window.location.assign(ownUrl);
        }
      },

      closeChart: () => set(() => ({ activeChart: null })),
      openIndexModal: (item) => set(() => ({ indexModal: item })),
      closeIndexModal: () => set(() => ({ indexModal: null })),
    }),
    {
      name: 'stockpulse-market-settings',
      storage: createJSONStorage(() => debouncedStorage),
      // Sirf settings persist: quotes live feed se aate hain, disk pe rakhne ki zarurat nahi
      partialize: (state) => ({
        settings: { ...state.settings, clientSecret: '', accessToken: null },
        focus: state.focus,
      }),
      merge: (persisted, current) => {
        const p = (persisted || {}) as Partial<MarketState>;
        // Purane versions me quotes bhi save hote the — ignore, memory se start karo
        return {
          ...current,
          settings: {
            ...DEFAULT_SETTINGS,
            ...(p.settings || {}),
            clientSecret: '',
            accessToken: (p.settings && p.settings.accessToken) || envToken,
          },
          focus: typeof p.focus === 'string' && p.focus ? p.focus : current.focus,
          quotes: {},
          lastTickAt: null,
        };
      },
    }
  )
);

/** Granular selector: sirf wahi component re-render hoga jiska symbol badla hai */
export const useQuote = (symbol: string) =>
  useMarketStore((state) => state.quotes[symbol]);

export const useQuoteLtp = (symbol: string) =>
  useMarketStore((state) => state.quotes[symbol]?.ltp ?? 0);