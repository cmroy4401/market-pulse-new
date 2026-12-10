// src/utils/nova/novaCanvasRenderer.ts
import type { Candle, IndInst, IndOut } from '../../types/nova.types';
import type { AutoFibResult } from './novaAutoFib';
import type { PivotLevel } from './novaPivots';
import type { AutoDrawing } from './novaTrendlines';
import type {
  PatternTag,
  StructureLabel,
  TradePlanOverlay,
  TradeSignalMark,
} from './novaSMC';
import {
  type ChartStrategyOverlayData,
  renderStrategyTradesOverlay,
} from './novaStrategyOverlay';
import { fmtIndNum as fmtNum } from './novaIndicators';
import {
  AXIS_H,
  bucketStart,
  type ChartType,
  drawPill,
  drawRoundedRect,
  fmtDay,
  fmtHM,
  fmtPrice,
  layoutOf,
  niceStep,
  p2,
  type PriceRange,
  priceWOf,
  TF_SEC,
  timeTicks,
  type View,
  windowOf,
} from './novaChartHelpers';

export interface RenderChartParams {
  canvas: HTMLCanvasElement;
  theme: 'light' | 'dark';
  timeframe: string;
  chartType: ChartType;
  candles: Candle[];
  haCandles: Candle[];
  view: View;
  cross: { x: number; y: number } | null;
  manualRange: PriceRange | null;
  paneTotalOverride: number | null;
  loading: boolean;
  error: string | null;
  ltp: number;
  legIdx: number;
  showPivots: boolean;
  showTL: boolean;
  showFib: boolean;
  showNova: boolean;
  showPOI: boolean;
  showTrail: boolean;
  showStrat?: boolean;
  stratOverlay?: ChartStrategyOverlayData | null;
  pivots: PivotLevel[];
  autoFib: AutoFibResult | null;
  activeDrawings: AutoDrawing[];
  selectedTlId: string | null;
  trail: { vals: number[]; baseVals: number[]; dir: ('bull' | 'bear')[] };
  structs: StructureLabel[];
  patterns: PatternTag[];
  obfvg: {
    obs: Array<{ top: number; bot: number; start: number; end: number; kind: 'OB' | 'FVG'; bull: boolean }>;
    fvgs: Array<{ top: number; bot: number; start: number; end: number; kind: 'OB' | 'FVG'; bull: boolean }>;
    pois: Array<{ idx: number; price: number; bull: boolean }>;
  };
  zones: {
    sells: Array<{ top: number; bot: number; start: number }>;
    buys: Array<{ top: number; bot: number; start: number }>;
  };
  signals: TradeSignalMark[];
  plan: TradePlanOverlay | null;
  indOuts: Array<{ inst: IndInst; pane: boolean; out: IndOut }>;
}

const snap = (v: number) => Math.round(v) + 0.5;

/**
 * Resolves vertical collisions among right-side price pills so labels never overlap.
 */
function resolveLabelYPositions<T extends { rawY: number }>(
  items: T[],
  minGapPx: number,
  topBound: number,
  botBound: number
): Array<T & { drawY: number }> {
  const sorted = items
    .map((it) => ({
      ...it,
      drawY: Math.max(topBound, Math.min(botBound, it.rawY)),
    }))
    .sort((a, b) => a.drawY - b.drawY);

  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].drawY - sorted[i - 1].drawY < minGapPx) {
      sorted[i].drawY = Math.min(botBound, sorted[i - 1].drawY + minGapPx);
    }
  }
  for (let i = sorted.length - 2; i >= 0; i--) {
    if (sorted[i + 1].drawY - sorted[i].drawY < minGapPx) {
      sorted[i].drawY = Math.max(topBound, sorted[i + 1].drawY - minGapPx);
    }
  }
  return sorted;
}

export function renderNovaChartCanvas(
  p: RenderChartParams
): { min: number; max: number; chartH: number } | null {
  const cv = p.canvas;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;

  try {
    const dk = p.theme === 'dark';
    const TH = {
      bg: dk ? '#0b1220' : '#ffffff',
      grid: dk ? '#1a2438' : '#eef2f7',
      axisTxt: dk ? '#94a3b8' : '#64748b',
      axisLine: dk ? '#2b3750' : '#cbd5e1',
      paneSep: dk ? '#2b3750' : '#d0d7e2',
      msg: dk ? '#64748b' : '#94a3b8',
      crossLine: dk ? 'rgba(148,163,184,0.6)' : 'rgba(71,85,105,0.55)',
      tagBg: dk ? '#475569' : '#334155',
      stripBg: dk ? 'rgba(11,18,32,0.92)' : 'rgba(255,255,255,0.92)',
      stripUp: dk ? '#4ade80' : '#15803d',
      stripDn: dk ? '#f87171' : '#b91c1c',
    };

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    if (W < 10 || H < 10) return null;
    if (cv.width !== Math.floor(W * dpr) || cv.height !== Math.floor(H * dpr)) {
      cv.width = Math.floor(W * dpr);
      cv.height = Math.floor(H * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.textAlign = 'left';
    ctx.fillStyle = TH.bg;
    ctx.fillRect(0, 0, W, H);

    const priceW = priceWOf(W);
    const chartW = W - priceW;
    const panes = p.indOuts.filter((x) => x.pane);
    const { mainH, paneH } = layoutOf(H - AXIS_H, panes.length, p.paneTotalOverride);
    const chartH = mainH;
    const n = p.candles.length;
    const { start, end, rightIdx } = windowOf(p.view, n, chartW);
    const rc = p.haCandles;
    const vis = n ? rc.slice(start, end + 1) : [];

    if (!vis.length) {
      ctx.fillStyle = TH.msg;
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(p.loading ? 'Loading candles…' : p.error || 'No data', W / 2, H / 2);
      return null;
    }

    const barW = p.view.barW;
    const X = (i: number) => chartW - (rightIdx - i + 0.5) * barW;
    const ticks = timeTicks(p.candles, p.timeframe, start, end, barW);

    const strokeSeries = (
      v: number[],
      Yf: (val: number) => number,
      color: string,
      w: number,
      dash?: boolean
    ) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.setLineDash(dash ? [4, 3] : []);
      ctx.beginPath();
      let pen = false;
      for (let i = Math.max(0, start - 1); i <= Math.min(n - 1, end + 1); i++) {
        const val = v[i];
        if (!Number.isFinite(val)) {
          pen = false;
          continue;
        }
        if (!pen) {
          ctx.moveTo(X(i), Yf(val));
          pen = true;
        } else {
          ctx.lineTo(X(i), Yf(val));
        }
      }
      ctx.stroke();
      ctx.setLineDash([]);
    };

    const fillBetween = (
      a: number[],
      b: number[],
      Yf: (val: number) => number,
      color: string
    ) => {
      ctx.fillStyle = color;
      let i = Math.max(0, start - 1);
      const last = Math.min(n - 1, end + 1);
      while (i <= last) {
        if (!(Number.isFinite(a[i]) && Number.isFinite(b[i]))) {
          i++;
          continue;
        }
        let j = i;
        while (j + 1 <= last && Number.isFinite(a[j + 1]) && Number.isFinite(b[j + 1])) j++;
        ctx.beginPath();
        for (let k = i; k <= j; k++) {
          if (k === i) ctx.moveTo(X(k), Yf(a[k]));
          else ctx.lineTo(X(k), Yf(a[k]));
        }
        for (let k = j; k >= i; k--) ctx.lineTo(X(k), Yf(b[k]));
        ctx.closePath();
        ctx.fill();
        i = j + 1;
      }
    };

    let minP: number;
    let maxP: number;
    if (p.manualRange) {
      minP = p.manualRange.min;
      maxP = p.manualRange.max;
    } else {
      minP = Math.min(...vis.map((c) => c.l));
      maxP = Math.max(...vis.map((c) => c.h));
      if (!(maxP > minP)) {
        minP *= 0.99;
        maxP *= 1.01;
      }
      const pad = Math.max((maxP - minP) * 0.08, ((minP + maxP) / 2) * 0.0006);
      minP -= pad;
      maxP += pad;
    }

    const Y = (price: number) => ((maxP - price) / (maxP - minP)) * chartH;
    const pStep = niceStep(maxP - minP, Math.max(8, Math.floor(chartH / 32)));

    // -------------------------------------------------------------------------
    // A. MAIN PLOT AREA (Strictly clipped to 0..chartW so nothing bleeds onto Price Axis)
    // -------------------------------------------------------------------------
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, chartW, mainH);
    ctx.clip();

    // Horizontal & Vertical Grid Lines (0.5px snapped)
    ctx.strokeStyle = TH.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let pr = Math.ceil(minP / pStep) * pStep; pr <= maxP + pStep * 0.01; pr += pStep) {
      const y = snap(Y(pr));
      if (y < 2 || y > chartH - 2) continue;
      ctx.moveTo(0, y);
      ctx.lineTo(chartW, y);
    }
    for (const tk of ticks) {
      const gx = snap(X(tk.i));
      if (gx >= 0 && gx <= chartW) {
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, chartH);
      }
    }
    ctx.stroke();

    // 1. Independent Standard Pivots
    if (p.showPivots && p.pivots.length) {
      let lastPillY = -999;
      for (const pv of p.pivots) {
        const y = snap(Y(pv.price));
        if (y < 4 || y > chartH - 4) continue;
        ctx.strokeStyle = pv.color + '88';
        ctx.lineWidth = pv.label === 'PP' ? 1.3 : 1;
        ctx.setLineDash(pv.label === 'PP' ? [6, 3] : [3, 4]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(chartW, y);
        ctx.stroke();
        ctx.setLineDash([]);

        if (Math.abs(y - lastPillY) >= 20) {
          ctx.fillStyle = pv.color;
          ctx.font = 'bold 10px ui-monospace, monospace';
          const tag = `${pv.label} ${fmtPrice(pv.price, pStep)}`;
          const tw = ctx.measureText(tag).width + 10;
          drawRoundedRect(ctx, 4, y - 8.5, tw, 17, 3);
          ctx.fill();
          ctx.fillStyle = '#fff';
          ctx.fillText(tag, 9, y + 3.5);
          lastPillY = y;
        }
      }
      ctx.lineWidth = 1;
    }

    // 2. POI (Liquidity + Order Blocks + FVG)
    if (p.showPOI) {
      for (const z of p.zones.sells) {
        const y1 = Math.round(Y(z.top));
        const y2 = Math.round(Y(z.bot));
        const x0 = Math.max(0, Math.round(X(Math.max(z.start, start))));
        const h = Math.max(4, y2 - y1);
        ctx.fillStyle = 'rgba(239,68,68,0.045)';
        ctx.fillRect(x0, y1, chartW - x0, h);
        ctx.strokeStyle = 'rgba(248,113,113,0.30)';
        ctx.strokeRect(x0 + 0.5, y1 + 0.5, Math.max(1, chartW - x0 - 1), h);
        ctx.fillStyle = 'rgba(220,38,38,0.70)';
        ctx.font = 'bold 9px sans-serif';
        ctx.fillText('Sell Liquidity', Math.max(4, x0 + 6), y1 + 10);
      }
      for (const z of p.zones.buys) {
        const y1 = Math.round(Y(z.top));
        const y2 = Math.round(Y(z.bot));
        const x0 = Math.max(0, Math.round(X(Math.max(z.start, start))));
        const h = Math.max(4, y2 - y1);
        ctx.fillStyle = 'rgba(34,197,94,0.045)';
        ctx.fillRect(x0, y1, chartW - x0, h);
        ctx.strokeStyle = 'rgba(74,222,128,0.30)';
        ctx.strokeRect(x0 + 0.5, y1 + 0.5, Math.max(1, chartW - x0 - 1), h);
        ctx.fillStyle = 'rgba(22,163,74,0.70)';
        ctx.font = 'bold 9px sans-serif';
        ctx.fillText('Buy Liquidity', Math.max(4, x0 + 6), y2 - 4);
      }
      const drawZ = (z: (typeof p.obfvg.obs)[0]) => {
        if (z.end < start || z.start > end) return;
        const x1 = Math.max(0, Math.round(X(Math.max(z.start, start)) - barW * 0.4));
        const x2 = Math.min(chartW, Math.round(X(Math.min(z.end, end)) + barW * 0.4));
        const w = Math.max(Math.round(barW * 2), x2 - x1);
        let y1 = Y(z.top);
        let y2 = Y(z.bot);
        if (y2 < -10 || y1 > chartH + 10) return;
        y1 = Math.max(0, Math.min(chartH, y1));
        y2 = Math.max(0, Math.min(chartH, y2));
        const topY = Math.round(Math.min(y1, y2));
        const boxH = Math.max(4, Math.round(Math.abs(y2 - y1)));
        ctx.fillStyle =
          z.kind === 'OB'
            ? z.bull
              ? 'rgba(34,197,94,0.055)'
              : 'rgba(239,68,68,0.055)'
            : z.bull
              ? 'rgba(14,165,233,0.045)'
              : 'rgba(249,115,22,0.045)';
        ctx.strokeStyle =
          z.kind === 'OB'
            ? z.bull
              ? 'rgba(22,163,74,0.36)'
              : 'rgba(239,68,68,0.36)'
            : z.bull
              ? 'rgba(2,132,199,0.32)'
              : 'rgba(234,88,12,0.32)';
        ctx.lineWidth = 1;
        ctx.fillRect(x1, topY, w, boxH);
        ctx.strokeRect(x1 + 0.5, topY + 0.5, w, boxH);
      };
      p.obfvg.obs.forEach(drawZ);
      p.obfvg.fvgs.forEach(drawZ);
    }

    // 3. Auto Fibonacci Retracement (0.5px snapped)
    if (p.showFib && p.autoFib) {
      const fx0 = Math.max(0, Math.round(X(Math.min(p.autoFib.startIdx, p.autoFib.endIdx))));
      const fx1 = chartW;
      const gyTop = Math.round(Y(p.autoFib.goldenTop));
      const gyBot = Math.round(Y(p.autoFib.goldenBot));
      if (gyBot > 0 && gyTop < chartH) {
        ctx.fillStyle = p.autoFib.inGoldenZone
          ? dk
            ? 'rgba(234,179,8,0.10)'
            : 'rgba(234,179,8,0.09)'
          : dk
            ? 'rgba(234,179,8,0.045)'
            : 'rgba(234,179,8,0.05)';
        ctx.fillRect(fx0, gyTop, Math.max(0, fx1 - fx0), Math.max(2, gyBot - gyTop));
      }
      ctx.strokeStyle = dk ? 'rgba(148,163,184,0.35)' : 'rgba(100,116,139,0.38)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(X(p.autoFib.startIdx), Y(p.autoFib.startPrice));
      ctx.lineTo(X(p.autoFib.endIdx), Y(p.autoFib.endPrice));
      ctx.stroke();
      ctx.setLineDash([]);

      for (const lv of p.autoFib.levels) {
        const ly = snap(Y(lv.price));
        if (ly < 8 || ly > chartH - 8) continue;
        ctx.strokeStyle = lv.color + (lv.isGolden ? 'aa' : lv.isExt ? '66' : '77');
        ctx.lineWidth = lv.isGolden ? 1.3 : 1;
        ctx.setLineDash(lv.isExt ? [5, 4] : []);
        ctx.beginPath();
        ctx.moveTo(fx0, ly);
        ctx.lineTo(fx1, ly);
        ctx.stroke();
        ctx.setLineDash([]);

        const txt = `${lv.label} (${fmtPrice(lv.price, pStep)})`;
        ctx.font = lv.isGolden
          ? 'bold 10.5px ui-monospace, monospace'
          : 'bold 10px ui-monospace, monospace';
        const tw = ctx.measureText(txt).width;
        const lx = Math.max(fx0 + 4, fx1 - tw - 6);
        ctx.fillStyle = dk ? 'rgba(11,18,32,0.82)' : 'rgba(255,255,255,0.86)';
        ctx.fillRect(lx - 3, ly - 11.5, tw + 6, 13);
        ctx.fillStyle = lv.color;
        ctx.fillText(txt, lx, ly - 1.5);
      }
      ctx.lineWidth = 1;
    }

    // 4. Auto Boxes & Channels Background Fill
    if (p.showTL && p.activeDrawings.length) {
      for (const d of p.activeDrawings) {
        const sel = d.id === p.selectedTlId;
        if (d.kind === 'box') {
          const x1 = X(d.iStart);
          const x2 = X(d.iEnd);
          const y1 = Y(d.top);
          const y2 = Y(d.bot);
          ctx.fillStyle = sel ? 'rgba(245,158,11,0.11)' : 'rgba(245,158,11,0.045)';
          ctx.fillRect(x1, y1, Math.max(4, x2 - x1), Math.max(4, y2 - y1));
        } else if (d.kind === 'channel') {
          const eI = d.breakout ? d.endIdx : d.endIdx + 6;
          const pEnd = d.p1 + d.slope * (eI - d.i1);
          ctx.fillStyle =
            d.dir === 'up'
              ? sel
                ? 'rgba(16,185,129,0.09)'
                : 'rgba(16,185,129,0.035)'
              : sel
                ? 'rgba(244,63,94,0.09)'
                : 'rgba(244,63,94,0.035)';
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

    // 5. Independent TRAIL
    if (p.showTrail && p.trail.vals.length) {
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      let started = false;
      for (let i = start; i <= end && i < p.trail.vals.length; i++) {
        if (!Number.isFinite(p.trail.vals[i])) continue;
        const x = X(i);
        const y = Y(p.trail.vals[i]);
        const col = p.trail.dir[i] === 'bull' ? '#16a34a' : '#dc2626';
        if (!started) {
          ctx.strokeStyle = col;
          ctx.moveTo(x - barW / 2, y);
          ctx.lineTo(x + barW / 2, y);
          started = true;
        } else {
          if (p.trail.dir[i] !== p.trail.dir[i - 1]) {
            ctx.stroke();
            ctx.beginPath();
            ctx.strokeStyle = col;
            ctx.moveTo(x - barW / 2, Y(p.trail.vals[i - 1]));
            ctx.lineTo(x - barW / 2, y);
          }
          ctx.lineTo(x - barW / 2, y);
          ctx.lineTo(x + barW / 2, y);
        }
      }
      ctx.stroke();
      ctx.lineWidth = 1;
    }

    // 5B. Single Clean Latest/Active R:R Box (Fixed Initial SL Red Box + Green Target Box)
    const latestSig = p.signals.length > 0 ? p.signals[p.signals.length - 1] : null;
    if ((p.showNova || p.showStrat) && latestSig && latestSig.endIdx >= start - 4 && latestSig.idx <= end + 4) {
      const x1 = Math.max(0, Math.round(X(latestSig.idx)));
      const x2 =
        latestSig.status === 'LIVE'
          ? Math.max(x1 + 56, chartW - 8)
          : Math.min(chartW - 6, Math.max(x1 + 24, Math.round(X(latestSig.endIdx))));
      const boxW = Math.max(14, x2 - x1);

      const yEntry = Y(latestSig.entry);
      const fixedInitialSl = latestSig.initialSl ?? latestSig.sl;
      const yInitialSl = Y(fixedInitialSl);
      const yT1 = Y(latestSig.t1);
      const yT2 = Y(latestSig.t2);
      const yT3 = Y(latestSig.t3);

      if (
        Number.isFinite(yEntry) &&
        Number.isFinite(yInitialSl) &&
        Number.isFinite(yT3)
      ) {
        const greenTop = Math.round(Math.min(yEntry, yT3));
        const greenH = Math.max(4, Math.round(Math.abs(yT3 - yEntry)));
        ctx.fillStyle = 'rgba(16, 185, 129, 0.14)';
        ctx.fillRect(x1, greenTop, boxW, greenH);
        ctx.strokeStyle = 'rgba(16, 185, 129, 0.42)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x1 + 0.5, greenTop + 0.5, boxW, greenH);

        const redTop = Math.round(Math.min(yEntry, yInitialSl));
        const redH = Math.max(4, Math.round(Math.abs(yInitialSl - yEntry)));
        ctx.fillStyle = 'rgba(244, 63, 94, 0.15)';
        ctx.fillRect(x1, redTop, boxW, redH);
        ctx.strokeStyle = 'rgba(244, 63, 94, 0.42)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x1 + 0.5, redTop + 0.5, boxW, redH);

        ctx.strokeStyle = 'rgba(16, 185, 129, 0.35)';
        ctx.setLineDash([4, 3]);
        for (const yt of [yT1, yT2]) {
          const sy = snap(yt);
          if (sy > 4 && sy < chartH - 4) {
            ctx.beginPath();
            ctx.moveTo(x1, sy);
            ctx.lineTo(x1 + boxW, sy);
            ctx.stroke();
          }
        }
        ctx.setLineDash([]);

        if (
          latestSig.trailSl != null &&
          Math.abs(latestSig.trailSl - fixedInitialSl) > 1e-4
        ) {
          const yTrail = snap(Y(latestSig.trailSl));
          if (yTrail > 4 && yTrail < chartH - 4) {
            ctx.strokeStyle = '#f59e0b';
            ctx.lineWidth = 1.2;
            ctx.setLineDash([5, 3]);
            ctx.beginPath();
            ctx.moveTo(x1, yTrail);
            ctx.lineTo(x1 + boxW, yTrail);
            ctx.stroke();
            ctx.setLineDash([]);
          }
        }

        const syEntry = snap(yEntry);
        ctx.strokeStyle = '#3b82f6';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(x1, syEntry);
        ctx.lineTo(x1 + boxW, syEntry);
        ctx.stroke();
      }
      ctx.lineWidth = 1;
    }

    // 6. NOVA Plan Levels (ENTRY / Fixed SL / Optional TRAIL / T1 / T2 / T3) with Vertical Anti-Overlap
    if ((p.showNova || p.showStrat) && p.plan && p.plan.startIdx <= end) {
      const rx0 = Math.max(0, Math.round(X(Math.max(p.plan.startIdx, start))));
      const rawLevels: Array<{
        price: number;
        rawY: number;
        label: string;
        color: string;
        dash: number[];
      }> = [
        {
          price: p.plan.base,
          rawY: Y(p.plan.base),
          label: `ENTRY: ${fmtPrice(p.plan.base, pStep)}`,
          color: '#2563eb',
          dash: [4, 3],
        },
        {
          price: p.plan.risk,
          rawY: Y(p.plan.risk),
          label: `SL: ${fmtPrice(p.plan.risk, pStep)}`,
          color: '#dc2626',
          dash: [4, 3],
        },
        {
          price: p.plan.z1,
          rawY: Y(p.plan.z1),
          label: `T1: ${fmtPrice(p.plan.z1, pStep)}`,
          color: '#16a34a',
          dash: [],
        },
        {
          price: p.plan.z2,
          rawY: Y(p.plan.z2),
          label: `T2: ${fmtPrice(p.plan.z2, pStep)}`,
          color: '#16a34a',
          dash: [],
        },
        {
          price: p.plan.z3,
          rawY: Y(p.plan.z3),
          label: `T3: ${fmtPrice(p.plan.z3, pStep)}`,
          color: '#15803d',
          dash: [],
        },
      ];

      if (p.plan.trail != null && Math.abs(p.plan.trail - p.plan.risk) > 1e-4) {
        rawLevels.push({
          price: p.plan.trail,
          rawY: Y(p.plan.trail),
          label: `TRAIL: ${fmtPrice(p.plan.trail, pStep)}`,
          color: '#d97706',
          dash: [5, 3],
        });
      }

      const visibleLevels = rawLevels.filter((lv) => lv.rawY >= 6 && lv.rawY <= chartH - 6);
      const placedLevels = resolveLabelYPositions(visibleLevels, 22, 14, chartH - 14);

      for (const lv of placedLevels) {
        const ly = snap(lv.rawY);
        const pillY = Math.round(lv.drawY);

        ctx.strokeStyle = lv.color;
        ctx.lineWidth = 1.25;
        ctx.setLineDash(lv.dash);
        ctx.beginPath();
        ctx.moveTo(rx0, ly);
        ctx.lineTo(chartW, ly);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = lv.color;
        ctx.beginPath();
        ctx.arc(chartW - 4, ly, 3, 0, Math.PI * 2);
        ctx.fill();

        ctx.font = 'bold 11px ui-monospace, monospace';
        const tw = ctx.measureText(lv.label).width + 14;
        const nearFib = Boolean(
          p.showFib &&
            p.autoFib &&
            p.autoFib.levels.some((fl) => Math.abs(Y(fl.price) - pillY) < 16)
        );
        const rightPad = nearFib ? 118 : 10;
        const bx = Math.max(rx0 + 4, chartW - tw - rightPad);

        drawRoundedRect(ctx, bx, pillY - 10, tw, 20, 5);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillText(lv.label, bx + 7, pillY + 3.5);
      }
      ctx.lineWidth = 1;
    }

    // 7. Overlay Indicators
    for (const po of p.indOuts) {
      if (po.pane) continue;
      if (po.out.fill) fillBetween(po.out.fill.a, po.out.fill.b, Y, po.out.fill.color);
      for (const l of po.out.lines) strokeSeries(l.v, Y, l.color, l.w || 1.5, l.dash);
    }

    // 8. Candles / Line / Area (Color-Batched + Odd-Width Centered Wicks)
    if (p.chartType === 'line' || p.chartType === 'area') {
      const i0 = Math.max(0, start - 1);
      const i1 = Math.min(n - 1, end + 1);
      ctx.beginPath();
      for (let i = i0; i <= i1; i++) {
        if (i === i0) ctx.moveTo(X(i), Y(p.candles[i].c));
        else ctx.lineTo(X(i), Y(p.candles[i].c));
      }
      if (p.chartType === 'area') {
        ctx.save();
        ctx.lineTo(X(i1), chartH);
        ctx.lineTo(X(i0), chartH);
        ctx.closePath();
        const gr = ctx.createLinearGradient(0, 0, 0, chartH);
        gr.addColorStop(0, 'rgba(37,99,235,0.28)');
        gr.addColorStop(1, 'rgba(37,99,235,0.02)');
        ctx.fillStyle = gr;
        ctx.fill();
        ctx.restore();
        ctx.beginPath();
        for (let i = i0; i <= i1; i++) {
          if (i === i0) ctx.moveTo(X(i), Y(p.candles[i].c));
          else ctx.lineTo(X(i), Y(p.candles[i].c));
        }
      }
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 1.8;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.lineWidth = 1;
    } else {
      const rawBodyW = Math.max(1, Math.round(barW * 0.72));
      // Odd integer width when barW >= 3 so 1px wick at xc + 0.5 sits dead-center
      const bodyW = barW >= 3 ? rawBodyW | 1 : rawBodyW;
      const halfBody = (bodyW - 1) >> 1;
      ctx.lineWidth = 1;

      // Pass 1: Batch Bullish Wicks
      ctx.strokeStyle = '#16a34a';
      ctx.beginPath();
      for (let i = start; i <= end; i++) {
        const k = rc[i];
        if (!k || k.c < k.o) continue;
        const wx = Math.round(X(i)) + 0.5;
        ctx.moveTo(wx, Math.round(Y(k.h)));
        ctx.lineTo(wx, Math.round(Y(k.l)));
      }
      ctx.stroke();

      // Pass 2: Batch Bearish Wicks
      ctx.strokeStyle = '#ef4444';
      ctx.beginPath();
      for (let i = start; i <= end; i++) {
        const k = rc[i];
        if (!k || k.c >= k.o) continue;
        const wx = Math.round(X(i)) + 0.5;
        ctx.moveTo(wx, Math.round(Y(k.h)));
        ctx.lineTo(wx, Math.round(Y(k.l)));
      }
      ctx.stroke();

      // Pass 3: Batch Bullish Bodies
      ctx.fillStyle = '#22c55e';
      for (let i = start; i <= end; i++) {
        const k = rc[i];
        if (!k || k.c < k.o) continue;
        const xc = Math.round(X(i));
        const bt = Math.round(Y(k.c));
        const bb = Math.round(Y(k.o));
        ctx.fillRect(xc - halfBody, bt, bodyW, Math.max(1, bb - bt));
      }

      // Pass 4: Batch Bearish Bodies
      ctx.fillStyle = '#f87171';
      for (let i = start; i <= end; i++) {
        const k = rc[i];
        if (!k || k.c >= k.o) continue;
        const xc = Math.round(X(i));
        const bt = Math.round(Y(k.o));
        const bb = Math.round(Y(k.c));
        ctx.fillRect(xc - halfBody, bt, bodyW, Math.max(1, bb - bt));
      }
    }

    // 9. Clean Auto Trendlines, Channels & Boxes (Zero Noisy Pill Badges, Stop-At-Break respected)
    if (p.showTL && p.activeDrawings.length) {
      for (const d of p.activeDrawings) {
        const sel = d.id === p.selectedTlId;
        if (d.kind === 'box') {
          const x1 = X(d.iStart);
          const x2 = X(d.iEnd);
          const y1 = Y(d.top);
          const y2 = Y(d.bot);
          const col = sel ? '#fbbf24' : '#f59e0b';
          ctx.strokeStyle = col;
          ctx.lineWidth = sel ? 2.2 : 1.5;
          ctx.setLineDash([]);
          ctx.strokeRect(x1, y1, Math.max(4, x2 - x1), Math.max(4, y2 - y1));

          if (!d.breakout) {
            const xExt = X(d.iEnd + 4);
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(x2, y1);
            ctx.lineTo(xExt, y1);
            ctx.moveTo(x2, y2);
            ctx.lineTo(xExt, y2);
            ctx.stroke();
            ctx.setLineDash([]);
          }

          for (const tp of d.touches) {
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.arc(X(tp.idx), Y(tp.price), sel ? 3.8 : 2.6, 0, Math.PI * 2);
            ctx.fill();
          }
          if (sel) {
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = col;
            ctx.lineWidth = 1.5;
            for (const [hx, hy] of [
              [x1, y1],
              [x2, y1],
              [x1, y2],
              [x2, y2],
            ]) {
              ctx.beginPath();
              ctx.arc(hx, hy, 4.2, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
          }
        } else if (d.kind === 'channel') {
          const eI = d.endIdx;
          const pEnd = d.p1 + d.slope * (eI - d.i1);
          const col =
            d.dir === 'up'
              ? sel
                ? '#34d399'
                : '#10b981'
              : sel
                ? '#fb7185'
                : '#f43f5e';
          ctx.strokeStyle = col;
          ctx.lineWidth = sel ? 2.4 : 1.7;
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(X(d.i1), Y(d.p1));
          ctx.lineTo(X(eI), Y(pEnd));
          ctx.moveTo(X(d.i1), Y(d.p1 + d.oppDelta));
          ctx.lineTo(X(eI), Y(pEnd + d.oppDelta));
          ctx.stroke();

          const extI = d.breakout ? eI : eI + 6;
          const pExt = d.p1 + d.slope * (extI - d.i1);
          if (!d.breakout) {
            ctx.setLineDash([5, 4]);
            ctx.lineWidth = sel ? 1.8 : 1.2;
            ctx.beginPath();
            ctx.moveTo(X(eI), Y(pEnd));
            ctx.lineTo(X(extI), Y(pExt));
            ctx.moveTo(X(eI), Y(pEnd + d.oppDelta));
            ctx.lineTo(X(extI), Y(pExt + d.oppDelta));
            ctx.stroke();
          }

          ctx.strokeStyle =
            d.dir === 'up' ? 'rgba(16,185,129,0.35)' : 'rgba(244,63,94,0.35)';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 4]);
          ctx.beginPath();
          ctx.moveTo(X(d.i1), Y(d.p1 + d.oppDelta / 2));
          ctx.lineTo(X(extI), Y(pExt + d.oppDelta / 2));
          ctx.stroke();
          ctx.setLineDash([]);

          for (const tp of d.touches) {
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.arc(X(tp.idx), Y(tp.price), sel ? 3.8 : 2.6, 0, Math.PI * 2);
            ctx.fill();
          }
          if (sel) {
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = col;
            ctx.lineWidth = 1.5;
            for (const [hx, hy] of [
              [X(d.i1), Y(d.p1)],
              [X(eI), Y(pEnd)],
              [X(d.i1), Y(d.p1 + d.oppDelta)],
              [X(eI), Y(pEnd + d.oppDelta)],
            ]) {
              ctx.beginPath();
              ctx.arc(hx, hy, 4.2, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
          }
        } else {
          const eI = d.endIdx;
          const pEnd = d.p1 + d.slope * (eI - d.i1);
          const isSup = d.role === 'support';
          const isHoriz = Math.abs(d.slope) < 1e-9;
          const col = isHoriz
            ? isSup
              ? sel
                ? '#22d3ee'
                : '#0891b2'
              : sel
                ? '#fb923c'
                : '#ea580c'
            : isSup
              ? sel
                ? '#34d399'
                : '#10b981'
              : sel
                ? '#fb7185'
                : '#f43f5e';
          ctx.strokeStyle = col;
          ctx.lineWidth = sel ? 2.5 : isHoriz ? 1.5 : 1.75;
          ctx.setLineDash(isHoriz ? [6, 3] : []);
          ctx.beginPath();
          ctx.moveTo(X(d.i1), Y(d.p1));
          ctx.lineTo(X(eI), Y(pEnd));
          ctx.stroke();

          if (!d.breakout) {
            const extI = eI + 6;
            const pExt = d.p1 + d.slope * (extI - d.i1);
            ctx.setLineDash([4, 4]);
            ctx.lineWidth = sel ? 1.8 : 1.2;
            ctx.beginPath();
            ctx.moveTo(X(eI), Y(pEnd));
            ctx.lineTo(X(extI), Y(pExt));
            ctx.stroke();
          }
          ctx.setLineDash([]);

          for (const tp of d.touches) {
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.arc(X(tp.idx), Y(tp.price), sel ? 3.8 : 2.6, 0, Math.PI * 2);
            ctx.fill();
          }
          if (sel) {
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = col;
            ctx.lineWidth = 1.5;
            for (const [hx, hy] of [
              [X(d.i1), Y(d.p1)],
              [X(d.i2), Y(d.p2)],
              [X(eI), Y(pEnd)],
            ]) {
              ctx.beginPath();
              ctx.arc(hx, hy, 4.2, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
          }
        }
      }
      ctx.lineWidth = 1;
    }

    // 10. NOVA Structure + Clean Signal Markers
    if (p.showNova) {
      for (const s of p.structs) {
        if (s.idx < start || s.idx > end) continue;
        const x = X(s.idx);
        if (s.kind === 'BOS' || s.kind === 'CHoCH') {
          const ly = snap(Y(s.level ?? s.price));
          const x0 = s.fromIdx != null ? Math.max(0, X(s.fromIdx)) : Math.max(0, x - barW * 6);
          ctx.strokeStyle = s.bull ? 'rgba(22,163,74,0.60)' : 'rgba(220,38,38,0.60)';
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(x0, ly);
          ctx.lineTo(x, ly);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.font = 'bold 8.5px sans-serif';
          ctx.fillStyle = s.bull ? '#16a34a' : '#dc2626';
          ctx.textAlign = 'center';
          ctx.fillText(s.kind, (x0 + x) / 2, s.bull ? ly - 4 : ly + 10);
          ctx.textAlign = 'left';
        } else {
          const y = Y(s.price);
          drawPill(
            ctx,
            s.kind,
            x,
            s.kind === 'HH' || s.kind === 'LH' ? y - 10 : y + 10,
            s.bull ? 'rgba(22,163,74,0.75)' : 'rgba(220,38,38,0.75)',
            '#fff',
            'bold 8px sans-serif',
            4,
            12
          );
        }
      }

      for (let sIdx = 0; sIdx < p.signals.length; sIdx++) {
        const sig = p.signals[sIdx];
        if (sig.idx < start || sig.idx > end) continue;
        const isLatest = sIdx === p.signals.length - 1;
        const x = X(sig.idx);
        const y = Y(sig.price);
        const isBuy = sig.side === 'BUY';
        const isAPlus = sig.grade === 'A+';
        const ay = isBuy ? Math.min(chartH - 22, y + 6) : Math.max(22, y - 6);

        ctx.save();
        ctx.fillStyle = isBuy ? '#10b981' : '#f43f5e';
        ctx.beginPath();
        if (isBuy) {
          ctx.moveTo(x, ay);
          ctx.lineTo(x - 5.5, ay + 8.5);
          ctx.lineTo(x + 5.5, ay + 8.5);
        } else {
          ctx.moveTo(x, ay);
          ctx.lineTo(x - 5.5, ay - 8.5);
          ctx.lineTo(x + 5.5, ay - 8.5);
        }
        ctx.closePath();
        ctx.fill();

        if (isLatest) {
          const py = isBuy ? Math.min(chartH - 14, ay + 20) : Math.max(14, ay - 20);
          ctx.shadowColor = isBuy ? 'rgba(16,185,129,0.85)' : 'rgba(244,63,94,0.85)';
          ctx.shadowBlur = isAPlus ? 12 : 6;
          ctx.font = 'bold 11px sans-serif';
          const padX = 9;
          const ph = 20;
          const pw = ctx.measureText(sig.kind).width + padX * 2;
          const px = Math.max(4, Math.min(chartW - pw - 4, x - pw / 2));
          ctx.fillStyle = isBuy ? '#059669' : '#e11d48';
          drawRoundedRect(ctx, px, py - ph / 2, pw, ph, 5);
          ctx.fill();

          if (isAPlus) {
            ctx.strokeStyle = '#fde047';
            ctx.lineWidth = 1.4;
            ctx.stroke();
          }
          ctx.shadowBlur = 0;
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(sig.kind, px + pw / 2, py + 0.5);
        }
        ctx.restore();
      }
    }

    // 10B. Top-Right Strategy Summary Pill Only
    if ((p.showNova || p.showStrat) && p.stratOverlay) {
      renderStrategyTradesOverlay({
        ctx,
        overlay: p.stratOverlay,
        start,
        end,
        chartW,
        chartH,
        X,
        Y,
        drawBoxes: false,
      });
    }

    // 11A. LTP Dashed Line inside Plot Area
    if (p.ltp > 0) {
      const y = snap(Y(p.ltp));
      if (y > 4 && y < chartH - 4) {
        const up = p.candles[n - 1] ? p.candles[n - 1].c >= p.candles[n - 1].o : true;
        ctx.strokeStyle = up ? 'rgba(15,118,110,0.45)' : 'rgba(185,28,28,0.45)';
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(chartW, y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    ctx.restore(); // End of Main Plot Area Clip (0..chartW)

    // -------------------------------------------------------------------------
    // B. RIGHT-SIDE PRICE AXIS PANE (chartW..W)
    // -------------------------------------------------------------------------
    ctx.save();
    ctx.beginPath();
    ctx.rect(chartW, 0, priceW, mainH);
    ctx.clip();

    ctx.strokeStyle = TH.paneSep;
    ctx.beginPath();
    ctx.moveTo(chartW + 0.5, 0);
    ctx.lineTo(chartW + 0.5, chartH);
    ctx.stroke();

    for (let pr = Math.ceil(minP / pStep) * pStep; pr <= maxP + pStep * 0.01; pr += pStep) {
      const y = snap(Y(pr));
      if (y < 8 || y > chartH - 8) continue;
      ctx.fillStyle = TH.axisTxt;
      ctx.font = '11.5px ui-monospace, monospace';
      ctx.fillText(fmtPrice(pr, pStep), chartW + 8, y + 4);
      ctx.strokeStyle = TH.axisLine;
      ctx.beginPath();
      ctx.moveTo(chartW, y);
      ctx.lineTo(chartW + 5, y);
      ctx.stroke();
    }

    // 11B. LTP Price Badge & Countdown Timer in Price Axis Gutter
    if (p.ltp > 0) {
      const y = Math.round(Y(p.ltp));
      if (y > 4 && y < chartH - 4) {
        const up = p.candles[n - 1] ? p.candles[n - 1].c >= p.candles[n - 1].o : true;
        ctx.fillStyle = up ? '#0f766e' : '#dc2626';
        ctx.fillRect(chartW + 1, y - 11, priceW - 2, 22);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 11.5px monospace';
        ctx.textAlign = 'right';
        ctx.fillText(fmtPrice(p.ltp, pStep), chartW + priceW - 8, y + 4);
        ctx.textAlign = 'left';

        const tfSecC = TF_SEC[p.timeframe];
        if (tfSecC && n) {
          const nowS = Date.now() / 1000;
          const bs = bucketStart(nowS, p.timeframe);
          const sc = bucketStart(nowS, 'D') + 15 * 3600 + 30 * 60;
          const lastT = p.candles[n - 1].t > 1e12 ? p.candles[n - 1].t / 1000 : p.candles[n - 1].t;
          const rem = Math.floor(Math.min(bs + tfSecC, sc) - nowS);
          if (rem > 0 && nowS < sc && bucketStart(lastT, p.timeframe) === bs) {
            const hh = Math.floor(rem / 3600);
            const mm = Math.floor((rem % 3600) / 60);
            const ss = rem % 60;
            const txt = hh > 0 ? `${hh}:${p2(mm)}:${p2(ss)}` : `${p2(mm)}:${p2(ss)}`;
            const by = y + 29 <= chartH ? y + 13 : y - 29;
            ctx.fillStyle = '#334155';
            ctx.fillRect(chartW + 1, by, priceW - 2, 16);
            ctx.fillStyle = '#fff';
            ctx.font = 'bold 10px monospace';
            ctx.textAlign = 'center';
            ctx.fillText(txt, chartW + priceW / 2, by + 12);
            ctx.textAlign = 'left';
          }
        }
      }
    }
    ctx.restore(); // End of Right-Side Price Axis Clip

    // -------------------------------------------------------------------------
    // 12. SUB-PANES (RSI / MACD / Volume / etc. — Plot & Axis clipped separately)
    // -------------------------------------------------------------------------
    panes.forEach((po, idx) => {
      const y0 = mainH + idx * paneH;
      const out = po.out;

      let lo = Infinity;
      let hi = -Infinity;
      for (let i = start; i <= end; i++) {
        for (const l of out.lines) {
          if (Number.isFinite(l.v[i])) {
            lo = Math.min(lo, l.v[i]);
            hi = Math.max(hi, l.v[i]);
          }
        }
        if (out.hist && Number.isFinite(out.hist.v[i])) {
          lo = Math.min(lo, out.hist.v[i]);
          hi = Math.max(hi, out.hist.v[i]);
        }
      }
      if (out.hist) {
        lo = Math.min(lo, 0);
        hi = Math.max(hi, 0);
      }
      if (out.range) {
        lo = out.range[0];
        hi = out.range[1];
      } else if (hi > lo) {
        const pd = (hi - lo) * 0.08;
        lo -= out.hist?.mode === 'candle' ? 0 : pd;
        hi += pd;
      }
      if (!(hi > lo)) {
        lo = Number.isFinite(lo) ? lo - 1 : 0;
        hi = Number.isFinite(hi) ? hi + 1 : 1;
      }

      const top = y0 + 8;
      const bot = y0 + paneH - 5;
      const Yp = (val: number) => bot - ((val - lo) / (hi - lo)) * (bot - top);

      // Sub-pane Plot Clip (0..chartW)
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, y0, chartW, paneH);
      ctx.clip();
      ctx.fillStyle = TH.bg;
      ctx.fillRect(0, y0, chartW, paneH);
      ctx.strokeStyle = TH.axisLine;
      ctx.beginPath();
      ctx.moveTo(0, y0 + 0.5);
      ctx.lineTo(chartW, y0 + 0.5);
      ctx.stroke();

      if (out.hist) {
        const h = out.hist;
        const base = Math.round(Yp(0));
        const rawBw = Math.max(1, Math.round(barW * 0.7));
        const bw = barW >= 3 ? rawBw | 1 : rawBw;
        const halfBw = (bw - 1) >> 1;
        for (let i = start; i <= end; i++) {
          const val = h.v[i];
          if (!Number.isFinite(val)) continue;
          const yVal = Math.round(Yp(val));
          ctx.fillStyle =
            (h.mode === 'candle' ? p.candles[i].c >= p.candles[i].o : val >= 0) ? h.up : h.down;
          ctx.fillRect(
            Math.round(X(i)) - halfBw,
            Math.min(yVal, base),
            bw,
            Math.max(1, Math.abs(base - yVal))
          );
        }
      }
      for (const l of out.lines) strokeSeries(l.v, Yp, l.color, l.w || 1.4, l.dash);
      ctx.restore();

      // Sub-pane Right Axis Clip (chartW..W)
      ctx.save();
      ctx.beginPath();
      ctx.rect(chartW, y0, priceW, paneH);
      ctx.clip();
      ctx.fillStyle = TH.bg;
      ctx.fillRect(chartW, y0, priceW, paneH);
      ctx.strokeStyle = TH.axisLine;
      ctx.beginPath();
      ctx.moveTo(chartW, y0 + 0.5);
      ctx.lineTo(W, y0 + 0.5);
      ctx.stroke();
      ctx.strokeStyle = TH.paneSep;
      ctx.beginPath();
      ctx.moveTo(chartW + 0.5, y0);
      ctx.lineTo(chartW + 0.5, y0 + paneH);
      ctx.stroke();
      ctx.fillStyle = TH.axisTxt;
      ctx.font = '10.5px ui-monospace, monospace';
      for (const val of [hi, (hi + lo) / 2, lo]) {
        ctx.fillText(
          fmtNum(val),
          chartW + 6,
          Math.max(y0 + 11, Math.min(y0 + paneH - 3, Yp(val) + 3))
        );
      }
      ctx.restore();
    });

    // 13. Time Axis
    const ay = H - AXIS_H;
    ctx.fillStyle = TH.bg;
    ctx.fillRect(0, ay, W, AXIS_H);
    ctx.strokeStyle = TH.axisLine;
    ctx.beginPath();
    ctx.moveTo(0, ay + 0.5);
    ctx.lineTo(W, ay + 0.5);
    ctx.stroke();
    ctx.fillStyle = TH.axisTxt;
    ctx.textAlign = 'center';
    for (const tk of ticks) {
      const tx = snap(X(tk.i));
      if (tx < 16 || tx > chartW - 16) continue;
      ctx.strokeStyle = TH.axisLine;
      ctx.beginPath();
      ctx.moveTo(tx, ay);
      ctx.lineTo(tx, ay + 4);
      ctx.stroke();
      ctx.font = tk.day ? 'bold 11px ui-monospace, monospace' : '11px ui-monospace, monospace';
      ctx.fillText(tk.text, tx, ay + 16);
    }
    ctx.font = 'bold 10px ui-monospace, monospace';
    ctx.fillText('IST', chartW + priceW / 2, ay + 15);
    ctx.textAlign = 'left';

    // 14. Crosshair
    if (p.cross && p.cross.x < chartW) {
      const idx = Math.max(
        0,
        Math.min(n - 1, Math.round(rightIdx + 0.5 - (chartW - p.cross.x) / barW))
      );
      const k = p.candles[idx];
      if (k) {
        const cx = snap(X(idx));
        const cy = snap(Math.max(0, Math.min(H, p.cross.y)));
        ctx.strokeStyle = TH.crossLine;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, 0);
        ctx.lineTo(cx, H - AXIS_H);
        ctx.moveTo(0, cy);
        ctx.lineTo(chartW, cy);
        ctx.stroke();
        ctx.setLineDash([]);
        if (cy <= chartH) {
          ctx.fillStyle = TH.tagBg;
          ctx.fillRect(chartW + 1, Math.round(cy) - 11, priceW - 2, 22);
          ctx.fillStyle = '#fff';
          ctx.font = 'bold 11px monospace';
          ctx.textAlign = 'right';
          ctx.fillText(
            fmtPrice(maxP - (cy / chartH) * (maxP - minP), pStep),
            chartW + priceW - 8,
            Math.round(cy) + 4
          );
        }
        const tl =
          p.timeframe === 'D' || p.timeframe === 'W' || p.timeframe === 'M'
            ? fmtDay(k.t)
            : `${fmtDay(k.t)} ${fmtHM(k.t)}`;
        ctx.font = 'bold 10.5px monospace';
        const tw = ctx.measureText(tl).width + 10;
        const tx = Math.max(2, Math.min(chartW - tw - 2, cx - tw / 2));
        ctx.fillStyle = TH.tagBg;
        ctx.fillRect(tx, H - 20, tw, 17);
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'left';
        ctx.fillText(tl, tx + 5, H - 8);
      }
    }

    // 15. OHLC Strip
    const k = p.candles[p.legIdx >= 0 ? p.legIdx : n - 1];
    if (k) {
      const chg = k.o ? ((k.c - k.o) / k.o) * 100 : 0;
      const txt = `O ${fmtPrice(k.o, pStep)}  H ${fmtPrice(k.h, pStep)}  L ${fmtPrice(
        k.l,
        pStep
      )}  C ${fmtPrice(k.c, pStep)}  ${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`;
      ctx.font = 'bold 11px monospace';
      ctx.fillStyle = TH.stripBg;
      ctx.fillRect(4, 4, Math.min(ctx.measureText(txt).width + 12, chartW - 8), 19);
      ctx.fillStyle = k.c >= k.o ? TH.stripUp : TH.stripDn;
      ctx.fillText(txt, 10, 17);
    }

    return { min: minP, max: maxP, chartH };
  } catch (err: any) {
    ctx.fillStyle = '#ef4444';
    ctx.font = '12px monospace';
    ctx.fillText(`Draw error: ${err?.message || err}`, 16, 40);
    return null;
  }
}