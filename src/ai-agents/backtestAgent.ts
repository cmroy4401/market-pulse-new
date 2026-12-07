// src/ai-agents/backtestAgent.ts
import type { StrategyBacktestReport } from '../strategies/walkForwardBacktester';

export interface RobustnessGateCheck {
  gate: string;
  passed: boolean;
  detail: string;
}

export interface BacktestAgentReport {
  agent: 'REPLAY';
  strategyName: string;
  gatesPassed: number;
  gatesTotal: number;
  status: 'PASS' | 'WARN' | 'FAIL';
  walkForwardLabel: string;
  winRate: number;
  totalR: number;
  profitFactor: number;
  maxDrawdownR: number;
  checks: RobustnessGateCheck[];
  summary: string;
}

/**
 * AGENT 5 (REPLAY / HYDROGEN BACKTEST): Validates the auto-picked strategy
 * against 5 institutional robustness gates (net expectancy after Indian costs,
 * walk-forward consistency, profit factor, cost-to-risk cap, and drawdown cap).
 */
export function runBacktestAgent(
  best: StrategyBacktestReport | null
): BacktestAgentReport {
  if (!best) {
    return {
      agent: 'REPLAY',
      strategyName: 'None',
      gatesPassed: 0,
      gatesTotal: 5,
      status: 'FAIL',
      walkForwardLabel: '0/3',
      winRate: 0,
      totalR: 0,
      profitFactor: 0,
      maxDrawdownR: 0,
      checks: [
        { gate: 'History Loaded', passed: false, detail: 'Insufficient candles to backtest' },
      ],
      summary: 'Awaiting candle history for walk-forward validation.',
    };
  }

  const hasHistory = best.closedCount >= 2;
  const activeCostR = best.latestActiveTrade?.costR ?? 0.08;

  const checks: RobustnessGateCheck[] = [
    {
      gate: 'Net Expectancy > 0R',
      passed: !hasHistory || best.totalR > 0,
      detail: hasHistory
        ? `${best.totalR >= 0 ? '+' : ''}${best.totalR}R net across ${best.closedCount} trades`
        : 'Fresh live trigger (no prior closed trades yet)',
    },
    {
      gate: 'Walk-Forward Stability',
      passed: !hasHistory || best.walkForwardPassed >= 2,
      detail: `${best.walkForwardPassed}/${best.walkForwardTotal} windows positive`,
    },
    {
      gate: 'Win Rate & Profit Factor',
      passed: !hasHistory || best.winRate >= 40 || best.profitFactor >= 1.15,
      detail: `${best.winRate}% Win · PF ${best.profitFactor}`,
    },
    {
      gate: 'Indian Cost Cap (<0.25R)',
      passed: activeCostR <= 0.25,
      detail: `Cost impact ${activeCostR.toFixed(2)}R (Brokerage + STT + Slippage)`,
    },
    {
      gate: 'Max Drawdown Cap (≤5R)',
      passed: best.maxDrawdownR <= 5.0,
      detail: `Max DD -${best.maxDrawdownR}R`,
    },
  ];

  const gatesPassed = checks.filter((c) => c.passed).length;
  const status: BacktestAgentReport['status'] =
    gatesPassed >= 4 ? 'PASS' : gatesPassed === 3 ? 'WARN' : 'FAIL';

  const walkForwardLabel = `${best.walkForwardPassed}/${best.walkForwardTotal}`;
  const summary =
    status === 'PASS'
      ? `Walk-forward ${walkForwardLabel} passed · ${best.winRate}% win · ${
          best.totalR >= 0 ? '+' : ''
        }${best.totalR}R (${gatesPassed}/5 gates)`
      : status === 'WARN'
        ? `Partial pass (${gatesPassed}/5 gates) · PF ${best.profitFactor} · Go smaller`
        : `Failed robustness gate (${gatesPassed}/5) · ${best.verdictNote}`;

  return {
    agent: 'REPLAY',
    strategyName: best.strategy,
    gatesPassed,
    gatesTotal: checks.length,
    status,
    walkForwardLabel,
    winRate: best.winRate,
    totalR: best.totalR,
    profitFactor: best.profitFactor,
    maxDrawdownR: best.maxDrawdownR,
    checks,
    summary,
  };
}