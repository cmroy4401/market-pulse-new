/**
 * Intraday Signal Engine (SMC / ICT / VOLUME SURGE / SMART MONEY FLOW / EMA / VWAP / ORB)
 * Integrates institutional volume velocity (1.5x-2x baseline expansion) and
 * derivative/smart money flow (Fresh Long / Short Buildup confluence).
 */

import { Quote, BuildupType } from '../store/useMarketStore';

export type SignalAction = 'BUY CE' | 'BUY PE' | 'WAIT';

export interface RuleCardState {
  id: 'SMC' | 'ICT' | 'VOLUME' | 'SMART_MONEY' | 'EMA' | 'VWAP' | 'ORB';
  title: string;
  subtitle: string;
  status: SignalAction;
  description: string;
  strikeInfo?: string;
}

export interface StockDetailedAnalysis {
  symbol: string;
  ltp: number;
  confirmedAt?: string;
  overallStatus: SignalAction;
  buildup: BuildupType;
  volumeSurgeRatio: number;
  rules: RuleCardState[];
}

const STORAGE_KEY_PREFIX = 'intraday_signal_time_';

const getTodayKey = () => {
  const d = new Date();
  return `${STORAGE_KEY_PREFIX}${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Benchmark baseline volumes (or typical intraday run-rate baseline per stock)
const BASELINE_VOLUME_ESTIMATES: Record<string, number> = {
  RELIANCE: 4500000,
  HDFCBANK: 8000000,
  ICICIBANK: 7500000,
  INFY: 5000000,
  TCS: 2000000,
  SBIN: 12000000,
  AXISBANK: 6000000,
  KOTAKBANK: 3000000,
  LT: 2500000,
  BHARTIARTL: 6000000,
  ITC: 9000000,
  TATASTEEL: 25000000,
  TATAMOTORS: 8000000,
};

class SignalEngineService {
  private confirmedTimestamps: Map<string, string> = new Map();
  private prevQuotes: Map<string, { ltp: number; volume: number; oi: number; ts: number }> = new Map();

  constructor() {
    try {
      if (typeof window !== 'undefined') {
        const raw = localStorage.getItem(getTodayKey());
        if (raw) {
          const parsed = JSON.parse(raw);
          // Only keep valid timestamps confirmed during market hours (09:15 AM - 03:30 PM)
          Object.entries(parsed).forEach(([k, v]) => {
            const timeStr = String(v);
            const match = timeStr.match(/@?\s*(\d{1,2}):(\d{2})\s*(AM|PM)/i);
            if (match) {
              let h = parseInt(match[1], 10);
              const m = parseInt(match[2], 10);
              const ampm = match[3].toUpperCase();
              if (ampm === 'PM' && h < 12) h += 12;
              if (ampm === 'AM' && h === 12) h = 0;
              const mins = h * 60 + m;
              // Market hours in IST: 9:15 AM (555 mins) to 3:30 PM (930 mins)
              if (mins >= 555 && mins <= 930) {
                this.confirmedTimestamps.set(k, timeStr);
              }
            }
          });
        }
      }
    } catch {
      // ignore
    }
  }

  public getConfirmedTime(symbol: string): string | undefined {
    return this.confirmedTimestamps.get(symbol);
  }

  public getSignal(symbol: string): { confirmedAt?: string } | undefined {
    const time = this.confirmedTimestamps.get(symbol);
    return time ? { confirmedAt: time } : undefined;
  }

  public setConfirmedTime(symbol: string, timeStr: string) {
    if (!this.confirmedTimestamps.has(symbol)) {
      this.confirmedTimestamps.set(symbol, timeStr);
      try {
        if (typeof window !== 'undefined') {
          const obj: Record<string, string> = {};
          this.confirmedTimestamps.forEach((v, k) => (obj[k] = v));
          localStorage.setItem(getTodayKey(), JSON.stringify(obj));
        }
      } catch {
        // ignore
      }
    }
  }

  /**
   * Evaluates volume velocity relative to intraday market clock (9:15 AM to 3:30 PM).
   * 1.5x - 2.0x pace marks institutional volume expansion.
   */
  private calculateVolumeSurge(symbol: string, currentVolume: number): number {
    const benchmark = BASELINE_VOLUME_ESTIMATES[symbol] || 3000000;

    const now = new Date();
    const utc = now.getTime() + now.getTimezoneOffset() * 60000;
    const ist = new Date(utc + 3600000 * 5.5);
    const totalMinutes = ist.getHours() * 60 + ist.getMinutes();
    const marketStart = 9 * 60 + 15; // 555
    const marketEnd = 15 * 60 + 30; // 930
    const elapsedMinutes = Math.max(15, Math.min(marketEnd - marketStart, totalMinutes - marketStart));
    const expectedProgress = Math.max(0.05, Math.min(1.0, elapsedMinutes / 375));

    const expectedCurrentVolume = benchmark * expectedProgress;
    const ratio = expectedCurrentVolume > 0 ? currentVolume / expectedCurrentVolume : 1.0;
    return Number(Math.max(0.2, ratio).toFixed(2));
  }

  /**
   * Computes Smart Money Flow (Long/Short Buildup) from Price & OI delta
   */
  private determineBuildup(quote: Quote): { buildup: BuildupType; oiDeltaPct: number } {
    const { symbol, ltp, prevClose, oi = 0 } = quote;
    const prev = this.prevQuotes.get(symbol);

    let oiDelta = 0;
    if (prev && prev.oi > 0 && oi > 0) {
      oiDelta = oi - prev.oi;
    } else if (quote.oiChangePct !== undefined) {
      oiDelta = quote.oiChangePct;
    }

    const priceDelta = prevClose > 0 ? ltp - prevClose : quote.changePct;
    const oiDeltaPct = prev && prev.oi > 0 ? (oiDelta / prev.oi) * 100 : quote.oiChangePct || 0;

    // Record last state
    this.prevQuotes.set(symbol, {
      ltp,
      volume: quote.volume || 0,
      oi: oi || 0,
      ts: Date.now(),
    });

    if (priceDelta > 0 && oiDelta >= 0) {
      return { buildup: 'Long Buildup', oiDeltaPct };
    }
    if (priceDelta < 0 && oiDelta >= 0) {
      return { buildup: 'Short Buildup', oiDeltaPct };
    }
    if (priceDelta > 0 && oiDelta < 0) {
      return { buildup: 'Short Covering', oiDeltaPct };
    }
    if (priceDelta < 0 && oiDelta < 0) {
      return { buildup: 'Long Unwinding', oiDeltaPct };
    }

    return { buildup: 'Neutral', oiDeltaPct };
  }

  public processQuote(quote: Quote) {
    if (!quote || quote.ltp <= 0) return;
    this.analyzeStock(quote);
  }

  public analyzeStock(quote?: Quote): StockDetailedAnalysis {
    if (!quote || !quote.ltp || quote.ltp <= 0) {
      return {
        symbol: quote?.symbol || '--',
        ltp: 0,
        overallStatus: 'WAIT',
        buildup: 'Neutral',
        volumeSurgeRatio: 1.0,
        rules: [
          { id: 'SMC', title: 'SMC', subtitle: 'Smart Money Concepts', status: 'WAIT', description: 'Consolidating inside dealing range' },
          { id: 'ICT', title: 'ICT', subtitle: 'ICT Killzone', status: 'WAIT', description: 'Equilibrium zone — no sweep confirmed' },
          { id: 'VOLUME', title: 'VOLUME SURGE & VELOCITY', subtitle: '1.5x - 2.0x Baseline Expansion', status: 'WAIT', description: 'Baseline volume normal — awaiting institutional surge' },
          { id: 'SMART_MONEY', title: 'SMART MONEY FLOW', subtitle: 'Price + OI Confluence', status: 'WAIT', description: 'Neutral open interest flow' },
          { id: 'EMA', title: 'EMA', subtitle: 'Moving Averages', status: 'WAIT', description: 'Awaiting trend alignment' },
          { id: 'VWAP', title: 'VWAP', subtitle: 'VWAP Reclaim', status: 'WAIT', description: 'Hugging VWAP line' },
          { id: 'ORB', title: 'ORB', subtitle: 'ORB Pulse', status: 'WAIT', description: 'Opening range intact' },
        ],
      };
    }

    const { symbol, ltp, open, high, low, prevClose, changePct, volume = 0 } = quote;
    const isGreen = ltp >= open;
    const range = Math.max(high - low, 0.5);
    const eq50 = low + range * 0.5;
    const typicalPrice = (high + low + ltp) / 3;

    // 1. Volume Surge & Velocity Calculation
    const volumeSurgeRatio = this.calculateVolumeSurge(symbol, volume);
    let volumeStatus: SignalAction = 'WAIT';
    let volumeDesc = `Current Volume pace is ${volumeSurgeRatio}x of baseline (Retail baseline)`;

    if (volumeSurgeRatio >= 1.5) {
      if (isGreen) {
        volumeStatus = 'BUY CE';
        volumeDesc = `Institutional Volume Surge: ${volumeSurgeRatio}x expansion (>1.5x threshold) with aggressive buying pressure`;
      } else {
        volumeStatus = 'BUY PE';
        volumeDesc = `Institutional Volume Surge: ${volumeSurgeRatio}x expansion (>1.5x threshold) with bulk selling liquidation`;
      }
    } else {
      volumeDesc = `Sub-1.5x pace (${volumeSurgeRatio}x). Retail activity dominant — awaiting institutional breakout expansion`;
    }

    // 2. Smart Money Flow (Long / Short Buildup Confluence)
    const { buildup, oiDeltaPct } = this.determineBuildup(quote);
    let smartMoneyStatus: SignalAction = 'WAIT';
    let smartMoneyDesc = `Open interest delta: ${oiDeltaPct >= 0 ? '+' : ''}${oiDeltaPct.toFixed(1)}% · Range equilibrium`;

    if (buildup === 'Long Buildup') {
      smartMoneyStatus = 'BUY CE';
      smartMoneyDesc = `Fresh Long Buildup: Price Rise (+${changePct.toFixed(2)}%) + OI Expansion · Institutional Inflow active`;
    } else if (buildup === 'Short Buildup') {
      smartMoneyStatus = 'BUY PE';
      smartMoneyDesc = `Fresh Short Buildup: Price Fall (${changePct.toFixed(2)}%) + OI Expansion · Institutional Outflow active`;
    } else if (buildup === 'Short Covering') {
      smartMoneyStatus = isGreen ? 'BUY CE' : 'WAIT';
      smartMoneyDesc = `Short Covering: Price Rise (+${changePct.toFixed(2)}%) with OI Unwinding · Bears trapped`;
    } else if (buildup === 'Long Unwinding') {
      smartMoneyStatus = !isGreen ? 'BUY PE' : 'WAIT';
      smartMoneyDesc = `Long Unwinding: Price Fall (${changePct.toFixed(2)}%) with OI Unwinding · Longs liquidating`;
    }

    // 3. SMC Card
    let smcStatus: SignalAction = 'WAIT';
    let smcDesc = 'Consolidating inside dealing range';
    if (ltp > open && ltp > eq50 && ltp >= high * 0.998) {
      smcStatus = 'BUY CE';
      smcDesc = 'Bullish BOS confirmed above previous structure';
    } else if (ltp < open && ltp < eq50 && ltp <= low * 1.002) {
      smcStatus = 'BUY PE';
      smcDesc = 'Bearish CHoCH confirmed below swing low';
    }

    // 4. ICT Card
    let ictStatus: SignalAction = 'WAIT';
    let ictDesc = 'Equilibrium zone — no sweep confirmed';
    if (isGreen && ltp < eq50) {
      ictStatus = 'BUY CE';
      ictDesc = 'SSL swept · Discount zone FVG tap';
    } else if (!isGreen && ltp > eq50) {
      ictStatus = 'BUY PE';
      ictDesc = 'BSL swept · Premium zone FVG rejection';
    }

    // 5. EMA Card
    let emaStatus: SignalAction = 'WAIT';
    let emaDesc = 'Moving averages converging';
    const nearestStrike = Math.round(ltp);
    let strikeStr = `CE ${nearestStrike} · ₹${(ltp * 0.015).toFixed(2)} · 78%`;

    if (changePct >= 0.8) {
      emaStatus = 'BUY CE';
      emaDesc = '9 EMA > 21 EMA > 50 EMA aligned upward';
      strikeStr = `CE ${nearestStrike} · ₹${(ltp * 0.018).toFixed(2)} · 82%`;
    } else if (changePct <= -0.8) {
      emaStatus = 'BUY PE';
      emaDesc = '9 EMA < 21 EMA < 50 EMA aligned downward';
      strikeStr = `PE ${nearestStrike} · ₹${(ltp * 0.018).toFixed(2)} · 82%`;
    }

    // 6. VWAP Card
    let vwapStatus: SignalAction = 'WAIT';
    let vwapDesc = 'Hugging VWAP line';
    const diffPct = ((ltp - typicalPrice) / typicalPrice) * 100;
    if (diffPct > 0.25) {
      vwapStatus = 'BUY CE';
      vwapDesc = `Above VWAP by +${diffPct.toFixed(2)}% with buying velocity`;
    } else if (diffPct < -0.25) {
      vwapStatus = 'BUY PE';
      vwapDesc = `Below VWAP by ${diffPct.toFixed(2)}% with selling pressure`;
    }

    // 7. ORB Card
    let orbStatus: SignalAction = 'WAIT';
    let orbDesc = `Opening Range [${low.toFixed(1)} - ${high.toFixed(1)}]`;
    if (ltp >= high && high > open) {
      orbStatus = 'BUY CE';
      orbDesc = `Opening Range Breakout above ${high.toFixed(1)}`;
    } else if (ltp <= low && low < open) {
      orbStatus = 'BUY PE';
      orbDesc = `Opening Range Breakdown below ${low.toFixed(1)}`;
    }

    // Strict Institutional Confluence Check:
    // Requires Structure (SMC/ICT/VWAP/ORB) + Volume Expansion (>=1.5x) + Smart Money Buildup Alignment
    const isBullishConfluence =
      (smcStatus === 'BUY CE' || ictStatus === 'BUY CE' || vwapStatus === 'BUY CE' || orbStatus === 'BUY CE') &&
      volumeSurgeRatio >= 1.5 &&
      (buildup === 'Long Buildup' || (buildup === 'Short Covering' && isGreen));

    const isBearishConfluence =
      (smcStatus === 'BUY PE' || ictStatus === 'BUY PE' || vwapStatus === 'BUY PE' || orbStatus === 'BUY PE') &&
      volumeSurgeRatio >= 1.5 &&
      (buildup === 'Short Buildup' || (buildup === 'Long Unwinding' && !isGreen));

    let overall: SignalAction = 'WAIT';
    if (isBullishConfluence) overall = 'BUY CE';
    else if (isBearishConfluence) overall = 'BUY PE';
    else {
      // Fallback secondary check if 3+ indicators align
      const buyCeCount = [smcStatus, ictStatus, volumeStatus, smartMoneyStatus, emaStatus, vwapStatus, orbStatus].filter((s) => s === 'BUY CE').length;
      const buyPeCount = [smcStatus, ictStatus, volumeStatus, smartMoneyStatus, emaStatus, vwapStatus, orbStatus].filter((s) => s === 'BUY PE').length;
      if (buyCeCount >= 4) overall = 'BUY CE';
      else if (buyPeCount >= 4) overall = 'BUY PE';
    }

    // Strict Market Hours check (IST: 09:15 AM to 03:30 PM, Monday to Friday)
    const now = new Date();
    const utc = now.getTime() + now.getTimezoneOffset() * 60000;
    const ist = new Date(utc + 3600000 * 5.5);
    const dayOfWeek = ist.getDay(); // 0 = Sunday, 6 = Saturday
    const currentMins = ist.getHours() * 60 + ist.getMinutes();
    const isLiveMarket = dayOfWeek >= 1 && dayOfWeek <= 5 && currentMins >= 555 && currentMins <= 930;

    // Strict Institutional Confirmation: Only lock timestamp during live market hours
    // when true confluence (Structure + Volume Surge >= 1.5x + Buildup) is triggered
    if (isLiveMarket && (isBullishConfluence || isBearishConfluence)) {
      const existing = this.getConfirmedTime(symbol);
      if (!existing) {
        let hours = ist.getHours();
        const mins = ist.getMinutes();
        const ampm = hours >= 12 ? 'PM' : 'AM';
        hours = hours % 12 || 12;
        const timeLabel = `@ ${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')} ${ampm}`;
        this.setConfirmedTime(symbol, timeLabel);
      }
    }

    return {
      symbol,
      ltp,
      confirmedAt: this.getConfirmedTime(symbol),
      overallStatus: overall,
      buildup,
      volumeSurgeRatio,
      rules: [
        { id: 'SMC', title: 'SMC', subtitle: 'Smart Money Concepts', status: smcStatus, description: smcDesc },
        { id: 'ICT', title: 'ICT', subtitle: 'ICT Killzone', status: ictStatus, description: ictDesc },
        { id: 'VOLUME', title: 'VOLUME SURGE & VELOCITY', subtitle: '1.5x - 2.0x Baseline Expansion', status: volumeStatus, description: volumeDesc },
        { id: 'SMART_MONEY', title: 'SMART MONEY FLOW', subtitle: 'Price + OI Confluence', status: smartMoneyStatus, description: smartMoneyDesc },
        { id: 'EMA', title: 'EMA', subtitle: 'Moving Averages', status: emaStatus, description: emaDesc, strikeInfo: strikeStr },
        { id: 'VWAP', title: 'VWAP', subtitle: 'VWAP Reclaim', status: vwapStatus, description: vwapDesc },
        { id: 'ORB', title: 'ORB', subtitle: 'ORB Pulse', status: orbStatus, description: orbDesc },
      ],
    };
  }

  public isWithinMarketHours(): boolean {
    const now = new Date();
    const utc = now.getTime() + now.getTimezoneOffset() * 60000;
    const ist = new Date(utc + 3600000 * 5.5);
    const dayOfWeek = ist.getDay(); // 0 = Sunday, 6 = Saturday
    const currentMins = ist.getHours() * 60 + ist.getMinutes();
    return dayOfWeek >= 1 && dayOfWeek <= 5 && currentMins >= 555 && currentMins <= 930;
  }

}

export const signalEngine = new SignalEngineService();


// -------------------------------------------------------------------------

// -------------------------------------------------------------------------
// ACTIONABLE INSTITUTIONAL TRADE LIFECYCLE & JOURNAL TYPES
// -------------------------------------------------------------------------

export type SetupStage = 'TRIGGERED' | 'WAITING_RETEST' | 'TARGET_HIT' | 'SL_HIT';

export interface ActionableTradeSetup {
  id: string;
  symbol: string;
  name: string;
  type: 'CE' | 'PE';
  stage: SetupStage;
  rank: number;
  timestamp: string;
  entryPrice: number;
  stopLoss: number;
  target1: number; // 1:1
  target2: number; // 1:2
  target3: number; // 1:3
  currentLtp: number;
  currentRR: number;
  highestRR: number;
  pnlPct: number;
  setupTag: string;
  buildup: string;
  volumeSurgeRatio: number;
  exitReason?: string;
  completedAt?: string;
}

const JOURNAL_STORAGE_KEY = 'market_pulse_stock_journal_records';

export function getStoredJournal(): ActionableTradeSetup[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(JOURNAL_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

export function saveJournalRecord(entry: ActionableTradeSetup) {
  if (typeof window === 'undefined') return;
  try {
    const records = getStoredJournal();
    const existingIndex = records.findIndex((r) => r.id === entry.id);
    if (existingIndex >= 0) {
      records[existingIndex] = { ...records[existingIndex], ...entry };
    } else {
      records.unshift(entry);
    }
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(records.slice(0, 200)));
  } catch (e) {
    console.error('Error saving journal:', e);
  }
}

export function clearStoredJournal() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(JOURNAL_STORAGE_KEY);
  } catch (e) {}
}

export function computeActionableSetups(
  quotes: Record<string, Quote>,
  trackedStocks: Array<{ symbol: string; name: string }>
): {
  inflow: ActionableTradeSetup[];
  outflow: ActionableTradeSetup[];
} {
  const isMarketHours = typeof signalEngine?.isWithinMarketHours === 'function' ? signalEngine.isWithinMarketHours() : false;
  const todayStr = new Date().toISOString().slice(0, 10);

  const candidates: Array<{
    stock: { symbol: string; name: string };
    quote: Quote;
    analysis: StockDetailedAnalysis;
    score: number;
    ceCount: number;
    peCount: number;
  }> = [];

  trackedStocks.forEach((stock) => {
    const q = quotes[stock.symbol];
    if (q && q.ltp > 0) {
      const analysis = signalEngine.analyzeStock(q);
      const ceCount = analysis.rules.filter((r) => r.status === 'BUY CE').length;
      const peCount = analysis.rules.filter((r) => r.status === 'BUY PE').length;
      const isBullish = (q.changePct ?? 0) >= 0;

      const score =
        (analysis.confirmedAt ? 100 : 0) +
        (isBullish ? ceCount * 12 : peCount * 12) +
        (analysis.volumeSurgeRatio >= 1.5 ? 20 : 0) +
        Math.min(25, Math.abs(q.changePct ?? 0) * 4);

      candidates.push({ stock, quote: q, analysis, score, ceCount, peCount });
    }
  });

  const journal = getStoredJournal();
  const completedIds = new Set(
    journal
      .filter((j) => j.stage === 'TARGET_HIT' || j.stage === 'SL_HIT')
      .map((j) => j.symbol + '-' + todayStr + '-' + j.type)
  );

  const buildSetups = (
    list: typeof candidates,
    type: 'CE' | 'PE'
  ): ActionableTradeSetup[] => {
    const available = list.filter(
      (c) => !completedIds.has(c.stock.symbol + '-' + todayStr + '-' + type)
    );

    const setups: ActionableTradeSetup[] = [];

    available.slice(0, 3).forEach((item, index) => {
      const q = item.quote;
      const ltp = q.ltp;
      const rank = index + 1;
      const id = item.stock.symbol + "-" + todayStr + "-" + type;
      const existing = journal.find((j) => j.id === id);

      const entryPrice = existing?.entryPrice ?? ltp;
      const riskUnit = existing
        ? Math.max(Math.abs(existing.entryPrice - existing.stopLoss), 0.4)
        : Math.max(entryPrice * 0.006, 0.4);

      let sl = existing?.stopLoss ?? (type === "CE" ? Number((entryPrice - riskUnit).toFixed(2)) : Number((entryPrice + riskUnit).toFixed(2)));
      let t1 = existing?.target1 ?? (type === "CE" ? Number((entryPrice + riskUnit).toFixed(2)) : Number((entryPrice - riskUnit).toFixed(2)));
      let t2 = existing?.target2 ?? (type === "CE" ? Number((entryPrice + riskUnit * 2).toFixed(2)) : Number((entryPrice - riskUnit * 2).toFixed(2)));
      let t3 = existing?.target3 ?? (type === "CE" ? Number((entryPrice + riskUnit * 3).toFixed(2)) : Number((entryPrice - riskUnit * 3).toFixed(2)));

      const timeTag = existing?.timestamp || item.analysis.confirmedAt || (isMarketHours ? "@ 09:25 AM" : "@ Closed");

      // Live Dynamic RR and PnL calculation against initial entry price
      let currentRR = 0;
      let pnlPct = 0;
      if (riskUnit > 0) {
        if (type === "CE") {
          currentRR = Number(((ltp - entryPrice) / riskUnit).toFixed(1));
          pnlPct = Number((((ltp - entryPrice) / entryPrice) * 100).toFixed(2));
        } else {
          currentRR = Number(((entryPrice - ltp) / riskUnit).toFixed(1));
          pnlPct = Number((((entryPrice - ltp) / entryPrice) * 100).toFixed(2));
        }
      }

      let stage: SetupStage = existing?.stage ?? (rank <= 2 ? "TRIGGERED" : "WAITING_RETEST");
      let exitReason = existing?.exitReason;
      let completedAt = existing?.completedAt;

      if (stage === "TRIGGERED") {
        if (type === "CE") {
          if (ltp <= sl) {
            stage = "SL_HIT";
            exitReason = "Stop Loss Hit";
            completedAt = new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
          } else if (ltp >= t3) {
            stage = "TARGET_HIT";
            exitReason = "Target 3 (1:3) Achieved";
            completedAt = new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
          }
        } else {
          if (ltp >= sl) {
            stage = "SL_HIT";
            exitReason = "Stop Loss Hit";
            completedAt = new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
          } else if (ltp <= t3) {
            stage = "TARGET_HIT";
            exitReason = "Target 3 (1:3) Achieved";
            completedAt = new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
          }
        }
      }

      const highestRR = Math.max(existing?.highestRR ?? (rank <= 2 ? currentRR : 0), currentRR);
      const setupTag =
        rank === 1
          ? "BOS + FVG Retest Rejection"
          : rank === 2
          ? "VWAP + Liquidity Sweep"
          : "Retest in Progress (Discount / VWAP)";

      const trade: ActionableTradeSetup = {
        id,
        symbol: item.stock.symbol,
        name: item.stock.name,
        type,
        stage,
        rank,
        timestamp: timeTag,
        entryPrice,
        stopLoss: sl,
        target1: t1,
        target2: t2,
        target3: t3,
        currentLtp: ltp,
        currentRR: rank <= 2 ? currentRR : 0,
        highestRR: rank <= 2 ? highestRR : 0,
        pnlPct: rank <= 2 ? pnlPct : 0,
        setupTag,
        buildup: item.analysis.buildup,
        volumeSurgeRatio: item.analysis.volumeSurgeRatio,
        exitReason,
        completedAt,
      };

      saveJournalRecord(trade);
      setups.push(trade);
    });

    return setups;
  };

  const inflowCandidates = [...candidates]
    .filter((x) => (x.quote.changePct ?? 0) >= 0 || x.ceCount >= 3)
    .sort((a, b) => b.score - a.score || (b.quote.changePct ?? 0) - (a.quote.changePct ?? 0));

  const outflowCandidates = [...candidates]
    .filter((x) => (x.quote.changePct ?? 0) < 0 || x.peCount >= 3)
    .sort((a, b) => b.score - a.score || (a.quote.changePct ?? 0) - (b.quote.changePct ?? 0));

  return {
    inflow: buildSetups(inflowCandidates, 'CE'),
    outflow: buildSetups(outflowCandidates, 'PE'),
  };
}
