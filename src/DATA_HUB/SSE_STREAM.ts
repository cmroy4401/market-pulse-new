// src/DATA_HUB/SSE_STREAM.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/SSE_STREAM.ts — STEP 01 (FILE 09/19)
 * DUAL-ENGINE SSE CLIENT, EPOCH CURSOR REPLAY, 60FPS COALESCER & WATCHDOG
 * ============================================================================
 *
 * Single Responsibility:
 *   Manage the live Server-Sent Events connection to `GET /api/stream` with
 *   exact backend parity to `server/ROUTES/STREAM.mjs`:
 *     - Dual-engine transport: primary `fetch()` + `ReadableStream` WHATWG
 *       SSE parser (exposes `: ping` keepalives, exact `400`/`429`/`503` +
 *       `Retry-After` headers, and sends `Last-Event-ID` HTTP headers) with
 *       automatic fallback to native `EventSource` (`?lastEventId=`).
 *     - Epoch-scoped cursor tracking (`<YYYYMMDD>-<bootToken>:<seq>`),
 *       sequence gap & server-restart detection (`gapReset: true`), and
 *       strictly ordered `snapshot` / `ticks` (`payload.ticks`) / `atm` /
 *       `status` / `shutdown` dispatch.
 *     - 60fps tick micro-coalescing buffer merging burst/replay frames by
 *       symbol before emitting to `MARKET_STORE`, with guaranteed flush
 *       before any `snapshot` so stale ticks never overwrite fresher state.
 *     - Heartbeat-aware adaptive stale watchdog (`25s` market-open / `60s`
 *       market-closed), status-aware exponential backoff, mobile
 *       `online`/`offline` + `visibilitychange` wake recovery, and automatic
 *       `catalogue-rotated` hook into `UNIVERSE_STORE.ts`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./API_CONFIG`, `./MARKET_TYPES`, `./QUOTES_API`,
 *              `./UNIVERSE_STORE`.
 *   - Exports: `SSE_STREAM_DEFAULTS`, `SseTransportMode`,
 *              `SseActiveTransport`, `SseStreamCursor`, `SseStreamOptions`,
 *              `NormalizedSseSnapshot`, `NormalizedSseTicks`,
 *              `NormalizedSseAtm`, `NormalizedSseStatus`,
 *              `NormalizedSseShutdown`, `SseStreamError`, `SseStreamStats`,
 *              `SseStreamHandlers`, `SseStreamClient`, `RawSseFrame`,
 *              `SseLineParserCallbacks`, `SseLineParser`, `parseSseEventId`,
 *              `formatSseEventId`, `createSseLineParser`, `createSseStream`,
 *              `marketStream`.
 *   - State:   Per-instance connection lifecycle state, active stream handle,
 *              epoch cursor, pending tick coalesce map, timers, listener set,
 *              and factual telemetry counters. Shared `marketStream` singleton
 *              is lazy (starts zero network traffic until `.connect()`).
 *
 * Connected Modules:
 *   - Imports: `./API_CONFIG`, `./MARKET_TYPES`, `./QUOTES_API`,
 *              `./UNIVERSE_STORE`
 *   - Used by: `MARKET_STORE.ts`, `DATA_HUB_COORDINATOR.ts`, `HEADER_SHELL/`,
 *              `PROFILE_PAGE/`, and downstream tabs via `@/DATA_HUB` barrel.
 * ============================================================================
 */

import {
  API_ENDPOINTS,
  API_HEADERS,
  API_TIMEOUTS,
  ApiUrlLengthError,
  SERVER_CADENCES,
  buildApiUrl,
  buildSafeHeaders,
  computeRetryDelayMs,
  extractServerResponseMeta,
  isAbortError,
} from './API_CONFIG';
import type { ApiQueryParams } from './API_CONFIG';
import type {
  ConnectionStatus,
  OptionLegSnapshot,
  Quote,
  SseConnectionState,
  SseShutdownEvent,
  SseStatusEvent,
} from './MARKET_TYPES';
import { isPlainRecord } from './MARKET_TYPES';
import {
  QUOTES_API_LIMITS,
  sanitizeAtmPremiumsMap,
  sanitizeQuotesMap,
} from './QUOTES_API';
import {
  handleUniverseSseEvent,
  resolveUniverseQuoteSymbol,
} from './UNIVERSE_STORE';

export type SseTransportMode = 'auto' | 'fetch' | 'eventsource';
export type SseActiveTransport = 'none' | 'fetch' | 'eventsource';

export interface SseStreamCursor {
  readonly eventId: string | null;
  readonly epoch: string | null;
  readonly seq: number;
}

export interface NormalizedSseSnapshot {
  readonly schema: 1;
  readonly mode: 'snapshot';
  readonly epoch: string | null;
  readonly at: number;
  readonly date: string;
  readonly revision: number;
  readonly seq: number;
  readonly marketOpen: boolean | null;
  readonly gapReset: boolean;
  readonly count: number;
  readonly quotes: Readonly<Record<string, Quote>>;
  readonly atmCount: number;
  readonly atmPremiums: Readonly<Record<string, OptionLegSnapshot>>;
  readonly droppedInvalidQuotes: number;
  readonly droppedInvalidAtm: number;
  readonly receivedAt: number;
}

export interface NormalizedSseTicks {
  readonly schema: 1;
  readonly epoch: string | null;
  readonly at: number;
  readonly seq: number | null;
  readonly replayed: boolean;
  readonly count: number;
  readonly coalescedFrames: number;
  readonly quotes: Readonly<Record<string, Quote>>;
  readonly droppedInvalidQuotes: number;
  readonly receivedAt: number;
}

export interface NormalizedSseAtm {
  readonly schema: 1;
  readonly at: number;
  readonly count: number;
  readonly atmPremiums: Readonly<Record<string, OptionLegSnapshot>>;
  readonly droppedInvalidAtm: number;
  readonly receivedAt: number;
}

export interface NormalizedSseStatus extends SseStatusEvent {
  readonly mode?: string;
  readonly code?: string;
  readonly epoch?: string | null;
  readonly synced?: boolean;
  readonly replayed?: number;
  readonly seq?: number | null;
  readonly date?: string;
  readonly marketOpen?: boolean;
  readonly receivedAt: number;
}

export interface NormalizedSseShutdown extends SseShutdownEvent {
  readonly receivedAt: number;
}

export interface SseStreamError {
  readonly code:
    | 'HTTP_ERROR'
    | 'CAPACITY_REACHED'
    | 'TOO_MANY_STREAMS'
    | 'NO_VALID_SYMBOLS'
    | 'SERVER_SHUTTING_DOWN'
    | 'SPA_HTML_FALLBACK'
    | 'STALE_TIMEOUT'
    | 'CONNECT_TIMEOUT'
    | 'NETWORK_ERROR'
    | 'EVENTSOURCE_ERROR'
    | 'UNSUPPORTED_RUNTIME'
    | 'URI_TOO_LONG'
    | 'STREAM_URL_ERROR';
  readonly message: string;
  readonly status: number | null;
  readonly serverCode: string | null;
  readonly retryable: boolean;
  readonly retryAfterMs: number | null;
  readonly at: number;
}

export interface SseStreamStats {
  readonly state: SseConnectionState;
  readonly activeTransport: SseActiveTransport;
  readonly url: string | null;
  readonly includeAtm: boolean;
  readonly subscribedSymbolsCount: number;
  readonly epoch: string | null;
  readonly lastSeq: number;
  readonly lastEventId: string | null;
  readonly marketOpen: boolean | null;
  readonly lastAvailabilityCode: string | null;
  readonly lastConnectionStatus: ConnectionStatus | null;
  readonly connectedAt: number | null;
  readonly lastEventAt: number | null;
  readonly lastPingAt: number | null;
  readonly reconnectCount: number;
  readonly consecutiveErrors: number;
  readonly serverRetryMs: number;
  readonly snapshotsReceived: number;
  readonly tickFramesReceived: number;
  readonly tickBatchesEmitted: number;
  readonly replayedFramesReceived: number;
  readonly atmFramesReceived: number;
  readonly statusFramesReceived: number;
  readonly pingsReceived: number;
  readonly gapResetsCount: number;
  readonly sequenceJumpsDetected: number;
  readonly droppedInvalidQuotes: number;
  readonly droppedInvalidAtm: number;
  readonly parseErrorsCount: number;
}

export interface SseStreamHandlers {
  readonly onStateChange?: (
    nextState: SseConnectionState,
    prevState: SseConnectionState
  ) => void;
  readonly onSnapshot?: (snapshot: NormalizedSseSnapshot) => void;
  readonly onTicks?: (ticks: NormalizedSseTicks) => void;
  readonly onAtm?: (atm: NormalizedSseAtm) => void;
  readonly onStatus?: (status: NormalizedSseStatus) => void;
  readonly onShutdown?: (shutdown: NormalizedSseShutdown) => void;
  readonly onPing?: (at: number, rawComment: string) => void;
  readonly onGapDetected?: (info: {
    readonly expectedSeq: number;
    readonly actualSeq: number;
    readonly epoch: string | null;
  }) => void;
  readonly onError?: (error: SseStreamError) => void;
}

export interface SseStreamOptions {
  /** Optional base URL override (defaults to `API_BASE_URL`). */
  readonly baseUrl?: string;
  /** Optional `?symbols=` subscription filter (max 100 canonical symbols). */
  readonly symbols?: readonly string[] | null;
  /** Opt-in to real ATM / 1-step ITM option premium sweeps (`?includeAtm=1`). */
  readonly includeAtm?: boolean;
  /** Transport selection: `'auto'` (fetch stream -> EventSource), `'fetch'`, or `'eventsource'`. */
  readonly transport?: SseTransportMode;
  /** Tick micro-coalescing window in ms (`0` = immediate; default `16` ms / 60fps). */
  readonly frameCoalesceMs?: number;
  /** Stale watchdog threshold while market is open (default `25_000` ms). */
  readonly watchdogOpenMs?: number;
  /** Stale watchdog threshold while market is closed (default `60_000` ms). */
  readonly watchdogClosedMs?: number;
  /** Initial connection handshake timeout in ms (default `15_000` ms). */
  readonly connectTimeoutMs?: number;
  /** Base reconnect delay in ms (default `3_000` ms matching server `retry: 3000`). */
  readonly baseReconnectMs?: number;
  /** Max reconnect delay cap in ms (default `30_000` ms). */
  readonly maxReconnectMs?: number;
  /** Automatically trigger `handleUniverseSseEvent()` on catalogue rotation status frames (default `true`). */
  readonly autoSyncUniverse?: boolean;
  /** Attach browser `online`/`offline` and `visibilitychange` auto-recovery listeners (default `true`). */
  readonly autoLifecycle?: boolean;
  /** Injectable `fetch` implementation for testing or custom runtimes. */
  readonly fetchImpl?: typeof fetch;
  /** Injectable `EventSource` constructor for testing. */
  readonly eventSourceCtor?: typeof EventSource;
  /** Injectable clock for deterministic tests. */
  readonly now?: () => number;
}

export interface SseStreamClient {
  connect: () => void;
  disconnect: () => void;
  reconnect: (options?: { readonly resetCursor?: boolean }) => void;
  setSymbols: (symbols: readonly string[] | null) => void;
  setIncludeAtm: (includeAtm: boolean) => void;
  subscribe: (handlers: SseStreamHandlers) => () => void;
  getState: () => SseConnectionState;
  getCursor: () => Readonly<SseStreamCursor>;
  getStats: () => Readonly<SseStreamStats>;
  destroy: () => void;
}

export interface RawSseFrame {
  readonly event: string;
  readonly data: string;
  readonly id: string | null;
}

export interface SseLineParserCallbacks {
  readonly onFrame: (frame: RawSseFrame) => void;
  readonly onComment?: (comment: string) => void;
  readonly onRetry?: (retryMs: number) => void;
  readonly onId?: (id: string) => void;
}

export interface SseLineParser {
  feedChunk: (chunk: Uint8Array) => void;
  feedText: (text: string) => void;
  flush: () => void;
  reset: () => void;
}

/** Canonical SSE client defaults synchronized with `server/ROUTES/STREAM.mjs`. */
export const SSE_STREAM_DEFAULTS = Object.freeze({
  SERVER_RETRY_MS: 3_000,
  MAX_RECONNECT_MS: 30_000,
  CONNECT_TIMEOUT_MS: API_TIMEOUTS.SSE_CONNECT,
  WATCHDOG_OPEN_MS: SERVER_CADENCES.SSE_WATCHDOG_OPEN_MS,
  WATCHDOG_CLOSED_MS: SERVER_CADENCES.SSE_WATCHDOG_CLOSED_MS,
  WATCHDOG_CHECK_INTERVAL_MS: 5_000,
  FRAME_COALESCE_MS: 16,
  EVENTSOURCE_MIN_OPEN_WATCHDOG_MS: 45_000,
  EVENTSOURCE_MIN_CLOSED_WATCHDOG_MS: 120_000,
} as const);

const EPOCH_SEQ_RE = /^([a-zA-Z0-9._-]{1,32}):(\d+)$/;
const PLAIN_SEQ_RE = /^\d+$/;

/**
 * Parses an epoch-scoped (`<YYYYMMDD>-<bootToken>:<seq>`) or plain integer
 * SSE `id:` field into a structured cursor, returning `null` if invalid.
 */
export function parseSseEventId(
  rawId: string | null | undefined
): { readonly epoch: string | null; readonly seq: number } | null {
  if (typeof rawId !== 'string') {
    return null;
  }
  const trimmed = rawId.trim();
  if (!trimmed) {
    return null;
  }

  const epochMatch = EPOCH_SEQ_RE.exec(trimmed);
  if (epochMatch) {
    const seq = Number(epochMatch[2]);
    if (Number.isSafeInteger(seq) && seq >= 0) {
      return { epoch: epochMatch[1] ?? null, seq };
    }
    return null;
  }

  if (PLAIN_SEQ_RE.test(trimmed)) {
    const seq = Number(trimmed);
    if (Number.isSafeInteger(seq) && seq >= 0) {
      return { epoch: null, seq };
    }
  }

  return null;
}

/**
 * Formats an epoch-scoped SSE cursor string (`<epoch>:<seq>`) when `seq > 0`.
 */
export function formatSseEventId(
  epoch: string | null,
  seq: number
): string | null {
  if (!Number.isSafeInteger(seq) || seq <= 0) {
    return null;
  }
  const cleanEpoch = typeof epoch === 'string' ? epoch.trim() : '';
  return cleanEpoch ? `${cleanEpoch}:${seq}` : String(seq);
}

/**
 * Spec-compliant WHATWG Server-Sent Events incremental parser handling
 * arbitrary UTF-8 chunk splits, CRLF/LF/CR newlines, comment heartbeats
 * (`: ping ...`), standalone `retry:` frames, and multi-line `data:` blocks.
 */
export function createSseLineParser(
  callbacks: SseLineParserCallbacks
): SseLineParser {
  const decoder =
    typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;

  let lineBuffer = '';
  let eventName = '';
  let dataLines: string[] = [];
  let frameId: string | null = null;
  let sawLeadingBom = false;

  function dispatchPendingFrame(): void {
    if (dataLines.length === 0) {
      eventName = '';
      return;
    }
    const frame: RawSseFrame = {
      event: eventName || 'message',
      data: dataLines.join('\n'),
      id: frameId,
    };
    eventName = '';
    dataLines = [];
    callbacks.onFrame(frame);
  }

  function processLine(rawLine: string): void {
    let line = rawLine;
    if (!sawLeadingBom) {
      sawLeadingBom = true;
      if (line.charCodeAt(0) === 0xfeff) {
        line = line.slice(1);
      }
    }

    if (line.length === 0) {
      dispatchPendingFrame();
      return;
    }

    // Comment / heartbeat line (e.g. `: ping 173514...`)
    if (line.charCodeAt(0) === 58) {
      callbacks.onComment?.(line.slice(1).trim());
      return;
    }

    const colonIdx = line.indexOf(':');
    let field: string;
    let value: string;

    if (colonIdx === -1) {
      field = line;
      value = '';
    } else {
      field = line.slice(0, colonIdx);
      value = line.slice(colonIdx + 1);
      if (value.charCodeAt(0) === 32) {
        value = value.slice(1);
      }
    }

    if (field === 'data') {
      dataLines.push(value);
    } else if (field === 'event') {
      eventName = value;
    } else if (field === 'id') {
      if (!value.includes('\0')) {
        frameId = value;
        callbacks.onId?.(value);
      }
    } else if (field === 'retry') {
      if (/^\d+$/.test(value)) {
        const ms = Number(value);
        if (Number.isSafeInteger(ms) && ms >= 500) {
          callbacks.onRetry?.(ms);
        }
      }
    }
  }

  function feedText(text: string): void {
    if (!text) {
      return;
    }
    const normalized = (lineBuffer + text)
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n');

    let start = 0;
    let nlIdx = normalized.indexOf('\n', start);
    while (nlIdx !== -1) {
      processLine(normalized.slice(start, nlIdx));
      start = nlIdx + 1;
      nlIdx = normalized.indexOf('\n', start);
    }
    lineBuffer = normalized.slice(start);
  }

  function feedChunk(chunk: Uint8Array): void {
    if (!chunk || chunk.byteLength === 0) {
      return;
    }
    if (decoder) {
      feedText(decoder.decode(chunk, { stream: true }));
      return;
    }
    let fallback = '';
    for (let i = 0; i < chunk.byteLength; i += 1) {
      fallback += String.fromCharCode(chunk[i] ?? 0);
    }
    feedText(fallback);
  }

  function flush(): void {
    if (decoder) {
      const tail = decoder.decode();
      if (tail) {
        feedText(tail);
      }
    }
    if (lineBuffer.length > 0) {
      processLine(lineBuffer);
      lineBuffer = '';
    }
    dispatchPendingFrame();
  }

  function reset(): void {
    lineBuffer = '';
    eventName = '';
    dataLines = [];
    frameId = null;
    sawLeadingBom = false;
  }

  return {
    feedChunk,
    feedText,
    flush,
    reset,
  };
}
const NON_RETRYABLE_STREAM_CODES: ReadonlySet<string> = new Set([
  'NO_VALID_SYMBOLS',
  'METHOD_NOT_ALLOWED',
  'CORS_FORBIDDEN',
  'UNAUTHORIZED',
  'FORBIDDEN',
]);

interface PendingTicksBucket {
  quotes: Record<string, Quote>;
  latestEpoch: string | null;
  latestAt: number;
  latestSeq: number | null;
  anyReplayed: boolean;
  coalescedFrames: number;
  droppedInvalidQuotes: number;
  receivedAt: number;
}

function normalizeSubscribedSymbols(
  rawSymbols: readonly string[] | null | undefined
): readonly string[] | null {
  if (!rawSymbols || rawSymbols.length === 0) {
    return null;
  }

  const unique = new Set<string>();
  for (const raw of rawSymbols) {
    const clean = typeof raw === 'string' ? raw.trim() : '';
    if (!clean) {
      continue;
    }
    const resolved =
      resolveUniverseQuoteSymbol(clean) ?? clean.toUpperCase();
    if (resolved) {
      unique.add(resolved);
    }
  }

  if (unique.size === 0) {
    return null;
  }

  const sorted = [...unique]
    .sort((a, b) => a.localeCompare(b))
    .slice(0, QUOTES_API_LIMITS.MAX_SYMBOLS_PER_REQUEST);
  return Object.freeze(sorted);
}

function areSymbolListsEqual(
  a: readonly string[] | null,
  b: readonly string[] | null
): boolean {
  if (a === b) {
    return true;
  }
  if (!a || !b || a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function parseJsonObjectSafe(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed || trimmed[0] !== '{') {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return isPlainRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function readOptionalFiniteInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.floor(value)
    : null;
}

function readOptionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : null;
}

/**
 * Creates a resilient, dual-engine SSE client wired to `GET /api/stream`
 * (`server/ROUTES/STREAM.mjs`) with epoch-scoped `Last-Event-ID` replay,
 * 60fps tick micro-coalescing, heartbeat-aware stale watchdog, and mobile
 * offline/visibility wake recovery.
 */
export function createSseStream(
  options?: SseStreamOptions
): SseStreamClient {
  const baseUrl = options?.baseUrl;
  const transportMode: SseTransportMode = options?.transport ?? 'auto';
  const frameCoalesceMs = Math.max(
    0,
    Math.min(
      250,
      Math.floor(options?.frameCoalesceMs ?? SSE_STREAM_DEFAULTS.FRAME_COALESCE_MS)
    )
  );
  const watchdogOpenMs = Math.max(
    5_000,
    Math.floor(options?.watchdogOpenMs ?? SSE_STREAM_DEFAULTS.WATCHDOG_OPEN_MS)
  );
  const watchdogClosedMs = Math.max(
    15_000,
    Math.floor(options?.watchdogClosedMs ?? SSE_STREAM_DEFAULTS.WATCHDOG_CLOSED_MS)
  );
  const connectTimeoutMs = Math.max(
    3_000,
    Math.floor(options?.connectTimeoutMs ?? SSE_STREAM_DEFAULTS.CONNECT_TIMEOUT_MS)
  );
  const baseReconnectMs = Math.max(
    500,
    Math.floor(options?.baseReconnectMs ?? SSE_STREAM_DEFAULTS.SERVER_RETRY_MS)
  );
  const maxReconnectMs = Math.max(
    baseReconnectMs,
    Math.floor(options?.maxReconnectMs ?? SSE_STREAM_DEFAULTS.MAX_RECONNECT_MS)
  );
  const autoSyncUniverse = options?.autoSyncUniverse !== false;
  const autoLifecycle = options?.autoLifecycle !== false;
  const now = options?.now ?? Date.now;

  let subscribedSymbols: readonly string[] | null = normalizeSubscribedSymbols(
    options?.symbols
  );
  let includeAtm = Boolean(options?.includeAtm);

  let state: SseConnectionState = 'idle';
  let activeTransport: SseActiveTransport = 'none';
  let activeUrl: string | null = null;
  let shouldBeConnected = false;
  let destroyed = false;
  let lifecycleBound = false;
  let connectionAttemptToken = 0;

  let cursorEpoch: string | null = null;
  let cursorSeq = 0;
  let cursorEventId: string | null = null;
  let serverRetryMs = baseReconnectMs;
  let marketOpen: boolean | null = null;
  let lastAvailabilityCode: string | null = null;
  let lastConnectionStatus: ConnectionStatus | null = null;

  let connectedAt: number | null = null;
  let lastEventAt: number | null = null;
  let lastPingAt: number | null = null;
  let reconnectCount = 0;
  let consecutiveErrors = 0;

  const counters = {
    snapshotsReceived: 0,
    tickFramesReceived: 0,
    tickBatchesEmitted: 0,
    replayedFramesReceived: 0,
    atmFramesReceived: 0,
    statusFramesReceived: 0,
    pingsReceived: 0,
    gapResetsCount: 0,
    sequenceJumpsDetected: 0,
    droppedInvalidQuotes: 0,
    droppedInvalidAtm: 0,
    parseErrorsCount: 0,
  };

  let fetchController: AbortController | null = null;
  let eventSourceInstance: EventSource | null = null;
  let connectTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  let reconnectTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  let watchdogTimer: ReturnType<typeof globalThis.setInterval> | null = null;

  let pendingTicks: PendingTicksBucket | null = null;
  let coalesceTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  let coalesceRafId: number | null = null;

  const subscribers = new Set<SseStreamHandlers>();

  function emitState(nextState: SseConnectionState): void {
    if (nextState === state) {
      return;
    }
    const prev = state;
    state = nextState;
    for (const h of subscribers) {
      try {
        h.onStateChange?.(nextState, prev);
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  function emitError(error: SseStreamError): void {
    for (const h of subscribers) {
      try {
        h.onError?.(error);
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  function clearConnectTimer(): void {
    if (connectTimer !== null) {
      globalThis.clearTimeout(connectTimer);
      connectTimer = null;
    }
  }

  function clearReconnectTimer(): void {
    if (reconnectTimer !== null) {
      globalThis.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function clearWatchdogTimer(): void {
    if (watchdogTimer !== null) {
      globalThis.clearInterval(watchdogTimer);
      watchdogTimer = null;
    }
  }

  function clearCoalesceTimers(): void {
    if (coalesceTimer !== null) {
      globalThis.clearTimeout(coalesceTimer);
      coalesceTimer = null;
    }
    if (
      coalesceRafId !== null &&
      typeof globalThis.cancelAnimationFrame === 'function'
    ) {
      globalThis.cancelAnimationFrame(coalesceRafId);
      coalesceRafId = null;
    }
  }

  function flushPendingTicks(): void {
    clearCoalesceTimers();
    const bucket = pendingTicks;
    if (!bucket) {
      return;
    }
    pendingTicks = null;

    const count = Object.keys(bucket.quotes).length;
    if (count === 0) {
      return;
    }

    counters.tickBatchesEmitted += 1;
    const payload: NormalizedSseTicks = {
      schema: 1,
      epoch: bucket.latestEpoch,
      at: bucket.latestAt,
      seq: bucket.latestSeq,
      replayed: bucket.anyReplayed,
      count,
      coalescedFrames: bucket.coalescedFrames,
      quotes: bucket.quotes,
      droppedInvalidQuotes: bucket.droppedInvalidQuotes,
      receivedAt: bucket.receivedAt,
    };

    for (const h of subscribers) {
      try {
        h.onTicks?.(payload);
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  function scheduleTicksFlush(): void {
    if (frameCoalesceMs <= 0) {
      flushPendingTicks();
      return;
    }
    if (coalesceTimer !== null || coalesceRafId !== null) {
      return;
    }

    if (
      frameCoalesceMs <= 16 &&
      typeof globalThis.requestAnimationFrame === 'function' &&
      (typeof document === 'undefined' || document.visibilityState !== 'hidden')
    ) {
      coalesceRafId = globalThis.requestAnimationFrame(() => {
        coalesceRafId = null;
        flushPendingTicks();
      });
      return;
    }

    coalesceTimer = globalThis.setTimeout(() => {
      coalesceTimer = null;
      flushPendingTicks();
    }, frameCoalesceMs);
  }

  function resetCursor(): void {
    cursorEpoch = null;
    cursorSeq = 0;
    cursorEventId = null;
  }

  function updateCursorFromFrame(
    frameId: string | null,
    payloadEpoch: string | null,
    payloadSeq: number | null,
    options?: { readonly isSnapshot?: boolean; readonly gapReset?: boolean }
  ): void {
    const parsedId = parseSseEventId(frameId);
    const nextEpoch = payloadEpoch ?? parsedId?.epoch ?? cursorEpoch;
    const nextSeq =
      payloadSeq !== null && payloadSeq >= 0
        ? payloadSeq
        : parsedId !== null
          ? parsedId.seq
          : null;

    const epochChanged =
      cursorEpoch !== null && nextEpoch !== null && nextEpoch !== cursorEpoch;

    if (epochChanged || options?.gapReset) {
      cursorEpoch = nextEpoch;
      cursorSeq = nextSeq ?? 0;
      cursorEventId =
        frameId ?? formatSseEventId(cursorEpoch, cursorSeq);
      return;
    }

    // Detect non-contiguous live sequence jump on delta tick frames.
    if (
      !options?.isSnapshot &&
      nextSeq !== null &&
      nextSeq > 0 &&
      cursorSeq > 0 &&
      nextSeq > cursorSeq + 1
    ) {
      counters.sequenceJumpsDetected += 1;
      for (const h of subscribers) {
        try {
          h.onGapDetected?.({
            expectedSeq: cursorSeq + 1,
            actualSeq: nextSeq,
            epoch: nextEpoch,
          });
        } catch {
          // Isolate subscriber errors.
        }
      }
    }

    if (nextEpoch !== null) {
      cursorEpoch = nextEpoch;
    }
    if (nextSeq !== null && nextSeq >= cursorSeq) {
      cursorSeq = nextSeq;
    }

    if (frameId && frameId.trim().length > 0) {
      cursorEventId = frameId.trim();
    } else if (cursorSeq > 0) {
      cursorEventId = formatSseEventId(cursorEpoch, cursorSeq);
    }
  }

  function markLiveness(ts: number): void {
    lastEventAt = ts;
    if (state === 'stale') {
      emitState('open');
    }
  }

  function handleSnapshotEvent(
    raw: Record<string, unknown>,
    frameId: string | null,
    receivedAt: number
  ): void {
    // Flush any older pending ticks strictly before delivering a fresher snapshot.
    flushPendingTicks();

    const epoch = readOptionalString(raw.epoch);
    const seq = Math.max(0, readOptionalFiniteInt(raw.seq) ?? 0);
    const gapReset = Boolean(raw.gapReset);
    if (gapReset) {
      counters.gapResetsCount += 1;
    }

    if (typeof raw.marketOpen === 'boolean') {
      marketOpen = raw.marketOpen;
    }
    lastAvailabilityCode = null;
    lastConnectionStatus = 'live';

    updateCursorFromFrame(frameId, epoch, seq, {
      isSnapshot: true,
      gapReset,
    });

    const sanitizedQuotes = sanitizeQuotesMap(raw.quotes, receivedAt);
    const sanitizedAtm = sanitizeAtmPremiumsMap(raw.atmPremiums);

    counters.snapshotsReceived += 1;
    counters.droppedInvalidQuotes += sanitizedQuotes.droppedInvalid;
    counters.droppedInvalidAtm += sanitizedAtm.droppedInvalid;

    const snapshot: NormalizedSseSnapshot = {
      schema: 1,
      mode: 'snapshot',
      epoch: cursorEpoch,
      at: readOptionalFiniteInt(raw.at) ?? receivedAt,
      date: typeof raw.date === 'string' ? raw.date : '',
      revision: Math.max(0, readOptionalFiniteInt(raw.revision) ?? 0),
      seq,
      marketOpen,
      gapReset,
      count: sanitizedQuotes.count,
      quotes: sanitizedQuotes.quotes,
      atmCount: sanitizedAtm.count,
      atmPremiums: sanitizedAtm.atmPremiums,
      droppedInvalidQuotes: sanitizedQuotes.droppedInvalid,
      droppedInvalidAtm: sanitizedAtm.droppedInvalid,
      receivedAt,
    };

    for (const h of subscribers) {
      try {
        h.onSnapshot?.(snapshot);
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  function handleTicksEvent(
    raw: Record<string, unknown>,
    frameId: string | null,
    receivedAt: number
  ): void {
    const epoch = readOptionalString(raw.epoch);
    const seq = readOptionalFiniteInt(raw.seq);
    const replayed = Boolean(raw.replayed);

    updateCursorFromFrame(frameId, epoch, seq);

    // Server emits `payload.ticks` (see server/ROUTES/STREAM.mjs); fallback `payload.quotes`.
    const wireQuotes = isPlainRecord(raw.ticks)
      ? raw.ticks
      : isPlainRecord(raw.quotes)
        ? raw.quotes
        : null;

    const sanitized = sanitizeQuotesMap(wireQuotes, receivedAt);

    counters.tickFramesReceived += 1;
    if (replayed) {
      counters.replayedFramesReceived += 1;
    }
    counters.droppedInvalidQuotes += sanitized.droppedInvalid;

    if (sanitized.count === 0) {
      return;
    }

    lastAvailabilityCode = null;
    lastConnectionStatus = 'live';

    const at = readOptionalFiniteInt(raw.at) ?? receivedAt;

    if (!pendingTicks) {
      pendingTicks = {
        quotes: { ...sanitized.quotes },
        latestEpoch: cursorEpoch,
        latestAt: at,
        latestSeq: seq,
        anyReplayed: replayed,
        coalescedFrames: 1,
        droppedInvalidQuotes: sanitized.droppedInvalid,
        receivedAt,
      };
    } else {
      Object.assign(pendingTicks.quotes, sanitized.quotes);
      pendingTicks.latestEpoch = cursorEpoch;
      if (at >= pendingTicks.latestAt) {
        pendingTicks.latestAt = at;
      }
      if (
        seq !== null &&
        (pendingTicks.latestSeq === null || seq >= pendingTicks.latestSeq)
      ) {
        pendingTicks.latestSeq = seq;
      }
      pendingTicks.anyReplayed = pendingTicks.anyReplayed || replayed;
      pendingTicks.coalescedFrames += 1;
      pendingTicks.droppedInvalidQuotes += sanitized.droppedInvalid;
      pendingTicks.receivedAt = receivedAt;
    }

    scheduleTicksFlush();
  }

  function handleAtmEvent(
    raw: Record<string, unknown>,
    receivedAt: number
  ): void {
    const sanitized = sanitizeAtmPremiumsMap(raw.atmPremiums);
    counters.atmFramesReceived += 1;
    counters.droppedInvalidAtm += sanitized.droppedInvalid;

    if (sanitized.count === 0) {
      return;
    }

    const payload: NormalizedSseAtm = {
      schema: 1,
      at: readOptionalFiniteInt(raw.at) ?? receivedAt,
      count: sanitized.count,
      atmPremiums: sanitized.atmPremiums,
      droppedInvalidAtm: sanitized.droppedInvalid,
      receivedAt,
    };

    for (const h of subscribers) {
      try {
        h.onAtm?.(payload);
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  function handleStatusEvent(
    raw: Record<string, unknown>,
    frameId: string | null,
    receivedAt: number
  ): void {
    counters.statusFramesReceived += 1;

    const epoch = readOptionalString(raw.epoch);
    const seq = readOptionalFiniteInt(raw.seq);
    if (seq !== null) {
      updateCursorFromFrame(frameId, epoch, seq);
    } else if (epoch) {
      if (cursorEpoch !== null && epoch !== cursorEpoch) {
        cursorEpoch = epoch;
        cursorSeq = 0;
        cursorEventId = formatSseEventId(epoch, 0);
      } else if (cursorEpoch === null) {
        cursorEpoch = epoch;
      }
    }

    if (typeof raw.marketOpen === 'boolean') {
      marketOpen = raw.marketOpen;
    }

    const code = readOptionalString(raw.code);
    if (code) {
      lastAvailabilityCode = code;
    } else if (raw.mode === 'replay' && raw.synced === true) {
      lastAvailabilityCode = null;
    }

    const connStatus = readOptionalString(
      raw.connectionStatus
    ) as ConnectionStatus | null;
    if (connStatus) {
      lastConnectionStatus = connStatus;
    }

    const statusPayload: NormalizedSseStatus = {
      event: readOptionalString(raw.event) ?? undefined,
      mode: readOptionalString(raw.mode) ?? undefined,
      code: code ?? undefined,
      message: readOptionalString(raw.message) ?? undefined,
      epoch: cursorEpoch,
      synced: typeof raw.synced === 'boolean' ? raw.synced : undefined,
      replayed: readOptionalFiniteInt(raw.replayed) ?? undefined,
      seq: seq ?? undefined,
      date: typeof raw.date === 'string' ? raw.date : undefined,
      marketOpen: typeof raw.marketOpen === 'boolean' ? raw.marketOpen : undefined,
      at: readOptionalFiniteInt(raw.at) ?? receivedAt,
      connectionStatus: connStatus ?? undefined,
      isFeedStale:
        typeof raw.isFeedStale === 'boolean' ? raw.isFeedStale : undefined,
      structural:
        typeof raw.structural === 'boolean' ? raw.structural : undefined,
      revision: readOptionalFiniteInt(raw.revision),
      totalUniqueSpotCount:
        readOptionalFiniteInt(raw.totalUniqueSpotCount) ?? undefined,
      receivedAt,
    };

    if (autoSyncUniverse) {
      try {
        const syncPromise = handleUniverseSseEvent(statusPayload);
        if (syncPromise) {
          void syncPromise.catch(() => {
            // Universe sync errors are stored inside UNIVERSE_STORE snapshot.
          });
        }
      } catch {
        // Keep SSE stream insulated from universe sync errors.
      }
    }

    for (const h of subscribers) {
      try {
        h.onStatus?.(statusPayload);
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  function handleShutdownEvent(
    raw: Record<string, unknown>,
    receivedAt: number,
    onGracefulDrain: (retryDelayMs: number) => void
  ): void {
    flushPendingTicks();
    resetCursor();
    lastConnectionStatus = 'shutting-down';

    const retryAfter = readOptionalFiniteInt(raw.retryAfterMs);
    const shutdownPayload: NormalizedSseShutdown = {
      reason: readOptionalString(raw.reason) ?? 'server-shutdown',
      retryAfterMs: retryAfter ?? undefined,
      at: readOptionalFiniteInt(raw.at) ?? receivedAt,
      receivedAt,
    };

    for (const h of subscribers) {
      try {
        h.onShutdown?.(shutdownPayload);
      } catch {
        // Isolate subscriber errors.
      }
    }

    onGracefulDrain(retryAfter ?? serverRetryMs);
  }
  function teardownActiveTransport(invalidateAttempt = true): void {
    if (invalidateAttempt) {
      connectionAttemptToken += 1;
    }
    clearConnectTimer();
    clearWatchdogTimer();

    if (fetchController) {
      try {
        fetchController.abort();
      } catch {
        // Ignore abort cleanup errors.
      }
      fetchController = null;
    }

    if (eventSourceInstance) {
      try {
        eventSourceInstance.close();
      } catch {
        // Ignore close errors.
      }
      eventSourceInstance = null;
    }

    activeTransport = 'none';
  }

  function buildStreamUrl(includeQueryCursor: boolean): string {
    const query: Record<string, string | number | undefined> = {};

    if (subscribedSymbols && subscribedSymbols.length > 0) {
      query.symbols = subscribedSymbols.join(',');
    }
    if (includeAtm) {
      query.includeAtm = 1;
    }
    if (includeQueryCursor && cursorEventId) {
      query.lastEventId = cursorEventId;
    }

    return buildApiUrl(API_ENDPOINTS.STREAM, query as ApiQueryParams, {
      baseUrl,
    });
  }

  function getActiveWatchdogThresholdMs(): number {
    const isClosed = marketOpen === false;
    const baseMs = isClosed ? watchdogClosedMs : watchdogOpenMs;
    if (activeTransport === 'eventsource') {
      // Native EventSource hides `: ping` comments; widen threshold to prevent false drops.
      return Math.max(
        baseMs,
        isClosed
          ? SSE_STREAM_DEFAULTS.EVENTSOURCE_MIN_CLOSED_WATCHDOG_MS
          : SSE_STREAM_DEFAULTS.EVENTSOURCE_MIN_OPEN_WATCHDOG_MS
      );
    }
    return baseMs;
  }

  function startWatchdog(token: number): void {
    clearWatchdogTimer();
    watchdogTimer = globalThis.setInterval(() => {
      if (
        destroyed ||
        !shouldBeConnected ||
        token !== connectionAttemptToken ||
        (state !== 'open' && state !== 'stale')
      ) {
        return;
      }

      const referenceTs = lastEventAt ?? connectedAt;
      if (referenceTs === null) {
        return;
      }

      const thresholdMs = getActiveWatchdogThresholdMs();
      const silentForMs = now() - referenceTs;

      if (silentForMs >= thresholdMs * 1.5) {
        emitError({
          code: 'STALE_TIMEOUT',
          message: `SSE stream silent for ${silentForMs}ms (threshold ${thresholdMs}ms); reconnecting.`,
          status: null,
          serverCode: null,
          retryable: true,
          retryAfterMs: null,
          at: now(),
        });
        teardownActiveTransport();
        scheduleReconnect(serverRetryMs);
      } else if (silentForMs >= thresholdMs && state === 'open') {
        emitState('stale');
      }
    }, SSE_STREAM_DEFAULTS.WATCHDOG_CHECK_INTERVAL_MS);
  }

  function isBrowserOffline(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      typeof navigator.onLine === 'boolean' &&
      navigator.onLine === false
    );
  }

  function scheduleReconnect(hintDelayMs?: number | null): void {
    if (destroyed || !shouldBeConnected) {
      return;
    }
    clearReconnectTimer();

    if (isBrowserOffline()) {
      emitState('reconnecting');
      return;
    }

    consecutiveErrors += 1;
    reconnectCount += 1;
    emitState('reconnecting');

    const delayMs = computeRetryDelayMs(consecutiveErrors, {
      baseDelayMs: Math.max(baseReconnectMs, serverRetryMs),
      maxDelayMs: maxReconnectMs,
      retryAfterMs: hintDelayMs ?? null,
    });

    reconnectTimer = globalThis.setTimeout(() => {
      reconnectTimer = null;
      if (!destroyed && shouldBeConnected) {
        openConnection();
      }
    }, delayMs);
  }

  function dispatchParsedFrame(
    eventType: string,
    rawData: string,
    frameId: string | null,
    token: number
  ): void {
    if (destroyed || token !== connectionAttemptToken) {
      return;
    }

    const ts = now();
    markLiveness(ts);

    const parsed = parseJsonObjectSafe(rawData);
    if (!parsed) {
      counters.parseErrorsCount += 1;
      return;
    }

    if (eventType === 'snapshot') {
      handleSnapshotEvent(parsed, frameId, ts);
    } else if (eventType === 'ticks') {
      handleTicksEvent(parsed, frameId, ts);
    } else if (eventType === 'atm') {
      handleAtmEvent(parsed, ts);
    } else if (eventType === 'status') {
      handleStatusEvent(parsed, frameId, ts);
    } else if (eventType === 'shutdown') {
      handleShutdownEvent(parsed, ts, (retryDelayMs) => {
        if (token !== connectionAttemptToken) {
          return;
        }
        teardownActiveTransport();
        scheduleReconnect(retryDelayMs);
      });
    }
  }

  function canUseFetchStreaming(): boolean {
    const fetchFn = options?.fetchImpl ?? globalThis.fetch;
    return (
      typeof fetchFn === 'function' &&
      typeof AbortController === 'function' &&
      typeof ReadableStream !== 'undefined'
    );
  }

  function openFetchStream(token: number): void {
    const fetchFn = options?.fetchImpl ?? globalThis.fetch.bind(globalThis);
    const controller = new AbortController();
    fetchController = controller;
    activeTransport = 'fetch';

    let url: string;
    try {
      url = buildStreamUrl(false);
    } catch (err) {
      teardownActiveTransport(true);
      emitError({
        code: err instanceof ApiUrlLengthError ? 'URI_TOO_LONG' : 'STREAM_URL_ERROR',
        message:
          err instanceof Error && err.message
            ? err.message
            : 'SSE stream URL exceeded length limit.',
        status: err instanceof ApiUrlLengthError ? 414 : null,
        serverCode: err instanceof ApiUrlLengthError ? err.code : null,
        retryable: false,
        retryAfterMs: null,
        at: now(),
      });
      shouldBeConnected = false;
      emitState('error');
      return;
    }
    activeUrl = url;

    const headerInit: Record<string, string | null | undefined> = {
      Accept: API_HEADERS.ACCEPT_SSE,
    };
    if (cursorEventId) {
      headerInit['Last-Event-ID'] = cursorEventId;
    }
    const headers = buildSafeHeaders(headerInit);

    let handshakeTimedOut = false;
    clearConnectTimer();
    connectTimer = globalThis.setTimeout(() => {
      connectTimer = null;
      if (token === connectionAttemptToken && !controller.signal.aborted) {
        handshakeTimedOut = true;
        controller.abort();
      }
    }, connectTimeoutMs);

    void (async () => {
      try {
        const response = await fetchFn(url, {
          method: 'GET',
          headers,
          signal: controller.signal,
          cache: 'no-store',
        });

        clearConnectTimer();

        if (destroyed || token !== connectionAttemptToken) {
          return;
        }

        const responseTime = now();
        const meta = extractServerResponseMeta(response.headers, responseTime);

        if (!response.ok) {
          let rawBody = '';
          try {
            rawBody = await response.text();
          } catch {
            // Ignore error body read failure.
          }
          const errJson = parseJsonObjectSafe(rawBody);
          const serverCode = readOptionalString(errJson?.code);
          const serverMessage =
            readOptionalString(errJson?.error) ??
            `SSE stream rejected with HTTP ${response.status}.`;

          const isFatal =
            (serverCode !== null && NON_RETRYABLE_STREAM_CODES.has(serverCode)) ||
            response.status === 400 ||
            response.status === 401 ||
            response.status === 403 ||
            response.status === 404 ||
            response.status === 405;

          const errCode: SseStreamError['code'] =
            serverCode === 'STREAM_CAPACITY_REACHED'
              ? 'CAPACITY_REACHED'
              : serverCode === 'TOO_MANY_STREAMS' || response.status === 429
                ? 'TOO_MANY_STREAMS'
                : serverCode === 'NO_VALID_SYMBOLS'
                  ? 'NO_VALID_SYMBOLS'
                  : serverCode === 'SERVER_SHUTTING_DOWN'
                    ? 'SERVER_SHUTTING_DOWN'
                    : 'HTTP_ERROR';

          emitError({
            code: errCode,
            message: serverMessage,
            status: response.status,
            serverCode,
            retryable: !isFatal,
            retryAfterMs: meta.retryAfterMs,
            at: responseTime,
          });

          teardownActiveTransport(false);
          if (isFatal) {
            shouldBeConnected = false;
            emitState('error');
          } else {
            scheduleReconnect(meta.retryAfterMs);
          }
          return;
        }

        const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
        if (contentType.includes('text/html')) {
          emitError({
            code: 'SPA_HTML_FALLBACK',
            message:
              'Received HTML instead of text/event-stream (verify VITE_API_BASE configuration).',
            status: response.status,
            serverCode: null,
            retryable: false,
            retryAfterMs: null,
            at: responseTime,
          });
          teardownActiveTransport(false);
          shouldBeConnected = false;
          emitState('error');
          return;
        }

        if (!response.body || typeof response.body.getReader !== 'function') {
          teardownActiveTransport(false);
          if (transportMode === 'auto') {
            openEventSourceFallback(token);
            return;
          }
          emitError({
            code: 'UNSUPPORTED_RUNTIME',
            message: 'ReadableStream body is unavailable for fetch SSE transport.',
            status: response.status,
            serverCode: null,
            retryable: false,
            retryAfterMs: null,
            at: responseTime,
          });
          shouldBeConnected = false;
          emitState('error');
          return;
        }

        connectedAt = responseTime;
        lastEventAt = responseTime;
        consecutiveErrors = 0;
        emitState('open');
        startWatchdog(token);

        const parser = createSseLineParser({
          onFrame: (frame) => {
            dispatchParsedFrame(frame.event, frame.data, frame.id, token);
          },
          onComment: (comment) => {
            if (destroyed || token !== connectionAttemptToken) {
              return;
            }
            const ts = now();
            lastPingAt = ts;
            counters.pingsReceived += 1;
            markLiveness(ts);
            for (const h of subscribers) {
              try {
                h.onPing?.(ts, comment);
              } catch {
                // Isolate subscriber errors.
              }
            }
          },
          onRetry: (retryMs) => {
            serverRetryMs = Math.max(500, Math.min(maxReconnectMs, retryMs));
          },
        });

        const reader = response.body.getReader();
        try {
          while (!destroyed && token === connectionAttemptToken) {
            const { done, value } = await reader.read();
            if (done) {
              break;
            }
            if (value) {
              parser.feedChunk(value);
            }
          }
          parser.flush();
        } finally {
          try {
            reader.releaseLock();
          } catch {
            // Ignore lock release errors.
          }
        }

        if (!destroyed && shouldBeConnected && token === connectionAttemptToken) {
          flushPendingTicks();
          teardownActiveTransport(false);
          scheduleReconnect(null);
        }
      } catch (err) {
        clearConnectTimer();
        if (destroyed || !shouldBeConnected || token !== connectionAttemptToken) {
          return;
        }

        flushPendingTicks();
        teardownActiveTransport(false);

        if (handshakeTimedOut) {
          emitError({
            code: 'CONNECT_TIMEOUT',
            message: `SSE handshake timed out after ${connectTimeoutMs}ms.`,
            status: null,
            serverCode: null,
            retryable: true,
            retryAfterMs: null,
            at: now(),
          });
          scheduleReconnect(null);
          return;
        }

        if (isAbortError(err) && !shouldBeConnected) {
          return;
        }

        emitError({
          code: 'NETWORK_ERROR',
          message:
            err instanceof Error && err.message
              ? err.message
              : 'SSE network connection dropped.',
          status: null,
          serverCode: null,
          retryable: true,
          retryAfterMs: null,
          at: now(),
        });
        scheduleReconnect(null);
      }
    })();
  }

  function openEventSourceFallback(token: number): void {
    const EsCtor =
      options?.eventSourceCtor ??
      (typeof globalThis.EventSource === 'function'
        ? globalThis.EventSource
        : null);

    if (!EsCtor) {
      emitError({
        code: 'UNSUPPORTED_RUNTIME',
        message: 'Neither fetch ReadableStream nor EventSource is available.',
        status: null,
        serverCode: null,
        retryable: false,
        retryAfterMs: null,
        at: now(),
      });
      shouldBeConnected = false;
      emitState('error');
      return;
    }

    let url: string;
    try {
      url = buildStreamUrl(true);
    } catch (err) {
      teardownActiveTransport(true);
      emitError({
        code: err instanceof ApiUrlLengthError ? 'URI_TOO_LONG' : 'STREAM_URL_ERROR',
        message:
          err instanceof Error && err.message
            ? err.message
            : 'SSE stream URL exceeded length limit.',
        status: err instanceof ApiUrlLengthError ? 414 : null,
        serverCode: err instanceof ApiUrlLengthError ? err.code : null,
        retryable: false,
        retryAfterMs: null,
        at: now(),
      });
      shouldBeConnected = false;
      emitState('error');
      return;
    }
    activeUrl = url;
    activeTransport = 'eventsource';

    const es = new EsCtor(url);
    eventSourceInstance = es;

    clearConnectTimer();
    connectTimer = globalThis.setTimeout(() => {
      connectTimer = null;
      if (token === connectionAttemptToken && state !== 'open') {
        emitError({
          code: 'CONNECT_TIMEOUT',
          message: `EventSource connection timed out after ${connectTimeoutMs}ms.`,
          status: null,
          serverCode: null,
          retryable: true,
          retryAfterMs: null,
          at: now(),
        });
        teardownActiveTransport();
        scheduleReconnect(null);
      }
    }, connectTimeoutMs);

    es.onopen = (): void => {
      if (destroyed || token !== connectionAttemptToken) {
        return;
      }
      clearConnectTimer();
      const ts = now();
      connectedAt = ts;
      lastEventAt = ts;
      consecutiveErrors = 0;
      emitState('open');
      startWatchdog(token);
    };

    const bindEvent = (eventType: string): void => {
      es.addEventListener(eventType, (evt: Event) => {
        const msgEvt = evt as MessageEvent<string>;
        dispatchParsedFrame(
          eventType,
          typeof msgEvt.data === 'string' ? msgEvt.data : '',
          msgEvt.lastEventId || null,
          token
        );
      });
    };

    bindEvent('snapshot');
    bindEvent('ticks');
    bindEvent('atm');
    bindEvent('status');
    bindEvent('shutdown');

    es.onerror = (): void => {
      if (destroyed || !shouldBeConnected || token !== connectionAttemptToken) {
        return;
      }
      clearConnectTimer();
      flushPendingTicks();
      teardownActiveTransport(false);
      emitError({
        code: 'EVENTSOURCE_ERROR',
        message: 'EventSource connection interrupted; scheduling reconnect.',
        status: null,
        serverCode: null,
        retryable: true,
        retryAfterMs: null,
        at: now(),
      });
      scheduleReconnect(null);
    };
  }

  function openConnection(): void {
    if (destroyed || !shouldBeConnected) {
      return;
    }
    clearReconnectTimer();
    teardownActiveTransport();

    connectionAttemptToken += 1;
    const token = connectionAttemptToken;

    emitState(reconnectCount > 0 ? 'reconnecting' : 'connecting');

    if (
      transportMode === 'eventsource' ||
      (transportMode === 'auto' && !canUseFetchStreaming())
    ) {
      openEventSourceFallback(token);
      return;
    }

    openFetchStream(token);
  }

  const onBrowserOnline = (): void => {
    if (destroyed || !shouldBeConnected) {
      return;
    }
    if (state !== 'open' && state !== 'connecting') {
      consecutiveErrors = 0;
      openConnection();
    }
  };

  const onBrowserOffline = (): void => {
    if (destroyed || !shouldBeConnected) {
      return;
    }
    clearReconnectTimer();
    teardownActiveTransport();
    emitState('reconnecting');
  };

  const onVisibilityChange = (): void => {
    if (
      destroyed ||
      !shouldBeConnected ||
      typeof document === 'undefined' ||
      document.visibilityState !== 'visible'
    ) {
      return;
    }

    flushPendingTicks();

    if (state === 'reconnecting' || state === 'stale') {
      consecutiveErrors = 0;
      openConnection();
      return;
    }

    if (state === 'open' && lastEventAt !== null) {
      const silentMs = now() - lastEventAt;
      if (silentMs >= getActiveWatchdogThresholdMs()) {
        consecutiveErrors = 0;
        openConnection();
      }
    }
  };

  function bindLifecycleListeners(): void {
    if (!autoLifecycle || lifecycleBound) {
      return;
    }
    lifecycleBound = true;
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('online', onBrowserOnline);
      window.addEventListener('offline', onBrowserOffline);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
  }

  function unbindLifecycleListeners(): void {
    if (!lifecycleBound) {
      return;
    }
    lifecycleBound = false;
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('online', onBrowserOnline);
      window.removeEventListener('offline', onBrowserOffline);
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  }

  function connect(): void {
    if (destroyed) {
      return;
    }
    if (shouldBeConnected && (state === 'open' || state === 'connecting')) {
      return;
    }
    shouldBeConnected = true;
    bindLifecycleListeners();
    openConnection();
  }

  function disconnect(): void {
    shouldBeConnected = false;
    connectionAttemptToken += 1;
    clearReconnectTimer();
    flushPendingTicks();
    teardownActiveTransport();
    unbindLifecycleListeners();
    emitState('closed');
  }

  function reconnect(opts?: { readonly resetCursor?: boolean }): void {
    if (destroyed) {
      return;
    }
    if (opts?.resetCursor) {
      resetCursor();
    }
    shouldBeConnected = true;
    consecutiveErrors = 0;
    bindLifecycleListeners();
    openConnection();
  }

  function setSymbols(symbols: readonly string[] | null): void {
    const next = normalizeSubscribedSymbols(symbols);
    if (areSymbolListsEqual(subscribedSymbols, next)) {
      return;
    }
    subscribedSymbols = next;
    resetCursor();
    if (shouldBeConnected && !destroyed) {
      consecutiveErrors = 0;
      openConnection();
    }
  }

  function setIncludeAtm(nextIncludeAtm: boolean): void {
    const flag = Boolean(nextIncludeAtm);
    if (flag === includeAtm) {
      return;
    }
    includeAtm = flag;
    resetCursor();
    if (shouldBeConnected && !destroyed) {
      consecutiveErrors = 0;
      openConnection();
    }
  }

  function subscribe(handlers: SseStreamHandlers): () => void {
    subscribers.add(handlers);
    return () => {
      subscribers.delete(handlers);
    };
  }

  function getCursor(): Readonly<SseStreamCursor> {
    return Object.freeze({
      eventId: cursorEventId,
      epoch: cursorEpoch,
      seq: cursorSeq,
    });
  }

  function getStats(): Readonly<SseStreamStats> {
    return Object.freeze({
      state,
      activeTransport,
      url: activeUrl,
      includeAtm,
      subscribedSymbolsCount: subscribedSymbols?.length ?? 0,
      epoch: cursorEpoch,
      lastSeq: cursorSeq,
      lastEventId: cursorEventId,
      marketOpen,
      lastAvailabilityCode,
      lastConnectionStatus,
      connectedAt,
      lastEventAt,
      lastPingAt,
      reconnectCount,
      consecutiveErrors,
      serverRetryMs,
      ...counters,
    });
  }

  function destroy(): void {
    destroyed = true;
    shouldBeConnected = false;
    connectionAttemptToken += 1;
    clearReconnectTimer();
    clearCoalesceTimers();
    pendingTicks = null;
    teardownActiveTransport();
    unbindLifecycleListeners();
    subscribers.clear();
    emitState('closed');
  }

  return {
    connect,
    disconnect,
    reconnect,
    setSymbols,
    setIncludeAtm,
    subscribe,
    getState: () => state,
    getCursor,
    getStats,
    destroy,
  };
}

/**
 * Shared lazy-start singleton SSE stream for the full spot market universe
 * (opt-in ATM premiums enabled so `MARKET_STORE` receives both spot ticks and
 * real ATM/1-step ITM option sweeps over one single socket).
 */
export const marketStream: SseStreamClient = createSseStream({
  includeAtm: true,
});
