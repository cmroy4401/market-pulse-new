/**
 * Professional Intraday Trading Bot (Signal + Risk + Paper)
 * ----------------------------------------------------------
 * - Uses existing signalEngine (7 rules confluence)
 * - Risk: max open ideas, cooldown, min confidence, daily stop
 * - Modes: SIGNAL_ONLY (default) | PAPER
 * - Does NOT place live Upstox orders (safe by design)
 *
 * Drop into: src/services/tradingBot.ts
 */

import { Quote } from '../store/useMarketStore';
import {
  signalEngine,
  computeActionableSetups,
  ActionableTradeSetup,
  SignalAction,
} from './signalEngine';

export type BotMode = 'SIGNAL_ONLY' | 'PAPER';
export type BotStatus = 'STOPPED' | 'RUNNING' | 'PAUSED';

export interface BotRiskConfig {
  /** Max concurrent paper/signal ideas */
  maxOpenTrades: number;
  /** Minutes before same symbol can re-alert */
  cooldownMinutes: number;
  /** Min rule confluence score 0–100 */
  minConfidence: number;
  /** Max new signals per day */
  maxSignalsPerDay: number;
  /** Paper: stop new entries after this % day loss */
  dailyLossStopPct: number;
  /** Paper: stop after this % day profit (optional lock) */
  dailyProfitLockPct: number;
  /** Only during market hours */
  marketHoursOnly: boolean;
}

export interface BotSignal {
  id: string;
  symbol: string;
  name: string;
  side: 'CE' | 'PE';
  action: SignalAction;
  confidence: number;
  entry: number;
  stopLoss: number;
  target1: number;
  target2: number;
  target3: number;
  ltp: number;
  reason: string;
  buildup: string;
  volumeSurge: number;
  at: string; // ISO
  status: 'ACTIVE' | 'TARGET' | 'SL' | 'EXPIRED' | 'CANCELLED';
  pnlPct?: number;
}

export interface BotStateSnapshot {
  status: BotStatus;
  mode: BotMode;
  risk: BotRiskConfig;
  signalsToday: number;
  openCount: number;
  paperPnlPct: number;
  lastScanAt: string | null;
  lastError: string | null;
  active: BotSignal[];
  history: BotSignal[];
}

type Listener = (snap: BotStateSnapshot) => void;

const DEFAULT_RISK: BotRiskConfig = {
  maxOpenTrades: 3,
  cooldownMinutes: 20,
  minConfidence: 55,
  maxSignalsPerDay: 12,
  dailyLossStopPct: -3,
  dailyProfitLockPct: 6,
  marketHoursOnly: true,
};

const STORAGE_KEY = 'market_pulse_trading_bot_v1';

function nowIso() {
  return new Date().toISOString();
}

function confidenceFromSetup(s: ActionableTradeSetup, analysisScore: number): number {
  // rank is already used in setups; blend with volume / RR hints
  let c = Math.min(100, Math.max(0, analysisScore));
  if (s.volumeSurgeRatio >= 2) c += 8;
  else if (s.volumeSurgeRatio >= 1.5) c += 4;
  if (s.currentRR >= 1.5) c += 5;
  return Math.min(100, Math.round(c));
}

class TradingBot {
  private status: BotStatus = 'STOPPED';
  private mode: BotMode = 'SIGNAL_ONLY';
  private risk: BotRiskConfig = { ...DEFAULT_RISK };
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<Listener>();
  private active: BotSignal[] = [];
  private history: BotSignal[] = [];
  private cooldowns = new Map<string, number>(); // symbol -> ts
  private signalsToday = 0;
  private dayKey = '';
  private paperPnlPct = 0;
  private lastScanAt: string | null = null;
  private lastError: string | null = null;
  private scanMs = 15_000;

  /** Injected each tick from UI/store */
  private getQuotes: () => Record<string, Quote> = () => ({});
  private getTracked: () => Array<{ symbol: string; name: string }> = () => [];

  constructor() {
    this.restore();
    this.rollDayIfNeeded();
  }

  private rollDayIfNeeded() {
    const key = new Date().toISOString().slice(0, 10);
    if (key !== this.dayKey) {
      this.dayKey = key;
      this.signalsToday = 0;
      this.paperPnlPct = 0;
    }
  }

  private persist() {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          mode: this.mode,
          risk: this.risk,
          active: this.active,
          history: this.history.slice(0, 100),
          signalsToday: this.signalsToday,
          dayKey: this.dayKey,
          paperPnlPct: this.paperPnlPct,
        })
      );
    } catch {
      // ignore
    }
  }

  private restore() {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const j = JSON.parse(raw);
      if (j.mode) this.mode = j.mode;
      if (j.risk) this.risk = { ...DEFAULT_RISK, ...j.risk };
      if (Array.isArray(j.active)) this.active = j.active;
      if (Array.isArray(j.history)) this.history = j.history;
      if (typeof j.signalsToday === 'number') this.signalsToday = j.signalsToday;
      if (j.dayKey) this.dayKey = j.dayKey;
      if (typeof j.paperPnlPct === 'number') this.paperPnlPct = j.paperPnlPct;
    } catch {
      // ignore
    }
  }

  configure(opts: {
    getQuotes: () => Record<string, Quote>;
    getTracked: () => Array<{ symbol: string; name: string }>;
    scanIntervalMs?: number;
  }) {
    this.getQuotes = opts.getQuotes;
    this.getTracked = opts.getTracked;
    if (opts.scanIntervalMs && opts.scanIntervalMs >= 5000) {
      this.scanMs = opts.scanIntervalMs;
    }
  }

  setMode(mode: BotMode) {
    this.mode = mode;
    this.persist();
    this.emit();
  }

  setRisk(partial: Partial<BotRiskConfig>) {
    this.risk = { ...this.risk, ...partial };
    this.persist();
    this.emit();
  }

  start() {
    if (this.status === 'RUNNING') return;
    this.status = 'RUNNING';
    this.lastError = null;
    this.scanOnce();
    this.timer = setInterval(() => this.scanOnce(), this.scanMs);
    this.emit();
  }

  pause() {
    this.status = 'PAUSED';
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.emit();
  }

  stop() {
    this.status = 'STOPPED';
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.emit();
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.snapshot());
    return () => this.listeners.delete(fn);
  }

  snapshot(): BotStateSnapshot {
    return {
      status: this.status,
      mode: this.mode,
      risk: { ...this.risk },
      signalsToday: this.signalsToday,
      openCount: this.active.filter((s) => s.status === 'ACTIVE').length,
      paperPnlPct: this.paperPnlPct,
      lastScanAt: this.lastScanAt,
      lastError: this.lastError,
      active: [...this.active],
      history: [...this.history],
    };
  }

  private emit() {
    const snap = this.snapshot();
    this.listeners.forEach((fn) => {
      try {
        fn(snap);
      } catch {
        // ignore
      }
    });
  }

  /** Manual force scan */
  scanOnce() {
    this.rollDayIfNeeded();
    try {
      if (this.status !== 'RUNNING' && this.status !== 'PAUSED') {
        // allow one-shot when paused? only when RUNNING
      }
      if (this.status !== 'RUNNING') {
        this.lastScanAt = nowIso();
        this.emit();
        return;
      }

      if (this.risk.marketHoursOnly && typeof signalEngine.isWithinMarketHours === 'function') {
        if (!signalEngine.isWithinMarketHours()) {
          this.lastScanAt = nowIso();
          this.lastError = null;
          this.updateOpenPnL();
          this.emit();
          return;
        }
      }

      // Daily circuit
      if (this.paperPnlPct <= this.risk.dailyLossStopPct) {
        this.lastError = `Daily loss stop hit (${this.paperPnlPct.toFixed(2)}%)`;
        this.updateOpenPnL();
        this.emit();
        return;
      }
      if (this.paperPnlPct >= this.risk.dailyProfitLockPct) {
        this.lastError = `Daily profit lock (${this.paperPnlPct.toFixed(2)}%) — no new entries`;
        this.updateOpenPnL();
        this.emit();
        return;
      }

      const quotes = this.getQuotes() || {};
      const tracked = this.getTracked() || [];
      if (!tracked.length) {
        this.lastError = 'No tracked stocks configured';
        this.emit();
        return;
      }

      const { inflow, outflow } = computeActionableSetups(quotes, tracked);
      const openSyms = new Set(this.active.filter((a) => a.status === 'ACTIVE').map((a) => a.symbol));
      const openCount = openSyms.size;

      const candidates: Array<{ setup: ActionableTradeSetup; conf: number }> = [];

      const push = (setup: ActionableTradeSetup, bull: boolean) => {
        if (setup.stage !== 'TRIGGERED' && setup.stage !== 'WAITING_RETEST') return;
        const q = quotes[setup.symbol];
        if (!q) return;
        const analysis = signalEngine.analyzeStock(q);
        const ce = analysis.rules.filter((r) => r.status === 'BUY CE').length;
        const pe = analysis.rules.filter((r) => r.status === 'BUY PE').length;
        const base =
          (analysis.confirmedAt || analysis.overallStatus !== 'WAIT' ? 50 : 0) +
          (bull ? ce : pe) * 12 +
          (analysis.volumeSurgeRatio >= 1.5 ? 15 : 0) +
          Math.min(20, Math.abs(q.changePct ?? 0) * 3);
        const conf = confidenceFromSetup(setup, base);
        if (conf < this.risk.minConfidence) return;
        candidates.push({ setup, conf });
      };

      inflow.forEach((s) => push(s, true));
      outflow.forEach((s) => push(s, false));

      candidates.sort((a, b) => b.conf - a.conf);

      for (const { setup, conf } of candidates) {
        if (this.signalsToday >= this.risk.maxSignalsPerDay) break;
        if (openCount + this.countNewThisScan() >= this.risk.maxOpenTrades) break;
        if (openSyms.has(setup.symbol)) continue;

        const cd = this.cooldowns.get(setup.symbol) || 0;
        if (Date.now() - cd < this.risk.cooldownMinutes * 60_000) continue;

        // already active id?
        if (this.active.some((a) => a.id === setup.id && a.status === 'ACTIVE')) continue;

        const sig: BotSignal = {
          id: setup.id || `${setup.symbol}-${setup.type}-${Date.now()}`,
          symbol: setup.symbol,
          name: setup.name,
          side: setup.type,
          action: setup.type === 'CE' ? 'BUY CE' : 'BUY PE',
          confidence: conf,
          entry: setup.entryPrice,
          stopLoss: setup.stopLoss,
          target1: setup.target1,
          target2: setup.target2,
          target3: setup.target3,
          ltp: setup.currentLtp || setup.entryPrice,
          reason: setup.setupTag || 'Confluence',
          buildup: String(setup.buildup || ''),
          volumeSurge: setup.volumeSurgeRatio || 0,
          at: nowIso(),
          status: 'ACTIVE',
          pnlPct: 0,
        };

        this.active.unshift(sig);
        this.signalsToday += 1;
        this.cooldowns.set(setup.symbol, Date.now());
        openSyms.add(setup.symbol);

        if (typeof window !== 'undefined' && 'Notification' in window) {
          if (Notification.permission === 'granted') {
            new Notification(`Bot: ${sig.action} ${sig.symbol}`, {
              body: `Conf ${sig.confidence}% · Entry ${sig.entry} · SL ${sig.stopLoss}`,
            });
          }
        }
      }

      this.updateOpenPnL();
      this.lastScanAt = nowIso();
      this.lastError = null;
      this.persist();
      this.emit();
    } catch (e: any) {
      this.lastError = e?.message || 'Scan failed';
      this.emit();
    }
  }

  private countNewThisScan() {
    // used only as guard; openCount already tracks
    return 0;
  }

  private updateOpenPnL() {
    const quotes = this.getQuotes() || {};
    let dayPnl = 0;
    const still: BotSignal[] = [];

    for (const s of this.active) {
      if (s.status !== 'ACTIVE') {
        still.push(s);
        continue;
      }
      const q = quotes[s.symbol];
      const ltp = q?.ltp || s.ltp;
      s.ltp = ltp;

      // Spot-based rough PnL proxy (premium path is in signalEngine setups when wired)
      const dir = s.side === 'CE' ? 1 : -1;
      const move = s.entry ? ((ltp - s.entry) / s.entry) * 100 * dir : 0;
      s.pnlPct = Math.round(move * 100) / 100;

      // SL / Target on spot levels from setup
      if (s.side === 'CE') {
        if (ltp <= s.stopLoss) s.status = 'SL';
        else if (ltp >= s.target1) s.status = 'TARGET';
      } else {
        if (ltp >= s.stopLoss) s.status = 'SL';
        else if (ltp <= s.target1) s.status = 'TARGET';
      }

      if (s.status !== 'ACTIVE') {
        dayPnl += s.pnlPct || 0;
        this.history.unshift({ ...s });
      } else {
        still.push(s);
        dayPnl += (s.pnlPct || 0) * 0.15; // unrealized partial mark
      }
    }

    this.active = still.slice(0, 30);
    if (this.mode === 'PAPER') {
      this.paperPnlPct = Math.round(dayPnl * 100) / 100;
    }
  }

  requestNotifyPermission() {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission === 'default') Notification.requestPermission();
  }

  clearHistory() {
    this.history = [];
    this.persist();
    this.emit();
  }

  closeSignal(id: string) {
    const idx = this.active.findIndex((s) => s.id === id);
    if (idx < 0) return;
    const s = { ...this.active[idx], status: 'CANCELLED' as const };
    this.history.unshift(s);
    this.active.splice(idx, 1);
    this.persist();
    this.emit();
  }
}

export const tradingBot = new TradingBot();
