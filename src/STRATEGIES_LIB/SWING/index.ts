// src/STRATEGIES_LIB/SWING/index.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/index.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Unified barrel for all swing strategy sub-folders (`BREAKOUT`, `PULLBACK`,
 *   `MOMENTUM`, and `REVERSAL`), re-exporting their descriptor arrays, group
 *   map, sub-folder barrels, and `ALL_SWING_DESCRIPTORS` without collisions.
 *
 * INPUTS:
 *   - `./BREAKOUT`, `./PULLBACK`, `./MOMENTUM`, `./REVERSAL`, and `../CORE`
 *
 * EXPORTS:
 *   - Descriptor arrays: `SWING_BREAKOUT_DESCRIPTORS`,
 *     `SWING_PULLBACK_DESCRIPTORS`, `SWING_MOMENTUM_DESCRIPTORS`,
 *     `SWING_REVERSAL_DESCRIPTORS`, `ALL_SWING_DESCRIPTORS`
 *   - Group map: `SWING_DESCRIPTORS_BY_GROUP`
 *   - Sub-folder barrels: `breakout`, `pullback`, `momentum`, `reversal`
 *
 * IN-MEMORY STATE:
 *   None (pure barrel module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `./BREAKOUT/index.ts`, `./PULLBACK/index.ts`,
 *     `./MOMENTUM/index.ts`, `./REVERSAL/index.ts`, `../CORE`
 *   - Downstream: `../index.ts`, `../CORE/STRATEGY_REGISTRY.ts`
 * ============================================================================
 */
import type { SignalStrategyDescriptor } from "../CORE";
import * as breakout from "./BREAKOUT";
import * as pullback from "./PULLBACK";
import * as momentum from "./MOMENTUM";
import * as reversal from "./REVERSAL";

export { breakout, pullback, momentum, reversal };

export { SWING_BREAKOUT_DESCRIPTORS } from "./BREAKOUT";
export { SWING_PULLBACK_DESCRIPTORS } from "./PULLBACK";
export { SWING_MOMENTUM_DESCRIPTORS } from "./MOMENTUM";
export { SWING_REVERSAL_DESCRIPTORS } from "./REVERSAL";

export type SwingStrategyGroup =
  | "BREAKOUT"
  | "PULLBACK"
  | "MOMENTUM"
  | "REVERSAL";

export const SWING_DESCRIPTORS_BY_GROUP: Readonly<
  Record<SwingStrategyGroup, readonly SignalStrategyDescriptor[]>
> = Object.freeze({
  BREAKOUT: breakout.SWING_BREAKOUT_DESCRIPTORS,
  PULLBACK: pullback.SWING_PULLBACK_DESCRIPTORS,
  MOMENTUM: momentum.SWING_MOMENTUM_DESCRIPTORS,
  REVERSAL: reversal.SWING_REVERSAL_DESCRIPTORS,
});

export const ALL_SWING_DESCRIPTORS: readonly SignalStrategyDescriptor[] =
  Object.freeze([
    ...breakout.SWING_BREAKOUT_DESCRIPTORS,
    ...pullback.SWING_PULLBACK_DESCRIPTORS,
    ...momentum.SWING_MOMENTUM_DESCRIPTORS,
    ...reversal.SWING_REVERSAL_DESCRIPTORS,
  ]);
