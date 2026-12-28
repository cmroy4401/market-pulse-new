// src/STRATEGIES_LIB/SWING/MOMENTUM/index.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/MOMENTUM/index.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Explicit barrel exporting all 4 swing momentum strategy configs, patches,
 *   defaults, evaluators, descriptor factories, and the frozen
 *   `SWING_MOMENTUM_DESCRIPTORS` registry array with zero collisions.
 *
 * INPUTS:
 *   - Modules inside `src/STRATEGIES_LIB/SWING/MOMENTUM/`
 *
 * EXPORTS:
 *   - All explicit types & values from `SWING_ADX_TREND` through
 *     `SWING_RS_LEADER`
 *   - `SWING_MOMENTUM_DESCRIPTORS`
 *
 * IN-MEMORY STATE:
 *   None (pure barrel module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `./SWING_ADX_TREND` through `./SWING_RS_LEADER`, `../../CORE`
 *   - Downstream: `../index.ts`, `src/STRATEGIES_LIB/index.ts`
 * ============================================================================
 */
import type { SignalStrategyDescriptor } from "../../CORE";
import { createSwingAdxTrendDescriptor } from "./SWING_ADX_TREND";
import { createSwingHeikinAshiDescriptor } from "./SWING_HEIKIN_ASHI";
import { createSwingRocAccelDescriptor } from "./SWING_ROC_ACCEL";
import { createSwingRsLeaderDescriptor } from "./SWING_RS_LEADER";

export type {
  SwingAdxTrendConfig,
  SwingAdxTrendConfigPatch,
} from "./SWING_ADX_TREND";
export {
  DEFAULT_SWING_ADX_TREND_CONFIG,
  evaluateSwingAdxTrend,
  createSwingAdxTrendDescriptor,
} from "./SWING_ADX_TREND";

export type {
  SwingHeikinAshiConfig,
  SwingHeikinAshiConfigPatch,
} from "./SWING_HEIKIN_ASHI";
export {
  DEFAULT_SWING_HEIKIN_ASHI_CONFIG,
  evaluateSwingHeikinAshi,
  createSwingHeikinAshiDescriptor,
} from "./SWING_HEIKIN_ASHI";

export type {
  SwingRocAccelConfig,
  SwingRocAccelConfigPatch,
} from "./SWING_ROC_ACCEL";
export {
  DEFAULT_SWING_ROC_ACCEL_CONFIG,
  evaluateSwingRocAccel,
  createSwingRocAccelDescriptor,
} from "./SWING_ROC_ACCEL";

export type {
  SwingRsLeaderConfig,
  SwingRsLeaderConfigPatch,
} from "./SWING_RS_LEADER";
export {
  DEFAULT_SWING_RS_LEADER_CONFIG,
  evaluateSwingRsLeader,
  createSwingRsLeaderDescriptor,
} from "./SWING_RS_LEADER";

export const SWING_MOMENTUM_DESCRIPTORS: readonly SignalStrategyDescriptor[] =
  Object.freeze([
    createSwingAdxTrendDescriptor(),
    createSwingHeikinAshiDescriptor(),
    createSwingRocAccelDescriptor(),
    createSwingRsLeaderDescriptor(),
  ]);
