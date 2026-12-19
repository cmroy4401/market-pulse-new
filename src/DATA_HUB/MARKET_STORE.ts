// src/DATA_HUB/MARKET_STORE.ts

import { create } from 'zustand';
import {
  createJSONStorage,
  persist,
  type StateStorage,
} from 'zustand/middleware';
import { useShallow } from 'zustand/react/shallow';

import { resolveIndexSymbol } from './MASTER_INDICES';
import { resolveStockSymbol } from './MASTER_STOCKS';
import { universeStore } from './UNIVERSE_STORE';

import type {
  ActiveChartItem,
  BuildupType,
  ConnectionStatus,
  Quote,
} from './MARKET_TYPES';

export type {
  Quote,
  BuildupType,
  ConnectionStatus,
  ActiveChartItem,
};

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

  updateBatchQuotes: (
    batch: Record<string, Quote>,
    updateTickTimer?: boolean
  ) => void;

  setConnectionStatus: (
    status: ConnectionStatus,
    error?: string | null
  ) => void;

  setLastTickAt: (epochMs: number) => void;
  setActiveChart: (item: ActiveChartItem | null) => void;
  openChartTab: (item: ActiveChartItem) => void;
  openChart: (item: ActiveChartItem) => void;
  closeChart: () => void;
  resetQuotes: () => void;

  /**
   * Explicitly remove quotes outside the current universe.
   * The coordinator must call this after a successful universe refresh.
   */
  retainUniverseQuotes: () => void;
}

const PERSIST_KEY = 'stockpulse-hub-prefs-v2';
const LEGACY_PERSIST_KEY = 'stockpulse-market-settings';
const WRITE_DEBOUNCE_MS = 2_000;

const pendingWrites = new Map<string, string>();

let writeTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

function flushPendingWrites(): void {
  if (writeTimer !== null) {
    globalThis.clearTimeout(writeTimer);
    writeTimer = null;
  }

  if (
    typeof window === 'undefined' ||
    pendingWrites.size === 0
  ) {
    return;
  }

  pendingWrites.forEach((value, key) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Ignore quota and private-mode errors.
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
      writeTimer = globalThis.setTimeout(
        flushPendingWrites,
        WRITE_DEBOUNCE_MS
      );
    }
  },

  removeItem: (name: string): void => {
    pendingWrites.delete(name);

    if (typeof window === 'undefined') return;

    try {
      localStorage.removeItem(name);
    } catch {
      // Ignore storage errors.
    }
  },
};

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushPendingWrites);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushPendingWrites();
    }
  });

  try {
    const legacy = localStorage.getItem(LEGACY_PERSIST_KEY);

    if (legacy && legacy.length > 4_000) {
      localStorage.removeItem(LEGACY_PERSIST_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Resolve active universe instruments first, then known static aliases.
 */
export function canonicalSymbol(raw: string): string {
  const trimmed = (raw || '').trim();

  if (!trimmed) {
    return '';
  }

  const active = universeStore.getInstrument(trimmed);

  if (active) {
    return active.symbol;
  }

  const directIndex = resolveIndexSymbol(trimmed);

  if (directIndex) {
    return directIndex;
  }

  const directStock = resolveStockSymbol(trimmed);

  if (directStock) {
    return directStock;
  }

  const stripped = trimmed
    .toUpperCase()
    .replace(/^(NSE|BSE):/, '')
    .replace(/^(NSE_EQ|BSE_EQ|NSE_INDEX|BSE_INDEX)[|:]/, '')
    .replace(/\.(NS|BO)$/, '')
    .replace(/-(EQ|BE|BL|SM)$/, '')
    .trim();

  return (
    resolveIndexSymbol(stripped) ??
    resolveStockSymbol(stripped) ??
    stripped
  );
}

function isQuoteUnchanged(
  prev: Quote | undefined,
  next: Quote
): boolean {
  if (!prev) return false;

  return (
    prev.ltp === next.ltp &&
    prev.open === next.open &&
    prev.high === next.high &&
    prev.low === next.low &&
    prev.prevClose === next.prevClose &&
    prev.changePct === next.changePct &&
    // A validity transition matters even when both numeric values are zero.
    prev.changePctAvailable === next.changePctAvailable &&
    prev.prevCloseAvailable === next.prevCloseAvailable &&
    prev.changePts === next.changePts &&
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

function launchChartPopup(
  item: ActiveChartItem,
  quotes: Record<string, Quote>
): void {
  if (typeof window === 'undefined') return;

  const now = Date.now();

  if (now - lastChartPopupAt < 400) {
    return;
  }

  lastChartPopupAt = now;

  const clean = canonicalSymbol(item.symbol || '');

  const symbol = encodeURIComponent(
    clean || item.symbol
  );

  const name = encodeURIComponent(
    item.name || clean || item.symbol
  );

  const quote =
    quotes[clean] ??
    quotes[(item.symbol || '').toUpperCase().trim()];

  const ltpParam =
    quote && quote.ltp > 0
      ? `&ltp=${encodeURIComponent(String(quote.ltp))}`
      : '';

  const prevCloseParam =
    quote && quote.prevCloseAvailable !== false && quote.prevClose > 0
      ? `&prevClose=${encodeURIComponent(String(quote.prevClose))}`
      : '';

  const changeParam =
    quote && quote.changePctAvailable !== false && Number.isFinite(quote.changePct)
      ? `&chg=${encodeURIComponent(String(quote.changePct))}`
      : '';

  const url =
    `?chart=${symbol}&name=${name}` +
    ltpParam +
    prevCloseParam +
    changeParam;

  const popup = window.open(url, '_blank');

  if (popup) {
    popup.opener = null;
  } else {
    window.location.assign(url);
  }
}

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

        if (!clean || get().focus === clean) {
          return;
        }

        set({ focus: clean });
      },

      updateQuote: (symbol: string, quote: Quote) => {
        if (!quote) return;

        const key = symbol || quote.symbol;

        if (!key) return;

        get().updateBatchQuotes({ [key]: quote }, true);
      },

      updateBatchQuotes: (
        batch: Record<string, Quote>,
        updateTickTimer = true
      ) => {
        if (!batch) return;

        const entries = Object.entries(batch);

        if (entries.length === 0) {
          return;
        }

        set((state) => {
          let mutated = false;
          let addedCount = 0;
          let nextQuotes = state.quotes;

          const applySingle = (
            key: string,
            incoming: Quote
          ): void => {
            const normalized: Quote =
              incoming.symbol === key
                ? incoming
                : { ...incoming, symbol: key };

            const existing = nextQuotes[key];

            if (isQuoteUnchanged(existing, normalized)) {
              return;
            }

            if (!mutated) {
              nextQuotes = { ...state.quotes };
              mutated = true;
            }

            if (!existing) {
              addedCount += 1;
            }

            nextQuotes[key] = normalized;
          };

          for (const [rawKey, incoming] of entries) {
            if (
              !incoming ||
              !Number.isFinite(incoming.ltp) ||
              !(incoming.ltp > 0)
            ) {
              continue;
            }

            const key = canonicalSymbol(
              rawKey || incoming.symbol
            );

            if (!key) {
              continue;
            }

            applySingle(key, incoming);

            // Both display roles refer to the same actual index.
            if (key === 'NIFTY_FIN_SERVICE') {
              applySingle('FINNIFTY', incoming);
            } else if (key === 'FINNIFTY') {
              applySingle('NIFTY_FIN_SERVICE', incoming);
            }
          }

          if (!mutated) {
            return state;
          }

          return {
            quotes: nextQuotes,
            lastTickAt: updateTickTimer
              ? Date.now()
              : state.lastTickAt,
            liveQuoteCount: state.liveQuoteCount + addedCount,
          };
        });
      },

      setConnectionStatus: (
        status: ConnectionStatus,
        error: string | null = null
      ) => {
        const current = get();

        if (
          current.connectionStatus === status &&
          current.connectionError === error
        ) {
          return;
        }

        set({
          connectionStatus: status,
          connectionError: error,
          source:
            status === 'connected'
              ? 'live'
              : 'disconnected',
        });
      },

      setLastTickAt: (epochMs: number) => {
        if (Number.isFinite(epochMs) && epochMs > 0) {
          set({ lastTickAt: epochMs });
        }
      },

      setActiveChart: (item: ActiveChartItem | null) => {
        set({ activeChart: item });
      },

      openChartTab: (item: ActiveChartItem) => {
        launchChartPopup(item, get().quotes);
      },

      openChart: (item: ActiveChartItem) => {
        launchChartPopup(item, get().quotes);
      },

      closeChart: () => {
        set({ activeChart: null });
      },

      retainUniverseQuotes: () => {
        const allowed = new Set(
          universeStore
            .getAllInstruments()
            .map((item) => item.symbol)
        );

        set((state) => {
          const entries = Object.entries(state.quotes).filter(
            ([key]) => allowed.has(key)
          );

          if (entries.length === Object.keys(state.quotes).length) {
            return state;
          }

          return {
            quotes: Object.fromEntries(entries),
            liveQuoteCount: entries.length,
          };
        });
      },

      resetQuotes: () => {
        set({
          quotes: {},
          liveQuoteCount: 0,
          lastTickAt: null,
        });
      },
    }),
    {
      name: PERSIST_KEY,

      storage: createJSONStorage(
        () => debouncedSafeStorage
      ),

      partialize: (state) => ({
        focus: state.focus,
      }),

      merge: (persisted, current) => {
        const saved =
          (persisted ?? {}) as Partial<MarketStoreState>;

        const restoredFocus =
          typeof saved.focus === 'string' &&
          saved.focus.trim()
            ? canonicalSymbol(saved.focus)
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
 * Synchronous non-hook reader.
 */
export function getQuote(
  symbol: string
): Quote | undefined {
  const key = canonicalSymbol(symbol);

  if (!key) {
    return undefined;
  }

  return useMarketStore.getState().quotes[key];
}

export const useQuote = (
  symbol: string
): Quote | undefined => {
  const key = canonicalSymbol(symbol);

  return useMarketStore(
    (state) => state.quotes[key]
  );
};

export const useQuoteLtp = (
  symbol: string
): number | null => {
  const key = canonicalSymbol(symbol);

  return useMarketStore(
    (state) => state.quotes[key]?.ltp ?? null
  );
};

export const useQuoteChangePct = (
  symbol: string
): number | null => {
  const key = canonicalSymbol(symbol);

  return useMarketStore(
    (state) => {
      const quote = state.quotes[key];
      // False marks a legacy zero fallback, not a real market percentage.
      return quote && quote.changePctAvailable !== false && Number.isFinite(quote.changePct)
        ? quote.changePct
        : null;
    }
  );
};

export const useQuoteChangePts = (
  symbol: string
): number | null => {
  const key = canonicalSymbol(symbol);

  return useMarketStore((state) => {
    const quote = state.quotes[key];

    if (!quote) {
      return null;
    }

    if (
      typeof quote.changePts === 'number' &&
      Number.isFinite(quote.changePts)
    ) {
      return quote.changePts;
    }

    // Do not derive points from a value explicitly marked unavailable.
    return quote.prevCloseAvailable !== false && quote.prevClose > 0
      ? Number((quote.ltp - quote.prevClose).toFixed(2))
      : null;
  });
};

export const useQuotesBySymbols = (
  symbols: readonly string[]
): Record<string, Quote | undefined> => {
  return useMarketStore(
    useShallow((state) => {
      const picked: Record<string, Quote | undefined> = {};

      for (const symbol of symbols) {
        const key = canonicalSymbol(symbol);

        if (key) {
          picked[key] = state.quotes[key];
        }
      }

      return picked;
    })
  );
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