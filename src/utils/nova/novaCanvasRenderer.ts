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

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, mainH);
    ctx.clip();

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

    for (let pr = Math.ceil(minP / pStep) * pStep; pr <= maxP + pStep * 0.01; pr += pStep) {
      const y = Y(pr);
      if (y < 2 || y > chartH - 2) continue;
      ctx.strokeStyle = TH.grid;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(chartW, y);
      ctx.stroke();
      ctx.fillStyle = TH.axisTxt;
      ctx.font = '11.5px ui-monospace, monospace';
      ctx.fillText(fmtPrice(pr, pStep), chartW + 8, y + 4);
      ctx.strokeStyle = TH.axisLine;
      ctx.beginPath();
      ctx.moveTo(chartW, y);
      ctx.lineTo(chartW + 5, y);
      ctx.stroke();
    }

    ctx.strokeStyle = TH.grid;
    for (const tk of ticks) {
      const gx = Math.round(X(tk.i)) + 0.5;
      if (gx >= 0 && gx <= chartW) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, chartH);
        ctx.stroke();
      }
    }
    ctx.strokeStyle = TH.paneSep;
    ctx.beginPath();
    ctx.moveTo(chartW + 0.5, 0);
    ctx.lineTo(chartW + 0.5, chartH);
    ctx.stroke();

    // 1. Independent Standard Pivots
    if (p.showPivots && p.pivots.length) {
      let lastPillY = -999;
      for (const pv of p.pivots) {
        const y = Y(pv.price);
        if (y < 4 || y > chartH - 4) continue;
        ctx.strokeStyle = pv.color + '88';
        ctx.lineWidth = pv.label === 'PP' ? 1.3 : 1;
        ctx.setLineDash(pv.label === 'PP' ? [6, 3] : [3, 4]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(chartW, y);
        ctx.stroke();
        ctx.setLineDash([]);

        if (Math.abs(y - lastPillY) >= 19) {
          ctx.fillStyle = pv.color;
          ctx.font = 'bold 10.5px ui-monospace, monospace';
          const tag = `${pv.label} ${fmtPrice(pv.price, pStep)}`;
          const tw = ctx.measureText(tag).width + 10;
          drawRoundedRect(ctx, 4, y - 9, tw, 18, 3);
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
        const y1 = Y(z.top);
        const y2 = Y(z.bot);
        const x0 = Math.max(0, X(Math.max(z.start, start)));
        ctx.fillStyle = 'rgba(239,68,68,0.05)';
        ctx.fillRect(x0, y1, chartW - x0, Math.max(4, y2 - y1));
        ctx.strokeStyle = 'rgba(248,113,113,0.35)';
        ctx.strokeRect(x0, y1, chartW - x0, Math.max(4, y2 - y1));
        ctx.fillStyle = 'rgba(220,38,38,0.75)';
        ctx.font = 'bold 9.5px sans-serif';
        ctx.fillText('Sell Liquidity', Math.min(chartW - 82, x0 + 6), y1 + 11);
      }
      for (const z of p.zones.buys) {
        const y1 = Y(z.top);
        const y2 = Y(z.bot);
        const x0 = Math.max(0, X(Math.max(z.start, start)));
        ctx.fillStyle = 'rgba(34,197,94,0.05)';
        ctx.fillRect(x0, y1, chartW - x0, Math.max(4, y2 - y1));
        ctx.strokeStyle = 'rgba(74,222,128,0.35)';
        ctx.strokeRect(x0, y1, chartW - x0, Math.max(4, y2 - y1));
        ctx.fillStyle = 'rgba(22,163,74,0.75)';
        ctx.font = 'bold 9.5px sans-serif';
        ctx.fillText('Buy Liquidity', Math.min(chartW - 82, x0 + 6), y2 - 4);
      }
      const drawZ = (z: (typeof p.obfvg.obs)[0]) => {
        if (z.end < start || z.start > end) return;
        const x1 = Math.max(0, X(Math.max(z.start, start)) - barW * 0.4);
        const x2 = Math.min(chartW, X(Math.min(z.end, end)) + barW * 0.4);
        const w = Math.max(barW * 2, x2 - x1);
        let y1 = Y(z.top);
        let y2 = Y(z.bot);
        if (y2 < -10 || y1 > chartH + 10) return;
        y1 = Math.max(0, Math.min(chartH, y1));
        y2 = Math.max(0, Math.min(chartH, y2));
        const topY = Math.min(y1, y2);
        ctx.fillStyle =
          z.kind === 'OB'
            ? z.bull
              ? 'rgba(34,197,94,0.06)'
              : 'rgba(239,68,68,0.06)'
            : z.bull
              ? 'rgba(14,165,233,0.05)'
              : 'rgba(249,115,22,0.05)';
        ctx.strokeStyle =
          z.kind === 'OB'
            ? z.bull
              ? 'rgba(22,163,74,0.42)'
              : 'rgba(239,68,68,0.42)'
            : z.bull
              ? 'rgba(2,132,199,0.38)'
              : 'rgba(234,88,12,0.38)';
        ctx.lineWidth = 0.9;
        ctx.fillRect(x1, topY, w, Math.max(4, Math.abs(y2 - y1)));
        ctx.strokeRect(x1, topY, w, Math.max(4, Math.abs(y2 - y1)));
        ctx.font = 'bold 9px sans-serif';
        ctx.fillStyle =
          z.kind === 'OB'
            ? z.bull
              ? '#16a34a'
              : '#dc2626'
            : z.bull
              ? '#0284c7'
              : '#ea580c';
        ctx.fillText(z.kind, x1 + 4, topY + 10);
      };
      p.obfvg.obs.forEach(drawZ);
      p.obfvg.fvgs.forEach(drawZ);
      for (const poi of p.obfvg.pois) {
        if (poi.idx < start || poi.idx > end) continue;
        const px = X(poi.idx);
        const py = Y(poi.price);
        if (py < 8 || py > chartH - 8) continue;
        ctx.fillStyle = poi.bull ? '#2563eb' : '#db2777';
        ctx.beginPath();
        ctx.arc(px, py, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = 'bold 9.5px sans-serif';
        ctx.fillText('+ POI', px + 5, py + 3);
      }
    }

    // 3. Auto Fibonacci Retracement
    if (p.showFib && p.autoFib) {
      const fx0 = Math.max(0, X(Math.min(p.autoFib.startIdx, p.autoFib.endIdx)));
      const fx1 = chartW;
      const gyTop = Y(p.autoFib.goldenTop);
      const gyBot = Y(p.autoFib.goldenBot);
      if (gyBot > 0 && gyTop < chartH) {
        ctx.fillStyle = p.autoFib.inGoldenZone
          ? dk
            ? 'rgba(234,179,8,0.11)'
            : 'rgba(234,179,8,0.10)'
          : dk
            ? 'rgba(234,179,8,0.05)'
            : 'rgba(234,179,8,0.06)';
        ctx.fillRect(fx0, gyTop, Math.max(0, fx1 - fx0), Math.max(2, gyBot - gyTop));
      }
      ctx.strokeStyle = dk ? 'rgba(148,163,184,0.38)' : 'rgba(100,116,139,0.42)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(X(p.autoFib.startIdx), Y(p.autoFib.startPrice));
      ctx.lineTo(X(p.autoFib.endIdx), Y(p.autoFib.endPrice));
      ctx.stroke();
      ctx.setLineDash([]);

      for (const lv of p.autoFib.levels) {
        const ly = Y(lv.price);
        if (ly < 6 || ly > chartH - 6) continue;
        ctx.strokeStyle = lv.color + (lv.isGolden ? 'bb' : lv.isExt ? '77' : '88');
        ctx.lineWidth = lv.isGolden ? 1.4 : 1;
        ctx.setLineDash(lv.isExt ? [5, 4] : []);
        ctx.beginPath();
        ctx.moveTo(fx0, ly);
        ctx.lineTo(fx1, ly);
        ctx.stroke();
        ctx.setLineDash([]);

        const txt = `${lv.label} (${fmtPrice(lv.price, pStep)})`;
        ctx.font = lv.isGolden
          ? 'bold 11px ui-monospace, monospace'
          : 'bold 10.5px ui-monospace, monospace';
        const tw = ctx.measureText(txt).width;
        const lx = Math.max(fx0 + 4, fx1 - tw - 6);
        ctx.fillStyle = dk ? 'rgba(11,18,32,0.82)' : 'rgba(255,255,255,0.86)';
        ctx.fillRect(lx - 3, ly - 12, tw + 6, 14);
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
          ctx.fillStyle = sel ? 'rgba(245,158,11,0.12)' : 'rgba(245,158,11,0.05)';
          ctx.fillRect(x1, y1, Math.max(4, x2 - x1), Math.max(4, y2 - y1));
        } else if (d.kind === 'channel') {
          const eI = d.endIdx + 8;
          const pEnd = d.p1 + d.slope * (eI - d.i1);
          ctx.fillStyle =
            d.dir === 'up'
              ? sel
                ? 'rgba(16,185,129,0.10)'
                : 'rgba(16,185,129,0.04)'
              : sel
                ? 'rgba(244,63,94,0.10)'
                : 'rgba(244,63,94,0.04)';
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

    // 5B. Unified R:R Boxes for every ★ BUY / ★ SELL Signal (Red SL + Green Target Box)
    if ((p.showNova || p.showStrat) && p.signals.length > 0) {
      for (let sIdx = 0; sIdx < p.signals.length; sIdx++) {
        const sig = p.signals[sIdx];
        const isLatest = sIdx === p.signals.length - 1;
        if (sig.endIdx < start - 4 || sig.idx > end + 4) continue;

        const x1 = Math.max(0, X(sig.idx));
        const x2 =
          isLatest && sig.status === 'LIVE'
            ? Math.max(x1 + 56, chartW - 8)
            : Math.min(chartW - 4, Math.max(x1 + 18, X(sig.endIdx)));
        const boxW = Math.max(12, x2 - x1);

        const yEntry = Y(sig.entry);
        const ySl = Y(sig.sl);
        const yT1 = Y(sig.t1);
        const yT2 = Y(sig.t2);
        const yT3 = Y(sig.t3);
        const yTarget = isLatest ? yT3 : yT2;

        if (
          !Number.isFinite(yEntry) ||
          !Number.isFinite(ySl) ||
          !Number.isFinite(yTarget)
        ) {
          continue;
        }

        // Green Reward Box (Entry -> Target)
        const greenTop = Math.min(yEntry, yTarget);
        const greenH = Math.max(4, Math.abs(yTarget - yEntry));
        ctx.fillStyle = isLatest ? 'rgba(16, 185, 129, 0.16)' : 'rgba(16, 185, 129, 0.11)';
        ctx.fillRect(x1, greenTop, boxW, greenH);
        ctx.strokeStyle = isLatest ? 'rgba(16, 185, 129, 0.45)' : 'rgba(16, 185, 129, 0.28)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x1, greenTop, boxW, greenH);

        // Red Risk Box (Entry -> SL)
        const redTop = Math.min(yEntry, ySl);
        const redH = Math.max(4, Math.abs(ySl - yEntry));
        ctx.fillStyle = isLatest ? 'rgba(244, 63, 94, 0.17)' : 'rgba(244, 63, 94, 0.12)';
        ctx.fillRect(x1, redTop, boxW, redH);
        ctx.strokeStyle = isLatest ? 'rgba(244, 63, 94, 0.45)' : 'rgba(244, 63, 94, 0.28)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x1, redTop, boxW, redH);

        // Internal T1 & T2 dashed guide lines inside the Green Box
        ctx.strokeStyle = 'rgba(16, 185, 129, 0.35)';
        ctx.setLineDash([4, 3]);
        for (const yt of isLatest ? [yT1, yT2] : [yT1]) {
          if (yt > 4 && yt < chartH - 4) {
            ctx.beginPath();
            ctx.moveTo(x1, yt);
            ctx.lineTo(x1 + boxW, yt);
            ctx.stroke();
          }
        }
        ctx.setLineDash([]);

        // Entry divider line inside the R:R Box
        ctx.strokeStyle = '#3b82f6';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(x1, yEntry);
        ctx.lineTo(x1 + boxW, yEntry);
        ctx.stroke();

        // R:R Header Badge on top of the box
        const sideTag = sig.side === 'BUY' ? 'CE' : 'PE';
        const rText = `${sig.netR >= 0 ? '+' : ''}${sig.netR}R`;
        const boxLabel =
          sig.status === 'LIVE'
            ? `● LIVE ${sideTag} · ${rText}`
            : `${sideTag} ${rText}`;
        const topBoxY = Math.max(16, Math.min(greenTop, redTop) - 10);
        const pillColor =
          sig.status === 'SL'
            ? '#dc2626'
            : sig.status === 'LIVE'
              ? '#2563eb'
              : '#059669';
        drawPill(
          ctx,
          boxLabel,
          Math.max(46, Math.min(chartW - 60, x1 + boxW / 2)),
          topBoxY,
          pillColor,
          '#ffffff',
          'bold 10px ui-monospace, monospace',
          6,
          16
        );
      }
      ctx.lineWidth = 1;
    }

    // 6. NOVA Plan Levels (ENTRY / SL / T1 / T2 / T3) for Latest Signal
    if ((p.showNova || p.showStrat) && p.plan && p.plan.startIdx <= end) {
      const rx0 = Math.max(0, X(Math.max(p.plan.startIdx, start)));
      const levels = [
        { price: p.plan.base, label: `ENTRY: ${fmtPrice(p.plan.base, pStep)}`, color: '#2563eb', dash: [4, 3] },
        { price: p.plan.risk, label: `SL: ${fmtPrice(p.plan.risk, pStep)}`, color: '#dc2626', dash: [4, 3] },
        { price: p.plan.z1, label: `T1: ${fmtPrice(p.plan.z1, pStep)}`, color: '#16a34a', dash: [] as number[] },
        { price: p.plan.z2, label: `T2: ${fmtPrice(p.plan.z2, pStep)}`, color: '#16a34a', dash: [] as number[] },
        { price: p.plan.z3, label: `T3: ${fmtPrice(p.plan.z3, pStep)}`, color: '#15803d', dash: [] as number[] },
      ];
      for (const lv of levels) {
        const ly = Y(lv.price);
        if (ly < 4 || ly > chartH - 4) continue;
        ctx.strokeStyle = lv.color;
        ctx.lineWidth = 1.3;
        ctx.setLineDash(lv.dash);
        ctx.beginPath();
        ctx.moveTo(rx0, ly);
        ctx.lineTo(chartW, ly);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = lv.color;
        ctx.beginPath();
        ctx.arc(chartW - 4, ly, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = 'bold 11.5px ui-monospace, monospace';
        const tw = ctx.measureText(lv.label).width + 14;
        const nearFib = Boolean(
          p.showFib &&
            p.autoFib &&
            p.autoFib.levels.some((fl) => Math.abs(Y(fl.price) - ly) < 16)
        );
        const rightPad = nearFib ? 116 : 10;
        const bx = Math.max(rx0 + 4, chartW - tw - rightPad);
        drawRoundedRect(ctx, bx, ly - 10.5, tw, 21, 5);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillText(lv.label, bx + 7, ly + 4);
      }
      ctx.lineWidth = 1;
    }

    // 7. Overlay Indicators
    for (const po of p.indOuts) {
      if (po.pane) continue;
      if (po.out.fill) fillBetween(po.out.fill.a, po.out.fill.b, Y, po.out.fill.color);
      for (const l of po.out.lines) strokeSeries(l.v, Y, l.color, l.w || 1.5, l.dash);
    }

    // 8. Candles / Line / Area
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
      const bodyW = Math.max(1, Math.round(barW * 0.72));
      ctx.lineWidth = 1;
      for (let i = start; i <= end; i++) {
        const k = rc[i];
        if (!k) continue;
        const xc = Math.round(X(i));
        const isUp = k.c >= k.o;
        ctx.strokeStyle = isUp ? '#16a34a' : '#ef4444';
        ctx.fillStyle = isUp ? '#22c55e' : '#f87171';
        ctx.beginPath();
        ctx.moveTo(xc + 0.5, Math.round(Y(k.h)));
        ctx.lineTo(xc + 0.5, Math.round(Y(k.l)));
        ctx.stroke();
        const bt = Math.round(Y(Math.max(k.o, k.c)));
        const bb = Math.round(Y(Math.min(k.o, k.c)));
        ctx.fillRect(xc - Math.floor(bodyW / 2), bt, bodyW, Math.max(1, bb - bt));
      }
    }

    // 9. Auto Trendlines, Channels & Boxes Borders
    if (p.showTL && p.activeDrawings.length) {
      for (const d of p.activeDrawings) {
        const sel = d.id === p.selectedTlId;
        const pinTag = d.pinned ? '📌 ' : '';
        if (d.kind === 'box') {
          const x1 = X(d.iStart);
          const x2 = X(d.iEnd);
          const xExt = X(d.iEnd + 4);
          const y1 = Y(d.top);
          const y2 = Y(d.bot);
          const col = sel ? '#fbbf24' : '#f59e0b';
          ctx.strokeStyle = col;
          ctx.lineWidth = sel ? 2.4 : 1.7;
          ctx.setLineDash([]);
          ctx.strokeRect(x1, y1, Math.max(4, x2 - x1), Math.max(4, y2 - y1));
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(x2, y1);
          ctx.lineTo(xExt, y1);
          ctx.moveTo(x2, y2);
          ctx.lineTo(xExt, y2);
          ctx.stroke();
          ctx.setLineDash([]);
          for (const tp of d.touches) {
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.arc(X(tp.idx), Y(tp.price), sel ? 4.2 : 3.2, 0, Math.PI * 2);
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
              ctx.arc(hx, hy, 4.4, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
          }
          drawPill(
            ctx,
            `${pinTag}${d.label}`,
            Math.max(66, Math.min(chartW - 66, (x1 + x2) / 2)),
            Math.max(14, y1 - 12),
            '#d97706',
            '#fff',
            'bold 10.5px sans-serif',
            7,
            18
          );
          if (d.breakout) {
            const bx = X(d.breakout.idx);
            const by = Y(d.breakout.price);
            drawPill(
              ctx,
              d.breakout.dir === 'up' ? 'BOX BREAKOUT ↑' : 'BOX BREAKDOWN ↓',
              Math.min(chartW - 64, bx),
              d.breakout.dir === 'up' ? Math.max(16, by - 18) : Math.min(chartH - 16, by + 18),
              d.breakout.dir === 'up' ? '#059669' : '#dc2626',
              '#fff',
              'bold 10.5px sans-serif',
              7,
              18
            );
          }
        } else if (d.kind === 'channel') {
          const eI = d.endIdx;
          const extI = d.endIdx + 8;
          const midI = Math.floor((d.i1 + eI) / 2);
          const pEnd = d.p1 + d.slope * (eI - d.i1);
          const pExt = d.p1 + d.slope * (extI - d.i1);
          const pMid = d.p1 + d.slope * (midI - d.i1);
          const col =
            d.dir === 'up'
              ? sel
                ? '#34d399'
                : '#10b981'
              : sel
                ? '#fb7185'
                : '#f43f5e';
          ctx.strokeStyle = col;
          ctx.lineWidth = sel ? 2.6 : 1.9;
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(X(d.i1), Y(d.p1));
          ctx.lineTo(X(eI), Y(pEnd));
          ctx.moveTo(X(d.i1), Y(d.p1 + d.oppDelta));
          ctx.lineTo(X(eI), Y(pEnd + d.oppDelta));
          ctx.stroke();
          ctx.setLineDash([5, 4]);
          ctx.lineWidth = sel ? 2 : 1.4;
          ctx.beginPath();
          ctx.moveTo(X(eI), Y(pEnd));
          ctx.lineTo(X(extI), Y(pExt));
          ctx.moveTo(X(eI), Y(pEnd + d.oppDelta));
          ctx.lineTo(X(extI), Y(pExt + d.oppDelta));
          ctx.stroke();
          ctx.strokeStyle =
            d.dir === 'up' ? 'rgba(16,185,129,0.40)' : 'rgba(244,63,94,0.40)';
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
            ctx.arc(X(tp.idx), Y(tp.price), sel ? 4.2 : 3.2, 0, Math.PI * 2);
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
              ctx.arc(hx, hy, 4.4, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
          }
          const topMid = Math.max(pMid, pMid + d.oppDelta);
          drawPill(
            ctx,
            `${pinTag}${d.label}`,
            Math.max(72, Math.min(chartW - 140, X(midI))),
            Math.max(15, Y(topMid) - 13),
            d.dir === 'up' ? '#059669' : '#e11d48',
            '#fff',
            'bold 10.5px sans-serif',
            7,
            18
          );
          if (d.breakout) {
            const bx = X(d.breakout.idx);
            const by = Y(d.breakout.price);
            drawPill(
              ctx,
              d.breakout.dir === 'up' ? 'CH BREAKOUT ↑' : 'CH BREAKDOWN ↓',
              Math.min(chartW - 64, bx),
              d.breakout.dir === 'up' ? Math.max(16, by - 18) : Math.min(chartH - 16, by + 18),
              d.breakout.dir === 'up' ? '#059669' : '#dc2626',
              '#fff',
              'bold 10.5px sans-serif',
              7,
              18
            );
          }
        } else {
          const eI = d.endIdx;
          const extI = d.endIdx + 8;
          const midI = Math.floor((d.i1 + eI) / 2);
          const pEnd = d.p1 + d.slope * (eI - d.i1);
          const pExt = d.p1 + d.slope * (extI - d.i1);
          const pMid = d.p1 + d.slope * (midI - d.i1);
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
          ctx.lineWidth = sel ? 2.8 : isHoriz ? 1.7 : 2;
          ctx.setLineDash(isHoriz ? [6, 3] : []);
          ctx.beginPath();
          ctx.moveTo(X(d.i1), Y(d.p1));
          ctx.lineTo(X(eI), Y(pEnd));
          ctx.stroke();
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = sel ? 2 : 1.4;
          ctx.beginPath();
          ctx.moveTo(X(eI), Y(pEnd));
          ctx.lineTo(X(extI), Y(pExt));
          ctx.stroke();
          ctx.setLineDash([]);
          for (const tp of d.touches) {
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.arc(X(tp.idx), Y(tp.price), sel ? 4.2 : 3.2, 0, Math.PI * 2);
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
              ctx.arc(hx, hy, 4.4, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
          }
          drawPill(
            ctx,
            `${pinTag}${d.label}`,
            Math.max(64, Math.min(chartW - 140, X(midI))),
            isSup ? Math.min(chartH - 15, Y(pMid) + 14) : Math.max(15, Y(pMid) - 14),
            col,
            '#fff',
            'bold 10.5px sans-serif',
            7,
            18
          );
          if (d.breakout) {
            const bx = X(d.breakout.idx);
            const by = Y(d.breakout.price);
            drawPill(
              ctx,
              d.breakout.dir === 'up' ? 'TL BREAKOUT ↑' : 'TL BREAKDOWN ↓',
              Math.min(chartW - 64, bx),
              d.breakout.dir === 'up' ? Math.max(16, by - 18) : Math.min(chartH - 16, by + 18),
              d.breakout.dir === 'up' ? '#059669' : '#dc2626',
              '#fff',
              'bold 10.5px sans-serif',
              7,
              18
            );
          }
        }
      }
      ctx.lineWidth = 1;
    }

    // 10. NOVA Structure + ★ BUY / ★ SELL Signal Badges
    if (p.showNova) {
      for (const s of p.structs) {
        if (s.idx < start || s.idx > end) continue;
        const x = X(s.idx);
        if (s.kind === 'BOS' || s.kind === 'CHoCH') {
          const ly = Y(s.level ?? s.price);
          const x0 = s.fromIdx != null ? Math.max(0, X(s.fromIdx)) : Math.max(0, x - barW * 6);
          ctx.strokeStyle = s.bull ? 'rgba(22,163,74,0.65)' : 'rgba(220,38,38,0.65)';
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(x0, ly);
          ctx.lineTo(x, ly);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.font = 'bold 9px sans-serif';
          ctx.fillStyle = s.bull ? '#16a34a' : '#dc2626';
          ctx.textAlign = 'center';
          ctx.fillText(s.kind, (x0 + x) / 2, s.bull ? ly - 4 : ly + 11);
          ctx.textAlign = 'left';
        } else {
          const y = Y(s.price);
          drawPill(
            ctx,
            s.kind,
            x,
            s.kind === 'HH' || s.kind === 'LH' ? y - 10 : y + 10,
            s.bull ? 'rgba(22,163,74,0.8)' : 'rgba(220,38,38,0.8)',
            '#fff',
            'bold 8.5px sans-serif',
            4,
            13
          );
        }
      }
      for (const pt of p.patterns) {
        if (pt.idx < start || pt.idx > end) continue;
        ctx.font = 'bold 9.5px sans-serif';
        ctx.fillStyle = pt.bull ? '#0284c7' : '#b91c1c';
        ctx.textAlign = 'center';
        ctx.fillText(pt.label, X(pt.idx), pt.bull ? Y(pt.price) + 22 : Y(pt.price) - 20);
        ctx.textAlign = 'left';
      }

      for (const sig of p.signals) {
        if (sig.idx < start || sig.idx > end) continue;
        const x = X(sig.idx);
        const y = Y(sig.price);
        const isBuy = sig.side === 'BUY';
        const isAPlus = sig.grade === 'A+';
        const ay = isBuy ? Math.min(chartH - 22, y + 6) : Math.max(22, y - 6);
        const py = isBuy ? Math.min(chartH - 14, ay + 21) : Math.max(14, ay - 21);

        ctx.save();
        ctx.shadowColor = isBuy ? 'rgba(16,185,129,0.95)' : 'rgba(244,63,94,0.95)';
        ctx.shadowBlur = isAPlus ? 15 : 8;
        ctx.fillStyle = isBuy ? '#10b981' : '#f43f5e';
        ctx.beginPath();
        if (isBuy) {
          ctx.moveTo(x, ay);
          ctx.lineTo(x - 6, ay + 9);
          ctx.lineTo(x + 6, ay + 9);
        } else {
          ctx.moveTo(x, ay);
          ctx.lineTo(x - 6, ay - 9);
          ctx.lineTo(x + 6, ay - 9);
        }
        ctx.closePath();
        ctx.fill();

        ctx.font = isAPlus ? 'bold 12px sans-serif' : 'bold 11px sans-serif';
        const padX = isAPlus ? 10 : 8;
        const ph = isAPlus ? 22 : 19;
        const pw = ctx.measureText(sig.kind).width + padX * 2;
        const px = Math.max(4, Math.min(chartW - pw - 4, x - pw / 2));
        ctx.fillStyle = isBuy ? '#059669' : '#e11d48';
        drawRoundedRect(ctx, px, py - ph / 2, pw, ph, 6);
        ctx.fill();

        if (isAPlus) {
          ctx.strokeStyle = '#fde047';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(sig.kind, px + pw / 2, py + 0.5);
        ctx.restore();
      }
    }

    // 10B. Top-Right Strategy Summary Pill & Non-Duplicate Historical Backtest Boxes
    if ((p.showNova || p.showStrat) && p.stratOverlay) {
      const renderedSignalIndices = new Set(p.signals.map((s) => s.idx));
      renderStrategyTradesOverlay({
        ctx,
        overlay: p.stratOverlay,
        start,
        end,
        chartW,
        chartH,
        X,
        Y,
        skipIndices: renderedSignalIndices,
        drawBoxes: Boolean(p.showStrat),
      });
    }

    // 11. LTP Line + Timer Badge
    if (p.ltp > 0) {
      const y = Y(p.ltp);
      if (y > 4 && y < chartH - 4) {
        const up = p.candles[n - 1] ? p.candles[n - 1].c >= p.candles[n - 1].o : true;
        ctx.strokeStyle = up ? 'rgba(15,118,110,0.45)' : 'rgba(185,28,28,0.45)';
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(chartW, y);
        ctx.stroke();
        ctx.setLineDash([]);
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
    ctx.restore();

    // 12. Sub-Panes (RSI / MACD / Volume / etc.)
    panes.forEach((po, idx) => {
      const y0 = mainH + idx * paneH;
      const out = po.out;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, y0, W, paneH);
      ctx.clip();
      ctx.fillStyle = TH.bg;
      ctx.fillRect(0, y0, W, paneH);
      ctx.strokeStyle = TH.axisLine;
      ctx.beginPath();
      ctx.moveTo(0, y0 + 0.5);
      ctx.lineTo(W, y0 + 0.5);
      ctx.stroke();
      ctx.strokeStyle = TH.paneSep;
      ctx.beginPath();
      ctx.moveTo(chartW + 0.5, y0);
      ctx.lineTo(chartW + 0.5, y0 + paneH);
      ctx.stroke();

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

      if (out.hist) {
        const h = out.hist;
        const base = Yp(0);
        const bw = Math.max(1, Math.round(barW * 0.7));
        for (let i = start; i <= end; i++) {
          const val = h.v[i];
          if (!Number.isFinite(val)) continue;
          ctx.fillStyle =
            (h.mode === 'candle' ? p.candles[i].c >= p.candles[i].o : val >= 0) ? h.up : h.down;
          ctx.fillRect(
            Math.round(X(i)) - Math.floor(bw / 2),
            Math.min(Yp(val), base),
            bw,
            Math.max(1, Math.abs(base - Yp(val)))
          );
        }
      }
      for (const l of out.lines) strokeSeries(l.v, Yp, l.color, l.w || 1.4, l.dash);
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
      const tx = Math.round(X(tk.i)) + 0.5;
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
        const cx = Math.round(X(idx)) + 0.5;
        const cy = Math.max(0, Math.min(H, p.cross.y));
        ctx.strokeStyle = TH.crossLine;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, 0);
        ctx.lineTo(cx, H);
        ctx.moveTo(0, cy);
        ctx.lineTo(chartW, cy);
        ctx.stroke();
        ctx.setLineDash([]);
        if (cy <= chartH) {
          ctx.fillStyle = TH.tagBg;
          ctx.fillRect(chartW + 1, cy - 11, priceW - 2, 22);
          ctx.fillStyle = '#fff';
          ctx.font = 'bold 11px monospace';
          ctx.textAlign = 'right';
          ctx.fillText(
            fmtPrice(maxP - (cy / chartH) * (maxP - minP), pStep),
            chartW + priceW - 8,
            cy + 4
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