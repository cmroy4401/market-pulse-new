// src/DATA_HUB/OPTIONS_ATM_API.ts

import {
  API_ENDPOINTS,
  API_TIMEOUTS,
  buildApiUrl,
  isTabVisible,
} from './API_CONFIG';
import { sharedFetchJson } from './REQUEST_CACHE';
import type { AtmOptionRecord } from './MARKET_TYPES';
import { getIndexStrikeStep, resolveIndexSymbol } from './MASTER_INDICES';
import { resolveStockSymbol } from './MASTER_STOCKS';

export type { AtmOptionRecord };

/**
 * ============================================================================
 * LIVE ATM & 1-ITM OPTION PREMIUMS API (/api/options/atm)
 * Single Responsibility: Fast 20s ATM/1-ITM option LTP/OI cache, adaptive poller,
 * monotonic race-condition guard, shallow-diff listener guard, and proactive
 * ATM strike drift detector.
 * Zero UI, Zero Fake Prices, Zero Legacy Imports, Strict TypeScript.
 * ============================================================================
 */

export interface AtmDriftReport {
  readonly symbol: string;
  readonly spotLtp: number;
  readonly cachedStrike: number;
  readonly targetAtmStrike: number;
  readonly hasShifted: boolean;
  readonly shiftDeltaPts: number;
}

export interface AtmApiStatus {
  readonly isPolling: boolean;
  readonly lastFetchAt: number;
  readonly serverTimestamp: number;
  readonly totalCached: number;
  readonly lastError: string | null;
}

interface AtmApiPayload {
  success?: boolean;
  premiums?: Record<string, unknown>;
  timestamp?: unknown;
  updatedAt?: unknown;
  error?: unknown;
}

type AtmBatchListener = (records: Record<string, AtmOptionRecord>) => void;
type SymbolAtmListener = (record: AtmOptionRecord | null) => void;
type SessionActivePredicate = (nowMs: number) => boolean;

const FAST_POLL_INTERVAL_MS = 20_000;
const SLOW_POLL_INTERVAL_MS = 90_000;
const CACHE_TTL_MS = 2_000;
const DRIFT_REFRESH_COOLDOWN_MS = 5_000;

const IST_OFFSET_MS = 330 * 60_000;
const SESSION_OPEN_MIN = 9 * 60 + 15; // 09:15 IST
const SESSION_CLOSE_MIN = 15 * 60 + 40; // 15:40 IST (CAS close)

const NSE_HOLIDAY_INTS = new Set<number>([
  20250226, 20250314, 20250331, 20250410, 20250414, 20250418, 20250501,
  20250815, 20250827, 20251002, 20251021, 20251022, 20251105, 20251225,
  20260115, 20260126, 20260303, 20260326, 20260331, 20260403, 20260414,
  20260501, 20260528, 20260626, 20260914, 20261002, 20261020, 20261110,
  20261124, 20261225, 20270126, 20270308, 20270322, 20270414, 20270416,
  20270420, 20270815, 20270905, 20271002, 20271018, 20271029, 20271225,
]);

function defaultIsMarketSessionActive(nowMs = Date.now()): boolean {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  const day = ist.getUTCDay();
  if (day === 0 || day === 6) return false;

  const dateInt =
    ist.getUTCFullYear() * 10000 +
    (ist.getUTCMonth() + 1) * 100 +
    ist.getUTCDate();
  if (NSE_HOLIDAY_INTS.has(dateInt)) return false;

  const min = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return min >= SESSION_OPEN_MIN && min <= SESSION_CLOSE_MIN;
}

function readFinite(val: unknown): number | undefined {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : undefined;
  }
  if (typeof val === 'string' && val.trim().length > 0) {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function readPositive(val: unknown): number | undefined {
  const num = readFinite(val);
  return num !== undefined && num > 0 ? num : undefined;
}

function canonicalizeSymbol(raw: string): string {
  if (!raw) return '';
  return (
    resolveIndexSymbol(raw) ??
    resolveStockSymbol(raw) ??
    raw.toUpperCase().trim()
  );
}

/**
 * Structural equality guard across all price, depth, OI, and strike fields
 * so unchanged 20s poll cycles preserve object references and emit zero re-renders.
 */
function isAtmRecordUnchanged(
  prev: AtmOptionRecord | undefined,
  next: AtmOptionRecord
): boolean {
  if (!prev) return false;
  return (
    prev.strike === next.strike &&
    prev.expiry === next.expiry &&
    prev.ceKey === next.ceKey &&
    prev.peKey === next.peKey &&
    prev.ceLtp === next.ceLtp &&
    prev.peLtp === next.peLtp &&
    prev.ceBid === next.ceBid &&
    prev.ceAsk === next.ceAsk &&
    prev.ceOi === next.ceOi &&
    prev.peBid === next.peBid &&
    prev.peAsk === next.peAsk &&
    prev.peOi === next.peOi &&
    prev.itmCeStrike === next.itmCeStrike &&
    prev.itmCeKey === next.itmCeKey &&
    prev.itmCeLtp === next.itmCeLtp &&
    prev.itmCeBid === next.itmCeBid &&
    prev.itmCeAsk === next.itmCeAsk &&
    prev.itmCeOi === next.itmCeOi &&
    prev.itmPeStrike === next.itmPeStrike &&
    prev.itmPeKey === next.itmPeKey &&
    prev.itmPeLtp === next.itmPeLtp &&
    prev.itmPeBid === next.itmPeBid &&
    prev.itmPeAsk === next.itmPeAsk &&
    prev.itmPeOi === next.itmPeOi
  );
}

class OptionsAtmApiService {
  private cache = new Map<string, AtmOptionRecord>();
  private lastServerTimestamp = 0;
  private lastFetchTime = 0;
  private lastError: string | null = null;
  private isPollingActive = false;
  private pollTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  private inFlightPromise: Promise<Record<string, AtmOptionRecord> | null> | null =
    null;
  private fetchSeq = 0;
  private appliedSeq = 0;

  private lastDriftRefreshBySymbol = new Map<string, number>();
  private sessionPredicate: SessionActivePredicate =
    defaultIsMarketSessionActive;

  private batchListeners = new Set<AtmBatchListener>();
  private symbolListeners = new Map<string, Set<SymbolAtmListener>>();
  private visibilityHandler: (() => void) | null = null;

  constructor() {
    this.attachVisibilityWatchdog();
  }

  public setSessionActivePredicate(predicate: SessionActivePredicate): void {
    this.sessionPredicate = predicate;
  }

  // ---------------------------------------------------------------------------
  // 1. PUBLIC GETTERS (O(1) Canonical Lookups)
  // ---------------------------------------------------------------------------

  public getAtmPremium(symbol: string): AtmOptionRecord | null {
    if (!symbol) return null;
    const sym = canonicalizeSymbol(symbol);
    return this.cache.get(sym) ?? null;
  }

  public getAtmQuote(symbol: string): AtmOptionRecord | null {
    return this.getAtmPremium(symbol);
  }

  public getAllAtmQuotes(): Record<string, AtmOptionRecord> {
    const result: Record<string, AtmOptionRecord> = {};
    this.cache.forEach((quote, sym) => {
      result[sym] = quote;
    });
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
  // 2. ATM STRIKE DRIFT DETECTION & PROACTIVE REFRESH
  // ---------------------------------------------------------------------------

  public getStrikeStep(symbol: string, spotLtp: number): number {
    const clean = canonicalizeSymbol(symbol);
    const indexStep = getIndexStrikeStep(clean);
    if (indexStep && indexStep > 0) return indexStep;

    if (spotLtp >= 10_000) return 200;
    if (spotLtp >= 5_000) return 100;
    if (spotLtp >= 2_000) return 50;
    if (spotLtp >= 1_000) return 20;
    if (spotLtp >= 400) return 10;
    if (spotLtp >= 150) return 5;
    return 2.5;
  }

  public calculateAtmStrike(symbol: string, spotLtp: number): number {
    if (!(spotLtp > 0)) return 0;
    const step = this.getStrikeStep(symbol, spotLtp);
    return Math.round(spotLtp / step) * step;
  }

  public detectAtmDrift(symbol: string, spotLtp: number): AtmDriftReport {
    const clean = canonicalizeSymbol(symbol);
    const currentCached = this.getAtmPremium(clean);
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

    return {
      symbol: clean,
      spotLtp,
      cachedStrike,
      targetAtmStrike,
      hasShifted: cachedStrike !== targetAtmStrike,
      shiftDeltaPts: targetAtmStrike - cachedStrike,
    };
  }

  /**
   * Proactively triggers a fresh `/api/options/atm` fetch when live spot price
   * shifts the ATM strike, guarded by a 5-second per-symbol cooldown.
   */
  public refreshIfAtmDrifted(symbol: string, spotLtp: number): AtmDriftReport {
    const report = this.detectAtmDrift(symbol, spotLtp);
    if (report.hasShifted) {
      const now = Date.now();
      const lastTriggered =
        this.lastDriftRefreshBySymbol.get(report.symbol) ?? 0;
      if (now - lastTriggered >= DRIFT_REFRESH_COOLDOWN_MS) {
        this.lastDriftRefreshBySymbol.set(report.symbol, now);
        void this.fetchAtmQuotes(true);
      }
    }
    return report;
  }

  // ---------------------------------------------------------------------------
  // 3. SINGLE-PASS DEDUPLICATED FETCH (/api/options/atm) WITH RACE GUARD
  // ---------------------------------------------------------------------------

  public async fetchAtmQuotes(
    force = false
  ): Promise<Record<string, AtmOptionRecord> | null> {
    if (this.inFlightPromise && !force) {
      return this.inFlightPromise;
    }

    const currentSeq = ++this.fetchSeq;
    const endpoint = buildApiUrl(API_ENDPOINTS.OPTIONS_ATM);

    const run = (async (): Promise<Record<string, AtmOptionRecord> | null> => {
      try {
        const res = await sharedFetchJson<AtmApiPayload>(
          endpoint,
          {
            method: 'GET',
            headers: { Accept: 'application/json' },
            cache: 'no-store',
          },
          {
            ttlMs: force ? 0 : CACHE_TTL_MS,
            timeoutMs: API_TIMEOUTS.OPTIONS_ATM,
            bypassCache: force,
          }
        );

        // Monotonic sequence guard: discard if a newer request has already applied
        if (currentSeq < this.appliedSeq) {
          return this.getAllAtmQuotes();
        }

        if (!res.ok) {
          this.lastError =
            res.error || `HTTP ${res.status}: Failed to fetch ATM options`;
          return null;
        }

        const data = res.data;
        if (
          !data ||
          !data.success ||
          !data.premiums ||
          typeof data.premiums !== 'object' ||
          Array.isArray(data.premiums)
        ) {
          this.lastError =
            typeof data?.error === 'string'
              ? data.error
              : 'Invalid /api/options/atm payload structure';
          return null;
        }

        this.appliedSeq = currentSeq;

        const serverTs =
          readFinite(data.updatedAt) ??
          readFinite(data.timestamp) ??
          Date.now();

        this.lastFetchTime = Date.now();
        this.lastError = null;

        const updatedBatch: Record<string, AtmOptionRecord> = {};
        let newestRecordTs = 0;

        for (const [rawSym, rawRecord] of Object.entries(data.premiums)) {
          if (
            !rawRecord ||
            typeof rawRecord !== 'object' ||
            Array.isArray(rawRecord)
          ) {
            continue;
          }
          const rec = rawRecord as Record<string, unknown>;
          const sym = canonicalizeSymbol(rawSym);
          if (!sym) continue;

          const strike = readPositive(rec.strike);
          if (strike === undefined) continue;

          const ceLtp = readFinite(rec.ceLtp) ?? 0;
          const peLtp = readFinite(rec.peLtp) ?? 0;
          const itmCeLtp = readPositive(rec.itmCeLtp);
          const itmPeLtp = readPositive(rec.itmPeLtp);

          // Zero Fake Data guard: skip dead/unquoted contracts with no positive LTP
          if (ceLtp <= 0 && peLtp <= 0 && !itmCeLtp && !itmPeLtp) continue;

          const recUpdatedAt = readFinite(rec.updatedAt) ?? serverTs;
          if (recUpdatedAt > newestRecordTs) {
            newestRecordTs = recUpdatedAt;
          }

          const normalized: AtmOptionRecord = {
            symbol: sym,
            strike,
            expiry: readFinite(rec.expiry) ?? 0,
            ceKey: typeof rec.ceKey === 'string' ? rec.ceKey : '',
            peKey: typeof rec.peKey === 'string' ? rec.peKey : '',
            ceLtp: ceLtp > 0 ? ceLtp : 0,
            peLtp: peLtp > 0 ? peLtp : 0,
            ceBid: readPositive(rec.ceBid),
            ceAsk: readPositive(rec.ceAsk),
            ceOi: readPositive(rec.ceOi),
            peBid: readPositive(rec.peBid),
            peAsk: readPositive(rec.peAsk),
            peOi: readPositive(rec.peOi),
            itmCeStrike: readPositive(rec.itmCeStrike),
            itmCeKey:
              typeof rec.itmCeKey === 'string' && rec.itmCeKey
                ? rec.itmCeKey
                : undefined,
            itmCeLtp,
            itmCeBid: readPositive(rec.itmCeBid),
            itmCeAsk: readPositive(rec.itmCeAsk),
            itmCeOi: readPositive(rec.itmCeOi),
            itmPeStrike: readPositive(rec.itmPeStrike),
            itmPeKey:
              typeof rec.itmPeKey === 'string' && rec.itmPeKey
                ? rec.itmPeKey
                : undefined,
            itmPeLtp,
            itmPeBid: readPositive(rec.itmPeBid),
            itmPeAsk: readPositive(rec.itmPeAsk),
            itmPeOi: readPositive(rec.itmPeOi),
            updatedAt: recUpdatedAt,
          };

          const prev = this.cache.get(sym);
          if (isAtmRecordUnchanged(prev, normalized)) {
            continue;
          }

          this.cache.set(sym, normalized);
          updatedBatch[sym] = normalized;

          const symListeners = this.symbolListeners.get(sym);
          if (symListeners && symListeners.size > 0) {
            symListeners.forEach((fn) => {
              try {
                fn(normalized);
              } catch {
                // isolate subscriber error
              }
            });
          }
        }

        this.lastServerTimestamp =
          newestRecordTs > 0 ? newestRecordTs : serverTs;

        if (Object.keys(updatedBatch).length > 0) {
          this.batchListeners.forEach((fn) => {
            try {
              fn(updatedBatch);
            } catch {
              // isolate subscriber error
            }
          });
        }

        return updatedBatch;
      } catch (err: unknown) {
        if (currentSeq >= this.appliedSeq) {
          this.lastError =
            err instanceof Error
              ? err.message
              : 'Network error fetching ATM options';
        }
        return null;
      } finally {
        if (this.inFlightPromise === run) {
          this.inFlightPromise = null;
        }
      }
    })();

    this.inFlightPromise = run;
    return run;
  }

  // ---------------------------------------------------------------------------
  // 4. ADAPTIVE POLLING & VISIBILITY WATCHDOG
  // ---------------------------------------------------------------------------

  public startAtmPolling(): void {
    if (this.isPollingActive) return;
    this.isPollingActive = true;
    this.attachVisibilityWatchdog();
    this.scheduleNextPoll(0);
  }

  public stopAtmPolling(): void {
    this.isPollingActive = false;
    if (this.pollTimer !== null) {
      globalThis.clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  public clearCache(): void {
    this.cache.clear();
    this.lastDriftRefreshBySymbol.clear();
    this.lastServerTimestamp = 0;
    this.lastFetchTime = 0;
    this.lastError = null;
  }

  public destroy(): void {
    this.stopAtmPolling();
    if (typeof document !== 'undefined' && this.visibilityHandler) {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
    this.batchListeners.clear();
    this.symbolListeners.clear();
  }

  private scheduleNextPoll(delayMs?: number): void {
    if (!this.isPollingActive) return;

    if (this.pollTimer !== null) {
      globalThis.clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }

    const visible = isTabVisible();
    const inSession = this.sessionPredicate(Date.now());

    const interval =
      delayMs !== undefined
        ? delayMs
        : !visible
          ? SLOW_POLL_INTERVAL_MS
          : inSession
            ? FAST_POLL_INTERVAL_MS
            : SLOW_POLL_INTERVAL_MS;

    this.pollTimer = globalThis.setTimeout(async () => {
      if (!this.isPollingActive) return;
      await this.fetchAtmQuotes(false);
      this.scheduleNextPoll();
    }, interval);
  }

  private attachVisibilityWatchdog(): void {
    if (typeof document === 'undefined' || this.visibilityHandler !== null) {
      return;
    }

    this.visibilityHandler = () => {
      if (document.visibilityState === 'visible' && this.isPollingActive) {
        const elapsed = Date.now() - this.lastFetchTime;
        if (elapsed > 15_000) {
          this.scheduleNextPoll(0);
        }
      }
    };

    document.addEventListener('visibilitychange', this.visibilityHandler);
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
        // isolate subscriber sync error
      }
    }
    return () => {
      this.batchListeners.delete(fn);
    };
  }

  public subscribeSymbolAtm(
    symbol: string,
    fn: SymbolAtmListener
  ): () => void {
    const clean = canonicalizeSymbol(symbol);
    if (!this.symbolListeners.has(clean)) {
      this.symbolListeners.set(clean, new Set());
    }
    const set = this.symbolListeners.get(clean)!;
    set.add(fn);

    const current = this.getAtmPremium(clean);
    if (current) {
      try {
        fn(current);
      } catch {
        // isolate subscriber sync error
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

export const getAtmPremium = (symbol: string) =>
  optionsAtmApi.getAtmPremium(symbol);
export const getAtmQuote = (symbol: string) =>
  optionsAtmApi.getAtmQuote(symbol);
export const getAllAtmQuotes = () => optionsAtmApi.getAllAtmQuotes();
export const fetchAtmQuotes = (force?: boolean) =>
  optionsAtmApi.fetchAtmQuotes(force);
export const detectAtmDrift = (symbol: string, spotLtp: number) =>
  optionsAtmApi.detectAtmDrift(symbol, spotLtp);
export const refreshIfAtmDrifted = (symbol: string, spotLtp: number) =>
  optionsAtmApi.refreshIfAtmDrifted(symbol, spotLtp);
export const startAtmPolling = () => optionsAtmApi.startAtmPolling();
export const stopAtmPolling = () => optionsAtmApi.stopAtmPolling();
export const subscribeAtmUpdates = (fn: AtmBatchListener) =>
  optionsAtmApi.subscribeAtmUpdates(fn);
export const subscribeSymbolAtm = (symbol: string, fn: SymbolAtmListener) =>
  optionsAtmApi.subscribeSymbolAtm(symbol, fn);