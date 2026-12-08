// src/data/masterUniverse.ts
import {
  TRACKED_INDICES,
  TRACKED_SECTOR_INDICES,
  TRACKED_STOCKS,
  InstrumentInfo,
} from './instruments';
import { INITIAL_SECTORS_DATA, SectorItem, StockItem } from './sectorsData';
import { INITIAL_INDICES_DATA, IndexItem } from './indicesData';
import { loadUnderlyings, Underlying } from '../lib/underlyings';

export interface MasterInstrument extends InstrumentInfo {
  lot: number;
  sectorId?: string;
  sectorName?: string;
  baskets?: string[];
}

const DEFAULT_INDEX_LOTS: Record<string, number> = {
  NIFTY: 65,
  BANKNIFTY: 30,
  FINNIFTY: 60,
  MIDCPNIFTY: 120,
  SENSEX: 20,
  BANKEX: 30,
};

const CATALOGUE_SECTOR_TO_ID: Record<string, string> = {
  'banks-private': 'pvt_bank',
  'banks-psu': 'psu_bank',
  'nbfc-lending': 'financial_services',
  insurance: 'financial_services',
  'capital-markets': 'financial_services',
  'it-services': 'it',
  'auto-oem': 'auto',
  'auto-ancillary': 'auto',
  'pharma-healthcare': 'pharma',
  'metals-mining': 'metal',
  'oil-gas': 'oil_gas',
  'power-utilities': 'energy',
  'fmcg-consumer': 'fmcg',
  'cement-building': 'infra',
  'capital-goods-infra': 'manufacturing',
  'defence-railways': 'defence',
  realty: 'realty',
  'new-age-internet': 'new_age_internet',
  'telecom-media': 'services',
  'chemicals-agri': 'commodities',
  'retail-consumer-durables': 'consumer_durables',
  'transport-logistics': 'transport_logistics',
  diversified: 'finsrv_25_50',
};

const STORAGE_KEY = 'sp_master_universe_sync_v1';

class MasterUniverseStore {
  private stocksMap: Map<string, MasterInstrument> = new Map();
  private indicesMap: Map<string, MasterInstrument> = new Map();
  private sectorsList: SectorItem[] = [...INITIAL_SECTORS_DATA];
  private indicesList: IndexItem[] = [...INITIAL_INDICES_DATA];
  private lastSyncedDate: string = '';
  private listeners: Set<() => void> = new Set();

  constructor() {
    this.initFromStatic();
    this.loadCachedSync();
  }

  private initFromStatic() {
    const stockSectorLookup = new Map<string, { id: string; name: string }>();
    for (const sec of INITIAL_SECTORS_DATA) {
      for (const st of sec.stocks) {
        stockSectorLookup.set(st.symbol.toUpperCase(), { id: sec.id, name: sec.name });
      }
    }

    for (const idx of TRACKED_INDICES) {
      const sym = idx.symbol.toUpperCase();
      this.indicesMap.set(sym, {
        ...idx,
        isIndex: true,
        lot: DEFAULT_INDEX_LOTS[sym] || 1,
      });
    }

    for (const st of TRACKED_STOCKS) {
      const sym = st.symbol.toUpperCase();
      const secInfo = stockSectorLookup.get(sym);
      this.stocksMap.set(sym, {
        ...st,
        isIndex: false,
        lot: 1,
        sectorId: secInfo?.id || 'manufacturing',
        sectorName: secInfo?.name || 'MANUFACTURING',
      });
    }
  }

  private loadCachedSync() {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.underlyings) && parsed.underlyings.length > 0) {
        this.applyUnderlyingsList(parsed.underlyings, parsed.date || '');
      }
    } catch {
      // ignore storage errors
    }
  }

  public applyUnderlyingsList(list: Underlying[], syncDate: string) {
    if (!Array.isArray(list) || list.length === 0) return;

    const sectorBuckets = new Map<string, Map<string, StockItem>>();
    for (const sec of INITIAL_SECTORS_DATA) {
      const m = new Map<string, StockItem>();
      for (const s of sec.stocks) m.set(s.symbol.toUpperCase(), { ...s });
      sectorBuckets.set(sec.id, m);
    }

    for (const u of list) {
      const sym = (u.symbol || '').toUpperCase().trim();
      if (!sym) continue;

      if (u.kind === 'index') {
        const existingIdx = this.indicesMap.get(sym);
        if (existingIdx) {
          existingIdx.lot = u.lot > 0 ? u.lot : existingIdx.lot;
        }
        continue;
      }

      const existingStock = this.stocksMap.get(sym);
      const mappedSecId =
        (u.sector && CATALOGUE_SECTOR_TO_ID[u.sector]) ||
        existingStock?.sectorId ||
        'manufacturing';
      const secObj = INITIAL_SECTORS_DATA.find((s) => s.id === mappedSecId);

      const updated: MasterInstrument = {
        symbol: sym,
        name: u.name || existingStock?.name || sym,
        instrumentKey: existingStock?.instrumentKey || `NSE_EQ|${sym}`,
        isIndex: false,
        lot: u.lot > 0 ? u.lot : existingStock?.lot || 1,
        sectorId: mappedSecId,
        sectorName: secObj?.name || existingStock?.sectorName || 'MANUFACTURING',
        baskets: u.baskets,
      };
      this.stocksMap.set(sym, updated);

      let secMap = sectorBuckets.get(mappedSecId);
      if (!secMap) {
        secMap = new Map();
        sectorBuckets.set(mappedSecId, secMap);
      }
      if (!secMap.has(sym)) {
        secMap.set(sym, {
          symbol: sym,
          name: updated.name,
          price: '--',
          changePercent: '--',
        });
      }
    }

    this.sectorsList = INITIAL_SECTORS_DATA.map((sec) => {
      const map = sectorBuckets.get(sec.id);
      return {
        ...sec,
        stocks: map ? Array.from(map.values()) : sec.stocks,
      };
    });

    this.lastSyncedDate = syncDate;
    this.notify();
  }

  public async syncFromCatalogue(syncDate: string): Promise<{
    totalStocks: number;
    totalSectors: number;
    syncedAt: string;
  }> {
    const list = await loadUnderlyings();
    if (list.length > 0) {
      this.applyUnderlyingsList(list, syncDate);
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({ date: syncDate, underlyings: list })
          );
        } catch {
          // ignore
        }
      }
    }
    return {
      totalStocks: this.stocksMap.size,
      totalSectors: this.sectorsList.length,
      syncedAt: syncDate,
    };
  }

  public getStocks(): MasterInstrument[] {
    return Array.from(this.stocksMap.values());
  }

  public getIndices(): MasterInstrument[] {
    return Array.from(this.indicesMap.values());
  }

  public getSectorIndices(): InstrumentInfo[] {
    return TRACKED_SECTOR_INDICES;
  }

  public getSectorsData(): SectorItem[] {
    return this.sectorsList;
  }

  public getIndicesData(): IndexItem[] {
    return this.indicesList;
  }

  public getInstrument(symbol: string): MasterInstrument | undefined {
    const clean = (symbol || '').toUpperCase().trim();
    return this.stocksMap.get(clean) || this.indicesMap.get(clean);
  }

  public getLotSize(symbol: string): number {
    const clean = (symbol || '').toUpperCase().trim();
    return (
      this.indicesMap.get(clean)?.lot ||
      this.stocksMap.get(clean)?.lot ||
      DEFAULT_INDEX_LOTS[clean] ||
      1
    );
  }

  public getLastSyncedDate(): string {
    return this.lastSyncedDate;
  }

  public subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private notify() {
    this.listeners.forEach((fn) => fn());
  }
}

export const masterUniverse = new MasterUniverseStore();