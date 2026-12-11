// src/DATA_HUB/OPTIONS_ATM_API.ts

import { apiUrl } from './API_CONFIG';
import { sharedFetch } from './REQUEST_CACHE';

/**
 * Standardized ATM & 1-Step ITM Option Contract Record
 * Directly compatible with Index (1-ITM) and Stock (ATM) options.
 */
export interface AtmOptionRecord {
  symbol: string;
  strike: number;
  expiry: number;
  ceKey: string;
  peKey: string;
  ceLtp: number;
  peLtp: number;
  ceBid?: number;
  ceAsk?: number;
  peBid?: number;
  peAsk?: number;
  itmCeStrike?: number;
  itmCeLtp?: number;
  itmCeBid?: number;
  itmCeAsk?: number;
  itmPeStrike?: number;
  itmPeLtp?: number;
  itmPeBid?: number;
  itmPeAsk?: number;
  updatedAt: number;
}

export interface AtmDriftReport {
  symbol: string;
  spotLtp: number;
  cachedStrike: number;
  targetAtmStrike: number;
  hasShifted: boolean;
  shiftDeltaPts: number;
}

export interface AtmApiStatus {
  isPolling: boolean;
  lastFetchAt: number;
  serverTimestamp: number;
  totalCached: number;
  lastError: string | null;
}

type AtmBatchListener = (records: Record<string, AtmOptionRecord>) => void;
type SymbolAtmListener = (record: AtmOptionRecord | null) => void;

const INDEX_STRIKE_STEPS: Record<string, number> = {
  NIFTY: 50,
  BANKNIFTY: 100,
  SENSEX: 100,
  FINNIFTY: 50,
  MIDCPNIFTY: 25,
};

const FAST_POLL_INTERVAL_MS = 20_000;  // During active market hours & visible tab
const SLOW_POLL_INTERVAL_MS = 90_000;  // When market is closed or tab is hidden
const REQUEST_TIMEOUT_MS = 6_000;
const CACHE_TTL_MS = 2_000;            // Request deduplication window

/**
 * Pure IST Market Hours Checker (09:15 - 15:40 IST, Mon-Fri)
 * Self-contained so this Data Hub file does not depend on uncompiled UI libs.
 */
function isMarketSessionActive(nowMs = Date.now()): boolean {
  const istOffset = 330 * 60_000; // +05:30
  const istDate = new Date(nowMs + istOffset);
  const day = istDate.getUTCDay();
  if (day === 0 || day === 6) return false; // Weekend

  const mins = istDate.getUTCHours() * 60 + istDate.getUTCMinutes();
  return mins >= 9 * 60 + 15 && mins <= 15 * 60 + 40;
}

class OptionsAtmApiService {
  private cache = new Map<string, AtmOptionRecord>();
  private lastServerTimestamp = 0;
  private lastFetchTime = 0;
  private lastError: string | null = null;
  private isPollingActive = false;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlightPromise: Promise<Record<string, AtmOptionRecord> | null> | null = null;

  private batchListeners = new Set<AtmBatchListener>();
  private symbolListeners = new Map<string, Set<SymbolAtmListener>>();
  private visibilityAttached = false;

  constructor() {
    this.attachVisibilityWatchdog();
  }

  // ---------------------------------------------------------------------------
  // 1. PUBLIC GETTERS (O(1) Memory Lookups)
  // ---------------------------------------------------------------------------

  public getAtmQuote(symbol: string): AtmOptionRecord | null {
    if (!symbol) return null;
    return this.cache.get(symbol.toUpperCase().trim()) ?? null;
  }

  public getAllAtmQuotes(): Record<string, AtmOptionRecord> {
    const result: Record<string, AtmOptionRecord> = {};
    for (const [sym, quote] of this.cache.entries()) {
      result[sym] = quote;
    }
    return result;
  }

  public getStatus(): AtmApiStatus {
    return {
      isPolling: this.isPollingActive,
      lastFetchAt: this.lastFetchTime,
      serverTimestamp: this.lastServerTimestamp,
      totalCached: this.cache.size,
      lastError: this.lastError,
    };
  }

  // ---------------------------------------------------------------------------
  // 2. ATM STRIKE DRIFT DETECTION (Adapted from algorithmic option chain repos)
  // ---------------------------------------------------------------------------

  public getStrikeStep(symbol: string, spotLtp: number): number {
    const clean = symbol.toUpperCase().trim();
    if (INDEX_STRIKE_STEPS[clean]) return INDEX_STRIKE_STEPS[clean];

    if (spotLtp >= 10_000) return 200;
    if (spotLtp >= 5_000) return 100;
    if (spotLtp >= 2_000) return 50;
    if (spotLtp >= 1_000) return 20;
    if (spotLtp >= 400) return 10;
    if (spotLtp >= 150) return 5;
    return 2.5;
  }

  public calculateAtmStrike(symbol: string, spotLtp: number): number {
    if (spotLtp <= 0) return 0;
    const step = this.getStrikeStep(symbol, spotLtp);
    return Math.round(spotLtp / step) * step;
  }

  /**
   * Checks if current spot price has drifted away from the cached ATM strike
   * past half the strike step, signaling that the trader is watching a stale strike.
   */
  public detectAtmDrift(symbol: string, spotLtp: number): AtmDriftReport {
    const clean = symbol.toUpperCase().trim();
    const currentCached = this.getAtmQuote(clean);
    const cachedStrike = currentCached?.strike ?? 0;
    const targetAtmStrike = this.calculateAtmStrike(clean, spotLtp);

    if (cachedStrike <= 0 || targetAtmStrike <= 0) {
      return {
        symbol: clean,
        spotLtp,
        cachedStrike,
        targetAtmStrike,
        hasShifted: false,
        shiftDeltaPts: 0,
      };
    }

    const hasShifted = cachedStrike !== targetAtmStrike;
    const shiftDeltaPts = targetAtmStrike - cachedStrike;

    return {
      symbol: clean,
      spotLtp,
      cachedStrike,
      targetAtmStrike,
      hasShifted,
      shiftDeltaPts,
    };
  }

  // ---------------------------------------------------------------------------
  // 3. FETCH & TIMESTAMP-BASED DEDUPLICATION GUARD
  // ---------------------------------------------------------------------------

  public async fetchAtmQuotes(force = false): Promise<Record<string, AtmOptionRecord> | null> {
    if (this.inFlightPromise && !force) {
      return this.inFlightPromise;
    }

    const endpoint = apiUrl('/api/options/atm');

    this.inFlightPromise = (async () => {
      try {
        const response = await sharedFetch(
          endpoint,
          {
            method: 'GET',
            headers: { Accept: 'application/json' },
          },
          {
            ttlMs: force ? 0 : CACHE_TTL_MS,
            timeoutMs: REQUEST_TIMEOUT_MS,
          }
        );

        if (!response.ok) {
          this.lastError = `HTTP ${response.status}: Failed to fetch ATM options`;
          return null;
        }

        const data = await response.json().catch(() => null);
        if (!data || !data.success || !data.premiums) {
          this.lastError = data?.error || 'Invalid /api/options/atm payload structure';
          return null;
        }

        const serverTs = typeof data.updatedAt === 'number' ? data.updatedAt : Date.now();

        // Zero-Duplicate Optimization: If server hasn't ticked fresh rates, skip re-notifying
        if (!force && this.lastServerTimestamp === serverTs && this.cache.size > 0) {
          return this.getAllAtmQuotes();
        }

        this.lastServerTimestamp = serverTs;
        this.lastFetchTime = Date.now();
        this.lastError = null;

        const updatedBatch: Record<string, AtmOptionRecord> = {};

        for (const [rawSym, rawRecord] of Object.entries(data.premiums)) {
          if (!rawRecord || typeof rawRecord !== 'object') continue;
          const rec = rawRecord as Partial<AtmOptionRecord>;
          const sym = rawSym.toUpperCase().trim();

          // Zero-Fake-Data check: require valid strike and at least one positive LTP
          const strike = Number(rec.strike);
          const ceLtp = Number(rec.ceLtp ?? 0);
          const peLtp = Number(rec.peLtp ?? 0);

          if (!Number.isFinite(strike) || strike <= 0) continue;
          if (ceLtp <= 0 && peLtp <= 0) continue; // Skip dead/unquoted instruments

          const normalized: AtmOptionRecord = {
            symbol: sym,
            strike,
            expiry: Number(rec.expiry ?? 0),
            ceKey: String(rec.ceKey ?? ''),
            peKey: String(rec.peKey ?? ''),
            ceLtp,
            peLtp,
            ceBid: Number.isFinite(rec.ceBid) && (rec.ceBid as number) > 0 ? rec.ceBid : undefined,
            ceAsk: Number.isFinite(rec.ceAsk) && (rec.ceAsk as number) > 0 ? rec.ceAsk : undefined,
            peBid: Number.isFinite(rec.peBid) && (rec.peBid as number) > 0 ? rec.peBid : undefined,
            peAsk: Number.isFinite(rec.peAsk) && (rec.peAsk as number) > 0 ? rec.peAsk : undefined,
            itmCeStrike: Number.isFinite(rec.itmCeStrike) && (rec.itmCeStrike as number) > 0 ? rec.itmCeStrike : undefined,
            itmCeLtp: Number.isFinite(rec.itmCeLtp) && (rec.itmCeLtp as number) > 0 ? rec.itmCeLtp : undefined,
            itmCeBid: Number.isFinite(rec.itmCeBid) && (rec.itmCeBid as number) > 0 ? rec.itmCeBid : undefined,
            itmCeAsk: Number.isFinite(rec.itmCeAsk) && (rec.itmCeAsk as number) > 0 ? rec.itmCeAsk : undefined,
            itmPeStrike: Number.isFinite(rec.itmPeStrike) && (rec.itmPeStrike as number) > 0 ? rec.itmPeStrike : undefined,
            itmPeLtp: Number.isFinite(rec.itmPeLtp) && (rec.itmPeLtp as number) > 0 ? rec.itmPeLtp : undefined,
            itmPeBid: Number.isFinite(rec.itmPeBid) && (rec.itmPeBid as number) > 0 ? rec.itmPeBid : undefined,
            itmPeAsk: Number.isFinite(rec.itmPeAsk) && (rec.itmPeAsk as number) > 0 ? rec.itmPeAsk : undefined,
            updatedAt: Number(rec.updatedAt ?? serverTs),
          };

          this.cache.set(sym, normalized);
          updatedBatch[sym] = normalized;

          // Dispatch to individual symbol listeners
          const symListeners = this.symbolListeners.get(sym);
          if (symListeners && symListeners.size > 0) {
            symListeners.forEach((fn) => {
              try {
                fn(normalized);
              } catch (err) {
                console.warn(`[OPTIONS_ATM_API] Error in listener for ${sym}:`, err);
              }
            });
          }
        }

        // Dispatch full batch to batch listeners
        if (Object.keys(updatedBatch).length > 0) {
          this.batchListeners.forEach((fn) => {
            try {
              fn(updatedBatch);
            } catch (err) {
              console.warn('[OPTIONS_ATM_API] Error in batch listener:', err);
            }
          });
        }

        return updatedBatch;
      } catch (err: any) {
        this.lastError = err?.message || 'Network error fetching ATM options';
        return null;
      } finally {
        this.inFlightPromise = null;
      }
    })();

    return this.inFlightPromise;
  }

  // ---------------------------------------------------------------------------
  // 4. ADAPTIVE POLLING & VISIBILITY WATCHDOG
  // ---------------------------------------------------------------------------

  public startAtmPolling(): void {
    if (this.isPollingActive) return;
    this.isPollingActive = true;
    void this.scheduleNextPoll(0);
  }

  public stopAtmPolling(): void {
    this.isPollingActive = false;
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private async scheduleNextPoll(delayMs?: number) {
    if (!this.isPollingActive) return;

    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }

    const isVisible = typeof document === 'undefined' || document.visibilityState === 'visible';
    const inSession = isMarketSessionActive();

    // Adaptive delay based on market status and tab visibility
    const interval =
      delayMs !== undefined
        ? delayMs
        : !isVisible
          ? SLOW_POLL_INTERVAL_MS
          : inSession
            ? FAST_POLL_INTERVAL_MS
            : SLOW_POLL_INTERVAL_MS;

    this.pollTimer = setTimeout(async () => {
      if (!this.isPollingActive) return;
      await this.fetchAtmQuotes(false);
      void this.scheduleNextPoll();
    }, interval);
  }

  private attachVisibilityWatchdog(): void {
    if (typeof document === 'undefined' || this.visibilityAttached) return;
    this.visibilityAttached = true;

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.isPollingActive) {
        const timeSinceLastFetch = Date.now() - this.lastFetchTime;
        // Express wakeup if tab has been hidden for more than 15 seconds
        if (timeSinceLastFetch > 15_000) {
          void this.scheduleNextPoll(0);
        }
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 5. EVENT-DRIVEN SUBSCRIPTION HOOKS
  // ---------------------------------------------------------------------------

  public subscribeAtmUpdates(fn: AtmBatchListener): () => void {
    this.batchListeners.add(fn);
    if (this.cache.size > 0) {
      try {
        fn(this.getAllAtmQuotes());
      } catch {
        // ignore subscriber sync error
      }
    }
    return () => {
      this.batchListeners.delete(fn);
    };
  }

  public subscribeSymbolAtm(symbol: string, fn: SymbolAtmListener): () => void {
    const clean = symbol.toUpperCase().trim();
    if (!this.symbolListeners.has(clean)) {
      this.symbolListeners.set(clean, new Set());
    }
    const set = this.symbolListeners.get(clean)!;
    set.add(fn);

    const current = this.getAtmQuote(clean);
    if (current) {
      try {
        fn(current);
      } catch {
        // ignore subscriber sync error
      }
    }

    return () => {
      set.delete(fn);
      if (set.size === 0) {
        this.symbolListeners.delete(clean);
      }
    };
  }
}

export const optionsAtmApi = new OptionsAtmApiService();

// Functional Exports
export const getAtmQuote = (symbol: string) => optionsAtmApi.getAtmQuote(symbol);
export const getAllAtmQuotes = () => optionsAtmApi.getAllAtmQuotes();
export const fetchAtmQuotes = (force?: boolean) => optionsAtmApi.fetchAtmQuotes(force);
export const detectAtmDrift = (symbol: string, spotLtp: number) => optionsAtmApi.detectAtmDrift(symbol, spotLtp);
export const startAtmPolling = () => optionsAtmApi.startAtmPolling();
export const stopAtmPolling = () => optionsAtmApi.stopAtmPolling();
export const subscribeAtmUpdates = (fn: AtmBatchListener) => optionsAtmApi.subscribeAtmUpdates(fn);
export const subscribeSymbolAtm = (symbol: string, fn: SymbolAtmListener) => optionsAtmApi.subscribeSymbolAtm(symbol, fn);