// src/STRATEGIES_LIB/CORE/STRATEGY_REGISTRY.ts

import type { FeatureFrame } from './FEATURE_BUILDER';

/**
 * ============================================================================
 * MASTER PLUG-AND-PLAY STRATEGY REGISTRY
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Central plug-and-play registry where Intraday and
 * Swing strategies self-register via `registerStrategy(...)` with one-line
 * enable/disable control. Zero hardcoded or dummy strategies.
 * ============================================================================
 */

export type StrategySignalArray = boolean[] | Uint8Array;
export type StrategyStopArray = number[] | Float64Array;

export interface StrategyResult {
  readonly signal: StrategySignalArray;
  readonly stop: StrategyStopArray;
}

export type StrategyFn = (f: FeatureFrame) => StrategyResult;

export type StrategyCategory =
  | 'BREAKOUT'
  | 'MOMENTUM'
  | 'CANDLE'
  | 'SMC_ICT'
  | 'SWING_BREAKOUT'
  | 'SWING_PULLBACK';

export interface RegisteredStrategy {
  readonly id: string;
  readonly name: string;
  readonly category: StrategyCategory;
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

export function getEnabledStrategies(
  mode: 'intraday' | 'swing'
): RegisteredStrategy[] {
  const bucket =
    mode === 'swing' ? STRATEGY_REGISTRY.SWING : STRATEGY_REGISTRY.INTRADAY;
  return Object.values(bucket).filter((s) => s && s.enabled);
}