// src/ai-agents/carbonJudgeAgent.ts
import type { ScannerAgentReport } from './scannerAgent';
import type { OrderFlowAgentReport } from './orderFlowAgent';
import type { BacktestAgentReport } from './backtestAgent';
import type { CommitteeAgentReport } from './committeeAgent';
import type { RiskAgentReport } from './riskManagerAgent';

export type JudgeVerdictCode =
  | 'BUY_CE_FULL'
  | 'BUY_CE_SMALL'
  | 'BUY_PE_FULL'
  | 'BUY_PE_SMALL'
  | 'SKIP';

export interface StrategyMemoryStats {
  wins: number;
  losses: number;
  netR: number;
  trustAdjustment: number; // Self-learned weight (-25 to +20)
  lastUpdated: number;
}

export interface CarbonJudgeReport {
  agent: 'JUDGE';
  verdict: JudgeVerdictCode;
  actionSide: 'CE' | 'PE' | 'NONE';
  headline: string; // e.g., "★ BUY CE · GO FULL" or "▼ BUY PE · GO SMALLER"
  confidencePct: number; // 0-100
  selfLearningNote: string;
  reasons: string[];
}

const MEMORY_KEY = 'sp_agent_self_learning_v1';

function readMemory(): Record<string, StrategyMemoryStats> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(MEMORY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeMemory(mem: Record<string, StrategyMemoryStats>) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(MEMORY_KEY, JSON.stringify(mem));
  } catch {
    // ignore storage errors
  }
}

/**
 * Self-Improvement Feedback Hook:
 * Call this whenever a tracked setup closes (TARGET_HIT or SL_HIT) in the Journal.
 * Automatically boosts winning strategies and penalizes / cools down losing strategies!
 */
export function recordAgentOutcomeFeedback(
  strategyName: string,
  outcome: 'WIN' | 'LOSS',
  realizedR: number
): StrategyMemoryStats {
  const key = (strategyName || 'UNKNOWN').trim();
  const mem = readMemory();
  const cur: StrategyMemoryStats = mem[key] || {
    wins: 0,
    losses: 0,
    netR: 0,
    trustAdjustment: 0,
    lastUpdated: 0,
  };

  if (outcome === 'WIN') {
    cur.wins += 1;
    cur.netR = Number((cur.netR + Math.max(0.5, realizedR)).toFixed(2));
    cur.trustAdjustment = Math.min(20, cur.trustAdjustment + 4);
  } else {
    cur.losses += 1;
    cur.netR = Number((cur.netR - Math.max(0.5, Math.abs(realizedR))).toFixed(2));
    cur.trustAdjustment = Math.max(-25, cur.trustAdjustment - 6);
  }
  cur.lastUpdated = Date.now();
  mem[key] = cur;
  writeMemory(mem);
  return cur;
}

export function getAllStrategyMemory(): Record<string, StrategyMemoryStats> {
  return readMemory();
}

/**
 * AGENT 8 (CARBON JUDGE — FINAL PM DECISION + SELF-LEARNING):
 * Combines Scanner, Flow, Walk-Forward Backtest, Bull/Bear Committee, Risk Manager,
 * and Self-Learned Live Memory to issue one disciplined Option Buying decision.
 */
export function runCarbonJudgeAgent(params: {
  scanner: ScannerAgentReport;
  flow: OrderFlowAgentReport;
  backtest: BacktestAgentReport;
  committee: CommitteeAgentReport;
  risk: RiskAgentReport;
}): CarbonJudgeReport {
  const { scanner, flow, backtest, committee, risk } = params;
  const reasons: string[] = [];

  // Pull self-learned performance weight for this strategy
  const mem = readMemory()[scanner.autoPickedStrategy];
  const trustDelta = mem?.trustAdjustment ?? 0;
  const liveTotal = mem ? mem.wins + mem.losses : 0;
  const liveWinPct = liveTotal > 0 ? Math.round((mem!.wins / liveTotal) * 100) : null;

  const selfLearningNote =
    liveTotal > 0
      ? `Self-Learning Memory (${scanner.autoPickedStrategy}): ${mem!.wins}W-${mem!.losses}L (${liveWinPct}% live win, ${
          mem!.netR >= 0 ? '+' : ''
        }${mem!.netR}R) · Weight ${trustDelta >= 0 ? '+' : ''}${trustDelta}`
      : `Self-Learning Active: Tracking "${scanner.autoPickedStrategy}" outcomes to auto-adjust trust weight`;

  // Calculate total Confidence Score (0-100)
  let confidence = 40;

  if (scanner.selection.activeTrade) {
    confidence += 18;
    reasons.push(`Active live trigger on "${scanner.autoPickedStrategy}"`);
  } else {
    confidence -= 10;
    reasons.push('No fresh live bar trigger yet (watching level)');
  }

  if (backtest.status === 'PASS') {
    confidence += 18;
    reasons.push(`Walk-forward ${backtest.walkForwardLabel} passed (${backtest.winRate}% win)`);
  } else if (backtest.status === 'WARN') {
    confidence += 6;
    reasons.push(`Walk-forward partial (${backtest.gatesPassed}/5 gates) — size down`);
  } else {
    confidence -= 18;
    reasons.push(`Backtest gate failed (${backtest.gatesPassed}/5)`);
  }

  if (committee.winner === scanner.bias && scanner.bias !== 'NEUTRAL') {
    confidence += 14;
    reasons.push(`Committee aligned (${committee.scoreLabel})`);
  } else if (committee.winner === 'SPLIT') {
    confidence -= 8;
    reasons.push(`Committee split (${committee.scoreLabel})`);
  } else {
    confidence -= 20;
    reasons.push(`Committee opposes direction (${committee.scoreLabel})`);
  }

  if (flow.sectorAligned) {
    confidence += 6;
  } else {
    confidence -= 6;
    reasons.push(`Sector ${flow.sectorName} not supporting move`);
  }

  if (risk.status === 'OVER_LIMIT') {
    confidence -= 12;
    reasons.push(`1 Lot risk (${risk.riskPctOfCapital}%) exceeds capital cap`);
  }

  // Apply Self-Improvement learned weight
  confidence += trustDelta;
  if (liveTotal >= 3 && liveWinPct !== null && liveWinPct < 35) {
    reasons.push(`Self-Learning Penalty: "${scanner.autoPickedStrategy}" struggling live (${liveWinPct}% win)`);
  }

  confidence = Math.max(5, Math.min(98, Math.round(confidence)));

  // Determine final Option Buying Verdict (CE or PE only, or SKIP)
  const dir: 'CE' | 'PE' | 'NONE' =
    committee.winner === 'CE' || (committee.winner === 'SPLIT' && scanner.bias === 'CE')
      ? 'CE'
      : committee.winner === 'PE' || (committee.winner === 'SPLIT' && scanner.bias === 'PE')
        ? 'PE'
        : 'NONE';

  let verdict: JudgeVerdictCode = 'SKIP';
  let headline = '⏸ SKIP / WAIT · NO CLEAR EDGE';

  if (dir !== 'NONE' && confidence >= 72 && backtest.status === 'PASS' && risk.status === 'SAFE') {
    verdict = dir === 'CE' ? 'BUY_CE_FULL' : 'BUY_PE_FULL';
    headline = dir === 'CE' ? '★ BUY CE · GO FULL' : '★ BUY PE · GO FULL';
  } else if (dir !== 'NONE' && confidence >= 52) {
    verdict = dir === 'CE' ? 'BUY_CE_SMALL' : 'BUY_PE_SMALL';
    headline = dir === 'CE' ? '▲ BUY CE · GO SMALLER' : '▼ BUY PE · GO SMALLER';
  } else {
    verdict = 'SKIP';
    headline = '⏸ SKIP / WAIT · CHOP OR TRAP';
  }

  return {
    agent: 'JUDGE',
    verdict,
    actionSide: verdict === 'SKIP' ? 'NONE' : dir,
    headline,
    confidencePct: confidence,
    selfLearningNote,
    reasons,
  };
}