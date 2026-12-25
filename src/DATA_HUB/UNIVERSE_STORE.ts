// src/DATA_HUB/UNIVERSE_STORE.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/UNIVERSE_STORE.ts — STEP 01 (FILE 07/19)
 * LIVE REACTIVE SPOT UNIVERSE STORE, ATOMIC ROTATIONS, PERSISTENCE & SEARCH
 * ============================================================================
 *
 * Single Responsibility:
 *   Maintain the single live, tear-free, 100% spot-only instrument universe
 *   across the entire frontend by fusing bundled baselines (`MASTER_INDICES`,
 *   `MASTER_SECTORS`, `MASTER_STOCKS`) with dynamic `/api/instruments`
 *   rotations (06:00/08:00 IST F&O additions, exclusions & live lot sizes):
 *     - Atomic immutable snapshot swaps compiling all O(1) lookup maps
 *       (`bySymbol`, `byKey`, `byIsin`, `bySectorSlug`), dynamic sector groups,
 *       and pre-normalized 7-tier search entries before publishing.
 *     - React 19 `useSyncExternalStore`-compatible `subscribe()` +
 *       `getSnapshot()` plus dedicated `onRotation()` diff listeners.
 *     - Schema-versioned `localStorage` persistence with anti-rollback date
 *       guards (`>= bundled baseline`) and `150..500` stock sanity checks.
 *     - Cross-tab live synchronization via `BroadcastChannel` (safe no-op in
 *       SSR/Termux/restricted browsers).
 *     - Singleflight ETag-304 `/api/instruments` sync, SSE `catalogue-rotated`
 *       event handling, `/api/instruments/status`, and protected `POST
 *       /api/instruments/sync`.
 *     - Unified cross-category O(1) symbology resolution (indices, live F&O
 *       stocks, 8 historical renames, `NSE:`/`.NS`/`-EQ`, keys, and ISINs)
 *       with transparent shared-key quote routing (`NIFTY_FIN_SERVICE` ->
 *       `FINNIFTY`).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./API_CONFIG`, `./REQUEST_CACHE`, `./MARKET_TYPES`,
 *              `./MASTER_INDICES`, `./MASTER_SECTORS`, `./MASTER_STOCKS`.
 *   - Exports: `UniverseSource`, `UniverseSyncStatus`, `UniverseSnapshot`,
 *              `UniverseRotationEvent`, `UniverseSearchOptions`,
 *              `UniverseSearchHit`, `UniverseSyncOptions`,
 *              `UniverseManualSyncOptions`, `UniverseStoreOptions`,
 *              `UniverseStoreInstance`, `createUniverseStore`,
 *              `universeStore`, `getUniverseSnapshot`, `subscribeUniverse`,
 *              `subscribeUniverseRotation`, `syncUniverseFromServer`,
 *              `fetchUniverseStatus`, `triggerServerUniverseSync`,
 *              `handleUniverseSseEvent`, `applyServerInstrumentsResponse`,
 *              `resolveUniverseSymbol`, `resolveUniverseQuoteSymbol`,
 *              `getUniverseInstrument`, `hasUniverseInstrument`,
 *              `resolveUniverseKey`, `resolveUniverseLotSize`,
 *              `isUniverseIndex`, `isUniverseStock`,
 *              `getUniverseSectorGroups`, `getUniverseStocksBySector`,
 *              `getUniverseStocksByBoardCard`, `getUniversePeers`,
 *              `searchUniverseRanked`, `searchUniverse`.
 *   - State:   Shared singleton `universeStore` holding one immutable active
 *              `UniverseSnapshot`, subscriber sets, optional `BroadcastChannel`,
 *              and singleflight sync promise.
 *
 * Connected Modules:
 *   - Imports: `./API_CONFIG`, `./REQUEST_CACHE`, `./MARKET_TYPES`,
 *              `./MASTER_INDICES`, `./MASTER_SECTORS`, `./MASTER_STOCKS`
 *   - Used by: `QUOTES_API.ts`, `SSE_STREAM.ts`, `OPTIONS_ATM_API.ts`,
 *              `OPTION_CHAIN_SERVICE.ts`, `CANDLES_API.ts`, `MARKET_STORE.ts`,
 *              `DATA_HUB_COORDINATOR.ts`, `HEADER_SHELL/`, `INTRADAY_BOOSTER/`,
 *              `STOCKS_TAB/`, `CHART_PAGE/`, and `STEP 10 Market Bridge`.
 * ============================================================================
 */

import { API_ENDPOINTS, API_TIMEOUTS } from './API_CONFIG';
import {
  CACHE_TAGS,
  cachedGetJson,
  fetchJsonNoCache,
  invalidateCacheTag,
  isRequestCacheError,
} from './REQUEST_CACHE';
import type {
  CatalogueCounts,
  CatalogueDiff,
  CatalogueMeta,
  InstrumentCategory,
  InstrumentCategoryFilter,
  InstrumentsApiResponse,
  InstrumentsStatusApiResponse,
  InstrumentsSyncApiResponse,
  MasterInstrument,
  MasterSector,
  SseStatusEvent,
} from './MARKET_TYPES';
import {
  extractIsinFromKey,
  isPlainRecord,
  isSpotInstrumentKey,
} from './MARKET_TYPES';
import {
  CORE_INDICES,
  CORE_INDEX_SET,
  EXTENDED_INDICES,
  EXTENDED_INDEX_SET,
  INDEX_BY_SYMBOL,
  SECTOR_INDICES,
  SECTOR_INDEX_SET,
  SERVER_TRACKED_INDICES,
  resolveIndexQuoteSymbol,
  resolveIndexSymbol,
} from './MASTER_INDICES';
import {
  UNCLASSIFIED_SECTOR_SLUG,
  buildMasterSectorGroups,
  getSectorPeers,
  getStockSectorSlugsForBoardCard,
  getStockSectorSpec,
  resolveSectorSlug,
  slugifySector,
} from './MASTER_SECTORS';
import {
  MASTER_STOCKS,
  MASTER_STOCKS_BASELINE_META,
  STOCK_RENAME_ALIAS_MAP,
  getStockAliases,
  resolveStockSector,
} from './MASTER_STOCKS';

export type UniverseSource =
  | 'bundled-snapshot'
  | 'local-storage'
  | 'live-server'
  | 'broadcast-sync';

export type UniverseSyncStatus = 'idle' | 'syncing' | 'ready' | 'error';

export interface UniverseSnapshot {
  /** Backend catalogue revision (`0` for bundled baseline). */
  readonly revision: number;
  /** Monotonic client mutation version for fast equality checks. */
  readonly localVersion: number;
  readonly source: UniverseSource;
  readonly syncStatus: UniverseSyncStatus;
  readonly lastSyncedAt: number | null;
  readonly lastError: string | null;
  readonly meta: Readonly<CatalogueMeta>;
  readonly counts: Readonly<CatalogueCounts>;
  readonly coreIndices: readonly Readonly<MasterInstrument>[];
  readonly sectorIndices: readonly Readonly<MasterInstrument>[];
  readonly extendedIndices: readonly Readonly<MasterInstrument>[];
  /** Dynamic active NSE F&O spot equities (auto-rotated from server). */
  readonly stocks: readonly Readonly<MasterInstrument>[];
  /** Deduplicated server-tracked universe (Core 6 + 21 unique-key Sectoral + live stocks). */
  readonly serverTrackedInstruments: readonly Readonly<MasterInstrument>[];
  /** Full UI catalogue including all 22 sectoral cards and 4 extended indices. */
  readonly allInstruments: readonly Readonly<MasterInstrument>[];
  /** Deduplicated Upstox spot instrument keys streamed by the server. */
  readonly trackedSpotKeys: readonly string[];
  /** Live stock-only sector groups mirrored from server `buildSectorGroups()`. */
  readonly sectorGroups: readonly Readonly<MasterSector>[];
  readonly bySymbol: ReadonlyMap<string, Readonly<MasterInstrument>>;
  readonly byKey: ReadonlyMap<string, Readonly<MasterInstrument>>;
  readonly byIsin: ReadonlyMap<string, Readonly<MasterInstrument>>;
  readonly bySectorSlug: ReadonlyMap<string, readonly Readonly<MasterInstrument>[]>;
  readonly stockSymbolSet: ReadonlySet<string>;
}

export interface UniverseRotationEvent {
  readonly prevRevision: number;
  readonly nextRevision: number;
  readonly source: UniverseSource;
  /** True when stocks were added, removed, or changed their Upstox spot key. */
  readonly structural: boolean;
  readonly diff: Readonly<CatalogueDiff>;
  readonly snapshot: Readonly<UniverseSnapshot>;
  readonly at: number;
}

export interface UniverseSearchOptions {
  readonly category?: InstrumentCategoryFilter;
  /** Optional sector name, slug, alias, or 22-sector board index symbol filter. */
  readonly sector?: string | null;
  readonly limit?: number;
  /** Include the 4 extended broad/exchange indices when searching `'all'` / `'indices'`. */
  readonly includeExtended?: boolean;
}

export interface UniverseSearchHit {
  readonly item: Readonly<MasterInstrument>;
  readonly score: number;
}

export interface UniverseSyncOptions {
  readonly forceRefresh?: boolean;
  readonly signal?: AbortSignal | null;
  readonly timeoutMs?: number;
}

export interface UniverseManualSyncOptions {
  readonly syncKey?: string;
  readonly signal?: AbortSignal | null;
  readonly timeoutMs?: number;
}

export interface UniverseStoreOptions {
  readonly storageKey?: string;
  readonly broadcastChannelName?: string;
  readonly enablePersistence?: boolean;
  readonly enableBroadcastSync?: boolean;
  readonly ttlMs?: number;
  readonly swrMs?: number;
  readonly now?: () => number;
}

export interface UniverseStoreInstance {
  getSnapshot: () => Readonly<UniverseSnapshot>;
  subscribe: (listener: () => void) => () => void;
  onRotation: (listener: (event: UniverseRotationEvent) => void) => () => void;
  syncFromServer: (options?: UniverseSyncOptions) => Promise<Readonly<UniverseSnapshot>>;
  fetchStatus: (signal?: AbortSignal | null) => Promise<InstrumentsStatusApiResponse>;
  triggerServerSync: (
    options?: UniverseManualSyncOptions
  ) => Promise<InstrumentsSyncApiResponse>;
  handleSseEvent: (
    event: SseStatusEvent
  ) => Promise<Readonly<UniverseSnapshot>> | null;
  applyServerResponse: (
    response: InstrumentsApiResponse,
    source?: UniverseSource
  ) => UniverseRotationEvent | null;
  resolveSymbol: (query: unknown) => string | null;
  resolveQuoteSymbol: (query: unknown) => string | null;
  getInstrument: (query: unknown) => Readonly<MasterInstrument> | undefined;
  hasInstrument: (query: unknown) => boolean;
  resolveKey: (query: unknown) => string | null;
  resolveLotSize: (query: unknown) => number | null;
  isIndex: (symbol: unknown) => boolean;
  isStock: (symbol: unknown) => boolean;
  getSectorGroups: () => readonly Readonly<MasterSector>[];
  getStocksBySector: (sectorOrSlug: unknown) => readonly Readonly<MasterInstrument>[];
  getStocksByBoardCard: (indexOrSlug: unknown) => readonly Readonly<MasterInstrument>[];
  getPeers: (symbol: string, limit?: number) => readonly MasterInstrument[];
  searchRanked: (
    rawQuery: string,
    options?: UniverseSearchOptions
  ) => readonly UniverseSearchHit[];
  search: (
    rawQuery: string,
    options?: UniverseSearchOptions
  ) => readonly Readonly<MasterInstrument>[];
  resetToBaseline: () => void;
  destroy: () => void;
}

const DEFAULT_STORAGE_KEY = 'stockpulse:universe:v1';
const DEFAULT_BROADCAST_CHANNEL = 'stockpulse:universe-sync:v1';
const DEFAULT_SYNC_TTL_MS = 60_000;
const DEFAULT_SYNC_SWR_MS = 5 * 60_000;

/** Sanity bounds mirrored directly from `server/INSTRUMENTS_DATA.mjs`. */
const MIN_VALID_FNO_STOCKS = 150;
const MAX_VALID_FNO_STOCKS = 500;

const SYMBOL_RE = /^[A-Z0-9][A-Z0-9&._-]*$/;
const NSE_EQUITY_KEY_RE = /^NSE_EQ\|[A-Z0-9]+$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const MAX_SEARCH_LIMIT = 50;
const DEFAULT_SEARCH_LIMIT = 20;
const MAX_QUERY_LENGTH = 64;

const CATEGORY_SORT_RANK: Readonly<Record<InstrumentCategory, number>> = Object.freeze({
  'core-index': 0,
  'sector-index': 1,
  stock: 2,
  'extended-index': 3,
});

const EMPTY_INSTRUMENTS: readonly Readonly<MasterInstrument>[] = Object.freeze([]);
const EMPTY_ALIASES: readonly string[] = Object.freeze([]);

interface UnifiedSearchEntry {
  readonly item: Readonly<MasterInstrument>;
  readonly symbolLower: string;
  readonly symbolCompact: string;
  readonly nameLower: string;
  readonly sectorLower: string;
  readonly aliasesLower: readonly string[];
  readonly nameWords: readonly string[];
  readonly haystack: string;
}

interface CompiledUniverseState {
  readonly snapshot: Readonly<UniverseSnapshot>;
  readonly searchEntries: readonly UnifiedSearchEntry[];
}

interface CompactPersistedStock {
  readonly s: string;
  readonly n: string;
  readonly k: string;
  readonly c?: string | null;
  readonly l?: number | null;
  readonly a?: readonly string[];
}

interface PersistedUniversePayload {
  readonly schema: 1;
  readonly revision: number;
  readonly savedAt: number;
  readonly meta: CatalogueMeta;
  readonly stocks: readonly CompactPersistedStock[];
}

interface BroadcastUniverseMessage {
  readonly type: 'universe-update';
  readonly senderId: string;
  readonly payload: PersistedUniversePayload;
}

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function createBaselineMeta(): Readonly<CatalogueMeta> {
  return Object.freeze({
    source: MASTER_STOCKS_BASELINE_META.source,
    sourceDate: MASTER_STOCKS_BASELINE_META.sourceDate,
    updatedAt: null,
    lastVerifiedAt: null,
    lastVerifiedDate: null,
    lastSyncPass: null,
    lastSyncError: null,
    revision: 0,
  });
}

function normalizeCatalogueMeta(
  raw: unknown,
  fallbackRevision: number,
  fallbackDate: string
): Readonly<CatalogueMeta> {
  const base = createBaselineMeta();
  if (!isPlainRecord(raw)) {
    return Object.freeze({
      ...base,
      source: fallbackRevision > 0 ? 'live-server' : base.source,
      sourceDate: isValidIsoDate(fallbackDate) ? fallbackDate : base.sourceDate,
      revision: Math.max(0, Math.floor(fallbackRevision)),
    });
  }

  const revision =
    typeof raw.revision === 'number' && Number.isFinite(raw.revision) && raw.revision >= 0
      ? Math.floor(raw.revision)
      : Math.max(0, Math.floor(fallbackRevision));

  return Object.freeze({
    source:
      typeof raw.source === 'string' && raw.source.trim()
        ? raw.source.trim()
        : base.source,
    sourceDate: isValidIsoDate(raw.sourceDate)
      ? raw.sourceDate
      : isValidIsoDate(fallbackDate)
        ? fallbackDate
        : base.sourceDate,
    updatedAt:
      typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
        ? raw.updatedAt
        : null,
    lastVerifiedAt:
      typeof raw.lastVerifiedAt === 'number' && Number.isFinite(raw.lastVerifiedAt)
        ? raw.lastVerifiedAt
        : null,
    lastVerifiedDate: isValidIsoDate(raw.lastVerifiedDate)
      ? raw.lastVerifiedDate
      : null,
    lastSyncPass:
      typeof raw.lastSyncPass === 'string' && raw.lastSyncPass.trim()
        ? raw.lastSyncPass.trim()
        : null,
    lastSyncError:
      typeof raw.lastSyncError === 'string' && raw.lastSyncError.trim()
        ? raw.lastSyncError.trim()
        : null,
    revision,
  });
}

/**
 * Validates and normalizes incoming F&O equity rows into strictly spot-only
 * frozen `MasterInstrument` records, preserving real exchange `lotSize` and
 * backfilling verified primary sectors without ever guessing unknown tickers.
 */
function normalizeIncomingStocks(
  rawItems: readonly unknown[]
): readonly Readonly<MasterInstrument>[] | null {
  if (!Array.isArray(rawItems)) {
    return null;
  }

  const seenSymbols = new Set<string>();
  const seenKeys = new Set<string>();
  const normalized: Readonly<MasterInstrument>[] = [];

  for (const raw of rawItems) {
    if (!isPlainRecord(raw)) {
      continue;
    }

    const rawCategory =
      typeof raw.category === 'string' ? raw.category.trim().toLowerCase() : 'stock';
    if (rawCategory !== 'stock' || raw.isIndex === true) {
      continue;
    }

    const symbol =
      typeof raw.symbol === 'string' ? raw.symbol.trim().toUpperCase() : '';
    const instrumentKey =
      typeof raw.instrumentKey === 'string'
        ? raw.instrumentKey.trim().toUpperCase()
        : '';

    if (
      !symbol ||
      !SYMBOL_RE.test(symbol) ||
      !isSpotInstrumentKey(instrumentKey) ||
      !NSE_EQUITY_KEY_RE.test(instrumentKey)
    ) {
      continue;
    }

    if (seenSymbols.has(symbol) || seenKeys.has(instrumentKey)) {
      continue;
    }

    const name =
      typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : symbol;

    const rawSector =
      typeof raw.sector === 'string' && raw.sector.trim() ? raw.sector.trim() : null;
    const sector = rawSector ?? resolveStockSector(symbol);
    const sectorSlug = sector ? slugifySector(sector) : null;

    const lotCandidate =
      typeof raw.lotSize === 'number' &&
      Number.isInteger(raw.lotSize) &&
      raw.lotSize > 0 &&
      raw.lotSize <= 1_000_000
        ? raw.lotSize
        : null;

    const aliasSet = new Set<string>(getStockAliases(symbol));
    if (Array.isArray(raw.aliases)) {
      for (const a of raw.aliases) {
        if (typeof a === 'string' && a.trim()) {
          aliasSet.add(a.trim().toUpperCase());
        }
      }
    }
    const aliases =
      aliasSet.size > 0
        ? Object.freeze([...aliasSet].sort((a, b) => a.localeCompare(b)))
        : EMPTY_ALIASES;

    seenSymbols.add(symbol);
    seenKeys.add(instrumentKey);

    normalized.push(
      Object.freeze({
        symbol,
        name,
        instrumentKey,
        isIndex: false,
        category: 'stock' as const,
        sector,
        sectorSlug,
        lotSize: lotCandidate,
        exchange: 'NSE',
        aliases,
      })
    );
  }

  if (
    normalized.length < MIN_VALID_FNO_STOCKS ||
    normalized.length > MAX_VALID_FNO_STOCKS
  ) {
    return null;
  }

  normalized.sort((a, b) => a.symbol.localeCompare(b.symbol));
  return Object.freeze(normalized);
}

/**
 * Computes exact structural (`added`, `removed`, `keyChanged`) and metadata
 * (`metaChanged`: sector/lotSize) diff between two active F&O stock lists.
 */
function computeUniverseDiff(
  prevStocks: readonly Readonly<MasterInstrument>[],
  nextStocks: readonly Readonly<MasterInstrument>[]
): Readonly<CatalogueDiff> {
  const prevMap = new Map<string, Readonly<MasterInstrument>>();
  for (const s of prevStocks) {
    prevMap.set(s.symbol, s);
  }

  const nextMap = new Map<string, Readonly<MasterInstrument>>();
  for (const s of nextStocks) {
    nextMap.set(s.symbol, s);
  }

  const added: string[] = [];
  const removed: string[] = [];
  const keyChanged: string[] = [];
  const metaChanged: string[] = [];

  for (const [sym, nextRec] of nextMap.entries()) {
    const prevRec = prevMap.get(sym);
    if (!prevRec) {
      added.push(sym);
    } else if (
      prevRec.instrumentKey.toUpperCase() !== nextRec.instrumentKey.toUpperCase()
    ) {
      keyChanged.push(sym);
    } else if (
      (prevRec.sector ?? null) !== (nextRec.sector ?? null) ||
      (prevRec.lotSize ?? null) !== (nextRec.lotSize ?? null)
    ) {
      metaChanged.push(sym);
    }
  }

  for (const sym of prevMap.keys()) {
    if (!nextMap.has(sym)) {
      removed.push(sym);
    }
  }

  added.sort((a, b) => a.localeCompare(b));
  removed.sort((a, b) => a.localeCompare(b));
  keyChanged.sort((a, b) => a.localeCompare(b));
  metaChanged.sort((a, b) => a.localeCompare(b));

  const changed =
    added.length > 0 ||
    removed.length > 0 ||
    keyChanged.length > 0 ||
    metaChanged.length > 0;

  return Object.freeze({
    changed,
    added: Object.freeze(added),
    removed: Object.freeze(removed),
    keyChanged: Object.freeze(keyChanged),
    metaChanged: Object.freeze(metaChanged),
  });
}

/**
 * Compiles one complete, immutable, multi-indexed `CompiledUniverseState` in a
 * single deterministic pass before atomic publication.
 */
function compileUniverseState(params: {
  readonly stocks: readonly Readonly<MasterInstrument>[];
  readonly revision: number;
  readonly localVersion: number;
  readonly source: UniverseSource;
  readonly syncStatus: UniverseSyncStatus;
  readonly lastSyncedAt: number | null;
  readonly lastError: string | null;
  readonly meta: Readonly<CatalogueMeta>;
}): CompiledUniverseState {
  const { stocks } = params;

  const serverTrackedInstruments: readonly Readonly<MasterInstrument>[] =
    Object.freeze([...SERVER_TRACKED_INDICES, ...stocks]);

  const allInstruments: readonly Readonly<MasterInstrument>[] = Object.freeze([
    ...CORE_INDICES,
    ...SECTOR_INDICES,
    ...stocks,
    ...EXTENDED_INDICES,
  ]);

  const bySymbol = new Map<string, Readonly<MasterInstrument>>();
  const byKey = new Map<string, Readonly<MasterInstrument>>();
  const byIsin = new Map<string, Readonly<MasterInstrument>>();
  const stockSymbolSet = new Set<string>();
  const sectorBuckets = new Map<string, Readonly<MasterInstrument>[]>();
  const spotKeys: string[] = [];
  const spotKeySeen = new Set<string>();

  for (const item of allInstruments) {
    bySymbol.set(item.symbol, item);

    const upperPipe = item.instrumentKey.toUpperCase();
    const upperColon = upperPipe.replace('|', ':');
    if (!byKey.has(upperPipe)) {
      byKey.set(upperPipe, item);
    }
    if (!byKey.has(upperColon)) {
      byKey.set(upperColon, item);
    }

    if (item.category === 'stock') {
      stockSymbolSet.add(item.symbol);
      const isin = extractIsinFromKey(item.instrumentKey);
      if (isin) {
        byIsin.set(isin, item);
      }
      const slug = item.sectorSlug || UNCLASSIFIED_SECTOR_SLUG;
      let bucket = sectorBuckets.get(slug);
      if (!bucket) {
        bucket = [];
        sectorBuckets.set(slug, bucket);
      }
      bucket.push(item);
    }
  }

  for (const item of serverTrackedInstruments) {
    const keyUpper = item.instrumentKey.toUpperCase();
    if (!spotKeySeen.has(keyUpper)) {
      spotKeySeen.add(keyUpper);
      spotKeys.push(item.instrumentKey);
    }
  }

  const frozenBySector = new Map<string, readonly Readonly<MasterInstrument>[]>();
  for (const [slug, list] of sectorBuckets.entries()) {
    list.sort((a, b) => a.symbol.localeCompare(b.symbol));
    frozenBySector.set(slug, Object.freeze(list));
  }

  const sectorGroups = buildMasterSectorGroups(stocks);

  const searchEntries: UnifiedSearchEntry[] = allInstruments.map((item) => {
    const symbolLower = item.symbol.toLowerCase();
    const symbolCompact = symbolLower.replace(/[^a-z0-9&]+/g, '');
    const nameLower = item.name.toLowerCase();
    const sectorLower = item.sector ? item.sector.toLowerCase() : '';
    const aliasesLower = (item.aliases ?? EMPTY_ALIASES).map((a) =>
      a.toLowerCase()
    );
    const nameWords = nameLower.split(/[^a-z0-9&]+/).filter(Boolean);
    const haystack = [symbolLower, nameLower, sectorLower, ...aliasesLower]
      .filter(Boolean)
      .join(' ');

    return {
      item,
      symbolLower,
      symbolCompact,
      nameLower,
      sectorLower,
      aliasesLower,
      nameWords,
      haystack,
    };
  });

  const counts: Readonly<CatalogueCounts> = Object.freeze({
    coreIndicesCount: CORE_INDICES.length,
    sectorIndicesCount: SECTOR_INDICES.length,
    stocksCount: stocks.length,
    totalUniqueSpotCount: serverTrackedInstruments.length,
  });

  const snapshot: Readonly<UniverseSnapshot> = Object.freeze({
    revision: Math.max(0, Math.floor(params.revision)),
    localVersion: params.localVersion,
    source: params.source,
    syncStatus: params.syncStatus,
    lastSyncedAt: params.lastSyncedAt,
    lastError: params.lastError,
    meta: params.meta,
    counts,
    coreIndices: CORE_INDICES,
    sectorIndices: SECTOR_INDICES,
    extendedIndices: EXTENDED_INDICES,
    stocks,
    serverTrackedInstruments,
    allInstruments,
    trackedSpotKeys: Object.freeze(spotKeys),
    sectorGroups,
    bySymbol,
    byKey,
    byIsin,
    bySectorSlug: frozenBySector,
    stockSymbolSet,
  });

  return {
    snapshot,
    searchEntries: Object.freeze(searchEntries),
  };
}
function encodePersistedPayload(
  snapshot: Readonly<UniverseSnapshot>,
  savedAt: number
): PersistedUniversePayload {
  return {
    schema: 1,
    revision: snapshot.revision,
    savedAt,
    meta: snapshot.meta,
    stocks: snapshot.stocks.map((item): CompactPersistedStock => {
      const compact: CompactPersistedStock = {
        s: item.symbol,
        n: item.name,
        k: item.instrumentKey,
        ...(item.sector ? { c: item.sector } : {}),
        ...(typeof item.lotSize === 'number' && item.lotSize > 0
          ? { l: item.lotSize }
          : {}),
        ...(item.aliases && item.aliases.length > 0 ? { a: item.aliases } : {}),
      };
      return compact;
    }),
  };
}

function decodePersistedPayload(raw: unknown): {
  readonly revision: number;
  readonly savedAt: number;
  readonly meta: Readonly<CatalogueMeta>;
  readonly stocks: readonly Readonly<MasterInstrument>[];
} | null {
  if (!isPlainRecord(raw) || raw.schema !== 1 || !Array.isArray(raw.stocks)) {
    return null;
  }

  const revision =
    typeof raw.revision === 'number' && Number.isFinite(raw.revision) && raw.revision >= 0
      ? Math.floor(raw.revision)
      : 0;
  const savedAt =
    typeof raw.savedAt === 'number' && Number.isFinite(raw.savedAt) && raw.savedAt > 0
      ? raw.savedAt
      : 0;

  const meta = normalizeCatalogueMeta(
    raw.meta,
    revision,
    MASTER_STOCKS_BASELINE_META.sourceDate
  );

  // Anti-rollback guard: never restore a persisted snapshot older than the bundled baseline.
  if (meta.sourceDate < MASTER_STOCKS_BASELINE_META.sourceDate) {
    return null;
  }

  const expandedRows = raw.stocks.map((row) => {
    if (!isPlainRecord(row)) {
      return null;
    }
    return {
      symbol: row.s,
      name: row.n,
      instrumentKey: row.k,
      category: 'stock',
      isIndex: false,
      sector: row.c ?? null,
      lotSize: row.l ?? null,
      aliases: row.a,
    };
  });

  const normalized = normalizeIncomingStocks(expandedRows);
  if (!normalized) {
    return null;
  }

  return {
    revision: Math.max(revision, meta.revision),
    savedAt,
    meta,
    stocks: normalized,
  };
}

function readPersistedSnapshot(storageKey: string): ReturnType<typeof decodePersistedPayload> {
  if (typeof globalThis.localStorage === 'undefined') {
    return null;
  }
  try {
    const rawText = globalThis.localStorage.getItem(storageKey);
    if (!rawText) {
      return null;
    }
    return decodePersistedPayload(JSON.parse(rawText));
  } catch {
    return null;
  }
}

function writePersistedSnapshot(
  storageKey: string,
  payload: PersistedUniversePayload
): void {
  if (typeof globalThis.localStorage === 'undefined') {
    return;
  }
  try {
    globalThis.localStorage.setItem(storageKey, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode security errors cleanly.
  }
}

function makeTabSenderId(): string {
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Creates an isolated reactive `UNIVERSE_STORE` instance with atomic snapshot
 * swaps, `localStorage` anti-rollback persistence, `BroadcastChannel` tab sync,
 * singleflight `/api/instruments` ETag-304 refreshes, and 7-tier search.
 */
export function createUniverseStore(
  options?: UniverseStoreOptions
): UniverseStoreInstance {
  const storageKey = options?.storageKey ?? DEFAULT_STORAGE_KEY;
  const channelName = options?.broadcastChannelName ?? DEFAULT_BROADCAST_CHANNEL;
  const enablePersistence = options?.enablePersistence !== false;
  const enableBroadcastSync = options?.enableBroadcastSync !== false;
  const ttlMs = Math.max(5_000, options?.ttlMs ?? DEFAULT_SYNC_TTL_MS);
  const swrMs = Math.max(0, options?.swrMs ?? DEFAULT_SYNC_SWR_MS);
  const now = options?.now ?? Date.now;
  const senderId = makeTabSenderId();

  let localVersion = 1;
  let state: CompiledUniverseState = (() => {
    if (enablePersistence) {
      const restored = readPersistedSnapshot(storageKey);
      if (restored) {
        return compileUniverseState({
          stocks: restored.stocks,
          revision: restored.revision,
          localVersion,
          source: 'local-storage',
          syncStatus: 'idle',
          lastSyncedAt: restored.savedAt > 0 ? restored.savedAt : null,
          lastError: null,
          meta: restored.meta,
        });
      }
    }

    return compileUniverseState({
      stocks: MASTER_STOCKS,
      revision: 0,
      localVersion,
      source: 'bundled-snapshot',
      syncStatus: 'idle',
      lastSyncedAt: null,
      lastError: null,
      meta: createBaselineMeta(),
    });
  })();

  const storeListeners = new Set<() => void>();
  const rotationListeners = new Set<(event: UniverseRotationEvent) => void>();

  let syncInFlight: Promise<Readonly<UniverseSnapshot>> | null = null;
  let destroyed = false;

  function emitStoreChange(): void {
    for (const listener of storeListeners) {
      try {
        listener();
      } catch {
        // Isolate subscriber errors to keep reactive graph healthy.
      }
    }
  }

  function emitRotation(event: UniverseRotationEvent): void {
    for (const listener of rotationListeners) {
      try {
        listener(event);
      } catch {
        // Isolate rotation subscriber errors.
      }
    }
  }

  /**
   * Lightweight status/timestamp snapshot update without recompiling O(1) maps.
   */
  function patchStatus(patch: {
    readonly syncStatus?: UniverseSyncStatus;
    readonly lastSyncedAt?: number | null;
    readonly lastError?: string | null;
  }): void {
    const prev = state.snapshot;
    const nextSyncStatus = patch.syncStatus ?? prev.syncStatus;
    const nextLastSyncedAt =
      patch.lastSyncedAt !== undefined ? patch.lastSyncedAt : prev.lastSyncedAt;
    const nextLastError =
      patch.lastError !== undefined ? patch.lastError : prev.lastError;

    if (
      nextSyncStatus === prev.syncStatus &&
      nextLastSyncedAt === prev.lastSyncedAt &&
      nextLastError === prev.lastError
    ) {
      return;
    }

    localVersion += 1;
    state = {
      searchEntries: state.searchEntries,
      snapshot: Object.freeze({
        ...prev,
        localVersion,
        syncStatus: nextSyncStatus,
        lastSyncedAt: nextLastSyncedAt,
        lastError: nextLastError,
      }),
    };
    emitStoreChange();
  }

  let broadcastChannel: BroadcastChannel | null = null;

  function broadcastUpdate(payload: PersistedUniversePayload): void {
    if (!broadcastChannel || destroyed) {
      return;
    }
    try {
      const msg: BroadcastUniverseMessage = {
        type: 'universe-update',
        senderId,
        payload,
      };
      broadcastChannel.postMessage(msg);
    } catch {
      // Ignore closed/unsupported BroadcastChannel errors.
    }
  }

  /**
   * Atomically swaps validated stocks & catalogue metadata into the active
   * universe, persists to `localStorage`, broadcasts to sibling tabs, and
   * emits structured `UniverseRotationEvent` diffs on real changes.
   */
  function commitStocksUpdate(params: {
    readonly stocks: readonly Readonly<MasterInstrument>[];
    readonly revision: number;
    readonly meta: Readonly<CatalogueMeta>;
    readonly source: UniverseSource;
    readonly syncedAt: number;
    readonly persist: boolean;
    readonly broadcast: boolean;
  }): UniverseRotationEvent | null {
    const prevSnap = state.snapshot;

    // Anti-rollback protection against stale cross-tab or delayed responses.
    if (
      params.source !== 'live-server' &&
      params.meta.sourceDate < prevSnap.meta.sourceDate
    ) {
      return null;
    }

    const diff = computeUniverseDiff(prevSnap.stocks, params.stocks);
    const revisionChanged = params.revision !== prevSnap.revision;
    const metaChanged =
      params.meta.sourceDate !== prevSnap.meta.sourceDate ||
      params.meta.lastVerifiedAt !== prevSnap.meta.lastVerifiedAt ||
      params.meta.lastSyncPass !== prevSnap.meta.lastSyncPass;

    if (!diff.changed && !revisionChanged && !metaChanged) {
      patchStatus({
        syncStatus: 'ready',
        lastSyncedAt: params.syncedAt,
        lastError: null,
      });
      return null;
    }

    localVersion += 1;
    const nextCompiled = compileUniverseState({
      stocks: params.stocks,
      revision: params.revision,
      localVersion,
      source: params.source,
      syncStatus: 'ready',
      lastSyncedAt: params.syncedAt,
      lastError: null,
      meta: params.meta,
    });

    state = nextCompiled;

    if (params.persist || params.broadcast) {
      const encoded = encodePersistedPayload(nextCompiled.snapshot, params.syncedAt);
      if (params.persist && enablePersistence) {
        writePersistedSnapshot(storageKey, encoded);
      }
      if (params.broadcast && enableBroadcastSync) {
        broadcastUpdate(encoded);
      }
    }

    emitStoreChange();

    const structural =
      diff.added.length > 0 ||
      diff.removed.length > 0 ||
      diff.keyChanged.length > 0;

    if (diff.changed || revisionChanged) {
      const event: UniverseRotationEvent = Object.freeze({
        prevRevision: prevSnap.revision,
        nextRevision: nextCompiled.snapshot.revision,
        source: params.source,
        structural,
        diff,
        snapshot: nextCompiled.snapshot,
        at: params.syncedAt,
      });
      emitRotation(event);
      return event;
    }

    return null;
  }

  if (
    enableBroadcastSync &&
    typeof globalThis.BroadcastChannel === 'function'
  ) {
    try {
      broadcastChannel = new globalThis.BroadcastChannel(channelName);
      broadcastChannel.onmessage = (evt: MessageEvent<unknown>): void => {
        if (destroyed || !isPlainRecord(evt.data)) {
          return;
        }
        if (
          evt.data.type !== 'universe-update' ||
          evt.data.senderId === senderId
        ) {
          return;
        }
        const decoded = decodePersistedPayload(evt.data.payload);
        if (!decoded) {
          return;
        }
        const curr = state.snapshot;
        if (
          decoded.revision < curr.revision &&
          decoded.meta.sourceDate <= curr.meta.sourceDate
        ) {
          return;
        }
        commitStocksUpdate({
          stocks: decoded.stocks,
          revision: decoded.revision,
          meta: decoded.meta,
          source: 'broadcast-sync',
          syncedAt: decoded.savedAt || now(),
          persist: false,
          broadcast: false,
        });
      };
    } catch {
      broadcastChannel = null;
    }
  }

  function applyServerResponse(
    response: InstrumentsApiResponse,
    source: UniverseSource = 'live-server'
  ): UniverseRotationEvent | null {
    if (!isPlainRecord(response) || !Array.isArray(response.instruments)) {
      return null;
    }

    const normalizedStocks = normalizeIncomingStocks(response.instruments);
    if (!normalizedStocks) {
      return null;
    }

    const nextRevision =
      typeof response.revision === 'number' &&
      Number.isFinite(response.revision) &&
      response.revision >= 0
        ? Math.floor(response.revision)
        : state.snapshot.revision;

    const meta = normalizeCatalogueMeta(
      response.meta,
      nextRevision,
      typeof response.date === 'string'
        ? response.date
        : MASTER_STOCKS_BASELINE_META.sourceDate
    );

    return commitStocksUpdate({
      stocks: normalizedStocks,
      revision: Math.max(nextRevision, meta.revision),
      meta,
      source,
      syncedAt: now(),
      persist: true,
      broadcast: true,
    });
  }

  async function syncFromServer(
    syncOpts?: UniverseSyncOptions
  ): Promise<Readonly<UniverseSnapshot>> {
    if (destroyed) {
      return state.snapshot;
    }

    const forceRefresh = Boolean(syncOpts?.forceRefresh);
    if (syncInFlight && !forceRefresh && !syncOpts?.signal) {
      return syncInFlight;
    }

    if (forceRefresh) {
      invalidateCacheTag(CACHE_TAGS.INSTRUMENTS);
    }

    patchStatus({ syncStatus: 'syncing', lastError: null });

    const run = (async (): Promise<Readonly<UniverseSnapshot>> => {
      try {
        const result = await cachedGetJson<InstrumentsApiResponse>(
          API_ENDPOINTS.INSTRUMENTS,
          {
            ttlMs,
            staleWhileRevalidateMs: swrMs,
            timeoutMs: syncOpts?.timeoutMs ?? API_TIMEOUTS.INSTRUMENTS,
            forceRefresh,
            signal: syncOpts?.signal,
            tags: [CACHE_TAGS.INSTRUMENTS],
          }
        );

        if (destroyed) {
          return state.snapshot;
        }

        if (result.notModified && state.snapshot.source === 'live-server') {
          patchStatus({
            syncStatus: 'ready',
            lastSyncedAt: now(),
            lastError: null,
          });
          return state.snapshot;
        }

        const applied = applyServerResponse(result.data, 'live-server');
        if (!applied) {
          patchStatus({
            syncStatus:
              state.snapshot.source === 'live-server' ? 'ready' : 'error',
            lastError: 'Server returned invalid instrument catalogue payload.',
          });
        }

        return state.snapshot;
      } catch (err) {
        if (!destroyed) {
          const isAbort = isRequestCacheError(err) && err.code === 'ABORTED';
          if (isAbort) {
            patchStatus({
              syncStatus:
                state.snapshot.lastSyncedAt !== null ? 'ready' : 'idle',
            });
          } else {
            const message =
              err instanceof Error && err.message
                ? err.message
                : 'Failed to sync instrument universe from server.';
            patchStatus({
              syncStatus: 'error',
              lastError: message,
            });
          }
        }
        throw err;
      }
    })();

    if (!syncOpts?.signal) {
      const wrapped = run.finally(() => {
        if (syncInFlight === wrapped) {
          syncInFlight = null;
        }
      });
      syncInFlight = wrapped;
      return wrapped;
    }

    return run;
  }

  async function fetchStatus(
    signal?: AbortSignal | null
  ): Promise<InstrumentsStatusApiResponse> {
    const res = await cachedGetJson<InstrumentsStatusApiResponse>(
      API_ENDPOINTS.INSTRUMENTS_STATUS,
      {
        ttlMs: 10_000,
        staleWhileRevalidateMs: 15_000,
        timeoutMs: API_TIMEOUTS.STATUS,
        signal,
        tags: [CACHE_TAGS.INSTRUMENTS, CACHE_TAGS.STATUS],
      }
    );
    return res.data;
  }

  async function triggerServerSync(
    syncOpts?: UniverseManualSyncOptions
  ): Promise<InstrumentsSyncApiResponse> {
    const headers: Record<string, string> = {};
    if (typeof syncOpts?.syncKey === 'string' && syncOpts.syncKey.trim()) {
      headers['X-Sync-Key'] = syncOpts.syncKey.trim();
    }

    const res = await fetchJsonNoCache<InstrumentsSyncApiResponse>(
      API_ENDPOINTS.INSTRUMENTS_SYNC,
      {
        method: 'POST',
        timeoutMs: syncOpts?.timeoutMs ?? API_TIMEOUTS.INSTRUMENTS_SYNC,
        headers,
        signal: syncOpts?.signal,
        disableRetry: true,
      }
    );

    invalidateCacheTag(CACHE_TAGS.INSTRUMENTS);
    await syncFromServer({ forceRefresh: true, signal: syncOpts?.signal });
    return res.data;
  }

  function handleSseEvent(
    event: SseStatusEvent
  ): Promise<Readonly<UniverseSnapshot>> | null {
    if (destroyed || !event) {
      return null;
    }

    const isRotationEvent = event.event === 'catalogue-rotated';
    const incomingRev =
      typeof event.revision === 'number' && Number.isFinite(event.revision)
        ? Math.floor(event.revision)
        : null;

    const hasNewerRevision =
      incomingRev !== null && incomingRev > state.snapshot.revision;

    if (!isRotationEvent && !hasNewerRevision) {
      return null;
    }

    return syncFromServer({ forceRefresh: true });
  }
  /**
   * Resolves any index or live F&O stock across canonical tickers, display
   * aliases, 8 historical NSE renames, Upstox spot keys (`|` or `:`), raw
   * 12-char `INE...` ISINs, and broker/Yahoo notations (`NSE:`, `.NS`, `-EQ`).
   */
  function resolveSymbol(query: unknown): string | null {
    if (typeof query !== 'string' || !query.trim()) {
      return null;
    }

    const idxSym = resolveIndexSymbol(query);
    if (idxSym) {
      return idxSym;
    }

    const snap = state.snapshot;
    const upper = query.trim().toUpperCase();

    if (snap.bySymbol.has(upper)) {
      return upper;
    }

    if (Object.hasOwn(STOCK_RENAME_ALIAS_MAP, upper)) {
      const target = STOCK_RENAME_ALIAS_MAP[upper];
      if (target && snap.bySymbol.has(target)) {
        return target;
      }
    }

    const byKey = snap.byKey.get(upper);
    if (byKey) {
      return byKey.symbol;
    }

    const byIsin = snap.byIsin.get(upper);
    if (byIsin) {
      return byIsin.symbol;
    }

    const cleaned = upper
      .replace(/^(NSE|BSE):/, '')
      .replace(/^(NSE_EQ|BSE_EQ|NSE_INDEX|BSE_INDEX)[|:]/, '')
      .replace(/\.(NS|BO)$/, '')
      .replace(/-(EQ|BE|BL|SM)$/, '')
      .trim();

    if (snap.bySymbol.has(cleaned)) {
      return cleaned;
    }

    const cleanedIsin = snap.byIsin.get(cleaned);
    if (cleanedIsin) {
      return cleanedIsin.symbol;
    }

    if (Object.hasOwn(STOCK_RENAME_ALIAS_MAP, cleaned)) {
      const target = STOCK_RENAME_ALIAS_MAP[cleaned];
      if (target && snap.bySymbol.has(target)) {
        return target;
      }
    }

    return null;
  }

  /**
   * Resolves any instrument input directly to its canonical live quote key in
   * `MARKET_STORE` (transparently routing shared-key `NIFTY_FIN_SERVICE` ->
   * `FINNIFTY` so live quotes never appear missing).
   */
  function resolveQuoteSymbol(query: unknown): string | null {
    const idxQuoteSym = resolveIndexQuoteSymbol(query);
    if (idxQuoteSym) {
      return idxQuoteSym;
    }
    return resolveSymbol(query);
  }

  function getInstrument(query: unknown): Readonly<MasterInstrument> | undefined {
    const sym = resolveSymbol(query);
    return sym ? state.snapshot.bySymbol.get(sym) : undefined;
  }

  function hasInstrument(query: unknown): boolean {
    return getInstrument(query) !== undefined;
  }

  function resolveKey(query: unknown): string | null {
    return getInstrument(query)?.instrumentKey ?? null;
  }

  function resolveLotSize(query: unknown): number | null {
    const lot = getInstrument(query)?.lotSize;
    return typeof lot === 'number' && Number.isInteger(lot) && lot > 0 ? lot : null;
  }

  function isIndex(symbol: unknown): boolean {
    const resolved = resolveSymbol(symbol);
    return (
      resolved !== null &&
      (CORE_INDEX_SET.has(resolved) ||
        SECTOR_INDEX_SET.has(resolved) ||
        EXTENDED_INDEX_SET.has(resolved) ||
        INDEX_BY_SYMBOL.has(resolved))
    );
  }

  function isStock(symbol: unknown): boolean {
    const resolved = resolveSymbol(symbol);
    return resolved !== null && state.snapshot.stockSymbolSet.has(resolved);
  }

  function getSectorGroups(): readonly Readonly<MasterSector>[] {
    return state.snapshot.sectorGroups;
  }

  function getStocksBySector(
    sectorOrSlug: unknown
  ): readonly Readonly<MasterInstrument>[] {
    const slug = resolveSectorSlug(sectorOrSlug) ?? slugifySector(sectorOrSlug);
    if (!slug) {
      return EMPTY_INSTRUMENTS;
    }
    return state.snapshot.bySectorSlug.get(slug) ?? EMPTY_INSTRUMENTS;
  }

  function getStocksByBoardCard(
    indexOrSlug: unknown
  ): readonly Readonly<MasterInstrument>[] {
    const slugs = getStockSectorSlugsForBoardCard(indexOrSlug);
    if (slugs.length === 0) {
      return EMPTY_INSTRUMENTS;
    }

    const bySector = state.snapshot.bySectorSlug;
    if (slugs.length === 1) {
      const single = slugs[0];
      return single ? (bySector.get(single) ?? EMPTY_INSTRUMENTS) : EMPTY_INSTRUMENTS;
    }

    const seen = new Set<string>();
    const merged: Readonly<MasterInstrument>[] = [];
    for (const slug of slugs) {
      const bucket = bySector.get(slug);
      if (!bucket) {
        continue;
      }
      for (const item of bucket) {
        if (!seen.has(item.symbol)) {
          seen.add(item.symbol);
          merged.push(item);
        }
      }
    }

    merged.sort((a, b) => a.symbol.localeCompare(b.symbol));
    return Object.freeze(merged);
  }

  function getPeers(symbol: string, limit = 15): readonly MasterInstrument[] {
    const canonical = resolveSymbol(symbol);
    if (!canonical) {
      return EMPTY_INSTRUMENTS;
    }
    return getSectorPeers(canonical, state.snapshot.stocks, limit);
  }

  function matchesCategory(
    item: Readonly<MasterInstrument>,
    category: InstrumentCategoryFilter,
    includeExtended: boolean
  ): boolean {
    if (item.category === 'extended-index' && !includeExtended) {
      return false;
    }
    if (category === 'all') {
      return true;
    }
    if (category === 'indices') {
      return (
        item.category === 'core-index' ||
        item.category === 'sector-index' ||
        (includeExtended && item.category === 'extended-index')
      );
    }
    return item.category === category;
  }

  /**
   * Unified 7-tier ranked search across all live indices and dynamic F&O stocks:
   *   1000 exact symbol -> 900 resolved alias/ISIN/key -> 750 symbol prefix ->
   *   600 alias match -> 400 name word start -> 200 substring -> 180 multi-token.
   */
  function searchRanked(
    rawQuery: string,
    searchOpts?: UniverseSearchOptions
  ): readonly UniverseSearchHit[] {
    const q =
      typeof rawQuery === 'string'
        ? rawQuery.trim().slice(0, MAX_QUERY_LENGTH)
        : '';
    const category: InstrumentCategoryFilter = searchOpts?.category ?? 'all';
    const includeExtended = searchOpts?.includeExtended !== false;
    const limit = Math.max(
      1,
      Math.min(
        MAX_SEARCH_LIMIT,
        typeof searchOpts?.limit === 'number' && Number.isFinite(searchOpts.limit)
          ? Math.floor(searchOpts.limit)
          : DEFAULT_SEARCH_LIMIT
      )
    );

    let allowedSectorSlugs: ReadonlySet<string> | null = null;
    if (typeof searchOpts?.sector === 'string' && searchOpts.sector.trim()) {
      const exactStockSector = getStockSectorSpec(searchOpts.sector);
      const set = new Set<string>();
      if (exactStockSector) {
        set.add(exactStockSector.slug);
      } else {
        const rolled = getStockSectorSlugsForBoardCard(searchOpts.sector);
        const direct =
          resolveSectorSlug(searchOpts.sector) ?? slugifySector(searchOpts.sector);
        for (const s of rolled) {
          set.add(s);
        }
        if (direct) {
          set.add(direct);
        }
      }
      if (set.size > 0) {
        allowedSectorSlugs = set;
      }
    }

    if (!q) {
      const filtered: UniverseSearchHit[] = [];
      for (const entry of state.searchEntries) {
        const item = entry.item;
        if (!matchesCategory(item, category, includeExtended)) {
          continue;
        }
        if (
          allowedSectorSlugs &&
          (!item.sectorSlug || !allowedSectorSlugs.has(item.sectorSlug))
        ) {
          continue;
        }
        filtered.push({ item, score: 100 });
        if (filtered.length >= limit) {
          break;
        }
      }
      return filtered;
    }

    const qLower = q.toLowerCase();
    const qCompact = qLower.replace(/[^a-z0-9&]+/g, '');
    const qTokens = qLower.split(/\s+/).filter((t) => t.length >= 2);
    const resolvedSym = resolveSymbol(q);

    const hits: UniverseSearchHit[] = [];

    for (const entry of state.searchEntries) {
      const item = entry.item;
      if (!matchesCategory(item, category, includeExtended)) {
        continue;
      }
      if (
        allowedSectorSlugs &&
        (!item.sectorSlug || !allowedSectorSlugs.has(item.sectorSlug))
      ) {
        continue;
      }

      let score = 0;

      if (entry.symbolLower === qLower) {
        score = 1_000;
      } else if (resolvedSym !== null && item.symbol === resolvedSym) {
        score = 900;
      } else if (
        entry.symbolLower.startsWith(qLower) ||
        (qCompact.length >= 2 && entry.symbolCompact.startsWith(qCompact))
      ) {
        score = 750;
      } else if (
        entry.aliasesLower.some((a) => a === qLower || a.startsWith(qLower))
      ) {
        score = 600;
      } else if (
        entry.nameLower.startsWith(qLower) ||
        entry.nameWords.some((w) => w.startsWith(qLower))
      ) {
        score = 400;
      } else if (
        entry.symbolLower.includes(qLower) ||
        entry.nameLower.includes(qLower) ||
        (entry.sectorLower && entry.sectorLower.includes(qLower)) ||
        entry.aliasesLower.some((a) => a.includes(qLower))
      ) {
        score = 200;
      } else if (
        qTokens.length >= 2 &&
        qTokens.every((tok) => entry.haystack.includes(tok))
      ) {
        score = 180;
      }

      if (score > 0) {
        hits.push({ item, score });
      }
    }

    hits.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      const rankA = CATEGORY_SORT_RANK[a.item.category] ?? 9;
      const rankB = CATEGORY_SORT_RANK[b.item.category] ?? 9;
      if (rankA !== rankB) {
        return rankA - rankB;
      }
      if (a.item.symbol.length !== b.item.symbol.length) {
        return a.item.symbol.length - b.item.symbol.length;
      }
      return a.item.symbol.localeCompare(b.item.symbol);
    });

    return hits.slice(0, limit);
  }

  function search(
    rawQuery: string,
    searchOpts?: UniverseSearchOptions
  ): readonly Readonly<MasterInstrument>[] {
    return searchRanked(rawQuery, searchOpts).map((hit) => hit.item);
  }

  function resetToBaseline(): void {
    localVersion += 1;
    state = compileUniverseState({
      stocks: MASTER_STOCKS,
      revision: 0,
      localVersion,
      source: 'bundled-snapshot',
      syncStatus: 'idle',
      lastSyncedAt: null,
      lastError: null,
      meta: createBaselineMeta(),
    });
    if (enablePersistence && typeof globalThis.localStorage !== 'undefined') {
      try {
        globalThis.localStorage.removeItem(storageKey);
      } catch {
        // Ignore storage errors.
      }
    }
    emitStoreChange();
  }

  function destroy(): void {
    destroyed = true;
    storeListeners.clear();
    rotationListeners.clear();
    if (broadcastChannel) {
      try {
        broadcastChannel.close();
      } catch {
        // Ignore close errors.
      }
      broadcastChannel = null;
    }
  }

  return {
    getSnapshot: () => state.snapshot,
    subscribe(listener: () => void): () => void {
      storeListeners.add(listener);
      return () => {
        storeListeners.delete(listener);
      };
    },
    onRotation(listener: (event: UniverseRotationEvent) => void): () => void {
      rotationListeners.add(listener);
      return () => {
        rotationListeners.delete(listener);
      };
    },
    syncFromServer,
    fetchStatus,
    triggerServerSync,
    handleSseEvent,
    applyServerResponse,
    resolveSymbol,
    resolveQuoteSymbol,
    getInstrument,
    hasInstrument,
    resolveKey,
    resolveLotSize,
    isIndex,
    isStock,
    getSectorGroups,
    getStocksBySector,
    getStocksByBoardCard,
    getPeers,
    searchRanked,
    search,
    resetToBaseline,
    destroy,
  };
}

/** Shared singleton live reactive universe store across all `DATA_HUB` & UI modules. */
export const universeStore: UniverseStoreInstance = createUniverseStore();

export function getUniverseSnapshot(): Readonly<UniverseSnapshot> {
  return universeStore.getSnapshot();
}

export function subscribeUniverse(listener: () => void): () => void {
  return universeStore.subscribe(listener);
}

export function subscribeUniverseRotation(
  listener: (event: UniverseRotationEvent) => void
): () => void {
  return universeStore.onRotation(listener);
}

export function syncUniverseFromServer(
  options?: UniverseSyncOptions
): Promise<Readonly<UniverseSnapshot>> {
  return universeStore.syncFromServer(options);
}

export function fetchUniverseStatus(
  signal?: AbortSignal | null
): Promise<InstrumentsStatusApiResponse> {
  return universeStore.fetchStatus(signal);
}

export function triggerServerUniverseSync(
  options?: UniverseManualSyncOptions
): Promise<InstrumentsSyncApiResponse> {
  return universeStore.triggerServerSync(options);
}

export function handleUniverseSseEvent(
  event: SseStatusEvent
): Promise<Readonly<UniverseSnapshot>> | null {
  return universeStore.handleSseEvent(event);
}

export function applyServerInstrumentsResponse(
  response: InstrumentsApiResponse,
  source?: UniverseSource
): UniverseRotationEvent | null {
  return universeStore.applyServerResponse(response, source);
}

export function resolveUniverseSymbol(query: unknown): string | null {
  return universeStore.resolveSymbol(query);
}

export function resolveUniverseQuoteSymbol(query: unknown): string | null {
  return universeStore.resolveQuoteSymbol(query);
}

export function getUniverseInstrument(
  query: unknown
): Readonly<MasterInstrument> | undefined {
  return universeStore.getInstrument(query);
}

export function hasUniverseInstrument(query: unknown): boolean {
  return universeStore.hasInstrument(query);
}

export function resolveUniverseKey(query: unknown): string | null {
  return universeStore.resolveKey(query);
}

export function resolveUniverseLotSize(query: unknown): number | null {
  return universeStore.resolveLotSize(query);
}

export function isUniverseIndex(symbol: unknown): boolean {
  return universeStore.isIndex(symbol);
}

export function isUniverseStock(symbol: unknown): boolean {
  return universeStore.isStock(symbol);
}

export function getUniverseSectorGroups(): readonly Readonly<MasterSector>[] {
  return universeStore.getSectorGroups();
}

export function getUniverseStocksBySector(
  sectorOrSlug: unknown
): readonly Readonly<MasterInstrument>[] {
  return universeStore.getStocksBySector(sectorOrSlug);
}

export function getUniverseStocksByBoardCard(
  indexOrSlug: unknown
): readonly Readonly<MasterInstrument>[] {
  return universeStore.getStocksByBoardCard(indexOrSlug);
}

export function getUniversePeers(
  symbol: string,
  limit = 15
): readonly MasterInstrument[] {
  return universeStore.getPeers(symbol, limit);
}

export function searchUniverseRanked(
  rawQuery: string,
  options?: UniverseSearchOptions
): readonly UniverseSearchHit[] {
  return universeStore.searchRanked(rawQuery, options);
}

export function searchUniverse(
  rawQuery: string,
  options?: UniverseSearchOptions
): readonly Readonly<MasterInstrument>[] {
  return universeStore.search(rawQuery, options);
}
