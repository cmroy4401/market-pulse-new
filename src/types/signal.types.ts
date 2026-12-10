// src/types/signal.types.ts
import { BuildupType } from './market.types';

export type SignalAction = 'BUY CE' | 'BUY PE' | 'WAIT';

export interface RuleCardState {
  id: 'SMC' | 'ICT' | 'VOLUME' | 'SMART_MONEY' | 'EMA' | 'VWAP' | 'ORB';
  title: string;
  subtitle: string;
  status: SignalAction;
  description: string;
  strikeInfo?: string;
}

export interface StockDetailedAnalysis {
  symbol: string;
  ltp: number;
  confirmedAt?: string;
  overallStatus: SignalAction;
  buildup: BuildupType;
  volumeSurgeRatio: number;
  candlePattern?: string | null;
  rules: RuleCardState[];
}

export type SetupStage = 'TRIGGERED' | 'WAITING_RETEST' | 'TARGET_HIT' | 'SL_HIT';

export interface ActionableTradeSetup {
  id: string;
  symbol: string;
  name: string;
  type: 'CE' | 'PE';
  stage: SetupStage;
  rank: number;
  timestamp: string;
  entryPrice: number;
  stopLoss: number;
  initialStopLoss?: number;
  peakLtp?: number;
  t1Hit?: boolean;
  t2Hit?: boolean;
  target1: number;
  target2: number;
  target3: number;
  currentLtp: number;
  currentRR: number;
  highestRR: number;
  pnlPct: number;
  setupTag: string;
  buildup: string;
  volumeSurgeRatio: number;
  strike?: number;
  strikeKind?: 'ITM1' | 'ATM';
  contractLabel?: string;
  delta?: number | null;
  iv?: number | null;
  spreadPct?: number | null;
  attemptNo?: number;
  isReEntry?: boolean;
  candlePattern?: string | null;
  exitReason?: string;
  completedAt?: string;
}