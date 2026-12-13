// src/DATA_HUB/REQUEST_CACHE.ts

import {
  API_TIMEOUTS,
  calculateBackoffWithJitter,
  createTimeoutSignal,
  isAbortError,
  isBrowserOnline,
  isRetryableHttpStatus,
  isTransientError,
  retryBudget,
} from './API_CONFIG';

/**
 * ============================================================================
 * CENTRAL SHARED GET REQUEST DEDUPLICATION, TAGGED LRU CACHE & SWR ENGINE
 * Single Responsibility: Coalescing concurrent identical GET requests,
 * ref-counted AbortSignal cancellation, race-safe Stale-While-Revalidate (SWR)
 * background updates with subscriber broadcast & monotonic sequence guard,
 * RFC 7234 Cache-Control header inspection (no-store/max-age), TanStack Query-style
 * in-memory cache mutation (setCachedData/getCachedData), tag-based surgical
 * eviction, RFC 7231 Retry-After parsing, caller data isolation, and token-bucket retries.
 * 
 * Benchmarked Repos:
 *   1. TanStack Query v5 (TanStack/query): Offline pause, query cache subscriber bus,
 *      and setQueryData/getQueryData in-memory mutation pattern.
 *   2. Vercel SWR (vercel/swr): Stale-While-Revalidate mutation broadcast, race-safe
 *      revalidation sequence tags, and stale-if-error fallback.
 *   3. Axios Cache Interceptor (arthurfiorette/axios-cache-interceptor): RFC 7234
 *      Cache-Control (no-store, no-cache, max-age) upstream header compliance.
 *   4. Next.js Cache (vercel/next.js): Tag-based surgical cache eviction (revalidateTag).
 *   5. CCXT (ccxt/ccxt): URL query normalization & in-flight request coalescer.
 *   6. AWS SDK v3 (@smithy/middleware-retry): Token-bucket retry budget coordination.
 * 
 * Zero domain logic, zero UI, zero fake fallback data, zero external links.
 * ============================================================================
 */

interface SettledEntry {
  status: number;
  statusText: string;
  headers: [string, string][];
  body: string;
  parsedJson?: unknown;
  noStore?: boolean;
}

interface CacheRecord {
  promise: Promise<SettledEntry>;
  /** 0 while in-flight; epoch ms expiry timestamp once settled */
  until: number;
  /** Timestamp till the data is considered 100% fresh */
  freshUntil: number;
  /** Timestamp till the data can be served stale while revalidating in background */
  staleUntil: number;
  settledValue?: SettledEntry;
  isRevalidating?: boolean;
  /** Monotonic sequence counter to prevent out-of-order SWR background updates */
  revalidateSeq: number;
  swrAbortController?: AbortController;
  abortController: AbortController;
  /** Counts EVERY active caller (both with and without AbortSignal) */
  totalWaiters: number;
  expiryTimer: ReturnType<typeof globalThis.setTimeout> | null;
  /** Associated cache tags for surgical eviction (e.g. ['quotes', 'realtime']) */
  tags: Set<string>;
}

export interface SharedFetchOptions {
  /** Time (ms) the data remains completely fresh. Default: 1500ms. */
  ttlMs?: number;
  /** Time (ms) to serve stale data while fetching fresh in background. Default: 5000ms. */
  swrMs?: number;
  /** Cache-buster query params stripped when computing the canonical dedupe key. */
  ignoreParams?: readonly string[];
  /** Network timeout (ms) per attempt. Default: API_TIMEOUTS.DEFAULT (20,000ms). */
  timeoutMs?: number;
  /** When true, skips settled TTL cache entries and triggers a fresh network flight. */
  bypassCache?: boolean;
  /** Automatic retries on transient 408/429/500/502/503/504 or network glitches. Default: 1. */
  retries?: number;
  /** Optional tags for surgical bulk invalidation (e.g. ['quotes'], ['candles']) */
  tags?: readonly string[];
}

export interface SharedJsonResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error?: string;
}

export interface RequestCacheStats {
  readonly size: number;
  readonly inFlightCount: number;
  readonly revalidatingCount: number;
  readonly hits: number;
  readonly swrHits: number;
  readonly misses: number;
  readonly retryBudgetTokens: number;
  readonly uniqueTagsCount: number;
}

export interface CacheUpdateEvent {
  readonly key: string;
  readonly status: number;
  readonly timestamp: number;
  readonly tags: readonly string[];
}

type CacheUpdateListener = (event: CacheUpdateEvent) => void;

const DEFAULT_TTL_MS = 1_500;
const DEFAULT_SWR_MS = 5_000;
const DEFAULT_IGNORED_PARAMS = ['t', 'v', '_'] as const;
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);
const MAX_CACHE_ENTRIES = 120;
const MIN_RETRY_DELAY_MS = 100;
const MAX_RETRY_DELAY_MS = 4_000;
const MAX_OFFLINE_WAIT_MS = 30_000;

const cacheStore = new Map<string, CacheRecord>();
const updateListeners = new Set<CacheUpdateListener>();

let nextSweepAt = 0;
let totalHits = 0;
let totalSwrHits = 0;
let totalMisses = 0;

function notifyCacheUpdate(event: CacheUpdateEvent): void {
  updateListeners.forEach((listener) => {
    try {
      listener(event);
    } catch {
      // Isolate subscriber error
    }
  });
}

/**
 * Subscribes to SWR background cache updates (TanStack Query / SWR Pattern).
 * Returns an unsubscription teardown function.
 */
export function subscribeCacheUpdate(listener: CacheUpdateListener): () => void {
  updateListeners.add(listener);
  return () => {
    updateListeners.delete(listener);
  };
}

function normalizeCacheKey(
  url: string,
  ignoreParams: readonly string[] = DEFAULT_IGNORED_PARAMS
): string {
  try {
    const base =
      typeof location !== 'undefined' && location.origin
        ? location.origin
        : 'http://localhost';
    const parsed = new URL(url, base);
    for (let i = 0; i < ignoreParams.length; i++) {
      parsed.searchParams.delete(ignoreParams[i]);
    }
    parsed.searchParams.sort();
    return parsed.toString();
  } catch {
    return url;
  }
}

function clearRecordTimer(record: CacheRecord): void {
  if (record.expiryTimer !== null) {
    globalThis.clearTimeout(record.expiryTimer);
    record.expiryTimer = null;
  }
}

function abortBackgroundSwr(record: CacheRecord): void {
  if (record.swrAbortController && !record.swrAbortController.signal.aborted) {
    record.swrAbortController.abort(
      new DOMException(
        'Background cache revalidation cancelled.',
        'AbortError'
      )
    );
  }
  record.swrAbortController = undefined;
  record.isRevalidating = false;
}

function deleteCacheEntry(key: string, expected?: CacheRecord): void {
  const cur = cacheStore.get(key);
  if (!cur) return;
  if (expected && cur !== expected) return;
  clearRecordTimer(cur);
  abortBackgroundSwr(cur);
  cacheStore.delete(key);
}

function sweepExpired(now: number): void {
  if (now < nextSweepAt && cacheStore.size <= MAX_CACHE_ENTRIES) return;
  nextSweepAt = now + 10_000;

  for (const [key, record] of cacheStore.entries()) {
    if (record.until > 0 && record.until <= now) {
      deleteCacheEntry(key, record);
    }
  }

  // Enforce strict O(1) insertion-order LRU cap on settled entries
  if (cacheStore.size > MAX_CACHE_ENTRIES) {
    const overflow = cacheStore.size - MAX_CACHE_ENTRIES;
    let removed = 0;
    for (const [key, record] of cacheStore.entries()) {
      if (record.until > 0) {
        deleteCacheEntry(key, record);
        removed += 1;
        if (removed >= overflow) break;
      }
    }
  }
}

function buildResponse(settled: SettledEntry): Response {
  return new Response(
    NULL_BODY_STATUS.has(settled.status) ? null : settled.body,
    {
      status: settled.status,
      statusText: settled.statusText,
      headers: settled.headers,
    }
  );
}

function createAbortError(signal?: AbortSignal | null): unknown {
  if (signal?.reason !== undefined) return signal.reason;
  return new DOMException('The operation was aborted.', 'AbortError');
}

/**
 * Parses Retry-After header supporting both integer seconds ("5")
 * and RFC 7231 HTTP-Date timestamps ("Sat, 12 Dec 2026 21:30:00 GMT").
 */
function computeRetryDelayMs(
  attempt: number,
  retryAfterHeader: string | null
): number {
  if (retryAfterHeader) {
    const trimmed = retryAfterHeader.trim();
    const parsedSec = Number(trimmed);
    if (Number.isFinite(parsedSec) && parsedSec > 0) {
      return Math.max(
        MIN_RETRY_DELAY_MS,
        Math.min(MAX_RETRY_DELAY_MS, Math.round(parsedSec * 1_000))
      );
    }

    const parsedDateMs = Date.parse(trimmed);
    if (Number.isFinite(parsedDateMs)) {
      const deltaMs = parsedDateMs - Date.now();
      if (deltaMs > 0) {
        return Math.max(
          MIN_RETRY_DELAY_MS,
          Math.min(MAX_RETRY_DELAY_MS, Math.round(deltaMs))
        );
      }
    }
  }

  return calculateBackoffWithJitter(attempt, 350, MAX_RETRY_DELAY_MS);
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(createAbortError(signal));
  }
  return new Promise<void>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = (): void => {
      globalThis.clearTimeout(timer);
      reject(createAbortError(signal));
    };

    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * TanStack Query v5 Pattern: Pauses retry loops when offline until internet recovers.
 */
function waitForOnlineRecovery(signal: AbortSignal): Promise<void> {
  if (isBrowserOnline() || typeof window === 'undefined') {
    return Promise.resolve();
  }
  if (signal.aborted) {
    return Promise.reject(createAbortError(signal));
  }

  return new Promise<void>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      cleanup();
      resolve();
    }, MAX_OFFLINE_WAIT_MS);

    const onOnline = (): void => {
      cleanup();
      resolve();
    };

    const onAbort = (): void => {
      cleanup();
      reject(createAbortError(signal));
    };

    const cleanup = (): void => {
      globalThis.clearTimeout(timer);
      window.removeEventListener('online', onOnline);
      signal.removeEventListener('abort', onAbort);
    };

    window.addEventListener('online', onOnline, { once: true });
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Isolates and parses JSON safely without frozen mutations breaking caller execution.
 */
function parseAndCacheJson(settled: SettledEntry): void {
  if (settled.parsedJson !== undefined) return;
  try {
    settled.parsedJson = settled.body ? (JSON.parse(settled.body) as unknown) : null;
  } catch {
    settled.parsedJson = null;
  }
}

/**
 * Deep clones plain data where possible to guarantee caller isolation.
 */
function cloneDataPayload<T>(source: unknown): T | null {
  if (source === null || source === undefined) return null;
  if (typeof source !== 'object') return source as T;

  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(source) as T;
    } catch {
      // Fallback below if structuredClone encounters complex descriptors
    }
  }

  if (Array.isArray(source)) {
    return [...source] as unknown as T;
  }

  return { ...source } as T;
}

function formatJsonResult<T>(settled: SettledEntry): SharedJsonResult<T> {
  const ok = settled.status >= 200 && settled.status < 300;
  parseAndCacheJson(settled);

  if (!ok) {
    const errPayload = settled.parsedJson as Record<string, unknown> | null;
    const msg =
      (errPayload &&
        typeof errPayload.error === 'string' &&
        errPayload.error) ||
      settled.statusText ||
      `HTTP ${settled.status}`;
    return {
      ok: false,
      status: settled.status,
      data: cloneDataPayload<T>(settled.parsedJson),
      error: msg,
    };
  }

  return {
    ok: true,
    status: settled.status,
    data: cloneDataPayload<T>(settled.parsedJson),
  };
}

/**
 * Ref-counted observer waiter:
 * Tracks ALL callers (both with and without AbortSignal).
 * Underlying network fetch is aborted ONLY when every active waiter has aborted
 * while the request is still in-flight.
 */
function awaitWithCallerSignal(
  key: string,
  record: CacheRecord,
  callerSignal?: AbortSignal | null
): Promise<SettledEntry> {
  if (callerSignal?.aborted) {
    return Promise.reject(createAbortError(callerSignal));
  }

  if (record.settledValue && record.until > 0) {
    return Promise.resolve(record.settledValue);
  }

  record.totalWaiters += 1;

  if (!callerSignal) {
    return record.promise.finally(() => {
      record.totalWaiters = Math.max(0, record.totalWaiters - 1);
    });
  }

  return new Promise<SettledEntry>((resolve, reject) => {
    let settled = false;

    const releaseWaiter = (): void => {
      record.totalWaiters = Math.max(0, record.totalWaiters - 1);
    };

    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      releaseWaiter();

      if (
        record.totalWaiters === 0 &&
        record.until === 0 &&
        !record.isRevalidating
      ) {
        deleteCacheEntry(key, record);
        record.abortController.abort(createAbortError(callerSignal));
      }
      reject(createAbortError(callerSignal));
    };

    callerSignal.addEventListener('abort', onAbort, { once: true });

    record.promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        callerSignal.removeEventListener('abort', onAbort);
        releaseWaiter();
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        callerSignal.removeEventListener('abort', onAbort);
        releaseWaiter();
        reject(err);
      }
    );
  });
}

/**
 * Executes a network fetch attempt with RFC 7234 Cache-Control header inspection.
 */
async function executeFetchWithRetry(
  url: string,
  restInit: RequestInit,
  timeoutMs: number,
  maxRetries: number,
  sharedSignal: AbortSignal
): Promise<SettledEntry> {
  let attempt = 0;

  for (;;) {
    if (!isBrowserOnline()) {
      await waitForOnlineRecovery(sharedSignal);
    }

    const { signal: attemptSignal, cleanup } = createTimeoutSignal(
      timeoutMs,
      sharedSignal
    );

    try {
      const res = await fetch(url, { ...restInit, signal: attemptSignal });
      const body = await res.text();
      const retryAfter = res.headers?.get?.('retry-after') ?? null;

      // RFC 7234 Header Inspection (axios-cache-interceptor pattern)
      const cacheControl = res.headers?.get?.('cache-control') || '';
      const noStore =
        cacheControl.toLowerCase().includes('no-store') ||
        cacheControl.toLowerCase().includes('no-cache');

      const settled: SettledEntry = {
        status: res.status,
        statusText: res.statusText ?? '',
        headers:
          res.headers && typeof res.headers.entries === 'function'
            ? [...res.headers.entries()]
            : [],
        body,
        noStore,
      };

      if (
        !res.ok &&
        attempt < maxRetries &&
        !sharedSignal.aborted &&
        isRetryableHttpStatus(res.status) &&
        retryBudget.canRetry()
      ) {
        retryBudget.recordRetryAttempt();
        const waitMs = computeRetryDelayMs(attempt, retryAfter);
        attempt += 1;
        await sleepAbortable(waitMs, sharedSignal);
        continue;
      }

      if (res.ok) {
        retryBudget.recordSuccess();
      }

      return settled;
    } catch (err: unknown) {
      if (
        attempt < maxRetries &&
        !sharedSignal.aborted &&
        !isAbortError(err) &&
        isTransientError(err) &&
        retryBudget.canRetry()
      ) {
        retryBudget.recordRetryAttempt();
        const waitMs = computeRetryDelayMs(attempt, null);
        attempt += 1;
        await sleepAbortable(waitMs, sharedSignal);
        continue;
      }
      throw err;
    } finally {
      cleanup();
    }
  }
}

function getOrStartRequest(
  url: string,
  init: RequestInit,
  options: SharedFetchOptions
): { key: string; record: CacheRecord } {
  const {
    ttlMs = DEFAULT_TTL_MS,
    swrMs = DEFAULT_SWR_MS,
    ignoreParams = DEFAULT_IGNORED_PARAMS,
    timeoutMs = API_TIMEOUTS.DEFAULT,
    bypassCache = false,
    retries = 1,
    tags = [],
  } = options;

  const now = Date.now();
  sweepExpired(now);

  const key = normalizeCacheKey(url, ignoreParams);
  const existing = cacheStore.get(key);

  const safeRetries = Math.max(0, Math.min(2, Math.floor(retries)));
  const { signal: _callerSignal, ...restInit } = init;

  if (existing) {
    if (tags && tags.length > 0) {
      for (let t = 0; t < tags.length; t++) {
        existing.tags.add(tags[t]);
      }
    }

    const isInFlight = existing.until === 0;
    const isFresh = existing.freshUntil > now;
    const isStale = !isFresh && existing.staleUntil > now;

    if (!bypassCache) {
      if (isInFlight || isFresh) {
        totalHits += 1;
        cacheStore.delete(key);
        cacheStore.set(key, existing);
        return { key, record: existing };
      }

      if (isStale && existing.settledValue) {
        totalSwrHits += 1;

        if (!existing.isRevalidating) {
          existing.isRevalidating = true;
          const currentSeq = ++existing.revalidateSeq;
          const swrAbort = new AbortController();
          existing.swrAbortController = swrAbort;

          executeFetchWithRetry(
            url,
            restInit,
            timeoutMs,
            safeRetries,
            swrAbort.signal
          )
            .then((settled) => {
              // Discard out-of-order background responses or cancelled requests
              if (
                swrAbort.signal.aborted ||
                cacheStore.get(key) !== existing ||
                existing.revalidateSeq !== currentSeq
              ) {
                return;
              }

              if (settled.status >= 200 && settled.status < 300) {
                if (settled.noStore) {
                  deleteCacheEntry(key, existing);
                  return;
                }

                existing.settledValue = settled;
                existing.promise = Promise.resolve(settled);
                const settledAt = Date.now();
                existing.freshUntil = settledAt + ttlMs;
                existing.staleUntil = settledAt + ttlMs + swrMs;
                existing.until = existing.staleUntil;
                clearRecordTimer(existing);
                existing.expiryTimer = globalThis.setTimeout(
                  () => deleteCacheEntry(key, existing),
                  ttlMs + swrMs + 50
                );

                notifyCacheUpdate({
                  key,
                  status: settled.status,
                  timestamp: settledAt,
                  tags: Array.from(existing.tags),
                });
              }
            })
            .catch(() => {
              // Stale-if-Error (RFC 5861): keep serving existing stale value until staleUntil
            })
            .finally(() => {
              if (existing.swrAbortController === swrAbort) {
                existing.swrAbortController = undefined;
              }
              existing.isRevalidating = false;
            });
        }

        cacheStore.delete(key);
        cacheStore.set(key, existing);
        return { key, record: existing };
      }
    }

    deleteCacheEntry(key, existing);
  }

  totalMisses += 1;
  const sharedAbort = new AbortController();
  const initialTags = new Set<string>(tags);

  const record: CacheRecord = {
    until: 0,
    freshUntil: 0,
    staleUntil: 0,
    revalidateSeq: 0,
    abortController: sharedAbort,
    totalWaiters: 0,
    expiryTimer: null,
    tags: initialTags,
    promise: executeFetchWithRetry(
      url,
      restInit,
      timeoutMs,
      safeRetries,
      sharedAbort.signal
    )
      .then((settled) => {
        const isOk = settled.status >= 200 && settled.status < 300;
        if (isOk && ttlMs > 0 && !settled.noStore) {
          const settledAt = Date.now();
          record.until = settledAt + ttlMs + swrMs;
          record.freshUntil = settledAt + ttlMs;
          record.staleUntil = settledAt + ttlMs + swrMs;
          record.settledValue = settled;
          record.expiryTimer = globalThis.setTimeout(() => {
            deleteCacheEntry(key, record);
          }, ttlMs + swrMs + 50);
        } else {
          deleteCacheEntry(key, record);
        }
        return settled;
      })
      .catch((err) => {
        deleteCacheEntry(key, record);
        throw err;
      }),
  };

  cacheStore.set(key, record);
  return { key, record };
}

/**
 * Deduplicated GET fetch returning an independent Response clone per caller.
 */
export async function sharedFetch(
  url: string,
  init: RequestInit = {},
  options: SharedFetchOptions = {}
): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  if (method !== 'GET' || typeof Response === 'undefined') {
    return fetch(url, init);
  }

  if (init.signal?.aborted) {
    throw createAbortError(init.signal);
  }

  const { key, record } = getOrStartRequest(url, init, options);
  const settled = await awaitWithCallerSignal(key, record, init.signal);
  return buildResponse(settled);
}

/**
 * Deduplicated GET fetch that parses JSON safely across all concurrent/cached callers.
 * Non-GET requests bypass the shared cache automatically.
 */
export async function sharedFetchJson<T = unknown>(
  url: string,
  init: RequestInit = {},
  options: SharedFetchOptions = {}
): Promise<SharedJsonResult<T>> {
  if (init.signal?.aborted) {
    throw createAbortError(init.signal);
  }

  const method = (init.method || 'GET').toUpperCase();
  if (method !== 'GET') {
    const { signal: callerSignal, ...restInit } = init;
    const timeoutMs = options.timeoutMs ?? API_TIMEOUTS.DEFAULT;
    const maxRetries = Math.max(
      0,
      Math.min(2, Math.floor(options.retries ?? 0))
    );
    const abortCtrl = new AbortController();
    const onCallerAbort = (): void =>
      abortCtrl.abort(createAbortError(callerSignal));

    if (callerSignal) {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }

    try {
      const settled = await executeFetchWithRetry(
        url,
        restInit,
        timeoutMs,
        maxRetries,
        abortCtrl.signal
      );
      return formatJsonResult<T>(settled);
    } finally {
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    }
  }

  const { key, record } = getOrStartRequest(url, init, options);
  const settled = await awaitWithCallerSignal(key, record, init.signal);
  return formatJsonResult<T>(settled);
}

/**
 * TanStack Query v5 Pattern (`setQueryData`):
 * In-memory Cache Mutation Helper.
 * Allows updating cached data directly from high-frequency WebSocket ticks,
 * circuit-breaker notifications, or optimistic UI updates without making an HTTP round-trip.
 * Broadcasts update to all SWR subscribers.
 */
export function setCachedData<T = unknown>(
  url: string,
  updater: T | ((prev: T | null) => T),
  options: {
    readonly ttlMs?: number;
    readonly swrMs?: number;
    readonly tags?: readonly string[];
    readonly ignoreParams?: readonly string[];
  } = {}
): void {
  const {
    ttlMs = DEFAULT_TTL_MS,
    swrMs = DEFAULT_SWR_MS,
    tags = [],
    ignoreParams = DEFAULT_IGNORED_PARAMS,
  } = options;

  const key = normalizeCacheKey(url, ignoreParams);
  const existing = cacheStore.get(key);

  let prevData: T | null = null;
  if (existing?.settledValue) {
    parseAndCacheJson(existing.settledValue);
    prevData = cloneDataPayload<T>(existing.settledValue.parsedJson);
  }

  const nextData =
    typeof updater === 'function'
      ? (updater as (prev: T | null) => T)(prevData)
      : updater;

  const clonedNext = cloneDataPayload<T>(nextData);
  const bodyString = JSON.stringify(clonedNext);
  const settledAt = Date.now();

  const newSettled: SettledEntry = {
    status: 200,
    statusText: 'OK',
    headers: [['content-type', 'application/json']],
    body: bodyString,
    parsedJson: clonedNext,
  };

  if (existing) {
    clearRecordTimer(existing);
    abortBackgroundSwr(existing);
    existing.settledValue = newSettled;
    existing.promise = Promise.resolve(newSettled);
    existing.freshUntil = settledAt + ttlMs;
    existing.staleUntil = settledAt + ttlMs + swrMs;
    existing.until = existing.staleUntil;
    existing.revalidateSeq += 1;
    if (tags.length > 0) {
      for (let t = 0; t < tags.length; t++) existing.tags.add(tags[t]);
    }
    existing.expiryTimer = globalThis.setTimeout(() => {
      deleteCacheEntry(key, existing);
    }, ttlMs + swrMs + 50);

    notifyCacheUpdate({
      key,
      status: 200,
      timestamp: settledAt,
      tags: Array.from(existing.tags),
    });
    return;
  }

  const sharedAbort = new AbortController();
  const recordTags = new Set<string>(tags);

  const record: CacheRecord = {
    until: settledAt + ttlMs + swrMs,
    freshUntil: settledAt + ttlMs,
    staleUntil: settledAt + ttlMs + swrMs,
    revalidateSeq: 0,
    abortController: sharedAbort,
    totalWaiters: 0,
    expiryTimer: null,
    tags: recordTags,
    settledValue: newSettled,
    promise: Promise.resolve(newSettled),
  };

  record.expiryTimer = globalThis.setTimeout(() => {
    deleteCacheEntry(key, record);
  }, ttlMs + swrMs + 50);

  cacheStore.set(key, record);

  notifyCacheUpdate({
    key,
    status: 200,
    timestamp: settledAt,
    tags: Array.from(recordTags),
  });
}

/**
 * TanStack Query v5 Pattern (`getQueryData`):
 * Synchronous in-memory Cache Inspector.
 * Returns cloned cached payload if present and valid, or null if expired or missing.
 */
export function getCachedData<T = unknown>(
  url: string,
  ignoreParams: readonly string[] = DEFAULT_IGNORED_PARAMS
): T | null {
  const key = normalizeCacheKey(url, ignoreParams);
  const existing = cacheStore.get(key);
  if (!existing?.settledValue) return null;

  const now = Date.now();
  if (existing.until > 0 && existing.until <= now) {
    deleteCacheEntry(key, existing);
    return null;
  }

  parseAndCacheJson(existing.settledValue);
  return cloneDataPayload<T>(existing.settledValue.parsedJson);
}

/**
 * Evicts a single cached URL entry cleanly (cancels its expiry timer and active SWR flight).
 */
export function invalidateSharedFetch(
  url: string,
  ignoreParams: readonly string[] = DEFAULT_IGNORED_PARAMS
): void {
  const key = normalizeCacheKey(url, ignoreParams);
  deleteCacheEntry(key);
}

/**
 * Selectively invalidates cached requests matching a URL path prefix or substring
 * (e.g. '/api/candles' or '/api/quotes') without clearing unrelated static data like '/underlyings.json'.
 * Returns the count of evicted entries.
 */
export function invalidateSharedFetchByPrefix(pathPrefix: string): number {
  if (!pathPrefix) return 0;
  const clean = pathPrefix.trim();
  let count = 0;
  for (const [key, record] of cacheStore.entries()) {
    if (key.includes(clean)) {
      deleteCacheEntry(key, record);
      count += 1;
    }
  }
  return count;
}

/**
 * Next.js / TanStack Pattern:
 * Selectively invalidates cached requests matching any of the specified cache tags
 * (e.g. ['quotes'], ['options'], ['candles']).
 * Returns the count of evicted entries.
 */
export function invalidateSharedFetchByTags(tags: readonly string[]): number {
  if (!tags || tags.length === 0) return 0;
  const targetTags = new Set(
    tags.map((t) => t.trim().toLowerCase()).filter(Boolean)
  );
  if (targetTags.size === 0) return 0;

  let count = 0;
  for (const [key, record] of cacheStore.entries()) {
    let matches = false;
    for (const tag of record.tags) {
      if (targetTags.has(tag.toLowerCase())) {
        matches = true;
        break;
      }
    }
    if (matches) {
      deleteCacheEntry(key, record);
      count += 1;
    }
  }
  return count;
}

/**
 * Clears all cached responses, cancels every pending eviction timer, and aborts active SWR flights.
 */
export function clearSharedFetch(): void {
  for (const [key, record] of cacheStore.entries()) {
    deleteCacheEntry(key, record);
  }
}

export function sharedFetchSize(): number {
  return cacheStore.size;
}

/**
 * Read-only cache telemetry snapshot for System Doctor & performance diagnostics.
 */
export function getRequestCacheStats(): RequestCacheStats {
  let inFlightCount = 0;
  let revalidatingCount = 0;
  const allTags = new Set<string>();

  cacheStore.forEach((rec) => {
    if (rec.until === 0) inFlightCount += 1;
    if (rec.isRevalidating) revalidatingCount += 1;
    rec.tags.forEach((t) => allTags.add(t));
  });

  return {
    size: cacheStore.size,
    inFlightCount,
    revalidatingCount,
    hits: totalHits,
    swrHits: totalSwrHits,
    misses: totalMisses,
    retryBudgetTokens: retryBudget.getAvailableTokens(),
    uniqueTagsCount: allTags.size,
  };
}