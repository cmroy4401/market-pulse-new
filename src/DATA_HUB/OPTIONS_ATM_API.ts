// src/DATA_HUB/OPTIONS_ATM_API.ts

import {
  API_ENDPOINTS,
  API_TIMEOUTS,
  buildApiUrl,
  calculateBackoffWithJitter,
  isBrowserOnline,
  isTabVisible,
} from './API_CONFIG';

import { sharedFetchJson } from './REQUEST_CACHE';

import type {
  AtmOptionRecord,
  SessionActivePredicate,
} from './MARKET_TYPES';

import { resolveIndexSymbol } from './MASTER_INDICES';
import { resolveStockSymbol } from './MASTER_STOCKS';
import { universeStore } from './UNIVERSE_STORE';

import {
  isMarketSessionTime,
  isExpirySettled,
  marketParts,
} from '../SHARED_LIB/SESSION';

export type { AtmOptionRecord };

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
  readonly lastErrorStatus: number | null;
}

interface AtmApiPayload {
  success?: boolean;
  premiums?: Record<string, unknown>;
  timestamp?: unknown;
  updatedAt?: unknown;
  error?: unknown;
}

type AtmBatchListener = (
  records: Record<string, AtmOptionRecord>
) => void;

type SymbolAtmListener = (
  record: AtmOptionRecord | null
) => void;

const FAST = 20_000;
const SLOW = 90_000;
const DRIFT_COOLDOWN = 5_000;
const ROLLOVER_COOLDOWN = 60_000;

function num(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }

  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  return undefined;
}

function positive(value: unknown): number | undefined {
  const parsed = num(value);

  return parsed !== undefined && parsed > 0
    ? parsed
    : undefined;
}

function nonnegative(value: unknown): number | undefined {
  const parsed = num(value);

  return parsed !== undefined && parsed >= 0
    ? parsed
    : undefined;
}

function symbolOf(raw: string): string {
  const symbol = (raw || '').trim();

  if (!symbol) {
    return '';
  }

  return (
    universeStore.getInstrument(symbol)?.symbol ??
    resolveIndexSymbol(symbol) ??
    resolveStockSymbol(symbol) ??
    symbol.toUpperCase()
  );
}

function equal(
  previous: AtmOptionRecord | undefined,
  next: AtmOptionRecord
): boolean {
  if (!previous) return false;

  const keys = Object.keys(next) as Array<
    keyof AtmOptionRecord
  >;

  return (
    keys.length === Object.keys(previous).length &&
    keys.every((key) => previous[key] === next[key])
  );
}

class OptionsAtmApiService {
  private cache = new Map<string, AtmOptionRecord>();

  private lastServerTimestamp = 0;
  private lastFetchTime = 0;
  private lastRollover = 0;

  private lastError: string | null = null;
  private lastErrorStatus: number | null = null;

  private retryAfter = 0;
  private errors = 0;
  private polling = false;

  private timer: ReturnType<typeof setTimeout> | null = null;

  private inFlight:
    | Promise<Record<string, AtmOptionRecord> | null>
    | null = null;

  private generation = 0;

  private driftTimes = new Map<string, number>();

  private session: SessionActivePredicate =
    isMarketSessionTime;

  private batchListeners = new Set<AtmBatchListener>();

  private symbolListeners = new Map<
    string,
    Set<SymbolAtmListener>
  >();

  private visibilityHandler: (() => void) | null = null;
  private onlineHandler: (() => void) | null = null;

  constructor() {
    this.attach();
  }

  public setSessionActivePredicate(
    fn: SessionActivePredicate
  ): void {
    this.session = fn;
  }

  private expired(
    expiry: number,
    now = Date.now()
  ): boolean {
    if (!(expiry > 0)) {
      return false;
    }

    const ms = expiry > 1e12
      ? expiry
      : expiry * 1000;

    const expiryDate = marketParts(ms).dateKey;
    const today = marketParts(now).dateKey;

    return (
      expiryDate < today ||
      (
        expiryDate === today &&
        isExpirySettled(expiryDate, now)
      )
    );
  }

  private refreshRollover(): void {
    const now = Date.now();

    if (
      now - this.lastRollover >= ROLLOVER_COOLDOWN &&
      isBrowserOnline() &&
      this.session(now)
    ) {
      this.lastRollover = now;
      void this.fetchAtmQuotes(true);
    }
  }

  public getAtmPremium(
    symbol: string
  ): AtmOptionRecord | null {
    const clean = symbolOf(symbol);
    const record = this.cache.get(clean);

    if (!record) {
      return null;
    }

    if (this.expired(record.expiry)) {
      this.cache.delete(clean);
      this.refreshRollover();
      return null;
    }

    return record;
  }

  public getAtmQuote(
    symbol: string
  ): AtmOptionRecord | null {
    return this.getAtmPremium(symbol);
  }

  public getAllAtmQuotes(): Record<string, AtmOptionRecord> {
    const result: Record<string, AtmOptionRecord> = {};
    const now = Date.now();

    for (const [symbol, quote] of this.cache) {
      if (!this.expired(quote.expiry, now)) {
        result[symbol] = quote;
      }
    }

    return result;
  }

  public getStatus(): AtmApiStatus {
    return {
      isPolling: this.polling,
      lastFetchAt: this.lastFetchTime,
      serverTimestamp: this.lastServerTimestamp,
      totalCached: this.cache.size,
      lastError: this.lastError,
      lastErrorStatus: this.lastErrorStatus,
    };
  }

  private actualStrikes(symbol: string): number[] {
    const record = this.getAtmPremium(symbol);

    if (!record) {
      return [];
    }

    return Array.from(
      new Set(
        [
          record.strike,
          record.itmCeStrike,
          record.itmPeStrike,
        ].filter(
          (value): value is number =>
            typeof value === 'number' &&
            Number.isFinite(value) &&
            value > 0
        )
      )
    ).sort((a, b) => a - b);
  }

  /**
   * Interval between available reported strikes.
   * Returns 0 if fewer than two strikes are available.
   */
  public getStrikeStep(
    symbol: string,
    _spotLtp: number
  ): number {
    const strikes = this.actualStrikes(symbol);
    let minimum = Infinity;

    for (let i = 1; i < strikes.length; i++) {
      minimum = Math.min(
        minimum,
        strikes[i] - strikes[i - 1]
      );
    }

    return Number.isFinite(minimum) ? minimum : 0;
  }

  /**
   * Nearest among reported strikes only.
   * 0 means unavailable; this is not a full-chain lookup.
   */
  public calculateAtmStrike(
    symbol: string,
    spotLtp: number
  ): number {
    if (
      !Number.isFinite(spotLtp) ||
      spotLtp <= 0
    ) {
      return 0;
    }

    const strikes = this.actualStrikes(symbol);

    if (!strikes.length) {
      return 0;
    }

    return strikes.reduce((best, strike) =>
      Math.abs(strike - spotLtp) <
      Math.abs(best - spotLtp)
        ? strike
        : best
    );
  }

  public detectAtmDrift(
    symbol: string,
    spotLtp: number
  ): AtmDriftReport {
    const clean = symbolOf(symbol);

    const cachedStrike =
      this.getAtmPremium(clean)?.strike ?? 0;

    const targetAtmStrike =
      this.calculateAtmStrike(clean, spotLtp);

    const step = this.getStrikeStep(clean, spotLtp);

    const hasShifted =
      cachedStrike > 0 &&
      targetAtmStrike > 0 &&
      step > 0 &&
      targetAtmStrike !== cachedStrike &&
      Math.abs(spotLtp - cachedStrike) >= step * 0.7;

    return {
      symbol: clean,
      spotLtp,
      cachedStrike,
      targetAtmStrike,
      hasShifted,
      shiftDeltaPts: hasShifted
        ? targetAtmStrike - cachedStrike
        : 0,
    };
  }

  public refreshIfAtmDrifted(
    symbol: string,
    spotLtp: number
  ): AtmDriftReport {
    const report = this.detectAtmDrift(symbol, spotLtp);
    const now = Date.now();

    if (
      report.hasShifted &&
      isBrowserOnline() &&
      this.session(now) &&
      now - (this.driftTimes.get(report.symbol) ?? 0) >=
        DRIFT_COOLDOWN
    ) {
      this.driftTimes.set(report.symbol, now);
      void this.fetchAtmQuotes(true);
    }

    return report;
  }

  public async fetchAtmQuotes(
    force = false
  ): Promise<Record<string, AtmOptionRecord> | null> {
    if (!isBrowserOnline()) {
      this.lastError = 'Network offline';
      this.lastErrorStatus = 0;
      return null;
    }

    // Share an already-running request, including forced calls.
    if (this.inFlight) {
      return this.inFlight;
    }

    const generation = this.generation;

    const job = (async (): Promise<
      Record<string, AtmOptionRecord> | null
    > => {
      try {
        const res = await sharedFetchJson<AtmApiPayload>(
          buildApiUrl(API_ENDPOINTS.OPTIONS_ATM),
          {
            method: 'GET',
            headers: { Accept: 'application/json' },
            cache: 'no-store',
          },
          {
            ttlMs: force ? 0 : 2_000,
            swrMs: 0,
            timeoutMs: API_TIMEOUTS.OPTIONS_ATM,
            bypassCache: force,
            clonePayload: false,
            tags: ['options', 'atm'],
          }
        );

        if (generation !== this.generation) {
          return null;
        }

        if (
          !res.ok ||
          res.data?.success !== true ||
          !res.data.premiums ||
          typeof res.data.premiums !== 'object' ||
          Array.isArray(res.data.premiums)
        ) {
          this.errors += 1;
          this.lastErrorStatus = res.status;
          this.retryAfter = res.retryAfterMs ?? 0;

          this.lastError =
            (
              typeof res.data?.error === 'string' &&
              res.data.error
            ) ||
            res.error ||
            `Invalid ATM response (HTTP ${res.status})`;

          return null;
        }

        const now = Date.now();

        const serverTimestamp =
          num(res.data.updatedAt) ??
          num(res.data.timestamp) ??
          0;

        const changed: Record<string, AtmOptionRecord> = {};

        for (
          const [rawSymbol, value] of
          Object.entries(res.data.premiums)
        ) {
          if (
            !value ||
            typeof value !== 'object' ||
            Array.isArray(value)
          ) {
            continue;
          }

          const raw = value as Record<string, unknown>;

          const symbol = symbolOf(rawSymbol);
          const strike = positive(raw.strike);
          const expiry = num(raw.expiry) ?? 0;

          if (
            !symbol ||
            strike === undefined ||
            this.expired(expiry, now)
          ) {
            continue;
          }

          const ceLtp = positive(raw.ceLtp);
          const peLtp = positive(raw.peLtp);
          const itmCeLtp = positive(raw.itmCeLtp);
          const itmPeLtp = positive(raw.itmPeLtp);

          if (
            !ceLtp &&
            !peLtp &&
            !itmCeLtp &&
            !itmPeLtp
          ) {
            continue;
          }

          const quote: AtmOptionRecord = Object.freeze({
            symbol,
            strike,
            expiry,

            ceKey:
              typeof raw.ceKey === 'string'
                ? raw.ceKey
                : '',

            peKey:
              typeof raw.peKey === 'string'
                ? raw.peKey
                : '',

            // Legacy normalized type requires numeric ATM leg LTPs.
            ceLtp: ceLtp ?? 0,
            peLtp: peLtp ?? 0,

            ceBid: nonnegative(raw.ceBid),
            ceAsk: nonnegative(raw.ceAsk),
            ceOi: nonnegative(raw.ceOi),

            peBid: nonnegative(raw.peBid),
            peAsk: nonnegative(raw.peAsk),
            peOi: nonnegative(raw.peOi),

            itmCeStrike: positive(raw.itmCeStrike),

            itmCeKey:
              typeof raw.itmCeKey === 'string' &&
              raw.itmCeKey
                ? raw.itmCeKey
                : undefined,

            itmCeLtp,
            itmCeBid: nonnegative(raw.itmCeBid),
            itmCeAsk: nonnegative(raw.itmCeAsk),
            itmCeOi: nonnegative(raw.itmCeOi),

            itmPeStrike: positive(raw.itmPeStrike),

            itmPeKey:
              typeof raw.itmPeKey === 'string' &&
              raw.itmPeKey
                ? raw.itmPeKey
                : undefined,

            itmPeLtp,
            itmPeBid: nonnegative(raw.itmPeBid),
            itmPeAsk: nonnegative(raw.itmPeAsk),
            itmPeOi: nonnegative(raw.itmPeOi),

            updatedAt:
              num(raw.updatedAt) ??
              serverTimestamp,
          });

          const old = this.cache.get(symbol);

          if (
            old?.updatedAt &&
            quote.updatedAt &&
            quote.updatedAt < old.updatedAt
          ) {
            continue;
          }

          if (equal(old, quote)) {
            continue;
          }

          this.cache.set(symbol, quote);
          changed[symbol] = quote;

          for (
            const fn of
            this.symbolListeners.get(symbol) ?? []
          ) {
            try {
              fn(quote);
            } catch {
              // Isolate subscriber errors.
            }
          }
        }

        this.lastServerTimestamp = serverTimestamp;
        this.lastFetchTime = now;
        this.lastError = null;
        this.lastErrorStatus = null;
        this.retryAfter = 0;
        this.errors = 0;

        if (Object.keys(changed).length) {
          for (const fn of this.batchListeners) {
            try {
              fn(changed);
            } catch {
              // Isolate subscriber errors.
            }
          }
        }

        return this.getAllAtmQuotes();
      } catch (error) {
        if (generation === this.generation) {
          this.errors += 1;
          this.lastErrorStatus = 0;
          this.retryAfter = 0;

          this.lastError =
            error instanceof Error
              ? error.message
              : 'Network error fetching ATM options';
        }

        return null;
      }
    })();

    this.inFlight = job;

    try {
      return await job;
    } finally {
      if (this.inFlight === job) {
        this.inFlight = null;
      }
    }
  }

  public startAtmPolling(): void {
    if (this.polling) return;

    this.polling = true;
    this.attach();
    this.schedule(0);
  }

  public stopAtmPolling(): void {
    this.polling = false;

    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  public clearCache(): void {
    this.generation += 1;
    this.inFlight = null;

    const oldSymbols = [...this.cache.keys()];

    this.cache.clear();
    this.driftTimes.clear();

    this.lastServerTimestamp = 0;
    this.lastFetchTime = 0;
    this.lastRollover = 0;
    this.lastError = null;
    this.lastErrorStatus = null;
    this.retryAfter = 0;
    this.errors = 0;

    for (const symbol of oldSymbols) {
      for (
        const fn of
        this.symbolListeners.get(symbol) ?? []
      ) {
        try {
          fn(null);
        } catch {
          // Isolate subscriber errors.
        }
      }
    }
  }

  public destroy(): void {
    this.stopAtmPolling();

    this.generation += 1;
    this.inFlight = null;

    if (
      typeof document !== 'undefined' &&
      this.visibilityHandler
    ) {
      document.removeEventListener(
        'visibilitychange',
        this.visibilityHandler
      );
    }

    if (
      typeof window !== 'undefined' &&
      this.onlineHandler
    ) {
      window.removeEventListener(
        'online',
        this.onlineHandler
      );
    }

    this.visibilityHandler = null;
    this.onlineHandler = null;

    this.batchListeners.clear();
    this.symbolListeners.clear();
  }

  private schedule(delay?: number): void {
    if (!this.polling) {
      return;
    }

    if (this.timer !== null) {
      clearTimeout(this.timer);
    }

    let interval =
      !isBrowserOnline() || !isTabVisible()
        ? SLOW
        : this.session(Date.now())
          ? FAST
          : SLOW;

    if (this.errors) {
      interval = Math.max(
        interval,
        calculateBackoffWithJitter(
          this.errors,
          2_000,
          30_000
        ),
        this.retryAfter
      );
    }

    const wait = Math.max(
      delay ?? interval,
      this.retryAfter
    );

    this.timer = setTimeout(
      async () => {
        this.timer = null;

        if (!this.polling) {
          return;
        }

        if (isBrowserOnline() && isTabVisible()) {
          await this.fetchAtmQuotes(false);
        }

        this.schedule();
      },
      Math.min(wait, 2_147_483_647)
    );
  }

  private attach(): void {
    if (
      typeof document !== 'undefined' &&
      !this.visibilityHandler
    ) {
      this.visibilityHandler = () => {
        if (
          document.visibilityState === 'visible' &&
          this.polling &&
          isBrowserOnline() &&
          Date.now() - this.lastFetchTime > 15_000
        ) {
          this.schedule(0);
        }
      };

      document.addEventListener(
        'visibilitychange',
        this.visibilityHandler
      );
    }

    if (
      typeof window !== 'undefined' &&
      !this.onlineHandler
    ) {
      this.onlineHandler = () => {
        if (this.polling && isTabVisible()) {
          this.schedule(0);
        }
      };

      window.addEventListener(
        'online',
        this.onlineHandler
      );
    }
  }

  public subscribeAtmUpdates(
    fn: AtmBatchListener
  ): () => void {
    this.batchListeners.add(fn);

    const active = this.getAllAtmQuotes();

    if (Object.keys(active).length) {
      try {
        fn(active);
      } catch {
        // Isolate subscriber errors.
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
    const clean = symbolOf(symbol);
    let listeners = this.symbolListeners.get(clean);

    if (!listeners) {
      listeners = new Set();
      this.symbolListeners.set(clean, listeners);
    }

    listeners.add(fn);

    const current = this.getAtmPremium(clean);

    if (current) {
      try {
        fn(current);
      } catch {
        // Isolate subscriber errors.
      }
    }

    const target = listeners;

    return () => {
      target.delete(fn);

      if (
        !target.size &&
        this.symbolListeners.get(clean) === target
      ) {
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

export const getAllAtmQuotes = () =>
  optionsAtmApi.getAllAtmQuotes();

export const fetchAtmQuotes = (force?: boolean) =>
  optionsAtmApi.fetchAtmQuotes(force);

export const detectAtmDrift = (
  symbol: string,
  spotLtp: number
) => optionsAtmApi.detectAtmDrift(symbol, spotLtp);

export const refreshIfAtmDrifted = (
  symbol: string,
  spotLtp: number
) => optionsAtmApi.refreshIfAtmDrifted(symbol, spotLtp);

export const startAtmPolling = () =>
  optionsAtmApi.startAtmPolling();

export const stopAtmPolling = () =>
  optionsAtmApi.stopAtmPolling();

export const subscribeAtmUpdates = (
  fn: AtmBatchListener
) => optionsAtmApi.subscribeAtmUpdates(fn);

export const subscribeSymbolAtm = (
  symbol: string,
  fn: SymbolAtmListener
) => optionsAtmApi.subscribeSymbolAtm(symbol, fn);