// src/DATA_HUB/UNIVERSE_STORE.ts
import type { MasterInstrument } from './MARKET_TYPES';
import { MASTER_INDICES, INDEX_BY_SYMBOL, getIndexLotSize } from './MASTER_INDICES';
import { MASTER_STOCKS, STOCK_BY_SYMBOL, getStockLotSize } from './MASTER_STOCKS';
import { getBackendUrl } from './API_CONFIG';
import { sharedFetch } from './REQUEST_CACHE';

export interface UniverseSyncResult {
  totalStocks: number;
  totalIndices: number;
  updatedLotsCount: number;
  syncedAt: string;
}

interface PersistedUniverseDelta {
  dateKey: string;
  syncedAtIst: string;
  lotOverrides: Record<string, number>;
  extraStocks?: MasterInstrument[];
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

class UniverseStore {
  private lotOverrides: Map<string, number> = new Map();
  private extraStocks: Map<string, MasterInstrument> = new Map();
  private lastSyncedDateKey: string = '';
  private lastSyncedTimeIst: string = '--';
  private listeners: Set<() => void> = new Set();

  constructor() {
    this.loadPersistedDelta();
  }

  private loadPersistedDelta(): void {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed: PersistedUniverseDelta = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;

      const today = getIstDateKey();
      // Purane date ke stale overrides auto-discard ho jate hain
      if (parsed.dateKey === today) {
        this.lastSyncedDateKey = parsed.dateKey;
        this.lastSyncedTimeIst = parsed.syncedAtIst || '--';

        if (parsed.lotOverrides && typeof parsed.lotOverrides === 'object') {
          for (const [sym, lot] of Object.entries(parsed.lotOverrides)) {
            if (typeof lot === 'number' && lot > 0) {
              this.lotOverrides.set(sym.toUpperCase().trim(), lot);
            }
          }
        }

        if (Array.isArray(parsed.extraStocks)) {
          for (const item of parsed.extraStocks) {
            if (item && item.symbol) {
              this.extraStocks.set(item.symbol.toUpperCase().trim(), item);
            }
          }
        }
      } else {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Storage parsing errors ignored safely
    }
  }

  private persistDelta(): void {
    if (typeof window === 'undefined') return;
    try {
      const lotObj: Record<string, number> = {};
      this.lotOverrides.forEach((lot, sym) => {
        lotObj[sym] = lot;
      });

      const payload: PersistedUniverseDelta = {
        dateKey: this.lastSyncedDateKey || getIstDateKey(),
        syncedAtIst: this.lastSyncedTimeIst,
        lotOverrides: lotObj,
        extraStocks: Array.from(this.extraStocks.values()),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Storage quota safety
    }
  }

  private emit(): void {
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // ignore subscriber errors
      }
    });
  }

  public subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  public getLotSize(symbol: string): number {
    if (!symbol) return 1;
    const clean = symbol.toUpperCase().trim();
    const liveOver = this.lotOverrides.get(clean);
    if (liveOver && liveOver > 0) return liveOver;

    const stock = STOCK_BY_SYMBOL.get(clean);
    if (stock && stock.lot > 0) return stock.lot;

    const idx = INDEX_BY_SYMBOL.get(clean);
    if (idx && idx.lot > 0) return idx.lot;

    const extra = this.extraStocks.get(clean);
    if (extra && extra.lot > 0) return extra.lot;

    return getStockLotSize(clean) || getIndexLotSize(clean) || 1;
  }

  public getInstrument(symbol: string): MasterInstrument | undefined {
    if (!symbol) return undefined;
    const clean = symbol.toUpperCase().trim();
    const liveLot = this.getLotSize(clean);

    const stock = STOCK_BY_SYMBOL.get(clean);
    if (stock) {
      return stock.lot === liveLot ? stock : { ...stock, lot: liveLot };
    }

    const idx = INDEX_BY_SYMBOL.get(clean);
    if (idx) {
      return idx.lot === liveLot ? idx : { ...idx, lot: liveLot };
    }

    const extra = this.extraStocks.get(clean);
    if (extra) {
      return extra.lot === liveLot ? extra : { ...extra, lot: liveLot };
    }

    return undefined;
  }

  public getAllStocks(): MasterInstrument[] {
    const list: MasterInstrument[] = [];
    for (const s of MASTER_STOCKS) {
      const lot = this.getLotSize(s.symbol);
      list.push(s.lot === lot ? s : { ...s, lot });
    }
    for (const extra of this.extraStocks.values()) {
      if (!STOCK_BY_SYMBOL.has(extra.symbol)) {
        const lot = this.getLotSize(extra.symbol);
        list.push(extra.lot === lot ? extra : { ...extra, lot });
      }
    }
    return list;
  }

  public getAllIndices(): MasterInstrument[] {
    return MASTER_INDICES.map((idx) => {
      const lot = this.getLotSize(idx.symbol);
      return idx.lot === lot ? idx : { ...idx, lot };
    });
  }

  public applyLiveLotUpdates(updates: Record<string, number>, syncDate = getIstDateKey()): void {
    if (!updates || typeof updates !== 'object') return;
    let changed = false;

    for (const [sym, lot] of Object.entries(updates)) {
      if (typeof lot === 'number' && lot > 0) {
        const clean = sym.toUpperCase().trim();
        const cur = this.lotOverrides.get(clean);
        if (cur !== lot) {
          this.lotOverrides.set(clean, lot);
          changed = true;
        }
      }
    }

    this.lastSyncedDateKey = syncDate;
    this.lastSyncedTimeIst = getIstTimeClock();
    this.persistDelta();

    if (changed) {
      this.emit();
    }
  }

  public async syncFromCatalogue(force = false): Promise<UniverseSyncResult> {
    const today = getIstDateKey();
    if (!force && this.lastSyncedDateKey === today && this.lotOverrides.size > 0) {
      return {
        totalStocks: this.getAllStocks().length,
        totalIndices: MASTER_INDICES.length,
        updatedLotsCount: this.lotOverrides.size,
        syncedAt: this.lastSyncedTimeIst,
      };
    }

    let updatedCount = 0;

    // 1. Sync public/underlyings.json through deduplicated request cache
    try {
      const res = await sharedFetch('/underlyings.json', { cache: 'no-cache' }, { ttlMs: 60_000 });
      if (res.ok) {
        const data = await res.json();
        const list = Array.isArray(data?.underlyings) ? data.underlyings : [];

        for (const item of list) {
          if (!item || !item.symbol || typeof item.lot !== 'number' || item.lot <= 0) continue;
          const clean = String(item.symbol).toUpperCase().trim();

          const prevLot = this.getLotSize(clean);
          if (prevLot !== item.lot) {
            this.lotOverrides.set(clean, item.lot);
            updatedCount++;
          }

          // If catalogue has an eligible F&O stock not in static list
          if (item.kind === 'stock' && !STOCK_BY_SYMBOL.has(clean) && !this.extraStocks.has(clean)) {
            const extraInst: MasterInstrument = {
              symbol: clean,
              name: item.name || clean,
              instrumentKey: `NSE_EQ|${clean}`,
              isIndex: false,
              lot: item.lot,
              sectorId: item.sector || 'manufacturing',
              sectorName: (item.sector || 'manufacturing').toUpperCase(),
            };
            this.extraStocks.set(clean, extraInst);
            updatedCount++;
          }
        }
      }
    } catch {
      // underlyings.json optional fallback
    }

    // 2. Cross-verify live series lot sizes from Upstox /api/market if backend is online
    try {
      const backendUrl = getBackendUrl();
      const res = await sharedFetch(`${backendUrl}/api/market`, { cache: 'no-store' }, { ttlMs: 15_000 });
      if (res.ok) {
        const body = await res.json();
        if (body && Array.isArray(body.series)) {
          for (const s of body.series) {
            if (s && typeof s.s === 'string' && typeof s.lot === 'number' && s.lot > 0) {
              const sym = s.s.toUpperCase().trim();
              const prevLot = this.getLotSize(sym);
              if (prevLot !== s.lot) {
                this.lotOverrides.set(sym, s.lot);
                updatedCount++;
              }
            }
          }
        }
      }
    } catch {
      // Backend /api/market optional at sync time
    }

    this.lastSyncedDateKey = today;
    this.lastSyncedTimeIst = getIstTimeClock();
    this.persistDelta();
    this.emit();

    return {
      totalStocks: this.getAllStocks().length,
      totalIndices: MASTER_INDICES.length,
      updatedLotsCount: updatedCount,
      syncedAt: this.lastSyncedTimeIst,
    };
  }

  public getLastSyncedDate(): string {
    return this.lastSyncedDateKey;
  }

  public getLastSyncedTimeIst(): string {
    return this.lastSyncedTimeIst;
  }

  public isSyncedToday(): boolean {
    return this.lastSyncedDateKey === getIstDateKey();
  }
}

export const universeStore = new UniverseStore();