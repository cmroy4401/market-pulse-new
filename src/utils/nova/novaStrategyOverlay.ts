// src/utils/nova/novaStrategyOverlay.ts
import type { Candle } from '../../types/nova.types';
import type { LabCandle } from '../../strategies/featureBuilder';
import {
  autoSelectBestStrategy,
  type AutoSelectionResult,
} from '../../strategies/autoStrategySelector';
import { runSelfImprovementAgent } from '../../ai-agents/selfImprovementAgent';
import type { BacktestTrade } from '../../strategies/walkForwardBacktester';
import { drawRoundedRect } from './novaChartHelpers';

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

// Smart Closed-Candle Cache: prevents re-running 78 backtests on 900+ candles on every 200ms live LTP tick
const OVERLAY_CACHE = new Map<string, ChartStrategyOverlayData>();

export function computeChartStrategyOverlay(
  symbol: string,
  timeframe: string,
  candles: Candle[],
  forcedStrategy?: string | null
): ChartStrategyOverlayData | null {
  // Require at least 60 historical candles so EMA 50, BB 20, ADX 14, and 3-window Walk-Forward are properly warmed up
  if (!candles || candles.length < 60) return null;

  const isSwing = timeframe === 'D' || timeframe === 'W' || timeframe === 'M';
  const tfMin = TF_MINUTES[timeframe] || 5;
  const maxBars = 1200;
  const off = Math.max(0, candles.length - maxBars);
  const slice = off > 0 ? candles.slice(off) : candles;

  // Keyed on closed candle + 15-second live bucket so 200ms ticks return in 0.001ms with zero lag
  const closedCandle = slice[slice.length - 2] ?? slice[slice.length - 1];
  const liveBucket15s = Math.floor(Date.now() / 15_000);
  const cacheKey = `${symbol.toUpperCase()}|${timeframe}|${forcedStrategy || 'AUTO'}|${
    candles.length
  }|${closedCandle.t}|${closedCandle.c}|${liveBucket15s}`;

  const cached = OVERLAY_CACHE.get(cacheKey);
  if (cached) return cached;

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

  const result: ChartStrategyOverlayData = {
    selection,
    strategyName: evolve.baseStrategy || activeReport.strategy,
    strategyVersion: evolve.activeVersion || 'v1.0',
    winRate: activeReport.winRate,
    totalR: activeReport.totalR,
    passed: activeReport.passed,
    trades: adjustedTrades.slice(-14),
  };

  if (OVERLAY_CACHE.size > 40) OVERLAY_CACHE.clear();
  OVERLAY_CACHE.set(cacheKey, result);
  return result;
}

/**
 * Renders only the clean top-right Winning Strategy Summary Badge.
 * Historical `CE -1R` / `PE +1.05R` boxes are intentionally omitted so the chart stays clutter-free
 * and only the Single Active R:R Box + clean signal arrows are drawn by the main renderer.
 */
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
  const { ctx, overlay, chartW } = params;

  ctx.save();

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