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
import { fnoUniverseSyncAgent } from './fnoUniverseSyncAgent';
import { systemHealthDoctorAgent } from './systemHealthDoctorAgent';

export interface AiTradingDeskReport {
  symbol: string;
  generatedAtIst: string;
  scanner: ScannerAgentReport;
  flow: OrderFlowAgentReport;
  backtest: BacktestAgentReport;
  committee: CommitteeAgentReport;
  optionPlan: OptionBuyingPlan;
  risk: RiskAgentReport;
  judge: CarbonJudgeReport;
}

/**
 * Runs the full 6-step Hedge-Fund Trading Agents pipeline on any Stock or Index:
 * SCAN (39/23 strategies) -> FLOW (Sector + RS + Buyers%) -> REPLAY (5-Gate Backtest)
 * -> COMMITTEE (Bull vs Bear Debate) -> RISK (Option Lot Size) -> JUDGE (Verdict + Self-Learning).
 */
export function runAiTradingDesk(params: {
  symbol: string;
  quotes: Record<string, Quote>;
  candles: LabCandle[];
  liveAtm: LiveAtmQuote | null;
  mode?: 'intraday' | 'swing';
  tfMin?: number;
  exitMode?: ExitMode;
  forcedStrategy?: string | null;
  riskProfile?: UserRiskProfile;
}): AiTradingDeskReport {
  const sym = params.symbol.toUpperCase().trim();
  const quote = params.quotes[sym] || null;
  const spotLtp = quote?.ltp || params.candles[params.candles.length - 1]?.close || 0;
  const spotChangePct = quote?.changePct ?? 0;

  // Step 1: Chart & 39/23 Strategy Scanner Agent
  const scanner = runScannerAgent({
    symbol: sym,
    quote,
    candles: params.candles,
    mode: params.mode,
    tfMin: params.tfMin,
    exitMode: params.exitMode,
    forcedStrategy: params.forcedStrategy,
  });

  // Step 2: Order Flow, Sector Tailwind & Relative Strength Agent
  const flow = runOrderFlowAgent({
    symbol: sym,
    targetBias: scanner.bias,
    quotes: params.quotes,
    candles: params.candles,
  });

  // Step 3: Walk-Forward Backtest & 5-Gate Robustness Validator
  const backtest = runBacktestAgent(scanner.selection.bestStrategy);

  // Step 4: Bull (BUY CE) vs Bear (BUY PE) Committee Debate
  const committee = runCommitteeAgent({ scanner, flow, backtest });

  // Step 5: Option Buying Plan (always CE or PE premium — never short/sell)
  const targetSide: 'CE' | 'PE' =
    committee.winner !== 'SPLIT'
      ? committee.winner
      : scanner.bias !== 'NEUTRAL'
        ? scanner.bias
        : spotChangePct >= 0
          ? 'CE'
          : 'PE';

  const activeT = scanner.selection.activeTrade;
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

  // Step 6: Risk & Budget Manager Agent (Lot Size & 1-2% Risk Cap)
  const risk = runRiskManagerAgent(optionPlan, params.riskProfile);

  // Step 7: Carbon Judge Agent (Final Verdict + Self-Learning Weight)
  const judge = runCarbonJudgeAgent({
    scanner,
    flow,
    backtest,
    committee,
    risk,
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