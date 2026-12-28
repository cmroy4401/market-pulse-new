// src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/index.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/index.ts — STEP 03 (#20)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Clean barrel for `src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/` (#15–#19),
 *   re-exporting all public values and `export type` contracts with zero
 *   missing names, zero duplicates, and zero circular imports.
 *
 * INPUTS:
 *   - Modules #15–#19 inside `src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/`
 *
 * EXPORTS:
 *   - All public value & type exports from `VPVR_HISTOGRAM_ENGINE`,
 *     `VAH_VAL_BOUNDS`, `LVN_NODE_DETECTOR`, `VALUE_MIGRATION`, and
 *     `FRESHNESS_TRACKER`.
 *
 * IN-MEMORY STATE:
 *   None (pure barrel module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `VPVR_HISTOGRAM_ENGINE.ts` (#15) through `FRESHNESS_TRACKER.ts` (#19)
 *   - Downstream: `src/STRATEGIES_LIB/index.ts`, `CORE/STRATEGY_REGISTRY.ts` (#07)
 * ============================================================================
 */

export {
  DEFAULT_VPVR_HISTOGRAM_CONFIG,
  computeVpvrHistogram,
  toVpvrOverlayPayload,
} from "./VPVR_HISTOGRAM_ENGINE";
export type {
  VolumeProfileBias,
  VpvrHistogramConfig,
  VpvrHistogramConfigPatch,
  VpvrHistogramResult,
} from "./VPVR_HISTOGRAM_ENGINE";

export {
  DEFAULT_VALUE_AREA_CONFIG,
  computeValueAreaBounds,
  toValueAreaOverlayPayload,
} from "./VAH_VAL_BOUNDS";
export type {
  ValueAreaTieBreak,
  ValueAreaConfig,
  ValueAreaConfigPatch,
  ValueAreaResult,
} from "./VAH_VAL_BOUNDS";

export {
  DEFAULT_VOLUME_NODE_CONFIG,
  detectVolumeProfileNodes,
  toVolumeNodeOverlayPayload,
} from "./LVN_NODE_DETECTOR";
export type {
  VolumeNodeKind,
  VolumeNodeConfig,
  VolumeNodeConfigPatch,
  VolumeProfileNode,
  VolumeNodeDetectionResult,
} from "./LVN_NODE_DETECTOR";

export {
  DEFAULT_VALUE_MIGRATION_CONFIG,
  computeValueMigration,
  toValueMigrationOverlayPayload,
} from "./VALUE_MIGRATION";
export type {
  ValueMigrationKind,
  SessionValueAreaSnapshot,
  ValueMigrationConfig,
  ValueMigrationConfigPatch,
  ValueMigrationResult,
} from "./VALUE_MIGRATION";

export {
  DEFAULT_FRESHNESS_TRACKER_CONFIG,
  trackProfileLevelFreshness,
  toVolumeProfileOverlayPayload,
  createVolumeProfileOverlayDescriptor,
} from "./FRESHNESS_TRACKER";
export type {
  ProfileLevelKind,
  LevelFreshnessState,
  ProfileLevelCandidate,
  TrackedProfileLevel,
  FreshnessTrackerConfig,
  FreshnessTrackerConfigPatch,
  FreshnessTrackerResult,
  VolumeProfileContext,
} from "./FRESHNESS_TRACKER";
