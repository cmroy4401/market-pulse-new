import React, { Component, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { fetchHistoryCandles, fetchIntradayCandles } from "../../services/candleApi";
import { useMarketStore } from "../../store/useMarketStore";
import type { Candle, IndInst, IndOut, IndType } from "../../types/nova.types";
import { computeAutoFib } from "../../utils/nova/novaAutoFib";
import { computeInd, fmtIndNum as fmtNum, indTitle, isPaneInd, loadInds, newUid, PALETTE, saveInds } from "../../utils/nova/novaIndicators";
import { computeMtfHud, niceStep, toHA } from "../../utils/nova/novaMath";
import { runFormula } from "../../utils/nova/novaParser";
import { computeStandardPivots, computeStepTrail, detectOBFVG, detectStructure, detectTradeSignals, liquidityZones } from "../../utils/nova/novaSMC";
import {
  detectAutoDrawings, hideAutoDrawing, hitTestAutoDrawing, loadTlStore,
  resetHiddenAutoDrawings, resolveActiveDrawings, togglePinAutoDrawing,
  type AutoDrawing, type TlStoreEntry,
} from "../../utils/nova/novaTrendlines";
import {
  aggregateByTf, applyTick, AXIS_H, bucketStart, CALC_N, CHUNK_DAYS, clampView, defaultBarW, drawPill, drawRoundedRect,
  failMsg, fmtDay, fmtHM, fmtPrice, HIST_DAYS, IST_S, istYmdOf, layoutOf, mapRawCandles, MAX_BAR, mergeHistoryAndIntraday,
  mergeRaw, MIN_BAR, p2, prependOlder, priceWOf, RANGES, resolveInstrumentKey, srcOf, TF_SEC, timeTicks, windowOf,
  type ChartType, type PriceRange, type RawEntry, type Series, type View,
} from "../../utils/nova/novaChartHelpers";
import { ChartDesktop, type ChartShellProps } from "./ChartDesktop";
import { ChartMobile } from "./ChartMobile";
import { ChartIndicatorsModal } from "./ChartIndicatorsModal";

export type { Candle };

class ChartErrorBoundary extends Component<{ children: React.ReactNode }, { err: Error | null }> {
  override state: { err: Error | null } = { err: null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  override render() {
    if (this.state.err) {
      return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-slate-950 p-6 text-center text-white">
          <p className="text-sm font-bold text-rose-400">Chart render error</p>
          <p className="max-w-md font-mono text-xs text-slate-300">{this.state.err.message}</p>
          <button type="button" onClick={() => window.location.reload()} className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white">Reload Chart</button>
        </div>
      );
    }
    return this.props.children;
  }
}

function NovaQuantChartInner({ symbol = "NIFTY", name, onClose }: { symbol?: string; name?: string; onClose?: () => void }) {
  const isMobile = useMediaQuery("(max-width: 768px)");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [series, setSeries] = useState<Series>({ tf: "5m", list: [] });
  const candles = series.list;
  const seriesRef = useRef<Series>(series);
  seriesRef.current = series;

  const [timeframe, setTimeframe] = useState("5m");
  const [chartType, setChartType] = useState<ChartType>("candle");
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try { return localStorage.getItem("nova_theme") === "dark" ? "dark" : "light"; } catch { return "light"; }
  });
  const toggleTheme = () => setTheme((t) => {
    const n = t === "dark" ? "light" : "dark";
    try { localStorage.setItem("nova_theme", n); } catch {}
    return n;
  });

  const [showTL, setShowTL] = useState(true);
  const showTLRef = useRef(showTL);
  showTLRef.current = showTL;
  const [showFib, setShowFib] = useState(true);
  const [tlStore, setTlStore] = useState<TlStoreEntry>(() => loadTlStore(symbol, "5m"));
  const [selectedTlId, setSelectedTlId] = useState<string | null>(null);

  useEffect(() => {
    setTlStore(loadTlStore(symbol, timeframe));
    setSelectedTlId(null);
  }, [symbol, timeframe]);

  const [showNova, setShowNova] = useState(true);
  const [showPOI, setShowPOI] = useState(true);
  const [showTrail, setShowTrail] = useState(true);
  const [showHUD, setShowHUD] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const crossRef = useRef<{ x: number; y: number } | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const manualRangeRef = useRef<PriceRange | null>(null);
  const [isManualY, setIsManualY] = useState(false);
  const currentRangeRef = useRef<{ min: number; max: number; chartH: number }>({ min: 0, max: 1, chartH: 1 });
  const paneTotalRef = useRef<number | null>(null);
  const [activeRange, setActiveRange] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const [inds, setInds] = useState<IndInst[]>(() => loadInds());
  const [panelOpen, setPanelOpen] = useState(false);
  const [editUid, setEditUid] = useState<string | null>(null);
  const [cName, setCName] = useState("");
  const [cFormula, setCFormula] = useState("");
  const [cPane, setCPane] = useState(false);
  const [cErr, setCErr] = useState("");
  const [cEditUid, setCEditUid] = useState<string | null>(null);
  useEffect(() => saveInds(inds), [inds]);

  const [view, setView] = useState<View>({ barW: 7, off: 4 });
  const viewRef = useRef<View>(view);
  const rafRef = useRef(0);
  const syncTimer = useRef(0);
  const drawRef = useRef<() => void>(() => {});
  const scheduleDraw = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => { rafRef.current = 0; drawRef.current(); });
  }, []);
  const viewInit = useRef(false);

  const chartWOf = useCallback(() => {
    const W = canvasRef.current?.clientWidth || 360;
    return W - priceWOf(W);
  }, []);

  const updateCross = useCallback((pt: { x: number; y: number } | null) => {
    crossRef.current = pt;
    scheduleDraw();
    const n = seriesRef.current.list.length;
    const chartW = chartWOf();
    if (!pt || !n || chartW <= 0 || pt.x >= chartW) {
      setHoverIdx((prev) => (prev === null ? prev : null));
      return;
    }
    const v = viewRef.current;
    const idx = Math.max(0, Math.min(n - 1, Math.round(windowOf(v, n, chartW).rightIdx + 0.5 - (chartW - pt.x) / v.barW)));
    setHoverIdx((prev) => (prev === idx ? prev : idx));
  }, [chartWOf, scheduleDraw]);

  const commitView = useCallback((v: View) => {
    viewRef.current = clampView(v, seriesRef.current.list.length, chartWOf());
    scheduleDraw();
    if (!syncTimer.current) {
      syncTimer.current = window.setTimeout(() => { syncTimer.current = 0; setView(viewRef.current); }, 160);
    }
  }, [chartWOf, scheduleDraw]);

  const quote = useMarketStore((s) => s.quotes[(symbol || "").toUpperCase().trim()] || s.quotes[symbol || ""] || null);
  const instrumentKey = useMemo(() => resolveInstrumentKey(symbol || "NIFTY", name), [symbol, name]);
  const urlFallback = useMemo(() => {
    if (typeof window === "undefined") return { ltp: 0, chg: 0 };
    const sp = new URLSearchParams(window.location.search);
    const l = parseFloat(sp.get("ltp") || "");
    const c = parseFloat(sp.get("chg") || "");
    return { ltp: Number.isFinite(l) ? l : 0, chg: Number.isFinite(c) ? c : 0 };
  }, []);

  const rawCache = useRef(new Map<string, RawEntry>());
  const rangeReq = useRef<{ k: string; span: number } | null>(null);
  const depthOverride = useRef(0);
  const olderBusy = useRef(false);
  const olderAcRef = useRef<AbortController | null>(null);
  const noMore = useRef(false);

  const fetchSpan = async (src: string, toMsVal: number, fromMsVal: number, signal: AbortSignal) => {
    const chunk = (CHUNK_DAYS[src] || 28) * 864e5;
    const wins: [number, number][] = [];
    for (let to = toMsVal; to > fromMsVal; to -= chunk) wins.push([to, Math.max(fromMsVal, to - chunk)]);
    let status = 0;
    const parts = await Promise.all(wins.map(async ([to, from]) => {
      try {
        const r = await fetchHistoryCandles(instrumentKey, src, istYmdOf(to), istYmdOf(from), signal);
        if (!r.ok) { if (!status) status = r.status || 500; return [] as Candle[]; }
        return mapRawCandles(r.candles);
      } catch (e: any) {
        if (e?.name === "AbortError") throw e;
        return [] as Candle[];
      }
    }));
    let list: Candle[] = [];
    for (const p of parts) list = mergeRaw(list, p);
    return { list, status };
  };

  const ensureDepth = async (src: string, needDays: number, signal: AbortSignal) => {
    const ck = `${instrumentKey}|${src}`;
    const now = Date.now();
    const wantFrom = now - needDays * 864e5;
    let h = rawCache.current.get(ck);
    let fail = "";
    let added: Candle[] = [];
    if (!h) {
      const r = await fetchSpan(src, now, wantFrom, signal);
      if (r.status && !r.list.length) fail = failMsg(r.status);
      if (r.list.length) { h = { list: r.list, oldest: wantFrom, exhausted: false }; rawCache.current.set(ck, h); added = r.list; }
    } else if (h.oldest > wantFrom && !h.exhausted) {
      const r = await fetchSpan(src, h.oldest, wantFrom, signal);
      if (r.list.length) { added = r.list; h.list = mergeRaw(r.list, h.list); } else h.exhausted = true;
      h.oldest = wantFrom;
    }
    return { fail, added, entry: h };
  };

  useEffect(() => {
    const ac = new AbortController();
    olderAcRef.current?.abort();
    olderAcRef.current = null;
    olderBusy.current = false;
    setLoadingOlder(false);

    (async () => {
      setLoading(true); setError(null); noMore.current = false; manualRangeRef.current = null; setIsManualY(false);
      try {
        const src = srcOf(timeframe);
        const need = Math.max(HIST_DAYS[timeframe] || 6, depthOverride.current || 0);
        depthOverride.current = 0;
        const { fail, entry } = await ensureDepth(src, need, ac.signal);
        let intra: Candle[] = [];
        let failI = "";
        try {
          const r = await fetchIntradayCandles(instrumentKey, src === "day" ? "1minute" : src, ac.signal);
          if (r.ok) intra = mapRawCandles(r.candles); else failI = failMsg(r.status || 500);
        } catch (e: any) { if (e?.name === "AbortError") return; }
        if (ac.signal.aborted) return;

        let list = mergeHistoryAndIntraday(entry?.list || [], intra, timeframe);
        if (list.length > 20000) list = list.slice(-20000);
        const q = useMarketStore.getState().quotes[(symbol || "").toUpperCase()];
        if (q?.ltp && list.length) { const r = applyTick(list, timeframe, q.ltp); if (r) list = r.next; }

        const ns: Series = { tf: timeframe, list };
        seriesRef.current = ns;
        setSeries(ns);
        if (!list.length) setError(fail || failI || `No candles (key=${instrumentKey})`);
        else if (fail) setError(fail);

        const rr = rangeReq.current;
        rangeReq.current = null;
        const chartW = chartWOf();
        if (rr && list.length) {
          let startIdx = 0;
          const lastT = list[list.length - 1].t;
          if (rr.k === "1D") {
            const dk = Math.floor((lastT + IST_S) / 86400);
            startIdx = Math.max(0, list.findIndex((c) => Math.floor((c.t + IST_S) / 86400) === dk));
          } else if (rr.span > 0) {
            const idx = list.findIndex((c) => c.t >= lastT - rr.span);
            startIdx = idx < 0 ? 0 : idx;
          }
          viewInit.current = true;
          commitView({ barW: chartW / (Math.max(10, list.length - startIdx) + 6), off: 4 });
        } else if (!viewInit.current && list.length) {
          viewInit.current = true;
          commitView({ barW: defaultBarW(chartW), off: 4 });
        } else commitView({ ...viewRef.current, off: 4 });
        updateCross(null);
      } catch (e: any) {
        if (e?.name !== "AbortError") setError(e?.message || "Fetch failed");
      } finally {
        if (!ac.signal.aborted) setLoading(false);
      }
    })();
    return () => {
      ac.abort();
      olderAcRef.current?.abort();
      olderAcRef.current = null;
      olderBusy.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instrumentKey, timeframe, symbol, nonce]);

  const loadOlder = useCallback(async () => {
    if (olderBusy.current || noMore.current) return;
    const s = seriesRef.current;
    if (!s.list.length) return;
    const src = srcOf(s.tf);
    const h = rawCache.current.get(`${instrumentKey}|${src}`);
    if (!h || h.exhausted) { noMore.current = true; return; }
    olderBusy.current = true; setLoadingOlder(true);
    const ac = new AbortController();
    olderAcRef.current = ac;
    try {
      const depth = Math.ceil((Date.now() - h.oldest) / 864e5);
      const { added, entry } = await ensureDepth(src, depth + (CHUNK_DAYS[src] || 28), ac.signal);
      if (ac.signal.aborted || seriesRef.current.tf !== s.tf) return;
      if (!added.length || entry?.exhausted) noMore.current = true;
      if (added.length) {
        const cur = seriesRef.current;
        const ns: Series = { tf: cur.tf, list: prependOlder(cur.list, added, cur.tf) };
        seriesRef.current = ns; setSeries(ns);
      }
    } catch (e: any) {
      if (e?.name !== "AbortError") noMore.current = true;
    } finally {
      if (olderAcRef.current === ac) olderAcRef.current = null;
      olderBusy.current = false;
      setLoadingOlder(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instrumentKey]);

  useEffect(() => {
    const n = candles.length;
    if (!n || loading) return;
    const chartW = size.w - priceWOf(size.w);
    if (chartW > 0 && windowOf(view, n, chartW).leftIdx < 25) loadOlder();
  }, [view, candles.length, size.w, loading, loadOlder]);

  const tickPrice = useRef(0);
  const tickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushTick = useCallback(() => {
    tickTimer.current = null;
    const s = seriesRef.current;
    if (!tickPrice.current || !s.list.length) return;
    const r = applyTick(s.list, s.tf, tickPrice.current);
    if (!r) return;
    const ns: Series = { tf: s.tf, list: r.next };
    seriesRef.current = ns; setSeries(ns);
    if (r.appended && viewRef.current.off < -0.5) commitView({ ...viewRef.current, off: viewRef.current.off - 1 });
  }, [commitView]);
  const pushTick = useCallback((price: number) => {
    tickPrice.current = price;
    if (!tickTimer.current) tickTimer.current = setTimeout(flushTick, 200);
  }, [flushTick]);
  useEffect(() => { if (quote?.ltp) pushTick(quote.ltp); }, [quote?.ltp, pushTick]);
  useEffect(() => {
    const id = setInterval(() => {
      const q = useMarketStore.getState().quotes[(symbol || "").toUpperCase()];
      if (q?.ltp) pushTick(q.ltp);
    }, 5000);
    return () => { clearInterval(id); if (tickTimer.current) clearTimeout(tickTimer.current); };
  }, [symbol, pushTick]);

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

  const intraday = series.tf !== "D" && series.tf !== "W" && series.tf !== "M";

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
      trail: { vals: [...pad(NaN as number), ...t0.vals], baseVals: [...pad(NaN as number), ...t0.baseVals], dir: [...pad("bull" as "bull" | "bear"), ...t0.dir] },
      structs: s0.labels.map((s) => ({ ...s, idx: s.idx + off, fromIdx: s.fromIdx != null ? s.fromIdx + off : undefined })),
      patterns: s0.patterns.map((p) => ({ ...p, idx: p.idx + off })),
      obfvg: { obs: o0.obs.map((z) => ({ ...z, start: z.start + off, end: z.end + off })), fvgs: o0.fvgs.map((z) => ({ ...z, start: z.start + off, end: z.end + off })), pois: o0.pois.map((p) => ({ ...p, idx: p.idx + off })) },
      zones: { sells: z0.sells.map((z) => ({ ...z, start: z.start + off })), buys: z0.buys.map((z) => ({ ...z, start: z.start + off })), bands: z0.zones.map((z) => ({ ...z, start: z.start + off })) },
      signals: sg0.signals.map((s) => ({ ...s, idx: s.idx + off })),
      plan: sg0.plan ? { ...sg0.plan, startIdx: sg0.plan.startIdx + off } : null,
    };
  }, [candles, intraday]);

  const { trail, structs, patterns, obfvg, zones, signals, plan } = ind;
  const pivots = useMemo(() => computeStandardPivots(candles), [candles]);
  const hudStats = useMemo(() => computeMtfHud(candles, series.tf), [candles, series.tf]);
  const totalVol = useMemo(() => candles.reduce((a, c) => a + (c.v || 0), 0), [candles]);
  const indOuts = useMemo(() => inds.filter((i) => i.visible).map((inst) => ({ inst, pane: isPaneInd(inst), out: computeInd(inst, candles, intraday) })), [inds, candles, intraday]);
  const haCandles = useMemo(() => (chartType === "ha" ? toHA(candles) : candles), [candles, chartType]);

  const legIdx = candles.length ? (hoverIdx != null ? Math.min(candles.length - 1, hoverIdx) : candles.length - 1) : -1;

  const drawNow = () => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    try {
      const view = viewRef.current;
      const cross = crossRef.current;
      const dk = theme === "dark";
      const TH = {
        bg: dk ? "#0b1220" : "#ffffff", grid: dk ? "#1a2438" : "#eef2f7",
        axisTxt: dk ? "#94a3b8" : "#64748b", axisLine: dk ? "#2b3750" : "#cbd5e1",
        paneSep: dk ? "#2b3750" : "#d0d7e2", subSep: dk ? "#1f2a40" : "#e2e8f0",
        msg: dk ? "#64748b" : "#94a3b8", crossLine: dk ? "rgba(148,163,184,0.6)" : "rgba(71,85,105,0.55)",
        tagBg: dk ? "#475569" : "#334155", stripBg: dk ? "rgba(11,18,32,0.92)" : "rgba(255,255,255,0.92)",
        stripUp: dk ? "#4ade80" : "#15803d", stripDn: dk ? "#f87171" : "#b91c1c",
      };
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = cv.clientWidth;
      const H = cv.clientHeight;
      if (W < 10 || H < 10) return;
      if (cv.width !== Math.floor(W * dpr) || cv.height !== Math.floor(H * dpr)) {
        cv.width = Math.floor(W * dpr); cv.height = Math.floor(H * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineWidth = 1; ctx.setLineDash([]); ctx.textAlign = "left";
      ctx.fillStyle = TH.bg; ctx.fillRect(0, 0, W, H);

      const priceW = priceWOf(W);
      const chartW = W - priceW;
      const panes = indOuts.filter((x) => x.pane);
      const { mainH, paneH } = layoutOf(H - AXIS_H, panes.length, paneTotalRef.current);
      const chartH = mainH;
      const n = candles.length;
      const { start, end, rightIdx } = windowOf(view, n, chartW);
      const rc = haCandles;
      const vis = n ? rc.slice(start, end + 1) : [];
      if (!vis.length) {
        ctx.fillStyle = TH.msg; ctx.font = "14px sans-serif"; ctx.textAlign = "center";
        ctx.fillText(loading ? "Loading candles…" : error || "No data", W / 2, H / 2);
        return;
      }
      const barW = view.barW;
      const X = (i: number) => chartW - (rightIdx - i + 0.5) * barW;
      const ticks = timeTicks(candles, series.tf, start, end, barW);

      const strokeSeries = (v: number[], Yf: (p: number) => number, color: string, w: number, dash?: boolean) => {
        ctx.strokeStyle = color; ctx.lineWidth = w; ctx.setLineDash(dash ? [4, 3] : []);
        ctx.beginPath();
        let pen = false;
        for (let i = Math.max(0, start - 1); i <= Math.min(n - 1, end + 1); i++) {
          const val = v[i];
          if (!Number.isFinite(val)) { pen = false; continue; }
          if (!pen) { ctx.moveTo(X(i), Yf(val)); pen = true; } else ctx.lineTo(X(i), Yf(val));
        }
        ctx.stroke(); ctx.setLineDash([]);
      };

      const fillBetween = (a: number[], b: number[], Yf: (p: number) => number, color: string) => {
        ctx.fillStyle = color;
        let i = Math.max(0, start - 1);
        const last = Math.min(n - 1, end + 1);
        while (i <= last) {
          if (!(Number.isFinite(a[i]) && Number.isFinite(b[i]))) { i++; continue; }
          let j = i;
          while (j + 1 <= last && Number.isFinite(a[j + 1]) && Number.isFinite(b[j + 1])) j++;
          ctx.beginPath();
          for (let k = i; k <= j; k++) (k === i ? ctx.moveTo : ctx.lineTo).call(ctx, X(k), Yf(a[k]));
          for (let k = j; k >= i; k--) ctx.lineTo(X(k), Yf(b[k]));
          ctx.closePath(); ctx.fill();
          i = j + 1;
        }
      };

      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, mainH); ctx.clip();

      let minP: number;
      let maxP: number;
      if (manualRangeRef.current) {
        minP = manualRangeRef.current.min; maxP = manualRangeRef.current.max;
      } else {
        minP = Math.min(...vis.map((c) => c.l)); maxP = Math.max(...vis.map((c) => c.h));
        if (!(maxP > minP)) { minP *= 0.99; maxP *= 1.01; }
        const pad = Math.max((maxP - minP) * 0.08, ((minP + maxP) / 2) * 0.0006);
        minP -= pad; maxP += pad;
      }
      currentRangeRef.current = { min: minP, max: maxP, chartH };
      const Y = (p: number) => ((maxP - p) / (maxP - minP)) * chartH;

      const pStep = niceStep(maxP - minP, Math.max(8, Math.floor(chartH / 32)));
      for (let p = Math.ceil(minP / pStep) * pStep; p <= maxP + pStep * 0.01; p += pStep) {
        const y = Y(p);
        if (y < 2 || y > chartH - 2) continue;
        ctx.strokeStyle = TH.grid; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(chartW, y); ctx.stroke();
        ctx.fillStyle = TH.axisTxt; ctx.font = "11.5px ui-monospace, monospace"; ctx.fillText(fmtPrice(p, pStep), chartW + 8, y + 4);
        ctx.strokeStyle = TH.axisLine; ctx.beginPath(); ctx.moveTo(chartW, y); ctx.lineTo(chartW + 5, y); ctx.stroke();
      }
      ctx.strokeStyle = TH.grid;
      for (const tk of ticks) {
        const gx = Math.round(X(tk.i)) + 0.5;
        if (gx >= 0 && gx <= chartW) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, chartH); ctx.stroke(); }
      }
      ctx.strokeStyle = TH.paneSep; ctx.beginPath(); ctx.moveTo(chartW + 0.5, 0); ctx.lineTo(chartW + 0.5, chartH); ctx.stroke();

      // Standard Pivots — crisp readable 11px pills on left edge
      if (showNova) {
        for (const pv of pivots) {
          const y = Y(pv.price);
          if (y < 2 || y > chartH - 2) continue;
          ctx.strokeStyle = pv.color + "75"; ctx.setLineDash(pv.label === "PP" ? [6, 3] : [3, 4]);
          ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(chartW, y); ctx.stroke(); ctx.setLineDash([]);
          ctx.fillStyle = pv.color; ctx.font = "bold 11px ui-monospace, monospace";
          const tag = `${pv.label} ${fmtPrice(pv.price, pStep)}`;
          const tw = ctx.measureText(tag).width + 10;
          drawRoundedRect(ctx, 4, y - 9.5, tw, 19, 3); ctx.fill();
          ctx.fillStyle = "#fff"; ctx.fillText(tag, 9, y + 4);
        }
      }

      // Independent POI button: Ultra-light, soft OB / FVG / Liquidity boxes + +POI dots
      if (showPOI) {
        for (const z of zones.sells) {
          const y1 = Y(z.top), y2 = Y(z.bot), x0 = Math.max(0, X(Math.max(z.start, start)));
          ctx.fillStyle = "rgba(239,68,68,0.05)"; ctx.fillRect(x0, y1, chartW - x0, Math.max(4, y2 - y1));
          ctx.strokeStyle = "rgba(248,113,113,0.35)"; ctx.strokeRect(x0, y1, chartW - x0, Math.max(4, y2 - y1));
          ctx.fillStyle = "rgba(220,38,38,0.75)"; ctx.font = "bold 9.5px sans-serif"; ctx.fillText("Sell Liquidity", Math.min(chartW - 82, x0 + 6), y1 + 11);
        }
        for (const z of zones.buys) {
          const y1 = Y(z.top), y2 = Y(z.bot), x0 = Math.max(0, X(Math.max(z.start, start)));
          ctx.fillStyle = "rgba(34,197,94,0.05)"; ctx.fillRect(x0, y1, chartW - x0, Math.max(4, y2 - y1));
          ctx.strokeStyle = "rgba(74,222,128,0.35)"; ctx.strokeRect(x0, y1, chartW - x0, Math.max(4, y2 - y1));
          ctx.fillStyle = "rgba(22,163,74,0.75)"; ctx.font = "bold 9.5px sans-serif"; ctx.fillText("Buy Liquidity", Math.min(chartW - 82, x0 + 6), y2 - 4);
        }
        const drawZ = (z: (typeof obfvg.obs)[0]) => {
          if (z.end < start || z.start > end) return;
          const x1 = Math.max(0, X(Math.max(z.start, start)) - barW * 0.4);
          const x2 = Math.min(chartW, X(Math.min(z.end, end)) + barW * 0.4);
          const w = Math.max(barW * 2, x2 - x1);
          let y1 = Y(z.top), y2 = Y(z.bot);
          if (y2 < -10 || y1 > chartH + 10) return;
          y1 = Math.max(0, Math.min(chartH, y1)); y2 = Math.max(0, Math.min(chartH, y2));
          const topY = Math.min(y1, y2);
          ctx.fillStyle = z.kind === "OB"
            ? (z.bull ? "rgba(34,197,94,0.06)" : "rgba(239,68,68,0.06)")
            : (z.bull ? "rgba(14,165,233,0.05)" : "rgba(249,115,22,0.05)");
          ctx.strokeStyle = z.kind === "OB"
            ? (z.bull ? "rgba(22,163,74,0.42)" : "rgba(239,68,68,0.42)")
            : (z.bull ? "rgba(2,132,199,0.38)" : "rgba(234,88,12,0.38)");
          ctx.lineWidth = 0.9;
          ctx.fillRect(x1, topY, w, Math.max(4, Math.abs(y2 - y1)));
          ctx.strokeRect(x1, topY, w, Math.max(4, Math.abs(y2 - y1)));
          ctx.font = "bold 9px sans-serif";
          ctx.fillStyle = z.kind === "OB" ? (z.bull ? "#16a34a" : "#dc2626") : (z.bull ? "#0284c7" : "#ea580c");
          ctx.fillText(z.kind, x1 + 4, topY + 10);
        };
        obfvg.obs.forEach(drawZ); obfvg.fvgs.forEach(drawZ);
        for (const poi of obfvg.pois) {
          if (poi.idx < start || poi.idx > end) continue;
          const px = X(poi.idx), py = Y(poi.price);
          if (py < 8 || py > chartH - 8) continue;
          ctx.fillStyle = poi.bull ? "#2563eb" : "#db2777"; ctx.beginPath(); ctx.arc(px, py, 3.2, 0, Math.PI * 2); ctx.fill();
          ctx.font = "bold 9.5px sans-serif"; ctx.fillText("+ POI", px + 5, py + 3);
        }
      }

      // Auto Fibonacci Retracement — numbers on the FAR RIGHT side (away from candles) + soft Golden Pocket
      if (showFib && autoFib) {
        const fx0 = Math.max(0, X(Math.min(autoFib.startIdx, autoFib.endIdx)));
        const fx1 = chartW;

        const gyTop = Y(autoFib.goldenTop);
        const gyBot = Y(autoFib.goldenBot);
        if (gyBot > 0 && gyTop < chartH) {
          ctx.fillStyle = autoFib.inGoldenZone
            ? (dk ? "rgba(234,179,8,0.11)" : "rgba(234,179,8,0.10)")
            : (dk ? "rgba(234,179,8,0.05)" : "rgba(234,179,8,0.06)");
          ctx.fillRect(fx0, gyTop, Math.max(0, fx1 - fx0), Math.max(2, gyBot - gyTop));
        }

        ctx.strokeStyle = dk ? "rgba(148,163,184,0.38)" : "rgba(100,116,139,0.42)";
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(X(autoFib.startIdx), Y(autoFib.startPrice));
        ctx.lineTo(X(autoFib.endIdx), Y(autoFib.endPrice));
        ctx.stroke();
        ctx.setLineDash([]);

        for (const lv of autoFib.levels) {
          const ly = Y(lv.price);
          if (ly < 6 || ly > chartH - 6) continue;
          ctx.strokeStyle = lv.color + (lv.isGolden ? "bb" : lv.isExt ? "77" : "88");
          ctx.lineWidth = lv.isGolden ? 1.4 : 1;
          ctx.setLineDash(lv.isExt ? [5, 4] : []);
          ctx.beginPath();
          ctx.moveTo(fx0, ly);
          ctx.lineTo(fx1, ly);
          ctx.stroke();
          ctx.setLineDash([]);

          const txt = `${lv.label} (${fmtPrice(lv.price, pStep)})`;
          ctx.font = lv.isGolden ? "bold 11px ui-monospace, monospace" : "bold 10.5px ui-monospace, monospace";
          const tw = ctx.measureText(txt).width;
          const lx = Math.max(fx0 + 4, fx1 - tw - 6);
          ctx.fillStyle = dk ? "rgba(11,18,32,0.82)" : "rgba(255,255,255,0.86)";
          ctx.fillRect(lx - 3, ly - 12, tw + 6, 14);
          ctx.fillStyle = lv.color;
          ctx.fillText(txt, lx, ly - 1.5);
        }
        ctx.lineWidth = 1;
      }

      // Auto Sideways Boxes & Parallel Channels — ultra-soft background tint (under candles)
      if (showTL && activeDrawings.length) {
        for (const d of activeDrawings) {
          const sel = d.id === selectedTlId;
          if (d.kind === "box") {
            const x1 = X(d.iStart), x2 = X(d.iEnd), y1 = Y(d.top), y2 = Y(d.bot);
            ctx.fillStyle = sel ? "rgba(245,158,11,0.12)" : "rgba(245,158,11,0.05)";
            ctx.fillRect(x1, y1, Math.max(4, x2 - x1), Math.max(4, y2 - y1));
          } else if (d.kind === "channel") {
            const eI = d.endIdx + 8;
            const pEnd = d.p1 + d.slope * (eI - d.i1);
            ctx.fillStyle = d.dir === "up"
              ? (sel ? "rgba(16,185,129,0.10)" : "rgba(16,185,129,0.04)")
              : (sel ? "rgba(244,63,94,0.10)" : "rgba(244,63,94,0.04)");
            ctx.beginPath();
            ctx.moveTo(X(d.i1), Y(d.p1));
            ctx.lineTo(X(eI), Y(pEnd));
            ctx.lineTo(X(eI), Y(pEnd + d.oppDelta));
            ctx.lineTo(X(d.i1), Y(d.p1 + d.oppDelta));
            ctx.closePath();
            ctx.fill();
          }
        }
      }

      // Independent crisp TRAIL line only
      if (showTrail && trail.vals.length) {
        ctx.lineWidth = 1.6; ctx.beginPath();
        let started = false;
        for (let i = start; i <= end && i < trail.vals.length; i++) {
          if (!Number.isFinite(trail.vals[i])) continue;
          const x = X(i), y = Y(trail.vals[i]), col = trail.dir[i] === "bull" ? "#16a34a" : "#dc2626";
          if (!started) { ctx.strokeStyle = col; ctx.moveTo(x - barW / 2, y); ctx.lineTo(x + barW / 2, y); started = true; }
          else {
            if (trail.dir[i] !== trail.dir[i - 1]) { ctx.stroke(); ctx.beginPath(); ctx.strokeStyle = col; ctx.moveTo(x - barW / 2, Y(trail.vals[i - 1])); ctx.lineTo(x - barW / 2, y); }
            ctx.lineTo(x - barW / 2, y); ctx.lineTo(x + barW / 2, y);
          }
        }
        ctx.stroke();
        ctx.lineWidth = 1;
      }

      // ENTRY / SL / T1 / T2 / T3 pills (auto-shifts left if a Fib label is at the same Y height)
      if (showNova && plan && plan.startIdx <= end) {
        const rx0 = Math.max(0, X(Math.max(plan.startIdx, start)));
        const levels = [
          { price: plan.base, label: `ENTRY: ${fmtPrice(plan.base, pStep)}`, color: "#2563eb", dash: [4, 3] },
          { price: plan.risk, label: `SL: ${fmtPrice(plan.risk, pStep)}`, color: "#dc2626", dash: [4, 3] },
          { price: plan.z1, label: `T1: ${fmtPrice(plan.z1, pStep)}`, color: "#16a34a", dash: [] as number[] },
          { price: plan.z2, label: `T2: ${fmtPrice(plan.z2, pStep)}`, color: "#16a34a", dash: [] as number[] },
          { price: plan.z3, label: `T3: ${fmtPrice(plan.z3, pStep)}`, color: "#15803d", dash: [] as number[] },
        ];
        for (const lv of levels) {
          const ly = Y(lv.price);
          if (ly < 4 || ly > chartH - 4) continue;
          ctx.strokeStyle = lv.color; ctx.lineWidth = 1.3; ctx.setLineDash(lv.dash);
          ctx.beginPath(); ctx.moveTo(rx0, ly); ctx.lineTo(chartW, ly); ctx.stroke(); ctx.setLineDash([]);
          ctx.fillStyle = lv.color; ctx.beginPath(); ctx.arc(chartW - 4, ly, 3.2, 0, Math.PI * 2); ctx.fill();
          ctx.font = "bold 11.5px ui-monospace, monospace";
          const tw = ctx.measureText(lv.label).width + 14;
          const nearFib = Boolean(showFib && autoFib && autoFib.levels.some((fl) => Math.abs(Y(fl.price) - ly) < 16));
          const rightPad = nearFib ? 116 : 10;
          const bx = Math.max(rx0 + 4, chartW - tw - rightPad);
          drawRoundedRect(ctx, bx, ly - 10.5, tw, 21, 5); ctx.fill();
          ctx.fillStyle = "#ffffff"; ctx.fillText(lv.label, bx + 7, ly + 4);
        }
        ctx.lineWidth = 1;
      }

      for (const po of indOuts) {
        if (po.pane) continue;
        if (po.out.fill) fillBetween(po.out.fill.a, po.out.fill.b, Y, po.out.fill.color);
        for (const l of po.out.lines) strokeSeries(l.v, Y, l.color, l.w || 1.5, l.dash);
      }

      if (chartType === "line" || chartType === "area") {
        const i0 = Math.max(0, start - 1), i1 = Math.min(n - 1, end + 1);
        ctx.beginPath();
        for (let i = i0; i <= i1; i++) (i === i0 ? ctx.moveTo : ctx.lineTo).call(ctx, X(i), Y(candles[i].c));
        if (chartType === "area") {
          ctx.save(); ctx.lineTo(X(i1), chartH); ctx.lineTo(X(i0), chartH); ctx.closePath();
          const gr = ctx.createLinearGradient(0, 0, 0, chartH);
          gr.addColorStop(0, "rgba(37,99,235,0.28)"); gr.addColorStop(1, "rgba(37,99,235,0.02)");
          ctx.fillStyle = gr; ctx.fill(); ctx.restore();
          ctx.beginPath();
          for (let i = i0; i <= i1; i++) (i === i0 ? ctx.moveTo : ctx.lineTo).call(ctx, X(i), Y(candles[i].c));
        }
        ctx.strokeStyle = "#2563eb"; ctx.lineWidth = 1.8; ctx.lineJoin = "round"; ctx.stroke(); ctx.lineWidth = 1;
      } else {
        const bodyW = Math.max(1, Math.round(barW * 0.72));
        ctx.lineWidth = 1;
        for (let i = start; i <= end; i++) {
          const k = rc[i]; if (!k) continue;
          const xc = Math.round(X(i)), isUp = k.c >= k.o;
          ctx.strokeStyle = isUp ? "#16a34a" : "#ef4444"; ctx.fillStyle = isUp ? "#22c55e" : "#f87171";
          ctx.beginPath(); ctx.moveTo(xc + 0.5, Math.round(Y(k.h))); ctx.lineTo(xc + 0.5, Math.round(Y(k.l))); ctx.stroke();
          const bt = Math.round(Y(Math.max(k.o, k.c))), bb = Math.round(Y(Math.min(k.o, k.c)));
          ctx.fillRect(xc - Math.floor(bodyW / 2), bt, bodyW, Math.max(1, bb - bt));
        }
      }

      // Auto Trendlines, Key S/R, Parallel Channels & Sideways Box borders (labels centered so they never overlap ★ BUY/SELL)
      if (showTL && activeDrawings.length) {
        for (const d of activeDrawings) {
          const sel = d.id === selectedTlId;
          const pinTag = d.pinned ? "📌 " : "";
          if (d.kind === "box") {
            const x1 = X(d.iStart), x2 = X(d.iEnd), xExt = X(d.iEnd + 4);
            const y1 = Y(d.top), y2 = Y(d.bot);
            const col = sel ? "#fbbf24" : "#f59e0b";
            ctx.strokeStyle = col; ctx.lineWidth = sel ? 2.4 : 1.7; ctx.setLineDash([]);
            ctx.strokeRect(x1, y1, Math.max(4, x2 - x1), Math.max(4, y2 - y1));
            ctx.setLineDash([4, 3]);
            ctx.beginPath(); ctx.moveTo(x2, y1); ctx.lineTo(xExt, y1); ctx.moveTo(x2, y2); ctx.lineTo(xExt, y2); ctx.stroke();
            ctx.setLineDash([]);
            for (const tp of d.touches) {
              ctx.fillStyle = col; ctx.beginPath(); ctx.arc(X(tp.idx), Y(tp.price), sel ? 4.2 : 3.2, 0, Math.PI * 2); ctx.fill();
            }
            if (sel) {
              ctx.fillStyle = "#ffffff"; ctx.strokeStyle = col; ctx.lineWidth = 1.5;
              for (const [hx, hy] of [[x1, y1], [x2, y1], [x1, y2], [x2, y2]]) {
                ctx.beginPath(); ctx.arc(hx, hy, 4.4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
              }
            }
            drawPill(ctx, `${pinTag}${d.label}`, Math.max(66, Math.min(chartW - 66, (x1 + x2) / 2)), Math.max(14, y1 - 12), "#d97706", "#fff", "bold 10.5px sans-serif", 7, 18);
            if (d.breakout) {
              const bx = X(d.breakout.idx), by = Y(d.breakout.price);
              drawPill(ctx, d.breakout.dir === "up" ? "BOX BREAKOUT ↑" : "BOX BREAKDOWN ↓", Math.min(chartW - 64, bx), d.breakout.dir === "up" ? Math.max(16, by - 18) : Math.min(chartH - 16, by + 18), d.breakout.dir === "up" ? "#059669" : "#dc2626", "#fff", "bold 10.5px sans-serif", 7, 18);
            }
          } else if (d.kind === "channel") {
            const eI = d.endIdx, extI = d.endIdx + 8, midI = Math.floor((d.i1 + eI) / 2);
            const pEnd = d.p1 + d.slope * (eI - d.i1);
            const pExt = d.p1 + d.slope * (extI - d.i1);
            const pMid = d.p1 + d.slope * (midI - d.i1);
            const col = d.dir === "up" ? (sel ? "#34d399" : "#10b981") : (sel ? "#fb7185" : "#f43f5e");
            ctx.strokeStyle = col; ctx.lineWidth = sel ? 2.6 : 1.9; ctx.setLineDash([]);
            ctx.beginPath();
            ctx.moveTo(X(d.i1), Y(d.p1)); ctx.lineTo(X(eI), Y(pEnd));
            ctx.moveTo(X(d.i1), Y(d.p1 + d.oppDelta)); ctx.lineTo(X(eI), Y(pEnd + d.oppDelta));
            ctx.stroke();
            ctx.setLineDash([5, 4]); ctx.lineWidth = sel ? 2 : 1.4;
            ctx.beginPath();
            ctx.moveTo(X(eI), Y(pEnd)); ctx.lineTo(X(extI), Y(pExt));
            ctx.moveTo(X(eI), Y(pEnd + d.oppDelta)); ctx.lineTo(X(extI), Y(pExt + d.oppDelta));
            ctx.stroke();
            ctx.strokeStyle = d.dir === "up" ? "rgba(16,185,129,0.40)" : "rgba(244,63,94,0.40)";
            ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
            ctx.beginPath(); ctx.moveTo(X(d.i1), Y(d.p1 + d.oppDelta / 2)); ctx.lineTo(X(extI), Y(pExt + d.oppDelta / 2)); ctx.stroke();
            ctx.setLineDash([]);
            for (const tp of d.touches) {
              ctx.fillStyle = col; ctx.beginPath(); ctx.arc(X(tp.idx), Y(tp.price), sel ? 4.2 : 3.2, 0, Math.PI * 2); ctx.fill();
            }
            if (sel) {
              ctx.fillStyle = "#ffffff"; ctx.strokeStyle = col; ctx.lineWidth = 1.5;
              for (const [hx, hy] of [[X(d.i1), Y(d.p1)], [X(eI), Y(pEnd)], [X(d.i1), Y(d.p1 + d.oppDelta)], [X(eI), Y(pEnd + d.oppDelta)]]) {
                ctx.beginPath(); ctx.arc(hx, hy, 4.4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
              }
            }
            const topMid = Math.max(pMid, pMid + d.oppDelta);
            drawPill(ctx, `${pinTag}${d.label}`, Math.max(72, Math.min(chartW - 140, X(midI))), Math.max(15, Y(topMid) - 13), d.dir === "up" ? "#059669" : "#e11d48", "#fff", "bold 10.5px sans-serif", 7, 18);
            if (d.breakout) {
              const bx = X(d.breakout.idx), by = Y(d.breakout.price);
              drawPill(ctx, d.breakout.dir === "up" ? "CH BREAKOUT ↑" : "CH BREAKDOWN ↓", Math.min(chartW - 64, bx), d.breakout.dir === "up" ? Math.max(16, by - 18) : Math.min(chartH - 16, by + 18), d.breakout.dir === "up" ? "#059669" : "#dc2626", "#fff", "bold 10.5px sans-serif", 7, 18);
            }
          } else {
            const eI = d.endIdx, extI = d.endIdx + 8, midI = Math.floor((d.i1 + eI) / 2);
            const pEnd = d.p1 + d.slope * (eI - d.i1);
            const pExt = d.p1 + d.slope * (extI - d.i1);
            const pMid = d.p1 + d.slope * (midI - d.i1);
            const isSup = d.role === "support";
            const isHoriz = Math.abs(d.slope) < 1e-9;
            const col = isHoriz
              ? (isSup ? (sel ? "#22d3ee" : "#0891b2") : (sel ? "#fb923c" : "#ea580c"))
              : (isSup ? (sel ? "#34d399" : "#10b981") : (sel ? "#fb7185" : "#f43f5e"));
            ctx.strokeStyle = col; ctx.lineWidth = sel ? 2.8 : isHoriz ? 1.7 : 2;
            ctx.setLineDash(isHoriz ? [6, 3] : []);
            ctx.beginPath(); ctx.moveTo(X(d.i1), Y(d.p1)); ctx.lineTo(X(eI), Y(pEnd)); ctx.stroke();
            ctx.setLineDash([4, 4]); ctx.lineWidth = sel ? 2 : 1.4;
            ctx.beginPath(); ctx.moveTo(X(eI), Y(pEnd)); ctx.lineTo(X(extI), Y(pExt)); ctx.stroke();
            ctx.setLineDash([]);
            for (const tp of d.touches) {
              ctx.fillStyle = col; ctx.beginPath(); ctx.arc(X(tp.idx), Y(tp.price), sel ? 4.2 : 3.2, 0, Math.PI * 2); ctx.fill();
            }
            if (sel) {
              ctx.fillStyle = "#ffffff"; ctx.strokeStyle = col; ctx.lineWidth = 1.5;
              for (const [hx, hy] of [[X(d.i1), Y(d.p1)], [X(d.i2), Y(d.p2)], [X(eI), Y(pEnd)]]) {
                ctx.beginPath(); ctx.arc(hx, hy, 4.4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
              }
            }
            drawPill(ctx, `${pinTag}${d.label}`, Math.max(64, Math.min(chartW - 140, X(midI))), isSup ? Math.min(chartH - 15, Y(pMid) + 14) : Math.max(15, Y(pMid) - 14), col, "#fff", "bold 10.5px sans-serif", 7, 18);
            if (d.breakout) {
              const bx = X(d.breakout.idx), by = Y(d.breakout.price);
              drawPill(ctx, d.breakout.dir === "up" ? "TL BREAKOUT ↑" : "TL BREAKDOWN ↓", Math.min(chartW - 64, bx), d.breakout.dir === "up" ? Math.max(16, by - 18) : Math.min(chartH - 16, by + 18), d.breakout.dir === "up" ? "#059669" : "#dc2626", "#fff", "bold 10.5px sans-serif", 7, 18);
            }
          }
        }
        ctx.lineWidth = 1;
      }

      if (showNova) {
        for (const s of structs) {
          if (s.idx < start || s.idx > end) continue;
          const x = X(s.idx);
          if (s.kind === "BOS" || s.kind === "CHoCH") {
            const ly = Y(s.level ?? s.price), x0 = s.fromIdx != null ? Math.max(0, X(s.fromIdx)) : Math.max(0, x - barW * 6);
            ctx.strokeStyle = s.bull ? "rgba(22,163,74,0.65)" : "rgba(220,38,38,0.65)"; ctx.setLineDash([3, 3]);
            ctx.beginPath(); ctx.moveTo(x0, ly); ctx.lineTo(x, ly); ctx.stroke(); ctx.setLineDash([]);
            ctx.font = "bold 9px sans-serif"; ctx.fillStyle = s.bull ? "#16a34a" : "#dc2626"; ctx.textAlign = "center";
            ctx.fillText(s.kind, (x0 + x) / 2, s.bull ? ly - 4 : ly + 11); ctx.textAlign = "left";
          } else {
            const y = Y(s.price);
            drawPill(ctx, s.kind, x, s.kind === "HH" || s.kind === "LH" ? y - 10 : y + 10, s.bull ? "rgba(22,163,74,0.8)" : "rgba(220,38,38,0.8)", "#fff", "bold 8.5px sans-serif", 4, 13);
          }
        }
        for (const pt of patterns) {
          if (pt.idx < start || pt.idx > end) continue;
          ctx.font = "bold 9.5px sans-serif"; ctx.fillStyle = pt.bull ? "#0284c7" : "#b91c1c"; ctx.textAlign = "center";
          ctx.fillText(pt.label, X(pt.idx), pt.bull ? Y(pt.price) + 22 : Y(pt.price) - 20); ctx.textAlign = "left";
        }

        // Glowing ★ BUY / ★ SELL pills right next to the trigger candle
        for (const sig of signals) {
          if (sig.idx < start || sig.idx > end) continue;
          const x = X(sig.idx), y = Y(sig.price);
          const isBuy = sig.side === "BUY";
          const isAPlus = sig.grade === "A+";
          const ay = isBuy ? Math.min(chartH - 22, y + 6) : Math.max(22, y - 6);
          const py = isBuy ? Math.min(chartH - 14, ay + 21) : Math.max(14, ay - 21);

          ctx.save();
          ctx.shadowColor = isBuy ? "rgba(16,185,129,0.95)" : "rgba(244,63,94,0.95)";
          ctx.shadowBlur = isAPlus ? 15 : 8;

          ctx.fillStyle = isBuy ? "#10b981" : "#f43f5e";
          ctx.beginPath();
          if (isBuy) { ctx.moveTo(x, ay); ctx.lineTo(x - 6, ay + 9); ctx.lineTo(x + 6, ay + 9); }
          else { ctx.moveTo(x, ay); ctx.lineTo(x - 6, ay - 9); ctx.lineTo(x + 6, ay - 9); }
          ctx.closePath();
          ctx.fill();

          const font = isAPlus ? "bold 12px sans-serif" : "bold 11px sans-serif";
          ctx.font = font;
          const padX = isAPlus ? 10 : 8;
          const ph = isAPlus ? 22 : 19;
          const pw = ctx.measureText(sig.kind).width + padX * 2;
          const px = Math.max(4, Math.min(chartW - pw - 4, x - pw / 2));
          ctx.fillStyle = isBuy ? "#059669" : "#e11d48";
          drawRoundedRect(ctx, px, py - ph / 2, pw, ph, 6);
          ctx.fill();

          if (isAPlus) {
            ctx.strokeStyle = "#fde047";
            ctx.lineWidth = 1.6;
            ctx.stroke();
          }
          ctx.shadowBlur = 0;
          ctx.fillStyle = "#ffffff";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(sig.kind, px + pw / 2, py + 0.5);
          ctx.restore();
        }
      }

      if (ltp > 0) {
        const y = Y(ltp);
        if (y > 4 && y < chartH - 4) {
          const up = trail.dir[trail.dir.length - 1] === "bull";
          ctx.strokeStyle = up ? "rgba(15,118,110,0.45)" : "rgba(185,28,28,0.45)"; ctx.setLineDash([5, 4]);
          ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(chartW, y); ctx.stroke(); ctx.setLineDash([]);
          ctx.fillStyle = up ? "#0f766e" : "#dc2626"; ctx.fillRect(chartW + 1, y - 11, priceW - 2, 22);
          ctx.fillStyle = "#fff"; ctx.font = "bold 11.5px monospace"; ctx.textAlign = "right";
          ctx.fillText(fmtPrice(ltp, pStep), chartW + priceW - 8, y + 4); ctx.textAlign = "left";
          const tfSecC = TF_SEC[series.tf];
          if (tfSecC && n) {
            const nowS = Date.now() / 1000, bs = bucketStart(nowS, series.tf), sc = bucketStart(nowS, "D") + 15 * 3600 + 30 * 60;
            const lastT = candles[n - 1].t > 1e12 ? candles[n - 1].t / 1000 : candles[n - 1].t;
            const rem = Math.floor(Math.min(bs + tfSecC, sc) - nowS);
            if (rem > 0 && nowS < sc && bucketStart(lastT, series.tf) === bs) {
              const hh = Math.floor(rem / 3600), mm = Math.floor((rem % 3600) / 60), ss = rem % 60;
              const txt = hh > 0 ? `${hh}:${p2(mm)}:${p2(ss)}` : `${p2(mm)}:${p2(ss)}`;
              const by = y + 29 <= chartH ? y + 13 : y - 29;
              ctx.fillStyle = "#334155"; ctx.fillRect(chartW + 1, by, priceW - 2, 16);
              ctx.fillStyle = "#fff"; ctx.font = "bold 10px monospace"; ctx.textAlign = "center";
              ctx.fillText(txt, chartW + priceW / 2, by + 12); ctx.textAlign = "left";
            }
          }
        }
      }
      ctx.restore();

      panes.forEach((po, idx) => {
        const y0 = mainH + idx * paneH, out = po.out;
        ctx.save(); ctx.beginPath(); ctx.rect(0, y0, W, paneH); ctx.clip();
        ctx.fillStyle = TH.bg; ctx.fillRect(0, y0, W, paneH);
        ctx.strokeStyle = TH.axisLine; ctx.beginPath(); ctx.moveTo(0, y0 + 0.5); ctx.lineTo(W, y0 + 0.5); ctx.stroke();
        ctx.strokeStyle = TH.paneSep; ctx.beginPath(); ctx.moveTo(chartW + 0.5, y0); ctx.lineTo(chartW + 0.5, y0 + paneH); ctx.stroke();
        let lo = Infinity, hi = -Infinity;
        for (let i = start; i <= end; i++) {
          for (const l of out.lines) if (Number.isFinite(l.v[i])) { lo = Math.min(lo, l.v[i]); hi = Math.max(hi, l.v[i]); }
          if (out.hist && Number.isFinite(out.hist.v[i])) { lo = Math.min(lo, out.hist.v[i]); hi = Math.max(hi, out.hist.v[i]); }
        }
        if (out.hist) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
        if (out.range) { lo = out.range[0]; hi = out.range[1]; }
        else if (hi > lo) { const pd = (hi - lo) * 0.08; lo -= out.hist?.mode === "candle" ? 0 : pd; hi += pd; }
        if (!(hi > lo)) { lo = Number.isFinite(lo) ? lo - 1 : 0; hi = Number.isFinite(hi) ? hi + 1 : 1; }
        const top = y0 + 8, bot = y0 + paneH - 5, Yp = (v: number) => bot - ((v - lo) / (hi - lo)) * (bot - top);
        if (out.hist) {
          const h = out.hist, base = Yp(0), bw = Math.max(1, Math.round(barW * 0.7));
          for (let i = start; i <= end; i++) {
            const v = h.v[i]; if (!Number.isFinite(v)) continue;
            ctx.fillStyle = (h.mode === "candle" ? candles[i].c >= candles[i].o : v >= 0) ? h.up : h.down;
            ctx.fillRect(Math.round(X(i)) - Math.floor(bw / 2), Math.min(Yp(v), base), bw, Math.max(1, Math.abs(base - Yp(v))));
          }
        }
        for (const l of out.lines) strokeSeries(l.v, Yp, l.color, l.w || 1.4, l.dash);
        ctx.fillStyle = TH.axisTxt; ctx.font = "10.5px ui-monospace, monospace";
        for (const v of [hi, (hi + lo) / 2, lo]) ctx.fillText(fmtNum(v), chartW + 6, Math.max(y0 + 11, Math.min(y0 + paneH - 3, Yp(v) + 3)));
        ctx.restore();
      });

      const ay = H - AXIS_H;
      ctx.fillStyle = TH.bg; ctx.fillRect(0, ay, W, AXIS_H);
      ctx.strokeStyle = TH.axisLine; ctx.beginPath(); ctx.moveTo(0, ay + 0.5); ctx.lineTo(W, ay + 0.5); ctx.stroke();
      ctx.fillStyle = TH.axisTxt; ctx.textAlign = "center";
      for (const tk of ticks) {
        const tx = Math.round(X(tk.i)) + 0.5;
        if (tx < 16 || tx > chartW - 16) continue;
        ctx.strokeStyle = TH.axisLine; ctx.beginPath(); ctx.moveTo(tx, ay); ctx.lineTo(tx, ay + 4); ctx.stroke();
        ctx.font = tk.day ? "bold 11px ui-monospace, monospace" : "11px ui-monospace, monospace"; ctx.fillText(tk.text, tx, ay + 16);
      }
      ctx.font = "bold 10px ui-monospace, monospace"; ctx.fillText("IST", chartW + priceW / 2, ay + 15); ctx.textAlign = "left";

      if (cross && cross.x < chartW) {
        const idx = Math.max(0, Math.min(n - 1, Math.round(rightIdx + 0.5 - (chartW - cross.x) / barW)));
        const k = candles[idx];
        if (k) {
          const cx = Math.round(X(idx)) + 0.5, cy = Math.max(0, Math.min(H, cross.y));
          ctx.strokeStyle = TH.crossLine; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, H); ctx.moveTo(0, cy); ctx.lineTo(chartW, cy); ctx.stroke(); ctx.setLineDash([]);
          if (cy <= chartH) {
            ctx.fillStyle = TH.tagBg; ctx.fillRect(chartW + 1, cy - 11, priceW - 2, 22);
            ctx.fillStyle = "#fff"; ctx.font = "bold 11px monospace"; ctx.textAlign = "right";
            ctx.fillText(fmtPrice(maxP - (cy / chartH) * (maxP - minP), pStep), chartW + priceW - 8, cy + 4);
          }
          const tl = series.tf === "D" || series.tf === "W" || series.tf === "M" ? fmtDay(k.t) : `${fmtDay(k.t)} ${fmtHM(k.t)}`;
          ctx.font = "bold 10.5px monospace"; const tw = ctx.measureText(tl).width + 10, tx = Math.max(2, Math.min(chartW - tw - 2, cx - tw / 2));
          ctx.fillStyle = TH.tagBg; ctx.fillRect(tx, H - 20, tw, 17); ctx.fillStyle = "#fff"; ctx.textAlign = "left"; ctx.fillText(tl, tx + 5, H - 8);
        }
      }

      const k = candles[legIdx >= 0 ? legIdx : n - 1];
      if (k) {
        const chg = k.o ? ((k.c - k.o) / k.o) * 100 : 0;
        const txt = `O ${fmtPrice(k.o, pStep)}  H ${fmtPrice(k.h, pStep)}  L ${fmtPrice(k.l, pStep)}  C ${fmtPrice(k.c, pStep)}  ${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%`;
        ctx.font = "bold 11px monospace"; ctx.fillStyle = TH.stripBg; ctx.fillRect(4, 4, Math.min(ctx.measureText(txt).width + 12, chartW - 8), 19);
        ctx.fillStyle = k.c >= k.o ? TH.stripUp : TH.stripDn; ctx.fillText(txt, 10, 17);
      }
    } catch (err: any) {
      ctx.fillStyle = "#ef4444"; ctx.font = "12px monospace"; ctx.fillText(`Draw error: ${err?.message || err}`, 16, 40);
    }
  };
  drawRef.current = drawNow;
  useEffect(() => {
    scheduleDraw();
  }, [series, chartType, theme, showTL, showFib, autoFib, activeDrawings, selectedTlId, showNova, showPOI, showTrail, showHUD, indOuts, size, loading, error, ltp, isManualY, scheduleDraw]);
  useEffect(() => { if (!TF_SEC[series.tf]) return undefined; const id = window.setInterval(() => scheduleDraw(), 1000); return () => window.clearInterval(id); }, [series.tf, scheduleDraw]);

  useEffect(() => {
    if (!selectedTlId) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select")) return;
      if (e.key === "Escape") {
        setSelectedTlId(null);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        setTlStore(hideAutoDrawing(symbol, timeframe, selectedTlId));
        setSelectedTlId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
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
      const v = viewRef.current, chartW = chartWOf();
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.ctrlKey) { commitView({ ...v, off: v.off + e.deltaX / v.barW }); return; }
      const mx = Math.min(chartW, Math.max(0, e.clientX - cv.getBoundingClientRect().left));
      const barW = Math.max(MIN_BAR, Math.min(MAX_BAR, v.barW * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))));
      const anchor = n - 1 + v.off + 0.5 - (chartW - mx) / v.barW;
      commitView({ barW, off: anchor - 0.5 + (chartW - mx) / barW - (n - 1) });
    };
    cv.addEventListener("wheel", onWheel, { passive: false });
    return () => cv.removeEventListener("wheel", onWheel);
  }, [commitView, chartWOf]);

  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const g = useRef({
    mode: "none" as "none" | "pan" | "pinch" | "yzoom" | "resize",
    panAxis: "none" as "none" | "x" | "xy",
    startRange: { min: 0, max: 1 } as PriceRange,
    startInMain: true, startPane: 0, startX: 0, startY: 0, startOff: 0, startBarW: 7, d0: 1, anchor: 0, moved: false, lastX: 0, lastT: 0, vel: 0,
  });
  const inertia = useRef(0);
  const stopInertia = () => { if (inertia.current) cancelAnimationFrame(inertia.current); inertia.current = 0; };
  useEffect(() => () => { stopInertia(); if (rafRef.current) cancelAnimationFrame(rafRef.current); if (syncTimer.current) clearTimeout(syncTimer.current); }, []);

  const runInertia = (v0: number) => {
    let v = v0, last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(32, now - last); last = now;
      const cur = viewRef.current, want = cur.off + v * dt;
      commitView({ ...cur, off: want });
      v *= Math.pow(0.94, dt / 16);
      if (Math.abs(v) > 0.0012 && Math.abs(viewRef.current.off - want) < 0.001) inertia.current = requestAnimationFrame(step);
      else inertia.current = 0;
    };
    inertia.current = requestAnimationFrame(step);
  };

  const geomOf = () => {
    const H = (canvasRef.current?.clientHeight || 0) - AXIS_H, nP = indOuts.filter((x) => x.pane).length;
    return { H, nP, ...layoutOf(H, nP, paneTotalRef.current) };
  };
  const localPt = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!seriesRef.current.list.length) return;
    stopInertia();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    const p = localPt(e);
    ptrs.current.set(e.pointerId, p);
    const v = viewRef.current, st = g.current, chartW = chartWOf();
    if (ptrs.current.size === 1) {
      const gm = geomOf();
      st.startX = e.clientX; st.startY = p.y; st.panAxis = "none";
      if (gm.nP > 0 && Math.abs(p.y - gm.mainH) <= 14) { st.mode = "resize"; st.startPane = gm.H - gm.mainH; st.moved = true; updateCross(null); return; }
      st.startRange = manualRangeRef.current ? { ...manualRangeRef.current } : { min: currentRangeRef.current.min, max: currentRangeRef.current.max };
      st.startInMain = p.y < gm.mainH; st.startOff = v.off; st.moved = false; st.lastX = e.clientX; st.lastT = performance.now(); st.vel = 0;
      if (p.x > chartW) { st.mode = "yzoom"; updateCross(null); } else st.mode = "pan";
    } else if (ptrs.current.size === 2) {
      const [a, b] = Array.from(ptrs.current.values()), n = seriesRef.current.list.length, mx = Math.min(chartW, (a.x + b.x) / 2);
      st.mode = "pinch"; st.d0 = Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)); st.startBarW = v.barW;
      st.anchor = n - 1 + v.off + 0.5 - (chartW - mx) / v.barW; st.moved = true; updateCross(null);
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = localPt(e), st = g.current;
    if (!ptrs.current.has(e.pointerId)) {
      if (e.pointerType === "mouse" && ptrs.current.size === 0) {
        updateCross(p);
        const gm = geomOf(), chartW = chartWOf();
        (e.currentTarget as HTMLCanvasElement).style.cursor = gm.nP > 0 && Math.abs(p.y - gm.mainH) <= 14 ? "row-resize" : p.x > chartW ? "ns-resize" : "";
      }
      return;
    }
    ptrs.current.set(e.pointerId, p);
    const n = seriesRef.current.list.length;
    if (!n) return;
    const v = viewRef.current;
    if (st.mode === "resize") {
      const gm = geomOf();
      paneTotalRef.current = Math.max(48 * gm.nP, Math.min(gm.H * 0.75, st.startPane - (p.y - st.startY)));
      scheduleDraw();
    } else if (st.mode === "yzoom") {
      const factor = Math.max(0.1, Math.min(10, Math.exp((p.y - st.startY) / 160)));
      const mid = (st.startRange.min + st.startRange.max) / 2, half = ((st.startRange.max - st.startRange.min) / 2) * factor;
      manualRangeRef.current = { min: mid - half, max: mid + half };
      if (!isManualY) setIsManualY(true);
      scheduleDraw();
    } else if (st.mode === "pinch" && ptrs.current.size >= 2) {
      const [a, b] = Array.from(ptrs.current.values()), d = Math.hypot(a.x - b.x, a.y - b.y), chartW = chartWOf(), mx = Math.min(chartW, (a.x + b.x) / 2);
      const barW = Math.max(MIN_BAR, Math.min(MAX_BAR, (st.startBarW * d) / st.d0));
      commitView({ barW, off: st.anchor - 0.5 + (chartW - mx) / barW - (n - 1) });
    } else if (st.mode === "pan") {
      const dx = e.clientX - st.startX, dy = p.y - st.startY;
      if (!st.moved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) { st.moved = true; updateCross(null); }
      if (st.moved) {
        if (st.panAxis === "none" && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
          st.panAxis = manualRangeRef.current ? (Math.abs(dx) >= Math.abs(dy) * 1.5 ? "x" : "xy") : (Math.abs(dy) > Math.abs(dx) * 1.4 ? "xy" : "x");
        }
        commitView({ ...v, off: st.startOff - dx / v.barW });
        if (st.startInMain && st.panAxis === "xy") {
          const shift = (dy / Math.max(1, currentRangeRef.current.chartH)) * (st.startRange.max - st.startRange.min);
          manualRangeRef.current = { min: st.startRange.min + shift, max: st.startRange.max + shift };
          if (!isManualY) setIsManualY(true);
          scheduleDraw();
        }
        const now = performance.now(), dt = now - st.lastT;
        if (dt > 0) st.vel = st.vel * 0.7 + (-(e.clientX - st.lastX) / v.barW / dt) * 0.3;
        st.lastX = e.clientX; st.lastT = now;
      }
    }
  };

  const endPointer = (e: React.PointerEvent<HTMLCanvasElement>, cancelled = false) => {
    const p = localPt(e);
    ptrs.current.delete(e.pointerId);
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
    const st = g.current;
    if (ptrs.current.size === 0) {
      if (st.mode === "pan" && !cancelled) {
        if (st.moved) {
          if (performance.now() - st.lastT < 90 && Math.abs(st.vel) > 0.003) runInertia(st.vel);
        } else {
          let hit: AutoDrawing | null = null;
          const n = seriesRef.current.list.length;
          const chartW = chartWOf();
          const { min: minP, max: maxP, chartH } = currentRangeRef.current;
          if (showTLRef.current && activeDrawingsRef.current.length && n > 0 && chartW > 0 && maxP > minP && chartH > 0 && p.x < chartW && p.y <= chartH) {
            const v = viewRef.current;
            const { rightIdx } = windowOf(v, n, chartW);
            const X = (i: number) => chartW - (rightIdx - i + 0.5) * v.barW;
            const Y = (pr: number) => ((maxP - pr) / (maxP - minP)) * chartH;
            hit = hitTestAutoDrawing(activeDrawingsRef.current, p.x, p.y, X, Y, 8, e.pointerType === "mouse" ? 11 : 18);
          }
          if (hit) {
            setSelectedTlId(hit.id);
            if (e.pointerType !== "mouse") updateCross(null);
          } else {
            setSelectedTlId(null);
            if (e.pointerType !== "mouse") updateCross(p);
          }
        }
      }
      st.mode = "none"; st.panAxis = "none";
    } else if (ptrs.current.size === 1) { st.mode = "none"; st.panAxis = "none"; }
  };

  const resetY = () => { manualRangeRef.current = null; setIsManualY(false); scheduleDraw(); };
  const resetView = () => { manualRangeRef.current = null; setIsManualY(false); commitView({ barW: defaultBarW(chartWOf()), off: 4 }); updateCross(null); };
  const reloadChart = () => {
    const src = srcOf(timeframe);
    rawCache.current.delete(`${instrumentKey}|${src}`);
    viewInit.current = false;
    manualRangeRef.current = null;
    setIsManualY(false);
    setSelectedTlId(null);
    setNonce((x) => x + 1);
  };
  const pickRange = (r: (typeof RANGES)[number]) => { setActiveRange(r.k); rangeReq.current = { k: r.k, span: r.span }; depthOverride.current = r.days; resetY(); if (r.tf === timeframe) setNonce((x) => x + 1); else setTimeframe(r.tf); };
  const pickTf = (tf: string) => { setActiveRange(null); resetY(); setTimeframe(tf); };

  const addBuiltin = (t: IndType) => {
    const params: Record<string, number> = {};
    t.params.forEach((p) => (params[p.key] = p.def));
    setInds((p) => [...p, { uid: newUid(), type: t.id, params, color: PALETTE[inds.length % PALETTE.length], visible: true }]);
  };
  const patchInd = (uid: string, patch: Partial<IndInst>) => setInds((p) => p.map((x) => (x.uid === uid ? { ...x, ...patch } : x)));
  const removeInd = (uid: string) => {
    setInds((p) => p.filter((x) => x.uid !== uid));
    if (editUid === uid) setEditUid(null);
    if (cEditUid === uid) { setCEditUid(null); setCName(""); setCFormula(""); }
  };
  const saveCustom = () => {
    const f = cFormula.trim();
    if (!f) { setCErr("Formula likho"); return; }
    const probe: Candle[] = candles.length ? candles.slice(-300) : Array.from({ length: 60 }, (_, i) => ({ t: i, o: 100 + i, h: 102 + i, l: 99 + i, c: 101 + i, v: 1000 }));
    const r = runFormula(f, probe);
    if (r.error) { setCErr(r.error); return; }
    setCErr("");
    if (cEditUid) patchInd(cEditUid, { formula: f, title: cName.trim() || "Custom", pane: cPane });
    else setInds((p) => [...p, { uid: newUid(), type: "CUSTOM", params: {}, color: PALETTE[p.length % PALETTE.length], visible: true, title: cName.trim() || "Custom", formula: f, pane: cPane }]);
    setCEditUid(null); setCName(""); setCFormula(""); setCPane(false);
  };
  const legendValue = (o: IndOut | undefined) => {
    if (!o || legIdx < 0) return [] as { text: string; color: string }[];
    const vals = o.lines.slice(0, 3).map((l) => ({ text: fmtNum(l.v[legIdx]), color: l.color }));
    if (o.hist && vals.length < 3 && Number.isFinite(o.hist.v[legIdx])) vals.push({ text: fmtNum(o.hist.v[legIdx]), color: "#64748b" });
    return vals;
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
        onPointerLeave={(e) => { if (e.pointerType === "mouse" && ptrs.current.size === 0) updateCross(null); }}
        onDoubleClick={(e) => {
          const r = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
          if (e.clientX - r.left > chartWOf()) resetY(); else resetView();
        }}
      />

      {/* Selected Auto Trendline / Channel / Sideways Box floating action bar */}
      {showTL && selectedDrawing && (
        <div className="absolute right-24 top-2 z-20 flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/95 px-2.5 py-1 text-[11px] font-bold text-white shadow-xl backdrop-blur-sm">
          <span
            className={`h-2 w-2 rounded-full ${
              selectedDrawing.kind === "box"
                ? "bg-amber-400"
                : selectedDrawing.kind === "channel"
                  ? selectedDrawing.dir === "up" ? "bg-emerald-400" : "bg-rose-400"
                  : selectedDrawing.role === "support" ? "bg-emerald-400" : "bg-rose-400"
            }`}
          />
          <span className="max-w-[140px] truncate">{selectedDrawing.label}</span>
          <button
            type="button"
            onClick={() => setTlStore(togglePinAutoDrawing(symbol, timeframe, selectedDrawing))}
            className={`rounded px-2 py-0.5 text-[10px] font-bold transition-colors ${
              selectedDrawing.pinned
                ? "bg-amber-500 text-slate-950"
                : "bg-slate-800 text-slate-200 hover:bg-slate-700"
            }`}
            title={selectedDrawing.pinned ? "Unpin saved drawing" : "Save / Pin permanently on this timeframe"}
          >
            {selectedDrawing.pinned ? "📌 Saved" : "📌 Save"}
          </button>
          <button
            type="button"
            onClick={() => {
              setTlStore(hideAutoDrawing(symbol, timeframe, selectedDrawing.id));
              setSelectedTlId(null);
            }}
            className="rounded bg-rose-600/90 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-rose-500"
            title="Remove this line/box (saved in localStorage)"
          >
            🗑 Remove
          </button>
          <button
            type="button"
            onClick={() => setSelectedTlId(null)}
            className="rounded px-1 text-slate-400 hover:text-white"
            aria-label="Close selection"
          >
            ✕
          </button>
        </div>
      )}

      {/* Restore hidden TL button */}
      {showTL && !selectedDrawing && tlStore.hiddenIds.length > 0 && (
        <button
          type="button"
          onClick={() => setTlStore(resetHiddenAutoDrawings(symbol, timeframe))}
          className="absolute right-24 top-2 z-20 rounded-md border border-slate-700 bg-slate-900/90 px-2 py-0.5 text-[10px] font-bold text-cyan-300 shadow hover:bg-slate-800"
          title="Restore removed auto trendlines/channels/boxes"
        >
          ↺ Restore TL ({tlStore.hiddenIds.length})
        </button>
      )}

      {inds.length > 0 && (
        <div className="pointer-events-none absolute left-1 top-7 z-10 flex max-w-[78%] flex-col gap-0.5">
          {inds.map((i) => {
            const o = indOuts.find((x) => x.inst.uid === i.uid)?.out;
            const vals = i.visible ? legendValue(o) : [];
            return (
              <div key={i.uid} className="pointer-events-auto flex w-fit items-center gap-1 rounded bg-white/85 px-1 py-px text-[10px] font-semibold text-slate-700">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: i.color, opacity: i.visible ? 1 : 0.3 }} />
                <span className={`truncate ${i.visible ? "" : "text-slate-400 line-through"}`}>{indTitle(i)}</span>
                {vals.map((v, k) => <span key={k} className="font-mono" style={{ color: v.color }}>{v.text}</span>)}
                {o?.error && <span className="text-rose-500">⚠ {o.error}</span>}
                <button type="button" className="px-0.5 text-slate-500" onClick={() => patchInd(i.uid, { visible: !i.visible })}>{i.visible ? "👁" : "◌"}</button>
                <button type="button" className="px-0.5 text-slate-500" onClick={() => { setPanelOpen(true); setEditUid(i.uid); }}>⚙</button>
                <button type="button" className="px-0.5 text-rose-500" onClick={() => removeInd(i.uid)}>✕</button>
              </div>
            );
          })}
        </div>
      )}

      {loading && candles.length > 0 && (
        <div className="pointer-events-none absolute left-1/2 top-2 z-10 -translate-x-1/2 rounded-full bg-slate-900/80 px-3 py-1 text-[10px] font-semibold text-white">Loading {timeframe}…</div>
      )}

      {showHUD && candles.length > 0 && (
        <div className="pointer-events-none absolute bottom-7 left-2 right-20 z-10 flex flex-col items-center gap-1">
          <div className="max-w-full overflow-hidden rounded-lg border border-slate-700/80 bg-[#0b101b]/95 text-[9px] text-white shadow-xl backdrop-blur-sm">
            <div className="flex flex-wrap items-center justify-center gap-1 border-b border-slate-700/70 px-2 py-0.5 font-mono">
              <span className="mr-1 font-bold text-slate-300">VOL <b className="text-white">{totalVol.toLocaleString()}</b></span>
              <span className={`rounded px-1.5 py-px font-bold ${hudStats.rsi >= 55 ? "bg-emerald-600/90" : hudStats.rsi <= 45 ? "bg-rose-600/90" : "bg-slate-600"} text-white`}>RSI {hudStats.rsi}</span>
              <span className={`rounded px-1.5 py-px font-bold ${hudStats.diPlus >= hudStats.diMinus ? "bg-emerald-600/80 text-white" : "bg-slate-700 text-slate-300"}`}>DI+ {hudStats.diPlus}</span>
              <span className={`rounded px-1.5 py-px font-bold ${hudStats.diMinus > hudStats.diPlus ? "bg-rose-600/80 text-white" : "bg-slate-700 text-slate-300"}`}>DI- {hudStats.diMinus}</span>
              <span className={`rounded px-1.5 py-px font-bold ${hudStats.adx >= 20 ? "bg-amber-500 text-slate-950" : "bg-slate-700 text-slate-300"}`}>ADX {hudStats.adx}</span>
            </div>
            <div className="flex items-center justify-center gap-0.5 overflow-x-auto px-2 py-1">
              {hudStats.cells.map((c) => (
                <div key={c.tf} className="flex min-w-[20px] flex-col items-center gap-0.5">
                  <span className="text-[8px] font-bold text-slate-400">{c.tf}</span>
                  <span className={`h-2 w-2 rounded-full ${c.bias === 1 ? "bg-emerald-400 shadow-[0_0_6px_#34d399]" : c.bias === -1 ? "bg-rose-500 shadow-[0_0_6px_#f43f5e]" : "bg-slate-600"}`} />
                </div>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-center gap-1.5 rounded-md border border-slate-700/80 bg-[#0b101b]/95 px-2.5 py-0.5 text-[9px] font-bold text-white shadow-lg">
            <span className="text-slate-300">Heat Map</span>
            <span className="rounded bg-slate-800 px-1 py-px font-mono text-amber-300">{hudStats.heatScore}</span>
            <div className="flex h-2.5 w-20 overflow-hidden rounded-sm bg-slate-800">
              <div className="bg-emerald-500 transition-all" style={{ width: `${Math.round((hudStats.bullCount / Math.max(1, hudStats.bullCount + hudStats.bearCount)) * 100)}%` }} />
              <div className="bg-rose-500 transition-all" style={{ width: `${Math.round((hudStats.bearCount / Math.max(1, hudStats.bullCount + hudStats.bearCount)) * 100)}%` }} />
            </div>
            <span className="font-mono text-emerald-400">{hudStats.bullCount}</span>
            <span className="text-slate-500">/</span>
            <span className="font-mono text-rose-400">{hudStats.bearCount}</span>
          </div>
        </div>
      )}

      {/* Bottom-right controls next to HUD: AUTO, Jump-to-latest (») & Chart Reload (↻) */}
      <div className="absolute bottom-7 right-24 z-10 flex items-center gap-1.5">
        {isManualY && (
          <button
            type="button"
            onClick={resetY}
            className="rounded-md border border-slate-700 bg-slate-900/90 px-2 py-1 text-[10px] font-bold text-white shadow hover:bg-slate-800"
          >
            AUTO
          </button>
        )}
        {view.off < -3 && (
          <button
            type="button"
            onClick={resetView}
            className="rounded-md border border-slate-700 bg-slate-900/90 px-2.5 py-1 text-[11px] font-bold text-white shadow hover:bg-slate-800"
            title="Latest candle par jao"
          >
            »
          </button>
        )}
        <button
          type="button"
          onClick={reloadChart}
          disabled={loading}
          className="flex items-center justify-center rounded-md border border-slate-700 bg-slate-900/90 px-2.5 py-1 text-xs font-bold text-cyan-300 shadow hover:bg-slate-800 active:scale-95 disabled:opacity-50"
          title="Reload Chart Data & Reset View"
          aria-label="Reload Chart"
        >
          <span className={loading ? "inline-block animate-spin" : ""}>↻</span>
        </button>
      </div>
    </div>
  );

  const modalSlot = (
    <ChartIndicatorsModal
      open={panelOpen} onClose={() => setPanelOpen(false)} inds={inds}
      editUid={editUid} setEditUid={setEditUid} cName={cName} setCName={setCName}
      cFormula={cFormula} setCFormula={setCFormula} cPane={cPane} setCPane={setCPane}
      cErr={cErr} setCErr={setCErr} cEditUid={cEditUid} setCEditUid={setCEditUid}
      addBuiltin={addBuiltin} patchInd={patchInd} removeInd={removeInd} saveCustom={saveCustom}
    />
  );

  const shellProps: ChartShellProps = {
    theme, toggleTheme, symbol, name, ltp, changePct: fallbackChgPct,
    loading, loadingOlder, error, onClose, timeframe, pickTf, chartType, setChartType,
    indCount: inds.length, onOpenInds: () => setPanelOpen(true),
    showTL, setShowTL, showFib, setShowFib,
    showNova, setShowNova, showPOI, setShowPOI, showTrail, setShowTrail, showHUD, setShowHUD,
    activeRange, pickRange, barCount: candles.length, canvasArea, modalSlot,
  };

  return isMobile ? <ChartMobile {...shellProps} /> : <ChartDesktop {...shellProps} />;
}

export function NovaQuantChart(props: { symbol?: string; name?: string; onClose?: () => void }) {
  return (
    <ChartErrorBoundary>
      <NovaQuantChartInner {...props} />
    </ChartErrorBoundary>
  );
}

export default NovaQuantChart;