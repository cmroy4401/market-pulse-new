// src/CHART_PAGE/CHART_ADAPTER.ts
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/CHART_ADAPTER.ts — STEP 09 (FILE 02/19)
 * PURE CANDLE ADAPTER: DATA_HUB (SPOT ms) -> KLINECHART & STRATEGIES_LIB
 * ============================================================================
 *
 * Single Responsibility:
 *   Convert `DATA_HUB` `SpotCandle` arrays (whose `time` field is already Unix
 *   epoch milliseconds) into:
 *     - Sorted, deduplicated `KLineData[]` for `klinecharts` v10.1.2
 *     - Validated `OhlcCandle[]` for `STRATEGIES_LIB` `buildFeatureFrame()`
 *     - Authentic IST-anchored `4h` bars aggregated from real `1h` candles
 *     - Explicit volume-reliability check (never invents fake volume!)
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `loadCachedCandles`, `type SpotCandle` from `../DATA_HUB`;
 *              `type OhlcCandle`, `toIstDayKey` from `../STRATEGIES_LIB`.
 *   - Exports: `spotCandlesToKLineData`, `spotCandlesToOhlcCandles`,
 *              `hasReliableVolume`, `aggregateHourlyTo4h`, `loadChartCandles`,
 *              `mergeLiveTickIntoCandles`, `getTimeframeStepMs`.
 *   - State:   Stateless pure functions.
 *
 * Connected Modules:
 *   - Upstream:   `src/DATA_HUB`, `src/STRATEGIES_LIB`.
 *   - Downstream: `MTF_HUD_ENGINE.ts`, `CHART_STRATEGY_RUNNER.ts`,
 *                 `KLINE_CANVAS.tsx`, `CHART_PAGE.tsx`.
 * ============================================================================
 */

import type { KLineData } from "klinecharts";
import { loadCachedCandles, type SpotCandle } from "../DATA_HUB";
import { toIstDayKey, type OhlcCandle } from "../STRATEGIES_LIB";
import {
  CHART_TIMEFRAME_MAP,
  type ChartTimeframe,
} from "./CHART_TYPES";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const SESSION_OPEN_MIN_IST = 555; // 09:15 IST
const FOUR_HOURS_MIN = 240;

const TF_STEP_MS: Readonly<Record<ChartTimeframe, number>> = Object.freeze({
  "1m": 60_000,
  "3m": 3 * 60_000,
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "30m": 30 * 60_000,
  "1h": 60 * 60_000,
  "4h": 4 * 60 * 60_000,
  "1d": 24 * 60 * 60_000,
  "1w": 7 * 24 * 60 * 60_000,
});

export function getTimeframeStepMs(tf: ChartTimeframe): number {
  return TF_STEP_MS[tf];
}

function isValidOhlc(candle: SpotCandle): boolean {
  return (
    Number.isFinite(candle.time) &&
    candle.time > 0 &&
    Number.isFinite(candle.open) &&
    Number.isFinite(candle.high) &&
    Number.isFinite(candle.low) &&
    Number.isFinite(candle.close) &&
    candle.open > 0 &&
    candle.high > 0 &&
    candle.low > 0 &&
    candle.close > 0
  );
}

/**
 * Normalizes, validates, sorts ascending, and deduplicates `SpotCandle[]` by
 * millisecond timestamp (last-write wins for identical timestamps).
 */
export function normalizeSpotCandles(
  candles: readonly SpotCandle[],
): readonly SpotCandle[] {
  if (candles.length === 0) return [];
  const byTs = new Map<number, SpotCandle>();
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (!c || !isValidOhlc(c)) continue;
    const high = Math.max(c.high, c.open, c.close);
    const low = Math.min(c.low, c.open, c.close);
    const vol =
      typeof c.volume === "number" && Number.isFinite(c.volume) && c.volume >= 0
        ? c.volume
        : null;
    byTs.set(Math.trunc(c.time), {
      time: Math.trunc(c.time),
      open: c.open,
      high,
      low,
      close: c.close,
      volume: vol,
    });
  }
  const out = Array.from(byTs.values());
  out.sort((a, b) => a.time - b.time);
  return out;
}

/**
 * Returns `true` ONLY when real positive non-null volume exists in the series.
 * Spot indices (e.g. NIFTY spot) typically carry `null` or `0` volume.
 */
export function hasReliableVolume(candles: readonly SpotCandle[]): boolean {
  let positiveCount = 0;
  for (let i = 0; i < candles.length; i += 1) {
    const vol = candles[i]?.volume;
    if (typeof vol === "number" && Number.isFinite(vol) && vol > 0) {
      positiveCount += 1;
      if (positiveCount >= 3) return true;
    }
  }
  return false;
}

/**
 * Aggregates real `1h` candles into IST session-anchored `4h` candles
 * (`09:15–13:15` and `13:15–15:30` buckets per IST trading date).
 */
export function aggregateHourlyTo4h(
  hourlyCandles: readonly SpotCandle[],
): readonly SpotCandle[] {
  const sorted = normalizeSpotCandles(hourlyCandles);
  if (sorted.length === 0) return [];

  const buckets = new Map<
    string,
    {
      time: number;
      open: number;
      high: number;
      low: number;
      close: number;
      volumeSum: number;
      hasVolume: boolean;
    }
  >();

  for (let i = 0; i < sorted.length; i += 1) {
    const c = sorted[i];
    if (!c) continue;
    const dayKey = toIstDayKey(c.time);
    const istDate = new Date(c.time + IST_OFFSET_MS);
    const minuteOfDay = istDate.getUTCHours() * 60 + istDate.getUTCMinutes();
    const offsetMin = Math.max(0, minuteOfDay - SESSION_OPEN_MIN_IST);
    const bucketIdx = Math.floor(offsetMin / FOUR_HOURS_MIN);
    const key = `${dayKey}#${bucketIdx}`;

    const existing = buckets.get(key);
    const hasVol =
      typeof c.volume === "number" && Number.isFinite(c.volume) && c.volume >= 0;

    if (!existing) {
      buckets.set(key, {
        time: c.time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volumeSum: hasVol ? (c.volume as number) : 0,
        hasVolume: hasVol,
      });
    } else {
      if (c.high > existing.high) existing.high = c.high;
      if (c.low < existing.low) existing.low = c.low;
      existing.close = c.close;
      if (hasVol) {
        existing.volumeSum += c.volume as number;
        existing.hasVolume = true;
      }
    }
  }

  return Array.from(buckets.values())
    .sort((a, b) => a.time - b.time)
    .map((b) => ({
      time: b.time,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.hasVolume ? b.volumeSum : null,
    }));
}

/** Converts `SpotCandle[]` (Unix ms) to KLineChart v10 `KLineData[]`. */
export function spotCandlesToKLineData(
  candles: readonly SpotCandle[],
): KLineData[] {
  const normalized = normalizeSpotCandles(candles);
  const hasVol = hasReliableVolume(normalized);
  return normalized.map((c) => ({
    timestamp: c.time,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    ...(hasVol && c.volume !== null ? { volume: c.volume } : {}),
  }));
}

/** Converts `SpotCandle[]` (Unix ms) to `STRATEGIES_LIB` `OhlcCandle[]`. */
export function spotCandlesToOhlcCandles(
  candles: readonly SpotCandle[],
): OhlcCandle[] {
  const normalized = normalizeSpotCandles(candles);
  return normalized.map((c) => ({
    timestampMs: c.time,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume !== null && Number.isFinite(c.volume) ? c.volume : 0,
  }));
}

/**
 * Loads real candles for `(symbol, timeframe)` from `DATA_HUB`'s cached store,
 * aggregating `'4h'` from authentic `'1h'` bars.
 */
export async function loadChartCandles(
  symbol: string,
  timeframe: ChartTimeframe,
  options?: { readonly forceRefresh?: boolean },
): Promise<{
  readonly candles: readonly SpotCandle[];
  readonly updatedAt: number;
  readonly stale: boolean;
}> {
  const canonicalSymbol = symbol.trim().toUpperCase();
  const spec = CHART_TIMEFRAME_MAP[timeframe];

  const entry = await loadCachedCandles(canonicalSymbol, {
    interval: spec.fetchInterval,
    stitched: spec.stitched,
    lookbackDays: spec.lookbackDays,
    ...(options?.forceRefresh ? { forceRefresh: true } : {}),
  });

  const normalized = spec.resampleTo4h
    ? aggregateHourlyTo4h(entry.candles)
    : normalizeSpotCandles(entry.candles);

  return {
    candles: normalized,
    updatedAt: entry.updatedAt,
    stale: entry.stale,
  };
}

/**
 * Updates the trailing candle bar with a live LTP quote without mutating the
 * source array (skips stale/invalid prices cleanly).
 */
export function mergeLiveTickIntoCandles(
  candles: readonly SpotCandle[],
  ltp: number | null | undefined,
  tickTsMs: number | null | undefined,
  tf: ChartTimeframe,
): { readonly nextBar: KLineData; readonly isNewBar: boolean } | null {
  if (
    candles.length === 0 ||
    typeof ltp !== "number" ||
    !Number.isFinite(ltp) ||
    ltp <= 0
  ) {
    return null;
  }

  const last = candles[candles.length - 1];
  if (!last) return null;

  const stepMs = getTimeframeStepMs(tf);
  const safeTs =
    typeof tickTsMs === "number" && Number.isFinite(tickTsMs) && tickTsMs > 0
      ? tickTsMs
      : Date.now();

  if (safeTs >= last.time + stepMs && tf !== "1d" && tf !== "1w") {
    const bucketStart = last.time + Math.floor((safeTs - last.time) / stepMs) * stepMs;
    return {
      isNewBar: true,
      nextBar: {
        timestamp: bucketStart,
        open: last.close,
        high: Math.max(last.close, ltp),
        low: Math.min(last.close, ltp),
        close: ltp,
      },
    };
  }

  const hasVol = last.volume !== null && last.volume > 0;
  return {
    isNewBar: false,
    nextBar: {
      timestamp: last.time,
      open: last.open,
      high: Math.max(last.high, ltp),
      low: Math.min(last.low, ltp),
      close: ltp,
      ...(hasVol ? { volume: last.volume as number } : {}),
    },
  };
}
