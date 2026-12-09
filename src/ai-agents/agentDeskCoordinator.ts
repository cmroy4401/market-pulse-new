// src/ai-agents/agentDeskCoordinator.ts
import type { Quote } from '../types/market.types';
import type { LabCandle } from '../strategies/featureBuilder';
import type { ExitMode } from '../strategies/walkForwardBacktester';
import {
  buildOptionBuyingPlan,
  LiveAtmQuote,
  OptionBuyingPlan,
} from '../strategies/optionPremiumCalc';
import { runScannerAgent, ScannerAgentReport } from './scannerAgent';
import { runOrderFlowAgent, OrderFlowAgentReport } from './orderFlowAgent';
import { runBacktestAgent, BacktestAgentReport } from './backtestAgent';
import { runCommitteeAgent, CommitteeAgentReport } from './committeeAgent';
import {
  runRiskManagerAgent,
  RiskAgentReport,
  UserRiskProfile,
} from './riskManagerAgent';
import {
  runCarbonJudgeAgent,
  CarbonJudgeReport,
  recordAgentOutcomeFeedback,
} from './carbonJudgeAgent';
import {
  runNewsSentimentAgent,
  NewsAgentReport,
} from './newsSentimentAgent';
import {
  runSelfImprovementAgent,
  SelfImprovementReport,
} from './selfImprovementAgent';
import { fnoUniverseSyncAgent } from './fnoUniverseSyncAgent';
import { systemHealthDoctorAgent } from './systemHealthDoctorAgent';

export interface AiTradingDeskReport {
  symbol: string;
  generatedAtIst: string;
  scanner: ScannerAgentReport;
  flow: OrderFlowAgentReport;
  news: NewsAgentReport;
  evolve: SelfImprovementReport;
  backtest: BacktestAgentReport;
  committee: CommitteeAgentReport;
  optionPlan: OptionBuyingPlan;
  risk: RiskAgentReport;
  judge: CarbonJudgeReport;
}

export function runAiTradingDesk(params: {
  symbol: string;
  quotes: Record<string, Quote>;
  candles: LabCandle[];
  liveAtm: LiveAtmQuote | null;
  mode?: 'intraday' | 'swing';
  tfMin?: number;
  exitMode?: ExitMode;
  forcedStrategy?: string | null;
  preferredSide?: 'CE' | 'PE' | null;
  riskProfile?: UserRiskProfile;
}): AiTradingDeskReport {
  const sym = params.symbol.toUpperCase().trim();
  const quote = params.quotes[sym] || null;
  const spotLtp = quote?.ltp || params.candles[params.candles.length - 1]?.close || 0;
  const spotChangePct = quote?.changePct ?? 0;

  // 1. Scanner Agent (39 Intraday / 23 Swing Strategies)
  const scanner = runScannerAgent({
    symbol: sym,
    quote,
    candles: params.candles,
    mode: params.mode,
    tfMin: params.tfMin,
    exitMode: params.exitMode,
    forcedStrategy: params.forcedStrategy,
    preferredSide: params.preferredSide,
  });

  // 2. Order Flow, Sector Tailwind & Relative Strength Agent
  const flow = runOrderFlowAgent({
    symbol: sym,
    targetBias: scanner.bias,
    quotes: params.quotes,
    candles: params.candles,
  });

  // 3. News & Events Monitor Agent
  const news = runNewsSentimentAgent({
    symbol: sym,
    quote,
    targetBias: scanner.bias,
  });

  // 4. Controlled 7-Step Self-Improvement Loop (v1.0 -> v2.1 Keep or Revert)
  const evolve = runSelfImprovementAgent({
    symbol: sym,
    candles: params.candles,
    baseReport: scanner.selection.bestStrategy,
    mode: params.mode,
    tfMin: params.tfMin,
    exitMode: params.exitMode,
  });

  // 5. Backtest Agent validates the active (promoted or baseline) report
  const backtest = runBacktestAgent(evolve.activeReport ?? scanner.selection.bestStrategy);

  // 6. Bull (BUY CE) vs Bear (BUY PE) Committee Debate
  const committee = runCommitteeAgent({ scanner, flow, backtest });

  // 7. ATM Option Buying Plan (always CE or PE premium — never selling/shorting)
  const targetSide: 'CE' | 'PE' =
    params.preferredSide ??
    (committee.winner !== 'SPLIT'
      ? committee.winner
      : scanner.bias !== 'NEUTRAL'
        ? scanner.bias
        : spotChangePct >= 0
          ? 'CE'
          : 'PE');

  const activeT =
    evolve.validatedActiveTrade ??
    scanner.selection.activeTrade ??
    evolve.activeReport?.latestDayTrade ??
    scanner.selection.bestStrategy?.latestDayTrade ??
    null;
  const spotRiskPts = activeT
    ? Math.abs(activeT.entryPrice - activeT.stopPrice)
    : undefined;

  const optionPlan = buildOptionBuyingPlan({
    symbol: sym,
    side: targetSide,
    spotLtp: Math.max(1, spotLtp),
    spotChangePct,
    spotRiskPts,
    liveAtm: params.liveAtm,
  });

  // 8. Risk & Budget Manager Agent (Lot Size & 1-2% Risk Cap)
  const risk = runRiskManagerAgent(optionPlan, params.riskProfile);

  // 9. Carbon Judge Agent (Final Verdict + News + Self-Improvement)
  const judge = runCarbonJudgeAgent({
    scanner,
    flow,
    backtest,
    committee,
    risk,
    news,
    evolve,
  });

  const generatedAtIst = new Date().toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

  return {
    symbol: sym,
    generatedAtIst,
    scanner,
    flow,
    news,
    evolve,
    backtest,
    committee,
    optionPlan,
    risk,
    judge,
  };
}

export function bootBackgroundAiAgents() {
  fnoUniverseSyncAgent.start();
  systemHealthDoctorAgent.start();
}

export function stopBackgroundAiAgents() {
  fnoUniverseSyncAgent.stop();
  systemHealthDoctorAgent.stop();
}

export {
  fnoUniverseSyncAgent,
  systemHealthDoctorAgent,
  recordAgentOutcomeFeedback,
};