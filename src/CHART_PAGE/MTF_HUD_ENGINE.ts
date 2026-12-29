// src/CHART_PAGE/MTF_HUD_ENGINE.ts
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/MTF_HUD_ENGINE.ts — STEP 09 (FILE 05/19)
 * REAL HIGHER-TIMEFRAME MULTI-TIMEFRAME (MTF) BIAS & HEAT SCORE ENGINE
 * ============================================================================
 *
 * Single Responsibility:
 *   Upgrade the legacy resampled MTF HUD by fetching **ACTUAL** candles per
 *   timeframe (`1m`, `5m`, `15m`, `30m`, `1h`, `4h` from `1h`, `1d`) directly
 *   from `DATA_HUB`:
 *     - Computes real `ema9`, `ema21`, `rsi(14)`, and `adx(14)` (`.adx`, `.pdi`,
 *       `.mdi`) using `STRATEGIES_LIB` indicators.
 *     - Marks timeframes with insufficient history (`< 26` bars) as `NEUTRAL`
 *       with `isRealData: false` and explicit reason (zero fake dots!).
 *     - TTL-caches snapshots per symbol (60s intraday) with safe stale-request
 *       guarding so fast symbol switches never overwrite newer HUD state.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `loadChartCandles`, `spotCandlesToOhlcCandles` from
 *              `./CHART_ADAPTER`; `buildFeatureFrame`, `ema`, `rsi`, `adx`
 *              from `../STRATEGIES_LIB`.
 *   - Exports: `computeTfBiasSnapshot`, `createLoadingMtfSnapshot`,
 *              `fetchMtfHudSnapshot`, `clearMtfHudCache`.
 *   - State:   Bounded in-memory TTL cache Map (`symbol -> { ts, snapshot }`).
 *
 * Connected Modules:
 *   - Upstream:   `CHART_ADAPTER.ts`, `src/STRATEGIES_LIB`.
 *   - Downstream: `MTF_HUD_BAR.tsx`, `CHART_PAGE.tsx`, `SMC_SCANNER_ENGINE.ts`.
 * ============================================================================
 */

import type { SpotCandle } from "../DATA_HUB";
import { adx, buildFeatureFrame, ema, rsi } from "../STRATEGIES_LIB";
import { loadChartCandles, spotCandlesToOhlcCandles } from "./CHART_ADAPTER";
import {
  MTF_HUD_TIMEFRAMES,
  type ChartTimeframe,
  type MtfBias,
  type MtfHudSnapshot,
  type MtfTfSnapshot,
} from "./CHART_TYPES";

const MIN_REQUIRED_BARS = 26;
const CACHE_TTL_MS = 60_000;
const MAX_CACHE_SYMBOLS = 40;

const snapshotCache = new Map<
  string,
  { readonly fetchedAt: number; readonly snapshot: MtfHudSnapshot }
>();

function safeLastFinite(arr: Float64Array): number | null {
  for (let i = arr.length - 1; i >= 0; i -= 1) {
    const v = arr[i];
    if (v !== undefined && Number.isFinite(v)) {
      return Math.round(v * 100) / 100;
    }
  }
  return null;
}

/**
 * Pure per-timeframe bias calculation using authentic `SpotCandle[]` bars.
 * Requires >= 26 bars so EMA(21), RSI(14), and ADX(14) are warmed up.
 */
export function computeTfBiasSnapshot(
  symbol: string,
  tf: ChartTimeframe,
  candles: readonly SpotCandle[],
): MtfTfSnapshot {
  const count = candles.length;
  if (count < MIN_REQUIRED_BARS) {
    return {
      tf,
      bias: "NEUTRAL",
      candleCount: count,
      rsi: null,
      diPlus: null,
      diMinus: null,
      adx: null,
      ema9: null,
      ema21: null,
      isRealData: false,
      reason: `Need ≥${MIN_REQUIRED_BARS} real bars (got ${count})`,
    };
  }

  const ohlc = spotCandlesToOhlcCandles(candles);
  const frame = buildFeatureFrame({
    symbol: symbol.toUpperCase(),
    timeframe: tf,
    candles: ohlc,
  });

  const ema9Arr = ema(frame.close, 9);
  const ema21Arr = ema(frame.close, 21);
  const rsiArr = rsi(frame.close, 14);
  const adxRes = adx(frame, 14);

  const ema9Val = safeLastFinite(ema9Arr);
  const ema21Val = safeLastFinite(ema21Arr);
  const rsiVal = safeLastFinite(rsiArr);
  const adxVal = safeLastFinite(adxRes.adx);
  const pdiVal = safeLastFinite(adxRes.pdi);
  const mdiVal = safeLastFinite(adxRes.mdi);
  const lastClose = frame.close[frame.length - 1] ?? 0;

  let bias: MtfBias = "NEUTRAL";
  if (ema9Val !== null && ema21Val !== null) {
    const bullEma = ema9Val > ema21Val && lastClose >= ema21Val;
    const bearEma = ema9Val < ema21Val && lastClose <= ema21Val;
    if (bullEma) {
      bias = "BULL";
    } else if (bearEma) {
      bias = "BEAR";
    } else if (pdiVal !== null && mdiVal !== null && rsiVal !== null) {
      if (pdiVal > mdiVal && rsiVal >= 55) bias = "BULL";
      else if (mdiVal > pdiVal && rsiVal <= 45) bias = "BEAR";
    }
  }

  return {
    tf,
    bias,
    candleCount: count,
    rsi: rsiVal,
    diPlus: pdiVal,
    diMinus: mdiVal,
    adx: adxVal,
    ema9: ema9Val,
    ema21: ema21Val,
    isRealData: true,
    reason: null,
  };
}

/** Creates an explicit loading placeholder snapshot (zero fake bias dots). */
export function createLoadingMtfSnapshot(symbol: string): MtfHudSnapshot {
  return {
    symbol: symbol.toUpperCase(),
    asOfMs: Date.now(),
    cells: MTF_HUD_TIMEFRAMES.map((tf) => ({
      tf,
      bias: "LOADING",
      candleCount: 0,
      rsi: null,
      diPlus: null,
      diMinus: null,
      adx: null,
      ema9: null,
      ema21: null,
      isRealData: false,
      reason: "Loading real timeframe candles...",
    })),
    bullCount: 0,
    bearCount: 0,
    neutralCount: MTF_HUD_TIMEFRAMES.length,
    heatScore: 50,
    overallBias: "LOADING",
  };
}

function summarizeCells(
  symbol: string,
  cells: readonly MtfTfSnapshot[],
): MtfHudSnapshot {
  let bullCount = 0;
  let bearCount = 0;
  let neutralCount = 0;
  for (const cell of cells) {
    if (cell.bias === "BULL") bullCount += 1;
    else if (cell.bias === "BEAR") bearCount += 1;
    else neutralCount += 1;
  }

  const directional = bullCount + bearCount;
  const heatScore =
    directional > 0 ? Math.round((bullCount / directional) * 100) : 50;

  let overallBias: MtfHudSnapshot["overallBias"] = "MIXED";
  if (directional === 0) overallBias = "MIXED";
  else if (heatScore >= 65) overallBias = "BULLISH";
  else if (heatScore <= 35) overallBias = "BEARISH";

  return {
    symbol: symbol.toUpperCase(),
    asOfMs: Date.now(),
    cells,
    bullCount,
    bearCount,
    neutralCount,
    heatScore,
    overallBias,
  };
}

/**
 * Fetches authentic higher-timeframe candles in parallel for all HUD slots
 * (`1m`, `5m`, `15m`, `30m`, `1h`, `4h`, `1d`) and computes real MTF consensus.
 */
export async function fetchMtfHudSnapshot(
  symbol: string,
  options?: { readonly forceRefresh?: boolean },
): Promise<MtfHudSnapshot> {
  const key = symbol.trim().toUpperCase();
  if (!key) return createLoadingMtfSnapshot("");

  if (!options?.forceRefresh) {
    const cached = snapshotCache.get(key);
    if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
      return cached.snapshot;
    }
  }

  const settled = await Promise.allSettled(
    MTF_HUD_TIMEFRAMES.map(async (tf) => {
      const res = await loadChartCandles(key, tf, {
        forceRefresh: options?.forceRefresh,
      });
      return computeTfBiasSnapshot(key, tf, res.candles);
    }),
  );

  const cells: MtfTfSnapshot[] = MTF_HUD_TIMEFRAMES.map((tf, idx) => {
    const entry = settled[idx];
    if (entry && entry.status === "fulfilled") {
      return entry.value;
    }
    return {
      tf,
      bias: "NEUTRAL",
      candleCount: 0,
      rsi: null,
      diPlus: null,
      diMinus: null,
      adx: null,
      ema9: null,
      ema21: null,
      isRealData: false,
      reason: "Feed unavailable for this timeframe",
    };
  });

  const snapshot = summarizeCells(key, cells);

  if (snapshotCache.size >= MAX_CACHE_SYMBOLS) {
    const oldestKey = snapshotCache.keys().next().value;
    if (oldestKey !== undefined) snapshotCache.delete(oldestKey);
  }
  snapshotCache.set(key, { fetchedAt: Date.now(), snapshot });
  return snapshot;
}

export function clearMtfHudCache(symbol?: string): void {
  if (symbol) {
    snapshotCache.delete(symbol.trim().toUpperCase());
    return;
  }
  snapshotCache.clear();
}
