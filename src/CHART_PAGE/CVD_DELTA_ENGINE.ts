// src/CHART_PAGE/CVD_DELTA_ENGINE.ts
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/CVD_DELTA_ENGINE.ts — STEP 09 (FILE 06/19)
 * ESTIMATED BAR DELTA & CUMULATIVE VOLUME DELTA (OHLCV PROXY)
 * ============================================================================
 *
 * Single Responsibility:
 *   Compute bar-by-bar **estimated** buy/sell pressure delta and Cumulative
 *   Volume Delta (CVD) directly from real OHLCV candles:
 *     `delta = ((close - low) - (high - close)) / (high - low) * volume`
 *   Strictly honest:
 *     - Always labelled `"Est. from OHLCV"` (never masquerades as L3 ticks!).
 *     - Returns `available: false` when real positive volume is absent
 *       (e.g. spot indices with `volume === null`).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `SpotCandle[]` + `hasReliableVolume` from `./CHART_ADAPTER`.
 *   - Exports: `computeEstimatedCvd`.
 *   - State:   Stateless pure function.
 *
 * Connected Modules:
 *   - Upstream:   `CHART_ADAPTER.ts`, `CHART_TYPES.ts`.
 *   - Downstream: `CHART_PAGE.tsx`.
 * ============================================================================
 */

import type { SpotCandle } from "../DATA_HUB";
import { hasReliableVolume } from "./CHART_ADAPTER";
import type { CvdBarPoint, CvdSeriesResult } from "./CHART_TYPES";

/**
 * Computes estimated Bar Delta and cumulative CVD across real OHLCV candles.
 */
export function computeEstimatedCvd(
  candles: readonly SpotCandle[],
): CvdSeriesResult {
  if (candles.length === 0) {
    return {
      available: false,
      label: "Est. from OHLCV",
      reason: "No candles loaded yet.",
      points: [],
      latestDelta: null,
      latestCvd: null,
      maxAbsDelta: 0,
    };
  }

  if (!hasReliableVolume(candles)) {
    return {
      available: false,
      label: "Est. from OHLCV",
      reason:
        "Volume not provided by feed for this instrument (spot index). Switch to an F&O stock or option premium for delta estimates.",
      points: [],
      latestDelta: null,
      latestCvd: null,
      maxAbsDelta: 0,
    };
  }

  const points: CvdBarPoint[] = [];
  let cumulative = 0;
  let maxAbsDelta = 0;

  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (!c) continue;
    const vol =
      typeof c.volume === "number" && Number.isFinite(c.volume) && c.volume > 0
        ? c.volume
        : 0;
    const range = c.high - c.low;
    const ratio =
      range > 1e-9
        ? ((c.close - c.low) - (c.high - c.close)) / range
        : c.close > c.open
          ? 1
          : c.close < c.open
            ? -1
            : 0;
    const clampedRatio = Math.max(-1, Math.min(1, ratio));
    const delta = Math.round(clampedRatio * vol);
    cumulative += delta;
    const absD = Math.abs(delta);
    if (absD > maxAbsDelta) maxAbsDelta = absD;

    points.push({
      timestamp: c.time,
      delta,
      cvd: cumulative,
      isBullish: delta >= 0,
    });
  }

  const last = points[points.length - 1];
  return {
    available: true,
    label: "Est. from OHLCV",
    reason: null,
    points,
    latestDelta: last ? last.delta : null,
    latestCvd: last ? last.cvd : null,
    maxAbsDelta,
  };
}
