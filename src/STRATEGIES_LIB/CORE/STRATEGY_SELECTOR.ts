// src/STRATEGIES_LIB/CORE/STRATEGY_SELECTOR.ts

import { buildFeatures, mirrorCandles, type LabCandle } from './FEATURE_BUILDER';
import {
  runStrategyBacktest,
  type BacktestTrade,
  type ExitMode,
  type StrategyBacktestReport,
} from './BACKTESTER';
import { STRATEGY_REGISTRY } from './STRATEGY_REGISTRY';

/**
 * ============================================================================
 * AUTO STRATEGY SELECTOR (THE ARBITER)
 * Single Responsibility: Runs enabled Intraday / Swing strategies over a single
 * shared FeatureFrame, ranks them by risk-adjusted Walk-Forward performance,
 * selects ONLY #1 bestStrategy to drive the single clean Chart R:R Box, and
 * surfaces secondaryActiveStrategies for HUD display & Journal logging.
 * Benchmarked: QuantConnect Alpha Selection & Freqtrade Strategy Ranker.
 * 100% Spot-Only. Zero Fake Data. Zero UI. Zero External Links.
 * ============================================================================
 */

export interface AutoSelectionResult {
  symbol: string;
  mode: 'intraday' | 'swing';
  totalTested: number;
  passedCount: number;
  failedCount: number;
  activeTriggeredCount: number;
  bestStrategy: StrategyBacktestReport | null;
  activeTrade: BacktestTrade | null;
  secondaryActiveStrategies: StrategyBacktestReport[];
  rankedReports: StrategyBacktestReport[];
}

function rankScore(
  r: StrategyBacktestReport,
  preferredSide?: 'CE' | 'PE' | null
): number {
  const activeSideMatch = !preferredSide || r.latestActiveTrade?.side === preferredSide;
  const daySideMatch = !preferredSide || r.latestDayTrade?.side === preferredSide;

  const activeBonus = r.latestActiveTrade ? (activeSideMatch ? 180 : 45) : 0;
  const todayBonus = r.latestDayTrade ? (daySideMatch ? 110 : 30) : 0;
  const passBonus = r.passed ? 100 : 0;
  const wfBonus = r.walkForwardPassed * 20;
  const pfBonus = Math.min(30, r.profitFactor * 10);
  const winBonus = r.winRate * 0.5;
  const netBonus = Math.max(-40, Math.min(80, r.totalR * 12));
  const ddPenalty = Math.min(25, r.maxDrawdownR * 3);

  return (
    activeBonus +
    todayBonus +
    passBonus +
    wfBonus +
    pfBonus +
    winBonus +
    netBonus -
    ddPenalty
  );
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
  const cleanSym = symbol.toUpperCase().trim();
  const mode = options?.mode ?? 'intraday';
  const tfMin = options?.tfMin ?? (mode === 'swing' ? 1440 : 5);
  const exitMode: ExitMode = options?.exitMode ?? (mode === 'swing' ? 'rr3' : 'rr2');
  const preferredSide = options?.preferredSide ?? null;
  const forcedStrategy = options?.forcedStrategy?.trim() || null;

  const pool = mode === 'swing' ? STRATEGY_REGISTRY.SWING : STRATEGY_REGISTRY.INTRADAY;
  
  // Validates available rules before execution mapping
  const activeNames = Object.keys(pool).filter((name) => pool[name] && pool[name].enabled);

  if (!candles || candles.length < 12 || activeNames.length === 0) {
    return {
      symbol: cleanSym,
      mode,
      totalTested: activeNames.length,
      passedCount: 0,
      failedCount: activeNames.length,
      activeTriggeredCount: 0,
      bestStrategy: null,
      activeTrade: null,
      secondaryActiveStrategies: [],
      rankedReports: [],
    };
  }

  const fBull = buildFeatures(candles, tfMin, 1);
  const fBear = buildFeatures(mirrorCandles(candles), tfMin, -1);
  const reports: StrategyBacktestReport[] = [];

  for (let i = 0; i < activeNames.length; i++) {
    const name = activeNames[i];
    const fn = pool[name].fn;
    if (typeof fn !== 'function') continue; // Extra safety bounds for runtime
    const report = runStrategyBacktest(cleanSym, name, fn, fBull, fBear, {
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
  const activeReports = reports.filter((r) => r.latestActiveTrade !== null);

  let bestStrategy: StrategyBacktestReport | null = null;

  // Resolves overriding mechanisms correctly mapped to specific names without overriding errors
  if (forcedStrategy && pool[forcedStrategy] && pool[forcedStrategy].enabled) {
    bestStrategy =
      reports.find((r) => r.strategy === forcedStrategy) ?? reports[0] ?? null;
  } else if (preferredSide) {
    bestStrategy =
      reports.find((r) => r.passed && r.latestActiveTrade?.side === preferredSide) ??
      reports.find((r) => r.latestActiveTrade?.side === preferredSide && r.totalR >= -0.25) ??
      reports.find((r) => r.passed && r.latestActiveTrade !== null) ??
      reports.find((r) => r.passed) ??
      reports[0] ??
      null;
  } else {
    bestStrategy =
      reports.find((r) => r.passed && r.latestActiveTrade !== null) ??
      reports.find((r) => r.latestActiveTrade !== null && r.totalR >= -0.2) ??
      reports.find((r) => r.passed) ??
      reports[0] ??
      null;
  }

  const secondaryActiveStrategies = activeReports.filter(
    (r) => r.strategy !== bestStrategy?.strategy
  );

  return {
    symbol: cleanSym,
    mode,
    totalTested: reports.length,
    passedCount,
    failedCount,
    activeTriggeredCount: activeReports.length,
    bestStrategy,
    activeTrade: bestStrategy?.latestActiveTrade ?? null,
    secondaryActiveStrategies,
    rankedReports: reports,
  };
}