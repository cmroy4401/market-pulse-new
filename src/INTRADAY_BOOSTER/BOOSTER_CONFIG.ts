// src/INTRADAY_BOOSTER/BOOSTER_CONFIG.ts
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/BOOSTER_CONFIG.ts — STEP 07 (FILE 02/20)
 * LOCKED CONSTANTS, LANE DEFAULTS & RISK GUARDRAILS
 * ============================================================================
 *
 * Single Responsibility:
 *   Centralize all tunable runtime parameters for `src/INTRADAY_BOOSTER/`:
 *     - Option-eligible benchmark index symbols (NO Futures).
 *     - Scan timeframe, concurrency, batch limits, and quote throttling.
 *     - Re-entry cooldown (`10m`), daily attempt cap (`2` per side/lane/day),
 *       trailing stop ratios, and structural R:R floor (`1.5`).
 *     - Default paper/risk-sizing parameters (overridable via component props).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  None (leaf config module).
 *   - Exports: `BOOSTER_CONFIG`, `BOOSTER_INDEX_OPTION_SYMBOLS`,
 *              `BOOSTER_DEFAULT_FILTERS`, `BOOSTER_LANE_LABELS`,
 *              `BOOSTER_STAGE_LABELS`, `BOOSTER_TRAIL_STORAGE_KEY`.
 *   - State:   Frozen immutable constants only.
 *
 * Connected Modules:
 *   - Downstream: `MOVERS_RANKER.ts`, `OPTION_CONTRACT_PICKER.ts`,
 *                 `OPTION_RISK_PLANNER.ts`, `SETUP_ENGINE.ts`,
 *                 `TRAIL_REENTRY_TRACKER.ts`, `BOOSTER_CONTROLLER.ts`,
 *                 UI components.
 * ============================================================================
 */

import type { BoosterFilters, BoosterLane, SetupStage } from "./BOOSTER_TYPES";

/** Benchmark indices checked for real live CE/PE option setups. */
export const BOOSTER_INDEX_OPTION_SYMBOLS: readonly string[] = Object.freeze([
  "NIFTY",
  "BANKNIFTY",
  "SENSEX",
  "FINNIFTY",
  "MIDCPNIFTY",
]);

export const BOOSTER_INDEX_OPTION_SET: ReadonlySet<string> = new Set(
  BOOSTER_INDEX_OPTION_SYMBOLS,
);

export const BOOSTER_TRAIL_STORAGE_KEY = "stock_pulse_booster_trail_v1";

export const BOOSTER_CONFIG = Object.freeze({
  /** Primary intraday candle timeframe evaluated by STRATEGIES_LIB. */
  scanTimeframe: "5m",
  /** Minimum spot bars required before running strategies cleanly. */
  minCandlesForScan: 25,
  /** Maximum top gainers/losers displayed in the movers rail. */
  moversLimit: 8,
  /** Maximum F&O stocks scanned for setups per cycle (keeps API & CPU crisp). */
  maxStockScanCandidates: 16,
  /** Parallel candle/chain requests per scan wave. */
  scanConcurrency: 4,
  /** Auto re-scan interval during live market hours (ms). */
  autoScanIntervalMs: 90_000,
  /** UI quote re-rank throttle (ms) to keep 60fps scrolling on mobile. */
  quoteThrottleMs: 1_200,
  /** Maximum ready setups promoted into the Top Ready priority strip. */
  topReadyLimit: 6,
  /** Maximum setups shown per Bullish/Bearish column. */
  maxPerColumn: 5,
  /** Minimum structural Reward:Risk ratio required for actionable box signals. */
  minStructuralRR: 1.5,
  /** Re-entry cooldown after a closed attempt on the same symbol+side+lane. */
  reentryCooldownMs: 10 * 60_000,
  /** Maximum trade attempts allowed per symbol + side + lane per IST day. */
  maxAttemptsPerSideDay: 2,
  /** Option SL ratio of underlying spot risk (used when live delta unavailable? No — real delta only!). */
  fallbackOptionSlPct: 0.25,
  /** Maximum spread % allowed to consider an option leg cleanly tradable. */
  maxPreferredSpreadPct: 2.5,
  /** Confidence threshold for ARMED / TRIGGERED staging. */
  armedConfidenceFloor: 58,
  triggeredConfidenceFloor: 72,
  /** Trailing stop activation gain % above entry (option premium or cash). */
  trailActivationPct: 12,
  /** Trailing stop giveback fraction of peak gain once active (e.g. 0.4 = lock 60%). */
  trailLockRatio: 0.6,
  /** Default capital (INR) for illustrative sizing when caller omits props. */
  defaultCapitalInr: 100_000,
  /** Default max risk per trade (% of capital). */
  defaultRiskPerTradePct: 1.0,
  /** Option chain prefetch freshness window (ms). */
  chainCacheTtlMs: 30_000,
  /** Minimum age before stale feed warning badge appears (ms). */
  staleQuoteWarnMs: 30_000,
} as const);

export const BOOSTER_DEFAULT_FILTERS: BoosterFilters = Object.freeze({
  lane: "ALL",
  side: "ALL",
  stage: "ALL",
  query: "",
});

export const BOOSTER_LANE_LABELS: Readonly<Record<BoosterLane, string>> =
  Object.freeze({
    INDEX_OPT: "Index Opt",
    STOCK_OPT: "Stock Opt",
    CASH_EQ: "Cash Eq",
  });

export const BOOSTER_STAGE_LABELS: Readonly<Record<SetupStage, string>> =
  Object.freeze({
    WATCH: "Watch",
    ARMED: "Armed",
    TRIGGERED: "Ready",
    COOLDOWN: "Cooldown",
    EXHAUSTED: "Maxed",
  });
