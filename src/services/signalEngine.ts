/**
 * Intraday Signal Engine (SMC / ICT / VOLUME SURGE / SMART MONEY FLOW / EMA / VWAP / ORB)
 * Real math where data allows. Strict policy: missing candles / OI / volume → WAIT (never fake).
 * Institutional cards use ATM option PREMIUM for entry/SL/targets when available.
 */

import { Quote, BuildupType } from '../store/useMarketStore';
import { upstoxFeed } from './upstoxFeed';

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

export interface Candle {
  time: number; // Unix timestamp in seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const STORAGE_KEY_PREFIX = 'intraday_signal_time_';
const ORB_STORAGE_KEY_PREFIX = 'intraday_orb_range_';

const getTodayKey = () => {
  const d = new Date();
  return `${STORAGE_KEY_PREFIX}${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const getTodayOrbKey = () => {
  const d = new Date();
  return `${ORB_STORAGE_KEY_PREFIX}${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Fallback baseline volumes (used only if avgVolume missing from feed)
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
  private prevQuotes: Map<string, { ltp: number; volume: number; oi: number; ts: number }> =
    new Map();

  // Rolling 5-min candle buffers (tick-aggregated until historical API is wired)
  private candleBuffers: Map<string, Candle[]> = new Map();

  // Locked 09:15–09:30 ORB ranges
  private orbRanges: Map<string, { high: number; low: number; locked: boolean }> = new Map();

  constructor() {
    this.loadPersistedData();
  }

  private loadPersistedData() {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(getTodayKey());
      if (raw) {
        const parsed = JSON.parse(raw);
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
            if (mins >= 555 && mins <= 930) {
              this.confirmedTimestamps.set(k, timeStr);
            }
          }
        });
      }

      const rawOrb = localStorage.getItem(getTodayOrbKey());
      if (rawOrb) {
        const parsedOrb = JSON.parse(rawOrb);
        Object.entries(parsedOrb).forEach(([sym, r]: [string, any]) => {
          if (r && typeof r.high === 'number' && typeof r.low === 'number' && r.locked) {
            this.orbRanges.set(sym, { high: r.high, low: r.low, locked: true });
          }
        });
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

  public isWithinMarketHours(): boolean {
    const now = new Date();
    const utc = now.getTime() + now.getTimezoneOffset() * 60000;
    const ist = new Date(utc + 3600000 * 5.5);
    const dayOfWeek = ist.getDay();
    const currentMins = ist.getHours() * 60 + ist.getMinutes();
    return dayOfWeek >= 1 && dayOfWeek <= 5 && currentMins >= 555 && currentMins <= 930;
  }

  private getIstMinutes(): number {
    const now = new Date();
    const utc = now.getTime() + now.getTimezoneOffset() * 60000;
    const ist = new Date(utc + 3600000 * 5.5);
    return ist.getHours() * 60 + ist.getMinutes();
  }

  /**
   * Update rolling candle buffer from live quote ticks (5-min buckets).
   * Prefer feeding real historical 5-min candles via updateCandleBuffer(symbol, quote, externalCandles)
   * when Upstox candle API is available — until then SMC/ICT/EMA stay conservative (WAIT if < needed bars).
   */
  public updateCandleBuffer(symbol: string, quote: Quote, externalCandles?: Candle[]) {
    if (externalCandles && externalCandles.length > 0) {
      this.candleBuffers.set(symbol, [...externalCandles]);
      return;
    }

    if (!quote || quote.ltp <= 0) return;

    let buffer = this.candleBuffers.get(symbol) || [];
    const nowSec = Math.floor(Date.now() / 1000);
    const intervalSec = 300; // 5-minute
    const candleTime = Math.floor(nowSec / intervalSec) * intervalSec;

    const lastCandle = buffer[buffer.length - 1];
    if (lastCandle && lastCandle.time === candleTime) {
      lastCandle.high = Math.max(lastCandle.high, quote.ltp, quote.high || 0);
      lastCandle.low = Math.min(lastCandle.low, quote.ltp, quote.low || quote.ltp);
      lastCandle.close = quote.ltp;
      if (quote.volume > 0) lastCandle.volume = quote.volume;
    } else {
      buffer.push({
        time: candleTime,
        open: quote.ltp,
        high: Math.max(quote.ltp, quote.high || quote.ltp),
        low: Math.min(quote.ltp, quote.low || quote.ltp),
        close: quote.ltp,
        volume: quote.volume || 0,
      });
      if (buffer.length > 100) buffer.shift();
    }
    this.candleBuffers.set(symbol, buffer);
  }

  public getCandles(symbol: string): Candle[] {
    return this.candleBuffers.get(symbol) || [];
  }

  // ------------------------------------------------------------------
  // 1. SMC — Swing High/Low + BOS / CHoCH (needs candle history)
  // ------------------------------------------------------------------
  private evaluateSMC(
    symbol: string,
    quote: Quote,
    candles: Candle[]
  ): { status: SignalAction; description: string } {
    if (candles.length < 8) {
      return {
        status: 'WAIT',
        description: `Awaiting candle history (${candles.length}/8) · No fake SMC`,
      };
    }

    const swingHighs: number[] = [];
    const swingLows: number[] = [];

    for (let i = 2; i < candles.length - 2; i++) {
      const c = candles[i];
      const p2 = candles[i - 2];
      const p1 = candles[i - 1];
      const n1 = candles[i + 1];
      const n2 = candles[i + 2];

      if (c.high > p2.high && c.high > p1.high && c.high >= n1.high && c.high >= n2.high) {
        swingHighs.push(c.high);
      }
      if (c.low < p2.low && c.low < p1.low && c.low <= n1.low && c.low <= n2.low) {
        swingLows.push(c.low);
      }
    }

    const lastSwingHigh = swingHighs[swingHighs.length - 1];
    const lastSwingLow = swingLows[swingLows.length - 1];
    const ltp = quote.ltp;

    if (lastSwingHigh && ltp > lastSwingHigh) {
      return {
        status: 'BUY CE',
        description: `Bullish BOS: LTP ${ltp.toFixed(1)} broke Swing High ${lastSwingHigh.toFixed(1)}`,
      };
    }
    if (lastSwingLow && ltp < lastSwingLow) {
      return {
        status: 'BUY PE',
        description: `Bearish BOS/CHoCH: LTP ${ltp.toFixed(1)} broke Swing Low ${lastSwingLow.toFixed(1)}`,
      };
    }

    return {
      status: 'WAIT',
      description: `Between Swing Low ${lastSwingLow?.toFixed(1) ?? '--'} and Swing High ${lastSwingHigh?.toFixed(1) ?? '--'}`,
    };
  }

  // ------------------------------------------------------------------
  // 2. ICT — FVG + liquidity sweep style (no killzone)
  // ------------------------------------------------------------------
  private evaluateICT(
    symbol: string,
    quote: Quote,
    candles: Candle[]
  ): { status: SignalAction; description: string } {
    if (candles.length < 3) {
      return {
        status: 'WAIT',
        description: 'Awaiting 3-candle buffer for FVG / sweep analysis',
      };
    }

    const ltp = quote.ltp;
    const { high, low, open } = quote;

    let bullishFVG = false;
    let bearishFVG = false;
    let fvgLevel = 0;

    for (let i = candles.length - 1; i >= 2; i--) {
      const c1 = candles[i - 2];
      const c3 = candles[i];
      if (c3.low > c1.high) {
        bullishFVG = true;
        fvgLevel = (c3.low + c1.high) / 2;
        break;
      }
      if (c3.high < c1.low) {
        bearishFVG = true;
        fvgLevel = (c3.high + c1.low) / 2;
        break;
      }
    }

    const range = Math.max(high - low, 0.01);
    const isBullishSweep = ltp > low && ltp >= open && (ltp - low) / range > 0.25;
    const isBearishSweep = ltp < high && ltp <= open && (high - ltp) / range > 0.25;

    if (bullishFVG && isBullishSweep) {
      return {
        status: 'BUY CE',
        description: `SSL-style reclaim + Bullish FVG ~${fvgLevel.toFixed(1)}`,
      };
    }
    if (bearishFVG && isBearishSweep) {
      return {
        status: 'BUY PE',
        description: `BSL-style reject + Bearish FVG ~${fvgLevel.toFixed(1)}`,
      };
    }
    if (bullishFVG) {
      return {
        status: 'BUY CE',
        description: `Bullish FVG imbalance ~${fvgLevel.toFixed(1)} · Awaiting retest`,
      };
    }
    if (bearishFVG) {
      return {
        status: 'BUY PE',
        description: `Bearish FVG imbalance ~${fvgLevel.toFixed(1)} · Awaiting retest`,
      };
    }

    return {
      status: 'WAIT',
      description: 'No FVG imbalance or liquidity sweep confirmed',
    };
  }

  // ------------------------------------------------------------------
  // 3. VOLUME SURGE
  // ------------------------------------------------------------------
  private evaluateVolume(
    symbol: string,
    quote: Quote
  ): { status: SignalAction; ratio: number; description: string } {
    const volume = quote.volume || 0;
    if (volume <= 0) {
      return {
        status: 'WAIT',
        ratio: 1.0,
        description: 'Volume data missing · Awaiting ticks',
      };
    }

    const benchmark =
      quote.avgVolume && quote.avgVolume > 0
        ? quote.avgVolume
        : BASELINE_VOLUME_ESTIMATES[symbol] || 3500000;

    const totalMinutes = this.getIstMinutes();
    const marketStart = 9 * 60 + 15;
    const marketEnd = 15 * 60 + 30;
    const elapsed = Math.max(15, Math.min(marketEnd - marketStart, totalMinutes - marketStart));
    const expectedProgress = Math.max(0.05, Math.min(1.0, elapsed / 375));
    const expectedVolume = benchmark * expectedProgress;
    const ratio = expectedVolume > 0 ? Number((volume / expectedVolume).toFixed(2)) : 1.0;
    const isGreen = quote.ltp >= quote.open;

    if (ratio >= 2.0) {
      return {
        status: isGreen ? 'BUY CE' : 'BUY PE',
        ratio,
        description: `Extreme surge ${ratio}x (≥2.0x) · ${isGreen ? 'Buying' : 'Selling'} pressure`,
      };
    }
    if (ratio >= 1.5) {
      return {
        status: isGreen ? 'BUY CE' : 'BUY PE',
        ratio,
        description: `Institutional surge ${ratio}x (≥1.5x baseline)`,
      };
    }
    return {
      status: 'WAIT',
      ratio,
      description: `Retail pace ${ratio}x · Below 1.5x threshold`,
    };
  }

  // ------------------------------------------------------------------
  // 4. SMART MONEY
  // Prefer real OI (futures / FO-linked). Cash equity OI is often 0/useless.
  // Fallback for stocks: Price + Volume institutional proxy (honest labels).
  // ------------------------------------------------------------------
  private getVolumeRatio(symbol: string, quote: Quote): number {
    const volume = quote.volume || 0;
    if (volume <= 0) return 0;
    const benchmark =
      quote.avgVolume && quote.avgVolume > 0
        ? quote.avgVolume
        : BASELINE_VOLUME_ESTIMATES[symbol] || 3500000;
    const totalMinutes = this.getIstMinutes();
    const marketStart = 9 * 60 + 15;
    const marketEnd = 15 * 60 + 30;
    const elapsed = Math.max(15, Math.min(marketEnd - marketStart, totalMinutes - marketStart));
    const expectedProgress = Math.max(0.05, Math.min(1.0, elapsed / 375));
    const expectedVolume = benchmark * expectedProgress;
    return expectedVolume > 0 ? Number((volume / expectedVolume).toFixed(2)) : 1.0;
  }

  private evaluateSmartMoney(quote: Quote): {
    status: SignalAction;
    buildup: BuildupType;
    description: string;
  } {
    const { symbol, ltp, prevClose, oi = 0, prevOi = 0, changePct } = quote;
    const priceDelta = prevClose > 0 ? ltp - prevClose : changePct;
    const isGreen = ltp >= quote.open;
    const volRatio = this.getVolumeRatio(symbol, quote);
    const prev = this.prevQuotes.get(symbol);

    // ----- Path A: Real OI available (FUT / FO-linked quote) -----
    if (oi > 0) {
      const baselineOi = prevOi > 0 ? prevOi : prev?.oi && prev.oi > 0 ? prev.oi : oi;
      const oiDelta = baselineOi > 0 ? oi - baselineOi : 0;
      const oiDeltaPct =
        baselineOi > 0
          ? Number(((oiDelta / baselineOi) * 100).toFixed(2))
          : quote.oiChangePct || 0;

      let buildup: BuildupType = 'Neutral';
      let status: SignalAction = 'WAIT';
      let desc = `OI ${(oi / 1000).toFixed(1)}k (${oiDeltaPct >= 0 ? '+' : ''}${oiDeltaPct.toFixed(1)}%)`;

      if (priceDelta > 0 && oiDeltaPct >= 1.0) {
        buildup = 'Long Buildup';
        status = 'BUY CE';
        desc = `Long Buildup (OI): Price +${changePct.toFixed(2)}% · OI +${oiDeltaPct.toFixed(1)}%`;
      } else if (priceDelta < 0 && oiDeltaPct >= 1.0) {
        buildup = 'Short Buildup';
        status = 'BUY PE';
        desc = `Short Buildup (OI): Price ${changePct.toFixed(2)}% · OI +${oiDeltaPct.toFixed(1)}%`;
      } else if (priceDelta > 0 && oiDeltaPct <= -1.0) {
        buildup = 'Short Covering';
        status = isGreen ? 'BUY CE' : 'WAIT';
        desc = `Short Covering (OI): Price +${changePct.toFixed(2)}% · OI ${oiDeltaPct.toFixed(1)}%`;
      } else if (priceDelta < 0 && oiDeltaPct <= -1.0) {
        buildup = 'Long Unwinding';
        status = !isGreen ? 'BUY PE' : 'WAIT';
        desc = `Long Unwinding (OI): Price ${changePct.toFixed(2)}% · OI ${oiDeltaPct.toFixed(1)}%`;
      } else {
        desc = `OI present but neutral (${oiDeltaPct >= 0 ? '+' : ''}${oiDeltaPct.toFixed(1)}%)`;
      }

      this.prevQuotes.set(symbol, {
        ltp,
        volume: quote.volume || 0,
        oi,
        ts: Date.now(),
      });
      return { status, buildup, description: desc };
    }

    // ----- Path B: Cash stocks — OI missing → Price + Volume proxy -----
    // Equity cash OI is not meaningful; use volume expansion + price as institutional flow proxy.
    this.prevQuotes.set(symbol, {
      ltp,
      volume: quote.volume || 0,
      oi: 0,
      ts: Date.now(),
    });

    if (volRatio >= 1.5 && priceDelta > 0 && isGreen) {
      return {
        status: 'BUY CE',
        buildup: 'Long Buildup',
        description: `Inflow proxy (no FUT OI): Price +${changePct.toFixed(2)}% · Vol ${volRatio}x · Not true OI buildup`,
      };
    }
    if (volRatio >= 1.5 && priceDelta < 0 && !isGreen) {
      return {
        status: 'BUY PE',
        buildup: 'Short Buildup',
        description: `Outflow proxy (no FUT OI): Price ${changePct.toFixed(2)}% · Vol ${volRatio}x · Not true OI buildup`,
      };
    }

    return {
      status: 'WAIT',
      buildup: 'Neutral',
      description:
        volRatio > 0
          ? `No FUT OI · Vol ${volRatio}x · Need ≥1.5x vol + clear price direction`
          : 'No FUT OI & no volume · Smart Money WAIT',
    };
  }

  // ------------------------------------------------------------------
  // 5. REAL EMA 9 / 21 / 50
  // ------------------------------------------------------------------
  private evaluateEMA(
    quote: Quote,
    candles: Candle[]
  ): { status: SignalAction; description: string } {
    if (candles.length < 15) {
      return {
        status: 'WAIT',
        description: `Need ${15 - candles.length} more candles for EMA · No fake signals`,
      };
    }

    const calcEMA = (period: number, prices: number[]): number[] => {
      const k = 2 / (period + 1);
      const ema: number[] = [prices[0]];
      for (let i = 1; i < prices.length; i++) {
        ema.push(prices[i] * k + ema[i - 1] * (1 - k));
      }
      return ema;
    };

    const closes = candles.map((c) => c.close);
    const ema9 = calcEMA(9, closes);
    const ema21 = calcEMA(21, closes);
    const latest9 = ema9[ema9.length - 1];
    const prev9 = ema9[ema9.length - 2] || latest9;
    const latest21 = ema21[ema21.length - 1];

    let latest50 = 0;
    if (closes.length >= 50) {
      const ema50 = calcEMA(50, closes);
      latest50 = ema50[ema50.length - 1];
    }

    const ltp = quote.ltp;
    const bullish =
      ltp > latest9 &&
      latest9 > latest21 &&
      (latest50 === 0 || latest21 > latest50) &&
      latest9 >= prev9;
    const bearish =
      ltp < latest9 &&
      latest9 < latest21 &&
      (latest50 === 0 || latest21 < latest50) &&
      latest9 <= prev9;

    if (bullish) {
      return {
        status: 'BUY CE',
        description: `Bullish EMA: Price > 9EMA ${latest9.toFixed(1)} > 21EMA ${latest21.toFixed(1)}`,
      };
    }
    if (bearish) {
      return {
        status: 'BUY PE',
        description: `Bearish EMA: Price < 9EMA ${latest9.toFixed(1)} < 21EMA ${latest21.toFixed(1)}`,
      };
    }
    return {
      status: 'WAIT',
      description: `EMA flat: 9EMA ${latest9.toFixed(1)} · 21EMA ${latest21.toFixed(1)}`,
    };
  }

  // ------------------------------------------------------------------
  // 6. VWAP (feed average_price or candle cumulative)
  // ------------------------------------------------------------------
  private evaluateVWAP(
    quote: Quote,
    candles: Candle[]
  ): { status: SignalAction; description: string } {
    let sessionVwap = quote.vwap || 0;

    if (sessionVwap <= 0 && candles.length > 0) {
      let sumPv = 0;
      let sumV = 0;
      for (const c of candles) {
        const typical = (c.high + c.low + c.close) / 3;
        const vol = c.volume > 0 ? c.volume : 1;
        sumPv += typical * vol;
        sumV += vol;
      }
      if (sumV > 0) sessionVwap = sumPv / sumV;
    }

    if (sessionVwap <= 0) {
      return {
        status: 'WAIT',
        description: 'VWAP unavailable · Awaiting session data',
      };
    }

    const ltp = quote.ltp;
    const diffPct = Number((((ltp - sessionVwap) / sessionVwap) * 100).toFixed(2));

    if (diffPct >= 0.15) {
      return {
        status: 'BUY CE',
        description: `Above VWAP +${diffPct}% (VWAP ${sessionVwap.toFixed(1)})`,
      };
    }
    if (diffPct <= -0.15) {
      return {
        status: 'BUY PE',
        description: `Below VWAP ${diffPct}% (VWAP ${sessionVwap.toFixed(1)})`,
      };
    }
    return {
      status: 'WAIT',
      description: `Near VWAP ${sessionVwap.toFixed(1)} (±0.15%)`,
    };
  }

  // ------------------------------------------------------------------
  // 7. TRUE ORB 09:15–09:30 — with after-09:30 safety
  // ------------------------------------------------------------------
  private evaluateORB(
    symbol: string,
    quote: Quote
  ): { status: SignalAction; description: string } {
    const currentMins = this.getIstMinutes();
    // 09:15 = 555, 09:30 = 570
    const existing = this.orbRanges.get(symbol);

    // Before 09:30: only form range, never signal
    if (currentMins < 570) {
      if (!existing || !existing.locked) {
        const curHigh = existing
          ? Math.max(existing.high, quote.high || quote.ltp)
          : quote.high || quote.ltp;
        const curLow = existing
          ? Math.min(existing.low, quote.low || quote.ltp)
          : quote.low || quote.ltp;
        this.orbRanges.set(symbol, { high: curHigh, low: curLow, locked: false });
      }
      return {
        status: 'WAIT',
        description: 'Opening Range forming (09:15–09:30 IST) · Lock after 09:30',
      };
    }

    // After 09:30
    if (existing?.locked) {
      const { high, low } = existing;
      const ltp = quote.ltp;
      if (ltp > high) {
        return {
          status: 'BUY CE',
          description: `ORB breakout above ${high.toFixed(1)} · LTP ${ltp.toFixed(1)}`,
        };
      }
      if (ltp < low) {
        return {
          status: 'BUY PE',
          description: `ORB breakdown below ${low.toFixed(1)} · LTP ${ltp.toFixed(1)}`,
        };
      }
      return {
        status: 'WAIT',
        description: `Inside ORB [${low.toFixed(1)} – ${high.toFixed(1)}]`,
      };
    }

    // Started after 09:30 with NO locked range for today → do NOT use full-day high/low
    if (!existing || !existing.locked) {
      return {
        status: 'WAIT',
        description:
          'ORB range unavailable (app started after 09:30 without locked 15-min range)',
      };
    }

    return { status: 'WAIT', description: 'ORB pending' };
  }

  private persistOrbRanges() {
    if (typeof window === 'undefined') return;
    try {
      const obj: Record<string, any> = {};
      this.orbRanges.forEach((v, k) => {
        if (v.locked) obj[k] = v;
      });
      localStorage.setItem(getTodayOrbKey(), JSON.stringify(obj));
    } catch {
      // ignore
    }
  }

  /** Call near 09:30 to lock any forming ranges */
  public lockOpenOrbsIfNeeded() {
    const mins = this.getIstMinutes();
    if (mins < 570) return;
    let changed = false;
    this.orbRanges.forEach((r, sym) => {
      if (!r.locked) {
        this.orbRanges.set(sym, { ...r, locked: true });
        changed = true;
      }
    });
    if (changed) this.persistOrbRanges();
  }

  public processQuote(quote: Quote) {
    if (!quote || quote.ltp <= 0) return;
    this.updateCandleBuffer(quote.symbol, quote);
    // Auto-lock ORB shortly after 09:30 if range was forming
    const mins = this.getIstMinutes();
    if (mins >= 570 && mins <= 575) {
      this.lockOpenOrbsIfNeeded();
    }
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
          { id: 'SMC', title: 'SMC', subtitle: 'Smart Money Concepts', status: 'WAIT', description: 'Awaiting quote feed' },
          { id: 'ICT', title: 'ICT', subtitle: 'Liquidity Sweep + FVG', status: 'WAIT', description: 'Awaiting quote feed' },
          { id: 'VOLUME', title: 'VOLUME SURGE & VELOCITY', subtitle: '1.5x - 2.0x Baseline Expansion', status: 'WAIT', description: 'Awaiting quote feed' },
          { id: 'SMART_MONEY', title: 'SMART MONEY FLOW', subtitle: 'Price + OI Confluence', status: 'WAIT', description: 'Awaiting quote feed' },
          { id: 'EMA', title: 'EMA', subtitle: 'Moving Averages', status: 'WAIT', description: 'Awaiting quote feed' },
          { id: 'VWAP', title: 'VWAP', subtitle: 'VWAP Reclaim', status: 'WAIT', description: 'Awaiting quote feed' },
          { id: 'ORB', title: 'ORB', subtitle: '15-min Opening Range', status: 'WAIT', description: 'Awaiting quote feed' },
        ],
      };
    }

    this.updateCandleBuffer(quote.symbol, quote);
    const candles = this.getCandles(quote.symbol);

    const smc = this.evaluateSMC(quote.symbol, quote, candles);
    const ict = this.evaluateICT(quote.symbol, quote, candles);
    const vol = this.evaluateVolume(quote.symbol, quote);
    const smartMoney = this.evaluateSmartMoney(quote);
    const ema = this.evaluateEMA(quote, candles);
    const vwap = this.evaluateVWAP(quote, candles);
    const orb = this.evaluateORB(quote.symbol, quote);

    const nearestStrike = Math.round(quote.ltp);
    const strikeStr = `Strike ~${nearestStrike} · Spot ${quote.ltp.toFixed(1)}`;

    const hasStructureCE =
      smc.status === 'BUY CE' ||
      ict.status === 'BUY CE' ||
      orb.status === 'BUY CE' ||
      vwap.status === 'BUY CE';
    const hasStructurePE =
      smc.status === 'BUY PE' ||
      ict.status === 'BUY PE' ||
      orb.status === 'BUY PE' ||
      vwap.status === 'BUY PE';

    const hasVolumeSurge = vol.ratio >= 1.5;
    const isBullishOi =
      smartMoney.buildup === 'Long Buildup' ||
      (smartMoney.buildup === 'Short Covering' && quote.ltp >= quote.open);
    const isBearishOi =
      smartMoney.buildup === 'Short Buildup' ||
      (smartMoney.buildup === 'Long Unwinding' && quote.ltp < quote.open);

    const isMarketHours = this.isWithinMarketHours();
    let overall: SignalAction = 'WAIT';

    if (isMarketHours) {
      if (hasStructureCE && hasVolumeSurge && isBullishOi) overall = 'BUY CE';
      else if (hasStructurePE && hasVolumeSurge && isBearishOi) overall = 'BUY PE';
    }

    if (overall !== 'WAIT') {
      const existing = this.getConfirmedTime(quote.symbol);
      if (!existing) {
        const now = new Date();
        const utc = now.getTime() + now.getTimezoneOffset() * 60000;
        const ist = new Date(utc + 3600000 * 5.5);
        let hours = ist.getHours();
        const mins = ist.getMinutes();
        const ampm = hours >= 12 ? 'PM' : 'AM';
        hours = hours % 12 || 12;
        const timeLabel = `@ ${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')} ${ampm}`;
        this.setConfirmedTime(quote.symbol, timeLabel);
      }
    }

    return {
      symbol: quote.symbol,
      ltp: quote.ltp,
      confirmedAt: this.getConfirmedTime(quote.symbol),
      overallStatus: overall,
      buildup: smartMoney.buildup,
      volumeSurgeRatio: vol.ratio,
      rules: [
        { id: 'SMC', title: 'SMC', subtitle: 'Smart Money Concepts', status: smc.status, description: smc.description },
        { id: 'ICT', title: 'ICT', subtitle: 'Liquidity Sweep + FVG', status: ict.status, description: ict.description },
        { id: 'VOLUME', title: 'VOLUME SURGE & VELOCITY', subtitle: '1.5x - 2.0x Baseline Expansion', status: vol.status, description: vol.description },
        { id: 'SMART_MONEY', title: 'SMART MONEY FLOW', subtitle: 'Price + OI Confluence', status: smartMoney.status, description: smartMoney.description },
        { id: 'EMA', title: 'EMA', subtitle: 'Moving Averages', status: ema.status, description: ema.description, strikeInfo: strikeStr },
        { id: 'VWAP', title: 'VWAP', subtitle: 'VWAP Reclaim', status: vwap.status, description: vwap.description },
        { id: 'ORB', title: 'ORB', subtitle: '15-min Opening Range', status: orb.status, description: orb.description },
      ],
    };
  }
}

export const signalEngine = new SignalEngineService();

// -------------------------------------------------------------------------
// JOURNAL / ACTIONABLE SETUPS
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
  target1: number;
  target2: number;
  target3: number;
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
  } catch {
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
  } catch {
    // ignore
  }
}

export function computeActionableSetups(
  quotes: Record<string, Quote>,
  trackedStocks: Array<{ symbol: string; name: string }>
): {
  inflow: ActionableTradeSetup[];
  outflow: ActionableTradeSetup[];
} {
  const isMarketHours =
    typeof signalEngine?.isWithinMarketHours === 'function'
      ? signalEngine.isWithinMarketHours()
      : false;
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

      // Full institutional confirm (confluence locked timestamp / overall BUY)
      const isFullConfirm =
        Boolean(analysis.confirmedAt) ||
        analysis.overallStatus === 'BUY CE' ||
        analysis.overallStatus === 'BUY PE';

      const score =
        (isFullConfirm ? 100 : 0) +
        (analysis.confirmedAt ? 50 : 0) +
        (isBullish ? ceCount * 15 : peCount * 15) +
        (analysis.volumeSurgeRatio >= 1.5 ? 25 : 0) +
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

  /**
   * Slot logic (Intraday Booster 2+1 cards):
   * Rank 1–2 → ONLY full-confirm institutional setups (TRIGGERED)
   * Rank 3   → best WAITING_RETEST candidate (almost there)
   * Agar retest wala baad mein full confirm ho jaye + score 1–2 se better
   * → wo confirmed pool mein enter karke rank 1–2 le sakta hai
   */
  const buildSetups = (
    list: typeof candidates,
    type: 'CE' | 'PE'
  ): ActionableTradeSetup[] => {
    const available = list.filter(
      (c) => !completedIds.has(c.stock.symbol + '-' + todayStr + '-' + type)
    );

    const matchesSide = (c: (typeof candidates)[0]) => {
      if (type === 'CE') {
        return (
          c.analysis.overallStatus === 'BUY CE' ||
          Boolean(c.analysis.confirmedAt && (c.quote.changePct ?? 0) >= 0) ||
          c.ceCount >= 3
        );
      }
      return (
        c.analysis.overallStatus === 'BUY PE' ||
        Boolean(c.analysis.confirmedAt && (c.quote.changePct ?? 0) < 0) ||
        c.peCount >= 3
      );
    };

    const isConfirmed = (c: (typeof candidates)[0]) => {
      if (type === 'CE') {
        return (
          c.analysis.overallStatus === 'BUY CE' ||
          (Boolean(c.analysis.confirmedAt) && (c.quote.changePct ?? 0) >= 0)
        );
      }
      return (
        c.analysis.overallStatus === 'BUY PE' ||
        (Boolean(c.analysis.confirmedAt) && (c.quote.changePct ?? 0) < 0)
      );
    };

    const isRetestWatch = (c: (typeof candidates)[0]) => {
      if (isConfirmed(c)) return false;
      if (type === 'CE') {
        return (
          c.ceCount >= 1 ||
          c.analysis.volumeSurgeRatio >= 1.3 ||
          (c.quote.changePct ?? 0) >= 0.25
        );
      }
      // PE: looser so outflow can fill 2–3 cards on mixed/bullish days
      return (
        c.peCount >= 1 ||
        c.analysis.volumeSurgeRatio >= 1.3 ||
        (c.quote.changePct ?? 0) <= -0.2
      );
    };

    const sortFn = (a: (typeof candidates)[0], b: (typeof candidates)[0]) =>
      b.score - a.score ||
      Math.abs(b.quote.changePct ?? 0) - Math.abs(a.quote.changePct ?? 0);

    // Rank 1–2: full confirm only
    const confirmed = available.filter((c) => isConfirmed(c) && matchesSide(c)).sort(sortFn);

    // Retest / watch pool (not already confirmed)
    const confirmedSyms = new Set(confirmed.map((c) => c.stock.symbol));
    const retestPool = available
      .filter((c) => isRetestWatch(c) && !confirmedSyms.has(c.stock.symbol))
      .sort(sortFn);

    // Fallback: best remaining on this side by score (so slots 2–3 are not empty)
    const usedSyms = new Set<string>(confirmedSyms);
    const fillerPool = available
      .filter((c) => matchesSide(c) && !usedSyms.has(c.stock.symbol))
      .sort(sortFn);

    const ordered: Array<{ item: (typeof candidates)[0]; rank: number; stage: SetupStage }> =
      [];

    // Always try to fill up to 3 cards:
    // 1–2 from confirmed (TRIGGERED), rest from retest then filler (WAITING_RETEST)
    confirmed.slice(0, 2).forEach((item, i) => {
      ordered.push({ item, rank: i + 1, stage: 'TRIGGERED' });
      usedSyms.add(item.stock.symbol);
    });

    const need = 3 - ordered.length;
    const watchSources = [
      ...retestPool.filter((c) => !usedSyms.has(c.stock.symbol)),
      ...fillerPool.filter((c) => !usedSyms.has(c.stock.symbol)),
    ];

    for (let i = 0; i < need && i < watchSources.length; i++) {
      const item = watchSources[i];
      usedSyms.add(item.stock.symbol);
      // If somehow fully confirmed and we still have extra confirms beyond top-2
      const stage: SetupStage = isConfirmed(item) ? 'TRIGGERED' : 'WAITING_RETEST';
      ordered.push({ item, rank: ordered.length + 1, stage });
    }

    // If we still have <3 and more pure confirms exist (rank 3 confirm)
    if (ordered.length < 3 && confirmed.length > ordered.length) {
      for (const item of confirmed) {
        if (ordered.length >= 3) break;
        if (usedSyms.has(item.stock.symbol)) continue;
        usedSyms.add(item.stock.symbol);
        ordered.push({ item, rank: ordered.length + 1, stage: 'TRIGGERED' });
      }
    }

    const setups: ActionableTradeSetup[] = [];

    ordered.forEach(({ item, rank, stage: initialStage }) => {
      const q = item.quote;
      const ltp = q.ltp;
      const id = item.stock.symbol + '-' + todayStr + '-' + type;
      const existing = journal.find((j) => j.id === id);

      // Promote: was retest in journal, now full confirm → TRIGGERED + can sit rank 1–2
      let stage: SetupStage = initialStage;
      if (
        existing?.stage === 'WAITING_RETEST' &&
        isConfirmed(item) &&
        rank <= 2
      ) {
        stage = 'TRIGGERED';
      }
      if (existing?.stage === 'TRIGGERED' || existing?.stage === 'TARGET_HIT' || existing?.stage === 'SL_HIT') {
        stage = existing.stage;
      }

      // --- Levels: INDEX = ATM option PREMIUM only | STOCK = premium if available else spot ---
      const INDEX_OPTS = new Set([
        'NIFTY',
        'BANKNIFTY',
        'SENSEX',
      ]);
      const isIndexOpt = INDEX_OPTS.has(
        String(item.stock.symbol || '').toUpperCase()
      );

      const atm = upstoxFeed.getAtmPremium(item.stock.symbol);
      const livePremium =
        type === 'CE' ? atm?.ceLtp || 0 : atm?.peLtp || 0;
      const strikeLabel = atm?.strike ? ` ATM ${atm.strike}` : '';

      // Reject journal rows that look like spot (e.g. 22000) when we need premium (~50–300)
      const existingLooksLikeSpot =
        existing?.entryPrice != null &&
        (livePremium > 0.5
          ? existing.entryPrice > livePremium * 2.5
          : isIndexOpt && existing.entryPrice > 500);

      const premiumEntry =
        existing?.entryPrice &&
        existing.entryPrice > 0.5 &&
        !existingLooksLikeSpot &&
        !(isIndexOpt && existing.entryPrice > 500)
          ? existing.entryPrice
          : livePremium > 0.5
          ? livePremium
          : 0;

      // Index options: NEVER use spot for Entry/SL/T — premium only
      const usingPremium = premiumEntry > 0.5;
      if (isIndexOpt && !usingPremium) {
        // Keep card as watch until ATM premium arrives
        stage = 'WAITING_RETEST';
      }

      const journalOk =
        existing && !existingLooksLikeSpot && !(isIndexOpt && (existing.entryPrice || 0) > 500)
          ? existing
          : undefined;

      /**
       * Index option premium (Nifty lot ~65): realistic intraday levels
       * Example entry 120 → SL ~100 (−17%), T1 ~145 (+21%), T2 ~160 (+33%), T3 ~180 (+50%)
       * (Old +50/+100/+150% was too aggressive for normal Indian sessions.)
       * Stocks option premium: slightly wider SL still OK.
       */
      const PREMIUM_SL_PCT = isIndexOpt ? 0.17 : 0.28;
      const entryPrice = usingPremium
        ? Number(premiumEntry.toFixed(2))
        : isIndexOpt
        ? 0
        : journalOk?.entryPrice ?? ltp;

      const riskUnit = usingPremium
        ? journalOk
          ? Math.max(Math.abs(journalOk.entryPrice - journalOk.stopLoss), 0.05)
          : Math.max(entryPrice * PREMIUM_SL_PCT, 0.05)
        : isIndexOpt
        ? 0
        : journalOk
        ? Math.max(Math.abs(journalOk.entryPrice - journalOk.stopLoss), 0.4)
        : Math.max(entryPrice * 0.006, 0.4);

      let sl: number;
      let t1: number;
      let t2: number;
      let t3: number;

      if (usingPremium) {
        // Long option: levels on premium paid
        sl =
          journalOk?.stopLoss ??
          Number(Math.max(0.05, entryPrice - riskUnit).toFixed(2));
        if (isIndexOpt) {
          // T1 ~ +1.25R, T2 ~ +2R, T3 ~ +3R  (entry 120 → 145 / 160 / 180)
          t1 =
            journalOk?.target1 ??
            Number((entryPrice + riskUnit * 1.25).toFixed(2));
          t2 =
            journalOk?.target2 ??
            Number((entryPrice + riskUnit * 2.0).toFixed(2));
          t3 =
            journalOk?.target3 ??
            Number((entryPrice + riskUnit * 3.0).toFixed(2));
        } else {
          // Stock options: moderate stretch
          t1 =
            journalOk?.target1 ??
            Number((entryPrice + entryPrice * 0.25).toFixed(2));
          t2 =
            journalOk?.target2 ??
            Number((entryPrice + entryPrice * 0.4).toFixed(2));
          t3 =
            journalOk?.target3 ??
            Number((entryPrice + entryPrice * 0.6).toFixed(2));
        }
      } else if (isIndexOpt) {
        // No fake spot targets for index options
        sl = 0;
        t1 = 0;
        t2 = 0;
        t3 = 0;
      } else {
        // Stocks only: spot fallback when option premium not loaded
        sl =
          journalOk?.stopLoss ??
          (type === 'CE'
            ? Number((entryPrice - riskUnit).toFixed(2))
            : Number((entryPrice + riskUnit).toFixed(2)));
        t1 =
          journalOk?.target1 ??
          (type === 'CE'
            ? Number((entryPrice + riskUnit).toFixed(2))
            : Number((entryPrice - riskUnit).toFixed(2)));
        t2 =
          journalOk?.target2 ??
          (type === 'CE'
            ? Number((entryPrice + riskUnit * 2).toFixed(2))
            : Number((entryPrice - riskUnit * 2).toFixed(2)));
        t3 =
          journalOk?.target3 ??
          (type === 'CE'
            ? Number((entryPrice + riskUnit * 3).toFixed(2))
            : Number((entryPrice - riskUnit * 3).toFixed(2)));
      }

      // Live premium for PnL (prefer live option LTP)
      const markPrice =
        usingPremium && livePremium > 0 ? livePremium : ltp;

      const timeTag =
        existing?.timestamp ||
        item.analysis.confirmedAt ||
        (stage === 'WAITING_RETEST'
          ? '@ Watching'
          : isMarketHours
          ? '@ Live'
          : '@ Closed');

      let currentRR = 0;
      let pnlPct = 0;
      if (riskUnit > 0 && entryPrice > 0) {
        if (usingPremium) {
          // Long premium (CE or PE buy): profit when premium rises
          currentRR = Number(((markPrice - entryPrice) / riskUnit).toFixed(1));
          pnlPct = Number((((markPrice - entryPrice) / entryPrice) * 100).toFixed(2));
        } else if (type === 'CE') {
          currentRR = Number(((markPrice - entryPrice) / riskUnit).toFixed(1));
          pnlPct = Number((((markPrice - entryPrice) / entryPrice) * 100).toFixed(2));
        } else {
          currentRR = Number(((entryPrice - markPrice) / riskUnit).toFixed(1));
          pnlPct = Number((((entryPrice - markPrice) / entryPrice) * 100).toFixed(2));
        }
      }

      let exitReason = existing?.exitReason;
      let completedAt = existing?.completedAt;

      if (stage === 'TRIGGERED') {
        if (usingPremium) {
          // Long option: SL below entry premium, target above
          if (markPrice <= sl) {
            stage = 'SL_HIT';
            exitReason = 'Premium SL Hit';
            completedAt = new Date().toLocaleTimeString('en-US', {
              hour: '2-digit',
              minute: '2-digit',
              hour12: true,
            });
          } else if (markPrice >= t3) {
            stage = 'TARGET_HIT';
            exitReason = 'Premium T3 (+150%) Hit';
            completedAt = new Date().toLocaleTimeString('en-US', {
              hour: '2-digit',
              minute: '2-digit',
              hour12: true,
            });
          }
        } else if (type === 'CE') {
          if (markPrice <= sl) {
            stage = 'SL_HIT';
            exitReason = 'Stop Loss Hit';
            completedAt = new Date().toLocaleTimeString('en-US', {
              hour: '2-digit',
              minute: '2-digit',
              hour12: true,
            });
          } else if (markPrice >= t3) {
            stage = 'TARGET_HIT';
            exitReason = 'Target 3 Achieved';
            completedAt = new Date().toLocaleTimeString('en-US', {
              hour: '2-digit',
              minute: '2-digit',
              hour12: true,
            });
          }
        } else {
          if (markPrice >= sl) {
            stage = 'SL_HIT';
            exitReason = 'Stop Loss Hit';
            completedAt = new Date().toLocaleTimeString('en-US', {
              hour: '2-digit',
              minute: '2-digit',
              hour12: true,
            });
          } else if (markPrice <= t3) {
            stage = 'TARGET_HIT';
            exitReason = 'Target 3 Achieved';
            completedAt = new Date().toLocaleTimeString('en-US', {
              hour: '2-digit',
              minute: '2-digit',
              hour12: true,
            });
          }
        }
      }

      const isLiveTrade = stage === 'TRIGGERED' || stage === 'TARGET_HIT' || stage === 'SL_HIT';
      const highestRR = Math.max(
        existing?.highestRR ?? (isLiveTrade ? currentRR : 0),
        isLiveTrade ? currentRR : 0
      );

      const LOT: Record<string, number> = {
        NIFTY: 65,
        BANKNIFTY: 30,
        SENSEX: 20,
      };
      const lot = LOT[String(item.stock.symbol || '').toUpperCase()] || 0;
      const lotHint =
        isIndexOpt && lot > 0 && usingPremium
          ? ` · Lot ${lot} · ≈₹${Math.round(entryPrice * lot)}`
          : isIndexOpt && lot > 0
          ? ` · Lot ${lot}`
          : '';

      const setupTag =
        isIndexOpt && !usingPremium
          ? `Awaiting ATM option premium${lotHint}`
          : stage === 'WAITING_RETEST'
          ? `Retest watch${strikeLabel}${lotHint}`
          : usingPremium
          ? `${isIndexOpt ? 'Index ' : ''}Premium ${type}${strikeLabel}${lotHint}`
          : rank === 1
          ? 'Institutional confirm #1'
          : rank === 2
          ? 'Institutional confirm #2'
          : 'Institutional confirm';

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
        currentLtp: usingPremium ? markPrice : ltp,
        currentRR: isLiveTrade ? currentRR : 0,
        highestRR: isLiveTrade ? highestRR : 0,
        pnlPct: isLiveTrade ? pnlPct : 0,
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

  // Side pools — final gate is inside buildSetups (confirm vs retest)
  const inflowCandidates = [...candidates]
    .filter(
      (x) =>
        (x.quote.changePct ?? 0) >= 0 ||
        x.ceCount >= 2 ||
        x.analysis.overallStatus === 'BUY CE'
    )
    .sort(
      (a, b) =>
        b.score - a.score || (b.quote.changePct ?? 0) - (a.quote.changePct ?? 0)
    );

  const outflowCandidates = [...candidates]
    .filter(
      (x) =>
        (x.quote.changePct ?? 0) < 0 ||
        x.peCount >= 1 ||
        x.analysis.overallStatus === 'BUY PE'
    )
    .sort(
      (a, b) =>
        b.score - a.score || (a.quote.changePct ?? 0) - (b.quote.changePct ?? 0)
    );

  return {
    inflow: buildSetups(inflowCandidates, 'CE'),
    outflow: buildSetups(outflowCandidates, 'PE'),
  };
}


/** Index option CE/PE setups (NIFTY, BANKNIFTY, …) — premium-based when ATM LTP available */
export function computeIndexOptionSetups(
  quotes: Record<string, Quote>
): { inflow: ActionableTradeSetup[]; outflow: ActionableTradeSetup[] } {
  const INDEX_LIST = [
    { symbol: 'NIFTY', name: 'Nifty 50' },
    { symbol: 'BANKNIFTY', name: 'Bank Nifty' },
    { symbol: 'SENSEX', name: 'Sensex' },
  ];

  /** Official lot sizes (for premium × lot capital hint on cards) */
  // NIFTY 65 | BANKNIFTY 30 | SENSEX 20
  // Reuse stock pipeline but without stock-only blocklist for these symbols
  return computeActionableSetups(quotes, INDEX_LIST);
}
