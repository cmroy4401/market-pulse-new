// src/STRATEGIES_LIB/MARKET_PROFILE_TPO/index.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/MARKET_PROFILE_TPO/index.ts — STEP 03 (#27)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Clean barrel for `src/STRATEGIES_LIB/MARKET_PROFILE_TPO/` (#21–#26),
 *   re-exporting all public values and `export type` contracts with zero
 *   missing names, zero duplicates, and zero circular imports.
 *
 * INPUTS:
 *   - Modules #21–#26 inside `src/STRATEGIES_LIB/MARKET_PROFILE_TPO/`
 *
 * EXPORTS:
 *   - All public value & type exports from `TPO_DISTRIBUTION_ENGINE`,
 *     `INITIAL_BALANCE_EXT`, `P_SHAPE_BULLISH`, `B_SHAPE_BEARISH`,
 *     `D_SHAPE_BALANCE`, and `THIN_PROFILE_TREND`.
 *
 * IN-MEMORY STATE:
 *   None (pure barrel module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `TPO_DISTRIBUTION_ENGINE.ts` (#21) through
 *     `THIN_PROFILE_TREND.ts` (#26)
 *   - Downstream: `src/STRATEGIES_LIB/index.ts`, `CORE/STRATEGY_REGISTRY.ts` (#07)
 * ============================================================================
 */

export {
  DEFAULT_TPO_DISTRIBUTION_CONFIG,
  istMinuteOfDayFromMs,
  tpoPeriodLetter,
  computeTpoDistribution,
  toTpoDistributionOverlayPayload,
} from "./TPO_DISTRIBUTION_ENGINE";
export type {
  TpoBalanceState,
  TpoPeriodSlice,
  TpoPriceRow,
  TpoDistributionConfig,
  TpoDistributionConfigPatch,
  TpoDistributionResult,
} from "./TPO_DISTRIBUTION_ENGINE";

export {
  DEFAULT_INITIAL_BALANCE_CONFIG,
  computeInitialBalanceExt,
  toInitialBalanceOverlayPayload,
} from "./INITIAL_BALANCE_EXT";
export type {
  TpoDayType,
  InitialBalanceConfig,
  InitialBalanceConfigPatch,
  InitialBalanceResult,
} from "./INITIAL_BALANCE_EXT";

export {
  DEFAULT_P_SHAPE_CONFIG,
  detectPShapeBullish,
  toPShapeOverlayPayload,
} from "./P_SHAPE_BULLISH";
export type {
  PShapeConfig,
  PShapeConfigPatch,
  PShapeDetectionResult,
} from "./P_SHAPE_BULLISH";

export {
  DEFAULT_B_SHAPE_CONFIG,
  detectBShapeBearish,
  toBShapeOverlayPayload,
} from "./B_SHAPE_BEARISH";
export type {
  BShapeConfig,
  BShapeConfigPatch,
  BShapeDetectionResult,
} from "./B_SHAPE_BEARISH";

export {
  DEFAULT_D_SHAPE_CONFIG,
  detectDShapeBalance,
  toDShapeOverlayPayload,
} from "./D_SHAPE_BALANCE";
export type {
  DShapeConfig,
  DShapeConfigPatch,
  DShapeDetectionResult,
} from "./D_SHAPE_BALANCE";

export {
  DEFAULT_THIN_PROFILE_CONFIG,
  detectThinProfileTrend,
  toMarketProfileTpoOverlayPayload,
  createMarketProfileTpoOverlayDescriptor,
} from "./THIN_PROFILE_TREND";
export type {
  TpoDominantShape,
  ThinProfileConfig,
  ThinProfileConfigPatch,
  ThinProfileResult,
  MarketProfileTpoContext,
} from "./THIN_PROFILE_TREND";
