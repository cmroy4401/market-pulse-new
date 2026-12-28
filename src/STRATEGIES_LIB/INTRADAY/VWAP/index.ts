// src/STRATEGIES_LIB/INTRADAY/VWAP/index.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/VWAP/index.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Barrel exporting all 5 intraday VWAP strategy configs, patches, defaults,
 *   evaluators, descriptor factories, and the frozen
 *   `INTRADAY_VWAP_DESCRIPTORS` registry array.
 *
 * INPUTS:
 *   - Modules #1-#5 inside `src/STRATEGIES_LIB/INTRADAY/VWAP/`
 *
 * EXPORTS:
 *   - All types & values from `VWAP_BAND_BOUNCE` through `VWAP_TREND_HOLD`
 *   - `INTRADAY_VWAP_DESCRIPTORS`
 *
 * IN-MEMORY STATE:
 *   None (pure barrel module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `./VWAP_BAND_BOUNCE` through `./VWAP_TREND_HOLD`, `../../CORE`
 *   - Downstream: `../index.ts`, `src/STRATEGIES_LIB/index.ts`
 * ============================================================================
 */
import type { SignalStrategyDescriptor } from "../../CORE";
import { createVwapBandBounceDescriptor } from "./VWAP_BAND_BOUNCE";
import { createVwapAnchoredSrDescriptor } from "./VWAP_ANCHORED_SR";
import { createVwapPinchBreakDescriptor } from "./VWAP_PINCH_BREAK";
import { createVwapGapFillDescriptor } from "./VWAP_GAP_FILL";
import { createVwapTrendHoldDescriptor } from "./VWAP_TREND_HOLD";

export type {
  VwapBandBounceConfig,
  VwapBandBounceConfigPatch,
} from "./VWAP_BAND_BOUNCE";
export {
  DEFAULT_VWAP_BAND_BOUNCE_CONFIG,
  evaluateVwapBandBounce,
  createVwapBandBounceDescriptor,
} from "./VWAP_BAND_BOUNCE";

export type {
  VwapAnchoredSrConfig,
  VwapAnchoredSrConfigPatch,
} from "./VWAP_ANCHORED_SR";
export {
  DEFAULT_VWAP_ANCHORED_SR_CONFIG,
  evaluateVwapAnchoredSr,
  createVwapAnchoredSrDescriptor,
} from "./VWAP_ANCHORED_SR";

export type {
  VwapPinchBreakConfig,
  VwapPinchBreakConfigPatch,
} from "./VWAP_PINCH_BREAK";
export {
  DEFAULT_VWAP_PINCH_BREAK_CONFIG,
  evaluateVwapPinchBreak,
  createVwapPinchBreakDescriptor,
} from "./VWAP_PINCH_BREAK";

export type {
  VwapGapFillConfig,
  VwapGapFillConfigPatch,
} from "./VWAP_GAP_FILL";
export {
  DEFAULT_VWAP_GAP_FILL_CONFIG,
  evaluateVwapGapFill,
  createVwapGapFillDescriptor,
} from "./VWAP_GAP_FILL";

export type {
  VwapTrendHoldConfig,
  VwapTrendHoldConfigPatch,
} from "./VWAP_TREND_HOLD";
export {
  DEFAULT_VWAP_TREND_HOLD_CONFIG,
  evaluateVwapTrendHold,
  createVwapTrendHoldDescriptor,
} from "./VWAP_TREND_HOLD";

export const INTRADAY_VWAP_DESCRIPTORS: readonly SignalStrategyDescriptor[] =
  Object.freeze([
    createVwapBandBounceDescriptor(),
    createVwapAnchoredSrDescriptor(),
    createVwapPinchBreakDescriptor(),
    createVwapGapFillDescriptor(),
    createVwapTrendHoldDescriptor(),
  ]);
