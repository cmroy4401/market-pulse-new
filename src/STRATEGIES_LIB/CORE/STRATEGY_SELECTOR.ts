// src/STRATEGIES_LIB/CORE/STRATEGY_SELECTOR.ts

import { buildFeatures, mirrorCandles, type LabCandle } from './FEATURE_BUILDER';
import { runStrategyBacktest, type StrategyBacktestReport, type BacktestTrade, type ExitMode } from './BACKTESTER';
import { STRATEGY_REGISTRY } from './STRATEGY_REGISTRY';

export interface AutoSelectionResult {
  symbol: string;
  mode: 'intraday' | 'swing';
  totalTested: number;
  passedCount: number;
  failedCount: number;
  activeTriggeredCount: number;
  bestStrategy: StrategyBacktestReport | null; // Top #1 -> Controls Chart Box
  activeTrade: BacktestTrade | null;
  rankedReports: StrategyBacktestReport[];     // Full array -> Displays in HUD
}

function rankScore(r: StrategyBacktestReport, preferredSide?: 'CE' | 'PE' | null): number {
  const activeSideMatch = !preferredSide || r.latestActiveTrade?.side === preferredSide;
  const activeBonus = r.latestActiveTrade ? (activeSideMatch ? 180 : 45) : 0;
  const passBonus = r.passed ? 100 : 0;
  const wfBonus = r.walkForwardPassed * 20;
  const winBonus = r.winRate * 0.5;
  const netBonus = Math.max(-40, Math.min(80, r.totalR * 12));
  return activeBonus + passBonus + wfBonus + winBonus + netBonus;
}

export function autoSelectBestStrategy(
  symbol: string,
  candles: LabCandle[],
  options?: {
    mode?: 'intraday' | 'swing';
    tfMin?: number;
    exitMode?: ExitMode;
    forcedStrategy?: string | null;
    preferredSide?: 'CE' | 'PE' | null;
  }
): AutoSelectionResult {
  const mode = options?.mode ?? 'intraday';
  const tfMin = options?.tfMin ?? (mode === 'swing' ? 1440 : 5);
  const exitMode: ExitMode = options?.exitMode ?? (mode === 'swing' ? 'rr3' : 'rr2');
  const preferredSide = options?.preferredSide ?? null;

  const pool = mode === 'swing' ? STRATEGY_REGISTRY.SWING : STRATEGY_REGISTRY.INTRADAY;
  const activeNames = Object.keys(pool).filter((name) => pool[name].enabled);

  if (!candles || candles.length < 12) {
    return {
      symbol, mode, totalTested: activeNames.length, passedCount: 0, failedCount: activeNames.length,
      activeTriggeredCount: 0, bestStrategy: null, activeTrade: null, rankedReports: [],
    };
  }

  const fBull = buildFeatures(candles, tfMin, 1);
  const fBear = buildFeatures(mirrorCandles(candles), tfMin, -1);
  const reports: StrategyBacktestReport[] = [];

  for (const name of activeNames) {
    const fn = pool[name].fn;
    const report = runStrategyBacktest(symbol, name, fn, fBull, fBear, {
      isIntraday: mode === 'intraday',
      exitMode,
      maxCostR: 0.25,
      requireTrendAlignment: mode === 'intraday',
    });
    reports.push(report);
  }

  reports.sort((a, b) => rankScore(b, preferredSide) - rankScore(a, preferredSide));

  const passedCount = reports.filter((r) => r.passed).length;
  const failedCount = reports.length - passedCount;
  const activeTriggeredCount = reports.filter((r) => r.latestActiveTrade !== null).length;

  const bestStrategy = reports[0] ?? null;

  return {
    symbol,
    mode,
    totalTested: reports.length,
    passedCount,
    failedCount,
    activeTriggeredCount,
    bestStrategy,
    activeTrade: bestStrategy?.latestActiveTrade ?? null,
    rankedReports: reports,
  };
}