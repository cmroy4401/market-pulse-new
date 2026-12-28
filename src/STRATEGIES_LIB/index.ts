// src/STRATEGIES_LIB/index.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/index.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Master public barrel for `src/STRATEGIES_LIB/`, uniting:
 *     - `CORE/` (frame builder, indicators, patterns, backtester, options,
 *       research note, strategy registry, strategy selector)
 *     - Permanent structural overlay engines (3 box-free overlays):
 *       `DEALER_GEX_DRIFT/`, `VOLUME_PROFILE_ENGINE/`, `MARKET_PROFILE_TPO/`
 *     - `INTRADAY/` (41 signal strategies across 6 groups)
 *     - `SWING/` (27 signal strategies across 4 groups)
 *   Uses namespace exports for sibling strategy/overlay folders to guarantee
 *   zero symbol collisions (TS2308) while exposing unified descriptor arrays
 *   and `createDefaultStrategyRegistry()`.
 *
 * INPUTS:
 *   - `./CORE`, `./DEALER_GEX_DRIFT`, `./VOLUME_PROFILE_ENGINE`,
 *     `./MARKET_PROFILE_TPO`, `./INTRADAY`, `./SWING`
 *
 * EXPORTS:
 *   - All public exports from `./CORE`
 *   - Namespace barrels: `dealerGex`, `volumeProfile`, `marketProfileTpo`,
 *     `intraday`, `swing`
 *   - Descriptor arrays: `ALL_OVERLAY_DESCRIPTORS` (3),
 *     `ALL_INTRADAY_DESCRIPTORS` (41), `ALL_SWING_DESCRIPTORS` (27),
 *     `ALL_SIGNAL_DESCRIPTORS` (68), `ALL_STRATEGY_DESCRIPTORS` (71)
 *   - Helper: `createDefaultStrategyRegistry()`
 *
 * IN-MEMORY STATE:
 *   None (pure barrel module; registry factory creates isolated instances).
 *
 * CONNECTED MODULES:
 *   - Upstream: `./CORE`, `./DEALER_GEX_DRIFT`, `./VOLUME_PROFILE_ENGINE`,
 *     `./MARKET_PROFILE_TPO`, `./INTRADAY`, `./SWING`
 *   - Downstream: `DATA_HUB`, `AI_AGENTS`, `INTRADAY_BOOSTER`, `STOCKS_TAB`,
 *     `CHART_PAGE`
 * ============================================================================
 */
import {
  createStrategyRegistry,
  type OverlayStrategyDescriptor,
  type SignalStrategyDescriptor,
  type StrategyDescriptor,
  type StrategyRegistry,
} from "./CORE";
import * as dealerGex from "./DEALER_GEX_DRIFT";
import * as volumeProfile from "./VOLUME_PROFILE_ENGINE";
import * as marketProfileTpo from "./MARKET_PROFILE_TPO";
import * as intraday from "./INTRADAY";
import * as swing from "./SWING";

export * from "./CORE";

export { dealerGex, volumeProfile, marketProfileTpo, intraday, swing };

export {
  ALL_INTRADAY_DESCRIPTORS,
  INTRADAY_DESCRIPTORS_BY_GROUP,
  type IntradayStrategyGroup,
} from "./INTRADAY";

export {
  ALL_SWING_DESCRIPTORS,
  SWING_DESCRIPTORS_BY_GROUP,
  type SwingStrategyGroup,
} from "./SWING";

/** All 3 permanent structural overlay engines (compile-time box-free). */
export const ALL_OVERLAY_DESCRIPTORS: readonly OverlayStrategyDescriptor[] =
  Object.freeze([
    dealerGex.createDealerGexOverlayDescriptor(),
    volumeProfile.createVolumeProfileOverlayDescriptor(),
    marketProfileTpo.createMarketProfileTpoOverlayDescriptor(),
  ]);

/** All 68 box-eligible signal strategies (41 intraday + 27 swing). */
export const ALL_SIGNAL_DESCRIPTORS: readonly SignalStrategyDescriptor[] =
  Object.freeze([
    ...intraday.ALL_INTRADAY_DESCRIPTORS,
    ...swing.ALL_SWING_DESCRIPTORS,
  ]);

/** Unified catalog of all 71 descriptors (3 overlays + 68 signal strategies). */
export const ALL_STRATEGY_DESCRIPTORS: readonly StrategyDescriptor[] =
  Object.freeze([
    ...ALL_OVERLAY_DESCRIPTORS,
    ...ALL_SIGNAL_DESCRIPTORS,
  ]);

/** Creates a validated, immutable default registry containing all 71 descriptors. */
export function createDefaultStrategyRegistry(): StrategyRegistry {
  return createStrategyRegistry(ALL_STRATEGY_DESCRIPTORS);
}
