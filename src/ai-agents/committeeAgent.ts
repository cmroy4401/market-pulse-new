// src/ai-agents/committeeAgent.ts
import type { ScannerAgentReport } from './scannerAgent';
import type { OrderFlowAgentReport } from './orderFlowAgent';
import type { BacktestAgentReport } from './backtestAgent';

export interface CommitteeAgentReport {
  agent: 'COMMITTEE';
  bullVotes: number;
  bearVotes: number;
  scoreLabel: string; // e.g., "Bull 4 : Bear 1"
  winner: 'CE' | 'PE' | 'SPLIT';
  bullPoints: string[];
  bearPoints: string[];
  summary: string;
}

/**
 * AGENT 6 (ARGON COMMITTEE — BULL vs BEAR DEBATE):
 * Weighs Scanner triggers, Order Flow / Sector / Relative Strength, and Backtest robustness
 * to vote cleanly between BUY CE (Bull) and BUY PE (Bear) — or call a SPLIT trap.
 */
export function runCommitteeAgent(params: {
  scanner: ScannerAgentReport;
  flow: OrderFlowAgentReport;
  backtest: BacktestAgentReport;
}): CommitteeAgentReport {
  const { scanner, flow, backtest } = params;
  const bullPoints: string[] = [];
  const bearPoints: string[] = [];

  // Vote 1: Auto-Picked Winning Strategy Direction
  if (scanner.bias === 'CE') {
    bullPoints.push(
      `Strategy "${scanner.autoPickedStrategy}" triggered BUY CE (${scanner.ceTriggers} CE vs ${scanner.peTriggers} PE active)`
    );
  } else if (scanner.bias === 'PE') {
    bearPoints.push(
      `Strategy "${scanner.autoPickedStrategy}" triggered BUY PE (${scanner.peTriggers} PE vs ${scanner.ceTriggers} CE active)`
    );
  }

  // Vote 2: Sector Tailwind
  if (flow.sectorAvgPct >= 0.2) {
    bullPoints.push(
      `${flow.sectorName} sector is positive (+${flow.sectorAvgPct}%) — tailwind for CE buyers`
    );
  } else if (flow.sectorAvgPct <= -0.2) {
    bearPoints.push(
      `${flow.sectorName} sector is weak (${flow.sectorAvgPct}%) — tailwind for PE buyers`
    );
  }

  // Vote 3: Relative Strength vs NIFTY 50
  if (flow.relativeStrengthPct >= 0.25) {
    bullPoints.push(
      `Outperforming NIFTY by +${flow.relativeStrengthPct}% (strong relative strength)`
    );
  } else if (flow.relativeStrengthPct <= -0.25) {
    bearPoints.push(
      `Underperforming NIFTY by ${flow.relativeStrengthPct}% (heavy relative weakness)`
    );
  }

  // Vote 4: Buyers vs Sellers Candle Volume Share & Displacement
  if (flow.buyersVolPct >= 55 && flow.displacement > 0) {
    bullPoints.push(
      `Buyers dominate ${flow.buyersVolPct}% candle volume with +${flow.displacement}x displacement`
    );
  } else if (flow.buyersVolPct <= 45 && flow.displacement < 0) {
    bearPoints.push(
      `Sellers dominate ${100 - flow.buyersVolPct}% candle volume with ${flow.displacement}x displacement`
    );
  }

  // Vote 5: Walk-Forward Backtest Edge
  if (backtest.status === 'PASS') {
    if (scanner.bias === 'CE') {
      bullPoints.push(
        `Backtest PASS (${backtest.walkForwardLabel} WF, ${backtest.winRate}% win, +${backtest.totalR}R)`
      );
    } else if (scanner.bias === 'PE') {
      bearPoints.push(
        `Backtest PASS (${backtest.walkForwardLabel} WF, ${backtest.winRate}% win, +${backtest.totalR}R)`
      );
    }
  } else if (backtest.status === 'FAIL') {
    // Failing backtest votes AGAINST the proposed trade (warns of trap)
    if (scanner.bias === 'CE') {
      bearPoints.push(`Caution: Historical backtest failed (${backtest.gatesPassed}/5 gates) — risk of bull trap`);
    } else if (scanner.bias === 'PE') {
      bullPoints.push(`Caution: Historical backtest failed (${backtest.gatesPassed}/5 gates) — risk of bear trap`);
    }
  }

  const bullVotes = bullPoints.length;
  const bearVotes = bearPoints.length;

  let winner: 'CE' | 'PE' | 'SPLIT' = 'SPLIT';
  if (bullVotes >= bearVotes + 2 || (bullVotes >= 3 && bullVotes > bearVotes)) {
    winner = 'CE';
  } else if (bearVotes >= bullVotes + 2 || (bearVotes >= 3 && bearVotes > bullVotes)) {
    winner = 'PE';
  }

  const scoreLabel = `Bull ${bullVotes} : Bear ${bearVotes}`;
  const summary =
    winner === 'CE'
      ? `${scoreLabel} — Committee favors BUY CE`
      : winner === 'PE'
        ? `${scoreLabel} — Committee favors BUY PE`
        : `${scoreLabel} — Split / Choppy (wait or go smaller)`;

  return {
    agent: 'COMMITTEE',
    bullVotes,
    bearVotes,
    scoreLabel,
    winner,
    bullPoints,
    bearPoints,
    summary,
  };
}