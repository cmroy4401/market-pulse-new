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

import {
  getSectorById,
  getSectorForStock,
  resolveCanonicalSectorId,
} from './MASTER_SECTORS';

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

interface BackendRow {
  symbol?: unknown;
  name?: unknown;
  instrumentKey?: unknown;
  lot?: unknown;
  sector?: unknown;
  sectorId?: unknown;
}

interface BackendPayload {
  success?: unknown;
  stocks?: unknown;
  counts?: {
    stocks?: unknown;
  };
}

const EMPTY: readonly MasterInstrument[] = Object.freeze([]);

const dateKey = (ms = Date.now()): string => {
  const date = new Date(ms + 330 * 60_000);

  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
};

const istClock = (): string =>
  new Date().toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

const validLot = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value > 0;

/**
 * Server instruments become the active stock universe after a successful sync.
 *
 * A failed or malformed response does not replace the last complete snapshot.
 * This module does not download exchange files or schedule backend refreshes.
 */
class UniverseStore {
  private stocks: readonly MasterInstrument[] = MASTER_STOCKS;

  private lots = new Map<string, number>();
  private listeners = new Set<() => void>();

  private version = 0;
  private syncDate = '';
  private syncTime = '--';
  private error: string | null = null;

  private inFlight: Promise<UniverseSyncResult> | null = null;
  private epoch = 0;

  private stocksSnapshot: readonly MasterInstrument[] | null = null;
  private indicesSnapshot: readonly MasterInstrument[] | null = null;
  private coreSnapshot: readonly MasterInstrument[] | null = null;
  private allSnapshot: readonly MasterInstrument[] | null = null;

  private bySymbol: Map<string, MasterInstrument> | null = null;
  private byKey: Map<string, string> | null = null;

  private sectorSnapshots = new Map<
    string,
    readonly MasterInstrument[]
  >();

  private emit(): void {
    this.stocksSnapshot = null;
    this.indicesSnapshot = null;
    this.coreSnapshot = null;
    this.allSnapshot = null;

    this.bySymbol = null;
    this.byKey = null;
    this.sectorSnapshots.clear();

    this.version += 1;

    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // One subscriber must not block the others.
      }
    }
  }

  public getVersion = (): number => this.version;

  public subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);

    return () => {
      this.listeners.delete(fn);
    };
  };

  private symbolOf(value: string): string {
    const query = (value || '').trim().toUpperCase();

    if (!query) {
      return '';
    }

    if (!this.byKey) {
      this.byKey = new Map();

      for (const item of this.stocks) {
        this.byKey.set(item.symbol.toUpperCase(), item.symbol);

        this.byKey.set(
          item.instrumentKey.toUpperCase(),
          item.symbol
        );

        this.byKey.set(
          item.instrumentKey.replace('|', ':').toUpperCase(),
          item.symbol
        );

        const isin = item.instrumentKey.split('|')[1];

        if (isin) {
          this.byKey.set(isin.toUpperCase(), item.symbol);
        }
      }
    }

    const direct = this.byKey.get(query);

    if (direct) {
      return direct;
    }

    const cleaned = query
      .replace(/^(NSE|BSE):/, '')
      .replace(/\.(NS|BO)$/, '')
      .replace(/-(EQ|BE|BL|SM)$/, '');

    const active = this.byKey.get(cleaned);

    if (active) {
      return active;
    }

    const stockAlias = resolveStockSymbol(query);

    if (stockAlias && this.byKey.has(stockAlias)) {
      return stockAlias;
    }

    return resolveIndexSymbol(query) ?? cleaned;
  }

  /**
   * Compatibility fallback is 1.
   * A newly added stock with no verified lot stores lot = 0 internally.
   * Do not treat fallback 1 as verified contract metadata.
   */
  public getLotSize(symbolOrKey: string): number {
    const symbol = this.symbolOf(symbolOrKey);

    const override = this.lots.get(symbol);

    if (validLot(override)) {
      return override;
    }

    const stock = this.stocks.find(
      (item) => item.symbol === symbol
    );

    if (stock && validLot(stock.lot)) {
      return stock.lot;
    }

    const index = INDEX_BY_SYMBOL.get(symbol);

    return index && validLot(index.lot)
      ? index.lot
      : 1;
  }

  public getAllStocks(): readonly MasterInstrument[] {
    if (!this.stocksSnapshot) {
      this.stocksSnapshot = Object.freeze(
        this.stocks.map((item) => {
          const lot = this.lots.get(item.symbol);

          return validLot(lot) && lot !== item.lot
            ? Object.freeze({ ...item, lot })
            : item;
        })
      );
    }

    return this.stocksSnapshot;
  }

  public getAllIndices(): readonly MasterInstrument[] {
    if (!this.indicesSnapshot) {
      this.indicesSnapshot = Object.freeze(
        ALL_MASTER_INDICES.map((item) => {
          const lot = this.lots.get(item.symbol);

          return validLot(lot) && lot !== item.lot
            ? Object.freeze({ ...item, lot })
            : item;
        })
      );
    }

    return this.indicesSnapshot;
  }

  public getCoreIndices(): readonly MasterInstrument[] {
    if (!this.coreSnapshot) {
      this.coreSnapshot = Object.freeze(
        CORE_INDICES.map((item) => {
          const lot = this.lots.get(item.symbol);

          return validLot(lot) && lot !== item.lot
            ? Object.freeze({ ...item, lot })
            : item;
        })
      );
    }

    return this.coreSnapshot;
  }

  public getAllInstruments(): readonly MasterInstrument[] {
    if (!this.allSnapshot) {
      this.allSnapshot = Object.freeze([
        ...this.getAllIndices(),
        ...this.getAllStocks(),
      ]);
    }

    return this.allSnapshot;
  }

  public getInstrument(
    symbolOrKey: string
  ): MasterInstrument | undefined {
    const symbol = this.symbolOf(symbolOrKey);

    if (!symbol) {
      return undefined;
    }

    if (!this.bySymbol) {
      this.bySymbol = new Map(
        this.getAllInstruments().map((item) => [
          item.symbol,
          item,
        ])
      );
    }

    return this.bySymbol.get(symbol);
  }

  public getStocksBySector(
    sectorOrThemeId: string
  ): readonly MasterInstrument[] {
    const id = resolveCanonicalSectorId(sectorOrThemeId);

    if (!id) {
      return EMPTY;
    }

    let result = this.sectorSnapshots.get(id);

    if (!result) {
      result = Object.freeze(
        this.getAllStocks().filter(
          (item) => item.sectorId === id
        )
      );

      this.sectorSnapshots.set(id, result);
    }

    return result;
  }

  /**
   * Apply validated lot overrides supplied by another data source.
   * This does not mark the universe catalogue as synced.
   */
  public applyLiveLotUpdates(
    updates: Record<string, number>,
    _syncDate = dateKey()
  ): number {
    if (!updates || typeof updates !== 'object') {
      return 0;
    }

    let changed = 0;

    for (const [raw, lot] of Object.entries(updates)) {
      if (!validLot(lot)) {
        continue;
      }

      const symbol = this.symbolOf(raw);

      if (!symbol || !this.getInstrument(symbol)) {
        continue;
      }

      if (this.getLotSize(symbol) !== lot) {
        this.lots.set(symbol, lot);
        changed += 1;
      }
    }

    if (changed) {
      this.emit();
    }

    return changed;
  }

  /**
   * Validate the entire server stock list before publishing it.
   * Duplicate or malformed identities reject the whole response.
   */
  private prepare(
    rows: unknown,
    count: unknown
  ): readonly MasterInstrument[] {
    if (
      !Array.isArray(rows) ||
      rows.length === 0 ||
      rows.length > 10000
    ) {
      throw new Error('Invalid or empty server stock universe');
    }

    if (
      count !== undefined &&
      (!Number.isSafeInteger(count) || count !== rows.length)
    ) {
      throw new Error('Server stock count mismatch');
    }

    const symbols = new Set<string>();
    const keys = new Set<string>();

    const prepared: MasterInstrument[] = [];

    for (const value of rows) {
      if (!value || typeof value !== 'object') {
        throw new Error('Invalid stock row');
      }

      const row = value as BackendRow;

      const symbol =
        typeof row.symbol === 'string'
          ? row.symbol.trim().toUpperCase()
          : '';

      const key =
        typeof row.instrumentKey === 'string'
          ? row.instrumentKey.trim()
          : '';

      if (
        !/^[A-Z0-9][A-Z0-9&.-]{0,49}$/.test(symbol) ||
        !/^NSE_EQ\|[A-Z0-9]{12}$/.test(key)
      ) {
        throw new Error('Invalid server stock identity');
      }

      if (symbols.has(symbol) || keys.has(key)) {
        throw new Error('Duplicate server stock identity');
      }

      symbols.add(symbol);
      keys.add(key);

      const bundled = STOCK_BY_SYMBOL.get(symbol);
      const matches = bundled?.instrumentKey === key;
      const known = matches ? bundled : undefined;

      const rawSector =
        typeof row.sectorId === 'string'
          ? row.sectorId
          : typeof row.sector === 'string'
            ? row.sector
            : '';

      const serverSector = rawSector
        ? getSectorById(rawSector)
        : undefined;

      const sector =
        serverSector ??
        (matches ? getSectorForStock(symbol) : undefined);

      const name =
        typeof row.name === 'string' && row.name.trim()
          ? row.name.trim()
          : known?.name ?? symbol;

      // 0 means the new stock's lot is not available.
      const lot = validLot(row.lot)
        ? row.lot
        : known?.lot ?? 0;

      prepared.push(
        Object.freeze({
          symbol,
          name,
          instrumentKey: key,
          isIndex: false,
          lot,
          sectorId: sector?.id,
          sectorName: sector?.name,
        })
      );
    }

    return Object.freeze(prepared);
  }

  /**
   * Fetch the server's complete stock catalogue.
   *
   * `force` is retained for compatibility with existing callers.
   * Every invocation fetches the endpoint without using the shared cache.
   */
  public async syncFromCatalogue(
    force = false
  ): Promise<UniverseSyncResult> {
    void force;

    if (this.inFlight) {
      return this.inFlight;
    }

    const epoch = this.epoch;

    const job = (async (): Promise<UniverseSyncResult> => {
      try {
        const response = await sharedFetchJson<BackendPayload>(
          buildApiUrl(API_ENDPOINTS.INSTRUMENTS),
          { cache: 'no-store' },
          {
            ttlMs: 0,
            timeoutMs: API_TIMEOUTS.INSTRUMENTS,
            bypassCache: true,
            retries: 2,
            tags: ['instruments', 'universe'],
          }
        );

        if (
          !response.ok ||
          !response.data ||
          response.data.success !== true
        ) {
          throw new Error(
            response.error || `Instruments HTTP ${response.status}`
          );
        }

        const next = this.prepare(
          response.data.stocks,
          response.data.counts?.stocks
        );

        if (epoch !== this.epoch) {
          throw new Error('Universe sync superseded');
        }

        const currentKeys = new Map(
          next.map((item) => [
            item.symbol,
            item.instrumentKey,
          ])
        );

        // Remove stock lot overrides for deleted/replaced identities.
        for (const [symbol] of this.lots) {
          const old = this.stocks.find(
            (item) => item.symbol === symbol
          );

          if (
            old &&
            currentKeys.get(symbol) !== old.instrumentKey
          ) {
            this.lots.delete(symbol);
          }
        }

        this.stocks = next;
        this.syncDate = dateKey();
        this.syncTime = istClock();
        this.error = null;

        this.emit();

        return this.result(true, 0);
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : 'Universe sync failed';

        if (epoch === this.epoch) {
          this.error = message;
          this.emit();
        }

        return this.result(false, 0, message);
      }
    })();

    this.inFlight = job;

    try {
      return await job;
    } finally {
      if (this.inFlight === job) {
        this.inFlight = null;
      }
    }
  }

  private result(
    ok: boolean,
    updated: number,
    error: string | null = this.error
  ): UniverseSyncResult {
    return {
      ok,
      totalStocks: this.getAllStocks().length,
      totalIndices: ALL_MASTER_INDICES.length,
      updatedLotsCount: updated,
      syncedAt: this.syncTime,
      error,
    };
  }

  public getDiagnostics(): UniverseDiagnostics {
    return {
      totalStocks: this.getAllStocks().length,
      totalIndices: ALL_MASTER_INDICES.length,
      updatedLotsCount: this.lots.size,
      syncedToday: this.isSyncedToday(),
      lastSyncedDateKey: this.syncDate,
      lastSyncedTimeIst: this.syncTime,
      lastSyncError: this.error,
      storageTier: 'in-memory',
      version: this.version,
    };
  }

  public getLastSyncedDate(): string {
    return this.syncDate;
  }

  public getLastSyncedTimeIst(): string {
    return this.syncTime;
  }

  public getLastSyncError(): string | null {
    return this.error;
  }

  public isSyncedToday(): boolean {
    return (
      !!this.syncDate &&
      this.syncDate === dateKey()
    );
  }

  public clearOverrides(): void {
    this.epoch += 1;

    this.lots.clear();
    this.stocks = MASTER_STOCKS;

    this.syncDate = '';
    this.syncTime = '--';
    this.error = null;

    this.emit();
  }
}

export const universeStore = new UniverseStore();