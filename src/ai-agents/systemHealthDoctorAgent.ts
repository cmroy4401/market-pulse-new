// src/ai-agents/systemHealthDoctorAgent.ts
import { isMarketSessionTime } from '../lib/marketSession';
import { upstoxFeed } from '../services/upstoxFeed';
import { useMarketStore } from '../store/useMarketStore';
import type { Quote } from '../types/market.types';

export interface DoctorLogEntry {
  id: string;
  timeIst: string;
  severity: 'INFO' | 'WARN' | 'ERROR' | 'HEALED';
  category: 'FEED' | 'DATA' | 'STORAGE' | 'RUNTIME';
  issue: string;
  actionTaken: string;
}

export interface SystemDoctorReport {
  healthScore: number; // 0-100
  status: 'HEALTHY' | 'HEALING' | 'DEGRADED';
  lastScanIst: string;
  liveQuotesCount: number;
  missingCoreIndices: string[];
  autoHealsToday: number;
  runtimeErrorsToday: number;
  logs: DoctorLogEntry[];
}

const CORE_INDICES = ['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY'];

const API_BASE = (
  import.meta.env.VITE_API_BASE ||
  import.meta.env.VITE_BACKEND_URL ||
  (typeof window !== 'undefined' && window.location.hostname === 'localhost'
    ? 'http://localhost:8787'
    : '')
).replace(/\/+$/, '');

const fmtIstTime = () =>
  new Date().toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

class SystemHealthDoctorAgent {
  private scanTimer: number | null = null;
  private lastReconnectAt = 0;
  private lastRestHealAt = 0;
  private errorListenerAttached = false;

  private report: SystemDoctorReport = {
    healthScore: 100,
    status: 'HEALTHY',
    lastScanIst: '--',
    liveQuotesCount: 0,
    missingCoreIndices: [],
    autoHealsToday: 0,
    runtimeErrorsToday: 0,
    logs: [],
  };

  private listeners: Set<(r: SystemDoctorReport) => void> = new Set();

  public getReport(): SystemDoctorReport {
    return this.report;
  }

  public subscribe(fn: (r: SystemDoctorReport) => void): () => void {
    this.listeners.add(fn);
    fn(this.report);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit() {
    this.listeners.forEach((fn) => fn(this.report));
  }

  private pushLog(
    severity: DoctorLogEntry['severity'],
    category: DoctorLogEntry['category'],
    issue: string,
    actionTaken: string
  ) {
    const entry: DoctorLogEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timeIst: fmtIstTime(),
      severity,
      category,
      issue,
      actionTaken,
    };
    const nextLogs = [entry, ...this.report.logs].slice(0, 40);
    const autoHealsToday =
      this.report.autoHealsToday + (severity === 'HEALED' ? 1 : 0);
    const runtimeErrorsToday =
      this.report.runtimeErrorsToday + (category === 'RUNTIME' ? 1 : 0);

    this.report = {
      ...this.report,
      autoHealsToday,
      runtimeErrorsToday,
      logs: nextLogs,
    };
    this.emit();
  }

  /**
   * 1. Repairs corrupt JSON keys inside localStorage so broken cache never blanks the app
   */
  private healCorruptLocalStorage() {
    if (typeof window === 'undefined') return;
    const keysToCheck = [
      'stockpulse-market-settings',
      'market_pulse_stock_journal_records',
      'sp_pro_journal_v2',
      'nova_tl_store_v1',
      'nova_inds_v1',
    ];
    for (const k of keysToCheck) {
      try {
        const val = localStorage.getItem(k);
        if (val) JSON.parse(val);
      } catch {
        try {
          localStorage.removeItem(k);
          this.pushLog(
            'HEALED',
            'STORAGE',
            `Corrupt cache detected in "${k}"`,
            'Cleared damaged key automatically to prevent UI crash'
          );
        } catch {
          // ignore
        }
      }
    }
  }

  /**
   * 2. Sanitizes NaN / corrupted LTP or changePct quotes inside Zustand store
   */
  private healCorruptQuotes(): number {
    const store = useMarketStore.getState();
    const quotes = store.quotes;
    const repaired: Record<string, Quote> = {};
    let fixCount = 0;

    for (const [sym, q] of Object.entries(quotes)) {
      if (!q) continue;
      const badLtp = !Number.isFinite(q.ltp) || q.ltp < 0;
      const badChg = !Number.isFinite(q.changePct);
      if (badLtp || badChg) {
        const safeLtp = Number.isFinite(q.ltp) && q.ltp > 0 ? q.ltp : q.prevClose || 0;
        const safeChg =
          Number.isFinite(q.changePct)
            ? q.changePct
            : q.prevClose > 0 && safeLtp > 0
              ? Number((((safeLtp - q.prevClose) / q.prevClose) * 100).toFixed(2))
              : 0;
        repaired[sym] = {
          ...q,
          ltp: safeLtp,
          changePct: safeChg,
        };
        fixCount++;
      }
    }

    if (fixCount > 0) {
      store.updateBatchQuotes(repaired);
      this.pushLog(
        'HEALED',
        'DATA',
        `${fixCount} quote(s) had NaN / invalid LTP or %`,
        'Sanitized quotes automatically with safe prevClose calculation'
      );
    }
    return fixCount;
  }

  /**
   * 3. Fetches /api/quotes REST fallback if core indices or quotes are missing
   */
  private async healMissingQuotesViaRest() {
    const now = Date.now();
    if (now - this.lastRestHealAt < 25_000) return;
    this.lastRestHealAt = now;

    try {
      const res = await fetch(`${API_BASE}/api/quotes`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) return;
      const json = await res.json();
      if (json?.quotes && Object.keys(json.quotes).length > 0) {
        useMarketStore.getState().updateBatchQuotes(json.quotes);
        this.pushLog(
          'HEALED',
          'DATA',
          'Core indices or stock quotes were missing',
          `Recovered ${Object.keys(json.quotes).length} quotes via REST /api/quotes fallback`
        );
      }
    } catch {
      // backend unreachable — handled by reconnect check
    }
  }

  /**
   * 4. Runs a full health scan of the website every 20 seconds
   */
  public async runScanNow(): Promise<SystemDoctorReport> {
    this.healCorruptLocalStorage();
    this.healCorruptQuotes();

    const now = Date.now();
    const state = useMarketStore.getState();
    const quotes = state.quotes;
    const liveQuotesCount = Object.values(quotes).filter((q) => q && q.ltp > 0).length;
    const missingCoreIndices = CORE_INDICES.filter((sym) => !(quotes[sym]?.ltp > 0));
    const inSession = isMarketSessionTime(now);

    let score = 100;
    let status: SystemDoctorReport['status'] = 'HEALTHY';

    // Check 1: Feed Disconnected or Stale (>45s without tick during market hours)
    const isStale =
      inSession &&
      state.connectionStatus === 'connected' &&
      state.lastTickAt !== null &&
      now - state.lastTickAt > 45_000;

    const isDisconnected =
      state.connectionStatus === 'disconnected' || state.connectionStatus === 'error';

    if (isDisconnected || isStale) {
      score -= 35;
      status = 'HEALING';
      if (now - this.lastReconnectAt > 30_000) {
        this.lastReconnectAt = now;
        upstoxFeed.disconnect();
        window.setTimeout(() => upstoxFeed.start(), 500);
        this.pushLog(
          'HEALED',
          'FEED',
          isStale
            ? 'Live feed stalled (>45s without ticks during market hours)'
            : `WebSocket/SSE feed ${state.connectionStatus}`,
          'Triggered automatic Upstox SSE reconnect'
        );
      }
    }

    // Check 2: Missing Core Indices or Empty Quotes
    if (liveQuotesCount === 0 || missingCoreIndices.length > 0) {
      score -= liveQuotesCount === 0 ? 40 : missingCoreIndices.length * 6;
      if (status === 'HEALTHY') status = 'HEALING';
      await this.healMissingQuotesViaRest();
    }

    // Check 3: Recent runtime errors impact score
    if (this.report.runtimeErrorsToday > 0) {
      score -= Math.min(20, this.report.runtimeErrorsToday * 5);
    }

    score = Math.max(10, Math.min(100, score));
    if (score < 60) status = 'DEGRADED';
    else if (score >= 85) status = 'HEALTHY';

    this.report = {
      ...this.report,
      healthScore: score,
      status,
      lastScanIst: fmtIstTime(),
      liveQuotesCount,
      missingCoreIndices,
    };
    this.emit();
    return this.report;
  }

  private attachGlobalErrorCatchers() {
    if (typeof window === 'undefined' || this.errorListenerAttached) return;
    this.errorListenerAttached = true;

    window.addEventListener('error', (event) => {
      const msg = event.message || 'Unknown runtime error';
      const file = event.filename ? event.filename.split('/').pop() : 'app';
      this.pushLog(
        'ERROR',
        'RUNTIME',
        `${msg} (${file}:${event.lineno || 0})`,
        'Captured diagnostic log safely — UI protected'
      );
    });

    window.addEventListener('unhandledrejection', (event) => {
      const reason =
        event.reason instanceof Error
          ? event.reason.message
          : String(event.reason || 'Unhandled promise rejection');
      if (reason.toLowerCase().includes('abort')) return;
      this.pushLog(
        'WARN',
        'RUNTIME',
        `Async issue: ${reason.slice(0, 110)}`,
        'Caught async rejection safely — fallback active'
      );
    });
  }

  public start() {
    if (typeof window === 'undefined') return;
    this.attachGlobalErrorCatchers();
    this.pushLog(
      'INFO',
      'FEED',
      'System Health Doctor booted',
      'Monitoring live feed, core indices, quotes & runtime errors every 20s'
    );
    void this.runScanNow();

    if (this.scanTimer !== null) clearInterval(this.scanTimer);
    this.scanTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void this.runScanNow();
      }
    }, 20_000);
  }

  public stop() {
    if (this.scanTimer !== null) {
      clearInterval(this.scanTimer);
      this.scanTimer = null;
    }
  }
}

export const systemHealthDoctorAgent = new SystemHealthDoctorAgent();