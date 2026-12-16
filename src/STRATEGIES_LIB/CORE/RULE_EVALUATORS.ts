// src/STRATEGIES_LIB/CORE/RULE_EVALUATORS.ts

import type { Quote, BuildupType } from '../../DATA_HUB';

export type SignalAction = 'BUY CE' | 'BUY PE' | 'WAIT';

export interface SignalCandle {
  time: number;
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

const BASELINE_VOLUME_ESTIMATES: Readonly<Record<string, number>> = Object.freeze({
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
});

export function calcVolumeRatio(symbol: string, quote: Quote, istMinutes: number): number {
  const volume = quote.volume || 0;
  if (volume <= 0) return 0;
  const benchmark =
    quote.avgVolume && quote.avgVolume > 0
      ? quote.avgVolume
      : BASELINE_VOLUME_ESTIMATES[symbol.toUpperCase()] || 3500000;

  const marketStart = 9 * 60 + 15;
  const marketEnd = 15 * 60 + 30;
  const elapsed = Math.max(15, Math.min(marketEnd - marketStart, istMinutes - marketStart));
  const expectedProgress = Math.max(0.05, Math.min(1.0, elapsed / 375));
  const expectedVolume = benchmark * expectedProgress;

  return expectedVolume > 0 ? Number((volume / expectedVolume).toFixed(2)) : 1.0;
}

export function evaluateSMC(
  quote: Quote,
  candles: SignalCandle[]
): { status: SignalAction; description: string } {
  if (candles.length < 8) {
    return { status: 'WAIT', description: `Awaiting candle history (${candles.length}/8) · No fake SMC` };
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
    return { status: 'BUY CE', description: `Bullish BOS: LTP ${ltp.toFixed(1)} broke Swing High ${lastSwingHigh.toFixed(1)}` };
  }
  if (lastSwingLow && ltp < lastSwingLow) {
    return { status: 'BUY PE', description: `Bearish BOS/CHoCH: LTP ${ltp.toFixed(1)} broke Swing Low ${lastSwingLow.toFixed(1)}` };
  }

  return { status: 'WAIT', description: `Between Swing Low ${lastSwingLow?.toFixed(1) ?? '--'} and Swing High ${lastSwingHigh?.toFixed(1) ?? '--'}` };
}

export function evaluateICT(
  quote: Quote,
  candles: SignalCandle[]
): { status: SignalAction; description: string } {
  if (candles.length < 3) {
    return { status: 'WAIT', description: 'Awaiting 3-candle buffer for FVG / sweep analysis' };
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
  if (bullishFVG) return { status: 'BUY CE', description: `Bullish FVG imbalance ~${fvgLevel.toFixed(1)} · Awaiting retest` };
  if (bearishFVG) return { status: 'BUY PE', description: `Bearish FVG imbalance ~${fvgLevel.toFixed(1)} · Awaiting retest` };

  return { status: 'WAIT', description: 'No FVG imbalance or liquidity sweep confirmed' };
}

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

export function evaluateORB(
  quote: Quote,
  istMinutes: number,
  existing?: OrbRange
): { status: SignalAction; description: string } {
  if (istMinutes < 570) {
    return { status: 'WAIT', description: 'Opening Range forming (09:15–09:30 IST) · Lock after 09:30' };
  }
  if (existing?.locked) {
    const { high, low } = existing;
    const ltp = quote.ltp;
    if (ltp > high) return { status: 'BUY CE', description: `ORB breakout above ${high.toFixed(1)} · LTP ${ltp.toFixed(1)}` };
    if (ltp < low) return { status: 'BUY PE', description: `ORB breakdown below ${low.toFixed(1)} · LTP ${ltp.toFixed(1)}` };
    return { status: 'WAIT', description: `Inside ORB [${low.toFixed(1)} – ${high.toFixed(1)}]` };
  }
  return { status: 'WAIT', description: 'ORB range unavailable (app started after 09:30 without locked 15-min range)' };
}