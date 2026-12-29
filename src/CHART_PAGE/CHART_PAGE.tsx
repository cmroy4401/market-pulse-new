// src/CHART_PAGE/CHART_PAGE.tsx
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/CHART_PAGE.tsx — STEP 09 (FILE 17/19)
 * MASTER MODULAR CHART TERMINAL (KLINECHART V10 + 1|2 SPLIT + SMC + MTF)
 * ============================================================================
 *
 * Single Responsibility:
 *   Orchestrate the complete Stock Pulse trading chart workspace:
 *     - `1 | 2` pane split layout (desktop side-by-side; mobile pane switch)
 *     - Real Upstox `DATA_HUB` candles + live tick stream per pane
 *     - Persistent per-symbol drawings in IndexedDB (`DRAWINGS_DB.ts`)
 *     - Real higher-timeframe MTF HUD (`MTF_HUD_ENGINE.ts`)
 *     - 3 permanent box-free overlays (GEX / Volume Profile / TPO) + OI walls
 *     - NSBOT-style 1-click **`Scan Chart`** (BOS/CHoCH/Bull-Bear OB & FVG)
 *     - Single active Red/Green R:R Box (`Strategy Engine #1` vs `SMC Scan`)
 *     - Zero-lookahead Candle/Session Replay (`1x | 2x | 5x`)
 *     - Optional Journal trade deep-link (`journalTradeMarker` from `PROFILE_PAGE`)
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `../DATA_HUB`, `../SHARED_LIB`, and sibling `CHART_PAGE/` modules.
 *   - Exports: `CHART_PAGE`.
 *   - State:   `splitMode`, `activePaneId`, `syncSymbol`, pane configs,
 *              per-pane loaded candles, MTF snapshot, replay state, side panel.
 *
 * Connected Modules:
 *   - Upstream:   All sibling `src/CHART_PAGE/` files, `DATA_HUB`, `SHARED_LIB`.
 *   - Downstream: `src/CHART_PAGE/index.ts`, root `App.tsx`, `PROFILE_PAGE`.
 * ============================================================================
 */

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { OverlayMode } from "klinecharts";
import {
  getCachedOptionChainBundle,
  loadSymbolOptionChain,
  useSpotQuote,
  type OptionChainDeskBundle,
  type SpotCandle,
} from "../DATA_HUB";
import {
  Button,
  CloseIcon,
  RefreshIcon,
  fmtPct,
  fmtPrice,
  formatISTClock,
  useIsMobile,
} from "../SHARED_LIB";
import {
  CHART_COPILOT_DOCK,
  clearActiveChartContext,
  setActiveChartContext,
} from "../AI_AGENTS";
import { loadChartCandles } from "./CHART_ADAPTER";
import { CHART_SIDE_PANEL } from "./CHART_SIDE_PANEL";
import {
  evaluateChartStrategies,
  extractOverlayLines,
} from "./CHART_STRATEGY_RUNNER";
import { CHART_TOP_BAR } from "./CHART_TOP_BAR";
import {
  createDefaultPaneConfig,
  journalTradeToChartMarker,
  type ActiveRrBox,
  type ChartJournalMarker,
  type ChartOverlayToggles,
  type ChartPageProps,
  type ChartPaneConfig,
  type ChartPaneId,
  type ChartSplitMode,
  type ChartTimeframe,
  type ExtractedOverlayLine,
  type MtfHudSnapshot,
  type ReplaySpeed,
  type ReplayState,
} from "./CHART_TYPES";
import { computeEstimatedCvd } from "./CVD_DELTA_ENGINE";
import { getDrawingsStorageStatus } from "./DRAWINGS_DB";
import { DRAWING_TOOLBAR } from "./DRAWING_TOOLBAR";
import { KLINE_CANVAS, type KlineCanvasHandle } from "./KLINE_CANVAS";
import { NOVA_HUD_OVERLAY } from "./NOVA_HUD_OVERLAY";
import {
  createLoadingMtfSnapshot,
  fetchMtfHudSnapshot,
} from "./MTF_HUD_ENGINE";
import {
  createInitialReplayState,
  replayIntervalMs,
  replaySetCursor,
  replaySetSpeed,
  replayStepBack,
  replayStepForward,
  sliceCandlesForReplay,
} from "./REPLAY_CONTROLLER";
import { scanChartStructure } from "./SMC_SCANNER_ENGINE";

interface PaneDataState {
  readonly candles: readonly SpotCandle[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly mtf: MtfHudSnapshot;
  readonly oiBundle: OptionChainDeskBundle | null;
  readonly savedDrawingCount: number;
  readonly replay: ReplayState;
}

const DEFAULT_PRIMARY_SYMBOL = "NIFTY";
const DEFAULT_SECONDARY_SYMBOL = "BANKNIFTY";

function useChartPaneController(
  config: ChartPaneConfig,
  isActive: boolean,
  journalMarker: ChartJournalMarker | null,
) {
  const [candles, setCandles] = useState<readonly SpotCandle[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [mtf, setMtf] = useState<MtfHudSnapshot>(() =>
    createLoadingMtfSnapshot(config.symbol),
  );
  const [oiBundle, setOiBundle] = useState<OptionChainDeskBundle | null>(() =>
    getCachedOptionChainBundle(config.symbol),
  );
  const [savedDrawingCount, setSavedDrawingCount] = useState<number>(0);
  const [replay, setReplay] = useState<ReplayState>(() =>
    createInitialReplayState(0),
  );
  const reqIdRef = useRef<number>(0);
  const mtfReqRef = useRef<number>(0);

  const quote = useSpotQuote(config.symbol);

  const fetchCandles = useCallback(
    async (forceRefresh = false) => {
      const myReq = ++reqIdRef.current;
      setLoading(true);
      setError(null);
      try {
        const res = await loadChartCandles(config.symbol, config.timeframe, {
          forceRefresh,
        });
        if (reqIdRef.current !== myReq) return;
        setCandles(res.candles);
        setReplay((prev) =>
          prev.enabled
            ? {
                ...prev,
                totalBars: res.candles.length,
                cursorIndex: Math.min(
                  prev.cursorIndex,
                  Math.max(0, res.candles.length - 1),
                ),
              }
            : createInitialReplayState(res.candles.length),
        );
        if (res.candles.length === 0) {
          setError(`No candle data returned for ${config.symbol} (${config.timeframe}).`);
        }
      } catch (err) {
        if (reqIdRef.current !== myReq) return;
        setError(
          err instanceof Error
            ? err.message
            : `Failed to load candles for ${config.symbol}.`,
        );
      } finally {
        if (reqIdRef.current === myReq) setLoading(false);
      }
    },
    [config.symbol, config.timeframe],
  );

  const fetchMtf = useCallback(
    async (forceRefresh = false) => {
      const myReq = ++mtfReqRef.current;
      setMtf(createLoadingMtfSnapshot(config.symbol));
      const snap = await fetchMtfHudSnapshot(config.symbol, { forceRefresh });
      if (mtfReqRef.current !== myReq) return;
      setMtf(snap);
    },
    [config.symbol],
  );

  // Initial & symbol/TF candle load
  useEffect(() => {
    void fetchCandles(false);
  }, [fetchCandles]);

  // Real higher-timeframe MTF HUD load per symbol
  useEffect(() => {
    void fetchMtf(false);
  }, [fetchMtf]);

  // Prefetch live Option Chain walls if enabled
  useEffect(() => {
    if (!config.overlays.oiWalls) return;
    let cancelled = false;
    void loadSymbolOptionChain(config.symbol)
      .then((bundle) => {
        if (!cancelled) setOiBundle(bundle);
      })
      .catch(() => {
        if (!cancelled) setOiBundle(null);
      });
    return () => {
      cancelled = true;
    };
  }, [config.symbol, config.overlays.oiWalls]);

  // Replay timer loop
  useEffect(() => {
    if (!replay.enabled || !replay.playing) return;
    const id = window.setInterval(() => {
      setReplay((prev) => replayStepForward(prev));
    }, replayIntervalMs(replay.speed));
    return () => window.clearInterval(id);
  }, [replay.enabled, replay.playing, replay.speed]);

  const effectiveCandles = useMemo(
    () => sliceCandlesForReplay(candles, replay),
    [candles, replay],
  );

  const needsStrategyEval =
    config.overlays.gex ||
    config.overlays.volumeProfile ||
    config.overlays.tpo ||
    config.overlays.signalBox ||
    config.overlays.smcScan;

  const strategyOut = useMemo(() => {
    if (!needsStrategyEval) {
      return {
        frame: null,
        result: {
          regime: "UNKNOWN" as const,
          overlays: [],
          primarySignal: null,
          runnerUpCount: 0,
          asOfMs: Date.now(),
          evaluatedCount: 0,
        },
      };
    }
    return evaluateChartStrategies(
      config.symbol,
      config.timeframe,
      effectiveCandles,
    );
  }, [needsStrategyEval, config.symbol, config.timeframe, effectiveCandles]);

  const smcScan = useMemo(() => {
    if (!config.overlays.smcScan || !strategyOut.frame) return null;
    return scanChartStructure(
      strategyOut.frame,
      { hideMitigated: config.overlays.hideMitigatedSmc },
      mtf,
    );
  }, [
    config.overlays.smcScan,
    config.overlays.hideMitigatedSmc,
    strategyOut.frame,
    mtf,
  ]);

  const cvdResult = useMemo(() => {
    if (!config.overlays.cvdPane) return computeEstimatedCvd([]);
    return computeEstimatedCvd(effectiveCandles);
  }, [config.overlays.cvdPane, effectiveCandles]);

  const levelLines = useMemo<readonly ExtractedOverlayLine[]>(() => {
    const out: ExtractedOverlayLine[] = [
      ...extractOverlayLines(strategyOut.result.overlays, config.overlays),
    ];
    if (config.overlays.oiWalls && oiBundle) {
      for (const cw of oiBundle.topCallWalls.slice(0, 2)) {
        out.push({
          id: `oi_ce_${cw.strike}`,
          label: "Call OI Wall",
          price: cw.strike,
          category: "OI",
          tone: "down",
          dashed: true,
        });
      }
      for (const pw of oiBundle.topPutWalls.slice(0, 2)) {
        out.push({
          id: `oi_pe_${pw.strike}`,
          label: "Put OI Wall",
          price: pw.strike,
          category: "OI",
          tone: "up",
          dashed: true,
        });
      }
    }
    return out;
  }, [strategyOut.result.overlays, config.overlays, oiBundle]);

  // Single active Red/Green Risk-Reward Box (SMC Scan priority when active & valid, else Strategy #1)
  const activeRrBox = useMemo<ActiveRrBox | null>(() => {
    const lastTs =
      effectiveCandles.length > 0
        ? effectiveCandles[effectiveCandles.length - 1]?.time ?? Date.now()
        : Date.now();

    if (config.overlays.smcScan && smcScan?.signalBox) {
      const box = smcScan.signalBox;
      return {
        source: "SMC_SCAN",
        title: `SMC ${box.side === "LONG" ? "Bull" : "Bear"} Structure Setup`,
        side: box.side,
        entry: box.entry,
        protectedSl: box.protectedSl,
        target1: box.target1,
        target2: box.target2,
        rr: box.rr,
        startTimeMs: box.anchorTimeMs,
        endTimeMs: lastTs,
        reasons: box.reasons,
        confidence: box.confluenceScore,
      };
    }

    if (config.overlays.signalBox && strategyOut.result.primarySignal) {
      const sig = strategyOut.result.primarySignal;
      const t1 = sig.targets[0]?.price;
      const t2 = sig.targets[1]?.price;
      if (t1 === undefined || !Number.isFinite(t1) || sig.rr < 1.5) return null;
      const startIdx = Math.max(0, effectiveCandles.length - 16);
      return {
        source: "STRATEGY_ENGINE",
        title: sig.name,
        side: sig.direction,
        entry: sig.entry,
        protectedSl: sig.protectedSl,
        target1: t1,
        ...(t2 !== undefined ? { target2: t2 } : {}),
        rr: sig.rr,
        startTimeMs: effectiveCandles[startIdx]?.time ?? lastTs,
        endTimeMs: lastTs,
        reasons: sig.reasons,
        confidence: sig.confidence,
      };
    }

    return null;
  }, [
    config.overlays.smcScan,
    config.overlays.signalBox,
    smcScan,
    strategyOut.result.primarySignal,
    effectiveCandles,
  ]);

  const matchingJournalMarker = useMemo(() => {
    if (!config.overlays.journalMarkers || !journalMarker) return null;
    return journalMarker.symbol === config.symbol.toUpperCase()
      ? journalMarker
      : null;
  }, [config.overlays.journalMarkers, journalMarker, config.symbol]);

  const state: PaneDataState = {
    candles: effectiveCandles,
    loading,
    error,
    mtf,
    oiBundle,
    savedDrawingCount,
    replay,
  };

  return {
    state,
    quote,
    strategyResult: strategyOut.result,
    smcScan,
    cvdResult,
    levelLines,
    activeRrBox,
    matchingJournalMarker,
    isActive,
    setOiBundle,
    setSavedDrawingCount,
    setReplay,
    refreshAll: () => {
      void fetchCandles(true);
      void fetchMtf(true);
    },
  };
}

export const CHART_PAGE = memo(function CHART_PAGE({
  initialSymbol = DEFAULT_PRIMARY_SYMBOL,
  initialTimeframe = "5m",
  journalTradeMarker = null,
  onClearJournalMarker,
  className = "",
}: ChartPageProps) {
  const isMobile = useIsMobile();
  const initialSym =
    journalTradeMarker?.symbol?.trim().toUpperCase() ||
    initialSymbol.trim().toUpperCase() ||
    DEFAULT_PRIMARY_SYMBOL;

  const [splitMode, setSplitMode] = useState<ChartSplitMode>(1);
  const [activePaneId, setActivePaneId] = useState<ChartPaneId>("A");
  const [syncSymbol, setSyncSymbol] = useState<boolean>(false);
  const [drawToolsOpen, setDrawToolsOpen] = useState<boolean>(false);
  const [sidePanelOpen, setSidePanelOpen] = useState<boolean>(false);
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [magnetMode, setMagnetMode] = useState<OverlayMode>("normal");

  const [paneA, setPaneA] = useState<ChartPaneConfig>(() =>
    createDefaultPaneConfig("A", initialSym, initialTimeframe),
  );
  const [paneB, setPaneB] = useState<ChartPaneConfig>(() =>
    createDefaultPaneConfig(
      "B",
      initialSym === DEFAULT_SECONDARY_SYMBOL
        ? DEFAULT_PRIMARY_SYMBOL
        : DEFAULT_SECONDARY_SYMBOL,
      "15m",
    ),
  );

  const canvasARef = useRef<KlineCanvasHandle | null>(null);
  const canvasBRef = useRef<KlineCanvasHandle | null>(null);

  const journalMarker = useMemo(
    () =>
      journalTradeMarker ? journalTradeToChartMarker(journalTradeMarker) : null,
    [journalTradeMarker],
  );

  // Sync chart symbol if user opens a trade from PROFILE_PAGE
  useEffect(() => {
    if (!journalMarker) return;
    setPaneA((prev) => ({
      ...prev,
      symbol: journalMarker.symbol,
      overlays: { ...prev.overlays, journalMarkers: true },
    }));
    setActivePaneId("A");
  }, [journalMarker]);

  const ctrlA = useChartPaneController(
    paneA,
    activePaneId === "A",
    journalMarker,
  );
  const ctrlB = useChartPaneController(
    paneB,
    activePaneId === "B",
    journalMarker,
  );

  const activeConfig = activePaneId === "A" ? paneA : paneB;
  const activeCtrl = activePaneId === "A" ? ctrlA : ctrlB;
  const activeCanvasRef = activePaneId === "A" ? canvasARef : canvasBRef;

  const updateActivePane = useCallback(
    (updater: (prev: ChartPaneConfig) => ChartPaneConfig) => {
      if (activePaneId === "A") setPaneA(updater);
      else setPaneB(updater);
    },
    [activePaneId],
  );

  const handleChangeSymbol = useCallback(
    (symbol: string) => {
      const sym = symbol.trim().toUpperCase();
      if (!sym) return;
      if (syncSymbol) {
        setPaneA((prev) => ({ ...prev, symbol: sym }));
        setPaneB((prev) => ({ ...prev, symbol: sym }));
      } else {
        updateActivePane((prev) => ({ ...prev, symbol: sym }));
      }
    },
    [syncSymbol, updateActivePane],
  );

  const handleChangeTimeframe = useCallback(
    (tf: ChartTimeframe) => {
      updateActivePane((prev) => ({ ...prev, timeframe: tf }));
    },
    [updateActivePane],
  );

  const handleToggleOverlay = useCallback(
    (key: keyof ChartOverlayToggles) => {
      updateActivePane((prev) => ({
        ...prev,
        overlays: { ...prev.overlays, [key]: !prev.overlays[key] },
      }));
    },
    [updateActivePane],
  );

  const handleToggleIndicator = useCallback(
    (name: string) => {
      updateActivePane((prev) => {
        const exists = prev.activeIndicators.includes(name);
        return {
          ...prev,
          activeIndicators: exists
            ? prev.activeIndicators.filter((item) => item !== name)
            : [...prev.activeIndicators, name],
        };
      });
    },
    [updateActivePane],
  );

  const handleScanChart = useCallback(() => {
    updateActivePane((prev) => ({
      ...prev,
      overlays: { ...prev.overlays, smcScan: true },
    }));
    setSidePanelOpen(true);
  }, [updateActivePane]);

  const handleClearSmcScan = useCallback(() => {
    updateActivePane((prev) => ({
      ...prev,
      overlays: { ...prev.overlays, smcScan: false },
    }));
  }, [updateActivePane]);

  const handleToggleReplay = useCallback(() => {
    activeCtrl.setReplay((prev) =>
      prev.enabled
        ? { ...prev, enabled: false, playing: false }
        : {
            ...prev,
            enabled: true,
            playing: false,
            cursorIndex:
              prev.totalBars > 25
                ? Math.max(25, Math.floor(prev.totalBars * 0.65))
                : Math.max(0, prev.totalBars - 1),
          },
    );
  }, [activeCtrl]);

  const handleSelectTool = useCallback(
    (toolName: string) => {
      setActiveTool(toolName);
      activeCanvasRef.current?.startDrawingTool(toolName, magnetMode);
    },
    [activeCanvasRef, magnetMode],
  );

  const handleCancelTool = useCallback(() => {
    setActiveTool(null);
    activeCanvasRef.current?.cancelActiveTool();
  }, [activeCanvasRef]);

  const handleCycleMagnet = useCallback(() => {
    setMagnetMode((prev) =>
      prev === "normal"
        ? "weak_magnet"
        : prev === "weak_magnet"
          ? "strong_magnet"
          : "normal",
    );
  }, []);

  const handleClearSymbolDrawings = useCallback(() => {
    void activeCanvasRef.current?.clearSymbolDrawings();
  }, [activeCanvasRef]);

  const dbStatus = getDrawingsStorageStatus();

  const renderPane = (
    cfg: ChartPaneConfig,
    ctrl: typeof ctrlA,
    canvasRef: typeof canvasARef,
  ) => {
    const isSelected = activePaneId === cfg.id;
    const liveLtp =
      ctrl.quote && typeof ctrl.quote.ltp === "number" ? ctrl.quote.ltp : null;
    const liveChangePct =
      ctrl.quote && typeof ctrl.quote.changePct === "number"
        ? ctrl.quote.changePct
        : null;

    return (
      <div
        key={cfg.id}
        className={`sp-chart-pane${splitMode === 2 && isSelected ? " is-active" : ""}`}
        onClick={() => {
          if (activePaneId !== cfg.id) setActivePaneId(cfg.id);
        }}
      >
        <div className="sp-chart-pane-head sp-chart-num">
          <span className="sp-chart-pane-sym">
            {splitMode === 2 ? `[${cfg.id}] ` : ""}
            <strong>{cfg.symbol}</strong> · {cfg.timeframe.toUpperCase()}
          </span>
          <span className="sp-chart-pane-ltp">
            {liveLtp !== null ? fmtPrice(liveLtp) : "—"}
            {liveChangePct !== null ? (
              <span
                className={liveChangePct >= 0 ? "sp-chart-pos" : "sp-chart-neg"}
              >
                {" "}
                ({fmtPct(liveChangePct, { sign: "auto" })})
              </span>
            ) : null}
          </span>
          {ctrl.state.replay.enabled ? (
            <span className="sp-chart-badge">REPLAY</span>
          ) : null}
          <span className="sp-chart-muted">
            {ctrl.state.savedDrawingCount} drawing{ctrl.state.savedDrawingCount === 1 ? "" : "s"} saved
          </span>
        </div>

        <div className="sp-chart-canvas-wrap">
          {ctrl.state.loading && ctrl.state.candles.length === 0 ? (
            <div className="sp-chart-overlay-msg">
              Loading real {cfg.symbol} ({cfg.timeframe}) candles…
            </div>
          ) : ctrl.state.error && ctrl.state.candles.length === 0 ? (
            <div className="sp-chart-overlay-msg is-error">
              <strong>{ctrl.state.error}</strong>
              <Button size="XS" intent="secondary" onClick={ctrl.refreshAll}>
                Retry
              </Button>
            </div>
          ) : null}

          <KLINE_CANVAS
            ref={canvasRef}
            paneId={cfg.id}
            symbol={cfg.symbol}
            timeframe={cfg.timeframe}
            candles={ctrl.state.candles}
            liveLtp={liveLtp}
            liveTickTsMs={null}
            isReplayActive={ctrl.state.replay.enabled}
            activeIndicators={cfg.activeIndicators}
            levelLines={ctrl.levelLines}
            smcScan={ctrl.smcScan}
            showSmc={cfg.overlays.smcScan}
            activeRrBox={ctrl.activeRrBox}
            journalMarker={ctrl.matchingJournalMarker}
            magnetMode={magnetMode}
            onSavedDrawingCountChange={ctrl.setSavedDrawingCount}
            onDrawingToolComplete={() => setActiveTool(null)}
          />
          <NOVA_HUD_OVERLAY
            snapshot={ctrl.state.mtf}
            activeTimeframe={cfg.timeframe}
            onSelectTimeframe={(tf) => {
              if (cfg.id === "A") setPaneA((prev) => ({ ...prev, timeframe: tf }));
              else setPaneB((prev) => ({ ...prev, timeframe: tf }));
            }}
          />

          <div className="sp-chart-float-actions" aria-label="Chart quick actions">
            <button
              type="button"
              className="sp-chart-float-btn"
              title="Jump to latest candle"
              aria-label="Jump to latest candle"
              onClick={() => canvasRef.current?.fitContent()}
            >
              »
            </button>
            <button
              type="button"
              className="sp-chart-float-btn"
              title="Reload chart data"
              aria-label="Reload chart data"
              disabled={ctrl.state.loading}
              onClick={ctrl.refreshAll}
            >
              <RefreshIcon size={13} />
            </button>
          </div>
        </div>
      </div>
    );
  };

  // Keep AI Copilot & AI Agents tab synced with whichever chart pane is focused.
  useEffect(() => {
    const mtf = activeCtrl.state.mtf;
    const activeCell =
      mtf?.cells.find((c) => c.tf === activeConfig.timeframe) ?? null;
    const smcSummary = activeCtrl.smcScan?.summary ?? null;
    const sig = activeCtrl.strategyResult.primarySignal;
    const analytics = activeCtrl.state.oiBundle?.analytics ?? null;

    setActiveChartContext({
      symbol: activeConfig.symbol,
      timeframe: activeConfig.timeframe,
      spotLtp: activeCtrl.quote?.ltp ?? null,
      changePct: activeCtrl.quote?.changePct ?? null,
      regime: activeCtrl.strategyResult.regime,
      mtf: mtf
        ? {
            bullCount: mtf.bullCount,
            bearCount: mtf.bearCount,
            totalCount: mtf.cells.length,
            rsi: activeCell?.rsi ?? null,
            adx: activeCell?.adx ?? null,
            biasLabel: mtf.overallBias,
          }
        : null,
      smc: smcSummary
        ? {
            bosCount: smcSummary.bosCount,
            chochCount: smcSummary.chochCount,
            bullObCount: smcSummary.activeBullObCount,
            bearObCount: smcSummary.activeBearObCount,
            bullFvgCount: smcSummary.activeBullFvgCount,
            bearFvgCount: smcSummary.activeBearFvgCount,
            lastStructureLabel: smcSummary.lastEvent
              ? `${smcSummary.lastEvent.side} ${smcSummary.lastEvent.kind}`
              : smcSummary.trendBias,
          }
        : null,
      signal: sig
        ? {
            id: sig.id,
            name: sig.name,
            direction: sig.direction,
            entry: sig.entry,
            sl: sig.protectedSl,
            target1: sig.targets[0]?.price ?? null,
            rr: sig.rr,
            confidence: sig.confidence,
          }
        : null,
      oi: analytics
        ? {
            callWall: analytics.oiWalls.callWall,
            putWall: analytics.oiWalls.putWall,
            maxPain: analytics.oiWalls.maxPain,
            pcrOi: analytics.pcr.oi,
            netGex: analytics.gex.netGex,
          }
        : null,
      updatedAt: Date.now(),
    });
  }, [
    activeConfig.symbol,
    activeConfig.timeframe,
    activeCtrl.quote?.ltp,
    activeCtrl.quote?.changePct,
    activeCtrl.state.mtf,
    activeCtrl.smcScan,
    activeCtrl.strategyResult,
    activeCtrl.state.oiBundle,
  ]);

  useEffect(() => {
    return () => {
      clearActiveChartContext();
    };
  }, []);

  const replayCursorCandle =
    activeCtrl.state.candles[activeCtrl.state.candles.length - 1];

  return (
    <div className={`sp-chart-page ${className}`.trim()}>
      {!dbStatus.available && dbStatus.warningMessage ? (
        <div className="sp-chart-banner sp-chart-banner--warn" role="alert">
          {dbStatus.warningMessage}
        </div>
      ) : null}

      {journalMarker ? (
        <div className="sp-chart-banner" role="status">
          <span>
            Showing Journal Trade: <strong>{journalMarker.symbol}</strong>{" "}
            {journalMarker.side} @ {fmtPrice(journalMarker.entryPrice)}
          </span>
          {onClearJournalMarker ? (
            <Button
              size="XS"
              intent="secondary"
              iconOnly={true}
              aria-label="Clear journal trade markers"
              onClick={onClearJournalMarker}
              leadingIcon={<CloseIcon size={12} />}
            />
          ) : null}
        </div>
      ) : null}

      <CHART_TOP_BAR
        activeSymbol={activeConfig.symbol}
        activeTimeframe={activeConfig.timeframe}
        splitMode={splitMode}
        syncSymbol={syncSymbol}
        smcScanActive={activeConfig.overlays.smcScan}
        replayEnabled={activeCtrl.state.replay.enabled}
        drawToolsOpen={drawToolsOpen}
        sidePanelOpen={sidePanelOpen}
        isLoading={activeCtrl.state.loading}
        onChangeSymbol={handleChangeSymbol}
        onChangeTimeframe={handleChangeTimeframe}
        onChangeSplitMode={(mode) => {
          setSplitMode(mode);
          if (mode === 1) setActivePaneId("A");
        }}
        onToggleSyncSymbol={() => setSyncSymbol((prev) => !prev)}
        onScanChart={handleScanChart}
        onToggleReplay={handleToggleReplay}
        onToggleDrawTools={() => setDrawToolsOpen((prev) => !prev)}
        onToggleSidePanel={() => setSidePanelOpen((prev) => !prev)}
      />

      {/* Mobile Pane Switcher when Split Mode = 2 */}
      {isMobile && splitMode === 2 ? (
        <div className="sp-chart-mobile-pane-switch">
          <button
            type="button"
            aria-pressed={activePaneId === "A"}
            className={`sp-chart-tf-btn${activePaneId === "A" ? " is-active" : ""}`}
            onClick={() => setActivePaneId("A")}
          >
            Pane A: {paneA.symbol} ({paneA.timeframe})
          </button>
          <button
            type="button"
            aria-pressed={activePaneId === "B"}
            className={`sp-chart-tf-btn${activePaneId === "B" ? " is-active" : ""}`}
            onClick={() => setActivePaneId("B")}
          >
            Pane B: {paneB.symbol} ({paneB.timeframe})
          </button>
        </div>
      ) : null}

      <div className="sp-chart-workspace">
        {drawToolsOpen ? (
          <DRAWING_TOOLBAR
            symbol={activeConfig.symbol}
            activeTool={activeTool}
            magnetMode={magnetMode}
            savedCount={activeCtrl.state.savedDrawingCount}
            onSelectTool={handleSelectTool}
            onCancelTool={handleCancelTool}
            onCycleMagnet={handleCycleMagnet}
            onClearSymbolDrawings={handleClearSymbolDrawings}
          />
        ) : null}

        <div
          className={`sp-chart-panes-grid${
            splitMode === 2 && !isMobile ? " is-split-2" : ""
          }`}
        >
          {isMobile && splitMode === 2
            ? activePaneId === "A"
              ? renderPane(paneA, ctrlA, canvasARef)
              : renderPane(paneB, ctrlB, canvasBRef)
            : (
              <>
                {renderPane(paneA, ctrlA, canvasARef)}
                {splitMode === 2 ? renderPane(paneB, ctrlB, canvasBRef) : null}
              </>
            )}
        </div>

        <CHART_SIDE_PANEL
          open={sidePanelOpen}
          symbol={activeConfig.symbol}
          overlays={activeConfig.overlays}
          activeIndicators={activeConfig.activeIndicators}
          strategyEval={activeCtrl.strategyResult}
          smcScan={activeCtrl.smcScan}
          activeRrBox={activeCtrl.activeRrBox}
          cvdResult={activeCtrl.cvdResult}
          savedDrawingCount={activeCtrl.state.savedDrawingCount}
          onClose={() => setSidePanelOpen(false)}
          onToggleOverlay={handleToggleOverlay}
          onToggleIndicator={handleToggleIndicator}
          onRunSmcScan={handleScanChart}
          onClearSmcScan={handleClearSmcScan}
          onOiBundleLoaded={activeCtrl.setOiBundle}
        />

        <CHART_COPILOT_DOCK defaultDesktopOpen />
      </div>

      {/* Zero-Lookahead Replay Control Bar */}
      {activeCtrl.state.replay.enabled ? (
        <div
          className="sp-chart-replay-bar"
          role="region"
          aria-label="Candle replay controls"
        >
          <Button
            size="XS"
            intent="secondary"
            onClick={() => activeCtrl.setReplay((p) => replayStepBack(p))}
          >
            ◀ Step
          </Button>
          <Button
            size="XS"
            intent="primary"
            onClick={() =>
              activeCtrl.setReplay((p) => ({ ...p, playing: !p.playing }))
            }
          >
            {activeCtrl.state.replay.playing ? "Pause" : "Play"}
          </Button>
          <Button
            size="XS"
            intent="secondary"
            onClick={() => activeCtrl.setReplay((p) => replayStepForward(p))}
          >
            Step ▶
          </Button>

          <div className="sp-chart-replay-speeds">
            {([1, 2, 5] as const).map((spd: ReplaySpeed) => (
              <button
                key={spd}
                type="button"
                aria-pressed={activeCtrl.state.replay.speed === spd}
                className={`sp-chart-tf-btn${
                  activeCtrl.state.replay.speed === spd ? " is-active" : ""
                }`}
                onClick={() =>
                  activeCtrl.setReplay((p) => replaySetSpeed(p, spd))
                }
              >
                {spd}x
              </button>
            ))}
          </div>

          <input
            type="range"
            min={0}
            max={Math.max(0, activeCtrl.state.replay.totalBars - 1)}
            value={activeCtrl.state.replay.cursorIndex}
            aria-label="Replay bar position"
            className="sp-chart-replay-slider"
            onChange={(e) =>
              activeCtrl.setReplay((p) =>
                replaySetCursor(p, Number(e.target.value)),
              )
            }
          />

          <span className="sp-chart-num sp-chart-muted">
            Bar {activeCtrl.state.replay.cursorIndex + 1}/
            {activeCtrl.state.replay.totalBars}
            {replayCursorCandle
              ? ` · ${formatISTClock(replayCursorCandle.time)}`
              : ""}
          </span>
        </div>
      ) : null}
    </div>
  );
});
