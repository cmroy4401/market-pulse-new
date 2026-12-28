// src/STRATEGIES_LIB/CORE/CANDLE_PATTERNS.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/CORE/CANDLE_PATTERNS.ts — STEP 03 (FILE 03/90)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Pure symmetric candlestick geometry detectors, Heikin-Ashi transforms,
 *   NR7 / inside-bar compression masks, and zero-copy `Uint8Array` batch
 *   bundles over `FeatureFrame`. Zero indicators, zero UI, zero fake data.
 *
 * INPUTS:
 *   - `FeatureFrame` (from `CORE/FEATURE_BUILDER.ts` #01)
 *   - Optional `Float64Array` ATR series & `CandlePatternConfigPatch`
 *
 * EXPORTS:
 *   - Types: CandlePatternConfig, CandlePatternConfigPatch, HeikinAshiResult,
 *     CandlePatternFrame
 *   - Constants: DEFAULT_CANDLE_PATTERN_CONFIG
 *   - Detectors: bullEngulf, bearEngulf, hammer, shootingStar, insideBar,
 *     nr7, marubozuBull, marubozuBear, threeWhiteSoldiers, threeBlackCrows,
 *     morningStar, eveningStar, heikinAshi, computeCandlePatternFrame
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless functions).
 *
 * CONNECTED MODULES:
 *   - Upstream: `CORE/FEATURE_BUILDER.ts` (#01), `CORE/INCREMENTAL_INDICATORS.ts` (#02)
 *   - Downstream: `INTRADAY/CANDLE/` (#57–#62), `SWING/PULLBACK/` (#77–#88),
 *     `CORE/BACKTESTER.ts` (#04), `CORE/STRATEGY_SELECTOR.ts` (#08)
 * ============================================================================
 */

import type { FeatureFrame } from "./FEATURE_BUILDER";

/** Threshold configuration for symmetric candlestick geometry detectors. */
export interface CandlePatternConfig {
  readonly respectSessionBreaks: boolean;
  readonly pinbarBodyMaxRatio: number;
  readonly pinbarWickMinMultiplier: number;
  readonly pinbarOppositeWickMaxRatio: number;
  readonly marubozuBodyMinRatio: number;
  readonly marubozuWickMaxRatio: number;
  readonly soldierBodyMinRatio: number;
  readonly soldierCloseZoneRatio: number;
  readonly starDojiBodyMaxRatio: number;
  readonly starPenetrationRatio: number;
  readonly nr7Lookback: number;
  readonly haNoWickEpsRatio: number;
  readonly minAtrRangeRatio: number;
}

/** Optional partial overrides for `CandlePatternConfig`. */
export interface CandlePatternConfigPatch {
  readonly respectSessionBreaks?: boolean;
  readonly pinbarBodyMaxRatio?: number;
  readonly pinbarWickMinMultiplier?: number;
  readonly pinbarOppositeWickMaxRatio?: number;
  readonly marubozuBodyMinRatio?: number;
  readonly marubozuWickMaxRatio?: number;
  readonly soldierBodyMinRatio?: number;
  readonly soldierCloseZoneRatio?: number;
  readonly starDojiBodyMaxRatio?: number;
  readonly starPenetrationRatio?: number;
  readonly nr7Lookback?: number;
  readonly haNoWickEpsRatio?: number;
  readonly minAtrRangeRatio?: number;
}

/** Heikin-Ashi OHLC buffers and directional/impulse masks. */
export interface HeikinAshiResult {
  readonly haOpen: Float64Array;
  readonly haHigh: Float64Array;
  readonly haLow: Float64Array;
  readonly haClose: Float64Array;
  readonly haBull: Uint8Array;
  readonly haBear: Uint8Array;
  readonly haNoWickBull: Uint8Array;
  readonly haNoWickBear: Uint8Array;
}

/** Columnar `Uint8Array` pattern bundle for strategy & backtester lookups. */
export interface CandlePatternFrame {
  readonly length: number;
  readonly bullEngulf: Uint8Array;
  readonly bearEngulf: Uint8Array;
  readonly hammer: Uint8Array;
  readonly shootingStar: Uint8Array;
  readonly insideBar: Uint8Array;
  readonly nr7: Uint8Array;
  readonly marubozuBull: Uint8Array;
  readonly marubozuBear: Uint8Array;
  readonly threeWhiteSoldiers: Uint8Array;
  readonly threeBlackCrows: Uint8Array;
  readonly morningStar: Uint8Array;
  readonly eveningStar: Uint8Array;
  readonly heikinAshi: HeikinAshiResult;
}

/** Default Option A/A institutional thresholds tuned for NSE/BSE spot & F&O. */
export const DEFAULT_CANDLE_PATTERN_CONFIG: CandlePatternConfig = Object.freeze({
  respectSessionBreaks: true,
  pinbarBodyMaxRatio: 0.35,
  pinbarWickMinMultiplier: 2.0,
  pinbarOppositeWickMaxRatio: 0.2,
  marubozuBodyMinRatio: 0.85,
  marubozuWickMaxRatio: 0.08,
  soldierBodyMinRatio: 0.55,
  soldierCloseZoneRatio: 0.22,
  starDojiBodyMaxRatio: 0.3,
  starPenetrationRatio: 0.5,
  nr7Lookback: 6,
  haNoWickEpsRatio: 0.0005,
  minAtrRangeRatio: 0,
});

function finitePosRatio(
  patchVal: number | undefined,
  fallback: number,
  maxExclusive?: number
): number {
  if (patchVal === undefined || !Number.isFinite(patchVal) || patchVal <= 0) {
    return fallback;
  }
  if (maxExclusive !== undefined && patchVal >= maxExclusive) {
    return fallback;
  }
  return patchVal;
}

function finiteNonNegRatio(
  patchVal: number | undefined,
  fallback: number,
  maxExclusive?: number
): number {
  if (patchVal === undefined || !Number.isFinite(patchVal) || patchVal < 0) {
    return fallback;
  }
  if (maxExclusive !== undefined && patchVal >= maxExclusive) {
    return fallback;
  }
  return patchVal;
}

function resolvePatternConfig(
  patch?: CandlePatternConfigPatch
): CandlePatternConfig {
  if (!patch) {
    return DEFAULT_CANDLE_PATTERN_CONFIG;
  }

  const d = DEFAULT_CANDLE_PATTERN_CONFIG;
  return Object.freeze({
    respectSessionBreaks:
      patch.respectSessionBreaks !== undefined
        ? patch.respectSessionBreaks
        : d.respectSessionBreaks,
    pinbarBodyMaxRatio: finitePosRatio(
      patch.pinbarBodyMaxRatio,
      d.pinbarBodyMaxRatio,
      1
    ),
    pinbarWickMinMultiplier: finitePosRatio(
      patch.pinbarWickMinMultiplier,
      d.pinbarWickMinMultiplier
    ),
    pinbarOppositeWickMaxRatio: finiteNonNegRatio(
      patch.pinbarOppositeWickMaxRatio,
      d.pinbarOppositeWickMaxRatio,
      1
    ),
    marubozuBodyMinRatio: finitePosRatio(
      patch.marubozuBodyMinRatio,
      d.marubozuBodyMinRatio,
      1
    ),
    marubozuWickMaxRatio: finiteNonNegRatio(
      patch.marubozuWickMaxRatio,
      d.marubozuWickMaxRatio,
      1
    ),
    soldierBodyMinRatio: finitePosRatio(
      patch.soldierBodyMinRatio,
      d.soldierBodyMinRatio,
      1
    ),
    soldierCloseZoneRatio: finiteNonNegRatio(
      patch.soldierCloseZoneRatio,
      d.soldierCloseZoneRatio,
      1
    ),
    starDojiBodyMaxRatio: finitePosRatio(
      patch.starDojiBodyMaxRatio,
      d.starDojiBodyMaxRatio,
      1
    ),
    starPenetrationRatio: finitePosRatio(
      patch.starPenetrationRatio,
      d.starPenetrationRatio,
      1
    ),
    nr7Lookback:
      patch.nr7Lookback !== undefined &&
      Number.isFinite(patch.nr7Lookback) &&
      patch.nr7Lookback >= 1
        ? Math.trunc(patch.nr7Lookback)
        : d.nr7Lookback,
    haNoWickEpsRatio:
      patch.haNoWickEpsRatio !== undefined &&
      Number.isFinite(patch.haNoWickEpsRatio) &&
      patch.haNoWickEpsRatio >= 0
        ? patch.haNoWickEpsRatio
        : d.haNoWickEpsRatio,
    minAtrRangeRatio:
      patch.minAtrRangeRatio !== undefined &&
      Number.isFinite(patch.minAtrRangeRatio) &&
      patch.minAtrRangeRatio >= 0
        ? patch.minAtrRangeRatio
        : d.minAtrRangeRatio,
  });
}

function isBarValid(frame: FeatureFrame, idx: number): boolean {
  if (idx < 0 || idx >= frame.length) return false;
  if (frame.validMask[idx] !== 1) return false;
  const h = frame.high[idx];
  const l = frame.low[idx];
  const o = frame.open[idx];
  const c = frame.close[idx];
  return (
    Number.isFinite(h) &&
    Number.isFinite(l) &&
    Number.isFinite(o) &&
    Number.isFinite(c) &&
    h > l
  );
}

function passesAtrFloor(
  frame: FeatureFrame,
  idx: number,
  atrSeries: Float64Array | undefined,
  ratio: number
): boolean {
  if (ratio <= 0 || !atrSeries) return true;
  if (idx >= atrSeries.length) return false;
  const a = atrSeries[idx];
  if (!Number.isFinite(a) || a <= 0) return false;
  const range = frame.high[idx] - frame.low[idx];
  return range >= a * ratio;
}

function sameSessionSpan(
  frame: FeatureFrame,
  startIdx: number,
  endIdx: number,
  respectSessionBreaks: boolean
): boolean {
  if (!respectSessionBreaks) return true;
  for (let i = startIdx + 1; i <= endIdx; i += 1) {
    if (frame.sessionBreakMask[i] === 1) {
      return false;
    }
  }
  return true;
}

/** Symmetric bullish engulfing mask (`1` where current green bar engulfs prior red bar). */
export function bullEngulf(
  frame: FeatureFrame,
  atrSeries?: Float64Array,
  configPatch?: CandlePatternConfigPatch
): Uint8Array {
  const n = frame.length;
  const out = new Uint8Array(n);
  if (n < 2) return out;

  const cfg = resolvePatternConfig(configPatch);
  for (let i = 1; i < n; i += 1) {
    if (!isBarValid(frame, i - 1) || !isBarValid(frame, i)) continue;
    if (!sameSessionSpan(frame, i - 1, i, cfg.respectSessionBreaks)) continue;
    if (!passesAtrFloor(frame, i, atrSeries, cfg.minAtrRangeRatio)) continue;

    const prevO = frame.open[i - 1];
    const prevC = frame.close[i - 1];
    const currO = frame.open[i];
    const currC = frame.close[i];

    if (prevC < prevO && currC > currO && currO <= prevC && currC >= prevO) {
      out[i] = 1;
    }
  }
  return out;
}

/** Symmetric bearish engulfing mask (`1` where current red bar engulfs prior green bar). */
export function bearEngulf(
  frame: FeatureFrame,
  atrSeries?: Float64Array,
  configPatch?: CandlePatternConfigPatch
): Uint8Array {
  const n = frame.length;
  const out = new Uint8Array(n);
  if (n < 2) return out;

  const cfg = resolvePatternConfig(configPatch);
  for (let i = 1; i < n; i += 1) {
    if (!isBarValid(frame, i - 1) || !isBarValid(frame, i)) continue;
    if (!sameSessionSpan(frame, i - 1, i, cfg.respectSessionBreaks)) continue;
    if (!passesAtrFloor(frame, i, atrSeries, cfg.minAtrRangeRatio)) continue;

    const prevO = frame.open[i - 1];
    const prevC = frame.close[i - 1];
    const currO = frame.open[i];
    const currC = frame.close[i];

    if (prevC > prevO && currC < currO && currO >= prevC && currC <= prevO) {
      out[i] = 1;
    }
  }
  return out;
}

/** Bullish hammer / lower-wick rejection pinbar mask. */
export function hammer(
  frame: FeatureFrame,
  atrSeries?: Float64Array,
  configPatch?: CandlePatternConfigPatch
): Uint8Array {
  const n = frame.length;
  const out = new Uint8Array(n);
  const cfg = resolvePatternConfig(configPatch);

  for (let i = 0; i < n; i += 1) {
    if (!isBarValid(frame, i)) continue;
    if (!passesAtrFloor(frame, i, atrSeries, cfg.minAtrRangeRatio)) continue;

    const o = frame.open[i];
    const h = frame.high[i];
    const l = frame.low[i];
    const c = frame.close[i];
    const range = h - l;
    const body = Math.abs(c - o);
    const bodyTop = o > c ? o : c;
    const bodyBot = o < c ? o : c;
    const lowerWick = bodyBot - l;
    const upperWick = h - bodyTop;

    if (
      body > 0 &&
      body / range <= cfg.pinbarBodyMaxRatio &&
      lowerWick >= body * cfg.pinbarWickMinMultiplier &&
      upperWick <= range * cfg.pinbarOppositeWickMaxRatio
    ) {
      out[i] = 1;
    }
  }
  return out;
}

/** Bearish shooting star / upper-wick rejection pinbar mask. */
export function shootingStar(
  frame: FeatureFrame,
  atrSeries?: Float64Array,
  configPatch?: CandlePatternConfigPatch
): Uint8Array {
  const n = frame.length;
  const out = new Uint8Array(n);
  const cfg = resolvePatternConfig(configPatch);

  for (let i = 0; i < n; i += 1) {
    if (!isBarValid(frame, i)) continue;
    if (!passesAtrFloor(frame, i, atrSeries, cfg.minAtrRangeRatio)) continue;

    const o = frame.open[i];
    const h = frame.high[i];
    const l = frame.low[i];
    const c = frame.close[i];
    const range = h - l;
    const body = Math.abs(c - o);
    const bodyTop = o > c ? o : c;
    const bodyBot = o < c ? o : c;
    const upperWick = h - bodyTop;
    const lowerWick = bodyBot - l;

    if (
      body > 0 &&
      body / range <= cfg.pinbarBodyMaxRatio &&
      upperWick >= body * cfg.pinbarWickMinMultiplier &&
      lowerWick <= range * cfg.pinbarOppositeWickMaxRatio
    ) {
      out[i] = 1;
    }
  }
  return out;
}

/** Inside-bar mask (`high[i] <= high[i-1]` and `low[i] >= low[i-1]`). */
export function insideBar(
  frame: FeatureFrame,
  configPatch?: CandlePatternConfigPatch
): Uint8Array {
  const n = frame.length;
  const out = new Uint8Array(n);
  if (n < 2) return out;

  const cfg = resolvePatternConfig(configPatch);
  for (let i = 1; i < n; i += 1) {
    if (!isBarValid(frame, i - 1) || !isBarValid(frame, i)) continue;
    if (!sameSessionSpan(frame, i - 1, i, cfg.respectSessionBreaks)) continue;

    if (
      frame.high[i] <= frame.high[i - 1] &&
      frame.low[i] >= frame.low[i - 1]
    ) {
      out[i] = 1;
    }
  }
  return out;
}

/** NR7 narrowest-range compression mask using O(n)-amortized monotonic deque. */
export function nr7(
  frame: FeatureFrame,
  configPatch?: CandlePatternConfigPatch
): Uint8Array {
  const n = frame.length;
  const out = new Uint8Array(n);
  const cfg = resolvePatternConfig(configPatch);
  const lookback = cfg.nr7Lookback;
  if (n <= lookback) return out;

  const ranges = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    ranges[i] = isBarValid(frame, i) ? frame.high[i] - frame.low[i] : NaN;
  }

  const deque = new Int32Array(n);
  let head = 0;
  let tail = 0;
  let lastInvalidIdx = -1;
  let lastSessionBreakIdx = -1;

  for (let i = 0; i < n; i += 1) {
    if (cfg.respectSessionBreaks && frame.sessionBreakMask[i] === 1) {
      head = 0;
      tail = 0;
      lastSessionBreakIdx = i;
    }

    const currR = ranges[i];
    if (!Number.isFinite(currR) || currR <= 0) {
      head = 0;
      tail = 0;
      lastInvalidIdx = i;
      continue;
    }

    while (head < tail && deque[head] < i - lookback) {
      head += 1;
    }

    const hasFullWindow =
      i >= lookback &&
      i - lastInvalidIdx > lookback &&
      (!cfg.respectSessionBreaks ||
        lastSessionBreakIdx < 0 ||
        i - lastSessionBreakIdx >= lookback);

    if (hasFullWindow && head < tail && currR < ranges[deque[head]]) {
      out[i] = 1;
    }

    while (head < tail && ranges[deque[tail - 1]] >= currR) {
      tail -= 1;
    }
    deque[tail] = i;
    tail += 1;
  }

  return out;
}
/** Bullish Marubozu impulse bar mask. */
export function marubozuBull(
  frame: FeatureFrame,
  atrSeries?: Float64Array,
  configPatch?: CandlePatternConfigPatch
): Uint8Array {
  const n = frame.length;
  const out = new Uint8Array(n);
  const cfg = resolvePatternConfig(configPatch);

  for (let i = 0; i < n; i += 1) {
    if (!isBarValid(frame, i)) continue;
    if (!passesAtrFloor(frame, i, atrSeries, cfg.minAtrRangeRatio)) continue;

    const o = frame.open[i];
    const h = frame.high[i];
    const l = frame.low[i];
    const c = frame.close[i];
    const range = h - l;
    const body = c - o;

    if (
      body > 0 &&
      body / range >= cfg.marubozuBodyMinRatio &&
      (h - c) / range <= cfg.marubozuWickMaxRatio &&
      (o - l) / range <= cfg.marubozuWickMaxRatio
    ) {
      out[i] = 1;
    }
  }
  return out;
}

/** Bearish Marubozu impulse bar mask. */
export function marubozuBear(
  frame: FeatureFrame,
  atrSeries?: Float64Array,
  configPatch?: CandlePatternConfigPatch
): Uint8Array {
  const n = frame.length;
  const out = new Uint8Array(n);
  const cfg = resolvePatternConfig(configPatch);

  for (let i = 0; i < n; i += 1) {
    if (!isBarValid(frame, i)) continue;
    if (!passesAtrFloor(frame, i, atrSeries, cfg.minAtrRangeRatio)) continue;

    const o = frame.open[i];
    const h = frame.high[i];
    const l = frame.low[i];
    const c = frame.close[i];
    const range = h - l;
    const body = o - c;

    if (
      body > 0 &&
      body / range >= cfg.marubozuBodyMinRatio &&
      (h - o) / range <= cfg.marubozuWickMaxRatio &&
      (c - l) / range <= cfg.marubozuWickMaxRatio
    ) {
      out[i] = 1;
    }
  }
  return out;
}

/** Three White Soldiers symmetric bullish 3-bar continuation mask. */
export function threeWhiteSoldiers(
  frame: FeatureFrame,
  atrSeries?: Float64Array,
  configPatch?: CandlePatternConfigPatch
): Uint8Array {
  const n = frame.length;
  const out = new Uint8Array(n);
  if (n < 3) return out;

  const cfg = resolvePatternConfig(configPatch);
  for (let i = 2; i < n; i += 1) {
    if (
      !isBarValid(frame, i - 2) ||
      !isBarValid(frame, i - 1) ||
      !isBarValid(frame, i)
    ) {
      continue;
    }
    if (!sameSessionSpan(frame, i - 2, i, cfg.respectSessionBreaks)) continue;
    if (!passesAtrFloor(frame, i, atrSeries, cfg.minAtrRangeRatio)) continue;

    let ok = true;
    for (let k = i - 2; k <= i; k += 1) {
      const o = frame.open[k];
      const h = frame.high[k];
      const l = frame.low[k];
      const c = frame.close[k];
      const range = h - l;
      if (
        c <= o ||
        (c - o) / range < cfg.soldierBodyMinRatio ||
        (h - c) / range > cfg.soldierCloseZoneRatio
      ) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;

    if (
      frame.close[i - 1] > frame.close[i - 2] &&
      frame.close[i] > frame.close[i - 1] &&
      frame.open[i - 1] >= frame.open[i - 2] &&
      frame.open[i - 1] <= frame.close[i - 2] &&
      frame.open[i] >= frame.open[i - 1] &&
      frame.open[i] <= frame.close[i - 1]
    ) {
      out[i] = 1;
    }
  }
  return out;
}

/** Three Black Crows symmetric bearish 3-bar continuation mask. */
export function threeBlackCrows(
  frame: FeatureFrame,
  atrSeries?: Float64Array,
  configPatch?: CandlePatternConfigPatch
): Uint8Array {
  const n = frame.length;
  const out = new Uint8Array(n);
  if (n < 3) return out;

  const cfg = resolvePatternConfig(configPatch);
  for (let i = 2; i < n; i += 1) {
    if (
      !isBarValid(frame, i - 2) ||
      !isBarValid(frame, i - 1) ||
      !isBarValid(frame, i)
    ) {
      continue;
    }
    if (!sameSessionSpan(frame, i - 2, i, cfg.respectSessionBreaks)) continue;
    if (!passesAtrFloor(frame, i, atrSeries, cfg.minAtrRangeRatio)) continue;

    let ok = true;
    for (let k = i - 2; k <= i; k += 1) {
      const o = frame.open[k];
      const h = frame.high[k];
      const l = frame.low[k];
      const c = frame.close[k];
      const range = h - l;
      if (
        c >= o ||
        (o - c) / range < cfg.soldierBodyMinRatio ||
        (c - l) / range > cfg.soldierCloseZoneRatio
      ) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;

    if (
      frame.close[i - 1] < frame.close[i - 2] &&
      frame.close[i] < frame.close[i - 1] &&
      frame.open[i - 1] <= frame.open[i - 2] &&
      frame.open[i - 1] >= frame.close[i - 2] &&
      frame.open[i] <= frame.open[i - 1] &&
      frame.open[i] >= frame.close[i - 1]
    ) {
      out[i] = 1;
    }
  }
  return out;
}

/** Morning Star 3-bar bullish reversal with midpoint penetration gate. */
export function morningStar(
  frame: FeatureFrame,
  configPatch?: CandlePatternConfigPatch
): Uint8Array {
  const n = frame.length;
  const out = new Uint8Array(n);
  if (n < 3) return out;

  const cfg = resolvePatternConfig(configPatch);
  for (let i = 2; i < n; i += 1) {
    if (
      !isBarValid(frame, i - 2) ||
      !isBarValid(frame, i - 1) ||
      !isBarValid(frame, i)
    ) {
      continue;
    }
    if (!sameSessionSpan(frame, i - 2, i, cfg.respectSessionBreaks)) continue;

    const o1 = frame.open[i - 2];
    const c1 = frame.close[i - 2];
    const r1 = frame.high[i - 2] - frame.low[i - 2];
    const body1 = o1 - c1;

    const r2 = frame.high[i - 1] - frame.low[i - 1];
    const body2 = Math.abs(frame.close[i - 1] - frame.open[i - 1]);
    const top2 = Math.max(frame.open[i - 1], frame.close[i - 1]);

    const o3 = frame.open[i];
    const c3 = frame.close[i];
    const body3 = c3 - o3;

    const midpoint1 = c1 + body1 * cfg.starPenetrationRatio;
    if (
      body1 > 0 &&
      body1 / r1 >= cfg.soldierBodyMinRatio &&
      body2 / r2 <= cfg.starDojiBodyMaxRatio &&
      top2 <= c1 &&
      body3 > 0 &&
      c3 >= midpoint1
    ) {
      out[i] = 1;
    }
  }
  return out;
}

/** Evening Star 3-bar bearish reversal with midpoint penetration gate. */
export function eveningStar(
  frame: FeatureFrame,
  configPatch?: CandlePatternConfigPatch
): Uint8Array {
  const n = frame.length;
  const out = new Uint8Array(n);
  if (n < 3) return out;

  const cfg = resolvePatternConfig(configPatch);
  for (let i = 2; i < n; i += 1) {
    if (
      !isBarValid(frame, i - 2) ||
      !isBarValid(frame, i - 1) ||
      !isBarValid(frame, i)
    ) {
      continue;
    }
    if (!sameSessionSpan(frame, i - 2, i, cfg.respectSessionBreaks)) continue;

    const o1 = frame.open[i - 2];
    const c1 = frame.close[i - 2];
    const r1 = frame.high[i - 2] - frame.low[i - 2];
    const body1 = c1 - o1;

    const r2 = frame.high[i - 1] - frame.low[i - 1];
    const body2 = Math.abs(frame.close[i - 1] - frame.open[i - 1]);
    const bot2 = Math.min(frame.open[i - 1], frame.close[i - 1]);

    const o3 = frame.open[i];
    const c3 = frame.close[i];
    const body3 = o3 - c3;

    const midpoint1 = c1 - body1 * cfg.starPenetrationRatio;
    if (
      body1 > 0 &&
      body1 / r1 >= cfg.soldierBodyMinRatio &&
      body2 / r2 <= cfg.starDojiBodyMaxRatio &&
      bot2 >= c1 &&
      body3 > 0 &&
      c3 <= midpoint1
    ) {
      out[i] = 1;
    }
  }
  return out;
}

/** Causal Heikin-Ashi OHLC transform and bullish/bearish no-wick masks. */
export function heikinAshi(
  frame: FeatureFrame,
  configPatch?: CandlePatternConfigPatch
): HeikinAshiResult {
  const n = frame.length;
  const haOpen = new Float64Array(n);
  const haHigh = new Float64Array(n);
  const haLow = new Float64Array(n);
  const haClose = new Float64Array(n);
  const haBull = new Uint8Array(n);
  const haBear = new Uint8Array(n);
  const haNoWickBull = new Uint8Array(n);
  const haNoWickBear = new Uint8Array(n);

  haOpen.fill(NaN);
  haHigh.fill(NaN);
  haLow.fill(NaN);
  haClose.fill(NaN);

  if (n === 0) {
    return {
      haOpen,
      haHigh,
      haLow,
      haClose,
      haBull,
      haBear,
      haNoWickBull,
      haNoWickBear,
    };
  }

  const cfg = resolvePatternConfig(configPatch);
  let prevOpen = NaN;
  let prevClose = NaN;
  let seeded = false;

  for (let i = 0; i < n; i += 1) {
    if (
      frame.validMask[i] !== 1 ||
      !Number.isFinite(frame.open[i]) ||
      !Number.isFinite(frame.high[i]) ||
      !Number.isFinite(frame.low[i]) ||
      !Number.isFinite(frame.close[i]) ||
      frame.high[i] < frame.low[i]
    ) {
      continue;
    }

    const o = frame.open[i];
    const h = frame.high[i];
    const l = frame.low[i];
    const c = frame.close[i];
    const hc = (o + h + l + c) * 0.25;

    let ho: number;
    if (!seeded) {
      ho = (o + c) * 0.5;
      seeded = true;
    } else {
      ho = (prevOpen + prevClose) * 0.5;
    }

    const hh = Math.max(h, ho, hc);
    const hl = Math.min(l, ho, hc);

    haOpen[i] = ho;
    haHigh[i] = hh;
    haLow[i] = hl;
    haClose[i] = hc;

    const tol = Math.max(1e-9, hc * cfg.haNoWickEpsRatio);
    if (hc > ho) {
      haBull[i] = 1;
      if (Math.abs(hl - ho) <= tol) {
        haNoWickBull[i] = 1;
      }
    } else if (hc < ho) {
      haBear[i] = 1;
      if (Math.abs(hh - ho) <= tol) {
        haNoWickBear[i] = 1;
      }
    }

    prevOpen = ho;
    prevClose = hc;
  }

  return {
    haOpen,
    haHigh,
    haLow,
    haClose,
    haBull,
    haBear,
    haNoWickBull,
    haNoWickBear,
  };
}

/** Single-pass columnar pattern bundle for strategies and backtester lookups. */
export function computeCandlePatternFrame(
  frame: FeatureFrame,
  atrSeries?: Float64Array,
  configPatch?: CandlePatternConfigPatch
): CandlePatternFrame {
  return Object.freeze({
    length: frame.length,
    bullEngulf: bullEngulf(frame, atrSeries, configPatch),
    bearEngulf: bearEngulf(frame, atrSeries, configPatch),
    hammer: hammer(frame, atrSeries, configPatch),
    shootingStar: shootingStar(frame, atrSeries, configPatch),
    insideBar: insideBar(frame, configPatch),
    nr7: nr7(frame, configPatch),
    marubozuBull: marubozuBull(frame, atrSeries, configPatch),
    marubozuBear: marubozuBear(frame, atrSeries, configPatch),
    threeWhiteSoldiers: threeWhiteSoldiers(frame, atrSeries, configPatch),
    threeBlackCrows: threeBlackCrows(frame, atrSeries, configPatch),
    morningStar: morningStar(frame, configPatch),
    eveningStar: eveningStar(frame, configPatch),
    heikinAshi: heikinAshi(frame, configPatch),
  });
}
