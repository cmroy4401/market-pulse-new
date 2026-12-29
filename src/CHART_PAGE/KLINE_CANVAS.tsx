// src/CHART_PAGE/KLINE_CANVAS.tsx
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/KLINE_CANVAS.tsx — STEP 09 (FILE 11/19)
 * IMPERATIVE KLINECHART V10 CANVAS WITH PER-SYMBOL PERSISTENT DRAWINGS
 * ============================================================================
 *
 * Single Responsibility:
 *   Mount and manage a single `klinecharts` v10.1.2 chart instance cleanly
 *   under React 19 StrictMode:
 *     - Live `ResizeObserver` sizing (zero clipping / zero overflow).
 *     - Live theme sync via `useIsDarkTheme()` + `buildKLineChartStyles()`.
 *     - `setDataLoader()` fed from authentic `DATA_HUB` candles + Replay slice.
 *     - `requestAnimationFrame`-throttled live tick updates (zero tick-storm!).
 *     - **Per-symbol persistent drawings (`DRAWINGS_DB.ts`):**
 *         * Auto-restores all saved drawings for `symbol` whenever mounted or
 *           symbol changes.
 *         * Auto-persists on `onDrawEnd`, `onPressedMoveEnd`, and `onRemoved`
 *           so every stock/index keeps its own drawings until user deletes them!
 *     - Exposes imperative handle (`startDrawingTool`, `zoomIn`, `zoomOut`,
 *       `fitContent`, `clearSymbolDrawings`, `takeScreenshot`).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `klinecharts` `init`, `dispose`, `Chart`; `DRAWINGS_DB.ts`,
 *              `CHART_OVERLAYS_REG.ts`, `CHART_THEME.ts`, `CHART_ADAPTER.ts`.
 *   - Exports: `KlineCanvasHandle`, `KlineCanvasProps`, `KLINE_CANVAS`.
 *   - State:   Chart instance ref + live data ref + saved drawing count.
 *
 * Connected Modules:
 *   - Upstream:   `klinecharts`, `DRAWINGS_DB.ts`, `CHART_OVERLAYS_REG.ts`,
 *                 `CHART_THEME.ts`, `CHART_ADAPTER.ts`, `src/SHARED_LIB`.
 *   - Downstream: `CHART_PAGE.tsx`.
 * ============================================================================
 */

import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import {
  dispose,
  init,
  type Chart,
  type KLineData,
  type Overlay,
  type OverlayMode,
} from "klinecharts";
import type { SpotCandle } from "../DATA_HUB";
import { useIsDarkTheme } from "../SHARED_LIB";
import {
  mergeLiveTickIntoCandles,
  spotCandlesToKLineData,
} from "./CHART_ADAPTER";
import {
  syncSystemOverlays,
  USER_DRAWING_GROUP_ID,
} from "./CHART_OVERLAYS_REG";
import { buildKLineChartStyles, resolveChartColors } from "./CHART_THEME";
import {
  CHART_TIMEFRAME_MAP,
  type ActiveRrBox,
  type ChartJournalMarker,
  type ChartTimeframe,
  type ExtractedOverlayLine,
  type SavedDrawingRecord,
  type SmcScanResult,
} from "./CHART_TYPES";
import {
  clearDrawingsForSymbol,
  deleteDrawingById,
  listDrawingsForSymbol,
  upsertDrawing,
} from "./DRAWINGS_DB";

export interface KlineCanvasHandle {
  readonly startDrawingTool: (toolName: string, mode: OverlayMode) => void;
  readonly cancelActiveTool: () => void;
  readonly zoomIn: () => void;
  readonly zoomOut: () => void;
  readonly fitContent: () => void;
  readonly clearSymbolDrawings: () => Promise<number>;
  readonly takeScreenshot: (filename?: string) => void;
}

export interface KlineCanvasProps {
  readonly paneId: string;
  readonly symbol: string;
  readonly timeframe: ChartTimeframe;
  readonly candles: readonly SpotCandle[];
  readonly liveLtp: number | null;
  readonly liveTickTsMs: number | null;
  readonly isReplayActive: boolean;
  readonly activeIndicators: readonly string[];
  readonly levelLines: readonly ExtractedOverlayLine[];
  readonly smcScan: SmcScanResult | null;
  readonly showSmc: boolean;
  readonly activeRrBox: ActiveRrBox | null;
  readonly journalMarker: ChartJournalMarker | null;
  readonly magnetMode: OverlayMode;
  readonly onSavedDrawingCountChange?: (count: number) => void;
  readonly onDrawingToolComplete?: () => void;
  readonly className?: string;
}

const SUB_PANE_INDICATORS = new Set([
  "VOL",
  "MACD",
  "RSI",
  "KDJ",
  "DMI",
  "CCI",
  "OBV",
]);

function overlayToSavedRecord(
  symbol: string,
  overlay: Overlay,
  createdAtMs?: number,
): SavedDrawingRecord | null {
  if (!overlay.id || !overlay.name || overlay.points.length === 0) return null;
  const now = Date.now();
  return {
    id: overlay.id,
    symbol: symbol.trim().toUpperCase(),
    name: overlay.name,
    mode:
      overlay.mode === "weak_magnet" || overlay.mode === "strong_magnet"
        ? overlay.mode
        : "normal",
    points: overlay.points.map((pt) => ({
      ...(typeof pt.timestamp === "number" ? { timestamp: pt.timestamp } : {}),
      ...(typeof pt.dataIndex === "number" ? { dataIndex: pt.dataIndex } : {}),
      ...(typeof pt.value === "number" ? { value: pt.value } : {}),
    })),
    lock: Boolean(overlay.lock),
    visible: overlay.visible !== false,
    ...(typeof overlay.extendData === "string"
      ? { extendData: overlay.extendData }
      : {}),
    createdAtMs: createdAtMs ?? now,
    updatedAtMs: now,
  };
}

export const KLINE_CANVAS = memo(
  forwardRef<KlineCanvasHandle, KlineCanvasProps>(function KLINE_CANVAS(
    {
      paneId,
      symbol,
      timeframe,
      candles,
      liveLtp,
      liveTickTsMs,
      isReplayActive,
      activeIndicators,
      levelLines,
      smcScan,
      showSmc,
      activeRrBox,
      journalMarker,
      magnetMode,
      onSavedDrawingCountChange,
      onDrawingToolComplete,
      className = "",
    },
    ref,
  ) {
    const isDark = useIsDarkTheme();
    const containerRef = useRef<HTMLDivElement | null>(null);
    const chartRef = useRef<Chart | null>(null);
    const klineBarsRef = useRef<KLineData[]>([]);
    const liveCallbackRef = useRef<((bar: KLineData) => void) | null>(null);
    const symbolRef = useRef<string>(symbol);
    symbolRef.current = symbol;
    const isRestoringRef = useRef<boolean>(false);
    const activeToolIdRef = useRef<string | null>(null);
    const rafIdRef = useRef<number | null>(null);
    const pendingBarRef = useRef<KLineData | null>(null);
    const onCountRef = useRef(onSavedDrawingCountChange);
    onCountRef.current = onSavedDrawingCountChange;
    const onCompleteRef = useRef(onDrawingToolComplete);
    onCompleteRef.current = onDrawingToolComplete;
    const drawingCreatedMapRef = useRef<Map<string, number>>(new Map());
    const mountedIndIdsRef = useRef<Map<string, string>>(new Map());

    const persistCountFromDb = useCallback(async (sym: string) => {
      const list = await listDrawingsForSymbol(sym);
      onCountRef.current?.(list.length);
    }, []);

    const makePersistenceCallbacks = useCallback(
      (targetSymbol: string) => ({
        onDrawEnd: (event: { overlay: Overlay }) => {
          if (isRestoringRef.current) return;
          const rec = overlayToSavedRecord(
            targetSymbol,
            event.overlay,
            drawingCreatedMapRef.current.get(event.overlay.id),
          );
          if (!rec) return;
          drawingCreatedMapRef.current.set(rec.id, rec.createdAtMs);
          void upsertDrawing(rec).then(() => persistCountFromDb(targetSymbol));
          if (activeToolIdRef.current === event.overlay.id) {
            activeToolIdRef.current = null;
          }
          onCompleteRef.current?.();
        },
        onPressedMoveEnd: (event: { overlay: Overlay }) => {
          if (isRestoringRef.current) return;
          const rec = overlayToSavedRecord(
            targetSymbol,
            event.overlay,
            drawingCreatedMapRef.current.get(event.overlay.id),
          );
          if (!rec) return;
          void upsertDrawing(rec);
        },
        onRemoved: (event: { overlay: Overlay }) => {
          if (isRestoringRef.current) return;
          drawingCreatedMapRef.current.delete(event.overlay.id);
          void deleteDrawingById(event.overlay.id).then(() =>
            persistCountFromDb(targetSymbol),
          );
        },
      }),
      [persistCountFromDb],
    );

    const restoreSymbolDrawings = useCallback(
      async (chart: Chart, targetSymbol: string) => {
        const list = await listDrawingsForSymbol(targetSymbol);
        if (symbolRef.current !== targetSymbol || chartRef.current !== chart) {
          return;
        }
        isRestoringRef.current = true;
        try {
          chart.removeOverlay({ groupId: USER_DRAWING_GROUP_ID });
          drawingCreatedMapRef.current.clear();
          const callbacks = makePersistenceCallbacks(targetSymbol);
          for (const rec of list) {
            drawingCreatedMapRef.current.set(rec.id, rec.createdAtMs);
            chart.createOverlay({
              id: rec.id,
              name: rec.name,
              groupId: USER_DRAWING_GROUP_ID,
              mode: rec.mode,
              lock: rec.lock,
              visible: rec.visible,
              points: rec.points.map((p) => ({ ...p })),
              ...(rec.extendData !== undefined
                ? { extendData: rec.extendData }
                : {}),
              ...callbacks,
            });
          }
        } finally {
          isRestoringRef.current = false;
        }
        onCountRef.current?.(list.length);
      },
      [makePersistenceCallbacks],
    );

    // Mount / Dispose KLineChart v10 instance cleanly (React 19 StrictMode safe)
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;

      const chart = init(el, {
        timezone: "Asia/Kolkata",
        styles: buildKLineChartStyles(resolveChartColors(isDark)),
      });
      if (!chart) return;
      chartRef.current = chart;
      mountedIndIdsRef.current.clear();

      chart.setDataLoader({
        getBars: ({ type, callback }) => {
          if (type === "init" || type === "update") {
            callback(klineBarsRef.current, false);
            return;
          }
          callback([], false);
        },
        subscribeBar: ({ callback }) => {
          liveCallbackRef.current = callback;
        },
        unsubscribeBar: () => {
          liveCallbackRef.current = null;
        },
      });

      const ro = new ResizeObserver(() => {
        chart.resize();
      });
      ro.observe(el);

      return () => {
        if (rafIdRef.current !== null) {
          cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
        ro.disconnect();
        liveCallbackRef.current = null;
        mountedIndIdsRef.current.clear();
        chartRef.current = null;
        dispose(el);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [paneId]);

    // Sync Dark/Light theme tokens live
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      chart.setStyles(buildKLineChartStyles(resolveChartColors(isDark)));
    }, [isDark]);

    // Sync Symbol + Period + DataLoader payload
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      const bars = spotCandlesToKLineData(candles);
      klineBarsRef.current = bars;

      const spec = CHART_TIMEFRAME_MAP[timeframe];
      chart.setSymbol({
        ticker: symbol.toUpperCase(),
        pricePrecision: 2,
        volumePrecision: 0,
      });
      chart.setPeriod({
        type: spec.klinePeriodType,
        span: spec.klinePeriodSpan,
      });
      chart.resetData();
    }, [symbol, timeframe, candles]);

    // Restore persistent per-symbol drawings on symbol change (never lost!)
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      void restoreSymbolDrawings(chart, symbol);
    }, [symbol, restoreSymbolDrawings]);

    // Throttle live quote ticks via requestAnimationFrame (zero tick-storm)
    useEffect(() => {
      if (isReplayActive || !liveCallbackRef.current) return;
      const merged = mergeLiveTickIntoCandles(
        candles,
        liveLtp,
        liveTickTsMs,
        timeframe,
      );
      if (!merged) return;

      pendingBarRef.current = merged.nextBar;
      if (rafIdRef.current !== null) return;

      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null;
        const bar = pendingBarRef.current;
        pendingBarRef.current = null;
        if (bar && liveCallbackRef.current) {
          liveCallbackRef.current(bar);
        }
      });
    }, [isReplayActive, liveLtp, liveTickTsMs, candles, timeframe]);

    // Sync built-in KLineChart indicators (overlays on candle_pane, skip zero-vol VOL on indices)
    const hasPositiveVolume = candles.some(
      (bar) =>
        typeof bar.volume === "number" &&
        Number.isFinite(bar.volume) &&
        bar.volume > 0,
    );

    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      const desired = new Set(
        activeIndicators.filter((name) => name !== "VOL" || hasPositiveVolume),
      );
      const mounted = mountedIndIdsRef.current;

      for (const [name, indId] of Array.from(mounted.entries())) {
        if (!desired.has(name)) {
          chart.removeIndicator({ id: indId });
          mounted.delete(name);
        }
      }

      for (const name of desired) {
        if (mounted.has(name)) continue;
        const isSubPane = SUB_PANE_INDICATORS.has(name);
        const createdId = isSubPane
          ? chart.createIndicator({ name }, false)
          : chart.createIndicator({ name, paneId: "candle_pane" }, true);
        if (createdId) {
          mounted.set(name, createdId);
          if (isSubPane) {
            const match = chart.getIndicators({ id: createdId })[0];
            if (match?.paneId && match.paneId !== "candle_pane") {
              chart.setPaneOptions({ id: match.paneId, height: 76, minHeight: 56 });
            }
          }
        }
      }
    }, [activeIndicators, hasPositiveVolume]);

    // Sync system overlays (permanent levels, SMC scan, single R:R box, Journal markers)
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      const lastBarTimeMs =
        candles.length > 0 ? candles[candles.length - 1]?.time ?? Date.now() : Date.now();
      syncSystemOverlays(chart, {
        levelLines,
        smcScan,
        showSmc,
        activeRrBox,
        journalMarker,
        lastBarTimeMs,
      });
    }, [candles, levelLines, smcScan, showSmc, activeRrBox, journalMarker]);

    // Imperative handle for top bar / drawing toolbar
    useImperativeHandle(
      ref,
      () => ({
        startDrawingTool: (toolName: string, mode: OverlayMode) => {
          const chart = chartRef.current;
          if (!chart) return;
          if (activeToolIdRef.current) {
            chart.removeOverlay({ id: activeToolIdRef.current });
            activeToolIdRef.current = null;
          }
          const callbacks = makePersistenceCallbacks(symbolRef.current);
          const created = chart.createOverlay({
            name: toolName,
            groupId: USER_DRAWING_GROUP_ID,
            mode: mode || magnetMode,
            ...callbacks,
          });
          if (typeof created === "string") {
            activeToolIdRef.current = created;
          }
        },
        cancelActiveTool: () => {
          const chart = chartRef.current;
          if (!chart || !activeToolIdRef.current) return;
          chart.removeOverlay({ id: activeToolIdRef.current });
          activeToolIdRef.current = null;
        },
        zoomIn: () => {
          chartRef.current?.zoomAtCoordinate(1.25);
        },
        zoomOut: () => {
          chartRef.current?.zoomAtCoordinate(0.8);
        },
        fitContent: () => {
          chartRef.current?.scrollToRealTime(180);
        },
        clearSymbolDrawings: async () => {
          const chart = chartRef.current;
          const targetSym = symbolRef.current;
          isRestoringRef.current = true;
          try {
            chart?.removeOverlay({ groupId: USER_DRAWING_GROUP_ID });
          } finally {
            isRestoringRef.current = false;
          }
          drawingCreatedMapRef.current.clear();
          const removed = await clearDrawingsForSymbol(targetSym);
          onCountRef.current?.(0);
          return removed;
        },
        takeScreenshot: (filename?: string) => {
          const chart = chartRef.current;
          if (!chart) return;
          const colors = resolveChartColors(isDark);
          const url = chart.getConvertPictureUrl(true, "png", colors.bg);
          if (!url) return;
          const a = document.createElement("a");
          a.href = url;
          a.download = filename || `${symbolRef.current}-${timeframe}.png`;
          a.click();
        },
      }),
      [isDark, magnetMode, timeframe, makePersistenceCallbacks],
    );

    return (
      <div
        ref={containerRef}
        className={`sp-chart-kline-host ${className}`.trim()}
        data-pane={paneId}
        data-symbol={symbol}
        aria-label={`${symbol} ${timeframe} interactive candlestick chart`}
      />
    );
  }),
);
