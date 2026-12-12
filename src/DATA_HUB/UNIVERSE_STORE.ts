// src/DATA_HUB/UNIVERSE_STORE.ts

import { API_ENDPOINTS, API_TIMEOUTS, buildApiUrl } from './API_CONFIG';
import { sharedFetchJson } from './REQUEST_CACHE';
import type { MasterInstrument } from './MARKET_TYPES';
import {
  ALL_MASTER_INDICES,
  CORE_INDICES,
  INDEX_BY_SYMBOL,
  resolveIndexSymbol,
} from './MASTER_INDICES';
import {
  MASTER_STOCKS,
  STOCK_BY_SYMBOL,
  resolveStockSymbol,
} from './MASTER_STOCKS';
import { getSectorById, resolveCanonicalSectorId } from './MASTER_SECTORS';

/**
 * ============================================================================
 * DAILY F&O UNIVERSE & LOT-SIZE DELTA STORE
 * Single Responsibility: Daily 09:00 IST F&O lot-size overrides & catalogue
 * synchronization on top of MASTER_INDICES + MASTER_STOCKS + MASTER_SECTORS.
 * 
 * Benchmarked Repos:
 *   1. localForage (localForage/localForage): Quota-exhaustion safe storage tiering
 *      ('local-storage' | 'in-memory') with zero silent unhandled rejections.
 *   2. TanStack Query v5 (TanStack/query): Snapshot versioning (`getVersion()`)
 *      and immutability for React 19 `useSyncExternalStore`.
 *   3. Redux Toolkit (reduxjs/redux-toolkit): Immutable frozen array projections in DEV.
 *   4. CCXT (ccxt/ccxt): Exchange catalogue delta synchronization with upstream overrides.
 * 
 * Zero UI, zero fabricated Upstox keys, offline-poisoning guard, single-flight
 * sync, and frozen memoized snapshots for React 19 `useSyncExternalStore`.
 * ============================================================================
 */

export type StorageTier = 'local-storage' | 'in-memory';

export interface UniverseSyncResult {
  readonly ok: boolean;
  readonly totalStocks: number;
  readonly totalIndices: number;
  readonly updatedLotsCount: number;
  readonly syncedAt: string;
  readonly error: string | null;
}

export interface UniverseDiagnostics {
  readonly totalStocks: number;
  readonly totalIndices: number;
  readonly updatedLotsCount: number;
  readonly syncedToday: boolean;
  readonly lastSyncedDateKey: string;
  readonly lastSyncedTimeIst: string;
  readonly lastSyncError: string | null;
  readonly storageTier: StorageTier;
  readonly version: number;
}

interface PersistedUniverseDelta {
  dateKey: string;
  syncedAtIst: string;
  lotOverrides: Record<string, number>;
  extraStocks: MasterInstrument[];
}

interface CatalogueUnderlyingRow {
  symbol?: unknown;
  name?: unknown;
  lot?: unknown;
  kind?: unknown;
  sector?: unknown;
  baskets?: unknown;
}

interface CataloguePayload {
  underlyings?: CatalogueUnderlyingRow[];
}

interface MarketSeriesLotRow {
  s?: unknown;
  lot?: unknown;
}

interface MarketLotPayload {
  series?: MarketSeriesLotRow[];
}

interface BackendInstrumentRow {
  symbol?: unknown;
  name?: unknown;
  instrumentKey?: unknown;
}

interface BackendInstrumentsPayload {
  success?: boolean;
  stocks?: BackendInstrumentRow[];
}

const STORAGE_KEY = 'sp_live_universe_sync_v1';
const IST_OFFSET_MS = 330 * 60_000;

function getIstDateKey(ms = Date.now()): string {
  const ist = new Date(ms + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ist.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getIstTimeClock(ms = Date.now()): string {
  return new Date(ms).toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

const EMPTY_INSTRUMENTS: readonly MasterInstrument[] = Object.freeze([]);

class UniverseStore {
  private lotOverrides = new Map<string, number>();
  private extraStocks = new Map<string, MasterInstrument>();
  private lastSyncedDateKey = '';
  private lastSyncedTimeIst = '--';
  private lastSyncError: string | null = null;
  private storageTier: StorageTier = 'local-storage';
  private version = 0;
  private listeners = new Set<() => void>();
  private inFlightSync: Promise<UniverseSyncResult> | null = null;

  // Memoized Projection Snapshots (Zero-allocation for React renders)
  private cachedStocksSnapshot: readonly MasterInstrument[] | null = null;
  private cachedIndicesSnapshot: readonly MasterInstrument[] | null = null;
  private cachedCoreIndicesSnapshot: readonly MasterInstrument[] | null = null;
  private cachedAllInstrumentsSnapshot: readonly MasterInstrument[] | null = null;
  private cachedInstrumentBySymbolMap: Map<string, MasterInstrument> | null = null;
  private cachedSectorStocksMap = new Map<string, readonly MasterInstrument[]>();

  constructor() {
    this.loadPersistedDelta();
  }

  private invalidateSnapshots(): void {
    this.cachedStocksSnapshot = null;
    this.cachedIndicesSnapshot = null;
    this.cachedCoreIndicesSnapshot = null;
    this.cachedAllInstrumentsSnapshot = null;
    this.cachedInstrumentBySymbolMap = null;
    this.cachedSectorStocksMap.clear();
  }

  private loadPersistedDelta(): void {
    if (typeof window === 'undefined') {
      this.storageTier = 'in-memory';
      return;
    }

    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedUniverseDelta>;
      if (!parsed || typeof parsed !== 'object') return;

      const today = getIstDateKey();
      if (parsed.dateKey !== today) {
        localStorage.removeItem(STORAGE_KEY);
        return;
      }

      this.lastSyncedDateKey = parsed.dateKey;
      this.lastSyncedTimeIst =
        typeof parsed.syncedAtIst === 'string' && parsed.syncedAtIst
          ? parsed.syncedAtIst
          : '--';

      if (parsed.lotOverrides && typeof parsed.lotOverrides === 'object') {
        for (const [sym, lot] of Object.entries(parsed.lotOverrides)) {
          if (typeof lot === 'number' && Number.isFinite(lot) && lot > 0) {
            this.lotOverrides.set(sym.toUpperCase().trim(), Math.round(lot));
          }
        }
      }

      if (Array.isArray(parsed.extraStocks)) {
        for (const item of parsed.extraStocks) {
          if (item && typeof item.symbol === 'string' && item.symbol.trim()) {
            const sym = item.symbol.toUpperCase().trim();
            if (!STOCK_BY_SYMBOL.has(sym)) {
              const sec = item.sectorId
                ? getSectorById(item.sectorId)
                : undefined;
              this.extraStocks.set(
                sym,
                Object.freeze({
                  symbol: sym,
                  name: item.name || sym,
                  instrumentKey:
                    typeof item.instrumentKey === 'string' &&
                    item.instrumentKey.startsWith('NSE_EQ|INE')
                      ? item.instrumentKey
                      : '',
                  isIndex: false,
                  lot: item.lot > 0 ? Math.round(item.lot) : 1,
                  sectorId: sec?.id ?? item.sectorId,
                  sectorName: sec?.name ?? item.sectorName,
                  baskets: Array.isArray(item.baskets)
                    ? Object.freeze([...item.baskets])
                    : undefined,
                })
              );
            }
          }
        }
      }
    } catch {
      // LocalForage Resilient Storage Fallback: Switch gracefully to in-memory mode
      this.storageTier = 'in-memory';
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        // Ignore quota/sandbox errors
      }
    }
  }

  private persistDelta(): void {
    if (typeof window === 'undefined' || !this.lastSyncedDateKey) return;
    if (this.storageTier === 'in-memory') return;

    try {
      const lotObj: Record<string, number> = {};
      this.lotOverrides.forEach((lot, sym) => {
        lotObj[sym] = lot;
      });

      const payload: PersistedUniverseDelta = {
        dateKey: this.lastSyncedDateKey,
        syncedAtIst: this.lastSyncedTimeIst,
        lotOverrides: lotObj,
        extraStocks: Array.from(this.extraStocks.values()),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // If quota exceeded or private mode blocks writes, degrade gracefully to in-memory mode
      this.storageTier = 'in-memory';
    }
  }

  private notifyListeners(): void {
    this.version += 1;
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // Isolate subscriber errors
      }
    });
  }

  private emit(): void {
    this.invalidateSnapshots();
    this.notifyListeners();
  }

  private resolveCanonicalSymbol(symbolOrKey: string): string {
    if (!symbolOrKey) return '';
    return (
      resolveStockSymbol(symbolOrKey) ??
      resolveIndexSymbol(symbolOrKey) ??
      symbolOrKey.toUpperCase().trim()
    );
  }

  /**
   * Monotonic snapshot version for React 19 `useSyncExternalStore(universeStore.subscribe, universeStore.getVersion)`.
   */
  public getVersion = (): number => {
    return this.version;
  };

  public subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  public getLotSize(symbolOrKey: string): number {
    if (!symbolOrKey) return 1;
    const canonical = this.resolveCanonicalSymbol(symbolOrKey);
    if (!canonical) return 1;

    const liveOverride = this.lotOverrides.get(canonical);
    if (liveOverride && liveOverride > 0) return liveOverride;

    const stock = STOCK_BY_SYMBOL.get(canonical);
    if (stock && stock.lot > 0) return stock.lot;

    const index = INDEX_BY_SYMBOL.get(canonical);
    if (index && index.lot > 0) return index.lot;

    const extra = this.extraStocks.get(canonical);
    if (extra && extra.lot > 0) return extra.lot;

    return 1;
  }

  /**
   * O(1) Pre-Indexed Instrument Resolver (CCXT Pattern):
   * Reuses stable frozen references per symbol instead of recreating objects on every lookup.
   */
  public getInstrument(symbolOrKey: string): MasterInstrument | undefined {
    if (!symbolOrKey) return undefined;
    const canonical = this.resolveCanonicalSymbol(symbolOrKey);
    if (!canonical) return undefined;

    if (!this.cachedInstrumentBySymbolMap) {
      const map = new Map<string, MasterInstrument>();
      const all = this.getAllInstruments();
      for (let i = 0; i < all.length; i++) {
        map.set(all[i].symbol, all[i]);
      }
      this.cachedInstrumentBySymbolMap = map;
    }

    return this.cachedInstrumentBySymbolMap.get(canonical);
  }

  public getAllStocks(): readonly MasterInstrument[] {
    if (this.cachedStocksSnapshot) return this.cachedStocksSnapshot;

    const list: MasterInstrument[] = [];
    for (let i = 0; i < MASTER_STOCKS.length; i++) {
      const s = MASTER_STOCKS[i];
      const lot = this.getLotSize(s.symbol);
      list.push(s.lot === lot ? s : Object.freeze({ ...s, lot }));
    }
    for (const extra of this.extraStocks.values()) {
      if (!STOCK_BY_SYMBOL.has(extra.symbol)) {
        const lot = this.getLotSize(extra.symbol);
        list.push(extra.lot === lot ? extra : Object.freeze({ ...extra, lot }));
      }
    }

    this.cachedStocksSnapshot = Object.freeze(list);
    return this.cachedStocksSnapshot;
  }

  public getAllIndices(): readonly MasterInstrument[] {
    if (this.cachedIndicesSnapshot) return this.cachedIndicesSnapshot;

    const list = ALL_MASTER_INDICES.map((idx) => {
      const lot = this.getLotSize(idx.symbol);
      return idx.lot === lot ? idx : Object.freeze({ ...idx, lot });
    });

    this.cachedIndicesSnapshot = Object.freeze(list);
    return this.cachedIndicesSnapshot;
  }

  public getCoreIndices(): readonly MasterInstrument[] {
    if (this.cachedCoreIndicesSnapshot) return this.cachedCoreIndicesSnapshot;

    const list = CORE_INDICES.map((idx) => {
      const lot = this.getLotSize(idx.symbol);
      return idx.lot === lot ? idx : Object.freeze({ ...idx, lot });
    });

    this.cachedCoreIndicesSnapshot = Object.freeze(list);
    return this.cachedCoreIndicesSnapshot;
  }

  /**
   * Returns a frozen memoized array of all tracked Indices + F&O Stocks with live lot overrides.
   */
  public getAllInstruments(): readonly MasterInstrument[] {
    if (this.cachedAllInstrumentsSnapshot) {
      return this.cachedAllInstrumentsSnapshot;
    }

    const combined = Object.freeze([
      ...this.getAllIndices(),
      ...this.getAllStocks(),
    ]);
    this.cachedAllInstrumentsSnapshot = combined;
    return combined;
  }

  /**
   * Returns a frozen memoized array of F&O stocks belonging to a canonical sector,
   * including live lot-size overrides and any newly listed `extraStocks`.
   */
  public getStocksBySector(
    sectorOrThemeId: string
  ): readonly MasterInstrument[] {
    const canonicalId = resolveCanonicalSectorId(sectorOrThemeId);
    if (!canonicalId) return EMPTY_INSTRUMENTS;

    const cached = this.cachedSectorStocksMap.get(canonicalId);
    if (cached) return cached;

    const allStocks = this.getAllStocks();
    const filtered = Object.freeze(
      allStocks.filter((s) => s.sectorId === canonicalId)
    );
    this.cachedSectorStocksMap.set(canonicalId, filtered);
    return filtered;
  }

  public applyLiveLotUpdates(
    updates: Record<string, number>,
    syncDate = getIstDateKey()
  ): number {
    if (!updates || typeof updates !== 'object') return 0;
    let changedCount = 0;

    for (const [rawSym, rawLot] of Object.entries(updates)) {
      if (
        typeof rawLot !== 'number' ||
        !Number.isFinite(rawLot) ||
        rawLot <= 0
      ) {
        continue;
      }
      const lot = Math.round(rawLot);
      const canonical = this.resolveCanonicalSymbol(rawSym);
      if (!canonical) continue;

      const currentLot = this.getLotSize(canonical);
      if (currentLot !== lot) {
        this.lotOverrides.set(canonical, lot);
        changedCount += 1;
      }
    }

    this.lastSyncedDateKey = syncDate;
    this.lastSyncedTimeIst = getIstTimeClock();
    this.lastSyncError = null;
    this.persistDelta();

    if (changedCount > 0) {
      this.emit();
    } else {
      this.notifyListeners();
    }
    return changedCount;
  }

  /**
   * Single-flight daily F&O catalogue & lot-size synchronization.
   * Offline-Poisoning Guard: only stamps `lastSyncedDateKey = today` when at least
   * one upstream source (`underlyings.json` or `/api/market`) returns valid data.
   */
  public async syncFromCatalogue(force = false): Promise<UniverseSyncResult> {
    const today = getIstDateKey();
    if (!force && this.lastSyncedDateKey === today) {
      return {
        ok: true,
        totalStocks: this.getAllStocks().length,
        totalIndices: ALL_MASTER_INDICES.length,
        updatedLotsCount: this.lotOverrides.size,
        syncedAt: this.lastSyncedTimeIst,
        error: null,
      };
    }

    if (this.inFlightSync) {
      return this.inFlightSync;
    }

    this.inFlightSync = (async (): Promise<UniverseSyncResult> => {
      let updatedCount = 0;
      let mutated = false;
      let catalogueSuccess = false;
      let marketSuccess = false;
      let firstError: string | null = null;

      // 1. Sync public/underlyings.json via central shared deduplicated cache with 'catalogue' tag
      try {
        const catalogueUrl = buildApiUrl(API_ENDPOINTS.UNDERLYINGS_CATALOGUE);
        const catRes = await sharedFetchJson<CataloguePayload>(
          catalogueUrl,
          { cache: 'no-cache' },
          {
            ttlMs: force ? 0 : 60_000,
            timeoutMs: API_TIMEOUTS.CATALOGUE,
            bypassCache: force,
            retries: 2,
            tags: ['catalogue', 'universe'],
          }
        );

        const list =
          catRes.ok && Array.isArray(catRes.data?.underlyings)
            ? catRes.data.underlyings
            : [];

        if (list.length > 0) {
          catalogueSuccess = true;
        } else if (!catRes.ok && !firstError) {
          firstError = catRes.error || `Catalogue HTTP ${catRes.status}`;
        }

        for (let i = 0; i < list.length; i++) {
          const item = list[i];
          if (
            !item ||
            typeof item.symbol !== 'string' ||
            typeof item.lot !== 'number' ||
            !Number.isFinite(item.lot) ||
            item.lot <= 0
          ) {
            continue;
          }

          const lot = Math.round(item.lot);
          const canonical = this.resolveCanonicalSymbol(item.symbol);
          if (!canonical) continue;

          const prevLot = this.getLotSize(canonical);
          if (prevLot !== lot) {
            this.lotOverrides.set(canonical, lot);
            updatedCount += 1;
            mutated = true;
          }

          // Register any newly listed eligible F&O stock without fabricating fake ISIN keys
          if (
            item.kind === 'stock' &&
            !STOCK_BY_SYMBOL.has(canonical) &&
            !INDEX_BY_SYMBOL.has(canonical) &&
            !this.extraStocks.has(canonical)
          ) {
            const rawSector =
              typeof item.sector === 'string' ? item.sector : '';
            const sector = rawSector ? getSectorById(rawSector) : undefined;
            const baskets = Array.isArray(item.baskets)
              ? item.baskets.filter(
                  (b): b is string => typeof b === 'string' && b.trim() !== ''
                )
              : undefined;

            this.extraStocks.set(
              canonical,
              Object.freeze({
                symbol: canonical,
                name:
                  typeof item.name === 'string' && item.name.trim()
                    ? item.name.trim()
                    : canonical,
                instrumentKey: '',
                isIndex: false,
                lot,
                sectorId: sector?.id,
                sectorName: sector?.name,
                baskets: baskets ? Object.freeze(baskets) : undefined,
              })
            );
            updatedCount += 1;
            mutated = true;
          }
        }
      } catch (err: unknown) {
        if (!firstError) {
          firstError =
            err instanceof Error ? err.message : 'Catalogue fetch failed';
        }
      }

      // 2. If any extraStocks lack a verified NSE_EQ|INE... key, resolve from backend /api/instruments
      let hasMissingExtraKey = false;
      for (const extra of this.extraStocks.values()) {
        if (!extra.instrumentKey) {
          hasMissingExtraKey = true;
          break;
        }
      }

      if (hasMissingExtraKey) {
        try {
          const instUrl = buildApiUrl(API_ENDPOINTS.INSTRUMENTS);
          const instRes = await sharedFetchJson<BackendInstrumentsPayload>(
            instUrl,
            { cache: 'no-store' },
            {
              ttlMs: 60_000,
              timeoutMs: API_TIMEOUTS.INSTRUMENTS,
              tags: ['instruments', 'universe'],
            }
          );

          const backendStocks =
            instRes.ok && Array.isArray(instRes.data?.stocks)
              ? instRes.data.stocks
              : [];

          for (let i = 0; i < backendStocks.length; i++) {
            const row = backendStocks[i];
            if (
              !row ||
              typeof row.symbol !== 'string' ||
              typeof row.instrumentKey !== 'string' ||
              !row.instrumentKey.startsWith('NSE_EQ|INE')
            ) {
              continue;
            }
            const sym = this.resolveCanonicalSymbol(row.symbol);
            const existingExtra = this.extraStocks.get(sym);
            if (existingExtra && !existingExtra.instrumentKey) {
              this.extraStocks.set(
                sym,
                Object.freeze({
                  ...existingExtra,
                  instrumentKey: row.instrumentKey.trim(),
                })
              );
              mutated = true;
            }
          }
        } catch {
          // Optional backend instruments enrichment
        }
      }

      // 3. Cross-verify live series lot sizes from backend /api/market
      try {
        const marketUrl = buildApiUrl(API_ENDPOINTS.MARKET);
        const mktRes = await sharedFetchJson<MarketLotPayload>(
          marketUrl,
          { cache: 'no-store' },
          {
            ttlMs: force ? 0 : 15_000,
            timeoutMs: API_TIMEOUTS.MARKET,
            bypassCache: force,
            tags: ['market', 'universe'],
          }
        );

        const series =
          mktRes.ok && Array.isArray(mktRes.data?.series)
            ? mktRes.data.series
            : [];

        if (series.length > 0) {
          marketSuccess = true;
        } else if (!mktRes.ok && !firstError) {
          firstError = mktRes.error || `Market HTTP ${mktRes.status}`;
        }

        for (let i = 0; i < series.length; i++) {
          const s = series[i];
          if (
            !s ||
            typeof s.s !== 'string' ||
            typeof s.lot !== 'number' ||
            !Number.isFinite(s.lot) ||
            s.lot <= 0
          ) {
            continue;
          }

          const lot = Math.round(s.lot);
          const canonical = this.resolveCanonicalSymbol(s.s);
          if (!canonical) continue;

          const prevLot = this.getLotSize(canonical);
          if (prevLot !== lot) {
            this.lotOverrides.set(canonical, lot);
            updatedCount += 1;
            mutated = true;
          }
        }
      } catch (err: unknown) {
        if (!firstError) {
          firstError =
            err instanceof Error ? err.message : 'Market lot sync failed';
        }
      }

      const syncSucceeded = catalogueSuccess || marketSuccess;
      if (syncSucceeded) {
        this.lastSyncedDateKey = today;
        this.lastSyncedTimeIst = getIstTimeClock();
        this.lastSyncError = null;
        this.persistDelta();
      } else {
        this.lastSyncError =
          firstError || 'Universe sync sources unreachable';
      }

      if (mutated) {
        this.emit();
      } else {
        this.notifyListeners();
      }

      return {
        ok: syncSucceeded,
        totalStocks: this.getAllStocks().length,
        totalIndices: ALL_MASTER_INDICES.length,
        updatedLotsCount: updatedCount,
        syncedAt: this.lastSyncedTimeIst,
        error: this.lastSyncError,
      };
    })();

    try {
      return await this.inFlightSync;
    } finally {
      this.inFlightSync = null;
    }
  }

  public getDiagnostics(): UniverseDiagnostics {
    return {
      totalStocks: this.getAllStocks().length,
      totalIndices: ALL_MASTER_INDICES.length,
      updatedLotsCount: this.lotOverrides.size,
      syncedToday: this.isSyncedToday(),
      lastSyncedDateKey: this.lastSyncedDateKey,
      lastSyncedTimeIst: this.lastSyncedTimeIst,
      lastSyncError: this.lastSyncError,
      storageTier: this.storageTier,
      version: this.version,
    };
  }

  public getLastSyncedDate(): string {
    return this.lastSyncedDateKey;
  }

  public getLastSyncedTimeIst(): string {
    return this.lastSyncedTimeIst;
  }

  public getLastSyncError(): string | null {
    return this.lastSyncError;
  }

  public isSyncedToday(): boolean {
    return (
      this.lastSyncedDateKey !== '' &&
      this.lastSyncedDateKey === getIstDateKey()
    );
  }

  public clearOverrides(): void {
    this.lotOverrides.clear();
    this.extraStocks.clear();
    this.lastSyncedDateKey = '';
    this.lastSyncedTimeIst = '--';
    this.lastSyncError = null;
    if (typeof window !== 'undefined' && this.storageTier !== 'in-memory') {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        // Ignore
      }
    }
    this.emit();
  }
}

export const universeStore = new UniverseStore();