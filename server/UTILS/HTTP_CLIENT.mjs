// server/UTILS/HTTP_CLIENT.mjs
/**
 * ============================================================================
 * FILE: server/UTILS/HTTP_CLIENT.mjs — STEP 00 (FILE 03/18)
 * POOLED UPSTOX HTTP CLIENT, TOKEN-BUCKET LIMITER, CIRCUIT BREAKER & STREAM CAP
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the single shared upstream networking layer for all backend
 *   modules: serialized per-second token-bucket rate limiting, 3-state circuit
 *   breaker (CLOSED / OPEN / HALF_OPEN), Retry-After + exponential backoff
 *   with full jitter, streaming byte-bounded body reading (Render 512MB RAM
 *   safe), bounded worker concurrency (<= 4), and unified Upstox v2/v3 JSON
 *   fetching with zero-leak lazy token injection and latency telemetry.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (CONFIG, getUpstoxToken, hasUpstoxToken)
 *   - Exports: HttpClientError, parseRetryAfterMs, computeBackoffDelayMs,
 *              createTokenBucketLimiter, upstoxThrottle, createCircuitBreaker,
 *              runBoundedPool, readBoundedBuffer, fetchBoundedBuffer,
 *              fetchBoundedText, createUpstoxHttpClient, upstoxHttpClient
 *   - State:   Shared Upstox sliding-window throttle queue, per-client circuit
 *              breaker state machine, and EMA latency / error diagnostics.
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs
 *   - Used by: server/PROVIDERS/UPSTOX.mjs, server/PROVIDERS/INDEX.mjs,
 *              server/ENGINE/FLOW_ENGINE.mjs, server/ENGINE/NEWS_FEED.mjs,
 *              server/ROUTES/STATUS.mjs, server/INDEX.mjs
 * ============================================================================
 */

import { CONFIG, getUpstoxToken, hasUpstoxToken } from '../CONFIG.mjs';

const DEFAULT_MAX_BUFFER_BYTES = 16 * 1024 * 1024; // 16 MB cap for gzip archives
const DEFAULT_MAX_TEXT_BYTES = 2 * 1024 * 1024;    // 2 MB cap for RSS/JSON text
const DEFAULT_HALF_OPEN_PROBES = 2;
const LATENCY_EMA_ALPHA = 0.2;

/** @type {ReadonlySet<number>} */
const DEFAULT_RETRYABLE_STATUSES = new Set(CONFIG.UPSTOX.RETRY.RETRYABLE_STATUSES);

/**
 * Runtime guard for non-null plain object records.
 *
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Typed upstream HTTP/network error that never embeds secrets or auth headers.
 */
export class HttpClientError extends Error {
  /**
   * @param {string} message
   * @param {{
   *   status?: number | null,
   *   code?: string,
   *   isAuthError?: boolean,
   *   isRetryable?: boolean,
   *   retryAfterMs?: number | null,
   *   cause?: unknown
   * }} [details]
   */
  constructor(message, details = {}) {
    super(message);
    this.name = 'HttpClientError';
    /** @type {number | null} */
    this.status = typeof details.status === 'number' ? details.status : null;
    /** @type {string} */
    this.code = typeof details.code === 'string' ? details.code : 'HTTP_ERROR';
    /** @type {boolean} */
    this.isAuthError =
      details.isAuthError === true || this.status === 401 || this.status === 403;
    /** @type {boolean} */
    this.isRetryable = Boolean(details.isRetryable) && !this.isAuthError;
    /** @type {number | null} */
    this.retryAfterMs =
      typeof details.retryAfterMs === 'number' &&
      Number.isFinite(details.retryAfterMs) &&
      details.retryAfterMs >= 0
        ? Math.round(details.retryAfterMs)
        : null;
    if (details.cause !== undefined) {
      this.cause = details.cause;
    }
  }
}

/**
 * Checks whether an unknown error indicates a caller-initiated abort.
 *
 * @param {unknown} err
 * @returns {boolean}
 */
function isAbortError(err) {
  if (!err || typeof err !== 'object') {
    return false;
  }
  /** @type {{ name?: unknown, code?: unknown }} */
  const meta = err;
  return (
    meta.name === 'AbortError' ||
    meta.name === 'TimeoutError' ||
    meta.code === 'ABORT_ERR'
  );
}

/**
 * Checks whether an unknown error represents a 401/403 authentication failure.
 *
 * @param {unknown} err
 * @returns {boolean}
 */
function isAuthFailure(err) {
  if (err instanceof HttpClientError) {
    return err.isAuthError;
  }
  if (!err || typeof err !== 'object') {
    return false;
  }
  /** @type {{ isAuthError?: unknown, status?: unknown }} */
  const meta = err;
  return meta.isAuthError === true || meta.status === 401 || meta.status === 403;
}

/**
 * Builds an abortable delay promise that deterministically cleans up timers
 * and event listeners on settlement.
 *
 * @param {number} delayMs
 * @param {AbortSignal} [signal]
 * @returns {Promise<void>}
 */
function sleepAbortable(delayMs, signal) {
  const wait = Math.max(0, Math.round(delayMs));
  if (signal?.aborted) {
    return Promise.reject(
      new HttpClientError('Request aborted.', { code: 'ABORTED', isRetryable: false })
    );
  }
  if (wait === 0) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        new HttpClientError('Request aborted.', { code: 'ABORTED', isRetryable: false })
      );
    };

    const timer = setTimeout(() => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      resolve();
    }, wait);

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

/**
 * Composes a request timeout signal with an optional external caller AbortSignal.
 *
 * @param {number} timeoutMs
 * @param {AbortSignal} [externalSignal]
 * @returns {AbortSignal}
 */
function buildRequestSignal(timeoutMs, externalSignal) {
  const safeTimeout =
    Number.isFinite(timeoutMs) && timeoutMs > 0
      ? Math.round(timeoutMs)
      : CONFIG.UPSTOX.REQUEST_TIMEOUT_MS;
  const timeoutSignal = AbortSignal.timeout(safeTimeout);

  if (!externalSignal) {
    return timeoutSignal;
  }

  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([externalSignal, timeoutSignal]);
  }

  const controller = new AbortController();
  const forward = (/** @type {AbortSignal} */ src) => {
    if (!controller.signal.aborted) {
      controller.abort(src.reason);
    }
  };

  if (externalSignal.aborted) {
    forward(externalSignal);
  } else {
    externalSignal.addEventListener('abort', () => forward(externalSignal), { once: true });
    timeoutSignal.addEventListener('abort', () => forward(timeoutSignal), { once: true });
  }

  return controller.signal;
}

/**
 * Parses an HTTP Retry-After header (delta-seconds or HTTP-date) into ms.
 *
 * @param {string | null | undefined} headerValue
 * @param {number} [maxCapMs]
 * @returns {number | null}
 */
export function parseRetryAfterMs(headerValue, maxCapMs = 60_000) {
  if (typeof headerValue !== 'string' || !headerValue.trim()) {
    return null;
  }

  const trimmed = headerValue.trim();
  const cap = Number.isFinite(maxCapMs) && maxCapMs > 0 ? maxCapMs : 60_000;

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) && seconds >= 0
      ? Math.min(cap, Math.round(seconds * 1000))
      : null;
  }

  const targetMs = Date.parse(trimmed);
  if (!Number.isFinite(targetMs)) {
    return null;
  }

  return Math.min(cap, Math.max(0, targetMs - Date.now()));
}

/**
 * Computes exponential backoff with full jitter, honoring Retry-After when supplied.
 *
 * @param {number} attempt
 * @param {number} [baseDelayMs]
 * @param {number} [maxDelayMs]
 * @param {number | null} [retryAfterMs]
 * @returns {number}
 */
export function computeBackoffDelayMs(
  attempt,
  baseDelayMs = CONFIG.UPSTOX.RETRY.BASE_DELAY_MS,
  maxDelayMs = CONFIG.UPSTOX.RETRY.MAX_DELAY_MS,
  retryAfterMs = null
) {
  const safeBase = Number.isFinite(baseDelayMs) && baseDelayMs > 0 ? baseDelayMs : 350;
  const safeCap = Number.isFinite(maxDelayMs) && maxDelayMs >= safeBase ? maxDelayMs : 4_000;

  if (typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    return Math.min(safeCap, Math.max(50, Math.round(retryAfterMs)));
  }

  const exp = Math.min(safeCap, safeBase * 2 ** Math.max(0, attempt));
  return Math.max(50, Math.floor(Math.random() * exp));
}

/**
 * Creates a serialized sliding-window token-bucket rate limiter that guarantees
 * concurrent callers never exceed maxPerSecond requests per 1000ms window.
 *
 * @param {{ maxPerSecond?: number, windowMs?: number }} [options]
 */
export function createTokenBucketLimiter({
  maxPerSecond = CONFIG.UPSTOX.MAX_REQUESTS_PER_SECOND,
  windowMs = 1_000,
} = {}) {
  const limit = Math.max(1, Math.floor(Number.isFinite(maxPerSecond) ? maxPerSecond : 10));
  const window = Math.max(100, Math.floor(Number.isFinite(windowMs) ? windowMs : 1_000));

  /** @type {number[]} */
  const timestamps = [];
  /** @type {Promise<void>} */
  let tail = Promise.resolve();

  /**
   * Acquires one rate-limit slot, respecting optional AbortSignal cancellation.
   *
   * @param {AbortSignal} [signal]
   * @returns {Promise<void>}
   */
  function acquire(signal) {
    if (signal?.aborted) {
      return Promise.reject(
        new HttpClientError('Rate-limit wait aborted.', { code: 'ABORTED', isRetryable: false })
      );
    }

    const next = tail.then(async () => {
      for (;;) {
        if (signal?.aborted) {
          throw new HttpClientError('Rate-limit wait aborted.', {
            code: 'ABORTED',
            isRetryable: false,
          });
        }

        const now = Date.now();
        while (timestamps.length > 0 && now - timestamps[0] >= window) {
          timestamps.shift();
        }

        if (timestamps.length < limit) {
          timestamps.push(now);
          return;
        }

        const waitMs = Math.max(5, window - (now - timestamps[0]) + 5);
        await sleepAbortable(waitMs, signal);
      }
    });

    tail = next.catch(() => {
      // Keep queue alive even when an individual caller aborts.
    });

    return next;
  }

  /**
   * Returns current rate-limiter window telemetry.
   */
  function getStats() {
    const now = Date.now();
    while (timestamps.length > 0 && now - timestamps[0] >= window) {
      timestamps.shift();
    }
    return {
      maxPerSecond: limit,
      activeInWindow: timestamps.length,
      windowMs: window,
    };
  }

  return { acquire, getStats };
}

const sharedUpstoxLimiter = createTokenBucketLimiter({
  maxPerSecond: CONFIG.UPSTOX.MAX_REQUESTS_PER_SECOND,
});

/**
 * Creates a 3-state circuit breaker (CLOSED -> OPEN -> HALF_OPEN) to prevent
 * cascading upstream storms during Upstox outages or rate-limit waves.
 *
 * @param {{
 *   failureThreshold?: number,
 *   cooldownMs?: number,
 *   halfOpenMaxProbes?: number
 * }} [options]
 */
export function createCircuitBreaker({
  failureThreshold = CONFIG.UPSTOX.RETRY.CIRCUIT_FAILURE_THRESHOLD,
  cooldownMs = CONFIG.UPSTOX.RETRY.CIRCUIT_COOLDOWN_MS,
  halfOpenMaxProbes = DEFAULT_HALF_OPEN_PROBES,
} = {}) {
  const threshold = Math.max(1, Math.floor(failureThreshold));
  const cooldown = Math.max(1_000, Math.floor(cooldownMs));
  const maxProbes = Math.max(1, Math.floor(halfOpenMaxProbes));

  /** @type {'CLOSED' | 'OPEN' | 'HALF_OPEN'} */
  let state = 'CLOSED';
  let consecutiveFailures = 0;
  let openUntil = 0;
  let halfOpenProbesInFlight = 0;
  let halfOpenSuccesses = 0;
  let tripsTotal = 0;

  /**
   * Checks whether a new upstream request may proceed right now.
   *
   * @returns {boolean}
   */
  function canRequest() {
    if (state === 'CLOSED') {
      return true;
    }

    const now = Date.now();
    if (state === 'OPEN') {
      if (now < openUntil) {
        return false;
      }
      state = 'HALF_OPEN';
      halfOpenProbesInFlight = 0;
      halfOpenSuccesses = 0;
    }

    if (halfOpenProbesInFlight >= maxProbes) {
      return false;
    }

    halfOpenProbesInFlight += 1;
    return true;
  }

  /**
   * Records a successful upstream call and closes the circuit once probes succeed.
   */
  function recordSuccess() {
    consecutiveFailures = 0;
    if (state === 'HALF_OPEN') {
      halfOpenProbesInFlight = Math.max(0, halfOpenProbesInFlight - 1);
      halfOpenSuccesses += 1;
      if (halfOpenSuccesses >= maxProbes) {
        state = 'CLOSED';
        openUntil = 0;
        halfOpenProbesInFlight = 0;
        halfOpenSuccesses = 0;
      }
      return;
    }

    if (state === 'OPEN') {
      return;
    }

    state = 'CLOSED';
    openUntil = 0;
  }

  /**
   * Records an upstream transient failure; opens circuit once threshold breaches.
   */
  function recordFailure() {
    if (state === 'HALF_OPEN') {
      halfOpenProbesInFlight = Math.max(0, halfOpenProbesInFlight - 1);
      state = 'OPEN';
      openUntil = Date.now() + cooldown;
      tripsTotal += 1;
      consecutiveFailures = 0;
      return;
    }

    if (state === 'OPEN') {
      return;
    }

    consecutiveFailures += 1;
    if (consecutiveFailures >= threshold) {
      state = 'OPEN';
      openUntil = Date.now() + cooldown;
      tripsTotal += 1;
      consecutiveFailures = 0;
    }
  }

  /**
   * Releases an acquired HALF_OPEN probe slot when a call aborts or fails with
   * a non-circuit error (e.g. 401/403, 4xx, caller abort) before settlement.
   */
  function releaseHalfOpenProbe() {
    if (state === 'HALF_OPEN') {
      halfOpenProbesInFlight = Math.max(0, halfOpenProbesInFlight - 1);
    }
  }

  /**
   * Manually resets the circuit breaker back to CLOSED.
   */
  function reset() {
    state = 'CLOSED';
    consecutiveFailures = 0;
    openUntil = 0;
    halfOpenProbesInFlight = 0;
    halfOpenSuccesses = 0;
  }

  /**
   * Returns a factual snapshot of the circuit breaker state.
   */
  function getState() {
    const now = Date.now();
    const effectiveState = state === 'OPEN' && now >= openUntil ? 'HALF_OPEN' : state;
    return {
      state: effectiveState,
      consecutiveFailures,
      openUntil: effectiveState === 'OPEN' ? openUntil : null,
      remainingCooldownMs: effectiveState === 'OPEN' ? Math.max(0, openUntil - now) : 0,
      tripsTotal,
    };
  }

  return {
    canRequest,
    recordSuccess,
    recordFailure,
    releaseHalfOpenProbe,
    reset,
    getState,
  };
}

/**
 * Executes an async worker across an array with strict bounded concurrency
 * (never exceeding CONFIG.UPSTOX.MAX_WORKERS <= 4). Captures per-item errors
 * cleanly while halting immediately on AbortSignal or 401/403 auth failures.
 *
 * @template T, R
 * @param {readonly T[]} items
 * @param {(item: T, index: number) => Promise<R>} workerFn
 * @param {{
 *   concurrency?: number,
 *   signal?: AbortSignal,
 *   stopOnAuthError?: boolean
 * }} [options]
 * @returns {Promise<Array<
 *   | { ok: true, index: number, value: R }
 *   | { ok: false, index: number, error: Error }
 * >>}
 */
export async function runBoundedPool(
  items,
  workerFn,
  {
    concurrency = CONFIG.UPSTOX.MAX_WORKERS,
    signal,
    stopOnAuthError = true,
  } = {}
) {
  if (!Array.isArray(items) || items.length === 0) {
    return [];
  }

  const maxAllowed = Math.min(4, Math.max(1, CONFIG.UPSTOX.MAX_WORKERS || 4));
  const requested = Number.isFinite(concurrency) ? Math.floor(concurrency) : maxAllowed;
  const workerCount = Math.min(items.length, Math.min(maxAllowed, Math.max(1, requested)));

  /** @type {Array<{ ok: true, index: number, value: R } | { ok: false, index: number, error: Error }>} */
  const results = new Array(items.length);

  let cursor = 0;
  let halted = false;
  /** @type {Error | null} */
  let fatalError = null;

  async function runWorker() {
    while (!halted) {
      if (signal?.aborted) {
        halted = true;
        fatalError =
          fatalError ||
          new HttpClientError('Bounded pool aborted.', { code: 'ABORTED', isRetryable: false });
        return;
      }

      const index = cursor;
      if (index >= items.length) {
        return;
      }
      cursor += 1;

      try {
        const value = await workerFn(items[index], index);
        results[index] = { ok: true, index, value };
      } catch (err) {
        const normalized = err instanceof Error ? err : new Error(String(err));
        if (stopOnAuthError && isAuthFailure(err)) {
          halted = true;
          fatalError = normalized;
          return;
        }
        if (isAbortError(err) || signal?.aborted) {
          halted = true;
          fatalError = fatalError || normalized;
          return;
        }
        results[index] = { ok: false, index, error: normalized };
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  if (fatalError) {
    throw fatalError;
  }

  return results;
}

/**
 * Streams a Fetch Response body into a Buffer while strictly enforcing a
 * maximum byte ceiling so oversized upstream pages never spike Render RAM.
 *
 * @param {Response} response
 * @param {number} [maxBytes]
 * @param {AbortSignal} [signal]
 * @returns {Promise<Buffer>}
 */
export async function readBoundedBuffer(
  response,
  maxBytes = DEFAULT_MAX_BUFFER_BYTES,
  signal
) {
  const cap = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : DEFAULT_MAX_BUFFER_BYTES;

  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > cap) {
    try {
      await response.body?.cancel();
    } catch {
      // Ignore stream cancel error.
    }
    throw new HttpClientError(`Response exceeded max size (${cap} bytes).`, {
      status: 502,
      code: 'PAYLOAD_TOO_LARGE',
      isRetryable: false,
    });
  }

  if (!response.body) {
    const fallback = Buffer.from(await response.arrayBuffer());
    if (fallback.byteLength > cap) {
      throw new HttpClientError(`Response exceeded max size (${cap} bytes).`, {
        status: 502,
        code: 'PAYLOAD_TOO_LARGE',
        isRetryable: false,
      });
    }
    return fallback;
  }

  const reader = response.body.getReader();
  /** @type {Uint8Array[]} */
  const chunks = [];
  let totalBytes = 0;

  try {
    for (;;) {
      if (signal?.aborted) {
        await reader.cancel().catch(() => {});
        const reason = /** @type {{ name?: unknown } | undefined} */ (signal.reason);
        const isTimeout = reason?.name === 'TimeoutError';
        throw new HttpClientError(
          isTimeout ? 'Upstream response timed out.' : 'Response read aborted.',
          {
            status: isTimeout ? 504 : undefined,
            code: isTimeout ? 'TIMEOUT' : 'ABORTED',
            isRetryable: isTimeout,
            cause: signal.reason,
          }
        );
      }

      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      if (value && value.byteLength > 0) {
        totalBytes += value.byteLength;
        if (totalBytes > cap) {
          await reader.cancel().catch(() => {});
          throw new HttpClientError(`Response exceeded max size (${cap} bytes).`, {
            status: 502,
            code: 'PAYLOAD_TOO_LARGE',
            isRetryable: false,
          });
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, totalBytes);
}

/**
 * Fetches a public/upstream binary resource (e.g. NSE.json.gz / BSE.json.gz)
 * with timeout, abort composition, and streaming byte-cap protection.
 *
 * @param {string} url
 * @param {{
 *   headers?: Record<string, string>,
 *   timeoutMs?: number,
 *   maxBytes?: number,
 *   signal?: AbortSignal
 * }} [options]
 * @returns {Promise<{ status: number, headers: Headers, buffer: Buffer }>}
 */
export async function fetchBoundedBuffer(
  url,
  {
    headers = {},
    timeoutMs = CONFIG.UPSTOX.INSTRUMENTS_DOWNLOAD_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_BUFFER_BYTES,
    signal,
  } = {}
) {
  const combinedSignal = buildRequestSignal(timeoutMs, signal);

  let response;
  try {
    response = await fetch(url, { headers, signal: combinedSignal });
  } catch (err) {
    throw new HttpClientError(
      isAbortError(err) ? 'Upstream request timed out or aborted.' : 'Upstream network request failed.',
      {
        code: isAbortError(err) ? 'TIMEOUT_OR_ABORT' : 'NETWORK_ERROR',
        isRetryable: !signal?.aborted,
        cause: err,
      }
    );
  }

  if (!response.ok) {
    const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
    try {
      await response.body?.cancel();
    } catch {
      // Ignore body cancel failure.
    }
    throw new HttpClientError(`Upstream HTTP ${response.status}`, {
      status: response.status,
      code: `HTTP_${response.status}`,
      isRetryable: DEFAULT_RETRYABLE_STATUSES.has(response.status),
      retryAfterMs,
    });
  }

  const buffer = await readBoundedBuffer(response, maxBytes, combinedSignal);
  return {
    status: response.status,
    headers: response.headers,
    buffer,
  };
}

/**
 * Fetches a UTF-8 text resource (e.g. RSS/Atom XML feeds) with streaming byte cap.
 *
 * @param {string} url
 * @param {{
 *   headers?: Record<string, string>,
 *   timeoutMs?: number,
 *   maxBytes?: number,
 *   signal?: AbortSignal
 * }} [options]
 * @returns {Promise<{ status: number, headers: Headers, text: string }>}
 */
export async function fetchBoundedText(
  url,
  {
    headers = {},
    timeoutMs = 6_000,
    maxBytes = DEFAULT_MAX_TEXT_BYTES,
    signal,
  } = {}
) {
  const result = await fetchBoundedBuffer(url, {
    headers,
    timeoutMs,
    maxBytes,
    signal,
  });
  return {
    status: result.status,
    headers: result.headers,
    text: result.buffer.toString('utf8'),
  };
}

/**
 * Shared process-wide Upstox per-second throttle used by UPSTOX.mjs & FLOW_ENGINE.mjs.
 *
 * @param {AbortSignal} [signal]
 * @returns {Promise<void>}
 */
export function upstoxThrottle(signal) {
  return sharedUpstoxLimiter.acquire(signal);
}
/**
 * Creates a resilient Upstox v2/v3 REST client combining lazy token injection,
 * shared per-second rate limiting, exponential backoff + full jitter,
 * Retry-After handling, 3-state circuit breaker, and latency diagnostics.
 *
 * @param {{
 *   baseUrl?: string,
 *   throttleFn?: (signal?: AbortSignal) => Promise<void>,
 *   maxAttempts?: number,
 *   defaultTimeoutMs?: number,
 *   failureThreshold?: number,
 *   cooldownMs?: number
 * }} [options]
 */
export function createUpstoxHttpClient({
  baseUrl = CONFIG.UPSTOX.API_BASE,
  throttleFn = upstoxThrottle,
  maxAttempts = CONFIG.UPSTOX.RETRY.MAX_ATTEMPTS,
  defaultTimeoutMs = CONFIG.UPSTOX.REQUEST_TIMEOUT_MS,
  failureThreshold = CONFIG.UPSTOX.RETRY.CIRCUIT_FAILURE_THRESHOLD,
  cooldownMs = CONFIG.UPSTOX.RETRY.CIRCUIT_COOLDOWN_MS,
} = {}) {
  const breaker = createCircuitBreaker({ failureThreshold, cooldownMs });
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const defaultMaxAttempts = Math.max(1, Math.floor(maxAttempts));

  let totalRequests = 0;
  let successCount = 0;
  let errorCount = 0;
  let retryCount = 0;
  let rateLimitedCount = 0;
  let authErrorCount = 0;
  let avgLatencyMs = /** @type {number | null} */ (null);
  let lastLatencyMs = /** @type {number | null} */ (null);
  let lastSuccessAt = /** @type {number | null} */ (null);
  let lastErrorAt = /** @type {number | null} */ (null);
  let lastErrorCode = /** @type {string | null} */ (null);

  /**
   * Updates exponential moving average of successful Upstox REST latency.
   *
   * @param {number} elapsedMs
   */
  function recordLatency(elapsedMs) {
    const clamped = Math.max(0, Math.round(elapsedMs));
    lastLatencyMs = clamped;
    avgLatencyMs =
      avgLatencyMs === null
        ? clamped
        : Math.round(avgLatencyMs * (1 - LATENCY_EMA_ALPHA) + clamped * LATENCY_EMA_ALPHA);
  }

  /**
   * Executes one authenticated Upstox GET request and returns the parsed JSON body.
   * Never leaks UPSTOX_ACCESS_TOKEN in error messages or diagnostics.
   *
   * @param {string} reqPath
   * @param {{
   *   apiVersion?: '2.0' | '3.0',
   *   timeoutMs?: number,
   *   signal?: AbortSignal,
   *   headers?: Record<string, string>,
   *   maxAttempts?: number,
   *   maxBytes?: number
   * }} [options]
   * @returns {Promise<Record<string, unknown>>}
   */
  async function getRaw(
    reqPath,
    {
      apiVersion = '2.0',
      timeoutMs = defaultTimeoutMs,
      signal,
      headers = {},
      maxAttempts: overrideAttempts,
      maxBytes = DEFAULT_MAX_BUFFER_BYTES,
    } = {}
  ) {
    if (!hasUpstoxToken()) {
      authErrorCount += 1;
      lastErrorAt = Date.now();
      lastErrorCode = 'NO_TOKEN';
      throw new HttpClientError('UPSTOX_ACCESS_TOKEN is not configured.', {
        status: 401,
        code: 'NO_TOKEN',
        isAuthError: true,
        isRetryable: false,
      });
    }

    const isHalfOpenProbe = breaker.getState().state === 'HALF_OPEN';
    if (!breaker.canRequest()) {
      errorCount += 1;
      lastErrorAt = Date.now();
      lastErrorCode = 'CIRCUIT_OPEN';
      throw new HttpClientError('Upstox upstream circuit breaker is cooling down.', {
        status: 503,
        code: 'CIRCUIT_OPEN',
        isRetryable: false,
      });
    }

    const attempts =
      typeof overrideAttempts === 'number' && overrideAttempts >= 1
        ? Math.floor(overrideAttempts)
        : defaultMaxAttempts;

    const cleanPath = reqPath.startsWith('/') ? reqPath : `/${reqPath}`;
    const url = `${normalizedBase}${cleanPath}`;

    let breakerSettled = false;
    try {
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        if (signal?.aborted) {
          throw new HttpClientError('Upstox request aborted.', {
            code: 'ABORTED',
            isRetryable: false,
          });
        }

        const token = getUpstoxToken();
        if (!token) {
          authErrorCount += 1;
          lastErrorAt = Date.now();
          lastErrorCode = 'NO_TOKEN';
          throw new HttpClientError('UPSTOX_ACCESS_TOKEN is not configured.', {
            status: 401,
            code: 'NO_TOKEN',
            isAuthError: true,
            isRetryable: false,
          });
        }

        await throttleFn(signal);

        const startedAt = Date.now();
        totalRequests += 1;

        try {
          const reqSignal = buildRequestSignal(timeoutMs, signal);
          const response = await fetch(url, {
            headers: {
              Accept: 'application/json',
              'Api-Version': apiVersion,
              Authorization: `Bearer ${token}`,
              ...headers,
            },
            signal: reqSignal,
          });

          if (response.status === 401 || response.status === 403) {
            try {
              await response.body?.cancel();
            } catch {
              // Ignore cancel failure.
            }
            authErrorCount += 1;
            errorCount += 1;
            lastErrorAt = Date.now();
            lastErrorCode = `HTTP_${response.status}`;
            throw new HttpClientError(
              `Upstox authentication failed (HTTP ${response.status}).`,
              {
                status: response.status,
                code: `HTTP_${response.status}`,
                isAuthError: true,
                isRetryable: false,
              }
            );
          }

          if (!response.ok) {
            const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
            try {
              await response.body?.cancel();
            } catch {
              // Ignore cancel failure.
            }

            if (response.status === 429) {
              rateLimitedCount += 1;
            }

            const retryable = DEFAULT_RETRYABLE_STATUSES.has(response.status);
            if (retryable && attempt + 1 < attempts) {
              retryCount += 1;
              const waitMs = computeBackoffDelayMs(
                attempt,
                CONFIG.UPSTOX.RETRY.BASE_DELAY_MS,
                CONFIG.UPSTOX.RETRY.MAX_DELAY_MS,
                retryAfterMs
              );
              await sleepAbortable(waitMs, signal);
              continue;
            }

            if (retryable) {
              breaker.recordFailure();
              breakerSettled = true;
            }
            errorCount += 1;
            lastErrorAt = Date.now();
            lastErrorCode = `HTTP_${response.status}`;

            throw new HttpClientError(`Upstox upstream HTTP ${response.status}.`, {
              status: response.status,
              code: `HTTP_${response.status}`,
              isRetryable: retryable,
              retryAfterMs,
            });
          }

          const buffer = await readBoundedBuffer(response, maxBytes, reqSignal);
          let parsed;
          try {
            parsed = JSON.parse(buffer.toString('utf8'));
          } catch (parseErr) {
            errorCount += 1;
            lastErrorAt = Date.now();
            lastErrorCode = 'INVALID_JSON';
            throw new HttpClientError('Upstox returned malformed JSON payload.', {
              status: 502,
              code: 'INVALID_JSON',
              isRetryable: false,
              cause: parseErr,
            });
          }

          if (!isPlainObject(parsed)) {
            errorCount += 1;
            lastErrorAt = Date.now();
            lastErrorCode = 'INVALID_ENVELOPE';
            throw new HttpClientError('Upstox returned unexpected response envelope.', {
              status: 502,
              code: 'INVALID_ENVELOPE',
              isRetryable: false,
            });
          }

          if (parsed.status && parsed.status !== 'success') {
            errorCount += 1;
            lastErrorAt = Date.now();
            lastErrorCode = 'UPSTOX_API_ERROR';
            throw new HttpClientError('Upstox API reported an unsuccessful status.', {
              status: 502,
              code: 'UPSTOX_API_ERROR',
              isRetryable: false,
            });
          }

          breaker.recordSuccess();
          breakerSettled = true;
          successCount += 1;
          lastSuccessAt = Date.now();
          recordLatency(lastSuccessAt - startedAt);
          return parsed;
        } catch (err) {
          if (err instanceof HttpClientError) {
            if (err.code === 'TIMEOUT' && !signal?.aborted) {
              if (attempt + 1 < attempts) {
                retryCount += 1;
                const waitMs = computeBackoffDelayMs(attempt);
                await sleepAbortable(waitMs, signal);
                continue;
              }
              breaker.recordFailure();
              breakerSettled = true;
              errorCount += 1;
              lastErrorAt = Date.now();
              lastErrorCode = 'TIMEOUT';
            }
            throw err;
          }

          if (signal?.aborted) {
            throw new HttpClientError('Upstox request aborted by caller.', {
              code: 'ABORTED',
              isRetryable: false,
              cause: err,
            });
          }

          const isTimeout = isAbortError(err);
          if (attempt + 1 < attempts) {
            retryCount += 1;
            const waitMs = computeBackoffDelayMs(attempt);
            await sleepAbortable(waitMs, signal);
            continue;
          }

          breaker.recordFailure();
          breakerSettled = true;
          errorCount += 1;
          lastErrorAt = Date.now();
          lastErrorCode = isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR';

          throw new HttpClientError(
            isTimeout ? 'Upstox request timed out.' : 'Upstox network request failed.',
            {
              status: 502,
              code: lastErrorCode,
              isRetryable: true,
              cause: err,
            }
          );
        }
      }

      breaker.recordFailure();
      breakerSettled = true;
      errorCount += 1;
      lastErrorAt = Date.now();
      lastErrorCode = 'RETRIES_EXHAUSTED';
      throw new HttpClientError('Upstox request exhausted all retry attempts.', {
        status: 503,
        code: 'RETRIES_EXHAUSTED',
        isRetryable: false,
      });
    } finally {
      if (isHalfOpenProbe && !breakerSettled) {
        breaker.releaseHalfOpenProbe();
      }
    }
  }

  /**
   * Executes one authenticated Upstox GET call and returns the unwrapped `data` field.
   *
   * @param {string} reqPath
   * @param {{
   *   apiVersion?: '2.0' | '3.0',
   *   timeoutMs?: number,
   *   signal?: AbortSignal,
   *   headers?: Record<string, string>,
   *   maxAttempts?: number,
   *   maxBytes?: number
   * }} [options]
   * @returns {Promise<unknown>}
   */
  async function get(reqPath, options) {
    const body = await getRaw(reqPath, options);
    return body.data;
  }

  /**
   * Returns factual upstream HTTP latency, rate-limit, and circuit diagnostics
   * for /api/status without exposing secrets or URLs.
   */
  function getDiagnostics() {
    return {
      totalRequests,
      successCount,
      errorCount,
      retryCount,
      rateLimitedCount,
      authErrorCount,
      avgLatencyMs,
      lastLatencyMs,
      lastSuccessAt,
      lastErrorAt,
      lastErrorCode,
      rateLimiter: sharedUpstoxLimiter.getStats(),
      circuit: breaker.getState(),
    };
  }

  return {
    get,
    getRaw,
    getDiagnostics,
    resetCircuit: breaker.reset,
  };
}

/**
 * Process-wide Upstox HTTP client instance sharing one rate limiter,
 * circuit breaker, and telemetry stream across all providers & engines.
 */
export const upstoxHttpClient = createUpstoxHttpClient();
