// src/STRATEGIES_LIB/INTRADAY/MOMENTUM/index.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/index.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Barrel exporting all 8 intraday momentum strategy configs, patches,
 *   defaults, evaluators, descriptor factories, and the frozen
 *   `INTRADAY_MOMENTUM_DESCRIPTORS` registry array.
 *
 * INPUTS:
 *   - Modules #1-#8 inside `src/STRATEGIES_LIB/INTRADAY/MOMENTUM/`
 *
 * EXPORTS:
 *   - All types & values from `ADX_TREND` through `VWAP_RECLAIM`
 *   - `INTRADAY_MOMENTUM_DESCRIPTORS`
 *
 * IN-MEMORY STATE:
 *   None (pure barrel module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `./ADX_TREND` through `./VWAP_RECLAIM`, `../../CORE`
 *   - Downstream: `../index.ts`, `src/STRATEGIES_LIB/index.ts`
 * ============================================================================
 */
import type { SignalStrategyDescriptor } from "../../CORE";
import { createAdxTrendDescriptor } from "./ADX_TREND";
import { createEmaCross921Descriptor } from "./EMA_CROSS_9_21";
import { createHeikinAshiImpulseDescriptor } from "./HEIKIN_ASHI_IMPULSE";
import { createMacdCrossDescriptor } from "./MACD_CROSS";
import { createRsi2DipDescriptor } from "./RSI2_DIP";
import { createRsPullbackDescriptor } from "./RS_PULLBACK";
import { createSupertrendFlipDescriptor } from "./SUPERTREND_FLIP";
import { createVwapReclaimDescriptor } from "./VWAP_RECLAIM";

export type { AdxTrendConfig, AdxTrendConfigPatch } from "./ADX_TREND";
export {
  DEFAULT_ADX_TREND_CONFIG,
  evaluateAdxTrend,
  createAdxTrendDescriptor,
} from "./ADX_TREND";

export type { EmaCross921Config, EmaCross921ConfigPatch } from "./EMA_CROSS_9_21";
export {
  DEFAULT_EMA_CROSS_9_21_CONFIG,
  evaluateEmaCross921,
  createEmaCross921Descriptor,
} from "./EMA_CROSS_9_21";

export type {
  HeikinAshiImpulseConfig,
  HeikinAshiImpulseConfigPatch,
} from "./HEIKIN_ASHI_IMPULSE";
export {
  DEFAULT_HEIKIN_ASHI_IMPULSE_CONFIG,
  evaluateHeikinAshiImpulse,
  createHeikinAshiImpulseDescriptor,
} from "./HEIKIN_ASHI_IMPULSE";

export type { MacdCrossConfig, MacdCrossConfigPatch } from "./MACD_CROSS";
export {
  DEFAULT_MACD_CROSS_CONFIG,
  evaluateMacdCross,
  createMacdCrossDescriptor,
} from "./MACD_CROSS";

export type { Rsi2DipConfig, Rsi2DipConfigPatch } from "./RSI2_DIP";
export {
  DEFAULT_RSI2_DIP_CONFIG,
  evaluateRsi2Dip,
  createRsi2DipDescriptor,
} from "./RSI2_DIP";

export type { RsPullbackConfig, RsPullbackConfigPatch } from "./RS_PULLBACK";
export {
  DEFAULT_RS_PULLBACK_CONFIG,
  evaluateRsPullback,
  createRsPullbackDescriptor,
} from "./RS_PULLBACK";

export type {
  SupertrendFlipConfig,
  SupertrendFlipConfigPatch,
} from "./SUPERTREND_FLIP";
export {
  DEFAULT_SUPERTREND_FLIP_CONFIG,
  evaluateSupertrendFlip,
  createSupertrendFlipDescriptor,
} from "./SUPERTREND_FLIP";

export type {
  VwapReclaimConfig,
  VwapReclaimConfigPatch,
} from "./VWAP_RECLAIM";
export {
  DEFAULT_VWAP_RECLAIM_CONFIG,
  evaluateVwapReclaim,
  createVwapReclaimDescriptor,
} from "./VWAP_RECLAIM";

export const INTRADAY_MOMENTUM_DESCRIPTORS: readonly SignalStrategyDescriptor[] =
  Object.freeze([
    createAdxTrendDescriptor(),
    createEmaCross921Descriptor(),
    createHeikinAshiImpulseDescriptor(),
    createMacdCrossDescriptor(),
    createRsi2DipDescriptor(),
    createRsPullbackDescriptor(),
    createSupertrendFlipDescriptor(),
    createVwapReclaimDescriptor(),
  ]);
