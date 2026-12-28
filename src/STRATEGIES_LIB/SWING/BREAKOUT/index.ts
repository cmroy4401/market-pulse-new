// src/STRATEGIES_LIB/SWING/BREAKOUT/index.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/BREAKOUT/index.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Explicit barrel exporting all 12 swing breakout strategy configs, patches,
 *   defaults, evaluators, descriptor factories, and the frozen
 *   `SWING_BREAKOUT_DESCRIPTORS` registry array with zero collisions.
 *
 * INPUTS:
 *   - Modules #1-#12 inside `src/STRATEGIES_LIB/SWING/BREAKOUT/`
 *
 * EXPORTS:
 *   - All explicit types & values from `SWING_52WK_HIGH` through `SWING_VOL_SQUEEZE`
 *   - `SWING_BREAKOUT_DESCRIPTORS`
 *
 * IN-MEMORY STATE:
 *   None (pure barrel module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `./SWING_52WK_HIGH` through `./SWING_VOL_SQUEEZE`, `../../CORE`
 *   - Downstream: `../index.ts`, `src/STRATEGIES_LIB/index.ts`
 * ============================================================================
 */
import type { SignalStrategyDescriptor } from "../../CORE";
import { createSwing52wkHighDescriptor } from "./SWING_52WK_HIGH";
import { createSwingBreakout20Descriptor } from "./SWING_BREAKOUT_20";
import { createSwingBreakout55Descriptor } from "./SWING_BREAKOUT_55";
import { createSwingBullFlagDescriptor } from "./SWING_BULL_FLAG";
import { createSwingEarningsGapDescriptor } from "./SWING_EARNINGS_GAP";
import { createSwingEmaCrossDescriptor } from "./SWING_EMA_CROSS";
import { createSwingGoldenCrossDescriptor } from "./SWING_GOLDEN_CROSS";
import { createSwingInsideDayDescriptor } from "./SWING_INSIDE_DAY";
import { createSwingNr7Descriptor } from "./SWING_NR7";
import { createSwingPocketPivotDescriptor } from "./SWING_POCKET_PIVOT";
import { createSwingVcpTighteningDescriptor } from "./SWING_VCP_TIGHTENING";
import { createSwingVolSqueezeDescriptor } from "./SWING_VOL_SQUEEZE";

export type {
  Swing52wkHighConfig,
  Swing52wkHighConfigPatch,
} from "./SWING_52WK_HIGH";
export {
  DEFAULT_SWING_52WK_HIGH_CONFIG,
  evaluateSwing52wkHigh,
  createSwing52wkHighDescriptor,
} from "./SWING_52WK_HIGH";

export type {
  SwingBreakout20Config,
  SwingBreakout20ConfigPatch,
} from "./SWING_BREAKOUT_20";
export {
  DEFAULT_SWING_BREAKOUT_20_CONFIG,
  evaluateSwingBreakout20,
  createSwingBreakout20Descriptor,
} from "./SWING_BREAKOUT_20";

export type {
  SwingBreakout55Config,
  SwingBreakout55ConfigPatch,
} from "./SWING_BREAKOUT_55";
export {
  DEFAULT_SWING_BREAKOUT_55_CONFIG,
  evaluateSwingBreakout55,
  createSwingBreakout55Descriptor,
} from "./SWING_BREAKOUT_55";

export type {
  SwingBullFlagConfig,
  SwingBullFlagConfigPatch,
} from "./SWING_BULL_FLAG";
export {
  DEFAULT_SWING_BULL_FLAG_CONFIG,
  evaluateSwingBullFlag,
  createSwingBullFlagDescriptor,
} from "./SWING_BULL_FLAG";

export type {
  SwingEarningsGapConfig,
  SwingEarningsGapConfigPatch,
} from "./SWING_EARNINGS_GAP";
export {
  DEFAULT_SWING_EARNINGS_GAP_CONFIG,
  evaluateSwingEarningsGap,
  createSwingEarningsGapDescriptor,
} from "./SWING_EARNINGS_GAP";

export type {
  SwingEmaCrossConfig,
  SwingEmaCrossConfigPatch,
} from "./SWING_EMA_CROSS";
export {
  DEFAULT_SWING_EMA_CROSS_CONFIG,
  evaluateSwingEmaCross,
  createSwingEmaCrossDescriptor,
} from "./SWING_EMA_CROSS";

export type {
  SwingGoldenCrossConfig,
  SwingGoldenCrossConfigPatch,
} from "./SWING_GOLDEN_CROSS";
export {
  DEFAULT_SWING_GOLDEN_CROSS_CONFIG,
  evaluateSwingGoldenCross,
  createSwingGoldenCrossDescriptor,
} from "./SWING_GOLDEN_CROSS";

export type {
  SwingInsideDayConfig,
  SwingInsideDayConfigPatch,
} from "./SWING_INSIDE_DAY";
export {
  DEFAULT_SWING_INSIDE_DAY_CONFIG,
  evaluateSwingInsideDay,
  createSwingInsideDayDescriptor,
} from "./SWING_INSIDE_DAY";

export type { SwingNr7Config, SwingNr7ConfigPatch } from "./SWING_NR7";
export {
  DEFAULT_SWING_NR7_CONFIG,
  evaluateSwingNr7,
  createSwingNr7Descriptor,
} from "./SWING_NR7";

export type {
  SwingPocketPivotConfig,
  SwingPocketPivotConfigPatch,
} from "./SWING_POCKET_PIVOT";
export {
  DEFAULT_SWING_POCKET_PIVOT_CONFIG,
  evaluateSwingPocketPivot,
  createSwingPocketPivotDescriptor,
} from "./SWING_POCKET_PIVOT";

export type {
  SwingVcpTighteningConfig,
  SwingVcpTighteningConfigPatch,
} from "./SWING_VCP_TIGHTENING";
export {
  DEFAULT_SWING_VCP_TIGHTENING_CONFIG,
  evaluateSwingVcpTightening,
  createSwingVcpTighteningDescriptor,
} from "./SWING_VCP_TIGHTENING";

export type {
  SwingVolSqueezeConfig,
  SwingVolSqueezeConfigPatch,
} from "./SWING_VOL_SQUEEZE";
export {
  DEFAULT_SWING_VOL_SQUEEZE_CONFIG,
  evaluateSwingVolSqueeze,
  createSwingVolSqueezeDescriptor,
} from "./SWING_VOL_SQUEEZE";

export const SWING_BREAKOUT_DESCRIPTORS: readonly SignalStrategyDescriptor[] =
  Object.freeze([
    createSwing52wkHighDescriptor(),
    createSwingBreakout20Descriptor(),
    createSwingBreakout55Descriptor(),
    createSwingBullFlagDescriptor(),
    createSwingEarningsGapDescriptor(),
    createSwingEmaCrossDescriptor(),
    createSwingGoldenCrossDescriptor(),
    createSwingInsideDayDescriptor(),
    createSwingNr7Descriptor(),
    createSwingPocketPivotDescriptor(),
    createSwingVcpTighteningDescriptor(),
    createSwingVolSqueezeDescriptor(),
  ]);
