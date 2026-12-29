// src/CHART_PAGE/NOVA_CANVAS.tsx
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/NOVA_CANVAS.tsx — PURE 60FPS HTML5 NOVA CANVAS
 * ZERO-LAG CANDLESTICK RENDERER (TOUCH PAN, PINCH ZOOM, WHEEL, CROSSHAIR)
 * ============================================================================
 *
 * Single Responsibility:
 *   Render authentic OHLCV candles using Nova Chart's lightweight, zero-lag
 *   HTML5 2D `<canvas>` engine (zero third-party library overhead, zero DOM
 *   churn during pan/zoom/crosshair):
 *     - DPR-sharp rendering with `ResizeObserver` sizing.
 *     - Smooth touch drag pan, 2-finger pinch zoom, mouse wheel zoom.
 *     - Click/tap-hold or mouse hover crosshair with compact top OHLC strip.
 *     - Right price scale (with live LTP pill) & bottom IST timeline.
 *     - Exact NovaQuant Dark (`#0b1220`) & Light (`#ffffff`) palette.
 *     - Exposes imperative handle (`resetView`) for `»` jump-to-latest.
 * ============================================================================
 */

import {
  forwardRef,
  memo,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import type { SpotCandle } from "../DATA_HUB";
import { useIsDarkTheme } from "../SHARED_LIB";

export interface NovaCanvasHandle {
  readonly resetView: () => void;
}

export interface NovaCanvasProps {
  readonly candles: readonly SpotCandle[];
  readonly timeframe: string;
  readonly className?: string;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const PRICE_AXIS_W = 68;
const TIME_AXIS_H = 22;
const DEFAULT_VISIBLE_BARS = 80;
const MIN_VISIBLE_BARS = 18;
const MAX_VISIBLE_BARS = 320;

function formatIstTick(ms: number, tf: string): string {
  const d = new Date(ms + IST_OFFSET_MS);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  if (tf === "1d" || tf === "1w") {
    const mon = d.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
    return `${d.getUTCDate()} ${mon}`;
  }
  return `${hh}:${mm}`;
}

export const NOVA_CANVAS = memo(
  forwardRef<NovaCanvasHandle, NovaCanvasProps>(function NOVA_CANVAS(
    { candles, timeframe, className = "" },
    ref,
  ) {
    const isDark = useIsDarkTheme();
    const wrapRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    // Imperative camera state (zero React re-renders during pan/zoom/crosshair!)
    const viewRef = useRef({
      visibleBars: DEFAULT_VISIBLE_BARS,
      rightOffset: 0, // bars shifted back from latest candle (<= 0 means shifted left)
      manualY: false, // when true, Y-axis stays locked (no jumping during X pan)
      manualMinP: 0,
      manualMaxP: 0,
      lastMinP: 0,
      lastMaxP: 1,
      crossX: -1,
      crossY: -1,
      width: 0,
      height: 0,
    });

    const dataRef = useRef({ candles, timeframe, isDark });
    dataRef.current = { candles, timeframe, isDark };

    const rafRef = useRef<number | null>(null);

    const draw = () => {
      rafRef.current = null;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const {
        width: w,
        height: h,
        visibleBars,
        rightOffset,
        manualY,
        manualMinP,
        manualMaxP,
        crossX,
        crossY,
      } = viewRef.current;
      if (w < 40 || h < 40) return;

      const { candles: bars, timeframe: tf, isDark: dk } = dataRef.current;
      const TH = dk
        ? {
            bg: "#0b1220",
            grid: "#1a2438",
            axisTxt: "#94a3b8",
            axisLine: "#2b3750",
            up: "#4ade80",
            dn: "#f87171",
            cross: "rgba(148,163,184,0.55)",
            tagBg: "#334155",
            stripBg: "rgba(11,18,32,0.92)",
            stripTxt: "#e2e8f0",
          }
        : {
            bg: "#ffffff",
            grid: "#eef2f7",
            axisTxt: "#64748b",
            axisLine: "#cbd5e1",
            up: "#16a34a",
            dn: "#dc2626",
            cross: "rgba(71,85,105,0.5)",
            tagBg: "#334155",
            stripBg: "rgba(255,255,255,0.92)",
            stripTxt: "#0f172a",
          };

      const plotW = Math.max(20, w - PRICE_AXIS_W);
      const plotH = Math.max(20, h - TIME_AXIS_H);

      ctx.fillStyle = TH.bg;
      ctx.fillRect(0, 0, w, h);

      if (bars.length === 0) {
        ctx.fillStyle = TH.axisTxt;
        ctx.font = "600 12px ui-sans-serif, system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("No candles", plotW / 2, plotH / 2);
        return;
      }

      const count = bars.length;
      const vis = Math.max(MIN_VISIBLE_BARS, Math.min(MAX_VISIBLE_BARS, Math.round(visibleBars)));
      const endIdx = Math.max(1, Math.min(count, Math.round(count + rightOffset)));
      const startIdx = Math.max(0, endIdx - vis);
      const sliceLen = Math.max(1, endIdx - startIdx);

      let minP = Infinity;
      let maxP = -Infinity;
      if (manualY && Number.isFinite(manualMinP) && Number.isFinite(manualMaxP) && manualMaxP > manualMinP) {
        minP = manualMinP;
        maxP = manualMaxP;
      } else {
        for (let i = startIdx; i < endIdx; i++) {
          const b = bars[i];
          if (b.low < minP) minP = b.low;
          if (b.high > maxP) maxP = b.high;
        }
        if (!Number.isFinite(minP) || !Number.isFinite(maxP)) return;
        const span = Math.max(0.05, maxP - minP);
        const pad = span * 0.08;
        minP -= pad;
        maxP += pad;
      }
      const pSpan = maxP - minP;
      viewRef.current.lastMinP = minP;
      viewRef.current.lastMaxP = maxP;

      const step = plotW / vis;
      const bodyW = Math.max(1.5, Math.floor(step * 0.68));
      const yOf = (price: number) => plotH - ((price - minP) / pSpan) * plotH;
      const xOf = (idx: number) => (idx - startIdx + 0.5) * step;

      // Grid lines (Y + X)
      ctx.strokeStyle = TH.grid;
      ctx.lineWidth = 1;
      const yTicks = 6;
      ctx.font = "600 10px ui-monospace, SFMono-Regular, monospace";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      for (let t = 0; t <= yTicks; t++) {
        const val = minP + (pSpan * t) / yTicks;
        const y = Math.round(yOf(val)) + 0.5;
        if (y < 6 || y > plotH - 4) continue;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();

        ctx.fillStyle = TH.axisTxt;
        ctx.fillText(val.toFixed(2), plotW + 6, y);
      }

      const xEvery = Math.max(1, Math.ceil(68 / Math.max(1, step)));
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      for (let i = startIdx; i < endIdx; i += xEvery) {
        const x = Math.round(xOf(i)) + 0.5;
        if (x < 20 || x > plotW - 18) continue;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, plotH);
        ctx.stroke();

        ctx.fillStyle = TH.axisTxt;
        ctx.fillText(formatIstTick(bars[i].time, tf), x, plotH + 5);
      }

      // Axis borders
      ctx.strokeStyle = TH.axisLine;
      ctx.beginPath();
      ctx.moveTo(plotW + 0.5, 0);
      ctx.lineTo(plotW + 0.5, plotH);
      ctx.moveTo(0, plotH + 0.5);
      ctx.lineTo(w, plotH + 0.5);
      ctx.stroke();

      // Candlesticks
      for (let i = startIdx; i < endIdx; i++) {
        const b = bars[i];
        const x = xOf(i);
        const isUp = b.close >= b.open;
        const color = isUp ? TH.up : TH.dn;
        const yH = yOf(b.high);
        const yL = yOf(b.low);
        const yO = yOf(b.open);
        const yC = yOf(b.close);

        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        const wx = Math.round(x) + 0.5;
        ctx.moveTo(wx, yH);
        ctx.lineTo(wx, yL);
        ctx.stroke();

        const top = Math.min(yO, yC);
        const bot = Math.max(yO, yC);
        ctx.fillStyle = color;
        ctx.fillRect(x - bodyW / 2, top, bodyW, Math.max(1.5, bot - top));
      }

      // Last price horizontal dashed line + right axis pill
      const last = bars[count - 1];
      if (last) {
        const yLast = yOf(last.close);
        if (yLast >= 0 && yLast <= plotH) {
          const isUp = last.close >= last.open;
          const lc = isUp ? TH.up : TH.dn;
          ctx.save();
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = lc;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0, Math.round(yLast) + 0.5);
          ctx.lineTo(plotW, Math.round(yLast) + 0.5);
          ctx.stroke();
          ctx.restore();

          ctx.fillStyle = isUp ? "#15803d" : "#b91c1c";
          ctx.fillRect(plotW + 1, yLast - 9, PRICE_AXIS_W - 2, 18);
          ctx.fillStyle = "#ffffff";
          ctx.font = "700 10px ui-monospace, SFMono-Regular, monospace";
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.fillText(last.close.toFixed(2), plotW + 5, yLast);
        }
      }

      // Crosshair + compact top OHLC strip
      const hoveredIdx =
        crossX >= 0 && crossX <= plotW
          ? Math.max(startIdx, Math.min(endIdx - 1, startIdx + Math.floor(crossX / step)))
          : sliceLen > 0
            ? endIdx - 1
            : -1;

      if (crossX >= 0 && crossX <= plotW && crossY >= 0 && crossY <= plotH) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = TH.cross;
        ctx.lineWidth = 1;
        ctx.beginPath();
        const cx = Math.round(crossX) + 0.5;
        const cy = Math.round(crossY) + 0.5;
        ctx.moveTo(cx, 0);
        ctx.lineTo(cx, plotH);
        ctx.moveTo(0, cy);
        ctx.lineTo(plotW, cy);
        ctx.stroke();
        ctx.restore();

        const crossPrice = maxP - (crossY / plotH) * pSpan;
        ctx.fillStyle = TH.tagBg;
        ctx.fillRect(plotW + 1, crossY - 9, PRICE_AXIS_W - 2, 18);
        ctx.fillStyle = "#ffffff";
        ctx.font = "600 10px ui-monospace, SFMono-Regular, monospace";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(crossPrice.toFixed(2), plotW + 5, crossY);
      }

      if (hoveredIdx >= 0 && bars[hoveredIdx]) {
        const hb = bars[hoveredIdx];
        const txt = `O ${hb.open.toFixed(2)}  H ${hb.high.toFixed(2)}  L ${hb.low.toFixed(2)}  C ${hb.close.toFixed(2)}`;
        ctx.font = "600 10px ui-monospace, SFMono-Regular, monospace";
        const tw = ctx.measureText(txt).width + 12;
        ctx.fillStyle = TH.stripBg;
        ctx.fillRect(6, 6, Math.min(tw, plotW - 12), 18);
        ctx.fillStyle = hb.close >= hb.open ? TH.up : TH.dn;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(txt, 12, 15);
      }
    };

    const scheduleDraw = () => {
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(draw);
    };

    useImperativeHandle(
      ref,
      () => ({
        resetView: () => {
          viewRef.current.visibleBars = DEFAULT_VISIBLE_BARS;
          viewRef.current.rightOffset = 0;
          scheduleDraw();
        },
      }),
      [],
    );

    // ResizeObserver DPR sync
    useEffect(() => {
      const wrap = wrapRef.current;
      const canvas = canvasRef.current;
      if (!wrap || !canvas) return;

      const resize = () => {
        const rect = wrap.getBoundingClientRect();
        const w = Math.max(0, Math.floor(rect.width));
        const h = Math.max(0, Math.floor(rect.height));
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        viewRef.current.width = w;
        viewRef.current.height = h;
        canvas.width = Math.max(1, Math.floor(w * dpr));
        canvas.height = Math.max(1, Math.floor(h * dpr));
        const ctx = canvas.getContext("2d");
        if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        scheduleDraw();
      };

      const ro = new ResizeObserver(resize);
      ro.observe(wrap);
      resize();
      return () => {
        ro.disconnect();
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      };
    }, []);

    // Redraw when candles, timeframe, or theme change
    useEffect(() => {
      scheduleDraw();
    }, [candles, timeframe, isDark]);

    // Native zero-lag pointer + wheel + pinch-zoom interactions
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      let dragging = false;
      let scalingY = false;
      let startX = 0;
      let startY = 0;
      let startOffset = 0;
      let startMinP = 0;
      let startMaxP = 1;
      let lastAxisTapMs = 0;
      let pinchStartDist = 0;
      let pinchStartVis = DEFAULT_VISIBLE_BARS;

      const isOnPriceAxis = (localX: number, localY: number) => {
        const plotW = viewRef.current.width - PRICE_AXIS_W;
        const plotH = viewRef.current.height - TIME_AXIS_H;
        return localX >= plotW && localY >= 0 && localY <= plotH;
      };

      const lockCurrentY = () => {
        viewRef.current.manualY = true;
        viewRef.current.manualMinP = viewRef.current.lastMinP;
        viewRef.current.manualMaxP = viewRef.current.lastMaxP;
        startMinP = viewRef.current.lastMinP;
        startMaxP = viewRef.current.lastMaxP;
      };

      const getDist = (t: TouchList) =>
        Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

      const applyPan = (clientX: number, clientY: number) => {
        const plotW = Math.max(20, viewRef.current.width - PRICE_AXIS_W);
        const plotH = Math.max(20, viewRef.current.height - TIME_AXIS_H);
        const step = plotW / viewRef.current.visibleBars;
        const dxBars = (clientX - startX) / Math.max(1, step);
        const minOff = -(dataRef.current.candles.length - MIN_VISIBLE_BARS);
        viewRef.current.rightOffset = Math.max(
          Math.min(0, minOff),
          Math.min(0, startOffset - dxBars),
        );
        const span = Math.max(0.05, startMaxP - startMinP);
        const dyPrice = ((clientY - startY) / plotH) * span;
        viewRef.current.manualMinP = startMinP + dyPrice;
        viewRef.current.manualMaxP = startMaxP + dyPrice;
      };

      const applyAxisScale = (clientY: number, sensitivity: number) => {
        const dy = startY - clientY;
        const factor = Math.pow(sensitivity, dy);
        const mid = (startMinP + startMaxP) / 2;
        const half = Math.max(0.05, ((startMaxP - startMinP) / 2) / factor);
        viewRef.current.manualMinP = mid - half;
        viewRef.current.manualMaxP = mid + half;
      };

      const onMouseDown = (e: MouseEvent) => {
        const rect = canvas.getBoundingClientRect();
        const lx = e.clientX - rect.left;
        const ly = e.clientY - rect.top;
        lockCurrentY();
        startX = e.clientX;
        startY = e.clientY;
        if (isOnPriceAxis(lx, ly)) {
          scalingY = true;
          dragging = false;
          return;
        }
        dragging = true;
        scalingY = false;
        startOffset = viewRef.current.rightOffset;
      };
      const onMouseMove = (e: MouseEvent) => {
        const rect = canvas.getBoundingClientRect();
        const lx = e.clientX - rect.left;
        const ly = e.clientY - rect.top;
        if (scalingY) {
          applyAxisScale(e.clientY, 1.008);
          scheduleDraw();
          return;
        }
        canvas.style.cursor = isOnPriceAxis(lx, ly) ? "ns-resize" : "crosshair";
        viewRef.current.crossX = lx;
        viewRef.current.crossY = ly;
        if (dragging) {
          applyPan(e.clientX, e.clientY);
        }
        scheduleDraw();
      };
      const onMouseUp = () => {
        dragging = false;
        scalingY = false;
      };
      const onDblClick = (e: MouseEvent) => {
        const rect = canvas.getBoundingClientRect();
        if (isOnPriceAxis(e.clientX - rect.left, e.clientY - rect.top)) {
          viewRef.current.manualY = false;
          scheduleDraw();
        }
      };
      const onMouseLeave = () => {
        dragging = false;
        scalingY = false;
        viewRef.current.crossX = -1;
        viewRef.current.crossY = -1;
        scheduleDraw();
      };
      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const factor = e.deltaY > 0 ? 1.12 : 0.89;
        viewRef.current.visibleBars = Math.max(
          MIN_VISIBLE_BARS,
          Math.min(MAX_VISIBLE_BARS, viewRef.current.visibleBars * factor),
        );
        scheduleDraw();
      };

      const onTouchStart = (e: TouchEvent) => {
        if (e.touches.length === 2) {
          dragging = false;
          scalingY = false;
          pinchStartDist = getDist(e.touches);
          pinchStartVis = viewRef.current.visibleBars;
        } else if (e.touches.length === 1) {
          const rect = canvas.getBoundingClientRect();
          const lx = e.touches[0].clientX - rect.left;
          const ly = e.touches[0].clientY - rect.top;
          if (isOnPriceAxis(lx, ly)) {
            const now = Date.now();
            if (now - lastAxisTapMs < 320) {
              viewRef.current.manualY = false;
              lastAxisTapMs = 0;
              scheduleDraw();
              return;
            }
            lastAxisTapMs = now;
            lockCurrentY();
            scalingY = true;
            dragging = false;
            startY = e.touches[0].clientY;
            return;
          }
          lockCurrentY();
          dragging = true;
          scalingY = false;
          startX = e.touches[0].clientX;
          startY = e.touches[0].clientY;
          startOffset = viewRef.current.rightOffset;
          viewRef.current.crossX = lx;
          viewRef.current.crossY = ly;
          scheduleDraw();
        }
      };
      const onTouchMove = (e: TouchEvent) => {
        if (e.touches.length === 2 && pinchStartDist > 0) {
          e.preventDefault();
          const dist = getDist(e.touches);
          const ratio = pinchStartDist / Math.max(1, dist);
          viewRef.current.visibleBars = Math.max(
            MIN_VISIBLE_BARS,
            Math.min(MAX_VISIBLE_BARS, pinchStartVis * ratio),
          );
          scheduleDraw();
        } else if (e.touches.length === 1 && scalingY) {
          e.preventDefault();
          applyAxisScale(e.touches[0].clientY, 1.01);
          scheduleDraw();
        } else if (e.touches.length === 1 && dragging) {
          e.preventDefault();
          const rect = canvas.getBoundingClientRect();
          viewRef.current.crossX = e.touches[0].clientX - rect.left;
          viewRef.current.crossY = e.touches[0].clientY - rect.top;
          applyPan(e.touches[0].clientX, e.touches[0].clientY);
          scheduleDraw();
        }
      };
      const onTouchEnd = () => {
        dragging = false;
        scalingY = false;
        pinchStartDist = 0;
      };

      canvas.addEventListener("mousedown", onMouseDown);
      canvas.addEventListener("dblclick", onDblClick);
      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
      canvas.addEventListener("mouseleave", onMouseLeave);
      canvas.addEventListener("wheel", onWheel, { passive: false });
      canvas.addEventListener("touchstart", onTouchStart, { passive: true });
      canvas.addEventListener("touchmove", onTouchMove, { passive: false });
      canvas.addEventListener("touchend", onTouchEnd, { passive: true });

      return () => {
        canvas.removeEventListener("mousedown", onMouseDown);
        canvas.removeEventListener("dblclick", onDblClick);
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);
        canvas.removeEventListener("mouseleave", onMouseLeave);
        canvas.removeEventListener("wheel", onWheel);
        canvas.removeEventListener("touchstart", onTouchStart);
        canvas.removeEventListener("touchmove", onTouchMove);
        canvas.removeEventListener("touchend", onTouchEnd);
      };
    }, []);

    return (
      <div
        ref={wrapRef}
        className={`sp-chart-kline-host ${className}`.trim()}
        style={{ touchAction: "none" }}
      >
        <canvas
          ref={canvasRef}
          style={{ display: "block", width: "100%", height: "100%", cursor: "crosshair" }}
        />
      </div>
    );
  }),
);
