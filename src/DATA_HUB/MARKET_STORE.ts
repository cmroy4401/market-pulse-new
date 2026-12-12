// src/DATA_HUB/MARKET_STORE.ts

import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import { resolveIndexSymbol } from './MASTER_INDICES';
import { resolveStockSymbol } from './MASTER_STOCKS';
import type {
  ActiveChartItem,
  BuildupType,
  ConnectionStatus,
  Quote,
} from './MARKET_TYPES';

export type { Quote, BuildupType, ConnectionStatus, ActiveChartItem };

/**
 * ============================================================================
 * CENTRAL REACTIVE MARKET STORE (ZUSTAND v5)
 * Single Responsibility: High-frequency Live Quotes State, Connection Status,
 * Telemetry, Focus Symbol, and Chart Popup Launcher.
 * Zero Network Fetch, Zero Secret Storage, Canonical Key Normalization.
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
  updateBatchQuotes: (batch: Record<string, Quote>, updateTickTimer?: boolean) => void;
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
 * Normalizes Index aliases ('NIFTY 50' -> 'NIFTY'), Stock demerger aliases
 * ('TATAMOTORS' -> 'TMPV', 'ZOMATO' -> 'ETERNAL'), and broker key prefixes
 * identically to QUOTES_API.ts so store reads and writes never split keys.
 */
function canonicalSymbol(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';

  const directIdx = resolveIndexSymbol(trimmed);
  if (directIdx) return directIdx;

  const directStock = resolveStockSymbol(trimmed);
  if (directStock) return directStock;

  const stripped = trimmed
    .toUpperCase()
    .replace(/^(NSE|BSE):/, '')
    .replace(/^NSE_EQ[|:]/, '')
    .replace(/^NSE_INDEX[|:]/, '')
    .replace(/^BSE_INDEX[|:]/, '')
    .trim();

  return (
    resolveIndexSymbol(stripped) ??
    resolveStockSymbol(stripped) ??
    stripped
  );
}

/**
 * Full shallow equality check across all reactive Quote fields to eliminate
 * wasted React re-renders while never dropping partial open/prevClose updates.
 */
function isQuoteUnchanged(prev: Quote | undefined, next: Quote): boolean {
  if (!prev) return false;
  return (
    prev.ltp === next.ltp &&
    prev.open === next.open &&
    prev.high === next.high &&
    prev.low === next.low &&
    prev.prevClose === next.prevClose &&
    prev.changePct === next.changePct &&
    prev.volume === next.volume &&
    prev.oi === next.oi &&
    prev.prevOi === next.prevOi &&
    prev.oiChangePct === next.oiChangePct &&
    prev.vwap === next.vwap &&
    prev.avgVolume === next.avgVolume &&
    prev.volumeSurgeRatio === next.volumeSurgeRatio &&
    prev.buildup === next.buildup &&
    prev.lastTradeAt === next.lastTradeAt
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
        const clean = canonicalSymbol(symbol);
        if (!clean || get().focus === clean) return;
        set({ focus: clean });
      },

      updateQuote: (symbol: string, quote: Quote) => {
        if (!quote || !Number.isFinite(quote.ltp) || !(quote.ltp > 0)) return;
        const key = canonicalSymbol(symbol || quote.symbol);
        if (!key) return;

        const normalized: Quote =
          quote.symbol === key ? quote : { ...quote, symbol: key };
        const prev = get().quotes[key];
        if (isQuoteUnchanged(prev, normalized)) return;

        set((state) => ({
          quotes: { ...state.quotes, [key]: normalized },
          lastTickAt: Date.now(),
          liveQuoteCount: prev ? state.liveQuoteCount : state.liveQuoteCount + 1,
        }));
      },

      updateBatchQuotes: (batch: Record<string, Quote>, updateTickTimer = true) => {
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
            if (!incoming || !Number.isFinite(incoming.ltp) || !(incoming.ltp > 0)) {
              continue;
            }

            const key = canonicalSymbol(rawKey || incoming.symbol);
            if (!key) continue;

            const normalized: Quote =
              incoming.symbol === key ? incoming : { ...incoming, symbol: key };
            const existing = nextQuotes[key];
            if (isQuoteUnchanged(existing, normalized)) continue;

            if (!mutated) {
              nextQuotes = { ...state.quotes };
              mutated = true;
            }
            if (!existing) addedCount += 1;
            nextQuotes[key] = normalized;
          }

          if (!mutated) return state;

          return {
            quotes: nextQuotes,
            lastTickAt: updateTickTimer ? Date.now() : state.lastTickAt,
            liveQuoteCount: state.liveQuoteCount + addedCount,
          };
        });
      },

      setConnectionStatus: (
        status: ConnectionStatus,
        error: string | null = null
      ) => {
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

      setLastTickAt: (epochMs: number) => {
        if (Number.isFinite(epochMs) && epochMs > 0) {
          set({ lastTickAt: epochMs });
        }
      },

      setActiveChart: (item: ActiveChartItem | null) =>
        set({ activeChart: item }),

      openChartTab: (item: ActiveChartItem) => {
        if (typeof window === 'undefined') return;
        const now = Date.now();
        if (now - lastChartPopupAt < 400) return;
        lastChartPopupAt = now;

        const clean = canonicalSymbol(item.symbol || '');
        const sym = encodeURIComponent(clean || item.symbol);
        const nm = encodeURIComponent(item.name || clean || item.symbol);
        const q =
          get().quotes[clean] ??
          get().quotes[(item.symbol || '').toUpperCase().trim()];

        const ltpParam =
          q && q.ltp > 0 ? `&ltp=${encodeURIComponent(String(q.ltp))}` : '';
        const pcParam =
          q && q.prevClose > 0
            ? `&prevClose=${encodeURIComponent(String(q.prevClose))}`
            : '';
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
      partialize: (state) => ({
        focus: state.focus,
      }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<MarketStoreState>;
        const restoredFocus =
          typeof p.focus === 'string' && p.focus.trim()
            ? canonicalSymbol(p.focus)
            : '';
        return {
          ...current,
          focus: restoredFocus || current.focus,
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
 * Ensures only the specific card/badge subscribed to a symbol or metric re-renders.
 */
export const useQuote = (symbol: string): Quote | undefined => {
  const key = canonicalSymbol(symbol);
  return useMarketStore((state) => state.quotes[key]);
};

export const useQuoteLtp = (symbol: string): number => {
  const key = canonicalSymbol(symbol);
  return useMarketStore((state) => state.quotes[key]?.ltp ?? 0);
};

export const useQuoteChangePct = (symbol: string): number => {
  const key = canonicalSymbol(symbol);
  return useMarketStore((state) => state.quotes[key]?.changePct ?? 0);
};

export const useFocusSymbol = (): string =>
  useMarketStore((state) => state.focus);

export const useConnectionStatus = (): ConnectionStatus =>
  useMarketStore((state) => state.connectionStatus);

export const useConnectionError = (): string | null =>
  useMarketStore((state) => state.connectionError);

export const useLastTickAt = (): number | null =>
  useMarketStore((state) => state.lastTickAt);

export const useLiveQuoteCount = (): number =>
  useMarketStore((state) => state.liveQuoteCount);

export const useMarketSource = (): MarketSourceMode =>
  useMarketStore((state) => state.source);

export const useActiveChart = (): ActiveChartItem | null =>
  useMarketStore((state) => state.activeChart);