// src/STRATEGIES_LIB/CORE/FEATURE_BUILDER.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/CORE/FEATURE_BUILDER.ts — STEP 03 (FILE 01/90)
 * VECTORIZED FEATURE FRAME, SYMMETRIC MIRROR & OVERLAY VS SIGNAL CONTRACTS
 * ============================================================================
 *
 * Single Responsibility:
 *   Establish the locked shared contracts and vectorized `Float64Array`
 *   `FeatureFrame` builder for `src/STRATEGIES_LIB/`:
 *     - Enforces compile-time separation between permanent structural overlays
 *       (`DEALER_GEX_DRIFT`, `VOLUME_PROFILE_ENGINE`, `MARKET_PROFILE_TPO` —
 *       NO `entry`, `sl`, `target`, or `rr` fields ever) and box-eligible
 *       trade signals (`INTRADAY` 32 + `SWING` 23 — `rr >= 1.5`).
 *     - Builds contiguous `Float64Array` OHLCV + derived buffers (`tr`,
 *       `logRet`, `typicalPrice`, `sessionBreakMask`) with finite-value guards
 *       and IST day-key alignment.
 *     - Provides deterministic `mirrorCandles` for CE/PE and long/short
 *       symmetry verification without fake/hardcoded IV or delta fallbacks.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  Raw spot candle arrays (`OhlcCandle`), IST session boundaries,
 *              and optional strategy/overlay context (`StrategyContext`).
 *   - Exports: `TradeSide`, `MarketRegime`, `OhlcCandle`, `TargetLevel`,
 *              `StructuralOverlayPayload`, `BoxEligibleSignal`,
 *              `StrategyEvaluationResult`, `FeatureFrame`, `FeatureFrameInput`,
 *              `FeatureFrameConfig`, `buildFeatureFrame`, `mirrorCandles`,
 *              `sliceFeatureFrame`, `hasValidStructuralRR`.
 *   - State:   Stateless pure functions (no mutable global cache).
 *
 * Connected Modules:
 *   - Consumed by: `INCREMENTAL_INDICATORS.ts` (#02), `CANDLE_PATTERNS.ts`
 *                  (#03), `BACKTESTER.ts` (#04), `STRATEGY_SELECTOR.ts` (#08),
 *                  all engines (#10–#26), and all strategies (#28–#87).
 * ============================================================================
 */

export type TradeSide = "LONG" | "SHORT";
export type MarketRegime = "TREND" | "RANGE" | "SQUEEZE" | "VOLATILE" | "UNKNOWN";
export type StrategyCategory = "OVERLAY" | "INTRADAY" | "SWING";

export interface OhlcCandle {
  readonly timestampMs: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
}

export interface TargetLevel {
  readonly label: "T1" | "T2" | "T3";
  readonly price: number;
  readonly rr: number;
}

/**
 * Permanent structural overlay payload (Files #10–#26).
 * Intentionally omits `entry`, `sl`, `target`, and `rr` so no R:R box can
 * ever be compiled or rendered for GEX, Volume Profile, or TPO engines.
 */
export interface StructuralOverlayPayload {
  readonly kind: "OVERLAY";
  readonly engineId: string;
  readonly symbol: string;
  readonly asOfMs: number;
  readonly levels: ReadonlyArray<number>;
  readonly regime: MarketRegime;
  readonly metrics: Readonly<Record<string, number>>;
}

/**
 * Box-eligible signal payload (Files #28–#87).
 * Only #1 ranked signal renders the single active R:R box on the chart.
 */
export interface BoxEligibleSignal {
  readonly kind: "SIGNAL";
  readonly strategyId: string;
  readonly category: "INTRADAY" | "SWING";
  readonly symbol: string;
  readonly asOfMs: number;
  readonly direction: TradeSide;
  readonly entry: number;
  readonly protectedSl: number;
  readonly targets: ReadonlyArray<TargetLevel>;
  readonly rr: number;
  readonly confidence: number;
  readonly reasons: ReadonlyArray<string>;
}

export interface StrategyNeutralResult {
  readonly kind: "NONE";
  readonly id: string;
  readonly asOfMs: number;
  readonly reason: string;
}

export type StrategyEvaluationResult =
  | StructuralOverlayPayload
  | BoxEligibleSignal
  | StrategyNeutralResult;

export interface FeatureFrameConfig {
  readonly minStructuralRR: number;
  readonly sessionGapMultiplier: number;
  readonly fallbackAtr: number;
}

export interface FeatureFrameInput {
  readonly symbol: string;
  readonly timeframeSec: number;
  readonly candles: ReadonlyArray<OhlcCandle>;
  readonly config?: Partial<FeatureFrameConfig>;
}

export interface FeatureFrame {
  readonly symbol: string;
  readonly timeframeSec: number;
  readonly length: number;
  readonly istDayKeys: ReadonlyArray<string>;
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
  readonly validCandleCount: number;
  readonly config: FeatureFrameConfig;
}

export interface StrategyContext {
  readonly symbol: string;
  readonly spotPrice: number;
  readonly frame: FeatureFrame;
  readonly overlays?: ReadonlyArray<StructuralOverlayPayload>;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const DEFAULT_FEATURE_CONFIG: FeatureFrameConfig = Object.freeze({
  minStructuralRR: 1.5,
  sessionGapMultiplier: 4,
  fallbackAtr: 0,
});

/**
 * Computes an `YYYY-MM-DD` Indian Standard Time (UTC+05:30) day key for a
 * millisecond timestamp so intraday session resets stay timezone-deterministic.
 */
export function toIstDayKey(timestampMs: number): string {
  if (!Number.isFinite(timestampMs)) return "INVALID";
  const istDate = new Date(timestampMs + IST_OFFSET_MS);
  const year = istDate.getUTCFullYear();
  const month = String(istDate.getUTCMonth() + 1).padStart(2, "0");
  const day = String(istDate.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function sanitizePrice(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function sanitizeVolume(value: number): number {
  return Number.isFinite(value) && value >= 0 ? value : 0;
}
/**
 * Builds a contiguous `Float64Array` `FeatureFrame` with finite-value guards,
 * True Range (`tr`), log-returns (`logRet`), and IST session-break markers.
 */
export function buildFeatureFrame(input: FeatureFrameInput): FeatureFrame {
  const config: FeatureFrameConfig = Object.freeze({
    minStructuralRR:
      input.config?.minStructuralRR ?? DEFAULT_FEATURE_CONFIG.minStructuralRR,
    sessionGapMultiplier:
      input.config?.sessionGapMultiplier ?? DEFAULT_FEATURE_CONFIG.sessionGapMultiplier,
    fallbackAtr: input.config?.fallbackAtr ?? DEFAULT_FEATURE_CONFIG.fallbackAtr,
  });

  const candles = input.candles;
  const n = candles.length;

  const timestampsMs = new Float64Array(n);
  const open = new Float64Array(n);
  const high = new Float64Array(n);
  const low = new Float64Array(n);
  const close = new Float64Array(n);
  const volume = new Float64Array(n);
  const typicalPrice = new Float64Array(n);
  const tr = new Float64Array(n);
  const logRet = new Float64Array(n);
  const sessionBreakMask = new Uint8Array(n);
  const istDayKeys: string[] = new Array<string>(n);

  const expectedGapMs = Math.max(1000, input.timeframeSec * 1000);
  const gapThresholdMs = expectedGapMs * config.sessionGapMultiplier;

  let prevClose = 0;
  let prevDayKey = "";
  let prevTs = 0;
  let validCandleCount = 0;

  for (let i = 0; i < n; i += 1) {
    const c = candles[i];
    const ts = Number.isFinite(c.timestampMs) ? c.timestampMs : 0;
    const anchor = prevClose > 0 ? prevClose : 1;

    const rawClose = sanitizePrice(c.close, anchor);
    const rawOpen = sanitizePrice(c.open, rawClose);
    const rawHigh = Math.max(sanitizePrice(c.high, rawClose), rawOpen, rawClose);
    const rawLow = Math.min(sanitizePrice(c.low, rawClose), rawOpen, rawClose);
    const vol = sanitizeVolume(c.volume);

    const dayKey = ts > 0 ? toIstDayKey(ts) : prevDayKey || "UNKNOWN";
    const isDayChange = i > 0 && prevDayKey !== "" && dayKey !== prevDayKey;
    const isGap = i > 0 && prevTs > 0 && ts - prevTs > gapThresholdMs;

    timestampsMs[i] = ts;
    open[i] = rawOpen;
    high[i] = rawHigh;
    low[i] = rawLow;
    close[i] = rawClose;
    volume[i] = vol;
    typicalPrice[i] = (rawHigh + rawLow + rawClose) / 3;
    istDayKeys[i] = dayKey;
    sessionBreakMask[i] = isDayChange || isGap ? 1 : 0;

    if (i === 0 || prevClose <= 0) {
      tr[i] = Math.max(0, rawHigh - rawLow);
      logRet[i] = 0;
    } else {
      const hl = rawHigh - rawLow;
      const hc = Math.abs(rawHigh - prevClose);
      const lc = Math.abs(rawLow - prevClose);
      tr[i] = Math.max(hl, hc, lc);
      logRet[i] = rawClose > 0 && prevClose > 0 ? Math.log(rawClose / prevClose) : 0;
    }

    if (
      Number.isFinite(c.timestampMs) &&
      Number.isFinite(c.open) &&
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.close)
    ) {
      validCandleCount += 1;
    }

    prevClose = rawClose;
    prevDayKey = dayKey;
    prevTs = ts;
  }

  return {
    symbol: input.symbol,
    timeframeSec: input.timeframeSec,
    length: n,
    istDayKeys,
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
    validCandleCount,
    config,
  };
}

/**
 * Mirrors candles around a reference anchor (default: first valid close) so
 * CE/PE and directional symmetry checks evaluate identical geometry.
 */
export function mirrorCandles(
  candles: ReadonlyArray<OhlcCandle>,
  anchorPrice?: number
): OhlcCandle[] {
  if (candles.length === 0) return [];
  const anchor =
    anchorPrice !== undefined && Number.isFinite(anchorPrice) && anchorPrice > 0
      ? anchorPrice
      : sanitizePrice(candles[0].close, 1);
  const doubleAnchor = anchor * 2;

  const mirrored: OhlcCandle[] = new Array<OhlcCandle>(candles.length);
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    const mOpen = Math.max(0.01, doubleAnchor - c.open);
    const mClose = Math.max(0.01, doubleAnchor - c.close);
    const mHigh = Math.max(0.01, doubleAnchor - c.low);
    const mLow = Math.max(0.01, doubleAnchor - c.high);

    mirrored[i] = {
      timestampMs: c.timestampMs,
      open: mOpen,
      high: Math.max(mHigh, mOpen, mClose),
      low: Math.min(mLow, mOpen, mClose),
      close: mClose,
      volume: sanitizeVolume(c.volume),
    };
  }
  return mirrored;
}

/**
 * Zero-copy subarray slice of a `FeatureFrame` for walk-forward windows.
 */
export function sliceFeatureFrame(
  frame: FeatureFrame,
  startIdx: number,
  endIdx: number
): FeatureFrame {
  const safeStart = Math.max(0, Math.min(frame.length, Math.floor(startIdx)));
  const safeEnd = Math.max(safeStart, Math.min(frame.length, Math.floor(endIdx)));
  const len = safeEnd - safeStart;

  let validCandleCount = 0;
  for (let i = safeStart; i < safeEnd; i += 1) {
    if (Number.isFinite(frame.close[i]) && frame.close[i] > 0) {
      validCandleCount += 1;
    }
  }

  return {
    symbol: frame.symbol,
    timeframeSec: frame.timeframeSec,
    length: len,
    istDayKeys: frame.istDayKeys.slice(safeStart, safeEnd),
    timestampsMs: frame.timestampsMs.subarray(safeStart, safeEnd),
    open: frame.open.subarray(safeStart, safeEnd),
    high: frame.high.subarray(safeStart, safeEnd),
    low: frame.low.subarray(safeStart, safeEnd),
    close: frame.close.subarray(safeStart, safeEnd),
    volume: frame.volume.subarray(safeStart, safeEnd),
    typicalPrice: frame.typicalPrice.subarray(safeStart, safeEnd),
    tr: frame.tr.subarray(safeStart, safeEnd),
    logRet: frame.logRet.subarray(safeStart, safeEnd),
    sessionBreakMask: frame.sessionBreakMask.subarray(safeStart, safeEnd),
    validCandleCount,
    config: frame.config,
  };
}

/**
 * Verifies whether a candidate trade satisfies structural R:R (`>= minRR`,
 * default `1.5`) and directional stop-loss placement.
 */
export function hasValidStructuralRR(
  direction: TradeSide,
  entry: number,
  protectedSl: number,
  firstTarget: number,
  minRR = DEFAULT_FEATURE_CONFIG.minStructuralRR
): boolean {
  if (
    !Number.isFinite(entry) ||
    !Number.isFinite(protectedSl) ||
    !Number.isFinite(firstTarget)
  ) {
    return false;
  }
  const risk =
    direction === "LONG" ? entry - protectedSl : protectedSl - entry;
  if (risk <= 0) return false;
  const reward =
    direction === "LONG" ? firstTarget - entry : entry - firstTarget;
  if (reward <= 0) return false;
  return reward / risk >= minRR;
}

export const IST_SESSION_CONSTANTS = Object.freeze({
  istOffsetMs: IST_OFFSET_MS,
  msPerDay: MS_PER_DAY,
});
