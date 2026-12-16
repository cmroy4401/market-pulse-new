// src/STRATEGIES_LIB/CORE/index.ts

/**
 * ============================================================================
 * CORE STRATEGY ENGINES BARREL
 * Single Responsibility: Pure math, feature extraction, candlestick patterns,
 * backtester, option calc, research generator, registry and strategy selector.
 * Note: 'RULE_EVALUATORS' successfully scrubbed. Handled dynamically instead.
 * ============================================================================
 */

export * from './FEATURE_BUILDER';
export * from './INCREMENTAL_INDICATORS';
export * from './CANDLE_PATTERNS';
export * from './BACKTESTER';
export * from './OPTION_CALC';
export * from './RESEARCH_NOTE';
export * from './STRATEGY_REGISTRY';
export * from './STRATEGY_SELECTOR';