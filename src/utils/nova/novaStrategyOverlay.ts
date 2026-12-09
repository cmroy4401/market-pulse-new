// src/utils/nova/novaStrategyOverlay.ts
import type { Candle } from '../../types/nova.types';
import type { LabCandle } from '../../strategies/featureBuilder';
import {
  autoSelectBestStrategy,
  type AutoSelectionResult,
} from '../../strategies/autoStrategySelector';
import { runSelfImprovementAgent } from '../../ai-agents/selfImprovementAgent';
import type { BacktestTrade } from '../../strategies/walkForwardBacktester';
import { drawPill, drawRoundedRect } from './novaChartHelpers';

export interface ChartStrategyOverlayData {
  selection: AutoSelectionResult;
  strategyName: string;
  strategyVersion: string;
  winRate: number;
  totalR: number;
  passed: boolean;
  trades: BacktestTrade[];
}

const TF_MINUTES: Record<string, number> = {
  '1m': 1,
  '3m': 3,
  '5m': 5,
  '15m': 15,
  '30m': 30,
  '1h': 60,
  D: 1440,
  W: 10080,
  M: 43200,
};

export function computeChartStrategyOverlay(
  symbol: string,
  timeframe: string,
  candles: Candle[],
  forcedStrategy?: string | null
): ChartStrategyOverlayData | null {
  if (!candles || candles.length < 15) return null;

  const isSwing = timeframe === 'D' || timeframe === 'W' || timeframe === 'M';
  const tfMin = TF_MINUTES[timeframe] || 5;
  const maxBars = isSwing ? 420 : 320;
  const off = Math.max(0, candles.length - maxBars);
  const slice = off > 0 ? candles.slice(off) : candles;

  const labCandles: LabCandle[] = slice.map((c) => ({
    time: c.t,
    open: c.o,
    high: c.h,
    low: c.l,
    close: c.c,
    volume: c.v || 0,
  }));

  const mode = isSwing ? 'swing' : 'intraday';
  const exitMode = isSwing ? 'rr3' : 'rr2';

  const selection = autoSelectBestStrategy(symbol, labCandles, {
    mode,
    tfMin,
    exitMode,
    forcedStrategy,
  });

  const baseBest = selection.bestStrategy;
  if (!baseBest) return null;

  const evolve = runSelfImprovementAgent({
    symbol,
    candles: labCandles,
    baseReport: baseBest,
    mode,
    tfMin,
    exitMode,
  });

  const activeReport = evolve.activeReport ?? baseBest;

  const adjustedTrades = activeReport.trades.map((t) => ({
    ...t,
    entryIdx: t.entryIdx + off,
    exitIdx: t.exitIdx + off,
  }));

  return {
    selection,
    strategyName: evolve.baseStrategy || activeReport.strategy,
    strategyVersion: evolve.activeVersion || 'v1.0',
    winRate: activeReport.winRate,
    totalR: activeReport.totalR,
    passed: activeReport.passed,
    trades: adjustedTrades.slice(-14),
  };
}

export function renderStrategyTradesOverlay(params: {
  ctx: CanvasRenderingContext2D;
  overlay: ChartStrategyOverlayData;
  start: number;
  end: number;
  chartW: number;
  chartH: number;
  X: (idx: number) => number;
  Y: (price: number) => number;
  skipIndices?: Set<number>;
  drawBoxes?: boolean;
}) {
  const {
    ctx,
    overlay,
    start,
    end,
    chartW,
    chartH,
    X,
    Y,
    skipIndices,
    drawBoxes = true,
  } = params;

  ctx.save();

  if (drawBoxes && overlay.trades.length > 0) {
    for (const t of overlay.trades) {
      if (skipIndices?.has(t.entryIdx)) continue;

      const isOpen = t.status !== 'CLOSED';
      if (!isOpen && (t.exitIdx < start - 4 || t.entryIdx > end + 4)) continue;
      if (isOpen && t.entryIdx > end + 4) continue;

      const x1 = Math.max(0, X(t.entryIdx));
      const x2 = isOpen
        ? Math.max(x1 + 52, chartW - 8)
        : Math.min(chartW, Math.max(x1 + 16, X(t.exitIdx)));

      const yE = Y(t.entryPrice);
      const yS = Y(t.stopPrice);
      const yT = Y(t.targetPrice);

      if (
        !Number.isFinite(yE) ||
        !Number.isFinite(yS) ||
        !Number.isFinite(yT) ||
        (Math.max(yE, yS, yT) < 0 && Math.min(yE, yS, yT) > chartH)
      ) {
        continue;
      }

      const boxW = Math.max(10, x2 - x1);

      // Reward Zone (Green)
      ctx.fillStyle = isOpen ? 'rgba(16, 185, 129, 0.20)' : 'rgba(16, 185, 129, 0.12)';
      ctx.fillRect(x1, Math.min(yE, yT), boxW, Math.abs(yT - yE));

      // Risk Zone (Red)
      ctx.fillStyle = isOpen ? 'rgba(244, 63, 94, 0.20)' : 'rgba(244, 63, 94, 0.12)';
      ctx.fillRect(x1, Math.min(yE, yS), boxW, Math.abs(yS - yE));

      // Entry Line
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(x1, Math.round(yE) + 0.5);
      ctx.lineTo(x1 + boxW, Math.round(yE) + 0.5);
      ctx.stroke();

      // Closed exit dashed path
      if (!isOpen) {
        const yX = Y(t.exitPrice);
        if (Number.isFinite(yX)) {
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = t.netR > 0 ? '#10b981' : '#f43f5e';
          ctx.beginPath();
          ctx.moveTo(x1, yE);
          ctx.lineTo(x1 + boxW, yX);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = ctx.strokeStyle;
          ctx.beginPath();
          ctx.arc(x1 + boxW, yX, 3, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      const label = isOpen
        ? `${t.status === 'SIGNAL' ? '★ SIGNAL' : '● LIVE'} ${t.side} · SL ${t.stopPrice.toFixed(1)}`
        : `${t.side} ${t.netR > 0 ? '+' : ''}${t.netR}R`;

      const topY = Math.max(16, Math.min(yE, yS, yT) - 10);
      const pillBg = isOpen ? '#2563eb' : t.netR > 0 ? '#059669' : '#dc2626';
      drawPill(
        ctx,
        label,
        Math.max(46, Math.min(chartW - 60, x1 + boxW / 2)),
        topY,
        pillBg,
        '#ffffff',
        'bold 10px ui-monospace, monospace',
        6,
        16
      );
    }
  }

  // Top-right winning strategy summary pill
  const tag = `★ ${overlay.strategyName} (${overlay.strategyVersion}) · ${overlay.winRate}% Win · ${
    overlay.totalR >= 0 ? '+' : ''
  }${overlay.totalR}R`;
  ctx.font = 'bold 10.5px ui-monospace, monospace';
  const tw = ctx.measureText(tag).width + 14;
  const bx = Math.max(8, chartW - tw - 10);
  ctx.fillStyle = overlay.passed ? 'rgba(5, 150, 105, 0.92)' : 'rgba(51, 65, 85, 0.92)';
  drawRoundedRect(ctx, bx, 6, tw, 20, 6);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(tag, bx + 7, 16);

  ctx.restore();
}