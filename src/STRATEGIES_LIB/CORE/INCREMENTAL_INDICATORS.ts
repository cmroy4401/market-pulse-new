// src/STRATEGIES_LIB/CORE/INCREMENTAL_INDICATORS.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/CORE/INCREMENTAL_INDICATORS.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Pure O(n) TypedArray technical indicator kernels, IST (+05:30) session
 *   and pivot level builders, monotonic-deque rolling extrema, crossover
 *   helpers, and O(1) live-tick state updaters. Zero UI, zero React, zero
 *   candle-pattern detectors.
 *
 * INPUTS:
 *   - FeatureFrame (from CORE/FEATURE_BUILDER.ts) & Float64Array series
 *   - Explicit TickState structs for live streaming updates
 *
 * EXPORTS:
 *   - Types: BollingerBandsResult, KeltnerChannelsResult, TtmSqueezeResult,
 *     MacdResult, AdxResult, SupertrendResult, OpeningRangeResult,
 *     SessionExtremesResult, PrevDayLevelsResult, CprPivotsResult,
 *     SwingPointsResult, DonchianChannelsResult, EmaTickState,
 *     RsiTickState, AtrTickState, VwapTickState
 *   - Batch Kernels: ema, sma, rma, wma, atr, bollingerBands, keltnerChannels,
 *     ttmSqueeze, rsi, macd, adx, supertrend, roc, rvol, vavg, sessionVwap,
 *     openingRange, sessionExtremes, prevDayLevels, cprPivots,
 *     rollingMaxDeque, rollingMinDeque, swingPoints, donchianChannels,
 *     crossUp, crossDown, shiftArr
 *   - Live Tick Updaters: updateEmaTick, updateRsiTick, updateAtrTick,
 *     updateVwapTick
 *
 * IN-MEMORY STATE:
 *   None (pure stateless kernels + caller-owned TickState structs).
 *
 * CONNECTED MODULES:
 *   - Upstream: CORE/FEATURE_BUILDER.ts (#01)
 *   - Downstream: CORE/CANDLE_PATTERNS.ts (#03), CORE/BACKTESTER.ts (#04),
 *     DEALER_GEX_DRIFT (#10–#14), VOLUME_PROFILE_ENGINE (#15–#20),
 *     MARKET_PROFILE_TPO (#21–#27), INTRADAY (#28–#63), SWING (#64–#89).
 * ============================================================================
 */

import type { FeatureFrame } from "./FEATURE_BUILDER";
import { IST_SESSION_CONSTANTS, toIstDayKey } from "./FEATURE_BUILDER";

export interface BollingerBandsResult {
  readonly upper: Float64Array;
  readonly mid: Float64Array;
  readonly lower: Float64Array;
  readonly width: Float64Array;
  readonly widthMin120: Float64Array;
}

export interface KeltnerChannelsResult {
  readonly upper: Float64Array;
  readonly mid: Float64Array;
  readonly lower: Float64Array;
}

export interface TtmSqueezeResult {
  readonly squeezeOn: Uint8Array;
  readonly momentum: Float64Array;
}

export interface MacdResult {
  readonly macdLine: Float64Array;
  readonly signalLine: Float64Array;
  readonly histogram: Float64Array;
}

export interface AdxResult {
  readonly pdi: Float64Array;
  readonly mdi: Float64Array;
  readonly adx: Float64Array;
}

export interface SupertrendResult {
  readonly dir: Int8Array;
  readonly line: Float64Array;
}

export interface OpeningRangeResult {
  readonly or15h: Float64Array;
  readonly or15l: Float64Array;
  readonly or30h: Float64Array;
  readonly or30l: Float64Array;
}

export interface SessionExtremesResult {
  readonly dopen: Float64Array;
  readonly hod: Float64Array;
  readonly lod: Float64Array;
  readonly hodPrev: Float64Array;
  readonly lodPrev: Float64Array;
}

export interface PrevDayLevelsResult {
  readonly pdh: Float64Array;
  readonly pdl: Float64Array;
  readonly pdc: Float64Array;
}

export interface CprPivotsResult {
  readonly pivot: Float64Array;
  readonly cprTop: Float64Array;
  readonly cprBot: Float64Array;
  readonly r1: Float64Array;
  readonly s1: Float64Array;
}

export interface SwingPointsResult {
  readonly swh: Float64Array;
  readonly swl: Float64Array;
}

export interface DonchianChannelsResult {
  readonly dch: Float64Array;
  readonly dcl: Float64Array;
  readonly hh10: Float64Array;
  readonly hh20: Float64Array;
  readonly hh55: Float64Array;
  readonly hh252: Float64Array;
  readonly ll10: Float64Array;
  readonly ll20: Float64Array;
}

export interface EmaTickState {
  readonly period: number;
  readonly value: number;
  readonly count: number;
  readonly sum: number;
  readonly initialized: boolean;
}

export interface RsiTickState {
  readonly period: number;
  readonly avgGain: number;
  readonly avgLoss: number;
  readonly prevClose: number;
  readonly count: number;
  readonly value: number;
  readonly initialized: boolean;
}

export interface AtrTickState {
  readonly period: number;
  readonly atr: number;
  readonly prevClose: number;
  readonly count: number;
  readonly sumTr: number;
  readonly initialized: boolean;
}

export interface VwapTickState {
  readonly dayKey: number;
  readonly cumPv: number;
  readonly cumVol: number;
  readonly vwap: number;
}

function allocNaN(length: number): Float64Array {
  const out = new Float64Array(length);
  out.fill(NaN);
  return out;
}

function isFinitePos(v: number): boolean {
  return Number.isFinite(v) && v > 0;
}

/**
 * Simple Moving Average with strict NaN warmup (never returns partial-count averages).
 */
export function sma(values: Float64Array, period: number): Float64Array {
  const n = values.length;
  const out = allocNaN(n);
  const p = Math.trunc(period);
  if (n === 0 || p <= 0 || n < p) {
    return out;
  }

  let sum = 0;
  let invalidCount = 0;

  for (let i = 0; i < n; i += 1) {
    const v = values[i];
    if (Number.isFinite(v)) {
      sum += v;
    } else {
      invalidCount += 1;
    }

    if (i >= p) {
      const old = values[i - p];
      if (Number.isFinite(old)) {
        sum -= old;
      } else {
        invalidCount -= 1;
      }
    }

    if (i >= p - 1 && invalidCount === 0) {
      out[i] = sum / p;
    }
  }

  return out;
}

/**
 * Exponential Moving Average seeded by first valid N-bar SMA; NaN until warmup completes.
 */
export function ema(values: Float64Array, period: number): Float64Array {
  const n = values.length;
  const out = allocNaN(n);
  const p = Math.trunc(period);
  if (n === 0 || p <= 0 || n < p) {
    return out;
  }

  const k = 2 / (p + 1);
  let seedSum = 0;
  let seedCount = 0;
  let prev = NaN;
  let initialized = false;

  for (let i = 0; i < n; i += 1) {
    const v = values[i];
    if (!Number.isFinite(v)) {
      continue;
    }

    if (!initialized) {
      seedSum += v;
      seedCount += 1;
      if (seedCount === p) {
        prev = seedSum / p;
        out[i] = prev;
        initialized = true;
      }
      continue;
    }

    prev = (v - prev) * k + prev;
    out[i] = prev;
  }

  return out;
}

/**
 * Wilder's Smoothing / RMA seeded by first valid N-bar SMA; NaN until warmup completes.
 */
export function rma(values: Float64Array, period: number): Float64Array {
  const n = values.length;
  const out = allocNaN(n);
  const p = Math.trunc(period);
  if (n === 0 || p <= 0 || n < p) {
    return out;
  }

  const invP = 1 / p;
  let seedSum = 0;
  let seedCount = 0;
  let prev = NaN;
  let initialized = false;

  for (let i = 0; i < n; i += 1) {
    const v = values[i];
    if (!Number.isFinite(v)) {
      continue;
    }

    if (!initialized) {
      seedSum += v;
      seedCount += 1;
      if (seedCount === p) {
        prev = seedSum * invP;
        out[i] = prev;
        initialized = true;
      }
      continue;
    }

    prev = prev + (v - prev) * invP;
    out[i] = prev;
  }

  return out;
}

/**
 * Linearly Weighted Moving Average with strict NaN warmup over finite windows.
 */
export function wma(values: Float64Array, period: number): Float64Array {
  const n = values.length;
  const out = allocNaN(n);
  const p = Math.trunc(period);
  if (n === 0 || p <= 0 || n < p) {
    return out;
  }

  const denom = (p * (p + 1)) * 0.5;
  for (let i = p - 1; i < n; i += 1) {
    let weightedSum = 0;
    let valid = true;
    for (let j = 0; j < p; j += 1) {
      const v = values[i - p + 1 + j];
      if (!Number.isFinite(v)) {
        valid = false;
        break;
      }
      weightedSum += v * (j + 1);
    }
    if (valid) {
      out[i] = weightedSum / denom;
    }
  }

  return out;
}

/**
 * Average True Range (Wilder RMA over frame.tr).
 */
export function atr(frame: FeatureFrame, period: number): Float64Array {
  return rma(frame.tr, period);
}

/**
 * Rolling maximum via O(1)-amortized circular monotonic deque (Int32Array).
 */
export function rollingMaxDeque(values: Float64Array, period: number): Float64Array {
  const n = values.length;
  const out = allocNaN(n);
  const p = Math.trunc(period);
  if (n === 0 || p <= 0) {
    return out;
  }

  const deque = new Int32Array(n);
  let head = 0;
  let tail = 0;
  let lastInvalidIdx = -1;

  for (let i = 0; i < n; i += 1) {
    const v = values[i];
    if (!Number.isFinite(v)) {
      head = 0;
      tail = 0;
      lastInvalidIdx = i;
      continue;
    }

    while (head < tail && values[deque[tail - 1]] <= v) {
      tail -= 1;
    }
    deque[tail] = i;
    tail += 1;

    while (head < tail && deque[head] <= i - p) {
      head += 1;
    }

    if (i >= p - 1 && i - lastInvalidIdx >= p && head < tail) {
      out[i] = values[deque[head]];
    }
  }

  return out;
}

/**
 * Rolling minimum via O(1)-amortized monotonic deque (Int32Array).
 */
export function rollingMinDeque(values: Float64Array, period: number): Float64Array {
  const n = values.length;
  const out = allocNaN(n);
  const p = Math.trunc(period);
  if (n === 0 || p <= 0) {
    return out;
  }

  const deque = new Int32Array(n);
  let head = 0;
  let tail = 0;
  let lastInvalidIdx = -1;

  for (let i = 0; i < n; i += 1) {
    const v = values[i];
    if (!Number.isFinite(v)) {
      head = 0;
      tail = 0;
      lastInvalidIdx = i;
      continue;
    }

    while (head < tail && values[deque[tail - 1]] >= v) {
      tail -= 1;
    }
    deque[tail] = i;
    tail += 1;

    while (head < tail && deque[head] <= i - p) {
      head += 1;
    }

    if (i >= p - 1 && i - lastInvalidIdx >= p && head < tail) {
      out[i] = values[deque[head]];
    }
  }

  return out;
}

/**
 * Bollinger Bands + bandwidth + 120-bar bandwidth floor (cancellation-safe).
 */
export function bollingerBands(
  values: Float64Array,
  period: number = 20,
  mult: number = 2
): BollingerBandsResult {
  const n = values.length;
  const mid = sma(values, period);
  const upper = allocNaN(n);
  const lower = allocNaN(n);
  const width = allocNaN(n);
  const p = Math.trunc(period);

  if (n > 0 && p > 0 && n >= p) {
    for (let i = p - 1; i < n; i += 1) {
      const m = mid[i];
      if (!Number.isFinite(m) || m === 0) {
        continue;
      }

      let sqSum = 0;
      let valid = true;
      for (let j = i - p + 1; j <= i; j += 1) {
        const v = values[j];
        if (!Number.isFinite(v)) {
          valid = false;
          break;
        }
        const diff = v - m;
        sqSum += diff * diff;
      }

      if (!valid) {
        continue;
      }

      const std = Math.sqrt(sqSum / p);
      const bandOffset = mult * std;
      upper[i] = m + bandOffset;
      lower[i] = m - bandOffset;
      width[i] = (upper[i] - lower[i]) / Math.abs(m);
    }
  }

  const widthMin120 = rollingMinDeque(width, 120);
  return { upper, mid, lower, width, widthMin120 };
}

/**
 * Keltner Channels using EMA basis and Wilder ATR envelope.
 */
export function keltnerChannels(
  frame: FeatureFrame,
  emaPeriod: number = 20,
  atrPeriod: number = 14,
  mult: number = 1.5
): KeltnerChannelsResult {
  const n = frame.length;
  const mid = ema(frame.close, emaPeriod);
  const atrSeries = atr(frame, atrPeriod);
  const upper = allocNaN(n);
  const lower = allocNaN(n);

  for (let i = 0; i < n; i += 1) {
    const m = mid[i];
    const a = atrSeries[i];
    if (Number.isFinite(m) && Number.isFinite(a)) {
      upper[i] = m + mult * a;
      lower[i] = m - mult * a;
    }
  }

  return { upper, mid, lower };
}

/**
 * TTM Squeeze detector (Bollinger inside Keltner + Donchian/EMA midline momentum).
 */
export function ttmSqueeze(
  frame: FeatureFrame,
  bbPeriod: number = 20,
  bbMult: number = 2,
  kcPeriod: number = 20,
  kcMult: number = 1.5
): TtmSqueezeResult {
  const n = frame.length;
  const squeezeOn = new Uint8Array(n);
  const momentum = allocNaN(n);

  const bb = bollingerBands(frame.close, bbPeriod, bbMult);
  const kc = keltnerChannels(frame, kcPeriod, kcPeriod, kcMult);
  const hh = rollingMaxDeque(frame.high, bbPeriod);
  const ll = rollingMinDeque(frame.low, bbPeriod);
  const closeSma = sma(frame.close, bbPeriod);

  for (let i = 0; i < n; i += 1) {
    if (
      Number.isFinite(bb.upper[i]) &&
      Number.isFinite(bb.lower[i]) &&
      Number.isFinite(kc.upper[i]) &&
      Number.isFinite(kc.lower[i])
    ) {
      squeezeOn[i] =
        bb.upper[i] < kc.upper[i] && bb.lower[i] > kc.lower[i] ? 1 : 0;
    }

    if (
      Number.isFinite(frame.close[i]) &&
      Number.isFinite(hh[i]) &&
      Number.isFinite(ll[i]) &&
      Number.isFinite(closeSma[i])
    ) {
      const midLine = (hh[i] + ll[i]) * 0.5;
      momentum[i] = frame.close[i] - (midLine + closeSma[i]) * 0.5;
    }
  }

  return { squeezeOn, momentum };
}

/**
 * Relative Strength Index (Wilder RMA on gains/losses); NaN until warmup.
 */
export function rsi(values: Float64Array, period: number = 14): Float64Array {
  const n = values.length;
  const out = allocNaN(n);
  const p = Math.trunc(period);
  if (n <= p || p <= 0) {
    return out;
  }

  let gainSum = 0;
  let lossSum = 0;
  let count = 0;
  let avgGain = 0;
  let avgLoss = 0;
  let initialized = false;
  let prevClose = values[0];

  for (let i = 1; i < n; i += 1) {
    const curr = values[i];
    if (!Number.isFinite(curr) || !Number.isFinite(prevClose)) {
      prevClose = curr;
      continue;
    }

    const diff = curr - prevClose;
    prevClose = curr;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;

    if (!initialized) {
      gainSum += gain;
      lossSum += loss;
      count += 1;
      if (count === p) {
        avgGain = gainSum / p;
        avgLoss = lossSum / p;
        initialized = true;
        if (avgLoss === 0) {
          out[i] = avgGain === 0 ? 50 : 100;
        } else {
          const rs = avgGain / avgLoss;
          out[i] = 100 - 100 / (1 + rs);
        }
      }
      continue;
    }

    avgGain = (avgGain * (p - 1) + gain) / p;
    avgLoss = (avgLoss * (p - 1) + loss) / p;

    if (avgLoss === 0) {
      out[i] = avgGain === 0 ? 50 : 100;
    } else {
      const rs = avgGain / avgLoss;
      out[i] = 100 - 100 / (1 + rs);
    }
  }

  return out;
}

/**
 * MACD line, signal EMA, and histogram.
 */
export function macd(
  values: Float64Array,
  fastPeriod: number = 12,
  slowPeriod: number = 26,
  signalPeriod: number = 9
): MacdResult {
  const n = values.length;
  const fast = ema(values, fastPeriod);
  const slow = ema(values, slowPeriod);
  const macdLine = allocNaN(n);

  for (let i = 0; i < n; i += 1) {
    if (Number.isFinite(fast[i]) && Number.isFinite(slow[i])) {
      macdLine[i] = fast[i] - slow[i];
    }
  }

  const signalLine = ema(macdLine, signalPeriod);
  const histogram = allocNaN(n);
  for (let i = 0; i < n; i += 1) {
    if (Number.isFinite(macdLine[i]) && Number.isFinite(signalLine[i])) {
      histogram[i] = macdLine[i] - signalLine[i];
    }
  }

  return { macdLine, signalLine, histogram };
}

/**
 * Directional Movement Index (+DI, -DI, ADX) using Wilder smoothing.
 */
export function adx(frame: FeatureFrame, period: number = 14): AdxResult {
  const n = frame.length;
  const pdi = allocNaN(n);
  const mdi = allocNaN(n);
  const adxOut = allocNaN(n);
  const p = Math.trunc(period);

  if (n <= p || p <= 0) {
    return { pdi, mdi, adx: adxOut };
  }

  const plusDm = allocNaN(n);
  const minusDm = allocNaN(n);
  const trArr = allocNaN(n);

  for (let i = 1; i < n; i += 1) {
    if (frame.validMask[i] === 0 || frame.validMask[i - 1] === 0) {
      continue;
    }
    const upMove = frame.high[i] - frame.high[i - 1];
    const downMove = frame.low[i - 1] - frame.low[i];

    plusDm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    trArr[i] = Number.isFinite(frame.tr[i]) ? frame.tr[i] : frame.high[i] - frame.low[i];
  }

  const smTr = rma(trArr, p);
  const smPlus = rma(plusDm, p);
  const smMinus = rma(minusDm, p);
  const dx = allocNaN(n);

  for (let i = 0; i < n; i += 1) {
    const t = smTr[i];
    if (!Number.isFinite(t) || t <= 0) {
      continue;
    }
    const plusVal = (smPlus[i] / t) * 100;
    const minusVal = (smMinus[i] / t) * 100;
    pdi[i] = plusVal;
    mdi[i] = minusVal;

    const sumDi = plusVal + minusVal;
    dx[i] = sumDi > 0 ? (Math.abs(plusVal - minusVal) / sumDi) * 100 : 0;
  }

  const adxSmoothed = rma(dx, p);
  for (let i = 0; i < n; i += 1) {
    adxOut[i] = adxSmoothed[i];
  }

  return { pdi, mdi, adx: adxOut };
}

/**
 * Supertrend direction (+1 bull / -1 bear) and trailing band line.
 */
export function supertrend(
  frame: FeatureFrame,
  period: number = 10,
  multiplier: number = 3
): SupertrendResult {
  const n = frame.length;
  const dir = new Int8Array(n);
  const line = allocNaN(n);
  const atrSeries = atr(frame, period);

  let prevUpper = NaN;
  let prevLower = NaN;
  let prevDir: -1 | 1 = 1;
  let lastValidClose = NaN;
  let hasPrev = false;

  for (let i = 0; i < n; i += 1) {
    if (frame.validMask[i] === 0 || !Number.isFinite(atrSeries[i])) {
      continue;
    }

    const currClose = frame.close[i];
    const hl2 = (frame.high[i] + frame.low[i]) * 0.5;
    const basicUpper = hl2 + multiplier * atrSeries[i];
    const basicLower = hl2 - multiplier * atrSeries[i];

    if (!hasPrev) {
      prevUpper = basicUpper;
      prevLower = basicLower;
      prevDir = currClose >= hl2 ? 1 : -1;
      hasPrev = true;
    } else {
      const upper =
        basicUpper < prevUpper || lastValidClose > prevUpper
          ? basicUpper
          : prevUpper;
      const lower =
        basicLower > prevLower || lastValidClose < prevLower
          ? basicLower
          : prevLower;

      let nextDir: -1 | 1 = prevDir;
      if (prevDir === -1 && currClose > prevUpper) {
        nextDir = 1;
      } else if (prevDir === 1 && currClose < prevLower) {
        nextDir = -1;
      }

      prevUpper = upper;
      prevLower = lower;
      prevDir = nextDir;
    }

    lastValidClose = currClose;
    dir[i] = prevDir;
    line[i] = prevDir === 1 ? prevLower : prevUpper;
  }

  return { dir, line };
}

/**
 * Percentage Rate of Change over `period` bars; NaN when baseline is non-positive.
 */
export function roc(values: Float64Array, period: number): Float64Array {
  const n = values.length;
  const out = allocNaN(n);
  const p = Math.trunc(period);
  if (n <= p || p <= 0) {
    return out;
  }

  for (let i = p; i < n; i += 1) {
    const prev = values[i - p];
    const curr = values[i];
    if (Number.isFinite(prev) && prev !== 0 && Number.isFinite(curr)) {
      out[i] = ((curr - prev) / Math.abs(prev)) * 100;
    }
  }

  return out;
}

/**
 * Volume SMA helper (`vavg`).
 */
export function vavg(frame: FeatureFrame, period: number = 20): Float64Array {
  return sma(frame.volume, period);
}

/**
 * Relative Volume (`volume / vavg`). Zero-volume bars stay NaN (no fake volume).
 */
export function rvol(frame: FeatureFrame, period: number = 20): Float64Array {
  const n = frame.length;
  const out = allocNaN(n);
  const avg = vavg(frame, period);

  for (let i = 0; i < n; i += 1) {
    const v = frame.volume[i];
    const a = avg[i];
    if (Number.isFinite(v) && v > 0 && Number.isFinite(a) && a > 0) {
      out[i] = v / a;
    }
  }

  return out;
}

/**
 * IST intraday session VWAP. Strictly skips bars with volume <= 0 (zero fake w = 1)
 * and carries the last valid session VWAP during zero-volume spot index ticks.
 */
export function sessionVwap(frame: FeatureFrame): Float64Array {
  const n = frame.length;
  const out = allocNaN(n);

  let currentDay = 0;
  let cumPv = 0;
  let cumVol = 0;
  let lastVwap = NaN;

  for (let i = 0; i < n; i += 1) {
    const dayKey = frame.istDayKeys[i];
    if (dayKey > 0 && dayKey !== currentDay) {
      currentDay = dayKey;
      cumPv = 0;
      cumVol = 0;
      lastVwap = NaN;
    }

    if (dayKey > 0 && frame.validMask[i] === 1) {
      const vol = frame.volume[i];
      const tp = frame.typicalPrice[i];
      if (Number.isFinite(vol) && vol > 0 && Number.isFinite(tp)) {
        cumPv += tp * vol;
        cumVol += vol;
        lastVwap = cumPv / cumVol;
      }
    }

    out[i] = dayKey > 0 ? lastVwap : NaN;
  }

  return out;
}

/**
 * 15-min (09:15–09:30 IST) and 30-min (09:15–09:45 IST) Opening Range levels.
 */
export function openingRange(frame: FeatureFrame): OpeningRangeResult {
  const n = frame.length;
  const or15h = allocNaN(n);
  const or15l = allocNaN(n);
  const or30h = allocNaN(n);
  const or30l = allocNaN(n);

  const openMin = IST_SESSION_CONSTANTS.MARKET_OPEN_MIN;
  const end15 = IST_SESSION_CONSTANTS.ORB_15_END_MIN;
  const end30 = IST_SESSION_CONSTANTS.ORB_30_END_MIN;

  let currentDay = 0;
  let h15 = NaN;
  let l15 = NaN;
  let h30 = NaN;
  let l30 = NaN;

  for (let i = 0; i < n; i += 1) {
    const dayKey = frame.istDayKeys[i];
    if (dayKey > 0 && dayKey !== currentDay) {
      currentDay = dayKey;
      h15 = NaN;
      l15 = NaN;
      h30 = NaN;
      l30 = NaN;
    }

    const min = frame.istMinutes[i];
    if (dayKey > 0 && frame.validMask[i] === 1 && min >= openMin) {
      if (min < end15) {
        h15 = Number.isFinite(h15) ? Math.max(h15, frame.high[i]) : frame.high[i];
        l15 = Number.isFinite(l15) ? Math.min(l15, frame.low[i]) : frame.low[i];
      }
      if (min < end30) {
        h30 = Number.isFinite(h30) ? Math.max(h30, frame.high[i]) : frame.high[i];
        l30 = Number.isFinite(l30) ? Math.min(l30, frame.low[i]) : frame.low[i];
      }
    }

    or15h[i] = dayKey > 0 ? h15 : NaN;
    or15l[i] = dayKey > 0 ? l15 : NaN;
    or30h[i] = dayKey > 0 ? h30 : NaN;
    or30l[i] = dayKey > 0 ? l30 : NaN;
  }

  return { or15h, or15l, or30h, or30l };
}

/**
 * Intraday session open, HOD, LOD, and prior-session HOD/LOD extremes.
 */
export function sessionExtremes(frame: FeatureFrame): SessionExtremesResult {
  const n = frame.length;
  const dopen = allocNaN(n);
  const hod = allocNaN(n);
  const lod = allocNaN(n);
  const hodPrev = allocNaN(n);
  const lodPrev = allocNaN(n);

  let currentDay = 0;
  let dayOpen = NaN;
  let dayHigh = NaN;
  let dayLow = NaN;
  let prevHigh = NaN;
  let prevLow = NaN;

  for (let i = 0; i < n; i += 1) {
    const dayKey = frame.istDayKeys[i];
    if (dayKey > 0 && dayKey !== currentDay) {
      if (currentDay !== 0 && Number.isFinite(dayHigh) && Number.isFinite(dayLow)) {
        prevHigh = dayHigh;
        prevLow = dayLow;
      }
      currentDay = dayKey;
      dayOpen = NaN;
      dayHigh = NaN;
      dayLow = NaN;
    }

    if (dayKey > 0 && frame.validMask[i] === 1) {
      if (!Number.isFinite(dayOpen)) {
        dayOpen = frame.open[i];
      }
      dayHigh = Number.isFinite(dayHigh) ? Math.max(dayHigh, frame.high[i]) : frame.high[i];
      dayLow = Number.isFinite(dayLow) ? Math.min(dayLow, frame.low[i]) : frame.low[i];
    }

    dopen[i] = dayKey > 0 ? dayOpen : NaN;
    hod[i] = dayKey > 0 ? dayHigh : NaN;
    lod[i] = dayKey > 0 ? dayLow : NaN;
    hodPrev[i] = dayKey > 0 ? prevHigh : NaN;
    lodPrev[i] = dayKey > 0 ? prevLow : NaN;
  }

  return { dopen, hod, lod, hodPrev, lodPrev };
}

/**
 * Previous trading day High, Low, and Close carry-forward levels.
 */
export function prevDayLevels(frame: FeatureFrame): PrevDayLevelsResult {
  const n = frame.length;
  const pdh = allocNaN(n);
  const pdl = allocNaN(n);
  const pdc = allocNaN(n);

  let currentDay = 0;
  let dayHigh = NaN;
  let dayLow = NaN;
  let dayClose = NaN;
  let prevH = NaN;
  let prevL = NaN;
  let prevC = NaN;

  for (let i = 0; i < n; i += 1) {
    const dayKey = frame.istDayKeys[i];
    if (dayKey > 0 && dayKey !== currentDay) {
      if (currentDay !== 0 && Number.isFinite(dayClose)) {
        prevH = dayHigh;
        prevL = dayLow;
        prevC = dayClose;
      }
      currentDay = dayKey;
      dayHigh = NaN;
      dayLow = NaN;
      dayClose = NaN;
    }

    if (dayKey > 0 && frame.validMask[i] === 1) {
      dayHigh = Number.isFinite(dayHigh) ? Math.max(dayHigh, frame.high[i]) : frame.high[i];
      dayLow = Number.isFinite(dayLow) ? Math.min(dayLow, frame.low[i]) : frame.low[i];
      dayClose = frame.close[i];
    }

    pdh[i] = dayKey > 0 ? prevH : NaN;
    pdl[i] = dayKey > 0 ? prevL : NaN;
    pdc[i] = dayKey > 0 ? prevC : NaN;
  }

  return { pdh, pdl, pdc };
}

/**
 * Central Pivot Range (CPR) and floor R1/S1 derived strictly from prior-day H/L/C.
 */
export function cprPivots(frame: FeatureFrame): CprPivotsResult {
  const n = frame.length;
  const pivot = allocNaN(n);
  const cprTop = allocNaN(n);
  const cprBot = allocNaN(n);
  const r1 = allocNaN(n);
  const s1 = allocNaN(n);

  const prev = prevDayLevels(frame);
  for (let i = 0; i < n; i += 1) {
    const h = prev.pdh[i];
    const l = prev.pdl[i];
    const c = prev.pdc[i];
    if (!Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) {
      continue;
    }

    const p = (h + l + c) / 3;
    const bc = (h + l) * 0.5;
    const tc = p * 2 - bc;

    pivot[i] = p;
    cprTop[i] = Math.max(bc, tc);
    cprBot[i] = Math.min(bc, tc);
    r1[i] = 2 * p - l;
    s1[i] = 2 * p - h;
  }

  return { pivot, cprTop, cprBot, r1, s1 };
}

/**
 * Causal confirmed swing highs/lows (stamped only after `rightBars` have closed).
 */
export function swingPoints(
  frame: FeatureFrame,
  leftBars: number = 3,
  rightBars: number = 3
): SwingPointsResult {
  const n = frame.length;
  const swh = allocNaN(n);
  const swl = allocNaN(n);
  const lSpan = Math.max(1, Math.trunc(leftBars));
  const rSpan = Math.max(1, Math.trunc(rightBars));

  if (n < lSpan + rSpan + 1) {
    return { swh, swl };
  }

  let lastSwh = NaN;
  let lastSwl = NaN;

  for (let i = lSpan + rSpan; i < n; i += 1) {
    const candidateIdx = i - rSpan;
    if (frame.validMask[candidateIdx] === 1) {
      const candHigh = frame.high[candidateIdx];
      const candLow = frame.low[candidateIdx];
      let isHigh = true;
      let isLow = true;

      for (let j = candidateIdx - lSpan; j <= candidateIdx + rSpan; j += 1) {
        if (j === candidateIdx) {
          continue;
        }
        if (frame.validMask[j] === 0) {
          isHigh = false;
          isLow = false;
          break;
        }
        if (frame.high[j] >= candHigh) {
          isHigh = false;
        }
        if (frame.low[j] <= candLow) {
          isLow = false;
        }
      }

      if (isHigh) {
        lastSwh = candHigh;
      }
      if (isLow) {
        lastSwl = candLow;
      }
    }

    swh[i] = lastSwh;
    swl[i] = lastSwl;
  }

  return { swh, swl };
}

/**
 * Donchian channel bands and rolling high/low windows (10, 20, 55, 252).
 */
export function donchianChannels(
  frame: FeatureFrame,
  channelPeriod: number = 20
): DonchianChannelsResult {
  const hh10 = rollingMaxDeque(frame.high, 10);
  const hh20 = rollingMaxDeque(frame.high, 20);
  const hh55 = rollingMaxDeque(frame.high, 55);
  const hh252 = rollingMaxDeque(frame.high, 252);
  const ll10 = rollingMinDeque(frame.low, 10);
  const ll20 = rollingMinDeque(frame.low, 20);

  const p = Math.trunc(channelPeriod);
  const dch = p === 20 ? hh20 : rollingMaxDeque(frame.high, p);
  const dcl = p === 20 ? ll20 : rollingMinDeque(frame.low, p);

  return { dch, dcl, hh10, hh20, hh55, hh252, ll10, ll20 };
}

/**
 * Strict upward crossover mask (`1` where `a[i-1] <= b[i-1]` and `a[i] > b[i]`).
 */
export function crossUp(a: Float64Array, b: Float64Array): Uint8Array {
  const n = Math.min(a.length, b.length);
  const out = new Uint8Array(n);
  for (let i = 1; i < n; i += 1) {
    if (
      Number.isFinite(a[i - 1]) &&
      Number.isFinite(b[i - 1]) &&
      Number.isFinite(a[i]) &&
      Number.isFinite(b[i]) &&
      a[i - 1] <= b[i - 1] &&
      a[i] > b[i]
    ) {
      out[i] = 1;
    }
  }
  return out;
}

/**
 * Strict downward crossover mask (`1` where `a[i-1] >= b[i-1]` and `a[i] < b[i]`).
 */
export function crossDown(a: Float64Array, b: Float64Array): Uint8Array {
  const n = Math.min(a.length, b.length);
  const out = new Uint8Array(n);
  for (let i = 1; i < n; i += 1) {
    if (
      Number.isFinite(a[i - 1]) &&
      Number.isFinite(b[i - 1]) &&
      Number.isFinite(a[i]) &&
      Number.isFinite(b[i]) &&
      a[i - 1] >= b[i - 1] &&
      a[i] < b[i]
    ) {
      out[i] = 1;
    }
  }
  return out;
}

/**
 * Shifts a Float64Array by `offset` bars (positive = lag/lookback, NaN-padded).
 */
export function shiftArr(values: Float64Array, offset: number): Float64Array {
  const n = values.length;
  const out = allocNaN(n);
  const lag = Math.trunc(offset);
  if (n === 0 || lag === 0) {
    out.set(values);
    return out;
  }

  if (lag > 0) {
    if (lag < n) {
      out.set(values.subarray(0, n - lag), lag);
    }
    return out;
  }

  const lead = -lag;
  if (lead < n) {
    out.set(values.subarray(lead, n), 0);
  }
  return out;
}

/**
 * O(1) live-tick EMA state updater with explicit caller-owned state.
 */
export function updateEmaTick(
  state: EmaTickState,
  price: number
): EmaTickState {
  if (!Number.isFinite(price)) {
    return state;
  }

  const period = Math.max(1, Math.trunc(state.period));
  if (!state.initialized) {
    const count = state.count + 1;
    const sum = state.sum + price;
    if (count >= period) {
      const value = sum / period;
      return { period, value, count, sum, initialized: true };
    }
    return { period, value: NaN, count, sum, initialized: false };
  }

  const k = 2 / (period + 1);
  const value = (price - state.value) * k + state.value;
  return {
    period,
    value,
    count: state.count + 1,
    sum: state.sum + price,
    initialized: true,
  };
}

/**
 * O(1) live-tick Wilder RSI state updater.
 */
export function updateRsiTick(
  state: RsiTickState,
  closePrice: number
): RsiTickState {
  if (!Number.isFinite(closePrice)) {
    return state;
  }

  const period = Math.max(1, Math.trunc(state.period));
  if (!Number.isFinite(state.prevClose)) {
    return { ...state, prevClose: closePrice };
  }

  const diff = closePrice - state.prevClose;
  const gain = diff > 0 ? diff : 0;
  const loss = diff < 0 ? -diff : 0;

  if (!state.initialized) {
    const count = state.count + 1;
    const avgGain = state.avgGain + gain;
    const avgLoss = state.avgLoss + loss;
    if (count >= period) {
      const g = avgGain / period;
      const l = avgLoss / period;
      const val = l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l);
      return {
        period,
        avgGain: g,
        avgLoss: l,
        prevClose: closePrice,
        count,
        value: val,
        initialized: true,
      };
    }
    return {
      period,
      avgGain,
      avgLoss,
      prevClose: closePrice,
      count,
      value: NaN,
      initialized: false,
    };
  }

  const g = (state.avgGain * (period - 1) + gain) / period;
  const l = (state.avgLoss * (period - 1) + loss) / period;
  const val = l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l);

  return {
    period,
    avgGain: g,
    avgLoss: l,
    prevClose: closePrice,
    count: state.count + 1,
    value: val,
    initialized: true,
  };
}

/**
 * O(1) live-tick Wilder ATR state updater.
 */
export function updateAtrTick(
  state: AtrTickState,
  highPrice: number,
  lowPrice: number,
  closePrice: number
): AtrTickState {
  if (
    !isFinitePos(highPrice) ||
    !isFinitePos(lowPrice) ||
    !isFinitePos(closePrice) ||
    highPrice < lowPrice
  ) {
    return state;
  }

  const period = Math.max(1, Math.trunc(state.period));
  const trVal = Number.isFinite(state.prevClose)
    ? Math.max(
        highPrice - lowPrice,
        Math.abs(highPrice - state.prevClose),
        Math.abs(lowPrice - state.prevClose)
      )
    : highPrice - lowPrice;

  if (!state.initialized) {
    const count = state.count + 1;
    const sumTr = state.sumTr + trVal;
    if (count >= period) {
      const nextAtr = sumTr / period;
      return {
        period,
        atr: nextAtr,
        prevClose: closePrice,
        count,
        sumTr,
        initialized: true,
      };
    }
    return {
      period,
      atr: NaN,
      prevClose: closePrice,
      count,
      sumTr,
      initialized: false,
    };
  }

  const nextAtr = (state.atr * (period - 1) + trVal) / period;
  return {
    period,
    atr: nextAtr,
    prevClose: closePrice,
    count: state.count + 1,
    sumTr: state.sumTr + trVal,
    initialized: true,
  };
}

/**
 * O(1) live-tick IST session VWAP updater (ignores zero-volume spot ticks).
 */
export function updateVwapTick(
  state: VwapTickState,
  timestampMs: number,
  typicalPrice: number,
  volume: number
): VwapTickState {
  if (!Number.isFinite(timestampMs)) {
    return state;
  }

  const dayKey = toIstDayKey(timestampMs, IST_SESSION_CONSTANTS.OFFSET_MS);
  if (dayKey === 0) {
    return state;
  }

  const reset = dayKey !== state.dayKey;
  const basePv = reset ? 0 : state.cumPv;
  const baseVol = reset ? 0 : state.cumVol;
  const baseVwap = reset ? NaN : state.vwap;

  if (
    !Number.isFinite(typicalPrice) ||
    !Number.isFinite(volume) ||
    volume <= 0
  ) {
    return {
      dayKey,
      cumPv: basePv,
      cumVol: baseVol,
      vwap: baseVwap,
    };
  }

  const cumPv = basePv + typicalPrice * volume;
  const cumVol = baseVol + volume;
  return {
    dayKey,
    cumPv,
    cumVol,
    vwap: cumPv / cumVol,
  };
}
