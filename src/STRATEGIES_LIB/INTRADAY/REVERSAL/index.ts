// src/STRATEGIES_LIB/INTRADAY/REVERSAL/index.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/REVERSAL/index.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Barrel exporting all 5 intraday reversal strategy configs, patches,
 *   defaults, evaluators, descriptor factories, and the frozen
 *   `INTRADAY_REVERSAL_DESCRIPTORS` registry array.
 *
 * INPUTS:
 *   - Modules #1-#5 inside `src/STRATEGIES_LIB/INTRADAY/REVERSAL/`
 *
 * EXPORTS:
 *   - All types & values from `FAILED_BREAKOUT` through `PIVOT_REVERSAL`
 *   - `INTRADAY_REVERSAL_DESCRIPTORS`
 *
 * IN-MEMORY STATE:
 *   None (pure barrel module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `./FAILED_BREAKOUT` through `./PIVOT_REVERSAL`, `../../CORE`
 *   - Downstream: `../index.ts`, `src/STRATEGIES_LIB/index.ts`
 * ============================================================================
 */
import type { SignalStrategyDescriptor } from "../../CORE";
import { createFailedBreakoutDescriptor } from "./FAILED_BREAKOUT";
import { createExhaustionExtDescriptor } from "./EXHAUSTION_EXT";
import { createDoubleTopBottomDescriptor } from "./DOUBLE_TOP_BOTTOM";
import { createDivergenceRsiDescriptor } from "./DIVERGENCE_RSI";
import { createPivotReversalDescriptor } from "./PIVOT_REVERSAL";

export type {
  FailedBreakoutConfig,
  FailedBreakoutConfigPatch,
} from "./FAILED_BREAKOUT";
export {
  DEFAULT_FAILED_BREAKOUT_CONFIG,
  evaluateFailedBreakout,
  createFailedBreakoutDescriptor,
} from "./FAILED_BREAKOUT";

export type {
  ExhaustionExtConfig,
  ExhaustionExtConfigPatch,
} from "./EXHAUSTION_EXT";
export {
  DEFAULT_EXHAUSTION_EXT_CONFIG,
  evaluateExhaustionExt,
  createExhaustionExtDescriptor,
} from "./EXHAUSTION_EXT";

export type {
  DoubleTopBottomConfig,
  DoubleTopBottomConfigPatch,
} from "./DOUBLE_TOP_BOTTOM";
export {
  DEFAULT_DOUBLE_TOP_BOTTOM_CONFIG,
  evaluateDoubleTopBottom,
  createDoubleTopBottomDescriptor,
} from "./DOUBLE_TOP_BOTTOM";

export type {
  DivergenceRsiConfig,
  DivergenceRsiConfigPatch,
} from "./DIVERGENCE_RSI";
export {
  DEFAULT_DIVERGENCE_RSI_CONFIG,
  evaluateDivergenceRsi,
  createDivergenceRsiDescriptor,
} from "./DIVERGENCE_RSI";

export type {
  PivotReversalConfig,
  PivotReversalConfigPatch,
} from "./PIVOT_REVERSAL";
export {
  DEFAULT_PIVOT_REVERSAL_CONFIG,
  evaluatePivotReversal,
  createPivotReversalDescriptor,
} from "./PIVOT_REVERSAL";

export const INTRADAY_REVERSAL_DESCRIPTORS: readonly SignalStrategyDescriptor[] =
  Object.freeze([
    createFailedBreakoutDescriptor(),
    createExhaustionExtDescriptor(),
    createDoubleTopBottomDescriptor(),
    createDivergenceRsiDescriptor(),
    createPivotReversalDescriptor(),
  ]);
