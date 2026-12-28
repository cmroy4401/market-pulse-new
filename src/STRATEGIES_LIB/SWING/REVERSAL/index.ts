// src/STRATEGIES_LIB/SWING/REVERSAL/index.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/REVERSAL/index.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Explicit barrel exporting all 4 swing reversal strategy configs, patches,
 *   defaults, evaluators, descriptor factories, and the frozen
 *   `SWING_REVERSAL_DESCRIPTORS` registry array with zero collisions.
 *
 * INPUTS:
 *   - Modules inside `src/STRATEGIES_LIB/SWING/REVERSAL/`
 *
 * EXPORTS:
 *   - All explicit types & values from `SWING_DOUBLE_TOP_BOTTOM` through
 *     `SWING_FAILED_BREAKOUT`
 *   - `SWING_REVERSAL_DESCRIPTORS`
 *
 * IN-MEMORY STATE:
 *   None (pure barrel module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `./SWING_DOUBLE_TOP_BOTTOM` through `./SWING_FAILED_BREAKOUT`,
 *     `../../CORE`
 *   - Downstream: `../index.ts`, `src/STRATEGIES_LIB/index.ts`
 * ============================================================================
 */
import type { SignalStrategyDescriptor } from "../../CORE";
import { createSwingDoubleTopBottomDescriptor } from "./SWING_DOUBLE_TOP_BOTTOM";
import { createSwingDivergenceRsiDescriptor } from "./SWING_DIVERGENCE_RSI";
import { createSwingExhaustionExtDescriptor } from "./SWING_EXHAUSTION_EXT";
import { createSwingFailedBreakoutDescriptor } from "./SWING_FAILED_BREAKOUT";

export type {
  SwingDoubleTopBottomConfig,
  SwingDoubleTopBottomConfigPatch,
} from "./SWING_DOUBLE_TOP_BOTTOM";
export {
  DEFAULT_SWING_DOUBLE_TOP_BOTTOM_CONFIG,
  evaluateSwingDoubleTopBottom,
  createSwingDoubleTopBottomDescriptor,
} from "./SWING_DOUBLE_TOP_BOTTOM";

export type {
  SwingDivergenceRsiConfig,
  SwingDivergenceRsiConfigPatch,
} from "./SWING_DIVERGENCE_RSI";
export {
  DEFAULT_SWING_DIVERGENCE_RSI_CONFIG,
  evaluateSwingDivergenceRsi,
  createSwingDivergenceRsiDescriptor,
} from "./SWING_DIVERGENCE_RSI";

export type {
  SwingExhaustionExtConfig,
  SwingExhaustionExtConfigPatch,
} from "./SWING_EXHAUSTION_EXT";
export {
  DEFAULT_SWING_EXHAUSTION_EXT_CONFIG,
  evaluateSwingExhaustionExt,
  createSwingExhaustionExtDescriptor,
} from "./SWING_EXHAUSTION_EXT";

export type {
  SwingFailedBreakoutConfig,
  SwingFailedBreakoutConfigPatch,
} from "./SWING_FAILED_BREAKOUT";
export {
  DEFAULT_SWING_FAILED_BREAKOUT_CONFIG,
  evaluateSwingFailedBreakout,
  createSwingFailedBreakoutDescriptor,
} from "./SWING_FAILED_BREAKOUT";

export const SWING_REVERSAL_DESCRIPTORS: readonly SignalStrategyDescriptor[] =
  Object.freeze([
    createSwingDoubleTopBottomDescriptor(),
    createSwingDivergenceRsiDescriptor(),
    createSwingExhaustionExtDescriptor(),
    createSwingFailedBreakoutDescriptor(),
  ]);
