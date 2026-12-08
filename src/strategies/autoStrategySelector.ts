// src/strategies/autoStrategySelector.ts
import { buildFeatures, LabCandle, mirrorCandles } from './featureBuilder';
import { BREAKOUT_STRATEGIES, StrategyFn } from './intraday/breakoutStrategies';
import { MOMENTUM_STRATEGIES } from './intraday/momentumStrategies';
import { CANDLE_STRATEGIES } from './intraday/candleStrategies';
import { SMC_ICT_STRATEGIES } from './intraday/smcIctStrategies';
import { SWING_BREAKOUT_STRATEGIES } from './swing/swingBreakoutStrategies';
import { SWING_PULLBACK_STRATEGIES } from './swing/swingPullbackStrategies';
import {
  BacktestTrade,
  ExitMode,
  runStrategyBacktest,
  StrategyBacktestReport,
} from './walkForwardBacktester';

export const ALL_INTRADAY_STRATEGIES: Record<string, StrategyFn> = {
  ...BREAKOUT_STRATEGIES,
  ...MOMENTUM_STRATEGIES,
  ...CANDLE_STRATEGIES,
  ...SMC_ICT_STRATEGIES,
};

export const ALL_SWING_STRATEGIES: Record<string, StrategyFn> = {
  ...SWING_BREAKOUT_STRATEGIES,
  ...SWING_PULLBACK_STRATEGIES,
};

export interface AutoSelectionResult {
  symbol: string;
  mode: 'intraday' | 'swing';
  totalTested: number;
  passedCount: number;
  failedCount: number;
  activeTriggeredCount: number;
  bestStrategy: StrategyBacktestReport | null;
  activeTrade: BacktestTrade | null;
  rankedReports: StrategyBacktestReport[];
}

function rankScore(r: StrategyBacktestReport): number {
  const activeBonus = r.latestActiveTrade ? 160 : 0;
  const todayBonus = r.latestDayTrade ? 95 : 0;
  const passBonus = r.passed ? 100 : 0;
  const wfBonus = r.walkForwardPassed * 20;
  const pfBonus = Math.min(30, r.profitFactor * 10);
  const winBonus = r.winRate * 0.5;
  const netBonus = Math.max(-40, Math.min(80, r.totalR * 12));
  const ddPenalty = Math.min(25, r.maxDrawdownR * 3);
  return activeBonus + todayBonus + passBonus + wfBonus + pfBonus + winBonus + netBonus - ddPenalty;
}

export function autoSelectBestStrategy(
  symbol: string,
  candles: LabCandle[],
  options?: {
    mode?: 'intraday' | 'swing';
    tfMin?: number;
    exitMode?: ExitMode;
    forcedStrategy?: string | null;
  }
): AutoSelectionResult {
  const mode = options?.mode ?? 'intraday';
  const tfMin = options?.tfMin ?? (mode === 'swing' ? 1440 : 5);
  const exitMode: ExitMode = options?.exitMode ?? (mode === 'swing' ? 'rr3' : 'rr2');
  const pool = mode === 'swing' ? ALL_SWING_STRATEGIES : ALL_INTRADAY_STRATEGIES;
  const names = Object.keys(pool);

  if (!candles || candles.length < 12) {
    return {
      symbol,
      mode,
      totalTested: names.length,
      passedCount: 0,
      failedCount: names.length,
      activeTriggeredCount: 0,
      bestStrategy: null,
      activeTrade: null,
      rankedReports: [],
    };
  }

  const fBull = buildFeatures(candles, tfMin, 1);
  const fBear = buildFeatures(mirrorCandles(candles), tfMin, -1);

  const reports: StrategyBacktestReport[] = [];

  for (const name of names) {
    const fn = pool[name];
    const report = runStrategyBacktest(symbol, name, fn, fBull, fBear, {
      isIntraday: mode === 'intraday',
      exitMode,
      maxCostR: 0.25,
      requireTrendAlignment: mode === 'intraday',
    });
    reports.push(report);
  }

  reports.sort((a, b) => rankScore(b) - rankScore(a));

  const passedCount = reports.filter((r) => r.passed).length;
  const failedCount = reports.length - passedCount;
  const activeTriggeredCount = reports.filter((r) => r.latestActiveTrade !== null).length;

  let bestStrategy: StrategyBacktestReport | null = null;

  if (options?.forcedStrategy && pool[options.forcedStrategy]) {
    bestStrategy = reports.find((r) => r.strategy === options.forcedStrategy) ?? reports[0] ?? null;
  } else {
    // Priority 1: PASSED strategy with a LIVE open/signal trade right now
    const passedAndLive = reports.find((r) => r.passed && r.latestActiveTrade !== null);
    // Priority 2: PASSED strategy that actually triggered on TODAY's session (even if Target/SL already hit)
    const passedToday = reports.find((r) => r.passed && r.latestDayTrade !== null);
    // Priority 3: Any live trigger with acceptable net R
    const liveAcceptable = reports.find((r) => r.latestActiveTrade !== null && r.totalR >= -0.2);
    // Priority 4: Any positive strategy that triggered today
    const todayPositive = reports.find((r) => r.latestDayTrade !== null && r.totalR > 0);
    // Priority 5: Best historical passed strategy
    const bestHistorical = reports.find((r) => r.passed) ?? reports[0] ?? null;

    bestStrategy = passedAndLive ?? passedToday ?? liveAcceptable ?? todayPositive ?? bestHistorical;
  }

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