// src/ai-agents/carbonJudgeAgent.ts
import type { ScannerAgentReport } from './scannerAgent';
import type { OrderFlowAgentReport } from './orderFlowAgent';
import type { BacktestAgentReport } from './backtestAgent';
import type { CommitteeAgentReport } from './committeeAgent';
import type { RiskAgentReport } from './riskManagerAgent';
import type { NewsAgentReport } from './newsSentimentAgent';
import type { SelfImprovementReport } from './selfImprovementAgent';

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
  trustAdjustment: number;
  lastUpdated: number;
}

export interface CarbonJudgeReport {
  agent: 'JUDGE';
  verdict: JudgeVerdictCode;
  actionSide: 'CE' | 'PE' | 'NONE';
  headline: string;
  confidencePct: number;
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
    // Cap: max 80 strategies; purani (least recently updated) hatao
    const entries = Object.entries(mem);
    if (entries.length > 80) {
      entries.sort((a, b) => (a[1].lastUpdated || 0) - (b[1].lastUpdated || 0));
      const trimmed: Record<string, StrategyMemoryStats> = {};
      for (const [k, v] of entries.slice(entries.length - 80)) trimmed[k] = v;
      mem = trimmed;
    }
    localStorage.setItem(MEMORY_KEY, JSON.stringify(mem));
  } catch {
    // ignore storage errors
  }
}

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

export function runCarbonJudgeAgent(params: {
  scanner: ScannerAgentReport;
  flow: OrderFlowAgentReport;
  backtest: BacktestAgentReport;
  committee: CommitteeAgentReport;
  risk: RiskAgentReport;
  news?: NewsAgentReport;
  evolve?: SelfImprovementReport;
}): CarbonJudgeReport {
  const { scanner, flow, backtest, committee, risk, news, evolve } = params;
  const reasons: string[] = [];

  const mem = readMemory()[scanner.autoPickedStrategy];
  const trustDelta = mem?.trustAdjustment ?? 0;
  const liveTotal = mem ? mem.wins + mem.losses : 0;
  const liveWinPct = liveTotal > 0 ? Math.round((mem!.wins / liveTotal) * 100) : null;

  const selfLearningNote =
    evolve?.promoted
      ? `${evolve.summary}${liveTotal > 0 ? ` · Live ${mem!.wins}W-${mem!.losses}L (${liveWinPct}%)` : ''}`
      : liveTotal > 0
        ? `Live Memory (${scanner.autoPickedStrategy}): ${mem!.wins}W-${mem!.losses}L (${liveWinPct}% win, ${
            mem!.netR >= 0 ? '+' : ''
          }${mem!.netR}R)`
        : evolve?.summary || `Tracking "${scanner.autoPickedStrategy}" outcomes continuously`;

  let confidence = 40;

  if (evolve?.validatedActiveTrade || scanner.selection.activeTrade) {
    confidence += 18;
    reasons.push(
      `Active trigger on "${scanner.autoPickedStrategy}" (${evolve?.activeVersion || 'v1.0'})`
    );
  } else {
    confidence -= 10;
    reasons.push('No fresh live bar trigger yet (watching level)');
  }

  if (backtest.status === 'PASS') {
    confidence += 16;
    reasons.push(`Walk-forward ${backtest.walkForwardLabel} passed (${backtest.winRate}% win)`);
  } else if (backtest.status === 'WARN') {
    confidence += 6;
    reasons.push(`Walk-forward partial (${backtest.gatesPassed}/5 gates) — size down`);
  } else {
    confidence -= 16;
    reasons.push(`Backtest gate failed (${backtest.gatesPassed}/5)`);
  }

  if (evolve?.promoted) {
    confidence += 6;
    reasons.push(`Self-Improvement Loop promoted ${evolve.activeVersion}`);
  }

  if (committee.winner === scanner.bias) {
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

  // News & Event Risk adjustment
  if (news) {
    if (news.status === 'TAILWIND') {
      confidence += 5;
      reasons.push(`News Tailwind: ${news.summary}`);
    } else if (news.status === 'CAUTION') {
      confidence -= 10;
      reasons.push(`News/Event Caution: ${news.summary}`);
    } else if (news.status === 'HEADWIND') {
      confidence -= 8;
      reasons.push(`News Headwind: ${news.summary}`);
    }
  }

  if (risk.status === 'OVER_LIMIT') {
    confidence -= 10;
    reasons.push(`1 Lot risk (${risk.riskPctOfCapital}%) exceeds capital cap`);
  }

  confidence += trustDelta;
  confidence = Math.max(5, Math.min(98, Math.round(confidence)));

  const dir: 'CE' | 'PE' | 'NONE' =
    committee.winner === 'CE' || (committee.winner === 'SPLIT' && scanner.bias === 'CE')
      ? 'CE'
      : committee.winner === 'PE' || (committee.winner === 'SPLIT' && scanner.bias === 'PE')
        ? 'PE'
        : 'NONE';

  let verdict: JudgeVerdictCode = 'SKIP';
  let headline = '⏸ SKIP / WAIT · NO CLEAR EDGE';

  if (
    dir !== 'NONE' &&
    confidence >= 72 &&
    backtest.status === 'PASS' &&
    risk.status === 'SAFE' &&
    news?.status !== 'CAUTION'
  ) {
    verdict = dir === 'CE' ? 'BUY_CE_FULL' : 'BUY_PE_FULL';
    headline = dir === 'CE' ? '★ BUY CE · GO FULL' : '★ BUY PE · GO FULL';
  } else if (dir !== 'NONE' && confidence >= 50) {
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