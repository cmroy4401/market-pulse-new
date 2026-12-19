// src/DATA_HUB/CANDLE_CACHE.ts

import { isAbortError, isBrowserOnline } from './API_CONFIG';

import {
  fetchHistoryCandles,
  fetchIntradayCandles,
  type RawCandleTuple,
} from './CANDLES_API';

import {
  CORE_EXPRESS_INDEX_SYMBOLS,
  resolveIndexSymbol,
} from './MASTER_INDICES';

import { resolveStockSymbol } from './MASTER_STOCKS';
import { universeStore } from './UNIVERSE_STORE';

import type {
  Quote,
  SessionActivePredicate,
} from './MARKET_TYPES';

import {
  isMarketSessionTime,
  marketParts,
  MARKET_OPEN_MINUTE,
} from '../SHARED_LIB/SESSION';

export type ResampleTimeframeMin =
  | 1
  | 3
  | 5
  | 15
  | 30
  | 60
  | 1440;

export interface CachedCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface OrbRange {
  readonly high: number;
  readonly low: number;
  readonly locked: boolean;
  readonly dateKey: string;
}

export interface CandleCacheStats {
  readonly symbols1m: number;
  readonly symbols5m: number;
  readonly queuedExpress: number;
  readonly queuedNormal: number;
  readonly activeWorkers: number;
  readonly orbLockedCount: number;
}

type CandleUpdateListener = (symbol: string) => void;

const IST_OFFSET_SEC = 330 * 60;
const DAY_MS = 86_400_000;
const MARKET_OPEN_MIN = MARKET_OPEN_MINUTE;
const ORB_LOCK_MIN = 9 * 60 + 30;
const STALE_TRADE_WINDOW_MS = 300_000;
const FUTURE_CLOCK_SKEW_MS = 30_000;

const MAX_1M_BARS = 2250;
const MAX_5M_BARS = 450;

const MAX_WORKERS = 4;
const WORKER_SPACING_MS = 120;
const RATE_LIMIT_PAUSE_MS = 4_000;
const SEED_FRESH_MS = 15 * 60_000;
const SEED_COOLDOWN_MS = 60_000;

const ORB_STORAGE_PREFIX = 'sp_orb_range_v3_';

const EXPRESS_INDICES_SET = new Set<string>(
  CORE_EXPRESS_INDEX_SYMBOLS
);

class CandleRingBuffer {
  private buffer: CachedCandle[];
  private head = 0;
  private tail = 0;
  private isFull = false;

  constructor(private capacity: number) {
    this.buffer = new Array<CachedCandle>(capacity);
  }

  public push(item: CachedCandle): void {
    this.buffer[this.head] = item;
    this.head = (this.head + 1) % this.capacity;

    if (this.isFull) {
      this.tail = this.head;
    } else if (this.head === 0) {
      this.isFull = true;
    }
  }

  public updateLast(item: CachedCandle): void {
    if (this.length() === 0) {
      this.push(item);
      return;
    }

    const lastIndex =
      this.head === 0
        ? this.capacity - 1
        : this.head - 1;

    this.buffer[lastIndex] = item;
  }

  public getLast(): CachedCandle | undefined {
    if (this.length() === 0) return undefined;

    const lastIndex =
      this.head === 0
        ? this.capacity - 1
        : this.head - 1;

    return this.buffer[lastIndex];
  }

  public length(): number {
    return this.isFull ? this.capacity : this.head;
  }

  public toArray(): CachedCandle[] {
    const length = this.length();
    const output = new Array<CachedCandle>(length);

    if (!this.isFull) {
      for (let i = 0; i < this.head; i++) {
        output[i] = { ...this.buffer[i] };
      }

      return output;
    }

    let index = 0;

    for (let i = this.tail; i < this.capacity; i++) {
      output[index++] = { ...this.buffer[i] };
    }

    for (let i = 0; i < this.tail; i++) {
      output[index++] = { ...this.buffer[i] };
    }

    return output;
  }
}

function canonicalizeSymbol(symbol: string): string {
  const clean = (symbol || '').trim();

  if (!clean) return '';

  return (
    universeStore.getInstrument(clean)?.symbol ??
    resolveIndexSymbol(clean) ??
    resolveStockSymbol(clean) ??
    clean.toUpperCase()
  );
}

function normalizeTimestampMs(
  rawTimestamp: string | number
): number {
  if (typeof rawTimestamp === 'number') {
    return rawTimestamp > 1e12
      ? rawTimestamp
      : rawTimestamp * 1000;
  }

  if (
    typeof rawTimestamp === 'string' &&
    rawTimestamp.trim() !== '' &&
    Number.isFinite(Number(rawTimestamp))
  ) {
    const value = Number(rawTimestamp);

    return value > 1e12 ? value : value * 1000;
  }

  const parsed = Date.parse(String(rawTimestamp));

  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function sessionBucketStartSec(
  timeSec: number,
  timeframe: ResampleTimeframeMin
): number {
  if (timeframe === 1) {
    return Math.floor(timeSec / 60) * 60;
  }

  const istSeconds = timeSec + IST_OFFSET_SEC;

  const istDayStart =
    Math.floor(istSeconds / 86_400) * 86_400;

  if (timeframe === 1440) {
    return istDayStart - IST_OFFSET_SEC;
  }

  const stepSeconds = timeframe * 60;
  const sessionOpenIst =
    istDayStart + MARKET_OPEN_MIN * 60;

  const offset = istSeconds - sessionOpenIst;

  if (offset <= 0) {
    return sessionOpenIst - IST_OFFSET_SEC;
  }

  return (
    sessionOpenIst +
    Math.floor(offset / stepSeconds) * stepSeconds -
    IST_OFFSET_SEC
  );
}

const sleep = (ms: number): Promise<void> =>
  new Promise<void>((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });

class SharedCandleCacheEngine {
  private buffers1m = new Map<string, CandleRingBuffer>();
  private buffers5m = new Map<string, CandleRingBuffer>();

  private bufferVersionBySymbol =
    new Map<string, number>();

  private resampledMemo = new Map<
    string,
    {
      version: number;
      candles: CachedCandle[];
    }
  >();

  private orbRanges = new Map<string, OrbRange>();

  private instrumentKeyMap = new Map<string, string>();

  private seededAt = new Map<string, number>();
  private lastTickAt = new Map<string, number>();

  private cumVolumeBySymbol = new Map<
    string,
    {
      dateKey: string;
      vol: number;
    }
  >();

  private retried429 = new Set<string>();

  private expressQueue: string[] = [];
  private normalQueue: string[] = [];

  private inFlightSeeds = new Map<
    string,
    {
      promise: Promise<void>;
      resolve: () => void;
    }
  >();

  private activeWorkers = 0;
  private rateLimitUntilMs = 0;
  private seedAbortController = new AbortController();

  private sessionPredicate: SessionActivePredicate =
    isMarketSessionTime;

  private listeners = new Set<CandleUpdateListener>();

  private orbPersistTimer:
    | ReturnType<typeof globalThis.setTimeout>
    | null = null;

  private todayDateKey = marketParts(Date.now()).dateKey;

  constructor() {
    this.cleanupOldOrbStorage();
    this.loadPersistedOrbs();
  }

  public setSessionActivePredicate(
    predicate: SessionActivePredicate
  ): void {
    this.sessionPredicate = predicate;
  }

  private bumpBufferVersion(symbol: string): number {
    const next =
      (this.bufferVersionBySymbol.get(symbol) ?? 0) + 1;

    this.bufferVersionBySymbol.set(symbol, next);

    return next;
  }

  public registerInstrumentKeys(
    entries: ReadonlyArray<{
      symbol: string;
      instrumentKey: string;
    }>
  ): void {
    for (const entry of entries) {
      const symbol = canonicalizeSymbol(entry.symbol);
      const key = (entry.instrumentKey || '').trim();

      if (symbol && key) {
        this.instrumentKeyMap.set(symbol, key);
      }
    }
  }

  public getInstrumentKey(symbol: string): string | null {
    return (
      this.instrumentKeyMap.get(
        canonicalizeSymbol(symbol)
      ) ?? null
    );
  }

  public subscribe(
    listener: CandleUpdateListener
  ): () => void {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(symbol: string): void {
    this.listeners.forEach((listener) => {
      try {
        listener(symbol);
      } catch {
        // Isolate subscriber failures.
      }
    });
  }

  private checkDayRollover(): void {
    const currentKey = marketParts(Date.now()).dateKey;

    if (currentKey !== this.todayDateKey) {
      this.todayDateKey = currentKey;

      this.orbRanges.clear();
      this.cumVolumeBySymbol.clear();
      this.lastTickAt.clear();
      this.seededAt.clear();
      this.retried429.clear();

      this.cleanupOldOrbStorage();
    }
  }

  private cleanupOldOrbStorage(): void {
    if (typeof window === 'undefined') return;

    try {
      const keepKey =
        `${ORB_STORAGE_PREFIX}${this.todayDateKey}`;

      const stale: string[] = [];

      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);

        if (
          key &&
          key.startsWith(ORB_STORAGE_PREFIX) &&
          key !== keepKey
        ) {
          stale.push(key);
        }
      }

      for (const key of stale) {
        localStorage.removeItem(key);
      }
    } catch {
      // Storage may be unavailable.
    }
  }

  private loadPersistedOrbs(): void {
    if (typeof window === 'undefined') return;

    try {
      const raw = localStorage.getItem(
        `${ORB_STORAGE_PREFIX}${this.todayDateKey}`
      );

      if (!raw) return;

      const parsed = JSON.parse(raw) as Record<
        string,
        OrbRange
      >;

      if (!parsed || typeof parsed !== 'object') {
        return;
      }

      for (const [symbol, range] of Object.entries(parsed)) {
        if (
          range &&
          range.locked &&
          range.dateKey === this.todayDateKey &&
          typeof range.high === 'number' &&
          typeof range.low === 'number' &&
          range.high > 0 &&
          range.low > 0
        ) {
          this.orbRanges.set(
            canonicalizeSymbol(symbol),
            range
          );
        }
      }
    } catch {
      // Ignore corrupt storage.
    }
  }

  private scheduleOrbPersist(): void {
    if (
      typeof window === 'undefined' ||
      this.orbPersistTimer !== null
    ) {
      return;
    }

    this.orbPersistTimer = globalThis.setTimeout(() => {
      this.orbPersistTimer = null;

      try {
        const payload: Record<string, OrbRange> = {};

        this.orbRanges.forEach((range, symbol) => {
          if (
            range.locked &&
            range.dateKey === this.todayDateKey
          ) {
            payload[symbol] = range;
          }
        });

        localStorage.setItem(
          `${ORB_STORAGE_PREFIX}${this.todayDateKey}`,
          JSON.stringify(payload)
        );
      } catch {
        // Ignore storage quota or access failures.
      }
    }, 800);
  }

  public seedSymbol(
    symbol: string,
    explicitKey?: string,
    priority = false
  ): Promise<void> {
    if (!isBrowserOnline()) return Promise.resolve();

    const clean = canonicalizeSymbol(symbol);

    if (!clean) return Promise.resolve();

    if (explicitKey && explicitKey.trim()) {
      this.instrumentKeyMap.set(
        clean,
        explicitKey.trim()
      );
    }

    if (!this.instrumentKeyMap.has(clean)) {
      return Promise.resolve();
    }

    const now = Date.now();
    const existing5m = this.buffers5m.get(clean);
    const existingCount = existing5m?.length() ?? 0;
    const lastSeed = this.seededAt.get(clean) ?? 0;

    if (
      existingCount >= 60 &&
      now - lastSeed < SEED_FRESH_MS
    ) {
      return Promise.resolve();
    }

    if (
      lastSeed > 0 &&
      now - lastSeed < SEED_COOLDOWN_MS &&
      existingCount >= 15
    ) {
      return Promise.resolve();
    }

    if (this.seedAbortController.signal.aborted) {
      this.seedAbortController = new AbortController();
    }

    const isExpress =
      priority || EXPRESS_INDICES_SET.has(clean);

    const existingPending = this.inFlightSeeds.get(clean);

    if (existingPending) {
      if (isExpress) {
        const normalIndex = this.normalQueue.indexOf(clean);

        if (normalIndex >= 0) {
          this.normalQueue.splice(normalIndex, 1);
          this.expressQueue.push(clean);
        } else if (priority) {
          const expressIndex =
            this.expressQueue.indexOf(clean);

          if (expressIndex > 0) {
            this.expressQueue.splice(expressIndex, 1);
            this.expressQueue.unshift(clean);
          }
        }
      }

      return existingPending.promise;
    }

    let resolveFn!: () => void;

    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve;
    });

    this.inFlightSeeds.set(clean, {
      promise,
      resolve: resolveFn,
    });

    if (priority) {
      this.expressQueue.unshift(clean);
    } else if (isExpress) {
      this.expressQueue.push(clean);
    } else {
      this.normalQueue.push(clean);
    }

    this.pumpWorkers();

    return promise;
  }

  public async seedBatch(
    symbols: readonly string[],
    priority = false
  ): Promise<void> {
    const unique = Array.from(
      new Set(
        symbols
          .map((symbol) => canonicalizeSymbol(symbol))
          .filter(Boolean)
      )
    );

    await Promise.all(
      unique.map((symbol) =>
        this.seedSymbol(symbol, undefined, priority)
      )
    );
  }

  public abortPendingSeeds(): void {
    this.expressQueue = [];
    this.normalQueue = [];

    if (!this.seedAbortController.signal.aborted) {
      this.seedAbortController.abort(
        new DOMException(
          'Candle seed queue aborted.',
          'AbortError'
        )
      );
    }

    this.seedAbortController = new AbortController();

    this.inFlightSeeds.forEach((entry) => {
      entry.resolve();
    });

    this.inFlightSeeds.clear();
  }

  private pumpWorkers(): void {
    while (
      this.activeWorkers < MAX_WORKERS &&
      (
        this.expressQueue.length > 0 ||
        this.normalQueue.length > 0
      )
    ) {
      this.activeWorkers += 1;
      void this.runWorkerLoop();
    }
  }

  private async runWorkerLoop(): Promise<void> {
    const currentSignal =
      this.seedAbortController.signal;

    try {
      while (
        !currentSignal.aborted &&
        isBrowserOnline() &&
        (
          this.expressQueue.length > 0 ||
          this.normalQueue.length > 0
        )
      ) {
        const now = Date.now();

        if (this.rateLimitUntilMs > now) {
          await sleep(this.rateLimitUntilMs - now);

          if (
            currentSignal.aborted ||
            !isBrowserOnline()
          ) {
            break;
          }
        }

        const symbol =
          this.expressQueue.shift() ??
          this.normalQueue.shift();

        if (!symbol) break;

        const myPending = this.inFlightSeeds.get(symbol);

        let requeuedForRetry = false;

        try {
          const outcome =
            await this.fetchAndPopulateDualBuffers(
              symbol,
              currentSignal
            );

          if (
            outcome === 'retry-429' &&
            !currentSignal.aborted
          ) {
            requeuedForRetry = true;

            if (EXPRESS_INDICES_SET.has(symbol)) {
              this.expressQueue.push(symbol);
            } else {
              this.normalQueue.push(symbol);
            }
          }
        } finally {
          if (
            !requeuedForRetry &&
            myPending &&
            this.inFlightSeeds.get(symbol) === myPending
          ) {
            this.inFlightSeeds.delete(symbol);
            myPending.resolve();
          }
        }

        if (
          !currentSignal.aborted &&
          isBrowserOnline() &&
          (
            this.expressQueue.length > 0 ||
            this.normalQueue.length > 0
          )
        ) {
          await sleep(WORKER_SPACING_MS);
        }
      }
    } finally {
      this.activeWorkers = Math.max(
        0,
        this.activeWorkers - 1
      );

      if (
        isBrowserOnline() &&
        (
          this.expressQueue.length > 0 ||
          this.normalQueue.length > 0
        )
      ) {
        this.pumpWorkers();
      }
    }
  }

  private async fetchAndPopulateDualBuffers(
    symbol: string,
    signal: AbortSignal
  ): Promise<'ok' | 'retry-429'> {
    if (signal.aborted || !isBrowserOnline()) {
      return 'ok';
    }

    const key = this.instrumentKeyMap.get(symbol);

    if (!key) return 'ok';

    this.checkDayRollover();

    const now = Date.now();

    const toDate = marketParts(now).dateKey;

    const fromDate = marketParts(
      now - 14 * DAY_MS
    ).dateKey;

    const [histRes, intraRes] = await Promise.all([
      fetchHistoryCandles(
        key,
        '1minute',
        toDate,
        fromDate,
        signal
      ).catch((err) => {
        if (isAbortError(err)) {
          return {
            ok: false,
            status: 0,
            candles: [] as RawCandleTuple[],
          };
        }

        return {
          ok: false,
          status: 0,
          candles: [] as RawCandleTuple[],
        };
      }),

      fetchIntradayCandles(
        key,
        '1minute',
        signal
      ).catch((err) => {
        if (isAbortError(err)) {
          return {
            ok: false,
            status: 0,
            candles: [] as RawCandleTuple[],
          };
        }

        return {
          ok: false,
          status: 0,
          candles: [] as RawCandleTuple[],
        };
      }),
    ]);

    if (
      signal.aborted ||
      this.instrumentKeyMap.get(symbol) !== key ||
      marketParts(Date.now()).dateKey !== toDate
    ) {
      this.seededAt.delete(symbol);
      return 'ok';
    }

    if (
      histRes.status === 429 ||
      intraRes.status === 429
    ) {
      this.rateLimitUntilMs =
        Date.now() + RATE_LIMIT_PAUSE_MS;

      this.seededAt.delete(symbol);

      if (!this.retried429.has(symbol)) {
        this.retried429.add(symbol);
        return 'retry-429';
      }

      return 'ok';
    }

    // Do not mark an incomplete fetch as a complete seed.
    if (!histRes.ok || !intraRes.ok) {
      this.seededAt.delete(symbol);
      return 'ok';
    }

    this.retried429.delete(symbol);

    const combined: RawCandleTuple[] = [];

    if (histRes.candles.length > 0) {
      combined.push(...histRes.candles);
    }

    if (intraRes.candles.length > 0) {
      combined.push(...intraRes.candles);
    }

    if (combined.length === 0) return 'ok';

    this.seededAt.set(symbol, now);

    const map1m = new Map<number, CachedCandle>();

    let orbHigh = -Infinity;
    let orbLow = Infinity;
    let hasOrbData = false;
    let maxOrbMinute = -1;
    let maxRestTime = 0;

    const orbMinutes = new Set<number>();

    for (const row of combined) {
      if (!Array.isArray(row) || row.length < 5) {
        continue;
      }

      const ms = normalizeTimestampMs(row[0]);

      const open = Number(row[1]);
      const high = Number(row[2]);
      const low = Number(row[3]);
      const close = Number(row[4]);
      const volume = Number(row[5] ?? 0);

      if (
        !Number.isFinite(ms) ||
        !(open > 0) ||
        !(close > 0) ||
        !(high >= low)
      ) {
        continue;
      }

      if (!this.sessionPredicate(ms)) {
        continue;
      }

      const parts = marketParts(ms);

      if (
        parts.dateKey === this.todayDateKey &&
        parts.minuteOfDay >= MARKET_OPEN_MIN &&
        parts.minuteOfDay < ORB_LOCK_MIN
      ) {
        if (high > orbHigh) orbHigh = high;
        if (low < orbLow) orbLow = low;

        if (parts.minuteOfDay > maxOrbMinute) {
          maxOrbMinute = parts.minuteOfDay;
        }

        hasOrbData = true;
        orbMinutes.add(parts.minuteOfDay);
      }

      const safeVolume =
        Number.isFinite(volume) && volume > 0
          ? volume
          : 0;

      const bucket1m =
        Math.floor(Math.floor(ms / 1000) / 60) * 60;

      if (bucket1m > maxRestTime) {
        maxRestTime = bucket1m;
      }

      const previous = map1m.get(bucket1m);

      if (previous) {
        previous.high = Math.max(previous.high, high);
        previous.low = Math.min(previous.low, low);
        previous.close = close;

        previous.volume = Math.max(
          previous.volume,
          safeVolume
        );
      } else {
        map1m.set(bucket1m, {
          time: bucket1m,
          open,
          high,
          low,
          close,
          volume: safeVolume,
        });
      }
    }

    const liveRing1m = this.buffers1m.get(symbol);

    if (liveRing1m && liveRing1m.length() > 0) {
      const liveExisting = liveRing1m.toArray();

      for (const live of liveExisting) {
        const seeded = map1m.get(live.time);

        if (
          seeded &&
          (this.lastTickAt.get(symbol) ?? 0) <= now
        ) {
          // REST wins when the latest observed tick
          // predates the REST request.
          continue;
        }

        if (seeded) {
          seeded.high = Math.max(seeded.high, live.high);
          seeded.low = Math.min(seeded.low, live.low);

          seeded.volume = Math.max(
            seeded.volume,
            live.volume
          );

          if (live.time >= maxRestTime) {
            seeded.close = live.close;
          }
        } else {
          map1m.set(live.time, { ...live });
        }
      }
    }

    const sorted1m = Array.from(map1m.values())
      .sort((a, b) => a.time - b.time)
      .slice(-MAX_1M_BARS);

    if (sorted1m.length > 0) {
      const ring1m = new CandleRingBuffer(MAX_1M_BARS);

      for (const candle of sorted1m) {
        ring1m.push(candle);
      }

      this.buffers1m.set(symbol, ring1m);

      const map5m = new Map<number, CachedCandle>();

      for (const candle of sorted1m) {
        const bucket5m =
          Math.floor(candle.time / 300) * 300;

        const previous = map5m.get(bucket5m);

        if (previous) {
          previous.high = Math.max(
            previous.high,
            candle.high
          );

          previous.low = Math.min(
            previous.low,
            candle.low
          );

          previous.close = candle.close;
          previous.volume += candle.volume;
        } else {
          map5m.set(bucket5m, {
            time: bucket5m,
            open: candle.open,
            high: candle.high,
            low: candle.low,
            close: candle.close,
            volume: candle.volume,
          });
        }
      }

      const sorted5m = Array.from(map5m.values())
        .sort((a, b) => a.time - b.time)
        .slice(-MAX_5M_BARS);

      const ring5m = new CandleRingBuffer(MAX_5M_BARS);

      for (const candle of sorted5m) {
        ring5m.push(candle);
      }

      this.buffers5m.set(symbol, ring5m);
      this.bumpBufferVersion(symbol);
    }

    if (hasOrbData && orbHigh > 0 && orbLow < Infinity) {
      const existingOrb = this.orbRanges.get(symbol);

      if (!existingOrb?.locked) {
        const nowMinute = marketParts(Date.now()).minuteOfDay;

        const locked =
          nowMinute >= ORB_LOCK_MIN &&
          maxOrbMinute >= ORB_LOCK_MIN - 1 &&
          orbMinutes.size ===
            ORB_LOCK_MIN - MARKET_OPEN_MIN;

        this.orbRanges.set(symbol, {
          high: orbHigh,
          low: orbLow,
          locked,
          dateKey: this.todayDateKey,
        });

        if (locked) {
          this.scheduleOrbPersist();
        }
      }
    }

    this.notify(symbol);

    return 'ok';
  }

  public ingestQuote(quote: Quote): void {
    if (
      !quote ||
      !Number.isFinite(quote.ltp) ||
      !(quote.ltp > 0)
    ) {
      return;
    }

    this.checkDayRollover();

    const symbol = canonicalizeSymbol(quote.symbol);

    if (!symbol) return;

    const nowMs = Date.now();

    if (
      typeof quote.lastTradeAt !== 'number' ||
      !Number.isFinite(quote.lastTradeAt) ||
      quote.lastTradeAt <= 0
    ) {
      return;
    }

    if (
      quote.lastTradeAt > nowMs + FUTURE_CLOCK_SKEW_MS ||
      quote.lastTradeAt < nowMs - STALE_TRADE_WINDOW_MS
    ) {
      return;
    }

    if (
      marketParts(quote.lastTradeAt).dateKey !==
      this.todayDateKey
    ) {
      return;
    }

    if (
      quote.lastTradeAt <=
      (this.lastTickAt.get(symbol) ?? 0)
    ) {
      return;
    }

    const tickMs = quote.lastTradeAt;

    if (!this.sessionPredicate(tickMs)) {
      return;
    }

    const parts = marketParts(tickMs);

    this.lastTickAt.set(symbol, tickMs);

    let volumeDelta = 0;

    const cumulativeVolume = quote.volume || 0;

    if (cumulativeVolume > 0) {
      const previous =
        this.cumVolumeBySymbol.get(symbol);

      if (
        previous &&
        previous.dateKey === parts.dateKey &&
        cumulativeVolume >= previous.vol
      ) {
        volumeDelta = cumulativeVolume - previous.vol;
      }

      this.cumVolumeBySymbol.set(symbol, {
        dateKey: parts.dateKey,
        vol: cumulativeVolume,
      });
    }

    const tickSec = Math.floor(tickMs / 1000);

    const updateBucket = (
      store: Map<string, CandleRingBuffer>,
      bucketSeconds: number,
      maxBars: number
    ): void => {
      const bucketTime =
        Math.floor(tickSec / bucketSeconds) *
        bucketSeconds;

      let ring = store.get(symbol);

      if (!ring) {
        ring = new CandleRingBuffer(maxBars);
        store.set(symbol, ring);
      }

      const last = ring.getLast();

      if (last && last.time === bucketTime) {
        ring.updateLast({
          time: bucketTime,
          open: last.open,
          high: Math.max(last.high, quote.ltp),
          low: Math.min(last.low, quote.ltp),
          close: quote.ltp,
          volume: last.volume + volumeDelta,
        });
      } else if (!last || bucketTime > last.time) {
        ring.push({
          time: bucketTime,
          open: quote.ltp,
          high: quote.ltp,
          low: quote.ltp,
          close: quote.ltp,
          volume: volumeDelta,
        });
      }
    };

    updateBucket(this.buffers1m, 60, MAX_1M_BARS);
    updateBucket(this.buffers5m, 300, MAX_5M_BARS);

    this.bumpBufferVersion(symbol);

    const existingOrb = this.orbRanges.get(symbol);

    if (
      parts.minuteOfDay >= MARKET_OPEN_MIN &&
      parts.minuteOfDay < ORB_LOCK_MIN
    ) {
      if (!existingOrb?.locked) {
        const high = Math.max(
          existingOrb?.high ?? -Infinity,
          quote.ltp
        );

        const low = Math.min(
          existingOrb?.low ?? Infinity,
          quote.ltp
        );

        this.orbRanges.set(symbol, {
          high,
          low,
          locked: false,
          dateKey: parts.dateKey,
        });
      }
    }

    // Live ticks alone do not prove complete ORB coverage.
    this.notify(symbol);
  }

  public ingestQuoteBatch(
    batch: Record<string, Quote>
  ): void {
    for (const quote of Object.values(batch)) {
      this.ingestQuote(quote);
    }
  }

  public getCandles1m(symbol: string): CachedCandle[] {
    const ring = this.buffers1m.get(
      canonicalizeSymbol(symbol)
    );

    return ring ? ring.toArray() : [];
  }

  public getCandles5m(symbol: string): CachedCandle[] {
    const ring = this.buffers5m.get(
      canonicalizeSymbol(symbol)
    );

    return ring ? ring.toArray() : [];
  }

  public getLatestBar(
    symbol: string,
    timeframe: ResampleTimeframeMin = 5
  ): CachedCandle | null {
    const clean = canonicalizeSymbol(symbol);

    if (!clean) return null;

    let bar: CachedCandle | undefined;

    if (timeframe === 1) {
      bar = this.buffers1m.get(clean)?.getLast();
    } else if (timeframe === 5) {
      bar = this.buffers5m.get(clean)?.getLast();
    } else {
      const resampled = this.getResampledCandles(
        clean,
        timeframe
      );

      bar =
        resampled.length > 0
          ? resampled[resampled.length - 1]
          : undefined;
    }

    if (!bar) return null;

    return {
      ...bar,
      volume:
        Number.isFinite(bar.volume) && bar.volume >= 0
          ? bar.volume
          : 0,
    };
  }

  public getResampledCandles(
    symbol: string,
    timeframe: ResampleTimeframeMin
  ): CachedCandle[] {
    if (timeframe === 1) {
      return this.getCandles1m(symbol);
    }

    if (timeframe === 5) {
      return this.getCandles5m(symbol);
    }

    const clean = canonicalizeSymbol(symbol);

    if (!clean) return [];

    const version =
      this.bufferVersionBySymbol.get(clean) ?? 0;

    const memoKey = `${clean}|${timeframe}`;

    const cached = this.resampledMemo.get(memoKey);

    if (cached && cached.version === version) {
      return cached.candles.map((bar) => ({ ...bar }));
    }

    const base1m = this.getCandles1m(clean);

    if (base1m.length === 0) return [];

    const output: CachedCandle[] = [];

    for (const bar of base1m) {
      const bucketTime = sessionBucketStartSec(
        bar.time,
        timeframe
      );

      const last = output[output.length - 1];

      const safeVolume =
        Number.isFinite(bar.volume) && bar.volume > 0
          ? bar.volume
          : 0;

      if (last && last.time === bucketTime) {
        last.high = Math.max(last.high, bar.high);
        last.low = Math.min(last.low, bar.low);
        last.close = bar.close;
        last.volume += safeVolume;
      } else {
        output.push({
          time: bucketTime,
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close,
          volume: safeVolume,
        });
      }
    }

    if (this.resampledMemo.size > 400) {
      const oldestKey =
        this.resampledMemo.keys().next().value;

      if (oldestKey) {
        this.resampledMemo.delete(oldestKey);
      }
    }

    this.resampledMemo.set(memoKey, {
      version,
      candles: output,
    });

    return output.map((bar) => ({ ...bar }));
  }

  public getOrbRange(symbol: string): OrbRange | null {
    return (
      this.orbRanges.get(canonicalizeSymbol(symbol)) ??
      null
    );
  }

  public hasReadyCandles(
    symbol: string,
    minBars5m = 15
  ): boolean {
    const ring = this.buffers5m.get(
      canonicalizeSymbol(symbol)
    );

    return (ring?.length() ?? 0) >= minBars5m;
  }

  public getStats(): CandleCacheStats {
    let orbLockedCount = 0;

    this.orbRanges.forEach((range) => {
      if (range.locked) {
        orbLockedCount += 1;
      }
    });

    return {
      symbols1m: this.buffers1m.size,
      symbols5m: this.buffers5m.size,
      queuedExpress: this.expressQueue.length,
      queuedNormal: this.normalQueue.length,
      activeWorkers: this.activeWorkers,
      orbLockedCount,
    };
  }

  public clear(): void {
    if (this.orbPersistTimer !== null) {
      clearTimeout(this.orbPersistTimer);
      this.orbPersistTimer = null;
    }

    this.abortPendingSeeds();

    this.buffers1m.clear();
    this.buffers5m.clear();
    this.bufferVersionBySymbol.clear();
    this.resampledMemo.clear();
    this.orbRanges.clear();
    this.seededAt.clear();
    this.cumVolumeBySymbol.clear();
    this.lastTickAt.clear();
    this.retried429.clear();
  }
}

export const candleCache = new SharedCandleCacheEngine();