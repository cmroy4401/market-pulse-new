// src/STRATEGIES_LIB/INTRADAY/CANDLE/index.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/CANDLE/index.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Barrel exporting all 5 intraday candlestick strategy configs, patches,
 *   defaults, evaluators, descriptor factories, and the frozen
 *   `INTRADAY_CANDLE_DESCRIPTORS` registry array.
 *
 * INPUTS:
 *   - Modules #1-#5 inside `src/STRATEGIES_LIB/INTRADAY/CANDLE/`
 *
 * EXPORTS:
 *   - All types & values from `ENGULFE_EMA` through `THREE_SOLDIERS`
 *   - `INTRADAY_CANDLE_DESCRIPTORS`
 *
 * IN-MEMORY STATE:
 *   None (pure barrel module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `./ENGULFE_EMA` through `./THREE_SOLDIERS`, `../../CORE`
 *   - Downstream: `../index.ts`, `src/STRATEGIES_LIB/index.ts`
 * ============================================================================
 */
import type { SignalStrategyDescriptor } from "../../CORE";
import { createEngulfeEmaDescriptor } from "./ENGULFE_EMA";
import { createHammerVwapDescriptor } from "./HAMMER_VWAP";
import { createMarubozuHodDescriptor } from "./MARUBOZU_HOD";
import { createMorningStarDescriptor } from "./MORNING_STAR";
import { createThreeSoldiersDescriptor } from "./THREE_SOLDIERS";

export type {
  EngulfeEmaConfig,
  EngulfeEmaConfigPatch,
} from "./ENGULFE_EMA";
export {
  DEFAULT_ENGULFE_EMA_CONFIG,
  evaluateEngulfeEma,
  createEngulfeEmaDescriptor,
} from "./ENGULFE_EMA";

export type {
  HammerVwapConfig,
  HammerVwapConfigPatch,
} from "./HAMMER_VWAP";
export {
  DEFAULT_HAMMER_VWAP_CONFIG,
  evaluateHammerVwap,
  createHammerVwapDescriptor,
} from "./HAMMER_VWAP";

export type {
  MarubozuHodConfig,
  MarubozuHodConfigPatch,
} from "./MARUBOZU_HOD";
export {
  DEFAULT_MARUBOZU_HOD_CONFIG,
  evaluateMarubozuHod,
  createMarubozuHodDescriptor,
} from "./MARUBOZU_HOD";

export type {
  MorningStarConfig,
  MorningStarConfigPatch,
} from "./MORNING_STAR";
export {
  DEFAULT_MORNING_STAR_CONFIG,
  evaluateMorningStar,
  createMorningStarDescriptor,
} from "./MORNING_STAR";

export type {
  ThreeSoldiersConfig,
  ThreeSoldiersConfigPatch,
} from "./THREE_SOLDIERS";
export {
  DEFAULT_THREE_SOLDIERS_CONFIG,
  evaluateThreeSoldiers,
  createThreeSoldiersDescriptor,
} from "./THREE_SOLDIERS";

export const INTRADAY_CANDLE_DESCRIPTORS: readonly SignalStrategyDescriptor[] =
  Object.freeze([
    createEngulfeEmaDescriptor(),
    createHammerVwapDescriptor(),
    createMarubozuHodDescriptor(),
    createMorningStarDescriptor(),
    createThreeSoldiersDescriptor(),
  ]);
