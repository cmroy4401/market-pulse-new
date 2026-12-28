// src/STRATEGIES_LIB/SWING/PULLBACK/index.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/SWING/PULLBACK/index.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Explicit barrel exporting all 11 swing pullback strategy configs, patches,
 *   defaults, evaluators, descriptor factories, and the frozen
 *   `SWING_PULLBACK_DESCRIPTORS` registry array with zero collisions.
 *
 * INPUTS:
 *   - Modules inside `src/STRATEGIES_LIB/SWING/PULLBACK/` (7 base + 4 new)
 *
 * EXPORTS:
 *   - All explicit types & values from `SWING_3_DOWN_DAYS` through
 *     `SWING_RS_LEADER_DIP`
 *   - `SWING_PULLBACK_DESCRIPTORS`
 *
 * IN-MEMORY STATE:
 *   None (pure barrel module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `./SWING_3_DOWN_DAYS` through `./SWING_RS_LEADER_DIP`,
 *     `../../CORE`
 *   - Downstream: `../index.ts`, `src/STRATEGIES_LIB/index.ts`
 * ============================================================================
 */
import type { SignalStrategyDescriptor } from "../../CORE";
import { createSwing3DownDaysDescriptor } from "./SWING_3_DOWN_DAYS";
import { createSwingBbLowReversionDescriptor } from "./SWING_BB_LOW_REVERSION";
import { createSwingMacdCrossPosDescriptor } from "./SWING_MACD_CROSS_POS";
import { createSwingPullback20Descriptor } from "./SWING_PULLBACK_20";
import { createSwingPullback50Descriptor } from "./SWING_PULLBACK_50";
import { createSwingRsi2DipDescriptor } from "./SWING_RSI2_DIP";
import { createSwingSupertrendFlipDescriptor } from "./SWING_SUPERTREND_FLIP";
import { createSwingAdxDipDescriptor } from "./SWING_ADX_DIP";
import { createSwingEngulfingEmaDescriptor } from "./SWING_ENGULFING_EMA";
import { createSwingHammerMaDescriptor } from "./SWING_HAMMER_MA";
import { createSwingRsLeaderDipDescriptor } from "./SWING_RS_LEADER_DIP";

export type {
  Swing3DownDaysConfig,
  Swing3DownDaysConfigPatch,
} from "./SWING_3_DOWN_DAYS";
export {
  DEFAULT_SWING_3_DOWN_DAYS_CONFIG,
  evaluateSwing3DownDays,
  createSwing3DownDaysDescriptor,
} from "./SWING_3_DOWN_DAYS";

export type {
  SwingBbLowReversionConfig,
  SwingBbLowReversionConfigPatch,
} from "./SWING_BB_LOW_REVERSION";
export {
  DEFAULT_SWING_BB_LOW_REVERSION_CONFIG,
  evaluateSwingBbLowReversion,
  createSwingBbLowReversionDescriptor,
} from "./SWING_BB_LOW_REVERSION";

export type {
  SwingMacdCrossPosConfig,
  SwingMacdCrossPosConfigPatch,
} from "./SWING_MACD_CROSS_POS";
export {
  DEFAULT_SWING_MACD_CROSS_POS_CONFIG,
  evaluateSwingMacdCrossPos,
  createSwingMacdCrossPosDescriptor,
} from "./SWING_MACD_CROSS_POS";

export type {
  SwingPullback20Config,
  SwingPullback20ConfigPatch,
} from "./SWING_PULLBACK_20";
export {
  DEFAULT_SWING_PULLBACK_20_CONFIG,
  evaluateSwingPullback20,
  createSwingPullback20Descriptor,
} from "./SWING_PULLBACK_20";

export type {
  SwingPullback50Config,
  SwingPullback50ConfigPatch,
} from "./SWING_PULLBACK_50";
export {
  DEFAULT_SWING_PULLBACK_50_CONFIG,
  evaluateSwingPullback50,
  createSwingPullback50Descriptor,
} from "./SWING_PULLBACK_50";

export type {
  SwingRsi2DipConfig,
  SwingRsi2DipConfigPatch,
} from "./SWING_RSI2_DIP";
export {
  DEFAULT_SWING_RSI2_DIP_CONFIG,
  evaluateSwingRsi2Dip,
  createSwingRsi2DipDescriptor,
} from "./SWING_RSI2_DIP";

export type {
  SwingSupertrendFlipConfig,
  SwingSupertrendFlipConfigPatch,
} from "./SWING_SUPERTREND_FLIP";
export {
  DEFAULT_SWING_SUPERTREND_FLIP_CONFIG,
  evaluateSwingSupertrendFlip,
  createSwingSupertrendFlipDescriptor,
} from "./SWING_SUPERTREND_FLIP";

export type {
  SwingAdxDipConfig,
  SwingAdxDipConfigPatch,
} from "./SWING_ADX_DIP";
export {
  DEFAULT_SWING_ADX_DIP_CONFIG,
  evaluateSwingAdxDip,
  createSwingAdxDipDescriptor,
} from "./SWING_ADX_DIP";

export type {
  SwingEngulfingEmaConfig,
  SwingEngulfingEmaConfigPatch,
} from "./SWING_ENGULFING_EMA";
export {
  DEFAULT_SWING_ENGULFING_EMA_CONFIG,
  evaluateSwingEngulfingEma,
  createSwingEngulfingEmaDescriptor,
} from "./SWING_ENGULFING_EMA";

export type {
  SwingHammerMaConfig,
  SwingHammerMaConfigPatch,
} from "./SWING_HAMMER_MA";
export {
  DEFAULT_SWING_HAMMER_MA_CONFIG,
  evaluateSwingHammerMa,
  createSwingHammerMaDescriptor,
} from "./SWING_HAMMER_MA";

export type {
  SwingRsLeaderDipConfig,
  SwingRsLeaderDipConfigPatch,
} from "./SWING_RS_LEADER_DIP";
export {
  DEFAULT_SWING_RS_LEADER_DIP_CONFIG,
  evaluateSwingRsLeaderDip,
  createSwingRsLeaderDipDescriptor,
} from "./SWING_RS_LEADER_DIP";

export const SWING_PULLBACK_DESCRIPTORS: readonly SignalStrategyDescriptor[] =
  Object.freeze([
    createSwing3DownDaysDescriptor(),
    createSwingBbLowReversionDescriptor(),
    createSwingMacdCrossPosDescriptor(),
    createSwingPullback20Descriptor(),
    createSwingPullback50Descriptor(),
    createSwingRsi2DipDescriptor(),
    createSwingSupertrendFlipDescriptor(),
    createSwingAdxDipDescriptor(),
    createSwingEngulfingEmaDescriptor(),
    createSwingHammerMaDescriptor(),
    createSwingRsLeaderDipDescriptor(),
  ]);
