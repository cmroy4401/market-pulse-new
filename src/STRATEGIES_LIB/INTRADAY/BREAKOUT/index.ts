// src/STRATEGIES_LIB/INTRADAY/BREAKOUT/index.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/INTRADAY/BREAKOUT/index.ts
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Barrel exporting all 14 intraday breakout strategy configs, patches,
 *   defaults, evaluators, descriptor factories, and the frozen
 *   `INTRADAY_BREAKOUT_DESCRIPTORS` registry array.
 *
 * INPUTS:
 *   - Modules #1-#14 inside `src/STRATEGIES_LIB/INTRADAY/BREAKOUT/`
 *
 * EXPORTS:
 *   - All types & values from `ORB_15M` through `GAP_AND_GO`
 *   - `INTRADAY_BREAKOUT_DESCRIPTORS`
 *
 * IN-MEMORY STATE:
 *   None (pure barrel module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `./ORB_15M` through `./GAP_AND_GO`, `../../CORE`
 *   - Downstream: `../index.ts`, `src/STRATEGIES_LIB/index.ts`
 * ============================================================================
 */
import type { SignalStrategyDescriptor } from "../../CORE";
import { createOrb15mDescriptor } from "./ORB_15M";
import { createOrb30mDescriptor } from "./ORB_30M";
import { createNr7OrbDescriptor } from "./NR7_ORB";
import { createPdhBreakoutDescriptor } from "./PDH_BREAKOUT";
import { createCprBreakoutDescriptor } from "./CPR_BREAKOUT";
import { createPivotR1BreakDescriptor } from "./PIVOT_R1_BREAK";
import { createDonchian20Descriptor } from "./DONCHIAN_20";
import { createBbSqueezeDescriptor } from "./BB_SQUEEZE";
import { createKeltnerBreakoutDescriptor } from "./KELTNER_BREAKOUT";
import { createOpeningDriveDescriptor } from "./OPENING_DRIVE";
import { createAfternoonHodDescriptor } from "./AFTERNOON_HOD";
import { createBullFlagDescriptor } from "./BULL_FLAG";
import { createInsideBarBreakDescriptor } from "./INSIDE_BAR_BREAK";
import { createGapAndGoDescriptor } from "./GAP_AND_GO";

export type { Orb15mConfig, Orb15mConfigPatch } from "./ORB_15M";
export {
  DEFAULT_ORB_15M_CONFIG,
  evaluateOrb15m,
  createOrb15mDescriptor,
} from "./ORB_15M";

export type { Orb30mConfig, Orb30mConfigPatch } from "./ORB_30M";
export {
  DEFAULT_ORB_30M_CONFIG,
  evaluateOrb30m,
  createOrb30mDescriptor,
} from "./ORB_30M";

export type { Nr7OrbConfig, Nr7OrbConfigPatch } from "./NR7_ORB";
export {
  DEFAULT_NR7_ORB_CONFIG,
  evaluateNr7Orb,
  createNr7OrbDescriptor,
} from "./NR7_ORB";

export type { PdhBreakoutConfig, PdhBreakoutConfigPatch } from "./PDH_BREAKOUT";
export {
  DEFAULT_PDH_BREAKOUT_CONFIG,
  evaluatePdhBreakout,
  createPdhBreakoutDescriptor,
} from "./PDH_BREAKOUT";

export type { CprBreakoutConfig, CprBreakoutConfigPatch } from "./CPR_BREAKOUT";
export {
  DEFAULT_CPR_BREAKOUT_CONFIG,
  evaluateCprBreakout,
  createCprBreakoutDescriptor,
} from "./CPR_BREAKOUT";

export type {
  PivotR1BreakConfig,
  PivotR1BreakConfigPatch,
} from "./PIVOT_R1_BREAK";
export {
  DEFAULT_PIVOT_R1_BREAK_CONFIG,
  evaluatePivotR1Break,
  createPivotR1BreakDescriptor,
} from "./PIVOT_R1_BREAK";

export type {
  Donchian20Config,
  Donchian20ConfigPatch,
} from "./DONCHIAN_20";
export {
  DEFAULT_DONCHIAN_20_CONFIG,
  evaluateDonchian20,
  createDonchian20Descriptor,
} from "./DONCHIAN_20";

export type { BbSqueezeConfig, BbSqueezeConfigPatch } from "./BB_SQUEEZE";
export {
  DEFAULT_BB_SQUEEZE_CONFIG,
  evaluateBbSqueeze,
  createBbSqueezeDescriptor,
} from "./BB_SQUEEZE";

export type {
  KeltnerBreakoutConfig,
  KeltnerBreakoutConfigPatch,
} from "./KELTNER_BREAKOUT";
export {
  DEFAULT_KELTNER_BREAKOUT_CONFIG,
  evaluateKeltnerBreakout,
  createKeltnerBreakoutDescriptor,
} from "./KELTNER_BREAKOUT";

export type {
  OpeningDriveConfig,
  OpeningDriveConfigPatch,
} from "./OPENING_DRIVE";
export {
  DEFAULT_OPENING_DRIVE_CONFIG,
  evaluateOpeningDrive,
  createOpeningDriveDescriptor,
} from "./OPENING_DRIVE";

export type {
  AfternoonHodConfig,
  AfternoonHodConfigPatch,
} from "./AFTERNOON_HOD";
export {
  DEFAULT_AFTERNOON_HOD_CONFIG,
  evaluateAfternoonHod,
  createAfternoonHodDescriptor,
} from "./AFTERNOON_HOD";

export type { BullFlagConfig, BullFlagConfigPatch } from "./BULL_FLAG";
export {
  DEFAULT_BULL_FLAG_CONFIG,
  evaluateBullFlag,
  createBullFlagDescriptor,
} from "./BULL_FLAG";

export type {
  InsideBarBreakConfig,
  InsideBarBreakConfigPatch,
} from "./INSIDE_BAR_BREAK";
export {
  DEFAULT_INSIDE_BAR_BREAK_CONFIG,
  evaluateInsideBarBreak,
  createInsideBarBreakDescriptor,
} from "./INSIDE_BAR_BREAK";

export type { GapAndGoConfig, GapAndGoConfigPatch } from "./GAP_AND_GO";
export {
  DEFAULT_GAP_AND_GO_CONFIG,
  evaluateGapAndGo,
  createGapAndGoDescriptor,
} from "./GAP_AND_GO";

export const INTRADAY_BREAKOUT_DESCRIPTORS: readonly SignalStrategyDescriptor[] =
  Object.freeze([
    createOrb15mDescriptor(),
    createOrb30mDescriptor(),
    createNr7OrbDescriptor(),
    createPdhBreakoutDescriptor(),
    createCprBreakoutDescriptor(),
    createPivotR1BreakDescriptor(),
    createDonchian20Descriptor(),
    createBbSqueezeDescriptor(),
    createKeltnerBreakoutDescriptor(),
    createOpeningDriveDescriptor(),
    createAfternoonHodDescriptor(),
    createBullFlagDescriptor(),
    createInsideBarBreakDescriptor(),
    createGapAndGoDescriptor(),
  ]);
