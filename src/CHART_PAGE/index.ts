// src/CHART_PAGE/index.ts
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/index.ts — STEP 09 (FILE 19/19)
 * MASTER PUBLIC BARREL EXPORT FOR `src/CHART_PAGE/`
 * ============================================================================
 *
 * Single Responsibility:
 *   Import `./CHART_PAGE.css` once and expose explicit named exports &
 *   `export type` contracts for every module in `src/CHART_PAGE/`.
 *   Zero `export *` collisions, `verbatimModuleSyntax` clean.
 * ============================================================================
 */

import "./CHART_PAGE.css";

export {
  BUILTIN_MAIN_INDICATORS,
  BUILTIN_SUB_INDICATORS,
  CHART_TIMEFRAME_MAP,
  CHART_TIMEFRAME_SPECS,
  MTF_HUD_TIMEFRAMES,
  createDefaultOverlayToggles,
  createDefaultPaneConfig,
  journalTradeToChartMarker,
} from "./CHART_TYPES";
export type {
  ActiveRrBox,
  ChartJournalMarker,
  ChartOverlayToggles,
  ChartPageProps,
  ChartPaneConfig,
  ChartPaneId,
  ChartSideTab,
  ChartSplitMode,
  ChartStrategyEvalResult,
  ChartTimeframe,
  ChartTimeframeSpec,
  CvdBarPoint,
  CvdSeriesResult,
  DrawingsStorageStatus,
  ExtractedOverlayLine,
  MtfBias,
  MtfHudSnapshot,
  MtfTfSnapshot,
  ReplaySpeed,
  ReplayState,
  SavedDrawingPoint,
  SavedDrawingRecord,
  SmcFairValueGap,
  SmcOrderBlock,
  SmcScanResult,
  SmcScanSummary,
  SmcSignalBox,
  SmcStructureEvent,
} from "./CHART_TYPES";

export {
  aggregateHourlyTo4h,
  getTimeframeStepMs,
  hasReliableVolume,
  loadChartCandles,
  mergeLiveTickIntoCandles,
  normalizeSpotCandles,
  spotCandlesToKLineData,
  spotCandlesToOhlcCandles,
} from "./CHART_ADAPTER";

export { buildKLineChartStyles, resolveChartColors } from "./CHART_THEME";
export type { ChartResolvedColors } from "./CHART_THEME";

export {
  clearDrawingsForSymbol,
  countAllSavedDrawings,
  deleteDrawingById,
  getDrawingsStorageStatus,
  listDrawingsForSymbol,
  upsertDrawing,
} from "./DRAWINGS_DB";

export {
  clearMtfHudCache,
  computeTfBiasSnapshot,
  createLoadingMtfSnapshot,
  fetchMtfHudSnapshot,
} from "./MTF_HUD_ENGINE";

export { computeEstimatedCvd } from "./CVD_DELTA_ENGINE";

export { scanChartStructure } from "./SMC_SCANNER_ENGINE";
export type { SmcScannerConfig } from "./SMC_SCANNER_ENGINE";

export {
  evaluateChartStrategies,
  extractOverlayLines,
} from "./CHART_STRATEGY_RUNNER";

export {
  createInitialReplayState,
  replayIntervalMs,
  replaySetCursor,
  replaySetSpeed,
  replayStepBack,
  replayStepForward,
  sliceCandlesForReplay,
} from "./REPLAY_CONTROLLER";

export {
  SYS_OVERLAY_GROUP_ID,
  USER_DRAWING_GROUP_ID,
  ensureCustomOverlaysRegistered,
  syncSystemOverlays,
} from "./CHART_OVERLAYS_REG";
export type { SyncSystemOverlaysParams } from "./CHART_OVERLAYS_REG";

export { KLINE_CANVAS } from "./KLINE_CANVAS";
export type { KlineCanvasHandle, KlineCanvasProps } from "./KLINE_CANVAS";

export { NOVA_CANVAS } from "./NOVA_CANVAS";
export type { NovaCanvasHandle, NovaCanvasProps } from "./NOVA_CANVAS";

export { BUILTIN_DRAWING_TOOLS, DRAWING_TOOLBAR } from "./DRAWING_TOOLBAR";
export type { DrawingToolDef, DrawingToolbarProps } from "./DRAWING_TOOLBAR";

export { MTF_HUD_BAR } from "./MTF_HUD_BAR";
export type { MtfHudBarProps } from "./MTF_HUD_BAR";

export { NOVA_HUD_OVERLAY } from "./NOVA_HUD_OVERLAY";
export type { NovaHudOverlayProps } from "./NOVA_HUD_OVERLAY";

export { OI_WALL_HEATMAP } from "./OI_WALL_HEATMAP";
export type { OiWallHeatmapProps } from "./OI_WALL_HEATMAP";

export { CHART_SIDE_PANEL } from "./CHART_SIDE_PANEL";
export type { ChartSidePanelProps } from "./CHART_SIDE_PANEL";

export { CHART_TOP_BAR } from "./CHART_TOP_BAR";
export type { ChartTopBarProps } from "./CHART_TOP_BAR";

export { CHART_PAGE } from "./CHART_PAGE";
