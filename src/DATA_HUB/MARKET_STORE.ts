// src/DATA_HUB/MARKET_STORE.ts

import { create } from 'zustand';
import { persist, createJSONStorage, type StateStorage } from 'zustand/middleware';
import type {
  Quote,
  BuildupType,
  ConnectionStatus,
  ActiveChartItem,
} from './MARKET_TYPES';

export type { Quote, BuildupType, ConnectionStatus, ActiveChartItem };

/**
 * ============================================================================
 * CENTRAL REACTIVE MARKET STORE (ZUSTAND v5)
 * Single Responsibility: High-frequency Live Quotes State, Connection Status,
 * Telemetry, Focus Symbol, and Active Chart Selection.
 * Zero Network Fetch, Zero Secret Storage, Zero Unnecessary Re-renders.
 * ============================================================================
 */

export type MarketSourceMode = 'live' | 'disconnected';

interface MarketStoreState {
  quotes: Record<string, Quote>;
  focus: string;
  source: MarketSourceMode;

  connectionStatus: ConnectionStatus;
  connectionError: string | null;
  lastTickAt: number | null;
  liveQuoteCount: number;

  activeChart: ActiveChartItem | null;

  setFocus: (symbol: string) => void;
  updateQuote: (symbol: string, quote: Quote) => void;
  updateBatchQuotes: (batch: Record<string, Quote>) => void;
  setConnectionStatus: (status: ConnectionStatus, error?: string | null) => void;
  setLastTickAt: (epochMs: number) => void;
  setActiveChart: (item: ActiveChartItem | null) => void;
  openChartTab: (item: ActiveChartItem) => void;
  resetQuotes: () => void;
}

const PERSIST_KEY = 'stockpulse-hub-prefs-v2';
const LEGACY_PERSIST_KEY = 'stockpulse-market-settings';
const WRITE_DEBOUNCE_MS = 2_000;

const pendingWrites = new Map<string, string>();
let writeTimer: ReturnType<typeof setTimeout> | null = null;

function flushPendingWrites(): void {
  if (writeTimer !== null) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  if (typeof window === 'undefined' || pendingWrites.size === 0) return;

  pendingWrites.forEach((value, key) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      // ignore quota / private mode errors
    }
  });
  pendingWrites.clear();
}

const debouncedSafeStorage: StateStorage = {
  getItem: (name: string): string | null => {
    if (typeof window === 'undefined') return null;
    try {
      return pendingWrites.get(name) ?? localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: (name: string, value: string): void => {
    if (typeof window === 'undefined') return;
    pendingWrites.set(name, value);
    if (writeTimer === null) {
      writeTimer = setTimeout(flushPendingWrites, WRITE_DEBOUNCE_MS);
    }
  },
  removeItem: (name: string): void => {
    pendingWrites.delete(name);
    if (typeof window === 'undefined') return;
    try {
      localStorage.removeItem(name);
    } catch {
      // ignore
    }
  },
};

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushPendingWrites);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPendingWrites();
  });

  // Auto-clean oversized legacy store key if it still holds stale quotes or secrets
  try {
    const legacy = localStorage.getItem(LEGACY_PERSIST_KEY);
    if (legacy && legacy.length > 4_000) {
      localStorage.removeItem(LEGACY_PERSIST_KEY);
    }
  } catch {
    // ignore
  }
}

/**
 * Shallow equality check on Quote fields to prevent wasted React re-renders.
 */
function isQuoteUnchanged(prev: Quote | undefined, next: Quote): boolean {
  if (!prev) return false;
  return (
    prev.ltp === next.ltp &&
    prev.changePct === next.changePct &&
    prev.volume === next.volume &&
    prev.high === next.high &&
    prev.low === next.low &&
    prev.oi === next.oi &&
    prev.buildup === next.buildup
  );
}

let lastChartPopupAt = 0;

export const useMarketStore = create<MarketStoreState>()(
  persist(
    (set, get) => ({
      quotes: {},
      focus: 'NIFTY',
      source: 'disconnected',

      connectionStatus: 'connecting',
      connectionError: null,
      lastTickAt: null,
      liveQuoteCount: 0,

      activeChart: null,

      setFocus: (symbol: string) => {
        const clean = symbol.toUpperCase().trim();
        if (!clean || get().focus === clean) return;
        set({ focus: clean });
      },

      updateQuote: (symbol: string, quote: Quote) => {
        if (!quote || !(quote.ltp > 0)) return;
        const key = symbol.toUpperCase().trim();
        const prev = get().quotes[key];
        if (isQuoteUnchanged(prev, quote)) return;

        set((state) => {
          const nextQuotes = { ...state.quotes, [key]: quote };
          return {
            quotes: nextQuotes,
            lastTickAt: Date.now(),
            liveQuoteCount: prev ? state.liveQuoteCount : state.liveQuoteCount + 1,
          };
        });
      },

      updateBatchQuotes: (batch: Record<string, Quote>) => {
        if (!batch) return;
        const entries = Object.entries(batch);
        if (entries.length === 0) return;

        set((state) => {
          let mutated = false;
          let addedCount = 0;
          let nextQuotes = state.quotes;

          for (let i = 0; i < entries.length; i++) {
            const rawKey = entries[i][0];
            const incoming = entries[i][1];
            if (!incoming || !(incoming.ltp > 0)) continue;

            const key = rawKey.toUpperCase().trim();
            const existing = state.quotes[key];
            if (isQuoteUnchanged(existing, incoming)) continue;

            if (!mutated) {
              nextQuotes = { ...state.quotes };
              mutated = true;
            }
            if (!existing) addedCount += 1;
            nextQuotes[key] = incoming;
          }

          if (!mutated) return state;

          return {
            quotes: nextQuotes,
            lastTickAt: Date.now(),
            liveQuoteCount: state.liveQuoteCount + addedCount,
          };
        });
      },

      setConnectionStatus: (status: ConnectionStatus, error: string | null = null) => {
        const cur = get();
        if (cur.connectionStatus === status && cur.connectionError === error) {
          return;
        }
        set({
          connectionStatus: status,
          connectionError: error,
          source: status === 'connected' ? 'live' : 'disconnected',
        });
      },

      setLastTickAt: (epochMs: number) => set({ lastTickAt: epochMs }),

      setActiveChart: (item: ActiveChartItem | null) => set({ activeChart: item }),

      openChartTab: (item: ActiveChartItem) => {
        if (typeof window === 'undefined') return;
        const now = Date.now();
        if (now - lastChartPopupAt < 400) return;
        lastChartPopupAt = now;

        const raw = (item.symbol || '').toUpperCase().trim();
        const clean = raw
          .replace(/^(NSE|BSE):/, '')
          .replace(/^NSE_EQ\|/, '')
          .replace(/^NSE_INDEX\|/, '')
          .replace(/^BSE_INDEX\|/, '')
          .trim();

        const sym = encodeURIComponent(clean || item.symbol);
        const nm = encodeURIComponent(item.name || clean || item.symbol);
        const q = get().quotes[clean] ?? get().quotes[raw];
        const ltpParam = q && q.ltp > 0 ? `&ltp=${encodeURIComponent(String(q.ltp))}` : '';
        const pcParam =
          q && q.prevClose > 0 ? `&prevClose=${encodeURIComponent(String(q.prevClose))}` : '';
        const chgParam =
          q && Number.isFinite(q.changePct)
            ? `&chg=${encodeURIComponent(String(q.changePct))}`
            : '';

        const url = `?chart=${sym}&name=${nm}${ltpParam}${pcParam}${chgParam}`;
        const popup = window.open(url, '_blank');
        if (popup) {
          popup.opener = null;
        } else {
          window.location.assign(url);
        }
      },

      resetQuotes: () =>
        set({
          quotes: {},
          liveQuoteCount: 0,
          lastTickAt: null,
        }),
    }),
    {
      name: PERSIST_KEY,
      storage: createJSONStorage(() => debouncedSafeStorage),
      // Persist ONLY tiny UI focus preference — never quotes, never tokens/secrets
      partialize: (state) => ({
        focus: state.focus,
      }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<MarketStoreState>;
        return {
          ...current,
          focus: typeof p.focus === 'string' && p.focus.trim() ? p.focus.toUpperCase() : current.focus,
          quotes: {},
          liveQuoteCount: 0,
          lastTickAt: null,
        };
      },
    }
  )
);

/**
 * Granular Atomic Selectors:
 * Ensures only the specific card/component subscribed to a symbol re-renders on tick.
 */
export const useQuote = (symbol: string): Quote | undefined =>
  useMarketStore((state) => state.quotes[symbol.toUpperCase()]);

export const useQuoteLtp = (symbol: string): number =>
  useMarketStore((state) => state.quotes[symbol.toUpperCase()]?.ltp ?? 0);

export const useQuoteChangePct = (symbol: string): number =>
  useMarketStore((state) => state.quotes[symbol.toUpperCase()]?.changePct ?? 0);

export const useConnectionStatus = (): ConnectionStatus =>
  useMarketStore((state) => state.connectionStatus);

export const useLastTickAt = (): number | null =>
  useMarketStore((state) => state.lastTickAt);