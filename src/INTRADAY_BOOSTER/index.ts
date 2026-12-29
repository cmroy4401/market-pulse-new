// src/INTRADAY_BOOSTER/index.ts
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/index.ts — STEP 07 (FILE 20/20)
 * PUBLIC BARREL FOR `src/INTRADAY_BOOSTER/`
 * ============================================================================
 *
 * Single Responsibility:
 *   Expose one clean CSS import (`./INTRADAY_BOOSTER.css`) and explicit named
 *   value + `export type` exports for every module in `src/INTRADAY_BOOSTER/`.
 *   Zero `export *` collisions, `verbatimModuleSyntax` clean.
 * ============================================================================
 */

import "./INTRADAY_BOOSTER.css";

export {
  BOOSTER_CONFIG,
  BOOSTER_DEFAULT_FILTERS,
  BOOSTER_INDEX_OPTION_SET,
  BOOSTER_INDEX_OPTION_SYMBOLS,
  BOOSTER_LANE_LABELS,
  BOOSTER_STAGE_LABELS,
  BOOSTER_TRAIL_STORAGE_KEY,
} from "./BOOSTER_CONFIG";

export type {
  BoosterDeskState,
  BoosterFilters,
  BoosterJournalDraft,
  BoosterLane,
  BoosterLaneBuckets,
  BoosterLaneFilter,
  BoosterMobileTab,
  BoosterOpenChartPayload,
  BoosterRiskPlan,
  BoosterScanProgress,
  BoosterSetupCard,
  BoosterSideFilter,
  BoosterStageFilter,
  InspectorTab,
  IntradayBoosterProps,
  MoverItem,
  OptionContractPick,
  OptionPickSource,
  SetupStage,
  TrailEntryState,
  TrailStatusView,
} from "./BOOSTER_TYPES";

export {
  rankIntradayMovers,
  selectScanCandidateSymbols,
} from "./MOVERS_RANKER";
export type { RankedMoversResult } from "./MOVERS_RANKER";

export {
  buildUnavailableOptionPick,
  inferChainStrikeStep,
  pickOptionContract,
} from "./OPTION_CONTRACT_PICKER";

export {
  buildCashEquityRiskPlan,
  buildOptionRiskPlan,
} from "./OPTION_RISK_PLANNER";

export {
  bucketBoosterSetups,
  evaluateSymbolSetups,
  filterSetups,
  resolveSetupStage,
} from "./SETUP_ENGINE";

export {
  clearTrailKey,
  evaluateTrailStatus,
  getTodayIstKey,
  loadTrailStore,
  makeTrailKey,
  recordTrailAttemptClosed,
  saveTrailStore,
  updateTrailPeak,
} from "./TRAIL_REENTRY_TRACKER";
export type { TrailStoreSnapshot } from "./TRAIL_REENTRY_TRACKER";

export {
  buildJournalDraftFromSetup,
  useIntradayBooster,
} from "./BOOSTER_CONTROLLER";

export { MOVER_ROW_CARD } from "./MOVER_ROW_CARD";
export type { MoverRowCardProps } from "./MOVER_ROW_CARD";

export { SETUP_CARD } from "./SETUP_CARD";
export type { SetupCardProps } from "./SETUP_CARD";

export { TOP_READY_STRIP } from "./TOP_READY_STRIP";
export type { TopReadyStripProps } from "./TOP_READY_STRIP";

export { SETUP_COLUMN } from "./SETUP_COLUMN";
export type { SetupColumnProps } from "./SETUP_COLUMN";

export { SECTOR_PULSE_BAR } from "./SECTOR_PULSE_BAR";
export type { SectorPulseBarProps } from "./SECTOR_PULSE_BAR";

export { BOOSTER_TOOLBAR } from "./BOOSTER_TOOLBAR";
export type { BoosterToolbarProps } from "./BOOSTER_TOOLBAR";

export { INSPECTOR_MODAL } from "./INSPECTOR_MODAL";
export type { InspectorModalProps } from "./INSPECTOR_MODAL";

export { BOOSTER_DESKTOP } from "./BOOSTER_DESKTOP";
export type { BoosterDesktopProps } from "./BOOSTER_DESKTOP";

export { BOOSTER_MOBILE } from "./BOOSTER_MOBILE";
export type { BoosterMobileProps } from "./BOOSTER_MOBILE";

export { INTRADAY_BOOSTER, default } from "./INTRADAY_BOOSTER";
