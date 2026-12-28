// src/STRATEGIES_LIB/DEALER_GEX_DRIFT/index.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/DEALER_GEX_DRIFT/index.ts — STEP 03 (#14)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Clean barrel for `src/STRATEGIES_LIB/DEALER_GEX_DRIFT/` (#10–#13),
 *   re-exporting all public values and `export type` contracts with zero
 *   missing names, zero duplicates, and zero circular imports.
 *
 * INPUTS:
 *   - Modules #10–#13 inside `src/STRATEGIES_LIB/DEALER_GEX_DRIFT/`
 *
 * EXPORTS:
 *   - All public value & type exports from `GEX_WALLS_ENGINE`,
 *     `VANNA_VOL_EFFECT`, `CHARM_WIND_DECAY`, and `NET_DRIFT_STREAM`.
 *
 * IN-MEMORY STATE:
 *   None (pure barrel module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `GEX_WALLS_ENGINE.ts` (#10) through `NET_DRIFT_STREAM.ts` (#13)
 *   - Downstream: `src/STRATEGIES_LIB/index.ts`, `CORE/STRATEGY_REGISTRY.ts` (#07)
 * ============================================================================
 */

export {
  computeGexWalls,
  toGexOverlayPayload,
} from "./GEX_WALLS_ENGINE";
export type {
  GexRegime,
  GexStrikeRowInput,
  GexChainInput,
  GexStrikeOutput,
  GexWallsResult,
} from "./GEX_WALLS_ENGINE";

export {
  computeVannaEffect,
  toVannaOverlayPayload,
} from "./VANNA_VOL_EFFECT";
export type {
  VannaStrikeInput,
  VannaChainInput,
  VannaStrikeOutput,
  VannaEffectResult,
} from "./VANNA_VOL_EFFECT";

export {
  computeCharmDecay,
  toCharmOverlayPayload,
} from "./CHARM_WIND_DECAY";
export type {
  CharmExpiryRisk,
  CharmStrikeInput,
  CharmChainInput,
  CharmStrikeOutput,
  CharmDecayResult,
} from "./CHARM_WIND_DECAY";

export {
  computeNetDriftStream,
  toDealerGexOverlayPayload,
  createDealerGexOverlayDescriptor,
} from "./NET_DRIFT_STREAM";
export type {
  NetDriftStrikeRow,
  NetDriftStreamInput,
  NetDriftSnapshot,
  DealerGexContext,
} from "./NET_DRIFT_STREAM";
