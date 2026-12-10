// src/DATA_HUB/REQUEST_CACHE.ts
import { createTimeoutSignal } from './API_CONFIG';

interface SettledEntry {
  status: number;
  statusText: string;
  headers: [string, string][];
  body: string;
  parsedJson?: unknown;
}

interface CacheRecord {
  promise: Promise<SettledEntry>;
  until: number;
  abortController: AbortController;
  activeSubscribers: number;
}

export interface SharedFetchOptions {
  /** Reuse window (ms) after a 2xx response lands. Default: 1500ms. Use 0 for in-flight deduplication only. */
  ttlMs?: number;
  /** Cache-buster query params to strip when building the deduplication key. */
  ignoreParams?: readonly string[];
  /** Network timeout in ms. Default: 20,000ms. */
  timeoutMs?: number;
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
    for (const param of ignoreParams) {
      parsed.searchParams.delete(param);
    }
    parsed.searchParams.sort();
    return parsed.toString();
  } catch {
    return url;
  }
}

function sweepExpired(now: number): void {
  if (now < nextSweepAt && cacheStore.size <= MAX_CACHE_ENTRIES) return;
  nextSweepAt = now + 10_000;

  for (const [key, record] of cacheStore.entries()) {
    if (record.until > 0 && record.until <= now) {
      cacheStore.delete(key);
    }
  }

  // Enforce strict LRU cap so large candle/chain payloads never bloat memory
  if (cacheStore.size > MAX_CACHE_ENTRIES) {
    const overflow = cacheStore.size - MAX_CACHE_ENTRIES;
    let removed = 0;
    for (const [key, record] of cacheStore.entries()) {
      if (record.until > 0) {
        cacheStore.delete(key);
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

function createAbortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError');
}

function awaitWithCallerSignal<T>(
  promise: Promise<T>,
  record: CacheRecord,
  callerSignal?: AbortSignal | null
): Promise<T> {
  if (!callerSignal) return promise;
  if (callerSignal.aborted) {
    return Promise.reject(createAbortError());
  }

  record.activeSubscribers += 1;

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      record.activeSubscribers = Math.max(0, record.activeSubscribers - 1);
      // Only abort the shared network request if every waiting subscriber has aborted
      if (record.activeSubscribers === 0 && record.until === 0) {
        record.abortController.abort();
      }
      reject(createAbortError());
    };

    callerSignal.addEventListener('abort', onAbort, { once: true });

    promise.then(
      (val) => {
        callerSignal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        callerSignal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

function getOrStartRequest(
  url: string,
  init: RequestInit,
  options: SharedFetchOptions
): CacheRecord {
  const {
    ttlMs = DEFAULT_TTL_MS,
    ignoreParams = DEFAULT_IGNORED_PARAMS,
    timeoutMs = 20_000,
  } = options;

  const now = Date.now();
  sweepExpired(now);

  const key = normalizeCacheKey(url, ignoreParams);
  const existing = cacheStore.get(key);
  if (existing && (existing.until === 0 || existing.until > now)) {
    // Refresh insertion order for LRU
    cacheStore.delete(key);
    cacheStore.set(key, existing);
    return existing;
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
    activeSubscribers: 0,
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

        if (res.ok && ttlMs > 0) {
          record.until = Date.now() + ttlMs;
          globalThis.setTimeout(() => {
            if (cacheStore.get(key) === record) {
              cacheStore.delete(key);
            }
          }, ttlMs + 50);
        } else if (cacheStore.get(key) === record) {
          cacheStore.delete(key);
        }

        return settled;
      })
      .catch((err) => {
        if (cacheStore.get(key) === record) {
          cacheStore.delete(key);
        }
        throw err;
      })
      .finally(() => {
        cleanup();
      }),
  };

  cacheStore.set(key, record);
  return record;
}

/**
 * Deduplicated GET fetch that returns an independent Response clone per caller.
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
    throw createAbortError();
  }

  const record = getOrStartRequest(url, init, options);
  const settled = await awaitWithCallerSignal(record.promise, record, init.signal);
  return buildResponse(settled);
}

/**
 * Deduplicated GET fetch that parses JSON only ONCE across all concurrent/cached callers.
 */
export async function sharedFetchJson<T = unknown>(
  url: string,
  init: RequestInit = {},
  options: SharedFetchOptions = {}
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  if (init.signal?.aborted) {
    throw createAbortError();
  }

  const record = getOrStartRequest(url, init, options);
  const settled = await awaitWithCallerSignal(record.promise, record, init.signal);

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
    return { ok: false, status: settled.status, data: (settled.parsedJson as T) ?? null, error: msg };
  }

  return { ok: true, status: settled.status, data: (settled.parsedJson as T) ?? null };
}

export function clearSharedFetch(): void {
  cacheStore.clear();
}

export function sharedFetchSize(): number {
  return cacheStore.size;
}