// src/DATA_HUB/MARKET_TYPES.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/MARKET_TYPES.ts — STEP 01 (FILE 03/19)
 * CANONICAL SPOT QUOTES, OPTION LEGS, MASTER UNIVERSE, STATUS & CANDLE TYPES
 * ============================================================================
 *
 * Single Responsibility:
 *   Act as the single shared TypeScript contract and runtime type-guard layer
 *   for all `src/DATA_HUB/` modules and every downstream consumer tab:
 *     - 100% spot-only quote shapes (`ServerSpotQuote`, `Quote`) with strictly
 *       nullable OHLC/prevClose/volume fields (zero fabricated fallbacks).
 *     - Exact 25-field real ATM + 1-step ITM option premium contract
 *       (`OptionLegSnapshot` / `AtmOptionPremium`) synced with `MARKET_FILE.mjs`.
 *     - Master instrument, sector, alias, diff & catalogue sync contracts
 *       synced with `INSTRUMENTS_DATA.mjs` and `ROUTES/INSTRUMENTS.mjs`.
 *     - Connection lifecycle, `/health`, compact & full `/api/status`
 *       diagnostic contracts synced with `ROUTES/STATUS.mjs`.
 *     - Pre-wired contracts for SSE streams, spot candles, IST ORB locks, and
 *       `/api/news` feeds so downstream modules require zero re-edits.
 *     - Zero-dependency runtime type guards for strict JSON payload validation.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  None (pure leaf types & stateless validation guards).
 *   - Exports: Quote, ServerSpotQuote, TickDirection, OptionLegSnapshot,
 *              AtmOptionPremium, QuotesApiResponse, SingleQuoteApiResponse,
 *              ServerInstrumentCategory, InstrumentCategory,
 *              InstrumentCategoryFilter, MasterInstrument, MasterSector,
 *              CatalogueMeta, CatalogueCounts, CatalogueDiff,
 *              InstrumentsApiResponse, InstrumentSearchItem,
 *              InstrumentSearchApiResponse, SectorsApiResponse,
 *              SingleSectorApiResponse, SingleInstrumentApiResponse,
 *              InstrumentsStatusApiResponse, InstrumentsSyncApiResponse,
 *              ConnectionStatus, SystemHealthStatus, SystemHealthIssueCode,
 *              TokenHealth, HealthProbeResponse, CompactStatusApiResponse,
 *              FullStatusApiResponse, CandleTimeframe, SpotCandle,
 *              OrbRangeSnapshot, SseConnectionState, SseSnapshotEvent,
 *              SseTicksEvent, SseAtmEvent, SseStatusEvent, SseShutdownEvent,
 *              NewsItem, NewsSourceMeta, NewsApiResponse, ServerErrorResponse,
 *              SERVER_INSTRUMENT_CATEGORIES, CANDLE_TIMEFRAMES,
 *              SYSTEM_HEALTH_ISSUES, isPlainRecord, isSpotInstrumentKey,
 *              extractIsinFromKey, isServerSpotQuote, isOptionLegSnapshot,
 *              isMasterInstrument, isValidSpotCandle.
 *   - State:   Stateless (compiled RegExp constants & frozen lookup arrays only).
 *
 * Connected Modules:
 *   - Imports: None (zero circular dependencies).
 *   - Used by: All files in `src/DATA_HUB/`, `src/SHARED_LIB/`,
 *              `src/STRATEGIES_LIB/`, `src/HEADER_SHELL/`, `src/PROFILE_PAGE/`,
 *              `src/AI_AGENTS/`, `src/INTRADAY_BOOSTER/`, `src/STOCKS_TAB/`,
 *              `src/CHART_PAGE/`, and `STEP 10 Market Tab Bridge` via `@/DATA_HUB`.
 * ============================================================================
 */

/** Standard JSON error envelope returned by all `server/ROUTES/*` handlers. */
export interface ServerErrorResponse {
  readonly ok: false;
  readonly code?: string;
  readonly error: string;
  readonly date?: string;
  readonly at?: number;
  readonly unknown?: readonly string[];
  readonly allowed?: readonly string[];
  readonly available?: readonly string[];
}

/** Price tick direction derived client-side by comparing consecutive LTP ticks. */
export type TickDirection = 'up' | 'down' | 'flat';

/**
 * Exact spot-only quote payload normalized by `server/ENGINE/MARKET_FILE.mjs`.
 * Never contains Futures OI; missing OHLC/prevClose/volume stay `null`.
 */
export interface ServerSpotQuote {
  readonly symbol: string;
  /** Strictly positive last traded spot price. */
  readonly ltp: number;
  readonly open: number | null;
  readonly high: number | null;
  readonly low: number | null;
  readonly prevClose: number | null;
  /** Percentage change vs real `prevClose` (`null` when `prevClose` is unavailable). */
  readonly changePct: number | null;
  /** Absolute point change vs real `prevClose` (`null` when `prevClose` is unavailable). */
  readonly changePts: number | null;
  readonly volume: number | null;
  /** Epoch milliseconds when this quote was updated on the server. */
  readonly updatedAt: number;
  /** Optional intraday VWAP (present only when reported by Upstox). */
  readonly vwap?: number;
  /** Optional average volume metadata (present only when reported). */
  readonly avgVolume?: number;
  /** Optional exchange last trade timestamp in epoch milliseconds. */
  readonly lastTradeAt?: number;
}

/**
 * Client-side canonical spot quote stored in `MARKET_STORE.ts`.
 * Extends `ServerSpotQuote` with lightweight client-only tick telemetry without
 * ever mutating or fabricating numeric price/volume fields.
 */
export interface Quote extends ServerSpotQuote {
  /** Previous LTP observed locally for flash animation / tick-direction arrow. */
  readonly prevLtp?: number | null;
  /** Local direction vs previous tick (`'up' | 'down' | 'flat'`). */
  readonly tickDir?: TickDirection;
  /** Client receipt timestamp in epoch milliseconds. */
  readonly receivedAt?: number;
}

/**
 * Exact 25-field real ATM and 1-step ITM option premium record produced by
 * `server/ENGINE/MARKET_FILE.mjs` (`normalizeAtmPremium`).
 * Preserves decimal strikes and keeps unquoted legs honestly `null`.
 */
export interface OptionLegSnapshot {
  /** Nearest real ATM strike price. */
  readonly strike: number;
  /** Option expiry timestamp in epoch milliseconds, or `null` if omitted. */
  readonly expiry: number | null;
  /** Upstox instrument key for ATM Call (`""` if absent). */
  readonly ceKey: string;
  /** Upstox instrument key for ATM Put (`""` if absent). */
  readonly peKey: string;
  readonly ceLtp: number | null;
  readonly peLtp: number | null;
  readonly ceBid: number | null;
  readonly ceAsk: number | null;
  readonly ceOi: number | null;
  readonly peBid: number | null;
  readonly peAsk: number | null;
  readonly peOi: number | null;
  /** 1-step In-The-Money Call strike (lower strike than ATM). */
  readonly itmCeStrike: number | null;
  readonly itmCeKey: string;
  readonly itmCeLtp: number | null;
  readonly itmCeBid: number | null;
  readonly itmCeAsk: number | null;
  readonly itmCeOi: number | null;
  /** 1-step In-The-Money Put strike (higher strike than ATM). */
  readonly itmPeStrike: number | null;
  readonly itmPeKey: string;
  readonly itmPeLtp: number | null;
  readonly itmPeBid: number | null;
  readonly itmPeAsk: number | null;
  readonly itmPeOi: number | null;
  /** Server update timestamp in epoch ms (`null` when timestamp was absent). */
  readonly updatedAt: number | null;
}

/** Alias preserving server-side naming (`AtmOptionPremium`) for backend parity. */
export type AtmOptionPremium = OptionLegSnapshot;

/** Instrument metadata block embedded inside `GET /api/quotes/:symbol`. */
export interface QuoteInstrumentSummary {
  readonly symbol: string;
  readonly name: string;
  readonly instrumentKey: string;
  readonly isIndex: boolean;
  readonly category: ServerInstrumentCategory;
}

/** Response envelope for `GET /api/quotes` (full universe, `?symbols=`, or `?category=`). */
export interface QuotesApiResponse {
  readonly schema: 1;
  readonly at: number;
  readonly date: string;
  readonly revision: number;
  readonly count: number;
  readonly trackedCount?: number;
  readonly requestedCount?: number;
  readonly category?: Exclude<InstrumentCategoryFilter, 'all'>;
  readonly quotes: Readonly<Record<string, ServerSpotQuote>>;
  readonly atmCount?: number;
  readonly atmPremiums?: Readonly<Record<string, OptionLegSnapshot>>;
  readonly missing?: readonly string[];
  readonly unknown?: readonly string[];
  readonly truncated?: boolean;
  readonly maxSymbols?: number;
}

/** Response envelope for `GET /api/quotes/:symbol`. */
export interface SingleQuoteApiResponse {
  readonly schema: 1;
  readonly at: number;
  readonly date: string;
  readonly symbol: string;
  readonly instrument: QuoteInstrumentSummary;
  readonly quote: ServerSpotQuote;
  readonly atmPremium?: OptionLegSnapshot | null;
}
/** Categories emitted directly by `server/INSTRUMENTS_DATA.mjs` & `ROUTES/INSTRUMENTS.mjs`. */
export const SERVER_INSTRUMENT_CATEGORIES = Object.freeze([
  'core-index',
  'sector-index',
  'stock',
] as const);

export type ServerInstrumentCategory =
  (typeof SERVER_INSTRUMENT_CATEGORIES)[number];

/**
 * Full frontend instrument category union (`'extended-index'` supports the 4
 * extended indices tracked in `MASTER_INDICES.ts` without breaking server types).
 */
export type InstrumentCategory = ServerInstrumentCategory | 'extended-index';

/** Valid `?category=` query filter tokens accepted by `/api/quotes` and `/api/instruments`. */
export type InstrumentCategoryFilter =
  | 'all'
  | 'core-index'
  | 'sector-index'
  | 'indices'
  | 'stock';

/**
 * Canonical spot instrument metadata record synced between bundled `MASTER_*`
 * baselines and live `/api/instruments` rotations.
 */
export interface MasterInstrument {
  readonly symbol: string;
  readonly name: string;
  readonly instrumentKey: string;
  readonly isIndex: boolean;
  readonly category: InstrumentCategory;
  /** Verified primary sector label (`null`/omitted for unclassified or core indices). */
  readonly sector?: string | null;
  /** Canonical URL-safe slug (e.g. `"oil-and-gas"`). */
  readonly sectorSlug?: string | null;
  /** Live NSE F&O option contract lot size (positive integer when known). */
  readonly lotSize?: number | null;
  /** Exchange prefix derived from instrument key (e.g. `"NSE"`, `"BSE"`). */
  readonly exchange?: string | null;
  /** Reverse-indexed search/rename aliases (e.g. `["NIFTY 50", "NIFTY50"]`). */
  readonly aliases?: readonly string[];
}

/**
 * Canonical sector group aggregating active F&O stocks and their linked NSE
 * benchmark sector index (`indexSymbol`), synced with `ROUTES/INSTRUMENTS.mjs`.
 */
export interface MasterSector {
  readonly sector: string;
  readonly slug: string;
  readonly indexSymbol: string | null;
  readonly count: number;
  readonly symbols: readonly string[];
  readonly items?: readonly MasterInstrument[];
}

/** Metadata describing the active server catalogue revision & daily IST sync state. */
export interface CatalogueMeta {
  readonly source: string;
  readonly sourceDate: string;
  readonly updatedAt: number | null;
  readonly lastVerifiedAt: number | null;
  readonly lastVerifiedDate: string | null;
  readonly lastSyncPass: string | null;
  readonly lastSyncError: string | null;
  readonly revision: number;
}

/** Dynamic tracked spot instrument counts returned by `/api/instruments` & `/api/status`. */
export interface CatalogueCounts {
  readonly coreIndicesCount: number;
  readonly sectorIndicesCount: number;
  readonly stocksCount: number;
  readonly totalUniqueSpotCount: number;
}

/** Structural + metadata diff computed when the daily 06:00/08:00 IST universe rotates. */
export interface CatalogueDiff {
  readonly changed?: boolean;
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly keyChanged: readonly string[];
  readonly metaChanged: readonly string[];
}

/** Response envelope for `GET /api/instruments`. */
export interface InstrumentsApiResponse {
  readonly schema: 1;
  readonly revision: number;
  readonly date: string;
  readonly category: InstrumentCategoryFilter;
  readonly spotOnly?: boolean;
  readonly sector?: string;
  readonly sectorSlug?: string;
  readonly indexSymbol?: string | null;
  readonly count: number;
  readonly counts: CatalogueCounts;
  readonly instruments: readonly MasterInstrument[];
  readonly meta?: CatalogueMeta;
  readonly sectorGroupsCount?: number;
}

/** Ranked search match returned by `GET /api/instruments/search`. */
export interface InstrumentSearchItem extends MasterInstrument {
  readonly score: number;
}

/** Response envelope for `GET /api/instruments/search`. */
export interface InstrumentSearchApiResponse {
  readonly schema: 1;
  readonly revision: number;
  readonly query: string;
  readonly category: InstrumentCategoryFilter;
  readonly limit: number;
  readonly count: number;
  readonly results: readonly InstrumentSearchItem[];
}

/** Response envelope for `GET /api/instruments/sectors`. */
export interface SectorsApiResponse {
  readonly schema: 1;
  readonly revision: number;
  readonly date: string;
  readonly count: number;
  readonly sectors: readonly MasterSector[];
}

/** Response envelope for `GET /api/instruments/sectors/:sector`. */
export interface SingleSectorApiResponse extends MasterSector {
  readonly schema: 1;
  readonly revision: number;
  readonly date: string;
  readonly items: readonly MasterInstrument[];
}

/** Response envelope for `GET /api/instruments/:symbol` (with optional `?peers=1`). */
export interface SingleInstrumentApiResponse {
  readonly schema: 1;
  readonly revision: number;
  readonly symbol: string;
  readonly instrument: MasterInstrument;
  readonly peers?: readonly MasterInstrument[];
  readonly peerCount?: number;
}

/** Daily IST F&O universe scheduler telemetry returned by `/api/instruments/status`. */
export interface FnoSchedulerState {
  readonly dateKey?: string;
  readonly primaryDone?: boolean;
  readonly rescanDone?: boolean;
  readonly bootCatchUpDone?: boolean;
  readonly meta?: CatalogueMeta;
}

/** Response envelope for `GET /api/instruments/status`. */
export interface InstrumentsStatusApiResponse {
  readonly schema: 1;
  readonly date: string;
  readonly at: number;
  readonly revision: number;
  readonly counts: CatalogueCounts;
  readonly sectorGroupsCount: number;
  readonly nonSpotFilteredCount: number;
  readonly syncInFlight: boolean;
  readonly meta: CatalogueMeta;
  readonly scheduler: FnoSchedulerState | null;
}

/** Response envelope for `POST /api/instruments/sync`. */
export interface InstrumentsSyncApiResponse {
  readonly ok: true;
  readonly at: number;
  readonly revision: number;
  readonly counts: CatalogueCounts;
  readonly result: {
    readonly synced?: boolean;
    readonly changed?: boolean;
    readonly count?: number;
    readonly revision?: number;
    readonly pass?: string;
    readonly added?: readonly string[];
    readonly removed?: readonly string[];
  } | null;
}

/** Unified connection status covering backend Upstox provider & client SSE states. */
export type ConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'live'
  | 'reconnecting'
  | 'degraded'
  | 'stale'
  | 'offline'
  | 'disconnected'
  | 'no-token'
  | 'token-expired'
  | 'shutting-down'
  | 'error';

/** Overall backend health classification computed by `server/ROUTES/STATUS.mjs`. */
export type SystemHealthStatus =
  | 'healthy'
  | 'degraded'
  | 'unhealthy'
  | 'shutting-down';

/** Exact diagnostic issue codes emitted by `computeOverallHealth()` in `STATUS.mjs`. */
export const SYSTEM_HEALTH_ISSUES = Object.freeze([
  'SERVER_SHUTTING_DOWN',
  'NO_UPSTOX_TOKEN',
  'TOKEN_EXPIRED',
  'UPSTOX_CIRCUIT_OPEN',
  'WS_FEED_STALE',
  'WS_DISCONNECTED',
  'NO_LIVE_QUOTES',
  'HIGH_MEMORY_PRESSURE',
  'HIGH_EVENT_LOOP_LAG',
  'FLOW_ENGINE_ERROR',
  'NEWS_FEEDS_UNAVAILABLE',
] as const);

export type SystemHealthIssueCode =
  | (typeof SYSTEM_HEALTH_ISSUES)[number]
  | (string & {});

/** Token health telemetry returned by `/api/status` (zero secret leakage). */
export interface TokenHealth {
  readonly configured: boolean;
  readonly status: string;
  readonly valid: boolean | null;
  readonly checkedAt?: number | null;
  readonly errorCode?: string | null;
}

/** Response envelope for `GET /health`, `/healthz`, and `/api/health`. */
export interface HealthProbeResponse {
  readonly ok: boolean;
  readonly status: 'alive' | 'shutting-down';
  readonly at: number;
  readonly date: string;
  readonly uptimeSec: number;
}

/** Lightweight response envelope for `GET /api/status?compact=1` (Header Shell). */
export interface CompactStatusApiResponse {
  readonly ok: boolean;
  readonly status: SystemHealthStatus;
  readonly issues: readonly SystemHealthIssueCode[];
  readonly at: number;
  readonly date: string;
  readonly marketOpen: boolean;
  readonly provider: {
    readonly id: string;
    readonly connectionStatus: ConnectionStatus;
    readonly isFeedStale: boolean;
    readonly lastTickAt: number | null;
  };
  readonly token: TokenHealth;
  readonly counts: {
    readonly quotes: number;
    readonly atmPremiums: number;
    readonly trackedInstruments: number;
    readonly sseClients: number;
  };
  readonly latencyMs: number | null;
  readonly uptimeSec: number;
}

/** Process memory & perf_hooks event-loop diagnostics returned in full `/api/status`. */
export interface ServerProcessDiagnostics {
  readonly nodeVersion: string;
  readonly pid: number;
  readonly env: string;
  readonly startedAt: number;
  readonly uptimeSec: number;
  readonly memory: {
    readonly rssMb: number;
    readonly heapUsedMb: number;
    readonly heapTotalMb: number;
    readonly externalMb: number;
    readonly ramBudgetMb: number;
    readonly ramUsagePct: number;
  };
  readonly eventLoopLag: {
    readonly meanMs: number | null;
    readonly p95Ms: number | null;
    readonly p99Ms: number | null;
    readonly maxMs: number | null;
  };
}

/** Full diagnostics response envelope for `GET /api/status` (Profile & System Panel). */
export interface FullStatusApiResponse {
  readonly ok: boolean;
  readonly status: SystemHealthStatus;
  readonly issues: readonly SystemHealthIssueCode[];
  readonly at: number;
  readonly date: string;
  readonly marketOpen: boolean;
  readonly shuttingDown: boolean;
  readonly token: TokenHealth;
  readonly provider: Readonly<Record<string, unknown>>;
  readonly marketCache: {
    readonly summary: Readonly<Record<string, unknown>>;
    readonly freshness: Readonly<Record<string, unknown>>;
  };
  readonly flowEngine: Readonly<Record<string, unknown>>;
  readonly httpClient: Readonly<Record<string, unknown>>;
  readonly caches: Readonly<Record<string, unknown>>;
  readonly newsFeed: Readonly<Record<string, unknown>>;
  readonly stream: {
    readonly sseClients: number;
    readonly maxClients: number;
  };
  readonly catalogue: CatalogueCounts & {
    readonly meta: CatalogueMeta;
    readonly scheduler: FnoSchedulerState | null;
  };
  readonly runtime: {
    readonly providerId: string;
    readonly maxWorkers: number;
    readonly maxRequestsPerSecond: number;
    readonly streamMaxClients: number;
    readonly tickBatchFlushMs: number;
  };
  readonly process: ServerProcessDiagnostics;
}
/** Canonical spot candle timeframes shared across `CANDLES_API`, `CANDLE_CACHE`, & `CHART_PAGE`. */
export const CANDLE_TIMEFRAMES = Object.freeze([
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '1d',
] as const);

export type CandleTimeframe = (typeof CANDLE_TIMEFRAMES)[number];

/**
 * 100% spot OHLCV bar (zero futures OI). `time` is epoch milliseconds aligned
 * with `server/ROUTES/CANDLES.mjs` and `CANDLES_API.ts`.
 */
export interface SpotCandle {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number | null;
}

/** Locked IST Opening Range Breakout (ORB) snapshot tracked by `CANDLE_CACHE.ts`. */
export interface OrbRangeSnapshot {
  readonly symbol: string;
  readonly date: string;
  readonly windowMinutes: number;
  readonly high: number;
  readonly low: number;
  readonly open: number;
  readonly close: number;
  readonly range: number;
  readonly rangePct: number;
  readonly locked: boolean;
  readonly lockedAt: number | null;
  readonly candleCount: number;
}

/** Client-side EventSource lifecycle state tracked by `SSE_STREAM.ts` & `MARKET_STORE.ts`. */
export type SseConnectionState =
  | 'idle'
  | 'connecting'
  | 'open'
  | 'reconnecting'
  | 'stale'
  | 'closed'
  | 'error';

/** Initial or promoted full-state SSE `snapshot` event payload. */
export interface SseSnapshotEvent {
  readonly schema?: 1;
  readonly seq?: number;
  readonly at: number;
  readonly date?: string;
  readonly quotes: Readonly<Record<string, ServerSpotQuote>>;
  readonly atmPremiums?: Readonly<Record<string, OptionLegSnapshot>>;
}

/** Incremental live spot tick batch emitted on SSE `ticks` events. */
export interface SseTicksEvent {
  readonly seq?: number | null;
  readonly at: number;
  readonly ticks?: Readonly<Record<string, ServerSpotQuote>>;
  readonly quotes?: Readonly<Record<string, ServerSpotQuote>>;
}

/** Incremental ATM/1-step ITM option premium batch emitted on SSE `atm` events. */
export interface SseAtmEvent {
  readonly at: number;
  readonly atmPremiums: Readonly<Record<string, OptionLegSnapshot>>;
}

/** Backend status/catalogue rotation notification emitted on SSE `status` events. */
export interface SseStatusEvent {
  readonly event?: string;
  readonly at?: number;
  readonly connectionStatus?: ConnectionStatus;
  readonly isFeedStale?: boolean;
  readonly structural?: boolean;
  readonly revision?: number | null;
  readonly totalUniqueSpotCount?: number;
  readonly message?: string;
}

/** Graceful backend drain warning emitted on SSE `shutdown` events before socket close. */
export interface SseShutdownEvent {
  readonly reason?: string;
  readonly retryAfterMs?: number;
  readonly at?: number;
}

/** Normalized market news article returned by `GET /api/news` & `/api/news/:symbol`. */
export interface NewsItem {
  readonly id?: string;
  readonly title: string;
  readonly link: string;
  readonly source: string;
  readonly time: number;
  readonly publishedAt?: number | null;
  readonly summary?: string | null;
  readonly symbols?: readonly string[];
  readonly category?: string | null;
}

/** News source health descriptor returned by `GET /api/news/sources`. */
export interface NewsSourceMeta {
  readonly id: string;
  readonly source?: string;
  readonly name?: string;
  readonly domain?: string;
  readonly region?: string;
  readonly scope?: string;
  readonly ok?: boolean;
  readonly itemCount?: number;
  readonly lastFetchedAt?: number | null;
}

/** Response envelope for `GET /api/news` and `GET /api/news/:symbol`. */
export interface NewsApiResponse {
  readonly ok?: boolean;
  readonly schema?: 1;
  readonly mode?: string;
  readonly date?: string;
  readonly at: number;
  readonly fetchedAt?: number;
  readonly totalScanned?: number;
  readonly count: number;
  readonly limit?: number;
  readonly symbol?: string | null;
  readonly sourcesOk?: number;
  readonly sourcesFailed?: number;
  readonly sourcesTotal?: number;
  readonly failedSourceIds?: readonly string[];
  readonly items: readonly NewsItem[];
}

// ============================================================================
// RUNTIME TYPE GUARDS & SPOT VALIDATION HELPERS (ZERO DEPENDENCIES)
// ============================================================================

const SPOT_KEY_RE = /^(NSE_EQ|BSE_EQ|NSE_INDEX|BSE_INDEX)\|[^|/]+$/i;
const NSE_EQUITY_KEY_RE = /^NSE_EQ\|([A-Z0-9]+)$/;

const VALID_INSTRUMENT_CATEGORY_SET: ReadonlySet<string> = new Set<InstrumentCategory>([
  'core-index',
  'sector-index',
  'extended-index',
  'stock',
]);

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isNullableFinite(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function isNullableNonNegative(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === 'number' && Number.isFinite(value) && value >= 0)
  );
}

/**
 * Runtime guard confirming an unknown value is a plain non-array JSON object.
 */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Returns true strictly for cash-equity or spot-index Upstox instrument keys
 * (`NSE_EQ|...`, `BSE_EQ|...`, `NSE_INDEX|...`, `BSE_INDEX|...`) — rejects
 * `NSE_FO` / `BSE_FO` derivatives.
 */
export function isSpotInstrumentKey(key: unknown): key is string {
  return typeof key === 'string' && SPOT_KEY_RE.test(key.trim());
}

/**
 * Extracts the uppercase ISIN from an `NSE_EQ|INE...` instrument key, or `null`.
 */
export function extractIsinFromKey(instrumentKey: unknown): string | null {
  if (typeof instrumentKey !== 'string') {
    return null;
  }
  const match = NSE_EQUITY_KEY_RE.exec(instrumentKey.trim().toUpperCase());
  return match ? (match[1] ?? null) : null;
}

/**
 * Strict runtime type guard verifying a `ServerSpotQuote` wire object without
 * allowing `NaN`, non-positive LTP, or fabricated non-null types.
 */
export function isServerSpotQuote(value: unknown): value is ServerSpotQuote {
  if (!isPlainRecord(value)) {
    return false;
  }
  return (
    typeof value.symbol === 'string' &&
    value.symbol.trim().length > 0 &&
    isPositiveFinite(value.ltp) &&
    isNullableFinite(value.open) &&
    isNullableFinite(value.high) &&
    isNullableFinite(value.low) &&
    isNullableFinite(value.prevClose) &&
    isNullableFinite(value.changePct) &&
    isNullableFinite(value.changePts) &&
    isNullableNonNegative(value.volume) &&
    isPositiveFinite(value.updatedAt)
  );
}

/**
 * Strict runtime type guard verifying a real `OptionLegSnapshot` record
 * (requires positive strike and at least one strictly positive real leg LTP).
 */
export function isOptionLegSnapshot(value: unknown): value is OptionLegSnapshot {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (!isPositiveFinite(value.strike)) {
    return false;
  }

  const hasQuotedLeg =
    isPositiveFinite(value.ceLtp) ||
    isPositiveFinite(value.peLtp) ||
    isPositiveFinite(value.itmCeLtp) ||
    isPositiveFinite(value.itmPeLtp);

  if (!hasQuotedLeg) {
    return false;
  }

  return (
    isNullableFinite(value.expiry) &&
    typeof value.ceKey === 'string' &&
    typeof value.peKey === 'string' &&
    isNullableNonNegative(value.ceLtp) &&
    isNullableNonNegative(value.peLtp) &&
    isNullableNonNegative(value.ceBid) &&
    isNullableNonNegative(value.ceAsk) &&
    isNullableNonNegative(value.ceOi) &&
    isNullableNonNegative(value.peBid) &&
    isNullableNonNegative(value.peAsk) &&
    isNullableNonNegative(value.peOi) &&
    isNullableNonNegative(value.itmCeStrike) &&
    typeof value.itmCeKey === 'string' &&
    isNullableNonNegative(value.itmCeLtp) &&
    isNullableNonNegative(value.itmCeBid) &&
    isNullableNonNegative(value.itmCeAsk) &&
    isNullableNonNegative(value.itmCeOi) &&
    isNullableNonNegative(value.itmPeStrike) &&
    typeof value.itmPeKey === 'string' &&
    isNullableNonNegative(value.itmPeLtp) &&
    isNullableNonNegative(value.itmPeBid) &&
    isNullableNonNegative(value.itmPeAsk) &&
    isNullableNonNegative(value.itmPeOi) &&
    isNullableFinite(value.updatedAt)
  );
}

/**
 * Strict runtime type guard verifying a spot-only `MasterInstrument` record.
 */
export function isMasterInstrument(value: unknown): value is MasterInstrument {
  if (!isPlainRecord(value)) {
    return false;
  }
  return (
    typeof value.symbol === 'string' &&
    value.symbol.trim().length > 0 &&
    typeof value.name === 'string' &&
    value.name.trim().length > 0 &&
    isSpotInstrumentKey(value.instrumentKey) &&
    typeof value.isIndex === 'boolean' &&
    typeof value.category === 'string' &&
    VALID_INSTRUMENT_CATEGORY_SET.has(value.category)
  );
}

/**
 * Strict runtime type guard verifying a valid spot OHLCV candle bar
 * (ensuring finite positive OHLC, `high >= low`, and non-negative volume).
 */
export function isValidSpotCandle(value: unknown): value is SpotCandle {
  if (!isPlainRecord(value)) {
    return false;
  }
  return (
    isPositiveFinite(value.time) &&
    isPositiveFinite(value.open) &&
    isPositiveFinite(value.high) &&
    isPositiveFinite(value.low) &&
    isPositiveFinite(value.close) &&
    value.high >= value.low &&
    (value.volume === null ||
      (typeof value.volume === 'number' &&
        Number.isFinite(value.volume) &&
        value.volume >= 0))
  );
}
