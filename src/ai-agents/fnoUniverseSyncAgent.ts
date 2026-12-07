// src/ai-agents/fnoUniverseSyncAgent.ts
import { masterUniverse } from '../data/masterUniverse';
import { marketParts } from '../lib/marketSession';

export interface FnoSyncAgentStatus {
  state: 'IDLE' | 'SYNCING' | 'SYNCED' | 'FALLBACK';
  lastSyncDate: string;
  lastSyncTimeIst: string;
  totalStocks: number;
  totalSectors: number;
  totalIndices: number;
  message: string;
}

const API_BASE = (
  import.meta.env.VITE_API_BASE ||
  import.meta.env.VITE_BACKEND_URL ||
  (typeof window !== 'undefined' && window.location.hostname === 'localhost'
    ? 'http://localhost:8787'
    : '')
).replace(/\/+$/, '');

class FnoUniverseSyncAgent {
  private timer: number | null = null;
  private status: FnoSyncAgentStatus = {
    state: 'IDLE',
    lastSyncDate: masterUniverse.getLastSyncedDate(),
    lastSyncTimeIst: '--',
    totalStocks: masterUniverse.getStocks().length,
    totalSectors: masterUniverse.getSectorsData().length,
    totalIndices: masterUniverse.getIndices().length,
    message: 'Awaiting 09:00–09:15 AM IST daily F&O sync',
  };
  private listeners: Set<(s: FnoSyncAgentStatus) => void> = new Set();

  public getStatus(): FnoSyncAgentStatus {
    return this.status;
  }

  public subscribe(fn: (s: FnoSyncAgentStatus) => void): () => void {
    this.listeners.add(fn);
    fn(this.status);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit(patch: Partial<FnoSyncAgentStatus>) {
    this.status = { ...this.status, ...patch };
    this.listeners.forEach((fn) => fn(this.status));
  }

  /**
   * Syncs F&O Stocks, Lot Sizes & Sectors from live backend /api/market (if available)
   * and public/underlyings.json into the single MasterUniverseStore.
   */
  public async runSyncNow(force = false): Promise<FnoSyncAgentStatus> {
    const parts = marketParts(Date.now());
    const todayKey = parts.dateKey;

    if (!force && this.status.lastSyncDate === todayKey && this.status.state === 'SYNCED') {
      return this.status;
    }

    this.emit({
      state: 'SYNCING',
      message: 'Scanning NSE / Upstox F&O universe, lot sizes & sectors...',
    });

    try {
      // 1. Sync base catalogue (underlyings.json — symbols, lot sizes, sectors, baskets)
      const catRes = await masterUniverse.syncFromCatalogue(todayKey);

      // 2. Cross-verify live F&O series & updated lot sizes from backend /api/market if online
      let backendLotUpdates = 0;
      try {
        const res = await fetch(`${API_BASE}/api/market`, {
          cache: 'no-store',
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          const body = await res.json();
          if (body && Array.isArray(body.series)) {
            const seen = new Map<string, { symbol: string; kind: 'index' | 'stock'; lot: number }>();
            for (const s of body.series) {
              if (s && typeof s.s === 'string' && typeof s.lot === 'number' && s.lot > 0) {
                if (!seen.has(s.s)) {
                  seen.set(s.s, {
                    symbol: s.s,
                    kind: s.k === 'index' ? 'index' : 'stock',
                    lot: s.lot,
                  });
                }
              }
            }
            if (seen.size > 0) {
              const liveUnderlyings = Array.from(seen.values()).map((item) => {
                const existing = masterUniverse.getInstrument(item.symbol);
                return {
                  symbol: item.symbol,
                  name: existing?.name || item.symbol,
                  apiKey: `NSE:${item.symbol}`,
                  lot: item.lot,
                  kind: item.kind,
                  exch: 'NSE',
                };
              });
              masterUniverse.applyUnderlyingsList(liveUnderlyings, todayKey);
              backendLotUpdates = seen.size;
            }
          }
        }
      } catch {
        // Backend /api/market optional — catalogue sync already succeeded
      }

      const timeStr = new Date().toLocaleTimeString('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });

      this.emit({
        state: 'SYNCED',
        lastSyncDate: todayKey,
        lastSyncTimeIst: timeStr,
        totalStocks: masterUniverse.getStocks().length,
        totalSectors: catRes.totalSectors,
        totalIndices: masterUniverse.getIndices().length,
        message:
          backendLotUpdates > 0
            ? `Synced ${masterUniverse.getStocks().length} F&O stocks & ${backendLotUpdates} live lot sizes @ ${timeStr} IST`
            : `Synced ${masterUniverse.getStocks().length} F&O stocks & ${catRes.totalSectors} sectors @ ${timeStr} IST`,
      });
    } catch (err: any) {
      this.emit({
        state: 'FALLBACK',
        totalStocks: masterUniverse.getStocks().length,
        totalSectors: masterUniverse.getSectorsData().length,
        totalIndices: masterUniverse.getIndices().length,
        message: `Using cached F&O universe (${err?.message || 'offline'})`,
      });
    }

    return this.status;
  }

  /**
   * Starts the automatic scheduler:
   * - Syncs immediately on first boot if today's date has not been synced yet.
   * - Checks every 2 minutes; if IST clock is inside 09:00–09:15 AM (540..555 mins) and not yet synced today, auto-runs!
   */
  public start() {
    if (typeof window === 'undefined') return;
    void this.runSyncNow(false);

    if (this.timer !== null) clearInterval(this.timer);
    this.timer = window.setInterval(() => {
      const parts = marketParts(Date.now());
      const inPreOpenWindow = parts.minuteOfDay >= 540 && parts.minuteOfDay <= 555; // 09:00 - 09:15 AM IST
      if (inPreOpenWindow && this.status.lastSyncDate !== parts.dateKey) {
        void this.runSyncNow(true);
      }
    }, 120_000);
  }

  public stop() {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export const fnoUniverseSyncAgent = new FnoUniverseSyncAgent();