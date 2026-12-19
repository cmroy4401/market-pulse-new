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
  until: number;
  freshUntil: number;
  staleUntil: number;
  settledValue?: SettledEntry;
  isRevalidating?: boolean;
  revalidateSeq: number;
  swrAbortController?: AbortController;
  abortController: AbortController;
  totalWaiters: number;
  expiryTimer: ReturnType<typeof globalThis.setTimeout> | null;
  tags: Set<string>;
}

export interface SharedFetchOptions {
  ttlMs?: number;
  swrMs?: number;
  ignoreParams?: readonly string[];
  timeoutMs?: number;
  bypassCache?: boolean;
  retries?: number;
  tags?: readonly string[];
  clonePayload?: boolean;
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
const DEFAULT_IGNORED_PARAMS: readonly string[] = [];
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
      // Isolate listener failures.
    }
  });
}

export function subscribeCacheUpdate(
  listener: CacheUpdateListener
): () => void {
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

    for (const param of ignoreParams) {
      parsed.searchParams.delete(param);
    }

    parsed.searchParams.sort();
    parsed.hash = '';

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
  if (
    record.swrAbortController &&
    !record.swrAbortController.signal.aborted
  ) {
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

function deleteCacheEntry(
  key: string,
  expected?: CacheRecord
): void {
  const current = cacheStore.get(key);

  if (!current) return;
  if (expected && current !== expected) return;

  clearRecordTimer(current);
  abortBackgroundSwr(current);
  cacheStore.delete(key);
}

function sweepExpired(now: number): void {
  if (
    now < nextSweepAt &&
    cacheStore.size <= MAX_CACHE_ENTRIES
  ) {
    return;
  }

  nextSweepAt = now + 10_000;

  for (const [key, record] of cacheStore.entries()) {
    if (record.until > 0 && record.until <= now) {
      deleteCacheEntry(key, record);
    }
  }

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

function createAbortError(
  signal?: AbortSignal | null
): unknown {
  if (signal?.reason !== undefined) {
    return signal.reason;
  }

  return new DOMException(
    'The operation was aborted.',
    'AbortError'
  );
}

function parseRetryAfterMs(
  retryAfterHeader: string | null
): number | undefined {
  if (!retryAfterHeader) return undefined;

  const trimmed = retryAfterHeader.trim();

  if (!trimmed) return undefined;

  const seconds = Number(trimmed);

  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.round(seconds * 1_000);
  }

  const dateMs = Date.parse(trimmed);

  if (Number.isFinite(dateMs)) {
    const deltaMs = dateMs - Date.now();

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

  return calculateBackoffWithJitter(
    attempt,
    350,
    MAX_RETRY_DELAY_MS
  );
}

function sleepAbortable(
  ms: number,
  signal: AbortSignal
): Promise<void> {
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
    const copy: unknown[] = new Array(value.length);
    seen.set(value, copy);

    for (let i = 0; i < value.length; i += 1) {
      copy[i] = deepCloneFallback(value[i], seen);
    }

    return copy;
  }

  const source = value as Record<string, unknown>;
  const copy: Record<string, unknown> = {};

  seen.set(value, copy);

  for (const key of Object.keys(source)) {
    Object.defineProperty(copy, key, {
      value: deepCloneFallback(source[key], seen),
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }

  return copy;
}

function cloneDataPayload<T>(
  source: unknown,
  shouldClone = true
): T | null {
  if (source === null || source === undefined) return null;

  if (!shouldClone || typeof source !== 'object') {
    return source as T;
  }

  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(source) as T;
    } catch {
      // Fall back below.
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
    const errorPayload =
      settled.parsedJson as Record<string, unknown> | null;

    const message =
      (
        errorPayload &&
        typeof errorPayload.error === 'string' &&
        errorPayload.error
      ) ||
      settled.statusText ||
      `HTTP ${settled.status}`;

    return {
      ok: false,
      status: settled.status,
      data: cloneDataPayload<T>(
        settled.parsedJson,
        shouldClone
      ),
      error: message,
      ...(settled.retryAfterMs !== undefined
        ? { retryAfterMs: settled.retryAfterMs }
        : {}),
    };
  }

  return {
    ok: true,
    status: settled.status,
    data: cloneDataPayload<T>(
      settled.parsedJson,
      shouldClone
    ),
    ...(settled.retryAfterMs !== undefined
      ? { retryAfterMs: settled.retryAfterMs }
      : {}),
  };
}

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
      record.totalWaiters = Math.max(
        0,
        record.totalWaiters - 1
      );
    });
  }

  return new Promise<SettledEntry>((resolve, reject) => {
    let settled = false;

    const releaseWaiter = (): void => {
      record.totalWaiters = Math.max(
        0,
        record.totalWaiters - 1
      );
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
        record.abortController.abort(
          createAbortError(callerSignal)
        );
      }

      reject(createAbortError(callerSignal));
    };

    callerSignal.addEventListener('abort', onAbort, {
      once: true,
    });

    record.promise.then(
      (value) => {
        if (settled) return;

        settled = true;
        callerSignal.removeEventListener('abort', onAbort);
        releaseWaiter();
        resolve(value);
      },
      (error) => {
        if (settled) return;

        settled = true;
        callerSignal.removeEventListener('abort', onAbort);
        releaseWaiter();
        reject(error);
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
  if (!isBrowserOnline()) {
    throw new TypeError('NetworkError: Browser is offline');
  }

  let attempt = 0;

  for (;;) {
    const { signal: attemptSignal, cleanup } =
      createTimeoutSignal(timeoutMs, sharedSignal);

    try {
      const response = await fetch(url, {
        ...restInit,
        signal: attemptSignal,
      });

      const body = await response.text();

      const retryAfterMs = parseRetryAfterMs(
        response.headers?.get?.('retry-after') ?? null
      );

      const cacheControl = (
        response.headers?.get?.('cache-control') || ''
      ).toLowerCase();

      const noStoreHeader =
        cacheControl.includes('no-store') ||
        cacheControl.includes('no-cache');

      const settled: SettledEntry = {
        status: response.status,
        statusText: response.statusText ?? '',
        headers:
          response.headers &&
          typeof response.headers.entries === 'function'
            ? [...response.headers.entries()]
            : [],
        body,
        noStoreHeader,
        ...(retryAfterMs !== undefined
          ? { retryAfterMs }
          : {}),
      };

      if (
        !response.ok &&
        attempt < maxRetries &&
        !sharedSignal.aborted &&
        isBrowserOnline() &&
        isRetryableHttpStatus(response.status) &&
        (
          retryAfterMs === undefined ||
          retryAfterMs <= MAX_RETRY_DELAY_MS
        ) &&
        retryBudget.canRetry()
      ) {
        retryBudget.recordRetryAttempt();

        const waitMs = computeRetryDelayMs(
          attempt,
          retryAfterMs
        );

        attempt += 1;
        await sleepAbortable(waitMs, sharedSignal);
        continue;
      }

      if (response.ok) {
        retryBudget.recordSuccess();
      }

      return settled;
    } catch (error: unknown) {
      if (
        attempt < maxRetries &&
        !sharedSignal.aborted &&
        isBrowserOnline() &&
        !isAbortError(error) &&
        isTransientError(error) &&
        retryBudget.canRetry()
      ) {
        retryBudget.recordRetryAttempt();

        const waitMs = computeRetryDelayMs(attempt);

        attempt += 1;
        await sleepAbortable(waitMs, sharedSignal);
        continue;
      }

      throw error;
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

  const safeTtl = Math.max(
    0,
    Number.isFinite(ttlMs) ? ttlMs : DEFAULT_TTL_MS
  );

  const safeSwr = Math.max(
    0,
    Number.isFinite(swrMs) ? swrMs : DEFAULT_SWR_MS
  );

  const now = Date.now();

  sweepExpired(now);

  const key = normalizeCacheKey(url, ignoreParams);
  const existing = cacheStore.get(key);

  const safeRetries = Number.isFinite(retries)
    ? Math.max(0, Math.min(2, Math.floor(retries)))
    : 1;

  const { signal: _callerSignal, ...restInit } = init;

  if (existing) {
    for (const tag of tags) {
      existing.tags.add(tag);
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

              if (
                settled.status >= 200 &&
                settled.status < 300
              ) {
                if (
                  respectCacheControl &&
                  settled.noStoreHeader
                ) {
                  deleteCacheEntry(key, existing);
                  return;
                }

                existing.settledValue = settled;
                existing.promise = Promise.resolve(settled);

                const settledAt = Date.now();

                existing.freshUntil = settledAt + safeTtl;

                existing.staleUntil =
                  settledAt + safeTtl + safeSwr;

                existing.until = existing.staleUntil;

                clearRecordTimer(existing);

                existing.expiryTimer =
                  globalThis.setTimeout(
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
              // Keep the previous value until its stale window ends.
            })
            .finally(() => {
              if (existing.swrAbortController === swrAbort) {
                existing.swrAbortController = undefined;
                existing.isRevalidating = false;
              }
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
        if (
          cacheStore.get(key) !== record ||
          record.revalidateSeq !== 0
        ) {
          return settled;
        }

        const isOk =
          settled.status >= 200 && settled.status < 300;

        const blockedByHeader =
          respectCacheControl &&
          Boolean(settled.noStoreHeader);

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
      .catch((error) => {
        if (record.revalidateSeq === 0) {
          deleteCacheEntry(key, record);
        }

        throw error;
      }),
  };

  cacheStore.set(key, record);

  return { key, record };
}

function isShareableInit(init: RequestInit): boolean {
  return (
    (init.method || 'GET').toUpperCase() === 'GET' &&
    Object.keys(init).every(
      (key) =>
        key === 'method' ||
        key === 'signal' ||
        key === 'cache'
    )
  );
}

export async function sharedFetch(
  url: string,
  init: RequestInit = {},
  options: SharedFetchOptions = {}
): Promise<Response> {
  if (!isShareableInit(init) || typeof Response === 'undefined') {
    return fetch(url, init);
  }

  if (init.signal?.aborted) {
    throw createAbortError(init.signal);
  }

  const { key, record } = getOrStartRequest(
    url,
    init,
    options
  );

  const settled = await awaitWithCallerSignal(
    key,
    record,
    init.signal
  );

  return buildResponse(settled);
}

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

  if (!isShareableInit(init)) {
    const { signal: callerSignal, ...restInit } = init;

    const timeoutMs =
      options.timeoutMs ?? API_TIMEOUTS.DEFAULT;

    const maxRetries = Math.max(
      0,
      Math.min(
        2,
        Math.floor(
          method === 'GET' ? options.retries ?? 1 : 0
        )
      )
    );

    const abortController = new AbortController();

    const onCallerAbort = (): void => {
      abortController.abort(createAbortError(callerSignal));
    };

    if (callerSignal) {
      callerSignal.addEventListener('abort', onCallerAbort, {
        once: true,
      });
    }

    try {
      const settled = await executeFetchWithRetry(
        url,
        restInit,
        timeoutMs,
        maxRetries,
        abortController.signal
      );

      return formatJsonResult<T>(settled, shouldClone);
    } finally {
      if (callerSignal) {
        callerSignal.removeEventListener(
          'abort',
          onCallerAbort
        );
      }
    }
  }

  const { key, record } = getOrStartRequest(
    url,
    init,
    options
  );

  const settled = await awaitWithCallerSignal(
    key,
    record,
    init.signal
  );

  const result = formatJsonResult<T>(
    settled,
    shouldClone
  );

  if (settled.jsonParseError && record.until > 0) {
    deleteCacheEntry(key, record);
  }

  return result;
}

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

  const safeTtl = Math.max(
    0,
    Number.isFinite(ttlMs) ? ttlMs : DEFAULT_TTL_MS
  );

  const safeSwr = Math.max(
    0,
    Number.isFinite(swrMs) ? swrMs : DEFAULT_SWR_MS
  );

  const key = normalizeCacheKey(url, ignoreParams);
  const existing = cacheStore.get(key);

  let previousData: T | null = null;

  if (existing?.settledValue) {
    parseAndCacheJson(existing.settledValue);

    if (!existing.settledValue.jsonParseError) {
      previousData = cloneDataPayload<T>(
        existing.settledValue.parsedJson,
        true
      );
    }
  }

  const rawNext =
    typeof updater === 'function'
      ? (updater as (prev: T | null) => T)(previousData)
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

    for (const tag of tags) {
      existing.tags.add(tag);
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

  return cloneDataPayload<T>(
    existing.settledValue.parsedJson,
    true
  );
}

export function invalidateSharedFetch(
  url: string,
  ignoreParams: readonly string[] = DEFAULT_IGNORED_PARAMS
): void {
  const key = normalizeCacheKey(url, ignoreParams);
  deleteCacheEntry(key);
}

export function invalidateSharedFetchByPrefix(
  pathPrefix: string
): number {
  if (!pathPrefix) return 0;

  const clean = pathPrefix.trim();

  if (!clean) return 0;

  let count = 0;

  for (const [key, record] of cacheStore.entries()) {
    if (key.includes(clean)) {
      deleteCacheEntry(key, record);
      count += 1;
    }
  }

  return count;
}

export function invalidateSharedFetchByTags(
  tags: readonly string[]
): number {
  if (!tags || tags.length === 0) return 0;

  const targetTags = new Set(
    tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean)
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

export function clearSharedFetch(): void {
  for (const [key, record] of cacheStore.entries()) {
    deleteCacheEntry(key, record);
  }
}

export function sharedFetchSize(): number {
  return cacheStore.size;
}

export function getRequestCacheStats(): RequestCacheStats {
  let inFlightCount = 0;
  let revalidatingCount = 0;

  const allTags = new Set<string>();

  cacheStore.forEach((record) => {
    if (record.until === 0) inFlightCount += 1;
    if (record.isRevalidating) revalidatingCount += 1;

    record.tags.forEach((tag) => {
      allTags.add(tag);
    });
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