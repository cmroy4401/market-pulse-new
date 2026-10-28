/**
 * Professional Intraday Trading Bot
 * - Signal + risk + paper
 * - Index-only options premium mode (NIFTY / BANKNIFTY / SENSEX)
 * - WhatsApp alerts (CallMeBot API key OR custom webhook)
 * - NO live Upstox order placement
 *
 * Path: src/services/tradingBot.ts
 */

import { Quote } from '../store/useMarketStore';
import {
  signalEngine,
  computeActionableSetups,
  computeIndexOptionSetups,
  ActionableTradeSetup,
  SignalAction,
} from './signalEngine';

export type BotMode = 'SIGNAL_ONLY' | 'PAPER';
/** ENABLED = auto scan in market hours only; OFF = fully stopped */
export type BotStatus = 'OFF' | 'ENABLED';
export type MarketPhase = 'LIVE' | 'CLOSED' | 'WEEKEND';
/** INDEX_OPTIONS = only NIFTY/BANKNIFTY/SENSEX premium setups */
export type BotUniverse = 'INDEX_OPTIONS' | 'STOCKS' | 'BOTH';

export interface BotRiskConfig {
  maxOpenTrades: number;
  cooldownMinutes: number;
  minConfidence: number;
  maxSignalsPerDay: number;
  dailyLossStopPct: number;
  dailyProfitLockPct: number;
  marketHoursOnly: boolean;
  universe: BotUniverse;
}

export interface WhatsAppConfig {
  enabled: boolean;
  /**
   * CallMeBot: https://www.callmebot.com/blog/free-api-whatsapp-messages/
   * 1) Add +34 644 44 44 44 on WA, send "I allow callmebot to send me messages"
   * 2) Get apikey, put phone as 91XXXXXXXXXX (no +)
   */
  phone: string;
  apiKey: string;
  /** Optional: your own webhook POST { text: string } */
  webhookUrl: string;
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
  at: string;
  status: 'ACTIVE' | 'TARGET' | 'SL' | 'EXPIRED' | 'CANCELLED';
  pnlPct?: number;
  isIndex?: boolean;
}

export interface BotStateSnapshot {
  status: BotStatus;
  /** LIVE = market open & scanning; CLOSED/WEEKEND = waiting (no spam) */
  marketPhase: MarketPhase;
  mode: BotMode;
  risk: BotRiskConfig;
  whatsapp: WhatsAppConfig;
  signalsToday: number;
  openCount: number;
  paperPnlPct: number;
  lastScanAt: string | null;
  lastError: string | null;
  lastWhatsAppAt: string | null;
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
  universe: 'INDEX_OPTIONS',
};

const DEFAULT_WA: WhatsAppConfig = {
  enabled: false,
  phone: '',
  apiKey: '',
  webhookUrl: '',
};

const STORAGE_KEY = 'market_pulse_trading_bot_v2';
const INDEX_SET = new Set(['NIFTY', 'BANKNIFTY', 'SENSEX', 'BANK NIFTY', 'NIFTY 50']);

function nowIso() {
  return new Date().toISOString();
}

function isIndexSymbol(sym: string) {
  const s = (sym || '').toUpperCase().replace(/\s+/g, '');
  return (
    INDEX_SET.has(sym.toUpperCase()) ||
    s === 'NIFTY' ||
    s === 'NIFTY50' ||
    s === 'BANKNIFTY' ||
    s === 'SENSEX'
  );
}

function confidenceFromSetup(s: ActionableTradeSetup, analysisScore: number): number {
  let c = Math.min(100, Math.max(0, analysisScore));
  if (s.volumeSurgeRatio >= 2) c += 8;
  else if (s.volumeSurgeRatio >= 1.5) c += 4;
  if (s.currentRR >= 1.5) c += 5;
  return Math.min(100, Math.round(c));
}

class TradingBot {
  private status: BotStatus = 'ENABLED'; // default ON — market hours control scanning
  private mode: BotMode = 'SIGNAL_ONLY';
  private risk: BotRiskConfig = { ...DEFAULT_RISK };
  private whatsapp: WhatsAppConfig = { ...DEFAULT_WA };
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<Listener>();
  private active: BotSignal[] = [];
  private history: BotSignal[] = [];
  private cooldowns = new Map<string, number>();
  private signalsToday = 0;
  private dayKey = '';
  private paperPnlPct = 0;
  private lastScanAt: string | null = null;
  private lastError: string | null = null;
  private lastWhatsAppAt: string | null = null;
  private scanMs = 15_000;
  private alertedIds = new Set<string>();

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
      this.alertedIds.clear();
    }
  }

  private persist() {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          status: this.status,
          mode: this.mode,
          risk: this.risk,
          whatsapp: { ...this.whatsapp, apiKey: this.whatsapp.apiKey }, // stored locally only
          active: this.active,
          history: this.history.slice(0, 100),
          signalsToday: this.signalsToday,
          dayKey: this.dayKey,
          paperPnlPct: this.paperPnlPct,
          alertedIds: [...this.alertedIds],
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
      if (j.status === 'ENABLED' || j.status === 'OFF') this.status = j.status;
      else if (j.status === 'RUNNING' || j.status === 'PAUSED') this.status = 'ENABLED';
      if (j.risk) this.risk = { ...DEFAULT_RISK, ...j.risk };
      if (j.whatsapp) this.whatsapp = { ...DEFAULT_WA, ...j.whatsapp };
      if (Array.isArray(j.active)) this.active = j.active;
      if (Array.isArray(j.history)) this.history = j.history;
      if (typeof j.signalsToday === 'number') this.signalsToday = j.signalsToday;
      if (j.dayKey) this.dayKey = j.dayKey;
      if (typeof j.paperPnlPct === 'number') this.paperPnlPct = j.paperPnlPct;
      if (Array.isArray(j.alertedIds)) this.alertedIds = new Set(j.alertedIds);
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
    if (opts.scanIntervalMs && opts.scanIntervalMs >= 5000) this.scanMs = opts.scanIntervalMs;
    // Auto: if ENABLED, keep interval — market hours gate is inside scanOnce
    if (this.status === 'ENABLED') this.ensureTimer();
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

  setWhatsApp(partial: Partial<WhatsAppConfig>) {
    this.whatsapp = { ...this.whatsapp, ...partial };
    this.persist();
    this.emit();
  }

  private getMarketPhase(): MarketPhase {
    if (typeof signalEngine.isWithinMarketHours === 'function') {
      // signalEngine already encodes IST session; weekend → false
      if (signalEngine.isWithinMarketHours()) return 'LIVE';
    }
    const day = new Date().toLocaleDateString('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' });
    if (day === 'Sat' || day === 'Sun') return 'WEEKEND';
    return 'CLOSED';
  }

  /** Turn bot on — then auto-scans only when market is LIVE */
  enable() {
    this.status = 'ENABLED';
    this.lastError = null;
    this.ensureTimer();
    this.scanOnce();
    this.persist();
    this.emit();
  }

  /** Fully off — no scans even in market hours */
  disable() {
    this.status = 'OFF';
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.persist();
    this.emit();
  }

  private ensureTimer() {
    if (this.timer) return;
    this.timer = setInterval(() => this.scanOnce(), this.scanMs);
  }

  // aliases for older UI
  start() {
    this.enable();
  }
  stop() {
    this.disable();
  }
  pause() {
    this.disable();
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.snapshot());
    return () => this.listeners.delete(fn);
  }

  snapshot(): BotStateSnapshot {
    return {
      status: this.status,
      marketPhase: this.getMarketPhase(),
      mode: this.mode,
      risk: { ...this.risk },
      whatsapp: { ...this.whatsapp },
      signalsToday: this.signalsToday,
      openCount: this.active.filter((s) => s.status === 'ACTIVE').length,
      paperPnlPct: this.paperPnlPct,
      lastScanAt: this.lastScanAt,
      lastError: this.lastError,
      lastWhatsAppAt: this.lastWhatsAppAt,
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

  private formatWaMessage(sig: BotSignal): string {
    const t = new Date(sig.at).toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    });
    return (
      `*Market Pulse Bot*\n` +
      `${sig.action} *${sig.symbol}* (${sig.name})\n` +
      `Conf: ${sig.confidence}%\n` +
      `Entry: ${sig.entry} | SL: ${sig.stopLoss}\n` +
      `T1: ${sig.target1} | T2: ${sig.target2} | T3: ${sig.target3}\n` +
      `LTP: ${sig.ltp}\n` +
      `${sig.reason}\n` +
      `Time: ${t} IST` +
      (sig.isIndex ? `\n(Index option premium mode)` : '')
    );
  }

  /** WhatsApp via CallMeBot and/or webhook */
  async sendWhatsApp(text: string): Promise<boolean> {
    if (!this.whatsapp.enabled) return false;
    let ok = false;

    // 1) CallMeBot
    if (this.whatsapp.phone && this.whatsapp.apiKey) {
      try {
        const phone = this.whatsapp.phone.replace(/\D/g, '');
        const url =
          `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(phone)}` +
          `&text=${encodeURIComponent(text)}` +
          `&apikey=${encodeURIComponent(this.whatsapp.apiKey)}`;
        const res = await fetch(url, { method: 'GET', mode: 'cors' });
        // CallMeBot often returns 200 even on soft errors
        ok = res.ok || res.status === 200;
      } catch (e) {
        console.warn('CallMeBot WA failed', e);
      }
    }

    // 2) Custom webhook (POST JSON)
    if (this.whatsapp.webhookUrl) {
      try {
        const res = await fetch(this.whatsapp.webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, source: 'market-pulse-bot', at: nowIso() }),
        });
        ok = ok || res.ok;
      } catch (e) {
        console.warn('WA webhook failed', e);
      }
    }

    if (ok) this.lastWhatsAppAt = nowIso();
    return ok;
  }

  async testWhatsApp() {
    const ok = await this.sendWhatsApp(
      `*Market Pulse Bot*\nTest OK ✅\n${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`
    );
    if (!ok) {
      this.lastError =
        'WhatsApp test failed — check phone/apikey (CallMeBot) or webhook URL';
    } else {
      this.lastError = null;
    }
    this.emit();
    return ok;
  }

  scanOnce() {
    this.rollDayIfNeeded();
    try {
      // Auto: only work when ENABLED and market LIVE
      if (this.status !== 'ENABLED') {
        this.lastScanAt = nowIso();
        this.emit();
        return;
      }

      const phase = this.getMarketPhase();
      if (this.risk.marketHoursOnly && phase !== 'LIVE') {
        this.lastScanAt = nowIso();
        this.lastError = null; // quiet wait — not an error
        this.updateOpenPnL();
        this.emit();
        return;
      }

      if (this.paperPnlPct <= this.risk.dailyLossStopPct) {
        this.lastError = `Daily loss stop (${this.paperPnlPct.toFixed(2)}%)`;
        this.updateOpenPnL();
        this.emit();
        return;
      }
      if (this.paperPnlPct >= this.risk.dailyProfitLockPct) {
        this.lastError = `Daily profit lock (${this.paperPnlPct.toFixed(2)}%)`;
        this.updateOpenPnL();
        this.emit();
        return;
      }

      const quotes = this.getQuotes() || {};
      const tracked = this.getTracked() || [];

      let inflow: ActionableTradeSetup[] = [];
      let outflow: ActionableTradeSetup[] = [];

      // --- Universe ---
      if (this.risk.universe === 'INDEX_OPTIONS' || this.risk.universe === 'BOTH') {
        const idx = computeIndexOptionSetups(quotes);
        inflow = inflow.concat(idx.inflow);
        outflow = outflow.concat(idx.outflow);
      }
      if (this.risk.universe === 'STOCKS' || this.risk.universe === 'BOTH') {
        if (!tracked.length && this.risk.universe === 'STOCKS') {
          this.lastError = 'No tracked stocks';
          this.emit();
          return;
        }
        const st = computeActionableSetups(quotes, tracked);
        // exclude pure index symbols from stock path when BOTH (avoid dup)
        const filterIdx = (arr: ActionableTradeSetup[]) =>
          this.risk.universe === 'BOTH' ? arr.filter((s) => !isIndexSymbol(s.symbol)) : arr;
        inflow = inflow.concat(filterIdx(st.inflow));
        outflow = outflow.concat(filterIdx(st.outflow));
      }

      // Index-only: drop any non-index that slipped in
      if (this.risk.universe === 'INDEX_OPTIONS') {
        inflow = inflow.filter((s) => isIndexSymbol(s.symbol));
        outflow = outflow.filter((s) => isIndexSymbol(s.symbol));
      }

      const openSyms = new Set(
        this.active.filter((a) => a.status === 'ACTIVE').map((a) => a.symbol + a.side)
      );

      const candidates: Array<{ setup: ActionableTradeSetup; conf: number }> = [];

      const push = (setup: ActionableTradeSetup, bull: boolean) => {
        if (setup.stage !== 'TRIGGERED' && setup.stage !== 'WAITING_RETEST') return;
        // Index premium mode: skip tiny/missing premium entries
        if (isIndexSymbol(setup.symbol)) {
          if (!(setup.entryPrice > 0.5) || setup.entryPrice > 5000) return;
        }
        const q = quotes[setup.symbol];
        if (!q && !isIndexSymbol(setup.symbol)) return;
        let base = 40;
        if (q) {
          const analysis = signalEngine.analyzeStock(q);
          const ce = analysis.rules.filter((r) => r.status === 'BUY CE').length;
          const pe = analysis.rules.filter((r) => r.status === 'BUY PE').length;
          base =
            (analysis.confirmedAt || analysis.overallStatus !== 'WAIT' ? 50 : 0) +
            (bull ? ce : pe) * 12 +
            (analysis.volumeSurgeRatio >= 1.5 ? 15 : 0) +
            Math.min(20, Math.abs(q.changePct ?? 0) * 3);
        } else {
          base = 50 + (setup.volumeSurgeRatio >= 1.5 ? 15 : 0) + setup.rank * 5;
        }
        const conf = confidenceFromSetup(setup, base);
        if (conf < this.risk.minConfidence) return;
        candidates.push({ setup, conf });
      };

      inflow.forEach((s) => push(s, true));
      outflow.forEach((s) => push(s, false));
      candidates.sort((a, b) => b.conf - a.conf);

      const newSignals: BotSignal[] = [];

      for (const { setup, conf } of candidates) {
        if (this.signalsToday >= this.risk.maxSignalsPerDay) break;
        if (this.active.filter((a) => a.status === 'ACTIVE').length + newSignals.length >= this.risk.maxOpenTrades)
          break;

        const key = setup.symbol + setup.type;
        if (openSyms.has(key)) continue;

        const cd = this.cooldowns.get(setup.symbol) || 0;
        if (Date.now() - cd < this.risk.cooldownMinutes * 60_000) continue;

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
          reason: setup.setupTag || (isIndexSymbol(setup.symbol) ? 'Index premium confluence' : 'Confluence'),
          buildup: String(setup.buildup || ''),
          volumeSurge: setup.volumeSurgeRatio || 0,
          at: nowIso(),
          status: 'ACTIVE',
          pnlPct: 0,
          isIndex: isIndexSymbol(setup.symbol),
        };

        newSignals.push(sig);
        this.active.unshift(sig);
        this.signalsToday += 1;
        this.cooldowns.set(setup.symbol, Date.now());
        openSyms.add(key);

        if (typeof window !== 'undefined' && 'Notification' in window) {
          if (Notification.permission === 'granted') {
            new Notification(`Bot: ${sig.action} ${sig.symbol}`, {
              body: `Conf ${sig.confidence}% · E ${sig.entry} · SL ${sig.stopLoss}`,
            });
          }
        }
      }

      // WhatsApp for brand-new ids only
      for (const sig of newSignals) {
        if (this.alertedIds.has(sig.id)) continue;
        this.alertedIds.add(sig.id);
        if (this.whatsapp.enabled) {
          void this.sendWhatsApp(this.formatWaMessage(sig));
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
      // For index premium signals, ltp on setup is premium; spot quote won't match.
      // Keep setup currentLtp updates only when numbers look like premium band.
      let ltp = s.ltp;
      if (s.isIndex) {
        // prefer existing signal ltp; quote.ltp is spot — don't overwrite premium with 23000
        if (q?.ltp && q.ltp < 5000) ltp = q.ltp;
      } else if (q?.ltp) {
        ltp = q.ltp;
      }
      s.ltp = ltp;

      const dir = s.side === 'CE' ? 1 : -1;
      // Long option premium: profit when premium rises (both CE/PE buy)
      if (s.isIndex || (s.entry > 0.5 && s.entry < 5000)) {
        const move = s.entry ? ((ltp - s.entry) / s.entry) * 100 : 0;
        s.pnlPct = Math.round(move * 100) / 100;
        if (ltp <= s.stopLoss) s.status = 'SL';
        else if (ltp >= s.target1) s.status = 'TARGET';
      } else {
        const move = s.entry ? ((ltp - s.entry) / s.entry) * 100 * dir : 0;
        s.pnlPct = Math.round(move * 100) / 100;
        if (s.side === 'CE') {
          if (ltp <= s.stopLoss) s.status = 'SL';
          else if (ltp >= s.target1) s.status = 'TARGET';
        } else {
          if (ltp >= s.stopLoss) s.status = 'SL';
          else if (ltp <= s.target1) s.status = 'TARGET';
        }
      }

      if (s.status !== 'ACTIVE') {
        dayPnl += s.pnlPct || 0;
        this.history.unshift({ ...s });
      } else {
        still.push(s);
        dayPnl += (s.pnlPct || 0) * 0.15;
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
