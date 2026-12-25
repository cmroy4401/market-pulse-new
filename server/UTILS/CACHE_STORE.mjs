// server/UTILS/CACHE_STORE.mjs
/**
 * ============================================================================
 * FILE: server/UTILS/CACHE_STORE.mjs — STEP 00 (FILE 04/18)
 * BOUNDED O(1) LRU + SWR CACHE, SINGLEFLIGHT DEDUP & REF-COUNTED ABORT STORE
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the shared memory-bounded caching primitive for all backend
 *   engines and routes: O(1) LRU eviction by entry count and estimated byte
 *   budget (Render 512MB RAM safe), session-aware open/closed TTLs with
 *   anti-stampede jitter, Stale-While-Revalidate (SWR) background refresh,
 *   singleflight in-flight deduplication with ref-counted AbortSignal sharing,
 *   and O(1) tag/prefix invalidation.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (CONFIG, isIstMarketSession)
 *   - Exports: CacheCapacityError, resolveSessionTtlMs, applyTtlJitter,
 *              estimateValueBytes, createCacheStore, createScopedCacheRegistry,
 *              serverCacheRegistry
 *   - State:   Per-store LRU Map (entries), secondary tag index Map, active
 *              singleflight Map (inflight), byte-budget tracker, and hit/miss
 *              diagnostics counters; shared process-wide cache registry.
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs
 *   - Used by: server/PROVIDERS/UPSTOX.mjs, server/ENGINE/FLOW_ENGINE.mjs,
 *              server/ENGINE/NEWS_FEED.mjs, server/ROUTES/CANDLES.mjs,
 *              server/ROUTES/OPTIONS_ATM.mjs, server/ROUTES/STATUS.mjs,
 *              server/INDEX.mjs
 * ============================================================================
 */

import { CONFIG, isIstMarketSession } from '../CONFIG.mjs';

const DEFAULT_MAX_ENTRIES = 400;
const DEFAULT_MAX_INFLIGHT = 200;
const DEFAULT_MAX_BYTES = 24 * 1024 * 1024; // 24 MB default cap per cache store
const DEFAULT_TTL_MS = 60_000;
const DEFAULT_SWR_MS = 0;
const DEFAULT_JITTER_RATIO = 0.08;
const MAX_ESTIMATE_DEPTH = 4;
const MAX_ESTIMATE_KEYS = 64;

/**
 * @typedef {Object} CacheEntry
 * @property {unknown} value
 * @property {number} createdAt
 * @property {number} expiresAt
 * @property {number} staleUntil
 * @property {number} sizeBytes
 * @property {readonly string[]} tags
 */

/**
 * @typedef {Object} InflightRecord
 * @property {AbortController} controller
 * @property {number} waiters
 * @property {boolean} isBackground
 * @property {Promise<unknown>} promise
 */

/**
 * Typed error raised when a cache store hits its concurrent in-flight limit
 * or when a waiting caller aborts via AbortSignal.
 */
export class CacheCapacityError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, code?: string }} [details]
   */
  constructor(message, details = {}) {
    super(message);
    this.name = 'CacheCapacityError';
    /** @type {number} */
    this.status = typeof details.status === 'number' ? details.status : 503;
    /** @type {string} */
    this.code = typeof details.code === 'string' ? details.code : 'CACHE_CAPACITY';
  }
}

/**
 * Creates a standardized abort error for cancelled cache waiters.
 *
 * @param {string} [message]
 * @returns {Error & { code: string, status: number }}
 */
function createAbortError(message = 'Cache request aborted.') {
  /** @type {Error & { code: string, status: number }} */
  const err = Object.assign(new Error(message), {
    name: 'AbortError',
    code: 'ABORTED',
    status: 499,
  });
  return err;
}

/**
 * Selects an adaptive cache TTL based on whether Indian domestic markets
 * are currently in session (09:15–15:30 IST, honoring holidays & special dates).
 *
 * @param {{
 *   openTtlMs: number,
 *   closedTtlMs?: number,
 *   now?: number
 * }} options
 * @returns {number}
 */
export function resolveSessionTtlMs({
  openTtlMs,
  closedTtlMs,
  now = Date.now(),
}) {
  const safeOpen =
    Number.isFinite(openTtlMs) && openTtlMs > 0
      ? Math.round(openTtlMs)
      : DEFAULT_TTL_MS;
  const safeClosed =
    typeof closedTtlMs === 'number' && Number.isFinite(closedTtlMs) && closedTtlMs > 0
      ? Math.round(closedTtlMs)
      : safeOpen * 5;

  return isIstMarketSession(now) ? safeOpen : safeClosed;
}

/**
 * Applies symmetric random TTL jitter (±jitterRatio) to prevent synchronized
 * cache expirations (thundering-herd bursts) against Upstox rate limits.
 *
 * @param {number} ttlMs
 * @param {number} [jitterRatio]
 * @returns {number}
 */
export function applyTtlJitter(ttlMs, jitterRatio = DEFAULT_JITTER_RATIO) {
  const base = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : DEFAULT_TTL_MS;
  const ratio =
    Number.isFinite(jitterRatio) && jitterRatio > 0
      ? Math.min(0.25, jitterRatio)
      : 0;

  if (ratio === 0 || base < 1_000) {
    return Math.round(base);
  }

  const offset = (Math.random() * 2 - 1) * ratio;
  return Math.max(500, Math.round(base * (1 + offset)));
}

/**
 * Fast, bounded-depth heap byte estimator safe against circular references.
 * Keeps Render memory budgets predictable without expensive full serialization.
 *
 * @param {unknown} value
 * @returns {number}
 */
export function estimateValueBytes(value) {
  /** @type {WeakSet<object>} */
  const seen = new WeakSet();

  /**
   * @param {unknown} current
   * @param {number} depth
   * @returns {number}
   */
  function measure(current, depth) {
    if (current === null || current === undefined) {
      return 8;
    }

    const type = typeof current;
    if (type === 'boolean') {
      return 4;
    }
    if (type === 'number') {
      return 8;
    }
    if (type === 'string') {
      return 32 + /** @type {string} */ (current).length * 2;
    }
    if (type !== 'object') {
      return 16;
    }

    const obj = /** @type {object} */ (current);
    if (seen.has(obj)) {
      return 8;
    }
    seen.add(obj);

    if (Buffer.isBuffer(obj)) {
      return 32 + obj.byteLength;
    }
    if (ArrayBuffer.isView(obj)) {
      return 32 + obj.byteLength;
    }
    if (obj instanceof Date) {
      return 32;
    }

    if (depth >= MAX_ESTIMATE_DEPTH) {
      return 64;
    }

    if (Array.isArray(obj)) {
      const len = obj.length;
      if (len === 0) {
        return 32;
      }
      const sampleCount = Math.min(len, MAX_ESTIMATE_KEYS);
      let sampledBytes = 0;
      for (let i = 0; i < sampleCount; i += 1) {
        sampledBytes += measure(obj[i], depth + 1);
      }
      const scale = len > sampleCount ? len / sampleCount : 1;
      return Math.round(48 + sampledBytes * scale);
    }

    if (obj instanceof Map) {
      const size = obj.size;
      if (size === 0) {
        return 48;
      }
      let sampled = 0;
      let count = 0;
      for (const [k, v] of obj.entries()) {
        if (count >= MAX_ESTIMATE_KEYS) {
          break;
        }
        sampled += measure(k, depth + 1) + measure(v, depth + 1);
        count += 1;
      }
      const scale = size > count ? size / count : 1;
      return Math.round(64 + sampled * scale);
    }

    if (obj instanceof Set) {
      const size = obj.size;
      if (size === 0) {
        return 48;
      }
      let sampled = 0;
      let count = 0;
      for (const v of obj.values()) {
        if (count >= MAX_ESTIMATE_KEYS) {
          break;
        }
        sampled += measure(v, depth + 1);
        count += 1;
      }
      const scale = size > count ? size / count : 1;
      return Math.round(64 + sampled * scale);
    }

    const keys = Object.keys(obj);
    const totalKeys = keys.length;
    if (totalKeys === 0) {
      return 48;
    }

    const sampleCount = Math.min(totalKeys, MAX_ESTIMATE_KEYS);
    let sampled = 0;
    /** @type {Record<string, unknown>} */
    const record = /** @type {Record<string, unknown>} */ (obj);
    for (let i = 0; i < sampleCount; i += 1) {
      const k = keys[i];
      sampled += k.length * 2 + 16 + measure(record[k], depth + 1);
    }
    const scale = totalKeys > sampleCount ? totalKeys / sampleCount : 1;
    return Math.round(64 + sampled * scale);
  }

  return Math.max(16, measure(value, 0));
}

/**
 * Normalizes optional cache invalidation tags into a deduplicated string array.
 *
 * @param {readonly string[] | undefined} tags
 * @returns {readonly string[]}
 */
function normalizeTags(tags) {
  if (!Array.isArray(tags) || tags.length === 0) {
    return Object.freeze([]);
  }

  /** @type {Set<string>} */
  const set = new Set();
  for (const raw of tags) {
    if (typeof raw === 'string') {
      const clean = raw.trim();
      if (clean) {
        set.add(clean);
      }
    }
  }
  return Object.freeze([...set]);
}
/**
 * Creates a bounded O(1) LRU + SWR + Singleflight cache store.
 *
 * @param {{
 *   name?: string,
 *   maxEntries?: number,
 *   maxBytes?: number,
 *   maxInflight?: number,
 *   defaultTtlMs?: number,
 *   defaultSwrMs?: number,
 *   jitterRatio?: number
 * }} [options]
 */
export function createCacheStore({
  name = 'cache',
  maxEntries = DEFAULT_MAX_ENTRIES,
  maxBytes = DEFAULT_MAX_BYTES,
  maxInflight = DEFAULT_MAX_INFLIGHT,
  defaultTtlMs = DEFAULT_TTL_MS,
  defaultSwrMs = DEFAULT_SWR_MS,
  jitterRatio = DEFAULT_JITTER_RATIO,
} = {}) {
  const storeName = typeof name === 'string' && name.trim() ? name.trim() : 'cache';
  const entryLimit = Math.max(1, Math.floor(Number.isFinite(maxEntries) ? maxEntries : DEFAULT_MAX_ENTRIES));
  const byteLimit =
    typeof maxBytes === 'number' && Number.isFinite(maxBytes) && maxBytes > 0
      ? Math.floor(maxBytes)
      : DEFAULT_MAX_BYTES;
  const inflightLimit = Math.max(
    1,
    Math.floor(Number.isFinite(maxInflight) ? maxInflight : DEFAULT_MAX_INFLIGHT)
  );
  const baseDefaultTtlMs =
    Number.isFinite(defaultTtlMs) && defaultTtlMs > 0
      ? Math.round(defaultTtlMs)
      : DEFAULT_TTL_MS;
  const baseDefaultSwrMs =
    Number.isFinite(defaultSwrMs) && defaultSwrMs >= 0
      ? Math.round(defaultSwrMs)
      : DEFAULT_SWR_MS;
  const baseJitter =
    Number.isFinite(jitterRatio) && jitterRatio >= 0
      ? Math.min(0.25, jitterRatio)
      : DEFAULT_JITTER_RATIO;

  /** @type {Map<string, CacheEntry>} */
  const entries = new Map();
  /** @type {Map<string, Set<string>>} */
  const tagIndex = new Map();
  /** @type {Map<string, InflightRecord>} */
  const inflight = new Map();

  let estimatedBytes = 0;
  let hits = 0;
  let misses = 0;
  let swrHits = 0;
  let coalesced = 0;
  let evictions = 0;
  let expirations = 0;
  let backgroundRefreshes = 0;
  let backgroundErrors = 0;

  /**
   * Removes an entry and updates both the byte budget and secondary tag index.
   *
   * @param {string} key
   * @param {boolean} [isEviction]
   * @param {boolean} [isExpiration]
   * @returns {boolean}
   */
  function removeEntry(key, isEviction = false, isExpiration = false) {
    const existing = entries.get(key);
    if (!existing) {
      return false;
    }

    entries.delete(key);
    estimatedBytes = Math.max(0, estimatedBytes - existing.sizeBytes);

    for (const tag of existing.tags) {
      const bucket = tagIndex.get(tag);
      if (bucket) {
        bucket.delete(key);
        if (bucket.size === 0) {
          tagIndex.delete(tag);
        }
      }
    }

    if (isEviction) {
      evictions += 1;
    }
    if (isExpiration) {
      expirations += 1;
    }
    return true;
  }

  /**
   * Promotes an accessed entry to the most-recently-used tail in O(1).
   *
   * @param {string} key
   * @param {CacheEntry} entry
   */
  function touchEntry(key, entry) {
    entries.delete(key);
    entries.set(key, entry);
  }

  /**
   * Evicts least-recently-used entries until both entry count and byte budget fit.
   *
   * @param {number} incomingBytes
   */
  function evictToFit(incomingBytes) {
    while (
      entries.size > 0 &&
      (entries.size >= entryLimit || estimatedBytes + incomingBytes > byteLimit)
    ) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      removeEntry(oldestKey, true, false);
    }
  }

  /**
   * Inserts or updates a cache entry with TTL jitter, SWR grace, and tags.
   * Returns false without modifying existing cache if one item exceeds maxBytes.
   *
   * @param {string} key
   * @param {unknown} value
   * @param {{
   *   ttlMs?: number,
   *   swrMs?: number,
   *   tags?: readonly string[],
   *   sizeBytes?: number,
   *   jitterRatio?: number
   * }} [options]
   * @returns {boolean}
   */
  function set(key, value, options = {}) {
    if (typeof key !== 'string' || !key) {
      return false;
    }

    const rawTtl =
      typeof options.ttlMs === 'number' && Number.isFinite(options.ttlMs) && options.ttlMs > 0
        ? options.ttlMs
        : baseDefaultTtlMs;
    const effectiveTtl = applyTtlJitter(
      rawTtl,
      typeof options.jitterRatio === 'number' ? options.jitterRatio : baseJitter
    );
    const swrMs =
      typeof options.swrMs === 'number' && Number.isFinite(options.swrMs) && options.swrMs >= 0
        ? Math.round(options.swrMs)
        : baseDefaultSwrMs;

    const itemBytes =
      typeof options.sizeBytes === 'number' &&
      Number.isFinite(options.sizeBytes) &&
      options.sizeBytes > 0
        ? Math.round(options.sizeBytes)
        : estimateValueBytes(value) + key.length * 2;

    if (itemBytes > byteLimit) {
      removeEntry(key, false, false);
      return false;
    }

    // Remove previous copy first so replacement does not evict an unrelated key.
    if (entries.has(key)) {
      removeEntry(key, false, false);
    }

    evictToFit(itemBytes);

    const now = Date.now();
    const tags = normalizeTags(options.tags);

    /** @type {CacheEntry} */
    const record = {
      value,
      createdAt: now,
      expiresAt: now + effectiveTtl,
      staleUntil: now + effectiveTtl + swrMs,
      sizeBytes: itemBytes,
      tags,
    };

    entries.set(key, record);
    estimatedBytes += itemBytes;

    for (const tag of tags) {
      let bucket = tagIndex.get(tag);
      if (!bucket) {
        bucket = new Set();
        tagIndex.set(tag, bucket);
      }
      bucket.add(key);
    }

    return true;
  }

  /**
   * Inspects an entry with freshness/SWR metadata without promoting LRU order.
   * Automatically drops entries past their SWR grace deadline.
   *
   * @param {string} key
   * @param {number} [now]
   * @returns {{
   *   hit: boolean,
   *   fresh: boolean,
   *   stale: boolean,
   *   value: unknown,
   *   ageMs: number,
   *   remainingTtlMs: number
   * }}
   */
  function peekWithMeta(key, now = Date.now()) {
    const entry = entries.get(key);
    if (!entry) {
      return {
        hit: false,
        fresh: false,
        stale: false,
        value: undefined,
        ageMs: 0,
        remainingTtlMs: 0,
      };
    }

    if (now >= entry.staleUntil) {
      removeEntry(key, false, true);
      return {
        hit: false,
        fresh: false,
        stale: false,
        value: undefined,
        ageMs: 0,
        remainingTtlMs: 0,
      };
    }

    const fresh = now < entry.expiresAt;
    return {
      hit: true,
      fresh,
      stale: !fresh,
      value: entry.value,
      ageMs: Math.max(0, now - entry.createdAt),
      remainingTtlMs: Math.max(0, entry.expiresAt - now),
    };
  }

  /**
   * Reads a strictly fresh entry and promotes it in LRU order.
   * Entries sitting in their SWR grace window are preserved for getOrLoad()
   * and return undefined here so callers never confuse stale values with fresh.
   *
   * @param {string} key
   * @returns {unknown}
   */
  function get(key) {
    const now = Date.now();
    const entry = entries.get(key);
    if (!entry) {
      misses += 1;
      return undefined;
    }

    if (now >= entry.staleUntil) {
      removeEntry(key, false, true);
      misses += 1;
      return undefined;
    }

    if (now >= entry.expiresAt) {
      misses += 1;
      return undefined;
    }

    touchEntry(key, entry);
    hits += 1;
    return entry.value;
  }

  /**
   * Reads a fresh entry without changing LRU recency or hit/miss stats.
   *
   * @param {string} key
   * @returns {unknown}
   */
  function peek(key) {
    const meta = peekWithMeta(key);
    return meta.fresh ? meta.value : undefined;
  }

  /**
   * Returns true if a strictly fresh entry exists for key.
   *
   * @param {string} key
   * @returns {boolean}
   */
  function has(key) {
    return peekWithMeta(key).fresh;
  }

  /**
   * Attaches a foreground caller to an active singleflight record with
   * ref-counted AbortSignal cleanup (upstream cancels only when all waiters abort).
   *
   * @param {InflightRecord} record
   * @param {AbortSignal} [signal]
   * @returns {Promise<unknown>}
   */
  function attachWaiter(key, record, signal) {
    if (signal?.aborted) {
      return Promise.reject(createAbortError());
    }

    record.waiters += 1;

    return new Promise((resolve, reject) => {
      let settled = false;

      const onAbort = () => {
        if (settled) {
          return;
        }
        settled = true;
        record.waiters = Math.max(0, record.waiters - 1);
        if (!record.isBackground && record.waiters === 0 && !record.controller.signal.aborted) {
          record.controller.abort();
          if (inflight.get(key) === record) {
            inflight.delete(key);
          }
        }
        reject(createAbortError());
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      record.promise.then(
        (value) => {
          if (signal) {
            signal.removeEventListener('abort', onAbort);
          }
          if (!settled) {
            settled = true;
            record.waiters = Math.max(0, record.waiters - 1);
            resolve(value);
          }
        },
        (err) => {
          if (signal) {
            signal.removeEventListener('abort', onAbort);
          }
          if (!settled) {
            settled = true;
            record.waiters = Math.max(0, record.waiters - 1);
            reject(err);
          }
        }
      );
    });
  }

  /**
   * Starts one singleflight loader execution and stores validated results in LRU.
   *
   * @param {string} key
   * @param {(signal: AbortSignal) => Promise<unknown>} loader
   * @param {{
   *   ttlMs: number,
   *   swrMs: number,
   *   tags?: readonly string[],
   *   jitterRatio?: number,
   *   isBackground: boolean,
   *   validate?: (value: unknown) => boolean,
   *   shouldCache?: (value: unknown) => boolean
   * }} opts
   * @returns {InflightRecord}
   */
  function startInflight(key, loader, opts) {
    if (inflight.size >= inflightLimit) {
      throw new CacheCapacityError(
        `[${storeName}] Concurrent cache load limit (${inflightLimit}) reached.`,
        { status: 503, code: 'INFLIGHT_LIMIT' }
      );
    }

    const controller = new AbortController();
    /** @type {InflightRecord} */
    const record = {
      controller,
      waiters: 0,
      isBackground: opts.isBackground,
      promise: Promise.resolve(),
    };

    const run = (async () => {
      const value = await loader(controller.signal);

      if (typeof opts.validate === 'function' && !opts.validate(value)) {
        throw new Error(`[${storeName}] Loader returned invalid value for key "${key}".`);
      }

      const allowCache =
        typeof opts.shouldCache === 'function' ? opts.shouldCache(value) : true;
      if (allowCache) {
        set(key, value, {
          ttlMs: opts.ttlMs,
          swrMs: opts.swrMs,
          tags: opts.tags,
          jitterRatio: opts.jitterRatio,
        });
      }

      return value;
    })().finally(() => {
      if (inflight.get(key) === record) {
        inflight.delete(key);
      }
    });

    record.promise = run;
    inflight.set(key, record);

    if (opts.isBackground) {
      backgroundRefreshes += 1;
      run.catch(() => {
        backgroundErrors += 1;
      });
    }

    return record;
  }
  /**
   * Loads a value through O(1) LRU -> SWR background refresh -> singleflight dedup.
   * Errors from loader are never cached; concurrent callers share one upstream call.
   *
   * @template T
   * @param {string} key
   * @param {(signal: AbortSignal) => Promise<T>} loader
   * @param {{
   *   ttlMs?: number,
   *   openTtlMs?: number,
   *   closedTtlMs?: number,
   *   swrMs?: number,
   *   tags?: readonly string[],
   *   jitterRatio?: number,
   *   forceRefresh?: boolean,
   *   signal?: AbortSignal,
   *   validate?: (value: unknown) => boolean,
   *   shouldCache?: (value: unknown) => boolean
   * }} [options]
   * @returns {Promise<T>}
   */
  async function getOrLoad(key, loader, options = {}) {
    if (options.signal?.aborted) {
      throw createAbortError();
    }

    const now = Date.now();
    const effectiveTtlMs =
      typeof options.openTtlMs === 'number' &&
      Number.isFinite(options.openTtlMs) &&
      options.openTtlMs > 0
        ? resolveSessionTtlMs({
            openTtlMs: options.openTtlMs,
            closedTtlMs: options.closedTtlMs,
            now,
          })
        : typeof options.ttlMs === 'number' &&
            Number.isFinite(options.ttlMs) &&
            options.ttlMs > 0
          ? options.ttlMs
          : baseDefaultTtlMs;

    const effectiveSwrMs =
      typeof options.swrMs === 'number' &&
      Number.isFinite(options.swrMs) &&
      options.swrMs >= 0
        ? options.swrMs
        : baseDefaultSwrMs;

    if (!options.forceRefresh) {
      const existing = entries.get(key);
      if (existing) {
        if (now < existing.expiresAt) {
          touchEntry(key, existing);
          hits += 1;
          return /** @type {T} */ (existing.value);
        }

        if (now < existing.staleUntil) {
          touchEntry(key, existing);
          swrHits += 1;

          // Trigger a single background revalidation if none is running and capacity permits.
          if (!inflight.has(key) && inflight.size < inflightLimit) {
            try {
              startInflight(key, loader, {
                ttlMs: effectiveTtlMs,
                swrMs: effectiveSwrMs,
                tags: options.tags,
                jitterRatio: options.jitterRatio,
                isBackground: true,
                validate: options.validate,
                shouldCache: options.shouldCache,
              });
            } catch {
              // Keep serving valid stale entry if inflight capacity is momentarily saturated.
            }
          }

          return /** @type {T} */ (existing.value);
        }

        removeEntry(key, false, true);
      }
    }

    misses += 1;

    const active = inflight.get(key);
    if (active && !active.controller.signal.aborted) {
      coalesced += 1;
      return /** @type {Promise<T>} */ (attachWaiter(key, active, options.signal));
    }

    const created = startInflight(key, loader, {
      ttlMs: effectiveTtlMs,
      swrMs: effectiveSwrMs,
      tags: options.tags,
      jitterRatio: options.jitterRatio,
      isBackground: false,
      validate: options.validate,
      shouldCache: options.shouldCache,
    });

    return /** @type {Promise<T>} */ (attachWaiter(key, created, options.signal));
  }

  /**
   * Deletes one cached key immediately.
   *
   * @param {string} key
   * @returns {boolean}
   */
  function deleteKey(key) {
    return removeEntry(key, false, false);
  }

  /**
   * Invalidates all keys associated with a tag in O(K) where K is tagged keys.
   *
   * @param {string} tag
   * @returns {number}
   */
  function invalidateByTag(tag) {
    const clean = typeof tag === 'string' ? tag.trim() : '';
    if (!clean) {
      return 0;
    }

    const bucket = tagIndex.get(clean);
    if (!bucket || bucket.size === 0) {
      return 0;
    }

    const keys = [...bucket];
    let removed = 0;
    for (const key of keys) {
      if (removeEntry(key, false, false)) {
        removed += 1;
      }
    }
    return removed;
  }

  /**
   * Invalidates all cached keys beginning with the supplied prefix.
   *
   * @param {string} prefix
   * @returns {number}
   */
  function invalidateByPrefix(prefix) {
    if (typeof prefix !== 'string' || !prefix) {
      return 0;
    }

    /** @type {string[]} */
    const matched = [];
    for (const key of entries.keys()) {
      if (key.startsWith(prefix)) {
        matched.push(key);
      }
    }

    let removed = 0;
    for (const key of matched) {
      if (removeEntry(key, false, false)) {
        removed += 1;
      }
    }
    return removed;
  }

  /**
   * Proactively purges all entries past their SWR expiry deadline.
   *
   * @param {number} [now]
   * @returns {number}
   */
  function pruneExpired(now = Date.now()) {
    /** @type {string[]} */
    const expired = [];
    for (const [key, entry] of entries.entries()) {
      if (now >= entry.staleUntil) {
        expired.push(key);
      }
    }

    for (const key of expired) {
      removeEntry(key, false, true);
    }
    return expired.length;
  }

  /**
   * Clears all cached entries, tag indexes, and aborts active in-flight loads.
   */
  function clear() {
    for (const record of inflight.values()) {
      if (!record.controller.signal.aborted) {
        record.controller.abort();
      }
    }
    inflight.clear();
    entries.clear();
    tagIndex.clear();
    estimatedBytes = 0;
  }

  /**
   * Returns factual memory, LRU, SWR, and coalescing metrics for /api/status.
   */
  function getStats() {
    const totalLookups = hits + swrHits + misses;
    const hitRatePct =
      totalLookups > 0
        ? Math.round(((hits + swrHits) / totalLookups) * 1000) / 10
        : 0;

    return {
      name: storeName,
      size: entries.size,
      maxEntries: entryLimit,
      inflightCount: inflight.size,
      maxInflight: inflightLimit,
      estimatedBytes,
      maxBytes: byteLimit,
      tagsCount: tagIndex.size,
      hits,
      swrHits,
      misses,
      coalesced,
      evictions,
      expirations,
      backgroundRefreshes,
      backgroundErrors,
      hitRatePct,
    };
  }

  return {
    name: storeName,
    get,
    peek,
    peekWithMeta,
    has,
    set,
    getOrLoad,
    delete: deleteKey,
    invalidateByTag,
    invalidateByPrefix,
    pruneExpired,
    clear,
    getStats,
  };
}

/**
 * Manages named cache stores across backend modules so /api/status can report
 * aggregate cache health and graceful shutdown can release all memory cleanly.
 */
export function createScopedCacheRegistry() {
  /** @type {Map<string, ReturnType<typeof createCacheStore>>} */
  const stores = new Map();

  /**
   * Returns an existing named store or creates one with the supplied bounds.
   *
   * @param {string} name
   * @param {Parameters<typeof createCacheStore>[0]} [options]
   */
  function getOrCreate(name, options = {}) {
    const key = String(name || '').trim().toLowerCase();
    if (!key) {
      throw new Error('[CacheRegistry] Store name must be a non-empty string.');
    }

    const existing = stores.get(key);
    if (existing) {
      return existing;
    }

    const created = createCacheStore({ ...options, name: key });
    stores.set(key, created);
    return created;
  }

  /**
   * Invalidates a tag across every registered backend cache store.
   *
   * @param {string} tag
   * @returns {number}
   */
  function invalidateTagAll(tag) {
    let total = 0;
    for (const store of stores.values()) {
      total += store.invalidateByTag(tag);
    }
    return total;
  }

  /**
   * Purges expired entries across all registered stores.
   *
   * @returns {number}
   */
  function pruneAll() {
    let total = 0;
    for (const store of stores.values()) {
      total += store.pruneExpired();
    }
    return total;
  }

  /**
   * Clears all stores and aborts any active in-flight loads on server shutdown.
   */
  function clearAll() {
    for (const store of stores.values()) {
      store.clear();
    }
  }

  /**
   * Returns per-store and aggregate memory/hit-rate telemetry.
   */
  function getAllStats() {
    /** @type {Record<string, ReturnType<ReturnType<typeof createCacheStore>['getStats']>>} */
    const byStore = {};
    let totalEntries = 0;
    let totalBytes = 0;
    let totalInflight = 0;

    for (const [key, store] of stores.entries()) {
      const stats = store.getStats();
      byStore[key] = stats;
      totalEntries += stats.size;
      totalBytes += stats.estimatedBytes;
      totalInflight += stats.inflightCount;
    }

    return {
      storesCount: stores.size,
      totalEntries,
      totalEstimatedBytes: totalBytes,
      totalInflight,
      byStore,
    };
  }

  return {
    getOrCreate,
    invalidateTagAll,
    pruneAll,
    clearAll,
    getAllStats,
  };
}

/**
 * Shared process-wide cache registry pre-wired with CONFIG bounds.
 */
export const serverCacheRegistry = createScopedCacheRegistry();

// Pre-register the core candle store ceiling from CONFIG so diagnostics stay consistent.
serverCacheRegistry.getOrCreate('candles', {
  maxEntries: CONFIG.CACHE.CANDLE_MAX_ENTRIES,
  maxInflight: CONFIG.CACHE.CANDLE_MAX_INFLIGHT,
  defaultTtlMs: CONFIG.CACHE.CANDLE_HISTORY_TTL_MS,
  defaultSwrMs: 60_000,
});
