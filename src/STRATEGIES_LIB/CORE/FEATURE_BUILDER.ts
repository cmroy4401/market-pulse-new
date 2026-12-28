// src/STRATEGIES_LIB/CORE/FEATURE_BUILDER.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/CORE/FEATURE_BUILDER.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Foundation columnar TypedArray FeatureFrame builder, IST (+05:30) session
 *   segmentation, zero-copy Walk-Forward slicing, positive-anchor candle
 *   mirroring, structural R:R gate, and compile-time Overlay vs Signal locks.
 *   Contains ZERO indicators and ZERO candlestick pattern logic.
 *
 * INPUTS:
 *   - Raw OhlcCandle series (from DATA_HUB candle caches / APIs)
 *   - Optional FeatureFrameConfigPatch overrides
 *
 * EXPORTS:
 *   - Types: TradeSide, MarketRegime, StrategyCategory, StructuralOverlayType,
 *     OverlayDataValue, OverlayDataRecord, SignalMetaRecord, OhlcCandle,
 *     TargetLevel, StructuralOverlayPayload, BoxEligibleSignal,
 *     StrategyNeutralResult, StrategyEvaluationResult, FeatureFrameConfig,
 *     FeatureFrameConfigPatch, FeatureFrameInput, FeatureFrame, StrategyContext,
 *     IstSessionConstants
 *   - Constants: DEFAULT_FEATURE_CONFIG, IST_SESSION_CONSTANTS
 *   - Pure Functions: toIstDayKey, toIstMinuteOfDay, buildFeatureFrame,
 *     sliceFeatureFrame, mirrorCandles, hasValidStructuralRR
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, side-effect-free module).
 *
 * CONNECTED MODULES:
 *   - Downstream consumers: CORE/INCREMENTAL_INDICATORS.ts (#02),
 *     CORE/CANDLE_PATTERNS.ts (#03), CORE/BACKTESTER.ts (#04),
 *     CORE/RESEARCH_NOTE.ts (#06), CORE/STRATEGY_REGISTRY.ts (#07),
 *     CORE/STRATEGY_SELECTOR.ts (#08), DEALER_GEX_DRIFT (#10–#14),
 *     VOLUME_PROFILE_ENGINE (#15–#20), MARKET_PROFILE_TPO (#21–#27),
 *     INTRADAY (#28–#63), SWING (#64–#89).
 * ============================================================================
 */

/** Directional side for box-eligible trade setups (symmetric CE/PE support). */
export type TradeSide = "LONG" | "SHORT";

/** Canonical market regime classification consumed by strategy selectors. */
export type MarketRegime =
  | "TRENDING_UP"
  | "TRENDING_DOWN"
  | "RANGING"
  | "VOLATILE_EXPANSION"
  | "VOLATILE_COMPRESSION"
  | "UNKNOWN";

/** High-level module category across STRATEGIES_LIB. */
export type StrategyCategory = "OVERLAY" | "INTRADAY" | "SWING";

/** Permanent left-side / sub-pane structural overlay families (zero boxes ever). */
export type StructuralOverlayType =
  | "DEALER_GEX_DRIFT"
  | "VOLUME_PROFILE_ENGINE"
  | "MARKET_PROFILE_TPO";

/** Primitive scalar value allowed in flat overlay/signal metadata records. */
export type OverlayDataValue = number | string | boolean | null | undefined;

/** Flat key-value map for structural overlay payload metrics (mobile-safe alias). */
export interface OverlayDataRecord {
  readonly [key: string]: OverlayDataValue;
}

/** Flat key-value map for optional box-eligible signal diagnostics. */
export interface SignalMetaRecord {
  readonly [key: string]: OverlayDataValue;
}

/** Raw spot OHLCV bar input compatible with DATA_HUB candle buffers. */
export interface OhlcCandle {
  readonly timestampMs: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
}

/** Single structured take-profit milestone on a box-eligible trade setup. */
export interface TargetLevel {
  readonly label: "T1" | "T2" | "T3";
  readonly price: number;
  readonly rr: number;
  readonly allocationPct?: number;
}

/**
 * Permanent structural overlay output contract.
 * Compile-time `never` guards make it impossible to attach R:R box fields
 * (entry, sl, protectedSl, target, targets, rr) to GEX, VP, or TPO engines.
 */
export interface StructuralOverlayPayload {
  readonly kind: "OVERLAY";
  readonly id: string;
  readonly name: string;
  readonly overlayType: StructuralOverlayType;
  readonly symbol: string;
  readonly timeframe: string;
  readonly asOfMs: number;
  readonly data: OverlayDataRecord;
  readonly entry?: never;
  readonly sl?: never;
  readonly protectedSl?: never;
  readonly target?: never;
  readonly targets?: never;
  readonly rr?: never;
}

/**
 * Box-eligible signal contract returned exclusively by INTRADAY (32) and
 * SWING (23) strategies after passing causal close and structural rr >= 1.5.
 */
export interface BoxEligibleSignal {
  readonly kind: "SIGNAL";
  readonly id: string;
  readonly name: string;
  readonly category: "INTRADAY" | "SWING";
  readonly symbol: string;
  readonly timeframe: string;
  readonly asOfMs: number;
  readonly barIndex: number;
  readonly direction: TradeSide;
  readonly entry: number;
  readonly protectedSl: number;
  readonly targets: readonly TargetLevel[];
  readonly rr: number;
  readonly confidence: number;
  readonly reasons: readonly string[];
  readonly metadata?: SignalMetaRecord;
}

/** Explicit non-signal evaluation outcome when conditions or real data are absent. */
export interface StrategyNeutralResult {
  readonly kind: "NONE";
  readonly id: string;
  readonly asOfMs: number;
  readonly reason: string;
}

/** Exhaustive discriminated union for all strategy and overlay evaluations. */
export type StrategyEvaluationResult =
  | StructuralOverlayPayload
  | BoxEligibleSignal
  | StrategyNeutralResult;

/** Immutable IST session timing constants (Indian equity & F&O spot hours). */
export interface IstSessionConstants {
  readonly OFFSET_MS: number;
  readonly MS_PER_MINUTE: number;
  readonly MS_PER_DAY: number;
  readonly MINUTES_PER_DAY: number;
  readonly MARKET_OPEN_MIN: number;
  readonly ORB_15_END_MIN: number;
  readonly ORB_30_END_MIN: number;
  readonly AFTERNOON_START_MIN: number;
  readonly EOD_SQUARE_OFF_MIN: number;
  readonly MARKET_CLOSE_MIN: number;
}

/** Configuration parameters governing FeatureFrame construction and R:R gates. */
export interface FeatureFrameConfig {
  readonly minStructuralRR: number;
  readonly istOffsetMs: number;
  readonly sessionOpenMin: number;
  readonly sessionCloseMin: number;
  readonly eodSquareOffMin: number;
  readonly mirrorHeadroomRatio: number;
}

/** Optional partial overrides accepted by buildFeatureFrame. */
export interface FeatureFrameConfigPatch {
  readonly minStructuralRR?: number;
  readonly istOffsetMs?: number;
  readonly sessionOpenMin?: number;
  readonly sessionCloseMin?: number;
  readonly eodSquareOffMin?: number;
  readonly mirrorHeadroomRatio?: number;
}

/** Input envelope for constructing a vectorized columnar FeatureFrame. */
export interface FeatureFrameInput {
  readonly symbol: string;
  readonly timeframe: string;
  readonly candles: readonly OhlcCandle[];
  readonly config?: FeatureFrameConfigPatch;
}

/**
 * Columnar Structure-of-Arrays (SoA) TypedArray container shared across all
 * indicators, patterns, backtester windows, and 55 strategy evaluators.
 * Invalid bars are preserved as NaN with `validMask[i] === 0` (zero fake data).
 */
export interface FeatureFrame {
  readonly symbol: string;
  readonly timeframe: string;
  readonly length: number;
  readonly validCandleCount: number;
  readonly config: FeatureFrameConfig;
  readonly timestampsMs: Float64Array;
  readonly open: Float64Array;
  readonly high: Float64Array;
  readonly low: Float64Array;
  readonly close: Float64Array;
  readonly volume: Float64Array;
  readonly typicalPrice: Float64Array;
  readonly tr: Float64Array;
  readonly logRet: Float64Array;
  readonly sessionBreakMask: Uint8Array;
  readonly istDayKeys: Int32Array;
  readonly istMinutes: Int32Array;
  readonly barInDay: Int32Array;
  readonly isFirstBar: Uint8Array;
  readonly isLastBar: Uint8Array;
  readonly validMask: Uint8Array;
}

/** Unified read-only evaluation context passed into strategy and selector modules. */
export interface StrategyContext {
  readonly frame: FeatureFrame;
  readonly evalIndex: number;
  readonly regime: MarketRegime;
  readonly overlays?: readonly StructuralOverlayPayload[];
  readonly minStructuralRR?: number;
  readonly spotPrice?: number;
  readonly benchmarkFrame?: FeatureFrame;
}

/** Canonical NSE/BSE IST (+05:30) timing constants (555 = 09:15 IST). */
export const IST_SESSION_CONSTANTS: IstSessionConstants = Object.freeze({
  OFFSET_MS: 19_800_000,
  MS_PER_MINUTE: 60_000,
  MS_PER_DAY: 86_400_000,
  MINUTES_PER_DAY: 1_440,
  MARKET_OPEN_MIN: 555,
  ORB_15_END_MIN: 570,
  ORB_30_END_MIN: 585,
  AFTERNOON_START_MIN: 810,
  EOD_SQUARE_OFF_MIN: 915,
  MARKET_CLOSE_MIN: 930,
});

/** Default FeatureFrame configuration enforcing structural R:R >= 1.5. */
export const DEFAULT_FEATURE_CONFIG: FeatureFrameConfig = Object.freeze({
  minStructuralRR: 1.5,
  istOffsetMs: IST_SESSION_CONSTANTS.OFFSET_MS,
  sessionOpenMin: IST_SESSION_CONSTANTS.MARKET_OPEN_MIN,
  sessionCloseMin: IST_SESSION_CONSTANTS.MARKET_CLOSE_MIN,
  eodSquareOffMin: IST_SESSION_CONSTANTS.EOD_SQUARE_OFF_MIN,
  mirrorHeadroomRatio: 1.1,
});

/**
 * Converts a UTC epoch millisecond timestamp into an IST (+05:30) integer
 * calendar key in `YYYYMMDD` format using O(1) allocation-free civil arithmetic.
 * Returns `0` when `timestampMs` is not finite.
 */
export function toIstDayKey(
  timestampMs: number,
  istOffsetMs: number = IST_SESSION_CONSTANTS.OFFSET_MS
): number {
  if (!Number.isFinite(timestampMs) || !Number.isFinite(istOffsetMs)) {
    return 0;
  }

  const shiftedMs = timestampMs + istOffsetMs;
  const daysSinceEpoch = Math.floor(shiftedMs / IST_SESSION_CONSTANTS.MS_PER_DAY);
  const z = daysSinceEpoch + 719_468;
  const era = Math.floor((z >= 0 ? z : z - 146_096) / 146_097);
  const doe = z - era * 146_097;
  const yoe = Math.floor(
    (doe -
      Math.floor(doe / 1_460) +
      Math.floor(doe / 36_524) -
      Math.floor(doe / 146_096)) /
      365
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  const year = y + (month <= 2 ? 1 : 0);

  return year * 10_000 + month * 100 + day;
}

/**
 * Converts a UTC epoch millisecond timestamp into IST minute-of-day `[0..1439]`,
 * where `555 = 09:15 IST`, `915 = 15:15 IST`, and `930 = 15:30 IST`.
 * Returns `-1` when `timestampMs` is not finite.
 */
export function toIstMinuteOfDay(
  timestampMs: number,
  istOffsetMs: number = IST_SESSION_CONSTANTS.OFFSET_MS
): number {
  if (!Number.isFinite(timestampMs) || !Number.isFinite(istOffsetMs)) {
    return -1;
  }

  const msPerDay = IST_SESSION_CONSTANTS.MS_PER_DAY;
  const shiftedMs = timestampMs + istOffsetMs;
  const dayMs = ((shiftedMs % msPerDay) + msPerDay) % msPerDay;
  return Math.floor(dayMs / IST_SESSION_CONSTANTS.MS_PER_MINUTE);
}
/**
 * Merges optional FeatureFrameConfigPatch values onto DEFAULT_FEATURE_CONFIG
 * with strict finite numeric validation.
 */
function resolveFeatureConfig(
  patch?: FeatureFrameConfigPatch
): FeatureFrameConfig {
  if (!patch) {
    return DEFAULT_FEATURE_CONFIG;
  }

  const minStructuralRR =
    patch.minStructuralRR !== undefined &&
    Number.isFinite(patch.minStructuralRR) &&
    patch.minStructuralRR > 0
      ? patch.minStructuralRR
      : DEFAULT_FEATURE_CONFIG.minStructuralRR;

  const istOffsetMs =
    patch.istOffsetMs !== undefined && Number.isFinite(patch.istOffsetMs)
      ? patch.istOffsetMs
      : DEFAULT_FEATURE_CONFIG.istOffsetMs;

  const sessionOpenMin =
    patch.sessionOpenMin !== undefined &&
    Number.isFinite(patch.sessionOpenMin) &&
    patch.sessionOpenMin >= 0 &&
    patch.sessionOpenMin < IST_SESSION_CONSTANTS.MINUTES_PER_DAY
      ? Math.trunc(patch.sessionOpenMin)
      : DEFAULT_FEATURE_CONFIG.sessionOpenMin;

  const sessionCloseMin =
    patch.sessionCloseMin !== undefined &&
    Number.isFinite(patch.sessionCloseMin) &&
    patch.sessionCloseMin >= 0 &&
    patch.sessionCloseMin < IST_SESSION_CONSTANTS.MINUTES_PER_DAY
      ? Math.trunc(patch.sessionCloseMin)
      : DEFAULT_FEATURE_CONFIG.sessionCloseMin;

  const eodSquareOffMin =
    patch.eodSquareOffMin !== undefined &&
    Number.isFinite(patch.eodSquareOffMin) &&
    patch.eodSquareOffMin >= 0 &&
    patch.eodSquareOffMin < IST_SESSION_CONSTANTS.MINUTES_PER_DAY
      ? Math.trunc(patch.eodSquareOffMin)
      : DEFAULT_FEATURE_CONFIG.eodSquareOffMin;

  const mirrorHeadroomRatio =
    patch.mirrorHeadroomRatio !== undefined &&
    Number.isFinite(patch.mirrorHeadroomRatio) &&
    patch.mirrorHeadroomRatio > 1.0
      ? patch.mirrorHeadroomRatio
      : DEFAULT_FEATURE_CONFIG.mirrorHeadroomRatio;

  return Object.freeze({
    minStructuralRR,
    istOffsetMs,
    sessionOpenMin,
    sessionCloseMin,
    eodSquareOffMin,
    mirrorHeadroomRatio,
  });
}

/**
 * Validates strict OHLCV structural integrity for a single spot candle.
 * Zero volume (`volume === 0`) is permitted for spot indices; negative volume
 * or non-positive/inverted OHLC bounds are rejected without fabricating data.
 */
function isValidOhlcCandle(c: OhlcCandle): boolean {
  if (
    !Number.isFinite(c.timestampMs) ||
    !Number.isFinite(c.open) ||
    !Number.isFinite(c.high) ||
    !Number.isFinite(c.low) ||
    !Number.isFinite(c.close) ||
    !Number.isFinite(c.volume)
  ) {
    return false;
  }

  if (c.open <= 0 || c.high <= 0 || c.low <= 0 || c.close <= 0 || c.volume < 0) {
    return false;
  }

  if (c.high < c.low || c.high < c.open || c.high < c.close) {
    return false;
  }

  if (c.low > c.open || c.low > c.close) {
    return false;
  }

  return true;
}

/**
 * Builds an immutable columnar TypedArray FeatureFrame in a single O(n) pass.
 * Computes foundational price geometry (`typicalPrice`, `tr`, `logRet`) and
 * IST (+05:30) session boundary masks (`sessionBreakMask`, `istDayKeys`,
 * `istMinutes`, `barInDay`, `isFirstBar`, `isLastBar`).
 * Invalid bars are left as `NaN` with `validMask[i] = 0` (zero fake injection).
 */
export function buildFeatureFrame(input: FeatureFrameInput): FeatureFrame {
  const candles = input.candles;
  const n = candles.length;
  const config = resolveFeatureConfig(input.config);
  const istOffsetMs = config.istOffsetMs;

  const timestampsMs = new Float64Array(n);
  const open = new Float64Array(n);
  const high = new Float64Array(n);
  const low = new Float64Array(n);
  const close = new Float64Array(n);
  const volume = new Float64Array(n);
  const typicalPrice = new Float64Array(n);
  const tr = new Float64Array(n);
  const logRet = new Float64Array(n);

  const istDayKeys = new Int32Array(n);
  const istMinutes = new Int32Array(n);
  const barInDay = new Int32Array(n);

  const sessionBreakMask = new Uint8Array(n);
  const isFirstBar = new Uint8Array(n);
  const isLastBar = new Uint8Array(n);
  const validMask = new Uint8Array(n);

  let validCandleCount = 0;
  let prevValidClose = NaN;
  let hasPrevValidClose = false;
  let prevDayKey = 0;
  let currentBarInDay = -1;
  let lastValidDayIndex = -1;

  for (let i = 0; i < n; i += 1) {
    const c = candles[i];
    const ts = c.timestampMs;

    if (Number.isFinite(ts)) {
      timestampsMs[i] = ts;
      const dayKey = toIstDayKey(ts, istOffsetMs);
      istDayKeys[i] = dayKey;
      istMinutes[i] = toIstMinuteOfDay(ts, istOffsetMs);

      if (dayKey > 0) {
        if (prevDayKey === 0 || dayKey !== prevDayKey) {
          sessionBreakMask[i] = 1;
          isFirstBar[i] = 1;
          if (lastValidDayIndex >= 0) {
            isLastBar[lastValidDayIndex] = 1;
          }
          currentBarInDay = 0;
          prevDayKey = dayKey;
        } else {
          currentBarInDay += 1;
        }
        barInDay[i] = currentBarInDay;
        lastValidDayIndex = i;
      } else {
        barInDay[i] = -1;
      }
    } else {
      timestampsMs[i] = NaN;
      istDayKeys[i] = 0;
      istMinutes[i] = -1;
      barInDay[i] = -1;
    }

    if (!isValidOhlcCandle(c)) {
      open[i] = NaN;
      high[i] = NaN;
      low[i] = NaN;
      close[i] = NaN;
      volume[i] = NaN;
      typicalPrice[i] = NaN;
      tr[i] = NaN;
      logRet[i] = NaN;
      validMask[i] = 0;
      continue;
    }

    const o = c.open;
    const h = c.high;
    const l = c.low;
    const cl = c.close;
    const v = c.volume;

    open[i] = o;
    high[i] = h;
    low[i] = l;
    close[i] = cl;
    volume[i] = v;
    typicalPrice[i] = (h + l + cl) / 3;
    validMask[i] = 1;
    validCandleCount += 1;

    if (hasPrevValidClose) {
      const hl = h - l;
      const hc = Math.abs(h - prevValidClose);
      const lc = Math.abs(l - prevValidClose);
      tr[i] = hl >= hc ? (hl >= lc ? hl : lc) : hc >= lc ? hc : lc;
      logRet[i] = Math.log(cl / prevValidClose);
    } else {
      tr[i] = h - l;
      logRet[i] = NaN;
    }

    prevValidClose = cl;
    hasPrevValidClose = true;
  }

  if (lastValidDayIndex >= 0) {
    isLastBar[lastValidDayIndex] = 1;
  }

  return Object.freeze({
    symbol: input.symbol,
    timeframe: input.timeframe,
    length: n,
    validCandleCount,
    config,
    timestampsMs,
    open,
    high,
    low,
    close,
    volume,
    typicalPrice,
    tr,
    logRet,
    sessionBreakMask,
    istDayKeys,
    istMinutes,
    barInDay,
    isFirstBar,
    isLastBar,
    validMask,
  });
}

/**
 * Returns a zero-copy `.subarray()` window over an existing FeatureFrame for
 * leak-free Walk-Forward slicing. Never mutates or copies parent TypedArrays.
 * Indices are clamped to `[0, frame.length]` with `end >= start`.
 */
export function sliceFeatureFrame(
  frame: FeatureFrame,
  startIdx: number,
  endIdx: number
): FeatureFrame {
  const len = frame.length;
  const rawStart = Number.isFinite(startIdx) ? Math.trunc(startIdx) : 0;
  const rawEnd = Number.isFinite(endIdx) ? Math.trunc(endIdx) : len;

  const start = rawStart < 0 ? 0 : rawStart > len ? len : rawStart;
  const end = rawEnd < start ? start : rawEnd > len ? len : rawEnd;

  const slicedValidMask = frame.validMask.subarray(start, end);
  let validCandleCount = 0;
  for (let i = 0; i < slicedValidMask.length; i += 1) {
    validCandleCount += slicedValidMask[i];
  }

  return Object.freeze({
    symbol: frame.symbol,
    timeframe: frame.timeframe,
    length: end - start,
    validCandleCount,
    config: frame.config,
    timestampsMs: frame.timestampsMs.subarray(start, end),
    open: frame.open.subarray(start, end),
    high: frame.high.subarray(start, end),
    low: frame.low.subarray(start, end),
    close: frame.close.subarray(start, end),
    volume: frame.volume.subarray(start, end),
    typicalPrice: frame.typicalPrice.subarray(start, end),
    tr: frame.tr.subarray(start, end),
    logRet: frame.logRet.subarray(start, end),
    sessionBreakMask: frame.sessionBreakMask.subarray(start, end),
    istDayKeys: frame.istDayKeys.subarray(start, end),
    istMinutes: frame.istMinutes.subarray(start, end),
    barInDay: frame.barInDay.subarray(start, end),
    isFirstBar: frame.isFirstBar.subarray(start, end),
    isLastBar: frame.isLastBar.subarray(start, end),
    validMask: slicedValidMask,
  });
}

/**
 * Safely mirrors OHLC candles around a strictly positive reflection anchor
 * above `maxHigh` (defaults to `maxHigh * 1.1`, never `-c.open` and never
 * `candles[0].close`). Preserves positive prices and OHLC envelope integrity:
 *   mirrored.high = anchor - original.low
 *   mirrored.low  = anchor - original.high
 * Invalid bars remain NaN (never fabricates `anchor = 1` or clamped prices).
 */
export function mirrorCandles(
  candles: readonly OhlcCandle[],
  anchorPrice?: number
): readonly OhlcCandle[] {
  const n = candles.length;
  if (n === 0) {
    return [];
  }

  let maxHigh = 0;
  for (let i = 0; i < n; i += 1) {
    const c = candles[i];
    if (isValidOhlcCandle(c) && c.high > maxHigh) {
      maxHigh = c.high;
    }
  }

  const hasValidRange = maxHigh > 0 && Number.isFinite(maxHigh);
  const safeDefaultAnchor = hasValidRange
    ? maxHigh * DEFAULT_FEATURE_CONFIG.mirrorHeadroomRatio
    : NaN;

  const anchor =
    hasValidRange &&
    anchorPrice !== undefined &&
    Number.isFinite(anchorPrice) &&
    anchorPrice > maxHigh
      ? anchorPrice
      : safeDefaultAnchor;

  const mirrored: OhlcCandle[] = new Array(n);

  for (let i = 0; i < n; i += 1) {
    const c = candles[i];
    if (!hasValidRange || !isValidOhlcCandle(c)) {
      mirrored[i] = Object.freeze({
        timestampMs: c.timestampMs,
        open: NaN,
        high: NaN,
        low: NaN,
        close: NaN,
        volume: Number.isFinite(c.volume) && c.volume >= 0 ? c.volume : NaN,
      });
      continue;
    }

    mirrored[i] = Object.freeze({
      timestampMs: c.timestampMs,
      open: anchor - c.open,
      high: anchor - c.low,
      low: anchor - c.high,
      close: anchor - c.close,
      volume: c.volume,
    });
  }

  return mirrored;
}

/**
 * Symmetric structural Risk:Reward validator for both LONG (CE) and SHORT (PE)
 * setups. Enforces finite positive spot levels, positive risk distance, and
 * reward-to-risk ratio `>= minRR` (default `1.5`).
 */
export function hasValidStructuralRR(
  direction: TradeSide,
  entry: number,
  protectedSl: number,
  firstTarget: number,
  minRR: number = DEFAULT_FEATURE_CONFIG.minStructuralRR
): boolean {
  if (
    !Number.isFinite(entry) ||
    !Number.isFinite(protectedSl) ||
    !Number.isFinite(firstTarget) ||
    !Number.isFinite(minRR)
  ) {
    return false;
  }

  if (entry <= 0 || protectedSl <= 0 || firstTarget <= 0 || minRR <= 0) {
    return false;
  }

  if (direction === "LONG") {
    const risk = entry - protectedSl;
    const reward = firstTarget - entry;
    return risk > 0 && reward > 0 && reward / risk >= minRR;
  }

  const risk = protectedSl - entry;
  const reward = entry - firstTarget;
  return risk > 0 && reward > 0 && reward / risk >= minRR;
}
