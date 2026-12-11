// src/DATA_HUB/REQUEST_CACHE.ts

import { API_TIMEOUTS, createTimeoutSignal } from './API_CONFIG';

/**
 * ============================================================================
 * CENTRAL SHARED GET REQUEST DEDUPLICATION & BOUNDED LRU CACHE
 * Single Responsibility: Coalescing concurrent identical GET requests,
 * ref-counted AbortSignal cancellation, bypassCache refresh, and LRU TTL storage.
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
  /** 0 while in-flight; epoch ms expiry timestamp once settled with 2xx + ttlMs > 0 */
  until: number;
  abortController: AbortController;
  /** Counts EVERY active caller (both with and without AbortSignal) */
  totalWaiters: number;
  expiryTimer: ReturnType<typeof setTimeout> | null;
}

export interface SharedFetchOptions {
  /** Reuse window (ms) after a 2xx response settles. Default: 1500ms. 0 = in-flight dedupe only. */
  ttlMs?: number;
  /** Cache-buster query params stripped when computing the canonical dedupe key. */
  ignoreParams?: readonly string[];
  /** Network timeout (ms). Default: API_TIMEOUTS.DEFAULT (20,000ms). */
  timeoutMs?: number;
  /** When true, skips settled TTL cache entries and triggers a fresh network flight. */
  bypassCache?: boolean;
}

export interface SharedJsonResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error?: string;
}

const DEFAULT_TTL_MS = 1_500;
const DEFAULT_IGNORED_PARAMS = ['t', 'v', '_'] as const;
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);
const MAX_CACHE_ENTRIES = 120;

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

function deleteCacheEntry(key: string, expected?: CacheRecord): void {
  const cur = cacheStore.get(key);
  if (!cur) return;
  if (expected && cur !== expected) return;
  clearRecordTimer(cur);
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
  return new Response(NULL_BODY_STATUS.has(settled.status) ? null : settled.body, {
    status: settled.status,
    statusText: settled.statusText,
    headers: settled.headers,
  });
}

function createAbortError(signal?: AbortSignal | null): unknown {
  if (signal?.reason !== undefined) return signal.reason;
  return new DOMException('The operation was aborted.', 'AbortError');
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

      // Abort shared network call only if NO other caller is waiting and request is still in-flight
      if (record.totalWaiters === 0 && record.until === 0) {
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

function getOrStartRequest(
  url: string,
  init: RequestInit,
  options: SharedFetchOptions
): { key: string; record: CacheRecord } {
  const {
    ttlMs = DEFAULT_TTL_MS,
    ignoreParams = DEFAULT_IGNORED_PARAMS,
    timeoutMs = API_TIMEOUTS.DEFAULT,
    bypassCache = false,
  } = options;

  const now = Date.now();
  sweepExpired(now);

  const key = normalizeCacheKey(url, ignoreParams);
  const existing = cacheStore.get(key);

  if (existing) {
    const isInFlight = existing.until === 0;
    const isFreshCached = existing.until > now;

    if (isInFlight || (isFreshCached && !bypassCache)) {
      // O(1) LRU touch: promote to most-recently-used position
      cacheStore.delete(key);
      cacheStore.set(key, existing);
      return { key, record: existing };
    }

    // Either expired or explicitly bypassed — evict cleanly before starting fresh flight
    deleteCacheEntry(key, existing);
  }

  const sharedAbort = new AbortController();
  const { signal: compositeSignal, cleanup } = createTimeoutSignal(
    timeoutMs,
    sharedAbort.signal
  );

  const { signal: _callerSignal, ...restInit } = init;

  const record: CacheRecord = {
    until: 0,
    abortController: sharedAbort,
    totalWaiters: 0,
    expiryTimer: null,
    promise: fetch(url, { ...restInit, signal: compositeSignal })
      .then(async (res) => {
        const body = await res.text();
        const settled: SettledEntry = {
          status: res.status,
          statusText: res.statusText ?? '',
          headers:
            res.headers && typeof res.headers.entries === 'function'
              ? [...res.headers.entries()]
              : [],
          body,
        };

        // Cache ONLY 2xx responses when ttlMs > 0; never cache errors
        if (res.ok && ttlMs > 0) {
          record.until = Date.now() + ttlMs;
          record.expiryTimer = globalThis.setTimeout(() => {
            deleteCacheEntry(key, record);
          }, ttlMs + 50);
        } else {
          deleteCacheEntry(key, record);
        }

        return settled;
      })
      .catch((err) => {
        deleteCacheEntry(key, record);
        throw err;
      })
      .finally(() => {
        cleanup();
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
      settled.parsedJson = settled.body ? JSON.parse(settled.body) : null;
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
 * Evicts a single cached URL entry cleanly (cancels its expiry timer).
 */
export function invalidateSharedFetch(
  url: string,
  ignoreParams: readonly string[] = DEFAULT_IGNORED_PARAMS
): void {
  const key = normalizeCacheKey(url, ignoreParams);
  deleteCacheEntry(key);
}

/**
 * Clears all cached responses and cancels every pending eviction timer.
 */
export function clearSharedFetch(): void {
  for (const record of cacheStore.values()) {
    clearRecordTimer(record);
  }
  cacheStore.clear();
}

export function sharedFetchSize(): number {
  return cacheStore.size;
}