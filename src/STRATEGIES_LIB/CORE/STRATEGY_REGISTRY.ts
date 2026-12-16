// src/STRATEGIES_LIB/CORE/STRATEGY_REGISTRY.ts

import type { FeatureFrame } from './FEATURE_BUILDER';

export type StrategyFn = (f: FeatureFrame) => { signal: boolean[]; stop: number[] };

export interface RegisteredStrategy {
  readonly id: string;
  readonly name: string;
  readonly category: 'BREAKOUT' | 'MOMENTUM' | 'CANDLE' | 'SMC_ICT' | 'SWING_BREAKOUT' | 'SWING_PULLBACK';
  readonly enabled: boolean;
  readonly fn: StrategyFn;
}

export interface MasterRegistryStore {
  readonly INTRADAY: Record<string, RegisteredStrategy>;
  readonly SWING: Record<string, RegisteredStrategy>;
}

export const STRATEGY_REGISTRY: MasterRegistryStore = {
  INTRADAY: {},
  SWING: {},
};

export function registerStrategy(strat: RegisteredStrategy): void {
  if (strat.category.startsWith('SWING')) {
    STRATEGY_REGISTRY.SWING[strat.name] = strat;
  } else {
    STRATEGY_REGISTRY.INTRADAY[strat.name] = strat;
  }
}