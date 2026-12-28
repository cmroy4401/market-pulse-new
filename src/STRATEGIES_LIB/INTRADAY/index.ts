// src/STRATEGIES_LIB/INTRADAY/index.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/index.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Unified barrel for all intraday strategy sub-folders (`BREAKOUT`,
 *   `CANDLE`, `MOMENTUM`, `REVERSAL`, `VWAP`, and `PULLBACK`), re-exporting
 *   their descriptor arrays, group maps, and `ALL_INTRADAY_DESCRIPTORS`
 *   without namespace collisions or circular imports.
 *
 * INPUTS:
 *   - `./BREAKOUT`, `./CANDLE`, `./MOMENTUM`, `./REVERSAL`, `./VWAP`,
 *     `./PULLBACK`, and `../CORE`
 *
 * EXPORTS:
 *   - Descriptor arrays: `INTRADAY_BREAKOUT_DESCRIPTORS`,
 *     `INTRADAY_CANDLE_DESCRIPTORS`, `INTRADAY_MOMENTUM_DESCRIPTORS`,
 *     `INTRADAY_REVERSAL_DESCRIPTORS`, `INTRADAY_VWAP_DESCRIPTORS`,
 *     `INTRADAY_PULLBACK_DESCRIPTORS`, `ALL_INTRADAY_DESCRIPTORS`
 *   - Group map: `INTRADAY_DESCRIPTORS_BY_GROUP`
 *   - Sub-folder barrels: `breakout`, `candle`, `momentum`, `reversal`,
 *     `vwap`, `pullback`
 *
 * IN-MEMORY STATE:
 *   None (pure barrel module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `./BREAKOUT/index.ts`, `./CANDLE/index.ts`,
 *     `./MOMENTUM/index.ts`, `./REVERSAL/index.ts`, `./VWAP/index.ts`,
 *     `./PULLBACK/index.ts`, `../CORE`
 *   - Downstream: `../index.ts`, `../CORE/STRATEGY_REGISTRY.ts`
 * ============================================================================
 */
import type { SignalStrategyDescriptor } from "../CORE";
import * as breakout from "./BREAKOUT";
import * as candle from "./CANDLE";
import * as momentum from "./MOMENTUM";
import * as reversal from "./REVERSAL";
import * as vwap from "./VWAP";
import * as pullback from "./PULLBACK";

export { breakout, candle, momentum, reversal, vwap, pullback };

export { INTRADAY_BREAKOUT_DESCRIPTORS } from "./BREAKOUT";
export { INTRADAY_CANDLE_DESCRIPTORS } from "./CANDLE";
export { INTRADAY_MOMENTUM_DESCRIPTORS } from "./MOMENTUM";
export { INTRADAY_REVERSAL_DESCRIPTORS } from "./REVERSAL";
export { INTRADAY_VWAP_DESCRIPTORS } from "./VWAP";
export { INTRADAY_PULLBACK_DESCRIPTORS } from "./PULLBACK";

export type IntradayStrategyGroup =
  | "BREAKOUT"
  | "CANDLE"
  | "MOMENTUM"
  | "REVERSAL"
  | "VWAP"
  | "PULLBACK";

export const INTRADAY_DESCRIPTORS_BY_GROUP: Readonly<
  Record<IntradayStrategyGroup, readonly SignalStrategyDescriptor[]>
> = Object.freeze({
  BREAKOUT: breakout.INTRADAY_BREAKOUT_DESCRIPTORS,
  CANDLE: candle.INTRADAY_CANDLE_DESCRIPTORS,
  MOMENTUM: momentum.INTRADAY_MOMENTUM_DESCRIPTORS,
  REVERSAL: reversal.INTRADAY_REVERSAL_DESCRIPTORS,
  VWAP: vwap.INTRADAY_VWAP_DESCRIPTORS,
  PULLBACK: pullback.INTRADAY_PULLBACK_DESCRIPTORS,
});

export const ALL_INTRADAY_DESCRIPTORS: readonly SignalStrategyDescriptor[] =
  Object.freeze([
    ...breakout.INTRADAY_BREAKOUT_DESCRIPTORS,
    ...candle.INTRADAY_CANDLE_DESCRIPTORS,
    ...momentum.INTRADAY_MOMENTUM_DESCRIPTORS,
    ...reversal.INTRADAY_REVERSAL_DESCRIPTORS,
    ...vwap.INTRADAY_VWAP_DESCRIPTORS,
    ...pullback.INTRADAY_PULLBACK_DESCRIPTORS,
  ]);
