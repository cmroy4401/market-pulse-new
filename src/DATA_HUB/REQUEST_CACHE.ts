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
 * ref-counted AbortSignal cancellation, opt-in race-safe Stale-While-Revalidate
 * (SWR) with subscriber broadcast & monotonic sequence guard, memory-lean JSON
 * caching, invalid-JSON payload protection, recursive deep-clone isolation,
 * TanStack Query-style in-memory cache mutation, tag-based surgical eviction,
 * RFC 7231 Retry-After telemetry, and token-bucket retries.
 *
 * Benchmarked Patterns:
 *   1. TanStack Query v5: Query cache subscriber bus & setQueryData/getQueryData.
 *   2. Vercel SWR: Opt-in Stale-While-Revalidate + monotonic sequence guard.
 *   3. Next.js Cache: Tag-based surgical cache eviction (`invalidateSharedFetchByTags`).
 *   4. CCXT: URL query normalization & in-flight request coalescer.
 *   5. AWS SDK v3: Self-healing token-bucket retry budget + Retry-After header parsing.
 *
 * Zero domain logic, zero UI, zero fake fallback data, zero external links.
 * ============================================================================
 */

interface SettledEntry {
  status: number;
  statusText: string;
  headers: [string, string][];
  body?: string;
  parsedJson?: unknown;
  hasParsedJson?: boolean;
  jsonParseError?: boolean;
  noStoreHeader?: boolean;
  retryAfterMs?: number;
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
  /** Opt-in window (ms) to serve stale data while revalidating in background. Default: 0ms (no stale). */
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
  /** When true, deep-clones parsed JSON per caller to isolate mutations. Default: true. */
  clonePayload?: boolean;
  /** When true, bypasses in-memory TTL caching if server sends Cache-Control: no-store. Default: false. */
  respectCacheControl?: boolean;
}

export interface SharedJsonResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error?: string;
  retryAfterMs?: number;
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
const DEFAULT_SWR_MS = 0;
const DEFAULT_IGNORED_PARAMS = ['t', 'v', '_'] as const;
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);
const MAX_CACHE_ENTRIES = 120;
const MIN_RETRY_DELAY_MS = 100;
const MAX_RETRY_DELAY_MS = 4_000;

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
 * Subscribes to cache updates (TanStack Query / SWR Pattern).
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
  const rawBody =
    settled.body !== undefined
      ? settled.body
      : settled.hasParsedJson
        ? JSON.stringify(settled.parsedJson ?? null) ?? 'null'
        : '';

  return new Response(
    NULL_BODY_STATUS.has(settled.status) ? null : rawBody,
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
function parseRetryAfterMs(retryAfterHeader: string | null): number | undefined {
  if (!retryAfterHeader) return undefined;
  const trimmed = retryAfterHeader.trim();
  if (!trimmed) return undefined;

  const parsedSec = Number(trimmed);
  if (Number.isFinite(parsedSec) && parsedSec > 0) {
    return Math.round(parsedSec * 1_000);
  }

  const parsedDateMs = Date.parse(trimmed);
  if (Number.isFinite(parsedDateMs)) {
    const deltaMs = parsedDateMs - Date.now();
    if (deltaMs > 0) {
      return Math.round(deltaMs);
    }
  }

  return undefined;
}

function computeRetryDelayMs(
  attempt: number,
  retryAfterMs?: number
): number {
  if (retryAfterMs !== undefined && retryAfterMs > 0) {
    return Math.max(
      MIN_RETRY_DELAY_MS,
      Math.min(MAX_RETRY_DELAY_MS, retryAfterMs)
    );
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
 * Parses JSON safely once, flagging malformed/HTML payloads via `jsonParseError`
 * so `sharedFetchJson` never mistakes a broken 200 HTML page for valid null data.
 */
function parseAndCacheJson(settled: SettledEntry): void {
  if (settled.hasParsedJson) return;

  if (NULL_BODY_STATUS.has(settled.status)) {
    settled.parsedJson = null;
    settled.hasParsedJson = true;
    settled.jsonParseError = false;
    return;
  }

  const rawBody = settled.body ?? '';
  if (rawBody.trim().length === 0) {
    settled.parsedJson = null;
    settled.hasParsedJson = true;
    settled.jsonParseError = true;
    return;
  }

  try {
    settled.parsedJson = JSON.parse(rawBody) as unknown;
    settled.hasParsedJson = true;
    settled.jsonParseError = false;
    if (settled.status >= 200 && settled.status < 300) {
      settled.body = undefined;
    }
  } catch {
    settled.parsedJson = null;
    settled.hasParsedJson = true;
    settled.jsonParseError = true;
  }
}

/**
 * Recursive deep clone fallback with circular-reference protection when
 * `structuredClone` is unavailable or encounters non-cloneable descriptors.
 */
function deepCloneFallback(
  value: unknown,
  seen = new WeakMap<object, unknown>()
): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }

  if (seen.has(value)) {
    return seen.get(value);
  }

  if (value instanceof Date) {
    return new Date(value.getTime());
  }

  if (Array.isArray(value)) {
    const arrCopy: unknown[] = new Array(value.length);
    seen.set(value, arrCopy);
    for (let i = 0; i < value.length; i += 1) {
      arrCopy[i] = deepCloneFallback(value[i], seen);
    }
    return arrCopy;
  }

  const sourceObj = value as Record<string, unknown>;
  const objCopy: Record<string, unknown> = {};
  seen.set(value, objCopy);
  const keys = Object.keys(sourceObj);
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    objCopy[k] = deepCloneFallback(sourceObj[k], seen);
  }
  return objCopy;
}

/**
 * Deep clones plain data when requested to guarantee caller isolation.
 */
function cloneDataPayload<T>(source: unknown, shouldClone = true): T | null {
  if (source === null || source === undefined) return null;
  if (!shouldClone || typeof source !== 'object') return source as T;

  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(source) as T;
    } catch {
      // Fallback below if structuredClone encounters non-cloneable descriptors
    }
  }

  return deepCloneFallback(source) as T;
}

function formatJsonResult<T>(
  settled: SettledEntry,
  shouldClone = true
): SharedJsonResult<T> {
  const ok = settled.status >= 200 && settled.status < 300;
  parseAndCacheJson(settled);

  if (settled.jsonParseError) {
    return {
      ok: false,
      status: settled.status,
      data: null,
      error: ok
        ? 'Invalid JSON response'
        : settled.statusText || `HTTP ${settled.status}`,
      ...(settled.retryAfterMs !== undefined
        ? { retryAfterMs: settled.retryAfterMs }
        : {}),
    };
  }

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
      data: cloneDataPayload<T>(settled.parsedJson, shouldClone),
      error: msg,
      ...(settled.retryAfterMs !== undefined
        ? { retryAfterMs: settled.retryAfterMs }
        : {}),
    };
  }

  return {
    ok: true,
    status: settled.status,
    data: cloneDataPayload<T>(settled.parsedJson, shouldClone),
    ...(settled.retryAfterMs !== undefined
      ? { retryAfterMs: settled.retryAfterMs }
      : {}),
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
 * Executes a network fetch attempt with fast-fail offline check and token-budget retry.
 */
async function executeFetchWithRetry(
  url: string,
  restInit: RequestInit,
  timeoutMs: number,
  maxRetries: number,
  sharedSignal: AbortSignal
): Promise<SettledEntry> {
  if (!isBrowserOnline()) {
    throw new TypeError('NetworkError: Browser is offline');
  }

  let attempt = 0;

  for (;;) {
    const { signal: attemptSignal, cleanup } = createTimeoutSignal(
      timeoutMs,
      sharedSignal
    );

    try {
      const res = await fetch(url, { ...restInit, signal: attemptSignal });
      const body = await res.text();
      const retryAfterMs = parseRetryAfterMs(
        res.headers?.get?.('retry-after') ?? null
      );

      const cacheControl = (
        res.headers?.get?.('cache-control') || ''
      ).toLowerCase();
      const noStoreHeader =
        cacheControl.includes('no-store') || cacheControl.includes('no-cache');

      const settled: SettledEntry = {
        status: res.status,
        statusText: res.statusText ?? '',
        headers:
          res.headers && typeof res.headers.entries === 'function'
            ? [...res.headers.entries()]
            : [],
        body,
        noStoreHeader,
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      };

      if (
        !res.ok &&
        attempt < maxRetries &&
        !sharedSignal.aborted &&
        isBrowserOnline() &&
        isRetryableHttpStatus(res.status) &&
        retryBudget.canRetry()
      ) {
        retryBudget.recordRetryAttempt();
        const waitMs = computeRetryDelayMs(attempt, retryAfterMs);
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
        isBrowserOnline() &&
        !isAbortError(err) &&
        isTransientError(err) &&
        retryBudget.canRetry()
      ) {
        retryBudget.recordRetryAttempt();
        const waitMs = computeRetryDelayMs(attempt);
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
    respectCacheControl = false,
  } = options;

  const safeTtl = Math.max(0, Number.isFinite(ttlMs) ? ttlMs : DEFAULT_TTL_MS);
  const safeSwr = Math.max(0, Number.isFinite(swrMs) ? swrMs : DEFAULT_SWR_MS);

  const now = Date.now();
  sweepExpired(now);

  const key = normalizeCacheKey(url, ignoreParams);
  const existing = cacheStore.get(key);

  const safeRetries = Math.max(0, Math.min(2, Math.floor(retries)));
  const { signal: _callerSignal, ...restInit } = init;

  if (existing) {
    if (tags.length > 0) {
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
              if (
                swrAbort.signal.aborted ||
                cacheStore.get(key) !== existing ||
                existing.revalidateSeq !== currentSeq
              ) {
                return;
              }

              if (settled.status >= 200 && settled.status < 300) {
                if (respectCacheControl && settled.noStoreHeader) {
                  deleteCacheEntry(key, existing);
                  return;
                }

                existing.settledValue = settled;
                existing.promise = Promise.resolve(settled);
                const settledAt = Date.now();
                existing.freshUntil = settledAt + safeTtl;
                existing.staleUntil = settledAt + safeTtl + safeSwr;
                existing.until = existing.staleUntil;
                clearRecordTimer(existing);
                existing.expiryTimer = globalThis.setTimeout(
                  () => deleteCacheEntry(key, existing),
                  safeTtl + safeSwr + 50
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
              // Stale-if-Error (RFC 5861): keep serving valid stale entry until staleUntil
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
        const blockedByHeader =
          respectCacheControl && Boolean(settled.noStoreHeader);
        const totalWindow = safeTtl + safeSwr;

        if (isOk && totalWindow > 0 && !blockedByHeader) {
          const settledAt = Date.now();
          record.freshUntil = settledAt + safeTtl;
          record.staleUntil = settledAt + totalWindow;
          record.until = record.staleUntil;
          record.settledValue = settled;
          record.expiryTimer = globalThis.setTimeout(() => {
            deleteCacheEntry(key, record);
          }, totalWindow + 50);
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
 * Rejects malformed/HTML 2xx payloads cleanly and evicts poisoned cache entries.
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

  const shouldClone = options.clonePayload ?? true;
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
      return formatJsonResult<T>(settled, shouldClone);
    } finally {
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    }
  }

  const { key, record } = getOrStartRequest(url, init, options);
  const settled = await awaitWithCallerSignal(key, record, init.signal);
  const result = formatJsonResult<T>(settled, shouldClone);

  // Never keep a malformed/HTML 2xx response in shared cache
  if (settled.jsonParseError && record.until > 0) {
    deleteCacheEntry(key, record);
  }

  return result;
}

/**
 * TanStack Query v5 Pattern (`setQueryData`):
 * Updates cached data directly in memory from WebSocket/SSE ticks without HTTP round-trips
 * and broadcasts the update to subscribers.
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

  const safeTtl = Math.max(0, Number.isFinite(ttlMs) ? ttlMs : DEFAULT_TTL_MS);
  const safeSwr = Math.max(0, Number.isFinite(swrMs) ? swrMs : DEFAULT_SWR_MS);

  const key = normalizeCacheKey(url, ignoreParams);
  const existing = cacheStore.get(key);

  let prevData: T | null = null;
  if (existing?.settledValue) {
    parseAndCacheJson(existing.settledValue);
    if (!existing.settledValue.jsonParseError) {
      prevData = cloneDataPayload<T>(existing.settledValue.parsedJson, true);
    }
  }

  const rawNext =
    typeof updater === 'function'
      ? (updater as (prev: T | null) => T)(prevData)
      : updater;

  const safeNext = rawNext === undefined ? null : rawNext;
  const clonedNext = cloneDataPayload<T>(safeNext, true);
  const settledAt = Date.now();

  const newSettled: SettledEntry = {
    status: 200,
    statusText: 'OK',
    headers: [['content-type', 'application/json']],
    parsedJson: clonedNext,
    hasParsedJson: true,
    jsonParseError: false,
  };

  const totalWindow = safeTtl + safeSwr;

  if (existing) {
    clearRecordTimer(existing);
    abortBackgroundSwr(existing);
    existing.settledValue = newSettled;
    existing.promise = Promise.resolve(newSettled);
    existing.freshUntil = settledAt + safeTtl;
    existing.staleUntil = settledAt + totalWindow;
    existing.until = existing.staleUntil;
    existing.revalidateSeq += 1;
    if (tags.length > 0) {
      for (let t = 0; t < tags.length; t++) existing.tags.add(tags[t]);
    }
    existing.expiryTimer = globalThis.setTimeout(() => {
      deleteCacheEntry(key, existing);
    }, totalWindow + 50);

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
    until: settledAt + totalWindow,
    freshUntil: settledAt + safeTtl,
    staleUntil: settledAt + totalWindow,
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
  }, totalWindow + 50);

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
  if (existing.settledValue.jsonParseError) {
    deleteCacheEntry(key, existing);
    return null;
  }
  return cloneDataPayload<T>(existing.settledValue.parsedJson, true);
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
 * Selectively invalidates cached requests matching a URL path prefix or substring.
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
 * Selectively invalidates cached requests matching any of the specified cache tags.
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