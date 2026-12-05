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
  exitReason?: string;
  completedAt?: string;
}