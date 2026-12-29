// src/CHART_PAGE/CHART_TYPES.ts
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/CHART_TYPES.ts — STEP 09 (FILE 01/19)
 * SHARED CONTRACTS, TIMEFRAMES, OVERLAY TOGGLES & PERSISTENT DRAWING TYPES
 * ============================================================================
 *
 * Single Responsibility:
 *   Centralize all strict TypeScript contracts for `src/CHART_PAGE/`:
 *     - Pane layout (`ChartSplitMode = 1 | 2`, `ChartPaneId = 'A' | 'B'`)
 *     - Timeframe metadata (`1m | 3m | 5m | 15m | 30m | 1h | 4h | 1d | 1w`)
 *     - Toggle state for overlays, SMC Auto-Scan, OI Walls, CVD, & Journal
 *     - Real multi-timeframe HUD (`MtfTfSnapshot`, `MtfHudSnapshot`)
 *     - Estimated OHLCV bar delta / CVD (`CvdSeriesResult`)
 *     - NSBOT-style causal SMC scan (`SmcStructureEvent`, `SmcOrderBlock`,
 *       `SmcFairValueGap`, `SmcSignalBox`, `SmcScanResult`)
 *     - Replay engine (`ReplayState`, `ReplaySpeed`)
 *     - Persistent per-symbol IndexedDB drawing record (`SavedDrawingRecord`)
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `../DATA_HUB`, `../STRATEGIES_LIB`, `../PROFILE_PAGE` types.
 *   - Exports: Pure types, constants, and default factories.
 *   - State:   Zero mutable state.
 *
 * Connected Modules:
 *   - Consumed by: All files inside `src/CHART_PAGE/` and `index.ts`.
 * ============================================================================
 */

import type { CanonicalCandleInterval } from "../DATA_HUB";
import type { JournalTradeRecord } from "../PROFILE_PAGE";
import type {
  BoxEligibleSignal,
  MarketRegime,
  StructuralOverlayPayload,
} from "../STRATEGIES_LIB";

export type ChartSplitMode = 1 | 2;
export type ChartPaneId = "A" | "B";

export type ChartTimeframe =
  | "1m"
  | "3m"
  | "5m"
  | "15m"
  | "30m"
  | "1h"
  | "4h"
  | "1d"
  | "1w";

export type ChartSideTab =
  | "SIGNAL"
  | "SMC"
  | "OVERLAYS"
  | "OI"
  | "INDICATORS";

export type ReplaySpeed = 1 | 2 | 5;

export interface ChartTimeframeSpec {
  readonly tf: ChartTimeframe;
  readonly label: string;
  readonly fetchInterval: CanonicalCandleInterval;
  readonly stitched: boolean;
  readonly lookbackDays: number;
  readonly resampleTo4h: boolean;
  readonly strategyCategory: "INTRADAY" | "SWING";
  readonly klinePeriodType: "minute" | "hour" | "day" | "week";
  readonly klinePeriodSpan: number;
}

export const CHART_TIMEFRAME_SPECS: readonly ChartTimeframeSpec[] = Object.freeze([
  {
    tf: "1m",
    label: "1m",
    fetchInterval: "1m",
    stitched: true,
    lookbackDays: 5,
    resampleTo4h: false,
    strategyCategory: "INTRADAY",
    klinePeriodType: "minute",
    klinePeriodSpan: 1,
  },
  {
    tf: "3m",
    label: "3m",
    fetchInterval: "3m",
    stitched: true,
    lookbackDays: 10,
    resampleTo4h: false,
    strategyCategory: "INTRADAY",
    klinePeriodType: "minute",
    klinePeriodSpan: 3,
  },
  {
    tf: "5m",
    label: "5m",
    fetchInterval: "5m",
    stitched: true,
    lookbackDays: 15,
    resampleTo4h: false,
    strategyCategory: "INTRADAY",
    klinePeriodType: "minute",
    klinePeriodSpan: 5,
  },
  {
    tf: "15m",
    label: "15m",
    fetchInterval: "15m",
    stitched: true,
    lookbackDays: 30,
    resampleTo4h: false,
    strategyCategory: "INTRADAY",
    klinePeriodType: "minute",
    klinePeriodSpan: 15,
  },
  {
    tf: "30m",
    label: "30m",
    fetchInterval: "30m",
    stitched: true,
    lookbackDays: 45,
    resampleTo4h: false,
    strategyCategory: "INTRADAY",
    klinePeriodType: "minute",
    klinePeriodSpan: 30,
  },
  {
    tf: "1h",
    label: "1H",
    fetchInterval: "1h",
    stitched: true,
    lookbackDays: 90,
    resampleTo4h: false,
    strategyCategory: "INTRADAY",
    klinePeriodType: "hour",
    klinePeriodSpan: 1,
  },
  {
    tf: "4h",
    label: "4H",
    fetchInterval: "1h",
    stitched: true,
    lookbackDays: 180,
    resampleTo4h: true,
    strategyCategory: "SWING",
    klinePeriodType: "hour",
    klinePeriodSpan: 4,
  },
  {
    tf: "1d",
    label: "1D",
    fetchInterval: "1d",
    stitched: false,
    lookbackDays: 420,
    resampleTo4h: false,
    strategyCategory: "SWING",
    klinePeriodType: "day",
    klinePeriodSpan: 1,
  },
  {
    tf: "1w",
    label: "1W",
    fetchInterval: "1w",
    stitched: false,
    lookbackDays: 1500,
    resampleTo4h: false,
    strategyCategory: "SWING",
    klinePeriodType: "week",
    klinePeriodSpan: 1,
  },
]);

export const CHART_TIMEFRAME_MAP: Readonly<Record<ChartTimeframe, ChartTimeframeSpec>> =
  Object.freeze(
    CHART_TIMEFRAME_SPECS.reduce(
      (acc, spec) => {
        acc[spec.tf] = spec;
        return acc;
      },
      {} as Record<ChartTimeframe, ChartTimeframeSpec>,
    ),
  );

export const MTF_HUD_TIMEFRAMES: readonly ChartTimeframe[] = Object.freeze([
  "1m",
  "5m",
  "15m",
  "30m",
  "1h",
  "4h",
  "1d",
]);

export const BUILTIN_MAIN_INDICATORS = Object.freeze([
  "MA",
  "EMA",
  "BOLL",
  "SAR",
  "BBI",
] as const);

export const BUILTIN_SUB_INDICATORS = Object.freeze([
  "VOL",
  "MACD",
  "RSI",
  "KDJ",
  "DMI",
  "CCI",
  "OBV",
] as const);

export interface ChartOverlayToggles {
  readonly gex: boolean;
  readonly volumeProfile: boolean;
  readonly tpo: boolean;
  readonly signalBox: boolean;
  readonly smcScan: boolean;
  readonly hideMitigatedSmc: boolean;
  readonly oiWalls: boolean;
  readonly journalMarkers: boolean;
  readonly cvdPane: boolean;
}

export interface ChartPaneConfig {
  readonly id: ChartPaneId;
  readonly symbol: string;
  readonly timeframe: ChartTimeframe;
  readonly overlays: ChartOverlayToggles;
  readonly activeIndicators: readonly string[];
}

export function createDefaultOverlayToggles(): ChartOverlayToggles {
  return {
    gex: true,
    volumeProfile: true,
    tpo: false,
    signalBox: true,
    smcScan: false,
    hideMitigatedSmc: true,
    oiWalls: true,
    journalMarkers: true,
    cvdPane: false,
  };
}

export function createDefaultPaneConfig(
  id: ChartPaneId,
  symbol: string,
  timeframe: ChartTimeframe,
): ChartPaneConfig {
  return {
    id,
    symbol,
    timeframe,
    overlays: createDefaultOverlayToggles(),
    activeIndicators: ["EMA", "VOL"],
  };
}

export type MtfBias = "BULL" | "BEAR" | "NEUTRAL" | "LOADING";

export interface MtfTfSnapshot {
  readonly tf: ChartTimeframe;
  readonly bias: MtfBias;
  readonly candleCount: number;
  readonly rsi: number | null;
  readonly diPlus: number | null;
  readonly diMinus: number | null;
  readonly adx: number | null;
  readonly ema9: number | null;
  readonly ema21: number | null;
  readonly isRealData: boolean;
  readonly reason: string | null;
}

export interface MtfHudSnapshot {
  readonly symbol: string;
  readonly asOfMs: number;
  readonly cells: readonly MtfTfSnapshot[];
  readonly bullCount: number;
  readonly bearCount: number;
  readonly neutralCount: number;
  readonly heatScore: number;
  readonly overallBias: "BULLISH" | "BEARISH" | "MIXED" | "LOADING";
}

export interface CvdBarPoint {
  readonly timestamp: number;
  readonly delta: number;
  readonly cvd: number;
  readonly isBullish: boolean;
}

export interface CvdSeriesResult {
  readonly available: boolean;
  readonly label: "Est. from OHLCV";
  readonly reason: string | null;
  readonly points: readonly CvdBarPoint[];
  readonly latestDelta: number | null;
  readonly latestCvd: number | null;
  readonly maxAbsDelta: number;
}

export interface ReplayState {
  readonly enabled: boolean;
  readonly playing: boolean;
  readonly speed: ReplaySpeed;
  readonly cursorIndex: number;
  readonly totalBars: number;
}

export interface SmcStructureEvent {
  readonly id: string;
  readonly kind: "BOS" | "CHoCH";
  readonly side: "BULL" | "BEAR";
  readonly level: number;
  readonly pivotTimeMs: number;
  readonly breakTimeMs: number;
  readonly pivotBarIndex: number;
  readonly breakBarIndex: number;
}

export interface SmcOrderBlock {
  readonly id: string;
  readonly side: "BULL" | "BEAR";
  readonly top: number;
  readonly bottom: number;
  readonly mid: number;
  readonly formedTimeMs: number;
  readonly formedBarIndex: number;
  readonly mitigated: boolean;
  readonly mitigatedTimeMs?: number;
  readonly displacementAtr: number;
}

export interface SmcFairValueGap {
  readonly id: string;
  readonly side: "BULL" | "BEAR";
  readonly top: number;
  readonly bottom: number;
  readonly mid: number;
  readonly formedTimeMs: number;
  readonly formedBarIndex: number;
  readonly filled: boolean;
  readonly fillPct: number;
  readonly gapAtr: number;
}

export interface SmcSignalBox {
  readonly source: "SMC_SCAN";
  readonly side: "LONG" | "SHORT";
  readonly entry: number;
  readonly protectedSl: number;
  readonly target1: number;
  readonly target2: number;
  readonly rr: number;
  readonly confluenceScore: number;
  readonly anchorTimeMs: number;
  readonly endTimeMs: number;
  readonly reasons: readonly string[];
}

export interface SmcScanSummary {
  readonly trendBias: "BULL" | "BEAR" | "RANGE";
  readonly activeBullObCount: number;
  readonly activeBearObCount: number;
  readonly activeBullFvgCount: number;
  readonly activeBearFvgCount: number;
  readonly bosCount: number;
  readonly chochCount: number;
  readonly lastEvent: SmcStructureEvent | null;
  readonly asOfMs: number;
  readonly candleCount: number;
}

export interface SmcScanResult {
  readonly structureEvents: readonly SmcStructureEvent[];
  readonly orderBlocks: readonly SmcOrderBlock[];
  readonly fairValueGaps: readonly SmcFairValueGap[];
  readonly signalBox: SmcSignalBox | null;
  readonly summary: SmcScanSummary;
}

export interface ActiveRrBox {
  readonly source: "STRATEGY_ENGINE" | "SMC_SCAN";
  readonly title: string;
  readonly side: "LONG" | "SHORT";
  readonly entry: number;
  readonly protectedSl: number;
  readonly target1: number;
  readonly target2?: number;
  readonly rr: number;
  readonly startTimeMs: number;
  readonly endTimeMs: number;
  readonly reasons: readonly string[];
  readonly confidence?: number;
}

export interface ChartStrategyEvalResult {
  readonly regime: MarketRegime;
  readonly overlays: readonly StructuralOverlayPayload[];
  readonly primarySignal: BoxEligibleSignal | null;
  readonly runnerUpCount: number;
  readonly asOfMs: number;
  readonly evaluatedCount: number;
}

export interface ChartJournalMarker {
  readonly tradeId: string;
  readonly symbol: string;
  readonly side: "LONG" | "SHORT";
  readonly status: "OPEN" | "CLOSED" | "CANCELLED";
  readonly entryTimeMs: number;
  readonly entryPrice: number;
  readonly exitTimeMs?: number;
  readonly exitPrice?: number;
  readonly stopLoss?: number;
  readonly target?: number;
  readonly netPnl?: number;
}

export function journalTradeToChartMarker(
  trade: JournalTradeRecord,
): ChartJournalMarker {
  return {
    tradeId: trade.id,
    symbol: trade.symbol.toUpperCase(),
    side: trade.side,
    status: trade.status,
    entryTimeMs: trade.entryTimeMs,
    entryPrice: trade.entryPrice,
    ...(trade.exitTimeMs !== undefined ? { exitTimeMs: trade.exitTimeMs } : {}),
    ...(trade.exitPrice !== undefined ? { exitPrice: trade.exitPrice } : {}),
    ...(trade.stopLoss !== undefined ? { stopLoss: trade.stopLoss } : {}),
    ...(trade.target !== undefined ? { target: trade.target } : {}),
    ...(trade.netPnl !== undefined ? { netPnl: trade.netPnl } : {}),
  };
}

export interface SavedDrawingPoint {
  readonly timestamp?: number;
  readonly dataIndex?: number;
  readonly value?: number;
}

export interface SavedDrawingRecord {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly mode: "normal" | "weak_magnet" | "strong_magnet";
  readonly points: readonly SavedDrawingPoint[];
  readonly lock: boolean;
  readonly visible: boolean;
  readonly extendData?: string;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface DrawingsStorageStatus {
  readonly backend: "indexeddb" | "memory-fallback";
  readonly available: boolean;
  readonly warningMessage: string | null;
}

export interface ChartPageProps {
  readonly initialSymbol?: string;
  readonly initialTimeframe?: ChartTimeframe;
  readonly journalTradeMarker?: JournalTradeRecord | null;
  readonly onClearJournalMarker?: () => void;
  readonly className?: string;
}

export interface ExtractedOverlayLine {
  readonly id: string;
  readonly label: string;
  readonly price: number;
  readonly category: "GEX" | "VP" | "TPO" | "OI";
  readonly tone: "accent" | "up" | "down" | "warn" | "neutral";
  readonly dashed?: boolean;
}
