// src/pages/chart/NovaQuantChart.tsx
import React, { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useMarketStore } from '../../store/useMarketStore';
import type { Candle, IndInst, IndType } from '../../types/nova.types';
import { computeAutoFib } from '../../utils/nova/novaAutoFib';
import { computeInd, isPaneInd, loadInds, newUid, PALETTE, saveInds } from '../../utils/nova/novaIndicators';
import { computeMtfHud, toHA } from '../../utils/nova/novaMath';
import { runFormula } from '../../utils/nova/novaParser';
import { computeAccuratePivots } from '../../utils/nova/novaPivots';
import { renderNovaChartCanvas } from '../../utils/nova/novaCanvasRenderer';
import { computeChartStrategyOverlay } from '../../utils/nova/novaStrategyOverlay';
import {
  areChartPrefsEqual,
  type ChartSavedPrefs,
  loadChartPrefs,
  saveChartPrefs,
} from '../../utils/nova/novaChartSettings';
import {
  detectOBFVG,
  detectStructure,
  detectTradeSignals,
  computeStepTrail,
  liquidityZones,
} from '../../utils/nova/novaSMC';
import {
  detectAutoDrawings,
  hideAutoDrawing,
  hitTestAutoDrawing,
  loadTlStore,
  resetHiddenAutoDrawings,
  resolveActiveDrawings,
  togglePinAutoDrawing,
  type AutoDrawing,
  type TlStoreEntry,
} from '../../utils/nova/novaTrendlines';
import {
  AXIS_H,
  CALC_N,
  type ChartType,
  clampView,
  defaultBarW,
  layoutOf,
  MAX_BAR,
  MIN_BAR,
  type PriceRange,
  priceWOf,
  RANGES,
  resolveInstrumentKey,
  type View,
  windowOf,
} from '../../utils/nova/novaChartHelpers';
import { ChartDesktop, type ChartShellProps } from './ChartDesktop';
import { ChartMobile } from './ChartMobile';
import { ChartIndicatorsModal } from './ChartIndicatorsModal';
import { ChartResearchModal } from './ChartResearchModal';
import { ChartHudOverlay } from './ChartHudOverlay';
import { useChartData } from './useChartData';

export type { Candle };

class ChartErrorBoundary extends Component<
  { children: React.ReactNode },
  { err: Error | null }
> {
  override state: { err: Error | null } = { err: null };
  static getDerivedStateFromError(err: Error) {
    return { err };
  }
  override render() {
    if (this.state.err) {
      return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-slate-950 p-6 text-center text-white">
          <p className="text-sm font-bold text-rose-400">Chart render error</p>
          <p className="max-w-md font-mono text-xs text-slate-300">{this.state.err.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white"
          >
            Reload Chart
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function NovaQuantChartInner({
  symbol = 'NIFTY',
  name,
  onClose,
}: {
  symbol?: string;
  name?: string;
  onClose?: () => void;
}) {
  const isMobile = useMediaQuery('(max-width: 768px)');
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Saved user chart preferences (TRAIL, PIV, NOVA, POI, TL, FIB, HUD, STRAT, TF, ChartType, Theme)
  const [savedPrefs, setSavedPrefs] = useState<ChartSavedPrefs>(() => loadChartPrefs());
  const [timeframe, setTimeframe] = useState<string>(() => savedPrefs.timeframe);
  const [chartType, setChartType] = useState<ChartType>(() => savedPrefs.chartType);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => savedPrefs.theme);
  const [showTL, setShowTL] = useState<boolean>(() => savedPrefs.showTL);
  const [showFib, setShowFib] = useState<boolean>(() => savedPrefs.showFib);
  const [showNova, setShowNova] = useState<boolean>(() => savedPrefs.showNova);
  const [showPOI, setShowPOI] = useState<boolean>(() => savedPrefs.showPOI);
  const [showTrail, setShowTrail] = useState<boolean>(() => savedPrefs.showTrail);
  const [showPivots, setShowPivots] = useState<boolean>(() => savedPrefs.showPivots);
  const [showHUD, setShowHUD] = useState<boolean>(() => savedPrefs.showHUD);
  const [showStrat, setShowStrat] = useState<boolean>(() => savedPrefs.showStrat);
  const [showResearch, setShowResearch] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  const currentPrefs: ChartSavedPrefs = useMemo(
    () => ({
      timeframe,
      chartType,
      theme,
      showTL,
      showFib,
      showNova,
      showPOI,
      showTrail,
      showPivots,
      showHUD,
      showStrat,
    }),
    [
      timeframe,
      chartType,
      theme,
      showTL,
      showFib,
      showNova,
      showPOI,
      showTrail,
      showPivots,
      showHUD,
      showStrat,
    ]
  );
  const hasUnsavedPrefs = useMemo(
    () => !areChartPrefsEqual(currentPrefs, savedPrefs),
    [currentPrefs, savedPrefs]
  );

  const handleSavePrefs = useCallback(() => {
    saveChartPrefs(currentPrefs);
    setSavedPrefs(currentPrefs);
    setJustSaved(true);
    window.setTimeout(() => setJustSaved(false), 1800);
  }, [currentPrefs]);

  const toggleTheme = () => {
    setTheme((t) => {
      const n = t === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem('nova_theme', n);
      } catch {
        // ignore
      }
      return n;
    });
  };

  const showTLRef = useRef(showTL);
  showTLRef.current = showTL;

  const [tlStore, setTlStore] = useState<TlStoreEntry>(() => loadTlStore(symbol, timeframe));
  const [selectedTlId, setSelectedTlId] = useState<string | null>(null);
  useEffect(() => {
    setTlStore(loadTlStore(symbol, timeframe));
    setSelectedTlId(null);
  }, [symbol, timeframe]);

  const [size, setSize] = useState({ w: 0, h: 0 });
  const crossRef = useRef<{ x: number; y: number } | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const manualRangeRef = useRef<PriceRange | null>(null);
  const [isManualY, setIsManualY] = useState(false);
  const currentRangeRef = useRef<{ min: number; max: number; chartH: number }>({
    min: 0,
    max: 1,
    chartH: 1,
  });
  const paneTotalRef = useRef<number | null>(null);
  const [activeRange, setActiveRange] = useState<string | null>(null);

  const [inds, setInds] = useState<IndInst[]>(() => loadInds());
  const [panelOpen, setPanelOpen] = useState(false);
  const [editUid, setEditUid] = useState<string | null>(null);
  const [cName, setCName] = useState('');
  const [cFormula, setCFormula] = useState('');
  const [cPane, setCPane] = useState(false);
  const [cErr, setCErr] = useState('');
  const [cEditUid, setCEditUid] = useState<string | null>(null);
  useEffect(() => saveInds(inds), [inds]);

  const [view, setView] = useState<View>({ barW: 7, off: 4 });
  const viewRef = useRef<View>(view);
  const viewInitRef = useRef(false);
  const candlesCountRef = useRef(0);
  const rafRef = useRef(0);
  const syncTimer = useRef(0);
  const drawRef = useRef<() => void>(() => {});

  const scheduleDraw = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      drawRef.current();
    });
  }, []);

  const chartWOf = useCallback(() => {
    const W = canvasRef.current?.clientWidth || 360;
    return W - priceWOf(W);
  }, []);

  const updateCross = useCallback(
    (pt: { x: number; y: number } | null) => {
      crossRef.current = pt;
      scheduleDraw();
      const n = candlesCountRef.current;
      const chartW = chartWOf();
      if (!pt || !n || chartW <= 0 || pt.x >= chartW) {
        setHoverIdx((prev) => (prev === null ? prev : null));
        return;
      }
      const v = viewRef.current;
      const idx = Math.max(
        0,
        Math.min(n - 1, Math.round(windowOf(v, n, chartW).rightIdx + 0.5 - (chartW - pt.x) / v.barW))
      );
      setHoverIdx((prev) => (prev === idx ? prev : idx));
    },
    [chartWOf, scheduleDraw]
  );

  const clearCross = useCallback(() => updateCross(null), [updateCross]);

  const commitView = useCallback(
    (v: View) => {
      viewRef.current = clampView(v, candlesCountRef.current, chartWOf());
      scheduleDraw();
      if (!syncTimer.current) {
        syncTimer.current = window.setTimeout(() => {
          syncTimer.current = 0;
          setView(viewRef.current);
        }, 160);
      }
    },
    [chartWOf, scheduleDraw]
  );

  const resetManualY = useCallback(() => {
    manualRangeRef.current = null;
    setIsManualY(false);
  }, []);

  const instrumentKey = useMemo(
    () => resolveInstrumentKey(symbol || 'NIFTY', name),
    [symbol, name]
  );

  const {
    series,
    seriesRef,
    candles,
    loading,
    loadingOlder,
    error,
    quote,
    requestRange,
    reloadChart,
  } = useChartData({
    symbol,
    instrumentKey,
    timeframe,
    sizeW: size.w,
    view,
    viewRef,
    viewInitRef,
    chartWOf,
    commitView,
    clearCross,
    resetManualY,
  });

  candlesCountRef.current = candles.length;

  const urlFallback = useMemo(() => {
    if (typeof window === 'undefined') return { ltp: 0, chg: 0 };
    const sp = new URLSearchParams(window.location.search);
    const l = parseFloat(sp.get('ltp') || '');
    const c = parseFloat(sp.get('chg') || '');
    return { ltp: Number.isFinite(l) ? l : 0, chg: Number.isFinite(c) ? c : 0 };
  }, []);

  const ltp = quote?.ltp || candles[candles.length - 1]?.c || urlFallback.ltp || 0;
  const fallbackChgPct = useMemo(() => {
    if (quote?.changePct != null && Number.isFinite(quote.changePct)) return quote.changePct;
    if (candles.length >= 2) {
      const last = candles[candles.length - 1];
      const prev = candles[candles.length - 2];
      if (prev.c > 0) return ((last.c - prev.c) / prev.c) * 100;
    } else if (candles.length === 1 && candles[0].o > 0) {
      return ((candles[0].c - candles[0].o) / candles[0].o) * 100;
    }
    return urlFallback.chg;
  }, [quote?.changePct, candles, urlFallback.chg]);

  const rawAutoDrawings = useMemo(
    () => (showTL ? detectAutoDrawings(candles) : []),
    [showTL, candles]
  );
  const activeDrawings = useMemo(
    () => (showTL ? resolveActiveDrawings(rawAutoDrawings, tlStore, candles) : []),
    [showTL, rawAutoDrawings, tlStore, candles]
  );
  const activeDrawingsRef = useRef<AutoDrawing[]>(activeDrawings);
  activeDrawingsRef.current = activeDrawings;
  const selectedDrawing = useMemo(
    () => activeDrawings.find((d) => d.id === selectedTlId) || null,
    [activeDrawings, selectedTlId]
  );

  const autoFib = useMemo(
    () => (showFib ? computeAutoFib(candles, 140) : null),
    [showFib, candles]
  );

  const pivots = useMemo(
    () => (showPivots ? computeAccuratePivots(candles, series.tf) : []),
    [showPivots, candles, series.tf]
  );

  const intraday = series.tf !== 'D' && series.tf !== 'W' && series.tf !== 'M';

  const stratOverlay = useMemo(
    () => (showStrat ? computeChartStrategyOverlay(symbol, series.tf, candles) : null),
    [showStrat, symbol, series.tf, candles]
  );

  const ind = useMemo(() => {
    const n = candles.length;
    const off = Math.max(0, n - CALC_N);
    const tail = off ? candles.slice(off) : candles;
    const t0 = computeStepTrail(tail);
    const s0 = detectStructure(tail);
    const o0 = detectOBFVG(tail);
    const z0 = liquidityZones(tail);
    const sg0 = detectTradeSignals(tail, s0.labels, t0, o0, intraday);
    const pad = <T,>(v: T) => Array.from({ length: off }, () => v);
    return {
      trail: {
        vals: [...pad(NaN as number), ...t0.vals],
        baseVals: [...pad(NaN as number), ...t0.baseVals],
        dir: [...pad('bull' as 'bull' | 'bear'), ...t0.dir],
      },
      structs: s0.labels.map((s) => ({
        ...s,
        idx: s.idx + off,
        fromIdx: s.fromIdx != null ? s.fromIdx + off : undefined,
      })),
      patterns: s0.patterns.map((p) => ({ ...p, idx: p.idx + off })),
      obfvg: {
        obs: o0.obs.map((z) => ({ ...z, start: z.start + off, end: z.end + off })),
        fvgs: o0.fvgs.map((z) => ({ ...z, start: z.start + off, end: z.end + off })),
        pois: o0.pois.map((p) => ({ ...p, idx: p.idx + off })),
      },
      zones: {
        sells: z0.sells.map((z) => ({ ...z, start: z.start + off })),
        buys: z0.buys.map((z) => ({ ...z, start: z.start + off })),
      },
      signals: sg0.signals.map((s) => ({ ...s, idx: s.idx + off })),
      plan: sg0.plan ? { ...sg0.plan, startIdx: sg0.plan.startIdx + off } : null,
    };
  }, [candles, intraday]);

  const hudStats = useMemo(() => computeMtfHud(candles, series.tf), [candles, series.tf]);
  const totalVol = useMemo(() => candles.reduce((a, c) => a + (c.v || 0), 0), [candles]);
  const indOuts = useMemo(
    () =>
      inds
        .filter((i) => i.visible)
        .map((inst) => ({ inst, pane: isPaneInd(inst), out: computeInd(inst, candles, intraday) })),
    [inds, candles, intraday]
  );
  const haCandles = useMemo(
    () => (chartType === 'ha' ? toHA(candles) : candles),
    [candles, chartType]
  );

  const legIdx = candles.length
    ? hoverIdx != null
      ? Math.min(candles.length - 1, hoverIdx)
      : candles.length - 1
    : -1;

  drawRef.current = () => {
    const cv = canvasRef.current;
    if (!cv) return;
    const range = renderNovaChartCanvas({
      canvas: cv,
      theme,
      timeframe: series.tf,
      chartType,
      candles,
      haCandles,
      view: viewRef.current,
      cross: crossRef.current,
      manualRange: manualRangeRef.current,
      paneTotalOverride: paneTotalRef.current,
      loading,
      error,
      ltp,
      legIdx,
      showPivots,
      showTL,
      showFib,
      showNova,
      showPOI,
      showTrail,
      showStrat,
      stratOverlay,
      pivots,
      autoFib,
      activeDrawings,
      selectedTlId,
      trail: ind.trail,
      structs: ind.structs,
      patterns: ind.patterns,
      obfvg: ind.obfvg,
      zones: ind.zones,
      signals: ind.signals,
      plan: ind.plan,
      indOuts,
    });
    if (range) currentRangeRef.current = range;
  };

  useEffect(() => {
    scheduleDraw();
  }, [
    series,
    chartType,
    theme,
    showPivots,
    pivots,
    showTL,
    showFib,
    autoFib,
    activeDrawings,
    selectedTlId,
    showNova,
    showPOI,
    showTrail,
    showHUD,
    showStrat,
    stratOverlay,
    indOuts,
    size,
    loading,
    error,
    ltp,
    isManualY,
    scheduleDraw,
  ]);

  useEffect(() => {
    if (!['1m', '3m', '5m', '15m', '30m', '1h'].includes(series.tf)) return undefined;
    const id = window.setInterval(() => scheduleDraw(), 1000);
    return () => window.clearInterval(id);
  }, [series.tf, scheduleDraw]);

  useEffect(() => {
    if (!selectedTlId) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select')) return;
      if (e.key === 'Escape') setSelectedTlId(null);
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        setTlStore(hideAutoDrawing(symbol, timeframe, selectedTlId));
        setSelectedTlId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedTlId, symbol, timeframe]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return undefined;
    const upd = () => setSize({ w: cv.clientWidth, h: cv.clientHeight });
    upd();
    const ro = new ResizeObserver(upd);
    ro.observe(cv.parentElement || cv);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return undefined;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const n = seriesRef.current.list.length;
      if (!n) return;
      const v = viewRef.current;
      const chartW = chartWOf();
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.ctrlKey) {
        commitView({ ...v, off: v.off + e.deltaX / v.barW });
        return;
      }
      const mx = Math.min(chartW, Math.max(0, e.clientX - cv.getBoundingClientRect().left));
      const barW = Math.max(
        MIN_BAR,
        Math.min(MAX_BAR, v.barW * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)))
      );
      const anchor = n - 1 + v.off + 0.5 - (chartW - mx) / v.barW;
      commitView({ barW, off: anchor - 0.5 + (chartW - mx) / barW - (n - 1) });
    };
    cv.addEventListener('wheel', onWheel, { passive: false });
    return () => cv.removeEventListener('wheel', onWheel);
  }, [commitView, chartWOf, seriesRef]);

  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const g = useRef({
    mode: 'none' as 'none' | 'pan' | 'pinch' | 'yzoom' | 'resize',
    panAxis: 'none' as 'none' | 'x' | 'xy',
    startRange: { min: 0, max: 1 } as PriceRange,
    startInMain: true,
    startPane: 0,
    startX: 0,
    startY: 0,
    startOff: 0,
    startBarW: 7,
    d0: 1,
    anchor: 0,
    moved: false,
    lastX: 0,
    lastT: 0,
    vel: 0,
  });
  const inertia = useRef(0);
  const stopInertia = () => {
    if (inertia.current) cancelAnimationFrame(inertia.current);
    inertia.current = 0;
  };
  useEffect(
    () => () => {
      stopInertia();
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (syncTimer.current) clearTimeout(syncTimer.current);
    },
    []
  );

  const runInertia = (v0: number) => {
    let v = v0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(32, now - last);
      last = now;
      const cur = viewRef.current;
      const want = cur.off + v * dt;
      commitView({ ...cur, off: want });
      v *= Math.pow(0.94, dt / 16);
      if (Math.abs(v) > 0.0012 && Math.abs(viewRef.current.off - want) < 0.001) {
        inertia.current = requestAnimationFrame(step);
      } else {
        inertia.current = 0;
      }
    };
    inertia.current = requestAnimationFrame(step);
  };

  const geomOf = () => {
    const H = (canvasRef.current?.clientHeight || 0) - AXIS_H;
    const nP = indOuts.filter((x) => x.pane).length;
    return { H, nP, ...layoutOf(H, nP, paneTotalRef.current) };
  };
  const localPt = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!seriesRef.current.list.length) return;
    stopInertia();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const p = localPt(e);
    ptrs.current.set(e.pointerId, p);
    const v = viewRef.current;
    const st = g.current;
    const chartW = chartWOf();
    if (ptrs.current.size === 1) {
      const gm = geomOf();
      st.startX = e.clientX;
      st.startY = p.y;
      st.panAxis = 'none';
      if (gm.nP > 0 && Math.abs(p.y - gm.mainH) <= 14) {
        st.mode = 'resize';
        st.startPane = gm.H - gm.mainH;
        st.moved = true;
        updateCross(null);
        return;
      }
      st.startRange = manualRangeRef.current
        ? { ...manualRangeRef.current }
        : { min: currentRangeRef.current.min, max: currentRangeRef.current.max };
      st.startInMain = p.y < gm.mainH;
      st.startOff = v.off;
      st.moved = false;
      st.lastX = e.clientX;
      st.lastT = performance.now();
      st.vel = 0;
      if (p.x > chartW) {
        st.mode = 'yzoom';
        updateCross(null);
      } else {
        st.mode = 'pan';
      }
    } else if (ptrs.current.size === 2) {
      const [a, b] = Array.from(ptrs.current.values());
      const n = seriesRef.current.list.length;
      const mx = Math.min(chartW, (a.x + b.x) / 2);
      st.mode = 'pinch';
      st.d0 = Math.max(10, Math.hypot(a.x - b.x, a.y - b.y));
      st.startBarW = v.barW;
      st.anchor = n - 1 + v.off + 0.5 - (chartW - mx) / v.barW;
      st.moved = true;
      updateCross(null);
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = localPt(e);
    const st = g.current;
    if (!ptrs.current.has(e.pointerId)) {
      if (e.pointerType === 'mouse' && ptrs.current.size === 0) {
        updateCross(p);
        const gm = geomOf();
        const chartW = chartWOf();
        (e.currentTarget as HTMLCanvasElement).style.cursor =
          gm.nP > 0 && Math.abs(p.y - gm.mainH) <= 14
            ? 'row-resize'
            : p.x > chartW
              ? 'ns-resize'
              : '';
      }
      return;
    }
    ptrs.current.set(e.pointerId, p);
    const n = seriesRef.current.list.length;
    if (!n) return;
    const v = viewRef.current;
    if (st.mode === 'resize') {
      const gm = geomOf();
      paneTotalRef.current = Math.max(
        48 * gm.nP,
        Math.min(gm.H * 0.75, st.startPane - (p.y - st.startY))
      );
      scheduleDraw();
    } else if (st.mode === 'yzoom') {
      const factor = Math.max(0.1, Math.min(10, Math.exp((p.y - st.startY) / 160)));
      const mid = (st.startRange.min + st.startRange.max) / 2;
      const half = ((st.startRange.max - st.startRange.min) / 2) * factor;
      manualRangeRef.current = { min: mid - half, max: mid + half };
      if (!isManualY) setIsManualY(true);
      scheduleDraw();
    } else if (st.mode === 'pinch' && ptrs.current.size >= 2) {
      const [a, b] = Array.from(ptrs.current.values());
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const chartW = chartWOf();
      const mx = Math.min(chartW, (a.x + b.x) / 2);
      const barW = Math.max(MIN_BAR, Math.min(MAX_BAR, (st.startBarW * d) / st.d0));
      commitView({ barW, off: st.anchor - 0.5 + (chartW - mx) / barW - (n - 1) });
    } else if (st.mode === 'pan') {
      const dx = e.clientX - st.startX;
      const dy = p.y - st.startY;
      if (!st.moved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
        st.moved = true;
        updateCross(null);
      }
      if (st.moved) {
        if (st.panAxis === 'none' && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
          st.panAxis = manualRangeRef.current
            ? Math.abs(dx) >= Math.abs(dy) * 1.5
              ? 'x'
              : 'xy'
            : Math.abs(dy) > Math.abs(dx) * 1.4
              ? 'xy'
              : 'x';
        }
        commitView({ ...v, off: st.startOff - dx / v.barW });
        if (st.startInMain && st.panAxis === 'xy') {
          const shift =
            (dy / Math.max(1, currentRangeRef.current.chartH)) *
            (st.startRange.max - st.startRange.min);
          manualRangeRef.current = {
            min: st.startRange.min + shift,
            max: st.startRange.max + shift,
          };
          if (!isManualY) setIsManualY(true);
          scheduleDraw();
        }
        const now = performance.now();
        const dt = now - st.lastT;
        if (dt > 0) {
          st.vel = st.vel * 0.7 + (-(e.clientX - st.lastX) / v.barW / dt) * 0.3;
        }
        st.lastX = e.clientX;
        st.lastT = now;
      }
    }
  };

  const endPointer = (e: React.PointerEvent<HTMLCanvasElement>, cancelled = false) => {
    const p = localPt(e);
    ptrs.current.delete(e.pointerId);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const st = g.current;
    if (ptrs.current.size === 0) {
      if (st.mode === 'pan' && !cancelled) {
        if (st.moved) {
          if (performance.now() - st.lastT < 90 && Math.abs(st.vel) > 0.003) runInertia(st.vel);
        } else {
          let hit: AutoDrawing | null = null;
          const n = seriesRef.current.list.length;
          const chartW = chartWOf();
          const { min: minP, max: maxP, chartH } = currentRangeRef.current;
          if (
            showTLRef.current &&
            activeDrawingsRef.current.length &&
            n > 0 &&
            chartW > 0 &&
            maxP > minP &&
            chartH > 0 &&
            p.x < chartW &&
            p.y <= chartH
          ) {
            const v = viewRef.current;
            const { rightIdx } = windowOf(v, n, chartW);
            const X = (i: number) => chartW - (rightIdx - i + 0.5) * v.barW;
            const Y = (pr: number) => ((maxP - pr) / (maxP - minP)) * chartH;
            hit = hitTestAutoDrawing(
              activeDrawingsRef.current,
              p.x,
              p.y,
              X,
              Y,
              8,
              e.pointerType === 'mouse' ? 11 : 18
            );
          }
          if (hit) {
            setSelectedTlId(hit.id);
            if (e.pointerType !== 'mouse') updateCross(null);
          } else {
            setSelectedTlId(null);
            if (e.pointerType !== 'mouse') updateCross(p);
          }
        }
      }
      st.mode = 'none';
      st.panAxis = 'none';
    } else if (ptrs.current.size === 1) {
      st.mode = 'none';
      st.panAxis = 'none';
    }
  };

  const resetY = () => {
    resetManualY();
    scheduleDraw();
  };
  const resetView = () => {
    resetManualY();
    commitView({ barW: defaultBarW(chartWOf()), off: 4 });
    updateCross(null);
  };
  const handleReload = () => {
    setSelectedTlId(null);
    reloadChart();
  };
  const pickRange = (r: (typeof RANGES)[number]) => {
    setActiveRange(r.k);
    requestRange(r, setTimeframe);
  };
  const pickTf = (tf: string) => {
    setActiveRange(null);
    resetManualY();
    setTimeframe(tf);
  };

  const addBuiltin = (t: IndType) => {
    const params: Record<string, number> = {};
    t.params.forEach((p) => {
      params[p.key] = p.def;
    });
    setInds((p) => [
      ...p,
      {
        uid: newUid(),
        type: t.id,
        params,
        color: PALETTE[inds.length % PALETTE.length],
        visible: true,
      },
    ]);
  };
  const patchInd = (uid: string, patch: Partial<IndInst>) =>
    setInds((p) => p.map((x) => (x.uid === uid ? { ...x, ...patch } : x)));
  const removeInd = (uid: string) => {
    setInds((p) => p.filter((x) => x.uid !== uid));
    if (editUid === uid) setEditUid(null);
    if (cEditUid === uid) {
      setCEditUid(null);
      setCName('');
      setCFormula('');
    }
  };
  const saveCustom = () => {
    const f = cFormula.trim();
    if (!f) {
      setCErr('Formula likho');
      return;
    }
    const probe: Candle[] = candles.length
      ? candles.slice(-300)
      : Array.from({ length: 60 }, (_, i) => ({
          t: i,
          o: 100 + i,
          h: 102 + i,
          l: 99 + i,
          c: 101 + i,
          v: 1000,
        }));
    const r = runFormula(f, probe);
    if (r.error) {
      setCErr(r.error);
      return;
    }
    setCErr('');
    if (cEditUid) {
      patchInd(cEditUid, { formula: f, title: cName.trim() || 'Custom', pane: cPane });
    } else {
      setInds((p) => [
        ...p,
        {
          uid: newUid(),
          type: 'CUSTOM',
          params: {},
          color: PALETTE[p.length % PALETTE.length],
          visible: true,
          title: cName.trim() || 'Custom',
          formula: f,
          pane: cPane,
        },
      ]);
    }
    setCEditUid(null);
    setCName('');
    setCFormula('');
    setCPane(false);
  };

  const canvasArea = (
    <div className="relative min-h-0 flex-1 overflow-hidden bg-white">
      <canvas
        ref={canvasRef}
        className="block h-full w-full cursor-crosshair touch-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endPointer(e)}
        onPointerCancel={(e) => endPointer(e, true)}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse' && ptrs.current.size === 0) updateCross(null);
        }}
        onDoubleClick={(e) => {
          const r = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
          if (e.clientX - r.left > chartWOf()) resetY();
          else resetView();
        }}
      />
      <ChartHudOverlay
        timeframe={timeframe}
        loading={loading}
        candleCount={candles.length}
        isManualY={isManualY}
        viewOff={view.off}
        showTL={showTL}
        selectedDrawing={selectedDrawing}
        tlStore={tlStore}
        inds={inds}
        indOuts={indOuts}
        legIdx={legIdx}
        showHUD={showHUD}
        hudStats={hudStats}
        totalVol={totalVol}
        onPinDrawing={(d) => setTlStore(togglePinAutoDrawing(symbol, timeframe, d))}
        onHideDrawing={(id) => {
          setTlStore(hideAutoDrawing(symbol, timeframe, id));
          setSelectedTlId(null);
        }}
        onClearSelectedDrawing={() => setSelectedTlId(null)}
        onRestoreHiddenDrawings={() =>
          setTlStore(resetHiddenAutoDrawings(symbol, timeframe))
        }
        onPatchInd={patchInd}
        onEditInd={(uid) => {
          setPanelOpen(true);
          setEditUid(uid);
        }}
        onRemoveInd={removeInd}
        onResetY={resetY}
        onResetView={resetView}
        onReloadChart={handleReload}
      />
    </div>
  );

  const modalSlot = (
    <>
      <ChartIndicatorsModal
        open={panelOpen}
        onClose={() => setPanelOpen(false)}
        inds={inds}
        editUid={editUid}
        setEditUid={setEditUid}
        cName={cName}
        setCName={setCName}
        cFormula={cFormula}
        setCFormula={setCFormula}
        cPane={cPane}
        setCPane={setCPane}
        cErr={cErr}
        setCErr={setCErr}
        cEditUid={cEditUid}
        setCEditUid={setCEditUid}
        addBuiltin={addBuiltin}
        patchInd={patchInd}
        removeInd={removeInd}
        saveCustom={saveCustom}
      />
      <ChartResearchModal
        open={showResearch}
        symbol={symbol}
        onClose={() => setShowResearch(false)}
        onOpenPeerChart={(peerSym, peerName) => {
          setShowResearch(false);
          useMarketStore.getState().openChart({
            symbol: peerSym,
            name: peerName || peerSym,
            exchange: 'NSE',
          });
        }}
      />
    </>
  );

  const shellProps: ChartShellProps = {
    theme,
    toggleTheme,
    symbol,
    name,
    ltp,
    changePct: fallbackChgPct,
    loading,
    loadingOlder,
    error,
    onClose,
    timeframe,
    pickTf,
    chartType,
    setChartType,
    indCount: inds.length,
    onOpenInds: () => setPanelOpen(true),
    showTL,
    setShowTL,
    showFib,
    setShowFib,
    showPivots,
    setShowPivots,
    showNova,
    setShowNova,
    showPOI,
    setShowPOI,
    showTrail,
    setShowTrail,
    showHUD,
    setShowHUD,
    showStrat,
    setShowStrat,
    onOpenResearch: () => setShowResearch(true),
    hasUnsavedPrefs,
    justSaved,
    onSavePrefs: handleSavePrefs,
    activeRange,
    pickRange,
    barCount: candles.length,
    canvasArea,
    modalSlot,
  };

  return isMobile ? <ChartMobile {...shellProps} /> : <ChartDesktop {...shellProps} />;
}

export function NovaQuantChart(props: {
  symbol?: string;
  name?: string;
  onClose?: () => void;
}) {
  return (
    <ChartErrorBoundary>
      <NovaQuantChartInner {...props} />
    </ChartErrorBoundary>
  );
}

export default NovaQuantChart;