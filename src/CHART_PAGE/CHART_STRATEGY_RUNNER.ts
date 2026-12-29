// src/CHART_PAGE/CHART_STRATEGY_RUNNER.ts
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/CHART_STRATEGY_RUNNER.ts — STEP 09 (FILE 08/19)
 * STRATEGIES_LIB BRIDGE: 3 PERMANENT OVERLAYS + SINGLE #1 RANKED R:R SIGNAL
 * ============================================================================
 *
 * Single Responsibility:
 *   Execute `STRATEGIES_LIB` cleanly against the active chart candle slice
 *   (supports live charts AND zero-lookahead Replay slices):
 *     - Runs the 3 permanent box-free structural overlays (`DEALER_GEX_DRIFT`,
 *       `VOLUME_PROFILE_ENGINE`, `MARKET_PROFILE_TPO`).
 *     - Runs the matching `INTRADAY` (41) or `SWING` (27) strategies and
 *       selects ONLY the single #1 ranked `BoxEligibleSignal` (`rr >= 1.5`).
 *     - Extracts normalized horizontal price levels for KLineChart overlays.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `createDefaultStrategyRegistry`, `buildFeatureFrame`,
 *              `inferMarketRegime`, `selectPrimaryStrategy` from
 *              `../STRATEGIES_LIB`; `spotCandlesToOhlcCandles` from
 *              `./CHART_ADAPTER`.
 *   - Exports: `evaluateChartStrategies`, `extractOverlayLines`.
 *   - State:   Single memoized `StrategyRegistry` instance.
 *
 * Connected Modules:
 *   - Upstream:   `src/STRATEGIES_LIB`, `CHART_ADAPTER.ts`, `CHART_TYPES.ts`.
 *   - Downstream: `CHART_PAGE.tsx`, `CHART_OVERLAYS_REG.ts`.
 * ============================================================================
 */

import type { SpotCandle } from "../DATA_HUB";
import {
  buildFeatureFrame,
  createDefaultStrategyRegistry,
  inferMarketRegime,
  selectPrimaryStrategy,
  type FeatureFrame,
  type OverlayDataRecord,
  type StrategyRegistry,
  type StructuralOverlayPayload,
} from "../STRATEGIES_LIB";
import { spotCandlesToOhlcCandles } from "./CHART_ADAPTER";
import type {
  ChartOverlayToggles,
  ChartStrategyEvalResult,
  ChartTimeframe,
  ExtractedOverlayLine,
} from "./CHART_TYPES";

let sharedRegistry: StrategyRegistry | null = null;

function getSharedRegistry(): StrategyRegistry {
  if (!sharedRegistry) {
    sharedRegistry = createDefaultStrategyRegistry();
  }
  return sharedRegistry;
}

/**
 * Evaluates all 3 permanent overlays + single #1 ranked strategy signal on the
 * supplied candles (pass Replay slice for zero-lookahead replay!).
 */
export function evaluateChartStrategies(
  symbol: string,
  timeframe: ChartTimeframe,
  candles: readonly SpotCandle[],
): {
  readonly frame: FeatureFrame | null;
  readonly result: ChartStrategyEvalResult;
} {
  if (candles.length < 25) {
    return {
      frame: null,
      result: {
        regime: "UNKNOWN",
        overlays: [],
        primarySignal: null,
        runnerUpCount: 0,
        asOfMs: candles.length > 0 ? candles[candles.length - 1]?.time ?? 0 : 0,
        evaluatedCount: 0,
      },
    };
  }

  const registry = getSharedRegistry();
  const ohlc = spotCandlesToOhlcCandles(candles);
  const frame = buildFeatureFrame({
    symbol: symbol.toUpperCase(),
    timeframe,
    candles: ohlc,
  });

  const evalIndex = frame.length - 1;
  const spotPrice = frame.close[evalIndex] ?? 0;
  const regime = inferMarketRegime(frame);

  // Run permanent structural overlays first (compile-time box-free)
  const overlays: StructuralOverlayPayload[] = [];
  for (const ovDesc of registry.getEnabledOverlays()) {
    try {
      const out = ovDesc.evaluate({
        frame,
        evalIndex,
        regime,
        spotPrice,
      });
      if (out.kind === "OVERLAY") {
        overlays.push(out);
      }
    } catch {
      // Isolate individual overlay errors so chart never crashes.
    }
  }

  // Run selector for single #1 ranked signal box
  const selection = selectPrimaryStrategy(registry, {
    frame,
    evalIndex,
    regime,
    overlays,
    spotPrice,
  });

  const primarySignal = selection.primary;

  const rawOverlays =
    selection.overlays.length > 0 ? selection.overlays : overlays;
  const dedupedById = new Map<string, StructuralOverlayPayload>();
  for (const ov of rawOverlays) {
    dedupedById.set(ov.id, ov);
  }

  return {
    frame,
    result: {
      regime: selection.regime,
      overlays: Array.from(dedupedById.values()),
      primarySignal,
      runnerUpCount: selection.runnersUp.length,
      asOfMs: selection.asOfMs,
      evaluatedCount: selection.telemetry.evaluatedSignals,
    },
  };
}

function readNum(data: OverlayDataRecord, keys: readonly string[]): number | null {
  for (const key of keys) {
    const val = data[key];
    if (typeof val === "number" && Number.isFinite(val) && val > 0) {
      return Math.round(val * 100) / 100;
    }
  }
  return null;
}

/**
 * Extracts labeled horizontal structural level lines from the 3 permanent
 * overlays (`GEX`, `Volume Profile`, `TPO`) respecting user toggles.
 */
export function extractOverlayLines(
  overlays: readonly StructuralOverlayPayload[],
  toggles: Pick<ChartOverlayToggles, "gex" | "volumeProfile" | "tpo">,
): readonly ExtractedOverlayLine[] {
  const lines: ExtractedOverlayLine[] = [];

  for (const ov of overlays) {
    const d = ov.data;
    const type = ov.overlayType;

    if (toggles.gex && (type === "DEALER_GEX_DRIFT" || ov.id.includes("GEX"))) {
      const flip = readNum(d, ["zeroGammaFlip", "gammaFlip", "flipLevel", "zeroGamma"]);
      const callWall = readNum(d, ["callWall", "maxCallGexStrike", "callGexWall"]);
      const putWall = readNum(d, ["putWall", "maxPutGexStrike", "putGexWall"]);
      if (flip !== null) {
        lines.push({ id: "gex_flip", label: "GEX Flip", price: flip, category: "GEX", tone: "warn", dashed: true });
      }
      if (callWall !== null) {
        lines.push({ id: "gex_call", label: "Call GEX Wall", price: callWall, category: "GEX", tone: "down" });
      }
      if (putWall !== null) {
        lines.push({ id: "gex_put", label: "Put GEX Wall", price: putWall, category: "GEX", tone: "up" });
      }
    }

    if (toggles.volumeProfile && (type === "VOLUME_PROFILE_ENGINE" || ov.id.includes("VOLUME_PROFILE"))) {
      const poc = readNum(d, ["poc", "pocPrice", "vpoc"]);
      const vah = readNum(d, ["vah", "vahPrice", "valueAreaHigh"]);
      const val = readNum(d, ["val", "valPrice", "valueAreaLow"]);
      if (poc !== null) {
        lines.push({ id: "vp_poc", label: "VP POC", price: poc, category: "VP", tone: "accent" });
      }
      if (vah !== null) {
        lines.push({ id: "vp_vah", label: "VP VAH", price: vah, category: "VP", tone: "neutral", dashed: true });
      }
      if (val !== null) {
        lines.push({ id: "vp_val", label: "VP VAL", price: val, category: "VP", tone: "neutral", dashed: true });
      }
    }

    if (toggles.tpo && (type === "MARKET_PROFILE_TPO" || ov.id.includes("TPO"))) {
      const poc = readNum(d, ["poc", "tpoPoc", "pocPrice"]);
      const ibh = readNum(d, ["ibHigh", "ibh"]);
      const ibl = readNum(d, ["ibLow", "ibl"]);
      const vah = readNum(d, ["vah", "valueAreaHigh"]);
      const val = readNum(d, ["val", "valueAreaLow"]);
      if (poc !== null) {
        lines.push({ id: "tpo_poc", label: "TPO POC", price: poc, category: "TPO", tone: "accent", dashed: true });
      }
      if (ibh !== null) {
        lines.push({ id: "tpo_ibh", label: "IB High", price: ibh, category: "TPO", tone: "up", dashed: true });
      }
      if (ibl !== null) {
        lines.push({ id: "tpo_ibl", label: "IB Low", price: ibl, category: "TPO", tone: "down", dashed: true });
      }
      if (vah !== null) {
        lines.push({ id: "tpo_vah", label: "TPO VAH", price: vah, category: "TPO", tone: "neutral", dashed: true });
      }
      if (val !== null) {
        lines.push({ id: "tpo_val", label: "TPO VAL", price: val, category: "TPO", tone: "neutral", dashed: true });
      }
    }
  }

  return lines;
}
