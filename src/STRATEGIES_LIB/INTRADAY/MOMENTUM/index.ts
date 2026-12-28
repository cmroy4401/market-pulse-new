// src/STRATEGIES_LIB/INTRADAY/MOMENTUM/index.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/MOMENTUM/index.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Barrel exporting all 13 intraday momentum strategy configs, patches,
 *   defaults, evaluators, descriptor factories, and the frozen
 *   `INTRADAY_MOMENTUM_DESCRIPTORS` registry array.
 *
 * INPUTS:
 *   - Modules #1-#13 inside `src/STRATEGIES_LIB/INTRADAY/MOMENTUM/`
 *
 * EXPORTS:
 *   - All types & values from `ADX_TREND` through `VWAP_EMA_RSI_COMBO`
 *   - `INTRADAY_MOMENTUM_DESCRIPTORS`
 *
 * IN-MEMORY STATE:
 *   None (pure barrel module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `./ADX_TREND` through `./VWAP_EMA_RSI_COMBO`, `../../CORE`
 *   - Downstream: `../index.ts`, `src/STRATEGIES_LIB/index.ts`
 * ============================================================================
 */
import type { SignalStrategyDescriptor } from "../../CORE";
import { createAdxTrendDescriptor } from "./ADX_TREND";
import { createEmaCross921Descriptor } from "./EMA_CROSS_9_21";
import { createEma20PullbackDescriptor } from "./EMA20_PULLBACK";
import { createHeikinAshiImpulseDescriptor } from "./HEIKIN_ASHI_IMPULSE";
import { createMacdCrossDescriptor } from "./MACD_CROSS";
import { createOrbVwapRvolDescriptor } from "./ORB_VWAP_RVOL";
import { createRsiPullbackDescriptor } from "./RSI_PULLBACK";
import { createRsi2DipDescriptor } from "./RSI2_DIP";
import { createRsPullbackDescriptor } from "./RS_PULLBACK";
import { createSupertrendFlipDescriptor } from "./SUPERTREND_FLIP";
import { createVwapPullbackDescriptor } from "./VWAP_PULLBACK";
import { createVwapReclaimDescriptor } from "./VWAP_RECLAIM";
import { createVwapEmaRsiComboDescriptor } from "./VWAP_EMA_RSI_COMBO";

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
  Ema20PullbackConfig,
  Ema20PullbackConfigPatch,
} from "./EMA20_PULLBACK";
export {
  DEFAULT_EMA20_PULLBACK_CONFIG,
  evaluateEma20Pullback,
  createEma20PullbackDescriptor,
} from "./EMA20_PULLBACK";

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

export type {
  OrbVwapRvolConfig,
  OrbVwapRvolConfigPatch,
} from "./ORB_VWAP_RVOL";
export {
  DEFAULT_ORB_VWAP_RVOL_CONFIG,
  evaluateOrbVwapRvol,
  createOrbVwapRvolDescriptor,
} from "./ORB_VWAP_RVOL";

export type {
  RsiPullbackConfig,
  RsiPullbackConfigPatch,
} from "./RSI_PULLBACK";
export {
  DEFAULT_RSI_PULLBACK_CONFIG,
  evaluateRsiPullback,
  createRsiPullbackDescriptor,
} from "./RSI_PULLBACK";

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
  VwapPullbackConfig,
  VwapPullbackConfigPatch,
} from "./VWAP_PULLBACK";
export {
  DEFAULT_VWAP_PULLBACK_CONFIG,
  evaluateVwapPullback,
  createVwapPullbackDescriptor,
} from "./VWAP_PULLBACK";

export type {
  VwapReclaimConfig,
  VwapReclaimConfigPatch,
} from "./VWAP_RECLAIM";
export {
  DEFAULT_VWAP_RECLAIM_CONFIG,
  evaluateVwapReclaim,
  createVwapReclaimDescriptor,
} from "./VWAP_RECLAIM";

export type {
  VwapEmaRsiComboConfig,
  VwapEmaRsiComboConfigPatch,
} from "./VWAP_EMA_RSI_COMBO";
export {
  DEFAULT_VWAP_EMA_RSI_COMBO_CONFIG,
  evaluateVwapEmaRsiCombo,
  createVwapEmaRsiComboDescriptor,
} from "./VWAP_EMA_RSI_COMBO";

export const INTRADAY_MOMENTUM_DESCRIPTORS: readonly SignalStrategyDescriptor[] =
  Object.freeze([
    createAdxTrendDescriptor(),
    createEmaCross921Descriptor(),
    createEma20PullbackDescriptor(),
    createHeikinAshiImpulseDescriptor(),
    createMacdCrossDescriptor(),
    createOrbVwapRvolDescriptor(),
    createRsiPullbackDescriptor(),
    createRsi2DipDescriptor(),
    createRsPullbackDescriptor(),
    createSupertrendFlipDescriptor(),
    createVwapPullbackDescriptor(),
    createVwapReclaimDescriptor(),
    createVwapEmaRsiComboDescriptor(),
  ]);
