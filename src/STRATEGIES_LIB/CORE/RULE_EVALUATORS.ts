// src/STRATEGIES_LIB/CORE/RULE_EVALUATORS.ts

import type { BuildupType, Quote } from '../../DATA_HUB';
import { MARKET_CLOSE_MINUTE, MARKET_OPEN_MINUTE } from '../../SHARED_LIB/SESSION';

/**
 * ============================================================================
 * 7-RULE SPOT & OPTION CHAIN EVALUATORS
 * Single Responsibility: Pure deterministic rule evaluators for SMC, ICT,
 * Smart Money (Spot Flow + Real Option Chain OI), ORB, Volume, EMA 9/21, and VWAP.
 * Benchmarked: QuantConnect LEAN Alpha Model Evaluators.
 * 100% Spot + Option Chain Only (Zero Futures). Zero Fake Data. Zero UI.
 * ============================================================================
 */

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

export interface OptionChainOiSnapshot {
  callOiChange: number;
  putOiChange: number;
  pcr?: number | null;
}

export interface RuleEvalOutput {
  status: SignalAction;
  description: string;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function calcEma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const alpha = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = alpha * values[i] + (1 - alpha) * ema;
  }
  return ema;
}

/**
 * Rule 1: Volume Ratio strictly from real quote avgVolume or real candle rolling mean.
 * Zero hardcoded stock volume fallbacks — returns 0 if real baseline is unavailable.
 */
export function calcVolumeRatio(
  _symbol: string,
  quote: Quote,
  istMinutes: number,
  candles?: SignalCandle[]
): number {
  // 1. Prefer real exchange avgVolume when supplied on quote
  const totalVol = quote.volume || 0;
  if (totalVol > 0 && quote.avgVolume && quote.avgVolume > 0) {
    const sessionSpan = MARKET_CLOSE_MINUTE - MARKET_OPEN_MINUTE; // 375 mins
    const elapsed = Math.max(
      15,
      Math.min(sessionSpan, istMinutes - MARKET_OPEN_MINUTE)
    );
    const expectedProgress = Math.max(0.05, Math.min(1.0, elapsed / sessionSpan));
    const expectedVolume = quote.avgVolume * expectedProgress;
    return expectedVolume > 0 ? round2(totalVol / expectedVolume) : 0;
  }

  // 2. Fallback to real intraday candle rolling average (last 20 bars)
  if (candles && candles.length >= 10) {
    const tail = candles.slice(-21);
    const lastVol = tail[tail.length - 1].volume || 0;
    if (lastVol <= 0) return 0;

    let sum = 0;
    let count = 0;
    for (let i = 0; i < tail.length - 1; i++) {
      if (tail[i].volume > 0) {
        sum += tail[i].volume;
        count++;
      }
    }
    if (count >= 5 && sum > 0) {
      const avgBarVol = sum / count;
      return round2(lastVol / avgBarVol);
    }
  }

  return 0;
}

export function evaluateVolume(
  quote: Quote,
  volRatio: number
): RuleEvalOutput {
  if (!(volRatio > 0)) {
    return {
      status: 'WAIT',
      description: 'Volume baseline unavailable — awaiting live candle history',
    };
  }

  const isGreen = quote.ltp >= quote.open;
  if (volRatio >= 1.5) {
    return {
      status: isGreen ? 'BUY CE' : 'BUY PE',
      description: `Volume Surge ${volRatio}x avg (${isGreen ? 'Bullish' : 'Bearish'} bar)`,
    };
  }

  return {
    status: 'WAIT',
    description: `Normal volume (${volRatio}x avg · Need ≥1.5x surge)`,
  };
}

/**
 * Rule 2: Smart Money Concepts (Swing High/Low Break of Structure).
 */
export function evaluateSMC(
  quote: Quote,
  candles: SignalCandle[]
): RuleEvalOutput {
  if (!candles || candles.length < 8) {
    return {
      status: 'WAIT',
      description: `Awaiting candle history (${candles?.length ?? 0}/8) · No fake SMC`,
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

    if (
      c.high > p2.high &&
      c.high > p1.high &&
      c.high >= n1.high &&
      c.high >= n2.high
    ) {
      swingHighs.push(c.high);
    }
    if (
      c.low < p2.low &&
      c.low < p1.low &&
      c.low <= n1.low &&
      c.low <= n2.low
    ) {
      swingLows.push(c.low);
    }
  }

  const lastSwingHigh = swingHighs[swingHighs.length - 1];
  const lastSwingLow = swingLows[swingLows.length - 1];
  const ltp = quote.ltp;

  if (lastSwingHigh && ltp > lastSwingHigh) {
    return {
      status: 'BUY CE',
      description: `Bullish BOS: Spot ${ltp.toFixed(1)} broke Swing High ${lastSwingHigh.toFixed(1)}`,
    };
  }
  if (lastSwingLow && ltp < lastSwingLow) {
    return {
      status: 'BUY PE',
      description: `Bearish BOS/CHoCH: Spot ${ltp.toFixed(1)} broke Swing Low ${lastSwingLow.toFixed(1)}`,
    };
  }

  return {
    status: 'WAIT',
    description: `Between Swing Low ${lastSwingLow?.toFixed(1) ?? '--'} and Swing High ${lastSwingHigh?.toFixed(1) ?? '--'}`,
  };
}

/**
 * Rule 3: ICT Fair Value Gap (FVG) & Liquidity Sweep.
 */
export function evaluateICT(
  quote: Quote,
  candles: SignalCandle[]
): RuleEvalOutput {
  if (!candles || candles.length < 3) {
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

/**
 * Rule 4: Smart Money Flow strictly from Spot Price + Real Option Chain OI (Zero Futures).
 */
export function evaluateSmartMoney(
  quote: Quote,
  volRatio: number,
  optionOi?: OptionChainOiSnapshot | null
): { status: SignalAction; buildup: BuildupType; description: string } {
  const { ltp, prevClose, changePct, open } = quote;
  const priceDelta = prevClose > 0 ? ltp - prevClose : changePct;
  const isGreen = ltp >= open;

  // Evaluate using Real Option Chain Put/Call OI writing + Spot flow
  if (optionOi && (optionOi.putOiChange !== 0 || optionOi.callOiChange !== 0)) {
    const putWritingDominates = optionOi.putOiChange > optionOi.callOiChange && optionOi.putOiChange > 0;
    const callWritingDominates = optionOi.callOiChange > optionOi.putOiChange && optionOi.callOiChange > 0;
    const pcrTxt =
      optionOi.pcr != null && Number.isFinite(optionOi.pcr)
        ? ` · PCR ${optionOi.pcr.toFixed(2)}`
        : '';

    if (priceDelta > 0 && putWritingDominates && isGreen) {
      return {
        status: 'BUY CE',
        buildup: 'Long Buildup',
        description: `Spot +${changePct.toFixed(2)}% + Put Writing Support${pcrTxt}`,
      };
    }
    if (priceDelta < 0 && callWritingDominates && !isGreen) {
      return {
        status: 'BUY PE',
        buildup: 'Short Buildup',
        description: `Spot ${changePct.toFixed(2)}% + Call Writing Resistance${pcrTxt}`,
      };
    }
    if (priceDelta > 0 && optionOi.callOiChange < 0 && isGreen) {
      return {
        status: 'BUY CE',
        buildup: 'Short Covering',
        description: `Spot +${changePct.toFixed(2)}% + Call Short Covering${pcrTxt}`,
      };
    }
    if (priceDelta < 0 && optionOi.putOiChange < 0 && !isGreen) {
      return {
        status: 'BUY PE',
        buildup: 'Long Unwinding',
        description: `Spot ${changePct.toFixed(2)}% + Put Unwinding${pcrTxt}`,
      };
    }
  }

  // Pure Spot Volume & Price Conviction when Option Chain delta is flat/unattached
  if (volRatio >= 1.5 && priceDelta > 0 && isGreen) {
    return {
      status: 'BUY CE',
      buildup: 'Long Buildup',
      description: `Spot Inflow: Price +${changePct.toFixed(2)}% · Vol ${volRatio}x`,
    };
  }
  if (volRatio >= 1.5 && priceDelta < 0 && !isGreen) {
    return {
      status: 'BUY PE',
      buildup: 'Short Buildup',
      description: `Spot Outflow: Price ${changePct.toFixed(2)}% · Vol ${volRatio}x`,
    };
  }

  return {
    status: 'WAIT',
    buildup: 'Neutral',
    description:
      volRatio > 0
        ? `Spot neutral · Vol ${volRatio}x · Need ≥1.5x vol + clear direction`
        : 'Awaiting Spot volume & Option Chain OI confirmation',
  };
}

/**
 * Rule 5: 15-Minute Opening Range Breakout (09:15–09:30 IST).
 */
export function evaluateORB(
  quote: Quote,
  istMinutes: number,
  existing?: OrbRange
): RuleEvalOutput {
  if (istMinutes < MARKET_OPEN_MINUTE + 15) {
    return {
      status: 'WAIT',
      description: 'Opening Range forming (09:15–09:30 IST) · Lock after 09:30',
    };
  }
  if (existing?.locked) {
    const { high, low } = existing;
    const ltp = quote.ltp;
    if (ltp > high) {
      return {
        status: 'BUY CE',
        description: `ORB breakout above ${high.toFixed(1)} · Spot ${ltp.toFixed(1)}`,
      };
    }
    if (ltp < low) {
      return {
        status: 'BUY PE',
        description: `ORB breakdown below ${low.toFixed(1)} · Spot ${ltp.toFixed(1)}`,
      };
    }
    return {
      status: 'WAIT',
      description: `Inside ORB [${low.toFixed(1)} – ${high.toFixed(1)}]`,
    };
  }
  return {
    status: 'WAIT',
    description: 'ORB range unavailable (morning 09:15–09:30 candles missing)',
  };
}

/**
 * Rule 6: EMA 9 / 21 Trend Alignment on Spot Candles.
 */
export function evaluateEMA(
  quote: Quote,
  candles: SignalCandle[]
): RuleEvalOutput {
  if (!candles || candles.length < 21) {
    return {
      status: 'WAIT',
      description: `Awaiting 21-candle buffer (${candles?.length ?? 0}/21) for EMA 9/21`,
    };
  }

  const closes = candles.map((c) => c.close);
  const ema9 = calcEma(closes, 9);
  const ema21 = calcEma(closes, 21);

  if (ema9 === null || ema21 === null) {
    return { status: 'WAIT', description: 'EMA 9/21 unavailable' };
  }

  const ltp = quote.ltp;
  if (ema9 > ema21 && ltp > ema9) {
    return {
      status: 'BUY CE',
      description: `Bullish EMA Stack: Spot ${ltp.toFixed(1)} > EMA9 ${ema9.toFixed(1)} > EMA21 ${ema21.toFixed(1)}`,
    };
  }
  if (ema9 < ema21 && ltp < ema9) {
    return {
      status: 'BUY PE',
      description: `Bearish EMA Stack: Spot ${ltp.toFixed(1)} < EMA9 ${ema9.toFixed(1)} < EMA21 ${ema21.toFixed(1)}`,
    };
  }

  return {
    status: 'WAIT',
    description: `EMA 9 (${ema9.toFixed(1)}) & EMA 21 (${ema21.toFixed(1)}) mixed`,
  };
}

/**
 * Rule 7: Session VWAP Position & Reclaim Check on Spot Candles.
 */
export function evaluateVWAP(
  quote: Quote,
  candles: SignalCandle[]
): RuleEvalOutput {
  if (!candles || candles.length < 3) {
    return {
      status: 'WAIT',
      description: 'Awaiting intraday candles for Session VWAP',
    };
  }

  let cumPV = 0;
  let cumVol = 0;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const tp = (c.high + c.low + c.close) / 3;
    const w = c.volume > 0 ? c.volume : 1;
    cumPV += tp * w;
    cumVol += w;
  }

  if (cumVol <= 0) {
    return { status: 'WAIT', description: 'Session VWAP volume unavailable' };
  }

  const vwap = cumPV / cumVol;
  const ltp = quote.ltp;
  const distPct = ((ltp - vwap) / vwap) * 100;

  if (ltp > vwap && quote.ltp >= quote.open) {
    return {
      status: 'BUY CE',
      description: `Above VWAP ${vwap.toFixed(1)} (+${distPct.toFixed(2)}%) · Buyers hold value`,
    };
  }
  if (ltp < vwap && quote.ltp <= quote.open) {
    return {
      status: 'BUY PE',
      description: `Below VWAP ${vwap.toFixed(1)} (${distPct.toFixed(2)}%) · Sellers hold value`,
    };
  }

  return {
    status: 'WAIT',
    description: `Near VWAP ${vwap.toFixed(1)} (${distPct >= 0 ? '+' : ''}${distPct.toFixed(2)}%) · Chop watch`,
  };
}