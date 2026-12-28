// src/STRATEGIES_LIB/MARKET_PROFILE_TPO/THIN_PROFILE_TREND.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/MARKET_PROFILE_TPO/THIN_PROFILE_TREND.ts — (#26)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Detects elongated TPO trend-day profiles (single-print zones, IB
 *   extension multiple, low TPO density, close location), aggregates the
 *   full `MARKET_PROFILE_TPO` overlay summary (`balance`, `shape`, `dayType`,
 *   `poc`, `vah`, `val`, `ibHigh`, `ibLow`, `singlePrintCount`), and builds
 *   the flat `StructuralOverlayPayload` + ready `OverlayStrategyDescriptor`.
 *   Zero trade boxes, zero UI, zero fake prints.
 *
 * INPUTS:
 *   - `FeatureFrame`, `StrategyContext`, `OverlayStrategyDescriptor`,
 *     `StrategyNeutralResult`, `OverlayDataRecord`, `StructuralOverlayPayload`
 *     (from `../CORE`)
 *   - Profile outputs from #21 (`TPO_DISTRIBUTION_ENGINE`),
 *     #22 (`INITIAL_BALANCE_EXT`), #23 (`P_SHAPE_BULLISH`),
 *     #24 (`B_SHAPE_BEARISH`), and #25 (`D_SHAPE_BALANCE`)
 *
 * EXPORTS:
 *   - Types: TpoDominantShape, ThinProfileConfig, ThinProfileConfigPatch,
 *     ThinProfileResult, MarketProfileTpoContext
 *   - Constants: DEFAULT_THIN_PROFILE_CONFIG
 *   - Functions: detectThinProfileTrend, toMarketProfileTpoOverlayPayload,
 *     createMarketProfileTpoOverlayDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless detector).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../CORE`, #21–#25 inside `MARKET_PROFILE_TPO/`
 *   - Downstream: `index.ts` (#27), `CORE/STRATEGY_REGISTRY.ts` (#07),
 *     `CORE/STRATEGY_SELECTOR.ts` (#08)
 * ============================================================================
 */

import type {
  FeatureFrame,
  OverlayDataRecord,
  OverlayStrategyDescriptor,
  StrategyContext,
  StrategyNeutralResult,
  StructuralOverlayPayload,
} from "../CORE";
import { sliceFeatureFrame } from "../CORE";
import type {
  BShapeConfigPatch,
  BShapeDetectionResult,
} from "./B_SHAPE_BEARISH";
import { detectBShapeBearish } from "./B_SHAPE_BEARISH";
import type {
  DShapeConfigPatch,
  DShapeDetectionResult,
} from "./D_SHAPE_BALANCE";
import { detectDShapeBalance } from "./D_SHAPE_BALANCE";
import type {
  InitialBalanceConfigPatch,
  InitialBalanceResult,
  TpoDayType,
} from "./INITIAL_BALANCE_EXT";
import { computeInitialBalanceExt } from "./INITIAL_BALANCE_EXT";
import type {
  PShapeConfigPatch,
  PShapeDetectionResult,
} from "./P_SHAPE_BULLISH";
import { detectPShapeBullish } from "./P_SHAPE_BULLISH";
import type {
  TpoBalanceState,
  TpoDistributionConfigPatch,
  TpoDistributionResult,
} from "./TPO_DISTRIBUTION_ENGINE";
import { computeTpoDistribution } from "./TPO_DISTRIBUTION_ENGINE";

/** Dominant auction shape classification across #23–#26. */
export type TpoDominantShape =
  | "TREND_THIN"
  | "P_SHAPE"
  | "B_SHAPE"
  | "D_SHAPE"
  | "MIXED"
  | "UNAVAILABLE";

/** Thresholds for detecting an elongated thin-profile trend day. */
export interface ThinProfileConfig {
  readonly minSinglePrintRatio: number;
  readonly minExtensionMultiple: number;
  readonly maxAvgTposPerRow: number;
}

/** Optional partial overrides for `ThinProfileConfig`. */
export interface ThinProfileConfigPatch {
  readonly minSinglePrintRatio?: number;
  readonly minExtensionMultiple?: number;
  readonly maxAvgTposPerRow?: number;
}

/** Thin-profile trend detection result (no entry/SL/target/RR fields). */
export interface ThinProfileResult {
  readonly available: boolean;
  readonly detected: boolean;
  readonly strength: number;
  readonly singlePrintRatio: number;
  readonly extensionMultiple: number;
  readonly avgTposPerRow: number;
  readonly closeLocationPct: number;
  readonly balance: TpoBalanceState;
  readonly reason: string;
}

/** Optional `StrategyContext` extension carrying TPO evaluation options. */
export interface MarketProfileTpoContext extends StrategyContext {
  readonly marketProfileTpo?: {
    readonly targetDayKey?: number;
    readonly distribution?: TpoDistributionConfigPatch;
    readonly initialBalance?: InitialBalanceConfigPatch;
    readonly pShape?: PShapeConfigPatch;
    readonly bShape?: BShapeConfigPatch;
    readonly dShape?: DShapeConfigPatch;
    readonly thinTrend?: ThinProfileConfigPatch;
  };
}

/** Default thresholds for elongated trend-day profiles. */
export const DEFAULT_THIN_PROFILE_CONFIG: ThinProfileConfig = Object.freeze({
  minSinglePrintRatio: 0.16,
  minExtensionMultiple: 1.75,
  maxAvgTposPerRow: 3.5,
});

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

function resolveThinConfig(patch?: ThinProfileConfigPatch): ThinProfileConfig {
  const d = DEFAULT_THIN_PROFILE_CONFIG;
  const sp =
    patch?.minSinglePrintRatio !== undefined &&
    Number.isFinite(patch.minSinglePrintRatio) &&
    patch.minSinglePrintRatio > 0 &&
    patch.minSinglePrintRatio < 1
      ? patch.minSinglePrintRatio
      : d.minSinglePrintRatio;
  const ext =
    patch?.minExtensionMultiple !== undefined &&
    Number.isFinite(patch.minExtensionMultiple) &&
    patch.minExtensionMultiple >= 1
      ? patch.minExtensionMultiple
      : d.minExtensionMultiple;
  const avg =
    patch?.maxAvgTposPerRow !== undefined &&
    Number.isFinite(patch.maxAvgTposPerRow) &&
    patch.maxAvgTposPerRow > 0
      ? patch.maxAvgTposPerRow
      : d.maxAvgTposPerRow;

  return {
    minSinglePrintRatio: sp,
    minExtensionMultiple: ext,
    maxAvgTposPerRow: avg,
  };
}
function resolveLastFiniteTimestampMs(
  frame: FeatureFrame,
  endIndex?: number
): number {
  const n = frame.length;
  const upper =
    endIndex !== undefined && Number.isFinite(endIndex)
      ? Math.max(0, Math.min(n, Math.trunc(endIndex)))
      : n;
  for (let i = upper - 1; i >= 0; i -= 1) {
    const ts = frame.timestampsMs[i];
    if (Number.isFinite(ts) && ts > 0) return ts;
  }
  return 0;
}

/**
 * Evaluates whether a TPO session forms an elongated thin-profile trend day
 * using single-print ratio, IB extension multiple, TPO density, and close
 * location. Pure and deterministic.
 */
export function detectThinProfileTrend(
  tpo: TpoDistributionResult,
  ib: InitialBalanceResult,
  configPatch?: ThinProfileConfigPatch
): ThinProfileResult {
  const cfg = resolveThinConfig(configPatch);

  if (!tpo.available || tpo.rowCount <= 0 || tpo.totalTpos <= 0) {
    return {
      available: false,
      detected: false,
      strength: 0,
      singlePrintRatio: 0,
      extensionMultiple: 0,
      avgTposPerRow: 0,
      closeLocationPct: 0.5,
      balance: "UNAVAILABLE",
      reason: "TPO_UNAVAILABLE",
    };
  }

  const singlePrintRatio = tpo.singlePrintCount / tpo.rowCount;
  const avgTposPerRow = tpo.totalTpos / tpo.rowCount;
  const extensionMultiple = ib.available ? ib.extMultiple : 0;

  const span = tpo.maxPrice - tpo.minPrice;
  const closeLocationPct =
    span > 0 ? clamp01((tpo.lastValidClose - tpo.minPrice) / span) : 0.5;

  const spOk = singlePrintRatio >= cfg.minSinglePrintRatio;
  // Fail closed when Initial Balance is unavailable.
  const extOk = ib.available && extensionMultiple >= cfg.minExtensionMultiple;
  const densityOk = avgTposPerRow <= cfg.maxAvgTposPerRow;
  const detected = spOk && extOk && densityOk;

  const spScore = clamp01(singlePrintRatio / Math.max(cfg.minSinglePrintRatio * 2, 0.01));
  const extScore = ib.available ? clamp01((extensionMultiple - 1) / 2) : 0;
  const densityScore = clamp01(1 - avgTposPerRow / Math.max(cfg.maxAvgTposPerRow * 2, 1));
  const strength = clamp01(0.4 * spScore + 0.35 * extScore + 0.25 * densityScore);

  const reason = detected
    ? "THIN_TREND_PROFILE_CONFIRMED"
    : !spOk
      ? "SINGLE_PRINTS_LOW"
      : !ib.available
        ? "IB_UNAVAILABLE"
        : !extOk
          ? "IB_EXTENSION_LOW"
          : "TPO_DENSITY_TOO_HIGH";

  return {
    available: true,
    detected,
    strength,
    singlePrintRatio,
    extensionMultiple,
    avgTposPerRow,
    closeLocationPct,
    balance: tpo.balance,
    reason,
  };
}

function resolveDominantShape(
  thin: ThinProfileResult,
  pShape: PShapeDetectionResult,
  bShape: BShapeDetectionResult,
  dShape: DShapeDetectionResult
): TpoDominantShape {
  if (!thin.available) return "UNAVAILABLE";
  if (thin.detected) return "TREND_THIN";
  if (pShape.detected && !bShape.detected) return "P_SHAPE";
  if (bShape.detected && !pShape.detected) return "B_SHAPE";
  if (dShape.detected) return "D_SHAPE";
  return "MIXED";
}

/**
 * Converts full `MARKET_PROFILE_TPO` outputs (#21–#26) into a flat
 * `StructuralOverlayPayload` matching selector confluence keys
 * (`balance`: `"ABOVE_VALUE" | "BELOW_VALUE" | "INSIDE_VALUE" | "UNAVAILABLE"`).
 */
export function toMarketProfileTpoOverlayPayload(
  frame: FeatureFrame,
  tpo: TpoDistributionResult,
  ib: InitialBalanceResult,
  pShape: PShapeDetectionResult,
  bShape: BShapeDetectionResult,
  dShape: DShapeDetectionResult,
  thin: ThinProfileResult,
  id: string = "MARKET_PROFILE_TPO",
  name: string = "Market Profile TPO"
): StructuralOverlayPayload {
  const balance: TpoBalanceState = tpo.available ? tpo.balance : "UNAVAILABLE";
  const dayType: TpoDayType = ib.available ? ib.dayType : "UNAVAILABLE";
  const shape = resolveDominantShape(thin, pShape, bShape, dShape);

  const data: OverlayDataRecord = {
    balance,
    available: tpo.available,
    dayKey: tpo.dayKey,
    dayType,
    shape,
    poc: tpo.available ? tpo.pocPrice : null,
    vah: tpo.available ? tpo.tpoVah : null,
    val: tpo.available ? tpo.tpoVal : null,
    ibHigh: ib.available ? ib.ibHigh : null,
    ibLow: ib.available ? ib.ibLow : null,
    ibComplete: ib.ibComplete,
    singlePrintCount: tpo.singlePrintCount,
    closeLocationPct: thin.available ? thin.closeLocationPct : null,
    strength: thin.available ? thin.strength : null,
    thinTrendDetected: thin.detected,
    pShapeDetected: pShape.detected,
    bShapeDetected: bShape.detected,
    dShapeDetected: dShape.detected,
  };

  return {
    kind: "OVERLAY",
    id,
    name,
    overlayType: "MARKET_PROFILE_TPO",
    symbol: frame.symbol,
    timeframe: frame.timeframe,
    asOfMs: resolveLastFiniteTimestampMs(
      frame,
      tpo.available ? tpo.endIndex : undefined
    ),
    data,
  };
}

/** Creates an `OverlayStrategyDescriptor` ready for `CORE/STRATEGY_REGISTRY`. */
export function createMarketProfileTpoOverlayDescriptor(
  id: string = "MARKET_PROFILE_TPO",
  name: string = "Market Profile TPO",
  defaultEnabled: boolean = true
): OverlayStrategyDescriptor {
  return {
    id,
    name,
    category: "OVERLAY",
    group: "OVERLAY",
    overlayType: "MARKET_PROFILE_TPO",
    timeframes: ["1m", "3m", "5m", "15m", "30m", "1h", "1d"],
    minStructuralRR: 0,
    defaultEnabled,
    evaluate: (
      ctx: StrategyContext
    ): StructuralOverlayPayload | StrategyNeutralResult => {
      const parentFrame = ctx.frame;
      if (parentFrame.length === 0) {
        return {
          kind: "NONE",
          id,
          asOfMs: 0,
          reason: "TPO_SESSION_UNAVAILABLE",
        };
      }

      const evalEnd = Number.isFinite(ctx.evalIndex)
        ? Math.max(1, Math.min(parentFrame.length, Math.trunc(ctx.evalIndex) + 1))
        : parentFrame.length;
      const frame = sliceFeatureFrame(parentFrame, 0, evalEnd);

      const ext = ctx as MarketProfileTpoContext;
      const cfg = ext.marketProfileTpo;

      const tpo = computeTpoDistribution(
        frame,
        cfg?.distribution,
        cfg?.targetDayKey
      );
      if (!tpo.available) {
        return {
          kind: "NONE",
          id,
          asOfMs: resolveLastFiniteTimestampMs(frame),
          reason: "TPO_SESSION_UNAVAILABLE",
        };
      }

      const ib = computeInitialBalanceExt(
        frame,
        cfg?.initialBalance,
        tpo,
        cfg?.targetDayKey
      );
      const pShape = detectPShapeBullish(tpo, cfg?.pShape);
      const bShape = detectBShapeBearish(tpo, cfg?.bShape);
      const dShape = detectDShapeBalance(tpo, cfg?.dShape);
      const thin = detectThinProfileTrend(tpo, ib, cfg?.thinTrend);

      return toMarketProfileTpoOverlayPayload(
        frame,
        tpo,
        ib,
        pShape,
        bShape,
        dShape,
        thin,
        id,
        name
      );
    },
  };
}
