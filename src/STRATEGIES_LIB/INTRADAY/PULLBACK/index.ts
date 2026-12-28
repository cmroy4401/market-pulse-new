// src/STRATEGIES_LIB/INTRADAY/PULLBACK/index.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/PULLBACK/index.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Barrel exporting all 5 intraday pullback strategy configs, patches,
 *   defaults, evaluators, descriptor factories, and the frozen
 *   `INTRADAY_PULLBACK_DESCRIPTORS` registry array.
 *
 * INPUTS:
 *   - Modules #1-#5 inside `src/STRATEGIES_LIB/INTRADAY/PULLBACK/`
 *
 * EXPORTS:
 *   - All types & values from `FIB_RETRACE` through `RANGE_EDGE_RETEST`
 *   - `INTRADAY_PULLBACK_DESCRIPTORS`
 *
 * IN-MEMORY STATE:
 *   None (pure barrel module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `./FIB_RETRACE` through `./RANGE_EDGE_RETEST`, `../../CORE`
 *   - Downstream: `../index.ts`, `src/STRATEGIES_LIB/index.ts`
 * ============================================================================
 */
import type { SignalStrategyDescriptor } from "../../CORE";
import { createFibRetraceDescriptor } from "./FIB_RETRACE";
import { createSrFlipPullbackDescriptor } from "./SR_FLIP_PULLBACK";
import { createSwingLegPullbackDescriptor } from "./SWING_LEG_PULLBACK";
import { createMultiEmaStackDescriptor } from "./MULTI_EMA_STACK";
import { createRangeEdgeRetestDescriptor } from "./RANGE_EDGE_RETEST";

export type { FibRetraceConfig, FibRetraceConfigPatch } from "./FIB_RETRACE";
export {
  DEFAULT_FIB_RETRACE_CONFIG,
  evaluateFibRetrace,
  createFibRetraceDescriptor,
} from "./FIB_RETRACE";

export type {
  SrFlipPullbackConfig,
  SrFlipPullbackConfigPatch,
} from "./SR_FLIP_PULLBACK";
export {
  DEFAULT_SR_FLIP_PULLBACK_CONFIG,
  evaluateSrFlipPullback,
  createSrFlipPullbackDescriptor,
} from "./SR_FLIP_PULLBACK";

export type {
  SwingLegPullbackConfig,
  SwingLegPullbackConfigPatch,
} from "./SWING_LEG_PULLBACK";
export {
  DEFAULT_SWING_LEG_PULLBACK_CONFIG,
  evaluateSwingLegPullback,
  createSwingLegPullbackDescriptor,
} from "./SWING_LEG_PULLBACK";

export type {
  MultiEmaStackConfig,
  MultiEmaStackConfigPatch,
} from "./MULTI_EMA_STACK";
export {
  DEFAULT_MULTI_EMA_STACK_CONFIG,
  evaluateMultiEmaStack,
  createMultiEmaStackDescriptor,
} from "./MULTI_EMA_STACK";

export type {
  RangeEdgeRetestConfig,
  RangeEdgeRetestConfigPatch,
} from "./RANGE_EDGE_RETEST";
export {
  DEFAULT_RANGE_EDGE_RETEST_CONFIG,
  evaluateRangeEdgeRetest,
  createRangeEdgeRetestDescriptor,
} from "./RANGE_EDGE_RETEST";

export const INTRADAY_PULLBACK_DESCRIPTORS: readonly SignalStrategyDescriptor[] =
  Object.freeze([
    createFibRetraceDescriptor(),
    createSrFlipPullbackDescriptor(),
    createSwingLegPullbackDescriptor(),
    createMultiEmaStackDescriptor(),
    createRangeEdgeRetestDescriptor(),
  ]);
