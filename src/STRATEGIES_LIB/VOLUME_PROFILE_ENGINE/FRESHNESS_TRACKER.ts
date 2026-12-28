// src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/FRESHNESS_TRACKER.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/FRESHNESS_TRACKER.ts (#19)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Tracks whether historical `POC`, `VAH`, `VAL`, `HVN`, and `LVN` profile
 *   levels are `"VIRGIN"`, `"TESTED"`, or `"CONSUMED"` across subsequent
 *   valid `FeatureFrame` bars, and builds the flat `VOLUME_PROFILE_ENGINE`
 *   `StructuralOverlayPayload` + ready `OverlayStrategyDescriptor`. Zero trade
 *   boxes, zero UI, zero fabricated volume.
 *
 * INPUTS:
 *   - `FeatureFrame`, `StrategyContext`, `OverlayStrategyDescriptor`,
 *     `StrategyNeutralResult`, `OverlayDataRecord`, `StructuralOverlayPayload`
 *     (from `../CORE`)
 *   - Profile outputs from #15 (`VPVR_HISTOGRAM_ENGINE`), #16 (`VAH_VAL_BOUNDS`),
 *     #17 (`LVN_NODE_DETECTOR`), and #18 (`VALUE_MIGRATION`)
 *
 * EXPORTS:
 *   - Types: ProfileLevelKind, LevelFreshnessState, ProfileLevelCandidate,
 *     TrackedProfileLevel, FreshnessTrackerConfig, FreshnessTrackerConfigPatch,
 *     FreshnessTrackerResult, VolumeProfileContext
 *   - Constants: DEFAULT_FRESHNESS_TRACKER_CONFIG
 *   - Functions: trackProfileLevelFreshness, toVolumeProfileOverlayPayload,
 *     createVolumeProfileOverlayDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless tracker).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../CORE`, #15–#18 inside `VOLUME_PROFILE_ENGINE/`
 *   - Downstream: `index.ts` (#20), `CORE/STRATEGY_REGISTRY.ts` (#07),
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
import type {
  ValueAreaConfigPatch,
  ValueAreaResult,
} from "./VAH_VAL_BOUNDS";
import { computeValueAreaBounds } from "./VAH_VAL_BOUNDS";
import type {
  ValueMigrationConfigPatch,
  ValueMigrationKind,
  ValueMigrationResult,
} from "./VALUE_MIGRATION";
import { computeValueMigration } from "./VALUE_MIGRATION";
import type {
  VolumeNodeConfigPatch,
  VolumeNodeDetectionResult,
} from "./LVN_NODE_DETECTOR";
import { detectVolumeProfileNodes } from "./LVN_NODE_DETECTOR";
import type {
  VolumeProfileBias,
  VpvrHistogramConfigPatch,
  VpvrHistogramResult,
} from "./VPVR_HISTOGRAM_ENGINE";
import { computeVpvrHistogram } from "./VPVR_HISTOGRAM_ENGINE";

/** Structural Volume Profile level kinds tracked for freshness. */
export type ProfileLevelKind = "POC" | "VAH" | "VAL" | "HVN" | "LVN";

/** Auction-market freshness state for a historical profile level. */
export type LevelFreshnessState = "VIRGIN" | "TESTED" | "CONSUMED";

/** Input level candidate to track across subsequent bars. */
export interface ProfileLevelCandidate {
  readonly kind: ProfileLevelKind;
  readonly price: number;
  readonly originIndex: number;
  readonly label?: string;
}

/** Evaluated freshness record for a single profile level. */
export interface TrackedProfileLevel {
  readonly kind: ProfileLevelKind;
  readonly price: number;
  readonly originIndex: number;
  readonly state: LevelFreshnessState;
  readonly touchCount: number;
  readonly acceptanceBarCount: number;
  readonly lastTouchIndex: number;
}

/** Configuration for touch tolerance and acceptance/consumption thresholds. */
export interface FreshnessTrackerConfig {
  readonly touchToleranceBps: number;
  readonly consumeAcceptanceBars: number;
}

/** Optional partial overrides for `FreshnessTrackerConfig`. */
export interface FreshnessTrackerConfigPatch {
  readonly touchToleranceBps?: number;
  readonly consumeAcceptanceBars?: number;
}

/** Freshness tracker output (no entry/SL/target/RR fields). */
export interface FreshnessTrackerResult {
  readonly available: boolean;
  readonly levels: readonly TrackedProfileLevel[];
  readonly virginCount: number;
  readonly testedCount: number;
  readonly consumedCount: number;
  readonly virginPoc: boolean;
  readonly nearestVirginPocPrice: number | null;
}

/** Optional `StrategyContext` extension carrying profile evaluation options. */
export interface VolumeProfileContext extends StrategyContext {
  readonly volumeProfile?: {
    readonly histogram?: VpvrHistogramConfigPatch;
    readonly valueArea?: ValueAreaConfigPatch;
    readonly nodes?: VolumeNodeConfigPatch;
    readonly migration?: ValueMigrationConfigPatch;
    readonly freshness?: FreshnessTrackerConfigPatch;
  };
}

/** Default tolerance (15 bps) and acceptance-bar count (3 bars) for consumption. */
export const DEFAULT_FRESHNESS_TRACKER_CONFIG: FreshnessTrackerConfig =
  Object.freeze({
    touchToleranceBps: 15,
    consumeAcceptanceBars: 3,
  });

function isPosFinite(v: number): boolean {
  return Number.isFinite(v) && v > 0;
}

function resolveFreshnessConfig(
  patch?: FreshnessTrackerConfigPatch
): FreshnessTrackerConfig {
  const d = DEFAULT_FRESHNESS_TRACKER_CONFIG;
  const tol =
    patch?.touchToleranceBps !== undefined &&
    Number.isFinite(patch.touchToleranceBps) &&
    patch.touchToleranceBps >= 0
      ? patch.touchToleranceBps
      : d.touchToleranceBps;

  const consumeBars =
    patch?.consumeAcceptanceBars !== undefined &&
    Number.isFinite(patch.consumeAcceptanceBars) &&
    patch.consumeAcceptanceBars >= 1
      ? Math.trunc(patch.consumeAcceptanceBars)
      : d.consumeAcceptanceBars;

  return { touchToleranceBps: tol, consumeAcceptanceBars: consumeBars };
}
/**
 * Tracks whether `POC`, `VAH`, `VAL`, `HVN`, and `LVN` levels remain
 * `"VIRGIN"`, become `"TESTED"`, or are `"CONSUMED"` across subsequent
 * valid bars in `frame`. Pure and deterministic (no mutations).
 */
export function trackProfileLevelFreshness(
  frame: FeatureFrame,
  candidates: readonly ProfileLevelCandidate[],
  configPatch?: FreshnessTrackerConfigPatch
): FreshnessTrackerResult {
  const cfg = resolveFreshnessConfig(configPatch);
  const n = frame.length;

  if (n === 0 || !Array.isArray(candidates) || candidates.length === 0) {
    return {
      available: false,
      levels: [],
      virginCount: 0,
      testedCount: 0,
      consumedCount: 0,
      virginPoc: false,
      nearestVirginPocPrice: null,
    };
  }

  const tolRatio = cfg.touchToleranceBps / 10000;
  const levels: TrackedProfileLevel[] = [];

  let virginCount = 0;
  let testedCount = 0;
  let consumedCount = 0;
  let virginPoc = false;
  let nearestVirginPocPrice: number | null = null;
  let bestPocDist = Infinity;

  let lastClose = NaN;
  for (let i = n - 1; i >= 0; i -= 1) {
    if (frame.validMask[i] === 1 && isPosFinite(frame.close[i])) {
      lastClose = frame.close[i];
      break;
    }
  }

  for (let c = 0; c < candidates.length; c += 1) {
    const cand = candidates[c];
    if (!isPosFinite(cand.price)) continue;

    const startScan = Math.max(0, Math.trunc(cand.originIndex) + 1);
    const band = cand.price * tolRatio;

    let touchCount = 0;
    let acceptanceBarCount = 0;
    let lastTouchIndex = -1;

    for (let i = startScan; i < n; i += 1) {
      if (frame.validMask[i] !== 1) continue;
      const hi = frame.high[i];
      const lo = frame.low[i];
      const cl = frame.close[i];
      if (!isPosFinite(hi) || !isPosFinite(lo) || !isPosFinite(cl) || hi < lo) {
        continue;
      }

      const touched = hi >= cand.price - band && lo <= cand.price + band;
      if (touched) {
        touchCount += 1;
        lastTouchIndex = i;
      }

      const acceptedBeyond =
        Math.abs(cl - cand.price) > band &&
        ((cl > cand.price + band && lo > cand.price - band) ||
          (cl < cand.price - band && hi < cand.price + band));
      if (acceptedBeyond) {
        acceptanceBarCount += 1;
      }
    }

    const state: LevelFreshnessState =
      acceptanceBarCount >= cfg.consumeAcceptanceBars
        ? "CONSUMED"
        : touchCount > 0
          ? "TESTED"
          : "VIRGIN";

    if (state === "VIRGIN") {
      virginCount += 1;
      if (cand.kind === "POC") {
        virginPoc = true;
        if (Number.isFinite(lastClose)) {
          const dist = Math.abs(lastClose - cand.price);
          if (dist < bestPocDist) {
            bestPocDist = dist;
            nearestVirginPocPrice = cand.price;
          }
        }
      }
    } else if (state === "TESTED") {
      testedCount += 1;
    } else {
      consumedCount += 1;
    }

    levels.push({
      kind: cand.kind,
      price: cand.price,
      originIndex: cand.originIndex,
      state,
      touchCount,
      acceptanceBarCount,
      lastTouchIndex,
    });
  }

  return {
    available: levels.length > 0,
    levels,
    virginCount,
    testedCount,
    consumedCount,
    virginPoc,
    nearestVirginPocPrice,
  };
}

/**
 * Converts Volume Profile outputs (#15–#19) into a flat
 * `VOLUME_PROFILE_ENGINE` `StructuralOverlayPayload` matching selector
 * confluence keys (`bias`: `"BULLISH" | "BEARISH" | "NEUTRAL" | "UNAVAILABLE"`).
 */
export function toVolumeProfileOverlayPayload(
  frame: FeatureFrame,
  histogram: VpvrHistogramResult,
  valueArea: ValueAreaResult,
  migration: ValueMigrationResult,
  freshness: FreshnessTrackerResult,
  id: string = "VOLUME_PROFILE_ENGINE",
  name: string = "Volume Profile Engine"
): StructuralOverlayPayload {
  const available = histogram.available && histogram.totalVolume > 0;
  const bias: VolumeProfileBias = !available
    ? "UNAVAILABLE"
    : valueArea.available
      ? valueArea.bias
      : migration.available
        ? migration.bias
        : "NEUTRAL";

  const data: OverlayDataRecord = {
    bias,
    available,
    poc: valueArea.available ? valueArea.pocPrice : histogram.available ? histogram.pocPrice : null,
    vah: valueArea.available ? valueArea.vahPrice : null,
    val: valueArea.available ? valueArea.valPrice : null,
    totalVolume: available ? histogram.totalVolume : 0,
    migration: migration.available ? migration.migration : "UNAVAILABLE",
    virginPoc: freshness.available ? freshness.virginPoc : false,
    virginCount: freshness.virginCount,
    testedCount: freshness.testedCount,
    consumedCount: freshness.consumedCount,
  };

  return {
    kind: "OVERLAY",
    id,
    name,
    category: "OVERLAY",
    overlayType: "VOLUME_PROFILE_ENGINE",
    symbol: frame.symbol,
    timeframe: frame.timeframe,
    asOfMs: frame.length > 0 ? frame.timestampsMs[frame.length - 1] : 0,
    data,
  };
}

/** Creates an `OverlayStrategyDescriptor` ready for `CORE/STRATEGY_REGISTRY`. */
export function createVolumeProfileOverlayDescriptor(
  id: string = "VOLUME_PROFILE_ENGINE",
  name: string = "Volume Profile Engine",
  defaultEnabled: boolean = true
): OverlayStrategyDescriptor {
  return {
    id,
    name,
    category: "OVERLAY",
    group: "OVERLAY",
    overlayType: "VOLUME_PROFILE_ENGINE",
    timeframes: ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d"],
    minStructuralRR: 0,
    defaultEnabled,
    evaluate: (
      ctx: StrategyContext
    ): StructuralOverlayPayload | StrategyNeutralResult => {
      const frame = ctx.frame;
      const ext = ctx as VolumeProfileContext;
      const vpCfg = ext.volumeProfile;

      const hist = computeVpvrHistogram(frame, vpCfg?.histogram);
      if (!hist.available || hist.totalVolume <= 0) {
        return {
          kind: "NONE",
          id,
          symbol: ctx.symbol,
          timeframe: ctx.timeframe,
          asOfMs: ctx.asOfMs,
          reason: "VOLUME_PROFILE_UNAVAILABLE",
        };
      }

      const va = computeValueAreaBounds(hist, vpCfg?.valueArea);
      const nodes: VolumeNodeDetectionResult = detectVolumeProfileNodes(
        hist,
        vpCfg?.nodes
      );
      const migration = computeValueMigration(frame, vpCfg?.migration);

      const candidates: ProfileLevelCandidate[] = [
        { kind: "POC", price: hist.pocPrice, originIndex: hist.endIndex - 1 },
      ];
      if (va.available) {
        candidates.push(
          { kind: "VAH", price: va.vahPrice, originIndex: hist.endIndex - 1 },
          { kind: "VAL", price: va.valPrice, originIndex: hist.endIndex - 1 }
        );
      }
      for (let i = 0; i < nodes.hvnNodes.length; i += 1) {
        candidates.push({
          kind: "HVN",
          price: nodes.hvnNodes[i].price,
          originIndex: hist.endIndex - 1,
        });
      }
      for (let i = 0; i < nodes.lvnNodes.length; i += 1) {
        candidates.push({
          kind: "LVN",
          price: nodes.lvnNodes[i].price,
          originIndex: hist.endIndex - 1,
        });
      }

      const freshness = trackProfileLevelFreshness(
        frame,
        candidates,
        vpCfg?.freshness
      );

      return toVolumeProfileOverlayPayload(
        frame,
        hist,
        va,
        migration,
        freshness,
        id,
        name
      );
    },
  };
}
