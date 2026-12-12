// src/DATA_HUB/REQUEST_CACHE.ts

import {
  API_TIMEOUTS,
  createTimeoutSignal,
  isAbortError,
  isRetryableHttpStatus,
  isTransientError,
} from './API_CONFIG';

/**
 * ============================================================================
 * CENTRAL SHARED GET REQUEST DEDUPLICATION & BOUNDED LRU CACHE
 * Single Responsibility: Coalescing concurrent identical GET requests,
 * ref-counted AbortSignal cancellation, race-safe Stale-While-Revalidate (SWR)
 * background updates, and single-flight transient retries.
 * Zero domain logic, zero UI, zero fake fallback data.
 * ============================================================================
 */

interface SettledEntry {
  status: number;
  statusText: string;
  headers: [string, string][];
  body: string;
  parsedJson?: unknown;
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
  swrAbortController?: AbortController;
  abortController: AbortController;
  /** Counts EVERY active caller (both with and without AbortSignal) */
  totalWaiters: number;
  expiryTimer: ReturnType<typeof setTimeout> | null;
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
}

export interface SharedJsonResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error?: string;
}

const DEFAULT_TTL_MS = 1_500;
const DEFAULT_SWR_MS = 5_000;
const DEFAULT_IGNORED_PARAMS = ['t', 'v', '_'] as const;
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);
const MAX_CACHE_ENTRIES = 120;
const MAX_RETRY_DELAY_MS = 4_000;

const cacheStore = new Map<string, CacheRecord>();
let nextSweepAt = 0;

function normalizeCacheKey(url: string, ignoreParams: readonly string[]): string {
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
      new DOMException('Background cache revalidation cancelled.', 'AbortError')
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

function computeRetryDelayMs(attempt: number, retryAfterHeader: string | null): number {
  if (retryAfterHeader) {
    const parsedSec = Number(retryAfterHeader);
    if (Number.isFinite(parsedSec) && parsedSec > 0) {
      return Math.min(MAX_RETRY_DELAY_MS, Math.round(parsedSec * 1_000));
    }
  }
  const base = 350 * Math.pow(2, attempt);
  const jitter = Math.floor(Math.random() * 250);
  return Math.min(MAX_RETRY_DELAY_MS, base + jitter);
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

    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(createAbortError(signal));
    };

    signal.addEventListener('abort', onAbort, { once: true });
  });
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

  record.totalWaiters += 1;

  if (!callerSignal) {
    return record.promise.finally(() => {
      record.totalWaiters = Math.max(0, record.totalWaiters - 1);
    });
  }

  return new Promise<SettledEntry>((resolve, reject) => {
    let settled = false;

    const releaseWaiter = () => {
      record.totalWaiters = Math.max(0, record.totalWaiters - 1);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      releaseWaiter();

      if (record.totalWaiters === 0 && record.until === 0 && !record.isRevalidating) {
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

async function executeFetchWithRetry(
  url: string,
  restInit: RequestInit,
  timeoutMs: number,
  maxRetries: number,
  sharedSignal: AbortSignal
): Promise<SettledEntry> {
  let attempt = 0;

  for (;;) {
    const { signal: attemptSignal, cleanup } = createTimeoutSignal(
      timeoutMs,
      sharedSignal
    );

    try {
      const res = await fetch(url, { ...restInit, signal: attemptSignal });
      const body = await res.text();
      const retryAfter = res.headers?.get?.('retry-after') ?? null;

      const settled: SettledEntry = {
        status: res.status,
        statusText: res.statusText ?? '',
        headers:
          res.headers && typeof res.headers.entries === 'function'
            ? [...res.headers.entries()]
            : [],
        body,
      };

      if (
        !res.ok &&
        attempt < maxRetries &&
        !sharedSignal.aborted &&
        isRetryableHttpStatus(res.status)
      ) {
        const waitMs = computeRetryDelayMs(attempt, retryAfter);
        attempt += 1;
        await sleepAbortable(waitMs, sharedSignal);
        continue;
      }

      return settled;
    } catch (err: unknown) {
      if (
        attempt < maxRetries &&
        !sharedSignal.aborted &&
        !isAbortError(err) &&
        isTransientError(err)
      ) {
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
  } = options;

  const now = Date.now();
  sweepExpired(now);

  const key = normalizeCacheKey(url, ignoreParams);
  const existing = cacheStore.get(key);

  const safeRetries = Math.max(0, Math.min(2, Math.floor(retries)));
  const { signal: _callerSignal, ...restInit } = init;

  if (existing) {
    const isInFlight = existing.until === 0;
    const isFresh = existing.freshUntil > now;
    const isStale = !isFresh && existing.staleUntil > now;

    if (!bypassCache) {
      if (isInFlight || isFresh) {
        // Fresh hit — promote in LRU and return
        cacheStore.delete(key);
        cacheStore.set(key, existing);
        return { key, record: existing };
      }

      if (isStale && existing.settledValue) {
        // Stale-While-Revalidate Hit: serve stale immediately, fetch fresh safely in background
        if (!existing.isRevalidating) {
          existing.isRevalidating = true;
          const swrAbort = new AbortController();
          existing.swrAbortController = swrAbort;

          executeFetchWithRetry(url, restInit, timeoutMs, safeRetries, swrAbort.signal)
            .then((settled) => {
              // Race guard: never mutate/revive if entry was invalidated, evicted, or cleared
              if (swrAbort.signal.aborted || cacheStore.get(key) !== existing) {
                return;
              }
              if (settled.status >= 200 && settled.status < 300) {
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
              }
            })
            .catch(() => {
              // Background errors leave existing stale value intact until expiry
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
        return {
          key,
          record: {
            ...existing,
            promise: Promise.resolve(existing.settledValue),
            totalWaiters: 0,
          } as CacheRecord,
        };
      }
    }

    // Expired or explicitly bypassed
    deleteCacheEntry(key, existing);
  }

  const sharedAbort = new AbortController();

  const record: CacheRecord = {
    until: 0,
    freshUntil: 0,
    staleUntil: 0,
    abortController: sharedAbort,
    totalWaiters: 0,
    expiryTimer: null,
    promise: executeFetchWithRetry(
      url,
      restInit,
      timeoutMs,
      safeRetries,
      sharedAbort.signal
    )
      .then((settled) => {
        const isOk = settled.status >= 200 && settled.status < 300;
        if (isOk && ttlMs > 0) {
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
 * Deduplicated GET fetch that parses JSON only ONCE across all concurrent/cached callers.
 */
export async function sharedFetchJson<T = unknown>(
  url: string,
  init: RequestInit = {},
  options: SharedFetchOptions = {}
): Promise<SharedJsonResult<T>> {
  if (init.signal?.aborted) {
    throw createAbortError(init.signal);
  }

  const { key, record } = getOrStartRequest(url, init, options);
  const settled = await awaitWithCallerSignal(key, record, init.signal);

  const ok = settled.status >= 200 && settled.status < 300;
  if (settled.parsedJson === undefined) {
    try {
      const parsed = settled.body ? (JSON.parse(settled.body) as unknown) : null;
      if (import.meta.env.DEV && parsed !== null && typeof parsed === 'object') {
        Object.freeze(parsed);
      }
      settled.parsedJson = parsed;
    } catch {
      settled.parsedJson = null;
    }
  }

  if (!ok) {
    const errPayload = settled.parsedJson as Record<string, unknown> | null;
    const msg =
      (errPayload && typeof errPayload.error === 'string' && errPayload.error) ||
      settled.statusText ||
      `HTTP ${settled.status}`;
    return {
      ok: false,
      status: settled.status,
      data: (settled.parsedJson as T) ?? null,
      error: msg,
    };
  }

  return {
    ok: true,
    status: settled.status,
    data: (settled.parsedJson as T) ?? null,
  };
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