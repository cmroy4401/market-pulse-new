// src/strategies/ruleEvaluators.ts
import type { Quote, BuildupType } from '../types/market.types';
import type { SignalAction } from '../types/signal.types';

export interface SignalCandle {
  time: number; // Unix timestamp in seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface OrbRange {
  high: number;
  low: number;
  locked: boolean;
}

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
  TMPV: 8000000,
  TATAMOTORS: 8000000,
};

export function calcVolumeRatio(symbol: string, quote: Quote, istMinutes: number): number {
  const volume = quote.volume || 0;
  if (volume <= 0) return 0;
  const benchmark =
    quote.avgVolume && quote.avgVolume > 0
      ? quote.avgVolume
      : BASELINE_VOLUME_ESTIMATES[symbol] || 3500000;
  const marketStart = 9 * 60 + 15;
  const marketEnd = 15 * 60 + 30;
  const elapsed = Math.max(15, Math.min(marketEnd - marketStart, istMinutes - marketStart));
  const expectedProgress = Math.max(0.05, Math.min(1.0, elapsed / 375));
  const expectedVolume = benchmark * expectedProgress;
  return expectedVolume > 0 ? Number((volume / expectedVolume).toFixed(2)) : 1.0;
}

// 1. SMC — Swing High/Low + BOS / CHoCH
export function evaluateSMC(
  quote: Quote,
  candles: SignalCandle[]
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

// 2. ICT — FVG + Liquidity Sweep
export function evaluateICT(
  quote: Quote,
  candles: SignalCandle[]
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
    return { status: 'BUY CE', description: `SSL-style reclaim + Bullish FVG ~${fvgLevel.toFixed(1)}` };
  }
  if (bearishFVG && isBearishSweep) {
    return { status: 'BUY PE', description: `BSL-style reject + Bearish FVG ~${fvgLevel.toFixed(1)}` };
  }
  if (bullishFVG) {
    return { status: 'BUY CE', description: `Bullish FVG imbalance ~${fvgLevel.toFixed(1)} · Awaiting retest` };
  }
  if (bearishFVG) {
    return { status: 'BUY PE', description: `Bearish FVG imbalance ~${fvgLevel.toFixed(1)} · Awaiting retest` };
  }

  return { status: 'WAIT', description: 'No FVG imbalance or liquidity sweep confirmed' };
}

// 3. VOLUME SURGE
export function evaluateVolume(
  symbol: string,
  quote: Quote,
  istMinutes: number
): { status: SignalAction; ratio: number; description: string } {
  const volume = quote.volume || 0;
  if (volume <= 0) {
    return { status: 'WAIT', ratio: 1.0, description: 'Volume data missing · Awaiting ticks' };
  }

  const ratio = calcVolumeRatio(symbol, quote, istMinutes);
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
  return { status: 'WAIT', ratio, description: `Retail pace ${ratio}x · Below 1.5x threshold` };
}

// 4. SMART MONEY (Real OI or Volume Proxy)
export function evaluateSmartMoney(
  quote: Quote,
  volRatio: number,
  prevOiSnapshot: number
): { status: SignalAction; buildup: BuildupType; description: string } {
  const { ltp, prevClose, oi = 0, prevOi = 0, changePct } = quote;
  const priceDelta = prevClose > 0 ? ltp - prevClose : changePct;
  const isGreen = ltp >= quote.open;

  if (oi > 0) {
    let oiDeltaPct = 0;
    if (prevOi > 0) {
      oiDeltaPct = Number((((oi - prevOi) / prevOi) * 100).toFixed(2));
    } else if (quote.oiChangePct != null && Number.isFinite(quote.oiChangePct) && quote.oiChangePct !== 0) {
      oiDeltaPct = Number(quote.oiChangePct.toFixed(2));
    } else if (prevOiSnapshot > 0) {
      oiDeltaPct = Number((((oi - prevOiSnapshot) / prevOiSnapshot) * 100).toFixed(2));
    }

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

    return { status, buildup, description: desc };
  }

  if (volRatio >= 1.5 && priceDelta > 0 && isGreen) {
    return {
      status: 'BUY CE',
      buildup: 'Long Buildup',
      description: `Inflow proxy (no FUT OI): Price +${changePct.toFixed(2)}% · Vol ${volRatio}x`,
    };
  }
  if (volRatio >= 1.5 && priceDelta < 0 && !isGreen) {
    return {
      status: 'BUY PE',
      buildup: 'Short Buildup',
      description: `Outflow proxy (no FUT OI): Price ${changePct.toFixed(2)}% · Vol ${volRatio}x`,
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

// 5. EMA 9 / 21 / 50
export function evaluateEMA(
  quote: Quote,
  candles: SignalCandle[]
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
    ltp > latest9 && latest9 > latest21 && (latest50 === 0 || latest21 > latest50) && latest9 >= prev9;
  const bearish =
    ltp < latest9 && latest9 < latest21 && (latest50 === 0 || latest21 < latest50) && latest9 <= prev9;

  if (bullish) {
    return { status: 'BUY CE', description: `Bullish EMA: Price > 9EMA ${latest9.toFixed(1)} > 21EMA ${latest21.toFixed(1)}` };
  }
  if (bearish) {
    return { status: 'BUY PE', description: `Bearish EMA: Price < 9EMA ${latest9.toFixed(1)} < 21EMA ${latest21.toFixed(1)}` };
  }
  return { status: 'WAIT', description: `EMA flat: 9EMA ${latest9.toFixed(1)} · 21EMA ${latest21.toFixed(1)}` };
}

// 6. VWAP
export function evaluateVWAP(
  quote: Quote,
  candles: SignalCandle[]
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
    return { status: 'WAIT', description: 'VWAP unavailable · Awaiting session data' };
  }

  const ltp = quote.ltp;
  const diffPct = Number((((ltp - sessionVwap) / sessionVwap) * 100).toFixed(2));

  if (diffPct >= 0.15) {
    return { status: 'BUY CE', description: `Above VWAP +${diffPct}% (VWAP ${sessionVwap.toFixed(1)})` };
  }
  if (diffPct <= -0.15) {
    return { status: 'BUY PE', description: `Below VWAP ${diffPct}% (VWAP ${sessionVwap.toFixed(1)})` };
  }
  return { status: 'WAIT', description: `Near VWAP ${sessionVwap.toFixed(1)} (±0.15%)` };
}

// 7. ORB 09:15–09:30
export function evaluateORB(
  quote: Quote,
  istMinutes: number,
  existing?: OrbRange
): { status: SignalAction; description: string } {
  if (istMinutes < 570) {
    return {
      status: 'WAIT',
      description: 'Opening Range forming (09:15–09:30 IST) · Lock after 09:30',
    };
  }

  if (existing?.locked) {
    const { high, low } = existing;
    const ltp = quote.ltp;
    if (ltp > high) {
      return { status: 'BUY CE', description: `ORB breakout above ${high.toFixed(1)} · LTP ${ltp.toFixed(1)}` };
    }
    if (ltp < low) {
      return { status: 'BUY PE', description: `ORB breakdown below ${low.toFixed(1)} · LTP ${ltp.toFixed(1)}` };
    }
    return { status: 'WAIT', description: `Inside ORB [${low.toFixed(1)} – ${high.toFixed(1)}]` };
  }

  return {
    status: 'WAIT',
    description: 'ORB range unavailable (app started after 09:30 without locked 15-min range)',
  };
}