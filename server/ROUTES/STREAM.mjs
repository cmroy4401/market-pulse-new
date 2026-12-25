// server/ROUTES/STREAM.mjs
/**
 * ============================================================================
 * FILE: server/ROUTES/STREAM.mjs — STEP 00 (FILE 12/18)
 * LIVE SSE /api/stream WITH EPOCH-SCOPED Last-Event-ID REPLAY & BACKPRESSURE
 * ============================================================================
 *
 * Single Responsibility:
 *   Serve live same-day spot ticks and optional real ATM/ITM option premiums
 *   over Server-Sent Events (GET /api/stream) with low latency and bounded
 *   memory usage under Render 512MB RAM constraints:
 *     - Spec-compliant WHATWG SSE framing (id, event, retry, data).
 *     - Epoch-scoped Last-Event-ID (`<YYYYMMDD>-<bootToken>:<seq>`) delta
 *       replay via the Provider ring buffer with guaranteed full-snapshot
 *       reset across server restarts, IST date rollovers, or sequence gaps.
 *     - Honest cold-boot / off-market status (`MARKET_CLOSED_NO_QUOTES` vs
 *       `QUOTES_WARMING`) with automatic snapshot promotion when quotes land
 *       plus explicit `broadcastSnapshot()` support.
 *     - Zero-copy single-frame broadcast Buffers for unfiltered subscribers
 *       plus alias-aware ?symbols= filtering (reusing QUOTES.mjs parser).
 *     - Per-socket backpressure guard (writableNeedDrain & byte ceiling) that
 *       drops stalled frames and disconnects persistently slow clients.
 *     - Hard MAX_CLIENTS & per-IP concurrency caps, reverse-proxy anti-
 *       buffering headers, 15s keepalive heartbeats, and graceful shutdown
 *       drain via event: shutdown.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (CONFIG, getIstDateKey, hasUpstoxToken,
 *                isIstMarketSession)
 *              server/INSTRUMENTS_DATA.mjs (resolveInstrumentSymbol)
 *              server/ROUTES/QUOTES.mjs (MAX_SYMBOLS_PARAM, parseSymbolsParam)
 *              Injected runtime instances (marketCache, provider,
 *                isShuttingDown)
 *   - Exports: DEFAULT_RETRY_MS, DEFAULT_HEARTBEAT_MS,
 *              DEFAULT_MAX_BUFFERED_BYTES, formatSseFrame,
 *              parseLastEventCursor, parseLastEventId, createStreamRoute
 *   - State:   Active subscriber Set (clients), per-IP count Map (clientsByIp),
 *              per-boot stream token, heartbeat interval handle, last observed
 *              ring-buffer sequence, and factual streaming telemetry counters.
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs, server/INSTRUMENTS_DATA.mjs,
 *              server/ROUTES/QUOTES.mjs
 *   - Used by: server/ROUTES/STATUS.mjs (via getClientCount), server/INDEX.mjs
 * ============================================================================
 */

import { randomBytes } from 'node:crypto';
import {
  CONFIG,
  getIstDateKey,
  hasUpstoxToken,
  isIstMarketSession,
} from '../CONFIG.mjs';
import { resolveInstrumentSymbol } from '../INSTRUMENTS_DATA.mjs';
import {
  MAX_SYMBOLS_PARAM,
  parseSymbolsParam,
} from './QUOTES.mjs';

export const DEFAULT_RETRY_MS = 3_000;
export const DEFAULT_HEARTBEAT_MS = 15_000;
export const DEFAULT_MAX_BUFFERED_BYTES = 128 * 1024; // 128 KB per-socket cap

const DEFAULT_MAX_CLIENTS = 200;
const DEFAULT_MAX_PER_IP = 8;
const DEFAULT_MAX_CONSECUTIVE_DROPS = 20;
const DEFAULT_REPLAY_LIMIT = 150;
const STREAM_PATH = '/api/stream';
const MAX_IP_LENGTH = 64;
const MAX_EVENT_FIELD_LENGTH = 64;
const HEARTBEAT_FALLBACK_SEC = '5';

const EPOCH_SEQ_RE = /^([a-zA-Z0-9._-]{1,32}):(\d+)$/;
const PLAIN_SEQ_RE = /^\d+$/;

const SSE_HEADERS = Object.freeze({
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
  'Content-Encoding': 'identity',
  'X-Content-Type-Options': 'nosniff',
});

const ERROR_HEADERS = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
  'X-Content-Type-Options': 'nosniff',
});

/**
 * @typedef {Object} SseClient
 * @property {number} id
 * @property {import('node:http').ServerResponse} res
 * @property {string} ip
 * @property {Set<string> | null} symbolSet
 * @property {boolean} includeAtm
 * @property {boolean} awaitingSnapshot
 * @property {number} connectedAt
 * @property {number} lastWriteAt
 * @property {number} consecutiveDrops
 * @property {number} droppedFrames
 * @property {number} sentFrames
 * @property {boolean} closed
 * @property {() => void} onClose
 * @property {(err?: Error) => void} onError
 * @property {() => void} onDrain
 */

/**
 * @typedef {Object} LastEventCursor
 * @property {string | null} epoch
 * @property {number} seq
 */

/**
 * Runtime guard for plain non-array objects.
 *
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Safely parses a request URL without throwing on malformed query strings.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {URL | null | undefined} providedUrl
 * @returns {URL}
 */
function resolveRequestUrl(req, providedUrl) {
  if (providedUrl instanceof URL) {
    return providedUrl;
  }
  try {
    return new URL(req.url || STREAM_PATH, 'http://localhost');
  } catch {
    return new URL(STREAM_PATH, 'http://localhost');
  }
}

/**
 * Parses truthy query flags ("1", "true", "yes").
 *
 * @param {string | null} value
 * @returns {boolean}
 */
function isTruthyParam(value) {
  if (typeof value !== 'string') {
    return false;
  }
  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

/**
 * Strips CR/LF characters from SSE control fields (`event:`, `id:`) to prevent
 * header/frame injection.
 *
 * @param {unknown} value
 * @returns {string}
 */
function sanitizeControlField(value) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return '';
  }
  return String(value)
    .replace(/[\r\n\0]+/g, '')
    .trim()
    .slice(0, MAX_EVENT_FIELD_LENGTH);
}

/**
 * Formats one spec-compliant WHATWG Server-Sent Event frame.
 * Pre-serialized JSON strings are framed directly without double-stringifying.
 *
 * @param {{
 *   event?: string,
 *   id?: string | number | null,
 *   data: string | unknown,
 *   retryMs?: number
 * }} frame
 * @returns {string}
 */
export function formatSseFrame({ event, id, data, retryMs }) {
  let out = '';

  if (typeof retryMs === 'number' && Number.isFinite(retryMs) && retryMs >= 500) {
    out += `retry: ${Math.round(retryMs)}\n`;
  }

  if (id !== undefined && id !== null && id !== '') {
    const cleanId = sanitizeControlField(id);
    if (cleanId) {
      out += `id: ${cleanId}\n`;
    }
  }

  if (typeof event === 'string' && event) {
    const cleanEvent = sanitizeControlField(event);
    if (cleanEvent) {
      out += `event: ${cleanEvent}\n`;
    }
  }

  const rawData = typeof data === 'string' ? data : JSON.stringify(data);
  if (rawData.includes('\n') || rawData.includes('\r')) {
    const lines = rawData.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    for (const line of lines) {
      out += `data: ${line}\n`;
    }
  } else {
    out += `data: ${rawData}\n`;
  }

  out += '\n';
  return out;
}

/**
 * Parses either an epoch-scoped cursor (`<epoch>:<seq>`) or a legacy plain
 * non-negative integer sequence from `Last-Event-ID` (priority) or
 * `?lastEventId=` query parameter.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {URL | null | undefined} parsedUrl
 * @returns {LastEventCursor | null}
 */
export function parseLastEventCursor(req, parsedUrl) {
  const headerVal = req?.headers?.['last-event-id'];
  const rawHeader = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  const url = parsedUrl instanceof URL ? parsedUrl : null;
  const rawQuery = url ? url.searchParams.get('lastEventId') : null;

  const candidate =
    typeof rawHeader === 'string' && rawHeader.trim() !== ''
      ? rawHeader.trim()
      : typeof rawQuery === 'string' && rawQuery.trim() !== ''
        ? rawQuery.trim()
        : '';

  if (!candidate) {
    return null;
  }

  const epochMatch = EPOCH_SEQ_RE.exec(candidate);
  if (epochMatch) {
    const seq = Number(epochMatch[2]);
    return Number.isSafeInteger(seq) && seq >= 0
      ? { epoch: epochMatch[1], seq }
      : null;
  }

  if (!PLAIN_SEQ_RE.test(candidate)) {
    return null;
  }

  const parsed = Number(candidate);
  return Number.isSafeInteger(parsed) && parsed >= 0
    ? { epoch: null, seq: parsed }
    : null;
}

/**
 * Backward-compatible integer sequence parser accepting both `<epoch>:<seq>`
 * and plain non-negative integer `Last-Event-ID` values.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {URL | null | undefined} parsedUrl
 * @returns {number | null}
 */
export function parseLastEventId(req, parsedUrl) {
  const cursor = parseLastEventCursor(req, parsedUrl);
  return cursor ? cursor.seq : null;
}

/**
 * Formats an epoch-scoped SSE `id:` value when sequence > 0.
 *
 * @param {string} epoch
 * @param {number} seq
 * @returns {string | undefined}
 */
function formatEventId(epoch, seq) {
  return typeof seq === 'number' && Number.isSafeInteger(seq) && seq > 0
    ? `${epoch}:${seq}`
    : undefined;
}

/**
 * Extracts a sanitized client IP for per-IP SSE connection caps (compatible
 * with Cloudflare / Render proxy headers without allowing unbounded Map keys).
 *
 * @param {import('node:http').IncomingMessage} req
 * @returns {string}
 */
function extractClientIp(req) {
  const cfIp = req?.headers?.['cf-connecting-ip'];
  const xff = req?.headers?.['x-forwarded-for'];
  let raw = '';

  if (typeof cfIp === 'string' && cfIp.trim()) {
    raw = cfIp.trim();
  } else if (typeof xff === 'string' && xff.trim()) {
    raw = xff.split(',')[0].trim();
  } else if (Array.isArray(xff) && typeof xff[0] === 'string') {
    raw = xff[0].split(',')[0].trim();
  } else if (typeof req?.socket?.remoteAddress === 'string') {
    raw = req.socket.remoteAddress.trim();
  }

  const cleaned = raw.replace(/[^a-fA-F0-9:.]/g, '').slice(0, MAX_IP_LENGTH);
  return cleaned || 'unknown';
}

/**
 * Resolves a canonical symbol key for tick/ATM batch filtering.
 *
 * @param {string} rawSymbol
 * @returns {string}
 */
function normalizeSymbolKey(rawSymbol) {
  const resolved = resolveInstrumentSymbol(rawSymbol);
  return resolved || rawSymbol.trim().toUpperCase();
}

/**
 * Writes a JSON error response cleanly before SSE headers are sent.
 *
 * @param {import('node:http').ServerResponse} res
 * @param {number} statusCode
 * @param {Record<string, unknown>} payload
 * @param {Record<string, string>} [extraHeaders]
 */
function writeErrorJson(res, statusCode, payload, extraHeaders = {}) {
  if (res.writableEnded || res.destroyed) {
    return;
  }

  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(statusCode, {
    ...ERROR_HEADERS,
    'Content-Length': String(body.byteLength),
    ...extraHeaders,
  });
  res.end(body);
}
/**
 * Creates the live SSE `/api/stream` route handler wired to MARKET_FILE and
 * the Provider Orchestrator's O(1) tick ring buffer.
 *
 * @param {{
 *   marketCache: {
 *     getSummary: () => {
 *       at: number | null,
 *       date: string,
 *       quotesCount: number,
 *       atmPremiumsCount: number,
 *       revision: number
 *     },
 *     getQuotesJson: () => string,
 *     getAtmPremiumsJson: () => string,
 *     getQuote: (symbol: string) => Record<string, unknown> | null,
 *     getAtmPremium: (symbol: string) => Record<string, unknown> | null
 *   },
 *   provider?: {
 *     getRecentTicks?: (sinceSeq?: number, limit?: number) => {
 *       entries: Array<{
 *         seq: number,
 *         at: number,
 *         symbolCount: number,
 *         batch: Readonly<Record<string, Record<string, unknown>>>
 *       }>,
 *       latestSeq: number,
 *       gapDetected: boolean
 *     },
 *     getLatestTickSeq?: () => number,
 *     getStatus?: () => Record<string, unknown>
 *   } | null,
 *   isShuttingDown?: () => boolean,
 *   bootToken?: string,
 *   maxClients?: number,
 *   maxPerIp?: number,
 *   heartbeatMs?: number,
 *   retryMs?: number,
 *   maxBufferedBytes?: number,
 *   maxConsecutiveDrops?: number,
 *   replayLimit?: number
 * }} deps
 */
export function createStreamRoute(deps) {
  if (!deps || !deps.marketCache || typeof deps.marketCache.getSummary !== 'function') {
    throw new Error('[Route:STREAM] A valid marketCache instance is required.');
  }

  const { marketCache, provider = null, isShuttingDown } = deps;

  const bootToken =
    typeof deps.bootToken === 'string' && /^[a-zA-Z0-9._-]{1,16}$/.test(deps.bootToken.trim())
      ? deps.bootToken.trim()
      : randomBytes(4).toString('hex');

  const maxClientsCap = Math.max(
    1,
    Math.floor(
      Number.isFinite(deps.maxClients)
        ? deps.maxClients
        : (CONFIG.STREAM?.MAX_CLIENTS ?? DEFAULT_MAX_CLIENTS)
    )
  );
  const maxPerIpCap = Math.max(
    1,
    Math.floor(Number.isFinite(deps.maxPerIp) ? deps.maxPerIp : DEFAULT_MAX_PER_IP)
  );
  const heartbeatIntervalMs = Math.max(
    1_000,
    Math.floor(
      Number.isFinite(deps.heartbeatMs) ? deps.heartbeatMs : DEFAULT_HEARTBEAT_MS
    )
  );
  const clientRetryMs = Math.max(
    500,
    Math.floor(Number.isFinite(deps.retryMs) ? deps.retryMs : DEFAULT_RETRY_MS)
  );
  const bufferedBytesLimit = Math.max(
    8 * 1024,
    Math.floor(
      Number.isFinite(deps.maxBufferedBytes)
        ? deps.maxBufferedBytes
        : DEFAULT_MAX_BUFFERED_BYTES
    )
  );
  const consecutiveDropLimit = Math.max(
    1,
    Math.floor(
      Number.isFinite(deps.maxConsecutiveDrops)
        ? deps.maxConsecutiveDrops
        : DEFAULT_MAX_CONSECUTIVE_DROPS
    )
  );
  const safeReplayLimit = Math.max(
    1,
    Math.min(
      512,
      Math.floor(Number.isFinite(deps.replayLimit) ? deps.replayLimit : DEFAULT_REPLAY_LIMIT)
    )
  );

  /** @type {Set<SseClient>} */
  const clients = new Set();
  /** @type {Map<string, number>} */
  const clientsByIp = new Map();

  let nextClientId = 1;
  let lastKnownSeq = 0;
  let peakClients = 0;
  let destroyed = false;

  const stats = {
    totalConnections: 0,
    rejectedCapacity: 0,
    rejectedPerIp: 0,
    replayServedCount: 0,
    replayBatchesSent: 0,
    fullBootstrapCount: 0,
    gapResetsCount: 0,
    epochMismatchesCount: 0,
    promotedSnapshotsCount: 0,
    backpressureDrops: 0,
    slowClientDisconnects: 0,
    framesBroadcast: 0,
    heartbeatPings: 0,
    lastBroadcastAt: /** @type {number | null} */ (null),
  };

  /**
   * Builds the active stream epoch identifier (`YYYYMMDD-<bootToken>`).
   * Rotates automatically on every server restart and every IST midnight.
   *
   * @param {string} [dateKey]
   * @returns {string}
   */
  function resolveStreamEpoch(dateKey = getIstDateKey()) {
    const compactDate = String(dateKey || getIstDateKey()).replace(/[^0-9]/g, '').slice(0, 8) || '00000000';
    return `${compactDate}-${bootToken}`;
  }

  /**
   * Safely checks whether the server is currently draining for shutdown.
   *
   * @returns {boolean}
   */
  function checkShuttingDown() {
    if (destroyed) {
      return true;
    }
    if (typeof isShuttingDown !== 'function') {
      return false;
    }
    try {
      return Boolean(isShuttingDown());
    } catch {
      return false;
    }
  }

  /**
   * Reads the latest monotonic sequence ID from the provider ring buffer.
   *
   * @returns {number}
   */
  function readProviderLatestSeq() {
    if (provider && typeof provider.getLatestTickSeq === 'function') {
      try {
        const s = Number(provider.getLatestTickSeq());
        if (Number.isSafeInteger(s) && s >= 0) {
          lastKnownSeq = Math.max(lastKnownSeq, s);
          return s;
        }
      } catch {
        // Keep lastKnownSeq if provider status read fails momentarily.
      }
    }
    return lastKnownSeq;
  }

  /**
   * Removes an SSE client idempotently, releasing IP counts and socket listeners.
   *
   * @param {SseClient} client
   * @param {boolean} [forceClose]
   * @param {boolean} [immediateDestroy]
   */
  function removeClient(client, forceClose = false, immediateDestroy = false) {
    if (client.closed) {
      return;
    }
    client.closed = true;

    clients.delete(client);

    const ipCount = clientsByIp.get(client.ip) ?? 0;
    if (ipCount <= 1) {
      clientsByIp.delete(client.ip);
    } else {
      clientsByIp.set(client.ip, ipCount - 1);
    }

    const res = client.res;
    if (typeof res.removeListener === 'function') {
      res.removeListener('close', client.onClose);
      res.removeListener('error', client.onError);
      res.removeListener('drain', client.onDrain);
    }

    if (forceClose && !res.writableEnded && !res.destroyed) {
      if (immediateDestroy && typeof res.destroy === 'function') {
        try {
          res.destroy();
        } catch {
          // Ignore teardown errors on already-closing sockets.
        }
        return;
      }
      try {
        res.end();
      } catch {
        if (typeof res.destroy === 'function') {
          res.destroy();
        }
      }
    }
  }

  /**
   * Writes one pre-encoded UTF-8 SSE Buffer to a single client with strict
   * backpressure protection. Drops frames when the TCP write buffer saturates
   * and disconnects clients that stall continuously.
   *
   * @param {SseClient} client
   * @param {Buffer} frameBuf
   * @param {{ critical?: boolean }} [options]
   * @returns {boolean}
   */
  function writeFrame(client, frameBuf, { critical = false } = {}) {
    if (client.closed) {
      return false;
    }

    const res = client.res;
    if (res.destroyed || res.writableEnded) {
      removeClient(client, false);
      return false;
    }

    const queuedBytes = Number(res.writableLength) || 0;
    const congested =
      Boolean(res.writableNeedDrain) || queuedBytes >= bufferedBytesLimit;

    if (congested && !critical) {
      stats.backpressureDrops += 1;
      client.droppedFrames += 1;
      client.consecutiveDrops += 1;
      if (client.consecutiveDrops >= consecutiveDropLimit) {
        stats.slowClientDisconnects += 1;
        removeClient(client, true, true);
      }
      return false;
    }

    try {
      const ok = res.write(frameBuf);
      client.lastWriteAt = Date.now();
      client.sentFrames += 1;
      if (ok !== false) {
        client.consecutiveDrops = 0;
      }
      return true;
    } catch {
      removeClient(client, true);
      return false;
    }
  }

  /**
   * Extracts only subscribed symbols from a quote/ATM/tick record map.
   *
   * @param {Readonly<Record<string, unknown>>} source
   * @param {Set<string>} symbolSet
   * @returns {{ data: Record<string, unknown>, count: number }}
   */
  function filterRecordMap(source, symbolSet) {
    /** @type {Record<string, unknown>} */
    const out = {};
    let count = 0;

    for (const [rawSym, record] of Object.entries(source)) {
      if (!isPlainObject(record)) {
        continue;
      }
      const sym = normalizeSymbolKey(rawSym);
      if (symbolSet.has(sym)) {
        out[sym] = record;
        count += 1;
      }
    }

    return { data: out, count };
  }

  /**
   * Builds a pre-encoded UTF-8 `event: snapshot` frame for unfiltered clients,
   * reusing dirty-cached MARKET_FILE JSON strings directly.
   *
   * @param {{
   *   at: number | null,
   *   date: string,
   *   quotesCount: number,
   *   atmPremiumsCount: number,
   *   revision: number
   * }} summary
   * @param {number} latestSeq
   * @param {boolean} gapReset
   * @param {boolean} includeAtm
   * @returns {Buffer}
   */
  function buildFullSnapshotFrame(summary, latestSeq, gapReset, includeAtm) {
    const now = Date.now();
    const marketOpen = isIstMarketSession(now);
    const atVal = summary.at ?? now;
    const epoch = resolveStreamEpoch(summary.date);
    const quotesJson = marketCache.getQuotesJson();
    const atmSegment = includeAtm
      ? `,"atmCount":${summary.atmPremiumsCount},"atmPremiums":${marketCache.getAtmPremiumsJson()}`
      : '';
    const gapSegment = gapReset ? ',"gapReset":true' : '';

    const jsonPayload =
      `{"schema":1,"mode":"snapshot","epoch":${JSON.stringify(epoch)},"at":${atVal},` +
      `"date":${JSON.stringify(summary.date)},"revision":${summary.revision},` +
      `"seq":${latestSeq},"marketOpen":${marketOpen},"count":${summary.quotesCount}` +
      `${gapSegment},"quotes":${quotesJson}${atmSegment}}`;

    return Buffer.from(
      formatSseFrame({
        event: 'snapshot',
        id: formatEventId(epoch, latestSeq),
        data: jsonPayload,
      }),
      'utf8'
    );
  }

  /**
   * Builds and sends the initial `event: snapshot` frame for one client.
   *
   * @param {SseClient} client
   * @param {{
   *   at: number | null,
   *   date: string,
   *   quotesCount: number,
   *   atmPremiumsCount: number,
   *   revision: number
   * }} summary
   * @param {number} latestSeq
   * @param {boolean} gapReset
   * @param {Buffer | null} [precomputedFullBuf]
   * @returns {boolean}
   */
  function sendInitialSnapshot(
    client,
    summary,
    latestSeq,
    gapReset,
    precomputedFullBuf = null
  ) {
    /** @type {Buffer} */
    let frameBuf;

    if (client.symbolSet === null) {
      frameBuf =
        precomputedFullBuf ||
        buildFullSnapshotFrame(summary, latestSeq, gapReset, client.includeAtm);
    } else {
      const now = Date.now();
      const marketOpen = isIstMarketSession(now);
      const atVal = summary.at ?? now;
      const epoch = resolveStreamEpoch(summary.date);

      /** @type {Record<string, Record<string, unknown>>} */
      const quotesOut = {};
      /** @type {Record<string, Record<string, unknown>>} */
      const atmOut = {};

      for (const sym of client.symbolSet) {
        const q = marketCache.getQuote(sym);
        if (q) {
          quotesOut[sym] = q;
        }
        if (client.includeAtm) {
          const prem = marketCache.getAtmPremium(sym);
          if (prem) {
            atmOut[sym] = prem;
          }
        }
      }

      /** @type {Record<string, unknown>} */
      const body = {
        schema: 1,
        mode: 'snapshot',
        epoch,
        at: atVal,
        date: summary.date,
        revision: summary.revision,
        seq: latestSeq,
        marketOpen,
        count: Object.keys(quotesOut).length,
        quotes: quotesOut,
      };
      if (gapReset) {
        body.gapReset = true;
      }
      if (client.includeAtm) {
        body.atmCount = Object.keys(atmOut).length;
        body.atmPremiums = atmOut;
      }

      frameBuf = Buffer.from(
        formatSseFrame({
          event: 'snapshot',
          id: formatEventId(epoch, latestSeq),
          data: JSON.stringify(body),
        }),
        'utf8'
      );
    }

    const ok = writeFrame(client, frameBuf, { critical: true });
    if (ok) {
      client.awaitingSnapshot = false;
      stats.fullBootstrapCount += 1;
      if (gapReset) {
        stats.gapResetsCount += 1;
      }
    }
    return ok;
  }

  /**
   * Attempts delta replay from the Provider O(1) ring buffer when a client
   * reconnects with `Last-Event-ID`. Forces a clean `gapReset: true` snapshot
   * whenever the stream epoch changed (server restart / IST date rollover) or
   * ring slots were overwritten.
   *
   * @param {SseClient} client
   * @param {LastEventCursor} cursor
   * @param {{ date: string, quotesCount: number }} summary
   * @returns {{ replayed: boolean, latestSeq: number, gapDetected: boolean }}
   */
  function tryReplayMissedTicks(client, cursor, summary) {
    const currentEpoch = resolveStreamEpoch(summary.date);

    // Reject stale cursor from a prior server boot or previous IST trading day.
    if (cursor.epoch !== null && cursor.epoch !== currentEpoch) {
      stats.epochMismatchesCount += 1;
      return {
        replayed: false,
        latestSeq: readProviderLatestSeq(),
        gapDetected: true,
      };
    }

    const sinceSeq = cursor.seq;
    if (
      sinceSeq <= 0 ||
      summary.quotesCount === 0 ||
      !provider ||
      typeof provider.getRecentTicks !== 'function'
    ) {
      return {
        replayed: false,
        latestSeq: readProviderLatestSeq(),
        gapDetected: false,
      };
    }

    const replay = provider.getRecentTicks(sinceSeq, safeReplayLimit);
    const latestSeq = replay.latestSeq;
    lastKnownSeq = Math.max(lastKnownSeq, latestSeq);

    // Detect overwritten ring slots, truncated replay batches, sequence regressions, or cleared buffers.
    const clearedGap = replay.entries.length === 0 && sinceSeq < latestSeq;
    const lastReplayedSeq =
      replay.entries.length > 0 ? replay.entries[replay.entries.length - 1].seq : sinceSeq;
    const truncatedGap =
      replay.entries.length >= safeReplayLimit && lastReplayedSeq < latestSeq;
    if (replay.gapDetected || sinceSeq > latestSeq || clearedGap || truncatedGap) {
      return { replayed: false, latestSeq, gapDetected: true };
    }

    let sentCount = 0;
    for (const entry of replay.entries) {
      if (client.closed) {
        break;
      }

      const selected =
        client.symbolSet === null
          ? { data: entry.batch, count: entry.symbolCount }
          : filterRecordMap(entry.batch, client.symbolSet);

      if (selected.count === 0) {
        continue;
      }

      const frameBuf = Buffer.from(
        formatSseFrame({
          event: 'ticks',
          id: formatEventId(currentEpoch, entry.seq),
          data: {
            schema: 1,
            epoch: currentEpoch,
            at: entry.at,
            seq: entry.seq,
            count: selected.count,
            replayed: true,
            ticks: selected.data,
          },
        }),
        'utf8'
      );

      if (writeFrame(client, frameBuf, { critical: false })) {
        sentCount += 1;
        stats.replayBatchesSent += 1;
      }
    }

    // Confirm caught-up sequence when nothing matched the client's filter.
    if (sentCount === 0 && !client.closed) {
      const syncBuf = Buffer.from(
        formatSseFrame({
          event: 'status',
          id: formatEventId(currentEpoch, latestSeq),
          data: {
            mode: 'replay',
            epoch: currentEpoch,
            synced: true,
            replayed: 0,
            seq: latestSeq,
            date: summary.date,
            marketOpen: isIstMarketSession(),
            at: Date.now(),
          },
        }),
        'utf8'
      );
      writeFrame(client, syncBuf, { critical: true });
    }

    stats.replayServedCount += 1;
    return { replayed: true, latestSeq, gapDetected: false };
  }

  /**
   * Sends an honest cold-boot or off-market status event without fabricating
   * spot quotes. Differentiates `MARKET_CLOSED_NO_QUOTES` (e.g. midnight
   * rollover) from live-session `QUOTES_WARMING` and auth/token outages.
   *
   * @param {SseClient} client
   */
  function sendColdStatus(client) {
    const now = Date.now();
    const dateKey = getIstDateKey(now);
    const marketOpen = isIstMarketSession(now);
    const epoch = resolveStreamEpoch(dateKey);
    const providerStatus =
      provider && typeof provider.getStatus === 'function' ? provider.getStatus() : null;
    const connStatus = String(providerStatus?.connectionStatus || 'disconnected');
    const tokenConfigured = hasUpstoxToken();

    let mode = marketOpen ? 'warming' : 'closed';
    let code = marketOpen ? 'QUOTES_WARMING' : 'MARKET_CLOSED_NO_QUOTES';
    let message = marketOpen
      ? 'Live spot stream connected; awaiting initial quotes for today.'
      : 'Market is currently closed; awaiting next IST session or snapshot quotes.';

    if (!tokenConfigured || connStatus === 'no-token') {
      mode = 'unavailable';
      code = 'NO_UPSTOX_TOKEN';
      message = 'Upstox access token is not configured on the server.';
    } else if (connStatus === 'token-expired') {
      mode = 'unavailable';
      code = 'TOKEN_EXPIRED';
      message = 'Upstox access token has expired and must be refreshed.';
    }

    const buf = Buffer.from(
      formatSseFrame({
        event: 'status',
        data: {
          mode,
          code,
          message,
          epoch,
          connectionStatus: connStatus,
          date: dateKey,
          marketOpen,
          at: now,
        },
      }),
      'utf8'
    );
    writeFrame(client, buf, { critical: true });
  }
  /**
   * Primary HTTP handler for `GET /api/stream`.
   * Supports `?symbols=`, `?includeAtm=1`, and `Last-Event-ID` / `?lastEventId=`.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {URL} [parsedUrl]
   */
  function handleStream(req, res, parsedUrl) {
    if (req.method !== 'GET') {
      writeErrorJson(
        res,
        405,
        { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Method not allowed' },
        { Allow: 'GET' }
      );
      return;
    }

    if (checkShuttingDown()) {
      writeErrorJson(
        res,
        503,
        { ok: false, code: 'SERVER_SHUTTING_DOWN', error: 'Server is shutting down.' },
        { 'Retry-After': HEARTBEAT_FALLBACK_SEC }
      );
      return;
    }

    if (clients.size >= maxClientsCap) {
      stats.rejectedCapacity += 1;
      writeErrorJson(
        res,
        503,
        {
          ok: false,
          code: 'STREAM_CAPACITY_REACHED',
          error: `SSE stream reached maximum client capacity (${maxClientsCap}).`,
        },
        { 'Retry-After': HEARTBEAT_FALLBACK_SEC }
      );
      return;
    }

    const ip = extractClientIp(req);
    const currentIpCount = clientsByIp.get(ip) ?? 0;
    if (currentIpCount >= maxPerIpCap) {
      stats.rejectedPerIp += 1;
      writeErrorJson(
        res,
        429,
        {
          ok: false,
          code: 'TOO_MANY_STREAMS',
          error: `Too many concurrent SSE streams from this client IP (limit ${maxPerIpCap}).`,
        },
        { 'Retry-After': HEARTBEAT_FALLBACK_SEC }
      );
      return;
    }

    const url = resolveRequestUrl(req, parsedUrl);
    const rawSymbols = url.searchParams.get('symbols');
    /** @type {Set<string> | null} */
    let symbolSet = null;

    if (rawSymbols !== null && rawSymbols.trim() !== '') {
      const parsed = parseSymbolsParam(rawSymbols, MAX_SYMBOLS_PARAM);
      if (parsed.resolved.length === 0) {
        writeErrorJson(res, 400, {
          ok: false,
          code: 'NO_VALID_SYMBOLS',
          error: 'No valid tracked spot symbols provided in ?symbols= parameter.',
          unknown: parsed.unknown,
        });
        return;
      }
      symbolSet = new Set(parsed.resolved);
    }

    const includeAtm = isTruthyParam(url.searchParams.get('includeAtm'));
    const lastCursor = parseLastEventCursor(req, url);

    // Disable Nagle's algorithm and flush anti-buffering headers immediately.
    if (req.socket && typeof req.socket.setNoDelay === 'function') {
      req.socket.setNoDelay(true);
    }
    res.writeHead(200, SSE_HEADERS);
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    /** @type {SseClient} */
    const client = {
      id: nextClientId,
      res,
      ip,
      symbolSet,
      includeAtm,
      awaitingSnapshot: false,
      connectedAt: Date.now(),
      lastWriteAt: Date.now(),
      consecutiveDrops: 0,
      droppedFrames: 0,
      sentFrames: 0,
      closed: false,
      onClose: () => {},
      onError: () => {},
      onDrain: () => {},
    };
    nextClientId += 1;

    client.onClose = () => removeClient(client, false);
    client.onError = () => removeClient(client, true);
    client.onDrain = () => {
      client.consecutiveDrops = 0;
    };

    if (typeof res.once === 'function') {
      res.once('close', client.onClose);
      res.once('error', client.onError);
    }
    if (typeof res.on === 'function') {
      res.on('drain', client.onDrain);
    }

    clients.add(client);
    clientsByIp.set(ip, currentIpCount + 1);
    stats.totalConnections += 1;
    if (clients.size > peakClients) {
      peakClients = clients.size;
    }

    // Configure client reconnect backoff interval.
    writeFrame(client, Buffer.from(`retry: ${clientRetryMs}\n\n`, 'utf8'), {
      critical: true,
    });

    const summary = marketCache.getSummary();
    if (summary.quotesCount === 0) {
      client.awaitingSnapshot = true;
      sendColdStatus(client);
      return;
    }

    if (lastCursor !== null) {
      const result = tryReplayMissedTicks(client, lastCursor, summary);
      if (result.replayed) {
        return;
      }
      sendInitialSnapshot(client, summary, result.latestSeq, result.gapDetected);
      return;
    }

    sendInitialSnapshot(client, summary, readProviderLatestSeq(), false);
  }

  /**
   * Pushes a fresh `event: snapshot` frame to active clients (or exclusively
   * to warming/off-market clients awaiting their first snapshot via
   * `{ onlyAwaiting: true }`). Reuses zero-copy Buffers for unfiltered clients.
   *
   * @param {{ onlyAwaiting?: boolean, gapReset?: boolean }} [options]
   * @returns {number}
   */
  function broadcastSnapshot({ onlyAwaiting = false, gapReset = false } = {}) {
    if (destroyed || clients.size === 0) {
      return 0;
    }

    const summary = marketCache.getSummary();
    if (summary.quotesCount === 0) {
      return 0;
    }

    const latestSeq = readProviderLatestSeq();
    /** @type {Buffer | null} */
    let fullNoAtmBuf = null;
    /** @type {Buffer | null} */
    let fullWithAtmBuf = null;
    let delivered = 0;

    for (const client of [...clients]) {
      if (client.closed) {
        continue;
      }
      if (onlyAwaiting && !client.awaitingSnapshot) {
        continue;
      }

      const wasAwaiting = client.awaitingSnapshot;
      let sharedBuf = null;

      if (client.symbolSet === null) {
        if (client.includeAtm) {
          if (!fullWithAtmBuf) {
            fullWithAtmBuf = buildFullSnapshotFrame(summary, latestSeq, gapReset, true);
          }
          sharedBuf = fullWithAtmBuf;
        } else {
          if (!fullNoAtmBuf) {
            fullNoAtmBuf = buildFullSnapshotFrame(summary, latestSeq, gapReset, false);
          }
          sharedBuf = fullNoAtmBuf;
        }
      }

      if (sendInitialSnapshot(client, summary, latestSeq, gapReset, sharedBuf)) {
        delivered += 1;
        if (wasAwaiting) {
          stats.promotedSnapshotsCount += 1;
        }
      }
    }

    if (delivered > 0) {
      stats.framesBroadcast += 1;
      stats.lastBroadcastAt = Date.now();
    }

    return delivered;
  }

  /**
   * Broadcasts one micro-batched live tick update to all active subscribers.
   * Unfiltered clients share a single pre-encoded UTF-8 Buffer, and any
   * cold-boot clients still awaiting their first snapshot are promoted cleanly.
   *
   * @param {Readonly<Record<string, Record<string, unknown>>>} batch
   * @param {number} [seq]
   * @returns {number}
   */
  function broadcastTicks(batch, seq) {
    if (destroyed || clients.size === 0 || !isPlainObject(batch)) {
      return 0;
    }

    const keys = Object.keys(batch);
    if (keys.length === 0) {
      return 0;
    }

    const now = Date.now();
    const currentEpoch = resolveStreamEpoch(getIstDateKey(now));
    let effectiveSeq = 0;
    if (typeof seq === 'number' && Number.isSafeInteger(seq) && seq > 0) {
      effectiveSeq = seq;
      lastKnownSeq = Math.max(lastKnownSeq, seq);
    } else {
      effectiveSeq = readProviderLatestSeq();
    }

    const eventId = formatEventId(currentEpoch, effectiveSeq);
    /** @type {Buffer | null} */
    let fullFrameBuf = null;
    /** @type {ReturnType<typeof marketCache.getSummary> | null} */
    let lazySummary = null;
    let delivered = 0;

    for (const client of [...clients]) {
      if (client.closed) {
        continue;
      }

      // Promote cold/midnight clients with a full snapshot before streaming deltas.
      if (client.awaitingSnapshot) {
        if (!lazySummary) {
          lazySummary = marketCache.getSummary();
        }
        if (lazySummary.quotesCount > 0) {
          if (sendInitialSnapshot(client, lazySummary, effectiveSeq, false)) {
            stats.promotedSnapshotsCount += 1;
            delivered += 1;
          }
          continue;
        }
      }

      if (client.symbolSet === null) {
        if (!fullFrameBuf) {
          fullFrameBuf = Buffer.from(
            formatSseFrame({
              event: 'ticks',
              id: eventId,
              data: {
                schema: 1,
                epoch: currentEpoch,
                at: now,
                seq: effectiveSeq > 0 ? effectiveSeq : null,
                count: keys.length,
                ticks: batch,
              },
            }),
            'utf8'
          );
        }
        if (writeFrame(client, fullFrameBuf, { critical: false })) {
          delivered += 1;
        }
      } else {
        const selected = filterRecordMap(batch, client.symbolSet);
        if (selected.count === 0) {
          continue;
        }
        const filteredBuf = Buffer.from(
          formatSseFrame({
            event: 'ticks',
            id: eventId,
            data: {
              schema: 1,
              epoch: currentEpoch,
              at: now,
              seq: effectiveSeq > 0 ? effectiveSeq : null,
              count: selected.count,
              ticks: selected.data,
            },
          }),
          'utf8'
        );
        if (writeFrame(client, filteredBuf, { critical: false })) {
          delivered += 1;
        }
      }
    }

    if (delivered > 0) {
      stats.framesBroadcast += 1;
      stats.lastBroadcastAt = now;
    }

    return delivered;
  }

  /**
   * Broadcasts real ATM / 1-step ITM option premium sweeps exclusively to
   * subscribers that opted in via `?includeAtm=1`.
   *
   * @param {Readonly<Record<string, Record<string, unknown>>>} premiums
   * @param {number} [at]
   * @returns {number}
   */
  function broadcastAtmPremiums(premiums, at = Date.now()) {
    if (destroyed || clients.size === 0 || !isPlainObject(premiums)) {
      return 0;
    }

    const keys = Object.keys(premiums);
    if (keys.length === 0) {
      return 0;
    }

    /** @type {Buffer | null} */
    let fullFrameBuf = null;
    let delivered = 0;

    for (const client of [...clients]) {
      if (client.closed || !client.includeAtm) {
        continue;
      }

      if (client.symbolSet === null) {
        if (!fullFrameBuf) {
          fullFrameBuf = Buffer.from(
            formatSseFrame({
              event: 'atm',
              data: {
                schema: 1,
                at: Math.round(at),
                count: keys.length,
                atmPremiums: premiums,
              },
            }),
            'utf8'
          );
        }
        if (writeFrame(client, fullFrameBuf, { critical: false })) {
          delivered += 1;
        }
      } else {
        const selected = filterRecordMap(premiums, client.symbolSet);
        if (selected.count === 0) {
          continue;
        }
        const filteredBuf = Buffer.from(
          formatSseFrame({
            event: 'atm',
            data: {
              schema: 1,
              at: Math.round(at),
              count: selected.count,
              atmPremiums: selected.data,
            },
          }),
          'utf8'
        );
        if (writeFrame(client, filteredBuf, { critical: false })) {
          delivered += 1;
        }
      }
    }

    if (delivered > 0) {
      stats.framesBroadcast += 1;
      stats.lastBroadcastAt = Date.now();
    }

    return delivered;
  }

  /**
   * Broadcasts one control/status event (WS reconnect, session rollover, or
   * daily F&O catalogue rotation) across all connected SSE clients.
   *
   * @param {Record<string, unknown>} statusPayload
   * @returns {number}
   */
  function broadcastStatus(statusPayload) {
    if (destroyed || clients.size === 0 || !isPlainObject(statusPayload)) {
      return 0;
    }

    const now = Date.now();
    const dateKey =
      typeof statusPayload.date === 'string' ? statusPayload.date : getIstDateKey(now);
    const frameBuf = Buffer.from(
      formatSseFrame({
        event: 'status',
        data: {
          ...statusPayload,
          epoch: resolveStreamEpoch(dateKey),
          at: typeof statusPayload.at === 'number' ? statusPayload.at : now,
          date: dateKey,
          marketOpen:
            typeof statusPayload.marketOpen === 'boolean'
              ? statusPayload.marketOpen
              : isIstMarketSession(now),
        },
      }),
      'utf8'
    );

    let delivered = 0;
    for (const client of [...clients]) {
      if (writeFrame(client, frameBuf, { critical: true })) {
        delivered += 1;
      }
    }

    if (delivered > 0) {
      stats.framesBroadcast += 1;
      stats.lastBroadcastAt = now;
    }

    return delivered;
  }

  // Periodic keepalive comment prevents Cloudflare / Render idle proxy timeouts.
  const heartbeatTimer = setInterval(() => {
    if (destroyed || clients.size === 0) {
      return;
    }

    const pingBuf = Buffer.from(`: ping ${Date.now()}\n\n`, 'utf8');
    let sent = 0;

    for (const client of [...clients]) {
      if (client.closed) {
        continue;
      }
      const res = client.res;
      if (res.destroyed || res.writableEnded) {
        removeClient(client, false);
        continue;
      }
      // Skip heartbeat when socket already awaits drain to avoid buffer growth.
      if (res.writableNeedDrain || (Number(res.writableLength) || 0) >= bufferedBytesLimit) {
        continue;
      }
      try {
        res.write(pingBuf);
        client.lastWriteAt = Date.now();
        sent += 1;
      } catch {
        removeClient(client, true);
      }
    }

    if (sent > 0) {
      stats.heartbeatPings += 1;
    }
  }, heartbeatIntervalMs);

  if (typeof heartbeatTimer.unref === 'function') {
    heartbeatTimer.unref();
  }

  /**
   * Returns current live SSE subscriber count (wired to ROUTES/STATUS.mjs).
   *
   * @returns {number}
   */
  function getClientCount() {
    return clients.size;
  }

  /**
   * Returns factual streaming, replay, epoch, and backpressure diagnostics.
   */
  function getStreamStats() {
    return {
      activeClients: clients.size,
      uniqueIps: clientsByIp.size,
      peakClients,
      maxClients: maxClientsCap,
      maxPerIp: maxPerIpCap,
      epoch: resolveStreamEpoch(),
      lastSeq: lastKnownSeq,
      heartbeatMs: heartbeatIntervalMs,
      maxBufferedBytes: bufferedBytesLimit,
      ...stats,
    };
  }

  /**
   * Drains active SSE subscribers cleanly on SIGINT/SIGTERM with an explicit
   * `event: shutdown` frame and clears the heartbeat interval.
   */
  function destroy() {
    if (destroyed) {
      return;
    }
    destroyed = true;
    clearInterval(heartbeatTimer);

    if (clients.size > 0) {
      const shutdownBuf = Buffer.from(
        formatSseFrame({
          event: 'shutdown',
          data: {
            reason: 'server-shutdown',
            at: Date.now(),
          },
        }),
        'utf8'
      );

      for (const client of [...clients]) {
        writeFrame(client, shutdownBuf, { critical: true });
        removeClient(client, true);
      }
    }

    clients.clear();
    clientsByIp.clear();
  }

  return {
    handleStream,
    broadcastSnapshot,
    broadcastTicks,
    broadcastAtmPremiums,
    broadcastStatus,
    getClientCount,
    getStreamStats,
    destroy,
  };
}
